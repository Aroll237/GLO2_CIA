function normalizeText(str) {
  if (!str) return '';
  return String(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizePhone(phone) {
  if (!phone) return '';
  let cleaned = String(phone).trim();
  if (cleaned.toLowerCase().startsWith('tel:')) {
    cleaned = cleaned.slice(4).trim();
  }

  const hasPlus = cleaned.startsWith('+');
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return '';

  if (hasPlus) {
    if (digits.startsWith('33') && digits.length === 11) {
      return '0' + digits.slice(2);
    }
    return '+' + digits;
  }

  return digits;
}

function normalizeFiche(fiche) {
  return {
    domaine: fiche.domaine || '',
    nom: (fiche.nom || '').trim(),
    prenom: (fiche.prenom || '').trim(),
    entreprise: (fiche.entreprise || '').trim(),
    fonction: (fiche.fonction || '').trim(),
    email: (fiche.email || '').trim(),
    telephone1: normalizePhone(fiche.telephone1),
    telephone2: normalizePhone(fiche.telephone2),
    remarque: (fiche.remarque || '').trim()
  };
}

module.exports = {
  normalizeText,
  normalizePhone,
  normalizeFiche
};
