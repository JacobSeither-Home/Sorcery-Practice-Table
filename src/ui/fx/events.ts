import { type CardDef, type GameState, type PlayerId, type Hist, cardOf, has, isWater, unitCard, xy } from '../../engine';
import { type BeingTheme, type El, type LandTheme, type SpellTheme, beingTheme, elementsOf, landTheme, spellTheme } from './themes';

/**
 * What changed in the realm between two states, as things to see and hear.
 * Kept apart from the UI and from the engine: it reads two states and says what happened, nothing else.
 */
export type MoveKind = 'walk' | 'fly' | 'burrow' | 'swim' | 'teleport';
export type Weight = 'light' | 'normal' | 'heavy';
export type FxEvent =
  | { k: 'land'; c: number; theme: LandTheme; el: El[]; p: PlayerId | null; name: string }
  | { k: 'ruin'; c: number }
  | { k: 'summon'; c: number; unit: string; theme: BeingTheme; el: El[]; p: PlayerId; weight: Weight; avatar: boolean }
  | { k: 'move'; unit: string; from: number; to: number; how: MoveKind; theme: BeingTheme; weight: Weight; p: PlayerId }
  | { k: 'hit'; c: number; unit: string; n: number; avatar: boolean }
  /** a unit charges what it attacks: a unit there, or the site itself */
  | { k: 'clash'; c: number; unit: string; target: string | null; weight: Weight }
  | { k: 'death'; c: number; theme: BeingTheme; el: El[] }
  | { k: 'spell'; from: number | null; to: number[]; theme: SpellTheme; el: El[]; p: PlayerId; name: string; /** it shoots a projectile */ projectile: boolean; /** how many, one after another */ shots: number; /** it flies through what it hits */ pierce: boolean }
  | { k: 'conjure'; c: number; kind: 'artifact' | 'aura'; el: El[]; p: PlayerId }
  | { k: 'life'; p: PlayerId; n: number; door: boolean }
  | { k: 'draw'; p: PlayerId; n: number; site: boolean }
  | { k: 'turn'; p: PlayerId }
  | { k: 'over'; winner: PlayerId | null };

const HEAVY = /giant|troll|ogre|titan|behemoth|colossus|golem|dragon|elephant|mammoth|leviathan/i;
const LIGHT = /faerie|fairy|fae|pixie|sprite|gnome|imp|wisp|rat|cat|bird|spider|bat|goblin/i;
function weightOf(name: string, sub: string[], defense: number): Weight {
  const hay = sub.join(' ') + ' ' + name;
  if (HEAVY.test(hay) || defense >= 6) return 'heavy';
  if (LIGHT.test(hay) || defense <= 1) return 'light';
  return 'normal';
}

const histKey = (h: Hist) => `${h.t}|${h.k}|${h.p}|${h.card ?? ''}|${h.unit ?? ''}|${h.c ?? ''}`;

const isProjectile = (d: CardDef) => d.effects.some((x) => x.op === 'shoot') || /\bshoots? (a|an|two|three|four|five|x)\b[^.]*projectile/i.test(d.rules ?? '');
/** How many projectiles of this card struck something in the log lines written since the last state. */
function shotsLogged(prev: GameState, s: GameState, name: string) {
  const last = prev.log[prev.log.length - 1]; const at = last ? s.log.lastIndexOf(last) : -1; // the log keeps its last 400 lines
  const added = at >= 0 ? s.log.slice(at + 1) : s.log.slice(prev.log.length);
  return added.filter((l) => l.text.startsWith(`${name}'s projectile hits `) && !l.text.endsWith('hits nothing.') || l.text.startsWith(`${name} hits `) || l.text.startsWith(`${name} explodes on `)).length;
}
/** "Shoot three projectiles…", "Shoot X projectiles…" (as many as struck, at most five), else one. */
function projectileCount(rules: string, hit: number) {
  const m = /shoot (two|three|four|five|x) projectiles/i.exec(rules); if (!m) return 1;
  const w = m[1].toLowerCase(); return w === 'x' ? Math.max(1, Math.min(5, hit)) : { two: 2, three: 3, four: 4, five: 5 }[w as 'two'] ?? 1;
}

export function realmEvents(prev: GameState, s: GameState): FxEvent[] {
  // a new game, a loaded game or an undo is not something that happened in the realm
  if (prev === s || prev.cards !== s.cards || s.log.length < prev.log.length || s.turn < prev.turn) return [];
  const out: FxEvent[] = [];

  // land rising out of the void, and land crumbling to rubble
  s.sites.forEach((x, c) => {
    const px = prev.sites[c];
    if (x?.inst && px?.inst !== x.inst) {
      const d = cardOf(s, x.inst); out.push({ k: 'land', c, theme: landTheme(d), el: elementsOf(d), p: x.owner, name: d.name });
    } else if (px?.inst && x && !x.inst) out.push({ k: 'ruin', c });
    else if (px?.inst && !x) out.push({ k: 'ruin', c });
  });

  // spells cast since the last state, to see where they went
  const seen = new Map<string, number>();
  for (const h of prev.hist ?? []) seen.set(histKey(h), (seen.get(histKey(h)) ?? 0) + 1);
  const fresh: Hist[] = [];
  for (const h of s.hist ?? []) { const k = histKey(h); const n = seen.get(k) ?? 0; if (n > 0) seen.set(k, n - 1); else fresh.push(h); }

  const hits: number[] = [];
  for (const u of Object.values(s.units)) {
    const pu = prev.units[u.id]; const d = unitCard(s, u);
    if (!pu) {
      out.push({ k: 'summon', c: u.c, unit: u.id, theme: beingTheme(d), el: elementsOf(d), p: u.owner, weight: weightOf(d.name, d.subtypes, d.defense), avatar: u.avatar });
      continue;
    }
    if (pu.c !== u.c) {
      const [x1, y1] = xy(pu.c), [x2, y2] = xy(u.c);
      const far = Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2)) > 1 && !has(s, u, 'Airborne');
      const how: MoveKind = far ? 'teleport' : u.r === 'under' ? (isWater(s, u.c) ? 'swim' : 'burrow') : has(s, u, 'Airborne') ? 'fly' : isWater(s, u.c) && beingTheme(d) === 'aquatic' ? 'swim' : 'walk';
      out.push({ k: 'move', unit: u.id, from: pu.c, to: u.c, how, theme: beingTheme(d), weight: weightOf(d.name, d.subtypes, d.defense), p: u.owner });
    }
    if (u.damage > pu.damage && !u.avatar) { out.push({ k: 'hit', c: u.c, unit: u.id, n: u.damage - pu.damage, avatar: false }); hits.push(u.c); }
  }
  for (const pu of Object.values(prev.units)) {
    if (s.units[pu.id]) continue;
    const d = unitCard(prev, pu);
    // a unit that simply left for its owner's hand or another zone still fades from the realm the same way
    out.push({ k: 'death', c: pu.c, theme: beingTheme(d), el: elementsOf(d) }); hits.push(pu.c);
  }

  // artifacts and auras appearing
  const had = new Set(prev.perms.map((m) => m.id));
  for (const m of s.perms) if (!had.has(m.id) && !m.carrier) out.push({ k: 'conjure', c: m.c, kind: m.kind === 'aura' ? 'aura' : 'artifact', el: elementsOf(cardOf(s, m.inst)), p: m.owner });

  // life: an Avatar hurt, healed, or brought to death's door
  for (const p of [0, 1] as PlayerId[]) {
    const a = s.players[p], b = prev.players[p]; const dl = a.life - b.life;
    if (dl !== 0 || (a.deathsDoor && !b.deathsDoor)) {
      out.push({ k: 'life', p, n: dl, door: a.deathsDoor && !b.deathsDoor });
      const av = s.units[a.avatar] ?? prev.units[b.avatar];
      if (dl < 0 && av) { out.push({ k: 'hit', c: av.c, unit: av.id, n: -dl, avatar: true }); hits.push(av.c); }
    }
  }

  for (const h of fresh) {
    if (h.k !== 'attack' || !h.unit) continue;
    const u = s.units[h.unit] ?? prev.units[h.unit]; if (!u) continue; const d = unitCard(s, u);
    // the target: a foe there that took damage or fell, else the first foe there, else the site
    const foes = Object.values(prev.units).filter((v) => v.owner !== u.owner && v.c === (h.c ?? u.c));
    const struck = foes.find((v) => !s.units[v.id] || s.units[v.id].damage > v.damage) ?? foes[0];
    out.push({ k: 'clash', c: h.c ?? u.c, unit: u.id, target: struck?.id ?? null, weight: weightOf(d.name, d.subtypes, d.defense) });
  }
  for (const h of fresh) {
    if (h.k !== 'cast' || !h.card) continue;
    const d = s.cards[h.card]; if (!d || d.type !== 'Magic') continue;
    const caster = h.unit ? s.units[h.unit] ?? prev.units[h.unit] : s.units[s.players[h.p].avatar];
    const from = caster?.c ?? null;
    const to = [...new Set(hits.length ? hits : h.c !== undefined ? [h.c] : from !== null ? [from] : [])];
    const proj = isProjectile(d);
    // a shot whose shooter picks what each later projectile hits stops after the first ones: only those fly now
    const waiting = s.queue?.[0]?.shots && s.inst[s.queue[0].inst] === d.id;
    const shots = waiting ? Math.max(1, shotsLogged(prev, s, d.name)) : projectileCount(d.rules ?? '', hits.length);
    out.push({ k: 'spell', from, to, theme: spellTheme(d), el: elementsOf(d), p: h.p, name: d.name, projectile: proj, shots, pierce: /\bpiercing projectile/i.test(d.rules ?? '') });
  }
  // the later projectiles of such a shot, once their shooter has picked what each hits
  const q0 = prev.queue?.[0];
  if (q0?.shots && q0.loc && !(s.queue ?? []).some((q) => q.id === q0.id && q.shots?.left === q0.shots!.left)) {
    const d = s.cards[prev.inst[q0.inst] ?? s.inst[q0.inst]];
    const n = d ? shotsLogged(prev, s, d.name) : 0;
    if (d && n > 0) out.push({ k: 'spell', from: q0.loc.c, to: [...new Set(hits)], theme: spellTheme(d), el: elementsOf(d), p: q0.by, name: d.name, projectile: true, shots: n, pierce: false });
  }

  for (const p of [0, 1] as PlayerId[]) {
    const dh = s.players[p].hand.length - prev.players[p].hand.length;
    const fromAtlas = prev.players[p].atlas.length - s.players[p].atlas.length;
    if (dh > 0) out.push({ k: 'draw', p, n: dh, site: fromAtlas > 0 });
  }
  if (s.phase === 'main' && (s.active !== prev.active || prev.phase === 'mulligan')) out.push({ k: 'turn', p: s.active });
  if (s.phase === 'over' && prev.phase !== 'over') out.push({ k: 'over', winner: s.winner });

  // spells go first so their bolts are in flight before the blows they cause land
  const rank = (e: FxEvent) => (e.k === 'spell' ? 0 : e.k === 'land' || e.k === 'summon' || e.k === 'conjure' ? 1 : e.k === 'move' ? 2 : e.k === 'clash' ? 2.5 : 3);
  return out.sort((a, b) => rank(a) - rank(b));
}

/** Cards the other side has just cast (spells, minions, artifacts, auras), to hold up for the viewer the way a player shows a card across a table: card id, caster, and the square it went to if any. */
export function reveals(prev: GameState, s: GameState, viewer: PlayerId): { card: string; p: PlayerId; c: number | null }[] {
  if (prev === s || prev.cards !== s.cards || s.log.length < prev.log.length || s.turn < prev.turn) return [];
  const seen = new Map<string, number>();
  for (const h of prev.hist ?? []) seen.set(histKey(h), (seen.get(histKey(h)) ?? 0) + 1);
  const fresh: Hist[] = [];
  for (const h of s.hist ?? []) { const k = histKey(h); const n = seen.get(k) ?? 0; if (n > 0) seen.set(k, n - 1); else fresh.push(h); }
  const out: { card: string; p: PlayerId; c: number | null }[] = [];
  for (const h of fresh) {
    if (h.k !== 'cast' || !h.card || h.p === viewer || !s.cards[h.card] || s.cards[h.card].type === 'Site') continue;
    const summoned = fresh.find((x) => x.k === 'summon' && x.card === h.card);
    out.push({ card: h.card, p: h.p, c: summoned?.c ?? h.c ?? null });
  }
  return out;
}
