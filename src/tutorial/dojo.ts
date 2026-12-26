// The story tutorial: "The Sparring Circle". Two apprentices duel in the dojo of their mage school with the Beta
// Air (Sparkmage) and Fire (Flamecaller) precons, stacked so that each rule turns up when the lesson needs it.
// Pure data and rules-side helpers: no UI here. The rules themselves are the engine's; this file only arranges the
// decks, says when a lesson's goal is met, and plays the rival apprentice to the script of each lesson.
// The rule statements in the lessons follow the 2025.12 rulebook (pages noted beside them) and link to the Codex.
import { type Action, type CardDef, type DeckList, type GameState, type PlayerId, actor, apply, cardOf, createGame, legalActions, other, sitesOf, xy } from '../engine';
import { OFFICIAL_DECKS, type OfficialDeck } from '../data/officialDecks';

export type Speaker = 'ylva' | 'tamsin' | 'you';
export interface Line { who: Speaker; text: string }
export type Goal =
  | { k: 'none' } | { k: 'sites'; n: number } | { k: 'minions'; n: number } | { k: 'endTurn' } | { k: 'draw' }
  | { k: 'move' } | { k: 'attack' } | { k: 'magic' } | { k: 'win' };
/** How the rival plays while a lesson is open. build: sites and minions only. advance: also walks toward you.
 *  fight: also attacks. free: the Easy AI, with the whole deck. */
export type RivalPolicy = 'build' | 'advance' | 'fight' | 'free';
export interface Lesson { id: string; title: string; lines: Line[]; goal: Goal; hint: string; terms: string[]; rival: RivalPolicy }
/** A one-time aside when something happens for the first time. */
export interface Aside { id: string; lines: Line[]; terms: string[] }

export const CAST: Record<Speaker, { name: string; role: string; el: 'air' | 'fire' | 'earth' }> = {
  ylva: { name: 'Magister Ylva', role: 'Keeper of the Circle', el: 'earth' },
  tamsin: { name: 'Tamsin', role: 'the Firedancer', el: 'fire' },
  you: { name: 'You', role: "the Sparkmage's apprentice", el: 'air' },
};
export const RIVAL_NAME = 'Tamsin';
/** The practice wards of the circle hold both apprentices at this life, so the duel ends in one sitting. */
export const DOJO_LIFE = 12;

export const LESSONS: Lesson[] = [
  { id: 'circle', title: 'The Sparring Circle', goal: { k: 'none' }, hint: '', terms: ['Avatar'], rival: 'build',
    lines: [
      { who: 'ylva', text: 'Apprentices. Into the circle.' },
      { who: 'tamsin', text: "Finally! I've been practising all week. Air against Fire, you and me." },
      { who: 'ylva', text: 'Inside these wards a realm takes shape between you. Each of you stands in it as an Avatar.' },
      { who: 'ylva', text: 'Today the wards hold you both at twelve life, so no one is carried out on a stretcher.' },
    ] },
  // rulebook p16 (Avatar ability), p17 Setup: the first site goes on the Avatar's square
  { id: 'site', title: 'First Ground', goal: { k: 'sites', n: 1 }, hint: 'Play a tower onto the square where you stand.', terms: ['Site', 'Avatar'], rival: 'build',
    lines: [
      { who: 'ylva', text: 'Nothing lives in the void. Call ground up beneath your feet.' },
      { who: 'ylva', text: 'Your Avatar taps to play a site from your hand, once a turn. The first goes where you stand.' },
    ] },
  // rulebook p17 Mana, p18 Elemental Threshold
  { id: 'mana', title: 'Mana and Threshold', goal: { k: 'minions', n: 1 }, hint: 'Cast Snow Leopard onto your tower.', terms: ['Mana', 'Threshold', 'Genesis'], rival: 'build',
    lines: [
      { who: 'ylva', text: 'Each site gives you a mana to spend every turn, and an affinity for its element.' },
      { who: 'ylva', text: 'The tower also has Genesis: the moment it arrives, it grants one more mana this turn.' },
      { who: 'ylva', text: 'Snow Leopard costs one mana and asks for one Air. You have both. Summon it.' },
    ] },
  // rulebook p19 Summoning Sickness
  { id: 'patience', title: 'Patience', goal: { k: 'endTurn' }, hint: 'End your turn.', terms: ['Summoning Sickness'], rival: 'build',
    lines: [
      { who: 'ylva', text: 'A minion new to the realm has summoning sickness. It cannot tap this turn: no moving, no attacking.' },
      { who: 'ylva', text: 'It can still defend you on Tamsin’s turn. Now let her answer.' },
      { who: 'tamsin', text: 'My turn! Watch the desert bloom.' },
    ] },
  // rulebook p15 Start phase: every turn starts with a draw, except the first player's first turn
  { id: 'draw', title: 'The Draw', goal: { k: 'draw' }, hint: 'Draw from your spellbook or your atlas.', terms: ['Start phase', 'Draw'], rival: 'build',
    lines: [
      { who: 'tamsin', text: 'A desert and a camel. Do not laugh.' },
      { who: 'ylva', text: 'Every turn begins with a draw. Only the first player skips it, on the very first turn.' },
      { who: 'ylva', text: 'Your spellbook holds spells. Your atlas holds sites. Choose what you need.' },
    ] },
  { id: 'realm', title: 'Widening the Realm', goal: { k: 'sites', n: 2 }, hint: 'Play a second tower next to your first.', terms: ['Site', 'Adjacent'], rival: 'build',
    lines: [
      { who: 'ylva', text: 'A new site must touch one you already hold: beside it, never only at a corner.' },
    ] },
  { id: 'airborne', title: 'Two Winds', goal: { k: 'minions', n: 2 }, hint: 'Cast Cloud Spirit.', terms: ['Threshold', 'Airborne', 'Movement'], rival: 'advance',
    lines: [
      { who: 'ylva', text: 'Cloud Spirit asks for two Air. Two towers, two Air.' },
      { who: 'you', text: 'And it flies?' },
      { who: 'ylva', text: 'Airborne. It may step diagonally, and Movement +2 carries it further than most.' },
    ] },
  // rulebook p20 Move and Attack
  { id: 'move', title: 'First Steps', goal: { k: 'move' }, hint: 'Move Snow Leopard to your other tower.', terms: ['Move and Attack', 'Tap', 'Adjacent'], rival: 'advance',
    lines: [
      { who: 'ylva', text: 'Your leopard has shaken off its sickness. A unit taps to Move and Attack.' },
      { who: 'ylva', text: 'One step, to an adjacent site. Only fliers and void-walkers may cross the void.' },
    ] },
  // rulebook p22-23 Attacking, Fight and Strike, Damage to Minions, Attacking a Site
  { id: 'fight', title: 'The Clash', goal: { k: 'attack' }, hint: 'Walk a unit to Tamsin’s and attack a unit or site of hers. Nothing in reach yet? End your turn.', terms: ['Fight', 'Strike', 'Damage'], rival: 'fight',
    lines: [
      { who: 'tamsin', text: 'Mind your towers. My desert beasts are coming!' },
      { who: 'ylva', text: 'When units fight, both strike at once. Each deals damage equal to its power.' },
      { who: 'ylva', text: 'A minion dies when its damage reaches its power. Strike a site, and its Avatar loses that much life.' },
    ] },
  // rulebook p16 Casting Spells
  { id: 'magic', title: 'Lightning', goal: { k: 'magic' }, hint: 'Cast Lightning Bolt at one of Tamsin’s units.', terms: ['Casting spells', 'Random', 'Target'], rival: 'fight',
    lines: [
      { who: 'ylva', text: 'Not every spell summons. A magic happens once, then goes to the cemetery.' },
      { who: 'ylva', text: 'Lightning Bolt strikes a random unit at the place you target for three damage.' },
    ] },
  // rulebook p11 Death's Door & Death Blow
  { id: 'door', title: "Death's Door", goal: { k: 'win' }, hint: 'Bring Tamsin to death’s door, then strike once more.', terms: ['Death Blow', 'Winning'], rival: 'free',
    lines: [
      { who: 'ylva', text: 'Now the whole duel. Bring her life to zero and she stands at death’s door.' },
      { who: 'ylva', text: 'For the rest of that turn she cannot be harmed. After it, any damage is the death blow.' },
      { who: 'tamsin', text: 'No more lessons. Show me what you have.' },
    ] },
];

export const ASIDES: Record<string, Aside> = {
  defend: { id: 'defend', terms: ['Defend'], lines: [{ who: 'ylva', text: 'She attacks. Your untapped units within reach may defend and join the fight in your place.' }] },
  intercept: { id: 'intercept', terms: ['Intercept'], lines: [{ who: 'ylva', text: 'She moves past your units. They may intercept and fight her there.' }] },
  lost: { id: 'lost', terms: ['Kill'], lines: [{ who: 'tamsin', text: 'Ha! One for the cemetery.' }, { who: 'ylva', text: 'Dead minions go to their owner’s cemetery. Spells can still reach them there.' }] },
  slain: { id: 'slain', terms: ['Kill'], lines: [{ who: 'tamsin', text: 'Hey! I liked that one.' }] },
  siteHit: { id: 'siteHit', terms: ['Site'], lines: [{ who: 'ylva', text: 'A struck site costs its Avatar life. Guard your ground.' }] },
  rivalDoor: { id: 'rivalDoor', terms: ['Death Blow'], lines: [{ who: 'tamsin', text: 'Not done yet!' }, { who: 'ylva', text: 'She is at death’s door. Safe this turn. Next turn, one hit ends it.' }] },
  myDoor: { id: 'myDoor', terms: ['Death Blow'], lines: [{ who: 'ylva', text: 'You are at death’s door. One more hit after this turn and the duel is hers.' }] },
};
export const EPILOGUE: Record<'won' | 'lost', Line[]> = {
  won: [
    { who: 'tamsin', text: '…Fine. Fine! Same time tomorrow. I want a rematch.' },
    { who: 'ylva', text: 'Well fought, both of you. The circle is yours whenever you wish to practise.' },
  ],
  lost: [
    { who: 'tamsin', text: 'The Firedancer wins again! Do not sulk. Rematch?' },
    { who: 'ylva', text: 'Losing in the circle costs nothing but pride. Step back in when you are ready.' },
  ],
};

// ---------- the stacked decks ----------
// Top card first. The cards named here come off the top in this order; the rest of each precon follows in a fixed
// order of its own, so the duel can run long without anyone drawing from an empty deck.
const STACK = {
  you: { precon: 'Beta Precon: Air (Sparkmage)',
    atlas: ['Gothic Tower', 'Dark Tower', 'Lone Tower', 'Updraft Ridge', 'Mountain Pass'],
    spellbook: ['Snow Leopard', 'Cloud Spirit', 'Lightning Bolt', 'Kite Archer', 'Apprentice Wizard', 'Chain Lightning', 'Plumed Pegasus', 'Lightning Bolt', 'Sling Pixies'] },
  rival: { precon: 'Beta Precon: Fire (Flamecaller)',
    atlas: ['Red Desert', 'Remote Desert', 'Arid Desert', 'Red Desert', 'Remote Desert'],
    spellbook: ['Raal Dromedary', 'Rimland Nomads', 'Ogre Goons', 'Raal Dromedary', 'Rimland Nomads', 'Wayfaring Pilgrim', 'Ogre Goons', 'Firebolts'] },
};

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** A fixed shuffle, so the cards below the stacked ones come in the same order every time. */
function fixedOrder<T>(a: T[], seed: number): T[] {
  let x = seed >>> 0; const r = () => ((x = (Math.imul(x ^ (x >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296);
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function stackDeck(pool: Record<string, CardDef>, o: OfficialDeck, top: { atlas: string[]; spellbook: string[] }, missing: string[]): DeckList {
  const byName = new Map<string, string>();
  for (const c of Object.values(pool)) if (c.source === 'api') byName.set(norm(c.name), c.id);
  const id = (n: string) => { const v = byName.get(norm(n)); if (!v && !missing.includes(n)) missing.push(n); return v ?? ''; };
  const pile = (rows: [number, string][], first: string[], seed: number) => {
    const rest = rows.flatMap(([k, n]) => Array<string>(k).fill(n));
    for (const n of first) { const i = rest.indexOf(n); if (i < 0) throw new Error(`The ${o.name} list has no ${n} left to stack.`); rest.splice(i, 1); }
    return [...first, ...fixedOrder(rest, seed)].map(id);
  };
  return { name: `Dojo: ${o.avatar}`, avatar: id(o.avatar), spellbook: pile(o.spellbook, top.spellbook, 7), atlas: pile(o.atlas, top.atlas, 11) };
}
/** The two stacked decks, or the names of the cards Card Sync has not brought in yet. */
export function dojoDecks(pool: Record<string, CardDef>): { decks: [DeckList, DeckList] | null; missing: string[] } {
  const missing: string[] = [];
  const get = (n: string) => OFFICIAL_DECKS.find((d) => d.name === n)!;
  const decks: [DeckList, DeckList] = [stackDeck(pool, get(STACK.you.precon), STACK.you, missing), stackDeck(pool, get(STACK.rival.precon), STACK.rival, missing)];
  return missing.length ? { decks: null, missing } : { decks, missing };
}
/** A new duel: you go first, both hands kept as dealt, both Avatars at the circle's life. */
export function startDojo(pool: Record<string, CardDef>, seed = 1): GameState {
  const { decks, missing } = dojoDecks(pool);
  if (!decks) throw new Error(`Card Sync has not brought in: ${missing.join(', ')}`);
  let s = createGame(pool, decks, seed, 0, { stacked: true });
  s = apply(s, { t: 'mulligan', cards: [] });
  s = apply(s, { t: 'mulligan', cards: [] });
  for (const p of [0, 1] as PlayerId[]) s.players[p].life = Math.min(s.players[p].life, DOJO_LIFE);
  return s;
}

// ---------- lesson progress ----------
const minions = (s: GameState, p: PlayerId) => Object.values(s.units).filter((u) => u.owner === p && !u.avatar).length;
/** Whether the goal holds after action `a` took the game from `prev` to `next` (prev is null when a lesson opens). */
export function goalMet(g: Goal, prev: GameState | null, next: GameState, a: Action | null, me: PlayerId): boolean {
  switch (g.k) {
    case 'none': return false; // read and continue
    case 'sites': return sitesOf(next, me).length >= g.n;
    case 'minions': return minions(next, me) >= g.n;
    case 'endTurn': return !!prev && a?.t === 'endTurn' && actor(prev) === me;
    case 'draw': return !!prev && a?.t === 'draw' && actor(prev) === me;
    case 'move': return !!prev && a?.t === 'move' && !a.attack && !!prev.units[a.unit] && prev.units[a.unit].owner === me && !prev.units[a.unit].avatar;
    case 'attack': return !!prev && a?.t === 'move' && !!a.attack && prev.units[a.unit]?.owner === me;
    case 'magic': return !!prev && a?.t === 'cast' && actor(prev) === me && cardOf(prev, a.inst).type === 'Magic';
    case 'win': return next.winner === me;
  }
}
/** The asides that the change from prev to next calls for, first time only (`seen` holds those already shown). */
export function asidesFor(prev: GameState, next: GameState, me: PlayerId, seen: string[]): string[] {
  const out: string[] = []; const foe = other(me);
  const add = (id: string, cond: boolean) => { if (cond && !seen.includes(id) && !out.includes(id)) out.push(id); };
  add('defend', next.pending?.kind === 'defend' && next.pending.by === me);
  add('intercept', next.pending?.kind === 'intercept' && next.pending.by === me);
  const deadMine = (s: GameState) => s.players[me].cemetery.filter((i) => cardOf(s, i).type === 'Minion').length;
  const deadTheirs = (s: GameState) => s.players[foe].cemetery.filter((i) => cardOf(s, i).type === 'Minion').length;
  add('lost', deadMine(next) > deadMine(prev));
  add('slain', deadTheirs(next) > deadTheirs(prev));
  add('siteHit', next.players[me].life < prev.players[me].life && next.active === foe && !next.players[me].deathsDoor);
  add('rivalDoor', next.players[foe].deathsDoor && !prev.players[foe].deathsDoor);
  add('myDoor', next.players[me].deathsDoor && !prev.players[me].deathsDoor);
  return out;
}

// ---------- the rival ----------
const dist = (a: number, b: number) => { const [ax, ay] = xy(a), [bx, by] = xy(b); return Math.abs(ax - bx) + Math.abs(ay - by); };
/** The rival's move under a lesson's policy, or null to hand the choice to the Easy AI. */
export function rivalAction(s: GameState, policy: RivalPolicy): Action | null {
  if (policy === 'free') return null;
  const me = actor(s); const acts = legalActions(s); const foe = other(me);
  if (!acts.length) return null;
  if (s.phase === 'mulligan') return { t: 'mulligan', cards: [] };
  if (s.pending) return policy === 'fight' ? null : (acts.find((a) => a.t === 'respond' && !a.units.length) ?? acts[0]);
  if (s.queue?.length) return acts.find((a) => a.t === 'trigger' && a.skip) ?? acts[0];
  const pl = s.players[me];
  if (s.phase === 'draw') {
    const siteInHand = pl.hand.some((i) => cardOf(s, i).type === 'Site');
    return acts.find((a) => a.t === 'draw' && a.deck === (siteInHand || !pl.atlas.length ? 'spellbook' : 'atlas')) ?? acts[0];
  }
  const target = s.units[s.players[foe].avatar].c;
  // a site, as far toward the other apprentice as the rules allow, centre columns first
  const sites = acts.filter((a): a is Extract<Action, { t: 'playSite' }> => a.t === 'playSite');
  if (sites.length) return sites.sort((a, b) => dist(a.c, target) - dist(b.c, target) || Math.abs(xy(a.c)[0] - 2) - Math.abs(xy(b.c)[0] - 2))[0];
  // the cheapest minion in hand, on the site nearest the other apprentice
  const casts = acts.filter((a): a is Extract<Action, { t: 'cast' }> => a.t === 'cast' && cardOf(s, a.inst).type === 'Minion');
  if (casts.length) return casts.sort((a, b) => cardOf(s, a.inst).cost - cardOf(s, b.inst).cost || dist(a.c ?? 0, target) - dist(b.c ?? 0, target))[0];
  const moves = acts.filter((a): a is Extract<Action, { t: 'move' }> => a.t === 'move' && !s.units[a.unit].avatar);
  if (policy === 'fight') { const hit = moves.find((a) => a.attack); if (hit) return hit; }
  if (policy === 'advance' || policy === 'fight') {
    const end = (a: Extract<Action, { t: 'move' }>) => a.path[a.path.length - 1]?.c ?? s.units[a.unit].c;
    const closer = moves.filter((a) => !a.attack && a.path.length && dist(end(a), target) < dist(s.units[a.unit].c, target));
    if (closer.length) return closer.sort((a, b) => dist(end(a), target) - dist(end(b), target))[0];
  }
  return acts.find((a) => a.t === 'endTurn') ?? null;
}
