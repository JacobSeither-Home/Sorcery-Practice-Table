// Choosing on the realm for an open pop-up (a spell "at target location", a site that flies, where a unit teleports
// to, which unit a spell targets). The pop-up steps aside, the squares or units light up on the board, and a click
// there is the choice. `picked` marks what is already chosen when several can be (they glow stronger).
import { create } from 'zustand';

interface BoardPick {
  cells: number[] | null; units: string[] | null; picked: (number | string)[]; label: string; multi: boolean;
  pick: ((c: number) => void) | null; pickUnit: ((id: string) => void) | null; cancel: (() => void) | null;
}
const EMPTY = { cells: null, units: null, picked: [], label: '', multi: false, pick: null, pickUnit: null, cancel: null };
export const useBoardPick = create<BoardPick & {
  start: (cells: number[], label: string, pick: (c: number) => void, cancel: () => void, opts?: { picked?: number[]; multi?: boolean }) => void;
  startUnits: (units: string[], label: string, pick: (id: string) => void, cancel: () => void, opts?: { picked?: string[]; multi?: boolean }) => void;
  clear: () => void;
}>((set) => ({
  ...EMPTY,
  start: (cells, label, pick, cancel, opts) => set({ ...EMPTY, cells, label, pick, cancel, picked: opts?.picked ?? [], multi: !!opts?.multi }),
  startUnits: (units, label, pickUnit, cancel, opts) => set({ ...EMPTY, units, label, pickUnit, cancel, picked: opts?.picked ?? [], multi: !!opts?.multi }),
  clear: () => set(EMPTY),
}));

/** Squares to light up on the board while the player points at an option in a pop-up (an area, a direction, a location). */
export const useBoardFocus = create<{ cells: number[]; set: (cells: number[]) => void }>((set) => ({ cells: [], set: (cells) => set({ cells }) }));
export const focusCells = (cells: number[]) => useBoardFocus.getState().set(cells);
