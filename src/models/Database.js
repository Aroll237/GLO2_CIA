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
    const blocks = [];

    for (const domaine of DOMAINES_OFFICIELS) {
      const fiches = dataByDomaine[domaine] || [];
      const lines = [`### Domaine: ${domaine}`];

      for (const f of fiches) {
        lines.push(`Nom: ${f.nom || ''}`);
        lines.push(`Prénom: ${f.prenom || ''}`);
        lines.push(`Entreprise: ${f.entreprise || ''}`);
        lines.push(`Fonction: ${f.fonction || ''}`);
        lines.push(`Email: ${f.email || ''}`);
        lines.push(`Téléphone1: ${f.telephone1 || ''}`);
        lines.push(`Téléphone2: ${f.telephone2 || ''}`);
        lines.push(`Remarque: ${f.remarque || ''}`);
      }

      lines.push('END');
      blocks.push(lines.join(CRLF));
    }

    return blocks.join(CRLF) + CRLF;
  }

  // Écriture atomique sécurisée : écrit dans un fichier temporaire puis renomme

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

  getAllFiches(parseBp) {
    const { data } = parseBp(this.readRaw());
    return Object.values(data).flat();
  }
}

module.exports = { Database, DOMAINES_OFFICIELS };
