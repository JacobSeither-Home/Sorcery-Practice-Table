import type { FxEvent, MoveKind, Weight } from './events';
import type { BeingTheme, El, LandTheme, SpellTheme } from './themes';

/**
 * The realm's sounds, all made in the browser with Web Audio: no sound files are shipped or fetched.
 * Each event gets a short recipe built from a few voices (tones, filtered noise, a shared reverb),
 * panned to where it happens on the board. The browser only lets audio start after a click or key press,
 * so the context is created on the first one.
 */
type Opt = { at?: number; dur?: number; gain?: number; attack?: number; pan?: number; wet?: number };

class Synth {
  ctx: AudioContext | null = null;
  private out!: GainNode; private dry!: GainNode; private wet!: GainNode; private amb!: GainNode;
  private noiseBuf!: AudioBuffer; private ambOn = false; private ambNodes: AudioNode[] = [];
  volume = 0.6; ambient = true;

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC(); this.ctx = ctx;
    this.out = ctx.createGain(); this.out.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
    this.out.connect(comp).connect(ctx.destination);
    this.dry = ctx.createGain(); this.dry.connect(this.out);
    const verb = ctx.createConvolver(); verb.buffer = this.impulse(2.6); this.wet = ctx.createGain(); this.wet.gain.value = 0.9;
    this.wet.connect(verb).connect(this.out);
    this.amb = ctx.createGain(); this.amb.gain.value = 0; this.amb.connect(this.out);
    const n = ctx.sampleRate * 2; this.noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
    const ch = this.noiseBuf.getChannelData(0); for (let i = 0; i < n; i++) ch[i] = Math.random() * 2 - 1;
    this.setAmbient(this.ambient);
  }
  setVolume(v: number) { this.volume = v; if (this.ctx) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); if (v === 0) this.setAmbient(false); else this.setAmbient(this.ambient); }

  private impulse(sec: number) {
    const ctx = this.ctx!; const n = Math.round(ctx.sampleRate * sec); const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3.2; }
    return b;
  }
  private bus(pan = 0, wet = 0.25): AudioNode {
    const ctx = this.ctx!; const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
    const d = ctx.createGain(); d.gain.value = 1; const w = ctx.createGain(); w.gain.value = wet;
    p.connect(d).connect(this.dry); p.connect(w).connect(this.wet); return p;
  }
  private env(g: GainNode, t: number, dur: number, peak: number, attack: number) {
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + 0.01, dur));
  }
  /** a pitched voice; `to` glides the pitch over its length */
  tone(f: number, o: Opt & { type?: OscillatorType; to?: number; vib?: number; vibRate?: number; lp?: number; detune?: number } = {}) {
    const ctx = this.ctx; if (!ctx) return; const t = ctx.currentTime + (o.at ?? 0); const dur = o.dur ?? 0.4;
    const osc = ctx.createOscillator(); osc.type = o.type ?? 'sine'; osc.frequency.setValueAtTime(f, t); if (o.detune) osc.detune.value = o.detune;
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t + dur);
    if (o.vib) { const l = ctx.createOscillator(); const lg = ctx.createGain(); l.frequency.value = o.vibRate ?? 6; lg.gain.value = o.vib; l.connect(lg).connect(osc.frequency); l.start(t); l.stop(t + dur + 0.05); }
    const g = ctx.createGain(); this.env(g, t, dur, o.gain ?? 0.2, o.attack ?? 0.01);
    let node: AudioNode = osc; if (o.lp) { const f2 = ctx.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = o.lp; node.connect(f2); node = f2; }
    node.connect(g).connect(this.bus(o.pan, o.wet)); osc.start(t); osc.stop(t + dur + 0.05);
  }
  /** filtered noise; `to` sweeps the filter; `am` pulses it (rattles, rustles, wings) */
  noise(o: Opt & { type?: BiquadFilterType; f?: number; to?: number; q?: number; am?: number }) {
    const ctx = this.ctx; if (!ctx) return; const t = ctx.currentTime + (o.at ?? 0); const dur = o.dur ?? 0.3;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const fl = ctx.createBiquadFilter(); fl.type = o.type ?? 'bandpass'; fl.frequency.setValueAtTime(o.f ?? 1000, t); fl.Q.value = o.q ?? 1;
    if (o.to) fl.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t + dur);
    const g = ctx.createGain(); this.env(g, t, dur, o.gain ?? 0.2, o.attack ?? 0.01);
    let last: AudioNode = g;
    if (o.am) { const a = ctx.createGain(); a.gain.value = 0.5; const l = ctx.createOscillator(); l.frequency.value = o.am; const lg = ctx.createGain(); lg.gain.value = 0.5; l.connect(lg).connect(a.gain); l.start(t); l.stop(t + dur + 0.05); g.connect(a); last = a; }
    src.connect(fl).connect(g); last.connect(this.bus(o.pan, o.wet)); src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.05);
  }
  /** a struck bell or chime: a few inharmonic partials that ring out */
  bell(f: number, o: Opt & { bright?: number } = {}) {
    const parts = [[1, 1], [2.76, 0.45 * (o.bright ?? 1)], [5.4, 0.2 * (o.bright ?? 1)], [8.93, 0.08 * (o.bright ?? 1)]];
    for (const [m, a] of parts) if (f * m < 16000) this.tone(f * m, { ...o, gain: (o.gain ?? 0.12) * a, dur: (o.dur ?? 1.6) / Math.sqrt(m), attack: 0.003, wet: o.wet ?? 0.5 });
  }
  thud(f = 70, o: Opt = {}) { this.tone(f * 1.6, { ...o, to: f * 0.5, dur: o.dur ?? 0.35, gain: o.gain ?? 0.45, attack: 0.003, wet: o.wet ?? 0.15 }); this.noise({ ...o, type: 'lowpass', f: 600, to: 120, dur: (o.dur ?? 0.35) * 0.6, gain: (o.gain ?? 0.45) * 0.5, wet: 0.1 }); }
  crackle(o: Opt & { n?: number; f?: number } = {}) { const n = o.n ?? 14; for (let i = 0; i < n; i++) this.noise({ ...o, at: (o.at ?? 0) + Math.random() * (o.dur ?? 0.8), dur: 0.02 + Math.random() * 0.03, type: 'bandpass', f: (o.f ?? 3000) * (0.6 + Math.random()), q: 4, gain: (o.gain ?? 0.15) * (0.4 + Math.random()), wet: 0.2 }); }
  bubbles(o: Opt & { n?: number } = {}) { const n = o.n ?? 6; for (let i = 0; i < n; i++) { const f = 300 + Math.random() * 500; this.tone(f, { ...o, at: (o.at ?? 0) + Math.random() * (o.dur ?? 0.6), dur: 0.07 + Math.random() * 0.06, to: f * 2.2, gain: (o.gain ?? 0.12) * (0.5 + Math.random() * 0.5), wet: 0.3 }); } }
  arp(base: number, steps: number[], o: Opt & { gap?: number; type?: OscillatorType } = {}) { steps.forEach((st, i) => this.tone(base * 2 ** (st / 12), { ...o, at: (o.at ?? 0) + i * (o.gap ?? 0.07), dur: o.dur ?? 0.5, gain: o.gain ?? 0.09, wet: o.wet ?? 0.55 })); }

  // ---- the realm's ambience: a slow, quiet void wind under everything ----
  setAmbient(on: boolean) {
    this.ambient = on; const ctx = this.ctx; if (!ctx) return; const want = on && this.volume > 0;
    if (want === this.ambOn) return; this.ambOn = want;
    if (want) {
      const t = ctx.currentTime; this.amb.gain.cancelScheduledValues(t); this.amb.gain.setTargetAtTime(0.5, t, 2.5);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260; lp.connect(this.amb);
      for (const [f, gv] of [[55, 0.05], [55.35, 0.05], [82.6, 0.025], [110.3, 0.012]] as const) { const o = ctx.createOscillator(); o.frequency.value = f; const g = ctx.createGain(); g.gain.value = gv; o.connect(g).connect(lp); o.start(); this.ambNodes.push(o); }
      const src = ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true; const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 400; bp.Q.value = 0.7;
      const wg = ctx.createGain(); wg.gain.value = 0.02; const l = ctx.createOscillator(); l.frequency.value = 0.07; const lg = ctx.createGain(); lg.gain.value = 250; l.connect(lg).connect(bp.frequency);
      const l2 = ctx.createOscillator(); l2.frequency.value = 0.11; const lg2 = ctx.createGain(); lg2.gain.value = 0.012; l2.connect(lg2).connect(wg.gain);
      src.connect(bp).connect(wg).connect(this.amb); src.start(); l.start(); l2.start(); this.ambNodes.push(src, l, l2);
    } else {
      const t = ctx.currentTime; this.amb.gain.cancelScheduledValues(t); this.amb.gain.setTargetAtTime(0, t, 0.6);
      const nodes = this.ambNodes; this.ambNodes = []; setTimeout(() => nodes.forEach((n) => { try { (n as OscillatorNode).stop(); } catch { /* already stopped */ } }), 3000);
    }
  }
}

export const sfx = new Synth();

// pitch centres for each element: fire bright, water and air airy, earth low
const ROOT: Record<El, number> = { fire: 392, water: 330, earth: 196, air: 440, none: 294 };
const MAJ = [0, 4, 7, 12], PENT = [0, 2, 4, 7, 9, 12];

function land(theme: LandTheme, el: El, pan: number, P: number) {
  const s = sfx; const at = 0.32 * P;
  // every site: the void tears, then ground rises with a deep rumble
  s.tone(180, { to: 900, dur: 0.35 * P, gain: 0.05, type: 'triangle', pan, wet: 0.6 });
  s.noise({ type: 'lowpass', f: 220, to: 70, dur: 1.3 * P, gain: 0.35, attack: 0.15 * P, pan, at: 0.08 * P });
  s.tone(38, { to: 62, dur: 1.1 * P, gain: 0.35, attack: 0.2 * P, pan, at: 0.08 * P });
  s.thud(60, { at: 0.75 * P, gain: 0.35, pan });
  switch (theme) {
    case 'volcanic': s.noise({ type: 'lowpass', f: 500, to: 200, dur: 1.4 * P, gain: 0.25, attack: 0.2, pan, at }); s.crackle({ at, dur: 1.2 * P, n: 22, f: 2600, gain: 0.18, pan }); s.tone(70, { to: 45, type: 'sawtooth', lp: 220, dur: 1.2 * P, gain: 0.12, at, pan }); break;
    case 'sea': s.noise({ f: 300, to: 1400, dur: 0.7 * P, gain: 0.28, attack: 0.3 * P, pan, at, q: 0.6 }); s.noise({ f: 1400, to: 300, dur: 1.1 * P, gain: 0.2, attack: 0.05, pan, at: at + 0.6 * P, q: 0.6, wet: 0.5 }); s.bubbles({ at: at + 0.4 * P, n: 6, pan }); break;
    case 'river': s.bubbles({ at, dur: 1 * P, n: 12, gain: 0.1, pan }); s.noise({ type: 'highpass', f: 2500, dur: 1.2 * P, gain: 0.05, attack: 0.3, pan, at }); break;
    case 'frost': [2093, 2637, 3136, 3951, 2349].forEach((f, i) => s.bell(f, { at: at + i * 0.09 * P, gain: 0.05, dur: 1.8, pan: pan + (i - 2) * 0.1 })); s.noise({ type: 'highpass', f: 5000, dur: 0.9 * P, gain: 0.07, attack: 0.2, pan, at }); break;
    case 'desert': s.noise({ type: 'highpass', f: 2500, to: 5000, dur: 1.3 * P, gain: 0.12, attack: 0.4 * P, pan: pan - 0.3, at }); s.noise({ f: 900, to: 400, dur: 1 * P, gain: 0.08, attack: 0.3, pan: pan + 0.3, at: at + 0.3 * P, q: 0.5 }); break;
    case 'grove': s.noise({ f: 3200, dur: 1.1 * P, gain: 0.09, attack: 0.2, am: 13, pan, at, q: 0.8 }); [0, 0.18, 0.3].forEach((d, i) => s.tone(2600 + i * 300, { to: 3800 + i * 200, at: at + 0.5 * P + d, dur: 0.09, gain: 0.05, pan: pan + 0.2, wet: 0.5 })); break;
    case 'stone': for (let i = 0; i < 3; i++) s.thud(55 + i * 12, { at: at + i * 0.18 * P, gain: 0.3, pan }); s.noise({ f: 260, dur: 1 * P, gain: 0.14, am: 22, pan, at, q: 1.5 }); break;
    case 'sky': s.noise({ f: 400, to: 2600, dur: 1.2 * P, gain: 0.15, attack: 0.5 * P, pan, at, q: 0.8, wet: 0.5 }); s.arp(ROOT.air, [0, 7, 12], { at: at + 0.4 * P, gap: 0.12 * P, gain: 0.05, dur: 1.2, pan }); break;
    case 'haunted': s.tone(55, { type: 'sawtooth', lp: 300, dur: 1.8 * P, gain: 0.1, attack: 0.4, at, pan }); s.tone(58.3, { type: 'sawtooth', lp: 300, dur: 1.8 * P, gain: 0.1, attack: 0.4, at, pan }); s.noise({ f: 1100, to: 1800, q: 6, dur: 1.4 * P, gain: 0.08, attack: 0.5, at: at + 0.2, pan, wet: 0.7 }); break;
    case 'holy': for (const f of [220, 277.2, 329.6, 440]) s.tone(f, { type: 'sawtooth', lp: 1100, dur: 1.8 * P, gain: 0.035, attack: 0.5 * P, at, pan, wet: 0.7, vib: 2, vibRate: 5 }); s.bell(880, { at: at + 0.3 * P, gain: 0.06, pan }); break;
    case 'settlement': s.bell(523, { at: at + 0.2 * P, gain: 0.1, pan }); s.bell(659, { at: at + 0.55 * P, gain: 0.07, pan }); for (let i = 0; i < 3; i++) s.noise({ type: 'bandpass', f: 1800, q: 3, at: at + 0.1 + i * 0.14 * P, dur: 0.04, gain: 0.12, pan }); break;
    default: s.arp(ROOT[el], MAJ, { at, gap: 0.1 * P, gain: 0.06, dur: 1, pan });
  }
}

function being(theme: BeingTheme, el: El, weight: Weight, pan: number, P: number) {
  const s = sfx; const at = 0.18 * P;
  s.arp(ROOT[el], [0, 7, 12, 16], { gap: 0.05 * P, gain: 0.05, dur: 0.7, pan }); // the summoning shimmer
  switch (theme) {
    case 'dragon': s.tone(120, { to: 65, type: 'sawtooth', lp: 900, dur: 1.3 * P, gain: 0.22, attack: 0.12, vib: 6, vibRate: 9, at, pan }); s.noise({ f: 700, to: 300, q: 1.2, dur: 1.2 * P, gain: 0.22, attack: 0.12, at, pan }); for (let i = 0; i < 2; i++) s.noise({ f: 500, q: 0.8, at: at + 1.1 * P + i * 0.3 * P, dur: 0.22, gain: 0.18, attack: 0.05, pan }); break;
    case 'undead': s.crackle({ at, dur: 0.7 * P, n: 16, f: 4200, gain: 0.18, pan }); s.tone(180, { to: 140, type: 'triangle', lp: 700, vib: 8, vibRate: 5, dur: 1.2 * P, gain: 0.07, attack: 0.3, at: at + 0.2, pan, wet: 0.6 }); break;
    case 'spirit': s.tone(900, { to: 640, vib: 30, vibRate: 7, dur: 1.2 * P, gain: 0.06, attack: 0.25, at, pan, wet: 0.8 }); s.noise({ f: 1500, to: 900, q: 5, dur: 1 * P, gain: 0.06, attack: 0.3, at, pan, wet: 0.8 }); break;
    case 'demon': s.tone(65, { type: 'sawtooth', lp: 500, vib: 4, vibRate: 13, dur: 1 * P, gain: 0.2, attack: 0.1, at, pan }); s.tone(68, { type: 'sawtooth', lp: 500, dur: 1 * P, gain: 0.18, attack: 0.1, at, pan }); s.noise({ type: 'lowpass', f: 300, to: 1600, dur: 0.6 * P, gain: 0.2, attack: 0.5 * P, at: at - 0.1, pan }); break;
    case 'beast': s.tone(weight === 'light' ? 420 : 130, { to: weight === 'light' ? 300 : 100, type: 'sawtooth', lp: weight === 'light' ? 2200 : 800, vib: 18, vibRate: 24, dur: 0.6 * P, gain: 0.15, attack: 0.06, at, pan }); break;
    case 'faerie': s.arp(1568, [0, 4, 7, 12, 16, 19, 24, 19], { at, gap: 0.04 * P, gain: 0.04, dur: 0.4, pan }); break;
    case 'giant': s.thud(40, { at, gain: 0.55, dur: 0.7, pan }); s.thud(45, { at: at + 0.45 * P, gain: 0.45, dur: 0.6, pan }); s.tone(90, { to: 70, type: 'sawtooth', lp: 400, dur: 0.8 * P, gain: 0.1, attack: 0.1, at: at + 0.2, pan }); break;
    case 'aquatic': s.noise({ f: 700, to: 2000, q: 0.8, dur: 0.35, gain: 0.18, at, pan }); s.bubbles({ at: at + 0.15, n: 8, pan }); break;
    case 'construct': for (const [f, d] of [[320, 0], [870, 0], [1452, 0], [240, 0.22]] as const) s.tone(f, { at: at + d * P, dur: 0.5, gain: 0.07, attack: 0.002, pan, wet: 0.3 }); s.crackle({ at: at + 0.3, dur: 0.3, n: 8, f: 5000, gain: 0.12, pan }); break;
    case 'holy': for (const f of [440, 554.4, 659.3]) s.tone(f, { type: 'sawtooth', lp: 1400, dur: 1.1 * P, gain: 0.03, attack: 0.3, at, pan, wet: 0.7 }); break;
    case 'mortal': s.noise({ type: 'highpass', f: 5000, to: 8000, dur: 0.25, gain: 0.08, at, pan }); s.tone(330, { type: 'sawtooth', lp: 1200, dur: 0.35 * P, gain: 0.05, attack: 0.04, at: at + 0.1, pan }); s.tone(440, { type: 'sawtooth', lp: 1300, dur: 0.5 * P, gain: 0.05, attack: 0.04, at: at + 0.3 * P, pan }); break;
    default: s.tone(95, { to: 80, type: 'sawtooth', lp: 650, vib: 10, vibRate: 16, dur: 0.7 * P, gain: 0.14, attack: 0.08, at, pan }); s.noise({ f: 600, to: 1200, dur: 0.5, gain: 0.08, at, pan });
  }
  if (weight === 'heavy' && theme !== 'giant') s.thud(45, { at: 0.1 * P, gain: 0.4, pan });
}

function steps(how: MoveKind, weight: Weight, pan: number, P: number, to: number) {
  const s = sfx; const n = 3; const gap = (weight === 'heavy' ? 0.26 : weight === 'light' ? 0.1 : 0.17) * P;
  const pp = (i: number) => pan + (to - pan) * (i / n); // the sound travels with the unit
  switch (how) {
    case 'fly': for (let i = 0; i < 3; i++) s.noise({ f: weight === 'light' ? 1400 : 450, q: 0.9, at: i * 0.17 * P, dur: 0.16, attack: 0.06, gain: weight === 'heavy' ? 0.3 : 0.16, pan: pp(i) }); break;
    case 'burrow': s.noise({ f: 180, q: 1.2, am: 18, dur: 0.7 * P, gain: 0.22, attack: 0.1, pan: pp(1) }); s.thud(50, { at: 0.55 * P, gain: 0.2, pan: to }); break;
    case 'swim': for (let i = 0; i < 2; i++) s.noise({ f: 900, to: 400, q: 0.7, at: i * 0.25 * P, dur: 0.25, gain: 0.14, pan: pp(i) }); s.bubbles({ at: 0.2, n: 4, pan: to }); break;
    case 'teleport': s.tone(300, { to: 2200, dur: 0.25, gain: 0.07, type: 'triangle', pan, wet: 0.6 }); s.tone(2200, { to: 400, dur: 0.3, gain: 0.06, type: 'triangle', at: 0.3 * P, pan: to, wet: 0.6 }); break;
    default: for (let i = 0; i < n; i++) {
      if (weight === 'heavy') s.thud(48, { at: i * gap, gain: 0.32, pan: pp(i) });
      else s.noise({ type: 'lowpass', f: weight === 'light' ? 2400 : 900, at: i * gap, dur: weight === 'light' ? 0.04 : 0.07, gain: weight === 'light' ? 0.1 : 0.2, pan: pp(i), wet: 0.08 });
    }
  }
}

function spell(theme: SpellTheme, el: El, pan: number, to: number, P: number) {
  const s = sfx; const at = 0.48 * P; // the bolt's flight time in RealmFx
  s.tone(ROOT[el] / 2, { dur: 0.5 * P, gain: 0.07, attack: 0.15 * P, pan, wet: 0.6 }); s.tone(ROOT[el] * 0.75, { dur: 0.5 * P, gain: 0.05, attack: 0.15 * P, pan, wet: 0.6 });
  switch (theme) {
    case 'lightning': s.noise({ type: 'highpass', f: 1200, dur: 0.12, gain: 0.45, attack: 0.002, at, pan: to }); s.tone(60, { type: 'sawtooth', dur: 0.35, gain: 0.12, at, pan: to, vib: 40, vibRate: 50 }); s.noise({ type: 'lowpass', f: 300, to: 60, dur: 1.6, gain: 0.3, attack: 0.05, at: at + 0.1, pan: to, wet: 0.6 }); break;
    case 'fire': s.noise({ f: 300, to: 1400, q: 0.7, dur: 0.45 * P, gain: 0.2, attack: 0.3 * P, pan }); s.noise({ type: 'lowpass', f: 1200, to: 200, dur: 0.8, gain: 0.35, attack: 0.01, at, pan: to }); s.crackle({ at, dur: 0.9, n: 16, gain: 0.16, pan: to }); break;
    case 'frost': s.noise({ type: 'highpass', f: 4000, dur: 0.45 * P, gain: 0.07, attack: 0.3 * P, pan }); [3136, 3729, 4699, 2794].forEach((f, i) => s.bell(f, { at: at + i * 0.03, gain: 0.04, dur: 1.2, pan: to })); s.crackle({ at, dur: 0.25, n: 10, f: 6000, gain: 0.2, pan: to }); break;
    case 'water': s.noise({ f: 1000, to: 300, q: 0.6, dur: 0.6, gain: 0.3, attack: 0.01, at, pan: to }); s.bubbles({ at: at + 0.1, n: 7, pan: to }); break;
    case 'earth': s.thud(42, { at, gain: 0.55, dur: 0.6, pan: to }); s.noise({ f: 200, am: 20, dur: 0.9, gain: 0.2, attack: 0.05, at, pan: to }); s.crackle({ at: at + 0.1, dur: 0.6, n: 10, f: 1200, gain: 0.16, pan: to }); break;
    case 'wind': s.noise({ f: 300, to: 2400, q: 0.9, dur: 0.9 * P, gain: 0.22, attack: 0.4 * P, pan, wet: 0.5 }); s.noise({ f: 2400, to: 500, q: 0.9, dur: 0.7, gain: 0.16, attack: 0.05, at, pan: to, wet: 0.5 }); break;
    case 'death': s.tone(55, { type: 'sawtooth', lp: 400, dur: 1.3, gain: 0.14, attack: 0.05, at, pan: to }); s.tone(58.3, { type: 'sawtooth', lp: 400, dur: 1.3, gain: 0.14, attack: 0.05, at, pan: to }); s.noise({ type: 'lowpass', f: 200, to: 2000, dur: 0.45 * P, gain: 0.18, attack: 0.4 * P, pan }); break;
    case 'heal': s.arp(ROOT[el] * 2, PENT, { at: at - 0.1, gap: 0.07 * P, gain: 0.06, dur: 1, pan: to }); break;
    case 'summon': s.arp(ROOT[el], [0, 7, 12, 19], { at, gap: 0.06 * P, gain: 0.07, dur: 0.9, pan: to }); break;
    case 'teleport': s.tone(250, { to: 2400, dur: 0.3, gain: 0.08, type: 'triangle', at: 0.1, pan }); s.tone(2400, { to: 300, dur: 0.35, gain: 0.07, type: 'triangle', at, pan: to }); break;
    default: s.arp(ROOT[el] * 2, [0, 5, 7, 12, 17, 19], { at: at - 0.2, gap: 0.045 * P, gain: 0.045, dur: 0.6, pan: to }); s.tone(110, { dur: 0.8, gain: 0.08, attack: 0.2, at: at - 0.2, pan: to, wet: 0.6 });
  }
}

/** Play the sound of one event. `pan(c)` gives a square's place left to right; `viewer` hears a win or a loss. */
export function playSound(e: FxEvent, pan: (c: number) => number, P: number, viewer: number) {
  const s = sfx; if (!s.ctx || s.volume === 0) return;
  switch (e.k) {
    case 'land': return land(e.theme, e.el[0], pan(e.c), P);
    case 'ruin': s.thud(50, { gain: 0.4, pan: pan(e.c) }); s.crackle({ dur: 0.8, n: 20, f: 900, gain: 0.2, pan: pan(e.c) }); s.noise({ type: 'lowpass', f: 600, to: 80, dur: 1.4, gain: 0.25, pan: pan(e.c) }); return;
    case 'summon': if (e.avatar) { s.arp(ROOT[e.el[0]], [0, 4, 7, 12, 16], { gap: 0.09 * P, gain: 0.07, dur: 1.4, pan: pan(e.c) }); return; } return being(e.theme, e.el[0], e.weight, pan(e.c), P);
    case 'move': return steps(e.how, e.weight, pan(e.from), P, pan(e.to));
    case 'hit': {
      const p = pan(e.c); const big = e.avatar || e.n >= 4;
      s.noise({ type: 'lowpass', f: 2800, to: 300, dur: 0.18, gain: 0.35, attack: 0.002, pan: p });
      s.thud(big ? 45 : 75, { gain: big ? 0.5 : 0.35, pan: p, at: 0.01 });
      if (!e.avatar) s.tone(1250 + Math.random() * 300, { dur: 0.3, gain: 0.05, attack: 0.001, pan: p, wet: 0.4 }); // the ring of a blade
      return;
    }
    case 'clash': {
      // steel on steel (or claw on hide): a bright inharmonic ring over a dull knock, a beat after the charge
      const p = pan(e.c); const at = 0.18 * P;
      s.noise({ type: 'highpass', f: 2500, to: 6000, dur: 0.16, gain: 0.12, attack: 0.04, pan: p }); // the swing
      for (const [f, g] of [[1480, 0.06], [2210, 0.045], [3390, 0.03]] as const) s.tone(f * (0.95 + Math.random() * 0.1), { at, dur: 0.45, gain: g, attack: 0.001, pan: p, wet: 0.4 });
      s.thud(e.weight === 'heavy' ? 50 : 80, { at, gain: e.weight === 'heavy' ? 0.4 : 0.25, pan: p });
      return;
    }
    case 'death': {
      const p = pan(e.c);
      if (e.theme === 'undead' || e.theme === 'construct') s.crackle({ dur: 0.6, n: 18, f: e.theme === 'undead' ? 3500 : 1800, gain: 0.2, pan: p });
      if (e.theme === 'spirit') s.tone(700, { to: 1600, dur: 1, gain: 0.05, attack: 0.05, pan: p, wet: 0.8 });
      else s.tone(420, { to: 70, type: 'triangle', lp: 1200, dur: 0.9 * P, gain: 0.09, attack: 0.02, pan: p, wet: 0.5 });
      s.noise({ f: 900, to: 300, q: 0.7, dur: 0.9, gain: 0.08, attack: 0.1, pan: p, wet: 0.5 });
      return;
    }
    case 'spell': { const from = e.from !== null ? pan(e.from) : 0; const to = e.to.length ? pan(e.to[0]) : from; return spell(e.theme, e.el[0], from, to, P); }
    case 'conjure': {
      const p = pan(e.c);
      if (e.kind === 'artifact') { s.bell(1046, { gain: 0.07, dur: 1.1, pan: p, bright: 1.4 }); s.noise({ type: 'highpass', f: 6000, dur: 0.15, gain: 0.05, pan: p }); }
      else { s.tone(ROOT[e.el[0]], { dur: 1.6 * P, gain: 0.06, attack: 0.5 * P, vib: 3, vibRate: 4, pan: p, wet: 0.7 }); s.tone(ROOT[e.el[0]] * 1.5, { dur: 1.6 * P, gain: 0.04, attack: 0.6 * P, pan: p, wet: 0.7 }); }
      return;
    }
    case 'life': {
      if (e.n > 0) s.arp(523, [0, 4, 7], { gap: 0.08, gain: 0.05, dur: 0.6 });
      if (e.door) { for (let i = 0; i < 3; i++) { s.thud(52, { at: i * 0.8, gain: 0.4 }); s.thud(48, { at: i * 0.8 + 0.22, gain: 0.3 }); } s.tone(73.4, { type: 'sawtooth', lp: 260, dur: 2.6, gain: 0.08, attack: 0.4 }); }
      return;
    }
    case 'draw': s.noise({ f: 2600, to: 4200, q: 0.8, dur: 0.14, gain: e.p === viewer ? 0.06 : 0.03, attack: 0.03, pan: e.p === viewer ? 0.1 : -0.1 }); return;
    case 'turn': s.bell(e.p === viewer ? 784 : 587, { gain: 0.06, dur: 2 });
      // the mana motes reaching the Avatar: a soft rising shimmer
      [1568, 1976, 2349].forEach((f, i) => s.bell(e.p === viewer ? f : f * 0.75, { at: (0.95 + i * 0.12) * P, gain: 0.018, dur: 0.9, bright: 0.3 })); return;
    case 'over': if (e.winner === viewer) s.arp(392, [0, 4, 7, 12, 16, 19, 24], { gap: 0.11, gain: 0.08, dur: 1.8, type: 'triangle' }); else s.arp(330, [12, 10, 7, 3, 0], { gap: 0.2, gain: 0.07, dur: 1.6, type: 'triangle' }); return;
  }
}

/** Small sounds of the hands: a card lifted, a menu opened, a move the rules refuse. Quiet, so they never compete with the realm. */
export function uiSound(kind: 'pick' | 'open' | 'nope') {
  const s = sfx; if (!s.ctx || s.volume === 0) return;
  if (kind === 'pick') { s.noise({ f: 2200, to: 3800, q: 0.9, dur: 0.12, gain: 0.05, attack: 0.03, pan: 0.1 }); s.tone(880, { dur: 0.15, gain: 0.015, attack: 0.01, wet: 0.5 }); }
  else if (kind === 'open') s.noise({ f: 1400, to: 2600, q: 1.2, dur: 0.09, gain: 0.035, attack: 0.02 });
  else { s.tone(196, { to: 150, type: 'triangle', dur: 0.22, gain: 0.07, attack: 0.005, wet: 0.2 }); s.tone(185, { to: 140, type: 'triangle', dur: 0.22, gain: 0.05, attack: 0.005, at: 0.09, wet: 0.2 }); }
}
