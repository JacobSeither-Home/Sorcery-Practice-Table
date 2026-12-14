// Life and resource tracker for a game played with real cards. Nothing here talks to the rules engine or the
// network: it is a counter sheet, kept in this browser. The few rules it enforces are the ones about life:
// - Death's Door (rulebook p11, p32): at 0 life an Avatar is on Death's Door, gains no life after that, and the
//   next damage is a death blow.
// - Healing stops at the Avatar's maximum life (Codex "Healing").
// Mana and threshold are plain counters; "New turn" refills mana to the number of sites (rulebook p16 Start Phase).
import type { Element } from '../engine';

export const TRACK_ELEMENTS: Element[] = ['air', 'earth', 'fire', 'water'];
export interface Seat { name: string; life: number; maxLife: number; door: boolean; dead: boolean; mana: number; sites: number; th: Record<Element, number> }
export interface Sheet { seats: [Seat, Seat]; mode: 'duo' | 'solo'; /** duo: the two halves face opposite ways (people across the table) or the same way */ facing: 'across' | 'same' }
export interface Tracker { now: Sheet; /** earlier sheets, newest last, for Undo */ past: Sheet[] }

export type TrackOp =
  | { t: 'life'; seat: 0 | 1; by: number }
  | { t: 'deathBlow'; seat: 0 | 1 }
  | { t: 'mana'; seat: 0 | 1; by: number }
  | { t: 'sites'; seat: 0 | 1; by: number }
  | { t: 'threshold'; seat: 0 | 1; el: Element; by: number }
  | { t: 'newTurn'; seat: 0 | 1 }
  | { t: 'maxLife'; seat: 0 | 1; by: number }
  | { t: 'name'; seat: 0 | 1; name: string }
  | { t: 'mode'; mode: Sheet['mode'] }
  | { t: 'facing'; facing: Sheet['facing'] }
  | { t: 'newGame' }
  | { t: 'undo' };

const seat = (name: string, maxLife = 20): Seat => ({ name, life: maxLife, maxLife, door: false, dead: false, mana: 0, sites: 0, th: { air: 0, earth: 0, fire: 0, water: 0 } });
export const newTracker = (): Tracker => ({ now: { seats: [seat('Player 1'), seat('Player 2')], mode: 'duo', facing: 'across' }, past: [] });
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const PAST_MAX = 60;

function change(z: Seat, op: TrackOp): Seat {
  switch (op.t) {
    case 'life': {
      if (z.dead) return z;
      if (op.by > 0) return z.door ? z : { ...z, life: clamp(z.life + op.by, 0, z.maxLife) }; // no life gain on Death's Door; healing stops at maximum life
      if (z.door) return z; // on Death's Door the next damage is a death blow: its own button, so a slip of the finger does not end the game
      const life = Math.max(0, z.life + op.by);
      return { ...z, life, door: life === 0 };
    }
    case 'deathBlow': return z.door && !z.dead ? { ...z, dead: true } : z;
    case 'mana': return { ...z, mana: clamp(z.mana + op.by, 0, 99) };
    case 'sites': { const sites = clamp(z.sites + op.by, 0, 20); return { ...z, sites, mana: clamp(z.mana + (sites - z.sites), 0, 99) }; } // a site played adds its mana at once; a site lost takes it away
    case 'threshold': return { ...z, th: { ...z.th, [op.el]: clamp(z.th[op.el] + op.by, 0, 20) } };
    case 'newTurn': return { ...z, mana: z.sites };
    case 'maxLife': { const maxLife = clamp(z.maxLife + op.by, 1, 99); return { ...z, maxLife, life: z.door ? z.life : Math.min(z.life, maxLife) }; }
    case 'name': return { ...z, name: op.name.slice(0, 24) };
    default: return z;
  }
}

/** Apply one change. Everything except Undo and renaming is remembered for Undo. */
export function track(tr: Tracker, op: TrackOp): Tracker {
  if (op.t === 'undo') return tr.past.length ? { now: tr.past[tr.past.length - 1], past: tr.past.slice(0, -1) } : tr;
  let now = tr.now;
  if (op.t === 'mode') now = { ...now, mode: op.mode };
  else if (op.t === 'facing') now = { ...now, facing: op.facing };
  else if (op.t === 'newGame') now = { ...now, seats: [seat(now.seats[0].name, now.seats[0].maxLife), seat(now.seats[1].name, now.seats[1].maxLife)] };
  else { const z = change(now.seats[op.seat], op); if (z === now.seats[op.seat] || JSON.stringify(z) === JSON.stringify(now.seats[op.seat])) return tr; const seats = now.seats.slice() as [Seat, Seat]; seats[op.seat] = z; now = { ...now, seats }; }
  if (op.t === 'name' || op.t === 'mode' || op.t === 'facing') return { now, past: tr.past };
  return { now, past: [...tr.past, tr.now].slice(-PAST_MAX) };
}

const KEY = 'tracker:v1';
/** A saved sheet read back; anything that is not a sheet gives a fresh one. */
export function reviveTracker(raw: string | null): Tracker {
  try {
    const v = raw ? (JSON.parse(raw) as Tracker) : null; const ok = (z: Seat) => !!z && typeof z.life === 'number' && typeof z.maxLife === 'number' && typeof z.mana === 'number' && typeof z.sites === 'number' && !!z.th && TRACK_ELEMENTS.every((e) => typeof z.th[e] === 'number');
    if (v?.now?.seats?.length === 2 && v.now.seats.every(ok) && Array.isArray(v.past)) return { now: { ...v.now, mode: v.now.mode === 'solo' ? 'solo' : 'duo', facing: v.now.facing === 'same' ? 'same' : 'across' }, past: v.past.filter((p) => p?.seats?.length === 2 && p.seats.every(ok)).slice(-PAST_MAX) };
  } catch { /* fall through */ }
  return newTracker();
}
export function loadTracker(): Tracker { try { return reviveTracker(localStorage.getItem(KEY)); } catch { return newTracker(); } }
export function saveTracker(tr: Tracker) { try { localStorage.setItem(KEY, JSON.stringify(tr)); } catch { /* private mode or full: the sheet lives for this visit only */ } }
