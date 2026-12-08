'use strict';

/**
 * Parseur et validateur de fichiers vCard (.vcf) vers le modèle de fiche prospect du projet.
 * Gère les versions 2.1, 3.0 et 4.0, le dépliage des lignes (RFC 6350), le décodage
 * QUOTED-PRINTABLE, ainsi que l'extraction prioritaire des coordonnées professionnelles.
 */

const { DOMAINES_OFFICIELS } = require('../models/Database');
const { normalizePhone } = require('./normalizer');
const { isValidEmail, isValidPhone } = require('./validator');

/**
 * Décode une chaîne encodée en Quoted-Printable (ex. "=C3=A9" -> "é") en UTF-8.
 *
 * @param {string} str - Chaîne brute encodée
 * @returns {string} Chaîne décodée en UTF-8
 */
function decodeQuotedPrintable(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(str.slice(i + 1, i + 3))) {
      bytes.push(parseInt(str.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const buf = Buffer.from(str[i], 'utf8');
      for (const b of buf) bytes.push(b);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/**
 * Déséchappe les caractères spéciaux vCard (\n, \,, \;, \\).
 *
 * @param {string} str
 * @returns {string}
 */
function unescapeVcardText(str) {
  return String(str)
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

/**
 * Décode les séquences d'échappement RFC 6868 dans les paramètres vCard (^n, ^', ^^).
 *
 * @param {string} str
 * @returns {string}
 */
function decodeParamValue(str) {
  return String(str)
    .replace(/\^n/g, '\n')
    .replace(/\^'/g, '"')
    .replace(/\^\^/g, '^');
}

/**
 * Déplie les lignes continuées sur la ligne suivante (commençant par un espace ou une tabulation,
 * ou coupées par un '=' final en Quoted-Printable) tout en conservant le numéro de ligne d'origine.
 *
 * @param {string} rawContent - Contenu brut du fichier .vcf
 * @returns {Array<{ lineNum: number, text: string, isQp: boolean }>}
 */
function unfoldLines(rawContent) {
  const rawLines = String(rawContent).replace(/\r\n/g, '\n').split('\n');
  const unfolded = [];

  for (let i = 0; i < rawLines.length; i++) {
    const lineNum = i + 1;
    const line = rawLines[i];

    if (unfolded.length > 0) {
      const prev = unfolded[unfolded.length - 1];
      // Continuation standard RFC (espace ou tabulation en début de ligne)
      if (line.startsWith(' ') || line.startsWith('\t')) {
        prev.text += line.slice(1);
        continue;
      }
      // Continuation d'une ligne Quoted-Printable terminée par un '=' doux
      if (prev.isQp && prev.text.endsWith('=')) {
        prev.text = prev.text.slice(0, -1) + line;
        continue;
      }
    }

    const isQp = /ENCODING=QUOTED-PRINTABLE/i.test(line);
    unfolded.push({ lineNum, text: line, isQp });
  }

  return unfolded;
}

/**
 * Découpe une chaîne selon un délimiteur (';' ou ',') en ignorant les occurrences échappées par '\'.
 *
 * @param {string} str
 * @param {string} delimiter
 * @returns {string[]}
 */
function splitUnescaped(str, delimiter) {
  const parts = [];
  let current = '';
  let escaped = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (escaped) {
      current += '\\' + ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === delimiter) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

/**
 * Retourne la date du jour au format court "JJ/MM/AA" pour horodater les notes importées sans date.
 *
 * @returns {string}
 */
function formatTodayShort() {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
}

/**
 * Analyse le contenu d'un fichier .vcf (pouvant contenir une ou plusieurs vCards)
 * et retourne les fiches extraites ainsi que les éventuelles erreurs de format.
 *
 * @param {string} content - Contenu brut du fichier .vcf
 * @returns {{
 *   valid: boolean,
 *   errors: Array<{ line: number, reason: string }>,
 *   cards: Array<{ fiche: Object, categories: string[], errors: Array<{ line: number, reason: string }> }>
 * }}
 */
function parseVcard(content) {
  const errors = [];
  const cards = [];

  if (!content || String(content).trim() === '') {
    return { valid: false, errors: [{ line: 1, reason: 'contenu vide' }], cards };
  }

  const lines = unfoldLines(content);
  let currentCard = null;
  let hasVersion = false;

  for (const { lineNum, text } of lines) {
    if (text.trim() === '') continue;

    const upper = text.trim().toUpperCase();

    // 1. Ouverture d'un bloc BEGIN:VCARD
    if (upper === 'BEGIN:VCARD') {
      if (currentCard !== null) {
        errors.push({ line: lineNum, reason: 'END:VCARD manquant' });
      }
      currentCard = {
        startLine: lineNum,
        fn: '',
        n: null,
        org: '',
        title: '',
        emails: [],
        tels: [],
        notes: [],
        categories: [],
        cardErrors: []
      };
      hasVersion = false;
      continue;
    }

    // 2. Clôture d'un bloc END:VCARD et construction de la fiche prospect
    if (upper === 'END:VCARD') {
      if (currentCard === null) {
        errors.push({ line: lineNum, reason: `ligne non reconnue : "${text}"` });
        continue;
      }
      if (!hasVersion) {
        errors.push({ line: currentCard.startLine, reason: 'champ VERSION manquant' });
      }
      if (!currentCard.fn) {
        errors.push({ line: lineNum, reason: 'champ FN manquant' });
      }
      if (!currentCard.n) {
        errors.push({ line: lineNum, reason: 'champ N manquant' });
      }

      const fiche = buildFicheFromCard(currentCard);
      cards.push({
        fiche,
        categories: currentCard.categories,
        errors: currentCard.cardErrors
      });
      currentCard = null;
      continue;
    }

    if (currentCard === null) {
      errors.push({ line: lineNum, reason: `ligne non reconnue : "${text}"` });
      continue;
    }

    // 3. Analyse d'une propriété "PROPRIETE;PARAM1=VAL1:valeur"
    const colonIdx = text.indexOf(':');
    if (colonIdx === -1) {
      errors.push({ line: lineNum, reason: `ligne non reconnue : "${text}"` });
      continue;
    }

    const propPart = text.slice(0, colonIdx);
    let rawValue = text.slice(colonIdx + 1);

    // Retire un éventuel préfixe de groupe Apple/iOS (ex. "item1.TEL" -> "TEL")
    const propSegments = propPart.split(';');
    let propName = propSegments[0].toUpperCase();
    if (propName.includes('.')) {
      propName = propName.split('.').pop();
    }

    // Extraction des paramètres TYPE (WORK, CELL, HOME...) et ENCODING
    const types = [];
    let isQp = false;
    for (let p = 1; p < propSegments.length; p++) {
      const param = decodeParamValue(propSegments[p].trim());
      const eqIdx = param.indexOf('=');
      if (eqIdx !== -1) {
        const pName = param.slice(0, eqIdx).toUpperCase();
        const pVal = param.slice(eqIdx + 1).replace(/^"|"$/g, '');
        if (pName === 'TYPE') {
          pVal.split(',').forEach((t) => types.push(t.trim().toUpperCase()));
        } else if (pName === 'ENCODING' && pVal.toUpperCase() === 'QUOTED-PRINTABLE') {
          isQp = true;
        }
      } else {
        const upParam = param.toUpperCase();
        if (upParam === 'QUOTED-PRINTABLE') {
          isQp = true;
        } else {
          types.push(upParam);
        }
      }
    }

    if (isQp) {
      rawValue = decodeQuotedPrintable(rawValue);
    }

    // 4. Traitement des propriétés vCard reconnues
    if (propName === 'VERSION') {
      const v = rawValue.trim();
      if (!['2.1', '3.0', '4.0'].includes(v)) {
        errors.push({ line: lineNum, reason: `version vCard "${v}" non supportée` });
      }
      hasVersion = true;
    } else if (propName === 'FN') {
      currentCard.fn = unescapeVcardText(rawValue).trim();
    } else if (propName === 'N') {
      // Structure N : Nom;Prénom;AutresPrénoms;Préfixe;Suffixe
      const parts = splitUnescaped(rawValue, ';').map((s) => unescapeVcardText(s).trim());
      currentCard.n = {
        nom: parts[0] || '',
        prenom: parts[1] || ''
      };
    } else if (propName === 'ORG') {
      // Structure ORG : Entreprise;Service;Sous-service -> on retient l'entreprise principale
      const orgParts = splitUnescaped(rawValue, ';').map((s) => unescapeVcardText(s).trim());
      currentCard.org = orgParts[0] || '';
    } else if (propName === 'TITLE') {
      currentCard.title = unescapeVcardText(rawValue).trim();
    } else if (propName === 'EMAIL') {
      const emailVal = unescapeVcardText(rawValue).trim();
      if (emailVal) {
        if (!isValidEmail(emailVal)) {
          const err = { line: lineNum, reason: `EMAIL "${emailVal}" invalide (adresse email attendue)` };
          errors.push(err);
          currentCard.cardErrors.push(err);
        } else {
          currentCard.emails.push({ value: emailVal, types });
        }
      }
    } else if (propName === 'TEL') {
      const telVal = unescapeVcardText(rawValue).trim();
      if (telVal) {
        if (!isValidPhone(telVal)) {
          const err = { line: lineNum, reason: `TEL "${telVal}" invalide (10 chiffres ou format international attendu)` };
          errors.push(err);
          currentCard.cardErrors.push(err);
        } else {
          currentCard.tels.push({ value: normalizePhone(telVal), types });
        }
      }
    } else if (propName === 'NOTE') {
      const noteText = unescapeVcardText(rawValue).trim();
      if (noteText) {
        currentCard.notes.push(noteText);
      }
    } else if (propName === 'CATEGORIES') {
      const cats = splitUnescaped(rawValue, ',').map((c) => unescapeVcardText(c).trim()).filter(Boolean);
      currentCard.categories.push(...cats);
    }
  }

  if (currentCard !== null) {
    errors.push({ line: lines[lines.length - 1].lineNum, reason: 'END:VCARD manquant' });
  }

  return {
    valid: errors.length === 0,
    errors,
    cards
  };
}

/**
 * Convertit une carte vCard analysée en objet fiche conforme au modèle interne du projet.
 *
 * @param {Object} card - Carte intermédiaire issue de parseVcard
 * @returns {Object} Fiche prospect normalisée
 */
function buildFicheFromCard(card) {
  let nom = '';
  let prenom = '';

  // Priorité au champ structuré N, repli sur le découpage du nom complet FN
  if (card.n && (card.n.nom || card.n.prenom)) {
    nom = card.n.nom;
    prenom = card.n.prenom;
  } else if (card.fn) {
    const tokens = card.fn.split(/\s+/);
    if (tokens.length === 1) {
      nom = tokens[0];
    } else {
      prenom = tokens[0];
      nom = tokens.slice(1).join(' ');
    }
  }

  // Priorité à l'email professionnel (WORK), sinon le premier email disponible
  const workEmail = card.emails.find((e) => e.types.includes('WORK'));
  const email = workEmail ? workEmail.value : (card.emails[0] ? card.emails[0].value : '');

  // Téléphone 1 : priorité au numéro WORK ; Téléphone 2 : priorité au mobile (CELL) parmi les restants
  let telephone1 = '';
  let telephone2 = '';
  if (card.tels.length > 0) {
    const workIdx = card.tels.findIndex((t) => t.types.includes('WORK'));
    const idx1 = workIdx !== -1 ? workIdx : 0;
    telephone1 = card.tels[idx1].value;

    const remaining = card.tels.filter((_, idx) => idx !== idx1);
    if (remaining.length > 0) {
      const cellIdx = remaining.findIndex((t) => t.types.includes('CELL'));
      telephone2 = cellIdx !== -1 ? remaining[cellIdx].value : remaining[0].value;
    }
  }

  // Détecte si une catégorie vCard correspond à l'un des 13 domaines officiels
  const knownDomain = card.categories.find((c) => DOMAINES_OFFICIELS.includes(c)) || '';

  // Formate chaque ligne de NOTE au format "JJ/MM/AA - texte" exigé par validator.js
  const today = formatTodayShort();
  const formattedNotes = [];
  for (const noteBlock of card.notes) {
    const subLines = noteBlock.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const sub of subLines) {
      if (/^\d{2}\/\d{2}\/\d{2}\s*(?::|-)\s+/.test(sub)) {
        formattedNotes.push(sub.replace(/;/g, ','));
      } else {
        formattedNotes.push(`${today} - ${sub.replace(/;/g, ',')}`);
      }
    }
  }

  return {
    domaine: knownDomain,
    nom,
    prenom,
    entreprise: card.org || '',
    fonction: card.title || '',
    email,
    telephone1,
    telephone2,
    remarque: formattedNotes.join('; ')
  };
}

module.exports = { parseVcard };