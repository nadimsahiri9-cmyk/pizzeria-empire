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

const CLIENT_NAMES = ['Gina', 'Marco', 'Sofia', 'Rémi', 'Nadia', 'Bruno',
  'Léa', 'Karim', 'Dédé', 'Mimi', 'Tonio Jr', 'Béa'];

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
};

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
    lastEventTick: -999,
    lastCleanTap: -999,
    buildCount: 0,
    earned: 0,
    pizzasSold: 0,
    pizzasBaked: 0,
    rival: { score: 0, lastPromo: -999 },
    daily: null,
    pendingChoice: null,
    suppressEvents: false,
    rng: null,
    savedAt: 0,
  };
}

// ---------------- Vitales / taux ----------------
function ratesOf(s) {
  const age = AGES[s.age];
  const cleanMult = s.clean < CLEAN_SOFT_PCT ? CLEAN_SOFT_MULT : 1;
  let bake = 0, serve = 0, deliv = 0, tips = 0, drinks = 0;
  for (const c of s.grid) {
    if (!c) continue;
    const u = UNITS[c.type];
    if (u.bake) bake += u.bake * c.level;
    if (u.serve) serve += u.serve * c.level;
    if (u.deliv) deliv += u.deliv * c.level;
    if (u.tips) tips += u.tips * c.level;
    if (u.drinks) drinks += u.drinks * c.level;
  }
  bake = Math.min(bake, age.bakeCap) * cleanMult;
  serve = Math.min(serve, age.serveCap) * cleanMult;
  deliv = deliv * cleanMult;
  return {
    bake, serve, deliv, tips, drinks, cleanMult,
    repMult: 0.8 + s.res.rep / 100 * 0.6,
  };
}

function pricePerPizza(s) {
  return 3 * AGES[s.age].price * (0.8 + s.res.rep / 100 * 0.6);
}

// ---------------- Tick (1 seconde de jeu) ----------------
function tick(s) {
  s.tickCount++;
  const rng = s.rng || Math.random;
  const age = AGES[s.age];
  const r = ratesOf(s);
  const fx = []; // effets visuels : {kind, amount}

  // 1. Le four cuit (consomme des ingrédients)
  let bake = r.bake;
  const needIng = bake * UNITS.four.ingPerPizza;
  if (s.res.ingredients < needIng) {
    bake = s.res.ingredients / UNITS.four.ingPerPizza;
    s.res.ingredients = 0;
  } else {
    s.res.ingredients -= needIng;
  }
  s.res.pizzas += bake;
  s.pizzasBaked += bake;
  if (bake > 0) fx.push({ kind: 'bake', amount: bake });

  // 2. Le comptoir sert (consomme des pizzas)
  const want = r.serve;
  const sold = Math.min(want, s.res.pizzas);
  s.res.pizzas -= sold;
  const price = pricePerPizza(s);
  let revenue = sold * price * (1 + r.tips);
  if (sold > 0) revenue += r.drinks; // le bar tourne
  s.res.cash += revenue;
  s.earned += revenue;
  s.pizzasSold += sold;
  s.res.rep = clamp(
    s.res.rep + sold * 0.02 - (want - sold) * 0.06 - 0.002, 0, 100);
  if (sold > 0) fx.push({ kind: 'sale', amount: revenue });
  if (want > sold) fx.push({ kind: 'starve', amount: want - sold });

  // 3. Les livraisons partent
  const deliv = Math.min(r.deliv, s.res.pizzas);
  s.res.pizzas -= deliv;
  const dv = deliv * UNITS.scooter.ticket * AGES[s.age].price
    * (0.85 + s.res.rep / 100 * 0.3);
  s.res.cash += dv;
  s.earned += dv;
  if (dv > 0) fx.push({ kind: 'deliv', amount: dv });

  // 4. Le rival engrange
  s.rival.score += RIVAL_RATE;

  // 5. La propreté se dégrade
  if (s.buildCount > 0) s.clean = clamp(s.clean - CLEAN_DEGRADE_PER_TICK, 0, 100);

  // 6. Missions du jour
  ensureDaily(s);
  if (s.daily) {
    s.daily.prog.sales += sold;
    s.daily.prog.earned += revenue + dv;
  }

  // 7. Événements
  if (!s.suppressEvents) {
    const promo = maybeRivalPromo(s, rng);
    if (promo) fx.push({ kind: 'promo' });
    const ev = maybeEvent(s, rng);
    if (ev) fx.push({ kind: 'event', ev });
  }

  return fx;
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
  const cost = unitCost(s, type);
  if (s.res.cash < cost) return { ok: false, reason: 'poor', cost };
  s.res.cash -= cost;
  s.grid[i] = { type, level: 1 };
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
  return { ok: true, age: s.age };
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
    s.rng = null;
    s.suppressEvents = false;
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
    let selected = -1;

    function addFloater(txt, x, y, col) {
      floaters.push({ txt, x, y, col: col || '#ffe28a', life: 1.4 });
      if (floaters.length > 30) floaters.shift();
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

    const DRAW = {
      four: drawOven, comptoir: drawCounter, scooter: drawScooter,
      tables: drawTables, bar: drawBar,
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
        // vapeur du four
        if (it.c.type === 'four' && Math.random() < 0.05) {
          const p = worldToScreen(it.i, it.j);
          steam.push({ x: p.x + 12, y: p.y - 34, life: 1.5 });
        }
      }

      // vapeur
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
      $('age-label').textContent = age.glyph + ' ' + age.label;
      const up = canAgeUp(s);
      const btn = $('ageup-btn');
      if (!up.ok && up.reason === 'max') {
        btn.classList.add('hidden');
      } else {
        btn.classList.remove('hidden');
        btn.disabled = !up.ok;
        btn.textContent = up.ok
          ? 'Passer au ' + AGES[s.age + 1].label
          : (up.reason === 'buildings'
            ? 'Bâtiments requis : ' + s.buildCount + '/' + up.need
            : 'Réputation requise : ' + Math.round(s.res.rep) + '/' + up.need);
      }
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
        sfxCash();
      } else if (r.reason === 'poor') {
        toast('Il manque du cash pour ' + UNITS[type].name + '.');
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
      if (c.level < LEVEL_MAX) {
        const up = document.createElement('button');
        up.textContent = 'Améliorer (' + fmtMoney(cost) + ')';
        up.addEventListener('click', () => {
          const r = upgradeUnit(s, idx);
          toast(r.ok ? 'Niveau ' + r.level + ' atteint, la machine tourne.'
            : (r.reason === 'max' ? 'Niveau maximum atteint.' : 'Pas assez de cash.'));
          if (r.ok) sfxCash();
        });
        panel.appendChild(up);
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
          sfxCash();
        }
        if (f.kind === 'deliv') {
          const p = worldToScreen(GRID - 2, 2);
          addFloater('+' + fmtMoney(f.amount), p.x, p.y - 20, '#8fd0ff');
        }
        if (f.kind === 'event') {
          if (f.ev.kind === 'simple') showEvent(f.ev.ev);
          if (f.ev.kind === 'choice') showChoiceModal(f.ev.ev);
        }
        if (f.kind === 'promo') {
          toast('Chez Tonio lance une promo éclair : des clients s\'envolent !');
        }
      }
      renderHUD();
      renderMissions();
      updateBuildbarPrices();
      spawnClients();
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
      toast,
      worldToScreen,
      screenToWorld,
      get selected() { return selected; },
      select: (idx) => { selected = idx; showInfo(idx); },
    };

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
    UNITS, AGES, EVENTS, CHOICE_EVENTS,
    // logique
    clamp, fmtMoney, unitCost, upgradeCost, createState, ratesOf,
    pricePerPizza, tick, maybeEvent, resolveChoice, maybeRivalPromo,
    buildUnit, upgradeUnit, buyIngredients, grandMenage, cleanTap,
    tapOven, canAgeUp, ageUp, ensureDaily, missionDone, dailySeed,
    hashStr, saveGame, loadGame, catchup,
  };
}
