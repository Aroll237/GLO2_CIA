const { DOMAINES_OFFICIELS } = require('../models/Database');
const { normalizePhone } = require('./normalizer');

function isValidDomain(domaine) {
  return DOMAINES_OFFICIELS.includes(domaine);
}

function isValidEmail(email) {
  if (!email) return false;
  return /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(email);
}

function isValidPhone(phone) {
  if (!phone) return false;
  const normalized = normalizePhone(phone);
  if (/^0\d{9}$/.test(normalized)) return true;
  if (/^\+[1-9]\d{6,14}$/.test(normalized)) return true;
  return false;
}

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
  validateRemarques
};
