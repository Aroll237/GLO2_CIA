const fs = require('fs');
const path = require('path');

class Journal {
  constructor(filePath = path.join(process.cwd(), 'data', 'historique.jsonl')) {
    this.filePath = filePath;
  }

  /**
   * Vérifie que le journal est accessible en écriture et le crée si absent (SPEC_8).
   * Lève une erreur si l'écriture est impossible afin de bloquer l'opération métier.
   */
  ensureWritable() {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    if (!fs.existsSync(this.filePath)) {
      fs.writeFileSync(this.filePath, '', 'utf8');
    } else {
      fs.accessSync(this.filePath, fs.constants.W_OK);
    }
  }

  /**
   * Lit toutes les entrées valides du journal.
   * Ignore les lignes corrompues en affichant un avertissement (SPEC_8).
   */
  readAll() {
    if (!fs.existsSync(this.filePath)) {
      return [];
    }

    const raw = fs.readFileSync(this.filePath, 'utf8');
    const lines = raw.split(/\r?\n/).filter((line) => line.trim() !== '');
    const entries = [];

    lines.forEach((line, idx) => {
      try {
        const parsed = JSON.parse(line);
        if (
          typeof parsed.id === 'number' &&
          typeof parsed.date === 'string' &&
          typeof parsed.operation === 'string' &&
          typeof parsed.nbFiches === 'number'
        ) {
          entries.push(parsed);
        } else {
          console.warn(`Avertissement : ligne ${idx + 1} du journal invalide, ignorée.`);
        }
      } catch {
        console.warn(`Avertissement : ligne ${idx + 1} du journal corrompue, ignorée.`);
      }
    });

    return entries;
  }

  /**
   * Ajoute une entrée en fin de fichier historique.jsonl (append-only, section 4.2.4.6).
   * @param {'import'|'export'|'doublons'} operation
   * @param {string|null} commercial - Renseigné uniquement pour 'import', sinon null
   * @param {string|null} fichier - Nom/chemin du fichier ou null pour 'doublons'
   * @param {number} nbFiches
   */
  append({ operation, commercial = null, fichier = null, nbFiches }) {
    this.ensureWritable();

    const existing = this.readAll();
    const nextId = existing.length > 0 ? Math.max(...existing.map((e) => e.id)) + 1 : 1;

    // Construction avec ordre exact des clés sans espaces (grammaire 4.2.4.6)
    const entry = {
      id: nextId,
      date: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      operation,
      commercial: operation === 'import' && commercial ? commercial : null,
      fichier: fichier || null,
      nbFiches: Number(nbFiches) || 0
    };

    const jsonLine =
      `{"id":${entry.id},` +
      `"date":${JSON.stringify(entry.date)},` +
      `"operation":${JSON.stringify(entry.operation)},` +
      `"commercial":${JSON.stringify(entry.commercial)},` +
      `"fichier":${JSON.stringify(entry.fichier)},` +
      `"nbFiches":${entry.nbFiches}}\n`;

    fs.appendFileSync(this.filePath, jsonLine, 'utf8');
    return entry;
  }

  /**
   * Formate le tableau de l'historique du plus récent au plus ancien (section 4.2.4.10).
   */
  formatTable() {
    const entries = this.readAll().reverse();
    if (entries.length === 0) {
      return 'Aucune opération enregistrée.';
    }

    const rows = entries.map((e) => {
      const d = new Date(e.date);
      const pad = (n) => String(n).padStart(2, '0');
      const dateStr = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
      return [
        dateStr,
        e.operation,
        e.commercial || '-',
        e.fichier || '-',
        String(e.nbFiches)
      ];
    });

    const headers = ['Date', 'Opération', 'Commercial', 'Fichier', 'Fiches'];
    const allRows = [headers, ...rows];
    const colWidths = headers.map((_, colIdx) =>
      Math.max(...allRows.map((row) => row[colIdx].length))
    );

    return allRows
      .map((row) => row.map((cell, i) => cell.padEnd(colWidths[i])).join(' | '))
      .join('\n');
  }
}

module.exports = { Journal };
