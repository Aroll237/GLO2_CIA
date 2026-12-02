const { DOMAINES_OFFICIELS } = require('../models/Database');
const { normalizePhone } = require('./normalizer');
const { isValidDomain, isValidEmail, isValidPhone, validateRemarques } = require('./validator');

function parseBp(content) {
  const data = {};
  for (const d of DOMAINES_OFFICIELS) {
    data[d] = [];
  }

  const errors = [];
  let domainCount = 0;
  let ficheCount = 0;

  if (content === null || content === undefined) {
    return { valid: false, errors: [{ line: 1, reason: 'contenu vide' }], data, domainCount, ficheCount };
  }

  const lines = String(content).replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  let currentDomaine = null;
  let currentFiche = null;
  let expectedFieldIndex = 0;

  const FIELD_ORDER = [
    { key: 'nom', label: 'Nom:', required: true },
    { key: 'prenom', label: 'Prénom:', required: false },
    { key: 'entreprise', label: 'Entreprise:', required: true },
    { key: 'fonction', label: 'Fonction:', required: false },
    { key: 'email', label: 'Email:', required: false },
    { key: 'telephone1', label: 'Téléphone1:', required: true },
    { key: 'telephone2', label: 'Téléphone2:', required: false },
    { key: 'remarque', label: 'Remarque:', required: false }
  ];

  const flushFiche = (lineNum) => {
    if (!currentFiche) return;
    while (expectedFieldIndex < FIELD_ORDER.length) {
      const missing = FIELD_ORDER[expectedFieldIndex];
      if (missing.key !== 'telephone2') {
        errors.push({ line: lineNum, reason: `champ ${missing.label.slice(0, -1)} manquant` });
      }
      expectedFieldIndex++;
    }
    if (currentDomaine && isValidDomain(currentDomaine)) {
      data[currentDomaine].push(currentFiche);
    }
    ficheCount++;
    currentFiche = null;
    expectedFieldIndex = 0;
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i];

    if (line.trim() === '') continue;

    if (line.startsWith('### Domaine:')) {
      if (currentDomaine !== null) {
        flushFiche(lineNum);
        errors.push({ line: lineNum, reason: 'END manquant' });
      }

      const domName = line.slice('### Domaine:'.length).trim();
      domainCount++;
      if (!isValidDomain(domName)) {
        errors.push({ line: lineNum, reason: `domaine "${domName}" inconnu` });
      }
      currentDomaine = domName;
      currentFiche = null;
      expectedFieldIndex = 0;
      continue;
    }

    if (line.trim() === 'END') {
      if (currentDomaine === null) {
        errors.push({ line: lineNum, reason: `ligne non reconnue "${line}"` });
        continue;
      }
      flushFiche(lineNum);
      currentDomaine = null;
      continue;
    }

    if (currentDomaine === null) {
      errors.push({ line: lineNum, reason: `ligne non reconnue "${line}"` });
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) {
      errors.push({ line: lineNum, reason: `ligne non reconnue "${line}"` });
      continue;
    }

    const prefix = line.slice(0, colonIdx + 1);
    const rawValue = line.slice(colonIdx + 1).trim();

    if (prefix === 'Nom:' && currentFiche !== null) {
      flushFiche(lineNum);
    }

    if (currentFiche === null) {
      if (prefix !== 'Nom:') {
        errors.push({ line: lineNum, reason: 'champ Nom manquant' });
        continue;
      }
      currentFiche = {
        domaine: currentDomaine,
        nom: '',
        prenom: '',
        entreprise: '',
        fonction: '',
        email: '',
        telephone1: '',
        telephone2: '',
        remarque: ''
      };
      expectedFieldIndex = 0;
    }

    let matchedIdx = -1;
    for (let j = expectedFieldIndex; j < FIELD_ORDER.length; j++) {
      if (FIELD_ORDER[j].label === prefix) {
        matchedIdx = j;
        break;
      }
    }

    if (matchedIdx === -1) {
      const isKnownLabel = FIELD_ORDER.some((f) => f.label === prefix);
      if (isKnownLabel) {
        errors.push({ line: lineNum, reason: `champ ${prefix.slice(0, -1)} inattendu à cette position` });
      } else {
        errors.push({ line: lineNum, reason: `ligne non reconnue "${line}"` });
      }
      continue;
    }

    while (expectedFieldIndex < matchedIdx) {
      const skipped = FIELD_ORDER[expectedFieldIndex];
      if (skipped.key !== 'telephone2') {
        errors.push({ line: lineNum, reason: `champ ${skipped.label.slice(0, -1)} manquant` });
      }
      expectedFieldIndex++;
    }

    const fieldDef = FIELD_ORDER[matchedIdx];
    expectedFieldIndex = matchedIdx + 1;

    if (fieldDef.required && !rawValue) {
      errors.push({ line: lineNum, reason: `champ ${fieldDef.label.slice(0, -1)} manquant` });
      continue;
    }

    if (fieldDef.key === 'email' && rawValue && !isValidEmail(rawValue)) {
      errors.push({ line: lineNum, reason: `Email "${rawValue}" invalide (adresse email attendue)` });
    }

    if (fieldDef.key === 'telephone1' && rawValue) {
      if (!isValidPhone(rawValue)) {
        errors.push({ line: lineNum, reason: `Téléphone1 "${rawValue}" invalide (10 chiffres ou format international attendu)` });
      } else {
        currentFiche.telephone1 = normalizePhone(rawValue);
        continue;
      }
    }

    if (fieldDef.key === 'telephone2' && rawValue) {
      if (!isValidPhone(rawValue)) {
        errors.push({ line: lineNum, reason: `Téléphone2 "${rawValue}" invalide (10 chiffres ou format international attendu)` });
      } else {
        currentFiche.telephone2 = normalizePhone(rawValue);
        continue;
      }
    }

    if (fieldDef.key === 'remarque' && rawValue) {
      const remErrors = validateRemarques(rawValue);
      for (const rErr of remErrors) {
        errors.push({ line: lineNum, reason: rErr });
      }
    }

    currentFiche[fieldDef.key] = rawValue;
  }

  if (currentDomaine !== null) {
    flushFiche(lines.length);
    errors.push({ line: lines.length, reason: 'END manquant' });
  }

  return {
    valid: errors.length === 0,
    errors,
    data,
    domainCount,
    ficheCount
  };
}

module.exports = { parseBp };
