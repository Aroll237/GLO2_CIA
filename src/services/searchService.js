'use strict';

/**
 * Service de recherche multicritères des prospects (SPEC_4).
 * Permet de filtrer les fiches par nom, entreprise et/ou domaine(s) officiel(s),
 * puis d'afficher les résultats soit sous forme de tableau synthétique, soit en vue
 * détaillée avec l'historique chronologique des échanges.
 */

// Liste de secours des 13 domaines officiels si Database.js n'est pas accessible
const DOMAINES_PAR_DEFAUT = [
  'Nettoyage de locaux',
  'Portiques de sécurité',
  'Sécurité électronique',
  'Transport (fret et express)',
  'Travaux et aménagement',
  'Véhicules Utilitaires Légers',
  'Transport',
  'Comptabilité et gestion',
  'Cession et transmission entreprise',
  'Permanence Téléphonique',
  'Recouvrement amiable et judiciaire',
  'Boissons et fontaine à eau',
  'Imprimante Multifonction & Photocopieur',
];

/**
 * Tente de charger un module optionnel sans faire planter le service s'il est absent (tests unitaires).
 *
 * @param {string} chemin - Chemin relatif vers le module
 * @returns {Object|null}
 */
function chargerOptionnel(chemin) {
  try {
    return require(chemin);
  } catch (_) {
    return null;
  }
}

/**
 * Retourne la liste officielle des 13 domaines depuis Database.js (ou le repli par défaut).
 *
 * @returns {string[]}
 */
function getDomaines() {
  const dbMod = chargerOptionnel('../models/Database');
  if (dbMod && Array.isArray(dbMod.DOMAINES_OFFICIELS) && dbMod.DOMAINES_OFFICIELS.length === 13) {
    return dbMod.DOMAINES_OFFICIELS;
  }
  return DOMAINES_PAR_DEFAUT;
}

/**
 * Normalise une chaîne (suppression des accents, mise en minuscules, espaces réduits)
 * pour effectuer des recherches insensibles à la casse et aux accents.
 *
 * @param {*} valeur
 * @returns {string}
 */
function normaliserTexte(valeur) {
  const normMod = chargerOptionnel('../core/normalizer');
  if (normMod && typeof normMod.normalizeText === 'function') {
    return normMod.normalizeText(valeur);
  }
  if (valeur === null || valeur === undefined) return '';
  return String(valeur)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parseur de secours pour extraire les fiches depuis le contenu brut d'un fichier .bp.
 *
 * @param {string} contenu
 * @returns {Object[]}
 */
function lireFichesDepuisBpBrut(contenu) {
  const lignes = String(contenu || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .split('\n');

  const fiches = [];
  let domaineCourant = '';
  let ficheCourante = null;

  const pousserFiche = () => {
    if (ficheCourante) {
      fiches.push(ficheCourante);
      ficheCourante = null;
    }
  };

  for (const ligne of lignes) {
    const trim = ligne.trim();
    if (!trim) continue;

    if (trim === 'END') {
      pousserFiche();
      continue;
    }

    const matchDom = /^###\s*Domaine\s*:\s*(.+)$/.exec(trim);
    if (matchDom) {
      pousserFiche();
      domaineCourant = matchDom[1].trim();
      continue;
    }

    const idxDeuxPoints = ligne.indexOf(':');
    if (idxDeuxPoints === -1) continue;

    const cleBrute = normaliserTexte(ligne.slice(0, idxDeuxPoints));
    const valeur = ligne.slice(idxDeuxPoints + 1).trim();

    if (cleBrute === 'nom') {
      pousserFiche();
      ficheCourante = {
        domaine: domaineCourant,
        nom: valeur,
        prenom: '',
        entreprise: '',
        fonction: '',
        email: '',
        telephone1: '',
        telephone2: '',
        remarque: '',
      };
      continue;
    }

    if (!ficheCourante) continue;
    if (cleBrute === 'prenom') ficheCourante.prenom = valeur;
    else if (cleBrute === 'entreprise') ficheCourante.entreprise = valeur;
    else if (cleBrute === 'fonction') ficheCourante.fonction = valeur;
    else if (cleBrute === 'email') ficheCourante.email = valeur;
    else if (cleBrute === 'telephone1') ficheCourante.telephone1 = valeur;
    else if (cleBrute === 'telephone2') ficheCourante.telephone2 = valeur;
    else if (cleBrute === 'remarque') ficheCourante.remarque = valeur;
  }

  pousserFiche();
  return fiches;
}

/**
 * Charge l'ensemble des fiches depuis les options injectées, le parseur officiel ou Database.
 *
 * @param {Object} db - Instance de Database
 * @param {Object} [options={}]
 * @returns {Object[]}
 */
function chargerFiches(db, options = {}) {
  if (Array.isArray(options.fiches)) return options.fiches;
  if (!db) return [];

  // Utilise en priorité le helper getAllFiches + bpParser s'ils sont disponibles
  const bpMod = chargerOptionnel('../core/bpParser');
  if (typeof db.getAllFiches === 'function' && bpMod && typeof bpMod.parseBp === 'function') {
    return db.getAllFiches(bpMod.parseBp);
  }
  if (typeof db.readRaw === 'function') {
    const raw = db.readRaw();
    if (bpMod && typeof bpMod.parseBp === 'function') {
      return Object.values(bpMod.parseBp(raw).data).flat();
    }
    return lireFichesDepuisBpBrut(raw);
  }
  if (typeof db.load === 'function') {
    const res = db.load();
    if (Array.isArray(res)) return res;
    if (res && typeof res === 'object') return Object.values(res).flat();
  }
  return [];
}

/**
 * Vérifie qu'au moins un critère (--nom, --entreprise ou --domaine) est fourni
 * et que tous les domaines demandés appartiennent aux 13 domaines officiels.
 *
 * @param {Object} [options={}]
 * @returns {{ nom: string, entreprise: string, domaines: string[], detail: boolean }}
 */
function validerCriteres(options = {}) {
  const DOMAINES = getDomaines();
  const nom = typeof options.nom === 'string' ? options.nom.trim() : '';
  const entreprise = typeof options.entreprise === 'string' ? options.entreprise.trim() : '';

  const rawDom = options.domaines !== undefined ? options.domaines : options.domaine;
  let domaines = [];
  if (typeof rawDom === 'string' && rawDom.trim()) {
    domaines = rawDom.split(',').map((d) => d.trim()).filter(Boolean);
  } else if (Array.isArray(rawDom)) {
    domaines = rawDom.map((d) => String(d).trim()).filter(Boolean);
  }

  if (!nom && !entreprise && domaines.length === 0) {
    const err = new Error(
      'Aucun critère de recherche fourni. Indiquez au moins --nom, --entreprise ou --domaine.'
    );
    err.code = 'NO_CRITERIA';
    throw err;
  }

  const inconnus = domaines.filter((d) => !DOMAINES.includes(d));
  if (inconnus.length > 0) {
    const err = new Error(
      `Domaine(s) inconnu(s) : ${inconnus.map((d) => `"${d}"`).join(', ')}.\n` +
        `Domaines valides :\n${DOMAINES.map((d) => `  - ${d}`).join('\n')}`
    );
    err.code = 'UNKNOWN_DOMAIN';
    err.validDomains = DOMAINES.slice();
    throw err;
  }

  return {
    nom,
    entreprise,
    domaines,
    detail: Boolean(options.detail),
  };
}

/**
 * Filtre les prospects en combinant les critères par ET logique (sous-chaîne insensible à la casse/accents
 * pour nom et entreprise, correspondance exacte pour le domaine) et trie par nom puis prénom.
 *
 * @param {Object[]} fiches
 * @param {Object} criteres
 * @returns {Object[]}
 */
function filtrerProspects(fiches, criteres) {
  const valides = validerCriteres(criteres);
  const normNom = valides.nom ? normaliserTexte(valides.nom) : '';
  const normEnt = valides.entreprise ? normaliserTexte(valides.entreprise) : '';

  return (Array.isArray(fiches) ? fiches : [])
    .filter((fiche) => {
      if (normNom && !normaliserTexte(fiche.nom).includes(normNom)) return false;
      if (normEnt && !normaliserTexte(fiche.entreprise).includes(normEnt)) return false;
      if (valides.domaines.length > 0 && !valides.domaines.includes(fiche.domaine)) return false;
      return true;
    })
    .sort((a, b) => {
      const cmpNom = normaliserTexte(a.nom).localeCompare(normaliserTexte(b.nom), 'fr');
      if (cmpNom !== 0) return cmpNom;
      return normaliserTexte(a.prenom).localeCompare(normaliserTexte(b.prenom), 'fr');
    });
}

/**
 * Convertit une date au format "JJ/MM/AA" en objet complet ("JJ/MM/AAAA" + timestamp UTC).
 *
 * @param {string} dateStr
 * @returns {{ date: string, dateLongue: string, timestamp: number }|null}
 */
function parserDateCourte(dateStr) {
  const m = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(String(dateStr || '').trim());
  if (!m) return null;
  const jour = Number(m[1]);
  const mois = Number(m[2]);
  const annee = 2000 + Number(m[3]);
  const dt = new Date(Date.UTC(annee, mois - 1, jour));
  if (dt.getUTCFullYear() !== annee || dt.getUTCMonth() !== mois - 1 || dt.getUTCDate() !== jour) {
    return null;
  }
  return {
    date: `${m[1]}/${m[2]}/${m[3]}`,
    dateLongue: `${m[1]}/${m[2]}/${annee}`,
    timestamp: dt.getTime(),
  };
}

/**
 * Extrait les remarques d'une fiche et les trie par ordre antéchronologique (du plus récent au plus ancien).
 *
 * @param {Object} fiche
 * @returns {Array<{ date: string, dateLongue: string, timestamp: number, texte: string }>}
 */
function extraireHistorique(fiche) {
  if (!fiche) return [];
  const items = [];

  if (Array.isArray(fiche.remarques)) {
    fiche.remarques.forEach((r, idx) => {
      const d = parserDateCourte(r.date);
      if (d) {
        items.push({ ...d, texte: String(r.texte || '').trim(), _idx: idx });
      }
    });
  } else if (typeof fiche.remarque === 'string' && fiche.remarque.trim()) {
    fiche.remarque
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((morceau, idx) => {
        const m = /^(\d{2}\/\d{2}\/\d{2})\s*(?::|-)\s*([\s\S]+)$/.exec(morceau);
        if (!m) return;
        const d = parserDateCourte(m[1]);
        if (d) {
          items.push({ ...d, texte: m[2].trim(), _idx: idx });
        }
      });
  }

  return items
    .sort((a, b) => (b.timestamp !== a.timestamp ? b.timestamp - a.timestamp : a._idx - b._idx))
    .map(({ date, dateLongue, timestamp, texte }) => ({ date, dateLongue, timestamp, texte }));
}

/**
 * Construit une chronologie globale fusionnée des échanges lorsque plusieurs prospects sont trouvés (≥ 2).
 *
 * @param {Object[]} fiches
 * @returns {Object[]}
 */
function construireChronologie(fiches) {
  if (!Array.isArray(fiches) || fiches.length < 2) return [];
  const entrees = [];
  let seq = 0;

  for (const f of fiches) {
    const prospect = [f.nom, f.prenom].filter(Boolean).join(' ').trim();
    for (const c of extraireHistorique(f)) {
      entrees.push({
        date: c.date,
        dateLongue: c.dateLongue,
        timestamp: c.timestamp,
        prospect,
        entreprise: f.entreprise || '',
        texte: c.texte,
        _seq: seq++,
      });
    }
  }

  return entrees
    .sort((a, b) => (b.timestamp !== a.timestamp ? b.timestamp - a.timestamp : a._seq - b._seq))
    .map(({ date, dateLongue, timestamp, prospect, entreprise, texte }) => ({
      date,
      dateLongue,
      timestamp,
      prospect,
      entreprise,
      texte,
    }));
}

/**
 * Formate les résultats de recherche en tableau texte aligné (mode par défaut).
 *
 * @param {Object[]} resultats
 * @returns {string}
 */
function formaterTableau(resultats) {
  if (!Array.isArray(resultats) || resultats.length === 0) {
    return 'Aucun prospect trouvé.';
  }

  const entetes = ['Nom', 'Prénom', 'Entreprise', 'Domaine', 'Email', 'Téléphone'];
  const lignes = resultats.map((f) => [
    f.nom || '',
    f.prenom || '',
    f.entreprise || '',
    f.domaine || '',
    f.email || '',
    f.telephone1 || '',
  ]);

  const largeurs = entetes.map((h, i) =>
    lignes.reduce((max, row) => Math.max(max, row[i].length), h.length)
  );

  const formaterLigne = (cells) =>
    cells
      .map((c, i) => (i === cells.length - 1 ? c : c.padEnd(largeurs[i], ' ')))
      .join(' | ');

  return [
    `${resultats.length} prospect(s) trouvé(s)`,
    formaterLigne(entetes),
    ...lignes.map(formaterLigne),
  ].join('\n');
}

/**
 * Formate les fiches complètes avec leur historique de contacts (mode --detail).
 * Ajoute une chronologie globale en bas si au moins 2 prospects sont retournés.
 *
 * @param {Object[]} resultats
 * @returns {string}
 */
function formaterDetail(resultats) {
  if (!Array.isArray(resultats) || resultats.length === 0) {
    return 'Aucun prospect trouvé.';
  }

  const champs = [
    ['Entreprise', 'entreprise'],
    ['Nom', 'nom'],
    ['Prénom', 'prenom'],
    ['Fonction', 'fonction'],
    ['Email', 'email'],
    ['Téléphone1', 'telephone1'],
    ['Téléphone2', 'telephone2'],
  ];

  const blocs = resultats.map((fiche) => {
    const lignes = [];
    for (const [libelle, cle] of champs) {
      const val = fiche[cle];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        lignes.push(`${libelle} : ${String(val).trim()}`);
      }
    }
    lignes.push('Historique des contacts :');
    const hist = extraireHistorique(fiche);
    if (hist.length === 0) {
      lignes.push('Aucun historique de contact enregistré.');
    } else {
      for (const h of hist) {
        lignes.push(`[${h.dateLongue}] ${h.texte}`);
      }
    }
    return lignes.join('\n');
  });

  if (resultats.length >= 2) {
    const chrono = construireChronologie(resultats);
    const lignesChrono = [`Chronologie des contacts (${resultats.length} prospects) :`];
    if (chrono.length === 0) {
      lignesChrono.push('Aucun historique de contact enregistré.');
    } else {
      for (const c of chrono) {
        lignesChrono.push(`[${c.dateLongue}] ${c.prospect} (${c.entreprise}) : ${c.texte}`);
      }
    }
    blocs.push(lignesChrono.join('\n'));
  }

  return blocs.join('\n\n');
}

/**
 * Point d'entrée principal de la commande "registre rechercher".
 *
 * @param {Object} db - Instance Database
 * @param {Object} [options={}] - Critères de recherche et options d'affichage
 * @returns {{ count: number, results: Object[], chronology: Object[], output: string }}
 */
function rechercherProspects(db, options = {}) {
  const criteres = validerCriteres(options);
  const fiches = chargerFiches(db, options);
  const results = filtrerProspects(fiches, criteres);
  const chronology = criteres.detail && results.length >= 2 ? construireChronologie(results) : [];
  const output = criteres.detail ? formaterDetail(results) : formaterTableau(results);

  if (!options.silent) {
    const afficher = typeof options.output === 'function' ? options.output : console.log;
    afficher(output);
  }

  return {
    count: results.length,
    results,
    chronology,
    output,
  };
}

module.exports = {
  validerCriteres,
  filtrerProspects,
  extraireHistorique,
  construireChronologie,
  formaterTableau,
  formaterDetail,
  rechercherProspects,
};
