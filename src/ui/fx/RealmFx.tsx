import { useEffect, useLayoutEffect, useRef } from 'react';
import { COLS, type GameState, type PlayerId, cardOf, xy } from '../../engine';
import { useStore } from '../../store';
import { playSound, sfx } from './audio';
import { rumble } from '../gamepad';
import { type FxEvent, realmEvents } from './events';
import { BEING_COLORS, ELEMENT_COLORS, LAND_COLORS, SPELL_COLORS, elementsOf, type BeingTheme, type LandTheme, type SpellTheme } from './themes';
import { screenToMat } from '../plane';

/**
 * The realm's spectacle: land torn up out of the void when a site is played, creatures called into being,
 * spells flying, blows landing. One canvas laid over the board draws short-lived particles; a few CSS classes
 * on the squares and the board do the rest (a site rising, the board shaking). It only watches the game state
 * and never changes it.
 */
type Kind = 'glow' | 'smoke' | 'chunk' | 'drop' | 'leaf' | 'flake' | 'streak' | 'ring' | 'flash' | 'bolt' | 'rift' | 'rays' | 'glyph' | 'link' | 'sweep' | 'glint';
interface Pt {
  kind: Kind; x: number; y: number; vx: number; vy: number; ay: number; drag: number;
  age: number; life: number; delay: number; size: number; grow: number; color: string; alpha: number;
  rot: number; vr: number; keep?: boolean; sway?: number; x2?: number; y2?: number; pts?: [number, number][]; w?: number; h?: number;
}
type R = { x: number; y: number; w: number; h: number; cx: number; cy: number };

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

export function RealmFx({ s, viewer, near }: { s: GameState; viewer: PlayerId; /** the player whose side of the realm is at the bottom of the screen */ near: PlayerId }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const prev = useRef(s);
  const parts = useRef<Pt[]>([]);
  const raf = useRef(0);
  const settings = useStore((x) => x.settings);
  const P = settings.pace ?? 1;
  const still = settings.reduceMotion || (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);

  // sound: the browser allows it only after the first click or key press
  useEffect(() => {
    const go = () => sfx.unlock();
    addEventListener('pointerdown', go); addEventListener('keydown', go);
    return () => { removeEventListener('pointerdown', go); removeEventListener('keydown', go); };
  }, []);
  useEffect(() => { sfx.setVolume(settings.sound ?? 0.6); }, [settings.sound]);
  useEffect(() => { sfx.setAmbient(settings.ambient !== false); }, [settings.ambient]);
  useEffect(() => () => sfx.setAmbient(false), []);
  useEffect(() => { if (sfx.ctx) sfx.setAmbient(settings.ambient !== false); });

  useLayoutEffect(() => {
    const p0 = prev.current; prev.current = s;
    const evs = realmEvents(p0, s); if (!evs.length) return;
    const canvas = cv.current; const mat = canvas?.parentElement; if (!canvas || !mat) return;
    const base = canvas.getBoundingClientRect(); const mr = mat.getBoundingClientRect();
    // In the perspective view the canvas leans back with the board, so a place on it is found on the board's own
    // plane (its flat layout pixels) rather than as an offset on screen.
    const toMat = mat.closest('.view-perspective') ? screenToMat(mat) : null;
    const rectOf = (el: Element | null | undefined): R | null => {
      if (!el) return null; const r = el.getBoundingClientRect();
      if (toMat) {
        const [x0, y0] = toMat(r.left, r.top), [x1, y1] = toMat(r.right, r.bottom); const ox = canvas.offsetLeft, oy = canvas.offsetTop;
        const x = Math.min(x0, x1) - ox, y = Math.min(y0, y1) - oy, w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
        return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
      }
      const x = r.left - base.left, y = r.top - base.top; return { x, y, w: r.width, h: r.height, cx: x + r.width / 2, cy: y + r.height / 2 };
    };
    const cellR = (c: number) => rectOf(mat.querySelector(`[data-cell="${c}"]`));
    const unitR = (id: string, c: number) => rectOf(mat.querySelector(`[data-unit="${CSS.escape(id)}"]`)) ?? cellR(c);
    const pan = (c: number) => { const r = cellR(c); if (!r) return 0; return (toMat ? (r.cx + canvas.offsetLeft) / mat.offsetWidth * 2 - 1 : (r.cx + base.left - mr.left) / mr.width * 2 - 1) * 0.75; };
    // a blow a spell causes lands when the spell arrives, not as it is cast
    const lands = new Map<number, number>();
    const env = { cellR, unitR, mat, s, P, near, add: (p: Pt) => parts.current.push(p) };
    for (const e of evs) {
      const at = still ? 0 : e.k === 'hit' || e.k === 'death' ? lands.get(e.c) ?? 0 : 0;
      const go = () => { playSound(e, pan, P, viewer); padRumble(e, viewer); if (!still) { const t = spawn(e, env); if (e.k === 'spell' && t) for (const c of e.to) lands.set(c, Math.max(lands.get(c) ?? 0, t)); } };
      if (at > 0) window.setTimeout(() => { go(); start(); }, at * 1000); else go();
    }
    if (!still && parts.current.length) start();
  }, [s]); // eslint-disable-line react-hooks/exhaustive-deps

  function start() {
    if (raf.current) return;
    const canvas = cv.current!; const ctx = canvas.getContext('2d')!;
    let last = performance.now();
    const frame = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000); last = t;
      const dpr = Math.min(2, devicePixelRatio || 1); const w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      const ps = parts.current; let j = 0;
      for (const p of ps) { if (step(p, dt)) { draw(ctx, p); ps[j++] = p; } }
      ps.length = j;
      if (j) raf.current = requestAnimationFrame(frame); else { raf.current = 0; ctx.clearRect(0, 0, w, h); }
    };
    raf.current = requestAnimationFrame(frame);
  }
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const door = ([0, 1] as PlayerId[]).filter((p) => s.players[p].deathsDoor && s.phase !== 'over');
  return <>
    <canvas ref={cv} className="realm-fx" aria-hidden />
    {door.map((p) => <div key={p} className={`door-glow ${p === near ? 'near' : 'far'}`} aria-hidden />)}
  </>;
}

// ---------------------------------------------------------------- particles

function mk(kind: Kind, x: number, y: number, o: Partial<Pt> = {}): Pt {
  return { kind, x, y, vx: 0, vy: 0, ay: 0, drag: 0, age: 0, life: 1, delay: 0, size: 4, grow: 0, color: '#fff', alpha: 1, rot: 0, vr: 0, ...o };
}
function step(p: Pt, dt: number) {
  if (p.delay > 0) { p.delay -= dt; return true; }
  p.age += dt; if (p.age >= p.life) return false;
  p.vy += p.ay * dt; const k = Math.max(0, 1 - p.drag * dt); p.vx *= k; p.vy *= k;
  p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
  if (p.sway) p.x += Math.sin(p.age * 5 + p.rot) * p.sway * dt;
  return true;
}
const sprites = new Map<string, HTMLCanvasElement>();
function glowSprite(color: string) {
  let c = sprites.get(color); if (c) return c;
  c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, '#fff'); gr.addColorStop(0.18, color); gr.addColorStop(0.5, color + '55'); gr.addColorStop(1, color + '00');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); sprites.set(color, c); return c;
}
function draw(ctx: CanvasRenderingContext2D, p: Pt) {
  if (p.delay > 0) return;
  const t = p.age / p.life; const fadeIn = Math.min(1, p.age / Math.min(0.12, p.life * 0.25));
  const a = p.alpha * fadeIn * (p.keep ? 1 : (1 - t) ** 1.2); const sz = Math.max(0.1, p.size * (1 + p.grow * t)); // a shrinking particle never goes below nothing
  ctx.globalAlpha = Math.max(0, a);
  switch (p.kind) {
    case 'glint': {
      // a speck of glitter: holds, twinkles, then fades
      const hold = t < 0.35 ? 1 : (1 - (t - 0.35) / 0.65) ** 1.5; const tw = 0.55 + 0.45 * Math.sin(p.age * 17 + p.rot * 9);
      ctx.globalAlpha = Math.max(0, p.alpha * fadeIn * hold * tw); ctx.globalCompositeOperation = 'lighter';
      const g = p.size * 2.2; ctx.drawImage(glowSprite(p.color), p.x - g, p.y - g, g * 2, g * 2);
      const r = p.size * (1.6 + 0.6 * tw); ctx.strokeStyle = '#fffbea'; ctx.lineWidth = Math.max(0.6, p.size * 0.28); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(p.x - r, p.y); ctx.lineTo(p.x + r, p.y); ctx.moveTo(p.x, p.y - r); ctx.lineTo(p.x, p.y + r); ctx.stroke(); break;
    }
    case 'glow': { ctx.globalCompositeOperation = 'lighter'; const s2 = sz * 2.4; ctx.drawImage(glowSprite(p.color), p.x - s2, p.y - s2, s2 * 2, s2 * 2); break; }
    case 'flash': { ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = Math.max(0, p.alpha * (1 - t) ** 2); const w = (p.w ?? sz) * (1 + p.grow * t), h = (p.h ?? sz) * (1 + p.grow * t); ctx.drawImage(glowSprite(p.color), p.x - w, p.y - h, w * 2, h * 2); break; }
    case 'smoke': { ctx.globalCompositeOperation = 'source-over'; const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, sz); g.addColorStop(0, p.color + 'aa'); g.addColorStop(1, p.color + '00'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, sz, 0, 7); ctx.fill(); break; }
    case 'chunk': {
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = Math.max(0, p.alpha * (p.keep ? 1 : 1 - t ** 3));
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); if (!p.keep) ctx.scale(1 - t * 0.6, 1 - t * 0.6); ctx.fillStyle = p.color; ctx.beginPath();
      const pts = p.pts!; ctx.moveTo(pts[0][0] * sz, pts[0][1] * sz); for (const [x, y] of pts.slice(1)) ctx.lineTo(x * sz, y * sz); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffffff22'; ctx.fillRect(-sz * 0.4, -sz * 0.5, sz * 0.8, sz * 0.25); ctx.restore(); break;
    }
    case 'drop': case 'flake': { ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, sz, 0, 7); ctx.fill(); break; }
    case 'leaf': { ctx.globalCompositeOperation = 'source-over'; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.color; ctx.beginPath(); ctx.ellipse(0, 0, sz, sz * 0.45, 0, 0, 7); ctx.fill(); ctx.restore(); break; }
    case 'streak': {
      ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = p.color; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(0.5, sz * (1 - t * 0.5));
      const len = 0.05 + Math.hypot(p.vx, p.vy) * 0.00012; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * len, p.y - p.vy * len); ctx.stroke(); break;
    }
    case 'ring': { ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = p.color; ctx.lineWidth = Math.max(0.5, 3 * (1 - t)); ctx.beginPath(); ctx.ellipse(p.x, p.y, sz, sz * (p.h ?? 1), 0, 0, 7); ctx.stroke(); break; }
    case 'rift': {
      // the void tearing open: a bright seam that widens, then closes as the land comes through
      ctx.globalCompositeOperation = 'lighter'; const open = Math.sin(Math.min(1, t) * Math.PI);
      const w = p.w! * (0.3 + 0.7 * Math.min(1, t * 3)), h = p.h! * open;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, w); g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, p.color); g.addColorStop(1, p.color + '00');
      ctx.globalAlpha = p.alpha * open; ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(p.x, p.y, w, Math.max(1, h), 0, 0, 7); ctx.fill(); break;
    }
    case 'rays': {
      ctx.globalCompositeOperation = 'lighter'; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); const n = 10; ctx.globalAlpha = Math.max(0, p.alpha * Math.sin(t * Math.PI));
      for (let i = 0; i < n; i++) { ctx.rotate((Math.PI * 2) / n); const g = ctx.createLinearGradient(0, 0, sz, 0); g.addColorStop(0, p.color); g.addColorStop(1, p.color + '00'); ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(sz, -sz * 0.06); ctx.lineTo(sz, sz * 0.06); ctx.closePath(); ctx.fill(); }
      ctx.restore(); break;
    }
    case 'glyph': {
      // a ring of runes drawn under a summoning or a spell: original geometry, no game iconography
      ctx.globalCompositeOperation = 'lighter'; ctx.save(); ctx.translate(p.x, p.y); ctx.scale(1, p.h ?? 0.45); ctx.rotate(p.rot);
      ctx.globalAlpha = Math.max(0, p.alpha * Math.sin(Math.min(1, t) * Math.PI)); ctx.strokeStyle = p.color; ctx.lineWidth = 1.5;
      const r = sz * (0.7 + 0.3 * Math.min(1, t * 4)); ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.arc(0, 0, r * 0.78, 0, 7); ctx.stroke();
      for (let i = 0; i < 12; i++) { const an = (i / 12) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(Math.cos(an) * r * 0.8, Math.sin(an) * r * 0.8); ctx.lineTo(Math.cos(an + 0.2) * r * 0.97, Math.sin(an + 0.2) * r * 0.97); ctx.stroke(); }
      ctx.beginPath(); for (let i = 0; i <= 5; i++) { const an = (i * 2 * (Math.PI * 2)) / 5 - Math.PI / 2; const fx = Math.cos(an) * r * 0.74, fy = Math.sin(an) * r * 0.74; if (i) ctx.lineTo(fx, fy); else ctx.moveTo(fx, fy); } ctx.stroke();
      ctx.restore(); break;
    }
    case 'bolt': {
      ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = Math.max(0, p.alpha * (t < 0.15 ? 1 : t < 0.3 ? 0.3 : t < 0.45 ? 1 : 1 - t)); ctx.lineJoin = 'round';
      for (const [lw, col] of [[7, p.color + '55'], [2.5, p.color], [1, '#ffffff']] as const) { ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); p.pts!.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); }
      break;
    }
    case 'link': {
      // a thread of light from the new land to land already there: the realm knitting together
      ctx.globalCompositeOperation = 'lighter'; const grow = Math.min(1, t * 2.5); const x2 = p.x + (p.x2! - p.x) * grow, y2 = p.y + (p.y2! - p.y) * grow;
      ctx.globalAlpha = Math.max(0, p.alpha * (1 - Math.max(0, t - 0.4) / 0.6)); ctx.strokeStyle = p.color; ctx.lineWidth = 2; ctx.shadowColor = p.color; ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(x2, y2); ctx.stroke(); ctx.shadowBlur = 0; break;
    }
    case 'sweep': {
      // a band of light crossing the realm from the side of the player whose turn begins
      ctx.globalCompositeOperation = 'lighter'; const y = p.y + (p.y2! - p.y) * t; const g = ctx.createLinearGradient(0, y - 60, 0, y + 60);
      g.addColorStop(0, p.color + '00'); g.addColorStop(0.5, p.color); g.addColorStop(1, p.color + '00'); ctx.globalAlpha = Math.max(0, p.alpha * Math.sin(t * Math.PI)); ctx.fillStyle = g; ctx.fillRect(p.x, y - 60, p.w!, 120); break;
    }
  }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
}

// ---------------------------------------------------------------- recipes

interface Env { cellR: (c: number) => R | null; unitR: (id: string, c: number) => R | null; mat: HTMLElement; s: GameState; P: number; near: PlayerId; add: (p: Pt) => void }

const rock = () => { const n = 5 + Math.floor(Math.random() * 3); return Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2 + rnd(-0.3, 0.3); const r = rnd(0.6, 1); return [Math.cos(a) * r, Math.sin(a) * r] as [number, number]; }); };
const cssVar = (el: Element, name: string) => getComputedStyle(el).getPropertyValue(name).trim() || '#e0c080';

function burst(E: Env, r: R, n: number, o: { kind?: Kind; colors: string[]; speed: [number, number]; size: [number, number]; life: [number, number]; up?: number; ay?: number; drag?: number; delay?: number; spread?: number; from?: 'center' | 'bottom' | 'area'; angle?: [number, number]; sway?: number; vr?: number; alpha?: number }) {
  const P = E.P;
  for (let i = 0; i < n; i++) {
    const a = o.angle ? rnd(o.angle[0], o.angle[1]) : rnd(0, Math.PI * 2); const v = rnd(o.speed[0], o.speed[1]) / P;
    const x = o.from === 'bottom' ? r.x + rnd(0.05, 0.95) * r.w : o.from === 'area' ? r.x + rnd(0.1, 0.9) * r.w : r.cx + rnd(-1, 1) * (o.spread ?? 4);
    const y = o.from === 'bottom' ? r.y + r.h * rnd(0.85, 1) : o.from === 'area' ? r.y + rnd(0.1, 0.9) * r.h : r.cy + rnd(-1, 1) * (o.spread ?? 4);
    E.add(mk(o.kind ?? 'glow', x, y, {
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - (o.up ?? 0) / P, ay: (o.ay ?? 0) / (P * P), drag: o.drag ?? 1.5,
      life: rnd(o.life[0], o.life[1]) * P, delay: (o.delay ?? 0) * P + rnd(0, 0.08) * P, size: rnd(o.size[0], o.size[1]),
      color: pick(o.colors), rot: rnd(0, 6), vr: rnd(-1, 1) * (o.vr ?? 0), sway: o.sway, pts: o.kind === 'chunk' ? rock() : undefined, alpha: o.alpha ?? 1,
    }));
  }
}

function shake(el: HTMLElement, cls = 'shake', ms = 450) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); setTimeout(() => el.classList.remove(cls), ms); }

function landFx(E: Env, c: number, theme: LandTheme) {
  const r = E.cellR(c); if (!r) return; const P = E.P; const col = LAND_COLORS[theme]; const unit = r.w / 140;
  const cellEl = E.mat.querySelector<HTMLElement>(`[data-cell="${c}"]`);
  if (cellEl) { cellEl.style.setProperty('--rise', col[1]); cellEl.classList.remove('rising'); void cellEl.offsetWidth; cellEl.classList.add('rising'); setTimeout(() => cellEl.classList.remove('rising'), 1500 * P); }
  // the void tears open where the land will be
  E.add(mk('rift', r.cx, r.cy + r.h * 0.1, { w: r.w * 0.62, h: r.h * 0.22, color: '#9a7cff', life: 0.75 * P, alpha: 0.95 }));
  E.add(mk('flash', r.cx, r.cy, { w: r.w * 0.45, h: r.h * 0.7, color: col[1], life: 0.6 * P, delay: 0.25 * P, alpha: 0.8, grow: 0.3 }));
  // torn earth falls away beneath it, back into the void
  burst(E, r, 12 + Math.round(unit * 4), { kind: 'chunk', from: 'bottom', colors: theme === 'frost' ? ['#cfe8f8', '#9cc4e0'] : theme === 'volcanic' ? ['#3a2a28', '#5a2a1a', '#2a1a1a'] : ['#4a3e34', '#5e5040', '#3a3430', col[2]], speed: [20, 70], angle: [Math.PI * 0.3, Math.PI * 0.7], size: [2.5 * unit, 6 * unit], life: [0.9, 1.5], ay: 380, drag: 0.3, delay: 0.5, vr: 4 });
  E.add(mk('ring', r.cx, r.cy, { size: r.w * 0.35, grow: 1.1, h: 0.55, color: col[0], life: 0.7 * P, delay: 0.62 * P, alpha: 0.8 }));
  burst(E, r, 10, { kind: 'smoke', from: 'bottom', colors: ['#8a7a6a'], speed: [10, 40], angle: [Math.PI, Math.PI * 2], size: [8 * unit, 16 * unit], life: [0.8, 1.3], delay: 0.6, alpha: 0.35, drag: 2 });
  const d = 0.55; const area = { ...r };
  switch (theme) {
    case 'volcanic': burst(E, area, 34, { colors: col, speed: [20, 70], size: [1.5, 3.5], life: [0.9, 1.8], up: 60, ay: -30, from: 'area', delay: d, sway: 18 }); burst(E, r, 6, { kind: 'smoke', colors: ['#2a2020'], speed: [5, 20], size: [12 * unit, 22 * unit], life: [1.2, 1.8], up: 30, delay: d + 0.1, alpha: 0.6, from: 'area' }); break;
    case 'sea': burst(E, r, 46, { kind: 'drop', colors: col, speed: [60, 180], angle: [-Math.PI * 0.95, -Math.PI * 0.05], size: [1.2, 2.6], life: [0.7, 1.2], ay: 420, drag: 0.4, delay: d, spread: r.w * 0.3 }); for (let i = 0; i < 2; i++) E.add(mk('ring', r.cx, r.cy, { size: r.w * 0.3, grow: 1.2, h: 0.5, color: '#bff0ff', life: 0.9 * P, delay: (d + 0.15 + i * 0.25) * P })); break;
    case 'river': burst(E, r, 22, { kind: 'drop', colors: col, speed: [40, 110], angle: [-Math.PI * 0.9, -Math.PI * 0.1], size: [1, 2], life: [0.6, 1], ay: 380, drag: 0.4, delay: d, spread: r.w * 0.25 }); for (let i = 0; i < 3; i++) E.add(mk('ring', r.cx + rnd(-0.2, 0.2) * r.w, r.cy + rnd(-0.1, 0.2) * r.h, { size: r.w * 0.1, grow: 2.2, h: 0.5, color: '#bff0ff', life: 1 * P, delay: (d + i * 0.2) * P, alpha: 0.7 })); break;
    case 'frost': burst(E, r, 30, { kind: 'flake', colors: col, speed: [5, 25], size: [1, 2.4], life: [1.3, 2.1], ay: 25, from: 'area', delay: d - 0.1, sway: 25, alpha: 0.9 }); burst(E, r, 16, { kind: 'streak', colors: col, speed: [140, 260], size: [1, 1.8], life: [0.3, 0.5], delay: d, drag: 5 }); break;
    case 'desert': burst(E, r, 40, { kind: 'streak', colors: col, speed: [90, 170], angle: [-0.25, 0.15], size: [0.8, 1.6], life: [0.5, 1.1], from: 'area', delay: d, drag: 1, alpha: 0.7 }); burst(E, r, 6, { kind: 'smoke', colors: ['#d8b070'], speed: [20, 50], angle: [-0.3, 0.3], size: [10 * unit, 18 * unit], life: [1, 1.5], from: 'area', delay: d, alpha: 0.3 }); break;
    case 'grove': burst(E, r, 16, { kind: 'leaf', colors: ['#6aa84a', '#8fc860', '#c8d860', '#e8a0c0'], speed: [20, 60], size: [2.2 * unit, 3.6 * unit], life: [1.2, 1.9], up: 40, ay: 40, from: 'area', delay: d, sway: 30, vr: 3 }); burst(E, r, 20, { colors: col, speed: [5, 20], size: [1.2, 2.4], life: [1, 1.8], up: 25, from: 'area', delay: d + 0.1 }); break;
    case 'stone': burst(E, r, 14, { kind: 'chunk', colors: ['#7a6a58', '#9a8a70', '#5a4a40'], speed: [60, 140], angle: [-Math.PI * 0.9, -Math.PI * 0.1], size: [2 * unit, 4 * unit], life: [0.7, 1.1], ay: 420, drag: 0.3, delay: d, vr: 6, spread: r.w * 0.3 }); burst(E, r, 8, { kind: 'smoke', colors: ['#9a8a78'], speed: [15, 40], size: [12 * unit, 20 * unit], life: [1, 1.6], from: 'area', delay: d, alpha: 0.35 }); shake(E.mat, 'shake-soft', 400 * P); break;
    case 'sky': for (let i = 0; i < 22; i++) { const a = rnd(0, 6.28); const rr = r.w * rnd(0.15, 0.45); E.add(mk('streak', r.cx + Math.cos(a) * rr, r.cy + Math.sin(a) * rr * 0.6, { vx: -Math.sin(a) * 160 / P, vy: Math.cos(a) * 60 / P - 50 / P, drag: 1.5, size: rnd(0.8, 1.6), color: pick(col), life: rnd(0.5, 0.9) * P, delay: (d + rnd(0, 0.3)) * P, alpha: 0.8 })); } burst(E, r, 5, { kind: 'smoke', colors: ['#e8f0ff'], speed: [10, 30], size: [14 * unit, 22 * unit], life: [1, 1.6], up: 20, from: 'area', delay: d, alpha: 0.3 }); break;
    case 'haunted': burst(E, r, 10, { kind: 'smoke', colors: ['#1a1428', '#2a1e3a'], speed: [5, 20], size: [14 * unit, 24 * unit], life: [1.3, 2], up: 15, from: 'area', delay: d, alpha: 0.7 }); burst(E, r, 18, { colors: ['#9affc0', '#b08aff'], speed: [10, 30], size: [1.5, 3], life: [1.2, 2], up: 35, ay: -10, from: 'area', delay: d + 0.15, sway: 30 }); break;
    case 'holy': E.add(mk('rays', r.cx, r.cy, { size: r.w * 0.7, color: '#fff0b0', life: 1.3 * P, delay: d * P, vr: 0.5, alpha: 0.55 })); burst(E, r, 22, { colors: col, speed: [5, 20], size: [1.5, 3], life: [1.2, 1.8], up: 30, from: 'area', delay: d + 0.1 }); break;
    case 'settlement': burst(E, r, 18, { colors: col, speed: [5, 25], size: [1.5, 3], life: [1, 1.6], up: 25, from: 'area', delay: d + 0.1 }); for (let i = 0; i < 4; i++) E.add(mk('flash', r.x + rnd(0.2, 0.8) * r.w, r.y + rnd(0.3, 0.7) * r.h, { size: 6, color: '#ffd890', life: 0.9 * P, delay: (d + 0.2 + i * 0.12) * P, alpha: 0.9 })); break;
    default: burst(E, r, 18, { colors: col, speed: [5, 25], size: [1.5, 3], life: [1, 1.6], up: 25, from: 'area', delay: d });
  }
  // threads of light to neighbouring land of the same player
  const site = E.s.sites[c]; const [x, y] = [c % COLS, Math.floor(c / COLS)];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = x + dx, ny = y + dy; if (nx < 0 || nx >= COLS || ny < 0 || ny > 3) continue; const nc = ny * COLS + nx;
    const ns = E.s.sites[nc]; if (!ns?.inst || ns.owner !== site?.owner) continue; const nr = E.cellR(nc); if (!nr) continue;
    E.add(mk('link', r.cx, r.cy, { x2: nr.cx, y2: nr.cy, color: col[1], life: 1.1 * P, delay: (d + 0.2) * P, alpha: 0.75 }));
  }
}

function beingFx(E: Env, r: R, theme: BeingTheme, elColor: string[], heavy: boolean, avatar: boolean) {
  const P = E.P; const col = BEING_COLORS[theme]; const unit = r.w / 70;
  E.add(mk('glyph', r.cx, r.y + r.h * 0.85, { size: r.w * (avatar ? 1 : 0.75), h: 0.38, color: elColor[1], life: 1.3 * P, vr: 1.2, alpha: 0.9 }));
  E.add(mk('flash', r.cx, r.cy - r.h * 0.2, { w: r.w * 0.35, h: r.h * 1.2, color: elColor[0], life: 0.55 * P, delay: 0.1 * P, alpha: 0.7 }));
  if (avatar) { E.add(mk('rays', r.cx, r.cy, { size: r.w * 1.4, color: elColor[0], life: 1.6 * P, vr: 0.4, alpha: 0.45 })); burst(E, r, 30, { colors: elColor, speed: [20, 70], size: [1.5, 3], life: [1, 1.8], up: 30, delay: 0.2 }); return; }
  const d = 0.2;
  switch (theme) {
    case 'dragon': burst(E, r, 36, { colors: ['#ffd27a', '#ff7a2a', '#e8452a'], speed: [60, 160], size: [1.5, 3.5], life: [0.6, 1.2], delay: d, up: 30, spread: 6 }); for (const sgn of [-1, 1]) burst(E, r, 10, { kind: 'streak', colors: ['#fff0d0'], speed: [150, 220], angle: sgn < 0 ? [Math.PI * 0.85, Math.PI * 1.15] : [-0.15, 0.15], size: [1, 1.8], life: [0.4, 0.6], delay: d + 0.2, drag: 3 }); shake(E.mat); break;
    case 'undead': burst(E, r, 14, { kind: 'smoke', colors: ['#4a5a50', '#3a3a3a'], from: 'bottom', speed: [5, 20], size: [8 * unit, 14 * unit], life: [1, 1.5], up: 20, delay: d, alpha: 0.5 }); burst(E, r, 10, { kind: 'chunk', colors: ['#e8e0c8', '#c8c0a8'], speed: [40, 90], angle: [-Math.PI * 0.9, -Math.PI * 0.1], size: [1.2 * unit, 2 * unit], life: [0.6, 0.9], ay: 300, delay: d, vr: 8 }); burst(E, r, 12, { colors: ['#9affc0'], speed: [5, 20], size: [1.5, 2.5], life: [1, 1.6], up: 30, delay: d + 0.2, sway: 20 }); break;
    case 'spirit': for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 4; E.add(mk('glow', r.cx + Math.cos(a) * r.w * 0.4, r.cy + Math.sin(a) * r.h * 0.2 + r.h * 0.3, { vx: -Math.sin(a) * 40 / P, vy: -60 / P, drag: 0.8, size: rnd(1.5, 3), color: pick(col), life: 1.2 * P, delay: (d + i * 0.03) * P })); } break;
    case 'demon': burst(E, r, 30, { colors: ['#ff6a3a', '#e0302a', '#ffb08a'], from: 'bottom', speed: [10, 30], size: [1.5, 3.2], life: [0.7, 1.3], up: 90, ay: -40, delay: d, sway: 20 }); burst(E, r, 8, { kind: 'smoke', colors: ['#1a0a0a'], from: 'bottom', speed: [5, 15], size: [10 * unit, 16 * unit], life: [1, 1.5], up: 30, delay: d, alpha: 0.7 }); break;
    case 'beast': burst(E, r, 8, { kind: 'smoke', colors: ['#8a7a5a'], from: 'bottom', speed: [20, 50], angle: [Math.PI, Math.PI * 2], size: [6 * unit, 12 * unit], life: [0.7, 1.1], delay: d, alpha: 0.4 }); burst(E, r, 8, { kind: 'leaf', colors: ['#6aa84a', '#a8b860'], speed: [30, 70], size: [1.6 * unit, 2.4 * unit], life: [0.9, 1.4], up: 30, ay: 60, delay: d, sway: 25, vr: 4 }); break;
    case 'faerie': for (let i = 0; i < 26; i++) E.add(mk('flash', r.x + rnd(-0.2, 1.2) * r.w, r.y + rnd(-0.3, 1) * r.h, { size: rnd(2, 5), color: pick(col), life: rnd(0.3, 0.7) * P, delay: (d + rnd(0, 0.8)) * P })); break;
    case 'giant': E.add(mk('ring', r.cx, r.y + r.h * 0.9, { size: r.w * 0.5, grow: 2, h: 0.4, color: '#e0c8a0', life: 0.8 * P, delay: d * P })); burst(E, r, 14, { kind: 'smoke', colors: ['#8a7a68'], from: 'bottom', speed: [30, 80], angle: [Math.PI, Math.PI * 2], size: [8 * unit, 14 * unit], life: [0.9, 1.4], delay: d, alpha: 0.45 }); shake(E.mat, 'shake', 500 * P); break;
    case 'aquatic': burst(E, r, 30, { kind: 'drop', colors: col, speed: [60, 140], angle: [-Math.PI * 0.95, -Math.PI * 0.05], size: [1, 2.2], life: [0.6, 1], ay: 420, drag: 0.4, delay: d }); break;
    case 'construct': burst(E, r, 24, { kind: 'streak', colors: ['#fff0c0', '#ffc060', '#ffffff'], speed: [120, 240], angle: [-Math.PI * 0.95, -Math.PI * 0.05], size: [0.8, 1.4], life: [0.4, 0.8], ay: 500, drag: 0.5, delay: d + 0.1 }); break;
    case 'holy': E.add(mk('rays', r.cx, r.cy, { size: r.w * 1.1, color: '#fff0b0', life: 1.2 * P, delay: d * P, vr: 0.6, alpha: 0.5 })); burst(E, r, 16, { colors: col, speed: [10, 30], size: [1.5, 2.8], life: [1, 1.6], up: 30, delay: d }); break;
    case 'mortal': burst(E, r, 16, { colors: col, speed: [10, 40], size: [1.4, 2.6], life: [0.8, 1.3], up: 25, delay: d }); break;
    default: burst(E, r, 8, { kind: 'smoke', colors: ['#3a2a4a'], speed: [10, 30], size: [8 * unit, 14 * unit], life: [0.9, 1.4], delay: d, alpha: 0.5 }); burst(E, r, 14, { colors: col, speed: [10, 40], size: [1.4, 2.6], life: [0.8, 1.3], up: 20, delay: d });
  }
  if (heavy && theme !== 'giant' && theme !== 'dragon') shake(E.mat, 'shake-soft', 400 * P);
}

/**
 * A projectile spell's missile, drawn after what the card shows: it leaves the caster and flies straight to what it
 * hits, arriving at `flight` (seconds, already scaled by pace). Fire is a burning ball shedding embers and smoke,
 * lightning a crackling bolt, frost a shard in a spray of rime, earth a tumbling rock, water a globe that drips,
 * wind a gust of streaks, death a dark orb trailing shadow; anything else a bright missile trailing sparks.
 */
function projectile(E: Env, a: R, b: R, theme: SpellTheme, flight: number, wait = 0, name = '') {
  const P = E.P; const E0 = E; E = { ...E0, add: (pt: Pt) => { pt.delay += wait; E0.add(pt); } }; const col = SPELL_COLORS[theme]; const dx = b.cx - a.cx, dy = b.cy - a.cy; const vx = dx / flight, vy = dy / flight;
  const u = Math.max(0.6, Math.min(1.4, a.w / 160)); const n = Math.max(12, Math.min(40, Math.round(Math.hypot(dx, dy) / 10)));
  const head = (kind: Kind, size: number, color: string, o: Partial<Pt> = {}) => E.add(mk(kind, a.cx, a.cy, { vx, vy, life: flight, size: size * u, color, keep: true, ...o }));
  const along = (f: number): [number, number] => [a.cx + dx * f + rnd(-3, 3), a.cy + dy * f + rnd(-3, 3)];
  const trail = (fn: (x: number, y: number, at: number, i: number) => void) => { for (let i = 0; i <= n; i++) { const f = i / n; const [x, y] = along(f); fn(x, y, f * flight, i); } };
  if (/\b(ray|beam)\b/i.test(name)) { // a ray: a beam of the spell's light, there all at once along its length
    for (const at of [0, 0.12]) E.add(mk('bolt', 0, 0, { pts: [[a.cx, a.cy], [b.cx, b.cy]], color: col[1], life: 0.55 * P, delay: at * P }));
    trail((x, y, _at, i) => { E.add(mk('glow', x, y, { size: 7 * u, color: col[i % 2 ? 1 : 2], life: 0.6 * P, delay: (i / n) * 0.1 * P, alpha: 0.55 }));
      if (i % 2 === 0) E.add(mk('flake', x, y, { size: rnd(1, 2) * u, color: col[0], vx: rnd(-30, 30), vy: rnd(-50, -10), drag: 1.5, life: rnd(0.4, 0.7) * P, delay: rnd(0.05, 0.4) * P })); });
    return;
  }
  switch (theme) {
    case 'fire': {
      // ghostfire burns green
      const ghost = /ghost|spirit|wraith|spectral/i.test(name); const [c0, c1, c2] = ghost ? ['#d8ffe0', '#7af0a8', '#2ac070'] : ['#ffd27a', '#ff9a3a', '#ff5a1a'];
      head('glow', 16, ghost ? '#3ae08a' : '#ff8a2a', { alpha: 0.9 }); head('glow', 8, ghost ? '#e8fff0' : '#fff0b0');
      trail((x, y, at, i) => {
        for (let k = 0; k < 2; k++) E.add(mk('flake', x, y, { size: rnd(1, 2.2) * u, color: pick([c0, c1, c2]), vx: rnd(-25, 25), vy: rnd(-55, -15), drag: 1.5, life: rnd(0.45, 0.8) * P, delay: at }));
        if (i % 3 === 0) E.add(mk('smoke', x, y, { size: rnd(6, 11) * u, grow: 1, color: ghost ? '#1a3a2a' : '#3a2a22', vy: -12, life: 1.1 * P, delay: at + 0.05 * P, alpha: 0.32 }));
        E.add(mk('glow', x, y, { size: 6 * u, color: ghost ? '#3ad07a' : '#ff7a1a', life: 0.3 * P, delay: at, alpha: 0.6 }));
      });
      return;
    }
    case 'lightning': {
      head('glow', 10, '#e8f0ff');
      for (const at of [0.15, 0.45, 0.8]) {
        const pts: [number, number][] = []; const m = 10; const nx = -dy / (Math.hypot(dx, dy) || 1), ny = dx / (Math.hypot(dx, dy) || 1);
        for (let i = 0; i <= m; i++) { const f = (i / m) * Math.min(1, at + 0.25); const j = i && i < m ? rnd(-12, 12) * u : 0; pts.push([a.cx + dx * f + nx * j, a.cy + dy * f + ny * j]); }
        E.add(mk('bolt', 0, 0, { pts, color: col[1], life: 0.28 * P, delay: at * flight }));
      }
      trail((x, y, at) => E.add(mk('streak', x, y, { vx: rnd(-90, 90), vy: rnd(-90, 90), drag: 5, size: 1, color: '#dfe8ff', life: 0.25 * P, delay: at })));
      return;
    }
    case 'frost':
      head('glow', 9, '#cfefff'); head('streak', 2.6, '#ffffff');
      trail((x, y, at) => E.add(mk('flake', x, y, { size: rnd(1, 2) * u, color: pick(['#ffffff', '#cfefff', '#9fd8ff']), vx: rnd(-15, 15), vy: rnd(5, 30), sway: 20, life: rnd(0.7, 1.1) * P, delay: at })));
      return;
    case 'earth':
      head('chunk', 9, '#6d5a44', { vr: 9, pts: rock() });
      trail((x, y, at, i) => { if (i % 2 === 0) E.add(mk('smoke', x, y, { size: rnd(5, 9) * u, grow: 0.8, color: '#7a6a58', life: 0.8 * P, delay: at, alpha: 0.35 })); });
      return;
    case 'water':
      head('glow', 12, '#6fcff5', { alpha: 0.9 }); head('glow', 5, '#e8fbff');
      trail((x, y, at) => E.add(mk('drop', x, y, { size: rnd(1, 2) * u, color: pick(['#bff0ff', '#6fcff5']), vx: rnd(-20, 20), vy: rnd(-30, 0), ay: 380, life: rnd(0.4, 0.7) * P, delay: at })));
      return;
    case 'wind':
      head('glow', 7, '#eaf4ff', { alpha: 0.7 });
      trail((x, y, at) => E.add(mk('streak', x, y, { vx: vx * 0.6 + rnd(-40, 40), vy: vy * 0.6 + rnd(-40, 40), drag: 3, size: 1.2, color: '#eaf4ff', life: 0.45 * P, delay: at, alpha: 0.7 })));
      return;
    case 'death':
      head('glow', 13, '#6a3a8a', { alpha: 0.9 }); head('glow', 5, '#d8b8ff');
      trail((x, y, at, i) => { if (i % 2 === 0) E.add(mk('smoke', x, y, { size: rnd(6, 10) * u, grow: 1, color: '#1a1020', life: 1 * P, delay: at, alpha: 0.5 })); });
      return;
    default:
      head('glow', 11, col[1], { alpha: 0.95 }); head('glow', 5, '#ffffff');
      trail((x, y, at) => E.add(mk('glint', x, y, { size: rnd(1.2, 2.2) * u, color: pick([col[1], '#ffffff', col[0]]), vx: rnd(-10, 10), vy: rnd(-12, 4), rot: rnd(0, 6), life: rnd(0.6, 1) * P, delay: at })));
  }
}

function impact(E: Env, r: R, theme: SpellTheme, at: number) {
  const P = E.P; const col = SPELL_COLORS[theme]; const unit = r.w / 140;
  E.add(mk('flash', r.cx, r.cy, { size: r.w * 0.35, color: col[1], life: 0.5 * P, delay: at, alpha: 0.9, grow: 0.5 }));
  const d = at / P;
  switch (theme) {
    case 'fire': burst(E, r, 40, { colors: col, speed: [60, 170], size: [1.5, 3.5], life: [0.5, 1], delay: d, up: 20 }); burst(E, r, 6, { kind: 'smoke', colors: ['#2a1a1a'], speed: [10, 30], size: [12 * unit, 20 * unit], life: [1, 1.5], up: 25, delay: d + 0.1, alpha: 0.5 }); break;
    case 'lightning': burst(E, r, 18, { kind: 'streak', colors: col, speed: [150, 300], size: [0.8, 1.6], life: [0.25, 0.45], delay: d, drag: 3 }); shake(E.mat, 'shake-soft', 350 * P); break;
    case 'frost': burst(E, r, 22, { kind: 'streak', colors: col, speed: [100, 220], size: [1, 2], life: [0.4, 0.7], delay: d, drag: 4 }); burst(E, r, 20, { kind: 'flake', colors: col, speed: [10, 40], size: [1, 2.2], life: [1, 1.6], ay: 20, delay: d, sway: 20, from: 'area' }); break;
    case 'water': burst(E, r, 40, { kind: 'drop', colors: col, speed: [60, 170], angle: [-Math.PI * 0.95, -Math.PI * 0.05], size: [1.2, 2.5], life: [0.6, 1], ay: 420, drag: 0.4, delay: d }); E.add(mk('ring', r.cx, r.cy, { size: r.w * 0.25, grow: 1.5, h: 0.5, color: '#bff0ff', life: 0.8 * P, delay: at })); break;
    case 'earth': burst(E, r, 16, { kind: 'chunk', colors: ['#7a6a58', '#9a8a70', '#5a4a40'], speed: [70, 160], angle: [-Math.PI * 0.9, -Math.PI * 0.1], size: [2 * unit, 4.5 * unit], life: [0.7, 1.1], ay: 420, drag: 0.3, delay: d, vr: 6 }); burst(E, r, 8, { kind: 'smoke', colors: ['#8a7a68'], speed: [20, 50], size: [10 * unit, 18 * unit], life: [0.9, 1.4], delay: d, alpha: 0.4 }); shake(E.mat, 'shake', 450 * P); break;
    case 'wind': for (let i = 0; i < 24; i++) { const a = rnd(0, 6.28); const rr = r.w * rnd(0.1, 0.5); E.add(mk('streak', r.cx + Math.cos(a) * rr, r.cy + Math.sin(a) * rr * 0.6, { vx: -Math.sin(a) * 200 / P, vy: Math.cos(a) * 80 / P, drag: 1.5, size: rnd(0.8, 1.6), color: pick(col), life: rnd(0.4, 0.8) * P, delay: at + rnd(0, 0.2) * P })); } break;
    case 'death': burst(E, r, 10, { kind: 'smoke', colors: ['#1a0a28', '#2a1040'], speed: [10, 40], size: [12 * unit, 22 * unit], life: [1, 1.6], delay: d, alpha: 0.7 }); burst(E, r, 16, { colors: ['#b08aff', '#9affc0'], speed: [20, 60], size: [1.5, 3], life: [0.8, 1.4], delay: d, ay: 30 }); break;
    case 'heal': burst(E, r, 24, { colors: col, speed: [5, 20], size: [1.5, 3], life: [1, 1.6], up: 45, from: 'area', delay: d }); E.add(mk('ring', r.cx, r.cy, { size: r.w * 0.2, grow: 1.6, h: 0.5, color: '#c8ffb0', life: 0.9 * P, delay: at })); break;
    case 'teleport': E.add(mk('ring', r.cx, r.cy, { size: r.w * 0.6, grow: -0.9, h: 0.6, color: col[1], life: 0.6 * P, delay: at })); burst(E, r, 20, { colors: col, speed: [40, 120], size: [1.2, 2.4], life: [0.5, 0.9], delay: d }); break;
    default: E.add(mk('glyph', r.cx, r.cy, { size: r.w * 0.4, h: 0.6, color: col[1], life: 1 * P, delay: at, vr: 2 })); burst(E, r, 24, { colors: col, speed: [30, 100], size: [1.2, 2.6], life: [0.6, 1.1], delay: d });
  }
}

/** Draws one event; a spell returns when (seconds from now) it reaches its targets, so the blows it causes can wait for it. */
function spawn(e: FxEvent, E: Env): number | void {
  const P = E.P;
  switch (e.k) {
    case 'land': return landFx(E, e.c, e.theme);
    case 'ruin': {
      const r = E.cellR(e.c); if (!r) return; const unit = r.w / 140;
      burst(E, r, 26, { kind: 'chunk', from: 'area', colors: ['#5a4e44', '#3e3630', '#6e6050'], speed: [10, 60], size: [3 * unit, 7 * unit], life: [1, 1.6], ay: 360, drag: 0.3, vr: 5 });
      burst(E, r, 10, { kind: 'smoke', from: 'area', colors: ['#6a6058'], speed: [10, 30], size: [12 * unit, 22 * unit], life: [1, 1.6], up: 10, alpha: 0.5 });
      shake(E.mat, 'shake', 500 * P); return;
    }
    case 'summon': {
      // effects are sized to the square, not the small token, so a creature arriving reads from across the realm
      const u = E.unitR(e.unit, e.c), c = E.cellR(e.c); if (!u) return; const w = Math.max(u.w, (c?.w ?? 0) * 0.5), h = Math.max(u.h, (c?.h ?? 0) * 0.6);
      return beingFx(E, { x: u.cx - w / 2, y: u.cy - h / 2, w, h, cx: u.cx, cy: u.cy }, e.theme, ELEMENT_COLORS[e.el[0]], e.weight === 'heavy', e.avatar);
    }
    case 'move': {
      const a = E.cellR(e.from), b = E.unitR(e.unit, e.to); if (!a || !b) return;
      const col = e.p === 0 ? cssVar(E.mat, '--p0') : cssVar(E.mat, '--p1');
      if (e.how === 'teleport') {
        E.add(mk('ring', a.cx, a.cy, { size: a.w * 0.4, grow: -0.9, h: 0.6, color: '#d0b8ff', life: 0.45 * P }));
        E.add(mk('ring', b.cx, b.cy, { size: b.w * 0.1, grow: 4, h: 0.6, color: '#d0b8ff', life: 0.6 * P, delay: 0.3 * P }));
        burst(E, b, 16, { colors: ['#ffffff', '#d0b8ff'], speed: [30, 90], size: [1.2, 2.4], life: [0.5, 0.8], delay: 0.3 });
        return;
      }
      // the card itself glides there from where it stood, lifted a little on the way
      const el = E.mat.querySelector<HTMLElement>(`[data-unit="${CSS.escape(e.unit)}"]`);
      if (el && el.animate) {
        // the offset is in the board's own pixels: undo any scale the board is drawn at (in a tilted view the
        // rectangles are already measured on the board's plane, so its width on screen is not used there)
        const k = E.mat.closest('.view-perspective') ? 1 : E.mat.offsetWidth / (E.mat.getBoundingClientRect().width || E.mat.offsetWidth);
        const ox = (a.cx - b.cx) * k, oy = (a.cy - b.cy) * k;
        el.animate([
          { transform: `translate(${ox}px, ${oy}px)`, zIndex: 30 },
          { transform: `translate(${ox * 0.5}px, ${oy * 0.5 - 12}px) scale(1.12)`, zIndex: 30, offset: 0.5 },
          { transform: 'translate(0, 0)', zIndex: 30 },
        ], { duration: 600 * P, easing: 'cubic-bezier(.45,0,.25,1)', composite: 'add' });
      }
      // glitter left behind like breadcrumbs: dropped as the card travels, so it fades from where it set out to where it arrived
      const dx = b.cx - a.cx, dy = b.cy - a.cy, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
      const n = Math.max(14, Math.min(48, Math.round(len / 6))), travel = 0.6 * P; // the card's own glide takes 0.6s (Table.tsx, UnitToken)
      for (let i = 0; i <= n; i++) {
        const f = i / n, off = (Math.random() - 0.5) * Math.min(16, b.w * 0.16), x = a.cx + dx * f + nx * off, y = a.cy + dy * f + ny * off;
        const c = Math.random() < 0.35 ? '#ffe7a8' : Math.random() < 0.5 ? '#ffffff' : col;
        E.add(mk('glint', x, y, { size: 1.6 + Math.random() * 1.8, color: c, life: (1.9 + Math.random() * 0.4) * P, delay: f * travel, vy: -4 - Math.random() * 6, vx: (Math.random() - 0.5) * 4, rot: Math.random() * 6, alpha: 0.95 }));
        if (i % 2 === 0) E.add(mk('glow', x, y, { size: 3, color: col, life: 1.6 * P, delay: f * travel, alpha: 0.4 }));
      }
      const unit = b.w / 70;
      if (e.how === 'fly') burst(E, b, 12, { kind: 'streak', colors: ['#ffffff', '#d4e6ff'], speed: [100, 180], angle: [0, Math.PI * 2], size: [0.8, 1.4], life: [0.3, 0.5], delay: 0.35, drag: 3, alpha: 0.7 });
      else if (e.how === 'swim') burst(E, b, 16, { kind: 'drop', colors: ['#bff0ff', '#6fcff5'], speed: [40, 100], angle: [-Math.PI * 0.95, -Math.PI * 0.05], size: [1, 2], life: [0.5, 0.8], ay: 400, delay: 0.35 });
      else burst(E, b, e.weight === 'heavy' ? 10 : 5, { kind: 'smoke', from: 'bottom', colors: [e.how === 'burrow' ? '#5a4a38' : '#8a7a68'], speed: [15, 45], angle: [Math.PI, Math.PI * 2], size: [5 * unit, 10 * unit], life: [0.6, 1], delay: 0.35, alpha: 0.4 });
      if (e.weight === 'heavy' && e.how === 'walk') shake(E.mat, 'shake-soft', 350 * P);
      return;
    }
    case 'hit': {
      const r = E.unitR(e.unit, e.c); if (!r) return; const n = Math.min(40, 10 + e.n * 5);
      E.add(mk('flash', r.cx, r.cy, { size: r.w * 0.5, color: e.avatar ? '#ff6a5a' : '#fff0d0', life: 0.35 * P, alpha: 1 }));
      burst(E, r, n, { kind: 'streak', colors: e.avatar ? ['#ffb0a0', '#ff5040'] : ['#fff8e0', '#ffd890', '#ffa060'], speed: [120, 260], size: [0.8, 1.6], life: [0.25, 0.45], drag: 4 });
      if (e.avatar || e.n >= 3) shake(E.mat, e.avatar ? 'shake' : 'shake-soft', 450 * P);
      const el = E.mat.querySelector<HTMLElement>(`[data-unit="${CSS.escape(e.unit)}"]`); if (el) shake(el, 'struck', 500 * P);
      return;
    }
    case 'clash': {
      // the attacker lunges at its target and springs back; sparks fly where they meet
      const el = E.mat.querySelector<HTMLElement>(`[data-unit="${CSS.escape(e.unit)}"]`); const a = E.unitR(e.unit, e.c); if (!el || !a) return;
      const b = (e.target && E.unitR(e.target, e.c)) || E.cellR(e.c); if (!b) return;
      let dx = b.cx - a.cx, dy = b.cy - a.cy; const len = Math.hypot(dx, dy);
      if (len < 4) { dx = 0; dy = a.h * 0.25; } else { const k = Math.min(len * 0.6, a.w * 0.8) / len; dx *= k; dy *= k; }
      el.style.setProperty('--lx', `${dx}px`); el.style.setProperty('--ly', `${dy}px`); shake(el, 'lunge', 520 * P);
      const mx = a.cx + dx, my = a.cy + dy;
      E.add(mk('flash', mx, my, { size: a.w * 0.5, color: '#fff4d0', life: 0.3 * P, delay: 0.18 * P }));
      for (let i = 0; i < 14; i++) { const an = rnd(0, 6.28), v = rnd(140, 260) / P; E.add(mk('streak', mx, my, { vx: Math.cos(an) * v, vy: Math.sin(an) * v, drag: 4, size: rnd(0.8, 1.5), color: pick(['#fff8e0', '#ffd890', '#ffffff']), life: rnd(0.25, 0.4) * P, delay: 0.18 * P })); }
      if (!e.target) { const cell = E.mat.querySelector<HTMLElement>(`[data-cell="${e.c}"]`); if (cell) setTimeout(() => shake(cell, 'struck-site', 450 * P), 180 * P); }
      return;
    }
    case 'death': {
      const r = E.cellR(e.c); if (!r) return; const unit = r.w / 140;
      burst(E, r, 8, { kind: 'smoke', colors: e.theme === 'undead' ? ['#5a6a58'] : ['#3a3448', '#4a4458'], speed: [10, 30], size: [10 * unit, 18 * unit], life: [1, 1.5], up: 25, alpha: 0.55 });
      burst(E, r, 14, { colors: e.theme === 'demon' ? ['#ff6a3a'] : ELEMENT_COLORS[e.el[0]], speed: [5, 20], size: [1.4, 2.6], life: [1, 1.6], up: 50, ay: -20, sway: 15 });
      if (e.theme === 'undead' || e.theme === 'construct') burst(E, r, 10, { kind: 'chunk', colors: e.theme === 'undead' ? ['#e8e0c8'] : ['#a8a8b8', '#8a7a60'], speed: [30, 80], angle: [-Math.PI * 0.9, -Math.PI * 0.1], size: [1.5 * unit, 3 * unit], life: [0.7, 1], ay: 360, vr: 8 });
      return;
    }
    case 'spell': {
      const from = e.from !== null ? E.cellR(e.from) : null; const col = SPELL_COLORS[e.theme];
      if (from) E.add(mk('glyph', from.cx, from.cy, { size: from.w * 0.4, h: 0.55, color: col[1], life: 0.9 * P, vr: 2.4 }));
      // a projectile flies to the nearest square it struck that lies straight out from the caster (its blast covers the others)
      const inLine = (c: number) => { if (e.from === null) return false; const [x1, y1] = xy(e.from), [x2, y2] = xy(c); return x1 === x2 || y1 === y2; };
      const dist = (c: number) => { if (e.from === null) return 0; const [x1, y1] = xy(e.from), [x2, y2] = xy(c); return Math.abs(x1 - x2) + Math.abs(y1 - y2); };
      const firstHit = [...e.to].filter((c) => c !== e.from).sort((p, q) => (+!inLine(p) - +!inLine(q)) || (e.pierce ? dist(q) - dist(p) : dist(p) - dist(q)))[0];
      const reach = firstHit !== undefined && from ? Math.hypot((E.cellR(firstHit)?.cx ?? from.cx) - from.cx, (E.cellR(firstHit)?.cy ?? from.cy) - from.cy) : 0;
      let arrive = 0;
      for (const c of e.to) {
        const to = E.cellR(c); if (!to) continue; const flight = e.projectile ? Math.max(0.45, Math.min(1.1, 0.3 + reach / 500)) * P : 0.48 * P;
        if (e.projectile && from && (from.cx !== to.cx || from.cy !== to.cy)) {
          // the missile flies once, to what it hits; the other squares are its blast
          if (c === firstHit) for (let k = 0; k < e.shots; k++) projectile(E, from, to, e.theme, flight, k * 0.2 * P, e.name);
          arrive = Math.max(arrive, flight + (e.shots - 1) * 0.2 * P);
        } else if (e.theme === 'lightning') {
          // the bolt comes down out of the dark above the target
          const pts: [number, number][] = []; const x0 = to.cx + rnd(-30, 30), y0 = Math.max(0, to.y - to.h * 1.4); const n = 9;
          for (let i = 0; i <= n; i++) { const t = i / n; pts.push([x0 + (to.cx - x0) * t + (i && i < n ? rnd(-14, 14) : 0), y0 + (to.cy - y0) * t]); }
          E.add(mk('bolt', 0, 0, { pts, color: col[1], life: 0.5 * P, delay: flight - 0.05 * P })); arrive = Math.max(arrive, flight - 0.05 * P);
        } else if (from && (from.cx !== to.cx || from.cy !== to.cy)) {
          // a bolt of the spell's colour flies from its caster to where it lands
          const steps = 16; for (let i = 0; i < steps; i++) { const t = i / (steps - 1); const arc = Math.sin(t * Math.PI) * -Math.min(80, Math.hypot(to.cx - from.cx, to.cy - from.cy) * 0.25);
            E.add(mk('glow', from.cx + (to.cx - from.cx) * t, from.cy + (to.cy - from.cy) * t + arc, { size: 4 + t * 2, color: col[1], life: 0.28 * P, delay: 0.15 * P + t * (flight - 0.15 * P), alpha: 0.95 })); }
          arrive = Math.max(arrive, flight);
        }
        impact(E, to, e.theme, flight);
      }
      return arrive;
    }
    case 'conjure': {
      const c = e.c; const r = E.cellR(c); if (!r) return; const col = ELEMENT_COLORS[e.el[0]];
      if (e.kind === 'aura') {
        const r2 = E.cellR(c + COLS + 1) ?? r; const cx = (r.cx + r2.cx) / 2, cy = (r.cy + r2.cy) / 2;
        for (let i = 0; i < 3; i++) E.add(mk('ring', cx, cy, { size: r.w * 0.2, grow: 4.5, h: 0.62, color: col[1], life: 1.1 * P, delay: i * 0.22 * P, alpha: 0.8 }));
        E.add(mk('glyph', cx, cy, { size: r.w * 0.9, h: 0.6, color: col[0], life: 1.5 * P, vr: 0.8, alpha: 0.7 }));
      } else {
        E.add(mk('flash', r.cx, r.cy, { size: 10, color: '#fff8e0', life: 0.6 * P }));
        for (const a of [0, Math.PI / 2]) for (const sg of [1, -1]) E.add(mk('streak', r.cx, r.cy, { vx: Math.cos(a) * 160 * sg / P, vy: Math.sin(a) * 160 * sg / P, drag: 6, size: 1.4, color: '#fff8e0', life: 0.5 * P }));
        burst(E, r, 12, { colors: ['#fff8e0', '#ffd890'], speed: [10, 40], size: [1.2, 2.2], life: [0.6, 1.1], up: 10 });
      }
      return;
    }
    case 'turn': {
      const w = E.mat.clientWidth, h = E.mat.clientHeight; const canvas = E.mat.querySelector('.realm-fx') as HTMLElement | null; const off = canvas ? (canvas.clientHeight - h) / 2 : 0;
      const nearIsActive = E.near === e.p; const col = e.p === 0 ? cssVar(E.mat, '--p0') : cssVar(E.mat, '--p1');
      const ox = canvas ? (canvas.clientWidth - w) / 2 : 0;
      E.add(mk('sweep', ox, nearIsActive ? off + h : off, { y2: nearIsActive ? off : off + h, w, color: col, life: 1.4 * P, alpha: 0.18 }));
      // the realm answers its sorcerer: a mote of mana rises from each of their sites and drifts to their Avatar
      const av = E.s.units[E.s.players[e.p]?.avatar ?? '']; const to = av ? E.unitR(av.id, av.c) : null; if (!to) return;
      const mine = Object.entries(E.s.sites).filter(([, x]) => x?.owner === e.p && x.inst).map(([c]) => +c);
      mine.forEach((c, i) => {
        const r = E.cellR(c); if (!r) return; const el = elementsOf(cardOf(E.s, E.s.sites[c]!.inst!)); const color = ELEMENT_COLORS[el[0] ?? 'none'][0];
        const fly = (0.75 + Math.min(0.5, Math.hypot(to.cx - r.cx, to.cy - r.cy) / 900)) * P, wait = (0.35 + i * 0.07) * P;
        const x0 = r.cx + rnd(-r.w * 0.15, r.w * 0.15), y0 = r.cy + rnd(-r.h * 0.1, r.h * 0.1);
        E.add(mk('glow', x0, y0, { color, size: 4, life: wait + 0.25 * P, alpha: 0.9, grow: 0.8 })); // it gathers on the land
        E.add(mk('glow', x0, y0, { color, size: 5, delay: wait, life: fly, keep: true, alpha: 1, vx: (to.cx - x0) / fly, vy: (to.cy - y0) / fly }));
        for (let k = 1; k <= 5; k++) { const f = k / 6; E.add(mk('glint', x0 + (to.cx - x0) * f, y0 + (to.cy - y0) * f, { color, size: 3.2, delay: wait + fly * f, life: 0.9 * P, alpha: 0.9 })); }
        E.add(mk('glow', to.cx, to.cy, { color, size: 9, delay: wait + fly, life: 0.5 * P, alpha: 0.7, grow: 1.5 })); // and is taken in
      });
      return;
    }
    case 'over': {
      const w = E.mat.clientWidth, h = E.mat.clientHeight; const canvas = E.mat.querySelector('.realm-fx') as HTMLElement | null;
      const cx = (canvas?.clientWidth ?? w) / 2, cy = (canvas?.clientHeight ?? h) / 2;
      E.add(mk('rays', cx, cy, { size: Math.max(w, h) * 0.7, color: '#ffe8a0', life: 3 * P, vr: 0.25, alpha: 0.5 }));
      burst(E, { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy }, 80, { colors: ['#fff4d8', '#ffd890', '#d8c8ff'], speed: [5, 30], size: [1.5, 3], life: [1.5, 2.6], up: 30, from: 'area' });
      return;
    }
    default: return;
  }
}

/** The controller in hand feels the big moments: a blow to your Avatar, a land rising, a creature falling, the end. */
function padRumble(e: FxEvent, viewer: PlayerId) {
  switch (e.k) {
    case 'hit': if (e.avatar) rumble(e.n >= 4 ? 0.9 : 0.6, 0.4, 180 + e.n * 30); return;
    case 'land': rumble(0.25, 0.15, 160); return;
    case 'death': rumble(0.45, 0.3, 160); return;
    case 'life': if (e.door && e.p === viewer) rumble(1, 0.6, 600); return;
    case 'over': rumble(0.6, 0.8, 500); return;
  }
}
