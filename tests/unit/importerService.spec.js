'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  memeProspect,
  importerFichiers,
} = require('../../src/services/importerService');

describe('importerService (SPEC_1)', () => {
  let tmpDir;
  let savedData;
  let journalEntries;
  let fakeDb;
  let fakeJournal;

  function serializeForFakeDb(dataByDomaine) {
    const lines = [];
    for (const [dom, list] of Object.entries(dataByDomaine || {})) {
      lines.push(`### Domaine : ${dom}`);
      for (const f of list) {
        lines.push(`Nom : ${f.nom}`);
        lines.push(`Prénom : ${f.prenom || ''}`);
        lines.push(`Entreprise : ${f.entreprise}`);
        lines.push(`Fonction : ${f.fonction || ''}`);
        lines.push(`Email : ${f.email || ''}`);
        lines.push(`Téléphone1 : ${f.telephone1}`);
        if (f.telephone2) lines.push(`Téléphone2 : ${f.telephone2}`);
        lines.push(`Remarque : ${f.remarque || ''}`);
      }
    }
    lines.push('END');
    return lines.join('\r\n') + '\r\n';
  }

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'registre-imp-'));
    savedData = {};
    journalEntries = [];
    fakeDb = {
      readRaw: () => serializeForFakeDb(savedData),
      save: (dataByDomaine) => {
        savedData = dataByDomaine;
      },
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
    process.exitCode = 0;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function queueReponses(arr) {
    const q = arr.slice();
    return async () => q.shift();
  }

  it('arrête l’import sur fichier introuvable ou erreur structurelle (.bp sans END)', async () => {
    const rMissing = await importerFichiers(fakeDb, fakeJournal, [path.join(tmpDir, 'nope.bp')], {
      output: () => {},
    });
    expect(rMissing.success).toBe(false);
    expect(rMissing.aborted).toBe(true);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;

    const badBp = path.join(tmpDir, 'bad.bp');
    fs.writeFileSync(badBp, '### Domaine : Transport\nNom : Test\n', 'utf8');
    const rBad = await importerFichiers(fakeDb, fakeJournal, [badBp], { silent: true });
    expect(rBad.success).toBe(false);
    expect(rBad.message).toContain('END manquant');
    expect(journalEntries.length).toBe(0);
  });

  it('importe un fichier .bp complet avec doublon et refus', async () => {
    const fixture = path.join(tmpDir, 'prosp_1.bp');
    fs.writeFileSync(
      fixture,
      [
        '### Domaine : Boissons et fontaine à eau',
        'Nom : Alberti',
        'Prénom : Alexandre',
        'Entreprise : ClearWater',
        'Fonction : Commercial',
        'Email : albertia@clearwater.fr',
        'Téléphone1 : 0998099877',
        "Remarque : 12/10/25 : Relancer, souhaite intégrer l'annuaire.",
        'Nom : Smith',
        'Prénom : Dan',
        'Entreprise : Sodexim',
        'Fonction : Conseiller clientèle',
        'Email : smithd@centre.fr',
        'Téléphone1 : 0612001133',
        'Remarque : 12/04/23 - OK, transfert service contrat; 20/05/23 - Contrat',
        'Nom : Snok',
        'Prénom : Jim',
        'Entreprise : Sodexim',
        'Fonction : Conseiller clientèle',
        'Email : jsnok@centre.fr',
        'Téléphone1 : 06127269911',
        'Remarque :',
        'Nom : Smith',
        'Prénom : Dan',
        'Entreprise : Sodexim',
        'Fonction : Conseiller clientèle',
        'Email : smithd@centre.fr',
        'Téléphone1 : 0612001133',
        'Remarque : 18/11/22 - en discussion',
        'END',
      ].join('\r\n'),
      'utf8'
    );
    const res = await importerFichiers(fakeDb, fakeJournal, [fixture], {
      commercial: 'Dupont',
      silent: true,
    });

    expect(res.success).toBe(true);
    expect(res.stats.lus).toBe(4);
    expect(res.stats.ajoutes).toBe(2);
    expect(res.stats.completes).toBe(1);
    expect(res.stats.refuses).toBe(1);
    expect(res.message).toBe(
      [
        '4 contacts lus : 2 ajoutés, 1 complétés, 0 ignorés, 1 refusés',
        'Refusé : Snok Jim - Téléphone1 "06127269911" invalide (10 chiffres ou format international attendu)',
        'Base de travail mise à jour.',
      ].join('\n')
    );

    const boissons = savedData['Boissons et fontaine à eau'];
    expect(boissons.length).toBe(2);
    expect(journalEntries[0].commercial).toBe('Dupont');
  });

  it('lit vCard 2.1 Quoted-Printable, +33 -> 0, note sans date et choix domaine', async () => {
    const vcf = path.join(tmpDir, 'tel.vcf');
    fs.writeFileSync(
      vcf,
      [
        'BEGIN:VCARD',
        'VERSION:2.1',
        'FN;ENCODING=QUOTED-PRINTABLE:No=C3=A9mie Balin',
        'N;ENCODING=QUOTED-PRINTABLE:Balin;No=C3=A9=',
        'mie;;;',
        'ORG:infoTel',
        'TITLE:Manager',
        'EMAIL;WORK:n.balin@infotel.fr',
        'TEL;WORK:+33 3 25 48 76 12',
        'NOTE:Note sans date',
        'CATEGORIES:Permanence Téléphonique',
        'END:VCARD',
        'BEGIN:VCARD',
        'VERSION:4.0',
        'FN:Maman',
        'N:Maman;;;;',
        'TEL;TYPE=cell:0611223344',
        'END:VCARD',
      ].join('\r\n'),
      'utf8'
    );

    const res = await importerFichiers(fakeDb, fakeJournal, [vcf], {
      now: new Date(2026, 9, 31),
      prompt: queueReponses(['99', '0']),
      silent: true,
    });

    expect(res.success).toBe(true);
    expect(res.stats.ajoutes).toBe(1);
    expect(res.stats.ignores).toBe(1);
    const balin = savedData['Permanence Téléphonique'][0];
    expect(balin.prenom).toBe('Noémie');
    expect(balin.telephone1).toBe('0325487612');
    expect(balin.remarque).toBe('31/10/26 - Note sans date');
  });

  it('gère les 4 choix de conflit interactif : V, M, P, D', async () => {
    const baseInitiale = {
      'Boissons et fontaine à eau': [
        {
          domaine: 'Boissons et fontaine à eau',
          nom: 'Smith',
          prenom: 'Dan',
          entreprise: 'Sodexim',
          fonction: 'Conseiller clientèle',
          email: 'smithd@centre.fr',
          telephone1: '0612001133',
          telephone2: '',
          remarque: '20/05/23 - Contrat',
        },
      ],
    };

    const conflitVcf = path.join(tmpDir, 'smith.vcf');
    fs.writeFileSync(
      conflitVcf,
      [
        'BEGIN:VCARD',
        'VERSION:4.0',
        'FN:Dan Smith',
        'N:Smith;Dan;;;',
        'ORG:Sodexim',
        'EMAIL;TYPE=work:smithd@centre.fr',
        'TEL;TYPE=work:0612001144',
        'NOTE:31/10/26 - Nouveau numéro',
        'CATEGORIES:Boissons et fontaine à eau',
        'END:VCARD',
      ].join('\r\n'),
      'utf8'
    );

    savedData = JSON.parse(JSON.stringify(baseInitiale));
    const resD = await importerFichiers(fakeDb, fakeJournal, [conflitVcf], {
      prompt: queueReponses(['D']),
      silent: true,
    });
    expect(resD.stats.conflitsReportes).toBe(1);
    expect(resD.message).toContain('1 conflit(s) à traiter avec la commande doublons (SPEC_5).');
    expect(savedData['Boissons et fontaine à eau'].length).toBe(2);

    savedData = JSON.parse(JSON.stringify(baseInitiale));
    await importerFichiers(fakeDb, fakeJournal, [conflitVcf], {
      prompt: queueReponses(['V']),
      silent: true,
    });
    expect(savedData['Boissons et fontaine à eau'].length).toBe(1);
    expect(savedData['Boissons et fontaine à eau'][0].telephone1).toBe('0612001144');

    savedData = JSON.parse(JSON.stringify(baseInitiale));
    await importerFichiers(fakeDb, fakeJournal, [conflitVcf], {
      prompt: queueReponses(['M', 'Téléphone1', '0699887766', '']),
      silent: true,
    });
    expect(savedData['Boissons et fontaine à eau'][0].telephone1).toBe('0699887766');

    savedData = JSON.parse(JSON.stringify(baseInitiale));
    const resP = await importerFichiers(fakeDb, fakeJournal, [conflitVcf], {
      prompt: queueReponses(['P']),
      silent: true,
    });
    expect(resP.stats.conflitsReportes).toBe(0);
    expect(savedData['Boissons et fontaine à eau'].length).toBe(2);
  });

  it('applique la règle "Même prospect"', () => {
    expect(
      memeProspect(
        { nom: 'Alberti', prenom: 'Alexandre', telephone1: '0998099877', email: 'a@cw.fr' },
        { nom: 'Parc', prenom: 'Marie', telephone1: '0998099877', email: 'm@oc.uk' }
      ).match
    ).toBe(false);
  });
});
