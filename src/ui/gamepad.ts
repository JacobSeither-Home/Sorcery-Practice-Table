import { useEffect } from 'react';
import { useBoardPick } from './boardPick';

/**
 * Play with a game controller (Gamepad API; on iPhone and iPad, Safari reads controllers the system has paired).
 * Nothing here knows the game: a focus moves over whatever can be pressed on screen, and the buttons press it,
 * so every action that a tap reaches, the controller reaches too.
 *
 *  D-pad / left stick  move the focus to the nearest thing in that direction
 *  A                   press it (as a tap)
 *  B                   step back (as Esc: cancel a choice, close a menu)
 *  X                   end the turn, or the main button of an open pop-up
 *  Y                   read the focused card (as a right-click)
 *  LB / RB             previous / next card in your hand
 *  Start               table menu        Back / View  game log
 *
 * Arrow keys and Enter do the same on a keyboard once a controller has been used, or after pressing an arrow key
 * while nothing is being typed.
 */
const PICK = 'button:not([disabled]), [data-cell], [data-unit], .handcard, a[href], select, input[type=checkbox], [role=button], summary';
/** an open layer above the realm: only its contents can be reached until it closes */
const LAYERS = '[role=dialog], .dialog, .sheet, .cellmenu, .abil-pop';

let focusEl: HTMLElement | null = null;

function visible(el: HTMLElement) {
  const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4) return false;
  if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
  const st = getComputedStyle(el); return st.visibility !== 'hidden' && st.pointerEvents !== 'none' && +st.opacity > 0.05;
}
function scope(): ParentNode {
  const layers = [...document.querySelectorAll<HTMLElement>(LAYERS)].filter(visible);
  // the last one in the page is the one on top
  return layers.length ? layers[layers.length - 1] : document;
}
function candidates(): HTMLElement[] { return [...scope().querySelectorAll<HTMLElement>(PICK)].filter((el) => visible(el) && !el.closest('[aria-hidden=true]')); }

export function setPadFocus(el: HTMLElement | null) {
  const prev = focusEl; prev?.removeAttribute('data-pad-focus'); focusEl = el;
  if (!el) prev?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
  if (!el) return; el.setAttribute('data-pad-focus', ''); // an attribute, not a class: React re-renders class names
  if (el.matches('button, a, select, input, summary')) el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  // show what is focused the way a hover would: card zooms and hints
  // (React's onMouseEnter listens for mouseover; the previous one gets its mouseout)
  prev?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: el })); el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: prev }));
}

/** Move the focus one step in a direction: the nearest candidate ahead, preferring ones in line. */
export function moveFocus(dx: number, dy: number) {
  const all = candidates(); if (!all.length) return;
  if (!focusEl || !document.contains(focusEl) || !all.includes(focusEl)) { setPadFocus(pickStart(all)); return; }
  const a = focusEl.getBoundingClientRect(); const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best: HTMLElement | null = null, bs = Infinity;
  for (const el of all) {
    if (el === focusEl || el.contains(focusEl) || focusEl.contains(el) && !el.matches('[data-unit], button')) continue;
    const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const along = (x - ax) * dx + (y - ay) * dy; if (along <= 4) continue;
    const across = Math.abs((x - ax) * dy) + Math.abs((y - ay) * dx);
    const sc = along + across * 2.2; if (sc < bs) { bs = sc; best = el; }
  }
  if (best) setPadFocus(best);
}
function nearest(from: HTMLElement, xs: HTMLElement[]) {
  const a = from.getBoundingClientRect(); let best: HTMLElement | null = null, bd = Infinity;
  for (const el of xs) { const r = el.getBoundingClientRect(); const d = Math.hypot(r.left + r.width / 2 - a.left - a.width / 2, r.top + r.height / 2 - a.top - a.height / 2); if (d < bd) { bd = d; best = el; } }
  return best;
}
function pickStart(all: HTMLElement[]) {
  // start on a glowing square or unit if there is one, else the first of your hand, else the first thing
  return all.find((el) => /\bhi-(place|go|hit)\b|can-respond|\btgt\b/.test(el.className)) ?? all.find((el) => el.classList.contains('deckpile')) ?? all.find((el) => el.classList.contains('handcard'))
    // in a pop-up: the first real choice, not its info or close buttons
    ?? all.find((el) => !el.matches('.ghost, .howto-toggle, [aria-label="Close"], .close, summary')) ?? all[0];
}

function press(el: HTMLElement | null) {
  if (!el || !document.contains(el)) { moveFocus(0, 0); return; }
  if (el.matches('select')) { (el as HTMLSelectElement).focus(); return; }
  const picked = el.matches('.handcard, [data-unit]');
  el.click();
  // what was pressed often goes away (a card played, a menu closed): land on what comes next.
  // Picking up a card or a unit lands on the nearest square it can go to.
  setTimeout(() => {
    const all = candidates();
    if (picked && !el.closest('.dialog')) { const glow = nearest(el, all.filter((x) => /\bhi-(place|go|hit)\b/.test(x.className) || x.classList.contains('tgt'))); if (glow) { setPadFocus(glow); return; } }
    if (focusEl && document.contains(focusEl) && all.includes(focusEl)) return; if (all.length) setPadFocus(pickStart(all));
  }, 350);
}
function key(k: string) { window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); }
function clickText(re: RegExp, within: ParentNode = document) { const b = [...within.querySelectorAll<HTMLButtonElement>('button:not([disabled])')].find((x) => visible(x) && re.test(x.textContent ?? '')); b?.click(); return !!b; }
function stepHand(d: number) {
  const hand = [...document.querySelectorAll<HTMLElement>('.handcard')].filter(visible); if (!hand.length) return;
  const i = focusEl ? hand.indexOf(focusEl) : -1; const n = hand.length;
  setPadFocus(hand[i < 0 ? (d > 0 ? 0 : n - 1) : (i + d + n) % n]);
}
function inspect(el: HTMLElement | null) {
  if (!el) return; const r = el.getBoundingClientRect();
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
}

/** What each standard-mapping button does (https://w3c.github.io/gamepad/#remapping). */
export function padButton(i: number) {
  switch (i) {
    case 0: return press(focusEl);
    case 1: return key('Escape');
    case 2: { const sc = scope(); if (sc !== document) { const pr = [...sc.querySelectorAll<HTMLElement>('button.primary:not([disabled])')].find(visible); if (pr) pr.click(); else clickText(/^(cast|confirm|done|ok|keep|play|defend|continue)/i, sc); return; } clickText(/^end turn$/i) || clickText(/^continue/i); return; }
    case 3: return inspect(focusEl);
    case 4: return stepHand(-1);
    case 5: return stepHand(1);
    case 8: return void (document.querySelector<HTMLElement>('.log-toggle:not([hidden])') ?? [...document.querySelectorAll<HTMLElement>('button')].find((b) => /game log/i.test(b.textContent ?? '')))?.click();
    case 9: return void document.querySelector<HTMLElement>('button[aria-label="Table menu"]')?.click();
    case 12: return moveFocus(0, -1);
    case 13: return moveFocus(0, 1);
    case 14: return moveFocus(-1, 0);
    case 15: return moveFocus(1, 0);
  }
}

/** A short rumble on a connected controller that has one (Gamepad vibrationActuator, where the browser offers it). */
export function rumble(strong: number, weak: number, ms: number) {
  try {
    for (const g of navigator.getGamepads ? [...navigator.getGamepads()] : []) {
      const v = (g as (Gamepad & { vibrationActuator?: { playEffect?: (t: string, o: object) => Promise<unknown> } }) | null)?.vibrationActuator;
      v?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) })?.catch?.(() => {});
    }
  } catch { /* no rumble here */ }
}

export function useGamepad() {
  useEffect(() => {
    let raf = 0; let on = false; const held = new Map<string, number>(); let axisAt = 0; let pileAt = 0; let hadPile = false; let pickOwner = 0;
    const poll = (t: number) => {
      raf = requestAnimationFrame(poll);
      const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) as Gamepad[] : []; if (!pads.length) return;
      // a turn that opens with a draw: the focus goes to the decks
      if (on && t - pileAt > 250) { pileAt = t; const pile = [...document.querySelectorAll<HTMLElement>('.deckpile:not([disabled])')].find(visible); if (pile && !hadPile && !focusEl?.classList.contains('deckpile')) setPadFocus(pile); hadPile = !!pile;
        // a choice made on the board just opened: land on the nearest thing that can be chosen
        const bp = useBoardPick.getState();
        if (bp.owner && bp.owner !== pickOwner) { const opts = [...document.querySelectorAll<HTMLElement>(bp.units ? bp.units.map((u) => `.mat [data-unit="${u}"]`).join(',') : (bp.cells ?? []).map((c) => `.mat [data-cell="${c}"]`).join(',') || 'x-none')].filter(visible);
          if (opts.length) { pickOwner = bp.owner; if (!focusEl || !opts.includes(focusEl)) setPadFocus((focusEl && document.contains(focusEl) ? nearest(focusEl, opts) : null) ?? opts[0]); } }
        if (!bp.owner && pickOwner) { pickOwner = 0; // chosen: the pop-up's go button is next, once nothing else waits on the board
          setTimeout(() => { if (useBoardPick.getState().owner) return; const go = [...document.querySelectorAll<HTMLElement>('.spell-actions .primary:not([disabled])')].find(visible); if (go) setPadFocus(go); }, 400); } }
      for (const gp of pads) {
        gp.buttons.forEach((b, i) => {
          const k = gp.index + ':' + i; const down = b.pressed || b.value > 0.5; const was = held.get(k);
          if (down && was === undefined) { held.set(k, t); if (!on) { on = true; document.body.classList.add('pad-on'); } padButton(i); }
          else if (down && was !== undefined && i >= 12 && i <= 15 && t - was > 380) { held.set(k, t - 260); padButton(i); } // a held d-pad repeats
          else if (!down) held.delete(k);
        });
        const [x = 0, y = 0] = gp.axes; const mag = Math.hypot(x, y);
        if (mag > 0.55 && t - axisAt > 220) { axisAt = t; if (!on) { on = true; document.body.classList.add('pad-on'); } if (Math.abs(x) > Math.abs(y)) moveFocus(Math.sign(x), 0); else moveFocus(0, Math.sign(y)); }
      }
    };
    const start = () => { if (!raf) raf = requestAnimationFrame(poll); };
    addEventListener('gamepadconnected', start);
    if (navigator.getGamepads && [...navigator.getGamepads()].some(Boolean)) start();
    // the keyboard drives the same focus: arrows move it, Enter presses, and the letters stand in for the face buttons
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement | null; if (tgt?.closest('input:not([type=checkbox]), textarea, select, [contenteditable]')) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const arrows: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
      if (arrows[e.key]) { e.preventDefault(); on = true; document.body.classList.add('pad-on'); moveFocus(...arrows[e.key]); return; }
      if (!on) return;
      if (e.key === 'Enter' && focusEl && !focusEl.matches('button, a, summary')) { e.preventDefault(); press(focusEl); }
    };
    const offMouse = () => { if (!on) return; on = false; document.body.classList.remove('pad-on'); setPadFocus(null); };
    addEventListener('keydown', onKey); addEventListener('mousemove', offMouse); addEventListener('touchstart', offMouse);
    return () => { cancelAnimationFrame(raf); removeEventListener('gamepadconnected', start); removeEventListener('keydown', onKey); removeEventListener('mousemove', offMouse); removeEventListener('touchstart', offMouse); };
  }, []);
}
