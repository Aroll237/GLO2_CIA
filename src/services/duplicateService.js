'use strict';
/**
 * SPEC_5 : détecter et résoudre les doublons de prospects.
 *
 * Cœur logique INDÉPENDANT de la CLI (SPEC_NF_2) : aucune lecture de fichier ici.
 * La base, le journal et les entrées/sorties sont injectés (voir lancerDoublons).
 *
 * Modèle de fiche : { domaine, nom, prenom, entreprise, fonction, email, telephone1, telephone2, remarque }
 */

// ============ Outils internes (autonomes : ce fichier n'a besoin d'aucun autre fichier du projet) ============
/**
 * ⚠️ VERSION MINIMALE de secours (celle de Clément la remplace).
 * Les services de Malik n'utilisent que ces deux fonctions :
 *   normaliserTexte(s)      -> minuscules, sans accents, espaces nettoyés
 *   normaliserTelephone(s)  -> chiffres seulement, +33 devient 0
 */
function normaliserTexte(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normaliserTelephone(s) {
  if (!s) return '';
  let t = String(s).replace(/[^\d+]/g, '');
  if (t.startsWith('+33')) t = '0' + t.slice(3);
  else if (t.startsWith('0033')) t = '0' + t.slice(4);
  return t;
}


/**
 * Outils sur le champ "Remarque" d'une fiche (SPEC_5, SPEC_6, SPEC_7).
 * Format : "JJ/MM/AA - texte; JJ/MM/AA - texte" (année AA lue 20AA).
 */

const RE_REMARQUE = /^(\d{2})\/(\d{2})\/(\d{2})\s*[:-]\s*([\s\S]*)$/;

/** Découpe la chaîne Remarque en [{ brut, date (Date UTC | null), texte }] */
function parseRemarques(chaine) {
  if (!chaine) return [];
  return String(chaine)
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((brut) => {
      const m = RE_REMARQUE.exec(brut);
      if (!m) return { brut, date: null, texte: brut };
      const jour = Number(m[1]);
      const mois = Number(m[2]);
      const annee = 2000 + Number(m[3]);
      const d = new Date(Date.UTC(annee, mois - 1, jour));
      const valide =
        d.getUTCFullYear() === annee && d.getUTCMonth() === mois - 1 && d.getUTCDate() === jour;
      return { brut, date: valide ? d : null, texte: m[4].trim() };
    });
}

function formaterRemarques(liste) {
  return liste.map((r) => r.brut).join('; ');
}

/** Date JJ/MM/AAAA (UTC) */
function dateLongue(d) {
  const j = String(d.getUTCDate()).padStart(2, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${j}/${m}/${d.getUTCFullYear()}`;
}

/** Date la plus récente des remarques d'une fiche, ou null. */
function dateReference(fiche) {
  let best = null;
  for (const r of parseRemarques(fiche.remarque)) {
    if (r.date && (!best || r.date > best)) best = r.date;
  }
  return best;
}

/** Date la plus ancienne, ou null. */
function datePlusAncienne(fiche) {
  let best = null;
  for (const r of parseRemarques(fiche.remarque)) {
    if (r.date && (!best || r.date < best)) best = r.date;
  }
  return best;
}

/** Clé pour ne pas répéter deux remarques identiques. */
function cleRemarque(r) {
  return r.date
    ? `${r.date.toISOString().slice(0, 10)}|${normaliserTexte(r.texte)}`
    : `?|${normaliserTexte(r.brut)}`;
}


/**
 * Règle "Même prospect" (cahier des charges 4.2.5), commune à SPEC_1 et SPEC_5.
 * Deux fiches sont le même prospect si elles ont le même nom ET :
 *  1) même prénom et même email
 *  2) email manquant sur l'une des deux : même prénom et (même téléphone ou même entreprise)
 *  3) prénom manquant sur l'une des deux : même email ou même téléphone
 * Le nom seul ne suffit jamais.
 *
 * Modèle de fiche attendu :
 *  { domaine, nom, prenom, entreprise, fonction, email, tel1, tel2, remarque }
 */

/** Pré-calcule les valeurs normalisées d'une fiche (évite de recalculer à chaque paire). */
function cle(fiche) {
  return {
    domaine: normaliserTexte(fiche.domaine),
    nom: normaliserTexte(fiche.nom),
    prenom: normaliserTexte(fiche.prenom),
    entreprise: normaliserTexte(fiche.entreprise),
    email: normaliserTexte(fiche.email),
    tels: [normaliserTelephone(fiche.telephone1), normaliserTelephone(fiche.telephone2)].filter(Boolean),
  };
}

function telCommun(a, b) {
  return a.tels.some((t) => b.tels.includes(t));
}

/**
 * Compare deux clés. Retourne le critère (libellé de 4.2.4.7) ou null.
 */
function comparerCles(a, b) {
  if (!a.nom || a.nom !== b.nom) return null;

  // 3) prénom manquant sur l'une des deux
  if (!a.prenom || !b.prenom) {
    if (a.email && a.email === b.email) return 'nom, email';
    if (telCommun(a, b)) return 'nom, téléphone';
    return null;
  }
  if (a.prenom !== b.prenom) return null;

  // 1) même prénom + même email
  if (a.email && b.email) return a.email === b.email ? 'nom, prénom, email' : null;

  // 2) email manquant sur l'une des deux
  if (telCommun(a, b)) return 'nom, prénom, téléphone';
  if (a.entreprise && a.entreprise === b.entreprise) return 'nom, prénom, entreprise';
  return null;
}

function memeProspect(f1, f2) {
  return comparerCles(cle(f1), cle(f2));
}

/**
 * Regroupe les fiches "même prospect" par transitivité (union-find).
 * @param {object[]} fiches
 * @param {{parDomaine?: boolean}} opts  parDomaine=true : on ne compare que dans un même domaine
 * @returns {{indices:number[], critere:string}[]}  groupes de 2 fiches ou plus
 */
function regrouper(fiches, { parDomaine = true } = {}) {
  const cles = fiches.map(cle);
  const parent = fiches.map((_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const criterePremier = new Map(); // racine -> premier critère trouvé

  for (let i = 0; i < fiches.length; i++) {
    for (let j = i + 1; j < fiches.length; j++) {
      if (parDomaine && cles[i].domaine !== cles[j].domaine) continue;
      const critere = comparerCles(cles[i], cles[j]);
      if (!critere) continue;
      const ri = find(i);
      const rj = find(j);
      const crit = criterePremier.get(ri) || criterePremier.get(rj) || critere;
      if (ri !== rj) parent[rj] = ri;
      criterePremier.set(find(i), crit);
    }
  }

  const groupes = new Map();
  fiches.forEach((_, i) => {
    const r = find(i);
    if (!groupes.has(r)) groupes.set(r, []);
    groupes.get(r).push(i);
  });
  return [...groupes.entries()]
    .filter(([, idx]) => idx.length >= 2)
    .map(([r, indices]) => ({ indices, critere: criterePremier.get(r) }));
}


// ============ Fin des outils internes ============

const CHAMPS = [
  { cle: 'nom', libelle: 'Nom' },
  { cle: 'prenom', libelle: 'Prénom' },
  { cle: 'entreprise', libelle: 'Entreprise' },
  { cle: 'fonction', libelle: 'Fonction' },
  { cle: 'email', libelle: 'Email' },
  { cle: 'telephone1', libelle: 'Téléphone1' },
  { cle: 'telephone2', libelle: 'Téléphone2' },
];

const vide = (v) => v === undefined || v === null || String(v).trim() === '';
const norm = (cleChamp, v) =>
  cleChamp === 'telephone1' || cleChamp === 'telephone2' ? normaliserTelephone(v) : normaliserTexte(v);

/* ------------------------------------------------------------------ */
/* Détection                                                          */
/* ------------------------------------------------------------------ */

/**
 * Détecte les groupes de doublons (même domaine) et les signalements
 * (même prospect présent dans des domaines différents, sans fusion).
 */
function detecter(fiches) {
  const groupes = regrouper(fiches, { parDomaine: true }).map((g) => ({
    domaine: fiches[g.indices[0]].domaine,
    indices: g.indices,
    critere: g.critere,
  }));

  const signalements = regrouper(fiches, { parDomaine: false })
    .map((g) => {
      const domaines = [...new Set(g.indices.map((i) => fiches[i].domaine))];
      if (domaines.length < 2) return null;
      const f = fiches[g.indices[0]];
      const texte = [`${f.nom} ${f.prenom || ''}`.trim(), f.entreprise].filter((x) => !vide(x)).join(' - ');
      return { texte, domaines: domaines.sort((a, b) => a.localeCompare(b, 'fr')) };
    })
    .filter(Boolean);

  return { groupes, signalements };
}

/* ------------------------------------------------------------------ */
/* Analyse et fusion d'un groupe                                      */
/* ------------------------------------------------------------------ */

/** Fusionne les remarques de plusieurs fiches : sans doublon, triées par date. */
function fusionnerRemarques(fichesGroupe) {
  const vues = new Set();
  const toutes = [];
  for (const f of fichesGroupe) {
    for (const r of parseRemarques(f.remarque)) {
      const k = cleRemarque(r);
      if (vues.has(k)) continue;
      vues.add(k);
      toutes.push(r);
    }
  }
  // tri chronologique (remarques sans date en tête), stable
  return toutes
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const da = a.r.date ? a.r.date.getTime() : -Infinity;
      const db = b.r.date ? b.r.date.getTime() : -Infinity;
      return da === db ? a.i - b.i : da < db ? -1 : 1;
    })
    .map((x) => x.r);
}

/**
 * Analyse un groupe : champs divergents + valeur proposée.
 * Valeur proposée = celle de la fiche à la date de référence la plus récente ;
 * une valeur vide n'est jamais proposée si une autre fiche en a une.
 * Une fiche sans remarque datée est considérée comme la plus ancienne.
 */
function analyserGroupe(fichesGroupe) {
  const refs = fichesGroupe.map(dateReference);
  const t = (i) => (refs[i] ? refs[i].getTime() : -Infinity);

  const proposition = {};
  const divergences = [];

  for (const { cle, libelle } of CHAMPS) {
    // fiche la plus récente (à égalité : la dernière) parmi celles qui ont une valeur
    let meilleur = -1;
    fichesGroupe.forEach((f, i) => {
      if (vide(f[cle])) return;
      if (meilleur === -1 || t(i) >= t(meilleur)) meilleur = i;
    });
    proposition[cle] = meilleur === -1 ? '' : fichesGroupe[meilleur][cle];

    const distinctes = new Set(
      fichesGroupe.filter((f) => !vide(f[cle])).map((f) => norm(cle, f[cle]))
    );
    if (distinctes.size >= 2) {
      divergences.push({
        cle,
        libelle,
        valeurs: fichesGroupe.map((f, i) => ({ numero: i + 1, valeur: f[cle] || '' })),
      });
    }
  }

  const remarques = fusionnerRemarques(fichesGroupe);
  return { refs, proposition, divergences, remarques };
}

/** Construit la fiche fusionnée (proposition + corrections du responsable). */
function fusionnerGroupe(fichesGroupe, corrections = {}) {
  const { proposition, remarques } = analyserGroupe(fichesGroupe);
  return {
    ...fichesGroupe[0],
    ...proposition,
    ...corrections,
    domaine: fichesGroupe[0].domaine,
    remarque: formaterRemarques(remarques),
  };
}

/* ------------------------------------------------------------------ */
/* Affichages (4.2.4.7)                                               */
/* ------------------------------------------------------------------ */

function lignesDivergences(analyse, corrections = {}) {
  if (!analyse.divergences.length) return [];
  const lignes = ['  Champs différents :'];
  for (const d of analyse.divergences) {
    const vals = d.valeurs.map((v) => `[${v.numero}]${v.valeur ? ' ' + v.valeur : ''}`).join(' | ');
    const propose = d.cle in corrections ? corrections[d.cle] : analyse.proposition[d.cle];
    lignes.push(`    ${d.libelle} : ${vals} -> proposé : ${propose || ''}`.trimEnd());
  }
  return lignes;
}

function lignesGroupe(fichesGroupe, groupe, analyse, numero, total, corrections = {}) {
  const lignes = [
    `Groupe ${numero}/${total} - ${groupe.domaine} (${fichesGroupe.length} fiches, critère : ${groupe.critere})`,
  ];
  fichesGroupe.forEach((f, i) => {
    const d = analyse.refs[i];
    const id = [`${f.nom} ${f.prenom || ''}`.trim(), f.entreprise].filter((x) => !vide(x)).join(' - ');
    lignes.push(`  [${i + 1}] ${id} - dernier contact : ${d ? dateLongue(d) : 'aucun'}`);
  });
  lignes.push(...lignesDivergences(analyse, corrections));
  lignes.push(`  Remarques : ${analyse.remarques.length} conservée(s)`);
  return lignes;
}

function lignesSignalements(signalements) {
  return signalements.map((s) => `Signalé (domaines différents) : ${s.texte} - ${s.domaines.join(', ')}`);
}

/* ------------------------------------------------------------------ */
/* Orchestration                                                      */
/* ------------------------------------------------------------------ */

const INVITE = 'Choix [V]alider / [M]odifier / [P]as un doublon / [Q]uitter : ';

function trouverChamp(saisie) {
  const s = normaliserTexte(saisie);
  return CHAMPS.find((c) => normaliserTexte(c.libelle) === s || c.cle === s);
}

/**
 * Parcourt les doublons.
 * @param {object[]} fiches  base de travail (liste plate de fiches)
 * @param {{ecrire:(s:string)=>void, demander:(q:string)=>Promise<string>}} io
 * @param {{lister?:boolean}} opts
 * @returns {Promise<{etat:'aucun'|'liste'|'abandon'|'termine', fiches:object[], avant:number, apres:number,
 *                    groupesFusionnes:number, refuses:number}>}
 */
async function resoudreDoublons(fiches, io, { lister = false } = {}) {
  const { groupes, signalements } = detecter(fiches);
  const bilan = { avant: fiches.length, apres: fiches.length, groupesFusionnes: 0, refuses: 0 };

  if (groupes.length === 0) {
    io.ecrire('Aucun doublon détecté.');
    lignesSignalements(signalements).forEach((l) => io.ecrire(l));
    return { etat: 'aucun', fiches, ...bilan };
  }

  const decisions = []; // { groupe, fiche fusionnée }

  for (let n = 0; n < groupes.length; n++) {
    const groupe = groupes[n];
    const fg = groupe.indices.map((i) => fiches[i]);
    const analyse = analyserGroupe(fg);
    lignesGroupe(fg, groupe, analyse, n + 1, groupes.length).forEach((l) => io.ecrire(l));
    if (lister) continue;

    const corrections = {};
    let choix = null;
    while (!choix) {
      const rep = (await io.demander(INVITE)).trim().toUpperCase();
      if (rep === 'V') choix = 'V';
      else if (rep === 'P') choix = 'P';
      else if (rep === 'Q') choix = 'Q';
      else if (rep === 'M') {
        const champ = trouverChamp(await io.demander('Libellé du champ à modifier : '));
        if (!champ) {
          io.ecrire(`Champ inconnu. Champs possibles : ${CHAMPS.map((c) => c.libelle).join(', ')}`);
          continue;
        }
        corrections[champ.cle] = (await io.demander(`Nouvelle valeur de ${champ.libelle} : `)).trim();
        lignesDivergences(analyse, corrections).forEach((l) => io.ecrire(l));
        io.ecrire(`  ${champ.libelle} : ${corrections[champ.cle] || '(vide)'}`);
      } else {
        io.ecrire('Choix invalide : V, M, P ou Q attendu.');
      }
    }

    if (choix === 'Q') {
      io.ecrire('Abandon : la base de travail n\'est pas modifiée.');
      return { etat: 'abandon', fiches, ...bilan };
    }
    if (choix === 'P') bilan.refuses++;
    else decisions.push({ groupe, fiche: fusionnerGroupe(fg, corrections) });
  }

  lignesSignalements(signalements).forEach((l) => io.ecrire(l));

  if (lister) {
    io.ecrire(`${groupes.length} groupe(s) de doublons, ${signalements.length} signalement(s). Base non modifiée.`);
    return { etat: 'liste', fiches, ...bilan };
  }

  // Applique les fusions : la fiche fusionnée prend la place de la 1re fiche du groupe
  const aSupprimer = new Set();
  const remplacement = new Map();
  for (const { groupe, fiche } of decisions) {
    remplacement.set(groupe.indices[0], fiche);
    groupe.indices.slice(1).forEach((i) => aSupprimer.add(i));
  }
  const apres = [];
  fiches.forEach((f, i) => {
    if (aSupprimer.has(i)) return;
    apres.push(remplacement.get(i) || f);
  });

  bilan.apres = apres.length;
  bilan.groupesFusionnes = decisions.length;
  io.ecrire(
    `Avant : ${bilan.avant} fiche(s). Après : ${bilan.apres} fiche(s) (${bilan.groupesFusionnes} groupe(s) fusionné(s), ${bilan.refuses} refusé(s)).`
  );
  return { etat: 'termine', fiches: apres, ...bilan };
}

/**
 * Point d'entrée de la commande `registre doublons [--lister]`.
 * Tout ce qui touche aux fichiers est injecté (à brancher sur Database.js / Journal.js / validator.js) :
 *
 *  deps.charger()            -> fiches[]          (lit la base de travail)
 *  deps.enregistrer(fiches)  -> void|Promise      (écriture atomique de la base)
 *  deps.journaliser(entree)  -> void|Promise      (Journal.js : {operation, commercial, fichier, nbFiches})
 *  deps.verifier(fiches)     -> string[]          (optionnel, SPEC_3 : liste d'erreurs, [] si OK)
 *  deps.io                   -> { ecrire, demander }
 */
async function lancerDoublons(deps, { lister = false } = {}) {
  const fiches = await deps.charger();
  const res = await resoudreDoublons(fiches, deps.io, { lister });
  if (res.etat !== 'termine') return res;

  const rep = (await deps.io.demander('Enregistrer la base de travail ? [o/n] : ')).trim().toLowerCase();
  if (rep !== 'o') {
    deps.io.ecrire('Base de travail non modifiée.');
    return { ...res, etat: 'abandon', fiches };
  }

  if (deps.verifier) {
    const erreurs = await deps.verifier(res.fiches);
    if (erreurs.length) {
      erreurs.forEach((e) => deps.io.ecrire(e));
      deps.io.ecrire('Base non conforme : enregistrement annulé.');
      return { ...res, etat: 'abandon', fiches };
    }
  }

  // SPEC_8 : si le journal est inaccessible, l'opération est refusée (on journalise AVANT d'écrire la base).
  await deps.journaliser({
    operation: 'doublons',
    commercial: null,
    fichier: null,
    nbFiches: res.avant - res.apres, // nombre de fiches supprimées par la fusion
  });
  await deps.enregistrer(res.fiches);
  return res;
}

/** Entrées/sorties console prêtes à l'emploi pour bin/registre.js. */
function creerIoConsole() {
  const readline = require('node:readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return {
    ecrire: (s) => console.log(s),
    demander: (q) => new Promise((resolve) => rl.question(q, resolve)),
    fermer: () => rl.close(),
  };
}

module.exports = {
  CHAMPS,
  detecter,
  analyserGroupe,
  fusionnerGroupe,
  fusionnerRemarques,
  resoudreDoublons,
  lancerDoublons,
  creerIoConsole,
};
