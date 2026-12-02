'use strict';

const fs = require('fs');
const path = require('path');

const CRLF = '\r\n';
const FORMATS_VALIDES = ['vcf', 'bp'];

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

function chargerOptionnel(chemin) {
  try {
    return require(chemin);
  } catch (_) {
    return null;
  }
}

function getDomaines() {
  const dbMod = chargerOptionnel('../models/Database');
  if (dbMod && Array.isArray(dbMod.DOMAINES_OFFICIELS) && dbMod.DOMAINES_OFFICIELS.length === 13) {
    return dbMod.DOMAINES_OFFICIELS;
  }
  return DOMAINES_PAR_DEFAUT;
}

function normaliserCle(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function lireFichesDepuisBpBrut(contenu) {
  const lignes = String(contenu || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .split('\n');

  const fiches = [];
  let domaineCourant = '';
  let ficheCourante = null;

  const pousser = () => {
    if (ficheCourante) {
      fiches.push(ficheCourante);
      ficheCourante = null;
    }
  };

  for (const ligne of lignes) {
    const trim = ligne.trim();
    if (!trim) continue;
    if (trim === 'END') {
      pousser();
      continue;
    }
    const mDom = /^###\s*Domaine\s*:\s*(.+)$/.exec(trim);
    if (mDom) {
      pousser();
      domaineCourant = mDom[1].trim();
      continue;
    }
    const idx = ligne.indexOf(':');
    if (idx === -1) continue;
    const cle = normaliserCle(ligne.slice(0, idx));
    const val = ligne.slice(idx + 1).trim();

    if (cle === 'nom') {
      pousser();
      ficheCourante = {
        domaine: domaineCourant,
        nom: val,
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
    if (cle === 'prenom') ficheCourante.prenom = val;
    else if (cle === 'entreprise') ficheCourante.entreprise = val;
    else if (cle === 'fonction') ficheCourante.fonction = val;
    else if (cle === 'email') ficheCourante.email = val;
    else if (cle === 'telephone1') ficheCourante.telephone1 = val;
    else if (cle === 'telephone2') ficheCourante.telephone2 = val;
    else if (cle === 'remarque') ficheCourante.remarque = val;
  }

  pousser();
  return fiches;
}

function chargerFiches(db, options = {}) {
  if (Array.isArray(options.fiches)) return options.fiches;
  if (!db) return [];
  if (typeof db.readRaw === 'function') {
    return lireFichesDepuisBpBrut(db.readRaw());
  }
  if (typeof db.load === 'function') {
    const res = db.load();
    if (Array.isArray(res)) return res;
    if (res && typeof res === 'object') return Object.values(res).flat();
  }
  return [];
}

function extraireChaineRemarque(fiche) {
  if (typeof fiche.remarque === 'string') return fiche.remarque.trim();
  if (Array.isArray(fiche.remarques)) {
    return fiche.remarques
      .map((r) => `${r.date} ${r.sep === ':' ? ':' : '-'} ${r.texte}`)
      .join('; ');
  }
  return '';
}

function genererNomParDefaut(format = 'vcf', dateObj = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const aaaammjj = `${dateObj.getFullYear()}${pad(dateObj.getMonth() + 1)}${pad(dateObj.getDate())}`;
  const ext = String(format).toLowerCase() === 'bp' ? 'bp' : 'vcf';
  return `export_${aaaammjj}.${ext}`;
}

function resoudreCheminLibre(cheminCible, existsFn = fs.existsSync) {
  if (!existsFn(cheminCible)) return cheminCible;
  const parsed = path.parse(cheminCible);
  let n = 2;
  while (true) {
    const candidat = parsed.dir
      ? path.join(parsed.dir, `${parsed.name}_${n}${parsed.ext}`)
      : `${parsed.name}_${n}${parsed.ext}`;
    if (!existsFn(candidat)) return candidat;
    n += 1;
  }
}

function validerOptionsExport(options = {}) {
  const DOMAINES = getDomaines();
  const format = String(options.format || 'vcf').trim().toLowerCase();
  if (!FORMATS_VALIDES.includes(format)) {
    const err = new Error(`Format "${options.format}" invalide. Formats autorisés : vcf, bp.`);
    err.code = 'INVALID_FORMAT';
    throw err;
  }

  const rawDom = options.domaines !== undefined ? options.domaines : options.domaine;
  let domaines = [];
  if (typeof rawDom === 'string' && rawDom.trim()) {
    domaines = rawDom.split(',').map((d) => d.trim()).filter(Boolean);
  } else if (Array.isArray(rawDom)) {
    domaines = rawDom.map((d) => String(d).trim()).filter(Boolean);
  }

  if (domaines.length > 0) {
    const inconnus = domaines.filter((d) => !DOMAINES.includes(d));
    if (inconnus.length > 0) {
      const err = new Error(
        `Domaine(s) inconnu(s) : ${inconnus.map((d) => `"${d}"`).join(', ')}.\n` +
          `Domaines possibles :\n${DOMAINES.map((d) => `  - ${d}`).join('\n')}`
      );
      err.code = 'UNKNOWN_DOMAIN';
      err.validDomains = DOMAINES.slice();
      throw err;
    }
  } else {
    domaines = DOMAINES.slice();
  }

  const now = options.now instanceof Date ? options.now : new Date();
  const sortie =
    typeof options.sortie === 'string' && options.sortie.trim()
      ? options.sortie.trim()
      : genererNomParDefaut(format, now);

  return { domaines, format, sortie };
}

function filtrerPourExport(fiches, domaines) {
  const autorises = new Set(domaines);
  return (Array.isArray(fiches) ? fiches : []).filter((f) => autorises.has(f.domaine));
}

function echapperTexteVcard(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function serialiserVcard4(fiches) {
  const cartes = fiches.map((f) => {
    const fn = [f.prenom, f.nom].filter(Boolean).join(' ').trim() || f.nom || '';
    const lignes = [
      'BEGIN:VCARD',
      'VERSION:4.0',
      `FN:${echapperTexteVcard(fn)}`,
      `N:${echapperTexteVcard(f.nom || '')};${echapperTexteVcard(f.prenom || '')};;;`,
      `ORG:${echapperTexteVcard(f.entreprise || '')}`,
    ];

    if (f.fonction) lignes.push(`TITLE:${echapperTexteVcard(f.fonction)}`);
    if (f.email) lignes.push(`EMAIL;TYPE=work:${f.email}`);
    if (f.telephone1) lignes.push(`TEL;TYPE=work:${f.telephone1}`);
    if (f.telephone2) lignes.push(`TEL;TYPE=cell:${f.telephone2}`);

    const remStr = extraireChaineRemarque(f);
    if (remStr) {
      const notes = remStr
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((n) => echapperTexteVcard(n));
      if (notes.length > 0) {
        lignes.push(`NOTE:${notes.join('\\n')}`);
      }
    }

    if (f.domaine) lignes.push(`CATEGORIES:${echapperTexteVcard(f.domaine)}`);
    lignes.push('END:VCARD');
    return lignes.join(CRLF);
  });

  return cartes.length > 0 ? cartes.join(CRLF) + CRLF : '';
}

function serialiserBp(fiches, domainesSelectionnes) {
  const DOMAINES = getDomaines();
  const ordre =
    Array.isArray(domainesSelectionnes) && domainesSelectionnes.length > 0
      ? DOMAINES.filter((d) => domainesSelectionnes.includes(d))
      : DOMAINES;

  const parDomaine = new Map();
  for (const d of ordre) parDomaine.set(d, []);
  for (const f of fiches) {
    if (!parDomaine.has(f.domaine)) parDomaine.set(f.domaine, []);
    parDomaine.get(f.domaine).push(f);
  }

  const lignes = [];
  for (const [domaine, liste] of parDomaine.entries()) {
    if (liste.length === 0) continue;
    lignes.push(`### Domaine : ${domaine}`);
    for (const f of liste) {
      lignes.push(`Nom : ${f.nom || ''}`);
      lignes.push(f.prenom ? `Prénom : ${f.prenom}` : 'Prénom :');
      lignes.push(`Entreprise : ${f.entreprise || ''}`);
      lignes.push(f.fonction ? `Fonction : ${f.fonction}` : 'Fonction :');
      lignes.push(f.email ? `Email : ${f.email}` : 'Email :');
      lignes.push(`Téléphone1 : ${f.telephone1 || ''}`);
      if (f.telephone2) lignes.push(`Téléphone2 : ${f.telephone2}`);
      const rem = extraireChaineRemarque(f);
      lignes.push(rem ? `Remarque : ${rem}` : 'Remarque :');
    }
  }
  lignes.push('END');
  return lignes.join(CRLF) + CRLF;
}

function formaterMessageExport(nb, chemin) {
  return `${nb} prospect(s) exporté(s) dans ${chemin}`;
}

async function exporterProspects(db, journal, options = {}) {
  const { domaines, format, sortie } = validerOptionsExport(options);
  const fiches = chargerFiches(db, options);
  const filtrees = filtrerPourExport(fiches, domaines);

  const afficher = typeof options.output === 'function' ? options.output : console.log;

  if (filtrees.length === 0) {
    const message = 'Aucun prospect ne correspond aux domaines demandés. Aucun fichier créé.';
    if (!options.silent) afficher(message);
    return {
      exported: false,
      count: 0,
      format,
      filePath: null,
      content: '',
      message,
    };
  }

  const contenu = format === 'bp' ? serialiserBp(filtrees, domaines) : serialiserVcard4(filtrees);
  const cheminFinal = resoudreCheminLibre(sortie, fs.existsSync);

  const dossier = path.dirname(cheminFinal);
  if (dossier && dossier !== '.' && !fs.existsSync(dossier)) {
    fs.mkdirSync(dossier, { recursive: true });
  }

  if (journal && typeof journal.ensureWritable === 'function') {
    journal.ensureWritable();
  }

  fs.writeFileSync(cheminFinal, contenu, 'utf8');

  let journalEntry = null;
  if (journal && typeof journal.append === 'function') {
    journalEntry = journal.append({
      operation: 'export',
      commercial: null,
      fichier: cheminFinal,
      nbFiches: filtrees.length,
    });
  }

  const message = formaterMessageExport(filtrees.length, cheminFinal);
  if (!options.silent) afficher(message);

  return {
    exported: true,
    count: filtrees.length,
    format,
    filePath: cheminFinal,
    content: contenu,
    journalEntry,
    message,
  };
}

module.exports = {
  genererNomParDefaut,
  resoudreCheminLibre,
  validerOptionsExport,
  filtrerPourExport,
  serialiserVcard4,
  serialiserBp,
  formaterMessageExport,
  exporterProspects,
};
