'use strict';

/**
 * Parseur et validateur syntaxique/sémantique pour les fichiers au format .bp (Base Prospects).
 * Vérifie la structure par domaine, l'ordre strict des champs d'une fiche et la validité des valeurs.
 */

const { DOMAINES_OFFICIELS } = require('../models/Database');
const { normalizePhone } = require('./normalizer');
const { isValidDomain, isValidEmail, isValidPhone, validateRemarques } = require('./validator');

/**
 * Analyse le contenu brut d'un fichier .bp et retourne les données structurées ainsi que les erreurs.
 *
 * @param {string} content - Contenu texte brut lu depuis un fichier .bp
 * @returns {{
 *   valid: boolean,
 *   errors: Array<{ line: number, reason: string }>,
 *   data: Object.<string, Array<Object>>,
 *   domainCount: number,
 *   ficheCount: number
 * }}
 */
function parseBp(content) {
  // Initialise le dictionnaire de sortie avec les 13 domaines officiels (tableaux vides par défaut)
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

  // Normalise les fins de ligne Windows (\r\n) en Unix (\n) et retire l'éventuelle ligne vide finale
  const lines = String(content).replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  let currentDomaine = null;
  let currentFiche = null;
  let expectedFieldIndex = 0;

  // Ordre obligatoire des 8 champs d'une fiche prospect selon la grammaire ABNF du format .bp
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

  /**
   * Clôture la fiche en cours : vérifie qu'aucun champ obligatoire de fin de fiche n'a été omis,
   * puis l'ajoute dans le domaine courant si celui-ci est valide.
   */
  const flushFiche = (lineNum) => {
    if (!currentFiche) return;

    // Vérifie les champs restants non rencontrés (Téléphone2 est facultatif et peut être omis)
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

    // Ignore les lignes vides (séparateurs visuels entre fiches)
    if (line.trim() === '') continue;

    // 1. Détection de l'ouverture d'un bloc domaine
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

    // 2. Détection de la fermeture d'un bloc domaine
    if (line.trim() === 'END') {
      if (currentDomaine === null) {
        errors.push({ line: lineNum, reason: `ligne non reconnue "${line}"` });
        continue;
      }
      flushFiche(lineNum);
      currentDomaine = null;
      continue;
    }

    // Toute autre ligne en dehors d'un bloc ### Domaine: ... END est interdite
    if (currentDomaine === null) {
      errors.push({ line: lineNum, reason: `ligne non reconnue "${line}"` });
      continue;
    }

    // 3. Extraction du couple "Préfixe: valeur"
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) {
      errors.push({ line: lineNum, reason: `ligne non reconnue "${line}"` });
      continue;
    }

    const prefix = line.slice(0, colonIdx + 1);
    const rawValue = line.slice(colonIdx + 1).trim();

    // Un nouveau champ "Nom:" déclenche la clôture automatique de la fiche précédente
    if (prefix === 'Nom:' && currentFiche !== null) {
      flushFiche(lineNum);
    }

    // Initialisation d'une nouvelle fiche (qui doit impérativement commencer par "Nom:")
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

    // 4. Vérification de l'ordre séquentiel du champ dans la fiche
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

    // Signale les champs intermédiaires sautés (hors Téléphone2 qui est optionnel)
    while (expectedFieldIndex < matchedIdx) {
      const skipped = FIELD_ORDER[expectedFieldIndex];
      if (skipped.key !== 'telephone2') {
        errors.push({ line: lineNum, reason: `champ ${skipped.label.slice(0, -1)} manquant` });
      }
      expectedFieldIndex++;
    }

    const fieldDef = FIELD_ORDER[matchedIdx];
    expectedFieldIndex = matchedIdx + 1;

    // 5. Validation de présence et de format de la valeur du champ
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

  // Vérifie si le fichier se termine sans balise "END" pour le dernier domaine ouvert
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