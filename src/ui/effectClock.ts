/**
 * One clock for every looping effect on the page (the nebula's drift, the starfield, land shimmer, Avatar rings,
 * glows). Left alone, any one of them makes the browser redraw the whole screen at the display's rate, 60 times a
 * second or more. Here the looping CSS animations are held paused and all moved forward together on each tick, and
 * the void backdrop draws on the same tick, so between ticks nothing changes and the screen can rest.
 *
 * Only animations that repeat forever are held. A move, a spell or a site rising runs once and plays at full rate.
 */
type Listener = (t: number) => void;

let fps = 30;
let timer = 0;
const listeners = new Set<Listener>();
/** For each held animation, where its timeline started (performance.now() at its time 0). */
const held = new WeakMap<Animation, number>();

const looping = (a: Animation) => a.effect?.getTiming().iterations === Infinity;

function tick() {
  timer = 0;
  const now = performance.now();
  if (fps > 0 && typeof document !== 'undefined' && document.getAnimations && !document.hidden) {
    for (const a of document.getAnimations()) {
      if (!looping(a)) continue;
      let start = held.get(a);
      if (start === undefined) { start = now - Number(a.currentTime ?? 0); held.set(a, start); }
      if (a.playState !== 'paused') a.pause();
      a.currentTime = now - start;
    }
  }
  for (const f of listeners) f(now);
  schedule();
}
function schedule() {
  if (timer || typeof window === 'undefined') return;
  // 0 = uncapped: the browser runs the loops itself and the backdrop asks for every display frame
  timer = window.setTimeout(tick, fps > 0 ? 1000 / fps : 16);
}
/** Release every held loop to the browser (used when the cap is turned off). */
function releaseAll() {
  if (typeof document === 'undefined' || !document.getAnimations) return;
  for (const a of document.getAnimations()) if (looping(a) && held.has(a)) { held.delete(a); a.play(); }
}

/** Redraws a second for looping effects; 0 lets the browser run them at the display's rate. */
export function setEffectFps(n: number) {
  const was = fps; fps = Math.max(0, n);
  if (was > 0 && fps === 0) releaseAll();
  if (timer) { clearTimeout(timer); timer = 0; }
  schedule();
}
export const effectFps = () => fps;

/** Call `f` on every tick of the shared clock. Returns the unsubscribe. */
export function onEffectTick(f: Listener): () => void {
  listeners.add(f); schedule();
  return () => { listeners.delete(f); };
}

if (typeof document !== 'undefined') {
  schedule();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (timer) clearTimeout(timer); timer = 0; tick(); } });
}
