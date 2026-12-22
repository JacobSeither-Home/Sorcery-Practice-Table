// Choosing on the realm for an open pop-up (a spell "at target location", a site that flies, where a unit teleports
// to, which unit a spell targets). The pop-up steps aside, the squares or units light up on the board, and a click
// there is the choice. `picked` marks what is already chosen when several can be (they glow stronger).
import { create } from 'zustand';

interface BoardPick {
  cells: number[] | null; units: string[] | null; picked: (number | string)[]; label: string; multi: boolean;
  pick: ((c: number) => void) | null; pickUnit: ((id: string) => void) | null; cancel: (() => void) | null;
  /** who started the pick (a pop-up closing late, while it animates out, must not end the next pop-up's pick) */ owner: number;
}
const EMPTY = { cells: null, units: null, picked: [], label: '', multi: false, pick: null, pickUnit: null, cancel: null, owner: 0 };
let seq = 0;
export const useBoardPick = create<BoardPick & {
  /** returns a token: pass it to `clear` so only this pick is ended */
  start: (cells: number[], label: string, pick: (c: number) => void, cancel: () => void, opts?: { picked?: number[]; multi?: boolean }) => number;
  startUnits: (units: string[], label: string, pick: (id: string) => void, cancel: () => void, opts?: { picked?: string[]; multi?: boolean }) => number;
  /** ends the pick; with tokens, only when the pick on the board is one of them */
  clear: (owners?: number | Set<number>) => void;
}>((set) => ({
  ...EMPTY,
  start: (cells, label, pick, cancel, opts) => { const owner = ++seq; set({ ...EMPTY, cells, label, pick, cancel, picked: opts?.picked ?? [], multi: !!opts?.multi, owner }); return owner; },
  startUnits: (units, label, pickUnit, cancel, opts) => { const owner = ++seq; set({ ...EMPTY, units, label, pickUnit, cancel, picked: opts?.picked ?? [], multi: !!opts?.multi, owner }); return owner; },
  clear: (owners) => set((b) => owners === undefined || (typeof owners === 'number' ? b.owner === owners : owners.has(b.owner)) ? EMPTY : b),
}));

/** Squares to light up on the board while the player points at an option in a pop-up (an area, a direction, a location). */
export const useBoardFocus = create<{ cells: number[]; set: (cells: number[]) => void }>((set) => ({ cells: [], set: (cells) => set({ cells }) }));
export const focusCells = (cells: number[]) => useBoardFocus.getState().set(cells);
