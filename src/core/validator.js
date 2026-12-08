'use strict';

/**
 * Validateur sémantique des champs d'une fiche prospect (SPEC_3 / SPEC_NF_1).
 * Vérifie les domaines officiels, adresses email, numéros de téléphone, dates et remarques.
 */

const { DOMAINES_OFFICIELS } = require('../models/Database');
const { normalizePhone } = require('./normalizer');

/**
 * Vérifie si un libellé de domaine fait partie des 13 domaines officiels du cahier des charges.
 *
 * @param {string} domaine - Libellé du domaine à contrôler
 * @returns {boolean}
 */
function isValidDomain(domaine) {
  return DOMAINES_OFFICIELS.includes(domaine);
}

/**
 * Vérifie la validité syntaxique d'une adresse email (partie locale + '@' + domaine avec extension).
 *
 * @param {string} email - Adresse email à contrôler
 * @returns {boolean}
 */
function isValidEmail(email) {
  if (!email) return false;
  return /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(email);
}

/**
 * Vérifie la validité d'un numéro de téléphone après normalisation :
 * - Format national français : 10 chiffres commençant par 0 (ex. 0612345678)
 * - Format international : '+' suivi de 7 à 15 chiffres (norme E.164)
 *
 * @param {string} phone - Numéro brut à contrôler
 * @returns {boolean}
 */
function isValidPhone(phone) {
  if (!phone) return false;
  const normalized = normalizePhone(phone);
  if (/^0\d{9}$/.test(normalized)) return true;
  if (/^\+[1-9]\d{6,14}$/.test(normalized)) return true;
  return false;
}

/**
 * Valide une date au format strict "JJ/MM/AA" (interprétée dans les années 2000)
 * et contrôle son existence réelle dans le calendrier (ex. rejette le 31/02/25).
 *
 * @param {string} dateStr - Chaîne de date au format JJ/MM/AA
 * @returns {{ valid: boolean, reason?: string }}
 */
function validateDate(dateStr) {
  if (!/^\d{2}\/\d{2}\/\d{2}$/.test(dateStr)) {
    return { valid: false, reason: `date "${dateStr}" invalide (JJ/MM/AA attendu)` };
  }

  const [jourStr, moisStr, anneeStr] = dateStr.split('/');
  const jour = parseInt(jourStr, 10);
  const mois = parseInt(moisStr, 10);
  const annee = 2000 + parseInt(anneeStr, 10);

  if (mois < 1 || mois > 12 || jour < 1 || jour > 31) {
    return { valid: false, reason: `date "${dateStr}" inexistante` };
  }

  // Vérifie que JavaScript ne décale pas une date impossible (ex. 30 février -> 2 mars)
  const dateObj = new Date(annee, mois - 1, jour);
  if (
    dateObj.getFullYear() !== annee ||
    dateObj.getMonth() !== mois - 1 ||
    dateObj.getDate() !== jour
  ) {
    return { valid: false, reason: `date "${dateStr}" inexistante` };
  }

  return { valid: true };
}

/**
 * Valide le champ "Remarque" composé d'une ou plusieurs entrées séparées par ';'.
 * Chaque entrée doit respecter le format "JJ/MM/AA : texte" ou "JJ/MM/AA - texte".
 *
 * @param {string} remarqueStr - Contenu complet du champ Remarque
 * @returns {string[]} Liste des messages d'erreur détectés (tableau vide si valide)
 */
function validateRemarques(remarqueStr) {
  const errors = [];
  if (!remarqueStr || remarqueStr.trim() === '') return errors;

  const items = remarqueStr.split(';');
  for (const rawItem of items) {
    const item = rawItem.trim();
    if (!item) {
      errors.push('remarque vide après point-virgule');
      continue;
    }

    // Extrait la date en tête et le séparateur ':' ou '-' entouré d'espaces
    const match = item.match(/^(\S+)\s+(?::|-)\s+(.+)$/);
    if (!match) {
      const dateCandidate = item.split(/\s+/)[0];
      if (!/^\d{2}\/\d{2}\/\d{2}$/.test(dateCandidate)) {
        errors.push(`date "${dateCandidate}" invalide (JJ/MM/AA attendu)`);
      } else {
        errors.push(`remarque "${item}" invalide (format "JJ/MM/AA : texte" ou "JJ/MM/AA - texte" attendu)`);
      }
      continue;
    }

    const dateCheck = validateDate(match[1]);
    if (!dateCheck.valid) {
      errors.push(dateCheck.reason);
    }
  }

  return errors;
}

module.exports = {
  DOMAINES_OFFICIELS,
  isValidDomain,
  isValidEmail,
  isValidPhone,
  validateDate,
  validateRemarques,
  verifierFichier
};

const fs = require('fs');
const path = require('path');

function verifierFichier(filePath) {
  if (!fs.existsSync(filePath)) {
    return {
      valid: false,
      errors: [{ line: 0, reason: `Fichier introuvable : ${filePath}` }],
      domainCount: 0,
      ficheCount: 0
    };
  }

  const ext = path.extname(filePath).toLowerCase();
  const content = fs.readFileSync(filePath, 'utf8');

  if (ext === '.vcf') {
    const { parseVcard } = require('./vcardParser');
    const res = parseVcard(content);
    const domaines = new Set(res.cards.map((c) => c.fiche.domaine).filter(Boolean));
    return {
      valid: res.valid,
      errors: res.errors,
      domainCount: domaines.size,
      ficheCount: res.cards.length
    };
  }

  if (ext === '.bp') {
    const { parseBp } = require('./bpParser');
    return parseBp(content);
  }

  return {
    valid: false,
    errors: [{ line: 0, reason: `Extension non supportée "${ext}" (attendu .bp ou .vcf)` }],
    domainCount: 0,
    ficheCount: 0
  };
}