'use strict';
/**
 * SPEC_6 : indicateurs chiffrés + graphiques SVG (vega + vega-lite, sans navigateur ni internet).
 * Les indicateurs comptent les fiches BRUTES (avant gestion des doublons).
 * Modèle de fiche : { domaine, nom, prenom, entreprise, fonction, email, tel1, tel2, remarque }
 */

// ============ Outils internes (autonomes : ce fichier n'a besoin d'aucun autre fichier du projet) ============
/**
 * ⚠️ VERSION MINIMALE de secours (celle de Clément la remplace).
 * Les services de Malik n'utilisent que ces deux fonctions :
 *   normaliserTexte(s)      -> minuscules, sans accents, espaces nettoyés
 *   normaliserTelephone(s)  -> chiffres seulement, +33 devient 0
 */
function normaliserTexte(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normaliserTelephone(s) {
  if (!s) return '';
  let t = String(s).replace(/[^\d+]/g, '');
  if (t.startsWith('+33')) t = '0' + t.slice(3);
  else if (t.startsWith('0033')) t = '0' + t.slice(4);
  return t;
}


/**
 * Outils sur le champ "Remarque" d'une fiche (SPEC_5, SPEC_6, SPEC_7).
 * Format : "JJ/MM/AA - texte; JJ/MM/AA - texte" (année AA lue 20AA).
 */

const RE_REMARQUE = /^(\d{2})\/(\d{2})\/(\d{2})\s*[:-]\s*([\s\S]*)$/;

/** Découpe la chaîne Remarque en [{ brut, date (Date UTC | null), texte }] */
function parseRemarques(chaine) {
  if (!chaine) return [];
  return String(chaine)
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((brut) => {
      const m = RE_REMARQUE.exec(brut);
      if (!m) return { brut, date: null, texte: brut };
      const jour = Number(m[1]);
      const mois = Number(m[2]);
      const annee = 2000 + Number(m[3]);
      const d = new Date(Date.UTC(annee, mois - 1, jour));
      const valide =
        d.getUTCFullYear() === annee && d.getUTCMonth() === mois - 1 && d.getUTCDate() === jour;
      return { brut, date: valide ? d : null, texte: m[4].trim() };
    });
}

function formaterRemarques(liste) {
  return liste.map((r) => r.brut).join('; ');
}

/** Date JJ/MM/AAAA (UTC) */
function dateLongue(d) {
  const j = String(d.getUTCDate()).padStart(2, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${j}/${m}/${d.getUTCFullYear()}`;
}

/** Date la plus récente des remarques d'une fiche, ou null. */
function dateReference(fiche) {
  let best = null;
  for (const r of parseRemarques(fiche.remarque)) {
    if (r.date && (!best || r.date > best)) best = r.date;
  }
  return best;
}

/** Date la plus ancienne, ou null. */
function datePlusAncienne(fiche) {
  let best = null;
  for (const r of parseRemarques(fiche.remarque)) {
    if (r.date && (!best || r.date < best)) best = r.date;
  }
  return best;
}

/** Clé pour ne pas répéter deux remarques identiques. */
function cleRemarque(r) {
  return r.date
    ? `${r.date.toISOString().slice(0, 10)}|${normaliserTexte(r.texte)}`
    : `?|${normaliserTexte(r.brut)}`;
}


/**
 * Liste fermée des 13 domaines (cahier des charges 4.2.5).
 * Définie à UN SEUL endroit. Si validator.js exporte déjà cette liste,
 * remplacer les imports de './domaines' par celle de Clément.
 */
const DOMAINES = [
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


// ============ Fin des outils internes ============
const fs = require('node:fs');
const path = require('node:path');
const vega = require('vega');
const vl = require('vega-lite');


/* ------------------------------------------------------------------ */
/* Calcul des indicateurs                                             */
/* ------------------------------------------------------------------ */

const contactsDe = (fiche) => parseRemarques(fiche.remarque);

function bornes(dates) {
  if (!dates.length) return { premier: null, dernier: null };
  const ts = dates.map((d) => d.getTime());
  return { premier: new Date(Math.min(...ts)), dernier: new Date(Math.max(...ts)) };
}

const dateOuTiret = (d) => (d ? dateLongue(d) : '-');

/** Vue d'ensemble : une ligne par domaine (les 13, même vides) + total. */
function calculerStatsEnsemble(fiches) {
  const lignes = DOMAINES.map((domaine) => {
    const fd = fiches.filter((f) => f.domaine === domaine);
    const contacts = fd.flatMap(contactsDe);
    const { dernier } = bornes(contacts.filter((c) => c.date).map((c) => c.date));
    return { domaine, prospects: fd.length, contacts: contacts.length, dernierContact: dernier };
  });
  const tousContacts = fiches.flatMap(contactsDe);
  const { dernier } = bornes(tousContacts.filter((c) => c.date).map((c) => c.date));
  const total = {
    domaine: 'Total',
    prospects: lignes.reduce((s, l) => s + l.prospects, 0),
    contacts: lignes.reduce((s, l) => s + l.contacts, 0),
    dernierContact: dernier,
  };
  return { lignes, total };
}

/** Vue par domaine. */
function calculerStatsDomaine(fiches, domaine) {
  const fd = fiches.filter((f) => f.domaine === domaine);
  const contacts = fd.flatMap(contactsDe);
  const { premier, dernier } = bornes(contacts.filter((c) => c.date).map((c) => c.date));
  const entreprises = new Set(fd.map((f) => normaliserTexte(f.entreprise)).filter(Boolean));
  return {
    domaine,
    prospects: fd.length,
    entreprises: entreprises.size,
    contacts: contacts.length,
    prospectsSansRemarque: fd.filter((f) => contactsDe(f).length === 0).length,
    premierContact: premier,
    dernierContact: dernier,
  };
}

/** Nombre de prospects (fiches) contactés par mois, mois vides à 0 entre le 1er et le dernier. */
function prospectsParMois(fiches) {
  const parMois = new Map(); // "AAAA-MM" -> nombre de fiches ayant ≥ 1 contact ce mois
  for (const f of fiches) {
    const mois = new Set(
      contactsDe(f)
        .filter((c) => c.date)
        .map((c) => c.date.toISOString().slice(0, 7))
    );
    mois.forEach((m) => parMois.set(m, (parMois.get(m) || 0) + 1));
  }
  if (!parMois.size) return [];
  const cles = [...parMois.keys()].sort();
  let [a, m] = cles[0].split('-').map(Number);
  const [aFin, mFin] = cles[cles.length - 1].split('-').map(Number);
  const serie = [];
  while (a < aFin || (a === aFin && m <= mFin)) {
    const k = `${a}-${String(m).padStart(2, '0')}`;
    serie.push({ mois: `${k}-01`, prospects: parMois.get(k) || 0 });
    if (++m > 12) { m = 1; a++; }
  }
  return serie;
}

function prospectsParEntreprise(fiches) {
  const m = new Map(); // normalisé -> { entreprise, prospects }
  for (const f of fiches) {
    const k = normaliserTexte(f.entreprise);
    if (!k) continue;
    if (!m.has(k)) m.set(k, { entreprise: f.entreprise, prospects: 0 });
    m.get(k).prospects++;
  }
  return [...m.values()].sort((a, b) => a.entreprise.localeCompare(b.entreprise, 'fr'));
}

/* ------------------------------------------------------------------ */
/* Affichage terminal (4.2.4.9)                                       */
/* ------------------------------------------------------------------ */

function aligner(lignes) {
  const nb = lignes[0].length;
  const largeurs = Array.from({ length: nb }, (_, c) => Math.max(...lignes.map((l) => String(l[c]).length)));
  return lignes.map((l) =>
    l.map((cell, c) => (c === nb - 1 ? String(cell) : String(cell).padEnd(largeurs[c]))).join(' | ')
  );
}

function formaterEnsemble({ lignes, total }) {
  const corps = [...lignes, total].map((l) => [l.domaine, l.prospects, l.contacts, dateOuTiret(l.dernierContact)]);
  return aligner([['Domaine', 'Prospects', 'Contacts', 'Dernier contact'], ...corps]);
}

function formaterDomaine(s) {
  return [
    `Domaine : ${s.domaine}`,
    `Prospects : ${s.prospects}`,
    `Entreprises : ${s.entreprises}`,
    `Contacts : ${s.contacts}`,
    `Prospects sans remarque : ${s.prospectsSansRemarque}`,
    `Premier contact : ${dateOuTiret(s.premierContact)}`,
    `Dernier contact : ${dateOuTiret(s.dernierContact)}`,
  ];
}

/* ------------------------------------------------------------------ */
/* Graphiques Vega-Lite -> SVG                                        */
/* ------------------------------------------------------------------ */

const BASE = {
  $schema: 'https://vega.github.io/schema/vega-lite/v5.json',
  background: 'white',
  config: { view: { stroke: null }, axis: { labelFontSize: 10, titleFontSize: 11 } },
};

function specHistogrammeDomaines(fiches) {
  const valeurs = DOMAINES.map((d) => ({ domaine: d, prospects: fiches.filter((f) => f.domaine === d).length }));
  return {
    ...BASE,
    title: 'Nombre de prospects par domaine',
    width: 500,
    height: 300,
    data: { values: valeurs },
    mark: { type: 'bar', color: '#4c78a8' },
    encoding: {
      y: { field: 'domaine', type: 'nominal', sort: DOMAINES, title: null, axis: { labelLimit: 300 } },
      x: { field: 'prospects', type: 'quantitative', title: 'Prospects', axis: { tickMinStep: 1, format: 'd' } },
    },
  };
}

function specCamembert(fiches) {
  const valeurs = DOMAINES.map((d) => ({ domaine: d, prospects: fiches.filter((f) => f.domaine === d).length }))
    .filter((v) => v.prospects > 0);
  const total = valeurs.reduce((s, v) => s + v.prospects, 0) || 1;
  valeurs.forEach((v) => { v.etiquette = `${Math.round((100 * v.prospects) / total)}%`; });
  return {
    ...BASE,
    title: 'Répartition des prospects par domaine (%)',
    width: 220,
    height: 220,
    data: { values: valeurs },
    encoding: {
      theta: { field: 'prospects', type: 'quantitative', stack: true },
      color: { field: 'domaine', type: 'nominal', title: 'Domaine', sort: DOMAINES },
    },
    layer: [
      { mark: { type: 'arc', outerRadius: 105, stroke: 'white' } },
      {
        mark: { type: 'text', radius: 70, fill: 'white', fontWeight: 'bold', fontSize: 11 },
        encoding: { text: { field: 'etiquette', type: 'nominal' } },
      },
    ],
  };
}

function specCourbe(fiches, titre) {
  return {
    ...BASE,
    title: titre,
    width: 500,
    height: 250,
    data: { values: prospectsParMois(fiches) },
    mark: { type: 'line', point: true, color: '#4c78a8' },
    encoding: {
      x: { field: 'mois', type: 'temporal', timeUnit: 'yearmonth', title: 'Mois', axis: { format: '%m/%Y', labelAngle: -45 } },
      y: { field: 'prospects', type: 'quantitative', title: 'Prospects contactés', axis: { tickMinStep: 1, format: 'd' } },
    },
  };
}

function specHistogrammeEntreprises(fiches, domaine) {
  return {
    ...BASE,
    title: `${domaine} – prospects par entreprise`,
    width: { step: 60 },
    height: 250,
    data: { values: prospectsParEntreprise(fiches) },
    mark: { type: 'bar', color: '#4c78a8' },
    encoding: {
      x: { field: 'entreprise', type: 'nominal', title: 'Entreprise', sort: null, axis: { labelAngle: 0 } },
      y: { field: 'prospects', type: 'quantitative', title: 'Prospects', axis: { tickMinStep: 1, format: 'd' } },
    },
  };
}

/** Spec Vega-Lite -> chaîne SVG (rendu 100 % local). */
async function genererSVG(specVegaLite) {
  const vgSpec = vl.compile(specVegaLite).spec;
  const view = new vega.View(vega.parse(vgSpec), { renderer: 'none' });
  const svg = await view.toSVG();
  view.finalize();
  return svg;
}

/* ------------------------------------------------------------------ */
/* Noms de fichiers (4.2.4.4)                                         */
/* ------------------------------------------------------------------ */

function dateGen(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}`;
}

/** "Portiques de sécurité" -> "PortiquesDeSecurite" */
function domaineFichier(domaine) {
  return normaliserTexte(domaine)
    .split(/[^a-z]+/)
    .filter(Boolean)
    .map((m) => m[0].toUpperCase() + m.slice(1))
    .join('');
}

/** Ne jamais écraser : ajoute _2, _3… */
function cheminLibre(dossier, base) {
  let nom = `${base}.svg`;
  for (let n = 2; fs.existsSync(path.join(dossier, nom)); n++) nom = `${base}_${n}.svg`;
  return nom;
}

/* ------------------------------------------------------------------ */
/* Service principal                                                  */
/* ------------------------------------------------------------------ */

class DomaineInconnuError extends Error {
  constructor(domaine) {
    super(`Domaine inconnu : "${domaine}". Domaines possibles :\n${DOMAINES.map((d) => '  - ' + d).join('\n')}`);
    this.name = 'DomaineInconnuError';
  }
}

/**
 * @param {object[]} fiches  base de travail
 * @param {{domaine?:string, sortie?:string, now?:Date}} opts
 * @returns {Promise<{lignes:string[], fichiers:string[]}>}  lignes à afficher dans le terminal
 */
async function genererStats(fiches, { domaine, sortie, now = new Date() } = {}) {
  const dossier = sortie || '.';
  const date = dateGen(now);
  const lignes = [];
  const fichiers = [];

  const ecrire = async (base, spec) => {
    try {
      fs.mkdirSync(dossier, { recursive: true });
      const nom = cheminLibre(dossier, base);
      fs.writeFileSync(path.join(dossier, nom), await genererSVG(spec), 'utf8');
      const affiche = sortie ? `${sortie.replace(/[\\/]+$/, '')}/${nom}` : nom;
      fichiers.push(affiche);
      lignes.push(`Fichier créé : ${affiche}`);
    } catch (e) {
      throw new Error(`Écriture impossible dans le dossier de sortie "${dossier}" : ${e.message}`);
    }
  };

  if (domaine) {
    if (!DOMAINES.includes(domaine)) throw new DomaineInconnuError(domaine);
    const stats = calculerStatsDomaine(fiches, domaine);
    lignes.push(...formaterDomaine(stats));
    if (stats.prospects === 0) {
      lignes.push('Attention : aucun prospect dans ce domaine, aucun graphique généré.');
      return { lignes, fichiers };
    }
    const fd = fiches.filter((f) => f.domaine === domaine);
    const df = domaineFichier(domaine);
    await ecrire(`visu_${df}_histogramme_${date}`, specHistogrammeEntreprises(fd, domaine));
    await ecrire(`visu_${df}_courbe_${date}`, specCourbe(fd, `${domaine} – prospects contactés par mois`));
    return { lignes, fichiers };
  }

  lignes.push(...formaterEnsemble(calculerStatsEnsemble(fiches)));
  await ecrire(`visu_ensemble_histogramme_${date}`, specHistogrammeDomaines(fiches));
  await ecrire(`visu_ensemble_camembert_${date}`, specCamembert(fiches));
  await ecrire(`visu_ensemble_courbe_${date}`, specCourbe(fiches, 'Nombre de prospects contactés par mois'));
  return { lignes, fichiers };
}

module.exports = {
  calculerStatsEnsemble,
  calculerStatsDomaine,
  prospectsParMois,
  formaterEnsemble,
  formaterDomaine,
  genererSVG,
  genererStats,
  domaineFichier,
  DomaineInconnuError,
};
