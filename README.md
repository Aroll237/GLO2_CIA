# Registre CIA — Gestionnaire de Base Prospects en Ligne de Commande

Application en ligne de commande (CLI) développée en **Node.js** pour la gestion, la vérification, la déduplication, l'analyse statistique et l'échange (import/export) de fichiers de prospection commerciale aux formats **Base Prospects (`.bp`)** et **vCard (`.vcf` 2.1 / 3.0 / 4.0)**.

---

## 1. Prérequis et Installation

### Prérequis système
* **Node.js** : version `18.x` ou supérieure recommandée
* **npm** : installé automatiquement avec Node.js
* Système d'exploitation : Linux, macOS ou Windows (via Terminal / PowerShell / Git Bash)

### Installation du projet
1. Cloner le dépôt et se placer dans le répertoire du projet :
   ```bash
   git clone <url-du-depot>
   cd GLO2_CIA
   ```
2. Installer les dépendances nécessaires :
   ```bash
   npm install
   ```
3. Vérifier le bon fonctionnement de la CLI :
   ```bash
   node bin/registre.js aide
   ```
   *(Optionnel — installation globale pour utiliser directement la commande `registre` sans `node bin/registre.js`)* :
   ```bash
   npm link
   registre aide
   ```

---

## 2. Dépendances du projet

| Dépendance | Version | Rôle dans l'application |
| :--- | :--- | :--- |
| **`vega`** | `^5.x` / `^6.x` | Moteur de rendu graphique permettant de compiler les spécifications de graphiques vers le format vectoriel **SVG**. |
| **`vega-lite`** | `^5.x` | Grammaire graphique déclarative utilisée pour générer les diagrammes statistiques (répartition par domaine, évolution temporelle des contacts). |
| **`jasmine`** *(devDependency)* | `^5.x` | Framework de tests unitaires et d'intégration exécutant la suite de validation du projet. |
| **Modules natifs Node.js** (`fs`, `path`, `readline`) | Intégrés | Lecture/écriture atomique des fichiers `.bp`, `.vcf`, `.svg` et du journal d'opérations, gestion des chemins et invites interactives en console. |

---

## 3. Architecture du projet

```text
GLO2_CIA/
├── bin/
│   └── registre.js                  # Point d'entrée CLI et routage des commandes
├── data/
│   ├── base.bp                      # Base de travail principale (créée automatiquement à l'initialisation)
│   └── journal.log                  # Journal horodaté des opérations (import, doublons, export)
├── docs/                            # Documentation technique, grammaires ABNF et cahier des charges
├── src/
│   ├── core/
│   │   ├── bpParser.js              # Analyseur lexical/syntaxique et validateur de fichiers .bp
│   │   ├── vcardParser.js           # Analyseur vCard (.vcf 2.1, 3.0, 4.0) + décodage Quoted-Printable
│   │   ├── normalizer.js            # Normalisation des textes (accents, casse) et téléphones (+33 -> 0...)
│   │   ├── validator.js             # Validateurs métier (13 domaines, emails, téléphones, dates JJ/MM/AA)
│   │   └── matcher.js               # Algorithmes de comparaison et détection de doublons
│   ├── models/
│   │   ├── Database.js              # Gestion de la base de travail data/base.bp et des 13 domaines officiels
│   │   └── Journal.js               # Gestion de la traçabilité dans data/journal.log
│   └── services/
│       ├── importerService.js       # Importation transactionnelle (.bp / .vcf) et résolution interactive
│       ├── exporterService.js       # Exportation filtrée (.vcf 4.0 / .bp) sans écrasement de fichiers
│       ├── searchService.js         # Recherche multicritères et chronologie des échanges
│       ├── duplicateService.js      # Détection et fusion interactive des fiches en doublon
│       └── statsService.js          # Calculs statistiques et génération de graphiques SVG (Vega-Lite)
├── tests/                           # Suite de tests unitaires Jasmine et jeux de données de test
└── package.json
```

---

## 4. Guide d'utilisation et Commandes CLI

Toutes les commandes s'exécutent via `node bin/registre.js <commande> [options]` (ou `registre <commande> [options]` après `npm link`).

### 4.1 Aide générale (`aide`)
Affiche la syntaxe complète, les options disponibles et des exemples d'utilisation pour chaque commande :
```bash
node bin/registre.js aide
```

### 4.2 Vérifier la conformité d'un fichier (`verifier`)
Contrôle la syntaxe (blocs `### Domaine: ... END`, ordre strict des champs) et la sémantique (domaines officiels, emails, téléphones, dates `JJ/MM/AA`) d'un fichier `.bp` :
```bash
node bin/registre.js verifier chemin/vers/fichier.bp
# Sans argument, vérifie directement la base de travail data/base.bp :
node bin/registre.js verifier
```

### 4.3 Importer des prospects (`importer`)
Importe un ou plusieurs fichiers `.bp` ou `.vcf` dans la base de travail `data/base.bp` et enregistre l'opération dans `data/journal.log` :
```bash
node bin/registre.js importer prospects_salon.bp contacts_mobile.vcf --commercial "Dupont"
```
* **Mode transactionnel :** si l'un des fichiers présente une erreur structurelle bloquante, aucune modification n'est appliquée à la base.
* **Domaines manquants (`.vcf`) :** si une vCard n'a pas de catégorie correspondant aux 13 domaines officiels, un menu numéroté (`1` à `13`, ou `0` pour ignorer) s'affiche en console.
* **Gestion des doublons à l'import :** fusion automatique si aucun champ n'entre en conflit, ou demande d'arbitrage `[V]alider / [M]odifier / [P]as un doublon / [D]écider plus tard`.

### 4.4 Rechercher des prospects (`rechercher`)
Recherche par critère(s) combiné(s) (`--nom`, `--entreprise`, `--domaine`) de manière insensible à la casse et aux accents :
```bash
# Affichage synthétique en tableau aligné
node bin/registre.js rechercher --domaine "Transport" --entreprise "Logi"

# Affichage détaillé avec historique chronologique complet des échanges
node bin/registre.js rechercher --nom "Martin" --detail
```

### 4.5 Détecter et fusionner les doublons (`doublons`)
Analyse la base de travail pour repérer les fiches en doublon au sein d'un même domaine :
```bash
# Lister uniquement les doublons détectés sans modifier la base
node bin/registre.js doublons --lister

# Lancer la résolution interactive (fusion, modification manuelle, conservation ou report)
node bin/registre.js doublons --commercial "Dupont"
```

### 4.6 Générer des statistiques et graphiques (`stats`)
Calcule les indicateurs clés de la base (nombre de fiches par domaine, taux de complétude des champs, activité de prospection dans le temps) et exporte des graphiques vectoriels au format `.svg` :
```bash
# Statistiques globales sur toute la base
node bin/registre.js stats

# Statistiques ciblées sur un domaine précis
node bin/registre.js stats --domaine "Sécurité électronique"
```

### 4.7 Exporter des prospects (`exporter`)
Exporte tout ou partie de la base vers un fichier `.vcf` (vCard 4.0 par défaut) ou `.bp` :
```bash
# Export vCard de tous les domaines (génère export_AAAAMMJJ.vcf)
node bin/registre.js exporter

# Export filtré sur un ou plusieurs domaines vers un fichier .bp nommé
node bin/registre.js exporter --format bp --domaine "Transport,Comptabilité et gestion" --sortie selection.bp
```
* Si le fichier cible existe déjà, un suffixe numérique (`_2`, `_3`...) est ajouté automatiquement afin d'éviter tout écrasement accidentel.

### 4.8 Consulter le journal d'opérations (`historique`)
Affiche l'historique horodaté des imports, fusions de doublons et exports effectués sur la base :
```bash
node bin/registre.js historique
```

---

## 5. Tests et Jeux de Données Fournis

### Exécution des tests unitaires
La suite de tests automatisés repose sur **Jasmine** et couvre l'ensemble des parseurs, validateurs, modèles et services métier :
```bash
npm test
```

### Jeux de données fournis
Le répertoire `tests/` (et/ou `docs/`) contient des jeux de données représentatifs permettant de valider chaque cas d'usage :
* **Fichiers `.bp` valides :** bases multi-domaines respectant les 13 domaines officiels, avec numéros français (`06...`), internationaux (`+33...`), téléphones secondaires optionnels (`Téléphone2`) et historiques de remarques multi-dates.
* **Fichiers `.bp` invalides (cas d'erreurs) :** domaine inconnu, balise `END` manquante, champ obligatoire absent, ordre des champs non respecté, adresse email mal formée, numéro de téléphone invalide ou date inexistante (ex. `31/02/25`).
* **Fichiers `.vcf` (vCard 2.1, 3.0 et 4.0) :** contacts uniques et multi-cartes, lignes repliées (RFC 6350), caractères accentués encodés en `QUOTED-PRINTABLE`, numéros `WORK` / `CELL` et cartes sans catégorie nécessitant une affectation interactive de domaine.

---

## 6. Choix Techniques et Écarts Éventuels au Cahier des Charges

Afin de garantir la robustesse de l'application et une expérience utilisateur cohérente en ligne de commande, les arbitrages suivants ont été retenus :

1. **Normalisation unifiée des numéros français (`+33` $\rightarrow$ `0...`) :**
   * Conformément aux règles de normalisation, les numéros français saisis au format international `+33 X XX XX XX XX` sont automatiquement convertis au format national à 10 chiffres (`0XXXXXXXXX`), tandis que les numéros internationaux étrangers conservent leur indicatif E.164 (`+44...`, `+32...`, etc.). Cela garantit qu'un même contact importé depuis un mobile (`.vcf` en `+33`) et depuis un fichier `.bp` (en `06...`) est systématiquement reconnu comme doublon.
2. **Séparateur des remarques importées depuis vCard :**
   * Dans le format `.bp`, chaque remarque doit suivre la syntaxe stricte `JJ/MM/AA - texte` ou `JJ/MM/AA : texte`. Lorsqu'une propriété `NOTE` d'un fichier `.vcf` ne comporte pas de date en préfixe, l'importateur l'horodate automatiquement à la date du jour sous la forme `JJ/MM/AA - <texte>` et remplace d'éventuels points-virgules internes par des virgules afin de préserver le délimiteur `;` entre remarques.
3. **Priorisation des coordonnées professionnelles lors de l'import vCard :**
   * Lorsqu'une vCard contient plusieurs adresses email ou plusieurs numéros de téléphone, l'importateur sélectionne en priorité l'adresse marquée `TYPE=WORK` pour `Email`, le numéro `TYPE=WORK` pour `Téléphone1` et le numéro `TYPE=CELL` pour `Téléphone2`.
4. **Protection anti-écrasement à l'export (`exporter`) :**
   * Plutôt que d'écraser silencieusement un fichier d'export existant portant le même nom (notamment lors de plusieurs exports le même jour avec le nom par défaut `export_AAAAMMJJ.vcf`), le logiciel incrémente automatiquement le nom du fichier (`export_AAAAMMJJ_2.vcf`, etc.).
5. **Rendu graphique SVG autonome sans navigateur headless :**
   * Pour éviter l'installation de dépendances système lourdes (comme Chromium/Puppeteer) lors de la génération des graphiques statistiques (`stats`), le rendu est effectué directement en **SVG** pur via `vega-lite` et `vega`, offrant une sortie vectorielle légère et consultable directement dans tout navigateur web.
