'use strict';

/**
 * Service d'importation des fichiers prospects (.bp et .vcf) vers la base de travail.
 * Gère le contrôle préalable des fichiers, l'attribution interactive des domaines manquants,
 * la détection et résolution de doublons à l'importation, la sauvegarde et la journalisation.
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');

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

// Champs comparés et modifiables lors de la fusion interactive de deux fiches doublons
const CHAMPS_FUSION = [
  { cle: 'nom', libelle: 'Nom', obligatoire: true, type: 'texte' },
  { cle: 'prenom', libelle: 'Prénom', obligatoire: false, type: 'texte' },
  { cle: 'entreprise', libelle: 'Entreprise', obligatoire: true, type: 'texte' },
  { cle: 'fonction', libelle: 'Fonction', obligatoire: false, type: 'texte' },
  { cle: 'email', libelle: 'Email', obligatoire: false, type: 'email' },
  { cle: 'telephone1', libelle: 'Téléphone1', obligatoire: true, type: 'tel' },
  { cle: 'telephone2', libelle: 'Téléphone2', obligatoire: false, type: 'tel' },
];

/**
 * Tente de charger un module externe sans bloquer l'exécution s'il est absent (tests unitaires).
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
 * Retourne la liste officielle des 13 domaines depuis Database.js (ou la liste de secours).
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
 * Normalise une chaîne de texte (suppression des accents, minuscules, espaces réduits).
 * Délègue à normalizer.js si disponible.
 *
 * @param {string} str
 * @returns {string}
 */
function normaliserTexte(str) {
  const normMod = chargerOptionnel('../core/normalizer');
  if (normMod && typeof normMod.normalizeText === 'function') {
    return normMod.normalizeText(str);
  }
  if (!str) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalise un numéro de téléphone (retrait de "tel:", conversion +33 -> 0...).
 * Délègue à normalizer.js si disponible.
 *
 * @param {string} tel
 * @returns {string}
 */
function normaliserTelephone(tel) {
  const normMod = chargerOptionnel('../core/normalizer');
  if (normMod && typeof normMod.normalizePhone === 'function') {
    return normMod.normalizePhone(tel);
  }
  if (!tel) return '';
  let nettoye = String(tel).trim().replace(/^tel:/i, '').trim();
  const aPlus = nettoye.startsWith('+');
  const chiffres = nettoye.replace(/\D/g, '');
  if (!chiffres) return '';
  if (aPlus) {
    if (chiffres.startsWith('33') && chiffres.length === 11) {
      return '0' + chiffres.slice(2);
    }
    return '+' + chiffres;
  }
  return chiffres;
}

/**
 * Extrait uniquement les chiffres d'un numéro normalisé pour comparer deux téléphones.
 *
 * @param {string} tel
 * @returns {string}
 */
function normaliserTelPourComparaison(tel) {
  return normaliserTelephone(tel).replace(/\D/g, '');
}

/**
 * Vérifie si un domaine fait partie des 13 domaines officiels.
 *
 * @param {string} domaine
 * @returns {boolean}
 */
function estDomaineValide(domaine) {
  return getDomaines().includes(domaine);
}

/**
 * Valide le format d'une adresse email (via validator.js si disponible).
 *
 * @param {string} email
 * @returns {boolean}
 */
function estEmailValide(email) {
  const valMod = chargerOptionnel('../core/validator');
  if (valMod && typeof valMod.isValidEmail === 'function') {
    return valMod.isValidEmail(email);
  }
  return /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(String(email || ''));
}

/**
 * Valide un numéro de téléphone après normalisation (10 chiffres français ou format E.164).
 *
 * @param {string} tel
 * @returns {boolean}
 */
function estTelephoneValide(tel) {
  const norm = normaliserTelephone(tel);
  return /^0\d{9}$/.test(norm) || /^\+[1-9]\d{6,14}$/.test(norm);
}

/**
 * Valide une date au format strict JJ/MM/AA et retourne son timestamp UTC pour comparer l'ancienneté.
 *
 * @param {string} dateStr
 * @returns {{ valid: boolean, reason?: string, raw?: string, dateLongue?: string, timestamp?: number }}
 */
function validerDateCourte(dateStr) {
  const str = String(dateStr || '').trim();
  const m = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(str);
  if (!m) {
    return { valid: false, reason: `date "${str}" invalide (JJ/MM/AA attendu)` };
  }
  const jour = Number(m[1]);
  const mois = Number(m[2]);
  const annee = 2000 + Number(m[3]);
  const dt = new Date(Date.UTC(annee, mois - 1, jour));
  if (dt.getUTCFullYear() !== annee || dt.getUTCMonth() !== mois - 1 || dt.getUTCDate() !== jour) {
    return { valid: false, reason: `date "${str}" inexistante` };
  }
  return {
    valid: true,
    raw: `${m[1]}/${m[2]}/${m[3]}`,
    dateLongue: `${m[1]}/${m[2]}/${annee}`,
    timestamp: dt.getTime(),
  };
}

/**
 * Retourne la date du jour au format JJ/MM/AA pour horodater les notes vCard sans date.
 *
 * @param {Date} [now=new Date()]
 * @returns {string}
 */
function dateDuJourCourte(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${String(now.getFullYear()).slice(-2)}`;
}

/**
 * Découpe et valide le champ remarque ("JJ/MM/AA - texte; ...") en objets datés exploitables.
 *
 * @param {string} remarqueStr
 * @returns {{ remarques: Object[], erreurs: string[] }}
 */
function parserRemarques(remarqueStr) {
  const remarques = [];
  const erreurs = [];
  if (!remarqueStr || !String(remarqueStr).trim()) {
    return { remarques, erreurs };
  }
  for (const part of String(remarqueStr).split(';')) {
    const trim = part.trim();
    if (!trim) {
      erreurs.push('date "" invalide (JJ/MM/AA attendu)');
      continue;
    }
    const m = /^(\S+)\s+(:|-)\s+([\s\S]+)$/.exec(trim);
    if (!m) {
      const token = trim.split(/\s+/)[0] || trim;
      erreurs.push(`date "${token}" invalide (JJ/MM/AA attendu)`);
      continue;
    }
    const check = validerDateCourte(m[1]);
    if (!check.valid) {
      erreurs.push(check.reason);
      continue;
    }
    remarques.push({
      date: check.raw,
      sep: m[2],
      texte: m[3].trim(),
      dateLongue: check.dateLongue,
      timestamp: check.timestamp,
      brut: `${check.raw} ${m[2]} ${m[3].trim()}`,
    });
  }
  return { remarques, erreurs };
}

/**
 * Retourne la remarque la plus récente d'une fiche afin d'arbitrer les conflits de fusion.
 *
 * @param {Object} fiche
 * @returns {Object|null}
 */
function dateReferenceFiche(fiche) {
  const { remarques } = parserRemarques(fiche.remarque);
  if (remarques.length === 0) return null;
  return remarques.reduce((best, r) => (!best || r.timestamp > best.timestamp ? r : best), null);
}

/**
 * Fusionne les remarques de deux fiches sans doublons et les trie par ordre chronologique.
 *
 * @param {string} remarqueA
 * @param {string} remarqueB
 * @returns {{ liste: Object[], chaine: string }}
 */
function fusionnerRemarques(remarqueA, remarqueB) {
  const listeA = parserRemarques(remarqueA).remarques;
  const listeB = parserRemarques(remarqueB).remarques;
  const vues = new Set();
  const resultat = [];

  for (const r of [...listeA, ...listeB]) {
    const cle = `${r.date}|${normaliserTexte(r.texte)}`;
    if (!vues.has(cle)) {
      vues.add(cle);
      resultat.push(r);
    }
  }

  resultat.sort((a, b) => a.timestamp - b.timestamp);
  return {
    liste: resultat,
    chaine: resultat.map((r) => r.brut).join('; '),
  };
}

/**
 * Détermine si deux fiches désignent le même prospect selon les critères de SPEC_5
 * (aligné avec matcher.js et duplicateService.js) :
 * - Même nom + prénom + email
 * - Ou (si un email manque) même nom + prénom + téléphone (ou entreprise)
 *
 * @param {Object} f1
 * @param {Object} f2
 * @returns {{ match: boolean, critere: string|null }}
 */
function memeProspect(f1, f2) {
  const nom1 = normaliserTexte(f1.nom);
  const nom2 = normaliserTexte(f2.nom);
  if (!nom1 || nom1 !== nom2) return { match: false, critere: null };

  const pre1 = normaliserTexte(f1.prenom);
  const pre2 = normaliserTexte(f2.prenom);
  const mail1 = normaliserTexte(f1.email);
  const mail2 = normaliserTexte(f2.email);
  const ent1 = normaliserTexte(f1.entreprise);
  const ent2 = normaliserTexte(f2.entreprise);

  const tels1 = [normaliserTelPourComparaison(f1.telephone1), normaliserTelPourComparaison(f1.telephone2)].filter(Boolean);
  const tels2 = [normaliserTelPourComparaison(f2.telephone1), normaliserTelPourComparaison(f2.telephone2)].filter(Boolean);
  const memeTel = tels1.some((t) => tels2.includes(t));

  if (pre1 && pre2 && pre1 === pre2 && mail1 && mail2 && mail1 === mail2) {
    return { match: true, critere: 'nom, prénom, email' };
  }
  if ((!mail1 || !mail2) && pre1 && pre2 && pre1 === pre2) {
    if (memeTel) return { match: true, critere: 'nom, prénom, téléphone' };
    if (ent1 && ent2 && ent1 === ent2) return { match: true, critere: 'nom, prénom, entreprise' };
  }
  if (!pre1 || !pre2) {
    if (mail1 && mail2 && mail1 === mail2) return { match: true, critere: 'nom, email' };
    if (memeTel) return { match: true, critere: 'nom, téléphone' };
  }

  return { match: false, critere: null };
}

/**
 * Découpe le contenu brut en lignes (suppression du BOM UTF-8 et normalisation CRLF/LF).
 *
 * @param {string} contenu
 * @returns {string[]}
 */
function decouperLignes(contenu) {
  const lignes = String(contenu || '').replace(/^\uFEFF/, '').split(/\r\n|\n/);
  if (lignes.length > 0 && lignes[lignes.length - 1] === '') lignes.pop();
  return lignes;
}

/**
 * Vérifie les contraintes métier de chaque champ d'une fiche avant son intégration.
 *
 * @param {Object} fiche
 * @param {number} [ligneDebut=1]
 * @returns {Array<{ line: number, reason: string }>}
 */
function validerValeursFiche(fiche, ligneDebut = 1) {
  const erreurs = [];
  if (!fiche.domaine || !estDomaineValide(fiche.domaine)) {
    erreurs.push({ line: ligneDebut, reason: `domaine "${fiche.domaine || ''}" inconnu` });
  }
  if (!fiche.nom) erreurs.push({ line: ligneDebut, reason: 'champ Nom manquant' });
  if (!fiche.entreprise) erreurs.push({ line: ligneDebut, reason: 'champ Entreprise manquant' });
  if (!fiche.telephone1) {
    erreurs.push({ line: ligneDebut, reason: 'champ Téléphone1 manquant' });
  } else if (!estTelephoneValide(fiche.telephone1)) {
    erreurs.push({
      line: ligneDebut,
      reason: `Téléphone1 "${fiche.telephone1}" invalide (10 chiffres ou format international attendu)`,
    });
  }
  if (fiche.telephone2 && !estTelephoneValide(fiche.telephone2)) {
    erreurs.push({
      line: ligneDebut,
      reason: `Téléphone2 "${fiche.telephone2}" invalide (10 chiffres ou format international attendu)`,
    });
  }
  if (fiche.email && !estEmailValide(fiche.email)) {
    erreurs.push({
      line: ligneDebut,
      reason: `Email "${fiche.email}" invalide (adresse email attendue)`,
    });
  }
  const { erreurs: remErrs } = parserRemarques(fiche.remarque);
  for (const r of remErrs) {
    erreurs.push({ line: ligneDebut, reason: r });
  }
  return erreurs;
}

/**
 * Analyse un fichier .bp en séparant les erreurs structurelles bloquantes (fichier rejeté)
 * des erreurs de contenu par fiche (fiche refusée individuellement).
 *
 * @param {string} contenu
 * @returns {{ erreursStructurelles: Object[], enregistrements: Object[] }}
 */
function analyserFichierBp(contenu) {
  const lignes = decouperLignes(contenu);
  const erreursStructurelles = [];
  const enregistrements = [];
  let domaineCourant = null;
  let nbEnd = 0;

  const ORDRE_CHAMPS = [
    { cle: 'nom', libelle: 'Nom', optionnel: false },
    { cle: 'prenom', libelle: 'Prénom', optionnel: false },
    { cle: 'entreprise', libelle: 'Entreprise', optionnel: false },
    { cle: 'fonction', libelle: 'Fonction', optionnel: false },
    { cle: 'email', libelle: 'Email', optionnel: false },
    { cle: 'telephone1', libelle: 'Téléphone1', optionnel: false },
    { cle: 'telephone2', libelle: 'Téléphone2', optionnel: true },
    { cle: 'remarque', libelle: 'Remarque', optionnel: false },
  ];

  let i = 0;
  while (i < lignes.length) {
    const num = i + 1;
    const ligne = lignes[i];

    if (ligne.trim() === '') {
      i += 1;
      continue;
    }

    if (ligne.trim() === 'END') {
      nbEnd += 1;
      domaineCourant = null;
      i += 1;
      continue;
    }

    const mDom = /^###\s*Domaine\s*:\s*(.*)$/.exec(ligne);
    if (mDom) {
      const nomDom = mDom[1].trim();
      if (!estDomaineValide(nomDom)) {
        erreursStructurelles.push({ line: num, reason: `domaine "${nomDom}" inconnu` });
      }
      domaineCourant = nomDom;
      i += 1;
      continue;
    }

    if (/^Nom\s*:/.test(ligne)) {
      if (!domaineCourant) {
        erreursStructurelles.push({ line: num, reason: `ligne non reconnue : "${ligne}"` });
        i += 1;
        continue;
      }

      const fiche = {
        domaine: domaineCourant,
        nom: '',
        prenom: '',
        entreprise: '',
        fonction: '',
        email: '',
        telephone1: '',
        telephone2: '',
        remarque: '',
      };
      const startLine = num;
      let erreurStructFiche = false;

      for (const spec of ORDRE_CHAMPS) {
        if (i >= lignes.length) {
          if (!spec.optionnel) {
            erreursStructurelles.push({ line: lignes.length, reason: `champ ${spec.libelle} manquant` });
            erreurStructFiche = true;
          }
          break;
        }
        const lCur = lignes[i];
        const reChamp = new RegExp(`^${spec.libelle}\\s*:(.*)$`);
        const mChamp = reChamp.exec(lCur);
        if (!mChamp) {
          if (spec.optionnel) continue;
          erreursStructurelles.push({ line: i + 1, reason: `champ ${spec.libelle} manquant` });
          erreurStructFiche = true;
          break;
        }
        const val = mChamp[1].trim();
        if ((spec.cle === 'telephone1' || spec.cle === 'telephone2') && val) {
          fiche[spec.cle] = estTelephoneValide(val) ? normaliserTelephone(val) : val;
        } else {
          fiche[spec.cle] = val;
        }
        i += 1;
      }

      if (!erreurStructFiche) {
        const erreursFiche = validerValeursFiche(fiche, startLine);
        enregistrements.push({ fiche, erreurs: erreursFiche, startLine });
      }
      continue;
    }

    erreursStructurelles.push({ line: num, reason: `ligne non reconnue : "${ligne}"` });
    i += 1;
  }

  if (nbEnd === 0) {
    erreursStructurelles.push({ line: Math.max(1, lignes.length), reason: 'END manquant' });
  }

  return { erreursStructurelles, enregistrements };
}

/**
 * Décode une chaîne Quoted-Printable (=XX) vers UTF-8.
 *
 * @param {string} str
 * @returns {string}
 */
function decoderQuotedPrintableUtf8(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(str.slice(i + 1, i + 3))) {
      bytes.push(parseInt(str.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      for (const b of Buffer.from(str[i], 'utf8')) bytes.push(b);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * Déséchappe les séquences spéciales vCard (\n, \\, \,, \;).
 *
 * @param {string} str
 * @returns {string}
 */
function desecrireVcard(str) {
  let out = '';
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === '\\' && i + 1 < str.length) {
      const nxt = str[i + 1];
      if (nxt === 'n' || nxt === 'N') { out += '\n'; i += 1; continue; }
      if (nxt === '\\' || nxt === ',' || nxt === ';') { out += nxt; i += 1; continue; }
    }
    out += str[i];
  }
  return out;
}

/**
 * Décode les caractères échappés RFC 6868 dans les paramètres de propriétés vCard.
 *
 * @param {string} str
 * @returns {string}
 */
function decoderParamVcard(str) {
  return String(str).replace(/\^(n|N|'|\^)/g, (_, ch) => {
    if (ch === 'n' || ch === 'N') return '\n';
    if (ch === "'") return '"';
    return '^';
  });
}

/**
 * Découpe une chaîne vCard selon un délimiteur en ignorant les occurrences précédées d'un '\'.
 *
 * @param {string} str
 * @param {string} delim
 * @returns {string[]}
 */
function splitNonEchappe(str, delim) {
  const res = [];
  let cur = '';
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === '\\' && i + 1 < str.length) {
      cur += str[i] + str[i + 1];
      i += 1;
    } else if (str[i] === delim) {
      res.push(cur);
      cur = '';
    } else {
      cur += str[i];
    }
  }
  res.push(cur);
  return res;
}

/**
 * Déplie les lignes continuées RFC 6350 et Quoted-Printable d'un fichier .vcf.
 *
 * @param {string} contenu
 * @returns {Array<{ text: string, line: number }>}
 */
function deplierVcard(contenu) {
  const brutes = decouperLignes(contenu);
  const depliees = [];
  let i = 0;
  while (i < brutes.length) {
    let text = brutes[i];
    const line = i + 1;
    i += 1;
    while (i < brutes.length && (brutes[i].startsWith(' ') || brutes[i].startsWith('\t'))) {
      text += brutes[i].slice(1);
      i += 1;
    }
    const colon = text.indexOf(':');
    const isQp = colon >= 0 && /QUOTED-PRINTABLE/i.test(text.slice(0, colon));
    if (isQp) {
      while (text.endsWith('=') && i < brutes.length) {
        text = text.slice(0, -1) + brutes[i];
        i += 1;
      }
    }
    depliees.push({ text, line });
  }
  return depliees;
}

/**
 * Analyse un fichier vCard (.vcf) et extrait chaque carte avec ses erreurs individuelles.
 *
 * @param {string} contenu
 * @param {Date} [now=new Date()]
 * @returns {{ erreursStructurelles: Object[], cartes: Object[] }}
 */
function analyserFichierVcard(contenu, now = new Date()) {
  const lignes = deplierVcard(contenu);
  const erreursStructurelles = [];
  const cartes = [];
  const today = dateDuJourCourte(now);

  let i = 0;
  while (i < lignes.length) {
    if (lignes[i].text.trim() === '') { i += 1; continue; }
    if (!/^BEGIN:VCARD$/i.test(lignes[i].text.trim())) {
      erreursStructurelles.push({ line: lignes[i].line, reason: `ligne non reconnue : "${lignes[i].text}"` });
      i += 1;
      continue;
    }
    const startLine = lignes[i].line;
    i += 1;
    if (i >= lignes.length || !/^VERSION:(2\.1|3\.0|4\.0)$/i.test(lignes[i].text.trim())) {
      erreursStructurelles.push({
        line: i < lignes.length ? lignes[i].line : startLine,
        reason: i < lignes.length ? `ligne non reconnue : "${lignes[i].text}"` : 'END:VCARD manquant',
      });
      while (i < lignes.length && !/^END:VCARD$/i.test(lignes[i].text.trim())) i += 1;
      if (i < lignes.length) i += 1;
      continue;
    }
    i += 1;

    let finTrouvee = false;
    let fn = '';
    let nom = '';
    let prenom = '';
    let entreprise = '';
    let fonction = '';
    let hasFN = false;
    let hasN = false;
    const emails = [];
    const tels = [];
    const notes = [];
    const categories = [];
    const erreursCarte = [];

    while (i < lignes.length) {
      const entry = lignes[i];
      if (/^END:VCARD$/i.test(entry.text.trim())) {
        finTrouvee = true;
        i += 1;
        break;
      }
      if (/^BEGIN:VCARD$/i.test(entry.text.trim())) {
        erreursStructurelles.push({ line: entry.line, reason: 'END:VCARD manquant' });
        break;
      }

      let inQuotes = false;
      let colonIdx = -1;
      for (let c = 0; c < entry.text.length; c += 1) {
        if (entry.text[c] === '"') inQuotes = !inQuotes;
        else if (entry.text[c] === ':' && !inQuotes) { colonIdx = c; break; }
      }
      if (colonIdx <= 0) {
        erreursStructurelles.push({ line: entry.line, reason: `ligne non reconnue : "${entry.text}"` });
        i += 1;
        continue;
      }

      const gauche = entry.text.slice(0, colonIdx);
      const brut = entry.text.slice(colonIdx + 1);
      const segs = gauche.split(';');
      let prop = segs[0].toUpperCase();
      if (prop.includes('.')) prop = prop.split('.').pop();

      const types = [];
      let isQp = false;
      for (let p = 1; p < segs.length; p += 1) {
        const param = segs[p].trim();
        const eq = param.indexOf('=');
        if (eq === -1) {
          if (param.toUpperCase() === 'QUOTED-PRINTABLE') isQp = true;
          else types.push(param.toUpperCase());
        } else {
          const pName = param.slice(0, eq).toUpperCase();
          const pVal = decoderParamVcard(param.slice(eq + 1).replace(/^"|"$/g, ''));
          if (pName === 'TYPE') pVal.split(',').forEach((t) => types.push(t.trim().toUpperCase()));
          if (pName === 'ENCODING' && pVal.toUpperCase() === 'QUOTED-PRINTABLE') isQp = true;
        }
      }

      const decode = (v) => (isQp ? decoderQuotedPrintableUtf8(v) : v);

      if (prop === 'FN') {
        hasFN = true;
        fn = desecrireVcard(decode(brut)).trim();
      } else if (prop === 'N') {
        hasN = true;
        const parts = splitNonEchappe(brut, ';').map((p) => desecrireVcard(decode(p)).trim());
        nom = parts[0] || '';
        prenom = parts[1] || '';
      } else if (prop === 'ORG') {
        const parts = splitNonEchappe(decode(brut), ';').map((p) => desecrireVcard(p).trim()).filter(Boolean);
        entreprise = parts[0] || '';
      } else if (prop === 'TITLE') {
        fonction = desecrireVcard(decode(brut)).trim();
      } else if (prop === 'EMAIL') {
        emails.push({ val: desecrireVcard(decode(brut)).trim(), types, line: entry.line });
      } else if (prop === 'TEL') {
        tels.push({ val: decode(brut).trim(), types, line: entry.line });
      } else if (prop === 'NOTE') {
        notes.push({ val: desecrireVcard(decode(brut)), line: entry.line });
      } else if (prop === 'CATEGORIES') {
        splitNonEchappe(brut, ',').forEach((c) => {
          const v = desecrireVcard(decode(c)).trim();
          if (v) categories.push(v);
        });
      }
      i += 1;
    }

    if (!finTrouvee) {
      erreursStructurelles.push({ line: startLine, reason: 'END:VCARD manquant' });
      continue;
    }

    if (!hasFN) erreursCarte.push({ line: startLine, reason: 'champ FN manquant' });
    if (!hasN) erreursCarte.push({ line: startLine, reason: 'champ N manquant' });

    // Sélectionne l'email WORK en priorité, sinon le premier email disponible
    let email = '';
    if (emails.length > 0) {
      const choisi = emails.find((e) => e.types.includes('WORK')) || emails[0];
      email = choisi.val;
      if (email && !estEmailValide(email)) {
        erreursCarte.push({ line: choisi.line, reason: `EMAIL "${email}" invalide (adresse email attendue)` });
      }
    }

    // Sélectionne Téléphone1 (WORK prioritaire) et Téléphone2 (CELL prioritaire parmi les restants)
    let telephone1 = '';
    let telephone2 = '';
    if (tels.length > 0) {
      const idxWork = tels.findIndex((t) => t.types.includes('WORK'));
      const i1 = idxWork !== -1 ? idxWork : 0;
      const t1 = tels[i1];
      telephone1 = normaliserTelephone(t1.val);
      if (!estTelephoneValide(telephone1)) {
        erreursCarte.push({ line: t1.line, reason: `TEL "${t1.val}" invalide (10 chiffres ou format international attendu)` });
      }
      const restants = tels.filter((_, idx) => idx !== i1);
      if (restants.length > 0) {
        const t2 = restants.find((t) => t.types.includes('CELL')) || restants[0];
        telephone2 = normaliserTelephone(t2.val);
        if (!estTelephoneValide(telephone2)) {
          erreursCarte.push({ line: t2.line, reason: `TEL "${t2.val}" invalide (10 chiffres ou format international attendu)` });
        }
      }
    }

    // Convertit chaque ligne NOTE en remarque datée "JJ/MM/AA - texte"
    const remParts = [];
    for (const n of notes) {
      for (const l of n.val.split(/\r\n|\n/)) {
        const t = l.trim();
        if (!t) continue;
        const mDate = /^(\d{2}\/\d{2}\/\d{2})\s+(:|-)\s+([\s\S]+)$/.exec(t);
        if (mDate) {
          const check = validerDateCourte(mDate[1]);
          if (!check.valid) erreursCarte.push({ line: n.line, reason: check.reason });
          else remParts.push(`${check.raw} ${mDate[2]} ${mDate[3].replace(/;/g, ',').trim()}`);
        } else {
          remParts.push(`${today} - ${t.replace(/;/g, ',')}`);
        }
      }
    }

    const domaine = categories.find((c) => estDomaineValide(c)) || '';
    if (!nom) erreursCarte.push({ line: startLine, reason: 'champ Nom manquant' });
    if (!entreprise) erreursCarte.push({ line: startLine, reason: 'champ Entreprise manquant' });
    if (!telephone1 && tels.length === 0) erreursCarte.push({ line: startLine, reason: 'champ Téléphone1 manquant' });

    cartes.push({
      fn,
      fiche: {
        domaine,
        nom,
        prenom,
        entreprise,
        fonction,
        email,
        telephone1,
        telephone2,
        remarque: remParts.join('; '),
      },
      erreurs: erreursCarte,
      startLine,
    });
  }

  if (cartes.length === 0 && erreursStructurelles.length === 0) {
    erreursStructurelles.push({ line: 1, reason: 'END:VCARD manquant' });
  }

  return { erreursStructurelles, cartes };
}

/**
 * Compare deux fiches doublons, complète automatiquement les champs manquants
 * et identifie les champs en conflit en proposant la valeur de la fiche la plus récente.
 *
 * @param {Object} existante
 * @param {Object} entrante
 * @returns {Object} Résultat de l'analyse de fusion
 */
function analyserFusion(existante, entrante) {
  const d1 = dateReferenceFiche(existante);
  const d2 = dateReferenceFiche(entrante);
  const ts1 = d1 ? d1.timestamp : -Infinity;
  const ts2 = d2 ? d2.timestamp : -Infinity;
  const prefererEntrante = ts2 >= ts1;

  const conflits = [];
  const valeursCompletes = {};

  for (const ch of CHAMPS_FUSION) {
    const v1 = (existante[ch.cle] || '').trim();
    const v2 = (entrante[ch.cle] || '').trim();

    if (!v1 && !v2) { valeursCompletes[ch.cle] = ''; continue; }
    if (!v1 && v2) { valeursCompletes[ch.cle] = v2; continue; }
    if (v1 && !v2) { valeursCompletes[ch.cle] = v1; continue; }

    const n1 = ch.type === 'tel' ? normaliserTelPourComparaison(v1) : normaliserTexte(v1);
    const n2 = ch.type === 'tel' ? normaliserTelPourComparaison(v2) : normaliserTexte(v2);

    if (n1 === n2) {
      valeursCompletes[ch.cle] = prefererEntrante ? v2 : v1;
    } else {
      const proposee = prefererEntrante ? v2 : v1;
      valeursCompletes[ch.cle] = proposee;
      conflits.push({ cle: ch.cle, libelle: ch.libelle, val1: v1, val2: v2, proposee });
    }
  }

  const remarquesFusion = fusionnerRemarques(existante.remarque, entrante.remarque);

  return {
    aConflit: conflits.length > 0,
    conflits,
    valeursCompletes,
    remarqueFusionnee: remarquesFusion.chaine,
    nbRemarques: remarquesFusion.liste.length,
    date1Longue: d1 ? d1.dateLongue : 'aucun',
    date2Longue: d2 ? d2.dateLongue : 'aucun',
  };
}

/**
 * Construit le libellé d'affichage "Nom Prénom" d'une fiche.
 *
 * @param {Object} fiche
 * @param {string} [fallbackFn='']
 * @returns {string}
 */
function libelleContact(fiche, fallbackFn = '') {
  return [fiche.nom, fiche.prenom].filter(Boolean).join(' ').trim() || fallbackFn || '(sans nom)';
}

/**
 * Formate le menu numéroté (1..13) affiché à l'utilisateur lorsqu'une vCard n'a pas de domaine.
 *
 * @param {Object} fiche
 * @param {string} [fallbackFn='']
 * @returns {string}
 */
function formaterQuestionDomaine(fiche, fallbackFn = '') {
  const DOMAINES = getDomaines();
  const lignes = [
    `Contact sans domaine : ${libelleContact(fiche, fallbackFn)} - ${fiche.telephone1 || '(aucun téléphone)'} - ${fiche.entreprise || '(aucune entreprise)'}`,
  ];
  DOMAINES.forEach((d, idx) => lignes.push(`  ${idx + 1}. ${d}`));
  return lignes.join('\n');
}

/**
 * Formate le récapitulatif d'un conflit de doublon détecté lors de l'importation.
 *
 * @param {Object} existante
 * @param {Object} entrante
 * @param {string} critere
 * @param {Object} analyse
 * @returns {string}
 */
function formaterConflit(existante, entrante, critere, analyse) {
  const l1 = `${libelleContact(existante)} - ${existante.entreprise || '(aucune entreprise)'}`;
  const l2 = `${libelleContact(entrante)} - ${entrante.entreprise || '(aucune entreprise)'}`;
  const lignes = [
    `Conflit - ${existante.domaine} (critère : ${critere})`,
    `  [1] ${l1} - dernier contact : ${analyse.date1Longue}`,
    `  [2] ${l2} - dernier contact : ${analyse.date2Longue}`,
    '  Champs différents :',
  ];
  for (const c of analyse.conflits) {
    lignes.push(`    ${c.libelle} : [1] ${c.val1} | [2] ${c.val2} -> proposé : ${c.proposee}`);
  }
  lignes.push(`  Remarques : ${analyse.nbRemarques} conservée(s)`);
  return lignes.join('\n');
}

/**
 * Formate le bilan final affiché après l'importation d'un ou plusieurs fichiers.
 *
 * @param {Object} stats
 * @returns {string}
 */
function formaterResumeImport(stats) {
  const lignes = [
    `${stats.lus} contacts lus : ${stats.ajoutes} ajoutés, ${stats.completes} complétés, ${stats.ignores} ignorés, ${stats.refuses} refusés`,
  ];
  for (const r of stats.refusDetails) {
    lignes.push(`Refusé : ${r.label} - ${r.explication}`);
  }
  if (stats.conflitsReportes > 0) {
    lignes.push(`${stats.conflitsReportes} conflit(s) à traiter avec la commande doublons (SPEC_5).`);
  }
  lignes.push('Base de travail mise à jour.');
  return lignes.join('\n');
}

/**
 * Regroupe une liste plate de fiches par domaine officiel au format attendu par db.save().
 *
 * @param {Object[]} fiches
 * @returns {Object.<string, Object[]>}
 */
function grouperParDomaine(fiches) {
  const data = {};
  for (const d of getDomaines()) data[d] = [];
  for (const f of fiches) {
    if (!data[f.domaine]) data[f.domaine] = [];
    data[f.domaine].push(f);
  }
  return data;
}

/**
 * Charge l'ensemble des fiches existantes depuis l'instance Database en une liste plate.
 *
 * @param {Object} db
 * @returns {Object[]}
 */
function chargerBaseEnListe(db) {
  if (!db) return [];
  if (typeof db.readRaw === 'function') {
    const { enregistrements } = analyserFichierBp(db.readRaw());
    return enregistrements.map((e) => ({ ...e.fiche }));
  }
  if (typeof db.load === 'function') {
    const res = db.load();
    if (Array.isArray(res)) return res.map((f) => ({ ...f }));
    if (res && typeof res === 'object') return Object.values(res).flat().map((f) => ({ ...f }));
  }
  return [];
}

/**
 * Crée une interface readline console réutilisable pour les interactions CLI.
 *
 * @returns {{ ask: Function, close: Function }}
 */
function creerPrompteurConsole() {
  let rl = null;
  const queue = [];
  const waiters = [];
  let closed = false;

  function ensure() {
    if (rl) return;
    rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: Boolean(process.stdin.isTTY),
    });
    rl.on('line', (line) => {
      if (waiters.length > 0) waiters.shift().resolve(line);
      else queue.push(line);
    });
    rl.on('close', () => {
      closed = true;
      while (waiters.length > 0) waiters.shift().reject(new Error('Entrée interrompue.'));
    });
  }

  return {
    ask: (q) => {
      ensure();
      process.stdout.write(q);
      if (queue.length > 0) return Promise.resolve(queue.shift());
      if (closed) return Promise.reject(new Error('Entrée interrompue.'));
      return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
    },
    close: () => {
      if (rl) { rl.close(); rl = null; }
    },
  };
}

/**
 * Point d'entrée principal de la commande "registre importer".
 * Vérifie tous les fichiers avant modification (transactionnel), intègre les fiches valides,
 * gère les doublons interactivement, sauvegarde la base et journalise chaque fichier importé.
 *
 * @param {Object} db - Instance Database
 * @param {Object} journal - Instance Journal
 * @param {string|string[]} fichiers - Chemin(s) vers les fichiers .bp ou .vcf à importer
 * @param {Object} [options={}]
 * @returns {Promise<Object>}
 */
async function importerFichiers(db, journal, fichiers, options = {}) {
  const listeFichiers = Array.isArray(fichiers) ? fichiers : [fichiers];
  const now = options.now instanceof Date ? options.now : new Date();
  const commercial =
    typeof options.commercial === 'string' && options.commercial.trim()
      ? options.commercial.trim()
      : null;

  const promptExterne = typeof options.prompt === 'function';
  const prompteurCli = promptExterne ? null : creerPrompteurConsole();
  const demander = promptExterne ? options.prompt : prompteurCli.ask;
  const afficher =
    typeof options.output === 'function'
      ? options.output
      : options.silent
        ? () => {}
        : console.log;

  // Étape 1 : Contrôle préalable de tous les fichiers (aucune modification si un fichier est invalide)
  const analyses = [];
  for (const fp of listeFichiers) {
    if (!fp || !fs.existsSync(fp)) {
      const msg = `Erreur : fichier introuvable "${fp}".`;
      if (!options.silent) {
        afficher(msg);
        process.exitCode = 1;
      }
      return { success: false, aborted: true, message: msg, errors: [{ line: 1, reason: msg }] };
    }
    const ext = path.extname(fp).toLowerCase();
    if (ext !== '.bp' && ext !== '.vcf') {
      const msg = `Erreur : le fichier "${fp}" n'est ni un .bp ni un .vcf.`;
      if (!options.silent) {
        afficher(msg);
        process.exitCode = 1;
      }
      return { success: false, aborted: true, message: msg, errors: [{ line: 1, reason: msg }] };
    }
    const contenu = fs.readFileSync(fp, 'utf8');
    const parsed = ext === '.bp' ? analyserFichierBp(contenu) : analyserFichierVcard(contenu, now);
    if (parsed.erreursStructurelles.length > 0) {
      const msg = [
        ...parsed.erreursStructurelles.map((e) => `Ligne ${e.line} : ${e.reason}`),
        `${parsed.erreursStructurelles.length} erreur(s), fichier non valide.`,
      ].join('\n');
      if (!options.silent) {
        afficher(msg);
        process.exitCode = 1;
      }
      return { success: false, aborted: true, message: msg, errors: parsed.erreursStructurelles };
    }
    analyses.push({ fp, ext, parsed });
  }

  // Vérifie que le journal est accessible en écriture avant de modifier la base
  if (journal && typeof journal.ensureWritable === 'function') {
    journal.ensureWritable();
  }

  const baseTravail = chargerBaseEnListe(db);
  const stats = {
    lus: 0,
    ajoutes: 0,
    completes: 0,
    ignores: 0,
    refuses: 0,
    conflitsReportes: 0,
    refusDetails: [],
  };
  const comptesParFichier = [];
  const DOMAINES = getDomaines();

  try {
    for (const item of analyses) {
      let integresFichier = 0;

      // Intègre une fiche valide dans baseTravail avec détection et résolution de doublon
      const integrerFiche = async (entrante) => {
        let idxMatch = -1;
        let critere = null;
        for (let k = 0; k < baseTravail.length; k += 1) {
          if (baseTravail[k].domaine !== entrante.domaine) continue;
          const m = memeProspect(baseTravail[k], entrante);
          if (m.match) {
            idxMatch = k;
            critere = m.critere;
            break;
          }
        }

        // Aucun doublon trouvé : ajout direct
        if (idxMatch === -1) {
          baseTravail.push({ ...entrante });
          stats.ajoutes += 1;
          integresFichier += 1;
          return;
        }

        // Doublon trouvé : fusion silencieuse s'il n'y a aucun conflit de valeurs
        const existante = baseTravail[idxMatch];
        const analyse = analyserFusion(existante, entrante);

        if (!analyse.aConflit) {
          for (const ch of CHAMPS_FUSION) existante[ch.cle] = analyse.valeursCompletes[ch.cle];
          existante.remarque = analyse.remarqueFusionnee;
          stats.completes += 1;
          integresFichier += 1;
          return;
        }

        // Doublon avec conflit : demande d'arbitrage interactif [V / M / P / D]
        afficher(formaterConflit(existante, entrante, critere, analyse));
        let choix = null;
        while (!choix) {
          const rep = String((await demander('Choix [V]alider / [M]odifier / [P]as un doublon / [D]écider plus tard : ')) || '')
            .trim()
            .toUpperCase();
          if (['V', 'M', 'P', 'D'].includes(rep)) choix = rep;
          else afficher('Choix invalide. Répondez V, M, P ou D.');
        }

        if (choix === 'V') {
          for (const ch of CHAMPS_FUSION) existante[ch.cle] = analyse.valeursCompletes[ch.cle];
          existante.remarque = analyse.remarqueFusionnee;
          stats.completes += 1;
          integresFichier += 1;
        } else if (choix === 'M') {
          const modifiees = { ...analyse.valeursCompletes };
          while (true) {
            const saisieChamp = String(
              (await demander('Libellé du champ à modifier (vide pour terminer) : ')) || ''
            ).trim();
            if (!saisieChamp) break;
            const ch = CHAMPS_FUSION.find(
              (c) => normaliserTexte(c.libelle) === normaliserTexte(saisieChamp) || c.cle === normaliserTexte(saisieChamp)
            );
            if (!ch) { afficher(`Champ "${saisieChamp}" inconnu.`); continue; }
            while (true) {
              let val = String((await demander(`Nouvelle valeur pour ${ch.libelle} : `)) || '').trim();
              if (ch.obligatoire && !val) { afficher(`${ch.libelle} obligatoire.`); continue; }
              if (ch.type === 'tel' && val) {
                val = normaliserTelephone(val);
                if (!estTelephoneValide(val)) { afficher(`${ch.libelle} invalide.`); continue; }
              }
              if (ch.type === 'email' && val && !estEmailValide(val)) {
                afficher('Adresse email invalide.');
                continue;
              }
              modifiees[ch.cle] = val;
              break;
            }
          }
          for (const ch of CHAMPS_FUSION) existante[ch.cle] = modifiees[ch.cle];
          existante.remarque = analyse.remarqueFusionnee;
          stats.completes += 1;
          integresFichier += 1;
        } else if (choix === 'P') {
          baseTravail.push({ ...entrante });
          stats.ajoutes += 1;
          integresFichier += 1;
        } else if (choix === 'D') {
          baseTravail.push({ ...entrante });
          stats.ajoutes += 1;
          stats.conflitsReportes += 1;
          integresFichier += 1;
        }
      };

      // Traitement des enregistrements d'un fichier .bp
      if (item.ext === '.bp') {
        for (const enr of item.parsed.enregistrements) {
          stats.lus += 1;
          if (enr.erreurs.length > 0) {
            stats.refuses += 1;
            stats.refusDetails.push({
              label: libelleContact(enr.fiche),
              explication: enr.erreurs[0].reason,
            });
            continue;
          }
          await integrerFiche(enr.fiche);
        }
      } else {
        // Traitement des cartes d'un fichier .vcf (attribution interactive du domaine si manquant)
        for (const carte of item.parsed.cartes) {
          stats.lus += 1;
          const fiche = { ...carte.fiche };

          if (!fiche.domaine || !estDomaineValide(fiche.domaine)) {
            afficher(formaterQuestionDomaine(fiche, carte.fn));
            let numDom = null;
            while (numDom === null) {
              const rep = String((await demander('Numéro du domaine (0 = ignorer) : ')) || '').trim();
              if (/^(0|[1-9]|1[0-3])$/.test(rep)) numDom = Number(rep);
              else afficher(`Choix invalide "${rep}". Entrez un numéro entre 0 et ${DOMAINES.length}.`);
            }
            if (numDom === 0) {
              stats.ignores += 1;
              continue;
            }
            fiche.domaine = DOMAINES[numDom - 1];
          }

          const erreurs = carte.erreurs.length > 0 ? carte.erreurs : validerValeursFiche(fiche, carte.startLine);
          if (erreurs.length > 0) {
            stats.refuses += 1;
            stats.refusDetails.push({
              label: libelleContact(fiche, carte.fn),
              explication: erreurs[0].reason,
            });
            continue;
          }
          await integrerFiche(fiche);
        }
      }

      comptesParFichier.push({ fp: item.fp, nbFiches: integresFichier });
    }
  } finally {
    if (prompteurCli) prompteurCli.close();
  }

  // Étape 3 : Sauvegarde atomique de la base mise à jour et écriture dans le journal
  if (db && typeof db.save === 'function') {
    db.save(grouperParDomaine(baseTravail));
  }

  const journalEntries = [];
  if (journal && typeof journal.append === 'function') {
    for (const c of comptesParFichier) {
      journalEntries.push(
        journal.append({
          operation: 'import',
          commercial,
          fichier: c.fp,
          nbFiches: c.nbFiches,
        })
      );
    }
  }

  const message = formaterResumeImport(stats);
  if (!options.silent) afficher(message);

  return {
    success: true,
    aborted: false,
    stats,
    fiches: baseTravail,
    journalEntries,
    message,
  };
}

module.exports = {
  memeProspect,
  analyserFusion,
  fusionnerRemarques,
  formaterQuestionDomaine,
  formaterConflit,
  formaterResumeImport,
  importerFichiers,
};
