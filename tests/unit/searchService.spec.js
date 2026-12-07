'use strict';

const {
  validerCriteres,
  filtrerProspects,
  extraireHistorique,
  construireChronologie,
  formaterTableau,
  formaterDetail,
  rechercherProspects,
} = require('../../src/services/searchService');

describe('searchService (SPEC_4 & SPEC_7)', () => {
  const fichesTest = [
    {
      domaine: 'Boissons et fontaine à eau',
      nom: 'Smith',
      prenom: 'Dan',
      entreprise: 'Sodexim',
      fonction: 'Conseiller clientèle',
      email: 'smithd@centre.fr',
      telephone1: '0612001133',
      telephone2: '',
      remarque: '12/04/23 - OK, transfert service contrat; 20/05/23 - Contrat; 18/11/22 - en discussion',
    },
    {
      domaine: 'Boissons et fontaine à eau',
      nom: 'Alberti',
      prenom: 'Alexandre',
      entreprise: 'ClearWater',
      fonction: 'Commercial',
      email: 'albertia@clearwater.fr',
      telephone1: '0998099877',
      telephone2: '',
      remarque: "12/10/25 : Relancer, souhaite intégrer l'annuaire.",
    },
    {
      domaine: 'Portiques de sécurité',
      nom: 'Alberti',
      prenom: 'Béatrice',
      entreprise: 'SecuritéPlus',
      fonction: '',
      email: '',
      telephone1: '0600000001',
      telephone2: '',
      remarque: '',
    },
  ];

  it('rejette une recherche sans critère et un domaine inconnu', () => {
    expect(() => validerCriteres({})).toThrowMatching((e) => e.code === 'NO_CRITERIA');
    expect(() => validerCriteres({ domaine: 'Inconnu' })).toThrowMatching(
      (e) => e.code === 'UNKNOWN_DOMAIN' && e.validDomains.length === 13
    );
  });

  it('filtre en ET (partiel sans casse/accents sur nom/entreprise, exact sur domaine) et trie nom puis prénom', () => {
    const resClear = filtrerProspects(fichesTest, { entreprise: 'clear' });
    expect(resClear.length).toBe(1);
    expect(resClear[0].nom).toBe('Alberti');

    const resAccent = filtrerProspects(fichesTest, { entreprise: 'securite' });
    expect(resAccent.length).toBe(1);
    expect(resAccent[0].prenom).toBe('Béatrice');

    const resTri = filtrerProspects(fichesTest, { nom: 'alberti' });
    expect(resTri.map((f) => f.prenom)).toEqual(['Alexandre', 'Béatrice']);
  });

  it('formate le tableau aligné (4.2.4.8) et gère 0 résultat', () => {
    expect(formaterTableau([])).toBe('Aucun prospect trouvé.');
    const res = filtrerProspects(fichesTest, { domaine: 'Boissons et fontaine à eau' });
    const lignes = formaterTableau(res).split('\n');
    expect(lignes[0]).toBe('2 prospect(s) trouvé(s)');
    expect(lignes[1].indexOf('|')).toBe(lignes[2].indexOf('|'));
    expect(lignes[2].indexOf('|')).toBe(lignes[3].indexOf('|'));
  });

  it('formate la fiche détaillée, l’historique trié et la chronologie commune dès 2 prospects (SPEC_7)', () => {
    const smithOnly = filtrerProspects(fichesTest, { nom: 'Smith' });
    const detailSmith = formaterDetail(smithOnly);
    expect(detailSmith).toContain('[20/05/2023] Contrat\n[12/04/2023] OK, transfert service contrat\n[18/11/2022] en discussion');
    expect(detailSmith).not.toContain('Téléphone2');
    expect(detailSmith).not.toContain('Chronologie des contacts');

    const resBoissons = rechercherProspects(null, {
      domaine: 'Boissons et fontaine à eau',
      detail: true,
      fiches: fichesTest,
      silent: true,
    });
    expect(resBoissons.chronology.length).toBe(4);
    expect(resBoissons.output).toContain('Chronologie des contacts (2 prospects) :');
    expect(resBoissons.output).toContain("[12/10/2025] Alberti Alexandre (ClearWater) : Relancer, souhaite intégrer l'annuaire.");
  });

  it('lit directement depuis Database.readRaw() (compatibilité Database.js d’Aroll)', () => {
    const fakeDb = {
      readRaw: () =>
        [
          '### Domaine: Permanence Téléphonique',
          'Nom: Balin',
          'Prénom: Noemie',
          'Entreprise: infoTel',
          'Fonction: Manager',
          'Email: n.balin@infotel.fr',
          'Téléphone1: 0325487612',
          'Téléphone2: ',
          'Remarque: 12/09/24 - Prise de contact septembre 2024, non intéressé.',
          'END',
        ].join('\r\n'),
    };
    const res = rechercherProspects(fakeDb, { nom: 'balin', silent: true });
    expect(res.count).toBe(1);
    expect(res.results[0].entreprise).toBe('infoTel');
    expect(extraireHistorique(res.results[0])[0].dateLongue).toBe('12/09/2024');
    expect(construireChronologie(res.results)).toEqual([]);
  });
});
