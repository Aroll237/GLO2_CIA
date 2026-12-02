const { DOMAINES_OFFICIELS } = require('../models/Database');
const { normalizePhone } = require('./normalizer');
const { isValidEmail, isValidPhone } = require('./validator');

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

function unescapeVcardText(str) {
  return String(str)
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

function decodeParamValue(str) {
  return String(str)
    .replace(/\^n/g, '\n')
    .replace(/\^'/g, '"')
    .replace(/\^\^/g, '^');
}

function unfoldLines(rawContent) {
  const rawLines = String(rawContent).replace(/\r\n/g, '\n').split('\n');
  const unfolded = [];

  for (let i = 0; i < rawLines.length; i++) {
    const lineNum = i + 1;
    const line = rawLines[i];

    if (unfolded.length > 0) {
      const prev = unfolded[unfolded.length - 1];
      if (line.startsWith(' ') || line.startsWith('\t')) {
        prev.text += line.slice(1);
        continue;
      }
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

function formatTodayShort() {
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
}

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

    if (upper === 'END:VCARD') {
      if (currentCard === null) {
        errors.push({ line: lineNum, reason: `ligne non reconnue "${text}"` });
        continue;
      }
      if (!hasVersion) {
        errors.push({ line: currentCard.startLine, reason: 'champ VERSION manquant' });
      }
      if (!currentCard.fn && !currentCard.n) {
        errors.push({ line: lineNum, reason: 'champ N ou FN manquant' });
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
      errors.push({ line: lineNum, reason: `ligne non reconnue "${text}"` });
      continue;
    }

    const colonIdx = text.indexOf(':');
    if (colonIdx === -1) {
      errors.push({ line: lineNum, reason: `ligne non reconnue "${text}"` });
      continue;
    }

    const propPart = text.slice(0, colonIdx);
    let rawValue = text.slice(colonIdx + 1);

    const propSegments = propPart.split(';');
    let propName = propSegments[0].toUpperCase();
    if (propName.includes('.')) {
      propName = propName.split('.').pop();
    }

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

    if (propName === 'VERSION') {
      const v = rawValue.trim();
      if (!['2.1', '3.0', '4.0'].includes(v)) {
        errors.push({ line: lineNum, reason: `version vCard "${v}" non supportée` });
      }
      hasVersion = true;
    } else if (propName === 'FN') {
      currentCard.fn = unescapeVcardText(rawValue).trim();
    } else if (propName === 'N') {
      const parts = splitUnescaped(rawValue, ';').map((s) => unescapeVcardText(s).trim());
      currentCard.n = {
        nom: parts[0] || '',
        prenom: parts[1] || ''
      };
    } else if (propName === 'ORG') {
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

function buildFicheFromCard(card) {
  let nom = '';
  let prenom = '';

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

  const workEmail = card.emails.find((e) => e.types.includes('WORK'));
  const email = workEmail ? workEmail.value : (card.emails[0] ? card.emails[0].value : '');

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

  const knownDomain = card.categories.find((c) => DOMAINES_OFFICIELS.includes(c)) || '';

  const today = formatTodayShort();
  const formattedNotes = [];
  for (const noteBlock of card.notes) {
    const subLines = noteBlock.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const sub of subLines) {
      if (/^\d{2}\/\d{2}\/\d{2}\s*(?::|-)?\s+/.test(sub)) {
        formattedNotes.push(sub.replace(/;/g, ','));
      } else {
        formattedNotes.push(`${today} ${sub.replace(/;/g, ',')}`);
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
