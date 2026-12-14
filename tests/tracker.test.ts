// The life and resource tracker's sheet (src/data/tracker.ts).
import { describe, expect, it } from 'vitest';
import { newTracker, reviveTracker, track, type TrackOp, type Tracker } from '../src/data/tracker';

const run = (ops: TrackOp[], from: Tracker = newTracker()) => ops.reduce(track, from);

describe('tracker', () => {
  it('starts at 20 life and counts life per seat', () => {
    const t = run([{ t: 'life', seat: 0, by: -5 }, { t: 'life', seat: 1, by: -1 }]);
    expect(t.now.seats.map((z) => z.life)).toEqual([15, 19]);
  });
  it("Death's Door (rulebook p11, p32): 0 life is not the end; no life gain after; the death blow is its own step", () => {
    let t = run([{ t: 'life', seat: 0, by: -5 }, { t: 'life', seat: 0, by: -5 }, { t: 'life', seat: 0, by: -5 }, { t: 'life', seat: 0, by: -5 }, { t: 'life', seat: 0, by: -5 }]);
    expect(t.now.seats[0]).toMatchObject({ life: 0, door: true, dead: false });
    t = run([{ t: 'life', seat: 0, by: 5 }, { t: 'life', seat: 0, by: -1 }], t);
    expect(t.now.seats[0]).toMatchObject({ life: 0, door: true, dead: false });
    t = track(t, { t: 'deathBlow', seat: 0 });
    expect(t.now.seats[0].dead).toBe(true);
    expect(track(newTracker(), { t: 'deathBlow', seat: 0 }).now.seats[0].dead).toBe(false); // not before Death's Door
  });
  it('healing stops at maximum life (Codex "Healing")', () => {
    const t = run([{ t: 'life', seat: 0, by: -2 }, { t: 'life', seat: 0, by: 5 }]);
    expect(t.now.seats[0].life).toBe(20);
  });
  it('a site adds its mana at once; New turn refills mana to the number of sites', () => {
    let t = run([{ t: 'sites', seat: 0, by: 1 }, { t: 'sites', seat: 0, by: 1 }, { t: 'mana', seat: 0, by: -2 }]);
    expect(t.now.seats[0]).toMatchObject({ sites: 2, mana: 0 });
    t = track(t, { t: 'newTurn', seat: 0 });
    expect(t.now.seats[0].mana).toBe(2);
    expect(track(t, { t: 'mana', seat: 0, by: -5 }).now.seats[0].mana).toBe(0);
  });
  it('threshold per element, never below zero', () => {
    const t = run([{ t: 'threshold', seat: 1, el: 'fire', by: 1 }, { t: 'threshold', seat: 1, el: 'fire', by: 1 }, { t: 'threshold', seat: 1, el: 'air', by: -1 }]);
    expect(t.now.seats[1].th).toEqual({ air: 0, earth: 0, fire: 2, water: 0 });
  });
  it('Undo steps back one change at a time; a change that did nothing is not remembered', () => {
    let t = run([{ t: 'life', seat: 0, by: -3 }, { t: 'threshold', seat: 0, el: 'air', by: -1 }, { t: 'mana', seat: 1, by: 1 }]);
    expect(t.past.length).toBe(2);
    t = track(t, { t: 'undo' }); expect(t.now.seats[1].mana).toBe(0); expect(t.now.seats[0].life).toBe(17);
    t = track(t, { t: 'undo' }); expect(t.now.seats[0].life).toBe(20);
    expect(track(t, { t: 'undo' })).toBe(t);
  });
  it('New game keeps names, layout and maximum life, and can be undone', () => {
    let t = run([{ t: 'name', seat: 0, name: 'Jacob' }, { t: 'mode', mode: 'solo' }, { t: 'maxLife', seat: 0, by: 2 }, { t: 'life', seat: 0, by: -4 }, { t: 'sites', seat: 0, by: 1 }]);
    t = track(t, { t: 'newGame' });
    expect(t.now.seats[0]).toMatchObject({ name: 'Jacob', life: 22, maxLife: 22, sites: 0, mana: 0 }); expect(t.now.mode).toBe('solo');
    expect(track(t, { t: 'undo' }).now.seats[0].sites).toBe(1);
  });
  it('a saved sheet comes back; anything else gives a fresh one', () => {
    const t = run([{ t: 'life', seat: 0, by: -3 }]);
    expect(reviveTracker(JSON.stringify(t)).now.seats[0].life).toBe(17);
    expect(reviveTracker('{"now":{"seats":[1,2]}}').now.seats[0].life).toBe(20);
    expect(reviveTracker('not json').now.seats[1].life).toBe(20);
    expect(reviveTracker(null).now.mode).toBe('duo');
  });
});
