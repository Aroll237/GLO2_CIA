'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  genererNomParDefaut,
  resoudreCheminLibre,
  exporterProspects,
} = require('../../src/services/exporterService');

describe('exporterService (SPEC_2)', () => {
  let tmpDir;
  let journalEntries;
  let fakeDb;
  let fakeJournal;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'registre-exp-'));
    journalEntries = [];
    fakeDb = {
      readRaw: () =>
        [
          '### Domaine : Permanence Téléphonique',
          'Nom : Balin',
          'Prénom : Noemie',
          'Entreprise : infoTel',
          'Fonction : Manager',
          'Email : n.balin@infotel.fr',
          'Téléphone1 : 0325487612',
          'Remarque : 12/09/24 - Prise de contact septembre 2024, non intéressé.',
          '### Domaine : Portiques de sécurité',
          'Nom : Parc',
          'Prénom : Marie',
          'Entreprise : OpenClose',
          'Fonction : Responsable export',
          'Email : marie.parc@direct.com.uk',
          'Téléphone1 : 0998099877',
          'Téléphone2 : 0612000033',
          'Remarque : 08/09/23 - Contact 2023; 10/09/25 - Contact 2025',
          'END',
        ].join('\r\n'),
    };
    fakeJournal = {
      ensureWritable: () => {},
      append: (e) => {
        journalEntries.push(e);
        return e;
      },
    };
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejette un format invalide ou un domaine inconnu', async () => {
    await expectAsync(
      exporterProspects(fakeDb, fakeJournal, { format: 'csv', silent: true })
    ).toBeRejectedWithError(/invalide/i);

    await expectAsync(
      exporterProspects(fakeDb, fakeJournal, { domaine: 'Domaine Bidon', silent: true })
    ).toBeRejectedWithError(/inconnu/i);
  });

  it('ne crée aucun fichier ni entrée journal si aucun prospect ne correspond', async () => {
    const out = path.join(tmpDir, 'vide.vcf');
    const res = await exporterProspects(fakeDb, fakeJournal, {
      domaine: 'Nettoyage de locaux',
      sortie: out,
      silent: true,
    });
    expect(res.exported).toBe(false);
    expect(fs.existsSync(out)).toBe(false);
    expect(journalEntries.length).toBe(0);
  });

  it('exporte en vCard 4.0 (CRLF, TYPE=work/cell, NOTE échappé) et journalise l’opération', async () => {
    const out = path.join(tmpDir, 'portiques.vcf');
    const res = await exporterProspects(fakeDb, fakeJournal, {
      domaine: 'Portiques de sécurité',
      sortie: out,
      silent: true,
    });

    expect(res.exported).toBe(true);
    expect(res.count).toBe(1);
    expect(res.message).toBe(`1 prospect(s) exporté(s) dans ${out}`);

    const raw = fs.readFileSync(out, 'utf8');
    expect(raw).toContain('VERSION:4.0\r\n');
    expect(raw).toContain('FN:Marie Parc\r\n');
    expect(raw).toContain('N:Parc;Marie;;;\r\n');
    expect(raw).toContain('TEL;TYPE=work:0998099877\r\n');
    expect(raw).toContain('TEL;TYPE=cell:0612000033\r\n');
    expect(raw).toContain('NOTE:08/09/23 - Contact 2023\\n10/09/25 - Contact 2025\r\n');
    expect(raw).toContain('CATEGORIES:Portiques de sécurité\r\n');

    expect(journalEntries.length).toBe(1);
    expect(journalEntries[0]).toEqual({
      operation: 'export',
      commercial: null,
      fichier: out,
      nbFiches: 1,
    });
  });

  it('exporte au format BaseProspect (.bp) avec fins de ligne CRLF', async () => {
    const out = path.join(tmpDir, 'tous.bp');
    const res = await exporterProspects(fakeDb, fakeJournal, {
      format: 'bp',
      sortie: out,
      silent: true,
    });
    expect(res.count).toBe(2);
    const raw = fs.readFileSync(out, 'utf8');
    expect(raw).toContain('### Domaine : Permanence Téléphonique\r\n');
    expect(raw).toContain('END\r\n');
  });

  it('protège contre l’écrasement (_2, _3...) et génère le nom par défaut export_AAAAMMJJ.*', async () => {
    expect(genererNomParDefaut('vcf', new Date(2026, 9, 31))).toBe('export_20261031.vcf');
    expect(genererNomParDefaut('bp', new Date(2026, 9, 31))).toBe('export_20261031.bp');

    const cible = path.join(tmpDir, 'export.vcf');
    const r1 = await exporterProspects(fakeDb, fakeJournal, { sortie: cible, silent: true });
    const r2 = await exporterProspects(fakeDb, fakeJournal, { sortie: cible, silent: true });
    const r3 = await exporterProspects(fakeDb, fakeJournal, { sortie: cible, silent: true });
    expect(r1.filePath).toBe(path.join(tmpDir, 'export.vcf'));
    expect(r2.filePath).toBe(path.join(tmpDir, 'export_2.vcf'));
    expect(r3.filePath).toBe(path.join(tmpDir, 'export_3.vcf'));
    expect(resoudreCheminLibre(cible)).toBe(path.join(tmpDir, 'export_4.vcf'));
  });
});
