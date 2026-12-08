'use strict';
/* =========================================================
 * Pizzeria Empire — Pépite Arcade
 * Tycoon pizzeria rétro : du premier client à la franchise.
 *
 * P1 — carte isométrique canvas (pixel art 2:1), tick 1s,
 *      construction/upgrade, save localStorage, HUD mobile,
 *      splash « CRÉER TON EMPIRE ».
 * P2 — ingrédients & stock pizzas (four / comptoir / scooter /
 *      tables / bar), réputation (avis clients), propreté qui
 *      se dégrade, 12 événements aléatoires drôles, rival
 *      Chez Tonio (promos qui piquent des clients).
 * P3 — 6 événements à choix (2 options), tech-tree 4 âges
 *      (Food Truck → Pizzeria de quartier → Chaîne régionale →
 *      Empire Franchise), production plafonnée par âge,
 *      coûts ×1.15, missions du jour (seed date),
 *      chiptune originale WebAudio.
 *
 * La logique reste indépendante du DOM : testable en node
 * (voir test-logic.js). Le rendu ne démarre que dans un navigateur.
 * ========================================================= */

// ---------------- Constantes ----------------
const GRID = 8;                 // carte 8x8 tuiles
const TILE_W = 64;              // largeur d'une tuile iso (px logiques)
const TILE_H = 32;              // hauteur d'une tuile iso
const TICK_MS = 1000;           // un tick = 1 seconde
const SAVE_KEY = 'pizzeria-empire-save-v1';
const MAX_CATCHUP_TICKS = 300;  // rattrapage hors-ligne plafonné à 5 min
const EVENT_COOLDOWN_TICKS = 15; // min 15 s entre deux événements
const EVENT_CHANCE = 0.08;      // 8% par tick après cooldown
const CHOICE_SHARE = 0.35;      // part des événements à choix
const ING_FLOOR = 0.5;          // plancher du multiplicateur d'ingrédients (perks)

// Économie
const START_CASH = 80;
const ING_PER_BAG = 20;         // un sac d'ingrédients
const BAG_COST = 15;            // prix du sac
const GLOBAL_COST_MULT = 1.15;  // coût ×1.15 par unité du même type
const LEVEL_MAX = 5;

// Propreté
const CLEAN_DEGRADE_PER_TICK = 100 / 240; // 100% → 0% en ~4 min
const CLEAN_SOFT_PCT = 30;       // < 30% : toute la production / 2
const CLEAN_SOFT_MULT = 0.5;
const CLEAN_TAP = 2;             // % par coup d'éponge
const CLEAN_TAP_COOLDOWN = 2;    // ticks entre deux coups d'éponge
const GRAND_MENAGE_COST = 12;
const GRAND_MENAGE_HEAL = 35;

// Rival
const RIVAL_RATE = 1.2;          // score Chez Tonio par tick
const RIVAL_PROMO_COOLDOWN = 60; // min 60 s entre deux promos
const RIVAL_PROMO_CHANCE = 0.3;
const RIVAL_PROMO_REP = 5;       // réputation perdue sur une promo
const RIVAL_WAR_CHANCE = 0.25;   // chance de guerre des prix après cooldown
const RIVAL_WAR_COOLDOWN = 180;  // min 3 min entre deux guerres des prix
const RIVAL_WAR_TICKS = 60;      // durée d'une guerre des prix
const RIVAL_WAR_PRICE = 0.85;    // tes prix pendant la guerre des prix
const RIVAL_COUNTER_COST = 60;   // coût de base de la contre-attaque
const RIVAL_COUNTER_COOLDOWN = 120;

const CLIENT_NAMES = ['Gina', 'Marco', 'Sofia', 'Rémi', 'Nadia', 'Bruno',
  'Léa', 'Karim', 'Dédé', 'Mimi', 'Tonio Jr', 'Béa'];

// Prestige (NG+)
const PRESTIGE_MIN_EARNED = 40000; // cash gagné minimum pour passer à la Légende
const PRESTIGE_STAR_STEP = 20000;  // 1 étoile par tranche de 20 000 € gagnés
const STAR_INCOME_BONUS = 0.08;    // +8% de revenus par étoile, permanent

// ---------------- Unités ----------------
const UNITS = {
  four: {
    glyph: '🔥', name: 'Four à bois', cost: 50,
    bake: 0.4, ingPerPizza: 1,
    desc: 'Cuit des pizzas. Mange des ingrédients. Râle un peu.',
  },
  comptoir: {
    glyph: '🧑‍🍳', name: 'Comptoir de service', cost: 70,
    serve: 0.5,
    desc: 'Sert les clients qui font la queue. Transforme les pizzas en cash.',
  },
  scooter: {
    glyph: '🛵', name: 'Scooter de livraison', cost: 120,
    deliv: 0.2, ticket: 10,
    desc: 'Part en livraison avec des pizzas et revient avec des gros tickets.',
  },
  tables: {
    glyph: '🪑', name: 'Tables de salle', cost: 90,
    tips: 0.06,
    desc: 'Les clients s\'assoient, restent, et laissent des pourboires.',
  },
  bar: {
    glyph: '🥤', name: 'Bar à sodas', cost: 80,
    drinks: 1.5,
    desc: 'Une marge en diable tant que la salle tourne.',
  },
  serre: {
    glyph: '🌿', name: 'Jardin d\'herbes', cost: 65, minAge: 0,
    prod: 0.2,
    desc: 'Basilic, origan, romarin. Des ingrédients gratuits qui poussent tout seuls.',
  },
  plonge: {
    glyph: '🧼', name: 'Plonge automatique', cost: 75, minAge: 1,
    clean: 0.05,
    desc: 'La propreté se dégrade moins vite et remonte toute seule. Magique.',
  },
  ecole: {
    glyph: '🎓', name: 'École de pizzaiolos', cost: 150, minAge: 1,
    boost: 0.06,
    desc: 'Fait monter l\'équipe en compétence : production et service accélérés.',
  },
  drone: {
    glyph: '🛸', name: 'Drone de livraison', cost: 260, minAge: 2,
    deliv: 0.3, ticket: 16,
    desc: 'Livraisons au-dessus des bouchons. Les clients se sentent du futur.',
  },
};

// ---------------- Arbre d'améliorations (perks par bâtiment) ----------------
// Un perk se choisit quand une unité atteint le niveau 3 (tier 1)
// puis le niveau 5 (tier 2). Deux choix possibles à chaque palier.
const PERKS = {
  four: {
    t1: [
      { id: 'flamme', name: 'Flamme vive', desc: 'Cuisson +25% sur ce four.', mods: { bake: 1.25 } },
      { id: 'econome', name: 'Réglage économe', desc: 'Ce four mange 30% d\'ingrédients en moins.', mods: { ingUse: 0.7 } },
    ],
    t2: [
      { id: 'fournaise', name: 'Fournaise', desc: 'Cuisson +50% sur ce four.', mods: { bake: 1.5 } },
      { id: 'gourmet', name: 'Cuisson gourmet', desc: 'Cuisson +15% et 15% d\'ingrédients en moins.', mods: { bake: 1.15, ingUse: 0.85 } },
    ],
  },
  comptoir: {
    t1: [
      { id: 'rapido', name: 'Service rapido', desc: 'Débit de service +25% sur ce comptoir.', mods: { serve: 1.25 } },
      { id: 'charme', name: 'Accueil charmant', desc: 'Les ventes de ce comptoir montent la réputation +40% plus vite.', mods: { repGain: 1.4 } },
    ],
    t2: [
      { id: 'eclair', name: 'Comptoir éclair', desc: 'Débit de service +50% sur ce comptoir.', mods: { serve: 1.5 } },
      { id: 'sourire', name: 'Sourire d\'or', desc: 'Réputation +60% plus vite et pourboires +20%.', mods: { repGain: 1.6, tips: 1.2 } },
    ],
  },
  scooter: {
    t1: [
      { id: 'nitro', name: 'Kit nitro', desc: 'Livraisons +50% sur ce scooter.', mods: { deliv: 1.5 } },
      { id: 'premium', name: 'Courses premium', desc: 'Tickets de livraison +40% sur ce scooter.', mods: { ticket: 1.4 } },
    ],
    t2: [
      { id: 'turbo', name: 'Moteur turbo', desc: 'Livraisons +50% et tickets +20%.', mods: { deliv: 1.5, ticket: 1.2 } },
      { id: 'flotte', name: 'Contrat flotte', desc: 'Tickets de livraison +60% sur ce scooter.', mods: { ticket: 1.6 } },
    ],
  },
  tables: {
    t1: [
      { id: 'confort', name: 'Coussins moelleux', desc: 'Pourboires +40% sur ces tables.', mods: { tips: 1.4 } },
      { id: 'guirlandes', name: 'Guirlandes lumineuses', desc: 'Pourboires +15% et réputation +15% plus vite.', mods: { tips: 1.15, repGain: 1.15 } },
    ],
    t2: [
      { id: 'grandvoile', name: 'Grand voile d\'été', desc: 'Pourboires +60% sur ces tables.', mods: { tips: 1.6 } },
      { id: 'terrasse', name: 'Esprit terrasse', desc: 'Pourboires +20% et réputation +30% plus vite.', mods: { tips: 1.2, repGain: 1.3 } },
    ],
  },
  bar: {
    t1: [
      { id: 'sirop', name: 'Sirops maison', desc: 'Marge boissons +40% sur ce bar.', mods: { drinks: 1.4 } },
      { id: 'fraicheur', name: 'Chaîne du froid', desc: 'Marge +20% et réputation +10% plus vite.', mods: { drinks: 1.2, repGain: 1.1 } },
    ],
    t2: [
      { id: 'cocktails', name: 'Carte cocktails', desc: 'Marge boissons +60% sur ce bar.', mods: { drinks: 1.6 } },
      { id: 'glaciere', name: 'Glacière XXL', desc: 'Marge +35% et pourboires +20%.', mods: { drinks: 1.35, tips: 1.2 } },
    ],
  },
  serre: {
    t1: [
      { id: 'chaude', name: 'Serre chaude', desc: 'Production d\'herbes +40% sur cette serre.', mods: { prod: 1.4 } },
      { id: 'rares', name: 'Herbes rares', desc: 'Production +15% et +0,20 € par pizza vendue.', mods: { prod: 1.15, price: 0.2 } },
    ],
    t2: [
      { id: 'jungle', name: 'Jungle d\'herbes', desc: 'Production d\'herbes +60% sur cette serre.', mods: { prod: 1.6 } },
      { id: 'basilicor', name: 'Basilic doré', desc: 'Production +25% et +0,40 € par pizza vendue.', mods: { prod: 1.25, price: 0.4 } },
    ],
  },
  plonge: {
    t1: [
      { id: 'jet', name: 'Jet haute pression', desc: 'Nettoyage +60% plus efficace sur cette plonge.', mods: { clean: 1.6 } },
      { id: 'savon', name: 'Savon premium', desc: 'Nettoyage +35% et réputation +10% plus vite.', mods: { clean: 1.35, repGain: 1.1 } },
    ],
    t2: [
      { id: 'robot', name: 'Robot laveur', desc: 'Nettoyage +80% plus efficace sur cette plonge.', mods: { clean: 1.8 } },
      { id: 'hygiene', name: 'Hygiène dorée', desc: 'Nettoyage +40% et réputation +15% plus vite.', mods: { clean: 1.4, repGain: 1.15 } },
    ],
  },
  ecole: {
    t1: [
      { id: 'cours', name: 'Cours du soir', desc: 'L\'école booste la production +15% en plus.', mods: { boost: 1.15 } },
      { id: 'equipe', name: 'Esprit d\'équipe', desc: 'Boost +8% et réputation +10% plus vite.', mods: { boost: 1.08, repGain: 1.1 } },
    ],
    t2: [
      { id: 'masterclass', name: 'Masterclass', desc: 'L\'école booste la production +25% en plus.', mods: { boost: 1.25 } },
      { id: 'ascenseur', name: 'Ascenseur social', desc: 'Boost +20% et réputation +10% plus vite.', mods: { boost: 1.2, repGain: 1.1 } },
    ],
  },
  drone: {
    t1: [
      { id: 'helices', name: 'Hélices carbone', desc: 'Livraisons +50% sur ce drone.', mods: { deliv: 1.5 } },
      { id: 'gps', name: 'GPS malin', desc: 'Tickets +30% sur ce drone.', mods: { ticket: 1.3 } },
    ],
    t2: [
      { id: 'essaim', name: 'Mode essaim', desc: 'Livraisons +60% sur ce drone.', mods: { deliv: 1.6 } },
      { id: 'condor', name: 'Vol condor', desc: 'Livraisons +20% et tickets +50%.', mods: { deliv: 1.2, ticket: 1.5 } },
    ],
  },
};

// ---------------- Staff à embaucher ----------------
const STAFF = {
  pizzaiolo: {
    glyph: '👨‍🍳', name: 'Pizzaiolo adjoint', hireCost: 120, wage: 0.6,
    bake: 0.15, desc: 'Pétrit, garnit, enfourne. +0,15 pizza/s par recrue.',
  },
  serveur: {
    glyph: '🤵', name: 'Serveur en salle', hireCost: 100, wage: 0.5,
    serve: 0.12, desc: 'File d\'attente fluidifiée. +0,12 service/s par recrue.',
  },
  livreur: {
    glyph: '🧢', name: 'Livreur express', hireCost: 140, wage: 0.55,
    deliv: 0.1, desc: 'Un scooter de plus dans la rue. +0,1 livraison/s par recrue.',
  },
  agent: {
    glyph: '🧹', name: 'Agent d\'entretien', hireCost: 90, wage: 0.4,
    clean: 0.04, desc: 'Passe la serpillière en continu. +0,04% propreté/s par recrue.',
  },
  comm: {
    glyph: '📣', name: 'Community manager', hireCost: 110, wage: 0.45,
    rep: 0.01, desc: 'Poste des photos de pizzas. +0,01 réputation/s par recrue.',
  },
};
const STAFF_MAX_PER_AGE = 1; // recrues max par métier et par âge atteint

// ---------------- Menu : recettes débloquables ----------------
const RECIPES = [
  { id: 'margherita', glyph: '🍕', name: 'Margherita', cost: 0, bonus: 0, reqAge: 0, reqPrestige: 0, desc: 'La base. Tomate, mozza, amour.' },
  { id: 'reine', glyph: '👑', name: 'La Reine', cost: 180, bonus: 0.6, reqAge: 0, reqPrestige: 0, desc: 'Jambon champignons. Un classique qui paie.' },
  { id: 'calzone', glyph: '🥟', name: 'Calzone mystère', cost: 260, bonus: 0.9, reqAge: 1, reqPrestige: 0, desc: 'Chausson farci. Personne ne sait ce qu\'il y a dedans.' },
  { id: 'quatre', glyph: '🧀', name: 'Quatre Fromages', cost: 340, bonus: 1.2, reqAge: 1, reqPrestige: 0, desc: 'Le fromage appelle le fromage.' },
  { id: 'jardin', glyph: '🥬', name: 'Jardin gourmand', cost: 420, bonus: 1.5, reqAge: 2, reqPrestige: 0, desc: 'Légumes grillés et herbes de ta serre.' },
  { id: 'friture', glyph: '🍤', name: 'Friture suprême', cost: 500, bonus: 1.8, reqAge: 2, reqPrestige: 0, desc: 'Beurre fondu, frites dessus. Le quartier adore.' },
  { id: 'truffe', glyph: '🍄', name: 'Truffe noire suprême', cost: 900, bonus: 3, reqAge: 3, reqPrestige: 0, desc: 'Râpée à la minute devant le client.' },
  { id: 'or', glyph: '✨', name: 'Feuille dorée croustillante', cost: 1500, bonus: 4.5, reqAge: 3, reqPrestige: 0, desc: 'Comestible, brillante, hors de prix.' },
  { id: 'legende', glyph: '🌟', name: 'Recette de la Légende', cost: 2000, bonus: 5, reqAge: 0, reqPrestige: 1, desc: 'Débloquée par le prestige. Le secret des stars.' },
  { id: 'galaxie', glyph: '🌌', name: 'Pizza Galaxie', cost: 3000, bonus: 7, reqAge: 0, reqPrestige: 2, desc: 'Deux prestiges. Couleur cosmos, goût interdit.' },
];

// ---------------- Tech-tree : les 4 âges ----------------
const AGES = [
  {
    id: 0, label: 'Food Truck', glyph: '🛵', price: 1,
    req: { buildings: 0, rep: 0 }, bakeCap: 1, serveCap: 0.8,
    desc: 'Le four plaqué contre un mur. Mais tout empire commence par un rêve.',
  },
  {
    id: 1, label: 'Pizzeria de quartier', glyph: '🏠', price: 1.5,
    req: { buildings: 6, rep: 25 }, bakeCap: 3, serveCap: 2.5,
    desc: 'Des vrais murs, une vraie enseigne, des vrais clients pressés.',
  },
  {
    id: 2, label: 'Chaîne régionale', glyph: '🏢', price: 2.2,
    req: { buildings: 14, rep: 50 }, bakeCap: 6, serveCap: 5,
    desc: 'Trois pizzerias, un logo, et des réunions interminables.',
  },
  {
    id: 3, label: 'Empire Franchise', glyph: '👑', price: 3,
    req: { buildings: 24, rep: 75 }, bakeCap: 12, serveCap: 10,
    desc: 'Ta sauce secrète est enseignée à l\'école du business.',
  },
];

// ---------------- Événements aléatoires (12) ----------------
const EVENTS = [
  {
    id: 'ananas', icon: '🍕', title: 'Débat national sur l\'ananas',
    text: 'Une cliente commande ananas-jambon-miel. Le quartier se déchire sous la photo postée.',
    apply(s) { s.res.rep = clamp(s.res.rep + 6, 0, 100); },
  },
  {
    id: 'souris', icon: '🐀', title: 'Une souris fait du kart dans la cuisine',
    text: 'Elle a fini troisième. Elle est virée mais garde son trophée.',
    apply(s) { s.clean = clamp(s.clean - 10, 0, 100); },
  },
  {
    id: 'influenceur', icon: '📱', title: 'Un influenceur food filme ta pizzeria',
    text: 'Deux millions de vues et quarante mimiques de dégustation plus tard.',
    apply(s) { s.res.rep = clamp(s.res.rep + 10, 0, 100); },
  },
  {
    id: 'levitation', icon: '🔥', title: 'Le four tente un numéro de magie',
    text: 'Il fait disparaître huit pizzas d\'un coup. Le public reste bouche bée.',
    apply(s) { s.res.pizzas = Math.max(0, s.res.pizzas - 8); },
  },
  {
    id: 'farine', icon: '🚚', title: 'Le camion de farine se gare pile devant la porte',
    text: 'Le livreur, monsieur gentil, dépose un bonus surprise et s\'en va en sifflant.',
    apply(s) { s.res.ingredients += 15; },
  },
  {
    id: 'gaz', icon: '💸', title: 'Le compteur de gaz délire',
    text: 'Il annonce un prix digne d\'un orgue de barbarie doré. On paie et on soupire.',
    apply(s) { s.res.cash = Math.max(0, s.res.cash - 40); },
  },
  {
    id: 'fromager', icon: '🧀', title: 'Un fromager fou débarque',
    text: 'Il colle des paquets de morbier partout dans la cuisine et part en courant.',
    apply(s) { s.res.ingredients += 10; s.res.cash = Math.max(0, s.res.cash - 20); },
  },
  {
    id: 'famille', icon: '🪑', title: 'La famille Roussette réserve toute la salle',
    text: 'Quatorze personnes, douze pizzas, un oncle qui chante. La bonne affaire.',
    apply(s) { s.res.cash += 60; s.res.rep = clamp(s.res.rep + 3, 0, 100); },
  },
  {
    id: 'deluge', icon: '🌧️', title: 'Déluge sur le quartier',
    text: 'Les livreurs refusent de sortir. Les clients aussi, du coup. La caisse souffre.',
    apply(s) { s.res.cash = Math.max(0, s.res.cash - 15); },
  },
  {
    id: 'pate', icon: '🏆', title: 'Championnat régional de lancer de pâte',
    text: 'Ton pizzaiolo gagne avec un disque resté en orbite dix secondes.',
    apply(s) { s.res.rep = clamp(s.res.rep + 8, 0, 100); },
  },
  {
    id: 'fromage', icon: '😴', title: 'Le pizzaiolo s\'endort sur le bouton « supplément fromage »',
    text: 'Résultat : cinq pizzas quadruple fromage et un pari perdu avec le livreur.',
    apply(s) { s.res.pizzas += 5; s.res.ingredients = Math.max(0, s.res.ingredients - 5); },
  },
  {
    id: 'chien', icon: '🐕', title: 'Le chien du quartier devient community manager',
    text: 'Il aboie à chaque pizza prête. Les clients adorent le système d\'alerte.',
    apply(s) { s.res.rep = clamp(s.res.rep + 5, 0, 100); },
  },
  {
    id: 'karaoke', icon: '🎤', title: 'Soirée karaoké improvisée',
    text: 'Un client chante faux, tout le monde applaudit. L\'ambiance fait le reste.',
    apply(s) { s.res.rep = clamp(s.res.rep + 6, 0, 100); },
  },
  {
    id: 'coupure', icon: '⚡', title: 'Coupure d\'électricité en pleine production',
    text: 'Le four s\'arrête net. Les bougies sortent, les pizzas attendent.',
    apply(s) { s.res.pizzas = Math.max(0, s.res.pizzas - 4); s.clean = clamp(s.clean - 5, 0, 100); },
  },
  {
    id: 'piege', icon: '🐝', title: 'Un essaim d\'abeilles goûte la garniture',
    text: 'Elles ne partent plus. Le miel qu\'elles laissent devient une recette secrète.',
    apply(s) { s.res.rep = clamp(s.res.rep + 4, 0, 100); s.res.pizzas = Math.max(0, s.res.pizzas - 2); },
  },
  {
    id: 'moonwalk', icon: '🕺', title: 'Le livreur apprend le pas glissé',
    text: 'Chaque livraison se termine par un mini spectacle. Pourboires en pluie.',
    apply(s) { s.res.cash += 35; },
  },
  {
    id: 'panne', icon: '🛠️', title: 'Le monte-charge refuse de bosser le vendredi',
    text: 'Tout remonte à la main. Les épaules chantent, la caisse trinque.',
    apply(s) { s.res.cash = Math.max(0, s.res.cash - 25); },
  },
  {
    id: 'concours', icon: '📺', title: 'Une télé locale filme ta pizzeria',
    text: 'Le reportage passe entre deux matchs. Le quartier entier se sent concerné.',
    apply(s) { s.res.rep = clamp(s.res.rep + 7, 0, 100); },
  },
  {
    id: 'greve', icon: '🚧', title: 'Travaux devant la porte pendant trois jours',
    text: 'Le marteau-pilon donne le tempo. Les clients trouvent un chemin parallèle.',
    apply(s) { s.res.cash = Math.max(0, s.res.cash - 18); s.clean = clamp(s.clean - 8, 0, 100); },
  },
  {
    id: 'mozzarella', icon: '🥛', title: 'Un producteur livre sa mozzarella de trop',
    text: 'Six kilos de fraîcheur sans facture. Il repart en répétant « bonne route. »',
    apply(s) { s.res.ingredients += 12; },
  },
  {
    id: 'anniversaire', icon: '🎂', title: 'Les douze ans du fils du boulanger',
    text: 'Douze gamins, une pizza surprise, des bougies sur la chantilly.',
    apply(s) { s.res.cash += 45; s.res.rep = clamp(s.res.rep + 2, 0, 100); },
  },
  {
    id: 'vague', icon: '🌊', title: 'Canicule : tout le monde veut la part fraîche',
    text: 'Le frigo tourne à fond. Les sodas s\'envolent, l\'eau aussi.',
    apply(s) { s.res.pizzas = Math.max(0, s.res.pizzas - 3); s.res.cash += 20; },
  },
  {
    id: 'odeur', icon: '👃', title: 'L\'odeur de ta cuisine envahit tout le pâté',
    text: 'Les voisins frappent à la porte avec une assiette et un sourire.',
    apply(s) { s.res.rep = clamp(s.res.rep + 5, 0, 100); },
  },
];

// ---------------- Événements à choix (6) ----------------
const CHOICE_EVENTS = [
  {
    id: 'stagiaire', icon: '🦴', title: 'Le stagiaire propose le menu Déchets Zéro',
    text: 'Il veut servir des épluchures gratinées à 9 € l\'assiette. Il a les yeux étoilés.',
    options: [
      { label: 'Tenter l\'expérience', apply(s) { s.res.cash = Math.max(0, s.res.cash - 30); s.res.rep = clamp(s.res.rep + 12, 0, 100); return 'Le quartier en parle depuis trois jours. Éloges unanimes.'; } },
      { label: 'Le recycler en épluchage', apply(s) { s.res.rep = clamp(s.res.rep - 2, 0, 100); return 'Il retourne éplucher des patates, un peu vexé.'; } },
    ],
  },
  {
    id: 'app-livraison', icon: '📱', title: 'Une grosse app de livraison frappe à la porte',
    text: 'Elle veut 25% de commission mais promet des clients en pagaille.',
    options: [
      { label: 'Accepter la commission', apply(s) { s.res.cash += 80; s.res.rep = clamp(s.res.rep - 6, 0, 100); return 'Le cash arrive, les habitués grincement des dents.'; } },
      { label: 'Refuser poliment', apply(s) { s.res.rep = clamp(s.res.rep + 4, 0, 100); return 'Les habitués applaudissent. L\'app fait grise mine.'; } },
    ],
  },
  {
    id: 'debauche', icon: '🕵️', title: 'Chez Tonio tente de débaucher ton pizzaiolo',
    text: 'Il brandit un contrat doré et des lunettes de soleil.',
    options: [
      { label: 'Proposer une augmentation', apply(s) { s.res.cash = Math.max(0, s.res.cash - 50); s.res.rep = clamp(s.res.rep + 2, 0, 100); return 'Ton pizzaiolo reste, ému, avec deux levées de pâte de plus.'; } },
      { label: 'Le laisser filer', apply(s) { s.res.rep = clamp(s.res.rep - 6, 0, 100); return 'Le nouveau recrue brûle une pizza sur trois. Les avis s\'énervent.'; } },
    ],
  },
  {
    id: 'statue', icon: '🎉', title: 'Le maire propose ta statue en fromage',
    text: 'Grandeur nature sur la place. Ça fond vite en été, mais quel honneur.',
    options: [
      { label: 'Accepter fièrement', apply(s) { s.res.cash = Math.max(0, s.res.cash - 60); s.res.rep = clamp(s.res.rep + 15, 0, 100); return 'Touristes et pigeons se disputent la statue.'; } },
      { label: 'Décliner avec classe', apply(s) { s.res.rep = clamp(s.res.rep - 3, 0, 100); return 'Le maire boude. Le fromage respire.'; } },
    ],
  },
  {
    id: 'critique', icon: '🕵️', title: 'Un critique gastronomique entre, anonyme',
    text: 'Fausses moustaches, carnet noir, sourcils sceptiques.',
    options: [
      { label: 'Menu dégustation surprise', apply(s) { s.res.cash = Math.max(0, s.res.cash - 25); if (s.clean >= 50) { s.res.rep = clamp(s.res.rep + 12, 0, 100); return 'Cinq étoiles dans la presse locale. La moustache tremble d\'émotion.'; } s.res.rep = clamp(s.res.rep - 10, 0, 100); return 'Il a vu la plume de la souris. Article féroce en préparation.'; } },
      { label: 'Menu normal, sans chichis', apply(s) { s.res.rep = clamp(s.res.rep + 2, 0, 100); return 'Il repart tranquille. Sobre mais net.'; } },
    ],
  },
  {
    id: 'recette', icon: '🚀', title: 'Une chaîne lointaine veut acheter ta recette',
    text: 'Le chèque est joli. La sauce secrète est précieuse.',
    options: [
      { label: 'Vendre la recette', apply(s) { s.res.cash += 200; s.res.rep = clamp(s.res.rep - 8, 0, 100); return 'Le chèque est encaissé. Les puristes pleurent dans leur part.'; } },
      { label: 'Garder le secret', apply(s) { s.res.rep = clamp(s.res.rep + 5, 0, 100); s.res.cash = Math.max(0, s.res.cash - 10); return 'La sauce reste maison. La légende grandit.'; } },
    ],
  },
  {
    id: 'flotte-tonio', icon: '🏁', title: 'Chez Tonio débauche ton livreur',
    text: 'Un scooter neuf contre ta fidélité. L\'offre est affichée sur son vitrine.',
    options: [
      { label: 'Aligner l\'offre', apply(s) { s.res.cash = Math.max(0, s.res.cash - 45); return 'Ton livreur reste, casque neuf à la clé.'; } },
      { label: 'Le laisser partir', apply(s) { s.res.cash = Math.max(0, s.res.cash - 30); s.res.rep = clamp(s.res.rep - 4, 0, 100); return 'Les livraisons ralentissent une semaine. Le tempérament revient.'; } },
    ],
  },
  {
    id: 'prank', icon: '🎭', title: 'Un influenceur propose un canular en direct',
    text: 'Il veut tester une pizza aux olives confites en cachette dans la reine.',
    options: [
      { label: 'Jouer le jeu', apply(s) { s.res.rep = clamp(s.res.rep + 14, 0, 100); s.res.cash = Math.max(0, s.res.cash - 20); return 'Le live explose. Les olives deviennent cultes.'; } },
      { label: 'Refuser le canular', apply(s) { s.res.rep = clamp(s.res.rep - 1, 0, 100); return 'Il repart chercher une autre victime. Ta réputation reste propre.'; } },
    ],
  },
  {
    id: 'salle-privée', icon: '🕯️', title: 'Une boîte de nuit veut privatiser la salle',
    text: 'Soirée entière réservée, budget conséquent, clientèle bruyante garantie.',
    options: [
      { label: 'Privatiser la salle', apply(s) { s.res.cash += 150; s.clean = clamp(s.clean - 15, 0, 100); return 'Grosse caisse, grosse vaisselle, gros lendemain.'; } },
      { label: 'Garder la salle ouverte', apply(s) { s.res.rep = clamp(s.res.rep + 3, 0, 100); return 'Les habitués gardent leurs tables. La paix a un prix modéré.'; } },
    ],
  },
  {
    id: 'ministre', icon: '🏛️', title: 'Une ministre annonce une visite surprise',
    text: 'Elle veut manger « la pizza des travailleurs » devant les caméras.',
    options: [
      { label: 'Cuisiner la truffe', apply(s) { s.res.cash = Math.max(0, s.res.cash - 70); s.res.rep = clamp(s.res.rep + 16, 0, 100); return 'La photo fait la une. Les puristes saluent le geste.'; } },
      { label: 'Servir la maison', apply(s) { s.res.rep = clamp(s.res.rep + 6, 0, 100); return 'Elle repart avec une boîte. Honnête et simple.'; } },
    ],
  },
  {
    id: 'four-casse', icon: '🔧', title: 'Le four surchauffe un vendredi soir',
    text: 'Le réparateur peut venir tout de suite, ou tu improvises au barbecue.',
    options: [
      { label: 'Payer l\'urgence', apply(s) { s.res.cash = Math.max(0, s.res.cash - 55); return 'Réparé en dix minutes. Il t\'offre un aimant de frigo.'; } },
      { label: 'Barbecue de secours', apply(s) { s.res.rep = clamp(s.res.rep + 8, 0, 100); s.res.cash = Math.max(0, s.res.cash - 15); return 'Fumée en ville, file d\'attente curieuse. Le charbon sauve la soirée.'; } },
    ],
  },
  {
    id: 'fournisseur', icon: '📦', title: 'Un fournisseur douteux propose du lot surprise',
    text: 'Caisses scellées, prix cassé, origine légèrement floue.',
    options: [
      { label: 'Acheter le lot', apply(s) { s.res.ingredients += 30; s.res.rep = clamp(s.res.rep - 5, 0, 100); return 'Plein stock, goût suspect. Deux clients froncent les sourcils.'; } },
      { label: 'Refuser et prévenir', apply(s) { s.res.rep = clamp(s.res.rep + 7, 0, 100); return 'Le quartier applaudit la loyauté. Le fournisseur disparaît.'; } },
    ],
  },
];

// ---------------- Helpers ----------------
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function fmtMoney(n) {
  const v = Math.round(n);
  return v.toLocaleString('fr-FR') + ' €';
}
function randOf(arr, rng) { return arr[Math.floor(rng() * arr.length)]; }

function unitCost(s, type) {
  let count = 0;
  for (const c of s.grid) if (c && c.type === type) count++;
  return Math.round(UNITS[type].cost * Math.pow(GLOBAL_COST_MULT, count));
}
function upgradeCost(s, i) {
  const c = s.grid[i];
  if (!c) return null;
  const base = UNITS[c.type].cost * 0.8;
  return Math.round(base * Math.pow(GLOBAL_COST_MULT, c.level));
}

// ---------------- État ----------------
function createState() {
  return {
    v: 1,
    res: { cash: START_CASH, pizzas: 0, ingredients: 6, rep: 5 },
    clean: 100,
    grid: Array(GRID * GRID).fill(null),
    age: 0,
    tickCount: 0,
    lastEventTick: 20, // pas d'événement avant ~20 s : on laisse respirer le tuto
    lastCleanTap: -999,
    buildCount: 0,
    earned: 0,
    pizzasSold: 0,
    pizzasBaked: 0,
    lifetimeEarned: 0,
    rival: { score: 0, lastPromo: 30, lastWar: -999, lastCounter: -999, saleUntil: 0, angry: false },
    daily: null,
    pendingChoice: null,
    staff: { pizzaiolo: 0, serveur: 0, livreur: 0, agent: 0, comm: 0 },
    recipes: ['margherita'],
    msIndex: 0,          // étape en cours dans la chaîne de missions récurrentes
    msDone: 0,           // nombre d'étapes validées
    stars: 0,            // étoiles de la Légende (prestige)
    prestiges: 0,
    suppressEvents: false,
    rng: null,
    savedAt: 0,
  };
}

// ---------------- Vitales / taux ----------------
// mods cumulés d'une unité (perks choisis aux paliers 3 et 5)
function unitPerkMods(c) {
  const table = PERKS[c.type];
  const out = {};
  if (!table) return out;
  for (const perkId of [c.perk1, c.perk2]) {
    if (!perkId) continue;
    const perk = table.t1.concat(table.t2).find((p) => p.id === perkId);
    if (!perk) continue;
    for (const k of Object.keys(perk.mods)) {
      if (k === 'price') out.price = (out.price || 0) + perk.mods[k];
      else if (k === 'repGain') out.repGain = 1 + ((out.repGain || 1) - 1) + (perk.mods[k] - 1);
      else if (k === 'ingUse') out.ingUse = Math.min(out.ingUse == null ? 1 : out.ingUse, perk.mods[k]);
      else out[k] = Math.max(out[k] || 1, perk.mods[k]);
    }
  }
  return out;
}

// effectif de staff max par métier selon l'âge
function staffMax(s) {
  return STAFF_MAX_PER_AGE + s.age; // 1 recrue par métier à l'âge 0, jusqu'à 4 à l'âge 3
}

// salaire total par tick
function totalWage(s) {
  let w = 0;
  for (const key of Object.keys(STAFF)) w += ((s.staff && s.staff[key]) || 0) * STAFF[key].wage;
  return w;
}

function ratesOf(s) {
  const age = AGES[s.age];
  const cleanMult = s.clean < CLEAN_SOFT_PCT ? CLEAN_SOFT_MULT : 1;
  let bake = 0, serve = 0, deliv = 0, tips = 0, drinks = 0, prod = 0;
  let schoolBoost = 0, ingUse = 1, priceFlat = 0, repGainBonus = 0, cleanRegen = 0, plongeLevels = 0;
  const st = s.staff || {};
  bake += (st.pizzaiolo || 0) * (STAFF.pizzaiolo.bake || 0);
  serve += (st.serveur || 0) * (STAFF.serveur.serve || 0);
  deliv += (st.livreur || 0) * (STAFF.livreur.deliv || 0);
  cleanRegen += (st.agent || 0) * (STAFF.agent.clean || 0);
  for (const c of s.grid) {
    if (!c) continue;
    const u = UNITS[c.type];
    const m = unitPerkMods(c);
    if (u.bake) bake += u.bake * c.level * (m.bake || 1);
    if (u.serve) serve += u.serve * c.level * (m.serve || 1);
    if (u.deliv) deliv += u.deliv * c.level * (m.deliv || 1);
    if (u.tips) tips += u.tips * c.level * (m.tips || 1);
    if (u.drinks) drinks += u.drinks * c.level * (m.drinks || 1);
    if (u.prod) prod += u.prod * c.level * (m.prod || 1);
    if (u.boost) schoolBoost += u.boost * c.level * (m.boost || 1);
    if (u.clean) cleanRegen += u.clean * c.level * (m.clean || 1);
    if (c.type === 'plonge') plongeLevels += c.level;
    if (m.ingUse != null) ingUse = Math.min(ingUse, m.ingUse);
    if (m.price) priceFlat += m.price;
    if (m.repGain) repGainBonus += m.repGain - 1;
  }
  // école : boost global production + service (avant plafond d'âge), plafonné
  const schoolMult = Math.min(1.3, 1 + schoolBoost);
  bake = Math.min(bake * schoolMult, age.bakeCap) * cleanMult;
  serve = Math.min(serve * schoolMult, age.serveCap) * cleanMult;
  deliv = deliv * cleanMult;
  prod = prod * cleanMult;
  ingUse = Math.max(ING_FLOOR, ingUse);
  return {
    bake, serve, deliv, tips, drinks, prod, cleanMult, schoolMult,
    ingUse, priceFlat, repGain: 1 + repGainBonus, cleanRegen, plongeLevels,
    staffRep: (st.comm || 0) * (STAFF.comm.rep || 0),
    repMult: 0.8 + s.res.rep / 100 * 0.6,
  };
}

function pricePerPizza(s) {
  let bonus = 0;
  const owned = s.recipes || [];
  for (const id of owned) {
    const r = RECIPES.find((x) => x.id === id);
    if (r) bonus += r.bonus;
  }
  return 3 * AGES[s.age].price * (0.8 + s.res.rep / 100 * 0.6) + bonus;
}

// multiplicateur de revenus (étoiles de prestige)
function incomeMult(s) {
  return 1 + STAR_INCOME_BONUS * (s.stars || 0);
}

// ---------------- Tick (1 seconde de jeu) ----------------
function tick(s) {
  s.tickCount++;
  const rng = s.rng || Math.random;
  const age = AGES[s.age];
  const r = ratesOf(s);
  const fx = []; // effets visuels : {kind, amount}

  // 0. Salaire du staff : on paie, sinon quelqu'un s'en va
  const wage = totalWage(s);
  if (wage > 0) {
    if (s.res.cash >= wage) {
      s.res.cash -= wage;
    } else {
      for (const key of Object.keys(STAFF)) {
        if ((s.staff[key] || 0) > 0) { s.staff[key]--; fx.push({ kind: 'quit', staff: key }); break; }
      }
    }
  }

  // 1. Le four cuit (consomme des ingrédients)
  let bake = r.bake;
  const needIng = bake * r.ingUse;
  if (s.res.ingredients < needIng) {
    bake = s.res.ingredients / r.ingUse;
    s.res.ingredients = 0;
  } else {
    s.res.ingredients -= needIng;
  }
  s.res.pizzas += bake;
  s.pizzasBaked += bake;
  if (bake > 0) fx.push({ kind: 'bake', amount: bake });

  // 1bis. La serre produit des ingrédients gratuits
  if (r.prod > 0) {
    s.res.ingredients += r.prod;
    fx.push({ kind: 'prod', amount: r.prod });
  }

  // 2. Le comptoir sert (consomme des pizzas)
  const want = r.serve;
  const sold = Math.min(want, s.res.pizzas);
  s.res.pizzas -= sold;
  const price = (pricePerPizza(s) + r.priceFlat)
    * (s.tickCount < s.rival.saleUntil ? RIVAL_WAR_PRICE : 1);
  let revenue = sold * price * (1 + r.tips) * incomeMult(s);
  if (sold > 0) revenue += r.drinks * incomeMult(s); // le bar tourne
  s.res.cash += revenue;
  s.earned += revenue;
  s.lifetimeEarned = (s.lifetimeEarned || 0) + revenue;
  s.pizzasSold += sold;
  const repUp = sold * 0.02 * r.repGain;
  s.res.rep = clamp(
    s.res.rep + repUp - (want - sold) * 0.06 - 0.002 + r.staffRep, 0, 100);
  if (sold > 0) fx.push({ kind: 'sale', amount: revenue });
  if (want > sold) fx.push({ kind: 'starve', amount: want - sold });

  // 3. Les livraisons partent
  const deliv = Math.min(r.deliv, s.res.pizzas);
  s.res.pizzas -= deliv;
  const dv = deliv * UNITS.scooter.ticket * AGES[s.age].price
    * (0.85 + s.res.rep / 100 * 0.3) * incomeMult(s);
  s.res.cash += dv;
  s.earned += dv;
  s.lifetimeEarned = (s.lifetimeEarned || 0) + dv;
  if (dv > 0) fx.push({ kind: 'deliv', amount: dv });

  // 4. Le rival engrange, réagit à ta réussite et lance ses coups
  s.rival.score += RIVAL_RATE + 0.4 * s.age;
  if (!s.suppressEvents) rivalDynamics(s, rng, fx);

  // 5. La propreté : dégradation (allégée par la plonge) et nettoyage auto
  if (s.buildCount > 0) {
    const degradeMult = Math.max(0.3, 1 - 0.12 * r.plongeLevels);
    s.clean = clamp(s.clean - CLEAN_DEGRADE_PER_TICK * degradeMult, 0, 100);
  }
  if (r.cleanRegen > 0) s.clean = clamp(s.clean + r.cleanRegen, 0, 100);

  // 6. Missions du jour + missions récurrentes
  ensureDaily(s);
  if (s.daily) {
    s.daily.prog.sales += sold;
    s.daily.prog.earned += revenue + dv;
  }
  checkMilestone(s, fx);

  // 7. Événements
  if (!s.suppressEvents) {
    const ev = maybeEvent(s, rng);
    if (ev) fx.push({ kind: 'event', ev });
  }

  return fx;
}

// Rival réactif : promo éclair, guerre des prix, promo de rage après un âge
function rivalDynamics(s, rng, fx) {
  const angry = s.rival.angry;
  if (s.tickCount - s.rival.lastPromo < RIVAL_PROMO_COOLDOWN && !angry) {
    // pas de promo, mais il peut préparer une guerre des prix
  } else if (angry || rng() <= RIVAL_PROMO_CHANCE) {
    s.rival.lastPromo = s.tickCount;
    s.rival.angry = false;
    s.rival.score += 30;
    const repLoss = RIVAL_PROMO_REP + 2 * s.age;
    s.res.rep = clamp(s.res.rep - repLoss, 0, 100);
    fx.push({ kind: 'promo', repLoss });
  }
  // guerre des prix : déclenchée si Tonio est largement derrière en caisse
  if (s.tickCount - (s.rival.lastWar || -999) >= RIVAL_WAR_COOLDOWN
    && s.tickCount >= (s.rival.saleUntil || 0)
    && rng() <= RIVAL_WAR_CHANCE) {
    s.rival.lastWar = s.tickCount;
    s.rival.saleUntil = s.tickCount + RIVAL_WAR_TICKS;
    fx.push({ kind: 'war' });
  }
}

// ---------------- Événements ----------------
function maybeEvent(s, rng) {
  if (s.pendingChoice) return null;
  if (s.tickCount - s.lastEventTick < EVENT_COOLDOWN_TICKS) return null;
  if (rng() >= EVENT_CHANCE) return null;
  s.lastEventTick = s.tickCount;
  if (rng() < CHOICE_SHARE) {
    const ev = randOf(CHOICE_EVENTS, rng);
    s.pendingChoice = ev.id;
    return { kind: 'choice', ev };
  }
  const ev = randOf(EVENTS, rng);
  ev.apply(s);
  return { kind: 'simple', ev };
}

function resolveChoice(s, optionIndex) {
  const ev = CHOICE_EVENTS.find((e) => e.id === s.pendingChoice);
  if (!ev) return null;
  s.pendingChoice = null;
  const opt = ev.options[optionIndex];
  const msg = opt.apply(s);
  return { ev, opt, msg };
}

function maybeRivalPromo(s, rng) {
  if (s.tickCount - s.rival.lastPromo < RIVAL_PROMO_COOLDOWN) return false;
  if (rng() > RIVAL_PROMO_CHANCE) return false;
  s.rival.lastPromo = s.tickCount;
  s.rival.score += 30;
  s.res.rep = clamp(s.res.rep - RIVAL_PROMO_REP, 0, 100);
  return true;
}

// ---------------- Actions joueur ----------------
function buildUnit(s, tileIndex, type) {
  const u = UNITS[type];
  if (!u) return { ok: false, reason: 'unknown' };
  const i = tileIndex | 0;
  if (i < 0 || i >= s.grid.length) return { ok: false, reason: 'invalid' };
  if (s.grid[i]) return { ok: false, reason: 'occupied' };
  if (u.minAge && s.age < u.minAge) {
    return { ok: false, reason: 'age', need: u.minAge, label: AGES[u.minAge].label };
  }
  const cost = unitCost(s, type);
  if (s.res.cash < cost) return { ok: false, reason: 'poor', cost };
  s.res.cash -= cost;
  s.grid[i] = { type, level: 1, perk1: null, perk2: null };
  s.buildCount++;
  return { ok: true, cost };
}

function upgradeUnit(s, tileIndex) {
  const i = tileIndex | 0;
  const c = s.grid[i];
  if (!c) return { ok: false, reason: 'empty' };
  if (c.level >= LEVEL_MAX) return { ok: false, reason: 'max' };
  const cost = upgradeCost(s, i);
  if (s.res.cash < cost) return { ok: false, reason: 'poor', cost };
  s.res.cash -= cost;
  c.level++;
  return { ok: true, cost, level: c.level };
}

function buyIngredients(s, bags) {
  const n = bags || 1;
  const cost = BAG_COST * n;
  if (s.res.cash < cost) return { ok: false, reason: 'poor', cost };
  s.res.cash -= cost;
  s.res.ingredients += ING_PER_BAG * n;
  return { ok: true, cost, added: ING_PER_BAG * n };
}

function grandMenage(s) {
  if (s.res.cash < GRAND_MENAGE_COST) return { ok: false, reason: 'poor' };
  s.res.cash -= GRAND_MENAGE_COST;
  s.clean = clamp(s.clean + GRAND_MENAGE_HEAL, 0, 100);
  return { ok: true };
}

function cleanTap(s) {
  if (s.tickCount - s.lastCleanTap < CLEAN_TAP_COOLDOWN) return false;
  s.lastCleanTap = s.tickCount;
  s.clean = clamp(s.clean + CLEAN_TAP, 0, 100);
  return true;
}

function tapOven(s, tileIndex) {
  const c = s.grid[tileIndex | 0];
  if (!c || c.type !== 'four') return { ok: false };
  if (s.res.ingredients < UNITS.four.ingPerPizza) return { ok: false, reason: 'no-ing' };
  s.res.ingredients -= UNITS.four.ingPerPizza;
  s.res.pizzas += 1;
  s.pizzasBaked += 1;
  return { ok: true };
}

// ---------------- Staff ----------------
function hireStaff(s, type) {
  const st = STAFF[type];
  if (!st) return { ok: false, reason: 'unknown' };
  if ((s.staff[type] || 0) >= staffMax(s)) return { ok: false, reason: 'max', max: staffMax(s) };
  if (s.res.cash < st.hireCost) return { ok: false, reason: 'poor', cost: st.hireCost };
  s.res.cash -= st.hireCost;
  s.staff[type] = (s.staff[type] || 0) + 1;
  return { ok: true, cost: st.hireCost };
}

function fireStaff(s, type) {
  if (!STAFF[type]) return { ok: false, reason: 'unknown' };
  if ((s.staff[type] || 0) <= 0) return { ok: false, reason: 'empty' };
  s.staff[type]--;
  const refund = Math.round(STAFF[type].hireCost * 0.5);
  s.res.cash += refund;
  return { ok: true, refund };
}

// ---------------- Menu : recettes ----------------
function buyRecipe(s, id) {
  const r = RECIPES.find((x) => x.id === id);
  if (!r) return { ok: false, reason: 'unknown' };
  if ((s.recipes || []).includes(id)) return { ok: false, reason: 'owned' };
  if (s.age < r.reqAge) return { ok: false, reason: 'age', need: r.reqAge };
  if ((s.prestiges || 0) < r.reqPrestige) return { ok: false, reason: 'prestige', need: r.reqPrestige };
  if (s.res.cash < r.cost) return { ok: false, reason: 'poor', cost: r.cost };
  s.res.cash -= r.cost;
  s.recipes = (s.recipes || []).concat([id]);
  return { ok: true, cost: r.cost, bonus: r.bonus };
}

// ---------------- Arbre de perks ----------------
function perkOffers(s, tileIndex) {
  const c = s.grid[tileIndex | 0];
  if (!c) return null;
  const table = PERKS[c.type];
  if (!table) return null;
  if (c.level >= 3 && !c.perk1) return { slot: 1, options: table.t1 };
  if (c.level >= 5 && !c.perk2) return { slot: 2, options: table.t2 };
  return null;
}

function choosePerk(s, tileIndex, perkId) {
  const c = s.grid[tileIndex | 0];
  if (!c) return { ok: false, reason: 'empty' };
  const offer = perkOffers(s, tileIndex);
  if (!offer) return { ok: false, reason: 'none' };
  const perk = offer.options.find((p) => p.id === perkId);
  if (!perk) return { ok: false, reason: 'unknown' };
  if (offer.slot === 1) c.perk1 = perk.id; else c.perk2 = perk.id;
  return { ok: true, perk, slot: offer.slot };
}

// ---------------- Contre-attaque rival ----------------
function rivalCounter(s) {
  const cost = RIVAL_COUNTER_COST * (s.age + 1);
  if (s.tickCount - (s.rival.lastCounter == null ? -999 : s.rival.lastCounter) < RIVAL_COUNTER_COOLDOWN) {
    return { ok: false, reason: 'cooldown', wait: RIVAL_COUNTER_COOLDOWN - (s.tickCount - s.rival.lastCounter) };
  }
  if (s.res.cash < cost) return { ok: false, reason: 'poor', cost };
  s.res.cash -= cost;
  s.rival.lastCounter = s.tickCount;
  const stolen = Math.min(s.rival.score * 0.15, s.earned * 0.1 + 50);
  s.rival.score = Math.max(0, s.rival.score - stolen);
  s.res.rep = clamp(s.res.rep + 4, 0, 100);
  return { ok: true, stolen: Math.round(stolen), cost };
}

// ---------------- Prestige : la Légende de la Pizza ----------------
function prestigeInfo(s) {
  const ok = s.age === AGES.length - 1 && (s.lifetimeEarned || 0) >= PRESTIGE_MIN_EARNED;
  const stars = Math.max(1, Math.floor((s.lifetimeEarned || 0) / PRESTIGE_STAR_STEP));
  return { ok, stars: ok ? stars : 0, need: PRESTIGE_MIN_EARNED, reason: s.age < AGES.length - 1 ? 'age' : 'earned' };
}

function prestige(s) {
  const info = prestigeInfo(s);
  if (!info.ok) return { ok: false, reason: info.reason, need: PRESTIGE_MIN_EARNED };
  s.stars = (s.stars || 0) + info.stars;
  s.prestiges = (s.prestiges || 0) + 1;
  // reset de l'empire, on garde le menu, les étoiles et la légende
  s.res = { cash: 120 + 60 * info.stars, pizzas: 0, ingredients: 12, rep: 10 };
  s.clean = 100;
  s.grid = Array(GRID * GRID).fill(null);
  s.age = 0;
  s.tickCount = 0;
  s.lastEventTick = -999;
  s.lastCleanTap = -999;
  s.buildCount = 0;
  s.earned = 0;
  s.pizzasSold = 0;
  s.pizzasBaked = 0;
  s.rival = { score: 0, lastPromo: -999, lastWar: -999, lastCounter: -999, saleUntil: 0, angry: false };
  s.daily = null;
  s.pendingChoice = null;
  s.staff = { pizzaiolo: 0, serveur: 0, livreur: 0, agent: 0, comm: 0 };
  s.msIndex = 0;
  return { ok: true, stars: info.stars, totalStars: s.stars };
}

// ---------------- Âges ----------------
function canAgeUp(s) {
  if (s.age >= AGES.length - 1) return { ok: false, reason: 'max' };
  const req = AGES[s.age + 1].req;
  if (s.buildCount < req.buildings) {
    return { ok: false, reason: 'buildings', need: req.buildings };
  }
  if (s.res.rep < req.rep) return { ok: false, reason: 'rep', need: req.rep };
  return { ok: true };
}

function ageUp(s) {
  const c = canAgeUp(s);
  if (!c.ok) return c;
  s.age++;
  s.rival.angry = true; // Chez Tonio enrage et riposte au tick suivant
  return { ok: true, age: s.age };
}

// ---------------- Missions récurrentes (chaîne d'étapes) ----------------
const MILESTONE_CHAIN = [
  { type: 'sales', base: 25 },
  { type: 'earned', base: 250 },
  { type: 'build', base: 4 },
  { type: 'rep', base: 30 },
  { type: 'sales', base: 100 },
  { type: 'earned', base: 1200 },
  { type: 'age', base: 2 },
  { type: 'sales', base: 250 },
  { type: 'earned', base: 4000 },
  { type: 'rep', base: 60 },
  { type: 'build', base: 12 },
  { type: 'age', base: 3 },
  { type: 'earned', base: 10000 },
  { type: 'sales', base: 600 },
  { type: 'prestige', base: 1 },
];
const MILESTONE_LOOP_MULT = 2.2; // la chaîne repart, plus exigeante, après la fin

function milestoneOf(s) {
  const n = s.msIndex || 0;
  const loop = Math.floor(n / MILESTONE_CHAIN.length);
  const d = MILESTONE_CHAIN[n % MILESTONE_CHAIN.length];
  let target = d.base * Math.pow(MILESTONE_LOOP_MULT, loop);
  if (d.type === 'rep') target = Math.min(100, d.base + 10 * loop);
  if (d.type === 'age') target = Math.min(AGES.length - 1, d.base + loop);
  if (d.type === 'prestige') target = d.base + loop;
  return { type: d.type, target: Math.round(target * 100) / 100, loop };
}

function milestoneLabel(m) {
  switch (m.type) {
    case 'sales': return 'Sers ' + Math.round(m.target) + ' pizzas au total';
    case 'earned': return 'Encaisse ' + fmtMoney(m.target) + ' au total';
    case 'build': return 'Possède ' + Math.round(m.target) + ' bâtiments';
    case 'rep': return 'Atteins ' + Math.round(m.target) + ' de réputation';
    case 'age': return 'Atteins l\'étape ' + AGES[m.target].glyph + ' ' + AGES[m.target].label;
    case 'prestige': return m.target === 1 ? 'Deviens une Légende (prestige)' : 'Réalise ' + m.target + ' prestiges';
  }
  return '';
}

function milestoneDone(s, m) {
  switch (m.type) {
    case 'sales': return s.pizzasSold >= m.target;
    case 'earned': return (s.lifetimeEarned || 0) >= m.target;
    case 'build': return s.buildCount >= m.target;
    case 'rep': return s.res.rep >= m.target;
    case 'age': return s.age >= m.target;
    case 'prestige': return s.prestiges >= m.target;
  }
  return false;
}

function milestoneReward(s, m) {
  void s;
  const cash = Math.round(60 * Math.pow(2, m.loop) + (m.type === 'prestige' ? 500 : 0));
  return { cash, rep: 5 };
}

function checkMilestone(s, fx) {
  const m = milestoneOf(s);
  if (!milestoneDone(s, m)) return false;
  const rw = milestoneReward(s, m);
  s.res.cash += rw.cash;
  s.res.rep = clamp(s.res.rep + rw.rep, 0, 100);
  s.msDone = (s.msDone || 0) + 1;
  s.msIndex = (s.msIndex || 0) + 1;
  if (fx) fx.push({ kind: 'milestone', reward: rw.cash, label: milestoneLabel(m) });
  return true;
}

// ---------------- Missions du jour ----------------
function dailySeed() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
    + '-' + String(d.getDate()).padStart(2, '0');
}

function hashStr(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = ((h * 31) + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function ensureDaily(s) {
  const date = dailySeed();
  if (s.daily && s.daily.date === date) return s.daily;
  const h = hashStr(date);
  const missions = [
    {
      type: 'sales', label: 'Sert au moins ' + (12 + (h % 20)) + ' pizzas',
      target: 12 + (h % 20),
    },
    {
      type: 'earned', label: 'Encaisse au moins ' + (120 + ((h >> 3) % 300)) + ' €',
      target: 120 + ((h >> 3) % 300),
    },
    ((h >> 6) % 2 === 0)
      ? { type: 'clean', label: 'Garde la propreté au-dessus de ' + (60 + (h % 20)) + '%', target: 60 + (h % 20) }
      : { type: 'rep', label: 'Monte la réputation à ' + (35 + ((h >> 2) % 25)) + ' au moins', target: 35 + ((h >> 2) % 25) },
  ];
  s.daily = { date, missions, prog: { sales: 0, earned: 0 } };
  return s.daily;
}

function missionDone(s, m) {
  if (m.type === 'sales') return s.daily.prog.sales >= m.target;
  if (m.type === 'earned') return s.daily.prog.earned >= m.target;
  if (m.type === 'clean') return s.clean >= m.target;
  if (m.type === 'rep') return s.res.rep >= m.target;
  return false;
}

// ---------------- Save / load ----------------
function saveGame(s) {
  try {
    if (typeof localStorage === 'undefined') return false;
    const copy = Object.assign({}, s);
    copy.rng = null;
    copy.savedAt = Date.now();
    localStorage.setItem(SAVE_KEY, JSON.stringify(copy));
    return true;
  } catch (e) { return false; }
}

function loadGame() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || !data.res || !Array.isArray(data.grid)) return null;
    const s = createState();
    Object.assign(s, data);
    // migration depuis une sauvegarde antérieure (v1) : champs nouveaux par défaut
    if (!data.v || data.v < 2) {
      s.v = 2;
      s.migrated = true;
      if (!s.recipes) s.recipes = ['margherita'];
      if (!s.staff) s.staff = { pizzaiolo: 0, serveur: 0, livreur: 0, agent: 0, comm: 0 };
      if (data.lifetimeEarned == null) s.lifetimeEarned = s.earned || 0;
      if (s.stars == null) s.stars = 0;
      if (s.prestiges == null) s.prestiges = 0;
      if (s.msIndex == null) { s.msIndex = 0; s.msDone = 0; }
      if (s.rival) {
        if (s.rival.lastWar == null) s.rival.lastWar = -999;
        if (s.rival.lastCounter == null) s.rival.lastCounter = -999;
        if (s.rival.saleUntil == null) s.rival.saleUntil = 0;
        if (s.rival.angry == null) s.rival.angry = false;
      }
      for (const c of s.grid) {
        if (c && c.perk1 === undefined) { c.perk1 = null; c.perk2 = null; }
      }
    }
    s.rng = null;
    s.suppressEvents = false;
    // normalisation défensive : toute unité doit porter ses emplacements de perks
    for (const c of s.grid) {
      if (c && c.perk1 === undefined) { c.perk1 = null; c.perk2 = null; }
    }
    return s;
  } catch (e) { return null; }
}

function catchup(s) {
  if (!s.savedAt) return 0;
  const dt = Math.floor((Date.now() - s.savedAt) / TICK_MS);
  const n = clamp(dt, 0, MAX_CATCHUP_TICKS);
  const before = s.earned;
  s.suppressEvents = true;
  for (let i = 0; i < n; i++) tick(s);
  s.suppressEvents = false;
  return { ticks: n, earned: s.earned - before };
}

// =========================================================
// Rendu & UI — uniquement dans un navigateur
// =========================================================
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  (function initUI() {
    const $ = (id) => document.getElementById(id);
    const cv = $('game');
    const ctx = cv.getContext('2d');

    // ---- État initial (save ou neuf) ----
    let s = loadGame();
    let fresh = false;
    if (!s) { s = createState(); fresh = true; }

    // ---- Canvas sizing ----
    let VW = 390, VH = 500;
    function resize() {
      const st = cv.parentElement;
      VW = st.clientWidth; VH = st.clientHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = VW * dpr; cv.height = VH * dpr;
      cv.style.width = VW + 'px'; cv.style.height = VH + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    window.addEventListener('resize', resize);
    resize();

    // ---- Projection iso ----
    function origin() {
      return {
        x: VW / 2,
        y: (VH - (GRID * TILE_H)) / 2 + TILE_H * 1.2,
      };
    }
    function worldToScreen(i, j) {
      const o = origin();
      return { x: o.x + (i - j) * TILE_W / 2, y: o.y + (i + j) * TILE_H / 2 };
    }
    function screenToWorld(px, py) {
      const o = origin();
      const dx = px - o.x, dy = py - o.y;
      const fi = (dy / TILE_H) + (dx / TILE_W);
      const fj = (dy / TILE_H) - (dx / TILE_W);
      return { i: Math.floor(fi), j: Math.floor(fj) };
    }

    // ---- Particules / clients / floaters ----
    const floaters = [];
    const clients = [];
    const steam = [];
    const parts = []; // particules de juice (étincelles, braises, confettis)
    let selected = -1;

    function addFloater(txt, x, y, col) {
      floaters.push({ txt, x, y, col: col || '#ffe28a', life: 1.4 });
      if (floaters.length > 30) floaters.shift();
    }

    function spawnPart(x, y, col, opts) {
      const o = opts || {};
      if (parts.length >= 140) return; // plafond : 60 fps garantis
      parts.push({
        x, y,
        vx: (o.vx != null ? o.vx : (Math.random() - 0.5) * 1.6),
        vy: (o.vy != null ? o.vy : -(0.6 + Math.random() * 1.2)),
        life: o.life || 1,
        col: col || '#ffd23f',
        g: o.g != null ? o.g : 0.03,
      });
    }

    function burst(x, y, col, n) {
      for (let k = 0; k < (n || 8); k++) {
        spawnPart(x, y, col, {
          vx: (Math.random() - 0.5) * 4,
          vy: -(1 + Math.random() * 2),
          life: 0.8 + Math.random() * 0.6,
        });
      }
    }

    function spawnClients() {
      const r = ratesOf(s);
      const want = Math.min(6, Math.round(r.serve * 3));
      while (clients.length < want) {
        clients.push({
          i: Math.random() * GRID, j: Math.random() * GRID,
          t: Math.random() * 6.28, name: CLIENT_NAMES[Math.floor(Math.random() * CLIENT_NAMES.length)],
        });
      }
      while (clients.length > want) clients.pop();
    }

    // ---- Dessin pixel art ----
    function px(x, y, w, h, col) {
      ctx.fillStyle = col;
      ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    }

    function drawTileFloor(i, j, time) {
      const p = worldToScreen(i, j);
      const sx = p.x - TILE_W / 2, sy = p.y;
      const even = (i + j) % 2 === 0;
      // losange iso
      ctx.beginPath();
      ctx.moveTo(sx + TILE_W / 2, sy);
      ctx.lineTo(sx + TILE_W, sy + TILE_H / 2);
      ctx.lineTo(sx + TILE_W / 2, sy + TILE_H);
      ctx.lineTo(sx, sy + TILE_H / 2);
      ctx.closePath();
      ctx.fillStyle = even ? '#c96f4a' : '#e8b98a';
      ctx.fill();
      ctx.strokeStyle = '#7a3b26';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (selected === j * GRID + i) {
        ctx.strokeStyle = '#ffe28a';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      void time;
    }

    // dessine un "volumen" au-dessus d'une tuile : base iso + hauteur
    function block(i, j, colTop, colL, colR, h) {
      const p = worldToScreen(i, j);
      const cx = p.x, cy = p.y - h;
      // faces gauche/droite
      ctx.beginPath();
      ctx.moveTo(cx - TILE_W / 2, p.y + TILE_H / 2 - h);
      ctx.lineTo(cx, p.y + TILE_H - h);
      ctx.lineTo(cx, p.y + TILE_H);
      ctx.lineTo(cx - TILE_W / 2, p.y + TILE_H / 2);
      ctx.closePath(); ctx.fillStyle = colL; ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx + TILE_W / 2, p.y + TILE_H / 2 - h);
      ctx.lineTo(cx, p.y + TILE_H - h);
      ctx.lineTo(cx, p.y + TILE_H);
      ctx.lineTo(cx + TILE_W / 2, p.y + TILE_H / 2);
      ctx.closePath(); ctx.fillStyle = colR; ctx.fill();
      // dessus
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + TILE_W / 2, cy + TILE_H / 2);
      ctx.lineTo(cx, cy + TILE_H);
      ctx.lineTo(cx - TILE_W / 2, cy + TILE_H / 2);
      ctx.closePath(); ctx.fillStyle = colTop; ctx.fill();
      ctx.strokeStyle = '#3a1d12'; ctx.lineWidth = 1; ctx.stroke();
      return { cx, cy: p.y };
    }

    function drawOven(i, j, time, lvl) {
      const p = worldToScreen(i, j);
      block(i, j, '#9b9b93', '#7c7c74', '#6a6a63', 26);
      // bouche du four
      px(p.x - 12, p.y - 14, 24, 12, '#241a14');
      const flick = Math.sin(time * 6 + i * 2 + j) * 2;
      px(p.x - 8, p.y - 10 + flick, 16, 7 - Math.abs(flick), '#ff7a2f');
      px(p.x - 4, p.y - 8 + flick, 8, 4, '#ffd23f');
      // cheminée
      px(p.x + 10, p.y - 34, 6, 10, '#6a6a63');
      // niveau : pips
      for (let k = 0; k < lvl; k++) px(p.x - 12 + k * 6, p.y - 40, 4, 4, '#ffd23f');
    }

    function drawCounter(i, j, lvl) {
      const p = worldToScreen(i, j);
      block(i, j, '#cfd6dd', '#9fa8b0', '#8a9299', 14);
      // pizza sur le comptoir
      ctx.beginPath();
      ctx.arc(p.x, p.y - 16, 7, 0, 6.28);
      ctx.fillStyle = '#ffcf5c'; ctx.fill();
      ctx.strokeStyle = '#c96f4a'; ctx.stroke();
      // pizzaiolo : toque + tête
      px(p.x + 14, p.y - 34, 8, 6, '#ffffff');
      px(p.x + 15, p.y - 28, 6, 6, '#e8b98a');
      px(p.x + 14, p.y - 22, 8, 8, '#ffffff');
      for (let k = 0; k < lvl; k++) px(p.x - 12 + k * 6, p.y - 40, 4, 4, '#ffd23f');
    }

    function drawScooter(i, j, time) {
      const p = worldToScreen(i, j);
      const bob = Math.sin(time * 3 + i) * 1.5;
      px(p.x - 16, p.y - 12 + bob, 24, 8, '#d43a3a');
      px(p.x + 6, p.y - 18 + bob, 10, 8, '#d43a3a');
      px(p.x - 18, p.y - 6 + bob, 6, 6, '#2b2b2b');
      px(p.x + 6, p.y - 6 + bob, 6, 6, '#2b2b2b');
      px(p.x + 8, p.y - 24 + bob, 8, 6, '#ffe28a'); // caisse livraison
      // casque du livreur
      px(p.x - 10, p.y - 20 + bob, 6, 5, '#2f7fd4');
    }

    function drawTables(i, j, lvl) {
      const p = worldToScreen(i, j);
      px(p.x - 12, p.y - 10, 24, 8, '#8a4b2d'); // nappe
      px(p.x - 8, p.y - 4, 4, 6, '#5e3a20');    // pied
      px(p.x + 4, p.y - 4, 4, 6, '#5e3a20');
      px(p.x - 20, p.y - 6, 6, 8, '#c96f4a');   // tabouret G
      px(p.x + 14, p.y - 6, 6, 8, '#c96f4a');   // tabouret D
      px(p.x - 2, p.y - 18, 5, 5, '#ffcf5c');   // pizza sur table
      for (let k = 0; k < lvl; k++) px(p.x - 12 + k * 6, p.y - 26, 4, 4, '#ffd23f');
    }

    function drawBar(i, j, lvl) {
      const p = worldToScreen(i, j);
      block(i, j, '#3fae9b', '#2f8778', '#27705f', 12);
      const cols = ['#ff6b6b', '#ffd23f', '#6bcB77', '#4d96ff'];
      for (let k = 0; k < 4; k++) {
        px(p.x - 14 + k * 8, p.y - 24 - (k % 2), 5, 10, cols[k]);
      }
      for (let k = 0; k < lvl; k++) px(p.x - 12 + k * 6, p.y - 36, 4, 4, '#ffd23f');
    }

    function drawSerre(i, j, time, lvl) {
      const p = worldToScreen(i, j);
      block(i, j, '#7fb069', '#5e8f4e', '#4c7a40', 10);
      // bacs d'herbes
      const sway = Math.sin(time * 2 + i + j) * 1.5;
      for (let k = 0; k < 3; k++) {
        px(p.x - 12 + k * 10, p.y - 16, 6, 4, '#8a4b2d');
        px(p.x - 10 + k * 10 + sway, p.y - 24, 2, 8, '#5e8f4e');
        px(p.x - 13 + k * 10 + sway, p.y - 20, 8, 2, '#7fb069');
      }
      for (let k = 0; k < lvl; k++) px(p.x - 12 + k * 6, p.y - 30, 4, 4, '#ffd23f');
    }

    function drawPlonge(i, j, time, lvl) {
      const p = worldToScreen(i, j);
      block(i, j, '#cfd6dd', '#9fa8b0', '#8a9299', 12);
      // cuve + bulles animées
      px(p.x - 10, p.y - 12, 20, 8, '#4d96ff');
      const b1 = Math.sin(time * 5 + j) * 2;
      px(p.x - 6, p.y - 16 + b1, 3, 3, '#ffffff');
      px(p.x + 2, p.y - 14 - b1, 2, 2, '#ffffff');
      px(p.x - 1, p.y - 20 + b1, 2, 2, '#e6f2ff');
      for (let k = 0; k < lvl; k++) px(p.x - 12 + k * 6, p.y - 30, 4, 4, '#ffd23f');
    }

    function drawEcole(i, j, time, lvl) {
      void time;
      const p = worldToScreen(i, j);
      block(i, j, '#d9a441', '#a87c30', '#8f6826', 26);
      // porte + fanion
      px(p.x - 4, p.y - 12, 8, 10, '#5e3a20');
      px(p.x + 10, p.y - 40, 2, 12, '#5e3a20');
      px(p.x + 12, p.y - 40, 8, 5, '#d43a3a');
      // toque flottante au-dessus de la porte
      px(p.x - 6, p.y - 34, 8, 4, '#ffffff');
      for (let k = 0; k < lvl; k++) px(p.x - 12 + k * 6, p.y - 46, 4, 4, '#ffd23f');
    }

    function drawDrone(i, j, time, lvl) {
      const p = worldToScreen(i, j);
      const hover = Math.sin(time * 4 + i * 3) * 2.5;
      const y = p.y - 26 + hover;
      // couloir d'atterrissage au sol
      px(p.x - 10, p.y - 4, 20, 4, '#3a3a44');
      // corps du drone
      px(p.x - 8, y, 16, 6, '#2f7fd4');
      px(p.x - 4, y - 4, 8, 4, '#4d96ff');
      // rotors qui tournent
      const rotor = (Math.sin(time * 20) > 0);
      px(p.x - 12, y - 3, 5, rotor ? 1 : 2, '#9fb6cc');
      px(p.x + 7, y - 3, 5, rotor ? 1 : 2, '#9fb6cc');
      // caisse accrochée
      px(p.x - 3, y + 6, 6, 5, '#ffe28a');
      for (let k = 0; k < lvl; k++) px(p.x - 12 + k * 6, p.y - 42, 4, 4, '#ffd23f');
    }

    const DRAW = {
      four: drawOven, comptoir: drawCounter, scooter: drawScooter,
      tables: drawTables, bar: drawBar, serre: drawSerre, plonge: drawPlonge,
      ecole: drawEcole, drone: drawDrone,
    };

    function draw(time) {
      // fond nuit rétro
      const grad = ctx.createLinearGradient(0, 0, 0, VH);
      grad.addColorStop(0, '#2a1a3e');
      grad.addColorStop(1, '#4a2a52');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, VW, VH);

      // zoom adaptatif : la carte occupe mieux l'écran
      const sc = Math.min(1.6, Math.max(1, VW / 300));
      ctx.save();
      ctx.translate(VW / 2, VH / 2);
      ctx.scale(sc, sc);
      ctx.translate(-VW / 2, -VH / 2);

      // sol iso
      for (let d = 0; d <= 2 * (GRID - 1); d++) {
        for (let i = Math.max(0, d - GRID + 1); i <= Math.min(d, GRID - 1); i++) {
          const j = d - i;
          drawTileFloor(i, j, time);
        }
      }

      // clients (petits pixels marcheurs)
      for (const c of clients) {
        const p = worldToScreen(c.i, c.j);
        const bob = Math.sin(time * 4 + c.t) * 1.5;
        px(p.x - 2, p.y - 10 + bob, 4, 4, '#e8b98a');
        px(p.x - 3, p.y - 6 + bob, 6, 6, '#4d96ff');
      }

      // unités triées par profondeur
      const items = [];
      for (let idx = 0; idx < s.grid.length; idx++) {
        const c = s.grid[idx];
        if (!c) continue;
        items.push({ idx, i: idx % GRID, j: Math.floor(idx / GRID), c });
      }
      items.sort((a, b) => (a.i + a.j) - (b.i + b.j));
      for (const it of items) {
        DRAW[it.c.type](it.i, it.j, time, it.c.level);
        // vapeur du four + braises
        if (it.c.type === 'four' && Math.random() < 0.05) {
          const p = worldToScreen(it.i, it.j);
          steam.push({ x: p.x + 12, y: p.y - 34, life: 1.5 });
          if (ratesOf(s).bake > 0 && Math.random() < 0.3) {
            spawnPart(p.x + 10, p.y - 20, '#ff7a2f', { vy: -0.8, g: -0.005, life: 0.7 });
          }
        }
        // bulles de la plonge
        if (it.c.type === 'plonge' && Math.random() < 0.08) {
          const p = worldToScreen(it.i, it.j);
          spawnPart(p.x + (Math.random() - 0.5) * 16, p.y - 14, '#bfe0ff', { vy: -0.5, g: -0.002, life: 0.9 });
        }
        // drone : traînée de livraison
        if (it.c.type === 'drone' && Math.random() < 0.04) {
          const p = worldToScreen(it.i, it.j);
          spawnPart(p.x, p.y - 30, '#8fd0ff', { vx: 0.8, vy: -0.3, life: 0.6 });
        }
      }

      // vapeur + particules
      for (const st of steam) {
        st.y -= 0.6; st.life -= 0.02;
        ctx.globalAlpha = Math.max(0, st.life) * 0.5;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(st.x, st.y, 3, 0, 6.28);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      for (let k = steam.length - 1; k >= 0; k--) if (steam[k].life <= 0) steam.splice(k, 1);

      for (const pt of parts) {
        pt.x += pt.vx; pt.y += pt.vy; pt.vy += pt.g; pt.life -= 0.025;
        ctx.globalAlpha = Math.max(0, Math.min(1, pt.life));
        ctx.fillStyle = pt.col;
        ctx.fillRect(Math.round(pt.x), Math.round(pt.y), 2, 2);
        ctx.globalAlpha = 1;
      }
      for (let k = parts.length - 1; k >= 0; k--) if (parts[k].life <= 0) parts.splice(k, 1);

      // floaters (texts +€)
      ctx.font = '12px Lucky, sans-serif';
      ctx.textAlign = 'center';
      for (const f of floaters) {
        f.y -= 0.5; f.life -= 0.016;
        ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
        ctx.fillStyle = f.col;
        ctx.fillText(f.txt, f.x, f.y);
        ctx.globalAlpha = 1;
      }
      for (let k = floaters.length - 1; k >= 0; k--) if (floaters[k].life <= 0) floaters.splice(k, 1);

      ctx.restore();

      // enseigne pixel (hors zoom, toujours visible)
      ctx.font = '16px Lucky, sans-serif';
      ctx.fillStyle = '#ffe28a';
      ctx.textAlign = 'center';
      ctx.fillText('PIZZERIA EMPIRE', VW / 2, 22);
    }

    // ---- Audio : chiptune originale ----
    let AC = null;
    let musicOn = true;
    let seqTimer = null;
    let stepIdx = 0;
    let nextNoteTime = 0;
    const BPM = 120;
    const STEP = 60 / BPM / 4; // double-croche
    const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
    // Mélodie pentatonique pizza (mélodie carrée) — originale
    const MELODY = [69, 0, 72, 74, 76, 0, 79, 76, 81, 0, 79, 76, 74, 72, 69, 0,
      76, 0, 74, 72, 74, 0, 76, 79, 81, 0, 84, 81, 79, 76, 74, 0];
    const BASS = [45, 0, 0, 45, 41, 0, 0, 41, 48, 0, 0, 48, 43, 0, 0, 43,
      45, 0, 0, 45, 41, 0, 0, 41, 40, 0, 0, 40, 43, 0, 0, 43];

    function note(type, hz, t, dur, gain) {
      const o = AC.createOscillator();
      const g = AC.createGain();
      o.type = type;
      o.frequency.value = hz;
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(AC.destination);
      o.start(t); o.stop(t + dur + 0.02);
    }

    function hat(t) {
      const len = 0.03;
      const buf = AC.createBuffer(1, AC.sampleRate * len, AC.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
      const src = AC.createBufferSource();
      const g = AC.createGain();
      g.gain.value = 0.04;
      src.buffer = buf;
      src.connect(g); g.connect(AC.destination);
      src.start(t);
    }

    function scheduler() {
      if (!AC || !musicOn) return;
      while (nextNoteTime < AC.currentTime + 0.2) {
        const m = MELODY[stepIdx % MELODY.length];
        if (m) note('square', midiHz(m), nextNoteTime, STEP * 1.6, 0.05);
        const b = BASS[stepIdx % BASS.length];
        if (b) note('triangle', midiHz(b), nextNoteTime, STEP * 3, 0.12);
        if (stepIdx % 2 === 0) hat(nextNoteTime);
        nextNoteTime += STEP;
        stepIdx++;
      }
    }

    function startAudio() {
      try {
        AC = new (window.AudioContext || window.webkitAudioContext)();
        nextNoteTime = AC.currentTime + 0.1;
        seqTimer = setInterval(scheduler, 100);
      } catch (e) { AC = null; }
    }

    let lastSfx = 0;
    function sfxCash() {
      if (!AC || !musicOn) return;
      const now = performance.now();
      if (now - lastSfx < 1000) return;
      lastSfx = now;
      const t = AC.currentTime;
      note('square', 880, t, 0.08, 0.06);
      note('square', 1318, t + 0.09, 0.12, 0.06);
    }

    function sfxBuild() {
      if (!AC || !musicOn) return;
      const t = AC.currentTime;
      note('square', 220, t, 0.1, 0.08);
      note('square', 330, t + 0.08, 0.1, 0.08);
      note('square', 440, t + 0.16, 0.14, 0.08);
    }

    function sfxUpgrade() {
      if (!AC || !musicOn) return;
      const t = AC.currentTime;
      note('square', 523, t, 0.08, 0.07);
      note('square', 659, t + 0.07, 0.08, 0.07);
      note('square', 784, t + 0.14, 0.08, 0.07);
      note('square', 1046, t + 0.21, 0.16, 0.07);
    }

    function sfxError() {
      if (!AC || !musicOn) return;
      const t = AC.currentTime;
      note('square', 180, t, 0.12, 0.06);
      note('square', 140, t + 0.1, 0.18, 0.06);
    }

    function sfxEvent() {
      if (!AC || !musicOn) return;
      const t = AC.currentTime;
      note('triangle', 660, t, 0.1, 0.09);
      note('triangle', 440, t + 0.1, 0.14, 0.09);
    }

    function sfxFanfare() {
      if (!AC || !musicOn) return;
      const t = AC.currentTime;
      [523, 659, 784, 1046, 1318].forEach((f, k) => note('square', f, t + k * 0.09, 0.2, 0.07));
    }

    // ---- HUD ----
    function renderHUD() {
      $('res-cash').firstElementChild.textContent = fmtMoney(s.res.cash);
      $('res-pizza').firstElementChild.textContent = Math.floor(s.res.pizzas);
      $('res-ing').firstElementChild.textContent = Math.floor(s.res.ingredients);
      $('res-rep').firstElementChild.textContent = Math.round(s.res.rep) + '/100';
      $('res-clean').firstElementChild.textContent = Math.round(s.clean) + '%';
      $('res-clean').classList.toggle('alert', s.clean < CLEAN_SOFT_PCT);
      $('res-pizza').classList.toggle('alert', s.res.pizzas < 0.5 && ratesOf(s).serve > 0);

      const age = AGES[s.age];
      $('age-label').textContent = age.glyph + ' ' + age.label
        + (s.stars ? '  ⭐×' + s.stars : '');
      $('stars-label').classList.toggle('hidden', !s.stars);
      if (s.stars) $('stars-label').textContent = '⭐ Légende ×' + s.stars;
      const up = canAgeUp(s);
      const btn = $('ageup-btn');
      const pbtn = $('prestige-btn');
      const pInfo = prestigeInfo(s);
      if (!up.ok && up.reason === 'max') {
        btn.classList.add('hidden');
        // place du prestige : au sommet de l'Empire Franchise
        pbtn.classList.remove('hidden');
        pbtn.disabled = !pInfo.ok;
        pbtn.textContent = pInfo.ok
          ? '👑 Devenir une Légende (' + pInfo.stars + ' ⭐)'
          : 'Légende : ' + fmtMoney(s.lifetimeEarned || 0) + ' / ' + fmtMoney(pInfo.need) + ' gagnés';
      } else {
        pbtn.classList.add('hidden');
        btn.classList.remove('hidden');
        btn.disabled = !up.ok;
        btn.textContent = up.ok
          ? 'Passer au ' + AGES[s.age + 1].label
          : (up.reason === 'buildings'
            ? 'Bâtiments requis : ' + s.buildCount + '/' + up.need
            : 'Réputation requise : ' + Math.round(s.res.rep) + '/' + up.need);
      }
      // rival : signal de guerre des prix
      const war = s.tickCount < (s.rival.saleUntil || 0);
      $('rival-line').classList.toggle('alert-war', war);
    }

    // ---- Missions ----
    function renderMissions() {
      const daily = ensureDaily(s);
      $('rival-line').textContent = 'Chez Tonio : score ' + Math.round(s.rival.score)
        + ' — toi : ' + fmtMoney(s.earned);
      const rows = $('mission-rows');
      rows.textContent = '';
      for (const m of daily.missions) {
        const div = document.createElement('div');
        div.className = 'mission' + (missionDone(s, m) ? ' done' : '');
        const icon = document.createElement('span');
        icon.textContent = missionDone(s, m) ? '✅' : '⬜';
        div.appendChild(icon);
        div.appendChild(document.createTextNode(' ' + m.label));
        rows.appendChild(div);
      }
      // mission récurrente (chaîne d'étapes)
      const ms = milestoneOf(s);
      const msLine = $('ms-line');
      if (msLine) {
        msLine.textContent = '🏆 Étape ' + ((s.msIndex || 0) + 1) + ' : '
          + milestoneLabel(ms) + ' (prime ' + fmtMoney(milestoneReward(s, ms).cash) + ')';
        msLine.classList.toggle('done', milestoneDone(s, ms));
      }
      // bouton contre-attaque disponible ?
      const cb = $('counter-btn');
      if (cb) {
        const cd = s.tickCount - (s.rival.lastCounter == null ? -999 : s.rival.lastCounter);
        cb.disabled = cd < RIVAL_COUNTER_COOLDOWN || s.res.cash < RIVAL_COUNTER_COST * (s.age + 1);
        cb.title = cd < RIVAL_COUNTER_COOLDOWN
          ? 'Rechargement : ' + (RIVAL_COUNTER_COOLDOWN - cd) + ' s'
          : 'Contre-attaque (' + fmtMoney(RIVAL_COUNTER_COST * (s.age + 1)) + ')';
      }
    }

    // ---- Panneaux (staff, menu, prestige) ----
    let openPanelId = null;
    function togglePanel(id) {
      const same = openPanelId === id;
      for (const p of ['panel-staff', 'panel-menu', 'panel-prestige']) {
        $(p).classList.add('hidden');
      }
      openPanelId = same ? null : id;
      if (openPanelId) {
        renderPanel(openPanelId);
        $(openPanelId).classList.remove('hidden');
      }
    }
    function closePanels() {
      openPanelId = null;
      for (const p of ['panel-staff', 'panel-menu', 'panel-prestige']) $(p).classList.add('hidden');
    }
    function panelHead(title) {
      const h = document.createElement('div');
      h.className = 'panel-head';
      const b = document.createElement('b');
      b.textContent = title;
      h.appendChild(b);
      const x = document.createElement('button');
      x.className = 'panel-close';
      x.textContent = '✕';
      x.addEventListener('click', closePanels);
      h.appendChild(x);
      return h;
    }

    function renderPanel(id) {
      const panel = $(id);
      panel.textContent = '';
      if (id === 'panel-staff') {
        panel.appendChild(panelHead('👨‍🍳 Ton équipe'));
        const intro = document.createElement('div');
        intro.className = 'panel-intro';
        intro.textContent = 'Recrues payées à la seconde. Si la caisse est vide, quelqu\'un démissionne.';
        panel.appendChild(intro);
        for (const key of Object.keys(STAFF)) {
          const st = STAFF[key];
          const row = document.createElement('div');
          row.className = 'panel-row';
          const left = document.createElement('div');
          left.className = 'row-main';
          left.innerHTML = '<b>' + st.glyph + ' ' + st.name + '</b><small>'
            + st.desc + '</small><small>Salaire : ' + st.wage.toFixed(2) + ' €/s — effectif '
            + (s.staff[key] || 0) + '/' + staffMax(s) + '</small>';
          row.appendChild(left);
          const right = document.createElement('div');
          right.className = 'row-actions';
          const hire = document.createElement('button');
          hire.textContent = 'Embaucher (' + fmtMoney(st.hireCost) + ')';
          hire.disabled = (s.staff[key] || 0) >= staffMax(s) || s.res.cash < st.hireCost;
          hire.addEventListener('click', () => {
            const r = hireStaff(s, key);
            toast(r.ok ? st.name + ' signe et enfile son tablier.'
              : (r.reason === 'max' ? 'Poste complet pour ce métier à cet âge.' : 'Pas assez de cash pour embaucher.'));
            if (r.ok) sfxBuild();
            renderPanel(id);
          });
          right.appendChild(hire);
          if ((s.staff[key] || 0) > 0) {
            const fire = document.createElement('button');
            fire.className = 'ghost';
            fire.textContent = 'Renvoyer (+' + fmtMoney(Math.round(st.hireCost * 0.5)) + ')';
            fire.addEventListener('click', () => {
              const r = fireStaff(s, key);
              toast(r.ok ? st.name + ' rend son tablier. Une larme.' : 'Personne à renvoyer.');
              renderPanel(id);
            });
            right.appendChild(fire);
          }
          row.appendChild(right);
          panel.appendChild(row);
        }
      }
      if (id === 'panel-menu') {
        panel.appendChild(panelHead('📖 Ta carte'));
        const intro = document.createElement('div');
        intro.className = 'panel-intro';
        intro.textContent = 'Chaque recette débloquée augmente le prix de toutes les pizzas vendues.';
        panel.appendChild(intro);
        for (const r of RECIPES) {
          const owned = (s.recipes || []).includes(r.id);
          const row = document.createElement('div');
          row.className = 'panel-row' + (owned ? ' owned' : '');
          const left = document.createElement('div');
          left.className = 'row-main';
          left.innerHTML = '<b>' + r.glyph + ' ' + r.name + '</b><small>' + r.desc + '</small><small>'
            + (r.bonus > 0 ? '+' + r.bonus.toFixed(1) + ' € par pizza ' : 'incluse d\'office ')
            + (r.reqAge ? '— âge requis : ' + AGES[r.reqAge].label + ' ' : '')
            + (r.reqPrestige ? '— prestiges requis : ' + r.reqPrestige : '') + '</small>';
          row.appendChild(left);
          if (!owned) {
            const buy = document.createElement('button');
            buy.textContent = 'Débloquer (' + fmtMoney(r.cost) + ')';
            buy.disabled = s.age < r.reqAge || (s.prestiges || 0) < (r.reqPrestige || 0) || s.res.cash < r.cost;
            buy.addEventListener('click', () => {
              const res = buyRecipe(s, r.id);
              toast(res.ok ? r.name + ' rejoint la carte. Le four applaudit.'
                : (res.reason === 'owned' ? 'Déjà dans la carte.'
                  : res.reason === 'age' ? 'Recette réservée à un âge plus avancé.'
                  : res.reason === 'prestige' ? 'Recette de la Légende : passe par le prestige.'
                  : 'Pas assez de cash pour cette recette.'));
              if (res.ok) sfxUpgrade();
              renderPanel(id);
            });
            row.appendChild(buy);
          } else {
            const ok = document.createElement('span');
            ok.className = 'owned-mark';
            ok.textContent = '✅ à la carte';
            row.appendChild(ok);
          }
          panel.appendChild(row);
        }
      }
      if (id === 'panel-prestige') {
        panel.appendChild(panelHead('👑 La Légende de la Pizza'));
        const info = prestigeInfo(s);
        const intro = document.createElement('div');
        intro.className = 'panel-intro';
        intro.textContent = 'Repart de zéro avec le menu, les étoiles et la légende en poche.'
          + ' Chaque étoile donne +8% de revenus pour toujours.';
        panel.appendChild(intro);
        const stats = document.createElement('div');
        stats.className = 'panel-intro';
        stats.innerHTML = 'Étoiles : <b>' + (s.stars || 0) + '</b> — Prestiges : <b>' + (s.prestiges || 0)
          + '</b> — Total gagné : <b>' + fmtMoney(s.lifetimeEarned || 0) + '</b><br>'
          + 'Prestige possible à partir de ' + fmtMoney(PRESTIGE_MIN_EARNED)
          + ' gagnés à l\'âge Empire Franchise.';
        panel.appendChild(stats);
        const go = document.createElement('button');
        go.className = 'panel-go';
        go.textContent = info.ok
          ? 'Passer à la Légende : +' + info.stars + ' ⭐'
          : (info.reason === 'age' ? 'Atteins d\'abord l\'âge Empire Franchise.'
            : 'Encore ' + fmtMoney(PRESTIGE_MIN_EARNED - (s.lifetimeEarned || 0)) + ' à encaisser.');
        go.disabled = !info.ok;
        go.addEventListener('click', () => {
          const r = prestige(s);
          if (r.ok) {
            sfxFanfare();
            toast('⭐ Légende n°' + s.prestiges + ' : ' + r.stars + ' étoiles gagnées. Le menu et la légende restent.');
            closePanels();
          }
          renderPanel(id);
        });
        panel.appendChild(go);
      }
    }

    // ---- Modale de choix de perk (paliers 3 et 5) ----
    function showPerkModal(idx, offer) {
      const c = s.grid[idx];
      const modal = $('perk-modal');
      $('perk-icon').textContent = '🔧';
      $('perk-text').textContent = UNITS[c.type].name + ' niveau ' + c.level
        + ' : choisis une amélioration définitive pour cette machine.';
      const btns = $('perk-buttons');
      btns.textContent = '';
      offer.options.forEach((perk) => {
        const b = document.createElement('button');
        b.textContent = perk.name + ' : ' + perk.desc;
        b.addEventListener('click', () => {
          const r = choosePerk(s, idx, perk.id);
          modal.classList.add('hidden');
          if (r.ok) {
            sfxUpgrade();
            toast('Amélioration « ' + perk.name + ' » installée. Cette machine ne veut plus rentrer.');
          }
        });
        btns.appendChild(b);
      });
      modal.classList.remove('hidden');
    }

    // ---- Buildbar ----
    function renderBuildbar() {
      const bar = $('buildbar');
      if (bar.childElementCount) { return; }
      for (const key of Object.keys(UNITS)) {
        const u = UNITS[key];
        const b = document.createElement('button');
        b.className = 'build-btn';
        b.dataset.type = key;
        b.innerHTML = u.glyph + '<span>' + u.name + '</span><small></small>';
        b.addEventListener('click', () => onBuildClick(key, b));
        bar.appendChild(b);
      }
      const bag = document.createElement('button');
      bag.className = 'build-btn bag';
      bag.id = 'bag-btn';
      bag.innerHTML = '🧀<span>Sac d\'ingrédients</span><small></small>';
      bag.addEventListener('click', () => {
        const r = buyIngredients(s);
        toast(r.ok ? 'Sac livré : plus d\'ingrédients dans le placard.'
          : 'Pas assez de cash pour le sac.');
        if (r.ok) sfxCash();
      });
      bar.appendChild(bag);
      const cleanB = document.createElement('button');
      cleanB.className = 'build-btn clean';
      cleanB.id = 'grand-btn';
      cleanB.innerHTML = '🧽<span>Grand ménage</span><small></small>';
      cleanB.addEventListener('click', () => {
        const r = grandMenage(s);
        toast(r.ok ? 'Ça brille dans toute la cuisine.'
          : 'Pas assez de cash pour le grand ménage.');
      });
      bar.appendChild(cleanB);
    }

    function updateBuildbarPrices() {
      document.querySelectorAll('.build-btn').forEach((b) => {
        const small = b.querySelector('small');
        if (b.dataset.type) small.textContent = fmtMoney(unitCost(s, b.dataset.type));
        else if (b.id === 'bag-btn') small.textContent = fmtMoney(BAG_COST);
        else if (b.id === 'grand-btn') small.textContent = fmtMoney(GRAND_MENAGE_COST);
      });
    }

    function onBuildClick(type, btn) {
      // construit sur la première tuile libre (mode auto malin)
      let idx = -1;
      for (let i = 0; i < s.grid.length; i++) {
        if (!s.grid[i]) { idx = i; continue; }
      }
      // préférer les tuiles du bas (premier plan)
      for (let i = s.grid.length - 1; i >= 0; i--) {
        if (!s.grid[i]) { idx = i; break; }
      }
      if (idx < 0) { toast('Plus une seule tuile libre !'); return; }
      const r = buildUnit(s, idx, type);
      if (r.ok) {
        toast(UNITS[type].name + ' installé et opérationnel.');
        sfxBuild();
        const p = worldToScreen(idx % GRID, Math.floor(idx / GRID));
        burst(p.x, p.y - 16, '#ffe28a', 10);
      } else if (r.reason === 'poor') {
        toast('Il manque du cash pour ' + UNITS[type].name + '.');
        sfxError();
      } else if (r.reason === 'age') {
        toast(UNITS[type].name + ' : disponible à l\'étape ' + AGES[r.need].label + '.');
        sfxError();
      }
      btn && void btn;
    }

    // ---- Toasts ----
    function toast(txt) {
      const t = document.createElement('div');
      t.className = 'toast';
      t.textContent = txt;
      $('toasts').appendChild(t);
      setTimeout(() => t.classList.add('show'), 30);
      setTimeout(() => {
        t.classList.remove('show');
        setTimeout(() => t.remove(), 400);
      }, 3400);
    }

    // ---- Événements ----
    function showEvent(ev) {
      const box = $('event-card');
      $('event-icon').textContent = ev.icon;
      $('event-title').textContent = ev.title;
      $('event-text').textContent = ev.text;
      box.classList.remove('hidden');
      setTimeout(() => box.classList.add('hidden'), 4200);
    }

    function showChoiceModal(ev) {
      $('choice-icon').textContent = ev.icon;
      $('choice-text').textContent = ev.title + ' — ' + ev.text;
      const btns = $('choice-buttons');
      btns.textContent = '';
      ev.options.forEach((opt, idx) => {
        const b = document.createElement('button');
        b.textContent = opt.label;
        b.addEventListener('click', () => {
          const res = resolveChoice(s, idx);
          $('choice-modal').classList.add('hidden');
          if (res) toast(res.msg);
        });
        btns.appendChild(b);
      });
      $('choice-modal').classList.remove('hidden');
    }

    // ---- Panneau info tuile ----
    function showInfo(idx) {
      const c = s.grid[idx];
      const panel = $('info-panel');
      if (!c) { panel.classList.add('hidden'); return; }
      const u = UNITS[c.type];
      const cost = upgradeCost(s, idx);
      panel.textContent = '';
      const title = document.createElement('b');
      title.textContent = u.glyph + ' ' + u.name + ' — niveau ' + c.level + '/' + LEVEL_MAX;
      panel.appendChild(title);
      const desc = document.createElement('div');
      desc.className = 'info-desc';
      desc.textContent = u.desc;
      panel.appendChild(desc);
      // perks installés sur cette machine
      const table = PERKS[c.type];
      if (table) {
        for (const [slot, pid] of [['t1', c.perk1], ['t2', c.perk2]]) {
          const perk = pid ? table[slot].find((p) => p.id === pid) : null;
          const pl = document.createElement('div');
          pl.className = 'info-perk';
          pl.textContent = perk ? '🔧 ' + perk.name + ' : ' + perk.desc : '';
          if (perk) panel.appendChild(pl);
        }
      }
      if (c.level < LEVEL_MAX) {
        const up = document.createElement('button');
        up.textContent = 'Améliorer (' + fmtMoney(cost) + ')';
        up.addEventListener('click', () => {
          const r = upgradeUnit(s, idx);
          toast(r.ok ? 'Niveau ' + r.level + ' atteint, la machine tourne.'
            : (r.reason === 'max' ? 'Niveau maximum atteint.' : 'Pas assez de cash.'));
          if (r.ok) {
            sfxUpgrade();
            const offer = perkOffers(s, idx);
            if (offer) showPerkModal(idx, offer);
          } else {
            sfxError();
          }
          showInfo(idx);
        });
        panel.appendChild(up);
      } else {
        const offer = perkOffers(s, idx);
        if (offer) {
          const pk = document.createElement('button');
          pk.textContent = 'Choisir une amélioration';
          pk.addEventListener('click', () => showPerkModal(idx, offer));
          panel.appendChild(pk);
        }
      }
      panel.classList.remove('hidden');
    }

    // ---- Interactions canvas ----
    cv.addEventListener('click', (e) => {
      const rect = cv.getBoundingClientRect();
      const w = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      const { i, j } = w;
      if (i < 0 || j < 0 || i >= GRID || j >= GRID) return;
      const idx = j * GRID + i;
      const c = s.grid[idx];
      if (c && c.type === 'four') {
        const r = tapOven(s, idx);
        if (r.ok) {
          const p = worldToScreen(i, j);
          addFloater('+1 🍕', p.x, p.y - 30);
        } else if (r.reason === 'no-ing') {
          toast('Le four ronronne à vide : plus d\'ingrédients !');
        }
      } else {
        selected = (selected === idx) ? -1 : idx;
        showInfo(idx);
      }
    });

    // ---- Boucle ----
    let lastDaily = null;
    function onTick(fxList) {
      const fx = fxList || tick(s);
      for (const f of fx) {
        if (f.kind === 'sale') {
          const p = worldToScreen(GRID / 2, GRID / 2);
          addFloater('+' + fmtMoney(f.amount), p.x, p.y - 20);
          burst(p.x, p.y - 22, '#ffd23f', 3);
          sfxCash();
        }
        if (f.kind === 'deliv') {
          const p = worldToScreen(GRID - 2, 2);
          addFloater('+' + fmtMoney(f.amount), p.x, p.y - 20, '#8fd0ff');
          burst(p.x, p.y - 22, '#8fd0ff', 3);
        }
        if (f.kind === 'event') {
          if (f.ev.kind === 'simple') { showEvent(f.ev.ev); sfxEvent(); }
          if (f.ev.kind === 'choice') { showChoiceModal(f.ev.ev); sfxEvent(); }
        }
        if (f.kind === 'promo') {
          toast('Chez Tonio lance une promo éclair : des clients s\'envolent ('
            + f.repLoss + ' de réputation en moins).');
        }
        if (f.kind === 'war') {
          toast('⚔️ Chez Tonio déclare la guerre des prix : tes pizzas se vendent 15% moins cher pendant une minute !');
          sfxError();
        }
        if (f.kind === 'quit') {
          toast('La caisse ne suit plus : un ' + STAFF[f.staff].name.toLowerCase() + ' rend son tablier.');
        }
        if (f.kind === 'milestone') {
          addFloater('+' + fmtMoney(f.reward), VW / 2, VH / 3, '#7fd48a');
          toast('🏆 Étape validée : ' + f.label + ' (prime ' + fmtMoney(f.reward) + ')');
          sfxFanfare();
          burst(VW / 2, VH / 3, '#7fd48a', 16);
        }
      }
      renderHUD();
      renderMissions();
      updateBuildbarPrices();
      spawnClients();
      if (openPanelId) renderPanel(openPanelId);
      if (s.tickCount % 10 === 0) saveGame(s);
      // missions du jour renouvelées
      if (s.daily && s.daily.date !== lastDaily) lastDaily = s.daily.date;
    }

    // ---- Hook debug/QC (captures CDP, vidéos) ----
    window.__PE = {
      get state() { return s; },
      showInfo,
      showEvent,
      showChoiceModal,
      showPerkModal,
      togglePanel,
      renderPanel,
      toast,
      burst,
      worldToScreen,
      screenToWorld,
      get selected() { return selected; },
      select: (idx) => { selected = idx; showInfo(idx); },
    };

    // ---- Boutons d'âge, staff, menu, contre-attaque ----
    $('prestige-btn').addEventListener('click', () => togglePanel('panel-prestige'));
    $('staff-btn').addEventListener('click', () => togglePanel('panel-staff'));
    $('menu-btn').addEventListener('click', () => togglePanel('panel-menu'));
    $('counter-btn').addEventListener('click', () => {
      const r = rivalCounter(s);
      if (r.ok) {
        toast('⚔️ Contre-attaque réussie : ' + r.stolen + ' points piqués à Chez Tonio, +4 de réputation.');
        sfxFanfare();
      } else if (r.reason === 'poor') {
        toast('Pas assez de cash pour la contre-attaque (' + fmtMoney(r.cost) + ').');
        sfxError();
      } else if (r.reason === 'cooldown') {
        toast('La contre-attaque se recharge encore ' + r.wait + ' s.');
      }
    });

    // ---- Bouton musique ----
    $('music-btn').addEventListener('click', () => {
      musicOn = !musicOn;
      $('music-btn').textContent = musicOn ? '🎵 Musique' : '🔇 Silence';
      if (AC && AC.state === 'suspended') AC.resume();
      if (musicOn && !AC) startAudio();
    });

    // ---- Splash ----
    $('sp-play').addEventListener('click', () => {
      $('splash').classList.add('hidden');
      startAudio();
      if (fresh) {
        toast('Bienvenue ! Construis un four, achète des ingrédients, et sers ton premier client.');
      } else {
        if (s.migrated) toast('Ta pizzeria passe à la version 2 : équipe, carte, perks et Légende au menu. Rien n\'a été perdu.');
        const c = catchup(s);
        if (c && c.ticks > 0) {
          toast('Pendant ton absence : ' + fmtMoney(c.earned) + ' encaissés.');
        }
      }
      setInterval(() => onTick(), TICK_MS);
      saveGame(s);
    });

    // ---- Rendu continu ----
    function loop(ts) {
      draw(ts / 1000);
      requestAnimationFrame(loop);
    }
    renderBuildbar();
    updateBuildbarPrices();
    renderHUD();
    renderMissions();
    requestAnimationFrame(loop);
    window.addEventListener('beforeunload', () => saveGame(s));
  })();
}

// ---------------- Export node (tests) ----------------
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    // constantes
    GRID, TILE_W, TILE_H, TICK_MS, SAVE_KEY, MAX_CATCHUP_TICKS,
    EVENT_COOLDOWN_TICKS, EVENT_CHANCE, CHOICE_SHARE,
    START_CASH, ING_PER_BAG, BAG_COST, GLOBAL_COST_MULT, LEVEL_MAX,
    CLEAN_SOFT_PCT, CLEAN_SOFT_MULT, GRAND_MENAGE_COST, GRAND_MENAGE_HEAL,
    RIVAL_RATE, RIVAL_PROMO_COOLDOWN, RIVAL_PROMO_CHANCE, RIVAL_PROMO_REP,
    RIVAL_WAR_CHANCE, RIVAL_WAR_COOLDOWN, RIVAL_WAR_TICKS, RIVAL_WAR_PRICE,
    RIVAL_COUNTER_COST, RIVAL_COUNTER_COOLDOWN,
    PRESTIGE_MIN_EARNED, PRESTIGE_STAR_STEP, STAR_INCOME_BONUS,
    ING_FLOOR, MILESTONE_CHAIN, MILESTONE_LOOP_MULT,
    UNITS, AGES, EVENTS, CHOICE_EVENTS, PERKS, STAFF, RECIPES,
    // logique
    clamp, fmtMoney, unitCost, upgradeCost, createState, ratesOf, unitPerkMods,
    staffMax, totalWage, incomeMult,
    pricePerPizza, tick, maybeEvent, resolveChoice, maybeRivalPromo, rivalDynamics,
    buildUnit, upgradeUnit, buyIngredients, grandMenage, cleanTap,
    tapOven, canAgeUp, ageUp, ensureDaily, missionDone, dailySeed,
    hashStr, saveGame, loadGame, catchup,
    hireStaff, fireStaff, buyRecipe, perkOffers, choosePerk, rivalCounter,
    prestigeInfo, prestige, milestoneOf, milestoneLabel, milestoneDone,
    milestoneReward, checkMilestone,
  };
}
