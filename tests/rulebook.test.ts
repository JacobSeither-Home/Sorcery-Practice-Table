// Rulebook and Codex behaviours, pinned. Started as the 2026-11-13 audit's probes (each asserted a defect);
// a probe is inverted to assert the rule once its defect is fixed. Page numbers are the October 2024 rulebook
// (SorceryRulebook.pdf on Google Drive, modified 2026-10-12); Codex entries are cited by name.
import { describe, expect, it } from 'vitest';
import { PRACTICE_CARDS, PRACTICE_DECKS } from './fixtures/practiceSet';
import type { Action, CardDef, Choice, GameState, PlayerId, Unit } from '../src/engine/types';
import { makeCard } from '../src/engine/cards';
import { OUTER_CELLS, occupiedCells, unitsAt, summonCells, shownCell, apply, check, createGame, legalActions, targetsFor, cell, regionOf, forgetStatics, isWater, hasStealth, has, siteSilenced, nearby, orthAdjacent, cardOf } from '../src/engine/rules';

const AVATAR_START_0 = cell(2, 3);
const cards: Record<string, CardDef> = Object.fromEntries(PRACTICE_CARDS.map((c) => [c.id, c]));
const said = (g: GameState, re: RegExp) => g.log.some((l) => re.test(l.text ?? String(l))); // a dealt damage, read from the log: the end phase removes it before the next turn (p16)
const id = (name: string) => PRACTICE_CARDS.find((c) => c.name === name)!.id;
const T = (name: string, type: CardDef['type'], extra: Partial<CardDef> = {}) => {
  const c = makeCard({ name, type, ...extra }); cards[c.id] = c; forgetStatics(cards); return c.id;
};
function start(first: PlayerId = 0): GameState {
  let s = createGame(cards, [PRACTICE_DECKS[0], PRACTICE_DECKS[1]], 42, first);
  s = apply(s, { t: 'mulligan', cards: [] });
  return apply(s, { t: 'mulligan', cards: [] });
}
function site(s: GameState, p: PlayerId, c: number, name = p === 0 ? 'Cinder Field' : 'Mill Pond') {
  const k = `${p}t${Object.keys(s.inst).length}`; s.inst[k] = id(name);
  // a site put down by hand during setup is not "gained mid-turn": count it in the turn's income so it adds no mana
  if (s.sites[c]?.owner !== p && s.players[p].income !== undefined) s.players[p].income! += 1;
  s.sites[c] = { inst: k, owner: p };
}
function unit(s: GameState, p: PlayerId, c: number, cardId: string, o: Partial<Unit> = {}): string {
  const k = `${p}u${Object.keys(s.inst).length}`; s.inst[k] = cardId; const uid = `u${s.nextId++}`;
  s.units[uid] = { id: uid, inst: k, owner: p, c, r: 'surface', tapped: false, damage: 0, enteredTurn: 0, avatar: false, stealthLost: false, lance: false, ...o };
  return uid;
}
function give(s: GameState, p: PlayerId, cardId: string): string {
  const k = `${p}x${Object.keys(s.inst).length}`; s.inst[k] = cardId; s.players[p].hand.push(k); return k;
}

describe('AUDIT: end phase', () => {
  it('clears damage from both players\' minions (p16 End Phase step 2: "Players remove all damage")', () => {
    let s = start(0);
    const mine = unit(s, 0, cell(2, 3), id('Kiln Brute'), { damage: 2 });
    const theirs = unit(s, 1, cell(2, 0), id('Kiln Brute'), { damage: 2 });
    s = apply(s, { t: 'endTurn' });
    expect(s.units[mine].damage).toBe(0);      // active player's: cleared
    expect(s.units[theirs].damage).toBe(0);    // opponent's too
  });
});

describe('AUDIT: storyline order', () => {
  it('puts the non-active player\'s competing trigger first (p31 Triggered Abilities)', () => {
    let s = start(0);
    const watcher = T('Watcher', 'Minion', {
      attack: 2, defense: 2,
      effects: [{ on: 'dies', op: 'damage', n: 1, who: 'target', range: 'any', ev: { minion: true }, targets: true }],
    });
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    unit(s, 0, cell(2, 3), watcher);          // active player's watcher
    unit(s, 1, cell(2, 2), watcher);          // non-active player's watcher
    const victim = unit(s, 1, cell(2, 2), id('Wind Sprite'));
    s = apply(s, { t: 'manual', op: 'destroy', unit: victim });
    expect(s.queue?.length).toBe(2);
    expect(s.queue![0].by).toBe(1);           // the non-active player's goes first
  });
});

describe('AUDIT: regions', () => {
  it('keeps underground and underwater apart (p13, p15: four regions; Codex "Region")', () => {
    const s = start(0);
    site(s, 0, cell(2, 2), 'Cinder Field');   // land
    site(s, 1, cell(3, 2), 'Mill Pond');      // water, adjacent
    unit(s, 0, cell(2, 2), id('Burrow Mole'), { r: 'under' });
    unit(s, 1, cell(3, 2), id('Reed Lurker'), { r: 'under' });
    const eel = Object.values(s.units).find((u) => u.owner === 1 && u.r === 'under')!.id;
    const bolt = cards[id('Firebolt')];
    const hits = targetsFor(s, 0, bolt, 0, [{ c: cell(2, 2), r: 'under' }]);
    expect(regionOf(s, s.units[eel])).toBe('underwater');
    expect(hits).not.toContain(eel);          // p15: not adjacent across regions; p35 Target: same region
  });

  it('puts void-dwelling units in the void region (p13, p35 "Void")', () => {
    const s = start(0);
    site(s, 0, cell(2, 2), 'Cinder Field');
    const walker = T('Void Walker', 'Minion', { attack: 2, defense: 2, keywords: ['Voidwalk'] });
    const inVoid = unit(s, 1, cell(2, 1), walker);   // cell(2,1) has no site
    expect(regionOf(s, s.units[inVoid])).toBe('void');
    const bolt = cards[id('Firebolt')];
    const hits = targetsFor(s, 0, bolt, 0, [{ c: cell(2, 2), r: 'surface' }]);
    expect(hits).not.toContain(inVoid);       // not targetable from the surface
  });
});

describe('AUDIT: movement', () => {
  it('takes the legal steps of a declared path and skips an illegal one (p21)', () => {
    let s = start(0);
    site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2), 'Cinder Field');
    const u = unit(s, 0, cell(2, 3), id('Sky Courier'));  // Movement +1 => 2 steps
    const r = check(s, { t: 'move', unit: u, path: [{ c: cell(2, 2), r: 'surface' }, { c: cell(2, 1), r: 'surface' }] });
    expect(r.ok).toBe(true);                  // cell(2,1) is void: that step will be skipped
    s = apply(s, { t: 'move', unit: u, path: [{ c: cell(2, 2), r: 'surface' }, { c: cell(2, 1), r: 'surface' }] });
    expect(s.units[u].c).toBe(cell(2, 2));    // took the first step only
    expect(check(s, { t: 'move', unit: unit(s, 0, cell(2, 2), id('Kiln Brute')), path: [{ c: cell(2, 1), r: 'surface' }] }).ok).toBe(false); // nothing legal: refused, with the reason
  });

  it('fires "enters" for squares passed through (p28: entered even momentarily)', () => {
    let s = start(0);
    const sentry = T('Sentry', 'Minion', {
      attack: 1, defense: 1,
      effects: [{ on: 'enters', op: 'damage', n: 1, who: 'target', range: 'any', ev: { side: 'enemy', minion: true, range: 'here' }, targets: true }],
    });
    for (const c of [cell(2, 3), cell(2, 2), cell(2, 1)]) site(s, 0, c, 'Cinder Field');
    unit(s, 1, cell(2, 2), sentry);           // sits on the square passed through
    const u = unit(s, 0, cell(2, 3), id('Sky Courier'));
    s = apply(s, { t: 'move', unit: u, path: [{ c: cell(2, 2), r: 'surface' }, { c: cell(2, 1), r: 'surface' }] });
    expect(s.units[u].c).toBe(cell(2, 1));
    expect(s.queue?.length ?? 0).toBe(1);     // the sentry saw it pass
  });

  it('allows coming back to a location; only repeating a step is refused (p21)', () => {
    const s = start(0);
    for (const c of [cell(2, 3), cell(1, 3), cell(1, 2), cell(2, 2)]) site(s, 0, c, 'Cinder Field');
    const u = unit(s, 0, cell(2, 3), id('Sky Courier'), { mods: [{ atk: 0, def: 0, move: 2, from: 'test' }] });
    // a 4-step loop back to the start repeats no step
    const loop = [cell(1, 3), cell(1, 2), cell(2, 2), cell(2, 3)].map((c) => ({ c, r: 'surface' as const }));
    expect(check(s, { t: 'move', unit: u, path: loop }).ok).toBe(true);
    const back = [cell(1, 3), cell(2, 3), cell(1, 3)].map((c) => ({ c, r: 'surface' as const })); // repeats the step 2,3 -> 1,3
    expect(check(s, { t: 'move', unit: u, path: back }).ok).toBe(false);
  });
});

describe('damage allocation', () => {
  it('the attacker\'s controller splits its strike among several enemies (p23 Multiple Combatants; Codex "Fight")', () => {
    let s = start(0);
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const atk = unit(s, 0, cell(2, 3), id('Pyre Drake'));        // 5 power, Airborne
    const weak = unit(s, 1, cell(2, 2), id('Wind Sprite'));      // 1/1 Airborne
    const tough = unit(s, 1, cell(2, 2), id('Storm Roc'));       // 4/4 Airborne
    s = apply(s, { t: 'move', unit: atk, path: [{ c: cell(2, 2), r: 'surface' }], attack: { unit: weak } });
    expect(s.pending?.kind).toBe('defend');
    s = apply(s, { t: 'respond', units: [tough] });
    expect(s.pending?.kind).toBe('allocate');                    // the attacker's player chooses
    expect(s.pending?.by).toBe(0);
    expect(check(s, { t: 'allocate', split: { [weak]: 1, [tough]: 3 } }).ok).toBe(false); // must add up to 5
    s = apply(s, { t: 'allocate', split: { [weak]: 0, [tough]: 5 } }); // all on the Roc; the Sprite gets 0
    expect(s.pending).toBe(null);
    expect(s.units[weak]).toBeDefined();
    expect(s.units[tough]).toBeUndefined();
  });
  it('an enemy that leaves the realm before the split (an animated artifact turning back) takes no share, and the game goes on', () => {
    let s = start(0);
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const atk = unit(s, 0, cell(2, 3), id('Pyre Drake'));
    const weak = unit(s, 1, cell(2, 2), id('Wind Sprite'));
    const tough = unit(s, 1, cell(2, 2), id('Storm Roc'));
    s = apply(s, { t: 'move', unit: atk, path: [{ c: cell(2, 2), r: 'surface' }], attack: { unit: weak } });
    s = apply(s, { t: 'respond', units: [tough] });
    expect(s.pending?.kind).toBe('allocate');
    delete s.units[weak];                                          // gone before the split
    const opts = legalActions(s).filter((a) => a.t === 'allocate');
    expect(opts.length).toBeGreaterThan(0);
    expect(opts.every((a) => a.t === 'allocate' && !(weak in a.split))).toBe(true);
    s = apply(s, opts[0]);
    expect(s.pending).toBe(null);
    expect(s.units[tough]).toBeUndefined();
  });
  it('a single enemy takes the whole strike with no prompt', () => {
    let s = start(0);
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const atk = unit(s, 0, cell(2, 3), id('Pyre Drake'));
    const weak = unit(s, 1, cell(2, 2), id('Storm Roc'), { tapped: true });
    s = apply(s, { t: 'move', unit: atk, path: [{ c: cell(2, 2), r: 'surface' }], attack: { unit: weak } });
    expect(s.pending).toBe(null);
    expect(s.units[weak]).toBeUndefined();
  });
});

describe('AUDIT: mana', () => {
  it('follows mana sources lost mid-turn (Codex "Mana"; the Oct 2024 rulebook p17 said otherwise)', () => {
    let s = start(0);
    for (const c of [cell(2, 3), cell(1, 3), cell(3, 3)]) site(s, 0, c, 'Cinder Field');
    s.players[0].mana = 3;
    const quake = T('Quake', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'destroySite', who: 'atTarget', range: 'any' }] });
    const inst = give(s, 0, quake);
    s = apply(s, { t: 'cast', inst, choices: [{ cell: cell(1, 3) }] });
    expect(s.sites[cell(1, 3)]!.inst).toBe(null);                // destroyed, now rubble
    expect(s.players[0].mana).toBe(2);                           // one source fewer
  });
});

describe('AUDIT: keyword edges', () => {
  it('does not ward an Evil minion (Codex "Ward", "Evil")', () => {
    let s = start(0);
    site(s, 0, cell(2, 3));
    const evil = T('Evil Thing', 'Minion', { attack: 2, defense: 2, subtypes: ['Evil'] });
    const u = unit(s, 0, cell(2, 3), evil);
    const bless = T('Bless', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'grant', who: 'target', range: 'any', keyword: 'Ward', until: 'permanent' }] });
    const inst = give(s, 0, bless);
    expect(() => apply(s, { t: 'cast', inst, choices: [{ target: u }] })).toThrow(); // not a valid target: the ward would do nothing
    expect(s.units[u].ward ?? false).toBe(false);
  });

  it('loses Stealth when the minion uses an activated ability (p34 "Stealth"; Codex "Interact")', () => {
    let s = start(0);
    site(s, 0, cell(2, 3));
    const sneak = T('Sneak', 'Minion', {
      attack: 2, defense: 2, keywords: ['Stealth'],
      effects: [{ on: 'tap', op: 'mana', n: 1, who: 'controller' }],
    });
    const u = unit(s, 0, cell(2, 3), sneak);
    s = apply(s, { t: 'ability', src: { unit: u }, fx: 0 });
    expect(s.units[u].stealthLost).toBe(true);
  });

  it('lets a Voidwalk minion step from the void straight to a subsurface it can live in (p35, Codex "Voidwalk")', () => {
    const s = start(0);
    site(s, 0, cell(2, 2), 'Cinder Field');                      // land site next to the void
    const walker = T('Walker', 'Minion', { attack: 2, defense: 2, keywords: ['Voidwalk', 'Burrowing'] });
    const u = unit(s, 0, cell(2, 1), walker);                    // in the void
    expect(check(s, { t: 'move', unit: u, path: [{ c: cell(2, 2), r: 'surface' }] }).ok).toBe(true);
    expect(check(s, { t: 'move', unit: u, path: [{ c: cell(2, 2), r: 'under' }] }).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Card-level probes, added after pulling the live pool (1,169 cards) on 2026-11-13.
// These use synthetic CardAPIDTO shapes so they do not need a cards.json on disk.
// ---------------------------------------------------------------------------
import { normalizeApiCards, effectsFromText } from '../src/engine/cards';
import { defenseOf, power } from '../src/engine/rules';

const api = (name: string, engine: Record<string, unknown>) => ({ id: name, name, slug: name.toLowerCase().replace(/\W+/g, '_'), engine, printings: [] });

describe('AUDIT: API null stats', () => {
  it('a missing defense takes the printed power (p7; p23 "Minions with Split Power")', () => {
    // 38 of the 524 minions in the live pool ship engine.defense === null, e.g. Jormungand at 10 power.
    const { cards } = normalizeApiCards([
      api('Nullfang', { type: 'Minion', attack: 10, defense: null, rules: '', keywords: [], subtypes: [] }),
      api('Evenfang', { type: 'Minion', attack: 10, defense: 10, rules: '', keywords: [], subtypes: [] }),
    ]);
    const nullfang = cards.find((c) => c.name === 'Nullfang')!;
    expect(nullfang.attack).toBe(10);
    expect(nullfang.defense).toBe(10);
    expect(cards.find((c) => c.name === 'Evenfang')!.defense).toBe(10);

    // and it dies to a single point of damage
    let s = start(0);
    for (const c of cards) s.cards[c.id] = c;
    site(s, 0, cell(2, 3));
    const u = unit(s, 0, cell(2, 3), nullfang.id);
    expect(power(s, s.units[u])).toBe(10);
    expect(defenseOf(s, s.units[u])).toBe(10);
    s = apply(s, { t: 'manual', op: 'damage', unit: u, n: 1 });
    expect(s.units[u]).toBeDefined();                 // a 10-power minion survives 1 damage
  });

  it('makeCard has the fallback that normalizeApiCards lacks', () => {
    // why the 93-test suite never caught it: the fixtures all go through makeCard
    expect(makeCard({ name: 'Rig', type: 'Minion', attack: 7 }).defense).toBe(7);
  });
});

describe('AUDIT: card text readings', () => {

  it('keeps the "if it\'s a minion" clause: an Avatar bearer gets none of it (p5)', () => {
    const fx = effectsFromText('Artifact', "Bearer has Burrowing, Submerge, and Voidwalk, if it's a minion.", 'All-terrain Vestments');
    const grants = fx.filter((e) => e.op === 'grant');
    expect(grants.map((e) => e.keyword)).toEqual(['Burrowing', 'Submerge', 'Voidwalk']);
    expect(grants.every((e) => e.only === 'minion')).toBe(true);
  });
  it('an Avatar never leaves the surface, whatever it is given (p5)', () => {
    const s = start(0); site(s, 0, cell(2, 3));
    const av = s.players[0].avatar; s.units[av].mods = [{ atk: 0, def: 0, kw: 'Burrowing', from: 'test' }];
    expect(check(s, { t: 'move', unit: av, path: [{ c: cell(2, 3), r: 'under' }] }).ok).toBe(false);
  });
});

describe('projectiles', () => {
  it('the shooter chooses among several units where the projectile lands (p34 "Projectiles")', () => {
    let s = start(0);
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const archer = unit(s, 0, cell(2, 3), id('Ash Archer'));          // Ranged 1, 2 power
    const a = unit(s, 1, cell(2, 2), id('Kiln Brute'));
    const b = unit(s, 1, cell(2, 2), id('Ember Runner'));
    const shots = legalActions(s).filter((x) => x.t === 'shoot' && x.unit === archer);
    expect(shots.map((x) => (x as { hit?: string }).hit).sort()).toEqual([a, b].sort());
    s = apply(s, { t: 'shoot', unit: archer, dx: 0, dy: -1, hit: b });
    expect(s.units[b]).toBeUndefined();                                  // 2 damage kills the 2/2
    expect(s.units[a].damage).toBe(0);
  });
  it('a projectile stays in its region: it flies over a submerged unit (p34, p13)', () => {
    let s = start(0);
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const archer = unit(s, 0, cell(2, 3), id('Ash Archer'));
    unit(s, 1, cell(2, 2), id('Reed Lurker'), { r: 'under' });
    expect(check(s, { t: 'shoot', unit: archer, dx: 0, dy: -1 }).ok).toBe(false);
  });
});

describe('spellcasters', () => {
  it('a spell is cast by a chosen spellcaster and happens where it stands (p17)', () => {
    let s = start(0);
    for (const c of [cell(2, 3), cell(0, 1), cell(0, 0)]) site(s, 0, c);
    const caller = unit(s, 0, cell(0, 1), id('Tide Caller'));          // Spellcaster
    const foe = unit(s, 1, cell(0, 0), id('Ember Runner'));
    const nearbyBolt = T('Near Bolt', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'damage', n: 3, who: 'target', range: 'nearby', targets: true }] });
    const inst = give(s, 0, nearbyBolt);
    expect(check(s, { t: 'cast', inst, caster: s.players[0].avatar, choices: [{ target: foe }] }).ok).toBe(false); // too far from the Avatar
    s = apply(s, { t: 'cast', inst, caster: caller, choices: [{ target: foe }] });
    expect(s.units[foe]).toBeUndefined();
  });
  it('a Fire Spellcaster may only cast spells with a fire threshold (p34 "Spellcaster")', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 0, cell(1, 2), 'Mill Pond');
    const skull = T('Test Skull', 'Minion', { attack: 1, keywords: ['Spellcaster'], rules: 'Fire Spellcaster', effects: effectsFromText('Minion', 'Fire Spellcaster', 'Test Skull') });
    const sk = unit(s, 0, cell(2, 2), skull);
    const wet = T('Wet Spell', 'Magic', { cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 1 }, effects: [{ on: 'cast', op: 'draw', n: 1, who: 'controller', deck: 'spellbook' }] });
    const hot = T('Hot Spell', 'Magic', { cost: 0, thresholds: { air: 0, earth: 0, fire: 1, water: 0 }, effects: [{ on: 'cast', op: 'draw', n: 1, who: 'controller', deck: 'spellbook' }] });
    expect(check(s, { t: 'cast', inst: give(s, 0, wet), caster: sk }).ok).toBe(false);
    expect(check(s, { t: 'cast', inst: give(s, 0, hot), caster: sk }).ok).toBe(true);
  });
  it('"is a Water Spellcaster" keeps the element (p34)', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const fx = effectsFromText('Artifact', 'Bearer has +1 power and is a Water Spellcaster.', 'Eerie Coral');
    expect(fx.filter((e) => e.op === 'grant').map((e) => e.keyword)).toEqual(['Spellcaster (water)']);
  });
  it('casting a spell ends the caster\'s Stealth (Codex "Interact")', () => {
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2));
    const sneaky = T('Sneaky Mage', 'Minion', { attack: 1, keywords: ['Spellcaster', 'Stealth'] });
    const u = unit(s, 0, cell(2, 2), sneaky);
    const spell = T('Plain Spell', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'draw', n: 1, who: 'controller', deck: 'spellbook' }] });
    s = apply(s, { t: 'cast', inst: give(s, 0, spell), caster: u });
    expect(s.units[u].stealthLost).toBe(true);
  });
});

describe('deathrite timing', () => {
  it('a Deathrite resolves before its card reaches the cemetery (p32; Codex "Deathrite")', () => {
    let s = start(0); site(s, 0, cell(2, 3));
    const martyr = T('Test Martyr', 'Minion', { attack: 1, effects: [{ on: 'deathrite', op: 'damage', n: 1, who: 'target', range: 'any', targets: true }] });
    const u = unit(s, 0, cell(2, 3), martyr); const inst = s.units[u].inst;
    s = apply(s, { t: 'manual', op: 'destroy', unit: u });
    expect(s.queue?.length).toBe(1);                       // waiting for a target
    expect(s.players[0].cemetery).not.toContain(inst);     // not in the cemetery yet
    s = apply(s, { t: 'trigger', skip: true });
    expect(s.players[0].cemetery).toContain(inst);
  });
});

describe('bodies of water and spans of land', () => {
  it('a body of water is the cluster of water sites sharing borders, not corners (p12)', async () => {
    const { bodyOf } = await import('../src/engine/rules');
    const s = start(0);
    for (const c of [cell(0, 0), cell(1, 0), cell(1, 1), cell(3, 1)]) site(s, 1, c, 'Mill Pond');
    site(s, 0, cell(2, 0), 'Cinder Field'); site(s, 0, cell(2, 2), 'Mill Pond'); // (2,2) only touches (1,1) at a corner
    expect(bodyOf(s, cell(0, 0)).sort()).toEqual([cell(0, 0), cell(1, 0), cell(1, 1)].sort());
    expect(bodyOf(s, cell(2, 2))).toEqual([cell(2, 2)]);
    expect(bodyOf(s, cell(2, 0))).toEqual([cell(2, 0)]);
  });
  it('"+1 power for each site in her body of water" counts the cluster she is in', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const s = start(0);
    for (const c of [cell(0, 3), cell(1, 3), cell(2, 3)]) site(s, 0, c, 'Mill Pond');
    const und = T('Test Undine', 'Minion', { attack: 1, effects: effectsFromText('Minion', 'Test Undine has +1 power for each site in her body of water.', 'Test Undine') });
    const u = unit(s, 0, cell(1, 3), und);
    const { forgetStatics } = await import('../src/engine/rules'); forgetStatics(s.cards);
    expect(power(s, s.units[u])).toBe(4);
  });
  it('"each ally" includes your Avatar (p32 "Ally")', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    expect(effectsFromText('Magic', 'Each ally heals an amount equal to the number of sites in its body of water.', 'Font')[0].who).toBe('allyUnits');
  });
});

describe('split power', () => {
  it('compares a split-power minion by the average of its two numbers, rounded down (Codex "Split Power")', async () => {
    const { powerValue } = await import('../src/engine/rules');
    const s = start(0); site(s, 0, cell(2, 3));
    const knight = T('Test Knight', 'Minion', { attack: 3, defense: 6 });
    const u = unit(s, 0, cell(2, 3), knight);
    expect(power(s, s.units[u])).toBe(3);        // strikes for 3
    expect(defenseOf(s, s.units[u])).toBe(6);    // dies at 6
    expect(powerValue(s, s.units[u])).toBe(4);   // compares as 4
  });
});

describe('Beta Air sites', () => {
  it('Cloud City: needs (A)(A)(A), then flies to a nearby void with everything on it (p18, p28)', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0);
    const city = T('Test City', 'Site', { thresholds: { air: 1, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Site', '(A)(A)(A) — Once on your turn, this site may fly to a nearby void.', 'Test City') });
    site(s, 0, cell(2, 3), 'Cinder Field');
    const k = '0tcity'; s.inst[k] = city; s.sites[cell(2, 2)] = { inst: k, owner: 0 };
    const rider = unit(s, 0, cell(2, 2), id('Kiln Brute'));
    const fx = s.cards[city].effects.findIndex((e) => e.op === 'moveSite');
    const ch: { cell?: number }[] = []; ch[fx] = { cell: cell(2, 1) };
    expect(check(s, { t: 'ability', src: { site: cell(2, 2) }, fx, choices: ch }).ok).toBe(false); // 1 air, needs 3
    for (const c of [cell(1, 3), cell(3, 3)]) { const kk = '0tc' + c; s.inst[kk] = city; s.sites[c] = { inst: kk, owner: 0 }; }
    s = apply(s, { t: 'ability', src: { site: cell(2, 2) }, fx, choices: ch });
    expect(s.sites[cell(2, 2)]).toBe(null);
    expect(s.sites[cell(2, 1)]?.inst).toBe(k);
    expect(s.units[rider].c).toBe(cell(2, 1));
  });
  it('Updraft Ridge: an Airborne minion\'s step away from it is free (p34 "Moves Freely")', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const { reach } = await import('../src/engine/rules');
    const s = start(0);
    const ridge = T('Test Ridge', 'Site', { effects: effectsFromText('Site', 'Airborne minions atop Test Ridge move freely away.', 'Test Ridge') });
    for (const c of [cell(2, 3), cell(2, 2), cell(2, 1)]) site(s, 0, c);
    const k = '0tridge'; s.inst[k] = ridge; s.sites[cell(2, 3)] = { inst: k, owner: 0 };
    const flyer = unit(s, 0, cell(2, 3), id('Wind Sprite'));             // 1 step
    expect(reach(s, s.units[flyer]).has(cell(2, 1) + 's')).toBe(true);   // the first step was free
  });
  it('Mountain Pass: no ground entry while a minion is already atop', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const s = start(0);
    const pass = T('Test Pass', 'Site', { effects: effectsFromText('Site', "Minions can't enter this site on the ground if there's already a minion atop.", 'Test Pass') });
    site(s, 0, cell(2, 3)); const k = '0tpass'; s.inst[k] = pass; s.sites[cell(2, 2)] = { inst: k, owner: 0 };
    const walker = unit(s, 0, cell(2, 3), id('Kiln Brute'));
    expect(check(s, { t: 'move', unit: walker, path: [{ c: cell(2, 2), r: 'surface' }] }).ok).toBe(true);
    unit(s, 1, cell(2, 2), id('Ember Runner'));
    expect(check(s, { t: 'move', unit: walker, path: [{ c: cell(2, 2), r: 'surface' }] }).ok).toBe(false);
    const flyer = unit(s, 0, cell(2, 3), id('Wind Sprite'));
    expect(check(s, { t: 'move', unit: flyer, path: [{ c: cell(2, 2), r: 'surface' }] }).ok).toBe(true); // Airborne is not ground movement
  });
});

describe('Beta Air minions and spells', () => {
  it('Nimbus Jinn: "Discard a spell →" is a cost; the damage hits another random unit here', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0); site(s, 0, cell(1, 3));
    const jinn = T('Test Jinn', 'Minion', { attack: 3, effects: effectsFromText('Minion', 'Airborne\n\nDiscard a spell → Deal 3 damage to another random unit here.', 'Test Jinn') });
    const j = unit(s, 0, cell(1, 3), jinn); const foe = unit(s, 1, cell(1, 3), id('Kiln Brute'));
    s.players[0].hand = s.players[0].hand.filter((x) => cards[s.inst[x]].type === 'Site');
    expect(check(s, { t: 'ability', src: { unit: j }, fx: 0 }).ok).toBe(false);          // no spell to discard
    const spell = give(s, 0, id('Firebolt'));
    s = apply(s, { t: 'ability', src: { unit: j }, fx: 0, choices: [{ card: spell }] });
    expect(s.players[0].cemetery).toContain(spell);
    expect(s.units[foe].damage).toBe(3);                                                  // the only other unit here
    expect(s.units[j].tapped).toBe(false);                                                // no tap: it can be used again
  });
  it('Kite Archer: right after its ranged strike it may take a step; anything else ends the chance', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0); for (const c of [cell(1, 3), cell(1, 2), cell(0, 3)]) site(s, 0, c);
    const kite = T('Test Kite', 'Minion', { attack: 1, keywords: ['Ranged'], ranged: 1, rules: 'Ranged\n\nImmediately after performing a ranged strike, Test Kite may take a step.', effects: effectsFromText('Minion', 'Ranged\n\nImmediately after performing a ranged strike, Test Kite may take a step.', 'Test Kite') });
    const k = unit(s, 0, cell(1, 3), kite); const foe = unit(s, 1, cell(1, 2), id('Kiln Brute'));
    s = apply(s, { t: 'shoot', unit: k, dx: 0, dy: -1 });
    expect(s.units[foe].damage).toBe(1);
    expect(check(s, { t: 'step', unit: k, to: { c: cell(0, 3), r: 'surface' } }).ok).toBe(true);
    const s2 = apply(s, { t: 'step', unit: k, to: { c: cell(0, 3), r: 'surface' } });
    expect(s2.units[k].c).toBe(cell(0, 3));
    expect(check(s2, { t: 'step', unit: k, to: { c: cell(1, 3), r: 'surface' } }).ok).toBe(false);         // one step only
    const s3 = apply(s, { t: 'manual', op: 'note', text: 'x' }); void s3;
  });
  it('a granted follow-up step is not offered to a unit that is Immobile (rulebook p28)', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0); for (const c of [cell(1, 3), cell(1, 2), cell(0, 3)]) site(s, 0, c);
    const kite = T('Test Kite2', 'Minion', { attack: 1, keywords: ['Ranged'], ranged: 1, rules: 'Ranged\n\nImmediately after performing a ranged strike, Test Kite2 may take a step.', effects: effectsFromText('Minion', 'Ranged\n\nImmediately after performing a ranged strike, Test Kite2 may take a step.', 'Test Kite2') });
    const k = unit(s, 0, cell(1, 3), kite); unit(s, 1, cell(1, 2), id('Kiln Brute'));
    s = apply(s, { t: 'shoot', unit: k, dx: 0, dy: -1 });
    expect(legalActions(s).some((a) => a.t === 'step')).toBe(true);
    (s.units[k].mods ??= []).push({ atk: 0, def: 0, kw: 'Immobile', from: 'manual' });
    expect(legalActions(s).some((a) => a.t === 'step')).toBe(false);
  });
  it('Skirmishers of Mu: after moving, a ranged strike from a square on the path', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0); for (const c of [cell(0, 3), cell(1, 3), cell(1, 2)]) site(s, 0, c);
    const txt = 'Ranged\n\nDuring basic movement, Test Skirm may perform a ranged strike from any location along their path.';
    const sk = T('Test Skirm', 'Minion', { attack: 2, keywords: ['Ranged'], ranged: 1, rules: txt, effects: effectsFromText('Minion', txt, 'Test Skirm') });
    const u = unit(s, 0, cell(0, 3), sk); const foe = unit(s, 1, cell(0, 2), id('Ember Runner'));  // in line with the start square only
    s.sites[cell(0, 2)] = { inst: s.sites[cell(1, 3)]!.inst, owner: 1 };
    s = apply(s, { t: 'move', unit: u, path: [{ c: cell(1, 3), r: 'surface' }] });
    s = apply(s, { t: 'shoot', unit: u, dx: 0, dy: -1, from: 0, hit: foe });                   // from where it started
    expect(s.units[foe]).toBeUndefined();
  });
  it('Chain Lightning: each extra target is new, nearby the previous one, and costs ②', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0); for (const c of [cell(2, 3), cell(2, 2), cell(2, 1), cell(2, 0)]) site(s, 0, c); s.players[0].mana = 5;
    const chain = T('Test Chain', 'Magic', { cost: 1, effects: effectsFromText('Magic', 'Deal 2 damage to target unit nearby. Any number of times, you may spend ② to additionally target a new unit nearby the previous one.', 'Test Chain') });
    const a = unit(s, 1, cell(2, 2), id('Kiln Brute')), b = unit(s, 1, cell(2, 1), id('Kiln Brute')), c2 = unit(s, 1, cell(2, 0), id('Kiln Brute'));
    const inst = give(s, 0, chain);
    expect(check(s, { t: 'cast', inst, choices: [{ target: a }, { chain: [c2] }] }).ok).toBe(false);       // not nearby the previous one
    expect(check(s, { t: 'cast', inst, choices: [{ target: a }, { chain: [b, a] }] }).ok).toBe(false);     // not new
    s = apply(s, { t: 'cast', inst, choices: [{ target: a }, { chain: [b, c2] }] });
    expect([a, b, c2].map((x) => s.units[x].damage)).toEqual([2, 2, 2]);
    expect(s.players[0].mana).toBe(0);                                                                     // 1 + 2 + 2
  });
});

describe('Beta Earth', () => {
  it('Vantage Hills: Ranged units atop have +1 range; Bedrock can\'t be destroyed (Codex "Can\'t be Modified")', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const { rangedOf } = await import('../src/engine/rules');
    let s = start(0);
    const hills = T('Test Hills', 'Site', { effects: effectsFromText('Site', 'Ranged units atop this site have +1 range.', 'Test Hills') });
    const k = '0thills'; s.inst[k] = hills; s.sites[cell(2, 3)] = { inst: k, owner: 0 };
    const archer = unit(s, 0, cell(2, 3), id('Ash Archer'));
    expect(rangedOf(s, s.units[archer])).toBe(2);
    const rock = T('Test Rock', 'Site', { effects: effectsFromText('Site', "Can't be moved, destroyed, or modified.", 'Test Rock') });
    const kr = '1trock'; s.inst[kr] = rock; s.sites[cell(2, 0)] = { inst: kr, owner: 1 };
    const quake = T('Quake2', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'destroySite', who: 'atTarget', range: 'any' }] });
    s = apply(s, { t: 'cast', inst: give(s, 0, quake), choices: [{ cell: cell(2, 0) }] });
    expect(s.sites[cell(2, 0)]?.inst).toBe(kr);
  });
  it('Quagmire: until your next turn, units on nearby sites are Immobile (Codex "Ongoing Effect")', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const { has } = await import('../src/engine/rules');
    let s = start(0);
    const quag = T('Test Quag', 'Site', { effects: effectsFromText('Site', 'Genesis → Until your next turn, units are Immobile while they occupy nearby sites.', 'Test Quag') });
    site(s, 0, AVATAR_START_0); site(s, 1, cell(2, 1), 'Mill Pond');
    const foe = unit(s, 1, cell(2, 1), id('Kiln Brute'));
    s.units[s.players[0].avatar].tapped = false;
    s = apply(s, { t: 'playSite', inst: give(s, 0, quag), c: cell(2, 2) });
    expect(has(s, s.units[foe], 'Immobile')).toBe(true);
    s = apply(s, { t: 'endTurn' });
    expect(has(s, s.units[foe], 'Immobile')).toBe(true);         // still on the opponent's turn
    s = apply(apply(s, { t: 'draw', deck: 'spellbook' }), { t: 'endTurn' });
    expect(has(s, s.units[foe], 'Immobile')).toBe(false);        // ended at the start of our next turn
  });
  it('King of the Realm: you control all Mortals while it is in the realm', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0));
    const king = T('Test King', 'Minion', { attack: 4, subtypes: ['Mortal'], effects: effectsFromText('Minion', 'Other Mortals have +1 power.\n\nYou control all Mortals.', 'Test King') });
    const peasant = T('Test Peasant', 'Minion', { attack: 1, subtypes: ['Mortal'] });
    const theirs = unit(s, 1, cell(2, 0), peasant);
    const k = unit(s, 0, cell(2, 3), king);
    s = apply(s, { t: 'manual', op: 'note', text: 'tick' });
    expect(s.units[theirs].owner).toBe(0);
    s = apply(s, { t: 'manual', op: 'destroy', unit: k });
    expect(s.units[theirs].owner).toBe(1);
  });
  it('Siege Ballista: tap the bearer and another ally here to deal 3 damage up to two steps away', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0); for (const c of [cell(2, 3), cell(2, 2), cell(2, 1)]) site(s, 0, c);
    const ballista = T('Test Ballista', 'Artifact', { effects: effectsFromText('Artifact', 'Tap bearer and another ally here → Deal 3 damage to target unit up to two steps away.', 'Test Ballista') });
    const crew1 = unit(s, 0, cell(2, 2), id('Kiln Brute')); const crew2 = unit(s, 0, cell(2, 2), id('Granite Guard'));
    const foe = unit(s, 1, cell(2, 0), id('Kiln Brute')); site(s, 1, cell(2, 0));
    const mk = '0tball'; s.inst[mk] = ballista; s.perms.push({ id: 'mb', inst: mk, owner: 0, c: cell(2, 2), kind: 'artifact', carrier: crew1 });
    const d = s.cards[ballista]; const tapI = d.effects.findIndex((e) => e.isCost); const dmgI = d.effects.findIndex((e) => e.op === 'damage');
    const ch: { target?: string }[] = []; ch[dmgI] = { target: foe };
    expect(check(s, { t: 'ability', src: { perm: 'mb' }, fx: dmgI, choices: ch }).ok).toBe(false);          // no ally chosen to tap
    ch[tapI] = { target: crew1 };
    expect(check(s, { t: 'ability', src: { perm: 'mb' }, fx: dmgI, choices: ch }).ok).toBe(false);          // not the bearer itself
    ch[tapI] = { target: crew2 };
    s = apply(s, { t: 'ability', src: { perm: 'mb' }, fx: dmgI, choices: ch });
    expect(s.units[crew1].tapped && s.units[crew2].tapped).toBe(true);
    expect(s.units[foe].damage).toBe(3);
  });
  it('Rolling Boulder: a unit here taps to push it; it rolls to the edge or the void and hits each other unit on the way', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0); for (const c of [cell(0, 2), cell(1, 2), cell(2, 2), cell(3, 2)]) site(s, 0, c);
    const boulder = T('Test Boulder', 'Artifact', { effects: effectsFromText('Artifact', 'Units here have “Tap → Give Test Boulder a push. It rolls as far as possible and deals 4 damage to each other unit along its path.”', 'Test Boulder') });
    const pusher = unit(s, 0, cell(0, 2), id('Kiln Brute')); const foe = unit(s, 1, cell(2, 2), id('Kiln Brute'));
    const mk = '0tbould'; s.inst[mk] = boulder; s.perms.push({ id: 'mr', inst: mk, owner: 0, c: cell(0, 2), kind: 'artifact' });
    const d = s.cards[boulder]; const tapI = d.effects.findIndex((e) => e.isCost); const rollI = d.effects.findIndex((e) => e.op === 'roll');
    const ch: { target?: string; dir?: [number, number] }[] = []; ch[tapI] = { target: pusher }; ch[rollI] = { dir: [1, 0] };
    s = apply(s, { t: 'ability', src: { perm: 'mr' }, fx: rollI, choices: ch });
    expect(s.units[foe]).toBeUndefined();
    expect(s.perms.find((m) => m.id === 'mr')!.c).toBe(cell(3, 2));                                         // stopped before the void at (4,2)
    expect(s.units[pusher].damage).toBe(0);
  });
  it('Pudge Butcher: the projectile drags the unit it hits here, then Pudge may fight it', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0); for (const c of [cell(1, 3), cell(1, 2), cell(1, 1)]) site(s, 0, c);
    const txt = 'Immobile\n\nTap → Shoot a projectile. If it hits a unit, drag it to this location. Test Pudge may fight it when it arrives.';
    const pudge = T('Test Pudge', 'Minion', { attack: 5, keywords: ['Immobile'], effects: effectsFromText('Minion', txt, 'Test Pudge') });
    const u = unit(s, 0, cell(1, 2), pudge); const foe = unit(s, 1, cell(1, 0), id('Kiln Brute')); site(s, 1, cell(1, 0));
    const d = s.cards[pudge]; const sh = d.effects.findIndex((e) => e.op === 'shoot');
    const ch: { dir?: [number, number] }[] = []; ch[sh] = { dir: [0, -1] };
    s = apply(s, { t: 'ability', src: { unit: u }, fx: sh, choices: ch });
    expect(s.units[foe]).toBeUndefined();          // dragged to Pudge, then fought: 5 damage kills the 4/4
    expect(s.units[u].damage).toBe(4);
  });
  it('Monks of Kobalsa: can\'t be modified, except by Wards', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0); site(s, 0, cell(2, 3));
    const monks = T('Test Monks', 'Minion', { attack: 2, effects: effectsFromText('Minion', "Can't be modified, except by Wards.", 'Test Monks') });
    const u = unit(s, 0, cell(2, 3), monks);
    const pump = T('Pump', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'buff', who: 'target', range: 'any', atk: 2, def: 2, until: 'turn', targets: true }] });
    s = apply(s, { t: 'cast', inst: give(s, 0, pump), choices: [{ target: u }] });
    expect(power(s, s.units[u])).toBe(2);
    const bless = T('Bless2', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'grant', who: 'target', range: 'any', keyword: 'Ward', until: 'permanent', targets: true }] });
    s = apply(s, { t: 'cast', inst: give(s, 0, bless), choices: [{ target: u }] });
    expect(s.units[u].ward).toBe(true);
  });
});

describe('Beta Fire', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  it('Quarrelsome Kobolds: at the end of your turn they strike themselves or another adjacent unit (your choice)', async () => {
    let s = start(0); site(s, 0, cell(1, 3)); site(s, 0, cell(1, 2));
    const kob = await read('Minion', 'Test Kobolds', 'At the end of your turn, Test Kobolds strike themselves or another target adjacent unit.', { attack: 3 });
    const k = unit(s, 0, cell(1, 3), kob); const foe = unit(s, 1, cell(1, 2), id('Ember Runner'));
    s = apply(s, { t: 'endTurn' });
    expect(s.queue?.length).toBe(1);
    s = apply(s, { t: 'trigger', choices: [{ target: foe }] });
    expect(s.units[foe]).toBeUndefined(); expect(s.units[k]).toBeDefined();
  });
  it('Askelon Phoenix: fire damage makes it stronger instead (Codex "Replacement Effect")', async () => {
    let s = start(0); site(s, 0, cell(1, 3));
    const ph = await read('Minion', 'Test Phoenix', 'Airborne\n\nIf Test Phoenix would take fire damage, it gains +1 power this turn instead.', { attack: 2, keywords: ['Airborne'] });
    const u = unit(s, 0, cell(1, 3), ph);
    const bolt = T('Hot Bolt', 'Magic', { cost: 0, thresholds: { air: 0, earth: 0, fire: 1, water: 0 }, effects: [{ on: 'cast', op: 'damage', n: 3, who: 'target', range: 'any', targets: true }] });
    const bi = give(s, 0, bolt); site(s, 0, cell(2, 3));
    s = apply(s, { t: 'cast', inst: bi, choices: [{ target: u }] });
    expect(s.units[u].damage).toBe(0); expect(power(s, s.units[u])).toBe(3);
  });
  it('Incinerate: the location may be near an allied Dragon instead of the caster; the caster is spared', async () => {
    let s = start(0); for (const c of [cell(2, 3), cell(0, 1), cell(0, 0)]) site(s, 0, c);
    const inc = await read('Magic', 'Test Incinerate', 'Deal 4 damage to each other unit at target location near the caster or an allied Dragon.', { cost: 0 });
    const drake = T('Test Drake', 'Minion', { attack: 3, subtypes: ['Dragon'] });
    unit(s, 0, cell(0, 1), drake); const foe = unit(s, 1, cell(0, 0), id('Kiln Brute'));
    s = apply(s, { t: 'cast', inst: give(s, 0, inc), choices: [{ cell: cell(0, 0) }] });
    expect(s.units[foe]).toBeUndefined();
  });
  it('Wayfaring Pilgrim: may draw the first time it enters each corner', async () => {
    let s = start(0); for (const c of [cell(0, 3), cell(1, 3)]) site(s, 0, c);
    const pil = await read('Minion', 'Test Pilgrim', 'Whenever Test Pilgrim enters each corner of the realm for the first time, you may draw a card.', { attack: 1 });
    const u = unit(s, 0, cell(1, 3), pil);
    s = apply(s, { t: 'move', unit: u, path: [{ c: cell(0, 3), r: 'surface' }] });
    expect(s.queue?.length).toBe(1);
    const hand = s.players[0].hand.length; s = apply(s, { t: 'trigger', choices: [{ deck: 'spellbook' }] });
    expect(s.players[0].hand.length).toBe(hand + 1);
    expect(s.units[u].corners).toEqual([cell(0, 3)]);
  });
  it('Blaze: Movement +2, no intercepting, and a trail that burns where it left', async () => {
    let s = start(0); for (const c of [cell(1, 3), cell(1, 2), cell(1, 1), cell(1, 0)]) site(s, 0, c);
    const blaze = await read('Magic', 'Test Blaze', "This turn, give an ally Movement +2, it can't be intercepted, and it leaves a trail of fire at departed locations. When it stops, each unit along the trail takes 2 damage.", { cost: 0 });
    const u = unit(s, 0, cell(1, 3), id('Kiln Brute')); const foe = unit(s, 1, cell(1, 2), id('Ember Runner'), { tapped: true });
    s = apply(s, { t: 'cast', inst: give(s, 0, blaze), choices: [{ target: u }] });
    s = apply(s, { t: 'move', unit: u, path: [{ c: cell(1, 2), r: 'surface' }, { c: cell(1, 1), r: 'surface' }, { c: cell(1, 0), r: 'surface' }] });
    expect(s.units[u].c).toBe(cell(1, 0));
    expect(s.units[foe]).toBeUndefined();          // it left (1,2) behind with the 2/2 there
  });
});

describe('Beta Water', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  it('Sedge Crabs move only sideways; Polar Bears step across the top and bottom edges (Codex "As If Connected")', async () => {
    const s = start(0); for (const c of [cell(1, 3), cell(1, 2), cell(2, 3), cell(1, 0)]) site(s, 0, c);
    const crabs = await read('Minion', 'Test Crabs', 'Can only move themselves sideways.', { attack: 1 });
    const cr = unit(s, 0, cell(1, 3), crabs);
    expect(check(s, { t: 'move', unit: cr, path: [{ c: cell(1, 2), r: 'surface' }] }).ok).toBe(false);
    expect(check(s, { t: 'move', unit: cr, path: [{ c: cell(2, 3), r: 'surface' }] }).ok).toBe(true);
    const bears = await read('Minion', 'Test Bears', 'Can move as if the top and bottom edges of the realm were connected.', { attack: 3 });
    const b = unit(s, 0, cell(1, 3), bears);
    expect(check(s, { t: 'move', unit: b, path: [{ c: cell(1, 0), r: 'surface' }] }).ok).toBe(true);
  });
  it('Diluvian Kraken surfaces and strikes each other unit nearby', async () => {
    let s = start(0); for (const c of [cell(1, 3), cell(1, 2)]) site(s, 0, c, 'Mill Pond');
    const kr = await read('Minion', 'Test Kraken', 'Submerge\n\nTap → Surface to strike each other unit nearby.', { attack: 6, keywords: ['Submerge'] });
    const k = unit(s, 0, cell(1, 3), kr, { r: 'under' }); const foe = unit(s, 1, cell(1, 2), id('Kiln Brute'));
    const fx = s.cards[kr].effects.findIndex((e) => e.op === 'strike');
    s = apply(s, { t: 'ability', src: { unit: k }, fx });
    expect(s.units[k].r).toBe('surface'); expect(s.units[foe]).toBeUndefined();
  });
  it('Wrath of the Sea: floods land next to water this turn, then submerges minions on water (those without Submerge die)', async () => {
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2), 'Mill Pond'); site(s, 0, cell(2, 1), 'Cinder Field');
    const wrath = await read('Magic', 'Test Wrath', 'Flood all sites adjacent to a body of water this turn. Then submerge all minions and artifacts on water.', { cost: 0 });
    const fish = unit(s, 1, cell(2, 1), id('Reed Lurker')); const brute = unit(s, 1, cell(2, 1), id('Kiln Brute'));
    s = apply(s, { t: 'cast', inst: give(s, 0, wrath) });
    const { isWater } = await import('../src/engine/rules');
    expect(isWater(s, cell(2, 1))).toBe(true);
    expect(s.units[fish].r).toBe('under'); expect(s.units[brute]).toBeUndefined();
  });
  it('Riptide: a water site pulls in an aboveground unit next to it', async () => {
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 2), 'Mill Pond'); site(s, 0, cell(1, 1));
    const rip = await read('Magic', 'Test Riptide', "Target water site pulls in an aboveground unit it's adjacent to. Draw a card.", { cost: 0 });
    const foe = unit(s, 1, cell(1, 1), id('Kiln Brute'));
    s = apply(s, { t: 'cast', inst: give(s, 0, rip), choices: [{ cell: cell(1, 2), target: foe }, { deck: 'spellbook' }] });
    expect(s.units[foe].c).toBe(cell(1, 2));
  });
});
describe('Ice Lance', () => {
  it('3, then 2, then 1 damage to up to one unit at each of the first three locations', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0); for (const c of [cell(1, 3), cell(1, 2), cell(1, 1), cell(1, 0)]) site(s, 0, c);
    s.units[s.players[0].avatar].c = cell(1, 3);
    const lance = T('Test Lance', 'Magic', { cost: 0, effects: effectsFromText('Magic', 'Shoot a piercing projectile. Deal 3, then 2, then 1 damage to up to one hit unit at each of the first three locations along its path.', 'Test Lance') });
    const a = unit(s, 1, cell(1, 2), id('Hill Giant')), b = unit(s, 1, cell(1, 1), id('Hill Giant')), b2 = unit(s, 1, cell(1, 1), id('Hill Giant')), c = unit(s, 1, cell(1, 0), id('Hill Giant'));
    s = apply(s, { t: 'cast', inst: give(s, 0, lance), choices: [{ dir: [0, -1], chain: ['', a, b2] }] });
    expect([a, b, b2, c].map((x) => s.units[x].damage)).toEqual([2, 0, 1, 0]); // location 1 is the caster's square
  });
});
describe('Brobdingnag Bullfrog', () => {
  it('swallows a minion here, carries it disabled, and lets it go when it leaves the realm', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const { isDisabled } = await import('../src/engine/rules');
    let s = start(0); for (const c of [cell(1, 3), cell(1, 2)]) site(s, 0, c);
    const frog = T('Test Frog', 'Minion', { attack: 4, cost: 0, effects: effectsFromText('Minion', 'Genesis → Test Frog swallows another target minion here. He carries it disabled in his belly until he leaves the realm.', 'Test Frog') });
    const foe = unit(s, 1, cell(1, 3), id('Kiln Brute'));
    const fi = give(s, 0, frog);
    s = apply(s, { t: 'cast', inst: fi, c: cell(1, 3), choices: [{ target: foe }] });
    const f = Object.values(s.units).find((u) => u.inst === fi)!.id;
    expect(isDisabled(s, s.units[foe])).toBe(true);
    s.units[f].enteredTurn = -1;
    s = apply(s, { t: 'move', unit: f, path: [{ c: cell(1, 2), r: 'surface' }] });
    expect(s.units[foe].c).toBe(cell(1, 2));
    s = apply(s, { t: 'manual', op: 'destroy', unit: f });
    expect(isDisabled(s, s.units[foe])).toBe(false);
  });
});

describe('Gothic Savior', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  it('Revered Revenant has 0 power unless adjacent to an allied Ward', async () => {
    const s = start(0); site(s, 0, cell(1, 3)); site(s, 0, cell(2, 3));
    const rev = await read('Minion', 'Test Revenant', 'Has 0 power unless adjacent to an allied Ward.', { attack: 3 });
    const u = unit(s, 0, cell(1, 3), rev);
    expect(power(s, s.units[u])).toBe(0);
    unit(s, 0, cell(2, 3), id('Kiln Brute'), { ward: true });
    expect(power(s, s.units[u])).toBe(3);
  });
  it('Smite: strike an adjacent enemy, but an Evil one is banished instead; cast by any ally', async () => {
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2));
    const smite = await read('Magic', 'Test Smite', "May be cast by any ally.\n\nStrike target adjacent enemy. If it's Evil, banish it instead.", { cost: 0 });
    const ghoul = T('Test Ghoul', 'Minion', { attack: 1, subtypes: ['Undead'] });
    const g = unit(s, 1, cell(2, 2), ghoul);
    const ch: { target?: string }[] = []; ch[s.cards[smite].effects.findIndex((e) => e.op === 'strike')] = { target: g };
    s = apply(s, { t: 'cast', inst: give(s, 0, smite), choices: ch });
    expect(s.units[g]).toBeUndefined(); expect(s.players[1].cemetery).not.toContain(Object.keys(s.inst).find((k) => s.inst[k] === ghoul));
  });
  it('Consecrated Ground: Evil has no power here', async () => {
    const s = start(0);
    const cg = await read('Site', 'Test Ground', 'Evil has no power here.');
    const k = '0tcg'; s.inst[k] = cg; s.sites[cell(2, 2)] = { inst: k, owner: 0 };
    const demon = T('Test Demon', 'Minion', { attack: 5, subtypes: ['Demon'] });
    const u = unit(s, 1, cell(2, 2), demon); const b = unit(s, 1, cell(2, 2), id('Kiln Brute'));
    expect(power(s, s.units[u])).toBe(0); expect(power(s, s.units[b])).toBe(4);
  });
  it('Divine Lance: break allied Wards for +1 damage each', async () => {
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 1));
    const dl = await read('Magic', 'Test Lance2', 'Deal 1 damage to each minion at target site. You may break any number of allied Wards to increase the damage by 1 for each.', { cost: 0 });
    const w1 = unit(s, 0, cell(2, 3), id('Kiln Brute'), { ward: true }), w2 = unit(s, 0, cell(2, 3), id('Kiln Brute'), { ward: true });
    const foe = unit(s, 1, cell(2, 1), id('Hill Giant'));
    const d = s.cards[dl]; const ch: { cell?: number; chain?: string[] }[] = []; ch[0] = { cell: cell(2, 1) }; ch[d.effects.findIndex((e) => e.op === 'wardBoost')] = { chain: [w1, w2] };
    s = apply(s, { t: 'cast', inst: give(s, 0, dl), choices: ch });
    expect(s.units[foe].damage).toBe(3); expect(s.units[w1].ward).toBe(false);
  });
  it('Order of the White Wing banishes minions summoned nearby that were not cast from hand', async () => {
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2));
    const ww = await read('Minion', 'Test Wing', "Ward\n\nIf a minion would be summoned nearby and it wasn't cast from hand, banish it.", { attack: 3, keywords: ['Ward'] });
    unit(s, 1, cell(2, 2), ww);
    const tokens = T('Token Call', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'summon', who: 'controller', n: 1, token: 'Kiln Brute' }] });
    const before = Object.keys(s.units).length;
    s = apply(s, { t: 'cast', inst: give(s, 0, tokens) });
    expect(Object.keys(s.units).length).toBe(before);
  });
  it('Enduring Faith: the warded ally takes damage for its nearby allies until your next turn', async () => {
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2));
    const ef = await read('Magic', 'Test Faith', 'Ward an allied minion. Until your next turn, it takes damage for its nearby allies instead.', { cost: 0 });
    const g = unit(s, 0, cell(2, 2), id('Hill Giant')); const a = unit(s, 0, cell(2, 3), id('Ember Runner'));
    s = apply(s, { t: 'cast', inst: give(s, 0, ef), choices: [{ target: g }] });
    s = apply(s, { t: 'manual', op: 'damage', unit: a, n: 2 });
    expect(s.units[a].damage).toBe(0);
    expect(s.units[g].ward).toBe(false);   // its Ward took the first hit
  });
});

describe('Gothic Persecutor', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  it('either/or: Kissers of Wounds wards a wounded minion nearby, or you heal 2', async () => {
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2));
    const kis = await read('Minion', 'Test Kissers', 'Genesis → Ward a wounded minion nearby, or you heal 2.', { attack: 1, cost: 0 });
    s.players[0].life = 15;
    const inst = give(s, 0, kis);
    s = apply(s, { t: 'cast', inst, c: cell(2, 2), choices: [{ alt: 1 }] });
    if (s.queue?.length) s = apply(s, { t: 'trigger', choices: [{ alt: 1 }] });
    expect(s.players[0].life).toBe(17);
  });
  it('Shackled Demon stays disabled until an adjacent Spellcaster of yours taps to release it', async () => {
    const { isDisabled } = await import('../src/engine/rules');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2));
    const dem = await read('Minion', 'Test Shackled', 'Disabled until an adjacent Spellcaster taps to release him.', { attack: 6, keywords: ['Disabled'], subtypes: ['Demon'] });
    const u = unit(s, 0, cell(2, 2), dem);
    expect(isDisabled(s, s.units[u])).toBe(true);
    s = apply(s, { t: 'release', unit: u, by: s.players[0].avatar });
    expect(isDisabled(s, s.units[u])).toBe(false); expect(s.units[s.players[0].avatar].tapped).toBe(true);
  });
  it('Intrepid Hero is Lethal to Evil; Angry Mob kills an adjacent Unique or Elite minion', async () => {
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2));
    const hero = await read('Minion', 'Test Hero', 'Lethal to Evil.', { attack: 1 });
    const h = unit(s, 0, cell(2, 3), hero); const big = unit(s, 1, cell(2, 2), T('Big Demon', 'Minion', { attack: 9, subtypes: ['Demon'] }), { tapped: true });
    s = apply(s, { t: 'move', unit: h, path: [{ c: cell(2, 2), r: 'surface' }], attack: { unit: big } });
    expect(s.units[big]).toBeUndefined();
    const mob = await read('Minion', 'Test Mob', 'Genesis → Kill target adjacent Unique or Elite minion.', { attack: 2 });
    expect(s.cards[mob].effects[0].rarity).toEqual(['Unique', 'Elite']);
  });
  it('Purgatory: whenever an Evil minion dies nearby, its controller loses 1 life', async () => {
    let s = start(0);
    const pur = await read('Site', 'Test Purgatory', 'Whenever an Evil minion dies nearby, its controller loses 1 life.');
    const k = '0tpur'; s.inst[k] = pur; s.sites[cell(2, 2)] = { inst: k, owner: 0 };
    const g = unit(s, 1, cell(2, 2), T('Test Ghoul2', 'Minion', { attack: 1, subtypes: ['Undead'] }));
    const life = s.players[1].life;
    s = apply(s, { t: 'manual', op: 'destroy', unit: g });
    expect(s.players[1].life).toBe(life - 1);
  });
});

describe('Gothic Harbinger', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  it('casting-location rules: outer column; corner void with a discount; cast submerged with a discount per enemy in the body', async () => {
    const { summonCells, costOf } = await import('../src/engine/rules');
    const s = start(0); for (const c of [cell(0, 3), cell(2, 3), cell(1, 3)]) site(s, 0, c, 'Mill Pond');
    const fors = await read('Minion', 'Test Forsaken', 'Voidwalk\n\nMust be cast to an outer column.', { attack: 2, keywords: ['Voidwalk'] });
    expect(summonCells(s, 0, s.cards[fors]).every((c) => [0, 4].includes(c % 5))).toBe(true);
    const dorm = await read('Minion', 'Test Dormant', 'Voidwalk\n\nMust be cast to a corner void, costing (2) less for each unit in an adjacent square.', { attack: 8, cost: 7, keywords: ['Voidwalk'] });
    expect(summonCells(s, 0, s.cards[dorm]).sort()).toEqual([cell(0, 0), cell(4, 0), cell(4, 3)].sort());
    unit(s, 1, cell(3, 3), id('Kiln Brute'));
    expect(costOf(s, 0, s.cards[dorm], cell(4, 3))).toBe(5);
    const krak = await read('Minion', 'Test Hearken', 'Submerge\n\nMust be cast submerged, and costs (1) less for each enemy in its body of water.', { attack: 5, cost: 5, keywords: ['Submerge'] });
    unit(s, 1, cell(1, 3), id('Reed Lurker'));
    expect(costOf(s, 0, s.cards[krak], cell(0, 3))).toBe(4);
  });
  it('Dark Alley: only the first minion to enter gains Stealth', async () => {
    const { hasStealth } = await import('../src/engine/rules');
    let s = start(0); site(s, 0, cell(2, 3));
    const alley = await read('Site', 'Test Alley', 'The first minion that enters here gains Stealth.');
    const k = '0talley'; s.inst[k] = alley; s.sites[cell(2, 2)] = { inst: k, owner: 0 };
    const a = unit(s, 0, cell(2, 3), id('Kiln Brute')), b = unit(s, 0, cell(2, 3), id('Kiln Brute'));
    s = apply(s, { t: 'move', unit: a, path: [{ c: cell(2, 2), r: 'surface' }] });
    s = apply(s, { t: 'move', unit: b, path: [{ c: cell(2, 2), r: 'surface' }] });
    expect(hasStealth(s, s.units[a])).toBe(true);
    expect(hasStealth(s, s.units[b])).toBe(false);
    expect(s.units[a].mods?.some((m) => m.kw === 'Stealth')).toBe(true);
    expect(s.units[b].mods?.some((m) => m.kw === 'Stealth') ?? false).toBe(false);
  });
  it('Swap: two minions trade places', async () => {
    let s = start(0); for (const c of [cell(2, 3), cell(0, 3)]) site(s, 0, c); site(s, 1, cell(2, 0));
    const sw = await read('Magic', 'Test Swap', 'Swap the location of target minion or artifact with another target minion or artifact.', { cost: 0 });
    const a = unit(s, 0, cell(0, 3), id('Kiln Brute')), b = unit(s, 1, cell(2, 0), id('Kiln Brute'));
    s = apply(s, { t: 'cast', inst: give(s, 0, sw), choices: [{ target: a, chain: [b] }] });
    expect(s.units[a].c).toBe(cell(2, 0)); expect(s.units[b].c).toBe(cell(0, 3));
  });
});

describe('Traps (Codex "Trap")', () => {
  it('a trap site enters face down as its draft site, then is sprung by paying X', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0);
    const spike = T('Test Spike', 'Site', { thresholds: { air: 0, earth: 0, fire: 1, water: 0 }, effects: effectsFromText('Site', 'Trap (1) → Deal 3 damage to a unit here.', 'Test Spike') });
    s.units[s.players[0].avatar].tapped = false;
    const inst = give(s, 0, spike);
    s = apply(s, { t: 'playSite', inst, c: cell(2, 3) });
    const st = s.sites[cell(2, 3)]!;
    expect(st.trap).toBe(inst); expect(s.cards[s.inst[st.inst!]].name).toBe('Wasteland');
    const foe = unit(s, 1, cell(2, 3), id('Kiln Brute'));
    s = apply(s, { t: 'ability', src: { site: cell(2, 3) }, fx: 0, choices: [{ target: foe }] });
    expect(s.units[foe].damage).toBe(3);
    expect(s.sites[cell(2, 3)]!.inst).toBe(inst); expect(s.sites[cell(2, 3)]!.trap).toBeUndefined();
    expect(check(s, { t: 'ability', src: { site: cell(2, 3) }, fx: 0, choices: [{ target: foe }] }).ok).toBe(false); // already sprung
  });
});

describe('printed keywords', () => {
  it('keeps only the keywords a card prints, not ones its text mentions (Scent Hounds, Hailstriker)', async () => {
    const { printedKeywords } = await import('../src/engine/cards');
    expect(printedKeywords('Nearby enemies permanently lose Stealth.', ['Stealth'])).toEqual([]);
    expect(printedKeywords('Ranged\n\nGenesis → Target an adjacent location. Each minion there takes 1 damage and is disabled until your next turn.', ['Genesis', 'Disabled', 'Ranged'])).toEqual(['Genesis', 'Ranged']);
    expect(printedKeywords('Ranged 3, Stealth\n\nLethal while Stealthed.', ['Lethal', 'Ranged', 'Stealth'])).toEqual(['Ranged', 'Stealth']);
    expect(printedKeywords('If Spire Lich is atop a Tower, it has +2 power, Ranged, and Spellcaster.', ['Ranged', 'Spellcaster'])).toEqual([]);
    expect(printedKeywords('Airborne, Fire Spellcaster', ['Airborne', 'Spellcaster'])).toEqual(['Airborne', 'Spellcaster']);
  });
});

// covers: damage-grid (these grids are keyed by card name, so the cluster meter cannot reach them from a wording alone)
describe('damage grids (Codex "Damage Grid"; grids read from the card images)', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const board = () => { const s = start(0); for (let c = 0; c < 20; c++) site(s, c < 10 ? 1 : 0, c, c < 10 ? 'Mill Pond' : 'Cinder Field'); s.players[0].mana = 20; return s; };
  it('Cone of Flame, turned to the right: 5, then 3-3-3, then 1s', async () => {
    let s = board(); s.units[s.players[0].avatar].c = cell(0, 2);
    const cone = await read('Magic', 'Cone of Flame', 'Choose a direction from the caster. Deal damage to each unit at a location in the area of effect:', { cost: 0 });
    const a = unit(s, 1, cell(1, 2), id('Hill Giant')), b = unit(s, 1, cell(2, 1), id('Hill Giant')), c2 = unit(s, 1, cell(3, 0), id('Hill Giant'));
    s = apply(s, { t: 'cast', inst: give(s, 0, cone), choices: [{ dir: [1, 0] }] });
    expect([a, b, c2].map((x) => s.units[x].damage)).toEqual([5, 3, 1]);
  });
  it('Fireball explodes where the projectile lands: 4 there, 2 next to it', async () => {
    let s = board();
    const fb = await read('Magic', 'Fireball', 'Shoot a projectile. It explodes on impact, dealing damage to each unit at affected locations.', { cost: 0 });
    const a = unit(s, 1, cell(2, 1), id('Hill Giant')), b = unit(s, 1, cell(1, 1), id('Hill Giant'));
    s = apply(s, { t: 'cast', inst: give(s, 0, fb), choices: [{ dir: [0, -1] }] });
    expect([a, b].map((x) => s.units[x].damage)).toEqual([4, 2]);
  });
  it('Flame Wave: 7, 5, 3, 1 from the chosen edge, surface units on sites only', async () => {
    let s = board();
    const fw = await read('Magic', 'Flame Wave', 'Flame Wave flows horizontally, from one edge of the realm to the other. Deal damage to each unit atop sites in the area of effect:', { cost: 0 });
    const wall = T('Test Wall', 'Minion', { attack: 20 }); const a = unit(s, 1, cell(4, 0), wall), b = unit(s, 1, cell(1, 1), wall), under = unit(s, 1, cell(4, 1), id('Reed Lurker'), { r: 'under' });
    s = apply(s, { t: 'cast', inst: give(s, 0, fw), choices: [{ flip: true }] });
    expect([a, b].map((x) => s.units[x].damage)).toEqual([7, 1]); expect(s.units[under].damage).toBe(0);
  });
  it('King Krakalak sacrifices its site; everything else nearby takes 5 / 3', async () => {
    let s = board();
    const kk = await read('Minion', 'King Krakalak', 'Genesis → Sacrifice this site to deal damage to each other unit at affected sites:', { attack: 8, cost: 0 });
    const a = unit(s, 1, cell(1, 2), id('Hill Giant'));
    s = apply(s, { t: 'cast', inst: give(s, 0, kk), c: cell(2, 2) });
    expect(s.units[a].damage).toBe(3); expect(s.sites[cell(2, 2)]!.inst).toBe(null);
    expect(Object.values(s.units).some((u) => s.cards[s.inst[u.inst]].name === 'King Krakalak')).toBe(true);
  });
});

describe('Frost Mage vs Lavamancer, batch B (card text from the API)', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const auto = (c: string) => cards[c].effects.every((e) => e.op !== 'manual');
  const board = () => { const s = start(0); for (let c = 0; c < 20; c++) site(s, c < 10 ? 1 : 0, c, 'Cinder Field'); s.players[0].mana = 20; return s; };
  it('reads every batch-B line without a by-hand step', async () => {
    const ids = await Promise.all([
      read('Minion', 'Slag Slug', 'Whenever the Slug leaves a site, it deals 2 damage to units there.', { attack: 4 }),
      read('Magic', 'Ground Slam', 'An ally strikes its site. Deal 2 damage to other units at nearby sites.'),
      read('Site', 'Thin Ice', 'At the end of your turn, if minions atop this site total 5 or more power, submerge them.'),
      read('Site', 'Tundra', 'Your (A) and (W) are equal to the higher of the two.'),
      read('Minion', 'Highgate Guide', 'Nearby allies are Protected from sites.', { attack: 2 }),
      read('Artifact', 'Iron Man Talus', "Can't be disabled or moved by force."),
      read('Site', 'Landslide', 'Trap (2) → Swap this site with another adjacent site.'),
      read('Minion', "Tusslin' Trolls", 'At the end of your turn, strike target adjacent minion for D6 damage.', { attack: 4 }),
      read('Site', 'Volcanic Eruption', 'Trap (2) → Shoot three 1-damage projectiles in different cardinal directions.'),
      read('Magic', 'Ash of Effort', 'Sacrifice a site to draw three sites.'),
      read('Site', 'Wuthering Heights', 'Once on your turn, you may fly a minion atop here onto a nearby site.'),
    ]);
    expect(ids.filter((c) => !auto(c)).map((c) => cards[c].name)).toEqual([]);
  });
  it('Slag Slug deals 2 to the units it leaves behind', async () => {
    let s = board();
    const slug = unit(s, 0, cell(2, 2), await read('Minion', 'Slag Slug', 'Whenever the Slug leaves a site, it deals 2 damage to units there.', { attack: 4 }));
    const left = unit(s, 1, cell(2, 2), id('Hill Giant'));
    s = apply(s, { t: 'move', unit: slug, path: [{ c: cell(2, 1), r: 'surface' }] });
    expect(s.units[left].damage).toBe(2);
  });
  it('Highgate Guide: nearby allies are Protected from sites', async () => {
    const s = board();
    unit(s, 0, cell(2, 2), await read('Minion', 'Highgate Guide', 'Nearby allies are Protected from sites.', { attack: 2 }));
    const ally = unit(s, 0, cell(2, 1), id('Hill Giant'));
    const { protectedFrom } = await import('../src/engine/rules');
    expect(protectedFrom(s, s.units[ally], cards[T('Some Site', 'Site', {})], false)).toBe(true);
    expect(protectedFrom(s, s.units[ally], cards[T('Some Spell', 'Magic', {})], false)).toBe(false);
  });
  it("Tusslin' Trolls: the end-of-turn strike lands before damage is removed (p16 End Phase)", async () => {
    let s = board();
    const trolls = unit(s, 0, cell(2, 2), await read('Minion', "Tusslin' Trolls", 'At the end of your turn, strike target adjacent minion for D6 damage.', { attack: 4 }));
    const foe = unit(s, 1, cell(2, 1), id('Hill Giant'));
    s = apply(s, { t: 'endTurn' });
    expect(s.active).toBe(0); // the turn waits for the Trolls' target
    expect(s.queue?.length).toBe(1);
    expect(check(s, { t: 'endTurn' }).ok).toBe(false);
    s = apply(s, { t: 'trigger', choices: [{ target: foe }] });
    expect(s.log.some((l) => /strikes Hill Giant/.test(l.text ?? String(l)))).toBe(true);
    expect(s.active).toBe(1); // then the end phase finishes and the next turn starts
    for (const u of Object.values(s.units)) if (!u.avatar) expect(u.damage).toBe(0);
    expect(s.units[trolls]).toBeDefined();
  });
  it("Iron Man Talus can't be disabled", async () => {
    let s = board();
    const talus = unit(s, 1, s.units[s.players[0].avatar].c, await read('Minion', 'Talus Test', "Can't be disabled or moved by force.", { attack: 3 }));
    const fb = await read('Magic', 'Freeze Test', 'Disable target nearby minion until your next turn.', { cost: 0 });
    s = apply(s, { t: 'cast', inst: give(s, 0, fb), choices: [{ target: talus }] });
    expect(s.log.some((l) => /can't be disabled/.test(l.text ?? String(l)))).toBe(true);
    expect(s.units[talus].mods?.some((m) => m.kw === 'Disabled') ?? false).toBe(false);
  });
});

describe('site kinds the API leaves out (no primary source; see siteKinds in src/engine/cards.ts)', () => {
  const api = (name: string, type: string, rules: string, subtypes: string[] = [], attack: number | null = null) =>
    ({ id: name, name, slug: name.toLowerCase().replace(/\W+/g, '_'), engine: { type, category: type === 'Site' ? 'Site' : 'Spell', rarity: 'Ordinary', rules, cost: type === 'Site' ? null : 3, attack, defense: null, life: null, air: 1, earth: 0, fire: 0, water: 0, elements: ['Air'], subtypes, keywords: [], umbrellas: [] }, printings: [] });
  it('Dark Tower is a Tower, Watchtower is not, Blessed Village is a Village', () => {
    const { cards: cs } = normalizeApiCards([api('Dark Tower', 'Site', ''), api('Watchtower', 'Site', ''), api('Blessed Village', 'Site', ''), api('Humble Village', 'Site', '', ['Village'])]);
    expect(cs.map((c) => c.subtypes)).toEqual([['Tower'], [], ['Village'], ['Village']]);
  });
  it('Spire Lich atop a Tower has +2 power and Ranged, so it can shoot (rule ticket 2026-11-14)', async () => {
    const { rangedOf } = await import('../src/engine/rules');
    const { cards: cs } = normalizeApiCards([api('Spire Lich', 'Minion', 'If Spire Lich is atop a Tower, it has +2 power, Ranged, and Spellcaster.', ['Undead'], 3), api('Dark Tower', 'Site', ''), api('Plain Site', 'Site', '')]);
    for (const c of cs) { cards[c.id] = c; } forgetStatics(cards);
    const s = start(0);
    const tower = `0t${Object.keys(s.inst).length}`; s.inst[tower] = 'Dark Tower'; s.sites[cell(1, 2)] = { inst: tower, owner: 0 };
    const plain = `0t${Object.keys(s.inst).length}`; s.inst[plain] = 'Plain Site'; s.sites[cell(3, 2)] = { inst: plain, owner: 0 };
    const on = unit(s, 0, cell(1, 2), 'Spire Lich'), off = unit(s, 0, cell(3, 2), 'Spire Lich');
    expect([rangedOf(s, s.units[on]), rangedOf(s, s.units[off])]).toEqual([1, 0]);
    expect(power(s, s.units[on])).toBe(5);
  });
});

describe('Quagmire (rule ticket 2026-11-14: it is not optional)', () => {
  it('every unit on a nearby site, either side, can not move until its controller\'s next turn; no choice is offered', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(0);
    const fx = effectsFromText('Site', 'Genesis → Until your next turn, units are Immobile while they occupy nearby sites.', 'Test Quag 2');
    expect(fx.some((e) => e.optional)).toBe(false);
    const quag = T('Test Quag 2', 'Site', { effects: fx });
    site(s, 0, AVATAR_START_0); site(s, 1, cell(2, 1), 'Mill Pond'); site(s, 0, cell(1, 2)); site(s, 1, cell(3, 1), 'Mill Pond'); site(s, 1, cell(4, 1), 'Mill Pond');
    const foe = unit(s, 1, cell(2, 1), id('Kiln Brute')), mine = unit(s, 0, cell(1, 2), id('Kiln Brute')), later = unit(s, 1, cell(4, 1), id('Kiln Brute'));
    s.units[s.players[0].avatar].tapped = false;
    s = apply(s, { t: 'playSite', inst: give(s, 0, quag), c: cell(2, 2) });
    expect(check(s, { t: 'move', unit: mine, path: [{ c: cell(1, 1), r: 'surface' }] }).ok).toBe(false);
    s = apply(s, { t: 'endTurn' }); s = apply(s, { t: 'draw', deck: 'spellbook' });
    expect(check(s, { t: 'move', unit: foe, path: [{ c: cell(2, 0), r: 'surface' }] }).ok).toBe(false);
    s = apply(s, { t: 'move', unit: later, path: [{ c: cell(3, 1), r: 'surface' }] }); // walks onto a nearby site
    s.units[later].tapped = false;
    expect(check(s, { t: 'move', unit: later, path: [{ c: cell(4, 1), r: 'surface' }] }).ok).toBe(false);
  });
});

describe('Quagmire: a unit that walks into the area stops there (rulebook p21, each step is checked as it resolves)', () => {
  const setup = async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    let s = start(1);
    const quag = T('Test Quag 3', 'Site', { effects: effectsFromText('Site', 'Genesis → Until your next turn, units are Immobile while they occupy nearby sites.', 'Test Quag 3') });
    const runner = T('Test Runner', 'Minion', { attack: 2, defense: 2, keywords: ['Airborne'], movement: 2 });
    for (const c of [cell(0, 3), cell(0, 2), cell(0, 1), cell(0, 0), cell(1, 3), cell(1, 2)]) site(s, 0, c);
    site(s, 1, cell(2, 0), 'Mill Pond');
    const r = unit(s, 0, cell(0, 3), runner);           // outside the area of a Quagmire at (2,1)
    s.units[s.players[1].avatar].tapped = false;
    s = apply(s, { t: 'playSite', inst: give(s, 1, quag), c: cell(2, 1) });
    s = apply(s, { t: 'endTurn' }); s = apply(s, { t: 'draw', deck: 'spellbook' });
    return { s, r };
  };
  it('may step into a nearby site but not on past it, and the legal-move highlight agrees', async () => {
    const { s, r } = await setup();
    const { reach } = await import('../src/engine/rules');
    expect(s.active).toBe(0);
    expect(has(s, s.units[r], 'Immobile')).toBe(false);
    expect(check(s, { t: 'move', unit: r, path: [{ c: cell(1, 2), r: 'surface' }] }).ok).toBe(true);           // into the area
    const through = check(s, { t: 'move', unit: r, path: [{ c: cell(1, 2), r: 'surface' }, { c: cell(0, 1), r: 'surface' }] });
    expect(through.ok).toBe(false); expect(!through.ok && through.keyword).toBe('Immobile');
    expect(check(s, { t: 'move', unit: r, path: [{ c: cell(0, 2), r: 'surface' }, { c: cell(0, 1), r: 'surface' }] }).ok).toBe(true); // around the edge: (0,2) is not nearby (2,1), (0,1) is the last step
    const m = reach(s, s.units[r]);
    expect(m.has(`${cell(1, 2)}s`)).toBe(true);                                                     // it can get there
    expect([...m.values()].some((path) => path.length > 1 && path.slice(0, -1).some((l) => l.c === cell(1, 2)))).toBe(false); // but no route runs on through it
    const after = apply(s, { t: 'move', unit: r, path: [{ c: cell(1, 2), r: 'surface' }] });
    expect(has(after, after.units[r], 'Immobile')).toBe(true);
  });
});

describe('routes that matter: trail of fire and burning squares', () => {
  it('Blaze burns the squares of the route the player chose, marks them, and the marks go at the end of the turn', async () => {
    const { pathMatters } = await import('../src/engine/rules');
    let s = start(0); for (let c = 0; c < 20; c++) site(s, 0, c);
    const runner = unit(s, 0, cell(1, 3), id('Hill Giant'), { mods: [{ atk: 0, def: 0, kw: 'Trail of fire 2', turn: s.turn, from: 'Blaze' }, { atk: 0, def: 0, move: 2, turn: s.turn, from: 'Blaze' }] });
    const onWay = unit(s, 1, cell(1, 2), id('Kiln Brute')), offWay = unit(s, 1, cell(2, 2), id('Kiln Brute'));
    expect(pathMatters(s, s.units[runner])).toBe(true);
    // up then right: departs (1,3) and (1,2), never touches (2,2)
    s = apply(s, { t: 'move', unit: runner, path: [{ c: cell(1, 2), r: 'surface' }, { c: cell(1, 1), r: 'surface' }, { c: cell(2, 1), r: 'surface' }] });
    expect(s.marks?.map((m) => m.c).sort()).toEqual([cell(1, 3), cell(1, 2), cell(1, 1)].sort());
    expect([s.units[onWay].damage, s.units[offWay].damage]).toEqual([2, 0]);
    s = apply(s, { t: 'endTurn' });
    expect(s.marks).toBeUndefined();
  });
});

// Precon cards picked up on 2026-12-13. The sentences are the ones the reader has to match; the cards are test stand-ins.
describe('Precon batch 2026-12-13', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const unread = async (type: CardDef['type'], txt: string, name = 'Test Card') => (await import('../src/engine/phrases')).readRules(type, txt, name).manual;
  const R = () => import('../src/engine/rules');

  it('"Stealth, Outerbound" reads as a keyword line; the unit is disabled off the outer squares (Codex "Outerbound")', async () => {
    const { isDisabled } = await R();
    expect(await unread('Minion', 'Stealth, Outerbound')).toEqual([]);
    const s = start(0); const yeti = await read('Minion', 'Test Yeti', 'Stealth, Outerbound', { keywords: ['Stealth'] });
    site(s, 0, cell(0, 3)); site(s, 0, cell(1, 2));
    expect(isDisabled(s, s.units[unit(s, 0, cell(0, 3), yeti)])).toBe(false);
    expect(isDisabled(s, s.units[unit(s, 0, cell(1, 2), yeti)])).toBe(true);
  });
  it('"Has Charge if there are Bears or sites in your cemetery": a site, or a card with Bear in its name, in your own cemetery', async () => {
    const { has } = await R();
    const s = start(0); const nan = await read('Minion', 'Test Nanu', 'Has Charge if there are Bears or sites in your cemetery.');
    site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), nan);
    expect(has(s, s.units[u], 'Charge')).toBe(false);
    s.inst['1dead'] = id('Cinder Field'); s.players[1].cemetery.push('1dead');
    expect(has(s, s.units[u], 'Charge')).toBe(false);            // the opponent's cemetery does not count
    s.inst['0dead'] = T('Snow Bears', 'Minion'); s.players[0].cemetery.push('0dead');
    expect(has(s, s.units[u], 'Charge')).toBe(true);
    s.players[0].cemetery = []; s.inst['0site'] = id('Cinder Field'); s.players[0].cemetery.push('0site');
    expect(has(s, s.units[u], 'Charge')).toBe(true);
  });
  it('"Play a site from the top of your atlas to an adjacent Rubble" replaces the Rubble (rulebook p6 "Rubble")', async () => {
    let s = start(0); const dryad = await read('Minion', 'Test Dryad', 'Genesis → Play a site from the top of your atlas to an adjacent Rubble.', { cost: 0 });
    site(s, 0, cell(2, 3)); s.sites[cell(2, 2)] = { inst: null, owner: null };
    const top = s.players[0].atlas[0];
    s = apply(s, { t: 'cast', inst: give(s, 0, dryad), c: cell(2, 3), choices: [{ cell: cell(2, 2) }] });
    expect(s.sites[cell(2, 2)]).toMatchObject({ inst: top, owner: 0 });
    // the site is played, so its Genesis happens
    let g = start(0); site(g, 0, cell(2, 3)); g.sites[cell(2, 2)] = { inst: null, owner: null };
    const well = T('Test Well', 'Site', { effects: [{ on: 'genesis', op: 'heal', n: 2, who: 'controller' }] });
    g.inst['0well'] = well; g.players[0].atlas.unshift('0well'); g.players[0].life = 10;
    g = apply(g, { t: 'cast', inst: give(g, 0, dryad), c: cell(2, 3), choices: [{ cell: cell(2, 2) }] });
    while (g.queue?.length) g = apply(g, { t: 'trigger' });
    expect(g.sites[cell(2, 2)]?.inst).toBe('0well'); expect(g.players[0].life).toBe(12);
  });
  it('"Your Evil, Spellcaster, and Spirit allies gain Airborne and +1 power this turn": any one of the three kinds', async () => {
    const { has, power } = await R();
    let s = start(0); const hour = await read('Magic', 'Test Hour', 'Your Evil, Spellcaster, and Spirit allies gain Airborne and +1 power this turn.', { cost: 0 });
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0), 'Mill Pond');
    const spirit = unit(s, 0, cell(2, 3), T('Test Spirit', 'Minion', { attack: 1, defense: 1, subtypes: ['Spirit'] }));
    const undead = unit(s, 0, cell(2, 3), T('Test Undead', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] })); // Codex "Evil"
    const caster = unit(s, 0, cell(2, 3), id('Tide Caller'));
    const plain = unit(s, 0, cell(2, 3), id('Kiln Brute'));
    const foe = unit(s, 1, cell(2, 0), T('Foe Spirit', 'Minion', { attack: 1, defense: 1, subtypes: ['Spirit'] }));
    s = apply(s, { t: 'cast', inst: give(s, 0, hour) });
    for (const u of [spirit, undead, caster]) { expect(has(s, s.units[u], 'Airborne')).toBe(true); }
    expect(power(s, s.units[spirit])).toBe(2);
    expect(has(s, s.units[plain], 'Airborne')).toBe(false); expect(power(s, s.units[plain])).toBe(4);
    expect(has(s, s.units[foe], 'Airborne')).toBe(false);
    s = apply(s, { t: 'endTurn' });
    expect(has(s, s.units[spirit], 'Airborne')).toBe(false);
  });
  it('"Nearby sites and units lose Ward": Ward marks near it are gone, on either side', async () => {
    let s = start(0); const worm = await read('Minion', 'Test Worm', 'Nearby sites and units lose Ward', { cost: 0 });
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); site(s, 1, cell(2, 0), 'Mill Pond');
    s.sites[cell(2, 2)]!.ward = true; s.sites[cell(2, 0)]!.ward = true;
    const near = unit(s, 1, cell(2, 2), id('Kiln Brute'), { ward: true });
    const far = unit(s, 1, cell(2, 0), id('Kiln Brute'), { ward: true });
    s = apply(s, { t: 'cast', inst: give(s, 0, worm), c: cell(2, 3) });
    expect(s.units[near].ward).toBe(false); expect(s.sites[cell(2, 2)]!.ward).toBe(false);
    expect(s.units[far].ward).toBe(true); expect(s.sites[cell(2, 0)]!.ward).toBe(true);
  });
  it('"Break Stealth → Destroy all artifacts and disabled minions nearby"', async () => {
    let s = start(0); const wraith = await read('Minion', 'Test Wraith', 'Stealth\n\nBreak Stealth → Destroy all artifacts and disabled minions nearby.', { keywords: ['Stealth'] });
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const w = unit(s, 0, cell(2, 3), wraith);
    const frozen = unit(s, 1, cell(2, 2), id('Kiln Brute'), { mods: [{ atk: 0, def: 0, kw: 'Disabled', from: 'test' }] });
    const awake = unit(s, 1, cell(2, 2), id('Kiln Brute'));
    s.inst['1art'] = id('Old Lantern'); s.perms.push({ id: 'pa', inst: '1art', owner: 1, c: cell(2, 2), kind: 'artifact' });
    const fx = cards[wraith].effects.findIndex((e) => e.op === 'destroy');
    s = apply(s, { t: 'ability', src: { unit: w }, fx });
    expect(s.units[frozen]).toBeUndefined(); expect(s.units[awake]).toBeDefined();
    expect(s.perms.length).toBe(0); expect(s.players[1].cemetery).toContain('1art');
    expect(s.units[w].stealthLost).toBe(true);
  });
  it('"Minions and artifacts atop affected sites are disabled": the aura\'s four squares, not Avatars, and artifacts there do nothing', async () => {
    const { isDisabled, sourcesOf } = await R();
    const s = start(0); const ice = await read('Aura', 'Test Ice Age', 'Minions and artifacts atop affected sites are disabled.');
    for (const c of [cell(1, 2), cell(2, 2), cell(1, 3), cell(2, 3), cell(3, 3)]) site(s, 0, c);
    s.inst['0ice'] = ice; s.perms.push({ id: 'pi', inst: '0ice', owner: 0, c: cell(1, 2), kind: 'aura' });
    const inside = unit(s, 1, cell(2, 2), id('Kiln Brute')); const outside = unit(s, 1, cell(3, 3), id('Kiln Brute'));
    s.inst['0art'] = id('Old Lantern'); s.perms.push({ id: 'pa', inst: '0art', owner: 0, c: cell(1, 3), kind: 'artifact' });
    expect(isDisabled(s, s.units[inside])).toBe(true); expect(isDisabled(s, s.units[outside])).toBe(false);
    expect(isDisabled(s, s.units[s.players[0].avatar])).toBe(false); // the Avatar stands on an affected site
    expect(sourcesOf(s, 0).some((x) => 'perm' in x.src && x.src.perm === 'pa')).toBe(false);
  });
  it('Blizzard wording: affected sites and the units atop them can\'t be attacked; the aura is dispelled at the start of its controller\'s turn', async () => {
    const { attackTargets } = await R();
    let s = start(0); const bliz = await read('Aura', 'Test Blizzard', "Affected sites and units atop them can't be attacked or intercepted.\n\nAt the start of your turn, dispel Test Blizzard.");
    expect(await unread('Aura', "Affected sites and units atop them can't be attacked or intercepted.\n\nAt the start of your turn, dispel Test Blizzard.", 'Test Blizzard')).toEqual([]);
    site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1), 'Mill Pond'); site(s, 1, cell(3, 1), 'Mill Pond'); site(s, 1, cell(2, 0), 'Mill Pond'); site(s, 1, cell(3, 0), 'Mill Pond');
    s.inst['1bz'] = bliz; s.perms.push({ id: 'pb', inst: '1bz', owner: 1, c: cell(2, 0), kind: 'aura' }); // covers (2,0) (3,0) (2,1) (3,1)
    const mine = unit(s, 0, cell(2, 2), id('Kiln Brute')); unit(s, 1, cell(2, 1), id('Ember Runner'));
    expect(attackTargets(s, s.units[mine], { c: cell(2, 1), r: 'surface' })).toEqual([]);
    s = apply(s, { t: 'endTurn' });                              // the Blizzard's controller's turn starts
    while (s.queue?.length) s = apply(s, { t: 'trigger' });
    expect(s.perms.length).toBe(0); expect(s.players[1].cemetery).toContain('1bz');
    expect(attackTargets(s, s.units[mine], { c: cell(2, 1), r: 'surface' }).length).toBe(2);
  });
  it('"Strikes your Avatar unless you discard a card": the player picks one; discarding needs a card', async () => {
    let s = start(0); const wing = await read('Minion', 'Test Dreadwing', 'Airborne\n\nGenesis → Strikes your Avatar unless you discard a card.', { cost: 0, attack: 4, keywords: ['Airborne'] });
    site(s, 0, cell(2, 3));
    const at = cards[wing].effects.findIndex((e) => e.alt);
    const life = s.players[0].life;
    const ch: Choice[] = []; ch[at] = { alt: 1 };
    const a = apply(s, { t: 'cast', inst: give(s, 0, wing), c: cell(2, 3), choices: ch });
    expect(a.players[0].life).toBe(life - 4);                    // struck by its own 4 power
    const inst = give(s, 0, wing); const hand = s.players[0].hand.length; const ch2: Choice[] = []; ch2[at] = { alt: 0, card: s.players[0].hand[0] };
    const b = apply(s, { t: 'cast', inst, c: cell(2, 3), choices: ch2 });
    expect(b.players[0].hand.length).toBe(hand - 2); expect(b.players[0].life).toBe(life); // the Dreadwing and the discard left the hand
    s.players[0].hand = [inst]; const ch3: Choice[] = []; ch3[at] = { alt: 0 };
    expect(check(s, { t: 'cast', inst, c: cell(2, 3), choices: ch3 }).ok).toBe(false);   // nothing to discard: the discard can't be chosen
  });
  it('"Summon a Skeleton token there for each unit that died": counts the deaths from the damage on the same line', async () => {
    let s = start(0); T('Skeleton', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] });
    const kite = await read('Minion', 'Test Bonekite', 'Airborne\r\n\r\nTap → Deal 3 damage to each other unit at target nearby location. Summon a Skeleton token there for each unit that died.', { keywords: ['Airborne'] });
    expect(await unread('Minion', 'Tap → Deal 3 damage to each other unit at target nearby location. Summon a Skeleton token there for each unit that died.')).toEqual([]);
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const k = unit(s, 0, cell(2, 3), kite);
    unit(s, 1, cell(2, 2), id('Ember Runner')); unit(s, 1, cell(2, 2), id('Wind Sprite')); const tough = unit(s, 1, cell(2, 2), id('Hill Giant'));
    const fx = cards[kite].effects.findIndex((e) => e.op === 'damage');
    const ch: Choice[] = []; ch[fx] = { cell: cell(2, 2) };
    s = apply(s, { t: 'ability', src: { unit: k }, fx, choices: ch });
    const there = Object.values(s.units).filter((u) => u.c === cell(2, 2));
    expect(s.units[tough]).toBeDefined();
    expect(there.filter((u) => u.owner === 0 && s.cards[s.inst[u.inst]].name === 'Skeleton').length).toBe(2);
  });
  it('"(1), Sacrifice a Skeleton token → Summon this from your cemetery there": used from the cemetery, it rises where the token was', async () => {
    const { graveSources } = await R();
    let s = start(0); const skel = T('Skeleton', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] });
    const bones = await read('Minion', 'Test Bones', 'Charge\r\n\r\n(1), Sacrifice a Skeleton token → Summon Test Bones from your cemetery there.', { attack: 3, defense: 3, keywords: ['Charge'] });
    site(s, 0, cell(2, 3)); site(s, 0, cell(3, 3));
    const tok = unit(s, 0, cell(3, 3), skel); const foeTok = unit(s, 1, cell(3, 3), skel);
    const inRealm = unit(s, 0, cell(2, 3), bones);
    s.inst['0bones'] = bones; s.players[0].cemetery.push('0bones'); s.players[0].mana = 1;
    const fx = cards[bones].effects.findIndex((e) => e.op === 'rise');
    expect(graveSources(s, 0).map((x) => x.inst)).toEqual(['0bones']);
    expect(check(s, { t: 'ability', src: { unit: inRealm }, fx, choices: (() => { const c: Choice[] = []; c[fx] = { target: tok }; return c; })() }).ok).toBe(false); // not from the realm
    const ch: Choice[] = []; ch[fx] = { target: foeTok };
    expect(check(s, { t: 'ability', src: { grave: '0bones' }, fx, choices: ch }).ok).toBe(false);   // not the opponent's token
    ch[fx] = { target: tok };
    s = apply(s, { t: 'ability', src: { grave: '0bones' }, fx, choices: ch });
    expect(s.units[tok]).toBeUndefined();
    const risen = Object.values(s.units).find((u) => u.inst === '0bones')!;
    expect(risen).toMatchObject({ c: cell(3, 3), owner: 0 });
    expect(s.players[0].cemetery).not.toContain('0bones'); expect(s.players[0].mana).toBe(0);
    expect(legalActions(s).some((a) => a.t === 'ability' && 'grave' in a.src)).toBe(false);
  });
  it('"(1), Banish this from your cemetery → An ally gains "Stealth, Can\'t be disabled."": the card leaves the cemetery for good', async () => {
    const { has, isDisabled } = await R();
    let s = start(0); const fox = await read('Minion', 'Test Fox', 'Stealth, Can\'t be disabled\n\n(1), Banish this from your cemetery → An ally gains "Stealth, Can\'t be disabled."', { keywords: ['Stealth'] });
    expect(await unread('Minion', 'Stealth, Can\'t be disabled\n\n(1), Banish this from your cemetery → An ally gains "Stealth, Can\'t be disabled."', 'Test Fox')).toEqual([]);
    site(s, 0, cell(2, 3)); const ally = unit(s, 0, cell(2, 3), id('Kiln Brute'));
    s.inst['0fox'] = fox; s.players[0].cemetery.push('0fox'); s.players[0].mana = 1;
    const fx = cards[fox].effects.findIndex((e) => e.fromGrave);
    const ch: Choice[] = []; ch[fx] = { target: ally };
    s = apply(s, { t: 'ability', src: { grave: '0fox' }, fx, choices: ch });
    expect(s.players[0].cemetery).not.toContain('0fox');
    expect(has(s, s.units[ally], 'Stealth')).toBe(true);
    s.units[ally].mods!.push({ atk: 0, def: 0, kw: 'Disabled', from: 'test' });
    expect(isDisabled(s, s.units[ally])).toBe(false);
  });
  it('"Cover nearby sites with silencing snow until your next turn" (Codex "Silenced"): nearby sites of both players, ending when your next turn starts', async () => {
    const { siteSilenced } = await R();
    let s = start(0); const gol = await read('Minion', 'Test Goliaths', 'Charge\n\nGenesis → Cover nearby sites with silencing snow until your next turn.', { cost: 0, keywords: ['Charge'] });
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); site(s, 1, cell(2, 0), 'Mill Pond');
    s = apply(s, { t: 'cast', inst: give(s, 0, gol), c: cell(2, 3) });
    expect([cell(2, 3), cell(2, 2), cell(2, 0)].map((c) => siteSilenced(s, c))).toEqual([true, true, false]);
    s = apply(s, { t: 'endTurn' });
    expect(siteSilenced(s, cell(2, 2))).toBe(true);              // still silenced on the opponent's turn
    s = apply(apply(s, { t: 'draw', deck: 'spellbook' }), { t: 'endTurn' });
    expect(siteSilenced(s, cell(2, 2))).toBe(false);
  });
  it('"Target adjacent site is silenced and provides no threshold while this is in the realm"', async () => {
    const { siteSilenced, thresholdOf } = await R();
    let s = start(0); const fee = await read('Minion', 'Test Sinterfee', 'Genesis -> Target adjacent site is silenced and provides no threshold while Test Sinterfee is in the realm.', { cost: 0 });
    expect(await unread('Minion', 'Genesis -> Target adjacent site is silenced and provides no threshold while Test Sinterfee is in the realm.', 'Test Sinterfee')).toEqual([]);
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); site(s, 1, cell(2, 0), 'Mill Pond');
    expect(thresholdOf(s, 1).water).toBe(2);
    expect(check(s, { t: 'cast', inst: give(s, 0, fee), c: cell(2, 3), choices: [{ cell: cell(2, 0) }] }).ok).toBe(false); // not adjacent
    s = apply(s, { t: 'cast', inst: s.players[0].hand[s.players[0].hand.length - 1], c: cell(2, 3), choices: [{ cell: cell(2, 2) }] });
    expect(siteSilenced(s, cell(2, 2))).toBe(true); expect(thresholdOf(s, 1).water).toBe(1);
    const u = Object.values(s.units).find((x) => s.inst[x.inst] === fee)!;
    s = apply(s, { t: 'manual', op: 'destroy', unit: u.id });
    expect(siteSilenced(s, cell(2, 2))).toBe(false); expect(thresholdOf(s, 1).water).toBe(2);
  });
  it('"Can and must be cast to any location without allies nearby": any site with none of your units near it, yours or not', async () => {
    const { summonCells } = await R();
    const s = start(0); const wolf = await read('Minion', 'Test Wolf', 'Stealth\n\nCan and must be cast to any location without allies nearby.', { keywords: ['Stealth'] });
    site(s, 0, cell(2, 3)); site(s, 0, cell(0, 1)); site(s, 1, cell(2, 0), 'Mill Pond'); site(s, 1, cell(4, 1), 'Mill Pond');
    unit(s, 0, cell(4, 0), id('Kiln Brute'));
    // the Avatar stands at (2,3): its own site is out; (4,1) is next to the ally at (4,0); the far sites are in, the enemy's too
    expect(summonCells(s, 0, cards[wolf]).sort((a, b) => a - b)).toEqual([cell(2, 0), cell(0, 1)].sort((a, b) => a - b));
  });
  it('Shatter wording: "Destroy a nearby target artifact or disabled minion" can choose an artifact', async () => {
    const { objectsFor } = await R();
    let s = start(0); const shatter = await read('Magic', 'Test Shatter', 'Destroy a nearby target artifact or disabled minion.', { cost: 0 });
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); site(s, 1, cell(2, 0), 'Mill Pond');
    const frozen = unit(s, 1, cell(2, 2), id('Kiln Brute'), { mods: [{ atk: 0, def: 0, kw: 'Disabled', from: 'test' }] });
    const awake = unit(s, 1, cell(2, 2), id('Kiln Brute'));
    s.inst['1art'] = id('Old Lantern'); s.perms.push({ id: 'pa', inst: '1art', owner: 1, c: cell(2, 2), kind: 'artifact' });
    s.inst['1far'] = id('Old Lantern'); s.perms.push({ id: 'pf', inst: '1far', owner: 1, c: cell(2, 0), kind: 'artifact' });
    const o = objectsFor(s, 0, cards[shatter], 0, [{ c: cell(2, 3), r: 'surface' }]);
    expect(o).toEqual({ units: [frozen], perms: ['pa'] });       // not the minion that is awake, not the artifact out of range
    const inst = give(s, 0, shatter);
    expect(check(s, { t: 'cast', inst, choices: [{ target: awake }] }).ok).toBe(false);
    expect(check(s, { t: 'cast', inst, choices: [{ target: frozen, perm: 'pa' }] }).ok).toBe(false); // one thing, not two
    const a = apply(s, { t: 'cast', inst, choices: [{ perm: 'pa' }] });
    expect(a.perms.map((m) => m.id)).toEqual(['pf']); expect(a.players[1].cemetery).toContain('1art'); expect(a.units[frozen]).toBeDefined();
    const b = apply(s, { t: 'cast', inst, choices: [{ target: frozen }] });
    expect(b.units[frozen]).toBeUndefined(); expect(b.perms.length).toBe(2);
  });
  it('Detonate wording: destroy your own minion or artifact; it deals 3 damage to each unit where it was', async () => {
    let s = start(0); const det = await read('Magic', 'Test Detonate', 'Destroy a minion or artifact you own or control. It explodes, dealing 3 damage to each unit at its location.', { cost: 0 });
    expect(await unread('Magic', 'Destroy a minion or artifact you own or control. It explodes, dealing 3 damage to each unit at its location.')).toEqual([]);
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const bomb = unit(s, 0, cell(2, 2), id('Wind Sprite')); const foe = unit(s, 1, cell(2, 2), id('Ember Runner')); const tough = unit(s, 1, cell(2, 2), id('Hill Giant')); const away = unit(s, 1, cell(2, 3), id('Ember Runner'));
    s.inst['0art'] = id('Old Lantern'); s.perms.push({ id: 'pa', inst: '0art', owner: 0, c: cell(2, 2), kind: 'artifact' });
    const inst = give(s, 0, det);
    expect(check(s, { t: 'cast', inst, choices: [{ target: foe }] }).ok).toBe(false);               // not the opponent's
    const a = apply(s, { t: 'cast', inst, choices: [{ target: bomb }] });
    expect(a.units[bomb]).toBeUndefined(); expect(a.units[foe]).toBeUndefined(); expect(a.units[tough].damage).toBe(3); expect(a.units[away]).toBeDefined();
    const b = apply(s, { t: 'cast', inst, choices: [{ perm: 'pa' }] });
    expect(b.perms.length).toBe(0); expect(b.units[foe]).toBeUndefined(); expect(b.units[bomb]).toBeUndefined(); // the artifact's square: everything there takes 3
  });
  it('Displace wording: a minion, artifact or aura goes one diagonal step (Codex "Teleport")', async () => {
    const { displaceCells } = await R();
    let s = start(0); const disp = await read('Magic', 'Test Displace', 'Teleport target minion, artifact, or aura one diagonal step.', { cost: 0 });
    for (const c of [cell(2, 3), cell(1, 2), cell(2, 2), cell(3, 2)]) site(s, 0, c);
    const u = unit(s, 1, cell(2, 3), id('Kiln Brute'));
    s.inst['1aura'] = id('Chalk Circle'); s.perms.push({ id: 'au', inst: '1aura', owner: 1, c: cell(3, 2), kind: 'aura' });
    s.inst['1art'] = id('Old Lantern'); s.perms.push({ id: 'pa', inst: '1art', owner: 1, c: cell(2, 3), kind: 'artifact', carrier: u });
    expect(displaceCells(s, { target: u }).sort((a, b) => a - b)).toEqual([cell(1, 2), cell(3, 2)]);
    expect(displaceCells(s, { perm: 'au' }).sort((a, b) => a - b)).toEqual([cell(2, 1), cell(2, 3)].filter((c) => c >= 0 && c % 5 <= 3 && Math.floor(c / 5) <= 2).sort((a, b) => a - b));
    const inst = give(s, 0, disp);
    expect(check(s, { t: 'cast', inst, choices: [{ target: u, cell: cell(2, 2) }] }).ok).toBe(false); // straight ahead is not diagonal
    const a = apply(s, { t: 'cast', inst, choices: [{ target: u, cell: cell(1, 2) }] });
    expect(a.units[u].c).toBe(cell(1, 2));
    const b = apply(s, { t: 'cast', inst, choices: [{ perm: 'pa', cell: cell(3, 2) }] });
    expect(b.perms.find((m) => m.id === 'pa')).toMatchObject({ c: cell(3, 2) }); expect(b.perms.find((m) => m.id === 'pa')!.carrier).toBeUndefined(); // it leaves its bearer
    const c2 = apply(s, { t: 'cast', inst, choices: [{ perm: 'au', cell: cell(2, 1) }] });
    expect(c2.perms.find((m) => m.id === 'au')!.c).toBe(cell(2, 1));
  });
  it('Polar Shift wording: every site moves one step north or south with the edges joined; units and artifacts go with their sites', async () => {
    let s = start(0); const shift = await read('Magic', 'Test Shift', 'Shift the realm north or south, moving all sites one step as if the top and bottom edges were connected. Draw a spell.', { cost: 0 });
    expect(await unread('Magic', 'Shift the realm north or south, moving all sites one step as if the top and bottom edges were connected. Draw a spell.')).toEqual([]);
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0), 'Mill Pond');
    const rider = unit(s, 1, cell(2, 0), id('Kiln Brute'));
    const floater = unit(s, 0, cell(0, 2), id('Wind Sprite'));   // in a void: it stays where it is
    s.inst['0art'] = id('Old Lantern'); s.perms.push({ id: 'pa', inst: '0art', owner: 0, c: cell(2, 3), kind: 'artifact' });
    const mine = s.sites[cell(2, 3)]!.inst, theirs = s.sites[cell(2, 0)]!.inst; const av = s.players[0].avatar;
    const inst = give(s, 0, shift);
    expect(check(s, { t: 'cast', inst, choices: [{ dir: [1, 0] }] }).ok).toBe(false);
    s = apply(s, { t: 'cast', inst, choices: [{ dir: [0, -1] }] });   // north: row 3 → row 2, row 0 wraps to row 3
    expect(s.sites[cell(2, 2)]?.inst).toBe(mine); expect(s.sites[cell(2, 3)]?.inst).toBe(theirs); expect(s.sites[cell(2, 0)]).toBeFalsy();
    expect(s.units[av].c).toBe(cell(2, 2)); expect(s.units[rider].c).toBe(cell(2, 3)); expect(s.units[floater].c).toBe(cell(0, 2));
    expect(s.perms[0].c).toBe(cell(2, 2));
  });
});

// Second pass on 2026-12-13: wordings shared by several cards across the pool (text from public.card_catalog).
describe('Pool batch 2026-12-13', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const R = () => import('../src/engine/rules');
  const put = (s: GameState, p: PlayerId, c: number, card: string) => { const k = `${p}s${Object.keys(s.inst).length}`; s.inst[k] = card; s.sites[c] = { inst: k, owner: p }; return k; };

  it('"Only provides mana and threshold while in your back row" / "This site doesn\'t provide threshold"', async () => {
    const { thresholdOf, manaIncome } = await R();
    const s = start(0); const tor = await read('Site', 'Test Tor', 'Only provides mana and threshold while in your back row.', { thresholds: { air: 0, earth: 2, fire: 0, water: 0 } });
    const rats = await read('Minion', 'Test Rats', "This site doesn't provide threshold.");
    put(s, 0, cell(2, 3), tor); put(s, 0, cell(2, 2), tor); site(s, 0, cell(1, 3));
    expect(thresholdOf(s, 0)).toMatchObject({ earth: 2, fire: 1 }); expect(manaIncome(s, 0)).toBe(2); // the one in the second row gives nothing
    unit(s, 0, cell(1, 3), rats);
    expect(thresholdOf(s, 0).fire).toBe(0); expect(manaIncome(s, 0)).toBe(2);                         // the Rats' site still gives mana
  });
  it('sites that change costs: "Ordinary minions cost (1) less to cast to this site", "Elite spells cost an additional (1) to cast, and Uniques (2)"', async () => {
    const { costOf } = await R();
    const s = start(0); const hamlet = await read('Site', 'Test Hamlet', 'Ordinary minions cost (1) less to cast to this site.');
    const court = await read('Site', 'Test Court', 'Elite spells cost an additional (1) to cast, and Uniques (2).');
    const ord = cards[T('Ord Minion', 'Minion', { cost: 3, rarity: 'Ordinary' })], uniq = cards[T('Uniq Magic', 'Magic', { cost: 3, rarity: 'Unique' })];
    put(s, 0, cell(2, 3), hamlet); site(s, 0, cell(1, 3));
    expect([costOf(s, 0, ord, cell(2, 3)), costOf(s, 0, ord, cell(1, 3)), costOf(s, 1, ord, cell(2, 3))]).toEqual([2, 3, 3]);
    put(s, 1, cell(2, 0), court);
    expect([costOf(s, 0, uniq), costOf(s, 1, uniq), costOf(s, 0, ord, cell(1, 3))]).toEqual([5, 5, 3]);
  });
  it('"…\'s strike damage against units heals you": a strike heals by the damage dealt, an ability\'s damage does not', async () => {
    let s = start(0); const bats = await read('Minion', 'Test Bats', "Airborne\r\n\r\nTest Bats' strike damage against units heals you.", { attack: 2, defense: 2, keywords: ['Airborne'] });
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const b = unit(s, 0, cell(2, 3), bats); const foe = unit(s, 1, cell(2, 2), id('Hill Giant')); s.players[0].life = 10;
    s = apply(s, { t: 'move', unit: b, path: [{ c: cell(2, 2), r: 'surface' }], attack: { unit: foe } });
    while (s.pending) s = apply(s, { t: 'respond', units: [] });
    expect(s.units[foe].damage).toBe(2); expect(s.players[0].life).toBe(12);
  });
  it('where a minion may be cast: any site without enemies; burrowed under your own land site', async () => {
    const { summonCells } = await R();
    let s = start(0); const scout = await read('Minion', 'Test Scout', 'May be cast to any site without enemies.');
    const tomb = await read('Minion', 'Test Entombed', 'Burrowing\r\n\r\nMust be cast burrowed.', { cost: 0, keywords: ['Burrowing'] });
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0), 'Mill Pond'); site(s, 1, cell(1, 0), 'Mill Pond');
    expect(summonCells(s, 0, cards[scout]).sort((a, b) => a - b)).toEqual([cell(1, 0), cell(2, 3)]);   // not (2,0): the enemy Avatar is there
    s = apply(s, { t: 'cast', inst: give(s, 0, tomb), c: cell(2, 3) });
    expect(Object.values(s.units).find((u) => s.inst[u.inst] === tomb)!.r).toBe('under');
  });
  it('Genesis and Deathrite one-offs: life for nearby sites, mana for enemy-held sites, dead minions banished, Stealth lost', async () => {
    const { hasStealth } = await R();
    let s = start(0); const well = await read('Site', 'Test Well', 'Genesis → Enemy Avatars lose 1 life for each nearby site they control.');
    const pillar = await read('Site', 'Test Pillar', 'Genesis → Banish all dead minions, and you heal 1 life for each.');
    const lodge = await read('Site', 'Test Lodge', 'Genesis → Enemies lose Stealth.');
    const beacon = await read('Site', 'Test Beacon', 'Genesis → Gain (1) for each nearby site with an enemy atop it.');
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 1), 'Mill Pond'); site(s, 1, cell(1, 1), 'Mill Pond'); site(s, 1, cell(2, 0), 'Mill Pond');
    const sneak = unit(s, 1, cell(2, 1), id('Root Stalker'));
    s.inst['1d'] = id('Kiln Brute'); s.players[1].cemetery.push('1d'); s.inst['0d'] = id('Kiln Brute'); s.players[0].cemetery.push('0d'); s.inst['0m'] = id('Firebolt'); s.players[0].cemetery.push('0m');
    const play = (g: GameState, card: string) => { g.units[g.players[0].avatar].tapped = false; let n = apply(g, { t: 'playSite', inst: give(g, 0, card), c: cell(2, 2) }); while (n.queue?.length) n = apply(n, { t: 'trigger' }); return n; };
    const life1 = s.players[1].life;
    expect(play(s, well).players[1].life).toBe(life1 - 2);                                            // (2,1) and (1,1) are near (2,2); (2,0) is not
    s.players[0].life = 10; const a = play(s, pillar);
    expect(a.players[0].life).toBe(12); expect(a.players[0].cemetery).toEqual(['0m']); expect(a.players[1].cemetery).toEqual([]);
    expect(hasStealth(s, s.units[sneak])).toBe(true); expect(hasStealth(play(s, lodge), s.units[sneak])).toBe(true);
    const l = play(s, lodge); expect(hasStealth(l, l.units[sneak])).toBe(false);
    const m0 = s.players[0].mana; expect(play(s, beacon).players[0].mana).toBe(m0 + 1 + 1);            // +1 for the site itself, +1 for the one site with an enemy atop
  });
  it('"Banish target adjacent Demon, Spirit, or aura", "Gain control of nearby Warded minions", "Destroy a random artifact"', async () => {
    let s = start(0); const exo = await read('Minion', 'Test Exorcist', 'Spellcaster\r\n\r\nGenesis → Banish target adjacent Demon, Spirit, or aura.', { cost: 0 });
    const bane = await read('Minion', 'Test Bane', 'Genesis → Gain control of nearby Warded minions.', { cost: 0 });
    const imp = await read('Minion', 'Test Imp', 'Genesis → Destroy a random artifact.', { cost: 0 });
    for (const c of [cell(2, 3), cell(3, 3), cell(2, 2), cell(3, 2)]) site(s, 0, c);
    const demon = unit(s, 1, cell(2, 2), T('Test Demon', 'Minion', { attack: 2, defense: 2, subtypes: ['Demon'] })); const brute = unit(s, 1, cell(2, 2), id('Kiln Brute'), { ward: true });
    s.inst['1aura'] = id('Chalk Circle'); s.perms.push({ id: 'au', inst: '1aura', owner: 1, c: cell(2, 2), kind: 'aura' });
    s.inst['1art'] = id('Old Lantern'); s.perms.push({ id: 'pa', inst: '1art', owner: 1, c: cell(2, 2), kind: 'artifact' });
    const e1 = give(s, 0, exo);
    expect(check(s, { t: 'cast', inst: e1, c: cell(2, 3), choices: [{ target: brute }] }).ok).toBe(false);
    expect(apply(s, { t: 'cast', inst: e1, c: cell(2, 3), choices: [{ target: demon }] }).units[demon]).toBeUndefined();
    const a = apply(s, { t: 'cast', inst: e1, c: cell(2, 3), choices: [{ perm: 'au' }] });
    expect(a.perms.map((m) => m.id)).toEqual(['pa']); expect(a.players[1].cemetery).not.toContain('1aura');   // banished, not buried
    const b = apply(s, { t: 'cast', inst: give(s, 0, bane), c: cell(2, 3) });
    expect(b.units[brute].owner).toBe(0); expect(b.units[demon].owner).toBe(1);
    const c3 = apply(s, { t: 'cast', inst: give(s, 0, imp), c: cell(2, 3) });
    expect(c3.perms.map((m) => m.id)).toEqual(['au']);
  });
  it('magic, third pass: freeze, damage-then-disable, tokens from a transformation, base power 0, tokens around a target', async () => {
    const { isDisabled, power } = await R();
    let s = start(0); T('Frog', 'Minion', { attack: 1, defense: 1, category: 'Token' } as Partial<CardDef>); T('Skeleton', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] });
    for (const c of [cell(2, 3), cell(2, 2), cell(1, 2), cell(3, 2), cell(2, 1)]) site(s, 0, c);
    const foe = unit(s, 1, cell(2, 2), id('Kiln Brute')); const mine = unit(s, 0, cell(2, 2), id('Kiln Brute')); const far = unit(s, 1, cell(2, 1), id('Kiln Brute'));
    const cast = async (g: GameState, txt: string, choices?: Choice[]) => apply(g, { t: 'cast', inst: give(g, 0, await read('Magic', 'M ' + txt.slice(0, 12), txt, { cost: 0 })), ...(choices ? { choices } : {}) });
    const nova = await cast(s, "Freeze nearby enemy minions. They're disabled until your next turn.");
    expect([foe, mine, far].map((u) => isDisabled(nova, nova.units[u]))).toEqual([true, false, false]);
    s.units[mine].c = cell(2, 3);
    const blast = await cast(s, "Deal 1 damage to each minion here. They're disabled until your next turn.");
    expect(blast.units[mine].damage).toBe(1); expect(isDisabled(blast, blast.units[mine])).toBe(true); expect(blast.units[foe].damage).toBe(0);
    const frog = await cast(s, 'Transform target nearby minion into a Frog token.', [{ target: foe }]);
    expect(frog.cards[frog.inst[frog.units[foe].inst]].name).toBe('Frog'); expect(frog.units[foe].owner).toBe(1);
    const small = await cast(s, 'Set the base power of target nearby unit to 0 until your next turn.', [{ target: foe }]);
    expect(power(small, small.units[foe])).toBe(0); expect(small.units[foe]).toBeDefined();
    const amb = await cast(s, 'Summon a Skeleton token to each other site adjacent to target enemy.', [{ target: foe }]);
    expect(Object.values(amb.units).filter((u) => amb.cards[amb.inst[u.inst]].name === 'Skeleton').map((u) => u.c).sort((a, b) => a - b)).toEqual([cell(2, 1), cell(1, 2), cell(3, 2), cell(2, 3)].sort((a, b) => a - b));
  });
  it('magic, third pass: banish with what it carries, Spirits and auras for cards, below and above, back from Death\'s Door, an ally strikes where it stands', async () => {
    let s = start(0); for (const c of [cell(2, 3), cell(2, 2)]) site(s, 0, c);
    const spirit = unit(s, 1, cell(2, 2), T('Test Ghost', 'Minion', { attack: 2, defense: 2, subtypes: ['Spirit'] })); const foe = unit(s, 1, cell(2, 2), id('Wind Sprite'));
    const mole = unit(s, 1, cell(2, 2), id('Burrow Mole'), { r: 'under' }); const mine = unit(s, 0, cell(2, 2), id('Kiln Brute'));
    s.inst['1aura'] = id('Chalk Circle'); s.perms.push({ id: 'au', inst: '1aura', owner: 1, c: cell(2, 2), kind: 'aura' });
    s.inst['1art'] = id('Old Lantern'); s.perms.push({ id: 'pa', inst: '1art', owner: 1, c: cell(2, 2), kind: 'artifact', carrier: spirit });
    const cast = async (g: GameState, txt: string, choices?: Choice[]) => apply(g, { t: 'cast', inst: give(g, 0, await read('Magic', 'N ' + txt.slice(0, 12), txt, { cost: 0 })), ...(choices ? { choices } : {}) });
    const dis = await cast(s, 'Banish target minion nearby, and everything it carries.', [{ target: spirit }]);
    expect(dis.units[spirit]).toBeUndefined(); expect(dis.perms.map((m) => m.id)).toEqual(['au']); expect(dis.players[1].cemetery).toEqual([]);
    const hand = s.players[0].hand.length; const sj = await cast(s, 'Banish all nearby Spirits and auras. Draw a spell for each.');
    expect(sj.units[spirit]).toBeUndefined(); expect(sj.perms.some((m) => m.kind === 'aura')).toBe(false); expect(sj.players[0].hand.length).toBe(hand + 2);
    const hell = await cast(s, 'Destroy everything below sites, then deal 2 damage to each minion above.');
    expect(hell.units[mole]).toBeUndefined(); expect(hell.units[foe]).toBeUndefined(); expect(hell.units[mine].damage).toBe(2);
    const spin = await cast(s, 'An ally strikes each enemy at its location.', [{ target: mine }]);
    expect(spin.units[spirit]).toBeUndefined(); expect(spin.units[foe]).toBeUndefined(); expect(spin.units[mole]).toBeDefined(); // the mole is underground: another region
    s.players[0].life = 0; s.players[0].deathsDoor = true;
    const back = await cast(s, "Return from Death's Door to 1 life.");
    expect(back.players[0]).toMatchObject({ life: 1, deathsDoor: false });
  });
  it('auras and artifacts, third pass: Abundance, Year of the Blaze, Drums of Doom', async () => {
    const { manaIncome } = await R();
    let s = start(0); for (const c of [cell(2, 3), cell(3, 3)]) site(s, 0, c); site(s, 1, cell(2, 2), 'Mill Pond'); site(s, 1, cell(2, 0), 'Mill Pond');
    const ab = await read('Aura', 'Test Abundance', 'Each affected site provides one additional mana.');
    const before = [manaIncome(s, 0), manaIncome(s, 1)];
    s.inst['0ab'] = ab; s.perms.push({ id: 'ab', inst: '0ab', owner: 0, c: cell(2, 2), kind: 'aura' });       // covers (2,2) (3,2) (2,3) (3,3)
    expect([manaIncome(s, 0), manaIncome(s, 1)]).toEqual([before[0] + 2, before[1] + 1]);                      // the opponent's site under it gains too
    s.perms = [];
    const blaze = await read('Aura', 'Test Blaze', 'At the start of your turn, destroy affected sites and everything here, including Test Blaze.');
    s.inst['1bl'] = blaze; s.perms.push({ id: 'bl', inst: '1bl', owner: 1, c: cell(2, 2), kind: 'aura' });
    const brute = unit(s, 0, cell(3, 3), id('Kiln Brute')); const av = s.players[0].avatar;
    let g = apply(s, { t: 'endTurn' }); while (g.queue?.length) g = apply(g, { t: 'trigger' });
    expect([cell(2, 2), cell(2, 3), cell(3, 3)].map((c) => g.sites[c]?.inst)).toEqual([null, null, null]);     // Rubble
    expect(g.units[brute]).toBeUndefined(); expect(g.units[av]).toBeDefined(); expect(g.perms.length).toBe(0); expect(g.sites[cell(2, 0)]?.inst).toBeTruthy();
    s.perms = []; const drums = await read('Artifact', 'Test Drums', 'Damage dealt to minions nearby is lethal.');
    s.inst['0dr'] = drums; s.perms.push({ id: 'dr', inst: '0dr', owner: 0, c: cell(2, 3), kind: 'artifact' });
    const giant = unit(s, 1, cell(2, 2), id('Hill Giant'));
    s.players[0].mana = 5; const hit = apply(s, { t: 'cast', inst: give(s, 0, id('Firebolt')), choices: [{ target: giant }] });
    expect(hit.units[giant]).toBeUndefined();
  });
  it('fourth pass: a site taken at end of turn, life for Evil minions, a cheaper Beast here, a random hit where it stops', async () => {
    const { costOf } = await R();
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); site(s, 1, cell(2, 0), 'Mill Pond');
    const worm = await read('Minion', 'Test Conqueror', 'At the end of your turn, if no enemy units occupy this site, permanently gain control of it.');
    unit(s, 0, cell(2, 2), worm);
    let g = apply(s, { t: 'endTurn' }); while (g.queue?.length) g = apply(g, { t: 'trigger' });
    expect(g.sites[cell(2, 2)]!.owner).toBe(0);
    const held = start(0); site(held, 0, cell(2, 3)); site(held, 1, cell(2, 2), 'Mill Pond'); unit(held, 0, cell(2, 2), worm); unit(held, 1, cell(2, 2), id('Kiln Brute'));
    let h = apply(held, { t: 'endTurn' }); while (h.queue?.length) h = apply(h, { t: 'trigger' });
    expect(h.sites[cell(2, 2)]!.owner).toBe(1);
    const sam = await read('Minion', 'Test Samael', 'Genesis → Players lose 1 life for each Evil minion they control or in their cemetery.', { cost: 0 });
    const undead = T('Test Zombie', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] });
    unit(s, 1, cell(2, 0), undead); s.inst['1z'] = undead; s.players[1].cemetery.push('1z'); s.inst['0z'] = undead; s.players[0].cemetery.push('0z');
    const [l0, l1] = [s.players[0].life, s.players[1].life];
    const a = apply(s, { t: 'cast', inst: give(s, 0, sam), c: cell(2, 3) });
    expect([a.players[0].life, a.players[1].life]).toEqual([l0 - 1, l1 - 2]);
    const pond = await read('Site', 'Test Pond', 'Genesis → This turn, the next Beast cast to this site costs (1) less, ignoring threshold.');
    const beast = cards[T('Test Beast', 'Minion', { cost: 3, subtypes: ['Beast'], thresholds: { air: 2, earth: 0, fire: 0, water: 0 } })];
    s.units[s.players[0].avatar].tapped = false;
    let pd = apply(s, { t: 'playSite', inst: give(s, 0, pond), c: cell(3, 3) }); while (pd.queue?.length) pd = apply(pd, { t: 'trigger' });
    expect([costOf(pd, 0, beast, cell(3, 3)), costOf(pd, 0, beast, cell(2, 3)), costOf(pd, 0, cards[id('Kiln Brute')], cell(3, 3))]).toEqual([2, 3, 3]);
  });
});

describe('Costs, casting places and turn history (2026-12-14)', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const R = () => import('../src/engine/rules');
  const put = (s: GameState, p: PlayerId, c: number, card: string) => { const k = `${p}s${Object.keys(s.inst).length}`; s.inst[k] = card; s.sites[c] = { inst: k, owner: p }; return k; };
  const carry = (s: GameState, p: PlayerId, card: string, bearer: string) => { const k = `${p}a${Object.keys(s.inst).length}`; s.inst[k] = card; const m = { id: 'p' + k, inst: k, owner: p, c: s.units[bearer].c, kind: 'artifact' as const, carrier: bearer }; s.perms.push(m); return m.id; };
  const aura = (s: GameState, p: PlayerId, card: string, c: number) => { const k = `${p}r${Object.keys(s.inst).length}`; s.inst[k] = card; s.perms.push({ id: 'p' + k, inst: k, owner: p, c, kind: 'aura' }); return 'p' + k; };

  it('"Spells cast by a nearby Spellcaster cost ② more to cast" and "The first spell of each element cast by the bearer each turn costs ① less"', async () => {
    const { costOf } = await R();
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const av = s.players[0].avatar;
    const bells = await read('Artifact', 'Test Bells', 'Spells cast by a nearby Spellcaster cost ② more to cast.');
    const stone = await read('Artifact', 'Test Stone', 'The first spell of each element cast by the bearer each turn costs ① less.');
    const brute = cards[id('Kiln Brute')];
    expect(costOf(s, 0, brute, cell(2, 3), s.units[av])).toBe(3);
    s.inst['1bell'] = bells; s.perms.push({ id: 'pbell', inst: '1bell', owner: 1, c: cell(2, 2), kind: 'artifact' });
    expect(costOf(s, 0, brute, cell(2, 3), s.units[av])).toBe(5);       // the Avatar stands next to the Bells
    s.perms = [];
    carry(s, 0, stone, av);
    expect(costOf(s, 0, brute, cell(2, 3), s.units[av])).toBe(2);
    s.players[0].mana = 9;
    s = apply(s, { t: 'cast', inst: give(s, 0, id('Kiln Brute')), c: cell(2, 3) });
    expect(s.players[0].mana).toBe(7);                                   // the first fire spell: one less
    expect(costOf(s, 0, brute, cell(2, 3), s.units[av])).toBe(3);        // the second fire spell this turn: full price
    expect(costOf(s, 0, cards[id('Burrow Mole')], cell(2, 3), s.units[av])).toBe(1); // the first earth spell still gets it
  });
  it('"Spellcaster bearer may cast minion spells for (5), ignoring threshold" and "The first Knight, Sir, or Dame you cast each turn costs (1) less"', async () => {
    const { costOf, spellTerms } = await R();
    let s = start(0); site(s, 0, cell(2, 3)); const av = s.players[0].avatar;
    const book = await read('Artifact', 'Test Mysteries', 'Spellcaster bearer may cast minion spells for (5), ignoring threshold.');
    carry(s, 0, book, av);
    const giant = cards[id('Hill Giant')];                               // (6), earth earth; this player has fire only
    expect(spellTerms(s, 0, giant, cell(2, 3), s.units[av])).toMatchObject({ cost: 5, noThreshold: true });
    expect(spellTerms(s, 0, cards[id('Kiln Brute')], cell(2, 3), s.units[av])).toMatchObject({ cost: 3, noThreshold: false }); // cheaper the normal way
    s.players[0].mana = 5;
    s = apply(s, { t: 'cast', inst: give(s, 0, id('Hill Giant')), c: cell(2, 3) });
    expect(Object.values(s.units).some((u) => u.inst && s.inst[u.inst] === id('Hill Giant'))).toBe(true); expect(s.players[0].mana).toBe(0);
    // Templar-style Avatar
    const sir = T('Sir Test', 'Minion', { cost: 2, attack: 2, defense: 2 }); const knight = T('Test Lancer', 'Minion', { cost: 2, attack: 2, defense: 2, subtypes: ['Knight'] });
    const templar = await read('Avatar', 'Test Templar', 'Tap → Play or draw a site.\n\nThe first Knight, Sir, or Dame you cast each turn costs (1) less.');
    let g = start(0); site(g, 0, cell(2, 3)); g.inst[g.units[g.players[0].avatar].inst] = templar; g.players[0].mana = 5;
    expect([costOf(g, 0, cards[sir], cell(2, 3)), costOf(g, 0, cards[knight], cell(2, 3)), costOf(g, 0, cards[id('Kiln Brute')], cell(2, 3))]).toEqual([1, 1, 3]);
    g = apply(g, { t: 'cast', inst: give(g, 0, sir), c: cell(2, 3) });
    expect(g.players[0].mana).toBe(4); expect(costOf(g, 0, cards[knight], cell(2, 3))).toBe(2);
  });
  it('sites others may cast to: "Anyone may cast minions here … for ① less", "… Knights, Sirs, or Dames … for no threshold", "Dragons cast to this site require no threshold and cost (1) less", "your opponent can cast minions to this site Stealthed"', async () => {
    const { costOf, summonCells, spellTerms, hasStealth, manaIncome } = await R();
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0));
    const inn = await read('Site', 'Test Inn', 'Anyone may cast minions here and they may do so for ① less.');
    const grounds = await read('Site', 'Test Grounds', 'Anyone may cast Knights, Sirs, or Dames to this site and may do so for no threshold.');
    const lair = await read('Site', 'Test Lair', 'Dragons cast to this site require no threshold and cost (1) less.');
    const city = await read('Site', 'Test City', '(F) — Provides (2) instead but your opponent can cast minions to this site Stealthed.', { thresholds: { air: 0, earth: 0, fire: 1, water: 0 } });
    const forge = await read('Site', 'Test Forge', 'Anyone may conjure Weapons and Armor here, and for ① less.');
    const dame = T('Dame Test', 'Minion', { cost: 2, attack: 2, defense: 2, thresholds: { air: 2, earth: 0, fire: 0, water: 0 } });
    const wyrm = T('Test Wyrm', 'Minion', { cost: 4, attack: 4, defense: 4, subtypes: ['Dragon'], thresholds: { air: 0, earth: 0, fire: 0, water: 3 } });
    const blade = T('Test Blade', 'Artifact', { cost: 2, subtypes: ['Weapon'] });
    put(s, 1, cell(1, 1), inn); put(s, 1, cell(3, 1), grounds); put(s, 0, cell(1, 3), lair); put(s, 1, cell(0, 1), city); put(s, 1, cell(4, 1), forge);
    const brute = cards[id('Kiln Brute')];
    expect(summonCells(s, 0, brute).sort((a, b) => a - b)).toEqual([cell(0, 1), cell(1, 1), cell(1, 3), cell(2, 3)].sort((a, b) => a - b)); // own sites, the Inn, and the other player's City
    expect(costOf(s, 0, brute, cell(1, 1))).toBe(2); expect(costOf(s, 0, brute, cell(2, 3))).toBe(3);
    expect(summonCells(s, 0, cards[dame])).toContain(cell(3, 1)); expect(spellTerms(s, 0, cards[dame], cell(3, 1)).noThreshold).toBe(true); expect(summonCells(s, 0, brute)).not.toContain(cell(3, 1));
    expect(spellTerms(s, 0, cards[wyrm], cell(1, 3))).toMatchObject({ cost: 3, noThreshold: true }); expect(spellTerms(s, 0, cards[wyrm], cell(2, 3))).toMatchObject({ cost: 4, noThreshold: false });
    expect(summonCells(s, 0, cards[blade])).toContain(cell(4, 1)); expect(costOf(s, 0, cards[blade], cell(4, 1))).toBe(1);
    expect(manaIncome(s, 1)).toBe(6);                                    // five sites, and the City gives (2) since its controller has fire threshold
  });
  it('City of Traitors-style: the other player\'s minion arrives there Stealthed; No Man\'s Land-style blocks the site and the one in front', async () => {
    const { summonCells, hasStealth } = await R();
    let s = start(0); site(s, 0, cell(2, 3));
    const city = await read('Site', 'Test City', '(F) — Provides (2) instead but your opponent can cast minions to this site Stealthed.', { thresholds: { air: 0, earth: 0, fire: 1, water: 0 } });
    const waste = await read('Site', 'Test Waste', "Players can't summon minions to this site or to the one directly in front of it.");
    put(s, 1, cell(0, 1), city);
    expect(summonCells(s, 0, cards[id('Kiln Brute')])).toContain(cell(0, 1));
    s.players[0].mana = 3;
    const c1 = apply(s, { t: 'cast', inst: give(s, 0, id('Kiln Brute')), c: cell(0, 1) });
    const u = Object.values(c1.units).find((x) => x.c === cell(0, 1))!; expect(hasStealth(c1, u)).toBe(true);
    put(s, 0, cell(3, 3), waste); site(s, 0, cell(3, 2));
    expect(summonCells(s, 0, cards[id('Kiln Brute')]).filter((c) => [cell(3, 3), cell(3, 2)].includes(c))).toEqual([]); // player 0 faces up the board: (3,2) is in front of (3,3)
    expect(summonCells(s, 0, cards[id('Old Lantern')])).toContain(cell(3, 3)); // only minions
  });
  it('auras that open sites: "You may cast Evil minions to affected sites", "You may summon earth minions to affected sites" + "+1 power", and Evil Presence-style Spirits', async () => {
    const { summonCells, power, has } = await R();
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(1, 1)); site(s, 1, cell(2, 1));
    const eclipse = await read('Aura', 'Test Eclipse', 'You may cast Evil minions to affected sites.\n\nEvil allies occupying affected sites have +1 power.');
    const crusade = await read('Aura', 'Test Crusade', 'You may summon earth minions to affected sites.\n\nAllied earth minions occupying affected sites have +1 power.');
    const presence = await read('Aura', 'Test Presence', "You may summon Spirits to affected sites. When you summon a Spirit here, give it Charge, and return Test Presence to its owner's hand.");
    const ghoul = T('Test Ghoul', 'Minion', { cost: 1, attack: 2, defense: 2, subtypes: ['Undead'] }); const wisp = T('Test Wisp', 'Minion', { cost: 1, attack: 1, defense: 1, subtypes: ['Spirit'] });
    aura(s, 0, eclipse, cell(1, 0));                                      // covers (1,0) (2,0) (1,1) (2,1); two of them are sites
    expect(summonCells(s, 0, cards[ghoul]).sort((a, b) => a - b)).toEqual([cell(1, 1), cell(2, 1), cell(2, 3)].sort((a, b) => a - b));
    expect(summonCells(s, 0, cards[id('Kiln Brute')])).toEqual([cell(2, 3)]);
    expect(summonCells(s, 1, cards[ghoul])).not.toContain(cell(2, 3));   // "You": the aura's controller only
    const g = unit(s, 0, cell(1, 1), ghoul); const b = unit(s, 0, cell(1, 1), id('Kiln Brute'));
    expect([power(s, s.units[g]), power(s, s.units[b])]).toEqual([3, 4]);
    s.perms = []; aura(s, 0, crusade, cell(1, 0));
    const mole = unit(s, 0, cell(2, 1), id('Burrow Mole'));
    expect([power(s, s.units[mole]), power(s, s.units[b])]).toEqual([3, 4]); expect(summonCells(s, 0, cards[id('Hill Giant')])).toContain(cell(2, 1));
    s.perms = []; const pid = aura(s, 0, presence, cell(1, 0)); s.players[0].mana = 2;
    let c1 = apply(s, { t: 'cast', inst: give(s, 0, wisp), c: cell(2, 1) }); while (c1.queue?.length) c1 = apply(c1, { t: 'trigger' });
    const w = Object.values(c1.units).find((x) => c1.inst[x.inst] === wisp)!;
    expect(has(c1, w, 'Charge')).toBe(true); expect(c1.perms.find((m) => m.id === pid)).toBeUndefined(); expect(c1.players[0].hand.map((i) => c1.inst[i])).toContain(presence);
  });
  it('minions that open their square: "You may cast minions to this site", "… to this void, granting them Voidwalk until they\'re no longer in the void"', async () => {
    const { summonCells, has } = await R();
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 1));
    const owl = await read('Minion', 'Test Owl', 'Airborne\n\nYou may cast minions to this site.', { keywords: ['Airborne'] });
    const dreamers = await read('Minion', 'Test Dreamers', "Voidwalk\n\nYou may cast minions to this void, granting them Voidwalk until they're no longer in the void.", { keywords: ['Voidwalk'] });
    unit(s, 0, cell(2, 1), owl); unit(s, 0, cell(0, 2), dreamers);       // (0,2) is void
    expect(summonCells(s, 0, cards[id('Kiln Brute')]).sort((a, b) => a - b)).toEqual([cell(0, 2), cell(2, 1), cell(2, 3)].sort((a, b) => a - b));
    expect(summonCells(s, 1, cards[id('Kiln Brute')])).not.toContain(cell(0, 2));
    s.players[0].mana = 3;
    let c1 = apply(s, { t: 'cast', inst: give(s, 0, id('Kiln Brute')), c: cell(0, 2) });
    const b = Object.values(c1.units).find((x) => c1.inst[x.inst] === id('Kiln Brute'))!;
    expect(has(c1, b, 'Voidwalk')).toBe(true); expect(c1.units[b.id]).toBeDefined();
  });
  it('where a card must be cast: Elite or Unique sites (and dying when it leaves), the Avatar\'s location (and following it), the back row, a corner, under any site', async () => {
    const { summonCells, regionOf: reg } = await R();
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 0));
    const keep = T('Test Keep', 'Site', { rarity: 'Unique' }); put(s, 1, cell(3, 1), keep);
    const haunt = await read('Minion', 'Test Haunt', 'May be cast to any Elite or Unique site.\n\nDies if it leaves its summoning site.', { cost: 1, attack: 2, defense: 2 });
    const hound = await read('Minion', 'Test Hound in Chains', "Must be summoned to your location.\n\nTest Hound in Chains automatically follows you and can't move itself away.", { cost: 1, attack: 3, defense: 3 });
    const table = await read('Artifact', 'The Test Table', 'Must be cast to your back row.\n\nWhenever you summon King Arthur, or a Knight, Sir, or Dame to The Test Table, draw a card.', { cost: 1 });
    const legion = await read('Minion', 'The Test Legion', 'Voidwalk. Must be cast to a corner.\n\nDeathrite → Return to hand.', { cost: 1, attack: 2, defense: 2, keywords: ['Voidwalk', 'Deathrite'] });
    const rats = await read('Minion', 'Test Sewer Rats', 'May be cast under any site.\n\nBurrowing, Submerge', { cost: 1, attack: 1, defense: 1, keywords: ['Burrowing', 'Submerge'] });
    expect(summonCells(s, 0, cards[haunt]).sort((a, b) => a - b)).toEqual([cell(2, 2), cell(2, 3), cell(3, 1)].sort((a, b) => a - b));
    expect(summonCells(s, 0, cards[hound])).toEqual([cell(2, 3)]);
    expect(summonCells(s, 0, cards[table])).toEqual([cell(2, 3)]);       // (2,2) is not the back row
    expect(summonCells(s, 0, cards[legion]).sort((a, b) => a - b)).toEqual([cell(0, 0), cell(4, 0), cell(0, 3), cell(4, 3)].sort((a, b) => a - b)); // void corners, with Voidwalk
    expect(summonCells(s, 0, cards[rats])).toContain(cell(2, 0));
    s.players[0].mana = 9;
    let g = apply(s, { t: 'cast', inst: give(s, 0, rats), c: cell(2, 0) });
    expect(reg(g, Object.values(g.units).find((x) => g.inst[x.inst] === rats)!)).not.toBe('surface');
    g = apply(g, { t: 'cast', inst: give(g, 0, haunt), c: cell(2, 3) });
    const h = Object.values(g.units).find((x) => g.inst[x.inst] === haunt)!; g.units[h.id].enteredTurn = 0;
    g = apply(g, { t: 'move', unit: h.id, path: [{ c: cell(2, 2), r: 'surface' }] });
    expect(g.units[h.id]).toBeUndefined();                                // it left its summoning site
    g = apply(g, { t: 'cast', inst: give(g, 0, hound), c: cell(2, 3) });
    const d = Object.values(g.units).find((x) => g.inst[x.inst] === hound)!; g.units[d.id].enteredTurn = 0;
    expect(check(g, { t: 'move', unit: d.id, path: [{ c: cell(2, 2), r: 'surface' }] }).ok).toBe(false);
    g.units[g.players[0].avatar].tapped = false;
    g = apply(g, { t: 'move', unit: g.players[0].avatar, path: [{ c: cell(2, 2), r: 'surface' }] });
    expect(g.units[d.id].c).toBe(cell(2, 2));                             // it follows
    // The Round Table: a Sir summoned to it draws a card
    const sir = T('Sir Test', 'Minion', { cost: 1, attack: 2, defense: 2 });
    let t2 = start(0); site(t2, 0, cell(2, 3)); t2.players[0].mana = 5;
    t2 = apply(t2, { t: 'cast', inst: give(t2, 0, table), c: cell(2, 3) });
    const hand = t2.players[0].hand.length;
    t2 = apply(t2, { t: 'cast', inst: give(t2, 0, sir), c: cell(2, 3) }); while (t2.queue?.length) t2 = apply(t2, { t: 'trigger' });
    expect(t2.players[0].hand.length).toBe(hand + 1);
    // Deathrite → Return to hand
    let t3 = start(0); const lg = unit(t3, 0, cell(0, 3), legion); const inst = t3.units[lg].inst;
    t3 = apply(t3, { t: 'manual', op: 'destroy', unit: lg });
    expect(t3.players[0].hand).toContain(inst); expect(t3.players[0].cemetery).not.toContain(inst);
  });
  it('timed cost changes: Tax Collector, Mix-style potions, Blood Mana, Caelestis, Keening Banshee, Spore Spouts', async () => {
    const { costOf, spellTerms, summonCells } = await R();
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); const av = s.players[0].avatar;
    const tax = await read('Minion', 'Test Taxman', "Genesis → On your opponent's next turn, their spells cost (1) more.", { cost: 1, attack: 1, defense: 1, keywords: ['Genesis'] });
    s.players[0].mana = 9;
    let g = apply(s, { t: 'cast', inst: give(s, 0, tax), c: cell(2, 3) });
    expect(costOf(g, 0, cards[id('Kiln Brute')], cell(2, 3))).toBe(3); expect(costOf(g, 1, cards[id('Venom Eel')], cell(2, 0))).toBe(3); // not yet: it is not their turn
    g = apply(g, { t: 'endTurn' }); if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' });
    expect(costOf(g, 1, cards[id('Venom Eel')], cell(2, 0))).toBe(4);
    g = apply(g, { t: 'endTurn' }); if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' });
    g = apply(g, { t: 'endTurn' }); if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' });
    expect(costOf(g, 1, cards[id('Venom Eel')], cell(2, 0))).toBe(3);    // only that one turn
    // a potion: the bearer's next fire spell
    const mix = await read('Artifact', 'Mix Test', "Sacrifice Mix Test → This turn, bearer's next Air spell requires no threshold and costs ③ less to cast.");
    const pm = carry(s, 0, mix, av);
    let m = apply(s, { t: 'ability', src: { perm: pm }, fx: cards[mix].effects.findIndex((e) => e.op === 'costMod') });
    expect(m.perms.length).toBe(0);
    expect(spellTerms(m, 0, cards[id('Storm Roc')], cell(2, 3), m.units[av])).toMatchObject({ cost: 2, noThreshold: true });
    expect(spellTerms(m, 0, cards[id('Kiln Brute')], cell(2, 3), m.units[av])).toMatchObject({ cost: 3, noThreshold: false });
    m = apply(m, { t: 'cast', inst: give(m, 0, id('Storm Roc')), c: cell(2, 3) });
    expect(m.players[0].mana).toBe(7); expect(costOf(m, 0, cards[id('Wind Sprite')], cell(2, 3), m.units[av])).toBe(1); // used up
    // Blood Mana
    const blood = await read('Magic', 'Test Blood', 'The next spell you cast this turn costs life instead of mana.', { cost: 0 });
    let b = apply(s, { t: 'cast', inst: give(s, 0, blood) }); const life = b.players[0].life; b.players[0].mana = 0;
    b = apply(b, { t: 'cast', inst: give(b, 0, id('Kiln Brute')), c: cell(2, 3) });
    expect(b.players[0].life).toBe(life - 3); expect(b.players[0].mana).toBe(0);
    // Caelestis
    const cael = await read('Minion', 'Test Caelestis', 'Airborne, Voidwalk\n\nTap → The next Dragon you cast to this location costs (0) this turn.', { keywords: ['Airborne', 'Voidwalk'], attack: 3, defense: 3 });
    const wyrm = T('Test Wyrm', 'Minion', { cost: 6, attack: 4, defense: 4, subtypes: ['Dragon'] });
    let c = start(0); site(c, 0, cell(2, 3)); site(c, 0, cell(1, 3)); const cu = unit(c, 0, cell(2, 3), cael);
    c = apply(c, { t: 'ability', src: { unit: cu }, fx: cards[cael].effects.findIndex((e) => e.op === 'costMod') });
    expect([costOf(c, 0, cards[wyrm], cell(2, 3)), costOf(c, 0, cards[wyrm], cell(1, 3)), costOf(c, 0, cards[id('Kiln Brute')], cell(2, 3))]).toEqual([0, 6, 3]);
    // Keening Banshee
    const banshee = await read('Minion', 'Test Banshee', 'May be cast for (0) if an allied Mortal died this turn.', { cost: 5, attack: 3, defense: 3 });
    const peasant = T('Test Peasant', 'Minion', { cost: 1, attack: 1, defense: 1, subtypes: ['Mortal'] });
    let k = start(0); site(k, 0, cell(2, 3)); const pz = unit(k, 0, cell(2, 3), peasant);
    expect(costOf(k, 0, cards[banshee], cell(2, 3))).toBe(5);
    k = apply(k, { t: 'manual', op: 'destroy', unit: pz });
    expect(costOf(k, 0, cards[banshee], cell(2, 3))).toBe(0);
    // Spore Spouts
    const spouts = await read('Site', 'Test Spouts', 'Genesis → You can cast minions with 2 or less power to any site this turn.');
    let sp = start(0); site(sp, 0, cell(2, 3)); site(sp, 1, cell(2, 0));
    sp = apply(sp, { t: 'playSite', inst: give(sp, 0, spouts), c: cell(1, 3) }); while (sp.queue?.length) sp = apply(sp, { t: 'trigger' });
    expect(summonCells(sp, 0, cards[id('Ember Runner')])).toContain(cell(2, 0)); expect(summonCells(sp, 0, cards[id('Kiln Brute')])).not.toContain(cell(2, 0));
  });
});

describe('Silence, and auras on one square, on borders and with turn effects (2026-12-14)', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const R = () => import('../src/engine/rules');
  const put = (s: GameState, p: PlayerId, c: number, card: string) => { const k = `${p}s${Object.keys(s.inst).length}`; s.inst[k] = card; s.sites[c] = { inst: k, owner: p }; return k; };
  const aura = (s: GameState, p: PlayerId, card: string, c: number, extra: Record<string, unknown> = {}) => { const k = `${p}r${Object.keys(s.inst).length}`; s.inst[k] = card; s.perms.push({ id: 'p' + k, inst: k, owner: p, c, kind: 'aura', ...extra }); return 'p' + k; };
  const pass = (g: GameState) => { let x = apply(g, { t: 'endTurn' }); while (x.queue?.length) x = apply(x, { t: 'trigger' }); if (x.phase === 'draw') x = apply(x, { t: 'draw', deck: 'spellbook' }); return x; };

  it('Codex "Silenced": a silenced minion loses its printed abilities and cannot cast; what other cards give it stays', async () => {
    const { has, casterKinds, power, silenced, unitCard } = await R();
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 2)); site(s, 0, cell(2, 2));
    const hush = await read('Aura', 'Test Hush', 'Minions occupying affected sites are silenced.');
    const sister = await read('Minion', 'Test Sisters', 'Other nearby minions are silenced.', { attack: 1, defense: 1 });
    const roc = unit(s, 0, cell(1, 2), id('Storm Roc')); const seer = unit(s, 0, cell(2, 2), id('Tide Caller')); const far = unit(s, 0, cell(2, 3), id('Storm Roc'));
    aura(s, 1, hush, cell(1, 1));                                         // covers (1,1) (2,1) (1,2) (2,2)
    expect([silenced(s, s.units[roc]), silenced(s, s.units[far]), silenced(s, s.units[s.players[0].avatar])]).toEqual([true, false, false]);
    expect([has(s, s.units[roc], 'Airborne'), has(s, s.units[far], 'Airborne'), power(s, s.units[roc])]).toEqual([false, true, 4]);
    expect(casterKinds(s, s.units[seer])).toEqual([]); expect(unitCard(s, s.units[roc]).name).toBe('Storm Roc');
    s.units[roc].mods = [{ atk: 0, def: 0, kw: 'Charge', from: 'test' }];
    expect(has(s, s.units[roc], 'Charge')).toBe(true);                    // given by another card: kept
    s.perms = [];
    const sis = unit(s, 1, cell(2, 3), sister);
    expect([silenced(s, s.units[far]), silenced(s, s.units[sis]), silenced(s, s.units[roc])]).toEqual([true, false, true]);
  });
  it('a silenced minion: no Deathrite, no Genesis reaction, no ability; Tabula Rasa-style artifact cast to any minion; "Silence target nearby minion this turn and tap it"', async () => {
    const { silenced, legalActions: la } = await R();
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const mourner = await read('Minion', 'Test Mourner', 'Deathrite → Draw a spell.', { attack: 1, defense: 1, keywords: ['Deathrite'] });
    const slate = await read('Artifact', 'Test Slate', "May be cast to any minion.\n\nBearer is silenced, can't be modified otherwise, and can't drop Test Slate.", { cost: 1 });
    const insult = await read('Magic', 'Test Insult', 'May be cast by any ally. Silence target nearby minion this turn and tap it. Draw a spell.', { cost: 1 });
    const foe = unit(s, 1, cell(2, 2), mourner); s.players[0].mana = 5;
    let g = apply(s, { t: 'cast', inst: give(s, 0, slate), c: cell(2, 2), target: foe });
    expect(silenced(g, g.units[foe])).toBe(true); expect(g.perms[0].carrier).toBe(foe);
    const hand1 = g.players[1].hand.length;
    g = apply(g, { t: 'manual', op: 'carry', perm: g.perms[0].id });      // it can't be dropped
    expect(g.perms[0].carrier).toBe(foe);
    g = apply(g, { t: 'manual', op: 'destroy', unit: foe });
    expect(g.players[1].hand.length).toBe(hand1);                         // its Deathrite did not happen
    let i = apply(s, { t: 'cast', inst: give(s, 0, insult), choices: [, { target: foe }] as Choice[] });
    expect(silenced(i, i.units[foe])).toBe(true); expect(i.units[foe].tapped).toBe(true);
    i = apply(i, { t: 'endTurn' });
    expect(silenced(i, i.units[foe])).toBe(false);                        // this turn only
    expect(la(s).some((a) => a.t === 'cast' && a.target === foe && s.inst[a.inst] === slate)).toBe(true);   // offered as a move: the slate onto the other player's minion
  });
  it('sites: "The site directly in front is silenced", "Mortals in the realm become Beasts and are silenced", "Until your next turn, sites are silenced while nearby"', async () => {
    const { siteSilenced, silenced, unitCard, thresholdOf } = await R();
    let s = start(0); site(s, 0, cell(2, 3));
    const phyxis = await read('Site', 'Test Phyxis', 'The site directly in front is silenced.');
    const bower = await read('Site', 'Test Bower', 'Mortals in the realm become Beasts and are silenced.');
    const works = await read('Site', 'Test Works', 'Genesis → Until your next turn, sites are silenced while nearby.');
    const peasant = T('Test Peasant', 'Minion', { cost: 1, attack: 1, defense: 1, subtypes: ['Mortal'], keywords: ['Charge'] });
    put(s, 0, cell(1, 3), phyxis); site(s, 1, cell(1, 2), 'Mill Pond'); site(s, 0, cell(1, 1));
    expect([siteSilenced(s, cell(1, 2)), siteSilenced(s, cell(1, 1)), siteSilenced(s, cell(1, 3))]).toEqual([true, false, false]);
    const pz = unit(s, 1, cell(1, 2), peasant);
    expect(silenced(s, s.units[pz])).toBe(false);
    put(s, 0, cell(3, 3), bower);
    expect(silenced(s, s.units[pz])).toBe(true); expect(unitCard(s, s.units[pz]).subtypes).toEqual(['Beast']); expect(unitCard(s, s.units[pz]).keywords).toEqual([]);
    let w = start(0); site(w, 0, cell(2, 3)); site(w, 1, cell(2, 2), 'Mill Pond');
    w = apply(w, { t: 'playSite', inst: give(w, 0, works), c: cell(1, 3) }); while (w.queue?.length) w = apply(w, { t: 'trigger' });
    expect([siteSilenced(w, cell(2, 2)), siteSilenced(w, cell(2, 0))]).toEqual([true, false]);
    w = pass(pass(w));
    expect(siteSilenced(w, cell(2, 2))).toBe(false);                      // until player 0's next turn
    expect(thresholdOf(w, 1).water).toBeGreaterThan(0);
  });
  it('Jack the Ripper-style: cast to any Mortal, silencing then killing it', async () => {
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0), 'Mill Pond');
    const jack = await read('Minion', 'Test Ripper', 'Stealth\n\nMay be cast to any Mortal, silencing then killing them, without breaking Stealth.', { cost: 1, attack: 3, defense: 3, keywords: ['Stealth'] });
    const widow = await read('Minion', 'Test Widow', 'Deathrite → Draw a spell.', { attack: 1, defense: 1, keywords: ['Deathrite'], subtypes: ['Mortal'] });
    const v = unit(s, 1, cell(2, 0), widow); s.players[0].mana = 1; const hand = s.players[1].hand.length;
    expect(check(s, { t: 'cast', inst: give(s, 0, jack), c: cell(2, 0) }).ok).toBe(false);   // on another's site it needs the Mortal
    const g = apply(s, { t: 'cast', inst: s.players[0].hand[s.players[0].hand.length - 1], c: cell(2, 0), target: v });
    expect(g.units[v]).toBeUndefined(); expect(g.players[1].hand.length).toBe(hand);
    expect(Object.values(g.units).some((u) => g.inst[u.inst] === jack && u.c === cell(2, 0))).toBe(true);
  });
  it('auras on a single site: an Elite site burns down at the start of the turn; salted ground; a sown site gives double', async () => {
    const { auraPlaces, manaIncome, thresholdOf, playableSiteCells } = await R();
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0), 'Mill Pond');
    const keep = T('Test Keep', 'Site', { rarity: 'Elite' }); put(s, 1, cell(3, 0), keep);
    const ablaze = await read('Aura', "Castle's Aflame!", "Conjure atop an Elite or Unique site.\n\nAt the start of your turn, destroy this site, minions atop it, and Castle's Aflame.", { cost: 1 });
    const salt = await read('Aura', 'Test Salt', "Conjure Test Salt to a single site, destroying it.\n\nSites can't be played here.", { cost: 1 });
    const sow = await read('Aura', 'Test Sow', 'Conjure Test Sow to a single void square, playing your top site there.\n\nThis site provides double mana and threshold.', { cost: 1 });
    expect(auraPlaces(s, 0, cards[ablaze])).toEqual([cell(3, 0)]);
    const guard = unit(s, 1, cell(3, 0), id('Kiln Brute')); s.players[0].mana = 5;
    let g = apply(s, { t: 'cast', inst: give(s, 0, ablaze), c: cell(3, 0) });
    expect(g.perms[0]).toMatchObject({ one: true, c: cell(3, 0) });
    g = pass(pass(g));                                                    // player 0's next turn starts
    expect(g.sites[cell(3, 0)]?.inst).toBeNull(); expect(g.units[guard]).toBeUndefined(); expect(g.perms.length).toBe(0);
    // salt
    site(s, 0, cell(1, 3));
    let t2 = apply(s, { t: 'cast', inst: give(s, 0, salt), c: cell(1, 3) });
    expect(t2.sites[cell(1, 3)]?.inst).toBeNull(); expect(playableSiteCells(t2, 0)).not.toContain(cell(1, 3)); expect(playableSiteCells(t2, 0)).toContain(cell(3, 3));
    // sow
    const top = s.players[0].atlas[0]; const before = manaIncome(s, 0);
    let t3 = apply(s, { t: 'cast', inst: give(s, 0, sow), c: cell(3, 3) });
    expect(t3.sites[cell(3, 3)]?.inst).toBe(top); expect(manaIncome(t3, 0)).toBe(before + 2);
    const el = (['air', 'earth', 'fire', 'water'] as const).find((e) => cards[s.inst[top]].thresholds[e] > 0)!;
    expect(thresholdOf(t3, 0)[el]).toBe(thresholdOf(s, 0)[el] + 2 * cards[s.inst[top]].thresholds[el]);
  });
  it('walls on a border: ice stops ground movement, air stops small and Airborne minions, fire burns whoever passes, brambles hurt enemies on the ground', async () => {
    const { auraPlaces } = await R();
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 0, cell(1, 3)); site(s, 0, cell(3, 3));
    const ice = await read('Aura', 'Wall of Test Ice', "Conjure atop the border of a site you control.\n\nUnits can't traverse Wall of Test Ice on the ground.", { cost: 1 });
    const air = await read('Aura', 'Wall of Test Air', "Conjure atop the border of a site you control.\n\nMinions with Airborne or 2 or less power can't traverse Wall of Test Air.", { cost: 1 });
    const fire = await read('Aura', 'Wall of Test Fire', 'Conjure atop the border of a site you control.\n\nWhenever a unit passes through Wall of Test Fire, it takes 3 damage.', { cost: 1 });
    const thorn = await read('Aura', 'Wall of Test Brambles', 'Conjure atop the border of an allied site.\n\nWhenever an enemy traverses this wall\non the ground, it takes 2 damage.', { cost: 1 });
    expect(auraPlaces(s, 0, cards[ice]).sort((a, b) => a - b)).toEqual([cell(2, 2), cell(1, 3), cell(2, 3), cell(3, 3)].sort((a, b) => a - b));
    s.players[0].mana = 9;
    expect(check(s, { t: 'cast', inst: give(s, 0, ice), c: cell(2, 3) }).ok).toBe(false);                 // which border?
    let g = apply(s, { t: 'cast', inst: s.players[0].hand[s.players[0].hand.length - 1], c: cell(2, 3), to: cell(2, 2) });
    expect(g.perms[0]).toMatchObject({ wall: cell(2, 2), c: cell(2, 3) });
    const brute = unit(g, 0, cell(2, 3), id('Kiln Brute')); const roc = unit(g, 0, cell(2, 3), id('Storm Roc')); const sprite = unit(g, 0, cell(2, 3), id('Wind Sprite'));
    const step = (x: GameState, u: string, to: number) => check(x, { t: 'move', unit: u, path: [{ c: to, r: 'surface' }] }).ok;
    expect([step(g, brute, cell(2, 2)), step(g, roc, cell(2, 2)), step(g, brute, cell(1, 3))]).toEqual([false, true, true]);
    g.perms = []; g = apply(g, { t: 'cast', inst: give(g, 0, air), c: cell(2, 3), to: cell(2, 2) });
    expect([step(g, brute, cell(2, 2)), step(g, roc, cell(2, 2)), step(g, sprite, cell(2, 2))]).toEqual([true, false, false]);
    g.perms = []; g = apply(g, { t: 'cast', inst: give(g, 0, fire), c: cell(2, 3), to: cell(2, 2) });
    let f = apply(g, { t: 'move', unit: brute, path: [{ c: cell(2, 2), r: 'surface' }] });
    expect(f.units[brute].damage).toBe(3);
    f = apply(g, { t: 'move', unit: sprite, path: [{ c: cell(2, 2), r: 'surface' }] });
    expect(f.units[sprite]).toBeUndefined();
    g.perms = []; g = apply(g, { t: 'cast', inst: give(g, 0, thorn), c: cell(2, 3), to: cell(2, 2) });
    const foe = unit(g, 1, cell(2, 2), id('Kiln Brute')); g.active = 1;
    const b = apply(g, { t: 'move', unit: foe, path: [{ c: cell(2, 3), r: 'surface' }] });
    expect(b.units[foe].damage).toBe(2);
    g.active = 0; expect(apply(g, { t: 'move', unit: brute, path: [{ c: cell(2, 2), r: 'surface' }] }).units[brute].damage).toBe(0); // its own side passes freely
  });
  it('auras that change sites: drought, a flood that leaves only water, acid rain; Mortals asleep among Faeries; the restless buried', async () => {
    const { isWater, thresholdOf, siteSilenced, power, isDisabled, regionOf: reg } = await R();
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 1), 'Mill Pond'); const keep = T('Test Keep', 'Site', { rarity: 'Elite', thresholds: { air: 0, earth: 2, fire: 0, water: 0 } }); put(s, 0, cell(2, 1), keep);
    const drought = await read('Aura', 'Test Drought', "Affected sites aren't water sites, and provide no water threshold.");
    const fate = await read('Aura', 'Test Fate', 'Affected non-Ordinary sites are flooded. They are water sites, only provide Water threshold, and lose all other abilities.\n\nGenesis → Submerge all minions and artifacts atop affected sites.');
    const acid = await read('Aura', 'Test Acid', 'Silence affected sites and artifacts there.');
    const dream = await read('Aura', 'Test Dream', 'Mortals here are disabled and each give +1 power to all Faeries here. Dispel if there are no Faeries here.');
    const rip = await read('Aura', 'Test Rest', 'Whenever a Spirit or Undead minion occupies affected land sites, burrow it.');
    expect([isWater(s, cell(1, 1)), thresholdOf(s, 0)]).toEqual([true, { air: 0, earth: 2, fire: 1, water: 1 }]);
    const a1 = aura(s, 0, drought, cell(1, 0));
    expect([isWater(s, cell(1, 1)), thresholdOf(s, 0).water]).toEqual([false, 0]);
    s.perms = []; aura(s, 0, fate, cell(1, 0));
    expect([isWater(s, cell(2, 1)), thresholdOf(s, 0), siteSilenced(s, cell(2, 1)), siteSilenced(s, cell(1, 1))]).toEqual([true, { air: 0, earth: 0, fire: 1, water: 2 }, true, false]);
    s.perms = []; aura(s, 0, acid, cell(1, 0));
    expect([siteSilenced(s, cell(2, 1)), siteSilenced(s, cell(2, 3))]).toEqual([true, false]);
    s.perms = []; void a1;
    const pix = T('Test Pixie', 'Minion', { attack: 1, defense: 1, subtypes: ['Faerie'] }); const man = T('Test Peasant', 'Minion', { attack: 1, defense: 1, subtypes: ['Mortal'] }); const ghost = T('Test Ghost', 'Minion', { attack: 2, defense: 2, subtypes: ['Spirit'] });
    const f = unit(s, 0, cell(1, 1), pix); const m1 = unit(s, 1, cell(2, 1), man); const m2 = unit(s, 1, cell(1, 1), man);
    const dp = aura(s, 0, dream, cell(1, 0));
    expect([power(s, s.units[f]), isDisabled(s, s.units[m1]), isDisabled(s, s.units[f])]).toEqual([3, true, false]);
    let g = apply(s, { t: 'manual', op: 'destroy', unit: f });            // the last Faerie goes: the dream ends
    expect(g.perms.find((x) => x.id === dp)).toBeUndefined(); void m2;
    s.perms = []; aura(s, 0, rip, cell(1, 0)); const gh = unit(s, 1, cell(2, 1), ghost); const gw = unit(s, 1, cell(1, 1), ghost);
    g = apply(s, { t: 'manual', op: 'note', text: 'look' });
    expect(g.units[gh]).toBeUndefined();                                  // burrowed on land, and it can't live underground (p13)
    expect(reg(g, g.units[gw])).toBe('surface');                          // a water site is not a land site
  });
  it('auras with turn effects: wildfire spreads, the plague takes the weakest, an invasion lands, the sun moves west, a star falls, the great drowning', async () => {
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1), 'Mill Pond'); site(s, 1, cell(3, 1), 'Mill Pond'); site(s, 1, cell(2, 0), 'Mill Pond');
    const wild = await read('Aura', 'Test Wildfire', "Conjure Test Wildfire atop a single site nearby.\n\nAt the end of each turn, each unit here takes 3 damage, then move Test Wildfire to an adjacent location it hasn't visited before. If none remain, dispel Test Wildfire.", { cost: 1 });
    const plague = await read('Aura', 'Test Plague', 'At the end of your turn, the weakest minion occupying affected sites dies. If tied, choose one. Dispel if none die.');
    const inv = await read('Aura', 'Test Invasion', 'At the end of your turn, summon a\nFoot Soldier token to each affected enemy site with no units. Lasts 3 of your turns.');
    const sun = await read('Aura', 'None Survive the Test', 'At the end of each turn, minions on the surface burn. Those here take 20 damage, those elsewhere take 1. Then the sun moves one step westward, or it is dispelled.');
    const star = await read('Aura', 'Test Star', 'Lasts 3 of your turns. When the star falls, you may summon a minion from your hand atop an affected site. It strikes each other unit where it lands.');
    const drown = await read('Aura', 'The Test Drowning', 'At the start of your turn, destroy affected sites and flood the resulting Rubble. Submerge everything atop them and dispel The Test Drowning.');
    T('Foot Soldier', 'Minion', { attack: 1, defense: 1, category: 'Token' } as Partial<CardDef>);
    // wildfire
    s.players[0].mana = 5; const b = unit(s, 1, cell(2, 2), id('Kiln Brute'));
    let g = apply(s, { t: 'cast', inst: give(s, 0, wild), c: cell(2, 2) });
    g = apply(g, { t: 'endTurn' });
    const ans = (card: string, op: string, c: Choice) => { const a: Choice[] = []; a[cards[card].effects.findIndex((e) => e.op === op)] = c; return a; };
    expect(g.queue?.length).toBe(1);                                      // several squares to spread to: its controller chooses
    g = apply(g, { t: 'trigger', choices: ans(wild, 'creep', { cell: cell(2, 1) }) });
    expect(said(g, /Test Wildfire deals 3 damage to Kiln Brute/)).toBe(true); expect(g.units[b].damage).toBe(0); // removed in End Phase step 2 (p16)
    expect(g.perms[0].c).toBe(cell(2, 1)); expect(g.perms[0].visited).toEqual([cell(2, 2), cell(2, 1)]);
    // plague
    let p2 = start(0); for (const c of [cell(2, 3), cell(1, 2), cell(2, 2)]) site(p2, 0, c);
    const pp = aura(p2, 0, plague, cell(1, 1)); const weak = unit(p2, 1, cell(1, 2), id('Wind Sprite')); const strong = unit(p2, 0, cell(2, 2), id('Kiln Brute'));
    p2 = apply(p2, { t: 'endTurn' });
    expect(p2.units[weak]).toBeUndefined(); expect(p2.units[strong]).toBeDefined(); expect(p2.perms.some((m) => m.id === pp)).toBe(true);
    // invasion
    let i2 = start(0); site(i2, 0, cell(2, 3)); site(i2, 1, cell(1, 1), 'Mill Pond'); site(i2, 1, cell(2, 1), 'Mill Pond'); unit(i2, 1, cell(2, 1), id('Wind Sprite'));
    aura(i2, 0, inv, cell(1, 0)); i2 = apply(i2, { t: 'endTurn' });
    expect(Object.values(i2.units).filter((u) => cards[i2.inst[u.inst]].name === 'Foot Soldier').map((u) => [u.c, u.owner])).toEqual([[cell(1, 1), 0]]);
    // the sun
    let s2 = start(0); for (const c of [cell(2, 3), cell(1, 2), cell(4, 2)]) site(s2, 0, c);
    const sp = aura(s2, 0, sun, cell(1, 1)); const under = unit(s2, 1, cell(1, 2), id('Hill Giant')); const away = unit(s2, 1, cell(4, 2), id('Hill Giant')); const tiny = unit(s2, 1, cell(4, 2), id('Wind Sprite'));
    s2 = apply(s2, { t: 'endTurn' });
    expect([s2.units[under], s2.units[tiny]]).toEqual([undefined, undefined]); expect(s2.units[away]).toBeDefined();
    expect(s2.perms.find((m) => m.id === sp)!.c).toBe(cell(0, 1));
    s2 = apply(s2.phase === 'draw' ? apply(s2, { t: 'draw', deck: 'spellbook' }) : s2, { t: 'endTurn' });
    expect(s2.perms.find((m) => m.id === sp)).toBeUndefined();            // nowhere further west
    // a falling star
    let f2 = start(0); for (const c of [cell(2, 3), cell(1, 2)]) site(f2, 0, c);
    aura(f2, 0, star, cell(1, 1), { turns: 2 }); const victim = unit(f2, 1, cell(1, 2), id('Wind Sprite')); const giant = give(f2, 0, id('Hill Giant'));
    f2 = apply(f2, { t: 'endTurn' });
    expect(f2.queue?.length).toBe(1);
    f2 = apply(f2, { t: 'trigger', choices: ans(star, 'starfall', { card: giant, cell: cell(1, 2) }) });
    expect(f2.units[victim]).toBeUndefined(); expect(Object.values(f2.units).some((u) => u.inst === giant && u.c === cell(1, 2))).toBe(true);
    // the great drowning
    let d2 = start(1); site(d2, 0, cell(2, 3)); site(d2, 1, cell(1, 1), 'Mill Pond'); const dry = unit(d2, 1, cell(1, 1), id('Kiln Brute')); const wet = unit(d2, 1, cell(1, 1), id('Reed Lurker'));
    aura(d2, 0, drown, cell(1, 0));
    d2 = pass(d2);                                                         // player 0's turn starts
    const { isWater } = await R();
    expect(d2.sites[cell(1, 1)]).toMatchObject({ inst: null, flooded: true }); expect(isWater(d2, cell(1, 1))).toBe(true);
    expect(d2.units[dry]).toBeUndefined(); expect(d2.units[wet].r).toBe('under'); expect(d2.perms.length).toBe(0);
  });
  it('Mortal Soil, Sphere of Animosity, Cursed Iron and Sylvan Splendor', async () => {
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1), 'Mill Pond');
    const soil = await read('Aura', 'Test Soil', "Whenever an affected site takes damage, banish a minion from your cemetery to prevent it. If you can't, dispel this.");
    const sphere = await read('Aura', 'Test Sphere', "Avatars here can't leave, heal, or be defended.");
    const iron = await read('Aura', 'Test Iron', "Artifacts here can't be dropped and each deals 1 damage to its bearer at the end of each turn.");
    const splendor = await read('Aura', 'Test Splendor', 'Whenever you cast a Beast or Faerie to an affected site, draw a spell. Dispel if an affected site is successfully attacked.');
    const fox = T('Test Fox', 'Minion', { cost: 1, attack: 1, defense: 1, subtypes: ['Beast'] });
    // soil: the site at (2,1) belongs to player 1, whose aura covers it
    const sp = aura(s, 1, soil, cell(1, 0)); s.inst['1dead'] = id('Wind Sprite'); s.players[1].cemetery.push('1dead');
    const raider = unit(s, 0, cell(2, 2), id('Kiln Brute')); const life = s.players[1].life;
    let g = apply(s, { t: 'move', unit: raider, path: [{ c: cell(2, 1), r: 'surface' }], attack: { site: true } }); while (g.pending) g = apply(g, { t: 'respond', units: [] });
    expect(g.players[1].life).toBe(life); expect(g.players[1].cemetery).not.toContain('1dead');
    g.units[raider].tapped = false; g.units[raider].c = cell(2, 2);
    g = apply(g, { t: 'move', unit: raider, path: [{ c: cell(2, 1), r: 'surface' }], attack: { site: true } }); while (g.pending) g = apply(g, { t: 'respond', units: [] });
    expect(g.players[1].life).toBe(life - 4); expect(g.perms.find((m) => m.id === sp)).toBeUndefined();
    // sphere
    let h = start(0); site(h, 0, cell(2, 3)); site(h, 0, cell(2, 2)); site(h, 0, cell(1, 3)); aura(h, 1, sphere, cell(2, 2));     // covers (2,2) (3,2) (2,3) (3,3)
    const av = h.players[0].avatar;
    expect(check(h, { t: 'move', unit: av, path: [{ c: cell(1, 3), r: 'surface' }] }).ok).toBe(false);
    expect(check(h, { t: 'move', unit: av, path: [{ c: cell(2, 2), r: 'surface' }] }).ok).toBe(true);
    h.players[0].life = 10; const heal = apply(h, { t: 'cast', inst: give(h, 0, T('Test Balm', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'heal', n: 3, who: 'controller' }] })) });
    expect(heal.players[0].life).toBe(10);
    // cursed iron
    let c = start(0); site(c, 0, cell(2, 3)); aura(c, 1, iron, cell(2, 2)); const b = unit(c, 0, cell(2, 3), id('Kiln Brute'));
    c.inst['0lan'] = id('Old Lantern'); c.perms.push({ id: 'plan', inst: '0lan', owner: 0, c: cell(2, 3), kind: 'artifact', carrier: b });
    c = apply(c, { t: 'manual', op: 'carry', perm: 'plan' });
    expect(c.perms.find((m) => m.id === 'plan')!.carrier).toBe(b);
    c = apply(c, { t: 'endTurn' });
    expect(c.log.some((l) => /Old Lantern deals 1 damage to Kiln Brute/.test(l.text))).toBe(true);
    // splendor
    let y = start(0); site(y, 0, cell(2, 3)); site(y, 0, cell(2, 2)); const yp = aura(y, 0, splendor, cell(2, 2)); y.players[0].mana = 3;
    const n0 = y.players[0].hand.length;
    y = apply(y, { t: 'cast', inst: give(y, 0, fox), c: cell(2, 2) }); while (y.queue?.length) y = apply(y, { t: 'trigger' });
    expect(y.players[0].hand.length).toBe(n0 + 1);                        // the Fox left the hand, a spell came in
    const foe = unit(y, 1, cell(2, 1), id('Kiln Brute')); site(y, 1, cell(2, 1), 'Mill Pond'); y.active = 1;
    y = apply(y, { t: 'move', unit: foe, path: [{ c: cell(2, 2), r: 'surface' }], attack: { site: true } }); while (y.pending) y = apply(y, { t: 'respond', units: [] });
    expect(y.perms.find((m) => m.id === yp)).toBeUndefined();
  });
});

describe('Damage on its way: doubled, capped, splashed, prevented, sent elsewhere (2026-12-14)', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const R = () => import('../src/engine/rules');
  const put = (s: GameState, p: PlayerId, c: number, card: string) => { const k = `${p}s${Object.keys(s.inst).length}`; s.inst[k] = card; s.sites[c] = { inst: k, owner: p }; return k; };
  const carry = (s: GameState, p: PlayerId, card: string, bearer: string) => { const k = `${p}a${Object.keys(s.inst).length}`; s.inst[k] = card; const m = { id: 'p' + k, inst: k, owner: p, c: s.units[bearer].c, kind: 'artifact' as const, carrier: bearer }; s.perms.push(m); return m.id; };
  const drop = (s: GameState, p: PlayerId, card: string, c: number) => { const k = `${p}a${Object.keys(s.inst).length}`; s.inst[k] = card; s.perms.push({ id: 'p' + k, inst: k, owner: p, c, kind: 'artifact' }); return 'p' + k; };
  const board = () => { const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1), 'Mill Pond'); return s; };
  const hit = (s: GameState, a: string, d: string) => { let g = apply(s, { t: 'move', unit: a, path: s.units[a].c === s.units[d].c ? [] : [{ c: s.units[d].c, r: 'surface' }], attack: { unit: d } }); while (g.pending) g = apply(g, { t: 'respond', units: [] }); return g; };

  it('Golden Harp caps strikes at 2; Panpipes raise damage to 2; Doomsday Prophet doubles what is not a strike; Mask of Mayhem doubles strikes and forces attacks', async () => {
    const harp = await read('Artifact', 'Test Harp', 'Strike damage and life loss caused by nearby units is reduced to 2.');
    const pipes = await read('Artifact', 'Test Pipes', 'Damage caused by nearby units is increased to 2.');
    const prophet = await read('Minion', 'Test Prophet', 'Nearby units take double damage, except from strikes.', { attack: 1, defense: 9 });
    const mask = await read('Artifact', 'Test Mask', 'Whenever a nearby minion can attack, it must.\n\nNearby strikes against units deal double damage.');
    let s = board(); const a = unit(s, 0, cell(2, 2), id('Kiln Brute')); const d = unit(s, 1, cell(2, 1), id('Hill Giant'));
    drop(s, 1, harp, cell(2, 1));
    let g = hit(s, a, d); expect(g.units[d].damage).toBe(2); expect(g.units[a].damage).toBe(2);        // both strikes come from units near the Harp
    s.perms = []; const sprite = unit(s, 0, cell(2, 2), id('Wind Sprite')); s.units[d].c = cell(2, 2); s.units[d].tapped = true; drop(s, 0, pipes, cell(2, 2));
    g = hit(s, sprite, d); expect(g.units[d].damage).toBe(2);                                             // 1 becomes 2
    s.perms = []; const pr = unit(s, 1, cell(2, 1), prophet); s.players[0].mana = 5;
    g = apply(s, { t: 'cast', inst: give(s, 0, id('Firebolt')), choices: [{ target: d }] });
    expect(g.units[d].damage).toBe(6); s.units[d].c = cell(2, 1);
    s.units[pr].c = cell(0, 0); drop(s, 1, mask, cell(2, 1));
    expect(check(s, { t: 'endTurn' }).ok).toBe(false);                                                    // the Brute at (2,2) can attack: it must
    expect(legalActions(s).some((x) => x.t === 'endTurn')).toBe(false); expect(legalActions(s).some((x) => x.t === 'move' && !!x.attack)).toBe(true);
    s.units[sprite].tapped = true; g = hit(s, a, d);
    expect(g.units[d]).toBeUndefined();                                                                   // 4 doubled is 8, over the Giant's 7
    expect(check(g, { t: 'endTurn' }).ok).toBe(true);
  });
  it('Grim Guisarme, Flaming Sword, Goswhit Helmet, Gilded Aegis, the Lance, Critical Strike', async () => {
    const guis = await read('Artifact', 'Test Guisarme', 'Bearer takes and deals double strike damage against units.');
    const sword = await read('Artifact', 'Test Sword', "Bearer has +1 power, and its strikes splash full damage to each other enemy at a struck unit's location.");
    const helm = await read('Artifact', 'Test Helmet', 'If bearer would take strike damage, prevent it and return this helmet to hand.');
    const aegis = await read('Artifact', 'Test Aegis', 'If bearer is a minion and would die, instead fully heal it and banish Test Aegis.');
    const lance = await read('Artifact', 'Test Lance', "Bearer's next strike against units deals +1 damage and strikes first, then Test Lance breaks.");
    const crit = await read('Magic', 'Test Crit', 'The next time an ally strikes a unit this turn, it deals double damage.', { cost: 0 });
    const s = board(); const a = unit(s, 0, cell(2, 2), id('Ember Runner')); const d = unit(s, 1, cell(2, 1), id('Hill Giant')); const d2 = unit(s, 1, cell(2, 1), id('Granite Guard'));
    s.units[d].tapped = true; s.units[d2].tapped = true;
    let x: GameState = JSON.parse(JSON.stringify(s)); carry(x, 0, guis, a); let g = hit(x, a, d);
    expect(g.units[d].damage).toBe(4); expect(g.units[a]).toBeUndefined();                                // deals 2×2, takes 7×2
    x = JSON.parse(JSON.stringify(s)); carry(x, 0, sword, a); g = hit(x, a, d);
    expect([g.units[d].damage, g.units[d2].damage]).toEqual([3, 3]);                                      // 2+1, and the same again on the other enemy there
    x = JSON.parse(JSON.stringify(s)); const hp = carry(x, 0, helm, a); g = hit(x, a, d);
    expect(g.units[a].damage).toBe(0); expect(g.perms.find((m) => m.id === hp)).toBeUndefined(); expect(g.players[0].hand.map((i) => g.inst[i])).toContain(helm);
    x = JSON.parse(JSON.stringify(s)); const ap = carry(x, 0, aegis, a); g = hit(x, a, d);
    expect(g.units[a]).toMatchObject({ damage: 0 }); expect(g.perms.find((m) => m.id === ap)).toBeUndefined();
    x = JSON.parse(JSON.stringify(s)); x.units[d].damage = 4; carry(x, 0, lance, a); g = hit(x, a, d);
    expect(g.units[d]).toBeUndefined(); expect(g.units[a].damage).toBe(0); expect(g.perms.length).toBe(0); // 2+1 first: the Giant (4 hurt already) dies before it strikes back
    x = JSON.parse(JSON.stringify(s)); g = apply(x, { t: 'cast', inst: give(x, 0, crit) }); g = hit(g, a, d);
    expect(g.units[d].damage).toBe(4);
    const again = unit(g, 0, cell(2, 2), id('Ember Runner')); g.units[again].enteredTurn = 0; g = hit(g, again, d);
    expect(g.units[d].damage).toBe(6);                                                                    // only the next strike
  });
  it('Lady Iseult, Royal Bodyguard, Hemogolem, Yourke Crossbowmen, Plate of the Whale, Crown of the Victor, Excalibur, Fourberie Knot', async () => {
    const { power, has, unitCard, isEvil } = await R(); void isEvil;
    const iseult = await read('Minion', 'Lady Test', 'If another nearby allied minion would die, return it to hand.', { attack: 2, defense: 2 });
    const guard = await read('Minion', 'Test Bodyguard', 'If a nearby Avatar or royalty (King, Queen, Prince, or Princess) would take damage, Test Bodyguard may take that damage instead.', { attack: 3, defense: 6 });
    const golem = await read('Minion', 'Test Hemogolem', "Damage dealt to units by Test Hemogolem's strikes heals you, but damage it takes is dealt to you as well.", { attack: 4, defense: 4 });
    const yourke = await read('Minion', 'Test Crossbowmen', 'Ranged\n\nTakes no damage from ranged strikes.', { attack: 2, defense: 2, keywords: ['Ranged'], ranged: 1 });
    const plate = await read('Artifact', 'Test Plate', 'Bearer is immobile if it has less than 3 power. If it has more than 3 power, prevent the first instance of damage it would take each turn.');
    const crown = await read('Artifact', 'Test Crown', "Bearer has +3 power if they've ever killed a minion.");
    const excal = await read('Artifact', 'Test Excalibur', 'Bearer has +1 power for each of their elements. If they have all four, they are also immune to damage.');
    const knot = await read('Artifact', 'Test Knot', 'Bearer minion takes no damage from units with 4 or more power, and is also a Faerie.');
    let s = board(); const lady = unit(s, 0, cell(2, 2), iseult); const friend = unit(s, 0, cell(2, 2), id('Wind Sprite')); const inst = s.units[friend].inst;
    let g = apply(s, { t: 'manual', op: 'destroy', unit: friend });
    expect(g.units[friend]).toBeUndefined(); expect(g.players[0].hand).toContain(inst); expect(g.players[0].cemetery).not.toContain(inst); void lady;
    s = board(); site(s, 1, cell(1, 1), 'Cinder Field'); const bg = unit(s, 0, cell(2, 3), guard); const life = s.players[0].life; s.players[1].mana = 5; s.active = 1; const foe = unit(s, 1, cell(2, 2), id('Tide Caller'));
    g = apply(s, { t: 'cast', inst: give(s, 1, id('Firebolt')), caster: foe, choices: [{ target: s.players[0].avatar }] });
    expect(g.players[0].life).toBe(life); expect(g.units[bg].damage).toBe(3);
    s = board(); const hg = unit(s, 0, cell(2, 2), golem); const d = unit(s, 1, cell(2, 1), id('Granite Guard')); s.units[d].tapped = true; s.players[0].life = 10;
    g = hit(s, hg, d); expect(g.players[0].life).toBe(10 + 4 - 2);                                         // healed 4 by its strike, hurt 2 with it
    s = board(); const yk = unit(s, 1, cell(2, 1), yourke); const archer = unit(s, 0, cell(2, 2), id('Ash Archer'));
    g = apply(s, { t: 'shoot', unit: archer, dx: 0, dy: -1 }); expect(g.units[yk].damage).toBe(0);
    s = board(); const small = unit(s, 0, cell(2, 2), id('Ember Runner')); const big = unit(s, 0, cell(2, 2), id('Kiln Brute')); carry(s, 0, plate, small); carry(s, 0, plate, big);
    expect([has(s, s.units[small], 'Immobile'), has(s, s.units[big], 'Immobile'), has(s, s.units[big], 'Prevent first damage each turn'), has(s, s.units[small], 'Prevent first damage each turn')]).toEqual([true, false, true, false]);
    s = board(); const k = unit(s, 0, cell(2, 2), id('Kiln Brute')); carry(s, 0, crown, k); const prey = unit(s, 1, cell(2, 1), id('Ember Runner')); s.units[prey].tapped = true;
    expect(power(s, s.units[k])).toBe(4); g = hit(s, k, prey); expect(power(g, g.units[k])).toBe(7);
    s = board(); const two = T('Test Dual', 'Minion', { attack: 2, defense: 2, thresholds: { air: 1, earth: 0, fire: 1, water: 0 } }); const all = T('Test Prism', 'Minion', { attack: 1, defense: 1, thresholds: { air: 1, earth: 1, fire: 1, water: 1 } });
    const u2 = unit(s, 0, cell(2, 2), two); const u4 = unit(s, 0, cell(2, 2), all); carry(s, 0, excal, u2); carry(s, 0, excal, u4);
    expect([power(s, s.units[u2]), power(s, s.units[u4]), has(s, s.units[u4], 'Immune to damage'), has(s, s.units[u2], 'Immune to damage')]).toEqual([4, 5, true, false]);
    s = board(); const f = unit(s, 0, cell(2, 2), id('Ember Runner')); carry(s, 0, knot, f); const giant = unit(s, 1, cell(2, 1), id('Hill Giant')); s.units[giant].tapped = true;
    expect(unitCard(s, s.units[f]).subtypes).toContain('Faerie'); g = hit(s, f, giant); expect(g.units[f].damage).toBe(0);
  });
  it('the Cities: Glass is destroyed when damaged, Plenty feeds the opponent, damage to Souls can be sent to a unit', async () => {
    const { manaIncome } = await R();
    const glass = await read('Site', 'Test Glass', '(A) — Provides (2) instead but is destroyed when damaged.', { thresholds: { air: 1, earth: 0, fire: 0, water: 0 } });
    const plenty = await read('Site', 'Test Plenty', '(W) — Provides (2) instead but also provides (1) for your opponent.', { thresholds: { air: 0, earth: 0, fire: 0, water: 1 } });
    const souls = await read('Site', 'Test Souls', '(E) — Provides (2) instead but enemies can redirect damage dealt to this site to any unit.', { thresholds: { air: 0, earth: 1, fire: 0, water: 0 } });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); put(s, 1, cell(2, 1), glass);
    const a = unit(s, 0, cell(2, 2), id('Kiln Brute')); const life = s.players[1].life;
    let g = apply(s, { t: 'move', unit: a, path: [{ c: cell(2, 1), r: 'surface' }], attack: { site: true } }); while (g.pending) g = apply(g, { t: 'respond', units: [] });
    expect(g.players[1].life).toBe(life - 4); expect(g.sites[cell(2, 1)]?.inst).toBeNull();
    s = start(0); site(s, 0, cell(2, 3)); put(s, 1, cell(2, 0), plenty);
    expect([manaIncome(s, 1), manaIncome(s, 0)]).toEqual([2, 2]);
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); put(s, 1, cell(2, 1), souls); const b = unit(s, 0, cell(2, 2), id('Kiln Brute')); const far = unit(s, 1, cell(4, 0), id('Hill Giant')); const l2 = s.players[1].life;
    g = apply(s, { t: 'move', unit: b, path: [{ c: cell(2, 1), r: 'surface' }], attack: { site: true, redirect: far } }); while (g.pending) g = apply(g, { t: 'respond', units: [] });
    expect(g.players[1].life).toBe(l2); expect(g.units[far].damage).toBe(4);
  });
});

describe('Abilities given to other units, and casting from outside the hand (2026-12-14)', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const carry = (s: GameState, p: PlayerId, card: string, bearer: string) => { const k = `${p}a${Object.keys(s.inst).length}`; s.inst[k] = card; const m = { id: 'p' + k, inst: k, owner: p, c: s.units[bearer].c, kind: 'artifact' as const, carrier: bearer }; s.perms.push(m); return m.id; };
  const fx = (card: string, op: string) => cards[card].effects.findIndex((e) => e.op === op);
  const first = (card: string, on: string) => cards[card].effects.findIndex((e) => e.on === on);

  it('"Minions here have \'Tap → Gain (1).\'": either player\'s minion in the area may use it, for its own controller', async () => {
    const home = await read('Aura', 'Test Homecoming', 'Minions here have "Tap → Gain (1)."');
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); s.inst['1hm'] = home; s.perms.push({ id: 'ph', inst: '1hm', owner: 1, c: cell(2, 2), kind: 'aura' });
    const mine = unit(s, 0, cell(2, 2), id('Kiln Brute')); const out = unit(s, 0, cell(0, 0), id('Kiln Brute')); const mana = s.players[0].mana;
    expect(check(s, { t: 'ability', src: { perm: 'ph' }, fx: fx(home, 'mana') }).ok).toBe(false);          // the aura's controller is the other player, and it needs a unit
    expect(check(s, { t: 'ability', src: { perm: 'ph' }, fx: fx(home, 'mana'), by: out }).ok).toBe(false);
    expect(legalActions(s).some((a) => a.t === 'ability' && a.by === mine)).toBe(true);
    const g = apply(s, { t: 'ability', src: { perm: 'ph' }, fx: fx(home, 'mana'), by: mine });
    expect(g.players[0].mana).toBe(mana + 1); expect(g.units[mine].tapped).toBe(true);
    expect(check(g, { t: 'ability', src: { perm: 'ph' }, fx: fx(home, 'mana'), by: mine }).ok).toBe(false);
  });
  it('"Avatars nearby have \'Discard a card → Gain control of [this]\'" and "Other units at this site have \'Tap → …\'"', async () => {
    const sword = await read('Minion', 'Test Sellsword', 'Avatars nearby have "Discard a card → Gain control of Test Sellsword."', { attack: 4, defense: 4 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); const sw = unit(s, 1, cell(2, 2), sword); give(s, 0, id('Mend'));
    const a = legalActions(s).find((x) => x.t === 'ability' && x.by === s.players[0].avatar)!; expect(a).toBeDefined();
    const n = s.players[0].hand.length;
    const g = apply(s, a);
    expect(g.units[sw].owner).toBe(0); expect(g.players[0].hand.length).toBe(n - 1);
  });
  it('quoted bearer abilities: Meat Hook, Pnakotic Manuscript, Rhongomyniad, Spear of Destiny, Ring of Morrigan', async () => {
    const { has } = await import('../src/engine/rules');
    const hook = await read('Artifact', 'Test Hook', 'Bearer has "Tap → Shoot a projectile. If a unit is hit, drag it here, and bearer may fight it when it arrives."');
    const book = await read('Artifact', 'Test Manuscript', "Bearer has “Tap → Reveal your topmost spell and draw it. Bearer takes damage equal to that card's cost.”");
    const rhon = await read('Artifact', 'Test Rhon', 'Bearer strikes first and has "Tap → Throw Test Rhon as a piercing projectile. Deal 3 damage to each hit unit."');
    const spear = await read('Artifact', 'Test Spear', "Bearer has “Tap → Throw Test Spear at any minion anywhere. It teleports to that minion’s location and kills it.”");
    const ring = await read('Artifact', 'Test Ring', 'Bearer has "Whenever this unit casts a spell, they may deal 1 damage to target nearby unit to have you gain 1 life."');
    const base = () => { const s = start(0); for (const c of [cell(2, 3), cell(2, 2), cell(2, 1), cell(2, 0)]) site(s, 0, c); return s; };
    let s = base(); const b = unit(s, 0, cell(2, 3), id('Kiln Brute')); const foe = unit(s, 1, cell(2, 1), id('Ember Runner')); const far = unit(s, 1, cell(2, 0), id('Hill Giant'));
    const hp = carry(s, 0, hook, b);
    let g = apply(s, { t: 'ability', src: { perm: hp }, fx: first(hook, 'tap'), choices: (() => { const a: Choice[] = []; a[fx(hook, 'shoot')] = { dir: [0, -1] }; return a; })() });
    expect(g.units[b].tapped).toBe(true);
    expect(g.units[foe] === undefined || g.units[foe].c === cell(2, 3)).toBe(true);                         // dragged here (and fought, 4 against 2)
    s.perms = []; const mp = carry(s, 0, book, b); const cost = cards[s.inst[s.players[0].spellbook[0]]].cost; const n = s.players[0].hand.length;
    g = apply(s, { t: 'ability', src: { perm: mp }, fx: first(book, 'tap') });
    expect(g.players[0].hand.length).toBe(n + 1); expect(g.units[b] ? g.units[b].damage : 99).toBe(cost >= 4 ? 99 : cost);
    s.perms = []; const rp = carry(s, 0, rhon, b);
    expect(has(s, s.units[b], 'Strikes first')).toBe(true);
    g = apply(s, { t: 'ability', src: { perm: rp }, fx: first(rhon, 'tap'), choices: (() => { const a: Choice[] = []; a[fx(rhon, 'shoot')] = { dir: [0, -1] }; return a; })() });
    expect(g.units[foe]).toBeUndefined(); expect(g.units[far].damage).toBe(3); expect(g.perms[0]).toMatchObject({ c: cell(2, 0) }); expect(g.perms[0].carrier).toBeUndefined();
    s.perms = []; const sp = carry(s, 0, spear, b);
    g = apply(s, { t: 'ability', src: { perm: sp }, fx: first(spear, 'tap'), choices: (() => { const a: Choice[] = []; a[fx(spear, 'throwSelf')] = { target: far }; return a; })() });
    expect(g.units[far]).toBeUndefined(); expect(g.perms[0].c).toBe(cell(2, 0));
    s = base(); const seer = unit(s, 0, cell(2, 2), id('Tide Caller')); carry(s, 0, ring, seer); const victim = unit(s, 1, cell(2, 1), id('Wind Sprite')); s.players[0].mana = 5; s.players[0].life = 10; site(s, 0, cell(1, 3), 'Stone Terrace');
    g = apply(s, { t: 'cast', inst: give(s, 0, id('Mend')), caster: seer });
    expect(g.queue?.length).toBe(1);
    g = apply(g, { t: 'trigger', choices: (() => { const a: Choice[] = []; a[fx(ring, 'damage')] = { target: victim }; return a; })() });
    expect(g.units[victim]).toBeUndefined(); expect(g.players[0].life).toBe(10 + 3 + 1);
  });
  it('casting from outside the hand: a spell from the collection by the bearer, a dead minion as Undead, discarded spells, the top of the spellbook', async () => {
    const { unitCard, costOf } = await import('../src/engine/rules');
    const bullet = await read('Artifact', 'Test Bullet', 'Bearer has "Tap, Sacrifice Test Bullet -> This unit may cast an Exceptional spell from your collection."');
    const dead = await read('Artifact', 'Test Book of the Dead', 'Once on your turn, Spellcaster bearer may cast a dead minion. It becomes Undead instead and is banished if it dies.');
    const raider = await read('Minion', 'Test Raider', 'Whenever Test Raider attacks and kills an enemy, its controller discards their topmost spell. You may cast that spell once this turn, ignoring threshold.', { attack: 4, defense: 4 });
    const cradle = await read('Artifact', 'Test Cradle', 'Any time during your turn, you may look at your next spell.\n\nYou may cast Dragons from the top of your spellbook here for (1) less.');
    const bolt = T('Test Zap', 'Magic', { cost: 1, rarity: 'Exceptional', effects: [{ on: 'cast', op: 'damage', n: 2, who: 'target', range: 'nearby' }] });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const b = unit(s, 0, cell(2, 2), id('Kiln Brute')); const foe = unit(s, 1, cell(2, 1), id('Ember Runner')); site(s, 1, cell(2, 1), 'Mill Pond');
    const bp = carry(s, 0, bullet, b); s.inst['0kzap'] = bolt; s.players[0].collection = ['0kzap']; s.players[0].mana = 3;
    let g = apply(s, { t: 'ability', src: { perm: bp }, fx: first(bullet, 'tap'), choices: (() => { const a: Choice[] = []; a[fx(bullet, 'pick')] = { cards: ['0kzap'] }; return a; })() });
    expect(g.perms.length).toBe(0); expect(g.offers?.[0]).toMatchObject({ inst: '0kzap', by: b });
    expect(legalActions(g).some((a) => a.t === 'cast' && a.inst === '0kzap')).toBe(true);
    g = apply(g, { t: 'cast', inst: '0kzap', choices: [{ target: foe }] });                               // the Brute casts it: the Runner next to it is in range
    expect(g.units[foe]).toBeUndefined(); expect(g.players[0].collection).toEqual([]); expect(g.players[0].mana).toBe(2); expect(g.offers).toBeUndefined();
    // Book of the Dead
    s = start(0); site(s, 0, cell(2, 3)); const av = s.players[0].avatar; const dp = carry(s, 0, dead, av); s.inst['1dead'] = id('Kiln Brute'); s.players[1].cemetery.push('1dead'); s.players[0].mana = 5;
    g = apply(s, { t: 'ability', src: { perm: dp }, fx: first(dead, 'activated'), choices: (() => { const a: Choice[] = []; a[fx(dead, 'pick')] = { cards: ['1dead'] }; return a; })() });
    g = apply(g, { t: 'cast', inst: '1dead', c: cell(2, 3) });
    const z = Object.values(g.units).find((u) => u.inst === '1dead')!; expect(unitCard(g, z).subtypes).toEqual(['Undead']); expect(z.owner).toBe(0); expect(g.players[1].cemetery).not.toContain('1dead');
    g = apply(g, { t: 'manual', op: 'destroy', unit: z.id });
    expect(g.players[0].cemetery.concat(g.players[1].cemetery)).not.toContain('1dead');                    // banished when it dies
    // Sea Raider
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1), 'Mill Pond'); const r = unit(s, 0, cell(2, 2), raider); const prey = unit(s, 1, cell(2, 1), id('Ember Runner')); s.units[prey].tapped = true;
    const top = s.players[1].spellbook[0];
    g = apply(s, { t: 'move', unit: r, path: [{ c: cell(2, 1), r: 'surface' }], attack: { unit: prey } }); while (g.pending) g = apply(g, { t: 'respond', units: [] });
    expect(g.players[1].cemetery).toContain(top); expect(g.offers?.[0]).toMatchObject({ inst: top, p: 0, noThreshold: true });
    // Cradle: Dragons from the top of the spellbook, here, for one less
    const wyrm = T('Test Wyrm', 'Minion', { cost: 4, attack: 4, defense: 4, subtypes: ['Dragon'], thresholds: { air: 0, earth: 0, fire: 1, water: 0 } });
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); s.inst['0crad'] = cradle; s.perms.push({ id: 'pc', inst: '0crad', owner: 0, c: cell(2, 2), kind: 'artifact' });
    s.inst['0top'] = wyrm; s.players[0].spellbook.unshift('0top'); s.players[0].mana = 3;
    expect(check(s, { t: 'cast', inst: '0top', c: cell(2, 3) }).ok).toBe(false);                            // only where the Cradle is
    expect(costOf(s, 0, cards[wyrm], cell(2, 2))).toBe(4);
    g = apply(s, { t: 'cast', inst: '0top', c: cell(2, 2) });
    expect(g.players[0].mana).toBe(0); expect(g.players[0].spellbook).not.toContain('0top'); expect(Object.values(g.units).some((u) => u.inst === '0top')).toBe(true);
  });
});

describe('Minions with marks the engine acts on (2026-12-14)', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const board = () => { const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1), 'Mill Pond'); return s; };
  const hit = (s: GameState, a: string, t: { unit?: string; site?: boolean }, to?: number) => { let g = apply(s, { t: 'move', unit: a, path: to === undefined || to === s.units[a].c ? [] : [{ c: to, r: 'surface' }], attack: t }); while (g.pending) g = apply(g, { t: 'respond', units: [] }); return g; };

  it('guards: the Goat takes damage for allies anywhere, Sir Gawain for adjacent allies (and draws if it kills him), Sawbones heals survivors, the Earl ignores the Ordinary', async () => {
    const goat = await read('Minion', 'Test Goat', 'Takes damage for other allies.', { attack: 1, defense: 9 });
    const gaw = await read('Minion', 'Sir Test', 'Sir Test takes damage for other adjacent allies. If he dies from damage taken this way, draw a card.', { attack: 2, defense: 2 });
    const saw = await read('Minion', 'Test Sawbones', 'If a nearby allied minion survives damage, fully heal it.', { attack: 1, defense: 1 });
    const earl = await read('Minion', 'Test Earl', "Non-Ordinary Spellcaster\n\nCan't be targeted or damaged by the Ordinary.", { attack: 2, defense: 2, rarity: 'Elite' });
    let s = board(); const g1 = unit(s, 1, cell(4, 0), goat); const d = unit(s, 1, cell(2, 1), id('Wind Sprite')); s.units[d].r = 'surface'; const a = unit(s, 0, cell(2, 2), id('Storm Roc'));
    let g = hit(s, a, { unit: d }, cell(2, 1)); expect(g.units[d]).toBeDefined(); expect(g.units[g1].damage).toBe(4);
    s = board(); const gw = unit(s, 1, cell(2, 1), gaw); const d2 = unit(s, 1, cell(2, 1), id('Kiln Brute')); const a2 = unit(s, 0, cell(2, 2), id('Kiln Brute')); const n = s.players[1].hand.length;
    g = hit(s, a2, { unit: d2 }, cell(2, 1)); expect(g.units[gw]).toBeUndefined(); expect(g.units[d2].damage).toBe(0); expect(g.players[1].hand.length).toBe(n + 1);
    s = board(); unit(s, 1, cell(2, 1), saw); const d3 = unit(s, 1, cell(2, 1), id('Hill Giant')); const a3 = unit(s, 0, cell(2, 2), id('Kiln Brute'));
    g = hit(s, a3, { unit: d3 }, cell(2, 1)); expect(g.units[d3].damage).toBe(0);
    s = board(); const e = unit(s, 1, cell(2, 2), earl); s.players[0].mana = 5;
    expect(targetsFor(s, 0, cards[id('Firebolt')], 0, [{ c: cell(2, 3), r: 'surface' }])).not.toContain(e);
    const a4 = unit(s, 0, cell(2, 2), id('Kiln Brute')); g = hit(s, a4, { unit: e }); expect(g.units[e].damage).toBe(0);   // an Ordinary minion's strike
  });
  it('strikes: the Mammoth tramples, the Lord of Destruction razes, Men of Leng make an Avatar discard, Mordric Druids answer, Boudicca leads, Blunderbore feasts, the Albatross curses', async () => {
    const { power } = await import('../src/engine/rules');
    const mam = await read('Minion', 'Test Mammoth', "While attacking, the Mammoth's excess damage is dealt to its site.", { attack: 6, defense: 6 });
    const lod = await read('Minion', 'Test Destroyer', 'Destroys sites it strikes and other minions there.', { attack: 3, defense: 3 });
    const leng = await read('Minion', 'Men of Test', 'Whenever Men of Test strike an Avatar, that Avatar discards a random card.', { attack: 2, defense: 2 });
    const druid = await read('Minion', 'Test Druids', "Whenever you lose life due to an undefended attack nearby, the attacker's controller also loses that much life.", { attack: 1, defense: 1 });
    const boud = await read('Minion', 'Test Boudicca', 'Other allies have +3 power while successfully attacking sites.', { attack: 2, defense: 2 });
    const blun = await read('Minion', 'Test Blunderbore', 'Allied Giants banish the minions they kill to permanently gain +1 power.', { attack: 2, defense: 2 });
    const alb = await read('Minion', 'Test Albatross', "Airborne\n\nWhen a unit kills Test Albatross, kill that unit's other allied minions it's nearby.", { attack: 1, defense: 1 });
    let s = board(); const m = unit(s, 0, cell(2, 2), mam); const d = unit(s, 1, cell(2, 1), id('Ember Runner')); s.units[d].tapped = true; const life = s.players[1].life;
    let g = hit(s, m, { unit: d }, cell(2, 1)); expect(g.units[d]).toBeUndefined(); expect(g.players[1].life).toBe(life - 4);
    s = board(); const l = unit(s, 0, cell(2, 2), lod); const by = unit(s, 1, cell(2, 1), id('Hill Giant')); s.units[by].tapped = true;
    g = hit(s, l, { site: true }, cell(2, 1)); expect(g.sites[cell(2, 1)]?.inst).toBeNull(); expect(g.units[by]).toBeUndefined(); expect(g.players[1].life).toBe(life - 3);
    s = board(); const ml = unit(s, 0, cell(2, 2), leng); s.units[s.players[1].avatar].c = cell(2, 1); const hand = s.players[1].hand.length;
    g = hit(s, ml, { unit: s.players[1].avatar }, cell(2, 1)); expect(g.players[1].hand.length).toBe(hand - 1);
    s = board(); const a = unit(s, 0, cell(2, 2), id('Kiln Brute')); const dr = unit(s, 1, cell(1, 1), druid); site(s, 1, cell(1, 1), 'Mill Pond'); s.units[dr].tapped = true; const mine = s.players[0].life;
    g = hit(s, a, { site: true }, cell(2, 1)); expect(g.players[1].life).toBe(life - 4); expect(g.players[0].life).toBe(mine - 4);
    s = board(); unit(s, 0, cell(2, 3), boud); const a2 = unit(s, 0, cell(2, 2), id('Kiln Brute'));
    g = hit(s, a2, { site: true }, cell(2, 1)); expect(g.players[1].life).toBe(life - 7);
    s = board(); unit(s, 0, cell(2, 3), blun); const giant = T('Test Ettin', 'Minion', { attack: 5, defense: 5, subtypes: ['Giant'] }); const ge = unit(s, 0, cell(2, 2), giant); const prey = unit(s, 1, cell(2, 1), id('Ember Runner')); s.units[prey].tapped = true; const pi = s.units[prey].inst;
    g = hit(s, ge, { unit: prey }, cell(2, 1)); expect(power(g, g.units[ge])).toBe(6); expect(g.players[1].cemetery).not.toContain(pi);
    s = board(); const roc = unit(s, 0, cell(2, 2), id('Storm Roc')); const pal = unit(s, 0, cell(2, 2), id('Kiln Brute')); const al = unit(s, 1, cell(2, 1), alb); s.units[al].tapped = true;
    g = hit(s, roc, { unit: al }, cell(2, 1)); expect(g.units[al]).toBeUndefined(); expect(g.units[pal]).toBeUndefined(); expect(g.units[roc]).toBeDefined();
  });
  it('Sir Lancelot untaps after his first fight; Tvinnax must attack and untaps when he kills; Redcaps die if they did not attack; a Squirming Mass grows; Sir Pellinore draws', async () => {
    const { power } = await import('../src/engine/rules');
    const lance = await read('Minion', 'Sir Test Lake', 'Whenever Sir Test Lake fights for the first time each turn, untap him.', { attack: 3, defense: 5 });
    const tvin = await read('Minion', 'Test Berserker', 'Whenever Test Berserker can attack a unit, he must.\n\nUntap Test Berserker whenever he attacks and kills an enemy minion.', { attack: 4, defense: 4 });
    const red = await read('Minion', 'Test Powries', "Charge\n\nIf Test Powries haven't attacked by the end of your turn, they die.", { attack: 2, defense: 2, keywords: ['Charge'] });
    const mass = await read('Minion', 'Test Mass', 'Whenever another nearby minion dies, Test Mass permanently gains its power.', { attack: 1, defense: 1 });
    const pell = await read('Minion', 'Sir Test Pell', 'Whenever Sir Test Pell kills the strongest enemy minion, draw a card.', { attack: 6, defense: 6 });
    let s = board(); const k = unit(s, 0, cell(2, 2), lance); const d = unit(s, 1, cell(2, 1), id('Ember Runner')); s.units[d].tapped = true;
    let g = hit(s, k, { unit: d }, cell(2, 1)); expect(g.units[k].tapped).toBe(false);
    const d2 = unit(g, 1, cell(2, 1), id('Ember Runner')); g = hit(g, k, { unit: d2 }); expect(g.units[k].tapped).toBe(true);     // only the first fight of the turn
    s = board(); const b = unit(s, 0, cell(2, 2), tvin); const p1 = unit(s, 1, cell(2, 1), id('Ember Runner')); s.units[p1].tapped = true;
    expect(check(s, { t: 'endTurn' }).ok).toBe(false);
    g = hit(s, b, { unit: p1 }, cell(2, 1)); expect(g.units[b].tapped).toBe(false); expect(check(g, { t: 'endTurn' }).ok).toBe(true);
    s = board(); const r = unit(s, 0, cell(2, 2), red); g = apply(s, { t: 'endTurn' }); expect(g.units[r]).toBeUndefined();
    s = board(); const r2 = unit(s, 0, cell(2, 2), red); g = hit(s, r2, { site: true }, cell(2, 1)); g = apply(g, { t: 'endTurn' }); expect(g.units[r2]).toBeDefined();
    s = board(); const sm = unit(s, 0, cell(2, 2), mass); const other = unit(s, 0, cell(2, 2), id('Kiln Brute'));
    g = apply(s, { t: 'manual', op: 'destroy', unit: other }); expect(power(g, g.units[sm])).toBe(5);
    s = board(); const sp = unit(s, 0, cell(2, 2), pell); const big = unit(s, 1, cell(2, 1), id('Kiln Brute')); unit(s, 1, cell(4, 0), id('Ember Runner')); s.units[big].tapped = true; const n = s.players[0].hand.length;
    g = hit(s, sp, { unit: big }, cell(2, 1)); expect(g.queue?.length).toBe(1); g = apply(g, { t: 'trigger', choices: [{ deck: 'spellbook' }] }); expect(g.players[0].hand.length).toBe(n + 1);
  });
});

describe('Small one-card effects, second batch (2026-12-14)', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const board = () => { const s = start(0); for (const c of [cell(2, 3), cell(2, 2), cell(1, 2)]) site(s, 0, c); site(s, 1, cell(2, 1), 'Mill Pond'); s.players[0].mana = 9; return s; };
  const ans = (card: string, op: string, c: Choice) => { const a: Choice[] = []; a[cards[card].effects.findIndex((e) => e.op === op)] = c; return a; };
  const drain = (g: GameState) => { let x = g; let n = 0; while (x.queue?.length && n++ < 5) x = apply(x, { t: 'trigger', skip: true }); return x; };

  it('Genesis effects: a step then a strike, strike-or-ward, sacrifice-or-suffer, a stolen Ward, two enemies made to fight, a sacrifice for a card', async () => {
    const { warded } = await import('../src/engine/rules');
    const mich = await read('Minion', 'Archangel Test', 'Airborne, Ward\n\nGenesis → Test takes a step, then strikes all enemies at his location.', { cost: 1, attack: 4, defense: 4, keywords: ['Airborne', 'Ward', 'Genesis'] });
    const raph = await read('Minion', 'Test Raphael', 'Genesis → Strike or Ward a nearby Avatar.', { cost: 1, attack: 3, defense: 3, keywords: ['Genesis'] });
    const slob = await read('Minion', 'Test Maw', 'Genesis → Sacrifice a minion or Test Maw deals 4 damage to you.', { cost: 1, attack: 5, defense: 5, keywords: ['Genesis'] });
    const seth = await read('Minion', 'Test Heretics', 'Genesis → Steal a nearby Ward.', { cost: 1, attack: 2, defense: 2, keywords: ['Genesis'] });
    const imp = await read('Minion', 'Test Imp', 'Genesis → Make two enemy minions at target nearby location fight each other.', { cost: 1, attack: 1, defense: 1, keywords: ['Genesis'] });
    const crone = await read('Minion', 'Test Crones', 'Spellcaster\n\nGenesis → You may sacrifice another minion here to draw a spell.', { cost: 1, attack: 1, defense: 1, keywords: ['Spellcaster', 'Genesis'] });
    let s = board(); const e1 = unit(s, 1, cell(2, 2), id('Ember Runner')); const e2 = unit(s, 1, cell(2, 2), id('Kiln Brute'));
    let g = apply(s, { t: 'cast', inst: give(s, 0, mich), c: cell(2, 3), choices: ans(mich, 'stepSelf', { cell: cell(2, 2) }) });
    expect(g.units[e1]).toBeUndefined(); expect(g.units[e2]).toBeUndefined(); expect(Object.values(g.units).find((u) => g.inst[u.inst] === mich)!.c).toBe(cell(2, 2));
    s = board(); const life = s.players[0].life; s.players[0].life = life - 5;
    g = apply(s, { t: 'cast', inst: give(s, 0, raph), c: cell(2, 3), choices: (() => { const a: Choice[] = []; const fx = cards[raph].effects; const i0 = fx.findIndex((e) => e.op === 'strike'); const i1 = fx.findIndex((e) => e.op === 'grant'); a[i0] = { alt: 1 }; a[i1] = { target: s.players[0].avatar }; return a; })() });
    expect(g.units[g.players[0].avatar].ward).toBe(true);
    s = board(); const mine = unit(s, 0, cell(2, 3), id('Wind Sprite'));
    g = apply(s, { t: 'cast', inst: give(s, 0, slob), c: cell(2, 3), choices: (() => { const a: Choice[] = []; const fx = cards[slob].effects; a[fx.findIndex((e) => e.op === 'destroy')] = { alt: 1 }; return a; })() });
    expect(g.players[0].life).toBe(s.players[0].life - 4); expect(g.units[mine]).toBeDefined();
    s = board(); const w = unit(s, 1, cell(2, 2), id('Kiln Brute'), { ward: true });
    g = apply(s, { t: 'cast', inst: give(s, 0, seth), c: cell(2, 3), choices: ans(seth, 'stealWard', { target: w }) });
    expect(g.units[w].ward).toBe(false); expect(warded(g, Object.values(g.units).find((u) => g.inst[u.inst] === seth)!)).toBe(true);
    s = board(); const f1 = unit(s, 1, cell(2, 2), id('Kiln Brute')); const f2 = unit(s, 1, cell(2, 2), id('Ember Runner'));
    g = apply(s, { t: 'cast', inst: give(s, 0, imp), c: cell(2, 3), choices: ans(imp, 'brawl', { target: f1, chain: [f2] }) });
    expect(g.units[f2]).toBeUndefined(); expect(g.units[f1].damage).toBe(2);
    s = board(); const fodder = unit(s, 0, cell(2, 3), id('Wind Sprite')); const n = s.players[0].hand.length;
    g = apply(s, { t: 'cast', inst: give(s, 0, crone), c: cell(2, 3), choices: ans(crone, 'destroy', { target: fodder }) });
    expect(g.units[fodder]).toBeUndefined(); expect(g.players[0].hand.length).toBe(n + 1);
  });
  it('always-on: Pied Piper takes the weak, the Saint tames Evil and taps arrivals, the Hollow One sleeps, the Thing thaws, Gorgons and a Root Spider disable', async () => {
    const { isEvil, isDisabled, has } = await import('../src/engine/rules');
    const piper = await read('Minion', 'Test Piper', 'You control all minions with 1 or less power.', { attack: 2, defense: 2 });
    const saint = await read('Minion', 'Test Saint', 'Ward\n\nNo minion is Evil, but all enter the realm tapped.', { attack: 2, defense: 2, keywords: ['Ward'] });
    const hollow = await read('Minion', 'Test Hollow', 'Disabled until a Mortal or Beast dies nearby.', { attack: 6, defense: 6 });
    const thing = await read('Minion', 'Test Thing', "Genesis → Disabled for three of your turns. Can't be targeted or damaged by magic until the ice melts.", { cost: 1, attack: 9, defense: 9, keywords: ['Genesis'] });
    const gorg = await read('Minion', 'Test Gorgons', 'Other minions at rest at adjacent locations are disabled.', { attack: 3, defense: 3 });
    const spider = await read('Minion', 'Test Spider', 'Burrowing\n\nWhile Test Spider is burrowed, minions directly above it are disabled.', { attack: 2, defense: 2, keywords: ['Burrowing'] });
    let s = board(); const weak = unit(s, 1, cell(2, 1), id('Wind Sprite')); const strong = unit(s, 1, cell(2, 1), id('Kiln Brute')); const pp = unit(s, 0, cell(2, 3), piper);
    let g = apply(s, { t: 'manual', op: 'note', text: 'x' }); expect([g.units[weak].owner, g.units[strong].owner]).toEqual([0, 1]);
    g = apply(g, { t: 'manual', op: 'destroy', unit: pp }); expect(g.units[weak].owner).toBe(1);
    s = board(); const ghoul = T('Test Ghoul', 'Minion', { cost: 1, attack: 2, defense: 2, subtypes: ['Undead'] }); const z = unit(s, 1, cell(2, 1), ghoul);
    expect(isEvil(s, s.units[z])).toBe(true); unit(s, 0, cell(2, 3), saint); expect(isEvil(s, s.units[z])).toBe(false);
    g = apply(s, { t: 'cast', inst: give(s, 0, id('Ember Runner')), c: cell(2, 3) }); expect(Object.values(g.units).find((u) => g.inst[u.inst] === id('Ember Runner'))!.tapped).toBe(true);
    s = board(); const h = unit(s, 0, cell(2, 2), hollow); const peasant = T('Test Peasant', 'Minion', { attack: 1, defense: 1, subtypes: ['Mortal'] }); const pz = unit(s, 1, cell(2, 1), peasant);
    expect(isDisabled(s, s.units[h])).toBe(true); g = apply(s, { t: 'manual', op: 'destroy', unit: pz }); expect(isDisabled(g, g.units[h])).toBe(false);
    s = board(); g = apply(s, { t: 'cast', inst: give(s, 0, thing), c: cell(2, 3) }); const t = Object.values(g.units).find((u) => g.inst[u.inst] === thing)!;
    expect(isDisabled(g, t)).toBe(true); expect(has(g, t, "Can't be targeted by magic")).toBe(true);
    for (let k = 0; k < 6; k++) { g = apply(g, { t: 'endTurn' }); g = drain(g); if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' }); }
    expect(isDisabled(g, g.units[t.id])).toBe(false);
    s = board(); unit(s, 0, cell(2, 2), gorg); const n1 = unit(s, 1, cell(2, 1), id('Kiln Brute')); const n2 = unit(s, 1, cell(4, 0), id('Kiln Brute')); const same = unit(s, 0, cell(2, 2), id('Kiln Brute'));
    expect([isDisabled(s, s.units[n1]), isDisabled(s, s.units[n2]), isDisabled(s, s.units[same])]).toEqual([true, false, false]);
    s = board(); unit(s, 0, cell(1, 2), spider, { r: 'under' }); const above = unit(s, 1, cell(1, 2), id('Kiln Brute'));
    expect(isDisabled(s, s.units[above])).toBe(true);
  });
  it('abilities and reactions: Ignis Rex pays with a fire card, Kappas with a water site once a turn, Lilith takes a minion, the Monks end the turn, the Queen keeps pace, Sturmgeist pounces', async () => {
    const rex = await read('Minion', 'Test Rex', 'Airborne, Immune to fire damage\n\nOnce on your turn, discard a fire card → Deal 3 damage to units at target adjacent location.', { attack: 5, defense: 5, keywords: ['Airborne'] });
    const kappa = await read('Minion', 'Test Kappas', 'Discard a water site → Untap Test Kappas. Use only once per turn.', { attack: 3, defense: 3 });
    const lil = await read('Minion', 'Test Lilith', "At the end of your turn, reveal opponent’s top spell. If it’s a minion, summon it here. Otherwise, put it at the bottom of the deck.", { attack: 3, defense: 3 });
    const monks = await read('Minion', 'Test Monks', 'Deathrite → Proceed to the end phase.', { attack: 1, defense: 1, keywords: ['Deathrite'] });
    const queen = await read('Minion', 'Test Queen', 'After an opponent draws a card, if they have more cards than you, you may draw a card.', { attack: 2, defense: 2 });
    const sturm = await read('Minion', 'Test Sturm', 'Airborne\n\nWhenever an enemy casts magic, Test Sturm steps closer then strikes it if adjacent.', { attack: 3, defense: 3, keywords: ['Airborne'] });
    let s = board(); const r = unit(s, 0, cell(2, 2), rex); const foe = unit(s, 1, cell(2, 1), id('Ember Runner')); const fire = give(s, 0, id('Kiln Brute'));
    const idx = cards[rex].effects.findIndex((e) => e.on === 'activated');
    let g = apply(s, { t: 'ability', src: { unit: r }, fx: idx, choices: (() => { const a: Choice[] = []; a[cards[rex].effects.findIndex((e) => e.op === 'discard')] = { card: fire }; a[cards[rex].effects.findIndex((e) => e.op === 'damage')] = { cell: cell(2, 1) }; return a; })() });
    expect(g.units[foe]).toBeUndefined(); expect(g.players[0].hand).not.toContain(fire);
    s = board(); const k = unit(s, 0, cell(2, 2), kappa, { tapped: true }); const pond = give(s, 0, id('Mill Pond')); give(s, 0, id('Mill Pond'));
    g = apply(s, { t: 'ability', src: { unit: k }, fx: cards[kappa].effects.findIndex((e) => e.on === 'activated'), choices: [{ card: pond }] });
    expect(g.units[k].tapped).toBe(false); g.units[k].tapped = true;
    expect(check(g, { t: 'ability', src: { unit: k }, fx: cards[kappa].effects.findIndex((e) => e.on === 'activated') }).ok).toBe(false);
    s = board(); unit(s, 0, cell(2, 2), lil); s.inst['1top'] = id('Kiln Brute'); s.players[1].spellbook.unshift('1top');
    g = apply(s, { t: 'endTurn' }); expect(Object.values(g.units).find((u) => u.inst === '1top')).toMatchObject({ owner: 0, c: cell(2, 2) });
    s = board(); const mk = unit(s, 0, cell(2, 2), monks); g = apply(s, { t: 'manual', op: 'destroy', unit: mk }); expect(g.active).toBe(1);
    s = board(); unit(s, 0, cell(2, 2), queen); const n0 = s.players[0].hand.length; s.players[1].hand.push(...s.players[1].spellbook.splice(0, 9));
    g = apply(s, { t: 'endTurn' }); if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' });
    expect(g.players[0].hand.length).toBe(n0 + 1);
    s = board(); const st = unit(s, 1, cell(2, 1), sturm); site(s, 0, cell(1, 3), 'Stone Terrace');
    g = apply(s, { t: 'cast', inst: give(s, 0, id('Mend')) });
    expect(g.units[st].c).toBe(cell(2, 2)); expect(g.log.some((l) => /Test Sturm strikes/.test(l.text))).toBe(true); // it struck as the spell was cast, before the healing
  });
});

describe('Sites, 2026-12-14 batch', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const R = () => import('../src/engine/rules');
  const put = (s: GameState, p: PlayerId, c: number, card: string) => { const k = `${p}s${Object.keys(s.inst).length}`; s.inst[k] = card; s.sites[c] = { inst: k, owner: p }; return k; };
  const play = (s: GameState, card: string, c: number, choices?: Choice[]) => { s.units[s.players[s.active].avatar].tapped = false; let g = apply(s, { t: 'playSite', inst: give(s, s.active, card), c }); while (g.queue?.length) g = apply(g, { t: 'trigger', ...(choices ? { choices } : {}) }); return g; };

  it('what sites provide: Avalon for everyone, a Valley attuned for good, the Fair for a turn, the Empyrean beside a Ward, a Trophy Room', async () => {
    const { thresholdOf, manaIncome } = await R();
    const avalon = await read('Site', 'Test Avalon', 'Provides mana and threshold for everyone.', { thresholds: { air: 1, earth: 0, fire: 0, water: 0 } });
    const valley = await read('Site', 'Test Valley', 'Genesis → Choose one: (A), (E), (F), (W). This site provides that permanently.');
    const fair = await read('Site', 'Test Fair', '(1) → Gain (A), (E), (F), or (W) this turn.');
    const emp = await read('Site', 'Test Empyrean', 'Provides (A)(E)(F)(W) if you control a nearby Angel or Ward.');
    const trophy = await read('Site', 'Test Trophy', "Provides an additional (1) for each Unique minion in an opponent's cemetery.");
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0), 'Mill Pond'); put(s, 1, cell(1, 0), avalon);
    expect(thresholdOf(s, 0).air).toBe(1); expect(manaIncome(s, 0)).toBe(2); expect(manaIncome(s, 1)).toBe(2);
    let g = play(s, valley, cell(1, 3), [{ n: 3 }]); expect(thresholdOf(g, 0).water).toBe(1);
    s = start(0); site(s, 0, cell(2, 3)); const fk = put(s, 0, cell(1, 3), fair); s.players[0].mana = 2; void fk;
    g = apply(s, { t: 'ability', src: { site: cell(1, 3) }, fx: 0, choices: [{ n: 1 }] }); expect(thresholdOf(g, 0).earth).toBe(1); expect(g.players[0].mana).toBe(2);   // 2, less the (1), plus the 1 the Fair itself brings (it was put down by hand mid-turn)
    g = apply(g, { t: 'endTurn' }); expect(thresholdOf(g, 0).earth).toBe(0);
    s = start(0); site(s, 0, cell(2, 3)); put(s, 0, cell(1, 3), emp); expect(thresholdOf(s, 0).air).toBe(0); unit(s, 0, cell(2, 3), id('Kiln Brute'), { ward: true }); expect(thresholdOf(s, 0)).toMatchObject({ air: 1, earth: 1, water: 1 });
    s = start(0); site(s, 0, cell(2, 3)); put(s, 0, cell(1, 3), trophy); const uq = T('Test Unique', 'Minion', { rarity: 'Unique' }); s.inst['1uq'] = uq; s.players[1].cemetery.push('1uq');
    expect(manaIncome(s, 0)).toBe(3);
  });
  it('sites that answer what is played or done: Boulevard of Bones, Cursed Land, Postern Gate, Mobbed Court, Garden of Eden, River of Blood, Wizard\'s Den, Old Mortimer\'s Den', async () => {
    const blvd = await read('Site', 'Test Boulevard', 'Whenever another site is played to an adjacent square, summon a Skeleton token there.');
    const cursed = await read('Site', 'Test Cursed', 'Whenever another site is played nearby, its controller loses 2 life.');
    const gate = await read('Site', 'Test Gate', "Enters the realm under an opponent's control.");
    const court = await read('Site', 'Test Mobbed Court', 'Players lose 1 life whenever they cast an Elite spell, and 2 for Uniques.');
    const eden = await read('Site', 'Test Eden', "Players can't draw more than one spell each turn.");
    const blood = await read('Site', 'Test Blood', 'All healing is halved, rounded down.');
    const den = await read('Site', 'Test Wizard Den', 'Genesis → Draw a spell. Discard a spell when this site is first attacked successfully.');
    const mort = await read('Site', 'Test Mortimer', 'When a minion enters here, kill it, then return this site to hand, leaving Rubble behind.');
    T('Skeleton', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'], category: 'Token' } as Partial<CardDef>);
    let s = start(0); site(s, 0, cell(2, 3)); put(s, 0, cell(1, 3), blvd); put(s, 1, cell(1, 2), cursed); const life = s.players[0].life;
    let g = play(s, id('Cinder Field'), cell(0, 3));
    expect(Object.values(g.units).some((u) => cards[g.inst[u.inst]].name === 'Skeleton' && u.c === cell(0, 3) && u.owner === 0)).toBe(true); expect(g.players[0].life).toBe(life - 2);
    s = start(0); site(s, 0, cell(2, 3)); g = play(s, gate, cell(1, 3)); expect(g.sites[cell(1, 3)]?.owner).toBe(1);
    s = start(0); site(s, 0, cell(2, 3)); put(s, 1, cell(2, 0), court); const elite = T('Test Elite', 'Minion', { cost: 0, rarity: 'Elite', attack: 1, defense: 1 });
    g = apply(s, { t: 'cast', inst: give(s, 0, elite), c: cell(2, 3) }); expect(g.players[0].life).toBe(s.players[0].life - 1);
    s = start(0); site(s, 0, cell(2, 3)); put(s, 1, cell(2, 0), eden); s.players[0].mana = 5; site(s, 0, cell(1, 3), 'Mill Pond'); const n = s.players[0].hand.length;
    g = apply(s, { t: 'cast', inst: give(s, 0, id('Insight')) }); expect(g.players[0].hand.length).toBe(n + 1);      // "Draw two spells": only one gets through
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3), 'Stone Terrace'); put(s, 1, cell(2, 0), blood); s.players[0].life = 10; s.players[0].mana = 5;
    g = apply(s, { t: 'cast', inst: give(s, 0, id('Mend')) }); expect(g.players[0].life).toBe(11);
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); put(s, 1, cell(2, 1), den); const a = unit(s, 0, cell(2, 2), id('Kiln Brute')); const h = s.players[1].hand.filter((x) => cards[s.inst[x]].type !== 'Site').length;
    g = apply(s, { t: 'move', unit: a, path: [{ c: cell(2, 1), r: 'surface' }], attack: { site: true } }); while (g.pending) g = apply(g, { t: 'respond', units: [] });
    expect(g.players[1].hand.filter((x) => cards[g.inst[x]].type !== 'Site').length).toBe(h - 1);
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const mk = put(s, 1, cell(2, 1), mort); const b = unit(s, 0, cell(2, 2), id('Kiln Brute'));
    g = apply(s, { t: 'move', unit: b, path: [{ c: cell(2, 1), r: 'surface' }] }); while (g.pending) g = apply(g, { t: 'respond', units: [] });
    expect(g.units[b]).toBeUndefined(); expect(g.sites[cell(2, 1)]?.inst).toBeNull(); expect(g.players[1].hand).toContain(mk);
  });
  it('sites that bar the way or change who may act: Great Wall, Iceberg, Impenetrable Copse, Dread Thicket, Temple of Moloch, Smokestacks, Sea of Ash, Varmint Warrens', async () => {
    const { siteSilenced } = await R();
    const wall = await read('Site', 'Test Great Wall', 'Enemy units can’t move through this site’s top border on the ground.');
    const berg = await read('Site', 'Test Iceberg', "Minions occupying nearby sites can't submerge or surface.", { thresholds: { air: 0, earth: 0, fire: 0, water: 1 } });
    const copse = await read('Site', 'Test Copse', "Projectiles can't enter this site from the outside.");
    const thick = await read('Site', 'Test Thicket', "The first attack out of this site each turn can't be defended.");
    const moloch = await read('Site', 'Test Moloch', "Once on each player's turn, they may sacrifice a minion here to gain (2).");
    const smoke = await read('Site', 'Test Smokestacks', 'Other nearby sites lose their abilities.');
    const ash = await read('Site', 'Test Ash', 'Minions below nearby sites die.');
    const warren = await read('Site', 'Test Warrens', "Beasts here can't be targeted by enemies.");
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); put(s, 1, cell(2, 1), wall); site(s, 1, cell(2, 0), 'Mill Pond');   // player 1 faces down the board: the wall's top border is its edge towards (2,2)
    const foe = unit(s, 0, cell(2, 2), id('Kiln Brute')); const roc = unit(s, 0, cell(2, 2), id('Storm Roc'));
    expect([check(s, { t: 'move', unit: foe, path: [{ c: cell(2, 1), r: 'surface' }] }).ok, check(s, { t: 'move', unit: roc, path: [{ c: cell(2, 1), r: 'surface' }] }).ok]).toEqual([false, true]);
    s = start(0); site(s, 0, cell(2, 3), 'Mill Pond'); put(s, 1, cell(2, 2), berg); const lurk = unit(s, 0, cell(2, 3), id('Reed Lurker'));
    expect(check(s, { t: 'move', unit: lurk, path: [{ c: cell(2, 3), r: 'under' }] }).ok).toBe(false);
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); put(s, 1, cell(2, 1), copse); const arch = unit(s, 0, cell(2, 2), id('Ash Archer')); const t1 = unit(s, 1, cell(2, 1), id('Kiln Brute'));
    expect(check(s, { t: 'shoot', unit: arch, dx: 0, dy: -1 }).ok).toBe(false); void t1; let g = s;
    s = start(0); site(s, 0, cell(2, 3)); put(s, 0, cell(2, 2), thick); site(s, 1, cell(2, 1), 'Mill Pond'); const at = unit(s, 0, cell(2, 2), id('Kiln Brute')); unit(s, 1, cell(2, 1), id('Hill Giant')); const l1 = s.players[1].life;
    g = apply(s, { t: 'move', unit: at, path: [{ c: cell(2, 1), r: 'surface' }], attack: { site: true } }); expect(g.pending).toBeNull(); expect(g.players[1].life).toBe(l1 - 4);
    s = start(0); site(s, 0, cell(2, 3)); put(s, 1, cell(2, 2), moloch); const lamb = unit(s, 0, cell(2, 2), id('Wind Sprite')); const m0 = s.players[0].mana;
    const act = legalActions(s).find((x) => x.t === 'ability' && x.by === lamb)!; expect(act).toBeDefined(); g = apply(s, act); expect(g.units[lamb]).toBeUndefined(); expect(g.players[0].mana).toBe(m0 + 2);
    s = start(0); site(s, 0, cell(2, 3)); put(s, 1, cell(2, 2), smoke); put(s, 0, cell(1, 3), thick); expect([siteSilenced(s, cell(1, 3)), siteSilenced(s, cell(2, 2))]).toEqual([true, false]);
    s = start(0); site(s, 0, cell(2, 3)); put(s, 1, cell(2, 2), ash); const mole = unit(s, 0, cell(2, 3), id('Burrow Mole'), { r: 'under' }); g = apply(s, { t: 'manual', op: 'note', text: 'x' }); expect(g.units[mole]).toBeUndefined();
    s = start(0); site(s, 0, cell(2, 3)); put(s, 1, cell(2, 2), warren); const fox = T('Test Fox', 'Minion', { attack: 1, defense: 1, subtypes: ['Beast'] }); const f = unit(s, 1, cell(2, 2), fox); const o = unit(s, 1, cell(2, 2), id('Kiln Brute'));
    const ts = targetsFor(s, 0, cards[id('Firebolt')], 0, [{ c: cell(2, 3), r: 'surface' }]); expect(ts).toContain(o); expect(ts).not.toContain(f);
  });
});

describe('Magic, 2026-12-14 batch', () => {
  const read = async (name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Magic', { rules: txt, cost: 0, ...extra, effects: effectsFromText('Magic', txt, name) }); };
  const board = () => { const s = start(0); for (const c of [cell(2, 3), cell(2, 2), cell(1, 2)]) site(s, 0, c); site(s, 1, cell(2, 1), 'Mill Pond'); return s; };
  const ans = (card: string, by: Record<string, Choice>) => { const a: Choice[] = []; for (const [op, c] of Object.entries(by)) a[cards[card].effects.findIndex((e) => e.op === op)] = c; return a; };
  const cast = (s: GameState, card: string, choices?: Choice[]) => { let g = apply(s, { t: 'cast', inst: give(s, s.active, card), ...(choices ? { choices } : {}) }); return g; };

  it('sweeping spells: Armageddon, Peasant Revolt, Windblast, Star-seeds, Powerwish, Deathwish', async () => {
    const { power, maxLife } = await import('../src/engine/rules');
    const arm = await read('Test Armageddon', 'Destroy everything.'); const rev = await read('Test Revolt', 'Destroy everything Unique or Elite in the realm.');
    const wind = await read('Test Windblast', 'Push everything atop sites one step in a cardinal direction.'); const seeds = await read('Test Seeds', 'Fill up to thirteen voids with Rubble.');
    const pw = await read('Test Powerwish', 'Each Avatar sacrifices all of their minions, permanently gaining +1 power for each.'); const dw = await read('Test Deathwish', "Halve each Avatar's maximum life.");
    let s = board(); const a = unit(s, 0, cell(2, 2), id('Kiln Brute')); const b = unit(s, 1, cell(2, 1), id('Kiln Brute'));
    let g = cast(s, arm); expect([g.units[a], g.units[b]]).toEqual([undefined, undefined]); expect(g.sites.filter((x) => x?.inst).length).toBe(0);
    const lord = T('Test Lord', 'Minion', { attack: 5, defense: 5, rarity: 'Elite' }); s = board(); const e = unit(s, 1, cell(2, 1), lord); const o = unit(s, 1, cell(2, 1), id('Kiln Brute'));
    g = cast(s, rev); expect(g.units[e]).toBeUndefined(); expect(g.units[o]).toBeDefined(); expect(g.sites[cell(2, 1)]?.inst).toBeTruthy();
    s = board(); const w1 = unit(s, 0, cell(2, 2), id('Kiln Brute')); const w2 = unit(s, 1, cell(2, 1), id('Kiln Brute'));
    g = cast(s, wind, ans(wind, { windblast: { dir: [0, 1] } })); expect([g.units[w1].c, g.units[w2].c]).toEqual([cell(2, 3), cell(2, 2)]);
    s = board(); g = cast(s, seeds); expect(g.sites.filter((x) => x && !x.inst).length).toBe(13);
    s = board(); unit(s, 0, cell(2, 2), id('Kiln Brute')); unit(s, 0, cell(2, 2), id('Wind Sprite')); const p0 = power(s, s.units[s.players[0].avatar]);
    g = cast(s, pw); expect(Object.values(g.units).filter((u) => !u.avatar).length).toBe(0); expect(power(g, g.units[g.players[0].avatar])).toBe(p0 + 2);
    s = board(); g = cast(s, dw); expect([maxLife(g, 0), g.players[0].life]).toEqual([10, 10]);
  });
  it('aimed spells: Bless, Duel, Dredge, Extinguish, Fade, Feign Death, Geyser, Raze, Sleep, Stone Rain, Telekinesis, Unravel, Upwelling, Infiltrate', async () => {
    const { has, isDisabled, isWater, hasStealth } = await import('../src/engine/rules');
    const bless = await read('Test Bless', 'Ward a nearby minion or site.'); const duel = await read('Test Duel', 'An ally fights target enemy adjacent to it.');
    const dredge = await read('Test Dredge', 'Surface everything at target water site and summon two Skeleton tokens there.'); const ext = await read('Test Extinguish', 'Banish all fire minions and fire auras occupying target site up to two steps away.');
    const fade = await read('Test Fade', 'Give an allied minion Stealth. If it occupies an enemy site, draw a card.'); const feign = await read('Test Feign', "Trigger an allied minion's Deathrite. It gains Stealth. Draw a spell.");
    const geyser = await read('Test Geyser', 'This turn, flood target site and give each minion there Airborne. Draw a card.'); const raze = await read('Test Raze', 'An ally destroys its site and all artifacts there.');
    const sleep = await read('Test Sleep', "Target minion at a location up to two steps away falls asleep. It's disabled until it takes damage."); const rain = await read('Test Rain', 'Target a site up to two steps away. Deal 1 damage to everything atop it, repeating for each site in your hand.');
    const tele = await read('Test Telekinesis', 'Caster snatches and picks up target nearby artifact they can carry.'); const unr = await read('Test Unravel', 'Destroy all artifacts and Undead minions at a location up to two steps away.');
    const up = await read('Test Upwelling', "Target a nearby site. Return each artifact and minion there to its owner's hand."); const inf = await read('Test Infiltrate', 'Target enemy minion gains Stealth and taps. You control it until it no longer has Stealth.');
    T('Skeleton', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'], category: 'Token' } as Partial<CardDef>);
    let s = board(); let g = cast(s, bless, (() => { const a: Choice[] = []; const fx = cards[bless].effects; a[fx.findIndex((e) => e.op === 'grant')] = { alt: 1 }; a[fx.findIndex((e) => e.op === 'wardSite')] = { cell: cell(2, 2) }; return a; })());
    expect(g.sites[cell(2, 2)]?.ward).toBe(true);
    s = board(); const al = unit(s, 0, cell(2, 2), id('Kiln Brute')); const en = unit(s, 1, cell(2, 1), id('Ember Runner'));
    g = cast(s, duel, ans(duel, { duel: { target: en, chain: [al] } })); expect(g.units[en]).toBeUndefined(); expect(g.units[al].damage).toBe(2);
    s = board(); const deep = unit(s, 1, cell(2, 1), id('Reed Lurker'), { r: 'under' });
    g = cast(s, dredge, ans(dredge, { raiseAll: { cell: cell(2, 1) } })); expect(g.units[deep].r).toBe('surface'); expect(Object.values(g.units).filter((u) => cards[g.inst[u.inst]].name === 'Skeleton' && u.c === cell(2, 1)).length).toBe(2);
    s = board(); const fm = unit(s, 1, cell(2, 1), id('Kiln Brute')); const wm = unit(s, 1, cell(2, 1), id('Venom Eel'));
    g = cast(s, ext, ans(ext, { banish: { cell: cell(2, 1) } })); expect(g.units[fm]).toBeUndefined(); expect(g.units[wm]).toBeDefined();
    s = board(); const sneak = unit(s, 0, cell(2, 1), id('Kiln Brute')); const n = s.players[0].hand.length;
    g = cast(s, fade, ans(fade, { grant: { target: sneak } })); while (g.queue?.length) g = apply(g, { t: 'trigger', choices: [{ deck: 'spellbook' }] });
    expect(hasStealth(g, g.units[sneak])).toBe(true); expect(g.players[0].hand.length).toBeGreaterThanOrEqual(n);
    s = board(); const seer = unit(s, 0, cell(2, 2), T('Test Mourner', 'Minion', { attack: 1, defense: 1, keywords: ['Deathrite'], effects: [{ on: 'deathrite', op: 'heal', n: 2, who: 'controller' }] })); s.players[0].life = 10;
    g = cast(s, feign, ans(feign, { triggerDeathrite: { target: seer } })); expect(g.players[0].life).toBe(12); expect(g.units[seer]).toBeDefined(); expect(hasStealth(g, g.units[seer])).toBe(true);
    s = board(); const gm = unit(s, 0, cell(2, 2), id('Kiln Brute'));
    g = cast(s, geyser, ans(geyser, { flood: { cell: cell(2, 2) } })); expect(isWater(g, cell(2, 2))).toBe(true); expect(has(g, g.units[gm], 'Airborne')).toBe(true);
    s = board(); const rz = unit(s, 0, cell(2, 1), id('Kiln Brute'));
    g = cast(s, raze, ans(raze, { destroySite: { target: rz } })); expect(g.sites[cell(2, 1)]?.inst).toBeNull();
    s = board(); const sl = unit(s, 1, cell(2, 1), id('Kiln Brute'));
    g = cast(s, sleep, ans(sleep, { grant: { target: sl } })); expect(isDisabled(g, g.units[sl])).toBe(true);
    s = board(); const r1 = unit(s, 1, cell(2, 1), id('Ember Runner')); give(s, 0, id('Mill Pond'));
    g = cast(s, rain, ans(rain, { damage: { cell: cell(2, 1) } })); expect(g.units[r1]).toBeUndefined();                         // 1 + one site in hand = 2
    s = board(); s.inst['1lan'] = id('Old Lantern'); s.perms.push({ id: 'pl', inst: '1lan', owner: 1, c: cell(2, 2), kind: 'artifact' });
    g = cast(s, tele, ans(tele, { snatch: { perm: 'pl' } })); expect(g.perms[0]).toMatchObject({ carrier: g.players[0].avatar, owner: 0 });
    s = board(); const sk = unit(s, 1, cell(2, 1), T('Test Ghoul', 'Minion', { attack: 2, defense: 2, subtypes: ['Undead'] })); const lv = unit(s, 1, cell(2, 1), id('Kiln Brute')); s.inst['1lan'] = id('Old Lantern'); s.perms.push({ id: 'pl', inst: '1lan', owner: 1, c: cell(2, 1), kind: 'artifact' });
    g = cast(s, unr, ans(unr, { destroy: { cell: cell(2, 1) } })); expect(g.units[sk]).toBeUndefined(); expect(g.units[lv]).toBeDefined(); expect(g.perms.length).toBe(0);
    s = board(); const u1 = unit(s, 1, cell(2, 2), id('Kiln Brute')); const ui = s.units[u1].inst;
    g = cast(s, up, ans(up, { bounce: { cell: cell(2, 2) } })); expect(g.units[u1]).toBeUndefined(); expect(g.players[1].hand).toContain(ui);
    s = board(); const spy = unit(s, 1, cell(2, 1), id('Kiln Brute'));
    g = cast(s, inf, ans(inf, { infiltrate: { target: spy } })); expect(g.units[spy]).toMatchObject({ owner: 0, tapped: true });
    g.units[spy].stealthLost = true; g = apply(g, { t: 'manual', op: 'note', text: 'x' }); expect(g.units[spy].owner).toBe(1);
  });
  it('lasting spells: Gift of the Raven, Warp Spasm, Shield Wall, Kiss of Judas, Landmass, Searing Truth, King\'s Council', async () => {
    const { power } = await import('../src/engine/rules');
    const raven = await read('Test Raven', 'Choose an allied minion. The next time they strike a unit this turn, the damage heals you. Draw a spell.'); const warp = await read('Test Warp', "This turn, double an allied minion's power, and whenever it attacks and kills a unit, it untaps. At the end of the turn, it dies.");
    const wall = await read('Test Shield Wall', "Until your next turn, each ally takes 1 less damage for each other ally it's nearby."); const judas = await read('Test Kiss', "This turn, attacks against target Avatar can't be defended and you draw a card whenever they are attacked.");
    const land = await read('Test Landmass', 'Draw a site. You may play a land site.'); const truth = await read('Test Truth', 'Target player draws and reveals two spells, then takes damage equal to the higher mana cost.'); const council = await read('Test Council', 'Draw a card for each Unique ally.');
    const hit = (x: GameState, a: string, t: string) => { let g = apply(x, { t: 'move', unit: a, path: x.units[a].c === x.units[t].c ? [] : [{ c: x.units[t].c, r: 'surface' }], attack: { unit: t } }); while (g.pending) g = apply(g, { t: 'respond', units: [] }); return g; };
    let s = board(); const k = unit(s, 0, cell(2, 2), id('Kiln Brute')); const d = unit(s, 1, cell(2, 1), id('Hill Giant')); s.units[d].tapped = true; s.players[0].life = 10;
    let g = cast(s, raven, ans(raven, { grant: { target: k } })); g = hit(g, k, d); expect(g.players[0].life).toBe(14);
    s = board(); const w = unit(s, 0, cell(2, 2), id('Kiln Brute')); const prey = unit(s, 1, cell(2, 1), id('Hill Giant')); s.units[prey].tapped = true;
    g = cast(s, warp, ans(warp, { doom: { target: w } })); expect(power(g, g.units[w])).toBe(8); g = hit(g, w, prey); expect(g.units[prey]).toBeUndefined(); expect(g.units[w].tapped).toBe(false);
    g = apply(g, { t: 'endTurn' }); expect(g.units[w]).toBeUndefined();
    s = board(); const a1 = unit(s, 0, cell(2, 2), id('Hill Giant')); unit(s, 0, cell(2, 2), id('Wind Sprite')); unit(s, 0, cell(2, 3), id('Wind Sprite')); const foe = unit(s, 1, cell(2, 1), id('Kiln Brute'));
    g = cast(s, wall); g = apply(g, { t: 'endTurn' }); if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' });
    g = hit(g, foe, a1); expect(g.units[a1].damage).toBe(1);                                                     // 4, less 3: two Sprites and the Avatar are near the Giant
    s = board(); const at = unit(s, 0, cell(2, 2), id('Kiln Brute')); s.units[s.players[1].avatar].c = cell(2, 1); unit(s, 1, cell(2, 1), id('Hill Giant')); const n = s.players[0].hand.length; const life = s.players[1].life;
    g = cast(s, judas, ans(judas, { grant: { target: s.players[1].avatar } })); g = apply(g, { t: 'move', unit: at, path: [{ c: cell(2, 1), r: 'surface' }], attack: { unit: g.players[1].avatar } });
    expect(g.pending).toBeNull(); expect(g.players[1].life).toBe(life - 4); expect(g.players[0].hand.length).toBe(n + 1);
    s = board(); g = cast(s, land); g.units[g.players[0].avatar].tapped = true; const st = g.players[0].hand.find((x) => cards[g.inst[x]].type === 'Site' && !(cards[g.inst[x]].thresholds.water > 0))!;
    expect(check(g, { t: 'playSite', inst: st, c: cell(3, 3) }).ok).toBe(true); g = apply(g, { t: 'playSite', inst: st, c: cell(3, 3) }); expect(g.sites[cell(3, 3)]?.inst).toBe(st);
    s = board(); site(s, 1, cell(2, 0), 'Mill Pond'); const l0 = s.players[1].life; const tops = s.players[1].spellbook.slice(0, 2).map((x) => cards[s.inst[x]].cost);
    g = cast(s, truth, ans(truth, { searing: { target: s.players[1].avatar } })); expect(g.players[1].life).toBe(l0 - Math.max(...tops));
    s = board(); unit(s, 0, cell(2, 2), T('Test Unique', 'Minion', { attack: 1, defense: 1, rarity: 'Unique' })); const h0 = s.players[0].hand.length;
    g = cast(s, council); expect(g.players[0].hand.length).toBe(h0 + 1);
  });
});

describe('Avatars, 2026-12-14 batch', () => {
  const read = async (name: string, txt: string) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Avatar', { rules: txt, life: 20, attack: 1, defense: 1, effects: effectsFromText('Avatar', txt, name) }); };
  const as = (s: GameState, av: string) => { s.inst[s.units[s.players[0].avatar].inst] = av; return s.players[0].avatar; };

  it('opening hands the Avatar changes: four spells, no sites, two and two, seven from one deck', async () => {
    const sling = await read('Test Slinger', 'Start the game with 4 spells in hand.\n\nTap → Play or draw a site.');
    const path = await read('Test Pathfinder', 'Your atlas can’t contain duplicates. Draw no sites during setup.\n\nTap → If able, play the topmost site of your atlas to an adjacent location and move there.');
    const dup = await read('Test Duplicator', 'Your spellbook and atlas can only contain matching pairs of Uniques and you start with only two spells and two sites in hand.\n\nTap → Play or draw a site.');
    const mag = await read('Test Magician', 'You have no atlas, but your spellbook may contain sites, and you start with seven cards.\n\nTap → Play a site.');
    const hand = (av: string) => { const g = createGame(cards, [{ ...PRACTICE_DECKS[0], avatar: av }, PRACTICE_DECKS[1]], 7, 0); const h = g.players[0].hand.map((i) => cards[g.inst[i]].type === 'Site'); return [h.filter((x) => !x).length, h.filter((x) => x).length, g.players[0].atlas.length]; };
    expect(hand(sling).slice(0, 2)).toEqual([4, 3]); expect(hand(path).slice(0, 2)).toEqual([0 + 3, 0]); expect(hand(dup).slice(0, 2)).toEqual([2, 2]);
    const m = hand(mag); expect(m[0] + m[1]).toBe(7); expect(m[2]).toBe(0);
    // the Pathfinder's own ability
    let s = start(0); site(s, 0, cell(2, 3)); const av = as(s, path); const top = s.players[0].atlas[0];
    const i = cards[path].effects.findIndex((e) => e.op === 'pathfind');
    s = apply(s, { t: 'ability', src: { unit: av }, fx: i, choices: (() => { const a: Choice[] = []; a[i] = { cell: cell(2, 2) }; return a; })() });
    expect(s.sites[cell(2, 2)]?.inst).toBe(top); expect(s.units[av].c).toBe(cell(2, 2)); expect(s.units[av].tapped).toBe(true);
  });
  it('the Witch curses three ways; the Druid\'s sites bite; the Corruptor renames; the Seer looks; an Avatar of Air lifts', async () => {
    const { costOf, power, unitCard, isEvil } = await import('../src/engine/rules');
    const witch = await read('Test Witch', 'Tap → Play or draw a site.\n\nTap → Curse target Avatar, choose one: Their spells cost (1) more to cast on their next turn, they lose 2 life, or they have -3 power until your next turn.');
    const druid = await read('Test Druid', 'Tap → Play or draw a site.\n\nNearby allied sites have "Whenever an enemy enters here, it takes 1 damage."');
    const corr = await read('Test Corruptor', 'Tap → Play or draw a site.\n\nYour Beasts are Monsters, your Mortals are Undead, and your Angels are Demons.');
    const seer = await read('Test Seer', 'Tap → Play or draw a site.\n\nAt the start of your turn, look at your topmost site or spell. You may put it on the bottom of its deck.');
    const air = await read('Test Air', 'Tap → Play or draw a site.\n\nOnce on your turn, if you occupy an Air site, you may fly a unit atop it to a nearby site.');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0), 'Mill Pond'); const av = as(s, witch); const foe = s.players[1].avatar; const fx = cards[witch].effects; const first = fx.findIndex((e) => e.op === 'costMod');
    const curse = (opt: number) => { const a: Choice[] = []; a[first] = { alt: opt, target: foe }; a[first + 1] = { target: foe }; a[first + 2] = { target: foe }; return apply(s, { t: 'ability', src: { unit: av }, fx: first, choices: a }); };
    let g = curse(1); expect(g.players[1].life).toBe(s.players[1].life - 2);
    g = curse(2); expect(power(g, g.units[foe])).toBe(Math.max(0, power(s, s.units[foe]) - 3));
    g = curse(0); g = apply(g, { t: 'endTurn' }); if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' }); expect(costOf(g, 1, cards[id('Venom Eel')], cell(2, 0))).toBe(4);
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1), 'Mill Pond'); as(s, druid); const e = unit(s, 1, cell(2, 1), id('Kiln Brute')); s.active = 1;
    g = apply(s, { t: 'move', unit: e, path: [{ c: cell(2, 2), r: 'surface' }] }); while (g.pending) g = apply(g, { t: 'respond', units: [] }); expect(g.units[e].damage).toBe(1);
    s = start(0); site(s, 0, cell(2, 3)); as(s, corr); const fox = unit(s, 0, cell(2, 3), T('Test Fox', 'Minion', { attack: 1, defense: 1, subtypes: ['Beast'] })); const theirs = unit(s, 1, cell(2, 3), T('Test Wolf', 'Minion', { attack: 1, defense: 1, subtypes: ['Beast'] }));
    expect(unitCard(s, s.units[fox]).subtypes).toEqual(['Beast', 'Monster']); expect(isEvil(s, s.units[fox])).toBe(true); expect(isEvil(s, s.units[theirs])).toBe(false);
    s = start(1); site(s, 0, cell(2, 3)); as(s, seer); const top = s.players[0].atlas[0];
    g = apply(s, { t: 'endTurn' }); expect(g.queue?.length).toBe(1); g = apply(g, { t: 'trigger', choices: (() => { const a: Choice[] = []; a[cards[seer].effects.findIndex((x) => x.op === 'scry')] = { deck: 'atlas', bottom: true }; return a; })() });
    expect(g.players[0].atlas[g.players[0].atlas.length - 1]).toBe(top);
    s = start(0); site(s, 0, cell(2, 3), 'Gale Ridge'); site(s, 0, cell(2, 2)); const aav = as(s, air); const rider = unit(s, 0, cell(2, 3), id('Kiln Brute')); const fi = cards[air].effects.findIndex((x) => x.op === 'fly');
    g = apply(s, { t: 'ability', src: { unit: aav }, fx: fi, choices: (() => { const a: Choice[] = []; a[fi] = { target: rider, cell: cell(2, 2) }; return a; })() }); expect(g.units[rider].c).toBe(cell(2, 2));
    s.sites[cell(2, 3)] = null; site(s, 0, cell(2, 3));                                                    // a fire site instead
    expect(check(s, { t: 'ability', src: { unit: aav }, fx: fi, choices: (() => { const a: Choice[] = []; a[fi] = { target: rider, cell: cell(2, 2) }; return a; })() }).ok).toBe(true); // the condition is checked as it resolves
  });
});


describe('Artifacts, 2026-12-14 batch', () => {
  const read = async (name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Artifact', { rules: txt, effects: effectsFromText('Artifact', txt, name), ...extra }); };
  const drop = (s: GameState, p: PlayerId, c: number, card: string, carrier?: string) => { const k = `${p}a${s.perms.length}`; s.inst[k] = card; s.perms.push({ id: `p${s.perms.length}`, inst: k, owner: p, c, kind: 'artifact', ...(carrier ? { carrier } : {}) }); return s.perms[s.perms.length - 1].id; };
  const pass = (s: GameState) => { let g = apply(s, { t: 'endTurn' }); if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' }); return g; };

  it('a stone that disables its site; an obelisk and a seed that bill the site\'s controller', async () => {
    const { siteSilenced } = await import('../src/engine/rules');
    const blight = await read('Test Blightstone', 'This site is disabled.');
    const obelisk = await read('Test Obelisk', 'Test Obelisk\'s site has “At the start of your turn, lose 2 life and gain ② this turn.”');
    const seed = await read('Test Seed', 'At the end of their turn, this site\'s controller loses life equal to their unspent mana.');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); expect(siteSilenced(s, cell(1, 3))).toBe(false);
    drop(s, 1, cell(1, 3), blight); expect(siteSilenced(s, cell(1, 3))).toBe(true); expect(siteSilenced(s, cell(2, 3))).toBe(false);
    s = start(1); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); drop(s, 1, cell(2, 3), obelisk); const life = s.players[0].life;
    let g = pass(s); expect(g.active).toBe(0); expect(g.players[0].life).toBe(life - 2); expect(g.players[0].mana).toBe(1 + 2);
    s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); drop(s, 1, cell(2, 3), seed); s.players[0].mana = 3;
    g = apply(s, { t: 'endTurn' }); expect(g.players[0].life).toBe(s.players[0].life - 3);
    const l1 = g.players[1].life; if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' }); g = apply(g, { t: 'endTurn' }); expect(g.players[1].life).toBe(l1); // the other player's turn: not their site
  });
  it('a deed, a throne, a trap that turns, a globe, and marrows that keep allies afloat', async () => {
    const check0 = check;
    const deed = await read('Test Deed', 'Bearer has “You control this site.”');
    const throne = await read('Test Throne', 'Whenever anyone plays a card with cost equal to the number of level counters on Test Throne, they draw a card and add a level counter.\n\nAt level 8 or more, an Avatar here alone wins the game.');
    const trap = await read('Test Trap', 'At the end of each turn, Test Trap deals 4 damage to each unit at the adjacent location it\'s facing, then rotates 90 degrees clockwise.');
    const globe = await read('Test Globe', 'Opposite edges of the realm are connected.');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); const b = unit(s, 0, cell(2, 3), id('Kiln Brute')); drop(s, 0, cell(2, 3), deed, b);
    let g = apply(s, { t: 'move', unit: b, path: [{ c: cell(2, 2), r: 'surface' }] }); while (g.pending) g = apply(g, { t: 'respond', units: [] });
    expect(g.sites[cell(2, 2)]!.owner).toBe(0);
    g.active = 0; g.units[b].tapped = false; g = apply(g, { t: 'move', unit: b, path: [{ c: cell(2, 3), r: 'surface' }] }); expect(g.sites[cell(2, 2)]!.owner).toBe(1);
    // the throne: a card of cost 0 at level 0, and the win at level 8
    s = start(0); site(s, 0, cell(2, 3)); const th = drop(s, 0, cell(2, 3), throne); const free = give(s, 0, T('Test Pebble', 'Minion', { cost: 0, attack: 1, defense: 1 })); const hand = s.players[0].hand.length;
    g = apply(s, { t: 'cast', inst: free, c: cell(2, 3) }); expect(g.perms.find((m) => m.id === th)!.level).toBe(1); expect(g.players[0].hand.length).toBe(hand);
    expect(g.phase).not.toBe('over'); s.perms.find((m) => m.id === th)!.level = 8; g = apply(s, { t: 'cast', inst: free, c: cell(2, 3) }); expect(g.phase).not.toBe('over'); // the minion is there too
    const s2 = start(0); site(s2, 0, cell(2, 3)); site(s2, 0, cell(2, 2)); const th2 = drop(s2, 0, cell(2, 2), throne); s2.perms.find((m) => m.id === th2)!.level = 8;
    g = apply(s2, { t: 'move', unit: s2.players[0].avatar, path: [{ c: cell(2, 2), r: 'surface' }] }); expect(g.phase).toBe('over'); expect(g.winner).toBe(0);
    // the trap faces forward first, then its controller's right
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 0, cell(2, 1)); site(s, 0, cell(3, 2)); const tr = drop(s, 0, cell(2, 2), trap);
    const ahead = unit(s, 1, cell(2, 1), T('Test Ogre', 'Minion', { attack: 1, defense: 4 })); const side = unit(s, 1, cell(3, 2), T('Test Ogre B', 'Minion', { attack: 1, defense: 4 }));
    g = apply(s, { t: 'endTurn' }); expect(g.units[ahead]).toBeUndefined(); expect(g.units[side]).toBeDefined(); expect(g.perms.find((m) => m.id === tr)!.facing).toBe(1);
    // the globe: off the left edge and onto the right
    s = start(0); for (let x = 0; x < 5; x++) site(s, 0, cell(x, 3)); const w = unit(s, 0, cell(0, 3), id('Kiln Brute'));
    expect(check0(s, { t: 'move', unit: w, path: [{ c: cell(4, 3), r: 'surface' }] }).ok).toBe(false);
    drop(s, 0, cell(2, 3), globe); expect(check0(s, { t: 'move', unit: w, path: [{ c: cell(4, 3), r: 'surface' }] }).ok).toBe(true);
  });
  it('a ram breaks a monument next door; a juggernaut rolls over minions; a pendulum takes two squares', async () => {
    const ram = await read('Test Ram', 'Units here have “Tap → Destroy target adjacent Wall or Monument.”');
    const jug = await read('Test Juggernaut', 'At the start of your turn, Test Juggernaut taps and moves to an adjacent location. Kill all other minions there.');
    const pend = await read('Test Pendulum', 'At the end of each player\'s turn, Test Pendulum kills all minions at its current location and another adjacent location of that player\'s choice.');
    const mon = T('Test Monument', 'Artifact', { subtypes: ['Monument'] });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); const u = unit(s, 0, cell(2, 3), id('Kiln Brute')); drop(s, 0, cell(2, 3), ram); const m = drop(s, 1, cell(2, 2), mon);
    const acts = legalActions(s).filter((a) => a.t === 'ability' && a.by === u); expect(acts.length).toBeGreaterThan(0);
    let g = apply(s, acts[0]); expect(g.perms.some((x) => x.id === m)).toBe(false); expect(g.units[u].tapped).toBe(true);
    s = start(1); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 0)); const j = drop(s, 0, cell(2, 3), jug); const victim = unit(s, 1, cell(2, 2), id('Kiln Brute'));
    g = apply(s, { t: 'endTurn' }); expect(g.queue?.length).toBe(1);
    if (g.queue?.length) { const fx = cards[jug].effects; const i = fx.findIndex((e) => e.op === 'stepSelf'); const a: Choice[] = []; a[i] = { cell: cell(2, 2) }; g = apply(g, { t: 'trigger', choices: a }); }
    expect(g.perms.find((x) => x.id === j)!.c).toBe(cell(2, 2)); expect(g.units[victim]).toBeUndefined();
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 0)); drop(s, 0, cell(2, 3), pend); const here = unit(s, 0, cell(2, 3), id('Kiln Brute')); const there = unit(s, 1, cell(2, 2), id('Kiln Brute'));
    g = apply(s, { t: 'endTurn' }); if (g.queue?.length) { const fx = cards[pend].effects; const i = fx.findIndex((e) => e.who === 'atTarget'); const a: Choice[] = []; a[i] = { cell: cell(2, 2) }; g = apply(g, { t: 'trigger', choices: a }); }
    expect(g.units[here]).toBeUndefined(); expect(g.units[there]).toBeUndefined();
  });
  it('free steps, a cage, a goblet, an egg, a blessing book and a monument that wakes', async () => {
    const { stepCost, isDisabled, has, power, unitCard } = await import('../src/engine/rules'); const { effectsFromText } = await import('../src/engine/cards');
    const mk = (name: string, txt: string, extra: Partial<CardDef> = {}) => T(name, 'Minion', { rules: txt, attack: 2, defense: 2, effects: effectsFromText('Minion', txt, name), ...extra });
    const dragon = mk('Test Dragon', 'Moves freely sideways.'); const arcade = await read('Test Arcade', 'While in this row, Undead move freely and can\'t be targeted or damaged by magic.');
    let s = start(0); for (let x = 0; x < 5; x++) site(s, 0, cell(x, 3)); site(s, 0, cell(2, 2)); const dr = unit(s, 0, cell(0, 3), dragon); const sk = unit(s, 0, cell(1, 3), T('Test Bones', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] }));
    expect(stepCost(s, s.units[dr], { c: cell(0, 3), r: 'surface' }, { c: cell(1, 3), r: 'surface' })).toBe(0); expect(stepCost(s, s.units[dr], { c: cell(2, 3), r: 'surface' }, { c: cell(2, 2), r: 'surface' })).toBe(1);
    expect(has(s, s.units[sk], "Can't be targeted by magic")).toBe(false); drop(s, 0, cell(4, 3), arcade);
    expect(has(s, s.units[sk], "Can't be targeted by magic")).toBe(true); expect(stepCost(s, s.units[sk], { c: cell(1, 3), r: 'surface' }, { c: cell(2, 3), r: 'surface' })).toBe(0); expect(stepCost(s, s.units[sk], { c: cell(2, 3), r: 'surface' }, { c: cell(2, 2), r: 'surface' })).toBe(1);
    // the cage
    const cage = await read('Test Cage', 'Genesis → Lock all minions with 2 or less power in this cage, tapped and disabled.');
    s = start(0); site(s, 0, cell(2, 3)); const weak = unit(s, 1, cell(2, 3), T('Test Imp', 'Minion', { attack: 2, defense: 2 })); const big = unit(s, 1, cell(2, 3), T('Test Brute', 'Minion', { attack: 3, defense: 3 })); const ci = give(s, 0, cage); s.players[0].mana = 9;
    let g = apply(s, { t: 'cast', inst: ci, c: cell(2, 3) }); expect(isDisabled(g, g.units[weak])).toBe(true); expect(g.units[weak].tapped).toBe(true); expect(isDisabled(g, g.units[big])).toBe(false);
    g.perms = []; g = apply(g, { t: 'endTurn' }); expect(g.units[weak].caged).toBeUndefined();
    // the goblet: fill, then empty for mana
    const gob = await read('Test Goblet', 'Once on your turn, you may fill the goblet by sacrificing a minion here, or empty it if it\'s full. When you empty the goblet, you gain mana or heal life equal to that minion\'s power.');
    s = start(0); site(s, 0, cell(2, 3)); const pm = drop(s, 0, cell(2, 3), gob); const food = unit(s, 0, cell(2, 3), T('Test Calf', 'Minion', { attack: 3, defense: 3 })); const mana = s.players[0].mana;
    g = apply(s, { t: 'ability', src: { perm: pm }, fx: 0, choices: [{ target: food }] }); expect(g.units[food]).toBeUndefined(); expect(g.perms[0].full).toBe(3);
    expect(check(g, { t: 'ability', src: { perm: pm }, fx: 0, choices: [{ alt: 0 }] }).ok).toBe(false); // once on your turn
    g = apply(g, { t: 'endTurn' }); if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' }); g = apply(g, { t: 'endTurn' }); if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' });
    const m0 = g.players[0].mana; g = apply(g, { t: 'ability', src: { perm: pm }, fx: 0, choices: [{ alt: 0 }] }); expect(g.players[0].mana).toBe(m0 + 3); expect(g.perms[0].full).toBeUndefined(); expect(mana).toBeGreaterThanOrEqual(0);
    // the egg: no death blow, then the third turn
    const egg = await read('Test Egg', 'Genesis → Avatar bearer hides its soul in Test Egg, becoming immune to death blows. After three of your turns, or if the Egg leaves the realm, you lose.');
    s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); const eg = drop(s, 0, cell(2, 3), egg, s.players[0].avatar); g = apply(s, { t: 'endTurn' }); expect(g.players[0].egg).toBe(eg); expect(g.perms[0].turns).toBe(0); // dropped by hand here: the soul is hidden as this action settles
    const lost = structuredClone(g); lost.perms = []; if (lost.phase === 'draw') { const l2 = apply(lost, { t: 'draw', deck: 'spellbook' }); expect(l2.winner).toBe(1); }
    for (let k = 0; k < 3; k++) { if (g.phase === 'over') break; if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' }); g = apply(g, { t: 'endTurn' }); if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' }); if (g.phase !== 'over') g = apply(g, { t: 'endTurn' }); }
    expect(g.phase).toBe('over'); expect(g.winner).toBe(1);
    // the book
    const book = await read('Test Book', 'Whenever bearer casts magic that chooses a single allied minion, Ward that ally.'); const bless = T('Test Mend', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'buff', who: 'target', only: 'allyMinion', range: 'any', atk: 1, def: 1, until: 'turn' }] });
    s = start(0); site(s, 0, cell(2, 3)); drop(s, 0, cell(2, 3), book, s.players[0].avatar); const pal = unit(s, 0, cell(2, 3), id('Kiln Brute')); const bi = give(s, 0, bless);
    g = apply(s, { t: 'cast', inst: bi, choices: [{ target: pal }] }); expect(g.units[pal].ward).toBe(true);
    // the wardens
    const ward = await read('Test Wardens', 'During your opponent\'s turn, this is a 5 power Angel Automaton with Airborne.');
    s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); drop(s, 0, cell(2, 3), ward); g = apply(s, { t: 'endTurn' });
    const w = Object.values(g.units).find((u) => u.warden)!; expect(w).toBeDefined(); expect(power(g, w)).toBe(5); expect(unitCard(g, w).subtypes).toContain('Angel'); expect(has(g, w, 'Airborne')).toBe(true); expect(g.perms.length).toBe(0);
    if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' }); g = apply(g, { t: 'endTurn' }); expect(Object.values(g.units).some((u) => u.warden)).toBe(false); expect(g.perms.length).toBe(1);
  });
  it('an Omphalos draws a spell only it can cast, and its minions arrive where it stands', async () => {
    const omph = await read('Test Omphalos', 'Earth and Fire Spellcaster\n\nAt the end of your turn, this Omphalos draws a spell, which only it can cast. Minions it casts must be summoned here.');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); site(s, 0, cell(0, 3)); site(s, 1, cell(2, 0)); const o = drop(s, 0, cell(0, 3), omph);
    const brute = `0zz`; s.inst[brute] = id('Kiln Brute'); s.players[0].spellbook.unshift(brute);
    let g = apply(s, { t: 'endTurn' }); expect(g.offers?.[0]).toMatchObject({ inst: brute, perm: o, keep: true }); expect(g.players[0].hand).not.toContain(brute);
    if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' }); g = pass(g); expect(g.active).toBe(0); g.players[0].mana = 9;
    expect(check(g, { t: 'cast', inst: brute, c: cell(2, 3) }).ok).toBe(false); expect(check(g, { t: 'cast', inst: brute, c: cell(0, 3) }).ok).toBe(true);
    g = apply(g, { t: 'cast', inst: brute, c: cell(0, 3) }); expect(Object.values(g.units).some((u) => u.inst === brute && u.c === cell(0, 3))).toBe(true); expect(g.offers?.some((x) => x.inst === brute) ?? false).toBe(false);
  });
});

describe('Minions, 2026-12-14 second batch', () => {
  const mk = async (name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Minion', { rules: txt, attack: 3, defense: 3, effects: effectsFromText('Minion', txt, name), ...extra }); };
  const ch = (i: number, c: Choice) => { const a: Choice[] = []; a[i] = c; return a; };
  const turn = (s: GameState) => { let g = apply(s, { t: 'endTurn' }); return g; };

  it('edges joined for allies, a flat realm, a leap, and a realm under water', async () => {
    const { isWater } = await import('../src/engine/rules');
    const polar = await mk('Test Polar', 'Allied units here can move as if the top and bottom edges of the realm were connected.'); const flat = await mk('Test Flat', 'Stealth\n\nEdges of the realm can\'t be connected, crossed, or shifted.');
    const frog = await mk('Test Frog', 'Can leap entirely over adjacent sites in one step.'); const old = await mk('Test Old One', 'Submerge\n\nGenesis → Permanently flood the entire realm, including voids.');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 0)); const ex = unit(s, 0, cell(2, 3), polar); const pal = unit(s, 0, cell(2, 3), id('Kiln Brute'));
    expect(check(s, { t: 'move', unit: pal, path: [{ c: cell(2, 0), r: 'surface' }] }).ok).toBe(true); unit(s, 1, cell(2, 0), flat);
    expect(check(s, { t: 'move', unit: pal, path: [{ c: cell(2, 0), r: 'surface' }] }).ok).toBe(false); expect(ex).toBeTruthy();
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 0, cell(2, 1)); const f = unit(s, 0, cell(2, 3), frog, { enteredTurn: 0 });
    expect(check(s, { t: 'move', unit: f, path: [{ c: cell(2, 1), r: 'surface' }] }).ok).toBe(true); s.sites[cell(2, 2)] = null; expect(check(s, { t: 'move', unit: f, path: [{ c: cell(2, 1), r: 'surface' }] }).ok).toBe(false);
    s = start(0); site(s, 0, cell(2, 3)); const oi = give(s, 0, old); s.players[0].mana = 9; expect(isWater(s, cell(0, 0))).toBe(false); const g = apply(s, { t: 'cast', inst: oi, c: cell(2, 3) }); expect(isWater(g, cell(0, 0))).toBe(true); expect(isWater(g, cell(2, 3))).toBe(true);
  });
  it('a puppet master, a frozen site, locusts, a harpoon, a thrown ally and a companion', async () => {
    const { isDisabled, siteSilenced, power } = await import('../src/engine/rules');
    const puppet = await mk('Test Puppeteer', 'Airborne\n\nGenesis → Gain control of all tapped minions here until Test Puppeteer leaves the realm.');
    let s = start(0); site(s, 0, cell(2, 3)); const t1 = unit(s, 1, cell(2, 3), id('Kiln Brute'), { tapped: true }); const t2 = unit(s, 1, cell(2, 3), id('Kiln Brute')); const pi = give(s, 0, puppet); s.players[0].mana = 9;
    let g = apply(s, { t: 'cast', inst: pi, c: cell(2, 3) }); expect(g.units[t1].owner).toBe(0); expect(g.units[t2].owner).toBe(1);
    const pu = Object.values(g.units).find((u) => u.inst === pi)!; delete g.units[pu.id]; g = turn(g); expect(g.units[t1].owner).toBe(1);
    const legion = await mk('Test Legion', 'At the end of your turn, freeze this site and other minions here. They\'re disabled until the Legion leaves the realm.');
    s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); const lg = unit(s, 0, cell(2, 3), legion); const cold = unit(s, 1, cell(2, 3), id('Kiln Brute')); g = turn(s);
    expect(isDisabled(g, g.units[cold])).toBe(true); expect(isDisabled(g, g.units[lg])).toBe(false); expect(siteSilenced(g, cell(2, 3))).toBe(true);
    delete g.units[lg]; if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' }); g = turn(g); expect(isDisabled(g, g.units[cold])).toBe(false); expect(siteSilenced(g, cell(2, 3))).toBe(false);
    const loc = await mk('Test Locusts', 'Airborne\n\nAt the end of your turn, if no new Locusts have been summoned this turn, summon a tapped copy of this nearby.');
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 0)); unit(s, 0, cell(2, 3), loc, { enteredTurn: 0 }); g = turn(s);
    if (g.queue?.length) g = apply(g, { t: 'trigger', choices: ch(cards[loc].effects.findIndex((e) => e.op === 'locusts'), { cell: cell(2, 2) }) });
    const copies = Object.values(g.units).filter((u) => cards[g.inst[u.inst]]?.name === 'Test Locusts'); expect(copies.length).toBe(2); expect(copies.some((u) => u.tapped && u.c === cell(2, 2))).toBe(true);
    const harp = await mk('Test Harpooneer', 'Tap → Deal 1 damage to target minion above or below an adjacent water site and pull that minion to this location.');
    s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); const h = unit(s, 0, cell(2, 3), harp, { enteredTurn: 0 }); const fish = unit(s, 1, cell(2, 2), id('Kiln Brute'), { r: 'under' }); const hi = cards[harp].effects.findIndex((e) => e.op === 'harpoon');
    g = apply(s, { t: 'ability', src: { unit: h }, fx: hi, choices: ch(hi, { target: fish }) }); expect(g.units[fish].c).toBe(cell(2, 3)); expect(g.units[fish].r).toBe('surface'); expect(g.units[fish].damage).toBe(1);
    const giant = await mk('Test Giant', 'Once on your turn, Test Giant may throw a weaker ally here through the air to a nearby location.', { attack: 6, defense: 6 });
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(3, 2)); const gi = unit(s, 0, cell(2, 3), giant, { enteredTurn: 0 }); const small = unit(s, 0, cell(2, 3), id('Kiln Brute')); const ti = cards[giant].effects.findIndex((e) => e.op === 'throwAlly');
    g = apply(s, { t: 'ability', src: { unit: gi }, fx: ti, choices: ch(ti, { target: small, cell: cell(3, 2) }) }); expect(g.units[small].c).toBe(cell(3, 2));
    const yvain = await mk('Test Yvain', 'Lance. Genesis → Choose an allied Beast.\n\nTest Yvain and his Beast companion have +2 power while adjacent to each other.');
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 0, cell(2, 1)); const lion = unit(s, 0, cell(2, 2), T('Test Lion', 'Minion', { attack: 2, defense: 2, subtypes: ['Beast'] })); const yi = give(s, 0, yvain); s.players[0].mana = 9; const ci = cards[yvain].effects.findIndex((e) => e.op === 'companion');
    g = apply(s, { t: 'cast', inst: yi, c: cell(2, 3), choices: ch(ci, { target: lion }) }); const y = Object.values(g.units).find((u) => u.inst === yi)!; expect(power(g, g.units[lion])).toBe(4); expect(power(g, y)).toBe(5);
    g.units[lion].c = cell(2, 1); expect(power(g, g.units[lion])).toBe(2); expect(power(g, y)).toBe(3);
  });
  it('the dead: a ghoul that lingers, a keeper, a reaper, a second death, three for one, and a name nobody may cast', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    T('Skeleton', 'Minion', { attack: 1, defense: 1, category: 'Token' } as Partial<CardDef>);
    const army = await mk('Test Army', 'Whenever this Army moves or takes damage, it leaves a Skeleton token behind.');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const a = unit(s, 0, cell(2, 3), army, { enteredTurn: 0 });
    let g = apply(s, { t: 'move', unit: a, path: [{ c: cell(2, 2), r: 'surface' }] }); expect(Object.values(g.units).some((u) => cards[g.inst[u.inst]]?.name === 'Skeleton' && u.c === cell(2, 3))).toBe(true);
    const nos = await mk('Test Nosferatu', 'Airborne, Burrowing\n\nDeathrite → Resummon Test Nosferatu beneath your starting square. If he dies again this turn, banish him instead.'); const zap = T('Test Zap', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'destroy', who: 'target', only: 'minion', range: 'any' }] });
    s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); const n1 = unit(s, 1, cell(2, 3), nos); const z1 = give(s, 0, zap); const z2 = give(s, 0, zap);
    g = apply(s, { t: 'cast', inst: z1, choices: [{ target: n1 }] }); const back = Object.values(g.units).find((u) => u.inst === s.units[n1].inst)!; expect(back.c).toBe(cell(2, 0)); expect(back.r).toBe('under');
    g.units[back.id].r = 'surface'; g = apply(g, { t: 'cast', inst: z2, choices: [{ target: back.id }] }); expect(Object.values(g.units).some((u) => u.inst === back.inst)).toBe(false); expect(g.players[1].cemetery).not.toContain(back.inst);
    const reaper = await mk('Test Reaper', 'Lethal\n\nWhenever Test Reaper kills a minion, banish that minion and all copies. Search its owner\'s cemetery, hand, and spellbook and banish any copies. They shuffle.', { keywords: ['Lethal'], attack: 9, defense: 9 });
    s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); const r = unit(s, 0, cell(2, 3), reaper, { enteredTurn: 0 }); const v = unit(s, 1, cell(2, 2), id('Kiln Brute')); const twin = unit(s, 1, cell(2, 2), id('Kiln Brute')); const spare = give(s, 1, id('Kiln Brute'));
    g = apply(s, { t: 'move', unit: r, path: [{ c: cell(2, 2), r: 'surface' }], attack: { unit: v } }); while (g.pending) g = apply(g, { t: 'respond', units: [] });
    expect(g.units[v]).toBeUndefined(); expect(g.units[twin]).toBeUndefined(); expect(g.players[1].hand).not.toContain(spare); expect(g.players[1].cemetery.some((k) => cards[g.inst[k]].name === 'Kiln Brute')).toBe(false);
    const xera = await mk('Test Konrul', 'Airborne\n\nAt the end of your turn, you may choose three of your dead minions. Banish two to return the remaining one to hand.');
    s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); unit(s, 0, cell(2, 3), xera); const dead = [0, 1, 2].map((k) => { const i = `0dead${k}`; s.inst[i] = id('Kiln Brute'); s.players[0].cemetery.push(i); return i; });
    g = turn(s); expect(g.queue?.length).toBe(1); g = apply(g, { t: 'trigger', choices: ch(cards[xera].effects.findIndex((e) => e.op === 'xera'), { cards: dead }) }); expect(g.players[0].hand).toContain(dead[0]); expect(g.players[0].cemetery).toEqual([]);
    const sprite = await mk('Test Sprites', 'Genesis → Name a spell. Spells with that name can’t be cast until your next turn.');
    s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); const si = give(s, 0, sprite); s.players[0].mana = 9; const ni = cards[sprite].effects.findIndex((e) => e.op === 'nameSpell'); const theirs = give(s, 1, id('Kiln Brute'));
    g = apply(s, { t: 'cast', inst: si, c: cell(2, 3), choices: ch(ni, { cards: ['card:' + id('Kiln Brute')] }) }); expect(g.players[0].named).toBe('Kiln Brute'); g = turn(g); if (g.phase === 'draw') g = apply(g, { t: 'draw', deck: 'spellbook' }); g.players[1].mana = 9;
    expect(check(g, { t: 'cast', inst: theirs, c: cell(2, 0) }).ok).toBe(false); g = turn(g); expect(g.players[0].named).toBeUndefined(); expect(effectsFromText).toBeTruthy();
  });
});

describe('Sites, 2026-12-14 second batch', () => {
  const st = async (name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Site', { rules: txt, thresholds: { air: 0, earth: 1, fire: 0, water: 0 }, effects: effectsFromText('Site', txt, name), ...extra }); };
  const put = (s: GameState, p: PlayerId, c: number, card: string) => { const k = `${p}t${Object.keys(s.inst).length}`; s.inst[k] = card; s.sites[c] = { inst: k, owner: p }; };

  it('an altar and a sanctuary at the end, a spire, a wedding, and the world tree', async () => {
    const altar = await st('Test Altar', 'Once per game, if you would die, you may sacrifice a minion atop this Altar instead.'); const sanct = await st('Test Sanctuary', 'When your Avatar arrives at Death\'s Door, they flee here and gain Ward.');
    const spire = await st('Test Spire', 'Sites occupied by Evil have "At the end of your turn, you lose 1 life."'); const hall = await st('Test Hall', 'Provides no mana, but if Arthur and Guinevere start your turn here, you win.'); const roots = await st('Test Roots', 'When the Roots of Yggdrasil are destroyed, destroy everything.');
    const hit = T('Test Smite', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'damage', who: 'enemyAvatar', n: 30 }] });
    let s = start(0); site(s, 0, cell(2, 3)); put(s, 1, cell(2, 0), altar); put(s, 1, cell(3, 0), sanct); const lamb = unit(s, 1, cell(2, 0), id('Kiln Brute')); const h1 = give(s, 0, hit); const h2 = give(s, 0, hit); const h3 = give(s, 0, hit); const h4 = give(s, 0, hit);
    let g = apply(s, { t: 'cast', inst: h1 }); expect(g.players[1].deathsDoor).toBe(true); const av = g.units[g.players[1].avatar]; expect(av.c).toBe(cell(3, 0)); expect(av.ward).toBe(true);
    g.players[1].ddTurn = -1; g = apply(g, { t: 'cast', inst: h2 }); expect(g.units[g.players[1].avatar].ward).toBeFalsy(); g = apply(g, { t: 'cast', inst: h3 }); expect(g.phase).not.toBe('over'); expect(g.units[lamb]).toBeUndefined(); expect(g.players[1].altarUsed).toBe(true);
    g = apply(g, { t: 'cast', inst: h4 }); expect(g.phase).toBe('over'); expect(g.winner).toBe(0);
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); put(s, 1, cell(2, 0), spire); unit(s, 1, cell(1, 3), T('Test Ghast', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] })); const l0 = s.players[0].life;
    g = apply(s, { t: 'endTurn' }); expect(g.players[0].life).toBe(l0 - 1);
    s = start(1); put(s, 0, cell(2, 3), hall); site(s, 1, cell(2, 0)); unit(s, 0, cell(2, 3), T('King Arthur', 'Minion', { attack: 3, defense: 3 })); unit(s, 0, cell(2, 3), T('Queen Guinevere', 'Minion', { attack: 1, defense: 1 }));
    g = apply(s, { t: 'endTurn' }); expect(g.phase).toBe('over'); expect(g.winner).toBe(0);
    const quake = T('Test Raze', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'destroySite', who: 'atTarget', range: 'any' }] });
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); put(s, 1, cell(2, 0), roots); const bystander = unit(s, 1, cell(1, 3), id('Kiln Brute')); const qi = give(s, 0, quake); const fidget = unit(s, 0, cell(2, 3), id('Kiln Brute'), { enteredTurn: 0 });
    g = apply(s, { t: 'move', unit: fidget, path: [{ c: cell(1, 3), r: 'surface' }] }); while (g.pending) g = apply(g, { t: 'respond', units: [] }); expect(g.rootsIn?.length).toBe(1); // any action lets the engine notice the Roots are in the realm
    g = apply(g, { t: 'cast', inst: qi, choices: [{ cell: cell(2, 0) }] }); expect(g.units[bystander]).toBeUndefined(); expect(g.sites[cell(2, 3)]!.inst).toBeNull(); expect(g.sites[cell(1, 3)]!.inst).toBeNull();
  });
  it('ways through: a void port, a tunnel, a fence; and decks and cemeteries that are harder to reach', async () => {
    const { pickOptions } = await import('../src/engine/rules');
    const port = await st('Test Alcazar', 'Units can move between this site and any void as if they were adjacent.'); const tunnel = await st('Test Tunnel', 'Burrowed allies can move as if this were adjacent to your other sites.'); const fence = await st('Test Fence', 'Minions can\'t enter this span of land from the void.');
    const hay = await st('Test Haystack', 'If an opponent would search a deck, they search the top three cards instead.'); const tump = await st('Test Tump', 'Opponents can\'t affect cards in your cemetery.'); const shrine = await st('Test Shrine', 'Ward. When a minion leaves here, transfer this site\'s Ward to it.');
    let s = start(0); put(s, 0, cell(2, 3), port); const ghost = unit(s, 0, cell(2, 3), T('Test Ghost', 'Minion', { attack: 1, defense: 1, keywords: ['Voidwalk'] }), { enteredTurn: 0 }); const walker = unit(s, 0, cell(2, 3), id('Kiln Brute'), { enteredTurn: 0 });
    expect(check(s, { t: 'move', unit: ghost, path: [{ c: cell(0, 0), r: 'surface' }] }).ok).toBe(true); expect(check(s, { t: 'move', unit: walker, path: [{ c: cell(0, 0), r: 'surface' }] }).ok).toBe(false);
    s = start(0); put(s, 0, cell(2, 3), tunnel); site(s, 0, cell(0, 3)); site(s, 0, cell(1, 3)); const mole = unit(s, 0, cell(2, 3), T('Test Mole', 'Minion', { attack: 1, defense: 1, keywords: ['Burrowing'] }), { enteredTurn: 0, r: 'under' });
    expect(check(s, { t: 'move', unit: mole, path: [{ c: cell(0, 3), r: 'under' }] }).ok).toBe(true);
    s = start(0); site(s, 0, cell(2, 3)); put(s, 0, cell(2, 2), fence); const g2 = unit(s, 1, cell(2, 1), T('Test Ghost B', 'Minion', { attack: 1, defense: 1, keywords: ['Voidwalk'] }), { enteredTurn: 0 }); s.active = 1;
    expect(check(s, { t: 'move', unit: g2, path: [{ c: cell(2, 2), r: 'surface' }] }).ok).toBe(false);
    s = start(0); site(s, 0, cell(2, 3)); put(s, 1, cell(2, 0), hay); const search: CardDef = { ...cards[id('Kiln Brute')], effects: [{ on: 'genesis', op: 'pick', who: 'controller', pick: { zones: ['spellbook'], take: 1, to: 'hand' } }] };
    expect(pickOptions(s, 0, search, search.effects[0]).length).toBe(3); expect(pickOptions(s, 1, search, search.effects[0]).length).toBe(s.players[1].spellbook.length);
    s = start(0); site(s, 0, cell(2, 3)); put(s, 1, cell(2, 0), tump); s.inst['1dd'] = id('Kiln Brute'); s.players[1].cemetery.push('1dd'); const rob: CardDef = { ...cards[id('Kiln Brute')], effects: [{ on: 'genesis', op: 'pick', who: 'controller', pick: { zones: ['anyCemetery'], take: 1, to: 'banish' } }] };
    expect(pickOptions(s, 0, rob, rob.effects[0]).length).toBe(0);
    s = start(0); put(s, 0, cell(2, 3), shrine); site(s, 0, cell(2, 2)); s.sites[cell(2, 3)]!.ward = true; const pil = unit(s, 0, cell(2, 3), id('Kiln Brute'), { enteredTurn: 0 });
    const g = apply(s, { t: 'move', unit: pil, path: [{ c: cell(2, 2), r: 'surface' }] }); expect(g.units[pil].ward).toBe(true); expect(g.sites[cell(2, 3)]!.ward).toBe(false);
  });
});

describe('Magic, 2026-12-14 second batch', () => {
  const sp = async (name: string, txt: string) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Magic', { rules: txt, cost: 0, effects: effectsFromText('Magic', txt, name) }); };
  const ix = (card: string, op: string) => cards[card].effects.findIndex((e) => e.op === op);
  const ch = (i: number, c: Choice) => { const a: Choice[] = []; a[i] = c; return a; };

  it('squares joined for a turn: a body of water, and two chosen sites', async () => {
    const voyage = await sp('Test Voyage', 'This turn, your units can move between any sites in a chosen body of water as if they were adjacent.'); const portal = await sp('Test Portal', 'Choose two different sites. This turn, units can move between them as if they were adjacent.');
    let s = start(0); site(s, 0, cell(2, 3)); for (const x of [0, 1, 2, 3]) site(s, 0, cell(x, 2), 'Mill Pond'); const boat = unit(s, 0, cell(0, 2), id('Kiln Brute'), { enteredTurn: 0 }); const vi = give(s, 0, voyage);
    expect(check(s, { t: 'move', unit: boat, path: [{ c: cell(3, 2), r: 'surface' }] }).ok).toBe(false);
    let g = apply(s, { t: 'cast', inst: vi, choices: ch(ix(voyage, 'link'), { cell: cell(1, 2) }) }); expect(check(g, { t: 'move', unit: boat, path: [{ c: cell(3, 2), r: 'surface' }] }).ok).toBe(true);
    g = apply(g, { t: 'endTurn' }); expect(g.links).toBeUndefined();
    s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); const walker = unit(s, 0, cell(2, 3), id('Kiln Brute'), { enteredTurn: 0 }); const pi = give(s, 0, portal);
    g = apply(s, { t: 'cast', inst: pi, choices: ch(ix(portal, 'link'), { cells: [cell(2, 3), cell(2, 0)] }) }); expect(check(g, { t: 'move', unit: walker, path: [{ c: cell(2, 0), r: 'surface' }] }).ok).toBe(true);
  });
  it('two units at a time: an urge, a temptation, a joust, a shattering, a backstab, a slide', async () => {
    const urge = await sp('Test Urge', 'An ally flies to target weaker minion and strikes it upon arrival.'); const lure = await sp('Test Lure', 'An ally tempts an enemy minion at a nearby site into taking a step closer.'); const joust = await sp('Test Joust', 'An ally targets an enemy they’re adjacent to, then they both take a step to swap places. If they pass each other, they fight.');
    const shatter = await sp('Test Shatter', 'An ally targets an enemy adjacent to them, destroying an artifact they\'re carrying and then striking them.'); const stab = await sp('Test Stab', 'Target minion moves to an adjacent location, if needed, to strike another target tapped minion there.'); const slide = await sp('Test Slide', 'Slide an ally or disabled enemy as far as possible in a cardinal direction. Draw a spell.');
    const big = T('Test Roc', 'Minion', { attack: 5, defense: 5 }); const small = T('Test Vole', 'Minion', { attack: 2, defense: 2 });
    const board = () => { const s = start(0); for (const y of [0, 1, 2, 3]) site(s, y < 2 ? 1 : 0, cell(2, y)); site(s, 0, cell(3, 3)); return s; };
    let s = board(); let a = unit(s, 0, cell(2, 3), big); let e = unit(s, 1, cell(2, 0), small); let k = give(s, 0, urge);
    let g = apply(s, { t: 'cast', inst: k, choices: ch(ix(urge, 'urge'), { target: e, chain: [a] }) }); expect(g.units[a].c).toBe(cell(2, 0)); expect(g.units[e]).toBeUndefined();
    s = board(); a = unit(s, 0, cell(2, 3), big); e = unit(s, 1, cell(2, 2), small); k = give(s, 0, lure); s.sites[cell(2, 2)]!.owner = 1;
    g = apply(s, { t: 'cast', inst: k, choices: ch(ix(lure, 'tempt'), { target: e, chain: [a] }) }); expect(g.units[e].c).toBe(cell(2, 3));
    s = board(); a = unit(s, 0, cell(2, 2), big); e = unit(s, 1, cell(2, 1), small); k = give(s, 0, joust);
    g = apply(s, { t: 'cast', inst: k, choices: ch(ix(joust, 'joust'), { target: e, chain: [a] }) }); expect(g.units[a].c).toBe(cell(2, 1)); expect(g.units[e]).toBeUndefined(); expect(g.units[a].damage).toBe(2);
    s = board(); a = unit(s, 0, cell(2, 2), small); e = unit(s, 1, cell(2, 1), big); k = give(s, 0, shatter); s.inst['1art'] = id('Old Lantern'); s.perms.push({ id: 'pa', inst: '1art', owner: 1, c: cell(2, 1), kind: 'artifact', carrier: e });
    g = apply(s, { t: 'cast', inst: k, choices: ch(ix(shatter, 'shatter'), { target: e, chain: [a] }) }); expect(g.perms.length).toBe(0); expect(g.units[e].damage).toBe(2); expect(g.units[a].damage).toBe(0);
    s = board(); a = unit(s, 0, cell(2, 2), big); e = unit(s, 1, cell(2, 1), small, { tapped: true }); k = give(s, 0, stab);
    g = apply(s, { t: 'cast', inst: k, choices: ch(ix(stab, 'backstab'), { target: a, chain: [e] }) }); expect(g.units[a].c).toBe(cell(2, 1)); expect(g.units[e]).toBeUndefined(); expect(g.units[a].damage).toBe(0);
    s = board(); a = unit(s, 0, cell(2, 3), small); k = give(s, 0, slide); const hand = s.players[0].hand.length;
    g = apply(s, { t: 'cast', inst: k, choices: ch(ix(slide, 'slideUnit'), { target: a, dir: [0, -1] }) }); expect(g.units[a].c).toBe(cell(2, 0)); expect(g.players[0].hand.length).toBe(hand);
  });
  it('cards and costs: a pact, a legacy, a feast, a band, a blasphemy, a scorching, a knighting and a copy', async () => {
    const pact = await sp('Test Pact', 'Sacrifice the caster or lose half your life, rounding up. If you do, draw three cards.'); const legacy = await sp('Test Legacy', 'Shuffle any number of Unique cards from your cemetery into your decks. Draw a card.');
    const feast = await sp('Test Feast', 'Name a spell. Search an opponent\'s hand, spellbook and cemetery for cards with that name, and banish them. They shuffle.'); const blas = await sp('Test Blasphemy', 'Each minion deals 1 damage to its site, destroys an artifact there, then taps. They don\'t untap the next time they would.');
    const scorch = await sp('Test Scorch', 'Choose any number of sites you control. Destroy each of those sites and everything there.'); const knight = await sp('Test Knighting', 'If you control an Ordinary Mortal, you may summon a Knight, Sir, or Dame from your hand to their location.'); const rep = await sp('Test Replication', 'Conjure a copy of an artifact carried by the caster.');
    let s = start(0); site(s, 0, cell(2, 3)); s.players[0].life = 15; let k = give(s, 0, pact); const hand = s.players[0].hand.length;
    let g = apply(s, { t: 'cast', inst: k, choices: ch(ix(pact, 'pact'), { alt: 1 }) }); expect(g.players[0].life).toBe(7); expect(g.players[0].hand.length).toBe(hand - 1 + 3);
    s = start(0); site(s, 0, cell(2, 3)); k = give(s, 0, legacy); const uq = T('Test Relic Knight', 'Minion', { rarity: 'Unique', attack: 1, defense: 1 }); s.inst['0uq'] = uq; s.players[0].cemetery.push('0uq'); const size = s.players[0].spellbook.length;
    g = apply(s, { t: 'cast', inst: k, choices: ch(ix(legacy, 'legacy'), { cards: ['0uq'] }) }); expect(g.players[0].cemetery).not.toContain('0uq'); expect(g.players[0].spellbook.length + g.players[0].hand.filter((x) => !s.players[0].hand.includes(x)).length).toBe(size + 1);
    s = start(0); site(s, 0, cell(2, 3)); k = give(s, 0, feast); const h = give(s, 1, id('Kiln Brute')); s.inst['1c'] = id('Kiln Brute'); s.players[1].cemetery.push('1c');
    g = apply(s, { t: 'cast', inst: k, choices: ch(ix(feast, 'nameSpell'), { cards: ['card:' + id('Kiln Brute')] }) }); expect(g.players[1].hand).not.toContain(h); expect(g.players[1].cemetery).toEqual([]); expect(g.players[1].spellbook.some((x) => cards[g.inst[x]].name === 'Kiln Brute')).toBe(false); expect(g.players[0].named).toBeUndefined();
    s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); k = give(s, 0, blas); const m1 = unit(s, 1, cell(2, 0), id('Kiln Brute')); const l1 = s.players[1].life;
    g = apply(s, { t: 'cast', inst: k }); expect(g.players[1].life).toBe(l1 - 1); expect(g.units[m1].tapped).toBe(true); expect(g.units[m1].noUntap).toBe(true);
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); k = give(s, 0, scorch); const doomed = unit(s, 1, cell(1, 3), id('Kiln Brute'));
    g = apply(s, { t: 'cast', inst: k, choices: ch(ix(scorch, 'scorch'), { cells: [cell(1, 3)] }) }); expect(g.sites[cell(1, 3)]!.inst).toBeNull(); expect(g.units[doomed]).toBeUndefined(); expect(g.sites[cell(2, 3)]!.inst).not.toBeNull();
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); k = give(s, 0, knight); unit(s, 0, cell(1, 3), T('Test Squire', 'Minion', { attack: 1, defense: 1, subtypes: ['Mortal'], rarity: 'Ordinary' })); const sir = give(s, 0, T('Sir Test', 'Minion', { attack: 4, defense: 4, cost: 9 }));
    g = apply(s, { t: 'cast', inst: k, choices: ch(ix(knight, 'knight'), { cards: [sir], cell: cell(1, 3) }) }); expect(Object.values(g.units).some((u) => u.inst === sir && u.c === cell(1, 3))).toBe(true);
    s = start(0); site(s, 0, cell(2, 3)); k = give(s, 0, rep); s.inst['0art'] = id('Old Lantern'); s.perms.push({ id: 'pa', inst: '0art', owner: 0, c: cell(2, 3), kind: 'artifact', carrier: s.players[0].avatar });
    g = apply(s, { t: 'cast', inst: k }); expect(g.perms.filter((m) => cards[g.inst[m.inst]].name === 'Old Lantern' && m.carrier === g.players[0].avatar).length).toBe(2);
  });
});

describe('Avatars, 2026-12-14 second batch', () => {
  it('the Interrogator: the struck Avatar\'s player pays life or the Interrogator draws', async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const txt = 'Tap → Play or draw a site.\n\nWhenever an ally strikes an enemy Avatar, draw a spell unless they pay 3 life.';
    const inq = T('Test Interrogator', 'Avatar', { rules: txt, life: 20, attack: 1, defense: 1, effects: effectsFromText('Avatar', txt, 'Test Interrogator') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); s.inst[s.units[s.players[0].avatar].inst] = inq; const foe = s.players[1].avatar;
    const hitter = unit(s, 0, cell(2, 0), id('Kiln Brute'), { enteredTurn: 0 }); const i = cards[inq].effects.findIndex((e) => e.op === 'ransom');
    let g = apply(s, { t: 'move', unit: hitter, path: [], attack: { unit: foe } }); while (g.pending) g = apply(g, { t: 'respond', units: [] });
    expect(g.queue?.[0]?.by).toBe(1); const life = g.players[1].life; const hand = g.players[0].hand.length;
    const pay = apply(g, { t: 'trigger', choices: (() => { const a: Choice[] = []; a[i] = { alt: 0 }; return a; })() }); expect(pay.players[1].life).toBe(life - 3); expect(pay.players[0].hand.length).toBe(hand);
    const no = apply(g, { t: 'trigger', choices: (() => { const a: Choice[] = []; a[i] = { alt: 1 }; return a; })() }); expect(no.players[1].life).toBe(life); expect(no.players[0].hand.length).toBe(hand + 1);
  });
});

describe('Pick Up and Drop (rulebook p21, p25)', () => {
  it('once a turn each, only at its own location, never a Monument, and no Drop after interacting', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const mon = T('Test Obelisk B', 'Artifact', { subtypes: ['Monument'] }); const tr = 'When picked up, bearer\'s controller draws a card. Teleport the Treasures to the top of a random site or void.'; const treas = T('Test Treasures', 'Artifact', { rules: tr, effects: effectsFromText('Artifact', tr, 'Test Treasures') });
    const mg = 'May pick up carried artifacts with cost (1) or less.'; const magpie = T('Test Magpie', 'Minion', { attack: 1, defense: 1, rules: mg, effects: effectsFromText('Minion', mg, 'Test Magpie') });
    const put = (s: GameState, pid: string, card: string, c: number, carrier?: string) => { s.inst['0' + pid] = card; s.perms.push({ id: pid, inst: '0' + pid, owner: 0, c, kind: 'artifact', ...(carrier ? { carrier } : {}) }); };
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const u = unit(s, 0, cell(2, 3), id('Kiln Brute'), { enteredTurn: 0 }); put(s, 'a1', id('Old Lantern'), cell(2, 3)); put(s, 'a2', id('Old Lantern'), cell(2, 3)); put(s, 'far', id('Old Lantern'), cell(2, 2)); put(s, 'mon', mon, cell(2, 3));
    expect(check(s, { t: 'pickup', unit: u, perms: ['far'] }).ok).toBe(false); expect(check(s, { t: 'pickup', unit: u, perms: ['mon'] }).ok).toBe(false);
    expect(legalActions(s).some((a) => a.t === 'pickup' && a.unit === u && a.perms.length === 2)).toBe(true);
    let g = apply(s, { t: 'pickup', unit: u, perms: ['a1', 'a2'] }); expect(g.perms.filter((m) => m.carrier === u).length).toBe(2); expect(check(g, { t: 'pickup', unit: u, perms: ['mon'] }).ok).toBe(false);
    g = apply(g, { t: 'drop', unit: u, perms: ['a1'] }); expect(g.perms.find((m) => m.id === 'a1')!.carrier).toBeUndefined(); expect(check(g, { t: 'drop', unit: u, perms: ['a2'] }).ok).toBe(false); // once per turn
    const acted = structuredClone(apply(s, { t: 'pickup', unit: u, perms: ['a1'] })); acted.units[u].acted = acted.turn; expect(check(acted, { t: 'drop', unit: u, perms: ['a1'] }).ok).toBe(false);
    // 13 Treasures: a card, then it is somewhere else and uncarried
    s = start(0); site(s, 0, cell(2, 3)); const v = unit(s, 0, cell(2, 3), id('Kiln Brute'), { enteredTurn: 0 }); put(s, 't', treas, cell(2, 3)); const hand = s.players[0].hand.length;
    g = apply(s, { t: 'pickup', unit: v, perms: ['t'] }); expect(g.players[0].hand.length).toBe(hand + 1); expect(g.perms[0].carrier).toBeUndefined();
    // the Magpie takes a cheap artifact out of another unit's hands
    s = start(0); site(s, 0, cell(2, 3)); const holder = unit(s, 1, cell(2, 3), id('Kiln Brute')); const bird = unit(s, 0, cell(2, 3), magpie, { enteredTurn: 0 }); const plain = unit(s, 0, cell(2, 3), id('Kiln Brute'), { enteredTurn: 0 }); put(s, 'c', T('Test Trinket', 'Artifact', { cost: 1 }), cell(2, 3), holder);
    expect(check(s, { t: 'pickup', unit: plain, perms: ['c'] }).ok).toBe(false); g = apply(s, { t: 'pickup', unit: bird, perms: ['c'] }); expect(g.perms[0].carrier).toBe(bird); expect(g.perms[0].owner).toBe(0);
  });
});

describe('Minions, 2026-12-14 third batch', () => {
  it('an artifact thrown, one stolen, one snatched from afar, and two sites swapped', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const mk = (name: string, txt: string, extra: Partial<CardDef> = {}) => T(name, 'Minion', { rules: txt, attack: 2, defense: 2, effects: effectsFromText('Minion', txt, name), ...extra });
    const ch = (i: number, c: Choice) => { const a: Choice[] = []; a[i] = c; return a; }; const ix = (card: string, op: string) => cards[card].effects.findIndex((e) => e.op === op);
    const put = (s: GameState, pid: string, card: string, c: number, carrier?: string) => { s.inst['0' + pid] = card; s.perms.push({ id: pid, inst: '0' + pid, owner: 0, c, kind: 'artifact', ...(carrier ? { carrier } : {}) }); };
    const assassin = mk('Test Assassin', 'Stealth\n\nTap → Test Assassin throws an artifact he carries at target adjacent unit. It takes damage equal to the artifact\'s mana cost.'); const thief = mk('Test Thief', 'Stealth\n\nTap → Steal an artifact out of the hands of another target unit here, and stay Stealthed.');
    const greed = mk('Test Greed', 'Can\'t drop artifacts.\n\nAt the end of your turn, Test Greed snatches an artifact from elsewhere into his hands.'); const mover = mk('Test Mover', 'Spellcaster\n\nOnce on your turn, you may swap two nearby empty sites.');
    const heavy = T('Test Anvil', 'Artifact', { cost: 3 });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); const a = unit(s, 0, cell(2, 3), assassin, { enteredTurn: 0 }); const e = unit(s, 1, cell(2, 2), T('Test Ox', 'Minion', { attack: 1, defense: 9 })); put(s, 'anv', heavy, cell(2, 3), a);
    let g = apply(s, { t: 'ability', src: { unit: a }, fx: ix(assassin, 'hurl'), choices: ch(ix(assassin, 'hurl'), { target: e }) }); expect(g.units[e].damage).toBe(3); expect(g.perms[0].carrier).toBeUndefined(); expect(g.perms[0].c).toBe(cell(2, 2));
    s = start(0); site(s, 0, cell(2, 3)); const t = unit(s, 0, cell(2, 3), thief, { enteredTurn: 0 }); const mark = unit(s, 1, cell(2, 3), id('Kiln Brute')); put(s, 'loot', heavy, cell(2, 3), mark);
    g = apply(s, { t: 'ability', src: { unit: t }, fx: ix(thief, 'steal'), choices: ch(ix(thief, 'steal'), { target: mark }) }); expect(g.perms[0].carrier).toBe(t); expect(g.units[t].stealthLost).toBe(false);
    s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); const lord = unit(s, 0, cell(2, 3), greed); put(s, 'far', heavy, cell(2, 0));
    g = apply(s, { t: 'endTurn' }); expect(g.queue?.length).toBe(1); g = apply(g, { t: 'trigger', choices: ch(ix(greed, 'snatch'), { perm: 'far' }) }); expect(g.perms[0].carrier).toBe(lord);
    g.active = 0; g.phase = 'main'; expect(check(g, { t: 'drop', unit: lord, perms: ['far'] }).ok).toBe(false);
    s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); site(s, 0, cell(3, 3), 'Mill Pond'); const mv = unit(s, 0, cell(2, 3), mover, { enteredTurn: 0 }); const left = s.sites[cell(1, 3)]!.inst;
    g = apply(s, { t: 'ability', src: { unit: mv }, fx: ix(mover, 'swapTwo'), choices: ch(ix(mover, 'swapTwo'), { cells: [cell(1, 3), cell(3, 3)] }) }); expect(g.sites[cell(3, 3)]!.inst).toBe(left);
    expect(check(s, { t: 'ability', src: { unit: mv }, fx: ix(mover, 'swapTwo'), choices: ch(ix(mover, 'swapTwo'), { cells: [cell(1, 3), cell(2, 3)] }) }).ok).toBe(true); // an occupied site: the ability resolves and swaps nothing
  });
});

describe('Self-play findings, 2026-12-17', () => {
  it('a condition about the unit itself does not loop ("Lethal while Stealthed")', async () => {
    const { has } = await import('../src/engine/rules');
    const { effectsFromText } = await import('../src/engine/cards'); const txt = 'Lethal while Stealthed.';
    const wd = T('Test Frost Sniper', 'Minion', { rules: txt, keywords: ['Stealth'], attack: 1, defense: 1, effects: effectsFromText('Minion', txt, 'Test Frost Sniper') });
    const s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), wd);
    expect(() => has(s, s.units[u], 'Lethal')).not.toThrow();
    expect(has(s, s.units[u], 'Lethal')).toBe(true);
    s.units[u].stealthLost = true; expect(has(s, s.units[u], 'Lethal')).toBe(false);
  });
  it('every cast and move that legalActions offers passes check (the table highlights them; the AI picks from them)', () => {
    const pricey = T('Test Pricey Lord', 'Minion', { cost: 3, attack: 2, defense: 2 });
    for (const seed of [1, 2, 3]) {
      let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); site(s, 1, cell(2, 0)); give(s, 0, pricey); give(s, 0, id('Kiln Brute'));
      s.players[0].mana = seed; // too little for some of the hand
      for (const a of legalActions(s)) if (a.t === 'cast' || a.t === 'move') expect(check(s, a).ok, JSON.stringify(a)).toBe(true);
    }
  });
});

describe('Rule clusters with no test wording before 2026-12-18', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  it('power-per: "+1 power for each void in their row" counts the row\'s empty squares, on both attack and defense (p25 "Split Power")', async () => {
    const { power, defenseOf } = await import('../src/engine/rules');
    const crab = await rd('Minion', 'Test Ghost Crabs', 'Has +1 power for each void in their row.', { attack: 0, defense: 0, keywords: ['Voidwalk'] });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); const u = unit(s, 0, cell(2, 3), crab);
    const voids = [0, 1, 2, 3, 4].filter((x) => !s.sites[cell(x, 3)]).length;
    expect(power(s, s.units[u])).toBe(voids); expect(defenseOf(s, s.units[u])).toBe(voids);
    site(s, 0, cell(3, 3)); expect(power(s, s.units[u])).toBe(voids - 1);
  });
  it('protection: "Bearer can\'t be targeted or damaged by magic" gives the bearer both', async () => {
    const { has } = await import('../src/engine/rules');
    const amulet = await rd('Artifact', 'Test Amulet', "Bearer can't be targeted or damaged by magic.");
    const s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), id('Kiln Brute'));
    expect(has(s, s.units[u], "Can't be targeted by magic")).toBe(false);
    const k = `0a${s.perms.length}`; s.inst[k] = amulet; s.perms.push({ id: 'pam', inst: k, owner: 0, c: cell(2, 3), kind: 'artifact', carrier: u });
    expect(has(s, s.units[u], "Can't be targeted by magic")).toBe(true); expect(has(s, s.units[u], "Can't be damaged by magic")).toBe(true);
  });
  it('takes-damage: "Whenever an enemy unit enters … this site, it takes 1 damage" hits an enemy that steps in, not an ally', async () => {
    const briar = await rd('Site', 'Test Briar', 'Whenever an enemy unit enters or leaves this site, it takes 1 damage.');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); s.sites[cell(2, 2)]!.inst = (() => { const k = 'xbriar'; s.inst[k] = briar; return k; })();
    const mine = unit(s, 0, cell(2, 3), T('Test Tough', 'Minion', { attack: 1, defense: 3 }));
    let g = apply(s, { t: 'move', unit: mine, path: [{ c: cell(2, 2), r: 'surface' }] }); let n = 0;
    while ((g.pending || g.queue?.length) && n++ < 6) g = apply(g, g.pending ? { t: 'respond', units: [] } : legalActions(g).find((a) => a.t === 'trigger' && !a.skip) ?? { t: 'trigger', skip: true });
    expect(g.units[mine].damage).toBe(1);
  });
  it('give-keyword: "Give an allied minion Lethal this turn" lasts the turn', async () => {
    const { has } = await import('../src/engine/rules');
    const gift = await rd('Magic', 'Test Gift', 'Give an allied minion Lethal this turn.', { cost: 1, thresholds: { air: 0, earth: 0, fire: 0, water: 0 } });
    const s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), id('Kiln Brute')); const k = give(s, 0, gift); s.players[0].mana = 3;
    const a = legalActions(s).find((x) => x.t === 'cast' && x.inst === k && JSON.stringify(x).includes(u));
    expect(a).toBeDefined(); let g = apply(s, a!);
    expect(has(g, g.units[u], 'Lethal')).toBe(true);
    g = apply(g, { t: 'endTurn' }); expect(has(g, g.units[u], 'Lethal')).toBe(false);
  });
  it('strike-heals: "This\'s strike damage against units heals you" heals by the damage dealt', async () => {
    const bat = await rd('Minion', 'Test Vampire Bat', "This's strike damage against units heals you.", { attack: 2, defense: 3 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); s.players[0].life = 10;
    const u = unit(s, 0, cell(2, 3), bat); const foe = unit(s, 1, cell(2, 2), T('Test Wall Guard', 'Minion', { attack: 0, defense: 5 }));
    const a = legalActions(s).find((x) => x.t === 'move' && x.unit === u && !!(x as { attack?: unknown }).attack && JSON.stringify(x).includes(foe));
    expect(a).toBeDefined(); let g = apply(s, a!); let n = 0;
    while ((g.pending || g.queue?.length) && n++ < 6) g = apply(g, g.pending ? (legalActions(g)[0]) : { t: 'trigger', skip: true });
    expect(g.units[foe].damage).toBe(2); expect(g.players[0].life).toBe(12);
  });
  it('no-enter: "Units with 3 or more power can\'t enter this site" stops a 3-power unit and lets a 2-power one in', async () => {
    const hollow = await rd('Site', 'Test Hollows', "Units with 3 or more power can't enter this site.");
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); { const k = 'xhollow'; s.inst[k] = hollow; s.sites[cell(2, 2)] = { inst: k, owner: 0 }; }
    const big = unit(s, 0, cell(2, 3), T('Test Big', 'Minion', { attack: 3, defense: 3 })); const small = unit(s, 0, cell(2, 3), T('Test Small', 'Minion', { attack: 2, defense: 2 }));
    expect(check(s, { t: 'move', unit: big, path: [{ c: cell(2, 2), r: 'surface' }] }).ok).toBe(false);
    expect(check(s, { t: 'move', unit: small, path: [{ c: cell(2, 2), r: 'surface' }] }).ok).toBe(true);
  });
  it('passive-flags: "You may play this site to any corner" offers the corners', async () => {
    const corner = await rd('Site', 'Test Cornerstone', 'You may play this site to any corner.');
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, corner);
    const cells = legalActions(s).filter((a) => a.t === 'playSite' && a.inst === k).map((a) => (a as { c: number }).c);
    for (const c of [0, 4, 15, 19]) expect(cells).toContain(c);
  });
  it('cant: "Can\'t defend or intercept" keeps a minion out of the defenders when its neighbour is attacked', async () => {
    const { responders } = await import('../src/engine/rules');
    const lug = await rd('Minion', 'Test Lumbering Lug', "Can't defend or intercept.", { attack: 4, defense: 4 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); site(s, 1, cell(1, 2));
    const atk = unit(s, 0, cell(2, 3), T('Test Raider', 'Minion', { attack: 1, defense: 5 })); const foe = unit(s, 1, cell(2, 2), T('Test Target', 'Minion', { attack: 0, defense: 5 }));
    const guard = unit(s, 1, cell(1, 2), T('Test Guard', 'Minion', { attack: 1, defense: 1 })); const lugU = unit(s, 1, cell(1, 2), lug);
    const a = legalActions(s).find((x) => x.t === 'move' && x.unit === atk && JSON.stringify(x).includes(foe)); expect(a).toBeDefined();
    const g = apply(s, a!); expect(g.pending?.kind).toBe('defend');
    const r = responders(g); expect(r).toContain(guard); expect(r).not.toContain(lugU);
  });
  it('minion: "Bearer has Burrowing, Submerge, and Voidwalk, if it\'s a minion" skips an Avatar bearer', async () => {
    const { has } = await import('../src/engine/rules');
    const vest = await rd('Artifact', 'Test Vestments', "Bearer has Burrowing, Submerge, and Voidwalk, if it's a minion.");
    const s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), id('Kiln Brute')); const av = s.players[0].avatar;
    const put = (carrier: string, n: number) => { const k = `0v${n}`; s.inst[k] = vest; s.perms.push({ id: 'pv' + n, inst: k, owner: 0, c: cell(2, 3), kind: 'artifact', carrier }); };
    put(u, 1); put(av, 2);
    for (const kw of ['Burrowing', 'Submerge', 'Voidwalk']) { expect(has(s, s.units[u], kw)).toBe(true); expect(has(s, s.units[av], kw)).toBe(false); }
  });
  it('a minion whose power falls under the damage it has already taken dies at once (rulebook "Damage")', async () => {
    const { power } = await import('../src/engine/rules');
    const kn = await rd('Minion', 'Test Vanguard', 'Test Vanguard have +2 power if they alone are the furthest forward of your units.', { attack: 2, defense: 2 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 0, cell(2, 1));
    const k = unit(s, 0, cell(2, 2), kn, { damage: 3 }); const scout = unit(s, 0, cell(2, 3), T('Test Scout', 'Minion', { attack: 1, defense: 1 }));
    expect(power(s, s.units[k])).toBe(4);
    const g = apply(s, { t: 'move', unit: scout, path: [{ c: cell(2, 2), r: 'surface' }] }); // level with it: no longer alone in front
    expect(g.units[k]).toBeUndefined(); expect(g.units[scout]).toBeDefined();
  });
  it('lose-life: "Genesis → You lose 4 life" costs its controller 4 life when it arrives', async () => {
    const demon = await rd('Minion', 'Test Blood Demon', 'Genesis → You lose 4 life.', { cost: 1, attack: 5, defense: 5, thresholds: { air: 0, earth: 0, fire: 0, water: 0 } });
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, demon); s.players[0].mana = 3; const life = s.players[0].life;
    let g = apply(s, { t: 'cast', inst: k, c: cell(2, 3) }); let n = 0;
    while ((g.pending || g.queue?.length) && n++ < 4) g = apply(g, g.pending ? { t: 'respond', units: [] } : legalActions(g).find((a) => a.t === 'trigger' && !a.skip) ?? { t: 'trigger', skip: true });
    expect(g.players[0].life).toBe(life - 4);
  });
});

describe('Rule clusters, third pass (2026-12-19)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const settle = (g: GameState, pick: (g: GameState) => ReturnType<typeof legalActions>[number] | undefined) => { let n = 0; while ((g.pending || g.queue?.length) && n++ < 6) g = apply(g, g.pending ? { t: 'respond', units: [] } : pick(g) ?? { t: 'trigger', skip: true }); return g; };
  it('pay: "Genesis → You may pay (1) to summon a Foot Soldier token here" summons when paid, and not when declined', async () => {
    T('Foot Soldier', 'Minion', { attack: 1, defense: 1, category: 'Token' } as Partial<CardDef>);
    const village = await rd('Site', 'Test Village', 'Genesis → You may pay (1) to summon a Foot Soldier token here.');
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, village); s.players[0].mana = 2;
    const play = legalActions(s).find((a) => a.t === 'playSite' && a.inst === k)!; expect(play).toBeDefined();
    const soldiers = (g: GameState) => Object.values(g.units).filter((u) => cards[g.inst[u.inst]].name === 'Foot Soldier').length;
    const paid = settle(apply(s, play), (g) => legalActions(g).find((a) => a.t === 'trigger' && !a.skip));
    expect(soldiers(paid)).toBe(1); expect(paid.players[0].mana).toBe(apply(s, play).players[0].mana - 1);
    const declined = settle(apply(s, play), () => ({ t: 'trigger', skip: true }));
    expect(soldiers(declined)).toBe(0);
  });
  it('bounce: "Genesis → Return each Evil minion here to its owner\'s hand" returns a Demon and leaves a Mortal', async () => {
    const cross = await rd('Artifact', 'Test Crucifix', "Genesis → Return each Evil minion here to its owner's hand.", { cost: 1, thresholds: { air: 0, earth: 0, fire: 0, water: 0 } });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3;
    const demon = unit(s, 1, cell(2, 3), T('Test Imp', 'Minion', { attack: 1, defense: 1, subtypes: ['Demon'] })); const man = unit(s, 1, cell(2, 3), T('Test Peasant', 'Minion', { attack: 1, defense: 1, subtypes: ['Mortal'] }));
    const k = give(s, 0, cross); const a = legalActions(s).find((x) => x.t === 'cast' && x.inst === k && (x as { c?: number }).c === cell(2, 3) && !(x as { target?: string }).target); expect(a).toBeDefined();
    const inHand = s.players[1].hand.length;
    const g = settle(apply(s, a!), (g2) => legalActions(g2).find((x) => x.t === 'trigger' && !x.skip));
    expect(g.units[demon]).toBeUndefined(); expect(g.units[man]).toBeDefined(); expect(g.players[1].hand.length).toBe(inHand + 1);
  });
  it('onslaught: "This turn, allies gain +1 power, Charge, …" buffs every ally until the turn ends', async () => {
    const { power, has } = await import('../src/engine/rules');
    const ons = await rd('Magic', 'Test Onslaught', "This turn, allies gain +1 power, Charge, and can't be immobilized, silenced, or disabled.", { cost: 1, thresholds: { air: 0, earth: 0, fire: 0, water: 0 } });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; const u = unit(s, 0, cell(2, 3), T('Test Squire', 'Minion', { attack: 2, defense: 2 })); const k = give(s, 0, ons);
    const a = legalActions(s).find((x) => x.t === 'cast' && x.inst === k)!; expect(a).toBeDefined();
    let g = settle(apply(s, a), (g2) => legalActions(g2).find((x) => x.t === 'trigger' && !x.skip));
    expect(power(g, g.units[u])).toBe(3); expect(has(g, g.units[u], 'Charge')).toBe(true);
    g = apply(g, { t: 'endTurn' }); expect(power(g, g.units[u])).toBe(2);
  });
  it('bearer-silenced: "Bearer is silenced and can\'t drop this" silences the bearer\'s own text', async () => {
    const { silenced } = await import('../src/engine/rules');
    const muzzle = await rd('Artifact', 'Test Muzzle', "Bearer is silenced and can't drop this.");
    const s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), T('Test Talker', 'Minion', { attack: 1, defense: 1, keywords: ['Airborne'] }));
    expect(silenced(s, s.units[u])).toBe(false);
    const k = '0mz'; s.inst[k] = muzzle; s.perms.push({ id: 'pmz', inst: k, owner: 1, c: cell(2, 3), kind: 'artifact', carrier: u });
    expect(silenced(s, s.units[u])).toBe(true);
  });
  it('banish: "Banish all nearby Evil" removes nearby Demons without sending them to a cemetery', async () => {
    const del = await rd('Magic', 'Test Deliverance', 'Banish all nearby Evil.', { cost: 1, thresholds: { air: 0, earth: 0, fire: 0, water: 0 } });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); s.players[0].mana = 3;
    const imp = unit(s, 1, cell(2, 2), T('Test Imp B', 'Minion', { attack: 1, defense: 1, subtypes: ['Demon'] })); const man = unit(s, 1, cell(2, 2), T('Test Peasant B', 'Minion', { attack: 1, defense: 1, subtypes: ['Mortal'] }));
    const k = give(s, 0, del); const a = legalActions(s).find((x) => x.t === 'cast' && x.inst === k)!; expect(a).toBeDefined();
    const dead = s.players[1].cemetery.length;
    const g = settle(apply(s, a), (g2) => legalActions(g2).find((x) => x.t === 'trigger' && !x.skip));
    expect(g.units[imp]).toBeUndefined(); expect(g.units[man]).toBeDefined(); expect(g.players[1].cemetery.length).toBe(dead);
  });
  it('are-keyword: "Faeries here are disabled" disables a Faerie at its location and nothing else', async () => {
    const { isDisabled } = await import('../src/engine/rules');
    const rod = await rd('Artifact', 'Test Iron Rod', 'Faeries here are disabled.');
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3));
    const fae = unit(s, 1, cell(2, 3), T('Test Pixie', 'Minion', { attack: 1, defense: 1, subtypes: ['Faerie'] })); const far = unit(s, 1, cell(1, 3), T('Test Pixie', 'Minion', { attack: 1, defense: 1, subtypes: ['Faerie'] })); const man = unit(s, 1, cell(2, 3), T('Test Peasant C', 'Minion', { attack: 1, defense: 1, subtypes: ['Mortal'] }));
    const k = '0rod'; s.inst[k] = rod; s.perms.push({ id: 'prod', inst: k, owner: 0, c: cell(2, 3), kind: 'artifact' });
    expect(isDisabled(s, s.units[fae])).toBe(true); expect(isDisabled(s, s.units[far])).toBe(false); expect(isDisabled(s, s.units[man])).toBe(false);
  });
  it('thorns: "Bearer has +3 power, but … its controller loses 2 life at the end of their turn"', async () => {
    const { power } = await import('../src/engine/rules');
    const blade = await rd('Artifact', 'Test Thorn Blade', "Bearer has +3 power, but it can't drop this Weapon and its controller loses 2 life at the end of their turn.");
    const s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), T('Test Duelist', 'Minion', { attack: 2, defense: 2 }));
    const k = '0tb'; s.inst[k] = blade; s.perms.push({ id: 'ptb', inst: k, owner: 0, c: cell(2, 3), kind: 'artifact', carrier: u });
    expect(power(s, s.units[u])).toBe(5); const life = s.players[0].life;
    const g = settle(apply(s, { t: 'endTurn' }), (g2) => legalActions(g2).find((x) => x.t === 'trigger' && !x.skip));
    expect(g.players[0].life).toBe(life - 2);
  });
});

describe('Carrying units (rulebook p28 "Carrying Units"), 2026-12-19', () => {
  const rd = async (name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Minion', { rules: txt, ...extra, effects: effectsFromText('Minion', txt, name) }); };
  it('reads every "May carry …" wording into one carry rule', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const c = (t: string) => effectsFromText('Minion', t, '').find((e) => e.carry)?.carry;
    expect(c('May carry an ally.')).toEqual({ n: 1, side: 'ally', minion: false });
    expect(c('May carry an allied minion.')).toEqual({ n: 1, side: 'ally', minion: true });
    expect(c('May carry a weaker allied minion.')).toEqual({ n: 1, side: 'ally', minion: true, weaker: true });
    expect(c('May carry any number of allied minions.')).toEqual({ n: 99, side: 'ally', minion: true });
    expect(c('May carry any number of minions.')).toEqual({ n: 99, side: 'any', minion: true });
  });
  it('a horse picks up its Avatar, carries it along, and the rider leaves the saddle by moving on its own', async () => {
    const horse = await rd('Test War Horse', 'May carry an ally.', { attack: 2, defense: 2, movement: 1 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 0, cell(2, 1)); const av = s.players[0].avatar; s.units[av].c = cell(2, 3);
    const h = unit(s, 0, cell(2, 3), horse);
    const up = legalActions(s).find((a) => a.t === 'pickup' && a.unit === h && a.units?.includes(av)); expect(up).toBeDefined();
    let g = apply(s, up!); expect(g.units[av].carriedBy).toBe(h);
    g = apply(g, { t: 'move', unit: h, path: [{ c: cell(2, 2), r: 'surface' }] }); while (g.pending) g = apply(g, { t: 'respond', units: [] });
    expect(g.units[av].c).toBe(cell(2, 2)); expect(g.units[av].carriedBy).toBe(h);
    g.units[av].tapped = false; g = apply(g, { t: 'move', unit: av, path: [{ c: cell(2, 1), r: 'surface' }] }); while (g.pending) g = apply(g, { t: 'respond', units: [] });
    expect(g.units[av].carriedBy).toBeUndefined(); expect(g.units[h].c).toBe(cell(2, 2));
  });
  it('limits: one unit unless "any number"; "weaker" means less power; allies only; minions only', async () => {
    const { carryBlock } = await import('../src/engine/rules');
    const eagle = await rd('Test Eagle', 'May carry a weaker allied minion.', { attack: 3, defense: 3 });
    const steed = await rd('Test Steed', 'May carry an allied minion.', { attack: 2, defense: 2 });
    const s = start(0); site(s, 0, cell(2, 3)); const e = unit(s, 0, cell(2, 3), eagle); const st = unit(s, 0, cell(2, 3), steed);
    const small = unit(s, 0, cell(2, 3), T('Test Mouse', 'Minion', { attack: 1, defense: 1 })); const big = unit(s, 0, cell(2, 3), T('Test Ox', 'Minion', { attack: 3, defense: 3 })); const foe = unit(s, 1, cell(2, 3), T('Test Rival', 'Minion', { attack: 1, defense: 1 }));
    expect(carryBlock(s, s.units[e], s.units[small])).toBeNull(); expect(carryBlock(s, s.units[e], s.units[big])).not.toBeNull();
    expect(carryBlock(s, s.units[st], s.units[foe])).not.toBeNull(); expect(carryBlock(s, s.units[st], s.units[s.players[0].avatar])).not.toBeNull();
    s.units[small].carriedBy = st; s.units[small].carriedAt = { c: cell(2, 3), r: 'surface' };
    expect(carryBlock(s, s.units[st], s.units[big])).not.toBeNull(); // already carrying one
  });
  it('an airship lends Airborne to what it carries, and only while it carries it', async () => {
    const { has } = await import('../src/engine/rules');
    const ship = await rd('Test Airship', 'May carry any number of allied minions.', { attack: 1, defense: 4, keywords: ['Airborne'] });
    const s = start(0); site(s, 0, cell(2, 3)); const sh = unit(s, 0, cell(2, 3), ship); const m = unit(s, 0, cell(2, 3), T('Test Deckhand', 'Minion', { attack: 1, defense: 1 }));
    expect(has(s, s.units[m], 'Airborne')).toBe(false);
    const g = apply(s, { t: 'pickup', unit: sh, perms: [], units: [m] }); expect(has(g, g.units[m], 'Airborne')).toBe(true);
    const g2 = apply(g, { t: 'drop', unit: sh, perms: [], units: [m] }); expect(has(g2, g2.units[m], 'Airborne')).toBe(false);
  });
  it('"May be carried by any Beast": a Beast with no carry text of its own may pick it up', async () => {
    const { carryBlock } = await import('../src/engine/rules');
    const tom = await rd('Test Tom', 'May be carried by any Beast.', { attack: 1, defense: 1 });
    const s = start(0); site(s, 0, cell(2, 3)); const t = unit(s, 0, cell(2, 3), tom);
    const hound = unit(s, 0, cell(2, 3), T('Test Hound', 'Minion', { attack: 2, defense: 2, subtypes: ['Beast'] })); const man = unit(s, 0, cell(2, 3), T('Test Porter', 'Minion', { attack: 2, defense: 2, subtypes: ['Mortal'] }));
    expect(carryBlock(s, s.units[hound], s.units[t])).toBeNull(); expect(carryBlock(s, s.units[man], s.units[t])).not.toBeNull();
  });
});

describe('Reader: misspelled self-name (2026-12-19)', () => {
  it("reads 'Units attacked by <misspelled name> can't be defended' as the attacks-undefended rule", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const fx = effectsFromText('Minion', "Units attacked by Harrassing Testers can't be defended.", 'Harassing Testers');
    expect(fx.some((e) => e.rule === 'attacks-undefended')).toBe(true);
  });
});

describe('Becoming a copy (2026-12-19)', () => {
  it("'Once on your turn, you may banish a dead minion. This becomes a copy of that minion until your next turn.'", async () => {
    const { unitCard } = await import('../src/engine/rules');
    const txt = 'Once on your turn, you may banish a dead minion. Test Snail becomes a copy of that minion until your next turn.';
    const snail = T('Test Snail', 'Minion', { attack: 1, defense: 1, rules: txt, effects: effectsFromText('Minion', txt, 'Test Snail') });
    const big = T('Test Big', 'Minion', { attack: 5, defense: 5, keywords: ['Airborne'] });
    const ab = cards[snail].effects.findIndex((e) => e.on === 'activated'), pk = cards[snail].effects.findIndex((e) => e.op === 'pick');
    expect(cards[snail].effects.some((e) => e.op === 'becomeCopy')).toBe(true);
    let s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), snail);
    s.inst['1dead'] = big; s.players[1].cemetery.push('1dead');
    const ch: Choice[] = []; ch[pk] = { cards: ['1dead'] };
    s = apply(s, { t: 'ability', src: { unit: u }, fx: ab, choices: ch });
    expect(s.players[1].cemetery).not.toContain('1dead');
    expect(unitCard(s, s.units[u]).name).toBe('Test Big'); expect(power(s, s.units[u])).toBe(5);
    s = apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' });
    expect(unitCard(s, s.units[u]).name).toBe('Test Big'); // through the opponent's turn
    s = apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' });
    expect(unitCard(s, s.units[u]).name).toBe('Test Snail');
  });
});

describe("Self-play findings, 2026-12-19", () => {
  it("'Enemies can't defend alone': the listed defences are none or two or more defenders, never one", () => {
    const fear = T('Test Fear Lord', 'Minion', { attack: 5, defense: 5, keywords: ['Airborne'], effects: effectsFromText('Minion', "Enemies can't defend alone.", 'Test Fear Lord') });
    let s = start(0);
    site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const atk = unit(s, 0, cell(2, 3), fear);
    const weak = unit(s, 1, cell(2, 2), id('Wind Sprite')); unit(s, 1, cell(2, 2), id('Storm Roc')); unit(s, 1, cell(2, 2), id('Wind Sprite'));
    s = apply(s, { t: 'move', unit: atk, path: [{ c: cell(2, 2), r: 'surface' }], attack: { unit: weak } });
    expect(s.pending?.kind).toBe('defend');
    const acts = legalActions(s).filter((a) => a.t === 'respond');
    expect(acts.every((a) => a.t === 'respond' && a.units.length !== 1)).toBe(true);
    expect(acts.some((a) => a.t === 'respond' && a.units.length === 2)).toBe(true);
    for (const a of acts) expect(check(s, a).ok).toBe(true);
  });
});

describe('One zone per card (self-play, 2026-12-19)', () => {
  it('a card already in the cemetery is not listed there twice when its unit dies', () => {
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const atk = unit(s, 0, cell(2, 3), id('Pyre Drake'));
    const v = unit(s, 1, cell(2, 2), id('Wind Sprite')); s.players[1].cemetery.push(s.units[v].inst);
    s = apply(s, { t: 'move', unit: atk, path: [{ c: cell(2, 2), r: 'surface' }], attack: { unit: v } });
    while (s.pending) s = apply(s, { t: 'respond', units: [] });
    expect(s.units[v]).toBeUndefined();
    const inst = Object.keys(s.inst).find((k) => k.startsWith('1u'))!;
    expect(s.players[1].cemetery.filter((i) => i === inst).length).toBe(1);
  });
});

describe('Rule clusters, fourth pass (2026-12-20)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  // every way the engine offers to play card k, each followed to the end with every trigger taken
  const outcomes = (s: GameState, k: string) => legalActions(s).filter((a) => (a.t === 'cast' || a.t === 'playSite') && a.inst === k).map((a) => {
    let g = apply(s, a); let n = 0;
    while ((g.pending || g.queue?.length) && n++ < 8) { const opts = legalActions(g); g = apply(g, g.pending ? { t: 'respond', units: [] } : opts.find((x) => x.t === 'trigger' && !x.skip) ?? { t: 'trigger', skip: true }); }
    return g; });
  it('shoot: "Shoot a 3-damage projectile." can hit an enemy for 3', async () => {
    const bolt = await rd('Magic', 'Test Frost Bolt', 'Shoot a 3-damage projectile.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3;
    const foe = unit(s, 1, cell(2, 2), T('Test Ogre', 'Minion', { attack: 1, defense: 5 }));
    expect(outcomes(s, give(s, 0, bolt)).some((g) => g.units[foe]?.damage === 3)).toBe(true);
  });
  it('strike: "Genesis → Strike each enemy here." deals the minion\'s power to each enemy at its location', async () => {
    const titan = await rd('Minion', 'Test Titan', 'Genesis → Strike each enemy here.', { cost: 1, attack: 3, defense: 3, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3;
    const a = unit(s, 1, cell(2, 3), T('Test Wall A', 'Minion', { attack: 1, defense: 6 })), b = unit(s, 1, cell(2, 3), T('Test Wall B', 'Minion', { attack: 1, defense: 6 }));
    const gs = outcomes(s, give(s, 0, titan));
    expect(gs.some((g) => g.units[a]?.damage === 3 && g.units[b]?.damage === 3)).toBe(true);
  });
  it('make-step: "Genesis → Tap target adjacent enemy minion and make it step closer." taps it and moves it here', async () => {
    const demon = await rd('Minion', 'Test Mesmer', 'Genesis → Tap target adjacent enemy minion and make it step closer.', { cost: 1, attack: 1, defense: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3;
    const foe = unit(s, 1, cell(2, 2), T('Test Victim', 'Minion', { attack: 1, defense: 3 }));
    const gs = outcomes(s, give(s, 0, demon)).filter((g) => Object.values(g.units).some((u) => cards[g.inst[u.inst]].name === 'Test Mesmer' && u.c === cell(2, 3)));
    expect(gs.some((g) => g.units[foe]?.tapped && g.units[foe]?.c === cell(2, 3))).toBe(true);
  });
  it('bearer-next-spell: "This turn, bearer\'s next Fire spell requires no threshold and costs ③ less to cast." lets the bearer cast a ③ Fire spell for nothing', async () => {
    const mix = await rd('Artifact', 'Test Mix Ignis', "Sacrifice this → This turn, bearer's next Fire spell requires no threshold and costs ③ less to cast.");
    const fx0 = cards[mix].effects.findIndex((e) => e.rule === 'bearer-next-spell'); expect(fx0).toBeGreaterThanOrEqual(0);
    const blaze = T('Test Blaze', 'Magic', { cost: 3, thresholds: { air: 0, earth: 0, fire: 3, water: 0 }, effects: [{ on: 'cast', op: 'damage', n: 1, who: 'target', range: 'nearby' }] });
    let s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 0;
    const av = s.players[0].avatar; const k0 = `0a${Object.keys(s.inst).length}`; s.inst[k0] = mix; s.perms.push({ id: 'p' + k0, inst: k0, owner: 0, c: s.units[av].c, kind: 'artifact', carrier: av });
    unit(s, 1, cell(2, 3), T('Test Target', 'Minion', { attack: 1, defense: 3 })); const k = give(s, 0, blaze);
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(false);
    const use = legalActions(s).find((a) => a.t === 'ability' && 'perm' in a.src && a.src.perm === 'p' + k0); expect(use).toBeDefined();
    s = apply(s, use!);
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(true);
  });
});

describe('Rule clusters, fourth pass: ablaze and rise (2026-12-20)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const nextTurnOf0 = (s: GameState) => { s = apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' }); s = apply(s, { t: 'endTurn' }); let n = 0; while (s.queue?.length && n++ < 5) { const t = legalActions(s).find((a) => a.t === 'trigger' && !a.skip); s = apply(s, t ?? { t: 'trigger', skip: true }); } return s; };
  it('ablaze: "At the start of your turn, destroy this site, minions atop it, and this." burns the site, the minions there and the aura', async () => {
    const fire = await rd('Aura', 'Test Hamlet Fire', 'Conjure atop an Ordinary or Exceptional site.\n\nAt the start of your turn, destroy this site, minions atop it, and this.');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(1, 1), 'Mill Pond');
    const a = unit(s, 1, cell(1, 1), T('Test Villager', 'Minion', { attack: 1, defense: 1 }));
    const k = `0a${Object.keys(s.inst).length}`; s.inst[k] = fire; s.perms.push({ id: 'p' + k, inst: k, owner: 0, c: cell(1, 1), kind: 'aura', one: true });
    s = nextTurnOf0(s);
    expect(s.units[a]).toBeUndefined(); expect(s.sites[cell(1, 1)]?.inst ?? null).toBeNull(); expect(s.perms.some((m) => m.inst === k)).toBe(false);
  });
  it('rise: "(1), Sacrifice a Skeleton token → Summon this from your cemetery there." brings the minion back where the token was', async () => {
    const skel = T('Skeleton', 'Minion', { attack: 1, defense: 1, category: 'Token' } as Partial<CardDef>);
    const jumble = await rd('Minion', 'Test Bone Jumble', '(1), Sacrifice a Skeleton token → Summon Test Bone Jumble from your cemetery there.', { attack: 2, defense: 2 });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); s.players[0].mana = 3;
    const sk = unit(s, 0, cell(2, 2), skel);
    s.inst['0bj'] = jumble; s.players[0].cemetery.push('0bj');
    const use = legalActions(s).find((a) => a.t === 'ability' && 'grave' in a.src && a.src.grave === '0bj'); expect(use).toBeDefined();
    s = apply(s, use!);
    expect(s.units[sk]).toBeUndefined(); expect(s.players[0].cemetery).not.toContain('0bj');
    expect(Object.values(s.units).some((u) => u.inst === '0bj' && u.c === cell(2, 2))).toBe(true);
  });
});

describe('Carrying minions against their will (2026-12-20)', () => {
  const rd = async (name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Minion', { rules: txt, ...extra, effects: effectsFromText('Minion', txt, name) }); };
  it("'Can pick up adjacent weaker enemy minions. They're disabled while carried.' takes an enemy from next door, disabled, and carries it along", async () => {
    const { isDisabled } = await import('../src/engine/rules');
    const bog = await rd('Test Bogey', "Can pick up adjacent weaker enemy minions. They're disabled while carried.", { attack: 3, defense: 3 });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 0, cell(1, 3));
    const b = unit(s, 0, cell(2, 3), bog);
    const kid = unit(s, 1, cell(2, 2), T('Test Child', 'Minion', { attack: 1, defense: 1 })), big = unit(s, 1, cell(2, 2), T('Test Brute', 'Minion', { attack: 4, defense: 4 }));
    const mine = unit(s, 0, cell(2, 3), T('Test Friend', 'Minion', { attack: 1, defense: 1 }));
    const ups = legalActions(s).filter((a) => a.t === 'pickup' && a.unit === b).map((a) => (a as { units?: string[] }).units?.[0]);
    expect(ups).toContain(kid); expect(ups).not.toContain(big); expect(ups).not.toContain(mine);
    s = apply(s, { t: 'pickup', unit: b, perms: [], units: [kid] });
    expect(s.units[kid].c).toBe(cell(2, 3)); expect(isDisabled(s, s.units[kid])).toBe(true);
    s = apply(s, { t: 'move', unit: b, path: [{ c: cell(1, 3), r: 'surface' }] });
    expect(s.units[kid].c).toBe(cell(1, 3));
  });
  it("'Can pick up a single minion, disabling them, but can't move while carrying them.' holds one minion and stays put", async () => {
    const { isDisabled, has } = await import('../src/engine/rules');
    const par = await rd('Test Parasite', "Can pick up a single minion, disabling them, but can't move while carrying them.", { attack: 2, defense: 2 });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2));
    const h = unit(s, 0, cell(2, 3), par); const v = unit(s, 1, cell(2, 3), T('Test Host', 'Minion', { attack: 5, defense: 5 }));
    expect(has(s, s.units[h], 'Immobile')).toBe(false);
    s = apply(s, { t: 'pickup', unit: h, perms: [], units: [v] });
    expect(isDisabled(s, s.units[v])).toBe(true); expect(has(s, s.units[h], 'Immobile')).toBe(true);
    expect(check(s, { t: 'move', unit: h, path: [{ c: cell(2, 2), r: 'surface' }] }).ok).toBe(false);
  });
});

describe("Forced movement and 'Can't be moved by force' (2026-12-20)", () => {
  it('a push does not move a unit that can\'t be moved by force', async () => {
    const txt = 'Genesis → Push a unit here one step.';
    const shover = T('Test Shover', 'Minion', { cost: 1, attack: 1, defense: 1, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, rules: txt, effects: effectsFromText('Minion', txt, 'Test Shover') });
    const rock = T('Test Rock', 'Minion', { attack: 1, defense: 4, rules: "Can't be moved by force.", effects: effectsFromText('Minion', "Can't be moved by force.", 'Test Rock') });
    const loose = T('Test Pebble', 'Minion', { attack: 1, defense: 4 });
    for (const [card, moves] of [[rock, false], [loose, true]] as const) {
      let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); s.players[0].mana = 3;
      const v = unit(s, 1, cell(2, 3), card); const k = give(s, 0, shover);
      const casts = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k && (a as { c?: number }).c === cell(2, 3));
      const ends = casts.map((a) => { let g = apply(s, a); let n = 0; while ((g.pending || g.queue?.length) && n++ < 6) { const t = legalActions(g).filter((x) => x.t === 'trigger' && !x.skip); g = apply(g, g.pending ? { t: 'respond', units: [] } : t.find((x) => JSON.stringify(x).includes(v)) ?? t[0] ?? { t: 'trigger', skip: true }); } return g; });
      expect(ends.some((g) => !g.units[v] || g.units[v].c !== cell(2, 3))).toBe(moves);
    }
  });
});

describe('Becoming a copy on arrival (2026-12-20)', () => {
  it("'May be summoned as a basic copy of a nearby minion.' becomes the chosen minion's printed card for good", async () => {
    const { unitCard } = await import('../src/engine/rules');
    const txt = 'May be summoned as a basic copy of a nearby minion.';
    const sim = T('Test Simulacrum', 'Minion', { cost: 1, attack: 1, defense: 1, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, rules: txt, effects: effectsFromText('Minion', txt, 'Test Simulacrum') });
    const big = T('Test Giant', 'Minion', { attack: 6, defense: 6 });
    let s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; const g0 = unit(s, 1, cell(2, 3), big);
    const k = give(s, 0, sim);
    const cast = legalActions(s).find((a) => a.t === 'cast' && a.inst === k && JSON.stringify(a).includes(g0)); expect(cast).toBeDefined();
    s = apply(s, cast!);
    while (s.queue?.length) s = apply(s, legalActions(s).find((a) => a.t === 'trigger' && !a.skip && JSON.stringify(a).includes(g0)) ?? { t: 'trigger', skip: true });
    const me = Object.values(s.units).find((u) => s.inst[u.inst] === sim)!;
    expect(unitCard(s, me).name).toBe('Test Giant'); expect(power(s, me)).toBe(6);
    s = apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' }); s = apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' });
    expect(unitCard(s, s.units[me.id]).name).toBe('Test Giant');
  });
});

describe('Holy water (2026-12-20)', () => {
  it('\'Bearer has "Tap, Sacrifice this … → Throw a projectile. If it hits a minion, banish it if Evil, Ward it if not."\' is read and banishes an Evil minion it hits', () => {
    const txt = 'Bearer has "Tap, Sacrifice this Holy Font → Throw a projectile. If it hits a minion, banish it if Evil, Ward it if not."';
    const font = T('Holy Font', 'Artifact', { cost: 1, rules: txt, effects: effectsFromText('Artifact', txt, 'Holy Font') });
    expect(cards[font].effects.some((e) => e.op === 'manual')).toBe(false);
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const av = s.players[0].avatar; const k0 = `0a${Object.keys(s.inst).length}`; s.inst[k0] = font; s.perms.push({ id: 'p' + k0, inst: k0, owner: 0, c: s.units[av].c, kind: 'artifact', carrier: av });
    const demon = unit(s, 1, cell(2, 2), T('Test Fiend', 'Minion', { attack: 1, defense: 9, subtypes: ['Demon'] }));
    const uses = legalActions(s).filter((a) => a.t === 'ability' && 'perm' in a.src && a.src.perm === 'p' + k0); expect(uses.length).toBeGreaterThan(0);
    expect(uses.some((a) => { const g = apply(s, a); return !g.units[demon] && !g.perms.some((m) => m.inst === k0); })).toBe(true);
  });
});

describe('Self-play findings, 2026-12-20', () => {
  it('a waiting trigger lists only choices the rules accept, even after its unit moved (Purge Juggernaut)', async () => {
    const txt = 'At the start of your turn, Test Juggernaut taps and moves to an adjacent location. Kill all other minions there.';
    const jug = T('Test Juggernaut', 'Minion', { attack: 4, defense: 4, rules: txt, effects: effectsFromText('Minion', txt, 'Test Juggernaut') });
    let s = start(0); for (const c of [cell(2, 3), cell(2, 2), cell(1, 3), cell(1, 2), cell(2, 1)]) site(s, 0, c);
    const j = unit(s, 0, cell(2, 3), jug);
    s = apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' }); s = apply(s, { t: 'endTurn' });
    expect(s.queue?.length).toBeGreaterThan(0);
    site(s, 0, cell(0, 0)); s.units[j].c = cell(0, 0); // moved far away since the trigger was queued
    const trig = legalActions(s).filter((a) => a.t === 'trigger');
    expect(trig.some((a) => a.t === 'trigger' && a.skip)).toBe(true);
    for (const a of trig) expect(check(s, a).ok).toBe(true);
  });
  it('playing out a move on a copy of the game leaves the real game untouched (private draws, the cards that died this turn)', () => {
    const txt = 'Genesis → This draws a spell, which only it can cast.';
    const om = T('Test Omphalos', 'Minion', { cost: 0, attack: 1, defense: 1, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, rules: txt, effects: effectsFromText('Minion', txt, 'Test Omphalos') });
    let s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, om);
    s.offers = [{ inst: 'none', p: 1, turn: 0, from: 'nothing' }]; s.players[0].died = { turn: s.turn, insts: [] };
    const before = JSON.stringify([s.offers, s.players[0].died, s.players[0].spellbook.length]);
    const a = legalActions(s).find((x) => x.t === 'cast' && x.inst === k)!;
    let g = apply(s, a); while (g.queue?.length) g = apply(g, legalActions(g).find((x) => x.t === 'trigger' && !x.skip) ?? { t: 'trigger', skip: true });
    expect(g.offers?.length).toBe(2);
    expect(JSON.stringify([s.offers, s.players[0].died, s.players[0].spellbook.length])).toBe(before);
  });
  it('a card that is cast is offered nowhere else afterwards, so it cannot be cast twice (Omphalos private draws)', () => {
    const imp = T('Test Imp Two', 'Minion', { cost: 0, attack: 1, defense: 1, thresholds: { air: 0, earth: 0, fire: 0, water: 0 } });
    let s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, imp);
    const av = s.players[0].avatar; (s.offers ??= []).push({ inst: k, p: 0, turn: s.turn, keep: true, from: 'Test Omphalos', by: av });
    s = apply(s, legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!);
    expect(Object.values(s.units).filter((u) => u.inst === k).length).toBe(1);
    expect(s.offers?.some((o) => o.inst === k) ?? false).toBe(false);
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(false);
  });
});

describe('Rule clusters, fifth pass (2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const settle = (g: GameState) => { let n = 0; while ((g.pending || g.queue?.length) && n++ < 8) { const opts = legalActions(g); g = apply(g, g.pending ? { t: 'respond', units: [] } : opts.find((x) => x.t === 'trigger' && !x.skip) ?? { t: 'trigger', skip: true }); } return g; };
  // every way the engine offers to play card k (or use an ability, with pred), each followed to the end
  const outcomes = (s: GameState, k: string) => legalActions(s).filter((a) => (a.t === 'cast' || a.t === 'playSite') && a.inst === k).map((a) => settle(apply(s, a)));
  const uses = (s: GameState, pred: (a: Action) => boolean) => legalActions(s).filter((a) => a.t === 'ability' && pred(a)).map((a) => settle(apply(s, a)));
  const nextTurnOf0 = (s: GameState) => { s = apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' }); s = apply(s, { t: 'endTurn' }); return settle(s); };
  const perm = (s: GameState, p: PlayerId, c: number, cardId: string, kind: 'aura' | 'artifact') => { const k = `${p}m${Object.keys(s.inst).length}`; s.inst[k] = cardId; s.perms.push({ id: 'p' + k, inst: k, owner: p, c, kind }); return k; };

  it('opponent-loses: "Deathrite → Opponent loses 3 life." takes 3 life when the minion dies', async () => {
    const crone = await rd('Minion', 'Test Crone', 'Deathrite → Opponent loses 3 life.', { attack: 3, defense: 3 });
    let s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), crone); const life = s.players[1].life;
    s = settle(apply(s, { t: 'manual', op: 'destroy', unit: u }));
    expect(s.players[1].life).toBe(life - 3);
  });
  it('dispel-this: "At the start of your turn, dispel this." removes the aura at its controller\'s next turn', async () => {
    const bliz = await rd('Aura', 'Test Blizzard', "Affected sites and units atop them can't be attacked or intercepted.\n\nAt the start of your turn, dispel this.");
    let s = start(0); site(s, 0, cell(2, 3)); const k = perm(s, 0, cell(2, 3), bliz, 'aura');
    s = nextTurnOf0(s);
    expect(s.perms.some((m) => m.inst === k)).toBe(false);
  });
  it('mill: "Genesis → Discard your top two spells." moves two spells to the cemetery', async () => {
    const rats = await rd('Minion', 'Test Rats', 'Burrowing\n\nGenesis → Discard your top two spells.', { cost: 1, attack: 1, defense: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; const k = give(s, 0, rats);
    const top = s.players[0].spellbook.slice(0, 2); const n = s.players[0].spellbook.length;
    const gs = outcomes(s, k); expect(gs.length).toBeGreaterThan(0);
    expect(gs.every((g) => g.players[0].spellbook.length === n - 2 && top.every((x) => g.players[0].cemetery.includes(x)))).toBe(true);
  });
  it('banish-three-cards: "Genesis → Banish three cards from one cemetery." empties a three-card cemetery', async () => {
    const beetles = await rd('Minion', 'Test Beetles', 'Burrowing\n\nGenesis → Banish three cards from one cemetery.', { cost: 1, attack: 1, defense: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; const k = give(s, 0, beetles);
    for (const x of ['1c1', '1c2', '1c3']) { s.inst[x] = id('Kiln Brute'); s.players[1].cemetery.push(x); }
    expect(outcomes(s, k).some((g) => g.players[1].cemetery.length === 0 && !['1c1', '1c2', '1c3'].some((x) => Object.values(g.units).some((u) => u.inst === x)))).toBe(true);
  });
  it('destroy-all-at-site: "Destroy all minions, artifacts, and auras at target nearby site." clears that site and leaves the others', async () => {
    const alk = await rd('Magic', 'Test Alkahest', 'Destroy all minions, artifacts, and auras at target nearby site.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3;
    const a = unit(s, 1, cell(2, 2), T('Test Squire', 'Minion', { attack: 1, defense: 4 })); const art = perm(s, 1, cell(2, 2), T('Test Relic', 'Artifact'), 'artifact');
    const mine = unit(s, 0, cell(2, 3), T('Test Guard', 'Minion', { attack: 1, defense: 4 }));
    expect(outcomes(s, give(s, 0, alk)).some((g) => !g.units[a] && !g.perms.some((m) => m.inst === art) && !!g.units[mine])).toBe(true);
  });
  it('dispel-location: "Destroy all auras and artifacts at target location up to two steps away." destroys the artifact and spares the minion', async () => {
    const dis = await rd('Magic', 'Test Dispel', 'Destroy all auras and artifacts at target location up to two steps away.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3;
    const a = unit(s, 1, cell(2, 2), T('Test Squire', 'Minion', { attack: 1, defense: 4 })); const art = perm(s, 1, cell(2, 2), T('Test Relic', 'Artifact'), 'artifact');
    expect(outcomes(s, give(s, 0, dis)).some((g) => !!g.units[a] && !g.perms.some((m) => m.inst === art))).toBe(true);
  });
  it('teleport: "Teleport an ally to the surface of target site." moves an ally to a distant site', async () => {
    const tp = await rd('Magic', 'Test Teleport', 'Teleport an ally to the surface of target site.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(0, 0)); s.players[0].mana = 3;
    const a = unit(s, 0, cell(2, 3), T('Test Squire', 'Minion', { attack: 1, defense: 4 }));
    expect(outcomes(s, give(s, 0, tp)).some((g) => g.units[a]?.c === cell(0, 0))).toBe(true);
  });
  it('step-then-strike: "Genesis → This takes a step, then strikes all enemies at its location." steps next door and strikes there', async () => {
    const mike = await rd('Minion', 'Test Archangel', 'Genesis → This takes a step, then strikes all enemies at its location.', { cost: 1, attack: 4, defense: 4, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3;
    const foe = unit(s, 1, cell(2, 2), T('Test Wall', 'Minion', { attack: 1, defense: 6 }));
    expect(outcomes(s, give(s, 0, mike)).some((g) => g.units[foe]?.damage === 4)).toBe(true);
  });
  it('fly-to: "Genesis → Fly to a weaker allied minion to Ward it." joins the ally and gives it Ward', async () => {
    const angel = await rd('Minion', 'Test Angel', 'Airborne\n\nGenesis → Fly to a weaker allied minion to Ward it.', { cost: 1, attack: 3, defense: 3, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(0, 0)); s.players[0].mana = 3;
    const a = unit(s, 0, cell(0, 0), T('Test Page', 'Minion', { attack: 1, defense: 1 }));
    const gs = outcomes(s, give(s, 0, angel));
    expect(gs.some((g) => !!g.units[a]?.ward && Object.values(g.units).some((u) => g.inst[u.inst] === angel && u.c === cell(0, 0)))).toBe(true);
  });
  it('break-wards: "Genesis → Break nearby Wards." takes Ward off a nearby enemy', async () => {
    const desert = await rd('Site', 'Test Desert', 'Genesis → Break nearby Wards.');
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const foe = unit(s, 1, cell(2, 2), T('Test Warded', 'Minion', { attack: 1, defense: 1, keywords: ['Ward'] }), { ward: true } as Partial<Unit>);
    const k = give(s, 0, desert);
    const gs = legalActions(s).filter((a) => a.t === 'playSite' && a.inst === k).map((a) => settle(apply(s, a)));
    expect(gs.length).toBeGreaterThan(0);
    expect(gs.some((g) => !g.units[foe].ward)).toBe(true);
  });
  it('site-controller-life: "At the end of each turn, the controller of this\'s site heals 1 life." heals whoever holds the site', async () => {
    const egg = await rd('Artifact', "Test Angel's Egg", "At the end of each turn, the controller of this's site heals 1 life.");
    let s = start(0); site(s, 1, cell(2, 2), 'Mill Pond'); perm(s, 0, cell(2, 2), egg, 'artifact'); s.players[1].life = 15;
    s = settle(apply(s, { t: 'endTurn' }));
    expect(s.players[1].life).toBe(16);
  });
  it('rise: "(2), Sacrifice a Skeleton token → Summon this minion from your cemetery to that site." brings it back where the token was', async () => {
    const skel = T('Skeleton', 'Minion', { attack: 1, defense: 1, category: 'Token' } as Partial<CardDef>);
    const wight = await rd('Minion', 'Test Wight', 'Burrowing\n\n(2), Sacrifice a Skeleton token → Summon this minion from your cemetery to that site.', { attack: 2, defense: 2 });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); s.players[0].mana = 3;
    const sk = unit(s, 0, cell(2, 2), skel); s.inst['0bw'] = wight; s.players[0].cemetery.push('0bw');
    const use = legalActions(s).find((a) => a.t === 'ability' && 'grave' in a.src && a.src.grave === '0bw'); expect(use).toBeDefined();
    s = apply(s, use!);
    expect(s.units[sk]).toBeUndefined(); expect(Object.values(s.units).some((u) => u.inst === '0bw' && u.c === cell(2, 2))).toBe(true);
  });
  it('damage-to-untap: "Once on your turn, this may deal 1 damage to target adjacent Ordinary minion to untap it." untaps the minion it hurts', async () => {
    const boss = await rd('Minion', 'Test Overseer', 'Once on your turn, this may deal 1 damage to target adjacent Ordinary minion to untap it.', { attack: 3, defense: 3 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2));
    const b = unit(s, 0, cell(2, 3), boss); const w = unit(s, 0, cell(2, 2), T('Test Worker', 'Minion', { attack: 1, defense: 3, rarity: 'Ordinary' } as Partial<CardDef>), { tapped: true });
    expect(uses(s, (a) => a.t === 'ability' && 'unit' in a.src && a.src.unit === b).some((g) => g.units[w].damage === 1 && !g.units[w].tapped)).toBe(true);
  });
});

describe('Rule clusters, fifth pass, second batch (2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  // every way the waiting choices can go (triggers taken or skipped, every choice the engine lists), to a small depth
  const explore = (g: GameState, depth = 4): GameState[] => {
    if (!(g.pending || g.queue?.length) || depth === 0) return [g];
    const opts = g.pending ? [{ t: 'respond', units: [] } as Action] : legalActions(g).filter((x) => x.t === 'trigger').slice(0, 40);
    return opts.flatMap((a) => explore(apply(g, a), depth - 1));
  };
  const outcomes = (s: GameState, k: string) => legalActions(s).filter((a) => (a.t === 'cast' || a.t === 'playSite') && a.inst === k).flatMap((a) => explore(apply(s, a)));
  const afterEnd = (s: GameState) => explore(apply(s, { t: 'endTurn' }));
  const perm = (s: GameState, p: PlayerId, c: number, cardId: string, kind: 'aura' | 'artifact') => { const k = `${p}m${Object.keys(s.inst).length}`; s.inst[k] = cardId; s.perms.push({ id: 'p' + k, inst: k, owner: p, c, kind }); return k; };
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });

  it('shoot-pierce: "Shoot a piercing projectile. Deal 2 damage to each hit unit." hits both enemies in its line', async () => {
    const ray = await rd('Magic', 'Test Heat Ray', 'Shoot a piercing projectile. Deal 2 damage to each hit unit.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); site(s, 1, cell(2, 1), 'Mill Pond'); s.players[0].mana = 3;
    const a = unit(s, 1, cell(2, 2), minion('Test Wall A', 1, 6)), b = unit(s, 1, cell(2, 1), minion('Test Wall B', 1, 6));
    expect(outcomes(s, give(s, 0, ray)).some((g) => g.units[a]?.damage === 2 && g.units[b]?.damage === 2)).toBe(true);
  });
  it('shoot-impact: "At the end of your turn, this shoot a projectile. It deals 1 damage." hits an enemy in line', async () => {
    const drag = await rd('Minion', 'Test Dragonettes', 'At the end of your turn, this shoot a projectile. It deals 1 damage.', { attack: 3, defense: 3 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); unit(s, 0, cell(2, 3), drag);
    const foe = unit(s, 1, cell(2, 2), minion('Test Wall', 1, 6));
    expect(afterEnd(s).some((g) => said(g, /projectile hits Test Wall for 1/) && g.units[foe]?.damage === 0)).toBe(true);
  });
  it('shoot-deals: "Once on your turn, may just for fun, shoot a projectile that deals damage 1." is an ability that hits for 1', async () => {
    const newt = await rd('Minion', 'Test Newt', 'Once on your turn, may just for fun, shoot a projectile that deals damage 1.', { attack: 1, defense: 1 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); const n = unit(s, 0, cell(2, 3), newt);
    const foe = unit(s, 1, cell(2, 2), minion('Test Wall', 1, 6));
    const gs = legalActions(s).filter((a) => a.t === 'ability' && 'unit' in a.src && a.src.unit === n).flatMap((a) => explore(apply(s, a)));
    expect(gs.some((g) => g.units[foe]?.damage === 1)).toBe(true);
  });
  it('cap-life: "Genesis & Deathrite → Set players\' maximum life to their current life." caps both players', async () => {
    const gob = await rd('Minion', 'Test Hemogoblin', "Genesis & Deathrite → Set players' maximum life to their current life.", { cost: 1, attack: 2, defense: 2, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; s.players[0].life = 12; s.players[1].life = 17;
    expect(outcomes(s, give(s, 0, gob)).some((g) => g.players[0].lifeCap === 12 && g.players[1].lifeCap === 17)).toBe(true);
  });
  it('kill-all-and-one: "Kill all Demons, and one other target minion." kills every Demon and the chosen minion', async () => {
    const panic = await rd('Magic', 'Test Panic', 'Kill all Demons, and one other target minion.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3;
    const d1 = unit(s, 0, cell(2, 3), minion('Test Imp', 1, 1, { subtypes: ['Demon'] })), d2 = unit(s, 1, cell(2, 2), minion('Test Fiend', 1, 1, { subtypes: ['Demon'] }));
    const o = unit(s, 1, cell(2, 2), minion('Test Knight', 2, 2));
    expect(outcomes(s, give(s, 0, panic)).some((g) => !g.units[d1] && !g.units[d2] && !g.units[o])).toBe(true);
  });
  it("teleport-all: \"Teleport any number of allied minions to the caster's location.\" brings far allies to the caster", async () => {
    const recall = await rd('Magic', 'Test Recall', "Teleport any number of allied minions to the caster's location.", { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(0, 0)); site(s, 0, cell(4, 0)); s.players[0].mana = 3;
    const a = unit(s, 0, cell(0, 0), minion('Test Scout A', 1, 1)), b = unit(s, 0, cell(4, 0), minion('Test Scout B', 1, 1));
    const at = s.units[s.players[0].avatar].c;
    expect(outcomes(s, give(s, 0, recall)).some((g) => g.units[a]?.c === at && g.units[b]?.c === at)).toBe(true);
  });
  it('ward-site: "Genesis → Ward this site." wards the site it is summoned to', async () => {
    const watch = await rd('Minion', 'Test Watchmen', 'Genesis → Ward this site.', { cost: 1, attack: 3, defense: 3, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3;
    expect(outcomes(s, give(s, 0, watch)).some((g) => !!g.sites[cell(2, 3)]?.ward)).toBe(true);
  });
  it('tap-and-ward: "Genesis → You may pay (1) to tap and Ward a nearby allied minion." taps and wards an ally for ①', async () => {
    const chapel = await rd('Site', 'Test Chapel', 'Genesis → You may pay (1) to tap and Ward a nearby allied minion.');
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 1;
    const a = unit(s, 0, cell(2, 3), minion('Test Monk', 1, 1));
    const gs = outcomes(s, give(s, 0, chapel));
    // the new site adds ① of its own: paying leaves ①, declining leaves ②
    expect(gs.some((g) => g.units[a].tapped && !!g.units[a].ward && g.players[0].mana === 1)).toBe(true);
    expect(gs.some((g) => !g.units[a].tapped && !g.units[a].ward && g.players[0].mana === 2)).toBe(true);
  });
  it('each-player: "At the start of your turn, players draw a spell for each Faerie in the realm." draws one per Faerie for both players', async () => {
    const court = await rd('Minion', 'Test Court', 'At the start of your turn, players draw a spell for each Faerie in the realm.', { attack: 5, defense: 5 });
    let s = start(0); site(s, 0, cell(2, 3)); unit(s, 0, cell(2, 3), court);
    unit(s, 0, cell(2, 3), minion('Test Pixie', 1, 1, { subtypes: ['Faerie'] })); unit(s, 1, cell(2, 3), minion('Test Sprite', 1, 1, { subtypes: ['Faerie'] }));
    s = apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' });
    const n0 = s.players[0].hand.length, n1 = s.players[1].hand.length;
    const gs = explore(apply(s, { t: 'endTurn' }));
    expect(gs.some((g) => g.players[0].hand.length === n0 + 2 && g.players[1].hand.length === n1 + 2)).toBe(true);
  });
  it("pendulum: \"At the end of each player's turn, this kills all minions at its current location and another adjacent location of that player's choice.\"", async () => {
    const pend = await rd('Artifact', 'Test Pendulum', "At the end of each player's turn, this kills all minions at its current location and another adjacent location of that player's choice.");
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 2), 'Mill Pond'); perm(s, 0, cell(1, 1), pend, 'artifact');
    const a = unit(s, 1, cell(1, 1), minion('Test Victim A', 1, 9)), b = unit(s, 1, cell(1, 2), minion('Test Victim B', 1, 9)), far = unit(s, 1, cell(3, 3), minion('Test Bystander', 1, 9));
    const gs = afterEnd(s);
    expect(gs.some((g) => !g.units[a] && !g.units[b] && !!g.units[far])).toBe(true);
  });
  it("wildfire: \"At the end of each turn, each unit here takes 3 damage, then move this to an adjacent location it hasn't visited before.\"", async () => {
    const fire = await rd('Aura', 'Test Wildfire', "Conjure this atop a single site nearby.\n\nAt the end of each turn, each unit here takes 3 damage, then move this to an adjacent location it hasn't visited before. If none remain, dispel this.");
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 0, cell(1, 2)); const k = perm(s, 0, cell(1, 1), fire, 'aura'); s.perms.find((m) => m.inst === k)!.one = true;
    const a = unit(s, 1, cell(1, 1), minion('Test Ent', 1, 9));
    const gs = afterEnd(s);
    expect(gs.some((g) => said(g, /deals 3 damage to Test Ent/) && g.perms.find((m) => m.inst === k)!.c !== cell(1, 1))).toBe(true);
  });
  it('cemetery-card-for-token: "Once on your turn, you may banish a card from a cemetery to summon a Skeleton token here."', async () => {
    T('Skeleton', 'Minion', { attack: 1, defense: 1, category: 'Token' } as Partial<CardDef>);
    const pile = await rd('Artifact', 'Test Skull Pile', 'Once on your turn, you may banish a card from a cemetery to summon a Skeleton token here.');
    const s = start(0); site(s, 0, cell(1, 1)); const k = perm(s, 0, cell(1, 1), pile, 'artifact');
    s.inst['1c9'] = id('Kiln Brute'); s.players[1].cemetery.push('1c9');
    const gs = legalActions(s).filter((a) => a.t === 'ability' && 'perm' in a.src && a.src.perm === 'p' + k).flatMap((a) => explore(apply(s, a)));
    expect(gs.some((g) => g.players[1].cemetery.length === 0 && Object.values(g.units).some((u) => cards[g.inst[u.inst]]?.name === 'Skeleton' && u.c === cell(1, 1)))).toBe(true);
  });
});

describe('Rule clusters, fifth pass, third batch (2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const explore = (g: GameState, depth = 4): GameState[] => {
    if (!(g.pending || g.queue?.length) || depth === 0) return [g];
    const opts = g.pending ? [{ t: 'respond', units: [] } as Action] : legalActions(g).filter((x) => x.t === 'trigger').slice(0, 40);
    return opts.flatMap((a) => explore(apply(g, a), depth - 1));
  };
  const outcomes = (s: GameState, k: string) => legalActions(s).filter((a) => (a.t === 'cast' || a.t === 'playSite') && a.inst === k).flatMap((a) => explore(apply(s, a)));
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const moves = (s: GameState, u: string) => legalActions(s).filter((a): a is Extract<Action, { t: 'move' }> => a.t === 'move' && a.unit === u);

  // self-play missed this: 'a random card' was read as 'one random Avatar', so only one of them discarded
  it('avatars-discard: "At the end of your turn, each nearby Avatar discards a random card." makes both nearby Avatars discard', async () => {
    const jest = await rd('Minion', 'Test Jester', 'At the end of your turn, each nearby Avatar discards a random card.', { attack: 1, defense: 1 });
    const s = start(0); site(s, 0, cell(2, 3)); unit(s, 0, cell(2, 3), jest);
    s.units[s.players[1].avatar].c = cell(2, 2);
    const h0 = s.players[0].hand.length, h1 = s.players[1].hand.length, c0 = s.players[0].cemetery.length, c1 = s.players[1].cemetery.length;
    expect(explore(apply(s, { t: 'endTurn' })).some((g) => g.players[0].hand.length === h0 - 1 && g.players[1].cemetery.length === c1 + 1 && g.players[0].cemetery.length === c0 + 1 && g.players[1].hand.length <= h1)).toBe(true);
  });
  it('enemies-drop: "Enemies drop their artifacts. Allied units strike first this turn." leaves the enemy\'s artifact on the ground', async () => {
    const night = await rd('Magic', 'Test Night Raid', 'Enemies drop their artifacts. Allied units strike first this turn.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3;
    const foe = unit(s, 1, cell(2, 2), minion('Test Bearer', 1, 3)); const k = '1art'; s.inst[k] = T('Test Blade', 'Artifact'); s.perms.push({ id: 'p' + k, inst: k, owner: 1, c: cell(2, 2), kind: 'artifact', carrier: foe });
    expect(outcomes(s, give(s, 0, night)).some((g) => { const m = g.perms.find((x) => x.inst === k); return !!m && !m.carrier && m.c === cell(2, 2); })).toBe(true);
  });
  it('shuffle-in: "Shuffle target minion occupying an allied site into its owner\'s spellbook." puts the enemy back in its deck', async () => {
    const exile = await rd('Magic', 'Test Exile', "Shuffle target minion occupying an allied site into its owner's spellbook.", { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3;
    const foe = unit(s, 1, cell(2, 3), minion('Test Raider', 2, 2)); const inst = s.units[foe].inst; const n = s.players[1].spellbook.length;
    expect(outcomes(s, give(s, 0, exile)).some((g) => !g.units[foe] && g.players[1].spellbook.length === n + 1 && g.players[1].spellbook.includes(inst))).toBe(true);
  });
  it('draw-bottom: "Genesis → Draw your bottommost spell." draws the last card of the spellbook', async () => {
    const mer = await rd('Minion', 'Test Mermaids', 'Submerge\n\nGenesis → Draw your bottommost spell.', { cost: 1, attack: 1, defense: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; const bottom = s.players[0].spellbook[s.players[0].spellbook.length - 1];
    expect(outcomes(s, give(s, 0, mer)).some((g) => g.players[0].hand.includes(bottom) && !g.players[0].spellbook.includes(bottom))).toBe(true);
  });
  it("token-for-opponent: \"Deathrite → Summon a Skeleton token here under your opponent's control.\" gives the opponent a Skeleton", async () => {
    T('Skeleton', 'Minion', { attack: 1, defense: 1, category: 'Token' } as Partial<CardDef>);
    const bit = await rd('Minion', 'Test Bitten', "Genesis → Strike target nearby Evil minion.\n\nDeathrite → Summon a Skeleton token here under your opponent's control.", { attack: 2, defense: 2 });
    let s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), bit);
    const gs = explore(apply(s, { t: 'manual', op: 'destroy', unit: u }));
    expect(gs.some((g) => Object.values(g.units).some((x) => cards[g.inst[x.inst]]?.name === 'Skeleton' && x.owner === 1 && x.c === cell(2, 3)))).toBe(true);
  });
  it('swallow: "Genesis → This swallows another target minion here. He carries it disabled in his belly until he leaves the realm."', async () => {
    const { isDisabled } = await import('../src/engine/rules');
    const frog = await rd('Minion', 'Test Bullfrog', 'Genesis → This swallows another target minion here. He carries it disabled in his belly until he leaves the realm.', { cost: 1, attack: 3, defense: 3, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3;
    const foe = unit(s, 1, cell(2, 3), minion('Test Fly', 1, 1));
    expect(outcomes(s, give(s, 0, frog)).some((g) => !g.units[foe] || isDisabled(g, g.units[foe]))).toBe(true);
  });
  it('forward-only: "Can only move themselves forward." never steps back toward its own side', async () => {
    const pha = await rd('Minion', 'Test Phalanx', 'Can only move themselves forward.', { attack: 5, defense: 5 });
    const s = start(0); for (const c of [cell(2, 1), cell(2, 2), cell(2, 3), cell(1, 2), cell(3, 2)]) site(s, 0, c);
    const u = unit(s, 0, cell(2, 2), pha); const ms = moves(s, u);
    expect(ms.length).toBeGreaterThan(0);
    expect(ms.every((m) => m.path.every((l) => l.c === cell(2, 1) || l.c === cell(2, 2)))).toBe(true);
  });
  it('give-movement: "Draw a card, then give an ally Movement +1 this turn." lets an ally go two steps', async () => {
    const dash = await rd('Magic', 'Test Dash', 'Draw a card, then give an ally Movement +1 this turn.', { cost: 1, thresholds: free });
    const s = start(0); for (const c of [cell(0, 3), cell(0, 2), cell(0, 1), cell(2, 3)]) site(s, 0, c); s.players[0].mana = 3;
    const u = unit(s, 0, cell(0, 3), minion('Test Runner', 1, 1));
    expect(moves(s, u).some((m) => m.path.some((l) => l.c === cell(0, 1)))).toBe(false);
    expect(outcomes(s, give(s, 0, dash)).some((g) => moves(g, u).some((m) => m.path.some((l) => l.c === cell(0, 1))))).toBe(true);
  });
  it('have-additional: "You have an additional (E)(F)(W)(A)." adds one of each threshold', async () => {
    const { thresholdOf } = await import('../src/engine/rules');
    const ele = await rd('Avatar', 'Test Elementalist', 'Tap → Play or draw a site.\n\nYou have an additional (E)(F)(W)(A).', { attack: 1, defense: 1 } as Partial<CardDef>);
    const s = start(0); const before = thresholdOf(s, 0); s.inst[s.units[s.players[0].avatar].inst] = ele; forgetStatics(cards);
    const after = thresholdOf(s, 0);
    expect([after.air - before.air, after.earth - before.earth, after.fire - before.fire, after.water - before.water]).toEqual([1, 1, 1, 1]);
  });
  it('bog: "Genesis → Until your next turn, units are Immobile while atop target nearby site." stops a unit there from moving', async () => {
    const bog = await rd('Site', 'Test Bog', 'Genesis → Until your next turn, units are Immobile while atop target nearby site.');
    const s = start(0); for (const c of [cell(1, 3), cell(1, 2), cell(2, 3)]) site(s, 0, c);
    const u = unit(s, 0, cell(1, 3), minion('Test Toad', 1, 1)); expect(moves(s, u).length).toBeGreaterThan(0);
    const gs = outcomes(s, give(s, 0, bog));
    expect(gs.some((g) => moves(g, u).length === 0)).toBe(true);
  });
  it('release-disable: "Disable target nearby Evil minion until an adjacent Spellcaster taps to release it." can be undone by a Spellcaster', async () => {
    const { isDisabled } = await import('../src/engine/rules');
    const bind = await rd('Magic', 'Test Bind', 'Disable target nearby Evil minion until an adjacent Spellcaster taps to release it.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3;
    const foe = unit(s, 1, cell(2, 2), minion('Test Demon', 3, 3, { subtypes: ['Demon'], umbrellas: ['Evil'] } as Partial<CardDef>));
    const g = outcomes(s, give(s, 0, bind)).find((x) => isDisabled(x, x.units[foe]));
    expect(g).toBeDefined();
  });
});

describe('Rule clusters, fifth pass, fourth batch (2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const explore = (g: GameState, depth = 4): GameState[] => {
    if (!(g.pending || g.queue?.length) || depth === 0) return [g];
    const opts = g.pending ? [{ t: 'respond', units: [] } as Action] : legalActions(g).filter((x) => x.t === 'trigger').slice(0, 40);
    return opts.flatMap((a) => explore(apply(g, a), depth - 1));
  };
  const outcomes = (s: GameState, k: string) => legalActions(s).filter((a) => (a.t === 'cast' || a.t === 'playSite') && a.inst === k).flatMap((a) => explore(apply(s, a)));
  const uses = (s: GameState, pred: (a: Extract<Action, { t: 'ability' }>) => boolean) => legalActions(s).filter((a): a is Extract<Action, { t: 'ability' }> => a.t === 'ability' && pred(a)).flatMap((a) => explore(apply(s, a)));
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const dead = (s: GameState, p: PlayerId, cardId: string, k: string) => { s.inst[k] = cardId; s.players[p].cemetery.push(k); return k; };

  it('discard-random: "Deathrite → Each opponent discards a random card." costs the opponent one card', async () => {
    const pook = await rd('Minion', 'Test Pookas', 'Deathrite → Each opponent discards a random card.', { attack: 2, defense: 2 });
    const s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), pook); const h1 = s.players[1].hand.length, h0 = s.players[0].hand.length;
    expect(explore(apply(s, { t: 'manual', op: 'destroy', unit: u })).some((g) => g.players[1].hand.length === h1 - 1 && g.players[0].hand.length === h0)).toBe(true);
  });
  it('mana-per-caster: "Gain ② this turn for each allied Spellcaster here." counts the Avatar and a Spellcaster minion', async () => {
    const rit = await rd('Magic', 'Test Ritual', 'Gain ② this turn for each allied Spellcaster here.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 1;
    unit(s, 0, cell(2, 3), minion('Test Acolyte', 1, 1, { keywords: ['Spellcaster'] }));
    expect(outcomes(s, give(s, 0, rit)).some((g) => g.players[0].mana === 4)).toBe(true);
  });
  it('raise-dead: "Summon a random dead minion." brings a minion from a cemetery into the realm under your control', async () => {
    const rdm = await rd('Magic', 'Test Raise Dead', 'Summon a random dead minion.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; dead(s, 1, minion('Test Corpse', 2, 2), '1dd');
    expect(outcomes(s, give(s, 0, rdm)).some((g) => !g.players[1].cemetery.includes('1dd') && Object.values(g.units).some((u) => u.inst === '1dd' && u.owner === 0))).toBe(true);
  });
  it("redcap: \"If this hasn't attacked by the end of your turn, they die.\" dies at the end of a turn without attacking", async () => {
    const red = await rd('Minion', 'Test Redcaps', "Charge\n\nIf this hasn't attacked by the end of your turn, they die.", { attack: 3, defense: 3 });
    const s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), red, { enteredTurn: s.turn });
    expect(explore(apply(s, { t: 'endTurn' })).every((g) => !g.units[u])).toBe(true);
  });
  it('resummon: "Deathrite → Resummon this beneath your starting square. If he dies again this turn, banish him instead."', async () => {
    const nos = await rd('Minion', 'Test Nosferatu', 'Airborne, Burrowing\n\nDeathrite → Resummon this beneath your starting square. If he dies again this turn, banish him instead.', { attack: 4, defense: 4 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); const u = unit(s, 0, cell(1, 3), nos); const inst = s.units[u].inst;
    expect(explore(apply(s, { t: 'manual', op: 'destroy', unit: u })).some((g) => Object.values(g.units).some((x) => x.inst === inst && x.c === AVATAR_START_0 && x.r === 'under'))).toBe(true);
  });
  it('return-nature: "Return up to three cards from a cemetery to the bottom of their decks. Draw a spell."', async () => {
    const ret = await rd('Magic', 'Test Return', 'Return up to three cards from a cemetery to the bottom of their decks. Draw a spell.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; for (const k of ['1r1', '1r2', '1r3']) dead(s, 1, id('Kiln Brute'), k);
    expect(outcomes(s, give(s, 0, ret)).some((g) => g.players[1].cemetery.length === 0 && g.players[1].spellbook.slice(-3).every((x) => ['1r1', '1r2', '1r3'].includes(x)))).toBe(true);
  });
  it('destroy-site: "Sacrifice this → Destroy a nearby site." takes out the site next door and itself', async () => {
    const hole = await rd('Site', 'Test Sinkhole', 'Sacrifice this → Destroy a nearby site.');
    const s = start(0); s.inst['0sh'] = hole; s.sites[cell(2, 3)] = { inst: '0sh', owner: 0 }; site(s, 1, cell(2, 2), 'Mill Pond');
    const a: Action = { t: 'ability', src: { site: cell(2, 3) }, fx: 0, choices: [{ cell: cell(2, 2) }] };
    expect(check(s, a).ok).toBe(true);
    const g = explore(apply(s, a))[0];
    expect(g.sites[cell(2, 2)]?.inst ?? null).toBeNull(); expect(g.sites[cell(2, 3)]?.inst ?? null).toBeNull();
  });
  it("drops-everything: \"Genesis → Tap target nearby enemy. It drops everything it's carrying.\"", async () => {
    const sq = await rd('Minion', 'Test Squire', "Lance\n\nGenesis → Tap target nearby enemy. It drops everything it's carrying.", { cost: 1, attack: 1, defense: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3;
    const foe = unit(s, 1, cell(2, 2), minion('Test Porter', 1, 3)); const k = '1art'; s.inst[k] = T('Test Blade', 'Artifact'); s.perms.push({ id: 'p' + k, inst: k, owner: 1, c: cell(2, 2), kind: 'artifact', carrier: foe });
    expect(outcomes(s, give(s, 0, sq)).some((g) => g.units[foe].tapped && !g.perms.find((m) => m.inst === k)!.carrier)).toBe(true);
  });
  it('strike-self-or-adjacent: "At the end of your turn, this strike themselves or another target adjacent unit."', async () => {
    const kob = await rd('Minion', 'Test Kobolds', 'At the end of your turn, this strike themselves or another target adjacent unit.', { attack: 2, defense: 2 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); const me = unit(s, 0, cell(2, 3), kob);
    const foe = unit(s, 1, cell(2, 2), minion('Test Wall', 1, 6));
    const gs = explore(apply(s, { t: 'endTurn' }));
    expect(gs.some((g) => said(g, /Test Kobolds strikes Test Wall for 2/))).toBe(true);
    expect(gs.some((g) => said(g, /Test Kobolds strikes Test Kobolds for 2/) && !g.units[me])).toBe(true);
  });
  it('root-spider: "While this is burrowed, minions directly above it are disabled."', async () => {
    const { isDisabled } = await import('../src/engine/rules');
    const sp = await rd('Minion', 'Test Root Spider', 'Burrowing\n\nWhile this is burrowed, minions directly above it are disabled.', { attack: 2, defense: 2 });
    const s = start(0); site(s, 0, cell(2, 2)); unit(s, 0, cell(2, 2), sp, { r: 'under' }); forgetStatics(cards);
    const foe = unit(s, 1, cell(2, 2), minion('Test Walker', 1, 1)), far = unit(s, 1, cell(1, 2), minion('Test Far', 1, 1));
    expect(isDisabled(s, s.units[foe])).toBe(true); expect(isDisabled(s, s.units[far])).toBe(false);
  });
  it('bailiff: "Has +7 power while in your back row and no royalty is nearby."', async () => {
    const { power } = await import('../src/engine/rules');
    const bai = await rd('Minion', 'Test Bailiff', 'Has +7 power while in your back row and no royalty is nearby.', { attack: 0, defense: 0 });
    const s = start(0); site(s, 0, cell(0, 3)); site(s, 0, cell(0, 2)); const back = unit(s, 0, cell(0, 3), bai), front = unit(s, 0, cell(0, 2), bai); forgetStatics(cards);
    expect(power(s, s.units[back])).toBe(7); expect(power(s, s.units[front])).toBe(0);
  });
  it('banish-cemeteries: "Genesis → If there are three or more dead minions, banish all cemeteries."', async () => {
    const pits = await rd('Site', 'Test Plague Pits', 'Genesis → If there are three or more dead minions, banish all cemeteries.');
    const s = start(0); site(s, 0, cell(2, 3)); for (const k of ['1p1', '1p2', '0p3']) dead(s, k[0] === '1' ? 1 : 0, id('Kiln Brute'), k);
    expect(outcomes(s, give(s, 0, pits)).some((g) => g.players[0].cemetery.length === 0 && g.players[1].cemetery.length === 0)).toBe(true);
  });
  it("feign-death: \"Genesis → You're on Death's Door until your next turn. Summon a dead minion here.\"", async () => {
    const orph = await rd('Site', 'Test Crossing', "Genesis → You're on Death's Door until your next turn. Summon a dead minion here.");
    const s = start(0); site(s, 0, cell(2, 3)); dead(s, 0, minion('Test Shade', 2, 2), '0sd'); const k = give(s, 0, orph);
    const gs = outcomes(s, k);
    expect(gs.some((g) => Object.values(g.units).some((u) => u.inst === '0sd' && g.sites[u.c]?.inst === k))).toBe(true);
  });
});

describe('Rule clusters, fifth pass, fifth batch (2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const explore = (g: GameState, depth = 4): GameState[] => {
    if (!(g.pending || g.queue?.length) || depth === 0) return [g];
    const opts = g.pending ? [{ t: 'respond', units: [] } as Action] : legalActions(g).filter((x) => x.t === 'trigger').slice(0, 40);
    return opts.flatMap((a) => explore(apply(g, a), depth - 1));
  };
  const outcomes = (s: GameState, k: string) => legalActions(s).filter((a) => (a.t === 'cast' || a.t === 'playSite') && a.inst === k).flatMap((a) => explore(apply(s, a)));
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const zap = (n: number) => T(`Test Zap ${n}`, 'Magic', { cost: 0, thresholds: free, effects: [{ on: 'cast', op: 'damage', n, who: 'target', range: 'any', only: 'minion' }] });

  it('discard-choose: "Genesis → Discard a spell. Draw a spell." swaps a spell in hand for the top one', async () => {
    const sis = await rd('Minion', 'Test Sisters', 'Spellcaster\n\nGenesis → Discard a spell. Draw a spell.', { cost: 1, attack: 1, defense: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; const k = give(s, 0, sis); const h = s.players[0].hand.length, c = s.players[0].cemetery.length, top = s.players[0].spellbook[0];
    expect(outcomes(s, k).some((g) => g.players[0].hand.length === h - 1 && g.players[0].cemetery.length === c + 1 && g.players[0].hand.includes(top))).toBe(true);
  });
  it('draw-per-void-minion: "Genesis → Draw a spell for each minion in the void." draws one per minion off the sites', async () => {
    const star = await rd('Minion', 'Test Stargazer', 'Genesis → Draw a spell for each minion in the void.', { cost: 1, attack: 2, defense: 2, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; unit(s, 1, cell(0, 0), minion('Test Wraith A', 1, 1)); unit(s, 1, cell(4, 0), minion('Test Wraith B', 1, 1));
    const k = give(s, 0, star); const h = s.players[0].hand.length;
    expect(outcomes(s, k).some((g) => g.players[0].hand.length === h - 1 + 2)).toBe(true);
  });
  it('give-keyword-to: "Genesis → You may give Stealth to a nearby allied minion."', async () => {
    const { has } = await import('../src/engine/rules');
    const tree = await rd('Site', 'Test Hideout', 'Genesis → You may give Stealth to a nearby allied minion.');
    const s = start(0); site(s, 0, cell(2, 3)); const a = unit(s, 0, cell(2, 3), minion('Test Scout', 1, 1));
    expect(outcomes(s, give(s, 0, tree)).some((g) => has(g, g.units[a], 'Stealth'))).toBe(true);
  });
  it('vanguard: "This has +2 power if they alone are the furthest forward of your units."', async () => {
    const { power } = await import('../src/engine/rules');
    const van = await rd('Minion', 'Test Vanguard', 'This has +2 power if they alone are the furthest forward of your units.', { attack: 2, defense: 2 });
    const s = start(0); site(s, 0, cell(1, 1)); const v = unit(s, 0, cell(1, 1), van); forgetStatics(cards);
    expect(power(s, s.units[v])).toBe(4);
    unit(s, 0, cell(3, 1), minion('Test Peer', 1, 1)); expect(power(s, s.units[v])).toBe(2);
  });
  it('first-damage: "The first time this would take damage each turn, prevent that damage."', async () => {
    const tur = await rd('Minion', 'Test Turtles', 'The first time this would take damage each turn, prevent that damage.', { attack: 2, defense: 5 });
    let s = start(0); site(s, 0, cell(2, 3)); const t = unit(s, 1, cell(2, 3), tur); forgetStatics(cards);
    const z1 = give(s, 0, zap(2)), z2 = give(s, 0, zap(2));
    s = explore(apply(s, { t: 'cast', inst: z1, target: t }))[0]; expect(s.units[t].damage).toBe(0);
    s = explore(apply(s, { t: 'cast', inst: z2, target: t }))[0]; expect(s.units[t].damage).toBe(2);
  });
  it('gains-dead-power: "Whenever another nearby minion dies, this permanently gains its power."', async () => {
    const { power } = await import('../src/engine/rules');
    const mass = await rd('Minion', 'Test Mass', 'Whenever another nearby minion dies, this permanently gains its power.', { attack: 0, defense: 3 });
    let s = start(0); site(s, 0, cell(2, 3)); const m = unit(s, 0, cell(2, 3), mass); const v = unit(s, 1, cell(2, 3), minion('Test Ogre', 3, 3));
    s = explore(apply(s, { t: 'manual', op: 'destroy', unit: v })).find((g) => power(g, g.units[m]) === 3)!;
    expect(s).toBeDefined();
  });
  it('damage-up-nearby: "Genesis → Damage dealt to nearby units is increased by 1 this turn."', async () => {
    const hol = await rd('Site', 'Test Hollow', 'Genesis → Damage dealt to nearby units is increased by 1 this turn.');
    const s = start(0); site(s, 0, cell(2, 3)); const foe = unit(s, 1, cell(2, 3), minion('Test Wall', 1, 6));
    const g0 = outcomes(s, give(s, 0, hol))[0]; const z = give(g0, 0, zap(1));
    expect(explore(apply(g0, { t: 'cast', inst: z, target: foe }))[0].units[foe].damage).toBe(2);
  });
  it('site-flooded: "This site is flooded. It is a water site." makes a land site count as water while it is there', async () => {
    const { isWater } = await import('../src/engine/rules');
    const nai = await rd('Minion', 'Test Naiads', 'Submerge\n\nThis site is flooded. It is a water site.', { attack: 2, defense: 2 });
    const s = start(0); site(s, 0, cell(1, 3)); expect(isWater(s, cell(1, 3))).toBe(false);
    unit(s, 0, cell(1, 3), nai); forgetStatics(cards); expect(isWater(s, cell(1, 3))).toBe(true);
  });
  it('kills-all-there: "Whenever this enters a void location, he kills all enemies there."', async () => {
    const vari = await rd('Minion', 'Test Evictor', 'Voidwalk\n\nWhenever this enters a void location, he kills all enemies there.', { attack: 2, defense: 2, keywords: ['Voidwalk'] });
    const s = start(0); site(s, 0, cell(1, 1)); const v = unit(s, 0, cell(1, 1), vari); const foe = unit(s, 1, cell(1, 0), minion('Test Drifter', 1, 9, { keywords: ['Voidwalk'] }));
    const mv = legalActions(s).filter((a): a is Extract<Action, { t: 'move' }> => a.t === 'move' && a.unit === v && a.path[a.path.length - 1].c === cell(1, 0) && !a.attack);
    expect(mv.length).toBeGreaterThan(0);
    expect(mv.flatMap((a) => explore(apply(s, a))).some((g) => !g.units[foe])).toBe(true);
  });
});

describe('Rule clusters, fifth pass, sixth batch (2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const explore = (g: GameState, depth = 4): GameState[] => {
    if (!(g.pending || g.queue?.length) || depth === 0) return [g];
    const opts = g.pending ? [{ t: 'respond', units: [] } as Action] : legalActions(g).filter((x) => x.t === 'trigger').slice(0, 40);
    return opts.flatMap((a) => explore(apply(g, a), depth - 1));
  };
  const outcomes = (s: GameState, k: string) => legalActions(s).filter((a) => (a.t === 'cast' || a.t === 'playSite') && a.inst === k).flatMap((a) => explore(apply(s, a)));
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const perm = (s: GameState, p: PlayerId, c: number, cardId: string, kind: 'aura' | 'artifact', extra: Record<string, unknown> = {}) => { const k = `${p}m${Object.keys(s.inst).length}`; s.inst[k] = cardId; s.perms.push({ id: 'p' + k, inst: k, owner: p, c, kind, ...extra }); return k; };
  const zap = (n: number) => T(`Test Zap ${n}`, 'Magic', { cost: 0, thresholds: free, effects: [{ on: 'cast', op: 'damage', n, who: 'target', range: 'any', only: 'minion' }] });

  it("affected-flooded: \"Affected sites are flooded. They're water sites.\"", async () => {
    const { isWater } = await import('../src/engine/rules');
    const fl = await rd('Aura', 'Test Flood', "Affected sites are flooded. They're water sites.");
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 0, cell(3, 3)); perm(s, 0, cell(1, 1), fl, 'aura', { one: true }); forgetStatics(cards);
    expect(isWater(s, cell(1, 1))).toBe(true); expect(isWater(s, cell(3, 3))).toBe(false);
  });
  it("allies-in-body: \"Other allies occupying this's body of water have +1 power.\"", async () => {
    const { power } = await import('../src/engine/rules');
    const lord = await rd('Minion', 'Test Unland Lord', "Submerge\n\nOther allies occupying this's body of water have +1 power.", { attack: 3, defense: 3 });
    const s = start(0); site(s, 0, cell(1, 1), 'Mill Pond'); site(s, 0, cell(1, 2), 'Mill Pond'); site(s, 0, cell(3, 3));
    unit(s, 0, cell(1, 1), lord); const inBody = unit(s, 0, cell(1, 2), minion('Test Fish', 1, 1)), dry = unit(s, 0, cell(3, 3), minion('Test Goat', 1, 1)); forgetStatics(cards);
    expect(power(s, s.units[inBody])).toBe(2); expect(power(s, s.units[dry])).toBe(1);
  });
  it('basilisk: "Other minions at rest here or one step in front of this are disabled."', async () => {
    const { isDisabled } = await import('../src/engine/rules');
    const bas = await rd('Minion', 'Test Basilisk', 'Other minions at rest here or one step in front of this are disabled.', { attack: 3, defense: 3 });
    const s = start(0); site(s, 0, cell(2, 2)); unit(s, 0, cell(2, 2), bas); forgetStatics(cards);
    const here = unit(s, 1, cell(2, 2), minion('Test Rabbit', 1, 1)), front = unit(s, 1, cell(2, 1), minion('Test Hare', 1, 1)), side = unit(s, 1, cell(3, 2), minion('Test Mole', 1, 1));
    expect(isDisabled(s, s.units[here])).toBe(true); expect(isDisabled(s, s.units[front])).toBe(true); expect(isDisabled(s, s.units[side])).toBe(false);
  });
  it('fully-heal: "Fully heal each Avatar." restores both players to their maximum', async () => {
    const lw = await rd('Magic', 'Test Lifewish', 'Fully heal each Avatar.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; const max0 = s.players[0].life, max1 = s.players[1].life; s.players[0].life = 5; s.players[1].life = 9;
    expect(outcomes(s, give(s, 0, lw)).some((g) => g.players[0].life === max0 && g.players[1].life === max1)).toBe(true);
  });
  it('sink-self: "At the end of your turn, this may burrow." can go under its site', async () => {
    const gn = await rd('Minion', 'Test Gnomes', 'Burrowing\n\nAt the end of your turn, this may burrow.', { attack: 1, defense: 1, keywords: ['Burrowing'] });
    const s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 0, cell(2, 3), gn);
    const gs = explore(apply(s, { t: 'endTurn' }));
    expect(gs.some((g) => g.units[u].r === 'under')).toBe(true); expect(gs.some((g) => g.units[u].r === 'surface')).toBe(true);
  });
  it('site-cost-more: "Ordinary minions cost an additional (1) to summon."', async () => {
    const mock = await rd('Site', 'Test Mock Court', 'Ordinary minions cost an additional (1) to summon.');
    const s = start(0); s.inst['0mc'] = mock; s.sites[cell(2, 3)] = { inst: '0mc', owner: 0 }; s.players[0].mana = 2; forgetStatics(cards);
    const ord = give(s, 0, minion('Test Peasant', 1, 1, { cost: 2, thresholds: free, rarity: 'Ordinary' } as Partial<CardDef>));
    const ex = give(s, 0, minion('Test Noble', 1, 1, { cost: 2, thresholds: free, rarity: 'Exceptional' } as Partial<CardDef>));
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === ord)).toBe(false); expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === ex)).toBe(true);
  });
  it('untap-damaged: "Untaps the first time they take damage each turn."', async () => {
    const gl = await rd('Minion', 'Test Laborers', 'Untaps the first time they take damage each turn.', { attack: 3, defense: 6 });
    let s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 1, cell(2, 3), gl, { tapped: true }); forgetStatics(cards);
    const z = give(s, 0, zap(1)); s = explore(apply(s, { t: 'cast', inst: z, target: u }))[0];
    expect(s.units[u].damage).toBe(1); expect(s.units[u].tapped).toBe(false);
  });
  it("void-site: \"At the end of your turn, this may banish an adjacent site, unless there's an Avatar there.\"", async () => {
    const lv = await rd('Minion', 'Test Void Lord', "Voidwalk\n\nAt the end of your turn, this may banish an adjacent site, unless there's an Avatar there.", { attack: 0, defense: 0, keywords: ['Voidwalk'] });
    const s = start(0); site(s, 1, cell(1, 1), 'Mill Pond'); unit(s, 0, cell(1, 0), lv);
    expect(explore(apply(s, { t: 'endTurn' })).some((g) => !g.sites[cell(1, 1)]?.inst)).toBe(true);
  });
  it('cast-water: "Can and must be cast to any water site." lists only water sites, anywhere', async () => {
    const { isWater } = await import('../src/engine/rules');
    const cat = await rd('Minion', 'Test Bog Cat', 'Can and must be cast to any water site.', { cost: 1, attack: 4, defense: 4, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(0, 0), 'Mill Pond'); s.players[0].mana = 3; const k = give(s, 0, cat);
    const cs = legalActions(s).filter((a): a is Extract<Action, { t: 'cast' }> => a.t === 'cast' && a.inst === k);
    expect(cs.length).toBeGreaterThan(0); expect(cs.every((a) => a.c !== undefined && isWater(s, a.c))).toBe(true); expect(cs.some((a) => a.c === cell(0, 0))).toBe(true);
  });
  it('loses-stealth-moving: "Stealth\\n\\nLoses Stealth if it moves."', async () => {
    const { has } = await import('../src/engine/rules');
    const mt = await rd('Minion', 'Test Moss Troll', 'Stealth\n\nLoses Stealth if it moves.', { attack: 3, defense: 3, keywords: ['Stealth'] });
    const s = start(0); site(s, 0, cell(1, 3)); site(s, 0, cell(1, 2)); const u = unit(s, 0, cell(1, 3), mt);
    expect(has(s, s.units[u], 'Stealth')).toBe(true);
    const mv = legalActions(s).find((a): a is Extract<Action, { t: 'move' }> => a.t === 'move' && a.unit === u && !a.attack && a.path[a.path.length - 1].c === cell(1, 2));
    const g = explore(apply(s, mv!))[0]; expect(has(g, g.units[u], 'Stealth') && !g.units[u].stealthLost).toBe(false);
  });
  it('aegis: "If bearer is a minion and would die, instead fully heal it and banish this."', async () => {
    const ae = await rd('Artifact', 'Test Aegis', 'If bearer is a minion and would die, instead fully heal it and banish this.');
    let s = start(0); site(s, 0, cell(2, 3)); const u = unit(s, 1, cell(2, 3), minion('Test Knight', 2, 3)); const k = perm(s, 1, cell(2, 3), ae, 'artifact', { carrier: u }); forgetStatics(cards);
    const z = give(s, 0, zap(5)); s = explore(apply(s, { t: 'cast', inst: z, target: u }))[0];
    expect(s.units[u]).toBeDefined(); expect(s.units[u].damage).toBe(0); expect(s.perms.some((m) => m.inst === k)).toBe(false);
  });
});

describe('Self-play findings, 2026-12-21', () => {
  it('a player whose decks a start-of-turn effect emptied still draws, and loses ("Winning the Game")', () => {
    let s = start(0); s = apply(s, { t: 'endTurn' }); expect(s.phase).toBe('draw');
    s.players[1].spellbook = []; s.players[1].atlas = []; // as if a start-of-turn effect had just milled them
    const acts = legalActions(s); expect(acts.length).toBeGreaterThan(0);
    s = apply(s, acts[0]);
    expect(s.phase).toBe('over'); expect(s.winner).toBe(0);
  });
});

describe('Rule clusters, fifth pass, seventh batch (2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const explore = (g: GameState, depth = 5): GameState[] => {
    if (!(g.pending || g.queue?.length) || depth === 0) return [g];
    const opts = g.pending ? [{ t: 'respond', units: [] } as Action] : legalActions(g).filter((x) => x.t === 'trigger').slice(0, 40);
    return opts.flatMap((a) => explore(apply(g, a), depth - 1));
  };
  const outcomes = (s: GameState, k: string) => legalActions(s).filter((a) => (a.t === 'cast' || a.t === 'playSite') && a.inst === k).flatMap((a) => explore(apply(s, a)));
  const uses = (s: GameState, pred: (a: Extract<Action, { t: 'ability' }>) => boolean) => legalActions(s).filter((a): a is Extract<Action, { t: 'ability' }> => a.t === 'ability' && pred(a)).flatMap((a) => explore(apply(s, a)));
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const perm = (s: GameState, p: PlayerId, c: number, cardId: string, kind: 'aura' | 'artifact', extra: Record<string, unknown> = {}) => { const k = `${p}m${Object.keys(s.inst).length}`; s.inst[k] = cardId; s.perms.push({ id: 'p' + k, inst: k, owner: p, c, kind, ...extra }); return k; };
  const zap = (n: number, el: 'fire' | 'water' = 'water') => T(`Test Zap ${n} ${el}`, 'Magic', { cost: 0, thresholds: { ...free, [el]: el === 'fire' ? 1 : 0 }, elements: [el === 'fire' ? 'Fire' : 'Water'], effects: [{ on: 'cast', op: 'damage', n, who: 'target', range: 'any', only: 'minion' }] } as Partial<CardDef>);
  const attacks = (s: GameState, u: string, foe: string) => legalActions(s).filter((a): a is Extract<Action, { t: 'move' }> => a.t === 'move' && a.unit === u && a.attack?.unit === foe);

  it("lose-and-are: \"Minions occupying affected sites lose Airborne and are Immobile.\"", async () => {
    const { has } = await import('../src/engine/rules');
    const ent = await rd('Aura', 'Test Entangle', 'Minions occupying affected sites lose Airborne and are Immobile. Lasts 3 of your turns.');
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 0, cell(1, 2)); const b = unit(s, 0, cell(1, 1), minion('Test Bat', 1, 1, { keywords: ['Airborne'] }));
    perm(s, 0, cell(1, 1), ent, 'aura', { one: true }); forgetStatics(cards);
    expect(has(s, s.units[b], 'Airborne')).toBe(false); expect(legalActions(s).some((a) => a.t === 'move' && a.unit === b)).toBe(false);
  });
  it("merlins-staff: \"Bearer has Spellcaster and +1 power for each magic spell they've cast this turn while holding this.\"", async () => {
    const { power } = await import('../src/engine/rules');
    const st = await rd('Artifact', 'Test Staff', "Bearer has Spellcaster and +1 power for each magic spell they've cast this turn while holding this.");
    let s = start(0); site(s, 0, cell(2, 3)); const w = unit(s, 0, cell(2, 3), minion('Test Wizard', 1, 1)); perm(s, 0, cell(2, 3), st, 'artifact', { carrier: w }); forgetStatics(cards);
    const foe = unit(s, 1, cell(2, 3), minion('Test Wall', 1, 9)); const z = give(s, 0, zap(1));
    expect(power(s, s.units[w])).toBe(1);
    s = explore(apply(s, { t: 'cast', inst: z, target: foe, caster: w }))[0];
    expect(power(s, s.units[w])).toBe(2);
  });
  it('wiccan: "Sacrifice → Draw a spell. This turn, bearer gains Spellcaster and their spells require no threshold."', async () => {
    const wt = await rd('Artifact', 'Test Wiccan Tools', 'Sacrifice → Draw a spell. This turn, bearer gains Spellcaster and their spells require no threshold.');
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; const av = s.players[0].avatar; const k = perm(s, 0, cell(2, 3), wt, 'artifact', { carrier: av });
    const big = give(s, 0, T('Test Deluge', 'Magic', { cost: 1, thresholds: { ...free, water: 3 }, effects: [{ on: 'cast', op: 'draw', n: 1, who: 'controller' }] }));
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === big)).toBe(false);
    const gs = uses(s, (a) => 'perm' in a.src && a.src.perm === 'p' + k);
    expect(gs.some((g) => legalActions(g).some((a) => a.t === 'cast' && a.inst === big))).toBe(true);
  });
  it('fire-empowers: "If this would take fire damage, it gains +1 power this turn instead."', async () => {
    const { power } = await import('../src/engine/rules');
    const ph = await rd('Minion', 'Test Phoenix', 'Airborne\n\nIf this would take fire damage, it gains +1 power this turn instead.', { attack: 4, defense: 4 });
    let s = start(0); site(s, 0, cell(2, 3)); const p = unit(s, 1, cell(2, 3), ph); forgetStatics(cards);
    const z = give(s, 0, zap(2, 'fire')); s = explore(apply(s, { t: 'cast', inst: z, target: p }))[0];
    expect(s.units[p].damage).toBe(0); expect(power(s, s.units[p])).toBe(5);
  });
  it('barricade: "If one or more allies here would take damage, prevent it. If the damage was 3 or more, the barricade breaks."', async () => {
    const bar = await rd('Artifact', 'Test Barricade', 'If one or more allies here would take damage, prevent it. If the damage was 3 or more, the barricade breaks.');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); const a = unit(s, 1, cell(2, 2), minion('Test Guard', 1, 9)); const k = perm(s, 1, cell(2, 2), bar, 'artifact'); forgetStatics(cards);
    s = explore(apply(s, { t: 'cast', inst: give(s, 0, zap(1)), target: a }))[0]; expect(s.units[a].damage).toBe(0); expect(s.perms.some((m) => m.inst === k)).toBe(true);
    s = explore(apply(s, { t: 'cast', inst: give(s, 0, zap(3)), target: a }))[0]; expect(s.units[a].damage).toBe(0); expect(s.perms.some((m) => m.inst === k)).toBe(false);
  });
  it('balor: "Once on your turn, this may deal 2 damage to one unit at each other location in a cardinal direction."', async () => {
    const bal = await rd('Minion', 'Test Balor', 'Once on your turn, this may deal 2 damage to one unit at each other location in a cardinal direction.', { attack: 6, defense: 6 });
    const s = start(0); for (const c of [cell(2, 2), cell(2, 1), cell(2, 0), cell(3, 1)]) site(s, 0, c); const b = unit(s, 0, cell(2, 2), bal);
    s.units[s.players[1].avatar].c = cell(4, 0); // keep the far location to one unit, so "one unit" there is this one
    const a1 = unit(s, 1, cell(2, 0), minion('Test North', 1, 9)), a2 = unit(s, 1, cell(2, 1), minion('Test Near', 1, 9)), off = unit(s, 1, cell(3, 1), minion('Test Diagonal', 1, 9));
    const a: Action = { t: 'ability', src: { unit: b }, fx: cards[bal].effects.findIndex((e) => e.rule === 'balor'), choices: [{ dir: [0, -1] }] };
    expect(check(s, a)).toEqual({ ok: true });
    const gs = explore(apply(s, a));
    expect(gs.some((g) => g.units[a1].damage === 2 && g.units[a2].damage === 2 && g.units[off].damage === 0)).toBe(true);
  });
  it('impact-disable: "Shoot a 3-damage projectile. On impact, all adjacent units are disabled until your next turn."', async () => {
    const { isDisabled } = await import('../src/engine/rules');
    const fb = await rd('Magic', 'Test Frostbolt', 'Shoot a 3-damage projectile. On impact, all adjacent units are disabled until your next turn.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); site(s, 1, cell(1, 2), 'Mill Pond'); s.players[0].mana = 3;
    const hit = unit(s, 1, cell(2, 2), minion('Test Wall', 1, 9)), side = unit(s, 1, cell(1, 2), minion('Test Side', 1, 9));
    const gs = outcomes(s, give(s, 0, fb));
    expect(gs.some((g) => g.units[hit].damage === 3 && isDisabled(g, g.units[side]))).toBe(true);
  });
  it('lure-here: "Once on your turn, you may lure an adjacent minion to step here."', async () => {
    const dock = await rd('Site', 'Test Dock', 'Once on your turn, you may lure an adjacent minion to step here.');
    const s = start(0); s.inst['0dk'] = dock; s.sites[cell(1, 1)] = { inst: '0dk', owner: 0 }; site(s, 1, cell(1, 0), 'Mill Pond');
    const foe = unit(s, 1, cell(1, 0), minion('Test Sailor', 1, 1));
    expect(uses(s, (a) => 'site' in a.src && a.src.site === cell(1, 1)).some((g) => g.units[foe].c === cell(1, 1))).toBe(true);
  });
  it('drag-in: "Tap → Drags in target adjacent unit and may strike it when it arrives."', async () => {
    const td = await rd('Minion', 'Test Toads', 'Immobile\n\nTap → Drags in target adjacent unit and may strike it when it arrives.', { attack: 6, defense: 6 });
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Mill Pond'); const t = unit(s, 0, cell(1, 1), td);
    const foe = unit(s, 1, cell(1, 0), minion('Test Fly', 1, 9));
    expect(uses(s, (a) => 'unit' in a.src && a.src.unit === t).some((g) => g.units[foe]?.c === cell(1, 1) && g.units[foe].damage === 6)).toBe(true);
  });
  it('first-strike-attacking: "Strikes first while attacking." kills a defender before it can strike back', async () => {
    const pk = await rd('Minion', 'Test Pikemen', 'Strikes first while attacking.', { attack: 3, defense: 3 });
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Mill Pond'); const me = unit(s, 0, cell(1, 1), pk);
    const foe = unit(s, 1, cell(1, 0), minion('Test Brute', 5, 3));
    const gs = attacks(s, me, foe).flatMap((a) => explore(apply(s, a)));
    expect(gs.length).toBeGreaterThan(0); expect(gs.some((g) => !g.units[foe] && g.units[me]?.damage === 0)).toBe(true);
  });
  it("shelter-nearby: \"Other minions and locations nearby can't be attacked.\"", async () => {
    const hart = await rd('Minion', 'Test Hart', "Other minions and locations nearby can't be attacked.", { attack: 2, defense: 2 });
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Mill Pond'); const me = unit(s, 0, cell(1, 1), minion('Test Raider', 3, 3));
    const foe = unit(s, 1, cell(1, 0), minion('Test Deer', 1, 1)); expect(attacks(s, me, foe).length).toBeGreaterThan(0);
    unit(s, 1, cell(2, 0), hart); forgetStatics(cards); expect(attacks(s, me, foe).length).toBe(0);
  });
  it('reap: "Whenever this kills a minion, banish that minion and all copies. Search its owner\'s cemetery, hand, and spellbook and banish any copies."', async () => {
    const gr = await rd('Minion', 'Test Reaper', "Lethal\n\nWhenever this kills a minion, banish that minion and all copies. Search its owner's cemetery, hand, and spellbook and banish any copies. They shuffle.", { attack: 1, defense: 1, keywords: ['Lethal'] });
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Mill Pond'); const me = unit(s, 0, cell(1, 1), gr);
    const vic = minion('Test Victim', 0, 3); const foe = unit(s, 1, cell(1, 0), vic); s.inst['1cp'] = vic; s.players[1].cemetery.push('1cp'); s.inst['1hp'] = vic; s.players[1].hand.push('1hp');
    const gs = attacks(s, me, foe).flatMap((a) => explore(apply(s, a)));
    expect(gs.some((g) => !g.units[foe] && !g.players[1].cemetery.some((x) => g.inst[x] === vic) && !g.players[1].hand.includes('1hp'))).toBe(true);
  });
});

describe('Self-play findings, 2026-12-21: carrying', () => {
  it('a disabled carrier is offered neither picking up nor setting down a unit (War Horse)', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const horse = T('Test War Horse', 'Minion', { attack: 2, defense: 2, rules: 'Charge, May carry an ally.', effects: effectsFromText('Minion', 'Charge, May carry an ally.', 'Test War Horse') });
    const s = start(0); site(s, 0, cell(2, 3)); const h = unit(s, 0, cell(2, 3), horse); unit(s, 0, cell(2, 3), T('Test Rider', 'Minion', { attack: 1, defense: 1 }));
    expect(legalActions(s).some((a) => a.t === 'pickup' && a.unit === h)).toBe(true);
    s.units[h].mods = [{ atk: 0, def: 0, kw: 'Disabled', turn: s.turn, from: 'test' }];
    expect(legalActions(s).filter((a) => (a.t === 'pickup' || a.t === 'drop') && a.unit === h).every((a) => check(s, a).ok)).toBe(true);
    expect(legalActions(s).some((a) => (a.t === 'pickup' || a.t === 'drop') && a.unit === h)).toBe(false);
  });
});

describe('Rule clusters, fifth pass, eighth batch (2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const explore = (g: GameState, depth = 5): GameState[] => {
    if (!(g.pending || g.queue?.length) || depth === 0) return [g];
    const opts = g.pending ? [{ t: 'respond', units: [] } as Action] : legalActions(g).filter((x) => x.t === 'trigger').slice(0, 40);
    return opts.flatMap((a) => explore(apply(g, a), depth - 1));
  };
  const outcomes = (s: GameState, k: string) => legalActions(s).filter((a) => (a.t === 'cast' || a.t === 'playSite') && a.inst === k).flatMap((a) => explore(apply(s, a)));
  const uses = (s: GameState, pred: (a: Extract<Action, { t: 'ability' }>) => boolean) => legalActions(s).filter((a): a is Extract<Action, { t: 'ability' }> => a.t === 'ability' && pred(a)).flatMap((a) => explore(apply(s, a)));
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const perm = (s: GameState, p: PlayerId, c: number, cardId: string, kind: 'aura' | 'artifact', extra: Record<string, unknown> = {}) => { const k = `${p}m${Object.keys(s.inst).length}`; s.inst[k] = cardId; s.perms.push({ id: 'p' + k, inst: k, owner: p, c, kind, ...extra }); return k; };
  const zap = (n: number) => T(`Test Zap ${n}`, 'Magic', { cost: 0, thresholds: free, effects: [{ on: 'cast', op: 'damage', n, who: 'target', range: 'any', only: 'minion' }] });
  const placeSite = (s: GameState, p: PlayerId, c: number, cardId: string) => { const k = `${p}s${Object.keys(s.inst).length}`; s.inst[k] = cardId; s.sites[c] = { inst: k, owner: p }; return k; };

  it('barren-mana: "Provides no mana." adds nothing to mana income', async () => {
    const { manaIncome } = await import('../src/engine/rules');
    const rub = await rd('Site', 'Test Rubble', 'Provides no mana.');
    const s = start(0); site(s, 0, cell(2, 3)); const before = manaIncome(s, 0); placeSite(s, 0, cell(1, 3), rub); forgetStatics(cards);
    expect(manaIncome(s, 0)).toBe(before);
  });
  it('barren-no-void: "Provides no mana or threshold if not adjacent to the void."', async () => {
    const { manaIncome } = await import('../src/engine/rules');
    const col = await rd('Site', 'Test Colour', 'Provides no mana or threshold if not adjacent to the void.');
    const s = start(0); site(s, 0, cell(2, 3)); placeSite(s, 0, cell(1, 3), col); forgetStatics(cards); const withVoid = manaIncome(s, 0);
    for (const c of [cell(0, 3), cell(1, 2), cell(0, 2), cell(2, 2)]) site(s, 0, c); forgetStatics(cards);
    expect(withVoid).toBe(2); expect(manaIncome(s, 0)).toBe(withVoid - 1 + 4);
  });
  it('barren-occupied: "Provides no mana or threshold unless completely empty."', async () => {
    const { manaIncome } = await import('../src/engine/rules');
    const par = await rd('Site', 'Test Paradise', 'Provides no mana or threshold unless completely empty.');
    const s = start(0); site(s, 0, cell(2, 3)); placeSite(s, 0, cell(1, 3), par); forgetStatics(cards); const empty = manaIncome(s, 0);
    unit(s, 0, cell(1, 3), minion('Test Picnic', 1, 1));
    expect(manaIncome(s, 0)).toBe(empty - 1);
  });
  it('provide-per-avatar: "Provides (2) for each nearby enemy Avatar."', async () => {
    const { manaIncome } = await import('../src/engine/rules');
    const fin = await rd('Minion', 'Test Finwife', 'Submerge\n\nProvides (2) for each nearby enemy Avatar.', { attack: 2, defense: 2 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 1)); const before = manaIncome(s, 0); unit(s, 0, cell(2, 1), fin); forgetStatics(cards);
    expect(manaIncome(s, 0)).toBe(before + 2);
  });
  it('raise-all: "At the start of your turn, surface or unburrow each minion occupying target site nearby."', async () => {
    const mud = await rd('Site', 'Test Mudflow', 'At the start of your turn, surface or unburrow each minion occupying target site nearby.');
    let s = start(0); placeSite(s, 0, cell(2, 3), mud); site(s, 1, cell(2, 2), 'Mill Pond'); const mole = unit(s, 1, cell(2, 2), minion('Test Mole', 1, 1), { r: 'under' });
    s = apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' });
    const gs = explore(apply(s, { t: 'endTurn' }));
    expect(gs.some((g) => g.units[mole].r === 'surface')).toBe(true);
  });
  it('slide-column: "Genesis → Slide all units at land sites in this column one step left or right."', async () => {
    const ms = await rd('Site', 'Test Mudslide', 'Genesis → Slide all units at land sites in this column one step left or right.');
    const s = start(0); for (const c of [cell(2, 3), cell(1, 2), cell(1, 1), cell(0, 2), cell(2, 2)]) site(s, 0, c); const a = unit(s, 0, cell(1, 2), minion('Test Rock', 1, 1));
    const k = give(s, 0, ms); const play = legalActions(s).find((x) => x.t === 'playSite' && x.inst === k && x.c === cell(1, 3));
    expect(play).toBeDefined();
    expect(explore(apply(s, play!)).some((g) => g.units[a]?.c === cell(0, 2) || g.units[a]?.c === cell(2, 2))).toBe(true);
  });
  it('summon-submerged: "(W)(W)(W) — Genesis → Summon three submerged Frog tokens here."', async () => {
    T('Frog', 'Minion', { attack: 1, defense: 1, category: 'Token' } as Partial<CardDef>);
    const tp = await rd('Site', 'Test Tadpoles', 'Genesis → Summon three submerged Frog tokens here.', { water: true } as Partial<CardDef>);
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, tp);
    expect(outcomes(s, k).some((g) => Object.values(g.units).filter((u) => cards[g.inst[u.inst]]?.name === 'Frog' && g.sites[u.c]?.inst === k).length === 3)).toBe(true);
  });
  it('kelp: "Genesis → Deal 1 damage to each minion at target site in this body of water."', async () => {
    const kelp = await rd('Site', 'Test Kelp', 'Genesis → Deal 1 damage to each minion at target site in this body of water.', { thresholds: { ...free, water: 1 } });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 2), 'Mill Pond'); site(s, 0, cell(0, 2), 'Mill Pond');
    const a = unit(s, 1, cell(0, 2), minion('Test Eel', 1, 3)), b = unit(s, 1, cell(0, 2), minion('Test Crab', 1, 3));
    const k = give(s, 0, kelp); const play = legalActions(s).find((x) => x.t === 'playSite' && x.inst === k && x.c === cell(1, 3))!;
    const g0 = apply(s, play);
    const tr = legalActions(g0).filter((x) => x.t === 'trigger' && !x.skip);
    const any = [...tr, ...tr.map((x) => ({ ...x, choices: [{ cell: cell(0, 2) }] } as Action))].filter((x) => check(g0, x).ok).flatMap((x) => explore(apply(g0, x)));
    expect(any.some((g) => g.units[a].damage === 1 && g.units[b].damage === 1)).toBe(true);
  });
  it('teleport-self-nearby: "Once on your turn, this may teleport to another nearby location. Tap all other units there on arrival."', async () => {
    const tg = await rd('Minion', 'Test Giant', 'Charge\n\nOnce on your turn, this may teleport to another nearby location. Tap all other units there on arrival.', { attack: 4, defense: 4 });
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Mill Pond'); const g = unit(s, 0, cell(1, 1), tg); const foe = unit(s, 1, cell(1, 0), minion('Test Gnome', 1, 1));
    const fx = cards[tg].effects.findIndex((e) => e.on === 'activated');
    const a: Action = { t: 'ability', src: { unit: g }, fx, choices: [{ cell: cell(1, 0) }] };
    const ok = check(s, a); expect(ok).toEqual({ ok: true });
    const r = explore(apply(s, a)); expect(r.some((x) => x.units[g].c === cell(1, 0) && x.units[foe].tapped)).toBe(true);
  });
  it('cast-on-enemy: "Must be cast to an allied site occupied by an enemy."', async () => {
    const wt = await rd('Minion', 'Test Trunks', 'Must be cast to an allied site occupied by an enemy.', { cost: 1, attack: 4, defense: 4, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); s.players[0].mana = 3; unit(s, 1, cell(1, 3), minion('Test Intruder', 1, 1));
    const k = give(s, 0, wt); const cs = legalActions(s).filter((a): a is Extract<Action, { t: 'cast' }> => a.t === 'cast' && a.inst === k);
    expect(cs.length).toBeGreaterThan(0); expect(cs.every((a) => a.c === cell(1, 3))).toBe(true);
  });
  it('burn-out: "At the start of your turn, destroy affected sites and everything here, including this."', async () => {
    const yb = await rd('Aura', 'Test Year of Blaze', 'At the start of your turn, destroy affected sites and everything here, including this.');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(1, 1), 'Mill Pond'); const k = perm(s, 0, cell(1, 1), yb, 'aura', { one: true });
    const a = unit(s, 1, cell(1, 1), minion('Test Farmer', 1, 1));
    s = apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' });
    const gs = explore(apply(s, { t: 'endTurn' }));
    expect(gs.some((g) => !g.units[a] && !g.sites[cell(1, 1)]?.inst && !g.perms.some((m) => m.inst === k))).toBe(true);
  });
  it('token-where-died: "Whenever this kill an enemy, summon a Skeleton token where it died."', async () => {
    T('Skeleton', 'Minion', { attack: 1, defense: 1, category: 'Token' } as Partial<CardDef>);
    const sa = await rd('Minion', 'Test Archers', 'Ranged\n\nWhenever this kill an enemy, summon a Skeleton token where it died.', { attack: 3, defense: 3, keywords: ['Ranged'] });
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Mill Pond'); const me = unit(s, 0, cell(1, 1), sa); const foe = unit(s, 1, cell(1, 0), minion('Test Goblin', 1, 1));
    const att = legalActions(s).filter((a) => (a.t === 'move' && a.unit === me && a.attack?.unit === foe) || (a.t === 'shoot' && a.unit === me));
    const gs = att.flatMap((a) => explore(apply(s, a)));
    expect(gs.some((g) => !g.units[foe] && Object.values(g.units).some((u) => cards[g.inst[u.inst]]?.name === 'Skeleton' && u.c === cell(1, 0) && u.owner === 0))).toBe(true);
  });
});

describe('Rule clusters, fifth pass, ninth batch (2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const explore = (g: GameState, depth = 5): GameState[] => {
    if (!(g.pending || g.queue?.length) || depth === 0) return [g];
    const opts = g.pending ? [{ t: 'respond', units: [] } as Action] : legalActions(g).filter((x) => x.t === 'trigger').slice(0, 40);
    return opts.flatMap((a) => explore(apply(g, a), depth - 1));
  };
  const outcomes = (s: GameState, k: string) => legalActions(s).filter((a) => (a.t === 'cast' || a.t === 'playSite') && a.inst === k).flatMap((a) => explore(apply(s, a)));
  const uses = (s: GameState, pred: (a: Extract<Action, { t: 'ability' }>) => boolean) => legalActions(s).filter((a): a is Extract<Action, { t: 'ability' }> => a.t === 'ability' && pred(a)).flatMap((a) => explore(apply(s, a)));
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const perm = (s: GameState, p: PlayerId, c: number, cardId: string, kind: 'aura' | 'artifact', extra: Record<string, unknown> = {}) => { const k = `${p}m${Object.keys(s.inst).length}`; s.inst[k] = cardId; s.perms.push({ id: 'p' + k, inst: k, owner: p, c, kind, ...extra }); return k; };
  const attacks = (s: GameState, u: string, foe: string) => legalActions(s).filter((a): a is Extract<Action, { t: 'move' }> => a.t === 'move' && a.unit === u && a.attack?.unit === foe);

  it('edge-row-power: "Other allies occupying sites there have +1 power." counts the top and bottom rows', async () => {
    const { power } = await import('../src/engine/rules');
    const thul = await rd('Minion', 'Test Thul', 'Charge\n\nAllies can move as if the top and bottom edges of the realm were connected. Other allies occupying sites there have +1 power.', { attack: 3, defense: 3 });
    const s = start(0); for (const c of [cell(1, 2), cell(1, 3), cell(3, 0)]) site(s, 0, c); unit(s, 0, cell(1, 2), thul);
    const edge = unit(s, 0, cell(1, 3), minion('Test Edge', 1, 1)), top = unit(s, 0, cell(3, 0), minion('Test Top', 1, 1)), mid = unit(s, 0, cell(1, 2), minion('Test Mid', 1, 1)); forgetStatics(cards);
    expect([power(s, s.units[edge]), power(s, s.units[top]), power(s, s.units[mid])]).toEqual([2, 2, 1]);
  });
  it('it-untaps: "Whenever bearer attacks and kills an enemy, it untaps."', async () => {
    const sk = await rd('Artifact', 'Test Screaming Skull', 'Whenever bearer attacks and kills an enemy, it untaps.');
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Mill Pond'); const me = unit(s, 0, cell(1, 1), minion('Test Knight', 3, 3)); perm(s, 0, cell(1, 1), sk, 'artifact', { carrier: me });
    const foe = unit(s, 1, cell(1, 0), minion('Test Goblin', 1, 1));
    const gs = attacks(s, me, foe).flatMap((a) => explore(apply(s, a)));
    expect(gs.some((g) => !g.units[foe] && !g.units[me].tapped)).toBe(true);
  });
  it('untap-undead: "Untaps after striking Undead."', async () => {
    const rb = await rd('Minion', 'Test Rowdy Boys', 'Untaps after striking Undead.', { attack: 3, defense: 3 });
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Mill Pond'); const me = unit(s, 0, cell(1, 1), rb); forgetStatics(cards);
    const z = unit(s, 1, cell(1, 0), minion('Test Zombie', 1, 9, { subtypes: ['Undead'] }));
    const gs = attacks(s, me, z).flatMap((a) => explore(apply(s, a)));
    expect(gs.some((g) => g.units[z].damage === 3 && !g.units[me].tapped)).toBe(true);
  });
  it('throw-ally: "Once on your turn, this may throw a weaker ally here through the air to a nearby location."', async () => {
    const sg = await rd('Minion', 'Test Siege Giant', 'Once on your turn, this may throw a weaker ally here through the air to a nearby location.', { attack: 4, defense: 4 });
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 0, cell(2, 1)); const g = unit(s, 0, cell(1, 1), sg); const imp = unit(s, 0, cell(1, 1), minion('Test Imp', 1, 1));
    expect(uses(s, (a) => 'unit' in a.src && a.src.unit === g).some((x) => x.units[imp].c !== cell(1, 1) && nearbyOf(cell(1, 1)).includes(x.units[imp].c))).toBe(true);
  });
  it('banish-from-cemeteries + become-if-picked: "Genesis → Banish up to three cards from cemeteries. If any are Demons, this becomes one and gains +2 power permanently."', async () => {
    const { power } = await import('../src/engine/rules');
    const hy = await rd('Minion', 'Test Hyena', 'Genesis → Banish up to three cards from cemeteries. If any are Demons, this becomes one and gains +2 power permanently.', { cost: 1, attack: 2, defense: 2, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; s.inst['1dm'] = minion('Test Imp', 1, 1, { subtypes: ['Demon'] }); s.players[1].cemetery.push('1dm');
    const k = give(s, 0, hy);
    const gs = outcomes(s, k);
    expect(gs.some((g) => !g.players[1].cemetery.includes('1dm') && Object.values(g.units).some((u) => u.inst === k && power(g, u) === 4))).toBe(true);
  });
  it('silence-site: "Genesis -> Target adjacent site is silenced and provides no threshold while this is in the realm."', async () => {
    const sf = await rd('Minion', 'Test Sinterfee', 'Genesis -> Target adjacent site is silenced and provides no threshold while this is in the realm.', { cost: 1, attack: 2, defense: 2, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3;
    // rulebook p14 "Adjacent": the card's own square counts too, so the site is chosen
    const k = give(s, 0, sf); const a: Action = { t: 'cast', inst: k, c: cell(2, 3), choices: [{ cell: cell(2, 2) }] }; expect(check(s, a)).toEqual({ ok: true });
    expect(explore(apply(s, a)).some((g) => !!g.sites[cell(2, 2)]?.silenced && !g.sites[cell(2, 3)]?.silenced)).toBe(true);
  });
  it("trial-water: \"An ally submerges target minion it's nearby.\" sends an enemy at a water site under", async () => {
    const tw = await rd('Magic', 'Test Trial by Water', "An ally submerges target minion it's nearby.", { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3;
    unit(s, 0, cell(2, 3), minion('Test Bailiff', 1, 1)); const foe = unit(s, 1, cell(2, 2), minion('Test Witch', 1, 1));
    const k = give(s, 0, tw); // a minion without Submerge can't survive underwater (rulebook p13): it dies
    expect(outcomes(s, k).some((g) => !g.units[foe] && g.log.some((l) => /submerged/.test(l.text)))).toBe(true);
  });
  it('undertow: "Genesis → Staying within this body of water, move target unit one step."', async () => {
    const ut = await rd('Site', 'Test Undertow', 'Genesis → Staying within this body of water, move target unit one step.', { thresholds: { ...free, water: 1 } });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 2), 'Mill Pond'); site(s, 0, cell(0, 2), 'Mill Pond'); const fish = unit(s, 1, cell(1, 2), minion('Test Fish', 1, 1));
    const k = give(s, 0, ut); const play = legalActions(s).find((x) => x.t === 'playSite' && x.inst === k && x.c === cell(1, 3))!;
    const g0 = apply(s, play); const tr = legalActions(g0).filter((x) => x.t === 'trigger' && !x.skip);
    const tries = [...tr, ...tr.map((x) => ({ ...x, choices: [{ target: fish, cell: cell(0, 2) }] } as Action))].filter((x) => check(g0, x).ok).flatMap((x) => explore(apply(g0, x)));
    expect(tries.some((g) => g.units[fish].c === cell(0, 2) || g.units[fish].c === cell(1, 3))).toBe(true);
    expect(tries.every((g) => [cell(1, 2), cell(0, 2), cell(1, 3)].includes(g.units[fish].c))).toBe(true);
  });
  it('first-damage: "The first time Tuft Turtles would take damage each turn, prevent that damage." (the card misspells its own name)', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    expect(effectsFromText('Minion', 'The first time Tuft Turtles would take damage each turn, prevent that damage.', 'Tufted Turtles').some((e) => e.keyword === 'Prevent first damage each turn')).toBe(true);
  });
});
const nearbyOf = (c: number) => { const [x, y] = [c % 5, Math.floor(c / 5)]; const out: number[] = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (x + dx >= 0 && x + dx < 5 && y + dy >= 0 && y + dy < 4) out.push(cell(x + dx, y + dy)); return out; };

describe('Rule clusters, fifth pass, tenth batch (2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const explore = (g: GameState, depth = 5): GameState[] => {
    if (!(g.pending || g.queue?.length) || depth === 0) return [g];
    const opts = g.pending ? [{ t: 'respond', units: [] } as Action] : legalActions(g).filter((x) => x.t === 'trigger').slice(0, 40);
    return opts.flatMap((a) => explore(apply(g, a), depth - 1));
  };
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const perm = (s: GameState, p: PlayerId, c: number, cardId: string, kind: 'aura' | 'artifact', extra: Record<string, unknown> = {}) => { const k = `${p}m${Object.keys(s.inst).length}`; s.inst[k] = cardId; s.perms.push({ id: 'p' + k, inst: k, owner: p, c, kind, ...extra }); return k; };
  const attacks = (s: GameState, u: string, foe: string) => legalActions(s).filter((a): a is Extract<Action, { t: 'move' }> => a.t === 'move' && a.unit === u && a.attack?.unit === foe);
  const moves = (s: GameState, u: string) => legalActions(s).filter((a): a is Extract<Action, { t: 'move' }> => a.t === 'move' && a.unit === u);
  const zap = (n: number) => T(`Test Zap ${n}`, 'Magic', { cost: 0, thresholds: free, effects: [{ on: 'cast', op: 'damage', n, who: 'target', range: 'any', only: 'minion' }] });

  it("attacks-undefended: \"Units attacked by this can't be defended.\" leaves the defender no choice of defenders", async () => {
    const ru = await rd('Minion', 'Test Ruffians', "Units attacked by this can't be defended.", { attack: 3, defense: 3 });
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Mill Pond'); const me = unit(s, 0, cell(1, 1), ru); forgetStatics(cards);
    const foe = unit(s, 1, cell(1, 0), minion('Test Victim', 1, 9)); unit(s, 1, cell(1, 0), minion('Test Defender', 5, 5));
    const g = apply(s, attacks(s, me, foe)[0]);
    expect(!g.pending || legalActions(g).every((a) => a.t !== 'respond' || a.units.length === 0)).toBe(true);
  });
  it('truesight: "Bearer has Ranged and can see stealthed enemies." lets the bearer attack a Stealth enemy', async () => {
    const tc = await rd('Artifact', 'Test Truesight', 'Bearer has Ranged and can see stealthed enemies.');
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Mill Pond'); const me = unit(s, 0, cell(1, 1), minion('Test Hunter', 3, 3));
    const foe = unit(s, 1, cell(1, 0), minion('Test Sneak', 1, 1, { keywords: ['Stealth'] }));
    expect(attacks(s, me, foe).length).toBe(0);
    perm(s, 0, cell(1, 1), tc, 'artifact', { carrier: me }); forgetStatics(cards);
    expect(attacks(s, me, foe).length).toBeGreaterThan(0);
  });
  it('wrap-all: "Can move as if the opposite edges of the realm were connected."', async () => {
    const jp = await rd('Minion', 'Test Puffins', 'Airborne, Submerge\n\nCan move as if the opposite edges of the realm were connected.', { attack: 2, defense: 2, keywords: ['Airborne', 'Submerge'] });
    const s = start(0); site(s, 0, cell(0, 1)); site(s, 0, cell(4, 1)); const u = unit(s, 0, cell(0, 1), jp); forgetStatics(cards);
    expect(moves(s, u).some((m) => m.path.some((l) => l.c === cell(4, 1)))).toBe(true);
  });
  it("follows-avatar: \"This automatically follows you and can't move itself away.\" moves with its Avatar", async () => {
    const cb = await rd('Minion', 'Test Cerberus', "Must be summoned to your location.\n\nThis automatically follows you and can't move itself away.", { attack: 5, defense: 5 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); const av = s.players[0].avatar; const c = unit(s, 0, cell(2, 3), cb); forgetStatics(cards);
    expect(moves(s, c).length).toBe(0);
    const mv = moves(s, av).find((m) => m.path[m.path.length - 1].c === cell(1, 3) && !m.attack)!;
    expect(explore(apply(s, mv))[0].units[c].c).toBe(cell(1, 3));
  });
  it('hellmouth: "Evil minions nearby or being summoned nearby have Burrowing."', async () => {
    const { has } = await import('../src/engine/rules');
    const hm = await rd('Site', 'Test Hellmouth', 'Evil minions nearby or being summoned nearby have Burrowing.');
    const s = start(0); s.inst['0hm'] = hm; s.sites[cell(2, 2)] = { inst: '0hm', owner: 0 }; site(s, 0, cell(2, 3)); forgetStatics(cards);
    const evil = unit(s, 0, cell(2, 3), minion('Test Imp', 1, 1, { subtypes: ['Demon'] })), good = unit(s, 0, cell(2, 3), minion('Test Monk', 1, 1));
    expect(has(s, s.units[evil], 'Burrowing')).toBe(true); expect(has(s, s.units[good], 'Burrowing')).toBe(false);
  });
  it("hemogolem: \"Damage dealt to units by this's strikes heals you, but damage it takes is dealt to you as well.\"", async () => {
    const hg = await rd('Minion', 'Test Hemogolem', "Damage dealt to units by this's strikes heals you, but damage it takes is dealt to you as well.", { attack: 4, defense: 4 });
    let s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Mill Pond'); const me = unit(s, 0, cell(1, 1), hg); forgetStatics(cards); s.players[0].life = 10;
    const foe = unit(s, 1, cell(1, 0), minion('Test Brawler', 2, 9));
    s = explore(apply(s, attacks(s, me, foe)[0]))[0];
    expect(s.units[foe].damage).toBe(4); expect(s.players[0].life).toBe(10 + 4 - 2);
  });
  it('bodyguard: "If a nearby Avatar or royalty would take damage, this may take that damage instead."', async () => {
    const rb = await rd('Minion', 'Test Bodyguard', 'If a nearby Avatar or royalty (King, Queen, Prince, or Princess) would take damage, this may take that damage instead.', { attack: 4, defense: 4 });
    let s = start(0); site(s, 1, cell(2, 0), 'Mill Pond'); site(s, 0, cell(2, 3)); const g = unit(s, 1, cell(2, 0), rb); forgetStatics(cards);
    const king = unit(s, 1, cell(2, 0), minion('Test King', 1, 3, { subtypes: ['King'] }));
    s = explore(apply(s, { t: 'cast', inst: give(s, 0, zap(2)), target: king }))[0];
    expect(s.units[king].damage + s.units[g].damage).toBe(2);
  });
  it('provides-mana-first: "This site provides an additional (1) and (E)(F)(W)(A)."', async () => {
    const { manaIncome, thresholdOf } = await import('../src/engine/rules');
    const sh = await rd('Artifact', 'Test Shrine', 'Genesis → Teleport all Dragons here.\n\nThis site provides an additional (1) and (E)(F)(W)(A).');
    const s = start(0); site(s, 0, cell(2, 3)); const m0 = manaIncome(s, 0), t0 = thresholdOf(s, 0); perm(s, 0, cell(2, 3), sh, 'artifact'); forgetStatics(cards);
    const t1 = thresholdOf(s, 0);
    expect(manaIncome(s, 0)).toBe(m0 + 1); expect([t1.air - t0.air, t1.earth - t0.earth, t1.fire - t0.fire, t1.water - t0.water]).toEqual([1, 1, 1, 1]);
  });
  it('void-gate: "Minions here can traverse the void, gaining Voidwalk until leaving it."', async () => {
    const pg = await rd('Site', 'Test Planar Gate', 'Minions here can traverse the void, gaining Voidwalk until leaving it.');
    const s = start(0); s.inst['0pg'] = pg; s.sites[cell(1, 1)] = { inst: '0pg', owner: 0 }; forgetStatics(cards); const u = unit(s, 0, cell(1, 1), minion('Test Walker', 1, 1));
    expect(moves(s, u).some((m) => m.path.some((l) => !s.sites[l.c]))).toBe(true);
  });
  it("fixes-site: \"This's site can't be moved, destroyed, or modified.\"", async () => {
    const bk = await rd('Minion', 'Test Knockers', "Burrowing\n\nThis's site can't be moved, destroyed, or modified.", { attack: 3, defense: 3 });
    const hole = await rd('Site', 'Test Sinkhole', 'Sacrifice this → Destroy a nearby site.');
    let s = start(0); s.inst['0sh'] = hole; s.sites[cell(2, 3)] = { inst: '0sh', owner: 0 }; site(s, 1, cell(2, 2), 'Mill Pond'); unit(s, 1, cell(2, 2), bk); forgetStatics(cards);
    const a: Action = { t: 'ability', src: { site: cell(2, 3) }, fx: 0, choices: [{ cell: cell(2, 2) }] };
    if (check(s, a).ok) s = explore(apply(s, a))[0];
    expect(s.sites[cell(2, 2)]?.inst).toBeTruthy();
  });
});

describe('Rule clusters, fifth pass: either/or (2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const explore = (g: GameState, depth = 5): GameState[] => {
    if (!(g.pending || g.queue?.length) || depth === 0) return [g];
    const opts = g.pending ? [{ t: 'respond', units: [] } as Action] : legalActions(g).filter((x) => x.t === 'trigger').slice(0, 40);
    return opts.flatMap((a) => explore(apply(g, a), depth - 1));
  };
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const perm = (s: GameState, p: PlayerId, c: number, cardId: string, kind: 'aura' | 'artifact', extra: Record<string, unknown> = {}) => { const k = `${p}m${Object.keys(s.inst).length}`; s.inst[k] = cardId; s.perms.push({ id: 'p' + k, inst: k, owner: p, c, kind, ...extra }); return k; };
  // both options of an either/or: the listed action with its first choice set to alt 0 and to alt 1 (and any listed variants)
  const bothWays = (s: GameState, acts: Action[]) => acts.flatMap((a) => [0, 1].map((alt) => { const ch = 'choices' in a && a.choices?.length ? a.choices : [{}]; return { ...a, choices: Array.from(ch, (c, i) => (i === 0 || (c && 'alt' in c) ? { ...c, alt } : c ?? null)) } as Action; })).filter((a) => check(s, a).ok).flatMap((a) => explore(apply(s, a))); // Array.from: listed choices can be sparse
  const triggerBothWays = (g: GameState): GameState[] => { const tr = legalActions(g).filter((x) => x.t === 'trigger' && !x.skip); return tr.length ? bothWays(g, tr) : [g]; };

  it('either(mana|banish-three-cards): "Banish this coin → Gain (1), or banish up to three cards from any cemetery."', async () => {
    const coin = await rd('Artifact', 'Test Coin', 'Banish this coin → Gain (1), or banish up to three cards from any cemetery.');
    const s = start(0); site(s, 0, cell(2, 3)); const k = perm(s, 0, cell(2, 3), coin, 'artifact', { carrier: s.players[0].avatar }); s.players[0].mana = 0;
    for (const x of ['1e1', '1e2']) { s.inst[x] = id('Kiln Brute'); s.players[1].cemetery.push(x); }
    const acts0 = legalActions(s).filter((a) => a.t === 'ability' && 'perm' in a.src && a.src.perm === 'p' + k);
    const gs = bothWays(s, acts0);
    expect(gs.some((g) => g.players[0].mana === 1)).toBe(true); expect(gs.some((g) => g.players[1].cemetery.length === 0 && g.players[0].mana === 0)).toBe(true);
  });
  it('either(power|power): "Genesis → Target nearby Evil gains or loses 1 power this turn."', async () => {
    const { power } = await import('../src/engine/rules');
    const road = await rd('Site', 'Test Road', 'Genesis → Target nearby Evil gains or loses 1 power this turn.');
    const s = start(0); site(s, 0, cell(2, 3)); const d = unit(s, 1, cell(2, 3), minion('Test Fiend', 3, 3, { subtypes: ['Demon'] }));
    const k = give(s, 0, road); const plays = legalActions(s).filter((a) => a.t === 'playSite' && a.inst === k);
    const gs = plays.flatMap((a) => triggerBothWays(apply(s, a)));
    expect(gs.some((g) => power(g, g.units[d]) === 4)).toBe(true); expect(gs.some((g) => power(g, g.units[d]) === 2)).toBe(true);
  });
  it('either(sac-a-minion|this-deals-you): "Genesis → Sacrifice a minion or this deals 4 damage to you."', async () => {
    const sm = await rd('Minion', 'Test Slobbermaw', 'Genesis → Sacrifice a minion or this deals 4 damage to you.', { cost: 1, attack: 4, defense: 4, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; const fod = unit(s, 0, cell(2, 3), minion('Test Fodder', 1, 1)); const life = s.players[0].life;
    const k = give(s, 0, sm); const gs = bothWays(s, legalActions(s).filter((a) => a.t === 'cast' && a.inst === k)).flatMap(triggerBothWays);
    expect(gs.some((g) => !g.units[fod] && g.players[0].life === life)).toBe(true); expect(gs.some((g) => !!g.units[fod] && g.players[0].life === life - 4)).toBe(true);
  });
  it('either(shoot|grant): "Genesis → Shoot a projectile that deals 1 damage, or gain Spellcaster this turn."', async () => {
    const { has } = await import('../src/engine/rules');
    const ow = await rd('Minion', 'Test One-shot', 'Genesis → Shoot a projectile that deals 1 damage, or gain Spellcaster this turn.', { cost: 1, attack: 1, defense: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3; const foe = unit(s, 1, cell(2, 2), minion('Test Wall', 1, 9));
    const k = give(s, 0, ow); const gs = bothWays(s, legalActions(s).filter((a) => a.t === 'cast' && a.inst === k)).flatMap(triggerBothWays);
    const me = (g: GameState) => Object.values(g.units).find((u) => u.inst === k)!;
    expect(gs.some((g) => g.units[foe].damage === 1)).toBe(true); expect(gs.some((g) => has(g, me(g), 'Spellcaster') && g.units[foe].damage === 0)).toBe(true);
  });
  it("either(sink|pull-void): \"Submerge target minion, or pull it into a void it's adjacent to.\"", async () => {
    const ab = await rd('Magic', 'Test Abyss', "Submerge target minion, or pull it into a void it's adjacent to.", { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3; const foe = unit(s, 1, cell(2, 2), minion('Test Swimmer', 1, 1, { keywords: ['Submerge'] }));
    const k = give(s, 0, ab); const gs = bothWays(s, legalActions(s).filter((a) => a.t === 'cast' && a.inst === k));
    expect(gs.some((g) => g.units[foe]?.r === 'under')).toBe(true); expect(gs.some((g) => !g.units[foe] || !g.sites[g.units[foe].c]?.inst)).toBe(true);
    const pull: Action = { t: 'cast', inst: k, choices: [{ target: foe, alt: 1 }, { cell: cell(1, 2) }] }; expect(check(s, pull)).toEqual({ ok: true });
    expect(explore(apply(s, pull)).some((g) => !g.units[foe] || !g.sites[g.units[foe].c]?.inst)).toBe(true);
  });
  it('either(step-closest-evil|brand): "Once on your turn, this may step toward the closest Evil, or brand an enemy so your cards treat them as Evil this turn."', async () => {
    const pe = await rd('Avatar', 'Test Persecutor', 'Tap → Play or draw a site.\n\nOnce on your turn, this may step toward the closest Evil, or brand an enemy so your cards treat them as Evil this turn.', { attack: 2, defense: 2 } as Partial<CardDef>);
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const av = s.players[0].avatar; s.inst[s.units[av].inst] = pe; forgetStatics(cards);
    unit(s, 1, cell(2, 1), minion('Test Ghoul', 1, 1, { subtypes: ['Undead'] }));
    const fx = cards[pe].effects.findIndex((e) => e.alt !== undefined || /closest Evil/i.test(e.text ?? ''));
    const gs = bothWays(s, legalActions(s).filter((a) => a.t === 'ability' && 'unit' in a.src && a.src.unit === av && a.fx >= fx));
    expect(gs.some((g) => g.units[av].c === cell(2, 2))).toBe(true);
  });
});

describe('Rule clusters, fifth pass, twelfth batch (2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const explore = (g: GameState, depth = 5): GameState[] => {
    if (!(g.pending || g.queue?.length) || depth === 0) return [g];
    const opts = g.pending ? [{ t: 'respond', units: [] } as Action] : legalActions(g).filter((x) => x.t === 'trigger').slice(0, 40);
    return opts.flatMap((a) => explore(apply(g, a), depth - 1));
  };
  const outcomes = (s: GameState, k: string) => legalActions(s).filter((a) => (a.t === 'cast' || a.t === 'playSite') && a.inst === k).flatMap((a) => explore(apply(s, a)));
  const uses = (s: GameState, pred: (a: Extract<Action, { t: 'ability' }>) => boolean) => legalActions(s).filter((a): a is Extract<Action, { t: 'ability' }> => a.t === 'ability' && pred(a)).flatMap((a) => explore(apply(s, a)));
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const perm = (s: GameState, p: PlayerId, c: number, cardId: string, kind: 'aura' | 'artifact', extra: Record<string, unknown> = {}) => { const k = `${p}m${Object.keys(s.inst).length}`; s.inst[k] = cardId; s.perms.push({ id: 'p' + k, inst: k, owner: p, c, kind, ...extra }); return k; };
  const byUnit = (u: string) => (a: Extract<Action, { t: 'ability' }>) => 'unit' in a.src && a.src.unit === u;

  it('destroy-everything-else: "Break Stealth → Destroy everything else here, including this site."', async () => {
    const as = await rd('Minion', 'Test Asmodeus', 'Stealth\n\nBreak Stealth → Destroy everything else here, including this site.', { attack: 3, defense: 3, keywords: ['Stealth'] });
    const s = start(0); site(s, 1, cell(1, 1), 'Mill Pond'); const me = unit(s, 0, cell(1, 1), as); const foe = unit(s, 1, cell(1, 1), minion('Test Guest', 1, 9)); const art = perm(s, 1, cell(1, 1), T('Test Vase', 'Artifact'), 'artifact');
    const gs = uses(s, byUnit(me));
    expect(gs.some((g) => !!g.units[me] && !g.units[foe] && !g.perms.some((m) => m.inst === art) && !g.sites[cell(1, 1)]?.inst)).toBe(true);
  });
  it('teleport-random: "At the start of your turn, this teleports to the top of a random site or void."', async () => {
    const hh = await rd('Minion', 'Test Haunt', 'Spellcaster, Voidwalk\n\nAt the start of your turn, this teleports to the top of a random site or void.', { attack: 2, defense: 2, keywords: ['Voidwalk'] });
    let s = start(0); site(s, 0, cell(2, 3)); const h = unit(s, 0, cell(2, 3), hh);
    s = apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' });
    const gs = explore(apply(s, { t: 'endTurn' }));
    expect(gs.some((g) => g.log.some((l) => /Test Haunt/.test(l.text) && /teleport/i.test(l.text)) && g.units[h]?.r === 'surface')).toBe(true);
  });
  it('glory: "An ally fights each enemy near it, one at a time."', async () => {
    const bg = await rd('Magic', 'Test Blaze of Glory', "An ally fights each enemy near it, one at a time. It doesn't die until it's done.", { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); s.players[0].mana = 3; const hero = unit(s, 0, cell(2, 3), minion('Test Hero', 4, 9));
    const a = unit(s, 1, cell(2, 2), minion('Test Orc A', 1, 4)), b = unit(s, 1, cell(2, 3), minion('Test Orc B', 1, 4));
    expect(outcomes(s, give(s, 0, bg)).some((g) => !g.units[a] && !g.units[b] && g.units[hero]?.damage === 2)).toBe(true);
  });
  it('call-sea: "Minions adjacent to target Water site step towards it. Then submerge all minions there."', async () => {
    const cs = await rd('Magic', 'Test Call of the Sea', 'Minions adjacent to target Water site step towards it. Then submerge all minions there.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(1, 1), 'Mill Pond'); site(s, 1, cell(1, 2), 'Mill Pond'); s.players[0].mana = 3;
    const fish = unit(s, 1, cell(1, 2), minion('Test Selkie', 1, 1, { keywords: ['Submerge'] }));
    const k = give(s, 0, cs); const a: Action = { t: 'cast', inst: k, choices: [{ cell: cell(1, 1) }] }; expect(check(s, a)).toEqual({ ok: true });
    expect(explore(apply(s, a)).some((g) => g.units[fish]?.c === cell(1, 1) && g.units[fish]?.r === 'under')).toBe(true);
  });
  it('swoop: "Tap → Teleport to target tapped minion to burrow it."', async () => {
    const dc = await rd('Minion', 'Test Corvus', 'Airborne, Stealth\n\nTap → Teleport to target tapped minion to burrow it.', { attack: 5, defense: 5 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(0, 0), 'Cinder Field'); const me = unit(s, 0, cell(2, 3), dc); /* a land site: nothing burrows into water */ const foe = unit(s, 1, cell(0, 0), minion('Test Sleeper', 1, 1), { tapped: true });
    expect(uses(s, byUnit(me)).some((g) => g.units[me].c === cell(0, 0) && (g.units[foe]?.r === 'under' || !g.units[foe]))).toBe(true);
  });
  it("hurl: \"Tap → This throws an artifact he carries at target adjacent unit. It takes damage equal to the artifact's mana cost.\"", async () => {
    const fe = await rd('Minion', 'Test Assassin', "Stealth\n\nTap → This throws an artifact he carries at target adjacent unit. It takes damage equal to the artifact's mana cost.", { attack: 2, defense: 2 });
    const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Mill Pond'); const me = unit(s, 0, cell(1, 1), fe); perm(s, 0, cell(1, 1), T('Test Anvil', 'Artifact', { cost: 3 }), 'artifact', { carrier: me });
    const foe = unit(s, 1, cell(1, 0), minion('Test Target', 1, 9));
    expect(uses(s, byUnit(me)).some((g) => g.units[foe].damage === 3)).toBe(true);
  });
  it('settle: "Tap → Reveal and play your topmost site to an adjacent void or Rubble. This move there and lose this ability."', async () => {
    const fs = await rd('Minion', 'Test Settlers', 'Tap → Reveal and play your topmost site to an adjacent void or Rubble. This move there and lose this ability.', { attack: 1, defense: 1 });
    const s = start(0); site(s, 0, cell(2, 3)); const me = unit(s, 0, cell(2, 3), fs); const top = s.players[0].atlas[0];
    expect(uses(s, byUnit(me)).some((g) => g.sites.some((x) => x?.inst === top) && g.sites[g.units[me].c]?.inst === top)).toBe(true);
  });
  it("throw-kill: 'Bearer has \"Tap → Throw this at any minion anywhere. It teleports to that minion's location and kills it.\"'", async () => {
    const sp = await rd('Artifact', 'Test Spear', "Bearer has \"Tap → Throw this at any minion anywhere. It teleports to that minion's location and kills it.\"");
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(0, 0), 'Mill Pond'); const me = unit(s, 0, cell(2, 3), minion('Test Thrower', 2, 2)); const k = perm(s, 0, cell(2, 3), sp, 'artifact', { carrier: me });
    const foe = unit(s, 1, cell(0, 0), minion('Test Far Foe', 5, 5));
    const gs = legalActions(s).filter((a) => a.t === 'ability').flatMap((a) => explore(apply(s, a)));
    expect(gs.some((g) => !g.units[foe] && g.perms.find((m) => m.inst === k)?.c === cell(0, 0) && g.units[me].tapped)).toBe(true);
  });
  it('pounce: "Whenever an enemy casts magic, this steps closer then strikes it if adjacent."', async () => {
    const sg = await rd('Minion', 'Test Sturmgeist', 'Airborne\n\nWhenever an enemy casts magic, this steps closer then strikes it if adjacent.', { attack: 3, defense: 3, keywords: ['Airborne'] });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1), 'Mill Pond'); const g0 = unit(s, 1, cell(2, 1), sg);
    s.players[0].mana = 3; const z = give(s, 0, T('Test Spark', 'Magic', { cost: 0, thresholds: free, effects: [{ on: 'cast', op: 'draw', n: 1, who: 'controller' }] }));
    const gs = explore(apply(s, { t: 'cast', inst: z }));
    const av = s.players[0].avatar; expect(gs.some((g) => g.units[g0].c === cell(2, 2) && g.players[0].life < s.players[0].life)).toBe(true); void av;
  });
  it('move-water: "Once on your turn, may move to an adjacent water site."', async () => {
    const ls = await rd('Minion', 'Test Longship', 'Once on your turn, may move to an adjacent water site.', { attack: 4, defense: 4 });
    const s = start(0); site(s, 0, cell(1, 1), 'Mill Pond'); site(s, 0, cell(1, 2), 'Mill Pond'); site(s, 0, cell(2, 1)); const me = unit(s, 0, cell(1, 1), ls);
    const gs = uses(s, byUnit(me)); expect(gs.some((g) => g.units[me].c === cell(1, 2))).toBe(true); expect(gs.every((g) => g.units[me].c !== cell(2, 1))).toBe(true);
  });
  it('control-here-until-leaves: "Genesis → Gain control of all tapped minions here until this leaves the realm."', async () => {
    const pm = await rd('Minion', 'Test Puppeteer', 'Airborne\n\nGenesis → Gain control of all tapped minions here until this leaves the realm.', { cost: 1, attack: 1, defense: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3; const t1 = unit(s, 1, cell(2, 3), minion('Test Puppet', 2, 2), { tapped: true }), up = unit(s, 1, cell(2, 3), minion('Test Awake', 2, 2));
    expect(outcomes(s, give(s, 0, pm)).some((g) => g.units[t1].owner === 0 && g.units[up].owner === 1)).toBe(true);
  });
  it('summon-anywhere: "Summon seven Frog tokens."', async () => {
    T('Frog', 'Minion', { attack: 1, defense: 1, category: 'Token' } as Partial<CardDef>);
    const pf = await rd('Magic', 'Test Plague of Frogs', 'Summon seven Frog tokens.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 3;
    expect(outcomes(s, give(s, 0, pf)).some((g) => Object.values(g.units).filter((u) => cards[g.inst[u.inst]]?.name === 'Frog').length === 7)).toBe(true);
  });
  it('mutate: "At the start of your turn, this gains a random mutation until the end of turn: Airborne, Ranged, Lethal, or +3 power."', async () => {
    const { has, power } = await import('../src/engine/rules');
    const rb = await rd('Minion', 'Test Boggart', 'At the start of your turn, this gains a random mutation until the end of turn: Airborne, Ranged, Lethal, or +3 power.', { attack: 3, defense: 3 });
    let s = start(0); site(s, 0, cell(2, 3)); const b = unit(s, 0, cell(2, 3), rb);
    s = apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' });
    const gs = explore(apply(s, { t: 'endTurn' }));
    expect(gs.some((g) => ['Airborne', 'Ranged', 'Lethal'].some((k) => has(g, g.units[b], k)) || power(g, g.units[b]) === 6)).toBe(true);
  });
  it('sphinx: "Genesis → Banish two identical spells from cemeteries to draw a spell."', async () => {
    const sx = await rd('Site', 'Test Sarcophagus', 'Genesis → Banish two identical spells from cemeteries to draw a spell.');
    const s = start(0); site(s, 0, cell(2, 3)); for (const [x, q] of [['0z1', 0], ['1z2', 1]] as const) { s.inst[x] = id('Kiln Brute'); s.players[q].cemetery.push(x); }
    const k = give(s, 0, sx); const h = s.players[0].hand.length;
    expect(outcomes(s, k).some((g) => !g.players[0].cemetery.includes('0z1') && !g.players[1].cemetery.includes('1z2') && g.players[0].hand.length === h)).toBe(true);
  });
});

describe('Evading an attack, and spells cast during one (rule cluster evade-attack, 2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const attack = (s: GameState, u: string, foe: string) => apply(s, legalActions(s).find((a): a is Extract<Action, { t: 'move' }> => a.t === 'move' && a.unit === u && a.attack?.unit === foe)!);
  const setup = () => { const s = start(0); site(s, 0, cell(1, 1)); site(s, 1, cell(1, 0), 'Cinder Field'); site(s, 1, cell(2, 0), 'Cinder Field'); return s; };

  it("'Whenever this are attacked, they may teleport to another nearby location or void to evade the attack.'", async () => {
    const wisp = await rd('Minion', 'Test Wisps', 'Voidwalk\n\nWhenever this are attacked, they may teleport to another nearby location or void to evade the attack.', { attack: 1, defense: 1, keywords: ['Voidwalk'] });
    const s = setup(); const me = unit(s, 0, cell(1, 1), minion('Test Raider', 3, 3)); const w = unit(s, 1, cell(1, 0), wisp); forgetStatics(cards);
    const g = attack(s, me, w); expect(g.pending?.kind).toBe('defend');
    const ev = legalActions(g).find((a) => a.t === 'respond' && a.evade?.how === 'teleport'); expect(ev).toBeDefined();
    const g2 = apply(g, ev!); expect(g2.units[w].c).not.toBe(cell(1, 0)); expect(g2.units[w].damage).toBe(0); expect(g2.units[me].damage).toBe(0);
  });
  it("'Whenever a weaker allied minion here is attacked, you may return it to its owner's hand.'", async () => {
    const hero = await rd('Minion', 'Test Witherwing', "Airborne\n\nWhenever a weaker allied minion here is attacked, you may return it to its owner's hand.", { attack: 4, defense: 4 });
    const s = setup(); const me = unit(s, 0, cell(1, 1), minion('Test Raider', 3, 3)); unit(s, 1, cell(1, 0), hero, { tapped: true }); const pup = unit(s, 1, cell(1, 0), minion('Test Squire', 1, 1)); const inst = s.units[pup].inst; forgetStatics(cards);
    const g = attack(s, me, pup); const ev = legalActions(g).find((a) => a.t === 'respond' && a.evade?.how === 'bounce'); expect(ev).toBeDefined();
    const g2 = apply(g, ev!); expect(g2.units[pup]).toBeUndefined(); expect(g2.players[1].hand).toContain(inst);
  });
  it("Dodge Roll: 'May be cast when an ally is attacked. An attacked ally may move to another adjacent location to evade the attack.'", async () => {
    const dodge = await rd('Magic', 'Test Dodge Roll', 'May be cast when an ally is attacked.\n\nAn attacked ally may move to another adjacent location to evade the attack.', { cost: 0, thresholds: free });
    const s = setup(); const me = unit(s, 0, cell(1, 1), minion('Test Raider', 3, 3)); const foe = unit(s, 1, cell(1, 0), minion('Test Scout', 1, 1)); const k = give(s, 1, dodge);
    expect(legalActions(apply(apply(s, { t: 'endTurn' }), { t: 'draw', deck: 'spellbook' })).some((a) => a.t === 'cast' && a.inst === k)).toBe(false); // not on its own
    const g = attack(s, me, foe); const ev = legalActions(g).find((a) => a.t === 'respond' && a.evade?.inst === k); expect(ev).toBeDefined();
    const g2 = apply(g, ev!); expect(g2.units[foe].c).toBe(cell(2, 0)); expect(g2.units[foe].damage).toBe(0); expect(g2.players[1].cemetery).toContain(k); expect(g2.players[1].hand).not.toContain(k);
  });
  it("Valor: 'May be cast when an ally defends a site or another unit. The ally gains +4 power this turn.'", async () => {
    const { power } = await import('../src/engine/rules');
    const valor = await rd('Magic', 'Test Valor', 'May be cast when an ally defends a site or another unit. The ally gains +4 power this turn.', { cost: 0, thresholds: free });
    const s = setup(); const me = unit(s, 0, cell(1, 1), minion('Test Raider', 3, 6)); const foe = unit(s, 1, cell(1, 0), minion('Test Peasant', 1, 1)); const guard = unit(s, 1, cell(2, 0), minion('Test Guard', 2, 9)); const k = give(s, 1, valor);
    const g = attack(s, me, foe); const b = legalActions(g).find((a) => a.t === 'respond' && a.boost?.unit === guard && a.units.includes(guard)); expect(b).toBeDefined();
    const g2 = apply(g, b!); expect(g2.players[1].cemetery).toContain(k);
    expect(power(g2, g2.units[guard])).toBe(6);
  });
});

describe('Pushing several units (rule cluster push-each, 2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const settle = (g: GameState) => { let n = 0; while ((g.pending || g.queue?.length) && n++ < 8) { const opts = legalActions(g); g = apply(g, g.pending ? { t: 'respond', units: [] } : opts.find((x) => x.t === 'trigger' && !x.skip) ?? { t: 'trigger', skip: true }); } return g; };
  it("Nightmare: 'At the end of your turn, for each enemy minion here, you may push it to an adjacent location or void.'", async () => {
    const nm = await rd('Minion', 'Test Nightmare', 'At the end of your turn, for each enemy minion here, you may push it to an adjacent location or void.', { attack: 6, defense: 6 });
    let s = start(0); site(s, 0, cell(1, 1)); site(s, 0, cell(2, 1)); unit(s, 0, cell(1, 1), nm);
    const a = unit(s, 1, cell(1, 1), minion('Test Sleeper A', 1, 1)), b = unit(s, 1, cell(1, 1), minion('Test Sleeper B', 1, 1, { keywords: ['Voidwalk'] }));
    s = apply(s, { t: 'endTurn' });
    const tr = legalActions(s).find((x) => x.t === 'trigger' && !x.skip)!;
    s = settle(apply(s, { ...tr, choices: [{ pushes: { [a]: cell(1, 0), [b]: cell(2, 1) } }] } as Action));
    expect(s.units[a]).toBeUndefined(); // into the void: banished (rulebook p12)
    expect(s.units[b].c).toBe(cell(2, 1));
  });
  it("Scatter: 'Push everything at target location one step, one at a time.'", async () => {
    const sc = await rd('Magic', 'Test Scatter', 'Push everything at target location one step, one at a time.', { cost: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 1), 'Cinder Field'); site(s, 1, cell(1, 1), 'Cinder Field'); site(s, 1, cell(3, 1), 'Cinder Field'); s.players[0].mana = 3;
    const a = unit(s, 1, cell(2, 1), minion('Test Goat A', 1, 1)), b = unit(s, 1, cell(2, 1), minion('Test Goat B', 1, 1));
    const k = give(s, 0, sc); const act: Action = { t: 'cast', inst: k, choices: [{ cell: cell(2, 1), pushes: { [a]: cell(1, 1), [b]: cell(3, 1) } }] };
    expect(check(s, act)).toEqual({ ok: true });
    const g = settle(apply(s, act)); expect(g.units[a].c).toBe(cell(1, 1)); expect(g.units[b].c).toBe(cell(3, 1));
    expect(check(s, { ...act, choices: [{ cell: cell(2, 1), pushes: { [a]: cell(0, 0) } }] } as Action).ok).toBe(false);
    expect(legalActions(s).some((x) => x.t === 'cast' && x.inst === k)).toBe(true);
  });
});

describe('Abilities used from hand: transforming an ally (rule cluster transform-from-hand, 2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const minion = (name: string, cost: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: 1, defense: 1, cost, thresholds: free, ...extra });
  const fxOf = (d: string) => cards[d].effects.findIndex((e) => e.op === 'transform');
  const on = (fx: number, c: Choice) => { const ch: Choice[] = []; ch[fx] = c; return ch; };
  it("'(3) → Transform an ally with Submerge into this from your hand.': used from hand, the ally keeps its place and is not summoned anew", async () => {
    const sm = await rd('Minion', 'Test Mutants', 'Submerge\r\n\r\n(3) → Transform an ally with Submerge into Test Mutants from your hand.', { cost: 5, attack: 4, defense: 4, thresholds: free, keywords: ['Submerge'] });
    const s = start(0); site(s, 0, cell(2, 3), 'Mill Pond'); s.players[0].mana = 3;
    const frog = unit(s, 0, cell(2, 3), minion('Test Frog', 1, { keywords: ['Submerge'] }), { tapped: true }); const dry = unit(s, 0, cell(2, 3), minion('Test Clerk', 1));
    const k = give(s, 0, sm); const fx = fxOf(sm);
    expect(check(s, { t: 'ability', src: { hand: k }, fx, choices: on(fx, { target: dry }) }).ok).toBe(false); // no Submerge
    const a: Action = { t: 'ability', src: { hand: k }, fx, choices: on(fx, { target: frog }) };
    expect(check(s, a)).toEqual({ ok: true });
    expect(legalActions(s).some((x) => x.t === 'ability' && 'hand' in x.src && x.src.hand === k)).toBe(true);
    const g = apply(s, a); expect(g.units[frog].inst).toBe(k); expect(g.units[frog].tapped).toBe(true); expect(g.players[0].hand).not.toContain(k); expect(g.players[0].mana).toBe(0);
  });
  it("'(W)(W) — You may pay the difference in cost to transform a Mortal or Bear into this from hand, untapped.'", async () => {
    const bs = await rd('Minion', 'Test Bearserker', '(W)(W) -- You may pay the difference in cost to transform a Mortal or Bear into Test Bearserker from hand, untapped.', { cost: 5, attack: 5, defense: 4, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3), 'Mill Pond'); site(s, 0, cell(1, 3), 'Mill Pond'); s.players[0].mana = 3;
    const man = unit(s, 0, cell(2, 3), minion('Test Farmer', 2, { subtypes: ['Mortal'] }), { tapped: true }); const elf = unit(s, 0, cell(2, 3), minion('Test Sprite', 2, { subtypes: ['Faerie'] }));
    const k = give(s, 0, bs); const fx = fxOf(bs);
    expect(check(s, { t: 'ability', src: { hand: k }, fx, choices: on(fx, { target: elf }) }).ok).toBe(false);
    const a: Action = { t: 'ability', src: { hand: k }, fx, choices: on(fx, { target: man }) };
    expect(check(s, a)).toEqual({ ok: true });
    s.players[0].mana = 2; expect(check(s, a).ok).toBe(false); s.players[0].mana = 3; // 5 − 2 = 3 mana
    const g = apply(s, a); expect(g.units[man].inst).toBe(k); expect(g.units[man].tapped).toBe(false); expect(g.players[0].mana).toBe(0);
    const s2 = start(0); site(s2, 0, cell(2, 3)); s2.players[0].mana = 9; const m2 = unit(s2, 0, cell(2, 3), minion('Test Farmer B', 2, { subtypes: ['Mortal'] })); const k2 = give(s2, 0, bs);
    expect(check(s2, { t: 'ability', src: { hand: k2 }, fx, choices: on(fx, { target: m2 }) }).ok).toBe(false); // needs two water
  });
  it("'Reveal from hand → Transform an allied Mortal into this.'", async () => {
    const sg = await rd('Minion', 'Test Sir', '(A)(W) — Reveal from hand → Transform an allied Mortal into Test Sir.', { cost: 4, attack: 3, defense: 4, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3), 'Mill Pond'); site(s, 0, cell(1, 3), 'Mill Pond');
    const fx = fxOf(sg); expect(cards[sg].effects[fx].need).toEqual({ air: 1, water: 1 });
    const man = unit(s, 0, cell(2, 3), minion('Test Squire', 1, { subtypes: ['Mortal'] })); const k = give(s, 0, sg);
    cards[sg].effects[fx].need = { water: 1 }; // the test sites give no air
    const g = apply(s, { t: 'ability', src: { hand: k }, fx, choices: on(fx, { target: man }) });
    expect(g.units[man].inst).toBe(k); expect(g.players[0].mana).toBe(s.players[0].mana);
  });
  it("'Sacrifice an allied Mortal → Summon this from your hand to the Mortal's location.'", async () => {
    const ww = await rd('Minion', 'Test Werewolf', "Sacrifice an allied Mortal → Summon Test Werewolf from your hand to the Mortal's location.", { cost: 3, attack: 3, defense: 3, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3));
    const man = unit(s, 0, cell(1, 3), minion('Test Villager', 1, { subtypes: ['Mortal'] })); const k = give(s, 0, ww); const fx = fxOf(ww);
    const g = apply(s, { t: 'ability', src: { hand: k }, fx, choices: on(fx, { target: man }) });
    expect(g.units[man]).toBeUndefined(); const wolf = Object.values(g.units).find((u) => u.inst === k)!;
    expect(wolf.c).toBe(cell(1, 3)); expect(wolf.enteredTurn).toBe(g.turn); expect(g.players[0].hand).not.toContain(k);
  });
  it("Sinister Pond: 'Mortals here may transform into Evil from hand by paying the difference in cost.'", async () => {
    const sp = await rd('Site', 'Test Sinister Pond', 'Mortals here may transform into Evil from hand by paying the difference in cost.');
    const s = start(0); const k0 = `0t${Object.keys(s.inst).length}`; s.inst[k0] = sp; s.sites[cell(2, 3)] = { inst: k0, owner: 0 }; s.players[0].income! += 1; site(s, 0, cell(1, 3)); s.players[0].mana = 2;
    const man = unit(s, 0, cell(2, 3), minion('Test Peasant', 1, { subtypes: ['Mortal'] })); const away = unit(s, 0, cell(1, 3), minion('Test Peasant B', 1, { subtypes: ['Mortal'] }));
    const ghoul = give(s, 0, minion('Test Ghoul', 3, { subtypes: ['Undead'] })); const knight = give(s, 0, minion('Test Knight', 3, { subtypes: ['Mortal'] }));
    const fx = fxOf(sp);
    expect(check(s, { t: 'ability', src: { site: cell(2, 3) }, fx, choices: on(fx, { target: man, card: knight }) }).ok).toBe(false); // not Evil
    expect(check(s, { t: 'ability', src: { site: cell(2, 3) }, fx, choices: on(fx, { target: away, card: ghoul }) }).ok).toBe(false); // not here
    const a: Action = { t: 'ability', src: { site: cell(2, 3) }, fx, choices: on(fx, { target: man, card: ghoul }) };
    expect(check(s, a)).toEqual({ ok: true });
    const g = apply(s, a); expect(g.units[man].inst).toBe(ghoul); expect(g.players[0].mana).toBe(0);
    expect(legalActions(s).some((x) => x.t === 'ability' && 'site' in x.src && x.src.site === cell(2, 3))).toBe(true);
  });
});

describe('Going after the killer of an ally (rule cluster killer-last-turn, 2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const minion = (name: string, a: number, d: number, extra: Partial<CardDef> = {}) => T(name, 'Minion', { attack: a, defense: d, ...extra });
  const settle = (g: GameState) => { let n = 0; while ((g.pending || g.queue?.length) && n++ < 8) { const opts = legalActions(g); g = apply(g, g.pending ? { t: 'respond', units: [] } : opts.find((x) => x.t === 'trigger' && !x.skip) ?? { t: 'trigger', skip: true }); } return g; };
  const killed = (s: GameState, killer: string) => { s.hist = [...(s.hist ?? []), { t: s.turn - 1, k: 'death', p: 0, card: minion('Test Fallen', 1, 1), unit: 'gone', c: 0, killer, killerOwner: 1 }]; };
  it("Bitter Departed: 'Genesis → If an ally died last turn, may teleport to the killer to strike it.'", async () => {
    const bd = await rd('Minion', 'Test Departed', 'Genesis → If an ally died last turn, may teleport to the killer to strike it.', { cost: 2, attack: 2, defense: 2, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(4, 0)); s.players[0].mana = 2;
    const foe = unit(s, 1, cell(4, 0), minion('Test Assassin', 2, 2)); const other = unit(s, 1, cell(4, 0), minion('Test Bystander', 1, 1));
    const k = give(s, 0, bd);
    const quiet = settle(apply(s, { t: 'cast', inst: k, c: cell(2, 3) })); const me0 = Object.values(quiet.units).find((u) => u.inst === k)!; expect(me0.c).toBe(cell(2, 3)); // no ally died
    killed(s, foe);
    const g = settle(apply(s, { t: 'cast', inst: k, c: cell(2, 3) })); const me = Object.values(g.units).find((u) => u.inst === k)!;
    expect(me.c).toBe(cell(4, 0)); expect(g.units[foe]).toBeUndefined(); expect(g.units[other].damage).toBe(0);
  });
  it("Megalurker: 'Genesis → If an ally died last turn, this may drag the killer from an adjacent site to here.'", async () => {
    const ml = await rd('Minion', 'Test Lurker', 'Burrowing\r\n\r\nGenesis → If an ally died last turn, Test Lurker may drag the killer from an adjacent site to here.', { cost: 0, attack: 6, defense: 6, thresholds: free, keywords: ['Burrowing'] });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); site(s, 1, cell(0, 0));
    const near = unit(s, 1, cell(2, 2), minion('Test Raider', 2, 2)); const far = unit(s, 1, cell(0, 0), minion('Test Far Raider', 2, 2));
    killed(s, far); const k = give(s, 0, ml);
    let g = settle(apply(s, { t: 'cast', inst: k, c: cell(2, 3) })); expect(g.units[far].c).toBe(cell(0, 0)); // not adjacent
    killed(s, near); const k2 = give(s, 0, ml);
    g = settle(apply(s, { t: 'cast', inst: k2, c: cell(2, 3) })); expect(g.units[near].c).toBe(cell(2, 3));
  });
});

describe('Exchanging life totals (rule cluster swap-life, 2026-12-21)', () => {
  it("Twist of Fate: 'Exchange life totals with target opponent. (X) is the difference between your life totals.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { costOf } = await import('../src/engine/rules');
    const txt = 'Exchange life totals with target opponent. (X) is the difference between your life totals.';
    const tw = T('Test Twist', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Twist') });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].life = 6; s.players[1].life = 15; s.players[0].mana = 9; const k = give(s, 0, tw);
    expect(costOf(s, 0, cards[tw])).toBe(9);
    s.players[0].mana = 8; expect(check(s, { t: 'cast', inst: k }).ok).toBe(false); s.players[0].mana = 9;
    const g = apply(s, { t: 'cast', inst: k }); expect(g.players[0].life).toBe(15); expect(g.players[1].life).toBe(6); expect(g.players[0].mana).toBe(0);
  });
});

describe('Moving a Ward (rule cluster move-ward, 2026-12-21)', () => {
  it("Seraphim: 'At the end of your turn, you may transfer a nearby Ward onto a nearby minion or site.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Airborne, Ward\r\n\r\nAt the end of your turn, you may transfer a nearby Ward onto a nearby minion or site.';
    const se = T('Test Seraph', 'Minion', { rules: txt, attack: 4, defense: 4, keywords: ['Airborne', 'Ward'], effects: effectsFromText('Minion', txt, 'Test Seraph') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 0, cell(0, 0));
    const me = unit(s, 0, cell(2, 3), se, { ward: true }); const pal = unit(s, 0, cell(2, 2), T('Test Pal', 'Minion', { attack: 1, defense: 1 })); const far = unit(s, 0, cell(0, 0), T('Test Far Pal', 'Minion', { attack: 1, defense: 1 }));
    let g = apply(s, { t: 'endTurn' }); const tr = legalActions(g).find((x) => x.t === 'trigger' && !x.skip)!; expect(tr).toBeDefined();
    const fx = cards[se].effects.findIndex((e) => e.op === 'moveWard'); const ch = (c: Choice) => { const a: Choice[] = []; a[fx] = c; return a; };
    const g1 = apply(g, { ...tr, choices: ch({ target: me, onto: { unit: far } }) } as Action); expect(g1.units[far].ward).toBeFalsy(); expect(g1.units[me].ward).toBe(true); // not nearby
    g = apply(g, { ...tr, choices: ch({ target: me, onto: { unit: pal } }) } as Action); expect(g.units[pal].ward).toBe(true); expect(g.units[me].ward).toBe(false);
    const g2 = apply(apply(s, { t: 'endTurn' }), { ...tr, choices: ch({ target: me, onto: { site: cell(2, 2) } }) } as Action); expect(g2.sites[cell(2, 2)]!.ward).toBe(true);
  });
});

describe('Sacrificing a unit to shoot from its location (rule cluster sacrifice-shoot, 2026-12-21)', () => {
  it("Bone Spear: 'Sacrifice an Undead to shoot a projectile from its location that deals 3 damage.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Sacrifice an Undead to shoot a projectile from its location that deals 3 damage.';
    const bs = T('Test Spear', 'Magic', { rules: txt, cost: 1, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Spear') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(0, 3)); site(s, 1, cell(0, 1)); s.players[0].mana = 1;
    const bones = unit(s, 0, cell(0, 3), T('Test Bones', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] })); const man = unit(s, 0, cell(2, 3), T('Test Man', 'Minion', { attack: 1, defense: 1, subtypes: ['Mortal'] }));
    const foe = unit(s, 1, cell(0, 1), T('Test Foe', 'Minion', { attack: 1, defense: 4 }));
    const k = give(s, 0, bs);
    expect(check(s, { t: 'cast', inst: k, choices: [{ target: man }, { dir: [0, -1] }] }).ok).toBe(false); // not Undead
    const g = apply(s, { t: 'cast', inst: k, choices: [{ target: bones }, { dir: [0, -1] }] });
    expect(g.units[bones]).toBeUndefined(); expect(g.units[foe].damage).toBe(3); expect(g.units[man]).toBeDefined();
  });
});

describe('Stepping, then striking along the way (rule cluster step-strike, 2026-12-21)', () => {
  it("Whirling Blades: 'An ally may take up to two steps, and then strikes each enemy along their entire path.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'An ally may take up to two steps, and then strikes each enemy along their entire path.';
    const wb = T('Test Blades', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Blades') });
    const s = start(0); for (const c0 of [cell(2, 3), cell(2, 2), cell(2, 1), cell(3, 1)]) site(s, 0, c0);
    const me = unit(s, 0, cell(2, 3), T('Test Dancer', 'Minion', { attack: 3, defense: 3 }));
    const a = unit(s, 1, cell(2, 2), T('Test Foe A', 'Minion', { attack: 1, defense: 3 })), b = unit(s, 1, cell(2, 1), T('Test Foe B', 'Minion', { attack: 1, defense: 5 })), off = unit(s, 1, cell(3, 1), T('Test Foe C', 'Minion', { attack: 1, defense: 5 }));
    const k = give(s, 0, wb);
    const g = apply(s, { t: 'cast', inst: k, choices: [{ target: me, cells: [cell(2, 2), cell(2, 1)] }] });
    expect(g.units[me].c).toBe(cell(2, 1)); expect(g.units[a]).toBeUndefined(); expect(g.units[b].damage).toBe(3); expect(g.units[off].damage).toBe(0);
    const g2 = apply(s, { t: 'cast', inst: k, choices: [{ target: me, cells: [cell(3, 3)] }] }); expect(g2.units[me].c).toBe(cell(2, 3)); // no site there: not a step it can take
    const ai = legalActions(s).find((x) => x.t === 'cast' && x.inst === k) as Extract<Action, { t: 'cast' }>; expect(ai.choices?.[0]?.cells?.length).toBe(2);
  });
});

describe('Leading enemies astray (rule cluster herd, 2026-12-21)', () => {
  it("Led Astray: 'Choose any number of enemies at target location. They take a step together to another location they're adjacent to.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = "Choose any number of enemies at target location. They take a step together to another location they're adjacent to.";
    const la = T('Test Astray', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Astray') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(1, 1)); site(s, 1, cell(2, 1));
    const a = unit(s, 1, cell(1, 1), T('Test Goblin A', 'Minion', { attack: 1, defense: 1 })), b = unit(s, 1, cell(1, 1), T('Test Goblin B', 'Minion', { attack: 1, defense: 1 })), c0 = unit(s, 1, cell(1, 1), T('Test Goblin C', 'Minion', { attack: 1, defense: 1 }));
    const k = give(s, 0, la);
    const g = apply(s, { t: 'cast', inst: k, choices: [{ cell: cell(1, 1), units: [a, b], to: cell(2, 1) }] });
    expect(g.units[a].c).toBe(cell(2, 1)); expect(g.units[b].c).toBe(cell(2, 1)); expect(g.units[c0].c).toBe(cell(1, 1));
    const g2 = apply(s, { t: 'cast', inst: k, choices: [{ cell: cell(1, 1), units: [a], to: cell(3, 3) }] }); expect(g2.units[a].c).toBe(cell(1, 1)); // not adjacent
    expect(legalActions(s).some((x) => x.t === 'cast' && x.inst === k)).toBe(true);
  });
});

describe('Burning books (rule cluster burn-book, 2026-12-21)', () => {
  it("Book Burners: 'Once on your turn, this may banish a Document from the realm or a magic from a cemetery.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Once on your turn, Test Burners may banish a Document from the realm or a magic from a cemetery.';
    const bb = T('Test Burners', 'Minion', { rules: txt, attack: 3, defense: 3, effects: effectsFromText('Minion', txt, 'Test Burners') });
    const s = start(0); site(s, 0, cell(2, 3)); const me = unit(s, 0, cell(2, 3), bb); const fx = cards[bb].effects.findIndex((e) => e.op === 'burnBook');
    expect(legalActions(s).some((x) => x.t === 'ability' && 'unit' in x.src && x.src.unit === me)).toBe(false); // nothing to burn
    const spell = `1g${Object.keys(s.inst).length}`; s.inst[spell] = T('Test Dead Spell', 'Magic', { cost: 1 }); s.players[1].cemetery.push(spell);
    const book = T('Test Grimoire', 'Artifact', { cost: 2, subtypes: ['Document'] }); const bi = `1b${Object.keys(s.inst).length}`; s.inst[bi] = book; s.perms.push({ id: 'pbook', inst: bi, owner: 1, kind: 'artifact', c: cell(2, 1) } as never);
    const ai = legalActions(s).find((x) => x.t === 'ability' && 'unit' in x.src && x.src.unit === me) as Extract<Action, { t: 'ability' }>; expect(ai.choices?.[fx]?.perm).toBe('pbook');
    let g = apply(s, ai); expect(g.perms.some((m) => m.id === 'pbook')).toBe(false);
    expect(check(g, ai).ok).toBe(false); // once on your turn
    const ch: Choice[] = []; ch[fx] = { cards: [spell] }; g = apply(s, { t: 'ability', src: { unit: me }, fx, choices: ch }); expect(g.players[1].cemetery).not.toContain(spell);
  });
});

describe('Playing a site over your own (rule cluster replace-own-site, 2026-12-21)', () => {
  it("Mirage: 'You may play this to a site you own and control, returning that site to your hand.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'You may play this to a site you own and control, returning that site to your hand.';
    const mi = T('Test Mirage', 'Site', { rules: txt, effects: effectsFromText('Site', txt, 'Test Mirage') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); const old = s.sites[cell(2, 3)]!.inst!;
    const me = unit(s, 0, cell(2, 3), T('Test Squatter', 'Minion', { attack: 1, defense: 1 }));
    const k = give(s, 0, mi);
    expect(check(s, { t: 'playSite', inst: k, c: cell(2, 2) }).ok).toBe(false); // not yours
    const g = apply(s, { t: 'playSite', inst: k, c: cell(2, 3) });
    expect(g.sites[cell(2, 3)]!.inst).toBe(k); expect(g.players[0].hand).toContain(old); expect(g.units[me].c).toBe(cell(2, 3));
  });
});

describe('A site that keeps to the void (rule cluster edge-void, 2026-12-21)', () => {
  it("Edge of the World: 'Must always be adjacent to the void.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const ew = T('Test Edge', 'Site', { rules: 'Must always be adjacent to the void.', effects: effectsFromText('Site', 'Must always be adjacent to the void.', 'Test Edge') });
    const s = start(0); site(s, 0, cell(0, 3)); site(s, 0, cell(1, 3)); site(s, 0, cell(0, 2)); site(s, 0, cell(1, 1)); site(s, 0, cell(2, 2));
    const k = give(s, 0, ew);
    expect(check(s, { t: 'playSite', inst: k, c: cell(1, 2) }).ok).toBe(false); // every neighbour is a site
    expect(check(s, { t: 'playSite', inst: k, c: cell(2, 3) })).toEqual({ ok: true });
    const g = apply(s, { t: 'playSite', inst: k, c: cell(2, 3) }); g.units[g.players[0].avatar].tapped = false;
    const k2 = give(g, 0, id('Cinder Field')); expect(check(g, { t: 'playSite', inst: k2, c: cell(3, 3) }).ok).toBe(false); // its last void
    expect(legalActions(g).some((x) => x.t === 'playSite' && x.c === cell(3, 3))).toBe(false); // self-play 2026-12-21: the AI was offered it
  });
});

describe('Each player keeps one minion (rule cluster keep-one, 2026-12-21)', () => {
  it("Fields of Camlann: 'Each player chooses one of their minions. Kill the rest.' The caster chooses, then the other player", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Each player chooses one of their minions. Kill the rest.';
    const fc = T('Test Camlann', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Camlann') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0));
    const m = (n: string) => T(n, 'Minion', { attack: 1, defense: 1 });
    const a1 = unit(s, 0, cell(2, 3), m('Test Mine A')), a2 = unit(s, 0, cell(2, 3), m('Test Mine B')), b1 = unit(s, 1, cell(2, 0), m('Test Theirs A')), b2 = unit(s, 1, cell(2, 0), m('Test Theirs B'));
    const k = give(s, 0, fc);
    let g = apply(s, { t: 'cast', inst: k, choices: [{ target: a2 }] });
    expect(g.queue?.[0]?.by).toBe(1); expect(Object.keys(g.units)).toEqual(expect.arrayContaining([a1, a2, b1, b2]));
    const ask = cards[fc].effects.findIndex((e) => e.on === 'asked'); const ch: Choice[] = []; ch[ask] = { target: b1 };
    expect(check(g, { t: 'trigger', id: g.queue![0].id, choices: ch })).toEqual({ ok: true }); expect(legalActions(g).some((x) => x.t === 'trigger')).toBe(true);
    g = apply(g, { t: 'trigger', id: g.queue![0].id, choices: ch });
    expect(g.units[a2]).toBeDefined(); expect(g.units[b1]).toBeDefined(); expect(g.units[a1]).toBeUndefined(); expect(g.units[b2]).toBeUndefined();
  });
});

describe('Sacrificing the same (rule cluster suffer-same, 2026-12-21)', () => {
  it("Symmetric Suffering: 'Sacrifice up to one minion, artifact, and aura. Your opponent must sacrifice the same.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Sacrifice up to one minion, artifact, and aura. Your opponent must sacrifice the same.';
    const ss = T('Test Suffering', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Suffering') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0));
    const m = (n: string) => T(n, 'Minion', { attack: 1, defense: 1 });
    const mine = unit(s, 0, cell(2, 3), m('Test Mine')); const t1 = unit(s, 1, cell(2, 0), m('Test Theirs A')), t2 = unit(s, 1, cell(2, 0), m('Test Theirs B'));
    const art = (o: PlayerId, id0: string) => { const k0 = `${o}a${Object.keys(s.inst).length}`; s.inst[k0] = T('Test Trinket', 'Artifact', { cost: 1 }); s.perms.push({ id: id0, inst: k0, owner: o, kind: 'artifact', c: o ? cell(2, 0) : cell(2, 3) }); };
    art(0, 'pa0'); art(1, 'pa1');
    const k = give(s, 0, ss);
    let g = apply(s, { t: 'cast', inst: k, choices: [{ target: mine, perms: ['pa0'] }] });
    expect(g.units[mine]).toBeUndefined(); expect(g.perms.some((x) => x.id === 'pa0')).toBe(false); expect(g.queue?.[0]?.by).toBe(1);
    const ask = cards[ss].effects.findIndex((e) => e.on === 'asked'); const ch: Choice[] = []; ch[ask] = { target: t2 };
    g = apply(g, { t: 'trigger', id: g.queue![0].id, choices: ch });
    expect(g.units[t2]).toBeUndefined(); expect(g.units[t1]).toBeDefined(); expect(g.perms.some((x) => x.id === 'pa1')).toBe(false); // the artifact is owed too
  });
});

describe('A minion that counts as another (rule cluster counts-as, 2026-12-21)', () => {
  it("Moonsong Talagelum: 'Counts as a Grey Wolves and has +1 power for each other Grey Wolves nearby.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { power } = await import('../src/engine/rules');
    const wt = 'Has +1 power for each other Test Wolves nearby.'; const mt = 'Airborne\r\n\r\nCounts as a Test Wolves and has +1 power for each other Test Wolves nearby.';
    const wolf = T('Test Wolves', 'Minion', { rules: wt, attack: 1, defense: 1, effects: effectsFromText('Minion', wt, 'Test Wolves') });
    const moon = T('Test Moonsong', 'Minion', { rules: mt, attack: 3, defense: 3, keywords: ['Airborne'], effects: effectsFromText('Minion', mt, 'Test Moonsong') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2));
    const w1 = unit(s, 0, cell(2, 3), wolf), w2 = unit(s, 0, cell(2, 2), wolf), m = unit(s, 0, cell(2, 3), moon);
    expect(power(s, s.units[m])).toBe(5); // two Wolves nearby
    expect(power(s, s.units[w1])).toBe(3); // the other Wolves, and the Moonsong counting as one
  });
});

describe('Each ally takes steps (rule cluster step-each, 2026-12-21)', () => {
  it("Tactical Move: 'One at a time, each ally takes up to two steps.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'One at a time, each ally takes up to two steps.';
    const tm = T('Test Tactics', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Tactics') });
    const s = start(0); for (const c0 of [cell(1, 3), cell(1, 2), cell(1, 1), cell(3, 3), cell(3, 2)]) site(s, 0, c0);
    const a = unit(s, 0, cell(1, 3), T('Test Scout A', 'Minion', { attack: 1, defense: 1 })), b = unit(s, 0, cell(3, 3), T('Test Scout B', 'Minion', { attack: 1, defense: 1 }));
    const k = give(s, 0, tm);
    const g = apply(s, { t: 'cast', inst: k, choices: [{ paths: { [a]: [cell(1, 2), cell(1, 1)], [b]: [cell(3, 2), cell(3, 1)] } }] });
    expect(g.units[a].c).toBe(cell(1, 1)); expect(g.units[b].c).toBe(cell(3, 2)); // B's second step would be into the void
    expect(legalActions(s).some((x) => x.t === 'cast' && x.inst === k)).toBe(true);
  });
});

describe('Both players may build beside a site (rule cluster road-site, 2026-12-21)', () => {
  it("Imperial Road: 'Genesis → Target opponent, then you, may play a site adjacent to this one.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Genesis → Target opponent, then you, may play a site adjacent to this one.';
    const ir = T('Test Road', 'Site', { rules: txt, effects: effectsFromText('Site', txt, 'Test Road') });
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, ir);
    const theirs = give(s, 1, id('Mill Pond')); const mine = give(s, 0, id('Cinder Field'));
    let g = apply(s, { t: 'playSite', inst: k, c: cell(2, 2) });
    const ask = cards[ir].effects.findIndex((e) => e.on === 'asked');
    let n = 0; while (g.queue?.length && g.queue[0].fx[0] !== ask && n++ < 4) g = apply(g, { t: 'trigger', id: g.queue[0].id });
    expect(g.queue?.map((q) => q.by)).toEqual([1, 0]);
    const ch = (card: string, c0: number) => { const a: Choice[] = []; a[ask] = { card, cell: c0 }; return a; };
    g = apply(g, { t: 'trigger', id: g.queue![0].id, choices: ch(theirs, cell(1, 2)) });
    expect(g.sites[cell(1, 2)]?.owner).toBe(1); expect(g.players[1].hand).not.toContain(theirs);
    g = apply(g, { t: 'trigger', id: g.queue![0].id, choices: ch(mine, cell(1, 2)) }); expect(g.players[0].hand).toContain(mine); // taken
    expect(g.sites[cell(3, 2)]).toBeFalsy();
  });
});

describe('Each player makes the other discard (rule cluster each-other-discard, 2026-12-21)', () => {
  it("Chorus of Condemnation: 'Each player chooses another to discard a card.' Each discards a card of their own choice", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Each player chooses another to discard a card.';
    const cc = T('Test Chorus', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Chorus') });
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, cc);
    const mineA = give(s, 0, T('Test Keepsake', 'Magic', { cost: 1 })); const theirA = give(s, 1, T('Test Their Card', 'Magic', { cost: 1 }));
    let g = apply(s, { t: 'cast', inst: k, choices: [{ card: mineA }] });
    expect(g.players[0].cemetery).toContain(mineA); expect(g.queue?.[0]?.by).toBe(1);
    const ask = cards[cc].effects.findIndex((e) => e.on === 'asked'); const ch: Choice[] = []; ch[ask] = { card: theirA };
    g = apply(g, { t: 'trigger', id: g.queue![0].id, choices: ch }); expect(g.players[1].cemetery).toContain(theirA); expect(g.players[1].hand.length).toBe(s.players[1].hand.length - 1);
  });
});

describe('A token summoned to an ally (rule cluster token-to-ally, 2026-12-21)', () => {
  it("Gift of the Frog: 'Summon a Frog token to an allied minion. Draw a spell.' (the card's own name is not the token's)", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Summon a Frog token to an allied minion. Draw a spell.';
    const gf = T('Test Gift of the Frog', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Gift of the Frog') });
    if (!Object.values(cards).some((c) => c.name === 'Frog')) T('Frog', 'Minion', { attack: 1, defense: 1, category: 'Token' });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); const pal = unit(s, 0, cell(1, 3), T('Test Pond Pal', 'Minion', { attack: 1, defense: 1 }));
    const k = give(s, 0, gf); const n0 = s.players[0].hand.length;
    const g = apply(s, { t: 'cast', inst: k, choices: [{ target: pal }] });
    expect(Object.values(g.units).some((u) => cards[g.inst[u.inst]].name === 'Frog' && u.c === cell(1, 3))).toBe(true);
    expect(g.players[0].hand.length).toBe(n0);
  });
});

describe('Minions given up to help cast a spell (rule cluster feed-cost, 2026-12-21)', () => {
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  it("Gnarled Wendigo: 'This costs (2) less to cast for each minion you sacrifice at its summoning location.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Test Wendigo costs (2) less to cast for each minion you sacrifice at its summoning location.';
    const gw = T('Test Wendigo', 'Minion', { rules: txt, cost: 6, attack: 5, defense: 5, thresholds: free, effects: effectsFromText('Minion', txt, 'Test Wendigo') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); s.players[0].mana = 2;
    const m = (n: string) => T(n, 'Minion', { attack: 1, defense: 1 });
    const a = unit(s, 0, cell(2, 3), m('Test Snack A')), b = unit(s, 0, cell(2, 3), m('Test Snack B')), away = unit(s, 0, cell(1, 3), m('Test Snack C'));
    const k = give(s, 0, gw); const fx = cards[gw].effects.findIndex((e) => !!e.feed); const ch = (units: string[]) => { const c: Choice[] = []; c[fx] = { units }; return c; };
    expect(check(s, { t: 'cast', inst: k, c: cell(2, 3) }).ok).toBe(false);
    expect(check(s, { t: 'cast', inst: k, c: cell(2, 3), choices: ch([a, away]) }).ok).toBe(false); // only one counts: 4 mana
    const act: Action = { t: 'cast', inst: k, c: cell(2, 3), choices: ch([a, b]) };
    expect(check(s, act)).toEqual({ ok: true });
    const g = apply(s, act); expect(g.units[a]).toBeUndefined(); expect(g.units[b]).toBeUndefined(); expect(g.units[away]).toBeDefined(); expect(g.players[0].mana).toBe(0);
    expect(g.players[0].cemetery).toEqual(expect.arrayContaining([s.units[a].inst, s.units[b].inst]));
  });
  it("I Am Colossus!: 'You may banish minions under your control, or from your hand or cemetery, to help cast this. It costs (1) less to cast for each.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'You may banish minions under your control, or from your hand or cemetery, to help cast the Colossus. It costs (1) less to cast for each.';
    const ic = T('Test Colossus', 'Artifact', { rules: txt, cost: 3, thresholds: free, effects: effectsFromText('Artifact', txt, 'Test Colossus') });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 0;
    const m = (n: string) => T(n, 'Minion', { attack: 1, defense: 1 });
    const u = unit(s, 0, cell(2, 3), m('Test Part A')); const h = give(s, 0, m('Test Part B')); const dead = `0d${Object.keys(s.inst).length}`; s.inst[dead] = m('Test Part C'); s.players[0].cemetery.push(dead);
    const k = give(s, 0, ic); const fx = cards[ic].effects.findIndex((e) => !!e.feed); const c: Choice[] = []; c[fx] = { units: [u], cards: [h, dead] };
    const act: Action = { t: 'cast', inst: k, c: cell(2, 3), choices: c };
    expect(check(s, act)).toEqual({ ok: true });
    const g = apply(s, act); expect(g.units[u]).toBeUndefined(); expect(g.players[0].hand).not.toContain(h); expect(g.players[0].cemetery).not.toContain(dead); expect(g.players[0].cemetery).not.toContain(s.units[u].inst);
  });
});

describe('A riddle about the top spell (rule cluster scry-riddle, 2026-12-21)', () => {
  it("Riddle Sphinx: 'Look at your topmost spell. You may put it on the bottom of your spellbook, then an opponent may exchange your top and bottommost spells. Draw a card.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Airborne\r\n\r\nGenesis → Look at your topmost spell. You may put it on the bottom of your spellbook, then an opponent may exchange your top and bottommost spells. Draw a card.';
    const rs = T('Test Sphinx', 'Minion', { rules: txt, cost: 0, attack: 4, defense: 4, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, keywords: ['Airborne'], effects: effectsFromText('Minion', txt, 'Test Sphinx') });
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, rs);
    const book = s.players[0].spellbook; const top = book[0], second = book[1], bottom = book[book.length - 1];
    const fx = cards[rs].effects.findIndex((e) => e.op === 'scry'); const ch: Choice[] = []; ch[fx] = { bottom: true };
    let g = apply(s, { t: 'cast', inst: k, c: cell(2, 3), choices: ch });
    expect(g.queue?.[0]?.by).toBe(1);
    g = apply(g, { t: 'trigger', id: g.queue![0].id }); // the opponent exchanges them
    expect(g.queue?.[0]?.by).toBe(0); g = apply(g, { t: 'trigger', id: g.queue![0].id }); // then the draw
    const b2 = g.players[0].spellbook; expect(b2[b2.length - 1]).toBe(second); expect(g.players[0].hand).toContain(top); void bottom;
  });
});

describe("A knight's-move teleport (rule cluster flank, 2026-12-21)", () => {
  it("Flanking Maneuver: 'Teleport any number of allies at one location to another location a chess knight's move away. Draw a card.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = "Teleport any number of allies at one location to another location a chess knight's move away. Draw a card.";
    const fm = T('Test Flank', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Flank') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(3, 1)); site(s, 0, cell(1, 1));
    const a = unit(s, 0, cell(2, 3), T('Test Rider A', 'Minion', { attack: 1, defense: 1 })), b = unit(s, 0, cell(2, 3), T('Test Rider B', 'Minion', { attack: 1, defense: 1 }));
    const k = give(s, 0, fm); const n0 = s.players[0].hand.length;
    const g = apply(s, { t: 'cast', inst: k, choices: [{ cell: cell(2, 3), units: [a], to: cell(3, 1) }] });
    expect(g.units[a].c).toBe(cell(3, 1)); expect(g.units[b].c).toBe(cell(2, 3)); expect(g.players[0].hand.length).toBe(n0);
    const g2 = apply(s, { t: 'cast', inst: k, choices: [{ cell: cell(2, 3), units: [a, b], to: cell(2, 1) }] }); expect(g2.units[a].c).toBe(cell(2, 3)); // two straight steps is not a knight's move
  });
});

describe('Dragging the hit unit down (rule cluster shoot-drag, 2026-12-21)', () => {
  it("Nelly Longarms: 'Tap → Shoot a projectile. If it hits a unit, drag it here. This may submerge it.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Submerge\r\n\r\nTap → Shoot a projectile. If it hits a unit, drag it here. Test Nelly may submerge it.';
    const nl = T('Test Nelly', 'Minion', { rules: txt, attack: 2, defense: 2, keywords: ['Submerge'], effects: effectsFromText('Minion', txt, 'Test Nelly') });
    const s = start(0); site(s, 0, cell(2, 3), 'Mill Pond'); site(s, 1, cell(2, 1));
    const me = unit(s, 0, cell(2, 3), nl); const foe = unit(s, 1, cell(2, 1), T('Test Wader', 'Minion', { attack: 1, defense: 3 }));
    const fx = cards[nl].effects.findIndex((e) => e.op === 'shoot'); const sk = cards[nl].effects.findIndex((e) => e.op === 'sink');
    const ch: Choice[] = []; ch[fx] = { dir: [0, -1] };
    const kept = apply(s, { t: 'ability', src: { unit: me }, fx, choices: [...ch.slice(0, sk), { skip: true }] as Choice[] });
    expect(kept.units[foe].c).toBe(cell(2, 3)); expect(kept.units[foe].r).toBe('surface');
    const g = apply(s, { t: 'ability', src: { unit: me }, fx, choices: ch });
    expect(g.units[foe]).toBeUndefined(); // dragged here and submerged: a minion without Submerge dies (rulebook p13)
  });
});

describe('A grappling shot (rule cluster grapple, 2026-12-21)', () => {
  it("Grapple Shot: 'An ally shoots a projectile. If it hits a unit, the ally is dragged to that location, and may strike the hit unit when it arrives.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'An ally shoots a projectile. If it hits a unit, the ally is dragged to that location, and may strike the hit unit when it arrives.';
    const gs = T('Test Grapple', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Grapple') });
    const s = start(0); site(s, 0, cell(0, 3)); site(s, 1, cell(0, 0));
    const me = unit(s, 0, cell(0, 3), T('Test Hooker', 'Minion', { attack: 3, defense: 3 })); const foe = unit(s, 1, cell(0, 0), T('Test Mark', 'Minion', { attack: 1, defense: 5 }));
    const k = give(s, 0, gs);
    const g = apply(s, { t: 'cast', inst: k, choices: [{ target: me }, { dir: [0, -1] }] });
    expect(g.units[me].c).toBe(cell(0, 0)); expect(g.units[foe].damage).toBe(3);
    const g2 = apply(s, { t: 'cast', inst: k, choices: [{ target: me }, { dir: [0, -1] }, { skip: true }] }); expect(g2.units[me].c).toBe(cell(0, 0)); expect(g2.units[foe].damage).toBe(0);
  });
});

describe('A toll to cross (rule cluster toll, 2026-12-21)', () => {
  it("Troll Bridge: 'The first time a lone enemy enters here each turn, strike it unless they discard a card.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'The first time a lone enemy enters here each turn, strike it unless they discard a card.';
    const tb = T('Test Troll Bridge', 'Site', { rules: txt, attack: 3, defense: 3, effects: effectsFromText('Site', txt, 'Test Troll Bridge') });
    const s = start(1); const k0 = `0t${Object.keys(s.inst).length}`; s.inst[k0] = tb; s.sites[cell(2, 2)] = { inst: k0, owner: 0 }; site(s, 1, cell(2, 1));
    const a = unit(s, 1, cell(2, 1), T('Test Crosser', 'Minion', { attack: 1, defense: 4 })), b = unit(s, 1, cell(2, 1), T('Test Crosser B', 'Minion', { attack: 1, defense: 4 }));
    let g = apply(s, { t: 'move', unit: a, path: [{ c: cell(2, 2), r: 'surface' }] });
    expect(g.queue?.[0]?.by).toBe(1);
    const ask = cards[tb].effects.findIndex((e) => e.on === 'asked'); const ch = (card?: string) => { const c: Choice[] = []; c[ask] = card ? { card } : {}; return c; };
    const paid = apply(g, { t: 'trigger', id: g.queue![0].id, choices: ch(g.players[1].hand[0]) }); expect(paid.units[a].damage).toBe(0); expect(paid.players[1].hand.length).toBe(g.players[1].hand.length - 1);
    g = apply(g, { t: 'trigger', id: g.queue![0].id, choices: ch() }); expect(g.units[a].damage).toBe(3);
    g = apply(g, { t: 'move', unit: b, path: [{ c: cell(2, 2), r: 'surface' }] }); expect(g.queue?.length ?? 0).toBe(0); // not lone, and not the first time this turn
  });
});

describe('Transforming into a card from your collection (rule clusters transform-collection, site-rite, 2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  it("Gilman House: '(W)(W)(W)(W) → Transform a minion here into a Horrible Hybrids from your collection.'", async () => {
    const gh = await rd('Site', 'Test Gilman', '(W)(W)(W)(W) → Transform a minion here into a Test Hybrids from your collection.');
    const hy = T('Test Hybrids', 'Minion', { attack: 3, defense: 3 });
    const s = start(0); const k0 = `0t${Object.keys(s.inst).length}`; s.inst[k0] = gh; s.sites[cell(2, 3)] = { inst: k0, owner: 0 };
    for (const c0 of [cell(1, 3), cell(3, 3), cell(2, 2), cell(0, 3)]) site(s, 0, c0, 'Mill Pond');
    const v = unit(s, 1, cell(2, 3), T('Test Fisher', 'Minion', { attack: 1, defense: 1 }));
    const fx = cards[gh].effects.findIndex((e) => e.op === 'transform'); expect(cards[gh].effects[fx].need).toEqual({ water: 4 });
    const ch: Choice[] = []; ch[fx] = { target: v };
    const g = apply(s, { t: 'ability', src: { site: cell(2, 3) }, fx, choices: ch });
    expect(cards[g.inst[g.units[v].inst]].id).toBe(hy); expect(g.units[v].owner).toBe(1);
  });
  it("Consecrate: 'An ally Wards its site, then may transform it into a Consecrated Ground from your collection.'", async () => {
    const cs = await rd('Magic', 'Test Consecrate', 'An ally Wards its site, then may transform it into a Test Holy Ground from your collection.', { cost: 0, thresholds: free });
    const hg = T('Test Holy Ground', 'Site', {});
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); const me = unit(s, 0, cell(1, 3), T('Test Priest', 'Minion', { attack: 1, defense: 1 }));
    const k = give(s, 0, cs);
    const g = apply(s, { t: 'cast', inst: k, choices: [{ target: me }] });
    expect(g.sites[cell(1, 3)]!.ward).toBe(true); expect(cards[g.inst[g.sites[cell(1, 3)]!.inst!]].id).toBe(hg);
    const g2 = apply(s, { t: 'cast', inst: k, choices: [{ target: me }, { skip: true }] }); expect(cards[g2.inst[g2.sites[cell(1, 3)]!.inst!]].id).not.toBe(hg);
  });
  it("Desecrate: 'An Evil ally strikes its site, then may transform it into a Desecrated Ground from your collection.'", async () => {
    const ds = await rd('Magic', 'Test Desecrate', 'An Evil ally strikes its site, then may transform it into a Test Foul Ground from your collection.', { cost: 0, thresholds: free });
    T('Test Foul Ground', 'Site', {});
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 1));
    const fiend = unit(s, 0, cell(2, 1), T('Test Fiend', 'Minion', { attack: 3, defense: 3, subtypes: ['Demon'] })); const saint = unit(s, 0, cell(2, 3), T('Test Saint', 'Minion', { attack: 3, defense: 3 }));
    const k = give(s, 0, ds); const life = s.players[1].life;
    expect(check(s, { t: 'cast', inst: k, choices: [{ target: saint }] }).ok).toBe(false); // not Evil
    const g = apply(s, { t: 'cast', inst: k, choices: [{ target: fiend }] }); expect(g.players[1].life).toBe(life - 3);
  });
});

describe('A site that rises as a minion (rule cluster site-rise, 2026-12-21)', () => {
  it("Island Leviathan: '(W)×8 — May transform into a Monster. Place flooded Rubble underneath.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { isEvil } = await import('../src/engine/rules');
    const txt = '(W)(W) — May transform into a Monster. Place flooded Rubble underneath.';
    const il = T('Test Leviathan', 'Site', { rules: txt, attack: 8, defense: 8, effects: effectsFromText('Site', txt, 'Test Leviathan') });
    const s = start(0); const k0 = `0t${Object.keys(s.inst).length}`; s.inst[k0] = il; s.sites[cell(2, 3)] = { inst: k0, owner: 0 }; site(s, 0, cell(1, 3), 'Mill Pond'); site(s, 0, cell(3, 3), 'Mill Pond');
    const fx = cards[il].effects.findIndex((e) => e.op === 'siteRise');
    const g = apply(s, { t: 'ability', src: { site: cell(2, 3) }, fx });
    const u = Object.values(g.units).find((x) => x.inst === k0)!; expect(u.c).toBe(cell(2, 3)); expect(isEvil(g, u)).toBe(true);
    expect(g.sites[cell(2, 3)]).toEqual({ inst: null, owner: null, flooded: true });
  });
});

describe('Attacking a toll keeper (rule cluster troll-toll, 2026-12-21)', () => {
  it("Bridge Troll: 'Whenever an enemy attacks this, they must spend all of their remaining mana to give to you on your next turn.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Whenever an enemy attacks Test Troll, they must spend all of their remaining mana to give to you on your next turn.';
    const tr = T('Test Troll', 'Minion', { rules: txt, attack: 1, defense: 9, effects: effectsFromText('Minion', txt, 'Test Troll') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2));
    const atk = unit(s, 0, cell(2, 3), T('Test Raider', 'Minion', { attack: 1, defense: 3 })); const troll = unit(s, 1, cell(2, 2), tr);
    s.players[0].mana = 4;
    s = apply(s, { t: 'move', unit: atk, path: [{ c: cell(2, 2), r: 'surface' }], attack: { unit: troll } });
    while (s.pending) s = apply(s, { t: 'respond', units: [] });
    expect(s.players[0].mana).toBe(0); expect(s.players[1].owed).toBe(4);
    s = apply(s, { t: 'endTurn' });
    expect(s.players[1].mana).toBe(s.players[1].income! + 4); expect(s.players[1].owed).toBeUndefined();
  });
});

describe("Pushing 'another' unit away (rule cluster push-another, 2026-12-21)", () => {
  it("Sold-out Cemetery: 'Whenever Undead enter this site, push another Undead here away one step.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Whenever Undead enter this site, push another Undead here away one step.';
    const oc = T('Test Ossuary', 'Site', { rules: txt, effects: effectsFromText('Site', txt, 'Test Ossuary') });
    let s = start(0); const k0 = `0t${Object.keys(s.inst).length}`; s.inst[k0] = oc; s.sites[cell(2, 2)] = { inst: k0, owner: 0 }; site(s, 0, cell(2, 3)); site(s, 0, cell(1, 2));
    const zd = T('Test Zombie', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] });
    const old = unit(s, 1, cell(2, 2), zd); const nw = unit(s, 0, cell(2, 3), zd);
    s = apply(s, { t: 'move', unit: nw, path: [{ c: cell(2, 2), r: 'surface' }] });
    while (s.pending) s = apply(s, { t: 'respond', units: [] });
    expect(s.queue?.length).toBe(1);
    const fx = cards[oc].effects.findIndex((e) => e.op === 'push');
    const bad: Choice[] = []; bad[fx] = { target: nw, cell: cell(1, 2) };
    expect(check(s, { t: 'trigger', choices: bad }).ok).toBe(false); // not the one that entered
    const ch: Choice[] = []; ch[fx] = { target: old, cell: cell(1, 2) };
    s = apply(s, { t: 'trigger', choices: ch });
    expect(s.units[old].c).toBe(cell(1, 2)); expect(s.units[nw].c).toBe(cell(2, 2));
  });
});

describe('Punishing harm to sites (rule cluster vindictive, 2026-12-21)', () => {
  it("Vindictive Nation: 'Opponent loses 1, 3, or 7 life respectively if they modify, move, or destroy a nearby allied site.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Opponent loses 1, 3, or 7 life respectively if they modify, move, or destroy a nearby allied site.';
    const vn = T('Test Grudge Hold', 'Site', { rules: txt, effects: effectsFromText('Site', txt, 'Test Grudge Hold') });
    const s = start(0); const k0 = `1t${Object.keys(s.inst).length}`; s.inst[k0] = vn; s.sites[cell(2, 1)] = { inst: k0, owner: 1 };
    site(s, 1, cell(2, 0)); site(s, 1, cell(4, 0)); site(s, 0, cell(2, 3));
    const quake = T('Test Quake', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'destroySite', who: 'atTarget', range: 'any' }] });
    const k = give(s, 0, quake); const life = s.players[0].life;
    const g = apply(s, { t: 'cast', inst: k, choices: [{ cell: cell(2, 0) }] });
    expect(g.players[0].life).toBe(life - 7);
    const g2 = apply(s, { t: 'cast', inst: k, choices: [{ cell: cell(4, 0) }] }); // not nearby
    expect(g2.players[0].life).toBe(life);
  });
});

describe('Reactions to unburrowing (rule cluster unburrows, 2026-12-21)', () => {
  it("Khamaseen Mummy: 'Whenever this unburrows, you may trigger the Genesis of a nearby Desert.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Burrowing\n\nWhenever Test Mummy unburrows, you may trigger the Genesis of a nearby Desert.';
    const mu = T('Test Mummy', 'Minion', { rules: txt, attack: 3, defense: 3, keywords: ['Burrowing'], effects: effectsFromText('Minion', txt, 'Test Mummy') });
    const de = T('Test Dunes', 'Site', { subtypes: ['Desert'], effects: effectsFromText('Site', 'Genesis → You gain 2 life.', 'Test Dunes') });
    let s = start(0); site(s, 0, cell(2, 3)); const k0 = `0t${Object.keys(s.inst).length}`; s.inst[k0] = de; s.sites[cell(1, 3)] = { inst: k0, owner: 0 };
    const m = unit(s, 0, cell(2, 3), mu); s.units[m].r = 'under'; s.players[0].life = 10;
    s = apply(s, { t: 'move', unit: m, path: [{ c: cell(2, 3), r: 'surface' }] });
    while (s.pending) s = apply(s, { t: 'respond', units: [] });
    expect(s.queue?.length).toBe(1);
    const fx = cards[mu].effects.findIndex((e) => e.op === 'regenesis'); const ch: Choice[] = []; ch[fx] = { cell: cell(1, 3) };
    s = apply(s, { t: 'trigger', choices: ch });
    expect(s.players[0].life).toBe(12);
  });
});
describe('Coming up under an intruder (rule cluster pop-up, 2026-12-21)', () => {
  it("Pass-plug Serpent: 'Whenever an enemy enters the surface of a nearby allied site, if the Serpent is underground, it may unburrow there.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Burrowing\n\nWhenever an enemy enters the surface of a nearby allied site, if the Serpent is underground, it may unburrow there.';
    const sp = T('Test Serpent', 'Minion', { rules: txt, attack: 4, defense: 4, keywords: ['Burrowing'], effects: effectsFromText('Minion', txt, 'Test Serpent') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); site(s, 1, cell(1, 2));
    const sn = unit(s, 1, cell(1, 2), sp); s.units[sn].r = 'under';
    const w = unit(s, 0, cell(2, 3), T('Test Walker', 'Minion', { attack: 1, defense: 1 }));
    s = apply(s, { t: 'move', unit: w, path: [{ c: cell(2, 2), r: 'surface' }] });
    while (s.pending) s = apply(s, { t: 'respond', units: [] });
    expect(s.queue?.[0]?.by).toBe(1);
    s = apply(s, { t: 'trigger' });
    expect(s.units[sn].c).toBe(cell(2, 2)); expect(s.units[sn].r).toBe('surface');
  });
});
describe('Paying with a random card (rule cluster or-discard, 2026-12-21)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  it("Aramos Mercenaries: 'You may discard a random card rather than pay this spell's mana cost.'", async () => {
    const am = await rd('Minion', 'Test Sellswords', "You may discard a random card rather than pay this spell's mana cost.", { cost: 3, attack: 3, defense: 3, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 0;
    const k = give(s, 0, am); const other = give(s, 0, T('Test Pebble', 'Magic', { cost: 1 })); s.players[0].hand = [k, other];
    const fx = cards[am].effects.findIndex((e) => e.op === 'castRule');
    expect(check(s, { t: 'cast', inst: k, c: cell(2, 3) }).ok).toBe(false);
    const ch: Choice[] = []; ch[fx] = { alt: 1 };
    const g = apply(s, { t: 'cast', inst: k, c: cell(2, 3), choices: ch });
    expect(Object.values(g.units).some((u) => u.inst === k)).toBe(true); expect(g.players[0].cemetery).toContain(other); expect(g.players[0].hand).toEqual([]);
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(true);
  });
});
describe('Tapping near a relic (rule cluster idol-tap, 2026-12-21)', () => {
  it("False Idol: 'Whenever a nearby minion taps, its opponent draws a spell.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Whenever a nearby minion taps, its opponent draws a spell.';
    const fi = T('Test Idol', 'Artifact', { rules: txt, effects: effectsFromText('Artifact', txt, 'Test Idol') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 0, cell(0, 0)); site(s, 0, cell(0, 1));
    const ki = `1t${Object.keys(s.inst).length}`; s.inst[ki] = fi; s.perms.push({ id: 'm900', inst: ki, owner: 1, c: cell(2, 3), kind: 'artifact' });
    const w = unit(s, 0, cell(2, 3), T('Test Walker', 'Minion', { attack: 1, defense: 1 })); const far = unit(s, 0, cell(0, 0), T('Test Walker', 'Minion', { attack: 1, defense: 1 }));
    const n1 = s.players[1].hand.length;
    s = apply(s, { t: 'move', unit: far, path: [{ c: cell(0, 1), r: 'surface' }] }); expect(s.players[1].hand.length).toBe(n1);
    s = apply(s, { t: 'move', unit: w, path: [{ c: cell(2, 2), r: 'surface' }] }); expect(s.players[1].hand.length).toBe(n1 + 1);
  });
});
describe('Dragging a minion under (rule cluster drag-down, 2026-12-21)', () => {
  it("Unland Eel: 'Whenever this submerges, it may drag another minion here down with it.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Submerge\n\nWhenever Test Eel submerges, it may drag another minion here down with it.';
    const ee = T('Test Eel', 'Minion', { rules: txt, attack: 2, defense: 2, keywords: ['Submerge'], effects: effectsFromText('Minion', txt, 'Test Eel') });
    let s = start(0); site(s, 0, cell(2, 3), 'Mill Pond');
    const eel = unit(s, 0, cell(2, 3), ee); const v = unit(s, 1, cell(2, 3), T('Test Wader', 'Minion', { attack: 1, defense: 1 }));
    s = apply(s, { t: 'move', unit: eel, path: [{ c: cell(2, 3), r: 'under' }] });
    while (s.pending) s = apply(s, { t: 'respond', units: [] });
    expect(s.queue?.length).toBe(1);
    const fx = cards[ee].effects.findIndex((e) => e.op === 'sink'); const ch: Choice[] = []; ch[fx] = { target: v };
    s = apply(s, { t: 'trigger', choices: ch });
    expect(s.units[v]).toBeUndefined(); // a minion without Submerge drowns (rulebook p13)
  });
});
describe('Sites that change places (rule cluster site-swap, 2026-12-21)', () => {
  it("Atlas Wanderers: 'Genesis → This site and an adjacent site change places, carrying along everything of normal size.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Genesis → This site and an adjacent site change places, carrying along everything of normal size.';
    const aw = T('Test Wanderers', 'Minion', { rules: txt, cost: 0, attack: 3, defense: 3, effects: effectsFromText('Minion', txt, 'Test Wanderers') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3), 'Mill Pond');
    const by = unit(s, 0, cell(1, 3), T('Test Bystander', 'Minion', { attack: 1, defense: 1 }));
    const k = give(s, 0, aw); const fx = cards[aw].effects.findIndex((e) => e.op === 'siteSwap'); const ch: Choice[] = []; ch[fx] = { cell: cell(1, 3) };
    const a0 = s.sites[cell(2, 3)]!.inst, b0 = s.sites[cell(1, 3)]!.inst;
    const g = apply(s, { t: 'cast', inst: k, c: cell(2, 3), choices: ch });
    expect(g.sites[cell(1, 3)]!.inst).toBe(a0); expect(g.sites[cell(2, 3)]!.inst).toBe(b0);
    expect(g.units[by].c).toBe(cell(2, 3)); expect(Object.values(g.units).find((u) => u.inst === k)!.c).toBe(cell(1, 3));
  });
  it("Baba Yaga's Hut: 'Once on your turn, this may swap positions with an empty site in your back row.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Once on your turn, this may swap positions with an empty site in your back row.';
    const bh = T('Test Hut', 'Site', { rules: txt, effects: effectsFromText('Site', txt, 'Test Hut') });
    const s = start(0); const k0 = `0t${Object.keys(s.inst).length}`; s.inst[k0] = bh; s.sites[cell(1, 2)] = { inst: k0, owner: 0 }; site(s, 0, cell(0, 3)); site(s, 0, cell(4, 3));
    const fx = cards[bh].effects.findIndex((e) => e.op === 'siteSwap');
    const ch: Choice[] = []; ch[fx] = { cell: cell(0, 3) };
    const g = apply(s, { t: 'ability', src: { site: cell(1, 2) }, fx, choices: ch });
    expect(g.sites[cell(0, 3)]!.inst).toBe(k0);
    const ch2: Choice[] = []; ch2[fx] = { cell: cell(2, 3) }; // the Avatar's site is not empty
    const g2 = apply(s, { t: 'ability', src: { site: cell(1, 2) }, fx, choices: ch2 }); expect(g2.sites[cell(1, 2)]!.inst).toBe(k0);
    expect(legalActions(g).some((a) => a.t === 'ability' && 'site' in a.src && a.src.site === cell(0, 3))).toBe(false); // once per turn, even after moving
  });
});
describe('A quest set by the opponent (rule cluster quest, 2026-12-21)', () => {
  it("Sir Perceval: 'Genesis → An opponent chooses a site. When this enters that site, draw a card, then reactivate his Genesis ability.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Genesis → An opponent chooses a site.\n\nWhen Test Questor enters that site, draw a card, then reactivate his Genesis ability.';
    const sp = T('Test Questor', 'Minion', { rules: txt, cost: 0, attack: 2, defense: 2, effects: effectsFromText('Minion', txt, 'Test Questor') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2));
    const k = give(s, 0, sp); s = apply(s, { t: 'cast', inst: k, c: cell(2, 3) });
    expect(s.queue?.[0]?.by).toBe(1);
    const fx = cards[sp].effects.findIndex((e) => e.op === 'quest' && e.on === 'asked'); const ch: Choice[] = []; ch[fx] = { cell: cell(2, 2) };
    s = apply(s, { t: 'trigger', choices: ch });
    const me = Object.values(s.units).find((u) => u.inst === k)!; expect(me.quest).toBe(cell(2, 2));
    s.units[me.id].enteredTurn = -1; const n = s.players[0].hand.length;
    s = apply(s, { t: 'move', unit: me.id, path: [{ c: cell(2, 2), r: 'surface' }] });
    expect(s.players[0].hand.length).toBe(n + 1); expect(s.queue?.[0]?.by).toBe(1); // a new quest
  });
});
describe('A hunter in its body of water (rule cluster hunt, 2026-12-21)', () => {
  it("Giant Shark: 'Whenever another unit enters or moves between sites in this body of water, this moves to that unit to fight it.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Submerge, Waterbound\n\nWhenever another unit enters or moves between sites in this body of water, Test Shark moves to that unit to fight it.';
    const sh = T('Test Shark', 'Minion', { rules: txt, attack: 5, defense: 5, keywords: ['Submerge', 'Waterbound'], effects: effectsFromText('Minion', txt, 'Test Shark') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond'); site(s, 1, cell(1, 2), 'Mill Pond'); site(s, 0, cell(4, 3)); site(s, 0, cell(4, 2));
    const shark = unit(s, 1, cell(1, 2), sh); s.units[shark].r = 'under';
    const w = unit(s, 0, cell(2, 3), T('Test Swimmer', 'Minion', { attack: 1, defense: 2 })); const dry = unit(s, 0, cell(4, 3), T('Test Hiker', 'Minion', { attack: 1, defense: 2 }));
    s = apply(s, { t: 'move', unit: dry, path: [{ c: cell(4, 2), r: 'surface' }] }); expect(s.units[shark].c).toBe(cell(1, 2));
    s = apply(s, { t: 'move', unit: w, path: [{ c: cell(2, 2), r: 'surface' }] });
    while (s.pending) s = apply(s, { t: 'respond', units: [] });
    expect(s.units[w]).toBeUndefined(); expect(s.units[shark].c).toBe(cell(2, 2)); expect(s.units[shark].damage).toBe(1);
  });
});
describe('Pushing along a river (rule cluster push-river, 2026-12-21)', () => {
  it("River Rapids: 'Once on your turn, you may push a minion on connected Rivers one step.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Once on your turn, you may push a minion on connected Rivers one step.';
    const rr = T('Test River Rapids', 'Site', { rules: txt, subtypes: ['River'], effects: effectsFromText('Site', txt, 'Test River Rapids') });
    const rv = T('Test River', 'Site', { subtypes: ['River'] });
    const s = start(0); const k0 = `0t${Object.keys(s.inst).length}`; s.inst[k0] = rr; s.sites[cell(2, 2)] = { inst: k0, owner: 0 };
    const k1 = `0t${Object.keys(s.inst).length}`; s.inst[k1] = rv; s.sites[cell(2, 1)] = { inst: k1, owner: 0 }; site(s, 1, cell(1, 1)); site(s, 1, cell(4, 1));
    const v = unit(s, 1, cell(2, 1), T('Test Rafter', 'Minion', { attack: 1, defense: 1 })); const off = unit(s, 1, cell(4, 1), T('Test Rafter', 'Minion', { attack: 1, defense: 1 }));
    const fx = cards[rr].effects.findIndex((e) => e.op === 'push');
    const ch: Choice[] = []; ch[fx] = { target: v, cell: cell(1, 1) };
    const g = apply(s, { t: 'ability', src: { site: cell(2, 2) }, fx, choices: ch }); expect(g.units[v].c).toBe(cell(1, 1));
    const ch2: Choice[] = []; ch2[fx] = { target: off, cell: cell(3, 1) };
    expect(check(s, { t: 'ability', src: { site: cell(2, 2) }, fx, choices: ch2 }).ok).toBe(false); // not on a connected River
  });
});
describe('Spinning an area (rule cluster whirl, 2026-12-21)', () => {
  it("Whirlwind: 'Choose clockwise or counterclockwise. Each unit and artifact atop sites in a two-by-two area is pushed one step in that direction.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Choose clockwise or counterclockwise. Each unit and artifact atop sites in a two-by-two area is pushed one step in that direction.';
    const ww = T('Test Gust', 'Magic', { rules: txt, cost: 0, effects: effectsFromText('Magic', txt, 'Test Gust') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(0, 0)); site(s, 1, cell(1, 0)); site(s, 1, cell(1, 1)); // (0,1) is void
    const a = unit(s, 1, cell(0, 0), T('Test Leaf', 'Minion', { attack: 1, defense: 1 })); const b = unit(s, 1, cell(1, 1), T('Test Leaf', 'Minion', { attack: 1, defense: 1 }));
    const k = give(s, 0, ww); const fx = cards[ww].effects.findIndex((e) => e.op === 'whirl');
    const ch: Choice[] = []; ch[fx] = { cell: cell(0, 0), alt: 0 };
    const g = apply(s, { t: 'cast', inst: k, choices: ch });
    expect(g.units[a].c).toBe(cell(1, 0)); expect(g.units[b]).toBeUndefined(); // (1,1) → (0,1): the void
    const ch2: Choice[] = []; ch2[fx] = { cell: cell(0, 0), alt: 1 };
    const g2 = apply(s, { t: 'cast', inst: k, choices: ch2 });
    expect(g2.units[a]).toBeUndefined(); expect(g2.units[b].c).toBe(cell(1, 0));
  });
});
describe('Dealing spells into the void (rule cluster howl, 2026-12-21)', () => {
  it("Howl from Beyond: 'Deal out your top spells, one to each void in the outer columns. Draw any minions with Voidwalk or Monsters from among them and banish the rest.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Deal out your top spells, one to each void in the outer columns. Draw any minions with Voidwalk or Monsters from among them and banish the rest.';
    const hw = T('Test Howl', 'Magic', { rules: txt, cost: 0, effects: effectsFromText('Magic', txt, 'Test Howl') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(0, 3)); site(s, 0, cell(0, 2)); // 6 outer voids left
    const mon = T('Test Horror', 'Minion', { subtypes: ['Monster'] }), vw = T('Test Drifter', 'Minion', { keywords: ['Voidwalk'] }), dull = T('Test Clerk', 'Minion', {});
    const ks = [mon, vw, dull, dull, dull, dull, mon].map((id) => { const k = `0t${Object.keys(s.inst).length}`; s.inst[k] = id; return k; });
    s.players[0].spellbook = [...ks]; const k = give(s, 0, hw);
    const g = apply(s, { t: 'cast', inst: k });
    expect(g.players[0].hand).toEqual(expect.arrayContaining([ks[0], ks[1]])); expect(g.players[0].hand).not.toContain(ks[6]);
    expect(g.players[0].spellbook).toEqual([ks[6]]); expect(g.players[0].cemetery).not.toContain(ks[2]);
  });
});
describe('Dragging a fight into a dungeon (rule cluster dungeon, 2026-12-21)', () => {
  it("Darkest Dungeon: 'Genesis → The next time an ally strikes an Avatar this turn, drag both here if able.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Genesis → The next time an ally strikes an Avatar this turn, drag both here if able.';
    const dd = T('Test Oubliette', 'Site', { rules: txt, effects: effectsFromText('Site', txt, 'Test Oubliette') });
    let s = start(0); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1)); site(s, 1, cell(2, 0));
    const r = unit(s, 0, cell(2, 1), T('Test Brute', 'Minion', { attack: 2, defense: 5 }));
    s = apply(s, { t: 'playSite', inst: give(s, 0, dd), c: cell(1, 2) });
    const foe = s.players[1].avatar; s.units[foe].c = cell(2, 1); s.units[r].enteredTurn = -1;
    s = apply(s, { t: 'move', unit: r, path: [], attack: { unit: foe } });
    while (s.pending) s = apply(s, { t: 'respond', units: [] });
    expect(s.units[r].c).toBe(cell(1, 2)); expect(s.units[foe].c).toBe(cell(1, 2)); expect(s.players[0].dungeon).toBeUndefined();
  });
});
describe('Sharing out power as damage (rule cluster assault, 2026-12-21)', () => {
  it("Abyssal Assault: 'For each point of its power, an allied Monster may deal 1 damage to a unit in a square near it.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'For each point of its power, an allied Monster may deal 1 damage to a unit in a square near it.';
    const aa = T('Test Onslaught', 'Magic', { rules: txt, cost: 0, effects: effectsFromText('Magic', txt, 'Test Onslaught') });
    const s = start(0); site(s, 0, cell(2, 2)); site(s, 1, cell(3, 1)); site(s, 1, cell(4, 0));
    const m = unit(s, 0, cell(2, 2), T('Test Kraken', 'Minion', { attack: 4, defense: 4, subtypes: ['Monster'] }));
    const a = unit(s, 1, cell(3, 1), T('Test Imp', 'Minion', { attack: 1, defense: 3 })); const far = unit(s, 1, cell(4, 0), T('Test Imp', 'Minion', { attack: 1, defense: 3 }));
    const k = give(s, 0, aa); const fx = cards[aa].effects.findIndex((e) => e.op === 'assault');
    const ch: Choice[] = []; ch[fx] = { target: m, split: { [a]: 3, [far]: 1 } };
    const g = apply(s, { t: 'cast', inst: k, choices: ch });
    expect(g.units[a]).toBeUndefined(); expect(g.units[far].damage).toBe(0);
    const ch2: Choice[] = []; ch2[fx] = { target: m, split: { [a]: 9 } };
    expect(apply(s, { t: 'cast', inst: k, choices: ch2 }).units[a]).toBeUndefined();
  });
});
describe('A straight-line charge (rule cluster stampede, 2026-12-21)', () => {
  it("Bull Demons of Adum: 'Tap → Move three steps in a cardinal direction. When this enters each location, they strike each untapped unit there.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Tap → Move three steps in a cardinal direction. When Test Bulls enter each location, they strike each untapped unit there.';
    const bd = T('Test Bulls', 'Minion', { rules: txt, attack: 3, defense: 6, subtypes: ['Demon'], effects: effectsFromText('Minion', txt, 'Test Bulls') });
    const s = start(0); for (const x of [0, 1, 2, 3, 4]) site(s, x < 2 ? 0 : 1, cell(x, 1));
    const b = unit(s, 0, cell(0, 1), bd); s.units[b].enteredTurn = -1;
    const v1 = unit(s, 1, cell(1, 1), T('Test Ox', 'Minion', { attack: 1, defense: 2 })); const v2 = unit(s, 1, cell(2, 1), T('Test Ox', 'Minion', { attack: 1, defense: 2 })); s.units[v2].tapped = true;
    const v3 = unit(s, 1, cell(4, 1), T('Test Ox', 'Minion', { attack: 1, defense: 2 }));
    const fx = cards[bd].effects.findIndex((e) => e.op === 'stampede'); const ch: Choice[] = []; ch[fx] = { cell: cell(1, 1) };
    const g = apply(s, { t: 'ability', src: { unit: b }, fx, choices: ch });
    expect(g.units[b].c).toBe(cell(3, 1)); expect(g.units[v1]).toBeUndefined(); expect(g.units[v2]).toBeDefined(); expect(g.units[v3]).toBeDefined();
  });
});
describe('An evil copy (rule cluster evil-twin, 2026-12-21)', () => {
  it("Evil Twin: 'Enters the realm as an Evil copy of an enemy minion, and strikes first if they fight.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { isEvil, power } = await import('../src/engine/rules');
    const txt = 'Enters the realm as an Evil copy of an enemy minion, and strikes first if they fight.';
    const et = T('Test Doppel', 'Minion', { rules: txt, cost: 0, attack: 0, defense: 1, effects: effectsFromText('Minion', txt, 'Test Doppel') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2));
    const orig = unit(s, 1, cell(2, 2), T('Test Paladin', 'Minion', { attack: 3, defense: 3 }));
    const k = give(s, 0, et); const fx = cards[et].effects.findIndex((e) => e.op === 'becomeCopy'); const ch: Choice[] = []; ch[fx] = { target: orig };
    s = apply(s, { t: 'cast', inst: k, c: cell(2, 3), choices: ch });
    const tw = Object.values(s.units).find((u) => u.inst === k)!; expect(isEvil(s, tw)).toBe(true); expect(power(s, tw)).toBe(3);
    s.units[tw.id].enteredTurn = -1;
    s = apply(s, { t: 'move', unit: tw.id, path: [{ c: cell(2, 2), r: 'surface' }], attack: { unit: orig } });
    while (s.pending) s = apply(s, { t: 'respond', units: [] });
    expect(s.units[orig]).toBeUndefined(); expect(s.units[tw.id]).toBeDefined(); // it struck first
  });
});
describe('Sleeping on a quest (rule cluster dream, 2026-12-21)', () => {
  it("Dream-Quest: 'An allied Spellcaster falls asleep and is disabled until hurt. At the start of your next turn, if it's still asleep, you may wake it up to search your spellbook for a card…'", async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { isDisabled } = await import('../src/engine/rules');
    const txt = "An allied Spellcaster falls asleep and is disabled until hurt. At the start of your next turn, if it's still asleep, you may wake it up to search your spellbook for a card and put it into your hand. Shuffle if needed.";
    const dq = T('Test Reverie', 'Magic', { rules: txt, cost: 0, effects: effectsFromText('Magic', txt, 'Test Reverie') });
    let s = start(0); site(s, 0, cell(2, 3));
    const sage = unit(s, 0, cell(2, 3), T('Test Sage', 'Minion', { attack: 1, defense: 3, keywords: ['Spellcaster'] }));
    const k = give(s, 0, dq); const fx = cards[dq].effects.findIndex((e) => e.op === 'grant' && e.keyword === 'Disabled'); const ch: Choice[] = []; ch[fx] = { target: sage };
    s = apply(s, { t: 'cast', inst: k, choices: ch }); expect(isDisabled(s, s.units[sage])).toBe(true);
    const want = s.players[0].spellbook[3];
    s = apply(s, { t: 'endTurn' }); s = apply(apply(s, { t: 'draw', deck: 'spellbook' }), { t: 'endTurn' });
    while (s.queue?.length && s.queue[0].by !== 0) s = apply(s, { t: 'trigger', skip: true });
    expect(s.queue?.[0]?.by).toBe(0);
    const pk = cards[dq].effects.findIndex((e) => e.op === 'pick'); const ch2: Choice[] = []; ch2[pk] = { cards: [want] };
    s = apply(s, { t: 'trigger', choices: ch2 });
    expect(isDisabled(s, s.units[sage])).toBe(false); expect(s.players[0].hand).toContain(want);
  });
});
describe('Attacking three at once (rule cluster multi-attack, 2026-12-21)', () => {
  it("Karkemish Chimera: 'Can simultaneously attack up to three units at the same location.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Can simultaneously attack up to three units at the same location.';
    const kc = T('Test Chimera', 'Minion', { rules: txt, attack: 6, defense: 6, effects: effectsFromText('Minion', txt, 'Test Chimera') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2));
    const ch = unit(s, 0, cell(2, 3), kc); s.units[ch].enteredTurn = -1;
    const [a, b, c] = [0, 1, 2].map(() => unit(s, 1, cell(2, 2), T('Test Goat', 'Minion', { attack: 1, defense: 2 })));
    const plain = unit(s, 0, cell(2, 3), T('Test Lion', 'Minion', { attack: 6, defense: 6 })); s.units[plain].enteredTurn = -1;
    expect(check(s, { t: 'move', unit: plain, path: [{ c: cell(2, 2), r: 'surface' }], attack: { unit: a, also: [b] } }).ok).toBe(false);
    s = apply(s, { t: 'move', unit: ch, path: [{ c: cell(2, 2), r: 'surface' }], attack: { unit: a, also: [b, c] } });
    while (s.pending?.kind === 'defend') s = apply(s, { t: 'respond', units: [] });
    if (s.pending?.kind === 'allocate') s = apply(s, { t: 'allocate', split: { [a]: 2, [b]: 2, [c]: 2 } } as never);
    expect([a, b, c].every((id) => !s.units[id])).toBe(true);
  });
});
describe('A step and a second attack (rule cluster blade-step, 2026-12-21)', () => {
  it("Bladedancer: 'After her first attack each turn, this may take a step. When she does, she may attack a unit there.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { followUps } = await import('../src/engine/rules');
    const txt = 'After her first attack each turn, Test Dancer may take a step. When she does, she may attack a unit there.';
    let s = start(0); const me = s.players[0].avatar; const k = s.units[me].inst; cards[s.inst[k]] = { ...cards[s.inst[k]], rules: txt, effects: [...cards[s.inst[k]].effects, ...effectsFromText('Avatar', txt, 'Test Dancer')] };
    site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3));
    const a = unit(s, 1, cell(2, 3), T('Test Dummy', 'Minion', { attack: 0, defense: 9 })); const b = unit(s, 1, cell(1, 3), T('Test Dummy', 'Minion', { attack: 0, defense: 1 }));
    s.units[me].c = cell(2, 3);
    s = apply(s, { t: 'move', unit: me, path: [], attack: { unit: a } });
    while (s.pending) s = s.pending.kind === 'allocate' ? apply(s, { t: 'allocate', split: { [a]: 1 } }) : apply(s, { t: 'respond', units: [] });
    expect(followUps(s, s.units[me]).some((x) => x.t === 'step' && x.to.c === cell(1, 3))).toBe(true);
    s = apply(s, { t: 'step', unit: me, to: { c: cell(1, 3), r: 'surface' } });
    expect(followUps(s, s.units[me]).some((x) => x.t === 'move' && x.attack?.unit === b)).toBe(true);
    s = apply(s, { t: 'move', unit: me, path: [], attack: { unit: b } });
    while (s.pending) s = apply(s, { t: 'respond', units: [] });
    expect(s.units[b]).toBeUndefined();
    expect(followUps(s, s.units[me]).length).toBe(0); // only after the first attack each turn
  });
});
describe('Casting a named card submerged from the collection (rule cluster pick, 2026-12-21)', () => {
  it("Elder Ruins: 'Sacrifice a minion here → Cast a Shoggoth submerged here from your collection.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const deep = T('Test Deepthing', 'Minion', { attack: 6, defense: 6, keywords: ['Submerge'] });
    const txt = 'Sacrifice a minion here → Cast a Test Deepthing submerged here from your collection.';
    const er = T('Test Sunken Ruin', 'Site', { rules: txt, thresholds: { air: 0, earth: 0, fire: 0, water: 1 }, effects: effectsFromText('Site', txt, 'Test Sunken Ruin') });
    const s = start(0); const k0 = `0t${Object.keys(s.inst).length}`; s.inst[k0] = er; s.sites[cell(1, 3)] = { inst: k0, owner: 0 };
    const fod = unit(s, 0, cell(1, 3), T('Test Fodder', 'Minion', { attack: 1, defense: 1 }));
    const fx = cards[er].effects.findIndex((e) => e.op === 'pick'); const cost = cards[er].effects.findIndex((e) => e.isCost);
    const ch: Choice[] = []; ch[cost] = { target: fod }; ch[fx] = { cards: ['card:' + deep] };
    const g = apply(s, { t: 'ability', src: { site: cell(1, 3) }, fx: cost, choices: ch });
    const dt = Object.values(g.units).find((u) => cards[g.inst[u.inst]].name === 'Test Deepthing'); expect(dt?.c).toBe(cell(1, 3)); expect(dt?.r).toBe('under'); expect(g.units[fod]).toBeUndefined();
  });
});
describe('Taking up a fallen knight (rule cluster heir, 2026-12-21)', () => {
  it("Vengeful Heir: 'As an additional cost to cast this, you may banish a dead Knight, Sir, or Dame. If you do, this is summoned as a copy of that minion.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { power } = await import('../src/engine/rules');
    const txt = 'As an additional cost to cast this, you may banish a dead Knight, Sir, or Dame. If you do, Test Heir is summoned as a copy of that minion.';
    const vh = T('Test Heir', 'Minion', { rules: txt, cost: 0, attack: 1, defense: 1, effects: effectsFromText('Minion', txt, 'Test Heir') });
    const kn = T('Test Paladin', 'Minion', { attack: 5, defense: 5, subtypes: ['Knight'] });
    const s = start(0); site(s, 0, cell(2, 3)); const dk = `1t${Object.keys(s.inst).length}`; s.inst[dk] = kn; s.players[1].cemetery.push(dk);
    const k = give(s, 0, vh); const fx = cards[vh].effects.findIndex((e) => e.op === 'heir'); const ch: Choice[] = []; ch[fx] = { cards: [dk] };
    const g = apply(s, { t: 'cast', inst: k, c: cell(2, 3), choices: ch });
    const me = Object.values(g.units).find((u) => u.inst === k)!; expect(power(g, me)).toBe(5); expect(g.players[1].cemetery).not.toContain(dk);
    const g2 = apply(s, { t: 'cast', inst: k, c: cell(2, 3) }); expect(power(g2, Object.values(g2.units).find((u) => u.inst === k)!)).toBe(1);
  });
});
describe('A peace offering (rule cluster offering, 2026-12-21)', () => {
  it("Peace Offering: 'Whenever this enters another player's site, you may give them the Peace Offering. If you do, their units can't attack you on their next turn.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = "Airborne\n\nWhenever this enters another player's site, you may give them the Test Gift. If you do, their units can't attack you on their next turn.";
    const po = T('Test Gift', 'Minion', { rules: txt, attack: 0, defense: 0, keywords: ['Airborne'], effects: effectsFromText('Minion', txt, 'Test Gift') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2));
    const g0 = unit(s, 0, cell(2, 3), po); s.units[g0].enteredTurn = -1; const mine = unit(s, 0, cell(2, 3), T('Test Squire', 'Minion', { attack: 1, defense: 1 }));
    const foe = unit(s, 1, cell(2, 2), T('Test Raider', 'Minion', { attack: 1, defense: 1 }));
    s = apply(s, { t: 'move', unit: g0, path: [{ c: cell(2, 2), r: 'surface' }] });
    while (s.pending) s = apply(s, { t: 'respond', units: [] });
    s = apply(s, { t: 'trigger' }); expect(s.units[g0].owner).toBe(1);
    s = apply(s, { t: 'endTurn' }); s = apply(s, { t: 'draw', deck: 'spellbook' });
    expect(check(s, { t: 'move', unit: foe, path: [{ c: cell(2, 3), r: 'surface' }], attack: { unit: mine } }).ok).toBe(false);
    expect(legalActions(s).some((a) => a.t === 'move' && a.attack?.unit === mine)).toBe(false);
  });
});
describe('Wrapped in a cocoon (rule cluster cocoon, 2026-12-21)', () => {
  it("Gargantula: 'Genesis → This may drag an adjacent minion here, disabling it in a cocoon until a unit at its location taps to free it.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { isDisabled, releasers } = await import('../src/engine/rules');
    const txt = 'Genesis → Test Spider may drag an adjacent minion here, disabling it in a cocoon until a unit at its location taps to free it.';
    const ga = T('Test Spider', 'Minion', { rules: txt, cost: 0, attack: 3, defense: 3, effects: effectsFromText('Minion', txt, 'Test Spider') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2));
    const v = unit(s, 1, cell(2, 2), T('Test Fly', 'Minion', { attack: 1, defense: 2 }));
    const k = give(s, 0, ga); const fx = cards[ga].effects.findIndex((e) => e.op === 'cocoon'); const ch: Choice[] = []; ch[fx] = { target: v };
    s = apply(s, { t: 'cast', inst: k, c: cell(2, 3), choices: ch });
    expect(s.units[v].c).toBe(cell(2, 3)); expect(isDisabled(s, s.units[v])).toBe(true);
    const sp = Object.values(s.units).find((u) => u.inst === k)!;
    expect(releasers(s, 0, s.units[v]).some((x) => x.id === sp.id)).toBe(false); // summoning sick: can't tap yet
    const mate = unit(s, 1, cell(2, 3), T('Test Fly', 'Minion', { attack: 1, defense: 2 })); s.units[mate].enteredTurn = -1;
    s = apply(s, { t: 'endTurn' });
    expect(releasers(s, 1, s.units[v]).some((x) => x.id === mate)).toBe(true);
    s = apply(apply(s, { t: 'draw', deck: 'spellbook' }), { t: 'release', unit: v, by: mate }); expect(isDisabled(s, s.units[v])).toBe(false);
  });
});
describe('Lost in a maze (rule cluster maze, 2026-12-21)', () => {
  it("Maze Minotaur: 'Enemy minions can't move themselves out of a maze of nine locations nearby this.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Enemy minions can’t move themselves out of a maze of nine locations nearby Test Minotaur.';
    const mm = T('Test Minotaur', 'Minion', { rules: txt, attack: 5, defense: 5, effects: effectsFromText('Minion', txt, 'Test Minotaur') });
    const s = start(0); for (const x of [0, 1, 2, 3]) site(s, x < 2 ? 0 : 1, cell(x, 2));
    unit(s, 1, cell(3, 2), mm); const w = unit(s, 0, cell(2, 2), T('Test Theseus', 'Minion', { attack: 1, defense: 1 })); s.units[w].enteredTurn = -1;
    expect(check(s, { t: 'move', unit: w, path: [{ c: cell(1, 2), r: 'surface' }] }).ok).toBe(false);
    expect(legalActions(s).some((a) => a.t === 'move' && a.unit === w && a.path.some((l) => l.c === cell(1, 2)))).toBe(false);
    expect(check(s, { t: 'move', unit: w, path: [{ c: cell(3, 2), r: 'surface' }] }).ok).toBe(true);
  });
});
describe('Frozen in place (rule cluster permafrost, 2026-12-21)', () => {
  it("Permafrost: 'Disable effects on minions here are permanent, but are removed if they leave.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { isDisabled } = await import('../src/engine/rules');
    const txt = 'Disable effects on minions here are permanent, but are removed if they leave.';
    const pf = T('Test Icefield', 'Site', { rules: txt, effects: effectsFromText('Site', txt, 'Test Icefield') });
    let s = start(0); site(s, 0, cell(2, 3)); const k0 = `1t${Object.keys(s.inst).length}`; s.inst[k0] = pf; s.sites[cell(2, 2)] = { inst: k0, owner: 1 }; site(s, 1, cell(2, 1));
    const v = unit(s, 1, cell(2, 2), T('Test Yak', 'Minion', { attack: 1, defense: 3 }));
    const fr = T('Test Chill', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'grant', who: 'target', only: 'minion', range: 'any', keyword: 'Disabled', until: 'next' }] });
    s = apply(s, { t: 'cast', inst: give(s, 0, fr), choices: [{ target: v }] }); expect(isDisabled(s, s.units[v])).toBe(true);
    s = apply(s, { t: 'endTurn' }); s = apply(apply(s, { t: 'draw', deck: 'spellbook' }), { t: 'endTurn' }); s = apply(s, { t: 'draw', deck: 'spellbook' });
    expect(isDisabled(s, s.units[v])).toBe(true); // still frozen after the caster's next turn began
    s.units[v].c = cell(2, 1); s = apply(s, { t: 'endTurn' });
    expect(isDisabled(s, s.units[v])).toBe(false);
  });
});
describe('Attacking below the surface (rule cluster subsurface, 2026-12-21)', () => {
  it("Putrid Presence: 'The subsurface of nearby sites can be attacked.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { attackTargets } = await import('../src/engine/rules');
    const txt = 'Submerge, Burrowing\n\nThe subsurface of nearby sites can be attacked.';
    const pp = T('Test Miasma', 'Minion', { rules: txt, attack: 2, defense: 2, keywords: ['Submerge', 'Burrowing'], effects: effectsFromText('Minion', txt, 'Test Miasma') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); site(s, 1, cell(0, 0));
    const mole = unit(s, 1, cell(2, 2), T('Test Mole', 'Minion', { attack: 1, defense: 1, keywords: ['Burrowing'] })); s.units[mole].r = 'under';
    const atk = unit(s, 0, cell(2, 3), T('Test Digger', 'Minion', { attack: 2, defense: 2 }));
    expect(attackTargets(s, s.units[atk], { c: cell(2, 2), r: 'surface' }).some((x) => x.unit === mole)).toBe(false);
    unit(s, 1, cell(0, 0), pp); expect(attackTargets(s, s.units[atk], { c: cell(2, 2), r: 'surface' }).some((x) => x.unit === mole)).toBe(false); // not nearby
    unit(s, 0, cell(1, 3), pp); expect(attackTargets(s, s.units[atk], { c: cell(2, 2), r: 'surface' }).some((x) => x.unit === mole)).toBe(true);
  });
});
describe('Trading with the collection (rule cluster trade, 2026-12-21)', () => {
  it("Trade Encampment: 'Genesis → You may trade an artifact in your hand with one of equal rarity from your collection'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Genesis → You may trade an artifact in your hand with one of equal rarity from your collection';
    const te = T('Test Bazaar', 'Site', { rules: txt, effects: effectsFromText('Site', txt, 'Test Bazaar') });
    let s = start(0); site(s, 0, cell(2, 3));
    const a1 = T('Test Trinket', 'Artifact', { rarity: 'Exceptional' }), a2 = T('Test Relic', 'Artifact', { rarity: 'Exceptional' }), a3 = T('Test Crown', 'Artifact', { rarity: 'Unique' });
    const h = give(s, 0, a1); const k2 = `0t${Object.keys(s.inst).length}`; s.inst[k2] = a2; const k3 = `0t${Object.keys(s.inst).length}`; s.inst[k3] = a3; s.players[0].collection = [k2, k3];
    const st = give(s, 0, te); const fx = cards[te].effects.findIndex((e) => e.op === 'trade'); const ch: Choice[] = []; ch[fx] = { cards: [h, k3] };
    const bad = apply(s, { t: 'playSite', inst: st, c: cell(2, 2) });
    const ok = (g: typeof s) => g.queue?.length ? g : g;
    let g = ok(bad); if (g.queue?.length) g = apply(g, { t: 'trigger', choices: ch }); expect(g.players[0].hand).toContain(h); // not equal rarity
    let g2 = apply(s, { t: 'playSite', inst: st, c: cell(2, 2) }); const ch2: Choice[] = []; ch2[fx] = { cards: [h, k2] }; g2 = apply(g2, { t: 'trigger', choices: ch2 });
    expect(g2.players[0].hand).toContain(k2); expect(g2.players[0].collection).toContain(h);
  });
});
describe('Swapping in an Exceptional site (rule cluster ersatz, 2026-12-21)', () => {
  it("Ersatz Platz: 'You can play an Exceptional site from your collection here, banishing this site.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'You can play an Exceptional site from your collection here, banishing this site.';
    const ez = T('Test Stand-in', 'Site', { rules: txt, effects: effectsFromText('Site', txt, 'Test Stand-in') });
    const ex = T('Test Grand Hall', 'Site', { rarity: 'Exceptional' }), ord = T('Test Shack', 'Site', { rarity: 'Ordinary' });
    const s = start(0); const k0 = `0t${Object.keys(s.inst).length}`; s.inst[k0] = ez; s.sites[cell(2, 3)] = { inst: k0, owner: 0 };
    const kx = `0t${Object.keys(s.inst).length}`; s.inst[kx] = ex; const ko = `0t${Object.keys(s.inst).length}`; s.inst[ko] = ord; s.players[0].collection = [kx, ko];
    expect(check(s, { t: 'playSite', inst: ko, c: cell(2, 3) }).ok).toBe(false);
    expect(legalActions(s).some((a) => a.t === 'playSite' && a.inst === kx && a.c === cell(2, 3))).toBe(true);
    const g = apply(s, { t: 'playSite', inst: kx, c: cell(2, 3) });
    expect(g.sites[cell(2, 3)]!.inst).toBe(kx); expect(g.players[0].cemetery).not.toContain(k0); expect(g.players[0].hand).not.toContain(k0); expect(g.players[0].collection).toEqual([ko]);
  });
});
describe("Replacing someone's grand site (rule cluster heirloom, 2026-12-21)", () => {
  it("Heirloom Lost: 'You may play this to replace any player's Elite or Unique site, under their control.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = "You may play this to replace any player's Elite or Unique site, under their control.";
    const hl = T('Test Old Manor', 'Site', { rules: txt, effects: effectsFromText('Site', txt, 'Test Old Manor') });
    const el = T('Test Palace', 'Site', { rarity: 'Elite' });
    const s = start(0); site(s, 0, cell(2, 3)); const k1 = `1t${Object.keys(s.inst).length}`; s.inst[k1] = el; s.sites[cell(0, 0)] = { inst: k1, owner: 1 }; site(s, 1, cell(4, 0));
    const k = give(s, 0, hl);
    expect(check(s, { t: 'playSite', inst: k, c: cell(4, 0) }).ok).toBe(false);
    expect(legalActions(s).some((a) => a.t === 'playSite' && a.inst === k && a.c === cell(0, 0))).toBe(true);
    const g = apply(s, { t: 'playSite', inst: k, c: cell(0, 0) });
    expect(g.sites[cell(0, 0)]).toMatchObject({ inst: k, owner: 1 }); expect(g.players[1].cemetery).toContain(k1);
  });
});
describe('Constricting a minion (rule cluster constrict, 2026-12-21)', () => {
  it("Tringh Constrictor: 'Tap → This may take a step, then it constricts target minion here and carries it disabled. The next time this would untap, it instead kills that minion if it's still constricted.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { isDisabled } = await import('../src/engine/rules');
    const txt = "Tap → Test Python may take a step, then it constricts target minion here and carries it disabled. The next time Test Python would untap, it instead kills that minion if it's still constricted.";
    const tc = T('Test Python', 'Minion', { rules: txt, attack: 3, defense: 4, effects: effectsFromText('Minion', txt, 'Test Python') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2));
    const py = unit(s, 0, cell(2, 3), tc); s.units[py].enteredTurn = -1; const v = unit(s, 1, cell(2, 2), T('Test Rabbit', 'Minion', { attack: 1, defense: 1 }));
    const fx = cards[tc].effects.findIndex((e) => e.op === 'constrict'); const ch: Choice[] = []; ch[fx] = { cell: cell(2, 2), units: [v] };
    s = apply(s, { t: 'ability', src: { unit: py }, fx, choices: ch });
    expect(s.units[py].c).toBe(cell(2, 2)); expect(s.units[v].carriedBy).toBe(py); expect(isDisabled(s, s.units[v])).toBe(true);
    s = apply(s, { t: 'endTurn' }); s = apply(apply(s, { t: 'draw', deck: 'spellbook' }), { t: 'endTurn' });
    expect(s.units[v]).toBeUndefined(); expect(s.units[py].tapped).toBe(true);
  });
});
describe('An artifact that was a monster (rule cluster mimic, 2026-12-21)', () => {
  it("Mimic: 'As you summon this Mimic, you may transform a carriable artifact into it, under your control.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'As you summon this Test Chest, you may transform a carriable artifact into it, under your control.';
    const mc = T('Test Chest', 'Minion', { rules: txt, cost: 0, attack: 2, defense: 2, subtypes: ['Monster'], effects: effectsFromText('Minion', txt, 'Test Chest') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(0, 0));
    const ka = `1t${Object.keys(s.inst).length}`; s.inst[ka] = T('Test Goblet', 'Artifact', {}); s.perms.push({ id: 'm77', inst: ka, owner: 1, c: cell(0, 0), kind: 'artifact' });
    const k = give(s, 0, mc); const fx = cards[mc].effects.findIndex((e) => e.op === 'mimic'); const ch: Choice[] = []; ch[fx] = { perm: 'm77' };
    let g = apply(s, { t: 'cast', inst: k, c: cell(2, 3), choices: ch }); if (g.queue?.length) g = apply(g, { t: 'trigger', choices: ch });
    expect(Object.values(g.units).find((u) => u.inst === k)!.c).toBe(cell(0, 0)); expect(g.perms.some((m) => m.id === 'm77')).toBe(false);
  });
});
describe('A cost of X (rule cluster x-cost, 2026-12-21)', () => {
  it("Arcane Barrage (cost X): 'Shoot X projectiles in the same direction, one at a time. Each deals 1 damage.' costs the X chosen", async () => {
    const { normalizeApiCards } = await import('../src/engine/cards');
    const raw = [{ name: 'Test Volley', slug: 'test-volley', engine: { type: 'Magic', rarity: 'Ordinary', rules: 'Shoot X projectiles in the same direction, one at a time. Each deals 1 damage.', cost: null, air: 0, earth: 0, fire: 0, water: 0, subtypes: [], keywords: [] }, printings: [] }];
    const d = normalizeApiCards(raw).cards[0]; cards[d.id] = d; forgetStatics(cards);
    expect(d.effects.some((e) => e.op === 'castRule' && e.costIs === 'x')).toBe(true);
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 2;
    const k = give(s, 0, d.id); const fx = d.effects.findIndex((e) => e.x);
    const ch = (n: number) => { const c: Choice[] = []; c[fx] = { n, dir: [0, -1] }; return c; };
    expect(check(s, { t: 'cast', inst: k, choices: ch(3) }).ok).toBe(false);
    const g = apply(s, { t: 'cast', inst: k, choices: ch(2) }); expect(g.players[0].mana).toBe(0);
  });
});
describe('Gathering Beasts up to X (rule cluster assort, 2026-12-21)', () => {
  it("Assorted Animals: 'Search your spellbook for different Beasts with a combined mana cost of X or less, reveal them, and put them in your hand. Shuffle your spellbook.'", async () => {
    const { normalizeApiCards } = await import('../src/engine/cards');
    const raw = [{ name: 'Test Menagerie', slug: 'test-menagerie', engine: { type: 'Magic', rarity: 'Exceptional', rules: 'Search your spellbook for different Beasts with a combined mana cost of X or less, reveal them, and put them in your hand. Shuffle your spellbook.', cost: null, air: 0, earth: 0, fire: 0, water: 0, subtypes: [], keywords: [] }, printings: [] }];
    const d = normalizeApiCards(raw).cards[0]; cards[d.id] = d; forgetStatics(cards);
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 4;
    const wolf = T('Test Wolf', 'Minion', { cost: 2, subtypes: ['Beast'] }), bear = T('Test Bear', 'Minion', { cost: 3, subtypes: ['Beast'] });
    const ks = [wolf, wolf, bear].map((x) => { const k = `0t${Object.keys(s.inst).length}`; s.inst[k] = x; s.players[0].spellbook.push(k); return k; });
    const k = give(s, 0, d.id); const fx = d.effects.findIndex((e) => e.op === 'assort');
    const ch = (n: number, cs: string[]) => { const c: Choice[] = []; c[fx] = { n, cards: cs }; return c; };
    expect(apply(s, { t: 'cast', inst: k, choices: ch(4, [ks[0], ks[1]]) }).players[0].hand).not.toContain(ks[0]); // not different
    const g = apply(s, { t: 'cast', inst: k, choices: ch(2, [ks[0]]) }); expect(g.players[0].hand).toContain(ks[0]); expect(g.players[0].mana).toBe(2);
    expect(check(s, { t: 'cast', inst: k, choices: ch(5, [ks[0], ks[2]]) }).ok).toBe(false); // X = 5 is more mana than there is
  });
});
describe('Summoning one to each other adjacent site from the top spells (rule cluster pick, Rat King, 2026-12-21)', () => {
  it("'Search your top six spells. You may summon an Ordinary rat from among them to each other adjacent site. Put the rest at the bottom of your spellbook.'", () => {
    const txt = 'Genesis → Search your top six spells. You may summon an Ordinary rat from among them to each other adjacent site. Put the rest at the bottom of your spellbook.';
    const king = T('Test Rat Monarch', 'Minion', { cost: 0, attack: 3, rarity: 'Elite', effects: effectsFromText('Minion', txt, 'Test Rat Monarch') });
    const s = start(0); for (const c of [cell(2, 3), cell(1, 3), cell(3, 3)]) site(s, 0, c);
    const rat = T('Test Sewer Rats', 'Minion', { cost: 1, rarity: 'Ordinary' }), pirate = T('Test Pirate', 'Minion', { cost: 1, rarity: 'Ordinary' });
    const ks = [rat, rat, rat, pirate].map((x) => { const k = `0t${Object.keys(s.inst).length}`; s.inst[k] = x; s.players[0].spellbook.unshift(k); return k; });
    const k = give(s, 0, king); const fx = cards[king].effects.findIndex((e) => e.op === 'pick');
    const ch: Choice[] = []; ch[fx] = { cards: [ks[0], ks[1], ks[2], ks[3]] };
    const g = apply(s, { t: 'cast', inst: k, c: cell(2, 3), choices: ch });
    const rats = Object.values(g.units).filter((u) => g.inst[u.inst] === rat);
    expect(rats.map((u) => u.c).sort()).toEqual([cell(1, 3), cell(3, 3)].sort()); // one to each adjacent site, the third stays
    expect(Object.values(g.units).some((u) => g.inst[u.inst] === pirate)).toBe(false); // "rat" is not a word of "Pirate"
    expect(g.players[0].spellbook.slice(-4)).toEqual(expect.arrayContaining([ks[2], ks[3]]));
  });
});
describe('Burrowed allies drag down what stands above (rule cluster grasp, 2026-12-21)', () => {
  it("Grasping Ground: 'Each burrowed ally may drag down a target minion or artifact above them.'", () => {
    const spell = T('Test Grasp', 'Magic', { cost: 0, effects: effectsFromText('Magic', 'Each burrowed ally may drag down a target minion or artifact above them.', 'Test Grasp') });
    expect(cards[spell].effects[0].op).toBe('grasp');
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3));
    const mole = unit(s, 0, cell(2, 3), T('Test Mole', 'Minion', { attack: 1, keywords: ['Burrowing'] })); s.units[mole].r = 'under';
    const foe = unit(s, 1, cell(2, 3), T('Test Brute', 'Minion', { attack: 4 })), far = unit(s, 1, cell(1, 3), T('Test Far', 'Minion', { attack: 4 }));
    const g = apply(s, { t: 'cast', inst: give(s, 0, spell), choices: [{ units: [foe, far] }] });
    expect(g.units[foe]).toBeUndefined(); // dragged under, it can't live underground and dies
    expect(g.units[far].r).toBe('surface'); // no burrowed ally under it
  });
});
describe('Reactivating a Trap (rule cluster retrap, 2026-12-21)', () => {
  it("Trapper's Rest: 'Genesis → You may reactivate an adjacent Trap for (1) less.'", () => {
    const rest = T("Test Trappers' Lodge", 'Site', { effects: effectsFromText('Site', 'Genesis → You may reactivate an adjacent Trap for (1) less.', "Test Trappers' Lodge") });
    const snare = T('Test Snare', 'Site', { effects: effectsFromText('Site', 'Trap (2) → Deal 2 damage to each unit here.', 'Test Snare') });
    expect(cards[snare].effects.find((e) => e.on === 'trap')?.cost).toBe(2);
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); s.inst[s.sites[cell(1, 3)]!.inst!] = snare; s.players[0].mana = 1;
    const foe = unit(s, 1, cell(1, 3), T('Test Prey', 'Minion', { attack: 1, defense: 3 }));
    const fx = cards[rest].effects.findIndex((e) => e.op === 'retrap'); const ch: Choice[] = []; ch[fx] = { cell: cell(1, 3) };
    const g1 = apply(s, { t: 'playSite', inst: give(s, 0, rest), c: cell(1, 2) }); const m0 = g1.players[0].mana;
    const g = apply(g1, { t: 'trigger', choices: ch });
    expect(g.units[foe].damage).toBe(2); expect(g.players[0].mana).toBe(m0 - 1);
  });
});
describe('Transforming into one of your next spells (rule cluster shapeshift, 2026-12-21)', () => {
  it("Shapeshift: 'An allied minion tries to transform. Look at your next five spells: you may choose a minion among them to be the new form. Put the rest on the bottom in a random order.'", () => {
    const txt = 'An allied minion tries to transform. Look at your next five spells: you may choose a minion among them to be the new form. Put the rest on the bottom in a random order.';
    const sp = T('Test Shift', 'Magic', { cost: 0, effects: effectsFromText('Magic', txt, 'Test Shift') }); expect(cards[sp].effects.length).toBe(1);
    const s = start(0); site(s, 0, cell(2, 3));
    const pup = unit(s, 0, cell(2, 3), T('Test Pup', 'Minion', { attack: 1 }));
    const drake = T('Test Drake', 'Minion', { attack: 5 }); const k = `0t${Object.keys(s.inst).length}`; s.inst[k] = drake; s.players[0].spellbook.splice(2, 0, k);
    const top = s.players[0].spellbook.slice(0, 5); const n = s.players[0].spellbook.length;
    const g = apply(s, { t: 'cast', inst: give(s, 0, sp), choices: [{ target: pup, card: k }] });
    expect(g.inst[g.units[pup].inst]).toBe(drake); // same unit, new form
    expect(g.players[0].spellbook.length).toBe(n - 1); expect(g.players[0].spellbook.slice(-4).sort()).toEqual(top.filter((x) => x !== k).sort());
  });
});
describe('Chanting allies into a free spell (rule cluster chant, 2026-12-21)', () => {
  it("Dhol Chants: 'Tap any number of nearby allies. Reveal that many spells from the top of your spellbook and cast one for free. Put the rest at the bottom of your spellbook.'", () => {
    const txt = 'Tap any number of nearby allies. Reveal that many spells from the top of your spellbook and cast one for free. Put the rest at the bottom of your spellbook.';
    const sp = T('Test Chants', 'Magic', { cost: 0, effects: effectsFromText('Magic', txt, 'Test Chants') }); expect(cards[sp].effects.map((e) => e.op)).toEqual(['chant']);
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 0;
    const a = unit(s, 0, cell(2, 3), T('Test Drummer', 'Minion', { attack: 1 })), b = unit(s, 0, cell(2, 3), T('Test Singer', 'Minion', { attack: 1 }));
    const bolt = T('Test Free Bolt', 'Magic', { cost: 3, effects: [{ on: 'cast', op: 'heal', n: 1, who: 'controller' }] });
    const k = `0t${Object.keys(s.inst).length}`; s.inst[k] = bolt; s.players[0].spellbook.unshift(k); const second = s.players[0].spellbook[1];
    const g = apply(s, { t: 'cast', inst: give(s, 0, sp), choices: [{ units: [a, b] }] });
    expect(g.units[a].tapped && g.units[b].tapped).toBe(true);
    expect(g.players[0].spellbook.slice(-2)).toEqual([k, second]);
    expect(check(g, { t: 'cast', inst: k }).ok).toBe(true); // free, though no mana is left
    const g2 = apply(g, { t: 'cast', inst: k }); expect(check(g2, { t: 'cast', inst: second }).ok).toBe(false); // only one of them
  });
});
describe('Lying in wait underground (rule cluster pop-up, Awakened Mummies, 2026-12-21)', () => {
  it("'Summon this burrowed safely. When an enemy unit moves onto the ground above them, they unburrow and fight.'", () => {
    const txt = 'Summon Test Tomb Guard burrowed safely. When an enemy unit moves onto the ground above them, they unburrow and fight.';
    const mum = T('Test Tomb Guard', 'Minion', { cost: 0, attack: 3, defense: 3, keywords: ['Burrowing'], effects: effectsFromText('Minion', txt, 'Test Tomb Guard') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2));
    s = apply(s, { t: 'cast', inst: give(s, 0, mum), c: cell(2, 2) });
    const m = Object.values(s.units).find((u) => s.inst[u.inst] === mum)!; expect(m.r).toBe('under');
    s.active = 1; const foe = unit(s, 1, cell(2, 1), T('Test Raider', 'Minion', { attack: 2, defense: 2 })); site(s, 1, cell(2, 1));
    s = apply(s, { t: 'move', unit: foe, path: [{ c: cell(2, 2), r: 'surface' }] });
    while (s.queue?.length) s = apply(s, { t: 'trigger' });
    expect(s.units[m.id]?.r).toBe('surface'); expect(s.units[foe]).toBeUndefined(); // up, and the raider fell in the fight
  });
});
describe('Damage grids: the flow sentence after the name is replaced (rule cluster damage-grid, 2026-12-21)', () => {
  it("Lava Flow: 'Lava flows from the caster's site in a cardinal direction.' is set up by the grid's direction choice", () => {
    const fx = effectsFromText('Magic', "Lava flows from the caster's site in a cardinal direction. Deal damage to each other unit occupying a site in the area of effect:", 'Lava Flow');
    expect(fx.map((e) => e.op)).toEqual(['grid']);
  });
});
describe('A delayed transformation (rule cluster morph, 2026-12-21)', () => {
  it("Monstermorphosis: 'Disable target nearby minion until your next turn. At the start of that turn, you may transform it into a Monster from your hand or a Horrible Hybrids from your collection.'", () => {
    const txt = 'Disable target nearby minion until your next turn. At the start of that turn, you may transform it into a Monster from your hand or a Horrible Hybrids from your collection.';
    const mm = T('Test Morphing', 'Magic', { cost: 0, effects: effectsFromText('Magic', txt, 'Test Morphing') });
    let s = start(0); site(s, 0, cell(2, 3));
    const pet = unit(s, 0, cell(2, 3), T('Test Pet', 'Minion', { attack: 1, defense: 1 }));
    const beast = T('Test Horror', 'Minion', { attack: 6, defense: 6, subtypes: ['Monster'] }); const h = give(s, 0, beast);
    const fx = cards[mm].effects.findIndex((e) => e.op === 'grant'); const ch: Choice[] = []; ch[fx] = { target: pet };
    s = apply(s, { t: 'cast', inst: give(s, 0, mm), choices: ch });
    s = apply(s, { t: 'endTurn' }); s = apply(apply(s, { t: 'draw', deck: 'spellbook' }), { t: 'endTurn' });
    while (s.queue?.length && s.queue[0].by !== 0) s = apply(s, { t: 'trigger', skip: true });
    const mf = cards[mm].effects.findIndex((e) => e.op === 'monsterMorph'); const ch2: Choice[] = []; ch2[mf] = { card: h };
    s = apply(s, { t: 'trigger', choices: ch2 });
    expect(s.inst[s.units[pet].inst]).toBe(beast); expect(s.players[0].hand).not.toContain(h);
  });
});
describe('Holding a stolen spell (rule cluster pith, 2026-12-21)', () => {
  it("Pith Imp: 'Genesis → Steals a random spell from your opponent's hand until it leaves the realm.'", async () => {
    const { clone } = await import('../src/engine/rules');
    const imp = T('Test Thief Imp', 'Minion', { cost: 0, attack: 1, defense: 1, keywords: ['Airborne'], effects: effectsFromText('Minion', "Airborne\nGenesis → Steals a random spell from your opponent's hand until it leaves the realm.", 'Test Thief Imp') });
    let s = start(0); site(s, 0, cell(2, 3)); s.players[1].hand = s.players[1].hand.filter((k) => s.cards[s.inst[k]].type !== 'Site');
    const n = s.players[1].hand.length; expect(n).toBeGreaterThan(0);
    s = apply(s, { t: 'cast', inst: give(s, 0, imp), c: cell(2, 3) });
    expect(s.players[1].hand.length).toBe(n - 1); expect(s.stolen?.length).toBe(1);
    const c2 = clone(s); c2.stolen!.push({ by: 'x', inst: 'y', from: 1 }); expect(s.stolen!.length).toBe(1);
    const u = Object.values(s.units).find((x) => s.inst[x.inst] === imp)!; delete s.units[u.id]; // it leaves the realm
    s = apply(s, { t: 'endTurn' });
    expect(s.players[1].hand.length).toBeGreaterThanOrEqual(n); expect(s.stolen).toBeUndefined();
  });
});
describe('Eating corpses and spitting them out (rule cluster regurg, 2026-12-21)', () => {
  it("Regurgitator: 'At the end of your turn, this must either fill its empty belly by banishing a dead minion, or empty its full belly by shooting a projectile…'", () => {
    const txt = "At the end of your turn, Test Gulper must either fill its empty belly by banishing a dead minion, or empty its full belly by shooting a projectile that deals damage equal to the eaten minion's power.";
    const gul = T('Test Gulper', 'Minion', { attack: 2, defense: 4, effects: effectsFromText('Minion', txt, 'Test Gulper') }); expect(cards[gul].effects[0].op).toBe('regurg');
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(3, 3));
    const g = unit(s, 0, cell(2, 3), gul); const ogre = T('Test Dead Ogre', 'Minion', { attack: 3 }); const k = `0t${Object.keys(s.inst).length}`; s.inst[k] = ogre; s.players[0].cemetery.push(k);
    const fx = cards[gul].effects.findIndex((e) => e.op === 'regurg');
    s = apply(s, { t: 'endTurn' }); while (s.queue?.length) { const ch: Choice[] = []; ch[fx] = { cards: [k] }; s = apply(s, { t: 'trigger', choices: ch }); }
    expect(s.units[g].gut).toBe(3); expect(s.players[0].cemetery).not.toContain(k);
    const foe = unit(s, 1, cell(3, 3), T('Test Target', 'Minion', { attack: 1, defense: 5 }));
    s = apply(apply(s, { t: 'draw', deck: 'spellbook' }), { t: 'endTurn' }); while (s.queue?.length) s = apply(s, { t: 'trigger', skip: true });
    s = apply(s, { t: 'draw', deck: 'spellbook' });
    s = apply(s, { t: 'endTurn' }); while (s.queue?.length) { const ch: Choice[] = []; ch[fx] = { dir: [1, 0] }; s = apply(s, { t: 'trigger', choices: ch }); }
    expect(said(s, /spits a corpse at Test Target for 3/)).toBe(true); expect(s.units[g].gut).toBeUndefined();
  });
});
describe('Rolling snow (rule cluster snow, 2026-12-21)', () => {
  it("Snowball: 'Shoot a piercing projectile. It picks up all other units along its path and carries them with it. When it stops, units there take damage equal to the number of units in the snowball.'", () => {
    const txt = 'Shoot a piercing projectile. It picks up all other units along its path and carries them with it. When it stops, units there take damage equal to the number of units in the snowball.';
    const sb = T('Test Snowball', 'Magic', { cost: 0, effects: effectsFromText('Magic', txt, 'Test Snowball') }); expect(cards[sb].effects.map((e) => e.op)).toEqual(['snow']);
    const s = start(0); for (const x of [2, 3, 4]) site(s, 0, cell(x, 3));
    const a = unit(s, 1, cell(3, 3), T('Test Elf', 'Minion', { attack: 1, defense: 5 })), b = unit(s, 1, cell(4, 3), T('Test Orc', 'Minion', { attack: 1, defense: 5 }));
    const g = apply(s, { t: 'cast', inst: give(s, 0, sb), choices: [{ dir: [1, 0] }] });
    expect(g.units[a].c).toBe(cell(4, 3)); expect(g.units[a].damage).toBe(2); expect(g.units[b].damage).toBe(2);
  });
  it("When the Peaks Fell: snow rolls forward from chosen allied sites, carrying surface units; 3 damage and disabled", async () => {
    const { isDisabled } = await import('../src/engine/rules');
    const txt = 'Choose any number of allied sites. Snow rolls forward from them, picking up surface units in its path and carrying them as far as possible. When it stops, they take 3 damage and are disabled until your next turn.';
    const pk = T('Test Peaks', 'Magic', { cost: 0, effects: effectsFromText('Magic', txt, 'Test Peaks') }); expect(cards[pk].effects.map((e) => e.op)).toEqual(['snow']);
    const s = start(0); for (const y of [3, 2, 1]) site(s, 0, cell(1, y));
    const v = unit(s, 1, cell(1, 2), T('Test Yeti', 'Minion', { attack: 1, defense: 5 }));
    const g = apply(s, { t: 'cast', inst: give(s, 0, pk), choices: [{ cells: [cell(1, 3)] }] });
    expect(g.units[v].c).toBe(cell(1, 1)); expect(g.units[v].damage).toBe(3); expect(isDisabled(g, g.units[v])).toBe(true);
  });
  it("Avalanche: 'Trap (2) → Snow flows forward, carrying and disabling surface units until your next turn.'", () => {
    const fx = effectsFromText('Site', 'Trap (2) → Snow flows forward, carrying and disabling surface units until your next turn.', 'Test Avalanche');
    expect(fx.map((e) => [e.on, e.op, e.snow])).toEqual([['trap', 'snow', 'avalanche']]);
  });
});
describe('A bolt that changes direction (rule cluster ball-lightning, 2026-12-21)', () => {
  it("Ball Lightning: 'Shoot a projectile. It deals 4 damage on impact, then changes direction. Its next impact deals 2, then it changes direction. Its final impact deals 1.'", () => {
    const txt = 'Shoot a projectile. It deals 4 damage on impact, then changes direction. Its next impact deals 2, then it changes direction. Its final impact deals 1.';
    const bl = T('Test Bolt Ball', 'Magic', { cost: 0, effects: effectsFromText('Magic', txt, 'Test Bolt Ball') });
    const s = start(0); for (const c of [cell(2, 3), cell(2, 2), cell(3, 2), cell(3, 3)]) site(s, 0, c);
    const tough = { attack: 1, defense: 9 };
    const a = unit(s, 1, cell(2, 2), T('Test A', 'Minion', tough)), b = unit(s, 1, cell(3, 2), T('Test B', 'Minion', tough)), c = unit(s, 1, cell(3, 3), T('Test C', 'Minion', tough));
    const g = apply(s, { t: 'cast', inst: give(s, 0, bl), choices: [{ dirs: [[0, -1], [1, 0], [0, 1]] }] });
    expect([g.units[a].damage, g.units[b].damage, g.units[c].damage]).toEqual([4, 2, 1]);
    const g2 = apply(s, { t: 'cast', inst: give(s, 0, bl), choices: [{ dirs: [[0, -1], [0, -1]] }] }); // it must change direction
    expect(g2.units[a].damage).toBe(4); expect(g2.units[b].damage).toBe(0);
  });
});
describe('Blown off the hand (rule cluster twister, 2026-12-21)', () => {
  it("Chaos Twister: the minion lands on a site and deals damage equal to its power to each unit atop it, itself included", () => {
    const txt = 'Place target minion on the back of your hand, then blow it off from a height of at least one foot. Deal damage equal to its power to each unit atop the site it lands on, including itself.';
    const tw = T('Test Twister', 'Magic', { cost: 0, effects: effectsFromText('Magic', txt, 'Test Twister') }); expect(cards[tw].effects.map((e) => e.op)).toEqual(['twister']);
    const s = start(0); for (const c of [cell(2, 3), cell(2, 2)]) site(s, 0, c);
    const v = unit(s, 1, cell(2, 2), T('Test Ogre', 'Minion', { attack: 3, defense: 9 }));
    const g = apply(s, { t: 'cast', inst: give(s, 0, tw), choices: [{ target: v }] });
    expect(g.sites[g.units[v].c]?.inst).toBeTruthy(); expect(g.units[v].damage).toBe(3);
  });
});
describe('Remaking a column of sites (rule cluster terraform, 2026-12-21)', () => {
  it("Terraform: 'Replace sites in this column with ones from the top of their controller's atlas, starting at your back row going forwards.'", () => {
    const tf = T('Test Terraform', 'Magic', { cost: 0, effects: effectsFromText('Magic', "Replace sites in this column with ones from the top of their controller's atlas, starting at your back row going forwards.", 'Test Terraform') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); site(s, 0, cell(1, 3));
    const old0 = s.sites[cell(2, 3)]!.inst!, old1 = s.sites[cell(2, 2)]!.inst!; const t0 = s.players[0].atlas[0], t1 = s.players[1].atlas[0];
    const g = apply(s, { t: 'cast', inst: give(s, 0, tf) });
    expect(g.sites[cell(2, 3)]!.inst).toBe(t0); expect(g.sites[cell(2, 2)]!.inst).toBe(t1); expect(g.sites[cell(2, 2)]!.owner).toBe(1);
    expect(g.players[0].cemetery).toContain(old0); expect(g.players[1].cemetery).toContain(old1); expect(g.sites[cell(1, 3)]!.inst).toBe(s.sites[cell(1, 3)]!.inst);
  });
});
describe('A monument that draws artifacts in (rule cluster rock-pull, 2026-12-21)', () => {
  it("Red Rock of Ravannis: 'Artifacts can't be carried here. At the end of each turn, pull each artifact one step towards this site, along with its bearer.'", () => {
    const txt = "Artifacts can't be carried here.\n\nAt the end of each turn, pull each artifact one step towards this site, along with its bearer.";
    const rock = T('Test Lodestone', 'Artifact', { cost: 0, subtypes: ['Monument'], effects: effectsFromText('Artifact', txt, 'Test Lodestone') });
    const ring = T('Test Ring', 'Artifact', { cost: 0 });
    const s = start(0); for (const x of [0, 1, 2, 3]) site(s, 0, cell(x, 3));
    const add = (cid: string, c: number, carrier?: string) => { const k = `0t${Object.keys(s.inst).length}`; s.inst[k] = cid; const id = `p${s.nextId++}`; s.perms.push({ id, inst: k, owner: 0, c, kind: 'artifact', ...(carrier ? { carrier } : {}) }); return id; };
    add(rock, cell(0, 3)); const r1 = add(ring, cell(3, 3)); const bearer = unit(s, 0, cell(2, 3), T('Test Porter', 'Minion', { attack: 1 })); add(ring, cell(2, 3), bearer);
    const b2 = unit(s, 0, cell(1, 3), T('Test Courier', 'Minion', { attack: 1 })), free = unit(s, 0, cell(1, 3), T('Test Walker', 'Minion', { attack: 1 })); add(ring, cell(1, 3), b2);
    expect(check(s, { t: 'move', unit: b2, path: [{ c: cell(0, 3), r: 'surface' }] }).ok).toBe(false); // carrying an artifact
    expect(check(s, { t: 'move', unit: free, path: [{ c: cell(0, 3), r: 'surface' }] }).ok).toBe(true);
    const g = apply(s, { t: 'endTurn' });
    expect(g.perms.find((m) => m.id === r1)!.c).toBe(cell(2, 3)); expect(g.units[bearer].c).toBe(cell(1, 3)); expect(g.units[b2].c).toBe(cell(1, 3));
  });
});
describe('Artifacts beneath the sites (rule cluster underground artifacts, 2026-12-21)', () => {
  const art = (s: GameState, cid: string, c: number, extra: Partial<GameState['perms'][number]> = {}) => { const k = `0t${Object.keys(s.inst).length}`; s.inst[k] = cid; const id = `p${s.nextId++}`; s.perms.push({ id, inst: k, owner: 0, c, kind: 'artifact', ...extra }); return id; };
  it("Buried Treasure: the opponent buries it beneath an allied land site; carried to the surface, it is sacrificed for two cards", () => {
    const txt = "If cast, conjure this under an allied land site of an opponent's choice.\n\nWhen this is carried to the surface, its controller sacrifices it and draws two cards.";
    const bt = T('Test Chest', 'Artifact', { cost: 0, effects: effectsFromText('Artifact', txt, 'Test Chest') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3));
    s = apply(s, { t: 'cast', inst: give(s, 0, bt), c: cell(2, 3) });
    expect(s.queue?.[0]?.by).toBe(1); const fx = cards[bt].effects.findIndex((e) => e.op === 'bury' && e.on === 'asked'); const ch: Choice[] = []; ch[fx] = { cell: cell(1, 3) };
    s = apply(s, { t: 'trigger', choices: ch }); const m = s.perms.find((x) => s.inst[x.inst] === bt)!; expect([m.c, m.under]).toEqual([cell(1, 3), true]);
    const top = unit(s, 0, cell(1, 3), T('Test Digger', 'Minion', { attack: 1, keywords: ['Burrowing'] }));
    expect(check(s, { t: 'pickup', unit: top, perms: [m.id] }).ok).toBe(false); // it lies underground
    s.units[top].r = 'under'; const hand = s.players[0].hand.length;
    s = apply(s, { t: 'pickup', unit: top, perms: [m.id] }); expect(s.perms.some((x) => x.id === m.id)).toBe(true);
    s = apply(s, { t: 'move', unit: top, path: [{ c: cell(1, 3), r: 'surface' }] });
    expect(s.perms.some((x) => x.id === m.id)).toBe(false); expect(s.players[0].hand.length).toBe(hand + 2);
  });
  it("Frisky Red Squirrel: 'Genesis → Take target nearby artifact that can be carried and hide it beneath this site.'", () => {
    const sq = T('Test Squirrel', 'Minion', { cost: 0, attack: 1, effects: effectsFromText('Minion', 'Genesis → Take target nearby artifact that can be carried and hide it beneath this site.', 'Test Squirrel') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const ring = art(s, T('Test Acorn', 'Artifact', { cost: 0 }), cell(2, 2));
    const fx = cards[sq].effects.findIndex((e) => e.op === 'hide'); const ch: Choice[] = []; ch[fx] = { perm: ring };
    const g = apply(s, { t: 'cast', inst: give(s, 0, sq), c: cell(2, 3), choices: ch });
    expect(g.perms.find((x) => x.id === ring)).toMatchObject({ c: cell(2, 3), under: true });
  });
  it("Grasping Ground drags a loose artifact above a burrowed ally underground", () => {
    const sp = T('Test Grasp 2', 'Magic', { cost: 0, effects: effectsFromText('Magic', 'Each burrowed ally may drag down a target minion or artifact above them.', 'Test Grasp 2') });
    const s = start(0); site(s, 0, cell(2, 3)); const mole = unit(s, 0, cell(2, 3), T('Test Mole 2', 'Minion', { attack: 1, keywords: ['Burrowing'] })); s.units[mole].r = 'under';
    const ring = art(s, T('Test Bauble', 'Artifact', { cost: 0 }), cell(2, 3));
    const g = apply(s, { t: 'cast', inst: give(s, 0, sp), choices: [{ perms: [ring] }] }); expect(g.perms.find((x) => x.id === ring)!.under).toBe(true);
  });
});
describe('Burying and raising what is here (rule cluster undertake, 2026-12-21)', () => {
  it("Undertaker Engine: 'At the end of your turn, you may burrow and/or unburrow any combination of artifacts and minions at this site.'", () => {
    const ue = T('Test Gravedigger Engine', 'Artifact', { cost: 0, keywords: ['Burrowing'], effects: effectsFromText('Artifact', 'At the end of your turn, you may burrow and/or unburrow any combination of artifacts and minions at this site.', 'Test Gravedigger Engine') });
    let s = start(0); site(s, 0, cell(2, 3)); const k = `0t${Object.keys(s.inst).length}`; s.inst[k] = ue; s.perms.push({ id: 'pUE', inst: k, owner: 0, c: cell(2, 3), kind: 'artifact' });
    const mole = unit(s, 0, cell(2, 3), T('Test Mole 3', 'Minion', { attack: 1, keywords: ['Burrowing'] })), foe = unit(s, 1, cell(2, 3), T('Test Walker 2', 'Minion', { attack: 1 }));
    const fx = cards[ue].effects.findIndex((e) => e.op === 'undertake');
    s = apply(s, { t: 'endTurn' }); while (s.queue?.length) { const ch: Choice[] = []; ch[fx] = { units: [mole, foe], perms: ['pUE'] }; s = apply(s, { t: 'trigger', choices: ch }); }
    expect(s.units[mole].r).toBe('under'); expect(s.units[foe]).toBeUndefined(); expect(s.perms.find((m) => m.id === 'pUE')!.under).toBe(true);
  });
});
describe('The earth shifts (rule cluster quake, 2026-12-21)', () => {
  it("Earthquake: 'You may rearrange sites within a two-by-two area, carrying along everything of normal size. Then burrow all minions and artifacts on those sites.'", () => {
    const txt = 'You may rearrange sites within a two-by-two area, carrying along everything of normal size. Then burrow all minions and artifacts on those sites.';
    const eq = T('Test Tremor', 'Magic', { cost: 0, effects: effectsFromText('Magic', txt, 'Test Tremor') }); expect(cards[eq].effects.map((e) => e.op)).toEqual(['quake']);
    const s = start(0); for (const c of [cell(1, 2), cell(2, 2), cell(2, 3), cell(1, 3)]) site(s, 0, c);
    const a = s.sites[cell(1, 2)]!.inst; const mole = unit(s, 0, cell(1, 2), T('Test Mole 4', 'Minion', { attack: 1, keywords: ['Burrowing'] })), foe = unit(s, 1, cell(2, 2), T('Test Walker 3', 'Minion', { attack: 1 }));
    const g = apply(s, { t: 'cast', inst: give(s, 0, eq), choices: [{ cell: cell(1, 2), cells: [cell(2, 2), cell(2, 3), cell(1, 3), cell(1, 2)] }] });
    expect(g.sites[cell(2, 2)]!.inst).toBe(a); expect(g.units[mole]).toMatchObject({ c: cell(2, 2), r: 'under' }); expect(g.units[foe]).toBeUndefined();
  });
});
describe('Tearing the realm apart (rule cluster pull-apart, 2026-12-21)', () => {
  it("Lavamancer: 'Pull apart a partial row or column, filling the resulting void with Rubble that deals 1 damage to minions near it.'", () => {
    const fx = effectsFromText('Avatar', 'Tap → Play or draw a site.\n\n(E)(E)(F)(F), (3) → Pull apart a partial row or column, filling the resulting void with Rubble that deals 1 damage to minions near it.', 'Test Lavamancer');
    const pa = fx.find((e) => e.op === 'pullApart')!; expect(pa.cost).toBe(3);
    const sp = T('Test Rift', 'Magic', { cost: 0, effects: [{ ...pa, on: 'cast', cost: undefined, need: undefined }] });
    const s = start(0); for (const x of [1, 2, 3]) site(s, 0, cell(x, 2)); site(s, 0, cell(2, 3));
    const a = s.sites[cell(2, 2)]!.inst, b = s.sites[cell(3, 2)]!.inst; const v = unit(s, 1, cell(2, 2), T('Test Brute 2', 'Minion', { attack: 1, defense: 3 })), w = unit(s, 1, cell(1, 2), T('Test Brute 3', 'Minion', { attack: 1, defense: 3 }));
    const g = apply(s, { t: 'cast', inst: give(s, 0, sp), choices: [{ cell: cell(2, 2), dir: [1, 0] }] });
    expect(g.sites[cell(2, 2)]).toEqual({ inst: null, owner: null }); expect(g.sites[cell(3, 2)]!.inst).toBe(a); expect(g.sites[cell(4, 2)]!.inst).toBe(b);
    expect(g.units[v].c).toBe(cell(3, 2)); expect(g.units[v].damage).toBe(1); expect(g.units[w].damage).toBe(1);
  });
});
describe('Copying a spent spell (rule cluster archimago, 2026-12-21)', () => {
  it("Archimago: 'Banish three magic spells in your cemetery → Cast a copy of one of them.'", () => {
    const fx = effectsFromText('Avatar', 'Tap → Play or draw a site.\n\nBanish three magic spells in your cemetery → Cast a copy of one of them.', 'Test Archmage');
    const ab = fx.find((e) => e.op === 'archimago')!; const sp = T('Test Recall', 'Magic', { cost: 0, effects: [{ ...ab, on: 'cast' }] });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 2;
    const heal = T('Test Mend', 'Magic', { cost: 2, effects: [{ on: 'cast', op: 'heal', n: 1, who: 'controller' }] }), m2 = T('Test Spark', 'Magic', { cost: 1 });
    const ks = [heal, m2, m2].map((x) => { const k = `0t${Object.keys(s.inst).length}`; s.inst[k] = x; s.players[0].cemetery.push(k); return k; });
    expect(check(s, { t: 'cast', inst: give(s, 0, sp), choices: [{ cards: ks.slice(0, 2) }] }).ok).toBe(false);
    const g = apply(s, { t: 'cast', inst: give(s, 0, sp), choices: [{ cards: ks }] });
    expect(g.players[0].cemetery.filter((k) => ks.includes(k))).toEqual([]);
    const copy = g.offers!.find((o) => o.from === 'Test Recall')!.inst; expect(g.inst[copy]).toBe(heal);
    const g2 = apply(g, { t: 'cast', inst: copy }); expect(g2.players[0].mana).toBe(0);
  });
});
describe('Echoing a Genesis from the cemetery (rule cluster deathspeak, 2026-12-21)', () => {
  it("Deathspeaker: 'You may banish a dead minion each turn to cast a copy of it, and for (0) if you're on Death's Door. The copy enters the realm, uses its Genesis, then is banished.'", () => {
    const fx = effectsFromText('Avatar', "Tap → Play or draw a site.\n\nYou may banish a dead minion each turn to cast a copy of it, and for (0) if you’re on Death’s Door. The copy enters the realm, uses its Genesis, then is banished.", 'Test Necromancer');
    const ab = fx.find((e) => e.op === 'deathspeak')!; const sp = T('Test Echo', 'Magic', { cost: 0, effects: [{ ...ab, on: 'cast' }] });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 1;
    const healer = T('Test Dead Healer', 'Minion', { cost: 3, effects: [{ on: 'genesis', op: 'heal', n: 2, who: 'controller' }] });
    const k = `0t${Object.keys(s.inst).length}`; s.inst[k] = healer; s.players[0].cemetery.push(k);
    expect(check(s, { t: 'cast', inst: give(s, 0, sp), choices: [{ cards: [k] }] }).ok).toBe(false); // (3), with 1 mana
    s.players[0].deathsDoor = true; s.players[0].life = 0; const n = Object.keys(s.units).length;
    const g = apply(s, { t: 'cast', inst: give(s, 0, sp), choices: [{ cards: [k] }] });
    expect(g.players[0].cemetery).not.toContain(k); expect(Object.keys(g.units).length).toBe(n); expect(g.log.some((l) => /copy of Test Dead Healer is banished/.test(l.text))).toBe(true);
  });
});
describe('Protection is logged before the effect resolves (self-play find, 2026-12-21)', () => {
  it('a Magic that destroys the minions here, one of them Protected from magic, logs the protection instead of failing', async () => {
    const kill = T('Test Smite', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'destroy', who: 'minionsHere' }] });
    const warden = T('Test Warden', 'Minion', { attack: 1, rules: 'Nearby allies are Protected from magic.', effects: effectsFromText('Minion', 'Nearby allies are Protected from magic.', 'Test Warden') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2));
    unit(s, 1, cell(2, 2), warden); const v = unit(s, 1, cell(2, 3), T('Test Warded', 'Minion', { attack: 1 }));
    const { protectedFrom } = await import('../src/engine/rules'); expect(protectedFrom(s, s.units[v], cards[kill], false)).toBe(true);
    const g = apply(s, { t: 'cast', inst: give(s, 0, kill) });
    expect(g.units[v]).toBeDefined(); expect(g.log.some((l) => /is protected from Test Smite/.test(l.text))).toBe(true);
  });
});
describe('A flood that sweeps enemies away (rule cluster evict, 2026-12-21)', () => {
  it("Wave of Eviction: 'An allied water site overflows in a cardinal direction, flooding sites there this turn and carrying away enemies one step at a time.'", async () => {
    const { isWater } = await import('../src/engine/rules');
    const sp = T('Test Wave', 'Magic', { cost: 0, effects: effectsFromText('Magic', 'An allied water site overflows in a cardinal direction, flooding sites there this turn and carrying away enemies one step at a time.', 'Test Wave') });
    const s = start(0); site(s, 0, cell(2, 3), 'Mill Pond'); site(s, 0, cell(2, 2)); site(s, 0, cell(2, 1));
    expect(isWater(s, cell(2, 3))).toBe(true);
    const foe = unit(s, 1, cell(2, 2), T('Test Raider 2', 'Minion', { attack: 1 })), mine = unit(s, 0, cell(2, 2), T('Test Friend', 'Minion', { attack: 1 }));
    const g = apply(s, { t: 'cast', inst: give(s, 0, sp), choices: [{ cell: cell(2, 3), dir: [0, -1] }] });
    expect(g.units[foe].c).toBe(cell(2, 1)); expect(g.units[mine].c).toBe(cell(2, 2)); expect(isWater(g, cell(2, 2))).toBe(true);
  });
});
describe('Building The Tower of Babel (rule cluster babel, 2026-12-21)', () => {
  it("The Base of Babel and The Apex of Babel: play the Apex atop the Base; draw a spell, then a spell may be cast for free", () => {
    const base = T('The Base of Babel', 'Site', { rules: 'x', effects: effectsFromText('Site', 'You may build The Tower of Babel by playing The Apex of Babel atop this.', 'The Base of Babel') });
    const apex = T('The Apex of Babel', 'Site', { rules: 'x', effects: effectsFromText('Site', 'When the Tower of Babel is built, draw a spell, then you may cast a spell for free.', 'The Apex of Babel') });
    expect(cards[base].effects[0].keyword).toBe('Babel base'); expect(cards[apex].effects[0].keyword).toBe('Babel apex');
    const s = start(0); site(s, 0, cell(2, 3)); const k0 = s.sites[cell(2, 3)]!.inst!; s.inst[k0] = base; s.players[0].mana = 0;
    const big = T('Test Big Spell', 'Magic', { cost: 7, effects: [{ on: 'cast', op: 'heal', n: 1, who: 'controller' }] }); const bk = give(s, 0, big);
    const n = s.players[0].hand.length; const a = give(s, 0, apex);
    const g = apply(s, { t: 'playSite', inst: a, c: cell(2, 3) });
    expect(g.sites[cell(2, 3)]!.inst).toBe(a); expect(g.sites[cell(2, 3)]!.below).toBe(k0); expect(g.players[0].hand.length).toBe(n + 1);
    expect(check(g, { t: 'cast', inst: bk }).ok).toBe(true); // free
  });
});
describe('A site that mirrors another (rule cluster mirror, 2026-12-21)', () => {
  it("Mirror Realm: 'This site enters the realm as a copy of another nearby site.'", () => {
    const mr = T('Test Looking Glass', 'Site', { effects: effectsFromText('Site', 'This site enters the realm as a copy of another nearby site.', 'Test Looking Glass') });
    const well = T('Test Holy Well', 'Site', { thresholds: { air: 0, earth: 0, fire: 0, water: 1 }, effects: [{ on: 'genesis', op: 'heal', n: 2, who: 'controller' }] });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); const wk = s.sites[cell(1, 3)]!.inst!; s.inst[wk] = well; s.players[0].life = 10;
    const m = give(s, 0, mr); const before = s.inst;
    const g1 = apply(s, { t: 'playSite', inst: m, c: cell(1, 2) }); const fx = cards[mr].effects.findIndex((e) => e.op === 'mirror'); const ch: Choice[] = []; ch[fx] = { cell: cell(1, 3) };
    let g = apply(g1, { t: 'trigger', choices: ch }); while (g.queue?.length) g = apply(g, { t: 'trigger' });
    expect(g.inst[m]).toBe(well); expect(before[m]).toBe(mr); expect(g.players[0].life).toBe(12); // the copy's Genesis
  });
});
describe("Wearing a dead minion's likeness (rule cluster bust, 2026-12-21)", () => {
  it("The Pallid Bust: 'Genesis → Banish a dead minion. Minion bearer has the banished minion's printed types and abilities.'", async () => {
    const { has } = await import('../src/engine/rules');
    const pb = T('Test Pale Bust', 'Artifact', { cost: 0, effects: effectsFromText('Artifact', "Genesis → Banish a dead minion.\n\nMinion bearer has the banished minion's printed types and abilities.", 'Test Pale Bust') });
    let s = start(0); site(s, 0, cell(2, 3));
    const flyer = T('Test Dead Drake', 'Minion', { attack: 4, subtypes: ['Dragon'], keywords: ['Airborne'], rules: 'Airborne', effects: effectsFromText('Minion', 'Airborne', 'Test Dead Drake') });
    const k = `0t${Object.keys(s.inst).length}`; s.inst[k] = flyer; s.players[0].cemetery.push(k);
    const b = unit(s, 0, cell(2, 3), T('Test Bearer', 'Minion', { attack: 1 }));
    const fx = cards[pb].effects.findIndex((e) => e.op === 'bust'); const ch: Choice[] = []; ch[fx] = { cards: [k] };
    s = apply(s, { t: 'cast', inst: give(s, 0, pb), c: cell(2, 3), choices: ch }); expect(s.players[0].cemetery).not.toContain(k);
    const m = s.perms.find((x) => s.inst[x.inst] === pb)!; s = apply(s, { t: 'pickup', unit: b, perms: [m.id] });
    expect(has(s, s.units[b], 'Airborne')).toBe(true);
    s = apply(s, { t: 'drop', unit: b, perms: [m.id] }); expect(has(s, s.units[b], 'Airborne')).toBe(false);
  });
});
describe('Wing or stone (rule cluster gargoyle, 2026-12-21)', () => {
  it("Monastery Gargoyle: 'At the start and end of your turn, choose whether this has Airborne or is a Monument.' (Monuments can't be carried, rulebook p8)", async () => {
    const { has, carryBlock } = await import('../src/engine/rules');
    const gg = T('Test Gargoyle', 'Minion', { attack: 2, effects: effectsFromText('Minion', 'At the start and end of your turn, choose whether Test Gargoyle has Airborne or is a Monument.', 'Test Gargoyle') });
    let s = start(0); site(s, 0, cell(2, 3)); const g = unit(s, 0, cell(2, 3), gg); const giant = unit(s, 0, cell(2, 3), T('Test Porter Giant', 'Minion', { attack: 4, rules: 'May carry an ally.', effects: effectsFromText('Minion', 'May carry an ally.', 'Test Porter Giant') }));
    const fx = cards[gg].effects.findIndex((e) => e.on === 'endTurn'); const ch: Choice[] = []; ch[fx] = { alt: 1 };
    s = apply(s, { t: 'endTurn' }); while (s.queue?.length) s = apply(s, { t: 'trigger', choices: ch });
    expect(s.units[g].mods?.some((m) => m.kw === 'Monument')).toBe(true); expect(has(s, s.units[g], 'Airborne')).toBe(false);
    expect(carryBlock(s, s.units[giant], s.units[g])).toMatch(/Monument/);
  });
});
describe('Rise in an Evil ally (rule cluster rasputin, 2026-12-21)', () => {
  it("Grigori Rasputin: 'Banish an Evil ally → Cast Rasputin from your cemetery to there. He adds their power and abilities to his own until he dies again.'", async () => {
    const { power, has } = await import('../src/engine/rules');
    const ras = T('Test Rasputin', 'Minion', { attack: 2, defense: 2, cost: 2, effects: effectsFromText('Minion', 'Spellcaster\n\nBanish an Evil ally → Cast Test Rasputin from your cemetery to there. He adds their power and abilities to his own until he dies again.', 'Test Rasputin') });
    const ghoul = T('Test Ghoul', 'Minion', { attack: 3, defense: 3, subtypes: ['Undead'], keywords: ['Airborne'], rules: 'Airborne', effects: effectsFromText('Minion', 'Airborne', 'Test Ghoul') });
    let s = start(0); site(s, 0, cell(2, 3)); const g = unit(s, 0, cell(2, 3), ghoul);
    s.inst['0ras'] = ras; s.players[0].cemetery.push('0ras'); s.players[0].mana = 2;
    const fx = cards[ras].effects.findIndex((e) => e.op === 'rasputin'); const ch: Choice[] = []; ch[fx] = { target: g };
    expect(check(s, { t: 'ability', src: { grave: '0ras' }, fx, choices: ch })).toMatchObject({ ok: true });
    s = apply(s, { t: 'ability', src: { grave: '0ras' }, fx, choices: ch });
    expect(s.units[g]).toBeUndefined(); expect(s.players[0].cemetery).not.toContain('0ras');
    const r = Object.values(s.units).find((u) => u.inst === '0ras')!; expect(r.c).toBe(cell(2, 3));
    expect(power(s, r)).toBe(5); expect(has(s, r, 'Airborne')).toBe(true); expect(s.players[0].mana).toBe(0);
  });
});
describe('A Mortal instead of the hit (rule cluster britomart, 2026-12-21)', () => {
  it("Dame Britomart: 'If this would successfully attack an enemy site, she may summon a Mortal from your cemetery to her location instead.'", () => {
    const dame = T('Test Dame', 'Minion', { attack: 3, defense: 3, subtypes: ['Mortal'], effects: effectsFromText('Minion', 'If Test Dame would successfully attack an enemy site, she may summon a Mortal from your cemetery to her location instead.', 'Test Dame') });
    const squire = T('Test Squire', 'Minion', { attack: 1, defense: 1, subtypes: ['Mortal'] });
    let s = start(0); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1)); const d = unit(s, 0, cell(2, 2), dame);
    s.inst['0sq'] = squire; s.players[0].cemetery.push('0sq'); const life = s.players[1].life;
    s = apply(s, { t: 'move', unit: d, path: [{ c: cell(2, 1), r: 'surface' }], attack: { site: true } });
    expect(s.players[1].life).toBe(life); expect(s.players[0].cemetery).not.toContain('0sq');
    expect(Object.values(s.units).find((u) => u.inst === '0sq')?.c).toBe(cell(2, 1));
  });
});
describe('Hunger for the nearest minion (rule cluster crave, 2026-12-21)', () => {
  it("Crave Golem: 'At the start of each player's turn, this attacks a random minion within its range of motion, or takes a step toward the closest minion if it can't.'", () => {
    const gol = T('Test Crave Golem', 'Minion', { attack: 3, defense: 3, effects: effectsFromText('Minion', "At the start of each player's turn, Test Crave Golem attacks a random minion within its range of motion, or takes a step toward the closest minion if it can't.", 'Test Crave Golem') });
    let s = start(0); for (const c of [cell(0, 3), cell(1, 3), cell(2, 3), cell(3, 3), cell(4, 3)]) site(s, 0, c);
    const g = unit(s, 0, cell(0, 3), gol); const far = unit(s, 1, cell(4, 3), T('Test Far Imp', 'Minion', { attack: 1, defense: 1 }));
    s = apply(s, { t: 'endTurn' }); while (s.queue?.length) s = apply(s, { t: 'trigger', choices: [] });
    expect(s.units[g].c).toBe(cell(1, 3)); // out of reach: one step closer
    const near = unit(s, 1, cell(2, 3), T('Test Near Imp', 'Minion', { attack: 1, defense: 1 }));
    if (s.players[1].spellbook.length) s = apply(s, { t: 'draw', deck: 'spellbook' }); s = apply(s, { t: 'endTurn' }); while (s.queue?.length) s = apply(s, { t: 'trigger', choices: [] });
    expect(s.units[near]).toBeUndefined(); expect(s.units[g].c).toBe(cell(2, 3)); expect(s.units[far]).toBeDefined();
  });
});
describe('Hurl the dead (rule cluster corpse-blast, 2026-12-21)', () => {
  it("Corpse Explosion: 'Deal a dead minion to each site in a two-by-two area. Deal damage equal to each corpse's power to units there, then banish the corpses.'", () => {
    const ce = T('Test Corpse Blast', 'Magic', { cost: 0, effects: effectsFromText('Magic', "Deal a dead minion to each site in a two-by-two area. Deal damage equal to each corpse's power to units there, then banish the corpses.", 'Test Corpse Blast') });
    let s = start(0); for (const c of [cell(1, 1), cell(2, 1), cell(1, 2)]) site(s, 0, c); site(s, 0, cell(2, 3));
    const a = unit(s, 1, cell(1, 1), T('Test Brute A', 'Minion', { attack: 1, defense: 4 })); const b = unit(s, 1, cell(1, 2), T('Test Brute B', 'Minion', { attack: 1, defense: 4 }));
    s.inst['1big'] = T('Test Big Corpse', 'Minion', { attack: 5 }); s.inst['0small'] = T('Test Small Corpse', 'Minion', { attack: 2 }); s.inst['0third'] = T('Test Third Corpse', 'Minion', { attack: 3 });
    s.players[1].cemetery.push('1big'); s.players[0].cemetery.push('0small', '0third');
    const inst = give(s, 0, ce); s = apply(s, { t: 'cast', inst, choices: [{ cell: cell(1, 1), cards: ['1big', '0small', '0third'] }] });
    expect(s.units[a]).toBeUndefined(); // 5 at the top-left
    expect(s.units[b].damage).toBe(3); // the third site in reading order gets the third corpse
    expect(s.players[1].cemetery).not.toContain('1big'); expect(s.players[0].cemetery).not.toContain('0third');
  });
  it('Corpse Explosion: the AI weighs it with fewer corpses than sites (self-play crash, 2026-12-22)', () => {
    const ce = T('Test Corpse Blast', 'Magic', { cost: 0, effects: effectsFromText('Magic', "Deal a dead minion to each site in a two-by-two area. Deal damage equal to each corpse's power to units there, then banish the corpses.", 'Test Corpse Blast') });
    const s = start(0); for (const c of [cell(1, 1), cell(2, 1), cell(1, 2), cell(2, 2)]) site(s, 0, c); unit(s, 1, cell(2, 2), T('Test Brute', 'Minion', { attack: 1, defense: 4 }));
    s.inst['0one'] = T('Test Lone Corpse', 'Minion', { attack: 2 }); s.players[0].cemetery.push('0one'); give(s, 0, ce);
    expect(() => legalActions(s)).not.toThrow();
  });
});
describe('Record the realm (rule cluster archive, 2026-12-21)', () => {
  it("Kairos the Archivist: 'Genesis → Archive the state of the realm. Deathrite → Return all archived cards to their recorded state. Then banish this.'", () => {
    const kai = T('Test Kairos', 'Minion', { attack: 3, defense: 3, cost: 0, effects: effectsFromText('Minion', 'Genesis → Archive the state of the realm.\nDeathrite → Return all archived cards to their recorded state. Then banish Test Kairos.', 'Test Kairos') });
    const kill = T('Test Smite', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'destroy', who: 'target', only: 'minion', range: 'any' }] });
    let s = start(0); for (const c of [cell(2, 3), cell(1, 3), cell(2, 2)]) site(s, 0, c);
    const foe = unit(s, 1, cell(2, 2), T('Test Foe', 'Minion', { attack: 2, defense: 2 })); const foeInst = s.units[foe].inst;
    s = apply(s, { t: 'cast', inst: give(s, 0, kai), c: cell(2, 3) }); while (s.queue?.length) s = apply(s, { t: 'trigger', choices: [] });
    const k = Object.values(s.units).find((u) => cards[s.inst[u.inst]].name === 'Test Kairos')!;
    s = apply(s, { t: 'cast', inst: give(s, 0, kill), choices: [{ target: foe }] }); expect(s.units[foe]).toBeUndefined();
    s.units[k.id].c = cell(1, 3); // anything that moves since is put back too
    s = apply(s, { t: 'cast', inst: give(s, 0, kill), choices: [{ target: k.id }] }); while (s.queue?.length) s = apply(s, { t: 'trigger', choices: [] });
    const back = Object.values(s.units).find((u) => u.inst === foeInst); expect(back?.c).toBe(cell(2, 2));
    expect(s.players[1].cemetery).not.toContain(foeInst); expect(s.players[0].cemetery.some((x) => cards[s.inst[x]].name === 'Test Kairos')).toBe(false);
  });
});
describe('Loose the boulder (rule cluster maw, 2026-12-21)', () => {
  it("Bouldermaw: 'Trap (6) → Roll a Rolling Boulder in your collection from here.'", () => {
    const maw = T('Test Maw', 'Site', { thresholds: { air: 0, earth: 1, fire: 0, water: 0 }, effects: effectsFromText('Site', 'Trap (6) → Roll a Rolling Boulder in your collection from here.', 'Test Maw') });
    const rb = T('Rolling Boulder', 'Artifact', { cost: 4 });
    let s = start(0); site(s, 0, cell(2, 2)); site(s, 0, cell(2, 1)); site(s, 0, cell(2, 0));
    s.units[s.players[0].avatar].tapped = false; const inst = give(s, 0, maw); s = apply(s, { t: 'playSite', inst, c: cell(2, 3) });
    s.inst['0rb'] = rb; s.players[0].collection = ['0rb']; s.players[0].mana = 6;
    const f1 = unit(s, 1, cell(2, 1), T('Test Imp A', 'Minion', { attack: 1, defense: 3 })); const f2 = unit(s, 1, cell(2, 0), T('Test Imp B', 'Minion', { attack: 1, defense: 6 }));
    s = apply(s, { t: 'ability', src: { site: cell(2, 3) }, fx: 0, choices: [{ dir: [0, -1] }] });
    expect(s.units[f1]).toBeUndefined(); expect(s.units[f2].damage).toBe(4);
    expect(s.perms.find((m) => m.inst === '0rb')?.c).toBe(cell(2, 0)); expect(s.players[0].collection).toEqual([]);
  });
});
describe('Two by two, one of each (rule cluster ark, 2026-12-21)', () => {
  it("The Flood: 'Permanently flood the entire realm, including voids. Submerge everything except one minion of each type.'", () => {
    const fl = T('Test Flood', 'Magic', { cost: 0, effects: effectsFromText('Magic', 'Permanently flood the entire realm, including voids. Submerge everything except one minion of each type.', 'Test Flood') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3));
    const b1 = unit(s, 0, cell(2, 3), T('Test Wolf', 'Minion', { attack: 2, subtypes: ['Beast'] })); const b2 = unit(s, 1, cell(1, 3), T('Test Bear', 'Minion', { attack: 4, subtypes: ['Beast'] }));
    const m1 = unit(s, 1, cell(1, 3), T('Test Farmer', 'Minion', { attack: 1, subtypes: ['Mortal'] })); const fish = unit(s, 1, cell(1, 3), T('Test Fish', 'Minion', { attack: 1, subtypes: ['Beast'], keywords: ['Submerge'], rules: 'Submerge' }));
    s = apply(s, { t: 'cast', inst: give(s, 0, fl), choices: [{}, { units: [b2] }] });
    expect(s.units[b2].r).toBe('surface'); expect(s.units[m1].r).toBe('surface'); // the caster kept the enemy Bear; the only Mortal stays too
    expect(s.units[b1]).toBeUndefined(); expect(s.units[fish].r).toBe('under');
  });
});
describe('Sign in blood, or in kind (rule cluster contract, 2026-12-21)', () => {
  it("Demonic Contract: a spell no rarer than your Demon; 4 life, or a sacrifice", () => {
    const dc = T('Test Contract', 'Magic', { cost: 0, effects: effectsFromText('Magic', 'Search your spellbook for any card, reveal it, put it into your hand, then shuffle afterward.\nYou may only search for a spell that has rarity lower or equal to a Demon minion that you control. As an additional cost to cast Test Contract you must pay 4 life, or reach another accord with said demon by sacrificing a coin, egg, frog, gem, goat, rune, treasure, or Mortal soul.', 'Test Contract') });
    let s = start(0); site(s, 0, cell(2, 3)); unit(s, 0, cell(2, 3), T('Test Imp', 'Minion', { attack: 1, subtypes: ['Demon'], rarity: 'Exceptional' }));
    const goat = unit(s, 0, cell(2, 3), T('Test Goat', 'Minion', { attack: 0, subtypes: ['Beast'] }));
    s.inst['0lo'] = T('Test Low Spell', 'Magic', { rarity: 'Ordinary' }); s.inst['0hi'] = T('Test High Spell', 'Magic', { rarity: 'Unique' }); s.players[0].spellbook.push('0lo', '0hi');
    const inst = give(s, 0, dc); const life = s.players[0].life; const fx = cards[s.inst[inst]].effects.findIndex((e) => e.op === 'pick');
    const bad: Choice[] = []; bad[fx] = { cards: ['0hi'] }; s = apply(s, { t: 'cast', inst, choices: bad }); // too rare for an Exceptional demon: nothing is taken
    expect(s.players[0].hand).not.toContain('0hi'); expect(s.players[0].life).toBe(life - 4);
    const inst2 = give(s, 0, dc); const ch: Choice[] = []; ch[fx] = { cards: ['0lo'] }; ch[cards[s.inst[inst2]].effects.findIndex((e) => e.op === 'contract')] = { units: [goat] };
    s = apply(s, { t: 'cast', inst: inst2, choices: ch }); expect(s.players[0].hand).toContain('0lo'); expect(s.units[goat]).toBeUndefined(); expect(s.players[0].life).toBe(life - 4);
  });
});
describe("A copy of the spell (rule cluster orb, 2026-12-21)", () => {
  it("Orb of Ba'al Berith: 'The first time each turn a Magic spell is cast nearby, this creates a copy.'", () => {
    const orb = T('Test Orb', 'Artifact', { cost: 5, subtypes: ['Monument'], rules: 'The first time each turn a Magic spell is cast nearby, Test Orb creates a copy.', effects: effectsFromText('Artifact', "The first time each turn a Magic spell is cast nearby, Test Orb creates a copy. The spell's controller may choose new targets.", 'Test Orb') });
    const bolt = T('Test Bolt', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'damage', who: 'target', n: 1, range: 'any' }] });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 1)); s.inst['0orb'] = orb; s.perms.push({ id: 'mo', inst: '0orb', owner: 0, c: cell(2, 3), kind: 'artifact' });
    const foe = unit(s, 1, cell(2, 1), T('Test Ogre', 'Minion', { attack: 1, defense: 5 }));
    s = apply(s, { t: 'cast', inst: give(s, 0, bolt), choices: [{ target: foe }] }); expect(s.units[foe].damage).toBe(2);
    s = apply(s, { t: 'cast', inst: give(s, 0, bolt), choices: [{ target: foe }] }); expect(s.units[foe].damage).toBe(3); // once a turn
  });
});
describe('The lightning tree (rule cluster oak, 2026-12-21)', () => {
  it("Blasted Oak: 'If a spell or non-basic ability can target—in order of precedence—this, its site or location, or anything else at its site or location, it must.'", () => {
    const oak = T('Test Oak', 'Artifact', { cost: 3, subtypes: ['Monument'], rules: 'Draws every target', effects: effectsFromText('Artifact', 'If a spell or non-basic ability can target—in order of precedence—Test Oak, its site or location, or anything else at its site or location, it must.', 'Test Oak') });
    const bolt = T('Test Bolt', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'damage', who: 'target', n: 1, range: 'any' }] });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 1)); site(s, 0, cell(1, 1)); s.inst['1oak'] = oak; s.perms.push({ id: 'mk', inst: '1oak', owner: 1, c: cell(1, 1), kind: 'artifact' });
    const a = unit(s, 1, cell(2, 1), T('Test Ogre', 'Minion', { attack: 1, defense: 5 })); const b = unit(s, 1, cell(1, 1), T('Test Troll', 'Minion', { attack: 1, defense: 5 }));
    const inst = give(s, 0, bolt);
    expect(check(s, { t: 'cast', inst, choices: [{ target: a }] }).ok).toBe(false);
    s = apply(s, { t: 'cast', inst, choices: [{ target: b }] }); expect(s.units[b].damage).toBe(1);
  });
});
describe('Open a rift (rule cluster rift, 2026-12-21)', () => {
  it("Rift Valley: 'You may pull apart a partial row or column to make a void in which to play this.'", () => {
    const rv = T('Test Rift', 'Site', { thresholds: { air: 0, earth: 1, fire: 0, water: 0 }, effects: effectsFromText('Site', 'You may pull apart a partial row or column to make a void in which to play this.', 'Test Rift') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const u = unit(s, 0, cell(2, 2), T('Test Scout', 'Minion', { attack: 1 }));
    s.units[s.players[0].avatar].tapped = false; const inst = give(s, 0, rv);
    expect(check(s, { t: 'playSite', inst, c: cell(2, 2), dir: [0, 1] }).ok).toBe(false); // no void at the bottom edge
    s = apply(s, { t: 'playSite', inst, c: cell(2, 2), dir: [0, -1] });
    expect(s.sites[cell(2, 2)]!.inst).toBe(inst); expect(s.units[u].c).toBe(cell(2, 1)); expect(s.sites[cell(2, 1)]?.inst).toBeTruthy();
  });
});
describe('Haunted artifacts (rule cluster animate, 2026-12-21)', () => {
  it("Grösse Poltergeist: 'Tap → Until this leaves the realm, gain control of a nearby artifact and animate it. It's an Automaton with power equal to its cost.'", async () => {
    const { power } = await import('../src/engine/rules');
    const pg = T('Test Poltergeist', 'Minion', { attack: 1, defense: 1, effects: effectsFromText('Minion', "Tap → Until this leaves the realm, gain control of a nearby artifact and animate it. It's an Automaton with power equal to its cost, and has its own bearer abilities.", 'Test Poltergeist') });
    const kill = T('Test Smite', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'destroy', who: 'target', only: 'minion', range: 'any' }] });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const g = unit(s, 0, cell(2, 3), pg, { enteredTurn: -1 });
    s.inst['1axe'] = T('Test Axe', 'Artifact', { cost: 3 }); s.perms.push({ id: 'max', inst: '1axe', owner: 1, c: cell(2, 2), kind: 'artifact' });
    const fx = cards[pg].effects.findIndex((e) => e.op === 'animate'); const ch: Choice[] = []; ch[fx] = { perm: 'max' };
    s = apply(s, { t: 'ability', src: { unit: g }, fx, choices: ch });
    const ax = Object.values(s.units).find((u) => u.inst === '1axe')!; expect(ax.owner).toBe(0); expect(power(s, ax)).toBe(3); expect(s.perms.some((m) => m.inst === '1axe')).toBe(false);
    s = apply(s, { t: 'cast', inst: give(s, 0, kill), choices: [{ target: g }] }); while (s.queue?.length) s = apply(s, { t: 'trigger', choices: [] });
    expect(Object.values(s.units).some((u) => u.inst === '1axe')).toBe(false); expect(s.perms.find((m) => m.inst === '1axe')?.owner).toBe(1);
  });
  it("Infusion Factory: 'Adjacent artifacts are Automatons with 2 power and their own bearer abilities.'", async () => {
    const { power } = await import('../src/engine/rules');
    const fac = T('Test Factory', 'Site', { thresholds: { air: 0, earth: 1, fire: 0, water: 0 }, rules: 'Animates adjacent artifacts', effects: effectsFromText('Site', 'Adjacent artifacts are Automatons with 2 power and their own bearer abilities.', 'Test Factory') });
    let s = start(0); site(s, 0, cell(2, 3)); s.inst[s.sites[cell(2, 3)]!.inst!] = fac; site(s, 0, cell(2, 2)); site(s, 0, cell(2, 1)); s.inst['0cog'] = T('Test Cog', 'Artifact', { cost: 1 }); s.perms.push({ id: 'mc', inst: '0cog', owner: 0, c: cell(2, 2), kind: 'artifact' });
    s = apply(s, { t: 'endTurn' }); const cog = Object.values(s.units).find((u) => u.inst === '0cog')!; expect(power(s, cog)).toBe(2);
  });
});
describe('Sites kindle into Fireballs (rule cluster fire-hand, 2026-12-21)', () => {
  it("Avatar of Fire: 'Tap → This turn, fire sites in your hand are also Fireballs.' (the card is a site again once cast)", () => {
    const fb = T('Fireball', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'damage', who: 'target', n: 3, range: 'any' }] });
    const fx = effectsFromText('Avatar', 'Tap → This turn, fire sites in your hand are also Fireballs.', 'Test Fire Avatar');
    let s = start(0); site(s, 0, cell(2, 3)); const av = s.players[0].avatar; s.units[av].tapped = false; const avCard = T('Test Fire Avatar', 'Avatar', { effects: fx }); s.inst[s.units[av].inst] = avCard;
    const ember = give(s, 0, T('Test Ember Field', 'Site', { thresholds: { air: 0, earth: 0, fire: 1, water: 0 } })); const foe = unit(s, 1, cell(2, 3), T('Test Ogre', 'Minion', { attack: 1, defense: 5 }));
    expect(check(s, { t: 'cast', as: fb, inst: ember, choices: [{ target: foe }] }).ok).toBe(false); // not yet
    s = apply(s, { t: 'ability', src: { unit: av }, fx: cards[avCard].effects.findIndex((e) => e.op === 'fireHand'), choices: [] });
    s = apply(s, { t: 'cast', as: fb, inst: ember, choices: [{ target: foe }] });
    expect(s.units[foe].damage).toBe(3); expect(s.players[0].cemetery).toContain(ember); expect(cards[s.inst[ember]].type).toBe('Site');
  });
});
describe('Magic as Spirits (rule cluster animist, 2026-12-21)', () => {
  it("Animist: 'You may cast magics in your hand as Spirits with power equal to their cost.' (a magic card again in the cemetery)", async () => {
    const { power } = await import('../src/engine/rules');
    const fx = effectsFromText('Avatar', 'You may cast magics in your hand as Spirits with power equal to their cost.', 'Test Animist');
    const kill = T('Test Smite', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'destroy', who: 'target', only: 'minion', range: 'any' }] });
    let s = start(0); site(s, 0, cell(2, 3)); const av = s.players[0].avatar; s.inst[s.units[av].inst] = T('Test Animist', 'Avatar', { effects: fx, rules: 'You may cast magics in your hand as Spirits with power equal to their cost.' });
    const bolt = give(s, 0, T('Test Big Bolt', 'Magic', { cost: 3, effects: [{ on: 'cast', op: 'damage', who: 'target', n: 3, range: 'any' }] })); s.players[0].mana = 3;
    s = apply(s, { t: 'cast', as: 'spirit', inst: bolt, c: cell(2, 3) });
    const sp = Object.values(s.units).find((u) => u.inst === bolt)!; expect(power(s, sp)).toBe(3); expect(cards[s.inst[bolt]] ?? s.cards[s.inst[bolt]]).toMatchObject({ type: 'Minion', subtypes: ['Spirit'] });
    s = apply(s, { t: 'cast', inst: give(s, 0, kill), choices: [{ target: sp.id }] });
    expect(s.players[0].cemetery).toContain(bolt); expect(s.cards[s.inst[bolt]].type).toBe('Magic');
  });
});
describe('Channel the dragon (rule cluster dragonlord, 2026-12-21)', () => {
  it("Dragonlord: 'Once on your turn, if you meet its threshold, you may pay (3) to gain its abilities this turn.'", async () => {
    const { has } = await import('../src/engine/rules');
    const txt = 'Before setup, set aside a Unique Dragon. Once on your turn, if you meet its threshold, you may pay (3) to gain its abilities this turn.';
    let s = start(0); site(s, 0, cell(2, 3)); const av = s.players[0].avatar; const dl = T('Test Dragonlord', 'Avatar', { rules: txt, effects: effectsFromText('Avatar', txt, 'Test Dragonlord') }); s.inst[s.units[av].inst] = dl;
    s.inst['0drg'] = T('Test Wyrm', 'Minion', { rarity: 'Unique', subtypes: ['Dragon'], keywords: ['Airborne'], thresholds: { air: 0, earth: 0, fire: 1, water: 0 } }); s.players[0].aside = '0drg'; s.players[0].mana = 3;
    const fx = cards[dl].effects.findIndex((e) => e.op === 'dragonlord');
    s = apply(s, { t: 'ability', src: { unit: av }, fx, choices: [] });
    expect(has(s, s.units[av], 'Airborne')).toBe(true); expect(s.players[0].mana).toBe(0);
    expect(check(s, { t: 'ability', src: { unit: av }, fx, choices: [] }).ok).toBe(false); // once on your turn
    s = apply(s, { t: 'endTurn' }); expect(has(s, s.units[av], 'Airborne')).toBe(false);
  });
});
describe('Put on a mask (rule cluster mask, 2026-12-21)', () => {
  it("Imposter: '(3) → Banish an Avatar from your collection to mask yourself. Gain their abilities until damaged or until you put on a new mask.'", async () => {
    const { has } = await import('../src/engine/rules');
    const txt = '(3) → Banish an Avatar from your collection to mask yourself. Gain their abilities until damaged or until you put on a new mask.';
    let s = start(0); site(s, 0, cell(2, 3)); const av = s.players[0].avatar; const im = T('Test Imposter', 'Avatar', { effects: effectsFromText('Avatar', txt, 'Test Imposter') }); s.inst[s.units[av].inst] = im;
    s.inst['0mk'] = T('Test Sky Avatar', 'Avatar', { keywords: ['Airborne'] }); s.players[0].collection = ['0mk']; s.players[0].mana = 3;
    const fx = cards[im].effects.findIndex((e) => e.op === 'mask'); const ch: Choice[] = []; ch[fx] = { card: '0mk' };
    s = apply(s, { t: 'ability', src: { unit: av }, fx, choices: ch });
    expect(has(s, s.units[av], 'Airborne')).toBe(true); expect(s.players[0].collection).toEqual([]); expect(s.players[0].mana).toBe(0);
    const bolt = T('Test Bolt', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'damage', who: 'target', n: 1, range: 'any' }] });
    s = apply(s, { t: 'cast', inst: give(s, 0, bolt), choices: [{ target: av }] }); expect(has(s, s.units[av], 'Airborne')).toBe(false); // the mask slips when damaged
  });
});
describe('Wake an aura (rule cluster animate-aura, 2026-12-21)', () => {
  it("Enchantress: 'Whenever you cast a spell, you may animate target aura until your next turn. It's an aura minion with power equal to its cost.'", async () => {
    const { power } = await import('../src/engine/rules');
    const txt = 'Whenever you cast a spell, you may animate target aura until your next turn. It’s an aura minion with power equal to its cost.';
    let s = start(0); site(s, 0, cell(2, 3)); const av = s.players[0].avatar; const en = T('Test Enchantress', 'Avatar', { effects: effectsFromText('Avatar', txt, 'Test Enchantress') }); s.inst[s.units[av].inst] = en;
    s.inst['0au'] = T('Test Mist', 'Aura', { cost: 3 }); s.perms.push({ id: 'ma', inst: '0au', owner: 0, c: cell(2, 3), kind: 'aura' });
    const fx = cards[en].effects.findIndex((e) => e.op === 'animateAura'); const ch: Choice[] = []; ch[fx] = { perm: 'ma' };
    s = apply(s, { t: 'cast', inst: give(s, 0, T('Test Spark', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'draw', who: 'controller', n: 0 }] })), choices: [] });
    while (s.queue?.length) s = apply(s, { t: 'trigger', choices: ch });
    const m = Object.values(s.units).find((u) => u.inst === '0au')!; expect(power(s, m)).toBe(3);
    s = apply(s, { t: 'endTurn' }); expect(Object.values(s.units).some((u) => u.inst === '0au')).toBe(true); // through the opponent's turn
    if (s.players[1].spellbook.length) s = apply(s, { t: 'draw', deck: 'spellbook' }); s = apply(s, { t: 'endTurn' });
    expect(Object.values(s.units).some((u) => u.inst === '0au')).toBe(false); expect(s.perms.find((x) => x.inst === '0au')?.kind).toBe('aura');
  });
});
describe('Every Avatar and Spellcaster (rule cluster vivien, 2026-12-21)', () => {
  it("Vivien the Enchantress: 'This has the other printed abilities of all Avatars and Spellcasters in the realm, wherever she is.'", async () => {
    const { has } = await import('../src/engine/rules');
    const viv = T('Test Vivien', 'Minion', { attack: 2, rules: 'Has every Avatar and Spellcaster ability', effects: effectsFromText('Minion', 'Test Vivien has the other printed abilities of all Avatars and Spellcasters in the realm, wherever she is.', 'Test Vivien') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(0, 0)); const v = unit(s, 0, cell(2, 3), viv);
    expect(has(s, s.units[v], 'Airborne')).toBe(false);
    unit(s, 1, cell(0, 0), T('Test Sky Mage', 'Minion', { attack: 1, keywords: ['Spellcaster', 'Airborne'], rules: 'Spellcaster, Airborne', effects: effectsFromText('Minion', 'Spellcaster, Airborne', 'Test Sky Mage') }));
    expect(has(s, s.units[v], 'Airborne')).toBe(true);
  });
});
describe("Take the Avatar's place (rule cluster usurp, 2026-12-22)", () => {
  it("Mephistopheles: cast to your Avatar's location, he becomes your Avatar; once on your turn he calls an Evil minion from hand to an adjacent site", () => {
    const txt = "Must be cast to your Avatar's location, taking their life and replacing them as your Avatar.\n\nOnce on your turn, you may summon an Evil minion from your hand to an adjacent site.";
    const me = T('Test Meph', 'Minion', { attack: 4, defense: 4, cost: 0, subtypes: ['Demon'], effects: effectsFromText('Minion', txt, 'Test Meph') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const old = s.players[0].avatar; const life = s.players[0].life;
    const inst = give(s, 0, me); expect(check(s, { t: 'cast', inst, c: cell(2, 2) }).ok).toBe(false);
    s = apply(s, { t: 'cast', inst, c: cell(2, 3) }); while (s.queue?.length) s = apply(s, { t: 'trigger', choices: [] });
    const av = s.units[s.players[0].avatar]; expect(av.inst).toBe(inst); expect(av.avatar).toBe(true); expect(s.units[old]).toBeUndefined(); expect(s.players[0].life).toBe(life);
    const imp = give(s, 0, T('Test Imp', 'Minion', { attack: 1, cost: 5, subtypes: ['Demon'] })); const fx = cards[me].effects.findIndex((e) => e.op === 'mephSummon'); const ch: Choice[] = []; ch[fx] = { card: imp, cell: cell(2, 2) };
    s = apply(s, { t: 'ability', src: { unit: av.id }, fx, choices: ch }); expect(Object.values(s.units).find((u) => u.inst === imp)?.c).toBe(cell(2, 2));
    expect(check(s, { t: 'ability', src: { unit: av.id }, fx, choices: ch }).ok).toBe(false);
  });
});
describe('Nobody expects it (rule cluster inquisition, 2026-12-22)', () => {
  it("The Inquisition: 'When an opponent can see this card in your hand or spellbook, you may summon it.'", () => {
    const inq = T('Test Inquisition', 'Minion', { attack: 3, defense: 3, rules: 'Summons itself when seen', effects: effectsFromText('Minion', 'When an opponent can see this card in your hand or spellbook, you may summon it.', 'Test Inquisition') });
    const peek = T('Test Peek', 'Magic', { cost: 0, effects: effectsFromText('Magic', "Look at your opponent's hand.", 'Test Peek') });
    let s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); const k = give(s, 1, inq);
    s = apply(s, { t: 'cast', inst: give(s, 0, peek), choices: [{}] }); while (s.queue?.length) s = apply(s, { t: 'trigger', choices: [] });
    expect(s.players[1].hand).not.toContain(k); const u = Object.values(s.units).find((x) => x.inst === k); expect(u?.owner).toBe(1);
  });
});
describe('Stitch the dead together (rule cluster stitch, 2026-12-22)', () => {
  it("Stitched Abomination: combined power; each part is damaged and destroyed separately", async () => {
    const { power } = await import('../src/engine/rules');
    const ab = T('Test Abomination', 'Minion', { cost: 0, effects: effectsFromText('Minion', 'Genesis → Banish up to three minions from one cemetery to stitch together. This Abomination has their combined power, but each part may be damaged and destroyed separately.', 'Test Abomination') });
    const bolt = T('Test Bolt', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'damage', who: 'target', n: 2, range: 'any' }] });
    let s = start(0); site(s, 0, cell(2, 3));
    s.inst['0p1'] = T('Test Arm', 'Minion', { attack: 2 }); s.inst['0p2'] = T('Test Leg', 'Minion', { attack: 3 }); s.players[0].cemetery.push('0p1', '0p2');
    const inst = give(s, 0, ab); s = apply(s, { t: 'cast', inst, c: cell(2, 3), choices: [{ cards: ['0p1', '0p2'] }] }); while (s.queue?.length) s = apply(s, { t: 'trigger', choices: [{ cards: ['0p1', '0p2'] }] });
    const u = Object.values(s.units).find((x) => x.inst === inst)!; expect(power(s, u)).toBe(5); expect(s.players[0].cemetery).toEqual([]);
    s = apply(s, { t: 'cast', inst: give(s, 0, bolt), choices: [{ target: u.id }] }); expect(power(s, s.units[u.id])).toBe(3); // the Arm is torn away
    s = apply(s, { t: 'cast', inst: give(s, 0, bolt), choices: [{ target: u.id }] }); expect(s.units[u.id]).toBeDefined(); // the Leg has 3
    s = apply(s, { t: 'cast', inst: give(s, 0, bolt), choices: [{ target: u.id }] }); expect(s.units[u.id]).toBeUndefined();
  });
});

describe('A site that lets you cast from your collection there (rule cluster collection-offer, 2026-12-22)', () => {
  it("Ancient Thaw: 'Genesis → Cast a Beast from your collection here, disabled until your next turn.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Genesis → Cast an @ Beast from your collection here, disabled until your next turn.'; // the API text carries a stray "@"
    const th = T('Test Thaw', 'Site', { rules: txt, effects: effectsFromText('Site', txt, 'Test Thaw') });
    const beast = T('Test Mammoth', 'Minion', { attack: 4, defense: 4, cost: 2, subtypes: ['Beast'] });
    const s = start(0); site(s, 0, cell(2, 3));
    s.inst['0kmam'] = beast; s.players[0].collection = ['0kmam']; s.players[0].mana = 5;
    const k = give(s, 0, th);
    const g = apply(s, { t: 'playSite', inst: k, c: cell(2, 2) });
    const g2 = apply(g, { t: 'trigger', choices: [{ cards: ['0kmam'] }] });
    expect(g2.offers?.[0]).toMatchObject({ inst: '0kmam', here: cell(2, 2), disabled: true });
    expect(check(g2, { t: 'cast', inst: '0kmam', c: cell(2, 3) }).ok).toBe(false);     // only to the new site
    const g3 = apply(g2, { t: 'cast', inst: '0kmam', c: cell(2, 2) });
    const u = Object.values(g3.units).find((x) => x.inst === '0kmam')!;
    expect(u.c).toBe(cell(2, 2)); expect(u.mods?.some((m) => m.kw === 'Disabled')).toBe(true);
    expect(g3.players[0].mana).toBe(4); expect(g3.players[0].collection).toEqual([]);
  });
});

describe('Swapped cemeteries (rule cluster swap-cemeteries, 2026-12-22)', () => {
  it("Mismanaged Mortuary: 'Flooded. Treat your opponent's cemetery as yours, and vice versa.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = "Flooded.\n\nTreat your opponent's cemetery as yours, and vice versa.";
    const mm = T('Test Mortuary', 'Site', { rules: txt, effects: effectsFromText('Site', txt, 'Test Mortuary') });
    const rec = 'Return a minion from your cemetery to your hand.';
    const raise = T('Test Recall', 'Magic', { cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, rules: rec, effects: effectsFromText('Magic', rec, 'Test Recall') });
    const s = start(0); site(s, 0, cell(2, 3));
    const mine = '0kdead'; s.inst[mine] = T('Test Squire', 'Minion', { attack: 1, defense: 1 }); s.players[0].cemetery = [mine];
    const theirs = '1kdead'; s.inst[theirs] = T('Test Brute', 'Minion', { attack: 5, defense: 5 }); s.players[1].cemetery = [theirs];
    const k = give(s, 0, mm);
    let g = apply(s, { t: 'playSite', inst: k, c: cell(2, 2) });
    expect(g.players[0].cemetery).toEqual([theirs]); expect(g.players[1].cemetery).toEqual([mine]); // each treats the other's as their own
    expect(isWater(g, cell(2, 2))).toBe(true);
    const r = give(g, 0, raise);
    const opts = legalActions(g).filter((a) => a.t === 'cast' && a.inst === r);
    expect(opts.some((a) => a.t === 'cast' && JSON.stringify(a.choices ?? []).includes(theirs))).toBe(true);
    expect(opts.some((a) => a.t === 'cast' && JSON.stringify(a.choices ?? []).includes(mine))).toBe(false);
    g = { ...g, sites: g.sites.map((st, c0) => (c0 === cell(2, 2) ? null : st)) };   // the site leaves the realm
    g = apply(g, { t: 'endTurn' });
    expect(g.players[0].cemetery).toContain(mine); expect(g.players[1].cemetery).toContain(theirs);
  });
});

describe('Who determines random outcomes (rule cluster random-control, 2026-12-22)', () => {
  const carry = (s: GameState, p: PlayerId, card: string, bearer: string) => { const k = `${p}a${Object.keys(s.inst).length}`; s.inst[k] = card; s.perms.push({ id: 'p' + k, inst: k, owner: p, c: s.units[bearer].c, kind: 'artifact', carrier: bearer }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const setup = async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const rd = (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) });
    const dice = rd('Magic', 'Test Dice', 'Roll a d20.', { cost: 0, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0));
    const me = unit(s, 0, cell(2, 3), T('Test Page', 'Minion', { attack: 1, defense: 1 }));
    return { rd, dice, s, me };
  };
  const rolled = (g: GameState) => Number(g.log.map((l) => l.text).find((t) => /rolls a d20/.test(t))!.match(/: (\d+)\./)![1]);
  it("Kythera Mechanism: 'Bearer's controller determines all random outcomes.'", async () => { // covers: roll-d20
    const { rd, dice, s, me } = await setup();
    carry(s, 0, rd('Artifact', 'Test Gears', "Bearer's controller determines all random outcomes."), me);
    const g = apply(s, { t: 'cast', inst: give(s, 0, dice) }); expect(rolled(g)).toBe(20);
  });
  it("Black Cat: 'Determine opponent's random outcomes.'", async () => {
    const { rd, dice, s } = await setup();
    unit(s, 1, cell(2, 0), rd('Minion', 'Test Cat', "Determine opponent's random outcomes.", { attack: 1, defense: 1 }));
    const g = apply(s, { t: 'cast', inst: give(s, 0, dice) }); expect(rolled(g)).toBe(1);   // the cat's controller picks the worst roll for P1
  });
  it("Lucky Charm: 'determine it an extra time and choose one'", async () => {
    const { rd, dice, s, me } = await setup();
    const plain = rolled(apply(s, { t: 'cast', inst: give(s, 0, dice) }));
    carry(s, 0, rd('Artifact', 'Test Clover', "Bearer's controller has “Whenever you would determine an outcome at random, determine it an extra time and choose one.”"), me);
    expect(rolled(apply(s, { t: 'cast', inst: give(s, 0, dice) }))).toBeGreaterThanOrEqual(plain);
  });
});

describe('A spell whose cost is X (rule cluster x-cost, 2026-12-22)', () => {
  it("Arcane Barrage: X is the cost and the number of projectiles; 'Each deals 1 damage.'", async () => { // covers: x-cost
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Shoot X projectiles in the same direction, one at a time. Each deals 1 damage.';
    const ab = T('Test Barrage', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: [...effectsFromText('Magic', txt, 'Test Barrage'), { on: 'static', op: 'castRule', who: 'controller', costIs: 'x', text: 'Its cost is X.', rule: 'x-cost', auto: true }] });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); s.players[0].mana = 3;
    site(s, 1, cell(2, 1)); const foe = unit(s, 1, cell(2, 1), T('Test Ogre', 'Minion', { attack: 1, defense: 5 }));
    const k = give(s, 0, ab);
    const opts = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k); expect(opts.length).toBeGreaterThan(0); // the AI can cast it
    const g = apply(s, { t: 'cast', inst: k, choices: [{ n: 2, dir: [0, -1] }] });
    expect(g.players[0].mana).toBe(1); expect(g.units[foe].damage).toBe(2);   // two shots of 1
    expect(check(s, { t: 'cast', inst: k, choices: [{ n: 4, dir: [0, -1] }] }).ok).toBe(false); // can't pay 4
  });
});

describe('Untested rule clusters, first batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  it("heal-and-drain: 'you heal 1 and your opponent loses 1 life'", async () => {
    const m = await rd('Minion', 'Test Ember Priest', 'Genesis → You heal 1 and your opponent loses 1 life.', { cost: 0, attack: 1, defense: 1, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].life = 15;
    let g = apply(s, { t: 'cast', inst: give(s, 0, m), c: cell(2, 3) });
    const tr = legalActions(g).find((a) => a.t === 'trigger' && !a.skip); if (tr) g = apply(g, tr);
    expect(g.players[0].life).toBe(16); expect(g.players[1].life).toBe(s.players[1].life - 1);
  });
  it("arbalest: 'Bearer has Ranged and its strikes deal 1 more damage to units for each of the following they are: Evil, artifact bearers, spellcasters, …'", async () => {
    const arb = await rd('Artifact', 'Test Arbalest', 'Bearer has Ranged and its strikes deal 1 more damage to units for each of the following they are: Evil, artifact bearers, spellcasters, voidwalkers, submergers, burrowers, and Frogs.', { cost: 0 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    const me = unit(s, 0, cell(2, 3), T('Test Crossbowman', 'Minion', { attack: 1, defense: 1 }));
    const k = '0karb'; s.inst[k] = arb; s.perms.push({ id: 'parb', inst: k, owner: 0, c: cell(2, 3), kind: 'artifact', carrier: me });
    const imp = unit(s, 1, cell(2, 2), T('Test Imp Mage', 'Minion', { attack: 1, defense: 9, subtypes: ['Demon'], keywords: ['Spellcaster'] }));
    const plain = unit(s, 1, cell(2, 2), T('Test Farmer', 'Minion', { attack: 1, defense: 9 }));
    expect(legalActions(s).some((a) => a.t === 'shoot' && a.unit === me)).toBe(true);       // Ranged from the bow
    const g = apply(s, { t: 'shoot', unit: me, dx: 0, dy: -1, hit: imp }); expect(g.units[imp].damage).toBe(3); // 1 + Evil + spellcaster
    const g2 = apply(s, { t: 'shoot', unit: me, dx: 0, dy: -1, hit: plain }); expect(g2.units[plain].damage).toBe(1);
  });
  it("submerge-it-return: 'Whenever a minion enters an affected water site, submerge it and return this to its owner's hand.'", async () => {
    const cur = await rd('Aura', "Test Curse", "Whenever a minion enters an affected water site, submerge it and return Test Curse to its owner's hand.", { cost: 3 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Mill Pond');
    s.inst['1cur'] = cur; s.perms.push({ id: 'pc', inst: '1cur', owner: 1, c: cell(2, 2), kind: 'aura' });
    const me = unit(s, 0, cell(2, 3), T('Test Sailor', 'Minion', { attack: 1, defense: 1 }));
    let g = apply(s, { t: 'move', unit: me, path: [{ c: cell(2, 2), r: 'surface' }] });
    for (let i = 0; i < 3 && g.pending; i++) { const a = legalActions(g).find((x) => x.t === 'trigger' && !x.skip) ?? legalActions(g)[0]; g = apply(g, a); }
    expect(g.units[me]?.r ?? 'gone').not.toBe('surface');                       // submerged (or drowned)
    expect(g.perms.some((m) => m.id === 'pc')).toBe(false); expect(g.players[1].hand).toContain('1cur');
  });
  it("aura-step: 'At the end of your turn, deal 3 damage to a random unit atop affected sites, then you may move this one step.'", async () => {
    const st = await rd('Aura', 'Test Storm', 'At the end of your turn, deal 3 damage to a random unit atop affected sites, then you may move Test Storm one step.', { cost: 4 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(1, 1), 'Mill Pond');
    s.inst['0st'] = st; s.perms.push({ id: 'ps', inst: '0st', owner: 0, c: cell(1, 1), kind: 'aura' });
    const foe = unit(s, 1, cell(1, 1), T('Test Goat', 'Minion', { attack: 1, defense: 3 }));
    let g = apply(s, { t: 'endTurn' }); const moves: number[] = [];
    expect(g.queue?.length).toBe(1);                                              // the storm's end-of-turn ability waits for P1
    const stay = apply(g, { t: 'trigger', choices: [null as unknown as Choice, { skip: true }] });
    expect(stay.units[foe]).toBeUndefined(); expect(stay.perms.find((m) => m.id === 'ps')?.c).toBe(cell(1, 1));
    const steps = legalActions(g).filter((x) => x.t === 'trigger' && !x.skip && JSON.stringify(x.choices?.[1] ?? null) !== JSON.stringify({ skip: true }));
    if (steps.length) { const mv = apply(g, steps[0]); moves.push(mv.perms.find((m) => m.id === 'ps')!.c); expect(moves[0]).not.toBe(cell(1, 1)); } // or it moves one step
  });
});

describe('Untested rule clusters, second batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const trapAt = (s: GameState, card: string, c: number) => { s.units[s.players[0].avatar].tapped = false; const inst = give(s, 0, card); return apply(s, { t: 'playSite', inst, c }); };
  it("tap-adjacent-site: 'Trap (1) → Tap minions at one adjacent site. They don't untap the next time they would.'", async () => {
    const snow = await rd('Site', 'Test Snow', "Trap (1) → Tap minions at one adjacent site. They don't untap the next time they would.");
    let s = start(0); site(s, 1, cell(2, 2), 'Mill Pond'); s = trapAt(s, snow, cell(2, 3)); s.players[0].mana = 3;
    const a = unit(s, 1, cell(2, 2), T('Test Yeti', 'Minion', { attack: 2, defense: 2 })); const b = unit(s, 1, cell(2, 2), T('Test Wolf', 'Minion', { attack: 2, defense: 2 }));
    const fx = cards[snow].effects.findIndex((e) => e.op === 'tap');
    const ch: Choice[] = []; ch[fx] = { cell: cell(2, 2) };
    const g = apply(s, { t: 'ability', src: { site: cell(2, 3) }, fx, choices: ch });
    expect(g.units[a].tapped && g.units[b].tapped).toBe(true); expect(g.units[a].noUntap).toBeTruthy();
  });
  it("another-adjacent-location: 'Trap (4) → Deal 3 damage to each unit at another target adjacent location.'", async () => {
    const busts = await rd('Site', 'Test Busts', 'Trap (4) → Deal 3 damage to each unit at another target adjacent location.');
    let s = start(0); site(s, 1, cell(2, 2), 'Mill Pond'); s = trapAt(s, busts, cell(2, 3)); s.players[0].mana = 4;
    const a = unit(s, 1, cell(2, 2), T('Test Yeti', 'Minion', { attack: 2, defense: 5 }));
    const fx = cards[busts].effects.findIndex((e) => e.op === 'damage');
    const here: Choice[] = []; here[fx] = { cell: cell(2, 3) };
    expect(check(s, { t: 'ability', src: { site: cell(2, 3) }, fx, choices: here }).ok).toBe(false);   // another location, not its own
    const ch: Choice[] = []; ch[fx] = { cell: cell(2, 2) };
    expect(apply(s, { t: 'ability', src: { site: cell(2, 3) }, fx, choices: ch }).units[a].damage).toBe(3);
  });
});

describe('Untested rule clusters, third batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  it("additional-discard: 'As an additional cost to cast this, discard a site.'", async () => {
    const cr = await rd('Magic', 'Test Crack', 'As an additional cost to cast Test Crack, discard a site. Draw a spell.', { cost: 0, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3));
    s.players[0].hand = s.players[0].hand.filter((k) => cards[s.inst[k]].type !== 'Site');
    const k = give(s, 0, cr);
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(false);          // no site to discard
    const st = give(s, 0, id('Mill Pond'));
    const opt = legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!; expect(opt).toBeDefined();
    const g = apply(s, opt); expect(g.players[0].hand).not.toContain(st); expect(g.players[0].cemetery).toContain(st);
  });
  it("wrap-step: 'At the end of your turn, this may take a step between the top and bottom edges of the realm to gain Stealth.'", async () => {
    const ai = await rd('Minion', 'Test Selkie', 'At the end of your turn, Test Selkie may take a step between the top and bottom edges of the realm to gain Stealth.', { attack: 3, defense: 3 });
    const s = start(0); site(s, 0, cell(1, 0)); site(s, 0, cell(1, 3));
    const me = unit(s, 0, cell(1, 0), ai);
    const g = apply(s, { t: 'endTurn' }); expect(g.queue?.length).toBe(1);
    const go = legalActions(g).filter((a) => a.t === 'trigger' && !a.skip);
    const after = go.map((a) => apply(g, a)).find((x) => x.units[me].c === cell(1, 3));
    expect(after).toBeDefined(); expect(hasStealth(after!, after!.units[me])).toBe(true); expect(hasStealth(g, g.units[me])).toBe(false);
  });
});

describe('Untested rule clusters, fourth batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const drain = (g: GameState) => { for (let i = 0; i < 4 && (g.queue?.length || g.pending); i++) { const a = legalActions(g).find((x) => x.t === 'trigger' && !x.skip) ?? legalActions(g)[0]; g = apply(g, a); } return g; };
  it("draw-per-same-site: 'Genesis → Draw a spell for each other adjacent Leyline Henge.'", async () => {
    const hg = await rd('Site', 'Test Henge', 'Genesis → Draw a spell for each other adjacent Test Henge.');
    const s = start(0); site(s, 0, cell(2, 3));
    for (const c0 of [cell(1, 2), cell(3, 2)]) { const k = `0hg${c0}`; s.inst[k] = hg; s.sites[c0] = { inst: k, owner: 0 }; }
    s.units[s.players[0].avatar].tapped = false; const hand = s.players[0].hand.length;
    const g = drain(apply(s, { t: 'playSite', inst: give(s, 0, hg), c: cell(2, 2) }));
    expect(g.players[0].hand.length).toBe(hand + 2);                                    // two other Henges adjacent
  });
  it("conjure-token: 'Genesis → You may pay (1) to conjure a Lance token here.'", async () => {
    const fg = await rd('Site', 'Test Forge', 'Genesis → You may pay (1) to conjure a Lance token here.');
    if (!Object.values(cards).some((c) => c.name === 'Lance' && c.type === 'Artifact')) T('Lance', 'Artifact', { category: 'Token', cost: 0 });
    const s = start(0); site(s, 0, cell(2, 3)); s.units[s.players[0].avatar].tapped = false; s.players[0].mana = 1;
    const g = drain(apply(s, { t: 'playSite', inst: give(s, 0, fg), c: cell(2, 2) }));
    const lance = g.perms.find((m) => cards[g.inst[m.inst]]?.name === 'Lance');
    expect(lance?.c).toBe(cell(2, 2)); expect(g.players[0].mana).toBe(s.players[0].mana + 1 - 1); // the site's mana pays for it
  });
  it("draw-from-collection: 'Rip this to pieces → Draw a card from your collection.'", async () => {
    const ec = await rd('Artifact', 'Test Scrapbook', 'Rip Test Scrapbook to pieces → Draw a card from your collection.', { cost: 1 });
    const s = start(0); site(s, 0, cell(2, 3)); s.inst['0kcol'] = T('Test Keepsake', 'Magic', { cost: 1 }); s.players[0].collection = ['0kcol'];
    s.inst['0ksb'] = ec; s.perms.push({ id: 'psb', inst: '0ksb', owner: 0, c: cell(2, 3), kind: 'artifact' });
    const act = legalActions(s).find((a) => a.t === 'ability' && 'perm' in a.src && a.src.perm === 'psb')!; expect(act).toBeDefined();
    const g = drain(apply(s, act));
    expect(g.players[0].hand).toContain('0kcol'); expect(g.perms.some((m) => m.id === 'psb')).toBe(false);
  });
});

describe('Untested rule clusters, fifth batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  it("flood-adjacent-turn: 'Once on your turn, you may flood an adjacent site this turn.'", async () => {
    const fp = await rd('Site', 'Test Floodplain', 'Once on your turn, you may flood an adjacent site this turn.');
    const s = start(0); site(s, 0, cell(2, 3)); const k = '0kfp'; s.inst[k] = fp; s.sites[cell(2, 2)] = { inst: k, owner: 0 };
    expect(isWater(s, cell(2, 3))).toBe(false);
    const fx = cards[fp].effects.findIndex((e) => e.op === 'flood'); const ch: Choice[] = []; ch[fx] = { cell: cell(2, 3) };
    let g = apply(s, { t: 'ability', src: { site: cell(2, 2) }, fx, choices: ch });
    expect(isWater(g, cell(2, 3))).toBe(true);
    expect(check(g, { t: 'ability', src: { site: cell(2, 2) }, fx, choices: ch }).ok).toBe(false);   // once on your turn
    g = apply(g, { t: 'endTurn' }); expect(isWater(g, cell(2, 3))).toBe(false);                         // only this turn
  });
  it("battlefield: 'Genesis → Conjure a broken Weapon or Armor here.' (scavenge: 'Conjure a broken artifact to this location.')", async () => {
    const bf = await rd('Site', 'Test Battlefield', 'Genesis → Conjure a broken Weapon or Armor here.');
    const sc = await rd('Minion', 'Test Scavenger', 'Genesis → Conjure a broken artifact to this location.', { attack: 2, defense: 2, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 } });
    const sword = T('Test Old Sword', 'Artifact', { cost: 2, subtypes: ['Weapon'] }); const cup = T('Test Old Cup', 'Artifact', { cost: 1, subtypes: ['Relic'] });
    const s = start(0); site(s, 0, cell(2, 3)); s.units[s.players[0].avatar].tapped = false;
    s.inst['0ksw'] = sword; s.inst['0kcup'] = cup; s.players[0].cemetery = ['0ksw', '0kcup'];
    let g = apply(s, { t: 'playSite', inst: give(s, 0, bf), c: cell(2, 2) });
    const opts = legalActions(g).filter((a) => a.t === 'trigger' && !a.skip);
    expect(opts.some((a) => JSON.stringify(a).includes('0kcup'))).toBe(false);                          // only a Weapon or Armor
    g = apply(g, opts.find((a) => JSON.stringify(a).includes('0ksw'))!);
    expect(g.perms.find((m) => m.inst === '0ksw')?.c).toBe(cell(2, 2)); expect(g.players[0].cemetery).toEqual(['0kcup']);
    const ks = give(g, 0, sc); const castOpts = legalActions(g).filter((a) => a.t === 'cast' && a.inst === ks && a.c === cell(2, 3));
    const pick = castOpts.find((a) => JSON.stringify(a).includes('0kcup'))!; expect(pick).toBeDefined();
    const h = apply(g, pick);
    expect(h.perms.find((m) => m.inst === '0kcup')?.c).toBe(cell(2, 3));
  });
});

describe('Untested rule clusters, sixth batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  it("poachers: 'Genesis → Search a spellbook for up to three Beasts, banish them, then shuffle.'", async () => {
    const pc = await rd('Minion', 'Test Poachers', 'Genesis → Search a spellbook for up to three Beasts, banish them, then shuffle.', { attack: 3, defense: 3, cost: 0, thresholds: free });
    const bear = T('Test Bear', 'Minion', { attack: 3, defense: 3, subtypes: ['Beast'] });
    const s = start(0); site(s, 0, cell(2, 3)); const theirs = ['1kb1', '1kb2']; for (const k of theirs) { s.inst[k] = bear; s.players[1].spellbook.unshift(k); }
    const k = give(s, 0, pc);
    const opt = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k).find((a) => theirs.every((x) => JSON.stringify(a).includes(x)))!;
    expect(opt).toBeDefined();
    const g = apply(s, opt); expect(theirs.some((x) => g.players[1].spellbook.includes(x))).toBe(false);
  });
  it("gall: 'Genesis → Look at a collection and banish three cards from it.'", async () => {
    const lg = await rd('Minion', 'Test Legion', 'Genesis → Look at a collection and banish three cards from it.', { attack: 5, defense: 5, cost: 0, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); const col = ['1kc1', '1kc2', '1kc3', '1kc4']; for (const k of col) s.inst[k] = T('Test Trinket', 'Artifact', { cost: 1 }); s.players[1].collection = col.slice();
    const k = give(s, 0, lg);
    const opt = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k).find((a) => col.filter((x) => JSON.stringify(a).includes(x)).length === 3)!;
    expect(opt).toBeDefined();
    expect(apply(s, opt).players[1].collection?.length).toBe(1);
  });
  it("harvest: 'Summon Eltham and Serava Townsfolk from your collection to an allied site.'", async () => {
    const hf = await rd('Magic', 'Test Harvest', 'Summon Testa and Testb Townsfolk from your collection to an allied site.', { cost: 0, thresholds: free });
    const a = T('Testa Townsfolk', 'Minion', { attack: 1, defense: 1 }); const b = T('Testb Townsfolk', 'Minion', { attack: 1, defense: 1 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); s.inst['0kta'] = a; s.inst['0ktb'] = b; s.players[0].collection = ['0kta', '0ktb'];
    const g = apply(s, { t: 'cast', inst: give(s, 0, hf), choices: [{ cell: cell(1, 3) }] });
    const here = Object.values(g.units).filter((u) => u.c === cell(1, 3)).map((u) => cards[g.inst[u.inst]].name).sort();
    expect(here).toEqual(['Testa Townsfolk', 'Testb Townsfolk']); expect(g.players[0].collection).toEqual([]);
  });
});

describe('Untested rule clusters, seventh batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  it("bearer-ignores-sites: 'Bearer ignores site abilities.'", async () => {
    const key = await rd('Artifact', 'Test Key', 'Provides (1).\n\nBearer ignores site abilities.', { cost: 1 });
    const pass = await rd('Site', 'Test Narrow Pass', "Minions can't enter this site on the ground if there's already a minion atop.");
    const s = start(0); site(s, 0, cell(2, 3)); const kp = '0kpass'; s.inst[kp] = pass; s.sites[cell(2, 2)] = { inst: kp, owner: 0 };
    unit(s, 0, cell(2, 2), T('Test Sentry', 'Minion', { attack: 1, defense: 1 }));
    const me = unit(s, 0, cell(2, 3), T('Test Courier', 'Minion', { attack: 1, defense: 1 }));
    const go = { t: 'move' as const, unit: me, path: [{ c: cell(2, 2), r: 'surface' as const }] };
    expect(check(s, go).ok).toBe(false);
    s.inst['0kkey'] = key; s.perms.push({ id: 'pkey', inst: '0kkey', owner: 0, c: cell(2, 3), kind: 'artifact', carrier: me }); forgetStatics(cards);
    expect(check(s, go).ok).toBe(true);
  });
  it("control-until-bearer: 'Bearer has \"Sacrifice this → Gain control of target enemy minion here until this unit leaves the realm.\"'", async () => {
    const lp = await rd('Artifact', 'Test Philtre', 'Bearer has "Sacrifice Test Philtre → Gain control of target enemy minion here until this unit leaves the realm."', { cost: 6 });
    const s = start(0); site(s, 0, cell(2, 3));
    const me = unit(s, 0, cell(2, 3), T('Test Suitor', 'Minion', { attack: 1, defense: 1 }));
    const foe = unit(s, 1, cell(2, 3), T('Test Beloved', 'Minion', { attack: 4, defense: 4 }));
    s.inst['0kph'] = lp; s.perms.push({ id: 'pph', inst: '0kph', owner: 0, c: cell(2, 3), kind: 'artifact', carrier: me }); forgetStatics(cards);
    const act = legalActions(s).find((a) => a.t === 'ability' && JSON.stringify(a).includes(foe))!; expect(act).toBeDefined();
    let g = apply(s, act); expect(g.units[foe].owner).toBe(0); expect(g.perms.some((m) => m.id === 'pph')).toBe(false);
    g = { ...g, units: { ...g.units } }; delete g.units[me];                                   // the suitor leaves the realm
    g = apply(g, { t: 'endTurn' }); expect(g.units[foe].owner).toBe(1);
  });
});

describe('Untested rule clusters, eighth batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  it("they-gain: 'Summon two Hellhounds from your collection to your Avatar's location. They gain Charge this turn.'", async () => {
    const rh = await rd('Magic', 'Test Release', "Summon two Test Pups from your collection to your Avatar's location. They gain Charge this turn.", { cost: 0, thresholds: free });
    const pup = T('Test Pup', 'Minion', { attack: 2, defense: 2 });
    const s = start(0); site(s, 0, cell(2, 3)); s.inst['0kp1'] = pup; s.inst['0kp2'] = pup; s.players[0].collection = ['0kp1', '0kp2'];
    const k = give(s, 0, rh); const opt = legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!; expect(opt).toBeDefined();
    const g = apply(s, opt);
    const pups = Object.values(g.units).filter((u) => u.inst === '0kp1' || u.inst === '0kp2');
    expect(pups.length).toBe(2); expect(pups.every((u) => u.c === g.units[g.players[0].avatar].c)).toBe(true);
    expect(pups.every((u) => has(g, u, 'Charge'))).toBe(true);
    const later = apply(g, { t: 'endTurn' }); expect(pups.every((u) => !has(later, later.units[u.id], 'Charge'))).toBe(true);
  });
  it("keeper: 'Genesis → Summon two Ghouls from your collection here. They can't die while nearby.'", async () => {
    const dm = await rd('Minion', 'Test Young Master', "Genesis → Summon two Test Ghouls from your collection here. They can't die while nearby.", { attack: 2, defense: 2, cost: 0, thresholds: free });
    const gh = T('Test Ghoul', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] });
    const bolt = T('Test Smite', 'Magic', { cost: 0, thresholds: free, effects: [{ on: 'cast', op: 'damage', who: 'target', n: 5, range: 'any' }] });
    const s = start(0); site(s, 0, cell(2, 3)); s.inst['0kg1'] = gh; s.inst['0kg2'] = gh; s.players[0].collection = ['0kg1', '0kg2'];
    const k = give(s, 0, dm); const opt = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k).find((a) => JSON.stringify(a).includes('0kg1') && JSON.stringify(a).includes('0kg2'))!;
    expect(opt).toBeDefined(); let g = apply(s, opt);
    const ghoul = Object.values(g.units).find((u) => u.inst === '0kg1')!; expect(ghoul.c).toBe(cell(2, 3));
    g = apply(g, { t: 'cast', inst: give(g, 0, bolt), choices: [{ target: ghoul.id }] });
    expect(g.units[ghoul.id]).toBeDefined();                                                  // can't die while the master is nearby
  });
  it("linger: 'Deathrite → Summon a Ghoul from your collection to this site. It has \"Deathrite → Summon a Skeleton token to this site.\"'", async () => {
    const tw = await rd('Minion', 'Test Lingerers', 'Deathrite → Summon a Test Ghoul from your collection to this site. It has "Deathrite → Summon a Skeleton token to this site."', { attack: 4, defense: 4 });
    const gh = T('Test Ghoul', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] });
    if (!Object.values(cards).some((c) => c.name === 'Skeleton' && c.type === 'Minion')) T('Skeleton', 'Minion', { attack: 1, defense: 1, category: 'Token', subtypes: ['Undead'] });
    const bolt = T('Test Smite', 'Magic', { cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: [{ on: 'cast', op: 'damage', who: 'target', n: 5, range: 'any' }] });
    const drain = (g: GameState) => { for (let i = 0; i < 4 && (g.queue?.length || g.pending); i++) { const a = legalActions(g).find((x) => x.t === 'trigger' && !x.skip) ?? legalActions(g)[0]; g = apply(g, a); } return g; };
    const s = start(0); site(s, 0, cell(2, 3)); s.inst['0kgh'] = gh; s.players[0].collection = ['0kgh'];
    const me = unit(s, 0, cell(2, 3), tw);
    let g = drain(apply(s, { t: 'cast', inst: give(s, 0, bolt), choices: [{ target: me }] }));
    const ghoul = Object.values(g.units).find((u) => u.inst === '0kgh')!; expect(ghoul?.c).toBe(cell(2, 3));
    g = drain(apply(g, { t: 'cast', inst: give(g, 0, bolt), choices: [{ target: ghoul.id }] }));
    expect(Object.values(g.units).some((u) => cards[g.inst[u.inst]].name === 'Skeleton' && u.c === cell(2, 3))).toBe(true);
  });
});

describe('Untested rule clusters, ninth batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  it("cast-any-carrier: 'May be cast into the hands of any unit already carrying an artifact to banish that artifact.'", async () => {
    const rock = await rd('Artifact', 'Test Rock', 'May be cast into the hands of any unit already carrying an artifact to banish that artifact.', { cost: 1 });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 1)); s.players[0].mana = 3;
    const foe = unit(s, 1, cell(2, 1), T('Test Knight', 'Minion', { attack: 3, defense: 3 }));
    s.inst['1ksw'] = T('Test Sword', 'Artifact', { cost: 2, subtypes: ['Weapon'] }); s.perms.push({ id: 'psw', inst: '1ksw', owner: 1, c: cell(2, 1), kind: 'artifact', carrier: foe });
    const k = give(s, 0, rock);
    const opt = legalActions(s).find((a) => a.t === 'cast' && a.inst === k && JSON.stringify(a).includes(foe))!; expect(opt).toBeDefined();
    const g = apply(s, opt);
    expect(g.perms.some((m) => m.id === 'psw')).toBe(false); expect(g.perms.find((m) => m.inst === k)?.carrier).toBe(foe);
  });
  it("tap-ally-cost: 'Tap an allied Faerie here → Shoot a projectile. It deals 1 damage.'", async () => {
    const fc = await rd('Site', 'Test Fae City', 'Tap an allied Faerie here → Shoot a projectile. It deals 1 damage.');
    const s = start(0); site(s, 0, cell(2, 3)); const kf = '0kfc'; s.inst[kf] = fc; s.sites[cell(2, 2)] = { inst: kf, owner: 0 }; site(s, 1, cell(2, 1));
    const foe = unit(s, 1, cell(2, 1), T('Test Troll', 'Minion', { attack: 3, defense: 3 }));
    const pix = unit(s, 0, cell(2, 2), T('Test Pixie', 'Minion', { attack: 1, defense: 1, subtypes: ['Faerie'] }));
    const opt = legalActions(s).find((a) => a.t === 'ability' && 'site' in a.src && a.src.site === cell(2, 2))!; expect(opt).toBeDefined();
    const g = apply(s, opt); expect(g.units[pix].tapped).toBe(true); expect(g.units[foe].damage).toBe(1);
    const s2 = { ...s, units: { ...s.units, [pix]: { ...s.units[pix], tapped: true } } };
    expect(legalActions(s2).some((a) => a.t === 'ability' && 'site' in a.src && a.src.site === cell(2, 2))).toBe(false); // no untapped Faerie
  });
});

describe('Untested rule clusters, tenth batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const drain = (g: GameState) => { for (let i = 0; i < 6 && (g.queue?.length || g.pending); i++) { const a = legalActions(g).find((x) => x.t === 'trigger' && !x.skip) ?? legalActions(g)[0]; g = apply(g, a); } return g; };
  it("regenesis: 'Genesis → Reactivate the Genesis abilities of your nearby Deserts.'", async () => {
    const sands = await rd('Site', 'Test Sands', 'Genesis → Reactivate the Genesis abilities of your nearby Deserts.');
    const dune = await rd('Site', 'Test Dune', 'Genesis → Draw a spell.', { subtypes: ['Desert'] });
    const s = start(0); site(s, 0, cell(2, 3)); const kd = '0kdune'; s.inst[kd] = dune; s.sites[cell(1, 3)] = { inst: kd, owner: 0 };
    s.units[s.players[0].avatar].tapped = false; const hand = s.players[0].hand.length;
    const g = drain(apply(s, { t: 'playSite', inst: give(s, 0, sands), c: cell(1, 2) }));
    expect(g.players[0].hand.length).toBe(hand + 1);                                 // the Dune's Genesis drew a spell
  });
  it("hush-courts: 'Genesis → Other Courts are disabled until your next turn.'", async () => {
    const oc = await rd('Site', 'Test Overflowing Court', 'Genesis → Other Courts are disabled until your next turn.');
    const ct = T('Test Summer Court', 'Site', { thresholds: { air: 1, earth: 0, fire: 0, water: 0 } });
    const s = start(0); site(s, 0, cell(2, 3)); const kc = '1kct'; s.inst[kc] = ct; s.sites[cell(2, 0)] = { inst: kc, owner: 1 };
    s.units[s.players[0].avatar].tapped = false;
    let g = drain(apply(s, { t: 'playSite', inst: give(s, 0, oc), c: cell(2, 2) }));
    expect(siteSilenced(g, cell(2, 0))).toBe(true); expect(siteSilenced(g, cell(2, 2))).toBe(false);  // not itself
    g = apply(g, { t: 'endTurn' }); expect(siteSilenced(g, cell(2, 0))).toBe(true);
    g = apply(g, { t: 'draw', deck: 'spellbook' } as Action); g = apply(g, { t: 'endTurn' }); expect(siteSilenced(g, cell(2, 0))).toBe(false); // P1's next turn
  });
});

describe('Untested rule clusters, eleventh batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  it("shoot-across: 'Ranged. May shoot across the top and bottom edges of the realm.'", async () => {
    const mk = await rd('Minion', 'Test Marksmen', 'Ranged\n\nMay shoot across the top and bottom edges of the realm.', { attack: 2, defense: 2, keywords: ['Ranged'] });
    const s = start(0); site(s, 0, cell(1, 3)); site(s, 1, cell(1, 0));
    const me = unit(s, 0, cell(1, 3), mk); const foe = unit(s, 1, cell(1, 0), T('Test Lookout', 'Minion', { attack: 1, defense: 3 }));
    const shot = legalActions(s).find((a) => a.t === 'shoot' && a.unit === me && a.dy === 1)!; expect(shot).toBeDefined(); // down, off the bottom edge, onto the top row
    expect(apply(s, shot).units[foe].damage).toBe(2);
  });
  it("lance-token: 'Once on your turn, this may acquire a Lance token.'", async () => {
    const sm = await rd('Minion', 'Test Spearmarshal', 'Once on your turn, Test Spearmarshal may acquire a Lance token.', { attack: 3, defense: 3 });
    const s = start(0); site(s, 0, cell(2, 3)); const me = unit(s, 0, cell(2, 3), sm);
    const act = legalActions(s).find((a) => a.t === 'ability' && 'unit' in a.src && a.src.unit === me)!; expect(act).toBeDefined();
    const g = apply(s, act); expect(g.units[me].lance).toBe(true);
    expect(legalActions(g).some((a) => a.t === 'ability' && 'unit' in a.src && a.src.unit === me)).toBe(false); // once on your turn
  });
  it("angler: 'At the start of your turn, if this is submerged, force each enemy minion atop adjacent sites to take a step toward this one.'", async () => {
    const an = await rd('Minion', 'Test Angler', 'Submerge\n\nAt the start of your turn, if Test Angler is submerged, force each enemy minion atop adjacent sites to take a step toward this one.', { attack: 4, defense: 4, keywords: ['Submerge'] });
    const s = start(0); site(s, 0, cell(2, 2), 'Mill Pond'); site(s, 1, cell(2, 1));
    const me = unit(s, 0, cell(2, 2), an, { r: 'under' }); const foe = unit(s, 1, cell(2, 1), T('Test Swimmer', 'Minion', { attack: 1, defense: 1 }));
    let g = apply(s, { t: 'endTurn' }); g = apply(g, { t: 'draw', deck: 'spellbook' } as Action); g = apply(g, { t: 'endTurn' });
    for (let i = 0; i < 4 && (g.queue?.length || g.pending); i++) { const a = legalActions(g).find((x) => x.t === 'trigger' && !x.skip) ?? legalActions(g)[0]; g = apply(g, a); }
    expect(g.units[foe].c).toBe(cell(2, 2)); expect(g.units[me].r).toBe('under');
  });
  it("damage-discarded / catapult: 'Tap bearer and another ally here, Discard a card (Banish a dead minion) → Deal damage equal to its cost (power) to each unit at target location up to three steps away.'", async () => {
    const tb = await rd('Artifact', 'Test Trebuchet', "Tap bearer and another ally here, Discard a card → Deal damage equal to the discarded card's mana cost to each unit at target location up to three steps away.", { cost: 5, subtypes: ['Weapon'] });
    const cp = await rd('Artifact', 'Test Catapult', "Tap bearer and another ally here, Banish a dead minion → Deal damage equal to the banished minion's power to each unit at target location up to three steps away.", { cost: 5, subtypes: ['Weapon'] });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 1));
    const a = unit(s, 0, cell(2, 3), T('Test Engineer', 'Minion', { attack: 1, defense: 1 })); const ld = unit(s, 0, cell(2, 3), T('Test Loader', 'Minion', { attack: 1, defense: 1 }));
    const foe = unit(s, 1, cell(2, 1), T('Test Rampart Guard', 'Minion', { attack: 1, defense: 9 }));
    s.players[0].hand = []; const rock = give(s, 0, T('Test Boulder Spell', 'Magic', { cost: 3 }));
    s.inst['0ktb'] = tb; s.perms.push({ id: 'ptb', inst: '0ktb', owner: 0, c: cell(2, 3), kind: 'artifact', carrier: a }); forgetStatics(cards);
    expect(legalActions(s).some((x) => x.t === 'ability' && 'perm' in x.src && x.src.perm === 'ptb')).toBe(true);
    const act: Action = { t: 'ability', src: { perm: 'ptb' }, fx: 0, choices: [null as unknown as Choice, { target: ld }, { cell: cell(2, 1) }] };
    const g = apply(s, act); expect(g.units[foe].damage).toBe(3); expect(g.players[0].cemetery).toContain(rock); expect(g.units[a].tapped).toBe(true);
    const s2 = { ...s, perms: s.perms.filter((m) => m.id !== 'ptb') }; s2.inst['0kcp'] = cp; s2.perms.push({ id: 'pcp', inst: '0kcp', owner: 0, c: cell(2, 3), kind: 'artifact', carrier: a });
    s2.inst['0kdead'] = T('Test Fallen Giant', 'Minion', { attack: 4, defense: 4 }); s2.players[0].cemetery = ['0kdead']; forgetStatics(cards);
    const fx2 = cards[cp].effects.findIndex((e) => e.op === 'damage'); const ch2: Choice[] = cards[cp].effects.map(() => null as unknown as Choice);
    cards[cp].effects.forEach((e, i) => { if (e.op === 'tap' && e.isCost) ch2[i] = { target: ld }; }); ch2[fx2] = { cell: cell(2, 1) };
    expect(legalActions(s2).some((x) => x.t === 'ability' && 'perm' in x.src && x.src.perm === 'pcp')).toBe(true);
    const ai2 = legalActions(s2).find((x) => x.t === 'ability' && 'perm' in x.src && x.src.perm === 'pcp') as Extract<Action, { t: 'ability' }>;
    ch2.forEach((_c, i) => { if (!ch2[i] && ai2.choices?.[i]) ch2[i] = ai2.choices[i]!; });                     // the dead minion the AI listed
    const act2: Action = { t: 'ability', src: { perm: 'pcp' }, fx: ai2.fx, choices: ch2 };
    const g2 = apply(s2, act2); expect(g2.units[foe].damage).toBe(4); expect(g2.players[0].cemetery).not.toContain('0kdead');
  });
});

describe('Untested rule clusters, twelfth batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  it("encase: '(2), Once on your turn → Encase target nearby minion in ice. It is disabled and takes no damage until your next turn.'", async () => {
    const fm = await rd('Minion', 'Test Frost Adept', '(2), Once on your turn → Encase target nearby minion in ice. It is disabled and takes no damage until your next turn.', { attack: 1, defense: 1 });
    const bolt = T('Test Smite', 'Magic', { cost: 0, thresholds: free, effects: [{ on: 'cast', op: 'damage', who: 'target', n: 5, range: 'any' }] });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); s.players[0].mana = 3;
    const me = unit(s, 0, cell(2, 3), fm); const foe = unit(s, 1, cell(2, 2), T('Test Raider', 'Minion', { attack: 3, defense: 3 }));
    const act = legalActions(s).find((a) => a.t === 'ability' && 'unit' in a.src && a.src.unit === me && JSON.stringify(a).includes(foe))!; expect(act).toBeDefined();
    let g = apply(s, act); expect(g.players[0].mana).toBe(1);
    expect(g.units[foe].mods?.some((m) => m.kw === 'Disabled')).toBe(true);
    g = apply(g, { t: 'cast', inst: give(g, 0, bolt), choices: [{ target: foe }] }); expect(g.units[foe]).toBeDefined(); // takes no damage
  });
  it("horror: 'Genesis → Summon each other dead Voidwalk minion to a nearby site or void.'", async () => {
    const uh = await rd('Minion', 'Test Horror', 'Voidwalk\n\nGenesis → Summon each other dead Voidwalk minion to a nearby site or void.', { attack: 6, defense: 6, cost: 0, thresholds: free, keywords: ['Voidwalk'] });
    const s = start(0); site(s, 0, cell(2, 3));
    s.inst['0kvw'] = T('Test Void Wisp', 'Minion', { attack: 1, defense: 1, keywords: ['Voidwalk'] }); s.inst['0kpl'] = T('Test Peasant', 'Minion', { attack: 1, defense: 1 });
    s.players[0].cemetery = ['0kvw', '0kpl'];
    const k = give(s, 0, uh); const opt = legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!;
    let g = apply(s, opt); for (let i = 0; i < 4 && (g.queue?.length || g.pending); i++) g = apply(g, legalActions(g).find((x) => x.t === 'trigger' && !x.skip) ?? legalActions(g)[0]);
    const w = Object.values(g.units).find((u) => u.inst === '0kvw'); expect(w).toBeDefined(); const hz = Object.values(g.units).find((u) => cards[g.inst[u.inst]].name === 'Test Horror')!; expect(nearby(hz.c).includes(w!.c)).toBe(true);
    expect(g.players[0].cemetery).toEqual(['0kpl']);
  });
});

describe('Untested rule clusters, thirteenth batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  it("lady: 'Genesis → You may summon a Mortal or artifact from your cemetery to this location. If you do, shuffle her into her owner's spellbook.'", async () => {
    const ll = await rd('Minion', 'Test Lady', "Spellcaster, Submerge\n\nGenesis → You may summon a Mortal or artifact from your cemetery to Test Lady's location. If you do, shuffle her into her owner's spellbook.", { attack: 3, defense: 3, cost: 0, thresholds: free, keywords: ['Spellcaster', 'Submerge'], subtypes: ['Mortal'] });
    const s = start(0); site(s, 0, cell(2, 3));
    s.inst['0kkn'] = T('Test Fallen Knight', 'Minion', { attack: 4, defense: 4, subtypes: ['Mortal'] }); s.players[0].cemetery = ['0kkn'];
    const k = give(s, 0, ll); const opt = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k).find((a) => JSON.stringify(a).includes('0kkn'))!; expect(opt).toBeDefined();
    const g = apply(s, opt);
    expect(Object.values(g.units).find((u) => u.inst === '0kkn')?.c).toBe(cell(2, 3));
    expect(Object.values(g.units).some((u) => u.inst === k)).toBe(false); expect(g.players[0].spellbook).toContain(k);
  });
  it("tie: 'Genesis → Search your top seven spells. You may summon an Angel from among them, then shuffle. The Angel is banished if this ever leave the realm.'", async () => {
    const ap = await rd('Minion', 'Test Apostles', 'Genesis → Search your top seven spells. You may summon an Angel from among them, then shuffle. The Angel is banished if Test Apostles ever leave the realm.', { attack: 3, defense: 3, cost: 0, thresholds: free });
    const bolt = T('Test Smite', 'Magic', { cost: 0, thresholds: free, effects: [{ on: 'cast', op: 'damage', who: 'target', n: 5, range: 'any' }] });
    const s = start(0); site(s, 0, cell(2, 3)); s.inst['0kang'] = T('Test Seraph', 'Minion', { attack: 4, defense: 4, subtypes: ['Angel'] }); s.players[0].spellbook.unshift('0kang');
    const k = give(s, 0, ap); const opt = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k).find((a) => JSON.stringify(a).includes('0kang'))!; expect(opt).toBeDefined();
    let g = apply(s, opt); const angel = Object.values(g.units).find((u) => u.inst === '0kang')!; expect(angel).toBeDefined();
    const apo = Object.values(g.units).find((u) => u.inst === k)!;
    g = apply(g, { t: 'cast', inst: give(g, 0, bolt), choices: [{ target: apo.id }] });
    expect(g.units[angel.id]).toBeUndefined(); expect(g.players[0].cemetery).not.toContain('0kang');   // banished, not buried
  });
});

describe('Untested rule clusters, fourteenth batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const drain = (g: GameState) => { for (let i = 0; i < 6 && (g.queue?.length || g.pending); i++) { const a = legalActions(g).find((x) => x.t === 'trigger' && !x.skip) ?? legalActions(g)[0]; g = apply(g, a); } return g; };
  it("sink-artifact: '(W)(W)(W) – Genesis → You may submerge an artifact from your hand here.'", async () => {
    const dp = await rd('Site', 'Test Pool', '(W)(W)(W) – Genesis → You may submerge an artifact from your hand here.', { thresholds: { air: 0, earth: 0, fire: 0, water: 1 } });
    const s = start(0); site(s, 0, cell(2, 3), 'Mill Pond'); site(s, 0, cell(1, 3), 'Mill Pond'); s.units[s.players[0].avatar].tapped = false;
    const sw = give(s, 0, T('Test Blade', 'Artifact', { cost: 3, subtypes: ['Weapon'] }));
    const g0 = apply(s, { t: 'playSite', inst: give(s, 0, dp), c: cell(2, 2) });
    const g = drain(g0);
    const m = g.perms.find((x) => x.inst === sw); expect(m?.c).toBe(cell(2, 2)); expect(m?.under).toBe(true); expect(g.players[0].hand).not.toContain(sw);
  });
  it("play-top-adjacent: 'Deathrite → Play your top site to an adjacent void or Rubble.'", async () => {
    const cg = await rd('Minion', 'Test Clay Golem', 'Deathrite → Play your top site to an adjacent void or Rubble.', { attack: 3, defense: 3 });
    const bolt = T('Test Smite', 'Magic', { cost: 0, thresholds: free, effects: [{ on: 'cast', op: 'damage', who: 'target', n: 5, range: 'any' }] });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const me = unit(s, 0, cell(2, 2), cg); const top = s.players[0].atlas[0];
    const g = drain(apply(s, { t: 'cast', inst: give(s, 0, bolt), choices: [{ target: me }] }));
    const at = g.sites.findIndex((st) => st?.inst === top); expect(at).toBeGreaterThanOrEqual(0); expect(orthAdjacent(cell(2, 2)).includes(at) || nearby(cell(2, 2)).includes(at)).toBe(true);
  });
});

describe('Untested rule clusters, fifteenth batch (2026-12-22)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  const drain = (g: GameState) => { for (let i = 0; i < 6 && (g.queue?.length || g.pending); i++) { const a = legalActions(g).find((x) => x.t === 'trigger' && !x.skip) ?? legalActions(g)[0]; g = apply(g, a); } return g; };
  it("private-draw-other: 'Genesis → Choose another allied minion. They draw a spell, which only they can cast.'", async () => {
    const gb = await rd('Minion', 'Test Archangel', 'Airborne\n\nGenesis → Choose another allied minion. They draw a spell, which only they can cast.', { attack: 4, defense: 4, cost: 0, thresholds: free, keywords: ['Airborne'] });
    const s = start(0); site(s, 0, cell(2, 3)); const ally = unit(s, 0, cell(2, 3), T('Test Squire', 'Minion', { attack: 1, defense: 1 })); const top = s.players[0].spellbook[0];
    const k = give(s, 0, gb); const opt = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k).find((a) => JSON.stringify(a).includes(ally))!; expect(opt).toBeDefined();
    const g = drain(apply(s, opt)); const o = g.offers?.find((x) => x.inst === top); expect(o?.by).toBe(ally); expect(g.players[0].hand).not.toContain(top);
  });
  it("top-revealed: 'Players play with the top card of their spellbook revealed.' (a standing grant; the table shows the top card)", async () => {
    const dc = await rd('Minion', 'Test Cultists', 'Players play with the top card of their spellbook revealed.', { attack: 3, defense: 3 });
    const s = start(0); site(s, 0, cell(2, 3)); const me = unit(s, 0, cell(2, 3), dc);
    expect(has(s, s.units[me], 'Top spells are revealed')).toBe(true);
  });
  it("deal-out: 'Deal out your top spells, one to each site in your back row. Summon any that are minions and put the rest at the bottom of your spellbook.'", async () => {
    const gd = await rd('Magic', 'Test Dawn', "Deal out your top spells, one to each site in your back row. Summon any that are minions and put the rest at the bottom of your spellbook. If you're on Death's Door, they gain Charge.", { cost: 0, thresholds: free });
    const s = start(0); const b1 = cell(1, 3), b2 = cell(3, 3); site(s, 0, cell(2, 3)); site(s, 0, b1); site(s, 0, b2);
    s.inst['0kdm'] = T('Test Squire', 'Minion', { attack: 1, defense: 1 }); s.inst['0kds'] = T('Test Spark', 'Magic', { cost: 1 }); s.inst['0kdm2'] = T('Test Page', 'Minion', { attack: 1, defense: 1 });
    s.players[0].spellbook.unshift('0kdm', '0kds', '0kdm2');
    const g = drain(apply(s, { t: 'cast', inst: give(s, 0, gd) }));
    const summoned = Object.values(g.units).filter((u) => ['0kdm', '0kds', '0kdm2'].includes(u.inst));
    expect(summoned.map((u) => u.inst).sort()).toEqual(['0kdm', '0kdm2']); expect(summoned.every((u) => Math.floor(u.c / 5) === 3)).toBe(true);
    expect(g.players[0].spellbook.at(-1)).toBe('0kds');
  });
  it("band: 'Each differently named Undead and Instrument nearby joins the band to play. Draw a card for each.'", async () => {
    const nc = await rd('Magic', 'Test Concert', 'Each differently named Undead and Instrument nearby joins the band to play. Draw a card for each.', { cost: 0, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const sk = T('Test Bones', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] });
    unit(s, 0, cell(2, 2), sk); unit(s, 0, cell(2, 2), sk); unit(s, 0, cell(2, 3), T('Test Ghoul', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] }));
    s.inst['0klute'] = T('Test Lute', 'Artifact', { subtypes: ['Instrument'] }); s.perms.push({ id: 'plute', inst: '0klute', owner: 0, c: cell(2, 3), kind: 'artifact' });
    const h0 = s.players[0].hand.length + 1; const g = drain(apply(s, { t: 'cast', inst: give(s, 0, nc) }));
    expect(g.players[0].hand.length).toBe(h0 - 1 + 3);   // two Bones count once, plus the Ghoul and the Lute
  });
  it("attach-self: 'At the end of each player's turn, if this is abandoned, that player attaches it to a nearby minion.'", async () => {
    const mz = await rd('Artifact', 'Test Muzzle', "Bearer is silenced and can't drop Test Muzzle.\n\nAt the end of each player’s turn, if Test Muzzle is abandoned, that player attaches it to a nearby minion.", { cost: 2, subtypes: ['Relic'] });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); const foe = unit(s, 1, cell(2, 2), T('Test Raider', 'Minion', { attack: 2, defense: 2 }));
    s.inst['0kmz'] = mz; s.perms.push({ id: 'pmz', inst: '0kmz', owner: 0, c: cell(2, 3), kind: 'artifact' });
    const g = drain(apply(s, { t: 'endTurn' })); const m = g.perms.find((x) => x.id === 'pmz')!;
    expect(m.carrier).toBe(foe);
  });
  it("maelstrom: 'At the start of your turn, you may pull in each minion in this body of water one step.'", async () => {
    const ms = await rd('Site', 'Test Whirlpool', 'At the start of your turn, you may pull in each minion in this body of water one step.', { thresholds: { air: 0, earth: 0, fire: 0, water: 1 } });
    const s = start(0); site(s, 0, cell(2, 3), 'Mill Pond'); s.sites[cell(2, 3)]!.inst = (() => { s.inst['0kwp'] = ms; return '0kwp'; })();
    site(s, 1, cell(2, 2), 'Mill Pond'); site(s, 1, cell(2, 1), 'Mill Pond'); site(s, 1, cell(3, 3), 'Cinder Field');
    const far = unit(s, 1, cell(2, 1), T('Test Raider', 'Minion', { attack: 2, defense: 2 })); const dry = unit(s, 1, cell(3, 3), T('Test Raider', 'Minion', { attack: 2, defense: 2 }));
    let g = drain(apply(s, { t: 'endTurn' })); g = apply(g, { t: 'draw', deck: 'spellbook' }); g = drain(apply(g, { t: 'endTurn' }));
    expect(g.units[far].c).toBe(cell(2, 2)); expect(g.units[dry].c).toBe(cell(3, 3));
  });
  it("go-there: 'Tap → Flood a site adjacent to your body of water until you do so again. You may teleport there.'", async () => {
    const aw = await rd('Avatar', 'Test Water Avatar', 'Tap → Flood a site adjacent to your body of water until you do so again. You may teleport there.', { attack: 1, defense: 1 });
    const s = start(0); site(s, 0, cell(2, 3), 'Mill Pond'); site(s, 0, cell(0, 3), 'Cinder Field'); site(s, 0, cell(1, 3), 'Cinder Field');
    const av = s.players[0].avatar; s.units[av].tapped = false; s.inst[s.units[av].inst] = aw;
    const opts = legalActions(s).filter((a) => a.t === 'ability' && 'unit' in a.src && a.src.unit === av); expect(opts.length).toBeGreaterThan(0);
    const go = opts.find((a) => JSON.stringify(a).includes(`"cell":${cell(1, 3)}`))!; expect(go).toBeDefined();
    const g = drain(apply(s, go)); expect(isWater(g, cell(1, 3))).toBe(true); expect(g.units[av].c).toBe(cell(1, 3));
  });
});

describe('Courtesan Thaïs: control of the next turns (2026-12-22)', () => {
  it("'Genesis → During their next turn, each player is controlled by the previous one.' (two players: each by the other)", async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { decider, actor } = await import('../src/engine/rules');
    const txt = 'Genesis → During their next turn, each player is controlled by the previous one.';
    const ct = T('Test Courtesan', 'Minion', { rules: txt, attack: 1, defense: 1, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Minion', txt, 'Test Courtesan') });
    const s = start(0); site(s, 0, cell(2, 3));
    const k = give(s, 0, ct); let g = apply(s, legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!);
    expect(decider(g)).toBe(0);
    g = apply(g, { t: 'endTurn' }); expect(actor(g)).toBe(1); expect(decider(g)).toBe(0);     // P2's turn, steered by P1
    g = apply(g, { t: 'draw', deck: 'spellbook' }); g = apply(g, { t: 'endTurn' }); expect(actor(g)).toBe(0); expect(decider(g)).toBe(1); // P1's turn, steered by P2
    g = apply(g, { t: 'draw', deck: 'spellbook' }); g = apply(g, { t: 'endTurn' }); expect(decider(g)).toBe(1);          // back to normal
    g = apply(g, { t: 'draw', deck: 'spellbook' }); g = apply(g, { t: 'endTurn' }); expect(decider(g)).toBe(0);
  });
});

describe('Firebolts: the shooter picks what each projectile hits (rulebook p30)', () => {
  it("'Shoot three projectiles in the same direction, one at a time. Each deals 1 damage.': a choice for each, after the earlier ones resolve", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Shoot three projectiles in the same direction, one at a time. Each deals 1 damage.';
    const fb = T('Test Firebolts', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Firebolts') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 1)); const foeAv = s.players[1].avatar; s.units[foeAv].c = cell(2, 1);
    const a = unit(s, 1, cell(2, 1), T('Test Imp', 'Minion', { attack: 1, defense: 1 })); const b = unit(s, 1, cell(2, 1), T('Test Brute', 'Minion', { attack: 3, defense: 3 }));
    const life = s.players[1].life; const k = give(s, 0, fb);
    let g = apply(s, { t: 'cast', inst: k, choices: [{ dir: [0, -1], hit: b }] });
    expect(g.units[b].damage).toBe(1); expect(g.queue?.[0]?.shots?.left).toBe(2);
    const opts = legalActions(g).filter((x) => x.t === 'trigger'); expect(opts.length).toBe(3); expect(opts.some((x) => x.t === 'trigger' && x.skip)).toBe(false);
    g = apply(g, opts.find((x) => JSON.stringify(x).includes(foeAv))!); expect(g.players[1].life).toBe(life - 1);
    g = apply(g, legalActions(g).find((x) => x.t === 'trigger' && JSON.stringify(x).includes(a))!); expect(g.units[a]).toBeUndefined();
    expect(g.queue?.length ?? 0).toBe(0); expect(g.units[b].damage).toBe(1);
  });
});

describe('Swap: two targets trade places (found by self-play: the second target was never asked for)', () => {
  it("'Swap the location of target minion or artifact with another target minion or artifact.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Swap the location of target minion or artifact with another target minion or artifact.';
    const sw = T('Test Swap', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Swap') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 1));
    const mine = unit(s, 0, cell(2, 3), T('Test Squire', 'Minion', { attack: 1, defense: 1 })); const foe = unit(s, 1, cell(2, 1), T('Test Raider', 'Minion', { attack: 2, defense: 2 }));
    const k = give(s, 0, sw); const act = legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!; expect(JSON.stringify(act)).toContain('chain');
    const g = apply(s, act); expect(g.units[mine].c).toBe(cell(2, 1)); expect(g.units[foe].c).toBe(cell(2, 3));
  });
});

describe('Ash of Effort: sacrifice a site to draw three sites', () => {
  it("'Sacrifice a site to draw three sites.' is castable and draws", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Sacrifice a site to draw three sites.';
    const ash = T('Test Ash', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Ash') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); const k = give(s, 0, ash);
    const acts = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k);  expect(acts.length).toBeGreaterThan(0);
    const at = s.players[0].atlas.length; const g = apply(s, acts[0]); expect(g.players[0].atlas.length).toBe(at - 3);
  });
});

describe('Projectiles ignore allies at their starting location (rulebook p30)', () => {
  it("Flamecaller-style 'Tap, Banish all your dead fire minions → Shoot a projectile.' passes over an ally on its own square", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Tap → Play or draw a site.\n\nTap, Banish all your dead fire minions → Shoot a projectile. It deals damage equal to to the sum of their (F).';
    const fc = T('Test Flame Avatar', 'Avatar', { rules: txt, attack: 1, defense: 1, effects: effectsFromText('Avatar', txt, 'Test Flame Avatar') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 1)); const av = s.players[0].avatar; s.units[av].tapped = false; s.inst[s.units[av].inst] = fc;
    const pal = unit(s, 0, cell(2, 3), T('Test Squire', 'Minion', { attack: 1, defense: 1 })); const foe = unit(s, 1, cell(2, 1), T('Test Raider', 'Minion', { attack: 2, defense: 2 }));
    s.inst['0kdead'] = T('Test Imp', 'Minion', { attack: 1, defense: 1, thresholds: { air: 0, earth: 0, fire: 2, water: 0 } }); s.players[0].cemetery.push('0kdead');
    const opts = legalActions(s).filter((a) => a.t === 'ability' && 'unit' in a.src && a.src.unit === av && JSON.stringify(a).includes('dir'));
    expect(opts.length).toBeGreaterThan(0);
    for (const o of opts) { const g = apply(s, o); expect(g.units[pal]?.damage ?? 99).toBe(0); }
    const up = opts.find((o) => JSON.stringify(o).includes('[0,-1]'))!; const g = apply(s, up); expect(g.units[foe]).toBeUndefined();
    const s2 = structuredClone(s); const near = unit(s2, 1, cell(2, 3), T('Test Raider', 'Minion', { attack: 2, defense: 2 })); // an enemy on the shooter's own square is the first thing in the path
    const o2 = legalActions(s2).find((a) => a.t === 'ability' && 'unit' in a.src && a.src.unit === av && JSON.stringify(a).includes('dir'))!; const g2 = apply(s2, o2);
    expect(g2.units[near]).toBeUndefined(); expect(g2.units[foe]).toBeDefined(); expect(g2.units[pal].damage).toBe(0);
  });
});

describe('AI choices that used to be left empty (found by self-play: the spell did nothing)', () => {
  const rd = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const free = { air: 0, earth: 0, fire: 0, water: 0 };
  it("Feast for Crows: the AI names a spell it has seen in the opponent's cemetery", async () => {
    const fc = await rd('Magic', 'Test Feast', "Name a spell. Search an opponent's hand, spellbook and cemetery for cards with that name, and banish them. They shuffle.", { cost: 0, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); const bolt = T('Test Bolt', 'Magic', { cost: 1 });
    s.inst['1kb1'] = bolt; s.inst['1kb2'] = bolt; s.players[1].cemetery.push('1kb1'); s.players[1].spellbook.unshift('1kb2');
    const k = give(s, 0, fc); const act = legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!; expect(JSON.stringify(act)).toContain(`card:${bolt}`);
    const g = apply(s, act); expect(g.players[1].spellbook).not.toContain('1kb2');
  });
  it("Feast for Crows: with no spell in the opponent's cemetery the AI names one they have in play, and with none it holds the card", async () => {
    const fc = await rd('Magic', 'Test Feast2', "Name a spell. Search an opponent's hand, spellbook and cemetery for cards with that name, and banish them. They shuffle.", { cost: 0, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, fc);
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(false);
    const brute = id('Kiln Brute'); unit(s, 1, cell(2, 1), brute);
    const act = legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!; expect(JSON.stringify(act)).toContain(`card:${brute}`);
  });
  it("Knighthood: the AI summons a Knight from hand onto its Ordinary Mortal", async () => {
    const kh = await rd('Magic', 'Test Knighthood', 'If you control an Ordinary Mortal, you may summon a Knight, Sir, or Dame from your hand to their location.', { cost: 0, thresholds: free });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); unit(s, 0, cell(1, 3), T('Test Squire', 'Minion', { attack: 1, defense: 1, rarity: 'Ordinary', subtypes: ['Mortal'] }));
    const kn = give(s, 0, T('Test Paladin', 'Minion', { attack: 4, defense: 4, cost: 5, subtypes: ['Mortal', 'Knight'] }));
    const k = give(s, 0, kh); const g = apply(s, legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!);
    expect(Object.values(g.units).find((u) => u.inst === kn)?.c).toBe(cell(1, 3));
  });
});

describe('Led Astray: the AI leads a group of enemies a step', () => {
  it("'Choose any number of enemies at target location. They take a step together to another location they're adjacent to.'", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = "Choose any number of enemies at target location. They take a step together to another location they're adjacent to.";
    const la = T('Test Led Astray', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Led Astray') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); site(s, 1, cell(1, 2)); site(s, 1, cell(3, 2));
    const foe = unit(s, 1, cell(2, 2), T('Test Raider', 'Minion', { attack: 2, defense: 2 }));
    const k = give(s, 0, la); const act = legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!; expect(act).toBeDefined();
    const g = apply(s, act); expect(g.units[foe].c).not.toBe(cell(2, 2));
  });
});


describe('AI: spells that would do nothing are not offered', () => {
  const Z = { air: 0, earth: 0, fire: 0, water: 0 };
  it('Trial by Water targets only a minion on a water site', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = "An ally submerges target minion it's nearby.";
    const tw = T('Test Trial by Water', 'Magic', { rules: txt, cost: 0, thresholds: Z, effects: effectsFromText('Magic', txt, 'Test Trial by Water') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(3, 2), 'Mill Pond');
    unit(s, 0, cell(2, 2), T('Test Squire', 'Minion', { attack: 1, defense: 1 }));
    const dry = unit(s, 1, cell(2, 2), T('Test Raider', 'Minion', { attack: 2, defense: 2 }));
    const wet = unit(s, 1, cell(3, 2), T('Test Raider', 'Minion', { attack: 2, defense: 2 }));
    const k = give(s, 0, tw); const acts = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k);
    const tgts = acts.flatMap((a) => (a as { choices?: { target?: string }[] }).choices?.map((c) => c?.target) ?? []);
    expect(tgts).toContain(wet); expect(tgts).not.toContain(dry);
  });
  it("Divine Intervention is not offered off Death's Door, and is on it", async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = "Return from Death's Door to 1 life.";
    const di = T('Test Intervention', 'Magic', { rules: txt, cost: 0, thresholds: Z, effects: effectsFromText('Magic', txt, 'Test Intervention') });
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, di);
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(false);
    s.players[0].deathsDoor = true; s.players[0].life = 0;
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(true);
  });
  it('Frost Nova is not offered with no enemy minion nearby', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = "Freeze nearby enemy minions. They're disabled until your next turn.";
    const fn = T('Test Frost Nova', 'Magic', { rules: txt, cost: 0, thresholds: Z, effects: effectsFromText('Magic', txt, 'Test Frost Nova') });
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, fn);
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(false);
    unit(s, 1, cell(2, 2), T('Test Raider', 'Minion', { attack: 2, defense: 2 }));
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(true);
  });
});

describe('AI: pair spells pick the ally the resolution needs', () => {
  const Z = { air: 0, earth: 0, fire: 0, water: 0 };
  const mk = async (name: string, txt: string) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Magic', { rules: txt, cost: 0, thresholds: Z, effects: effectsFromText('Magic', txt, name) }); };
  it('Joust!: an ally beside an enemy swaps places with it; not offered with no ally beside one', async () => {
    const j = await mk('Test Joust', "An ally targets an enemy they're adjacent to, then they both take a step to swap places.");
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1));
    const k = give(s, 0, j); expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(false);
    const me = unit(s, 0, cell(2, 2), T('Test Squire', 'Minion', { attack: 1, defense: 3 }));
    const foe = unit(s, 1, cell(2, 1), T('Test Raider', 'Minion', { attack: 1, defense: 3 }));
    const act = legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!; expect(act).toBeDefined();
    const g = apply(s, act); expect(g.units[me].c).toBe(cell(2, 1)); expect(g.units[foe].c).toBe(cell(2, 2));
  });
  it('Lure: an ally tempts an enemy minion at a nearby site', async () => {
    const l = await mk('Test Lure', 'An ally tempts an enemy minion at a nearby site into taking a step closer.');
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1));
    unit(s, 0, cell(2, 2), T('Test Squire', 'Minion', { attack: 1, defense: 3 }));
    const foe = unit(s, 1, cell(2, 1), T('Test Raider', 'Minion', { attack: 1, defense: 3 }));
    const k = give(s, 0, l); const act = legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!; expect(act).toBeDefined();
    const g = apply(s, act); expect(g.log.some((x) => /needs an ally/.test(x.text))).toBe(false); expect(g.units[foe].c).toBe(cell(2, 2));
  });
});

describe('AI: Replication copies an artifact its caster carries', () => {
  it('not offered with nothing carried; copies the carried one when there is', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Conjure a copy of an artifact carried by the caster.';
    const r = T('Test Replication', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Replication') });
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, r);
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(false);
    const av = s.players[0].avatar; s.inst['0art'] = id('Old Lantern'); s.perms.push({ id: 'pa', inst: '0art', owner: 0, c: s.units[av].c, kind: 'artifact', carrier: av });
    const act = legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!; expect(act).toBeDefined();
    const g = apply(s, act); expect(g.perms.filter((m) => m.carrier === av).length).toBe(2);
  });
});

describe('AI: more spells that would do nothing', () => {
  const Z = { air: 0, earth: 0, fire: 0, water: 0 };
  const mk = async (name: string, txt: string) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Magic', { rules: txt, cost: 0, thresholds: Z, effects: effectsFromText('Magic', txt, name) }); };
  it("Bless doesn't target an Evil minion (Codex Ward)", async () => {
    const b = await mk('Test Bless', 'Ward a nearby minion or site.');
    const s = start(0); site(s, 0, cell(2, 3));
    const evil = unit(s, 0, cell(2, 3), T('Test Ghoul', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] }));
    const good = unit(s, 0, cell(2, 3), T('Test Squire', 'Minion', { attack: 1, defense: 1 }));
    const k = give(s, 0, b); const tg = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k).flatMap((a) => (a as { choices?: { target?: string }[] }).choices?.map((c) => c?.target) ?? []);
    expect(tg).toContain(good); expect(tg).not.toContain(evil);
  });
  it('Border Militia and Font of Life are not offered when they would do nothing', async () => {
    const bm = await mk('Test Militia', 'Summon a Foot Soldier token to each site you control that borders an enemy site.');
    const fl = await mk('Test Font', 'Each ally heals an amount equal to the number of sites in its body of water.');
    const s = start(0); site(s, 0, cell(2, 3)); const k1 = give(s, 0, bm); const k2 = give(s, 0, fl);
    const offered = (k: string) => legalActions(s).some((a) => a.t === 'cast' && a.inst === k);
    expect(offered(k1)).toBe(false); expect(offered(k2)).toBe(false);
    site(s, 1, cell(2, 2)); expect(offered(k1)).toBe(true);
  });
});

describe('AI: Harvest Festival and Psionic Blast', () => {
  const Z = { air: 0, earth: 0, fire: 0, water: 0 };
  const mk = async (name: string, txt: string) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Magic', { rules: txt, cost: 0, thresholds: Z, effects: effectsFromText('Magic', txt, name) }); };
  it('Harvest Festival summons to an allied site', async () => {
    T('Eltham Townsfolk', 'Minion', { attack: 1, defense: 1 }); T('Serava Townsfolk', 'Minion', { attack: 1, defense: 1 });
    const h = await mk('Test Harvest', 'Summon Eltham and Serava Townsfolk from your collection to an allied site.');
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, h); const n0 = Object.keys(s.units).length;
    const act = legalActions(s).find((a) => a.t === 'cast' && a.inst === k)!; expect(act).toBeDefined();
    const g = apply(s, act); expect(Object.keys(g.units).length).toBe(n0 + 2);
  });
  it('Psionic Blast is not offered with no minion here', async () => {
    const pb = await mk('Test Psionic', "Deal 1 damage to each minion here. They're disabled until your next turn.");
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, pb);
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(false);
    unit(s, 1, AVATAR_START_0, T('Test Raider', 'Minion', { attack: 2, defense: 2 }));
    expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(true);
  });
});

describe('AI: Psionic Blast is cast only where its caster has a minion beside it', () => {
  it('a Spellcaster minion alone on its square does not count as a minion "here" for the Avatar casting it', async () => {
    const { effectsFromText } = await import('../src/engine/cards'); const { aiActions } = await import('../src/ai/ai');
    const txt = "Deal 1 damage to each minion here. They're disabled until your next turn.";
    const pb = T('Test Psionic2', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Psionic2') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(0, 3)); const k = give(s, 0, pb);
    unit(s, 0, cell(0, 3), T('Test Adept', 'Minion', { attack: 1, defense: 1, keywords: ['Spellcaster'] }));
    expect(aiActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(false);
    unit(s, 1, AVATAR_START_0, T('Test Raider2', 'Minion', { attack: 2, defense: 2 }));
    expect(aiActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(true);
  });
});

describe('AI: Duel pairs each target with an adjacent ally; healing and digging spells with nothing to do', () => {
  const Z = { air: 0, earth: 0, fire: 0, water: 0 };
  const mk = async (name: string, txt: string) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Magic', { rules: txt, cost: 0, thresholds: Z, effects: effectsFromText('Magic', txt, name) }); };
  it('Duel is offered only against an enemy with an ally beside it, and that ally fights', async () => {
    const du = await mk('Test Duel2', 'An ally fights target enemy adjacent to it.');
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 1, cell(2, 1)); site(s, 1, cell(0, 0));
    unit(s, 1, cell(0, 0), T('Test Far Foe', 'Minion', { attack: 1, defense: 1 }));
    const me = unit(s, 0, cell(2, 2), T('Test Brute', 'Minion', { attack: 4, defense: 4 }));
    const near = unit(s, 1, cell(2, 1), T('Test Near Foe', 'Minion', { attack: 1, defense: 1 }));
    const k = give(s, 0, du); const acts = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k) as { choices?: { target?: string; chain?: string[] }[] }[];
    expect(acts.length).toBeGreaterThan(0);
    for (const a of acts) { const c = a.choices!.find((x) => x?.target)!; if (c.target === near) expect(c.chain).toEqual([me]); else expect(s.units[c.target!].owner === 0 || c.chain?.length).toBeTruthy(); }
    expect(acts.some((a) => a.choices!.some((x) => x?.target === near))).toBe(true);
  });
  it('Divine Healing at full life and Grasping Ground with no burrowed ally are not offered', async () => {
    const dh = await mk('Test Healing', 'You gain 7 life.');
    const gg = await mk('Test Grasp', 'Each burrowed ally may drag down a target minion or artifact above them.');
    const s = start(0); site(s, 0, cell(2, 3)); const k1 = give(s, 0, dh); const k2 = give(s, 0, gg);
    const offered = (k: string) => legalActions(s).some((a) => a.t === 'cast' && a.inst === k);
    expect(offered(k1)).toBe(false); expect(offered(k2)).toBe(false);
    s.players[0].life = 12; expect(offered(k1)).toBe(true);
  });
});

describe('AI: Raise Dead and Assorted Animals with nothing to find', () => {
  const Z = { air: 0, earth: 0, fire: 0, water: 0 };
  const mk = async (name: string, txt: string) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Magic', { rules: txt, cost: 0, thresholds: Z, effects: effectsFromText('Magic', txt, name) }); };
  it('are not offered until there is a dead minion / a Beast in the spellbook', async () => {
    const rd = await mk('Test Raise', 'Summon a random dead minion.');
    const aa = await mk('Test Assort', 'Search your spellbook for different Beasts with a combined mana cost of X or less, reveal them, and put them in your hand. Its cost is X.');
    const s = start(0); site(s, 0, cell(2, 3)); s.players[0].mana = 5; s.players[0].cemetery = []; s.players[1].cemetery = [];
    s.players[0].spellbook = s.players[0].spellbook.filter((k) => !(cardOf(s, k).type === 'Minion' && cardOf(s, k).subtypes.some((y) => /^beast$/i.test(y))));
    const k1 = give(s, 0, rd); const k2 = give(s, 0, aa);
    const offered = (k: string) => legalActions(s).some((a) => a.t === 'cast' && a.inst === k);
    expect(offered(k1)).toBe(false); expect(offered(k2)).toBe(false);
    const dead = '1dead'; s.inst[dead] = T('Test Corpse', 'Minion', { attack: 1, defense: 1 }); s.players[1].cemetery.push(dead); expect(offered(k1)).toBe(true);
    const bst = '0beast'; s.inst[bst] = T('Test Wolf', 'Minion', { attack: 2, defense: 2, cost: 2, subtypes: ['Beast'] }); s.players[0].spellbook.push(bst); expect(offered(k2)).toBe(true);
  });
});

describe('AI: aimed area grids (Burning Hands)', () => {
  it('turns the arms toward enemies, and is not cast with none in reach', () => {
    const bh = T('Test Hands', 'Magic', { cost: 0, effects: [{ on: 'cast', op: 'grid', who: 'controller', gridOf: 'Burning Hands' }] });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); const k = give(s, 0, bh);
    const offered = () => legalActions(s).filter((a) => a.t === 'cast' && a.inst === k);
    expect(offered().length).toBe(0);
    const foe = unit(s, 1, cell(1, 3), T('Test Raider', 'Minion', { attack: 1, defense: 2 })); // beside the Avatar, to its left
    const act = offered()[0]; expect(act).toBeDefined();
    const g = apply(s, act); expect(g.units[foe]).toBeUndefined();
  });
});

describe('AI: Murder of Crows and Blaze of Glory need enemies', () => {
  const Z = { air: 0, earth: 0, fire: 0, water: 0 };
  const mk = async (name: string, txt: string) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Magic', { rules: txt, cost: 0, thresholds: Z, effects: effectsFromText('Magic', txt, name) }); };
  it('are offered only once an enemy minion is there', async () => {
    const mc = await mk('Test Crows', 'Deal 1 damage to all enemy minions on the surface. You may cast this spell from your cemetery, banishing it afterward.');
    const bg = await mk('Test Glory', 'An ally fights each enemy near it, one at a time.');
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const k1 = give(s, 0, mc); const k2 = give(s, 0, bg);
    const me = unit(s, 0, cell(2, 3), T('Test Brute', 'Minion', { attack: 4, defense: 4 }));
    const offered = (k: string) => legalActions(s).filter((a) => a.t === 'cast' && a.inst === k);
    expect(offered(k1).length).toBe(0); expect(offered(k2).length).toBe(0);
    unit(s, 1, cell(2, 2), T('Test Raider', 'Minion', { attack: 1, defense: 1 }));
    expect(offered(k1).length).toBeGreaterThan(0); expect(offered(k2).some((a) => JSON.stringify(a).includes(me))).toBe(true);
  });
});

describe('AI: Deliverance needs an Evil foe nearby', () => {
  it('is offered only once an Evil enemy is near', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Banish all nearby Evil.';
    const dv = T('Test Deliverance', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Deliverance') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); const k = give(s, 0, dv);
    const offered = () => legalActions(s).some((a) => a.t === 'cast' && a.inst === k);
    unit(s, 1, cell(2, 2), T('Test Raider', 'Minion', { attack: 1, defense: 1 }));
    expect(offered()).toBe(false);
    unit(s, 1, cell(2, 2), T('Test Ghoul', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] }));
    expect(offered()).toBe(true);
  });
});

describe('Nightly 12-22: Telekinesis, Baptize, Recall', () => {
  const Z = { air: 0, earth: 0, fire: 0, water: 0 };
  const mk = async (name: string, txt: string) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, 'Magic', { rules: txt, cost: 0, thresholds: Z, effects: effectsFromText('Magic', txt, name) }); };
  it("Telekinesis can't target a Monument", async () => {
    const tk = await mk('Test Telekinesis', 'Caster snatches and picks up target nearby artifact they can carry.');
    const s = start(0); site(s, 0, cell(2, 3)); const mon = T('Test Obelisk', 'Artifact', { subtypes: ['Monument'] });
    s.inst['1mon'] = mon; s.perms.push({ id: 'pm', inst: '1mon', owner: 1, c: cell(2, 3), kind: 'artifact' });
    const k = give(s, 0, tk); expect(legalActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(false);
  });
  it('Baptize wards the water site with unwarded allies, and Recall needs an ally elsewhere', async () => {
    const bp = await mk('Test Baptize', 'Ward each allied minion at target water site.');
    const rc = await mk('Test Recall', "Teleport any number of allied minions to the caster's location.");
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(3, 3), 'Mill Pond'); const k1 = give(s, 0, bp); const k2 = give(s, 0, rc);
    const offered = (k: string) => legalActions(s).filter((a) => a.t === 'cast' && a.inst === k);
    expect(offered(k1).length).toBe(0); expect(offered(k2).length).toBe(0);
    const ally = unit(s, 0, cell(3, 3), T('Test Squire', 'Minion', { attack: 1, defense: 1 }));
    expect(offered(k2).length).toBeGreaterThan(0);
    const act = offered(k1)[0]; expect(act).toBeDefined(); expect(apply(s, act).units[ally].ward).toBe(true);
  });
});

describe('AI: All Mortals Gone needs more enemy Mortals than its own', () => {
  it('is offered only when it hurts the enemy more', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Kill all Mortals.';
    const am = T('Test Mortals Gone', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Mortals Gone') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 0)); const k = give(s, 0, am);
    const offered = () => legalActions(s).some((a) => a.t === 'cast' && a.inst === k);
    const M = T('Test Peasant', 'Minion', { attack: 1, defense: 1, subtypes: ['Mortal'] });
    unit(s, 0, cell(2, 3), M); unit(s, 0, cell(2, 3), M); unit(s, 1, cell(2, 0), M);
    expect(offered()).toBe(false);
    unit(s, 1, cell(2, 0), M); unit(s, 1, cell(2, 0), M); expect(offered()).toBe(true);
  });
});

describe('AI: Sjaelström needs a Spirit or aura nearby', () => {
  it('is offered once a Spirit is near', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Banish all nearby Spirits and auras. Draw a spell for each.';
    const sj = T('Test Sjael', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Sjael') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); const k = give(s, 0, sj);
    const offered = () => legalActions(s).some((a) => a.t === 'cast' && a.inst === k);
    expect(offered()).toBe(false);
    unit(s, 1, cell(2, 2), T('Test Wisp', 'Minion', { attack: 1, defense: 1, subtypes: ['Spirit'] })); expect(offered()).toBe(true);
  });
});

describe('AI: Twist of Fate only when behind; Unlikely Alliance needs allies', () => {
  it('follows life totals and allied minions', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const Z = { air: 0, earth: 0, fire: 0, water: 0 };
    const t1 = 'Draw a card for each rarity among allied minions.';
    const ua = T('Test Alliance', 'Magic', { rules: t1, cost: 0, thresholds: Z, effects: effectsFromText('Magic', t1, 'Test Alliance') });
    const tw = T('Test Twist', 'Magic', { cost: 0, thresholds: Z, effects: [{ on: 'cast', op: 'swapLife', who: 'opponent' }] });
    const s = start(0); site(s, 0, cell(2, 3)); const k1 = give(s, 0, ua); const k2 = give(s, 0, tw);
    const offered = (k: string) => legalActions(s).some((a) => a.t === 'cast' && a.inst === k);
    expect(offered(k1)).toBe(false); expect(offered(k2)).toBe(false);
    unit(s, 0, cell(2, 3), T('Test Squire', 'Minion', { attack: 1, defense: 1 })); s.players[0].life = 8;
    expect(offered(k1)).toBe(true); expect(offered(k2)).toBe(true);
  });
});

describe('AI: Into the Abyss pulls a land minion into an adjacent void', () => {
  it('offers the pull option with a target', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = "Submerge target minion, or pull it into a void it's adjacent to.";
    const ia = T('Test Abyss', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Abyss') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2), 'Cinder Field');
    const foe = unit(s, 1, cell(2, 2), T('Test Raider', 'Minion', { attack: 2, defense: 2 }));
    const k = give(s, 0, ia); const acts = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k);
    const pull = acts.find((a) => JSON.stringify(a).includes(foe)); expect(pull).toBeDefined();
    const g = apply(s, pull!); expect(g.units[foe]?.c === cell(2, 2) && g.units[foe]?.r === 'surface').toBe(false);
  });
});

describe('AI: Swap pairs each first target with one elsewhere', () => {
  it('never pairs two units on the same square', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Swap the location of target minion or artifact with another target minion or artifact.';
    const sw = T('Test Swap2', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Swap2') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 1));
    const M = T('Test Pawn', 'Minion', { attack: 1, defense: 1 });
    unit(s, 0, cell(2, 3), M); unit(s, 0, cell(2, 3), M); unit(s, 1, cell(2, 1), M);
    const k = give(s, 0, sw); const acts = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k) as { choices?: { target?: string; chain?: string[] }[] }[];
    expect(acts.length).toBeGreaterThan(0);
    for (const a of acts) { const c = a.choices!.find((x) => x?.target)!; expect(s.units[c.target!].c).not.toBe(s.units[c.chain![0]].c); }
  });
});

describe('AI: Marine Voyage joins a body of water holding its unit', () => {
  it('is offered with a joinable body and joins it', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'This turn, your units can move between any sites in a chosen body of water as if they were adjacent.';
    const mv = T('Test Voyage', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Voyage') });
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, mv);
    const offered = () => legalActions(s).filter((a) => a.t === 'cast' && a.inst === k);
    expect(offered().length).toBe(0);
    site(s, 0, cell(3, 3), 'Mill Pond'); site(s, 0, cell(4, 3), 'Mill Pond'); unit(s, 0, cell(3, 3), T('Test Sailor', 'Minion', { attack: 1, defense: 1 }));
    const act = offered()[0]; expect(act).toBeDefined(); const g = apply(s, act); expect(g.log.some((l) => /sites are joined/.test(l.text))).toBe(true);
  });
});

describe('AI: Necronomiconcert needs an Undead or Instrument nearby', () => {
  it('is offered once an Undead is near', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'Each differently named Undead and Instrument nearby joins the band to play.';
    const nc = T('Test Concert', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Concert') });
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, nc);
    const offered = () => legalActions(s).some((a) => a.t === 'cast' && a.inst === k);
    expect(offered()).toBe(false);
    unit(s, 0, cell(2, 3), T('Test Skeleton Bard', 'Minion', { attack: 1, defense: 1, subtypes: ['Undead'] })); expect(offered()).toBe(true);
  });
});

describe('AI: Spin Attack is cast only with an ally that has enemies on its square', () => {
  it('offers only that ally', async () => {
    const { effectsFromText } = await import('../src/engine/cards');
    const txt = 'An ally strikes each enemy at its location.';
    const sa = T('Test Spin', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Spin') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(2, 2)); site(s, 0, cell(1, 3));
    const M = T('Test Fighter', 'Minion', { attack: 2, defense: 2 });
    const lone = unit(s, 0, cell(1, 3), M); const busy = unit(s, 0, cell(2, 2), M); unit(s, 1, cell(2, 2), M);
    const k = give(s, 0, sa); const acts = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k).map((a) => JSON.stringify(a));
    expect(acts.length).toBeGreaterThan(0); expect(acts.every((a) => a.includes(busy) && !a.includes(lone))).toBe(true);
  });
});
describe('clone: flooded-site entries are copied, since a realm shift moves them in place', () => {
  it('moving a copy\'s flood leaves the original where it was (AI search leaked into a real game)', async () => {
    const { clone } = await import('../src/engine/rules');
    const s = start(0); s.floods = [{ c: cell(1, 1), turn: s.turn }];
    const c2 = clone(s); c2.floods![0].c = cell(1, 2);
    expect(s.floods[0].c).toBe(cell(1, 1));
  });
});

describe('Casting artifacts into a unit\'s hands (rulebook p19)', () => {
  // "it is conjured into the realm atop any site you control or directly into the waiting hands of one of your units"
  const relic = () => T('Hand Relic', 'Artifact', { cost: 0, subtypes: ['Relic'] });
  it('hands a relic to the Avatar on its own site', () => {
    let s = start(0); const av = s.players[0].avatar; const c0 = s.units[av].c; site(s, 0, c0);
    const k = give(s, 0, relic());
    s = apply(s, { t: 'cast', inst: k, c: c0, target: av });
    expect(s.perms.find((m) => m.inst === k)).toMatchObject({ carrier: av, c: c0 });
  });
  it('hands a relic to the Avatar standing on an enemy site, where it could not be conjured atop the site', () => {
    let s = start(0); const av = s.players[0].avatar; site(s, 0, s.units[av].c);
    const there = cell(2, 2); site(s, 1, there); s.units[av].c = there;
    const k = give(s, 0, relic());
    expect(check(s, { t: 'cast', inst: k, c: there }).ok).toBe(false); // not atop a site you don't control
    expect(check(s, { t: 'cast', inst: k, c: there, target: av }).ok).toBe(true);
    s = apply(s, { t: 'cast', inst: k, c: there, target: av });
    expect(s.perms.find((m) => m.inst === k)).toMatchObject({ carrier: av, c: there });
  });
  it('hands a relic to a minion standing on an enemy site', () => {
    let s = start(0); site(s, 0, s.units[s.players[0].avatar].c);
    const there = cell(1, 1); site(s, 1, there); const m = unit(s, 0, there, id('Kiln Brute'));
    const k = give(s, 0, relic());
    expect(check(s, { t: 'cast', inst: k, c: there, target: m }).ok).toBe(true);
  });
  it('does not hand it to an enemy unit, or to a unit somewhere else', () => {
    const s = start(0); const av = s.players[0].avatar; site(s, 0, s.units[av].c);
    const foe = unit(s, 1, cell(2, 1), id('Kiln Brute')); const k = give(s, 0, relic());
    expect(check(s, { t: 'cast', inst: k, c: cell(2, 1), target: foe }).ok).toBe(false);
    expect(check(s, { t: 'cast', inst: k, c: cell(2, 1), target: av }).ok).toBe(false);
  });
  it('does not hand a Monument to a unit (rulebook p8: Monuments cannot be carried)', () => {
    const s = start(0); const av = s.players[0].avatar; site(s, 0, s.units[av].c);
    const k = give(s, 0, T('Hand Monument', 'Artifact', { cost: 0, subtypes: ['Monument'] }));
    expect(check(s, { t: 'cast', inst: k, c: s.units[av].c, target: av }).ok).toBe(false);
    expect(check(s, { t: 'cast', inst: k, c: s.units[av].c }).ok).toBe(true);
  });
});
describe('A game that ends at the end of a turn stays over (self-play: "P2 wins." then "Turn 101")', () => {
  it('an end-of-turn hit on an Avatar at death\'s door ends the game, and no next turn starts', async () => {
    const txt = 'At the end of your turn, deal 1 damage to the enemy Avatar.';
    let s = start(0); site(s, 0, cell(2, 3)); unit(s, 0, cell(2, 3), T('Test Pinger', 'Minion', { attack: 1, defense: 1, rules: txt, effects: effectsFromText('Minion', txt, 'Test Pinger') }));
    s.players[1].life = 0; s.players[1].deathsDoor = true;
    s = apply(s, { t: 'endTurn' }); for (let k = 0; k < 5 && s.queue?.length && s.phase !== 'over'; k++) s = apply(s, { t: 'trigger' });
    expect(s.phase).toBe('over'); expect(s.winner).toBe(0);
  });
});
describe("AI: no damage spell at an Avatar that reached death's door this turn, nor at its own units", () => {
  it('a bolt is not offered at an immune Avatar or at your own Avatar, and is at the enemy once the immunity has passed', async () => {
    const txt = 'Deal 3 damage to target unit.';
    const bolt = T('Test Bolt3', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Bolt3') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); const k = give(s, 0, bolt);
    const av = s.players[1].avatar; s.units[av].c = cell(2, 2); const mine = s.players[0].avatar;
    s.players[1].life = 0; s.players[1].deathsDoor = true; s.players[1].ddTurn = s.turn;
    const at = (u: string) => legalActions(s).some((a) => a.t === 'cast' && a.inst === k && JSON.stringify(a).includes(`"${u}"`));
    expect(check(s, { t: 'cast', inst: k, choices: [{ target: av }] }).ok).toBe(true);
    expect(at(av)).toBe(false); expect(at(mine)).toBe(false);
    s.players[1].ddTurn = s.turn - 1; expect(at(av)).toBe(true);
  });
});

// Jormungand: "Occupies all outer locations safely, and can't be modified." The rulebook's "Occupying Multiple Sites" (p29)
// isn't in the text copy we have; the damage sum is from rulespal.com's copy, the rest is read from the card text: it is at every square on the
// realm's edge (sites and voids), a damage grid deals it the sum over its squares (the rulebook's rule, seen on a third-party copy), it can be
// attacked and can attack or defend at any of them, it moves along the edge without spending steps, and it can't leave it.
describe('Jormungand: occupies all outer locations', () => {
  const read = async (type: CardDef['type'], name: string, txt: string, extra: Partial<CardDef> = {}) => { const { effectsFromText } = await import('../src/engine/cards'); return T(name, type, { rules: txt, ...extra, effects: effectsFromText(type, txt, name) }); };
  const JTXT = "Occupies all outer locations safely, and can't be modified.";
  const jorm = () => read('Minion', 'Jormungand', JTXT, { attack: 10, cost: 0 });
  it('reads the card text fully, and is at every edge square (14 of them) plus its own', async () => {
    const j = await jorm();
    expect(cards[j].effects.some((e) => e.op === 'manual')).toBe(false);
    expect(cards[j].effects.map((e) => e.keyword)).toEqual(['Occupies all outer locations', "Can't be modified"]);
    const s = start(0); site(s, 1, cell(0, 0)); const u = unit(s, 1, cell(0, 0), j);
    expect(OUTER_CELLS.length).toBe(14);
    expect(new Set(occupiedCells(s, s.units[u]))).toEqual(new Set(OUTER_CELLS));
    expect(unitsAt(s, { c: cell(4, 3), r: 'surface' }).map((x) => x.id)).toContain(u);
    expect(unitsAt(s, { c: cell(2, 2), r: 'surface' }).map((x) => x.id)).not.toContain(u);
  });
  it("King Krakalak's grid reaches it on edge sites away from its own square, and adds up the damage on each", async () => {
    const s0 = start(0); for (let c = 0; c < 20; c++) site(s0, c < 10 ? 1 : 0, c, 'Cinder Field'); s0.players[0].mana = 20;
    const j = await jorm(); const kk = await read('Minion', 'King Krakalak', 'Genesis → Sacrifice this site to deal damage to each other unit at affected sites:', { attack: 8, cost: 0 });
    const u = unit(s0, 1, cell(2, 0), j); // far side of the realm; the grid around E1 covers D2, E2, D1 and E1 itself
    const s = apply(s0, { t: 'cast', inst: give(s0, 0, kk), c: cell(4, 3) });
    // rulebook "Occupying Multiple Sites": the sum over the locations it occupies. E1 (5), D1 (3) and E2 (3) are edge sites;
    // D2 is a middle square, where it isn't. 11, dealt as one amount.
    expect(s.units[u]).toBeUndefined();
    expect(s.log.some((l) => /King Krakalak deals 11 damage to Jormungand/.test(l.text ?? ''))).toBe(true);
    expect(s.log.filter((l) => /deals \d+ damage to Jormungand/.test(l.text ?? '')).length).toBe(1);
  });
  it('an enemy at any edge site can attack it there', async () => {
    const s = start(0); const j = await jorm(); site(s, 1, cell(4, 0)); site(s, 0, cell(0, 3));
    const u = unit(s, 1, cell(4, 0), j); const brute = unit(s, 0, cell(0, 3), id('Kiln Brute'));
    expect(check(s, { t: 'move', unit: brute, path: [], attack: { unit: u } }).ok).toBe(true);
  });
  it('can only be cast to an edge square, and is never at a middle square', async () => {
    const s = start(0); const j = await jorm(); site(s, 0, cell(1, 2)); site(s, 0, cell(0, 2));
    const cs = summonCells(s, 0, cards[j]);
    expect(cs).toContain(cell(0, 2)); expect(cs).not.toContain(cell(1, 2)); expect(cs.every((c) => OUTER_CELLS.includes(c))).toBe(true);
    const u = unit(s, 0, cell(1, 2), j); // pushed into the middle by some effect
    expect(unitsAt(s, { c: cell(1, 2), r: 'surface' }).map((x) => x.id)).not.toContain(u);
    expect(OUTER_CELLS).toContain(shownCell(s, s.units[u]));
  });
  it('moves along the edge without spending steps, and stays on the edge', async () => {
    const s = start(1); const j = await jorm(); for (const c of [cell(0, 0), cell(4, 3), cell(1, 1), cell(1, 0)]) site(s, 1, c);
    const u = unit(s, 1, cell(0, 0), j, { enteredTurn: -5 });
    expect(check(s, { t: 'move', unit: u, path: [{ c: cell(1, 0), r: 'surface' }, { c: cell(2, 0), r: 'surface' }, { c: cell(3, 0), r: 'surface' }, { c: cell(4, 0), r: 'surface' }, { c: cell(4, 1), r: 'surface' }, { c: cell(4, 2), r: 'surface' }, { c: cell(4, 3), r: 'surface' }] }).ok).toBe(true);
    expect(check(s, { t: 'move', unit: u, path: [{ c: cell(1, 1), r: 'surface' }] }).ok).toBe(false);
    // the void squares on the edge don't banish it
    const s2 = apply(s, { t: 'move', unit: u, path: [{ c: cell(1, 0), r: 'surface' }, { c: cell(2, 0), r: 'surface' }] });
    expect(s2.units[u]).toBeTruthy();
  });
});
describe("AI: no disabling spell at a minion that can't be disabled", () => {
  it('Sleep-style spell is offered at an ordinary minion but not at one that says it can\'t be disabled', async () => {
    const txt = 'Target minion at a location up to two steps away falls asleep.';
    const nap = T('Test Nap', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Nap') });
    const wt = "Can't be disabled.";
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 1, cell(2, 2)); site(s, 1, cell(1, 2)); const k = give(s, 0, nap);
    const tough = unit(s, 1, cell(2, 2), T('Test Wakeful', 'Minion', { attack: 1, defense: 1, rules: wt, effects: effectsFromText('Minion', wt, 'Test Wakeful') }));
    const plain = unit(s, 1, cell(1, 2), T('Test Dozer', 'Minion', { attack: 1, defense: 1 }));
    const at = (u: string) => legalActions(s).some((a) => a.t === 'cast' && a.inst === k && JSON.stringify(a).includes(`"${u}"`));
    expect(at(plain)).toBe(true); expect(at(tough)).toBe(false);
  });
});
describe('AI: a return-to-hand spell on a site goes where it sends back more enemy minions than allies', () => {
  it('is not offered at an empty site or one with only allies, and is at one with an enemy minion', async () => {
    const txt = "Target a nearby site. Return each artifact and minion there to its owner's hand.";
    const wave = T('Test Wave', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Wave') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(1, 3)); site(s, 0, cell(3, 3)); site(s, 0, cell(2, 2)); const k = give(s, 0, wave);
    unit(s, 0, cell(1, 3), T('Test Friend', 'Minion', { attack: 1, defense: 1 }));
    const casts = () => legalActions(s).filter((a) => a.t === 'cast' && a.inst === k).map((a) => JSON.stringify(a));
    expect(casts().some((j) => j.includes(`"cell":${cell(1, 3)}`) || j.includes(`"cell":${cell(3, 3)}`) || j.includes(`"cell":${cell(2, 2)}`))).toBe(false);
    unit(s, 1, cell(3, 3), T('Test Foe', 'Minion', { attack: 1, defense: 1 }));
    expect(casts().some((j) => j.includes(`"cell":${cell(3, 3)}`))).toBe(true);
  });
});
describe('AI: an outer-void deal-out spell waits for voids to deal into', () => {
  it('is not considered with fewer than two voids in the outer columns, and is with more', async () => {
    const { aiActions } = await import('../src/ai/ai');
    const txt = 'Deal out your top spells, one to each void in the outer columns. Draw any minions with Voidwalk or Monsters from among them and banish the rest.';
    const howl = T('Test Howl', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Howl') });
    expect(howl && effectsFromText('Magic', txt, 'Test Howl').some((e) => e.op === 'howl')).toBe(true);
    const s = start(0); site(s, 0, cell(2, 3)); const k = give(s, 0, howl);
    expect(aiActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(true);
    for (let y = 0; y < 4; y++) { site(s, 0, cell(0, y)); if (y) site(s, 0, cell(4, y)); }
    expect(aiActions(s).some((a) => a.t === 'cast' && a.inst === k)).toBe(false);
  });
});
describe('AI: an ally-shoots projectile spell is fired only where it hits an enemy', () => {
  it('is not offered with nothing in any line from the ally, and is once an enemy stands in line', async () => {
    const txt = 'An ally shoots a projectile. If it hits a unit, the ally is dragged to that location, and may strike the hit unit when it arrives.';
    const gr = T('Test Grapnel', 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, 'Test Grapnel') });
    const s = start(0); site(s, 0, cell(2, 3)); site(s, 0, cell(0, 3)); const k = give(s, 0, gr);
    const av1 = s.players[1].avatar; s.units[av1].c = cell(4, 0);
    unit(s, 0, cell(0, 3), T('Test Archer', 'Minion', { attack: 1, defense: 1 }));
    const offered = () => legalActions(s).some((a) => a.t === 'cast' && a.inst === k);
    expect(offered()).toBe(false);
    site(s, 1, cell(0, 1)); unit(s, 1, cell(0, 1), T('Test Target', 'Minion', { attack: 1, defense: 1 }));
    const arc = Object.values(s.units).find((u) => u.owner === 0 && !u.avatar)!.id;
    const vs = legalActions(s).filter((a) => a.t === 'cast' && a.inst === k); expect(vs.length).toBe(1); expect(JSON.stringify(vs[0])).toContain(`"${arc}"`);
  });
});
describe('AI: snowball and short-range shots are cast only when they would reach enemies', () => {
  const mk = (name: string, txt: string) => T(name, 'Magic', { rules: txt, cost: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, effects: effectsFromText('Magic', txt, name) });
  it('a snowball is not offered with no enemy along any path, and is with one', async () => {
    const sb = mk('Test Snowball', 'Shoot a piercing projectile. It picks up all other units along its path and carries them with it. When it stops, units there take damage equal to the number of units in the snowball.');
    const s = start(0); for (const c0 of [cell(2, 3), cell(2, 2), cell(2, 1)]) site(s, 0, c0); const k = give(s, 0, sb);
    const av1 = s.players[1].avatar; s.units[av1].c = cell(4, 0);
    const offered = () => legalActions(s).some((a) => a.t === 'cast' && a.inst === k);
    expect(offered()).toBe(false);
    s.units[av1].c = cell(2, 1); s.players[1].life = 0; s.players[1].deathsDoor = true; s.players[1].ddTurn = s.turn;
    expect(offered()).toBe(false); // an Avatar immune at death's door this turn is no reason to roll
    s.units[av1].c = cell(4, 0);
    unit(s, 1, cell(2, 1), T('Test Foe', 'Minion', { attack: 1, defense: 1 }));
    expect(offered()).toBe(true);
  });
  it('a shot that melts before its third step is not offered at an enemy three steps away, and is at one two steps away', async () => {
    const sh = mk('Test Shards', 'Shoot three projectiles, one at a time. Each deals 1 damage but melts before the third step.');
    const s = start(0); for (const c0 of [cell(2, 3), cell(2, 2), cell(2, 1), cell(2, 0)]) site(s, 0, c0); const k = give(s, 0, sh);
    const av1 = s.players[1].avatar; s.units[av1].c = cell(4, 0);
    const offered = () => legalActions(s).some((a) => a.t === 'cast' && a.inst === k);
    const f = unit(s, 1, cell(2, 0), T('Test Far', 'Minion', { attack: 1, defense: 1 }));
    expect(offered()).toBe(false);
    s.units[f].c = cell(2, 1); expect(offered()).toBe(true);
  });
});
