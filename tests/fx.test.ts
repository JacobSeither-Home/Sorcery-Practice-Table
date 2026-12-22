import { describe, expect, it } from 'vitest';
import { PRACTICE_CARDS, PRACTICE_DECKS } from './fixtures/practiceSet';
import { type CardDef, type GameState, apply, clone, createGame, makeCard, normalizeApiCards } from '../src/engine';
import { realmEvents, reveals } from '../src/ui/fx/events';
import { beingTheme, landTheme, spellTheme } from '../src/ui/fx/themes';

const cards: Record<string, CardDef> = Object.fromEntries(PRACTICE_CARDS.map((c) => [c.id, c]));
const T = (name: string, type: CardDef['type'], extra: Partial<CardDef> = {}) => { const c = makeCard({ name, type, ...extra }); cards[c.id] = c; return c.id; };
const volcano = T('Test Volcano', 'Site', { thresholds: { air: 0, earth: 0, fire: 1, water: 0 } });
const wolf = T('Grey Wolf', 'Minion', { subtypes: ['Beast'], defense: 2 });
const bolts = T('Test Bolts', 'Magic', { rules: 'Shoot three projectiles in the same direction, one at a time. Each deals 1 damage.' });
const bolt = T('Test Bolt', 'Magic', { rules: 'Deal 3 damage to target minion.', thresholds: { air: 1, earth: 0, fire: 0, water: 0 } });

function start(): GameState {
  let s = createGame(cards, [PRACTICE_DECKS[0], PRACTICE_DECKS[1]], 42, 0);
  s = apply(s, { t: 'mulligan', cards: [] });
  return apply(s, { t: 'mulligan', cards: [] });
}
const put = (s: GameState, cardId: string) => { const k = `t${Object.keys(s.inst).length}`; s.inst[k] = cardId; return k; };
const next = (s: GameState) => { const n = clone(s); n.log = [...s.log, { turn: s.turn, p: 0, text: 'x' }]; return n; };

describe('realm effects: what changed between two states', () => {
  it('a site played into the void rises as land of its kind', () => {
    const a = start(); const b = next(a); b.sites[7] = { inst: put(b, volcano), owner: 0 };
    const ev = realmEvents(a, b).filter((e) => e.k === 'land');
    expect(ev).toEqual([expect.objectContaining({ k: 'land', c: 7, theme: 'volcanic', p: 0 })]);
  });
  it('a minion arriving, walking one step, teleporting, being struck and dying', () => {
    const a = start(); const b = next(a);
    b.units.w = { id: 'w', inst: put(b, wolf), owner: 0, c: 12, r: 'surface', tapped: false, damage: 0, enteredTurn: b.turn, avatar: false, stealthLost: false, lance: false };
    expect(realmEvents(a, b).find((e) => e.k === 'summon')).toMatchObject({ unit: 'w', theme: 'beast', weight: 'normal' });
    const c = next(b); c.units.w = { ...c.units.w, c: 13 };
    expect(realmEvents(b, c).find((e) => e.k === 'move')).toMatchObject({ from: 12, to: 13, how: 'walk' });
    const d = next(c); d.units.w = { ...d.units.w, c: 0, damage: 1 };
    const ev = realmEvents(c, d);
    expect(ev.find((e) => e.k === 'move')).toMatchObject({ how: 'teleport' });
    expect(ev.find((e) => e.k === 'hit')).toMatchObject({ unit: 'w', n: 1 });
    const f = next(d); delete f.units.w;
    expect(realmEvents(d, f).find((e) => e.k === 'death')).toMatchObject({ c: 0, theme: 'beast' });
  });
  it('a spell flies from its caster to the units it struck', () => {
    const a = start(); a.units.w = { id: 'w', inst: put(a, wolf), owner: 1, c: 2, r: 'surface', tapped: false, damage: 0, enteredTurn: 0, avatar: false, stealthLost: false, lance: false };
    const b = next(a); b.units.w = { ...b.units.w, damage: 3 };
    b.hist = [...(a.hist ?? []), { t: b.turn, k: 'cast', p: 0, card: bolt }];
    const sp = realmEvents(a, b).find((e) => e.k === 'spell');
    expect(sp).toMatchObject({ k: 'spell', to: [2], p: 0 });
    expect(realmEvents(a, b)[0].k).toBe('spell'); // spells first, so the bolt is in flight before the blow lands
  });
  it('a projectile shot flies as many missiles as struck now; later ones fly once their shooter picks', () => {
    const a = start(); a.units.w = { id: 'w', inst: put(a, wolf), owner: 1, c: 7, r: 'surface', tapped: false, damage: 0, enteredTurn: 0, avatar: false, stealthLost: false, lance: false };
    a.units.v = { id: 'v', inst: put(a, wolf), owner: 1, c: 7, r: 'surface', tapped: false, damage: 0, enteredTurn: 0, avatar: false, stealthLost: false, lance: false };
    const qi = put(a, bolts);
    const b = next(a); b.units.w = { ...b.units.w, damage: 1 }; b.hist = [...(a.hist ?? []), { t: b.turn, k: 'cast', p: 0, card: bolts }];
    b.log = [...b.log, { turn: b.turn, p: 0, text: "Test Bolts's projectile hits Grey Wolf for 1." }];
    b.queue = [{ id: 'q1', by: 0, inst: qi, fx: [0], loc: { c: 17, r: 'surface' }, shots: { left: 2, dir: [0, -1], idx: 0 } }];
    const sp = realmEvents(a, b).find((e) => e.k === 'spell');
    expect(sp).toMatchObject({ projectile: true, shots: 1 });
    const c = next(b); c.queue = []; c.units.v = { ...c.units.v, damage: 1 };
    c.log = [...c.log, { turn: c.turn, p: 0, text: "Test Bolts's projectile hits Grey Wolf for 1." }, { turn: c.turn, p: 0, text: "Test Bolts's projectile hits Grey Wolf for 1." }];
    expect(realmEvents(b, c).find((e) => e.k === 'spell')).toMatchObject({ from: 17, to: [7], projectile: true, shots: 2 });
  });
  it("the other side's cast is held up for the viewer, not one's own", () => {
    const a = start(); const b = next(a);
    b.hist = [...(a.hist ?? []), { t: b.turn, k: 'cast', p: 0, card: bolt }];
    expect(reveals(a, b, 1)).toEqual([{ card: bolt, p: 0, c: null }]);
    expect(reveals(a, b, 0)).toEqual([]);
    expect(reveals(b, a, 1)).toEqual([]);
  });
  it('an attack charges the foe it struck', () => {
    const a = start(); const mk = (id: string, owner: 0 | 1) => ({ id, inst: put(a, wolf), owner, c: 7, r: 'surface' as const, tapped: false, damage: 0, enteredTurn: 0, avatar: false, stealthLost: false, lance: false });
    a.units.x = mk('x', 0); a.units.y = mk('y', 1); a.units.z = mk('z', 1);
    const b = next(a); b.units.z = { ...b.units.z, damage: 2 }; b.hist = [...(a.hist ?? []), { t: b.turn, k: 'attack', p: 0, unit: 'x', c: 7 }];
    expect(realmEvents(a, b).find((e) => e.k === 'clash')).toMatchObject({ unit: 'x', target: 'z', c: 7 });
  });
  it('an undo, a new game or the same state shows nothing', () => {
    const a = start(); const b = next(a); b.sites[7] = { inst: put(b, volcano), owner: 0 };
    expect(realmEvents(b, a)).toEqual([]);
    expect(realmEvents(a, a)).toEqual([]);
    expect(realmEvents(a, { ...b, cards: { ...b.cards } })).toEqual([]);
  });
});

describe('realm effects: themes read from the card', () => {
  const C = (name: string, type: CardDef['type'], extra: Partial<CardDef> = {}) => makeCard({ name, type, ...extra });
  it('lands by name first, then by element', () => {
    expect(landTheme(C('Deep Sea', 'Site'))).toBe('sea');
    expect(landTheme(C('Iceberg', 'Site'))).toBe('frost');
    expect(landTheme(C('River of Flame', 'Site'))).toBe('volcanic');
    expect(landTheme(C('Forgotten Tomb', 'Site'))).toBe('haunted');
    expect(landTheme(C('Quiet Place', 'Site', { thresholds: { air: 1, earth: 0, fire: 0, water: 0 } }))).toBe('sky');
  });
  it('beings by type line and name; spells by name, text, element', () => {
    expect(beingTheme(C('Old Wyrm', 'Minion', { subtypes: ['Dragon'] }))).toBe('dragon');
    expect(beingTheme(C('Bone Rattler', 'Minion', { subtypes: ['Undead'] }))).toBe('undead');
    expect(beingTheme(C('Pikeman', 'Minion', { subtypes: ['Mortal'] }))).toBe('mortal');
    expect(spellTheme(C('Chain Lightning', 'Magic'))).toBe('lightning');
    expect(spellTheme(C('Quiet Word', 'Magic', { rules: 'Destroy target minion.' }))).toBe('death');
    expect(spellTheme(C('Odd Thing', 'Magic', { thresholds: { air: 0, earth: 0, fire: 0, water: 1 } }))).toBe('water');
  });
});

// The full card data is not in the repository (it comes from Card Sync); with a saved /api/cards response present,
// check every site finds a land of its own kind rather than the plain fallback.
const { existsSync, readFileSync } = (await import(/* @vite-ignore */ 'node:fs' as string)) as { existsSync(p: string): boolean; readFileSync(p: string, enc: 'utf8'): string };
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const CARDS = env.SPT_CARDS ?? '/mnt/project-files/card-data/cards-2026-12-17.json';
describe.skipIf(!existsSync(CARDS))('realm effects: the whole card pool', () => {
  it('every site has a land theme other than plain', () => {
    const pool = normalizeApiCards(JSON.parse(readFileSync(CARDS, 'utf8'))).cards;
    const sites = pool.filter((c) => c.type === 'Site');
    const plain = sites.filter((c) => landTheme(c) === 'plain').map((c) => c.name);
    expect(plain).toEqual([]);
  });
});
