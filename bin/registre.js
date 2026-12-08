#!/usr/bin/env node

const readline = require('readline');
const { Database } = require('../src/models/Database');
const { Journal } = require('../src/models/Journal');

// Imports du cœur de parsing / validation
const { parseBp } = require('../src/core/bpParser');
const { verifierFichier, verifierBase } = require('../src/core/validator');

// Imports des services de l'équipe
const { importerFichiers } = require('../src/services/importerService');
const { exporterProspects } = require('../src/services/exporterService');
const { rechercherProspects } = require('../src/services/searchService');
const { lancerDoublons } = require('../src/services/duplicateService');
const { genererStats } = require('../src/services/statisticService');

const COMMANDES_AIDE = {
  importer: {
    usage: 'registre importer <fichier...> [--commercial <nom>]',
    description: 'Importer des contacts (.vcf) ou un export BaseProspect (.bp).',
    options: ['--commercial <nom>   Nom du commercial ayant déposé son smartphone'],
    exemple: 'registre importer contacts_dupont.vcf --commercial Dupont',
  },
  exporter: {
    usage: 'registre exporter [--domaine "<d1,d2>"] [--format vcf|bp] [--sortie <chemin>]',
    description: 'Exporter des prospects en .vcf ou .bp.',
    options: [
      '--domaine "<liste>"  Domaine(s) séparés par une virgule (tous par défaut)',
      '--format vcf|bp      Format de sortie (vcf par défaut)',
      '--sortie <chemin>    Fichier de destination',
    ],
    exemple: 'registre exporter --domaine "Permanence Téléphonique" --sortie permanence.vcf',
  },
  verifier: {
    usage: 'registre verifier [chemin]',
    description: "Vérifier la conformité ABNF d'un fichier .bp ou .vcf (base.bp par défaut).",
    options: [],
    exemple: 'registre verifier BoissonsEtFontaineAEau/prosp_1.bp',
  },
  rechercher: {
    usage: 'registre rechercher [--nom <n>] [--entreprise <e>] [--domaine "<d>"] [--detail]',
    description: 'Rechercher et consulter des prospects.',
    options: [
      '--nom <nom>          Recherche partielle sur le nom',
      "--entreprise <ent>   Recherche partielle sur l'entreprise",
      '--domaine "<dom>"    Filtrage exact par domaine',
      '--detail             Afficher la fiche complète et la chronologie des contacts',
    ],
    exemple: 'registre rechercher --entreprise Staps --detail',
  },
  doublons: {
    usage: 'registre doublons [--lister]',
    description: 'Détecter et résoudre les doublons de prospects.',
    options: ['--lister             Afficher les groupes sans modifier la base'],
    exemple: 'registre doublons --lister',
  },
  stats: {
    usage: 'registre stats [--domaine "<nom>"] [--sortie <dossier>]',
    description: 'Générer les indicateurs et les graphiques SVG.',
    options: [
      '--domaine "<nom>"    Vue détaillée sur un seul domaine',
      '--sortie <dossier>   Dossier de sortie des fichiers SVG (courant par défaut)',
    ],
    exemple: 'registre stats --domaine "Portiques de sécurité"',
  },
  historique: {
    usage: 'registre historique',
    description: 'Consulter le journal des opérations.',
    options: [],
    exemple: 'registre historique',
  },
};

function afficherAideGenerale() {
  console.log('Usage : registre <commande> [options]');
  console.log('Commandes :');
  console.log('  importer    Importer des contacts (.vcf) ou un export BaseProspect (.bp)');
  console.log('  exporter    Exporter des prospects en .vcf ou .bp');
  console.log('  verifier    Vérifier un fichier .bp ou .vcf');
  console.log('  rechercher  Rechercher et consulter des prospects');
  console.log('  doublons    Détecter et résoudre les doublons');
  console.log('  stats       Générer les indicateurs et les graphiques');
  console.log('  historique  Consulter le journal des opérations');
  console.log("Aide d'une commande : registre aide <commande>");
}

function afficherAideCommande(cmd) {
  const info = COMMANDES_AIDE[cmd];
  if (!info) {
    console.error(`Erreur : commande inconnue "${cmd}".`);
    afficherAideGenerale();
    process.exit(1);
  }
  console.log(`Usage : ${info.usage}`);
  console.log(info.description);
  if (info.options.length > 0) {
    console.log('Options :');
    info.options.forEach((opt) => console.log(`  ${opt}`));
  }
  console.log(`Exemple : ${info.exemple}`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args[0] === '--help' || args[0] === 'aide') {
    return { command: 'aide', target: args[1] || null };
  }

  const command = args[0];
  const rest = args.slice(1);

  if (rest.includes('--help')) {
    return { command: 'aide', target: command };
  }

  const options = {};
  const positionals = [];

  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token === '--detail' || token === '--lister') {
      options[token.slice(2)] = true;
    } else if (
      ['--commercial', '--domaine', '--format', '--sortie', '--nom', '--entreprise'].includes(token)
    ) {
      if (i + 1 >= rest.length || rest[i + 1].startsWith('--')) {
        throw new Error(`Argument manquant pour l'option ${token}.`);
      }
      options[token.slice(2)] = rest[++i];
    } else if (token.startsWith('--')) {
      throw new Error(`Option inconnue "${token}".`);
    } else {
      positionals.push(token);
    }
  }

  return { command, options, positionals };
}

/**
 * Helper d'entrée/sortie console pour la résolution interactive des doublons (SPEC_5).
 */
function creerIoConsole() {
  let rl = null;
  const queue = [];
  const waiters = [];
  let closed = false;

  const ensure = () => {
    if (rl) return;
    rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: Boolean(process.stdin.isTTY),
    });
    rl.on('line', (line) => {
      if (waiters.length > 0) waiters.shift().resolve(line);
      else queue.push(line);
    });
    rl.on('close', () => {
      closed = true;
      while (waiters.length > 0) waiters.shift().reject(new Error('Entrée interrompue.'));
    });
  };

  const afficher = (msg) => console.log(msg);
  const demander = (question) => {
    ensure();
    process.stdout.write(question);
    if (queue.length > 0) return Promise.resolve(queue.shift());
    if (closed) return Promise.reject(new Error('Entrée interrompue.'));
    return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
  };

  return {
    ecrire: afficher,
    afficher,
    lire: demander,
    demander,
    fermer: () => {
      if (rl) {
        rl.close();
        rl = null;
      }
    },
  };
}

/**
 * Charge toutes les fiches de la base de travail sous forme de liste plate.
 */
function chargerFichesPlates(db) {
  const res = parseBp(db.readRaw());
  if (!res.valid) {
    throw new Error('La base de travail data/base.bp est corrompue.');
  }
  return Object.values(res.data).flat();
}

async function main() {
  try {
    const parsed = parseArgs(process.argv);

    if (parsed.command === 'aide') {
      if (parsed.target) {
        afficherAideCommande(parsed.target);
      } else {
        afficherAideGenerale();
      }
      return;
    }

    if (!COMMANDES_AIDE[parsed.command]) {
      console.error(`Erreur : commande inconnue "${parsed.command}".`);
      afficherAideGenerale();
      process.exit(1);
    }

    const db = new Database();
    const journal = new Journal();
    db.initIfNotExists();

    if (parsed.command !== 'verifier') {
      const checkBase = verifierFichier(db.filePath);
      if (!checkBase.valid) {
        checkBase.errors.forEach((e) => console.error(`Ligne ${e.line} : ${e.reason}`));
        console.error(`${checkBase.errors.length} erreur(s), fichier non valide.`);
        process.exit(1);
      }
    }

    switch (parsed.command) {
      case 'historique': {
        console.log(journal.formatTable());
        break;
      }

      case 'verifier': {
        const cible = parsed.positionals[0] || db.filePath;
        const res = verifierFichier(cible);
        if (!res.valid) {
          res.errors.forEach((e) => console.error(`Ligne ${e.line} : ${e.reason}`));
          console.error(`${res.errors.length} erreur(s), fichier non valide.`);
          process.exit(1);
        }
        console.log(`Fichier valide : ${res.domainCount} domaine(s), ${res.ficheCount} fiche(s)`);
        break;
      }

      case 'importer': {
        if (parsed.positionals.length === 0) {
          console.error('Erreur : veuillez spécifier au moins un fichier .vcf ou .bp à importer.');
          afficherAideCommande('importer');
          process.exit(1);
        }
        const res = await importerFichiers(db, journal, parsed.positionals, parsed.options);
        if (!res.success) {
          process.exit(1);
        }
        break;
      }

      case 'exporter': {
        await exporterProspects(db, journal, parsed.options);
        break;
      }

      case 'rechercher': {
        if (!parsed.options.nom && !parsed.options.entreprise && !parsed.options.domaine) {
          afficherAideCommande('rechercher');
          process.exit(1);
        }
        rechercherProspects(db, parsed.options);
        break;
      }

      case 'doublons': {
        const io = creerIoConsole();
        try {
          await lancerDoublons(
            {
              charger: () => chargerFichesPlates(db),
              enregistrer: (fiches) => db.save(db.groupByDomaine(fiches)),
              journaliser: (entree) => journal.append(entree),
              verifier: (fiches) => parseBp(db.serialize(db.groupByDomaine(fiches))),
              io,
            },
            { lister: Boolean(parsed.options.lister) }
          );
        } finally {
          io.fermer();
        }
        break;
      }

      case 'stats': {
        const fiches = chargerFichesPlates(db);
        const resultat = await genererStats(fiches, {
          domaine: parsed.options.domaine,
          sortie: parsed.options.sortie,
        });
        resultat.lignes.forEach((ligne) => console.log(ligne));
        break;
      }
    }
  } catch (err) {
    console.error(`Erreur : ${err.message}`);
    process.exit(1);
  }
}

main();