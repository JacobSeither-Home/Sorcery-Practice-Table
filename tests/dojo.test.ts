import { describe, expect, it } from 'vitest';
import { type Action, type CardDef, type GameState, actor, apply, cardOf, legalActions, makeCard, normalizeApiCards, sitesOf } from '../src/engine';
import { OFFICIAL_DECKS } from '../src/data/officialDecks';
import { LESSONS, asidesFor, dojoDecks, goalMet, rivalAction, startDojo } from '../src/tutorial/dojo';

// The full card data is not in the repository (it comes from Card Sync). Point SPT_CARDS at a saved /api/cards
// response to run the playthrough; the stacking checks below run on stand-in cards either way.
// (node's own modules are reached untyped: the project's types are the browser's)
const { existsSync, readFileSync } = (await import(/* @vite-ignore */ 'node:fs' as string)) as { existsSync(p: string): boolean; readFileSync(p: string, enc: 'utf8'): string };
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const CARDS = env.SPT_CARDS ?? '/mnt/project-files/card-data/cards-2026-12-17.json';
const real = existsSync(CARDS);

function standIns(): Record<string, CardDef> {
  const pool: Record<string, CardDef> = {};
  for (const d of OFFICIAL_DECKS.filter((x) => x.name.startsWith('Beta'))) {
    const av = makeCard({ name: d.avatar, type: 'Avatar', life: 20, source: 'api' }); pool[av.id] = av;
    for (const [, n] of d.spellbook) { const c = makeCard({ name: n, type: 'Minion', source: 'api' }); pool[c.id] = c; }
    for (const [, n] of d.atlas) { const c = makeCard({ name: n, type: 'Site', source: 'api' }); pool[c.id] = c; }
  }
  return pool;
}
const names = (s: GameState, ids: string[]) => ids.map((i) => cardOf(s, i).name);

describe('story tutorial: stacked decks', () => {
  it('keeps the full precons, stacked top first, and deals the scripted opening hands', () => {
    const pool = standIns();
    const { decks } = dojoDecks(pool);
    expect(decks).not.toBeNull();
    expect([decks![0].spellbook.length, decks![0].atlas.length, decks![1].spellbook.length, decks![1].atlas.length]).toEqual([36, 16, 36, 16]);
    const s = startDojo(pool);
    expect(s.phase).toBe('main'); expect(s.active).toBe(0); expect(s.turn).toBe(1);
    expect(names(s, s.players[0].hand)).toEqual(['Gothic Tower', 'Dark Tower', 'Lone Tower', 'Snow Leopard', 'Cloud Spirit', 'Lightning Bolt']);
    expect(names(s, s.players[1].hand)).toEqual(['Red Desert', 'Remote Desert', 'Arid Desert', 'Raal Dromedary', 'Rimland Nomads', 'Ogre Goons']);
    expect(names(s, s.players[0].spellbook.slice(0, 2))).toEqual(['Kite Archer', 'Apprentice Wizard']);
    expect(s.players[0].life).toBe(12);
    // the same order every time
    expect(startDojo(pool).players[0].spellbook).toEqual(s.players[0].spellbook);
  });
  it('names the cards Card Sync has not brought in', () => {
    const r = dojoDecks({});
    expect(r.decks).toBeNull(); expect(r.missing).toContain('Sparkmage');
  });
});

describe.skipIf(!real)('story tutorial: a scripted playthrough on the real cards', () => {
  it('every lesson goal can be met in order, with the rival playing to its script', () => {
    const pool: Record<string, CardDef> = {};
    for (const c of normalizeApiCards(JSON.parse(readFileSync(CARDS, 'utf8'))).cards) pool[c.id] = c;
    let s = startDojo(pool, 3);
    let lesson = 0; const seen: string[] = []; const log: string[] = [];
    const step = (a: Action) => {
      const prev = s; s = apply(s, a);
      for (const id of asidesFor(prev, s, 0, seen)) seen.push(id);
      const L = LESSONS[lesson];
      if (L && (L.goal.k === 'none' || goalMet(L.goal, prev, s, a, 0))) { log.push(`${L.id} done on turn ${s.turn}`); lesson++; }
    };
    const rival = () => { for (let n = 0; n < 60 && s.phase !== 'over' && actor(s) === 1; n++) { const L = LESSONS[Math.min(lesson, LESSONS.length - 1)]; const a = rivalAction(s, L.rival) ?? legalActions(s).find((x) => x.t === 'endTurn') ?? legalActions(s)[0]; step(a); } };
    const mine = (pred: (a: Action) => boolean) => { const a = legalActions(s).find(pred); expect(a, `no legal action for lesson ${LESSONS[lesson]?.id} on turn ${s.turn}`).toBeTruthy(); step(a!); };
    const named = (a: Action, n: string) => (a.t === 'cast' || a.t === 'playSite') && cardOf(s, a.inst).name === n;
    lesson = 1; // the opening scene has no goal
    // turn 1: a tower, a leopard, end
    mine((a) => named(a, 'Gothic Tower'));
    expect(s.players[0].mana).toBeGreaterThanOrEqual(1);
    mine((a) => named(a, 'Snow Leopard'));
    mine((a) => a.t === 'endTurn');
    rival();
    expect(LESSONS[lesson].id).toBe('draw');
    expect(sitesOf(s, 1).length).toBe(1); expect(Object.values(s.units).filter((u) => u.owner === 1 && !u.avatar).length).toBe(1);
    // turn 3: draw, second tower, Cloud Spirit, step the leopard
    mine((a) => a.t === 'draw' && a.deck === 'spellbook');
    mine((a) => named(a, 'Dark Tower'));
    mine((a) => named(a, 'Cloud Spirit'));
    mine((a) => a.t === 'move' && !a.attack && cardOf(s, s.units[a.unit].inst).name === 'Snow Leopard');
    expect(LESSONS[lesson].id).toBe('fight');
    mine((a) => a.t === 'endTurn');
    rival();
    // keep building toward Tamsin until something can be attacked, bolting the first unit in reach
    for (let t = 0; t < 12 && LESSONS[lesson]?.id !== 'door'; t++) {
      if (s.phase === 'draw') mine((a) => a.t === 'draw');
      const acts = () => legalActions(s);
      const site = acts().find((a) => a.t === 'playSite'); if (site) step(site);
      const att = acts().find((a) => a.t === 'move' && !!a.attack); if (att) step(att);
      while (s.pending && actor(s) === 0) step(legalActions(s)[0]);
      const bolt = acts().find((a) => a.t === 'cast' && cardOf(s, a.inst).type === 'Magic'); if (bolt && LESSONS[lesson]?.id === 'magic') step(bolt);
      while (s.queue?.length && actor(s) === 0) step(legalActions(s)[0]);
      const sum = acts().find((a) => a.t === 'cast' && cardOf(s, a.inst).type === 'Minion'); if (sum) step(sum);
      while (s.queue?.length && actor(s) === 0) step(legalActions(s)[0]);
      if (s.phase === 'over') break;
      const adv = acts().find((a) => a.t === 'move' && !a.attack && !s.units[a.unit].avatar && a.path.length > 0 && a.path[a.path.length - 1].c < s.units[a.unit].c); if (adv) step(adv);
      if (actor(s) === 0 && !s.pending && !s.queue?.length) step({ t: 'endTurn' });
      rival();
    }
    console.log(log.join('\n'), '\nasides:', seen.join(', '), '\nlife', s.players.map((p) => p.life));
    expect(lesson).toBeGreaterThanOrEqual(LESSONS.findIndex((l) => l.id === 'door'));
  });
});
