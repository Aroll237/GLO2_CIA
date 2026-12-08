const fs = require('fs');
const path = require('path');

// Liste fermée des 13 domaines imposés par le cahier des charges
const DOMAINES_OFFICIELS = [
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
  'Imprimante Multifonction & Photocopieur'
];

class Database {
  constructor(filePath = path.join(process.cwd(), 'data', 'base.bp')) {
    this.filePath = filePath;
  }

  /**
   * Initialise data/base.bp avec les 13 en-têtes de domaines s'il n'existe pas
   * Return true si le fichier a été créé, false s'il existait déjà.
   */
  initIfNotExists() {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    if (!fs.existsSync(this.filePath)) {
      const emptyData = {};
      for (const domaine of DOMAINES_OFFICIELS) {
        emptyData[domaine] = [];
      }
      this.save(emptyData);
      return true;
    }
    return false;
  }

  // Lit le contenu brut de la base (accepte LF et CRLF en lecture).
  readRaw() {
    this.initIfNotExists();
    return fs.readFileSync(this.filePath, 'utf8');
  }

  /**
   - Sérialise une structure { [domaine]: [fiches...] } au format BaseProspect (.bp)
   - avec fins de ligne CRLF obligatoires.
   */
  serialize(dataByDomaine) {
    const CRLF = '\r\n';
    const lines = [];

    for (const domaine of DOMAINES_OFFICIELS) {
      const fiches = dataByDomaine[domaine] || [];
      lines.push(`### Domaine : ${domaine}`);

      for (const f of fiches) {
        lines.push(`Nom : ${f.nom || ''}`);
        lines.push(f.prenom ? `Prénom : ${f.prenom}` : 'Prénom :');
        lines.push(`Entreprise : ${f.entreprise || ''}`);
        lines.push(f.fonction ? `Fonction : ${f.fonction}` : 'Fonction :');
        lines.push(f.email ? `Email : ${f.email}` : 'Email :');
        lines.push(`Téléphone1 : ${f.telephone1 || ''}`);
        if (f.telephone2) {
          lines.push(`Téléphone2 : ${f.telephone2}`);
        }
        lines.push(f.remarque ? `Remarque : ${f.remarque}` : 'Remarque :');
      }
    }

    lines.push('END');
    return lines.join(CRLF) + CRLF;
  }

  save(dataByDomaine) {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const content = this.serialize(dataByDomaine);
    const tempPath = `${this.filePath}.tmp.${process.pid}`;

    fs.writeFileSync(tempPath, content, 'utf8');
    fs.renameSync(tempPath, this.filePath);
  }

  groupByDomaine(fiches) {
    const data = {};
    for (const domaine of DOMAINES_OFFICIELS) {
      data[domaine] = [];
    }
    for (const f of fiches || []) {
      if (f && f.domaine && data[f.domaine]) {
        data[f.domaine].push(f);
      }
    }
    return data;
  }

  getAllFiches(parseBp) {
    const { data } = parseBp(this.readRaw());
    return Object.values(data).flat();
  }
}

module.exports = { Database, DOMAINES_OFFICIELS };
