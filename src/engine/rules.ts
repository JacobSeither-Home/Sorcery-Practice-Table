// Rules engine: pure functions over GameState. No UI, no browser APIs.
// Rules source: the Sorcery: Contested Realm rulebook as read on 2026-11-10 through a community
// rulebook reader (not fetched from sorcerytcg.com). Known simplifications are listed in docs/RULES_COVERAGE.md.
import {
  type Action, type CardDef, type CardFilter, type Check, type Choice, type Zone, type DeckList, type Effect, type GameState, type Loc, type ManualOp,
  type Element, type Permanent, type PlayerId, type PlayerState, type Queued, type Site, type Source, type Thresholds, type Trigger, type Unit, type Hist, type CostMod, type SpellFilter, type Offer, CELLS, COLS, ELEMENTS, ROWS,
} from './types';
import { GRIDS, gridSquares } from '../data/grids';

// ---------- helpers ----------
export const other = (p: PlayerId): PlayerId => (p === 0 ? 1 : 0);
export const xy = (c: number): [number, number] => [c % COLS, Math.floor(c / COLS)];
export const cell = (x: number, y: number) => (x < 0 || y < 0 || x >= COLS || y >= ROWS ? -1 : y * COLS + x);
export const AVATAR_START: [number, number] = [cell(2, ROWS - 1), cell(2, 0)];
const locKey = (l: Loc) => l.c + (l.r === 'surface' ? 's' : 'u');
/** The four regions (rulebook Oct 2024 p13 and p34 "Region"; Codex "Region"): the surface, underground (below
 *  a land site), underwater (below a water site) and the void (a square with no site). A unit stores only its
 *  layer (`r`); its region follows the square, so a site that floods turns its underground into underwater. */
export type RealmRegion = 'surface' | 'underground' | 'underwater' | 'void';
export function regionOf(s: GameState, l: Loc): RealmRegion {
  if (!s.sites[l.c]) return 'void';
  if (l.r === 'surface') return 'surface';
  return isWater(s, l.c) ? 'underwater' : 'underground';
}
/** Rulebook p15: only locations in the same region are adjacent or nearby; p35 "Target": the same region. */
export const sameRegion = (s: GameState, a: Loc, b: Loc) => regionOf(s, a) === regionOf(s, b);

export function cardOf(s: GameState, inst: string): CardDef { return s.cards[s.inst[inst]]; }
const kwSetCache = new WeakMap<CardDef, Set<string>>();
/** Every keyword a card's effects name (a quick test before reading its effects). */
function cardKws(d: CardDef): Set<string> { let k = kwSetCache.get(d); if (!k) { k = new Set(d.effects.flatMap((e) => (e.keyword ? [e.keyword] : []))); kwSetCache.set(d, k); } return k; }
const blankCache = new WeakMap<CardDef, CardDef>(); const beastCache = new WeakMap<CardDef, Map<string, CardDef>>();
const silencerCache = new WeakMap<object, boolean>();
/** A unit's card as it is right now: a silenced unit has lost its printed abilities (Codex "Silenced"), and a card may have
 *  turned it into another kind of minion ("Mortals in the realm become Beasts"). Its name, power and type stay. */
const wardenCache = new WeakMap<CardDef, CardDef>(); const animCache = new WeakMap<CardDef, Map<number, CardDef>>(); const vivCache = new WeakMap<CardDef, Map<string, CardDef>>(); const vivFlag = new WeakMap<CardDef, boolean>(); const addsCache = new WeakMap<CardDef, Map<string, CardDef>>();
export function unitCard(s: GameState, u: Unit): CardDef {
  const d0 = cardOf(s, u.inst); let d = d0;
  if (u.warden) { let w = wardenCache.get(d0); if (!w) { w = { ...d0, type: 'Minion', artifact: true, attack: 5, defense: 5, subtypes: ['Angel', 'Automaton'], keywords: ['Airborne'], effects: d0.effects.filter((e) => e.keyword !== 'Warden') } as CardDef; wardenCache.set(d0, w); } d = w; }
  if (u.anim) { let m = animCache.get(d0); if (!m) { m = new Map(); animCache.set(d0, m); } let w = m.get(u.anim.n); if (!w) { w = { ...d0, type: 'Minion', artifact: true, attack: u.anim.n, defense: u.anim.n, subtypes: [...new Set([...d0.subtypes, 'Automaton'])] } as CardDef; m.set(u.anim.n, w); } d = w; }
  let vf = vivFlag.get(d0); if (vf === undefined) { vf = d0.effects.some((e) => e.keyword === 'Has every Avatar and Spellcaster ability'); vivFlag.set(d0, vf); }
  if (vf) { // Vivien the Enchantress: their printed abilities, keywords included, never their Genesis
    const from = Object.values(s.units).filter((x) => x.id !== u.id && (x.avatar || cardOf(s, x.inst).keywords.includes('Spellcaster'))).map((x) => cardOf(s, x.inst)).filter((c) => c.id !== d0.id);
    const key = [...new Set(from.map((c) => c.id))].sort().join('|'); if (key) { let m = vivCache.get(d0); if (!m) { m = new Map(); vivCache.set(d0, m); } let v = m.get(key); if (!v) { const cs = [...new Set(from)];
      v = { ...d0, keywords: [...new Set([...d0.keywords, ...cs.flatMap((c) => c.keywords)])], effects: [...d0.effects, ...cs.flatMap((c) => c.effects.filter((e) => e.on !== 'genesis' && e.op !== 'manual'))] } as CardDef; m.set(key, v); } d = v; } }
  if (u.mods) { const cp = u.mods.find((m) => m.copy); const c2 = cp && s.cards[cp.copy!]; if (c2) d = c2; }
  if (u.mods) { const ad = u.mods.find((m) => m.adds); const h = ad && s.cards[ad.adds!]; if (h) { let m = addsCache.get(d); if (!m) { m = new Map(); addsCache.set(d, m); } let b = m.get(h.id); if (!b) { b = { ...d, subtypes: [...new Set([...d.subtypes, ...h.subtypes])], keywords: [...new Set([...d.keywords, ...h.keywords])], effects: [...d.effects, ...h.effects.filter((e) => e.on !== 'genesis')] }; m.set(h.id, b); } d = b; } } // The Pallid Bust
  if (!u.mods && !silencers(s) && !d.effects.some((e) => e.keyword === 'Has all elements and types')) return d;
  let out = d;
  if (silenced(s, u)) { let b = blankCache.get(d); if (!b) { b = { ...d, keywords: [], effects: [], rules: '', ranged: 0, movement: 0 } as CardDef; blankCache.set(d, b); } out = b; }
  if (d.effects.length && d.effects.some((e) => e.keyword === 'Has all elements and types') && out === d) { let m = beastCache.get(d); if (!m) { m = new Map(); beastCache.set(d, m); } let b = m.get('*all'); if (!b) { b = { ...d, thresholds: { air: Math.max(1, d.thresholds.air), earth: Math.max(1, d.thresholds.earth), fire: Math.max(1, d.thresholds.fire), water: Math.max(1, d.thresholds.water) }, subtypes: ['Angel', 'Beast', 'Demon', 'Dragon', 'Dwarf', 'Faerie', 'Giant', 'Gnome', 'Goblin', 'Merfolk', 'Monster', 'Mortal', 'Ogre', 'Spirit', 'Sphinx', 'Troll', 'Undead', 'Knight'] }; m.set('*all', b); } out = b; }
  const kind = becomes(s, u);
  if (kind?.startsWith('+')) { const adds = kind.slice(1).split('+').filter((x) => !out.subtypes.includes(x)); if (adds.length) { let m = beastCache.get(out); if (!m) { m = new Map(); beastCache.set(out, m); } let b = m.get(kind); if (!b) { b = { ...out, subtypes: [...out.subtypes, ...adds] }; m.set(kind, b); } out = b; } }
  else if (kind) { let m = beastCache.get(out); if (!m) { m = new Map(); beastCache.set(out, m); } let b = m.get(kind); if (!b) { b = { ...out, subtypes: [kind] }; m.set(kind, b); } out = b; }
  return out;
}
/** Are there cards in this game that silence units or change what they are? (Only then is the slower look worth it.) */
let lastPool: object | null = null, lastSilencers = false;
function silencers(s: GameState): boolean {
  if (s.cards === lastPool) return lastSilencers;
  const v = silencers0(s); lastPool = s.cards; lastSilencers = v; return v;
}
function silencers0(s: GameState): boolean {
  let any = silencerCache.get(s.cards);
  if (any === undefined) { any = Object.values(s.cards).some((d) => d.effects.some((e) => e.keyword === 'Silenced' || e.keyword === 'Silences the site in front' || (e.keyword ?? '').startsWith('Becomes ') || (e.keyword ?? '').startsWith('Also ') || e.fx?.some((x) => x.keyword === 'Silenced'))); silencerCache.set(s.cards, any); }
  return any;
}
/** Is a card that silences units or changes what they are in the realm right now (or left behind as an ongoing effect)?
 *  Those are the only places a unit's always-on bonus can say so, so without one the bonus need not be worked out. */
const silencerCard = new WeakMap<CardDef, boolean>();
const isSilencer = (d: CardDef) => { let v = silencerCard.get(d); if (v === undefined) { v = d.effects.some((e) => e.keyword === 'Silenced' || e.keyword === 'Silences the site in front' || (e.keyword ?? '').startsWith('Becomes ') || (e.keyword ?? '').startsWith('Also ') || !!e.fx?.some((x) => x.keyword === 'Silenced')); silencerCard.set(d, v); } return v; };
let realmSilMemo: { s: GameState; v: boolean } | null = null;
function realmSilencers(s: GameState): boolean {
  if (frozen === s) { if (realmSilMemo?.s !== s) realmSilMemo = { s, v: realmSilencers0(s) }; return realmSilMemo.v; }
  return realmSilencers0(s);
}
function realmSilencers0(s: GameState): boolean {
  if (s.ongoing?.length) return true;
  for (const k in s.units) if (isSilencer(cardOf(s, s.units[k].inst))) return true;
  for (const m of s.perms) if (isSilencer(cardOf(s, m.inst))) return true;
  for (const st of s.sites) if (st?.inst && isSilencer(cardOf(s, st.inst))) return true;
  return false;
}
let silenceDepth = 0;
/** Codex "Silenced": a silenced unit loses its printed abilities and can't cast spells; it keeps what other cards give it. */
export function silenced(s: GameState, u: Unit): boolean {
  if (!u.mods && !silencers(s)) return false;
  if (u.mods?.some((m) => m.kw === "Can't be silenced")) return false;
  const raw = cardOf(s, u.inst);
  if (raw.effects.some((x) => x.on === 'static' && (x.keyword === "Can't be modified" || x.keyword === "Can't be modified except by Wards"))) return false;
  if (u.mods?.some((m) => m.kw === 'Silenced')) return true;
  if (silenceDepth > 0 || !silencers(s) || !realmSilencers(s)) return false;
  silenceDepth++; try { return bonus(s, u).kws.includes('Silenced'); } finally { silenceDepth--; }
}
function becomes(s: GameState, u: Unit): string | null {
  const m = u.mods?.find((x) => x.kw?.startsWith('Becomes ')); if (m) return m.kw!.slice(8);
  if (silenceDepth > 0 || !silencers(s) || u.avatar || !realmSilencers(s)) return null;
  silenceDepth++; try { const ks = bonus(s, u).kws; const k = ks.find((x) => x.startsWith('Becomes ')); const also = [...new Set(ks.filter((x) => x.startsWith('Also ')).map((x) => x.slice(5)))]; return k ? k.slice(8) : also.length ? '+' + also.join('+') : null; } finally { silenceDepth--; }
}
export function orthAdjacent(c: number): number[] {
  const [x, y] = xy(c);
  return [cell(x + 1, y), cell(x - 1, y), cell(x, y + 1), cell(x, y - 1)].filter((n) => n >= 0);
}
const NEAR: number[][] = [];
export function nearby(c: number): number[] { return NEAR[c] ??= Object.freeze(nearby0(c)) as number[]; } // shared and frozen: the grid doesn't change
function nearby0(c: number): number[] {
  const [x, y] = xy(c); const out: number[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const n = cell(x + dx, y + dy); if (n >= 0) out.push(n); }
  return out;
}
/** Rulebook p12 "Bodies of Water & Land": the contiguous cluster of sites sharing borders (not corners) with the
 *  site at c that are of its kind (water or land; rubble is land). Empty for a void. Codex "Body of Water", "Span of Land". */
export function bodyOf(s: GameState, c: number): number[] {
  if (!s.sites[c]) return [];
  const water = isWater(s, c); const out = [c]; const seen = new Set(out);
  for (let i = 0; i < out.length; i++) for (const n of orthAdjacent(out[i])) if (!seen.has(n) && s.sites[n] && isWater(s, n) === water) { seen.add(n); out.push(n); }
  return out;
}
/** The body of the given kind the square is part of ("her body of water" is empty while she is on land). */
export const bodyOfKind = (s: GameState, c: number, kind: 'water' | 'land') => (s.sites[c] && isWater(s, c) === (kind === 'water') ? bodyOf(s, c) : []);
/** Does an aura over square c give its site this mark ("Affected sites are flooded", "… aren't water sites", "… are silenced")? */
export function siteMark(s: GameState, c: number, kw: string): boolean {
  if (!s.perms?.length) return false; const st = s.sites[c];
  return s.perms.some((m) => m.kind === 'aura' && m.wall === undefined && auraArea(m.c, m.one).includes(c) && cardOf(s, m.inst).effects.some((e) => e.on === 'static' && e.op === 'grant' && e.keyword === kw && e.who === 'affectedSites' && (!e.nonOrdinary || (!!st?.inst && cardOf(s, st.inst).rarity !== 'Ordinary'))));
}
/** The conditions a site is under, for the status tags on the board: Ward, Silenced, Flooded (water only by an effect), Frozen. */
export function siteStatuses(s: GameState, c: number): string[] {
  const site = s.sites[c]; if (!site) return [];
  const d = site.inst ? cardOf(s, site.inst) : undefined;
  const printedWater = !!d && (d.thresholds.water > 0 || d.keywords.includes('Flood') || (d.type === 'Site' && d.effects.some((e) => e.on === 'static' && e.op === 'grant' && e.who === 'siteHere' && e.keyword === 'Flood')));
  return [site.ward ? 'Ward' : '', site.inst && !site.frozenBy && siteSilenced(s, c) ? 'Silenced' : '', isWater(s, c) && !printedWater ? 'Flooded' : '', site.frozenBy ? 'Frozen' : ''].filter(Boolean);
}
export function isWater(s: GameState, c: number): boolean {
  if (s.floodAll) return true; // Great Old One
  const site = s.sites[c];
  if (site?.flooded) return true;
  if (!site || !site.inst) return false;
  if (siteMark(s, c, 'Dry')) return false; // Drought: "Affected sites aren't water sites"
  if (siteMark(s, c, 'Drowned')) return true; // Atlantean Fate
  const d = cardOf(s, site.inst);
  if (d.thresholds.water > 0 || d.keywords.includes('Flood') || (d.type === 'Site' && d.effects.some((e) => e.on === 'static' && e.op === 'grant' && e.who === 'siteHere' && e.keyword === 'Flood')) || s.players?.some((pl) => pl?.flooded === c) || s.floods?.some((f) => f.c === c && f.turn === s.turn)) return true; // Codex "Flooded": a flooded site is a water site
  if (siteMark(s, c, 'Flood')) return true;
  return poolHasKw(s, 'Flood') && Object.values(s.units).some((u) => u.c === c && unitCard(s, u).effects.some((e) => e.on === 'static' && e.op === 'grant' && e.keyword === 'Flood' && e.who === 'siteHere'));
}
export const isLand = (s: GameState, c: number) => !!s.sites[c] && !isWater(s, c);
export function sitesOf(s: GameState, p: PlayerId): number[] {
  const out: number[] = [];
  for (let c = 0; c < CELLS; c++) if (s.sites[c]?.owner === p) out.push(c);
  return out;
}
const barrenCache = new WeakMap<object, boolean>(); const costCache = new WeakMap<object, boolean>();
/** Does the site at `c` provide nothing right now? ("Only provides mana and threshold while in your back row", "This site doesn't provide threshold") */
/** Could this unit's text have such an effect? Its printed card answers it, unless it is a copy of another card.
 *  (Silence only takes text away; becoming another type or a Warden adds none.) A quick test before the full unitCard(). */
function mayHave(s: GameState, u: Unit, pred: (e: Effect) => boolean): boolean { return !!u.mods?.some((m) => m.copy) || cardOf(s, u.inst).effects.some(pred); }
export function siteBarren(s: GameState, c: number): 'all' | 'threshold' | 'mana' | null {
  let any = barrenCache.get(s.cards); if (any === undefined) { any = Object.values(s.cards).some((d) => d.effects.some((e) => e.barren)); barrenCache.set(s.cards, any); }
  const st = s.sites[c]; if (!any || !st?.inst || st.owner === null) return null;
  let out: 'all' | 'threshold' | 'mana' | null = null; const owner = st.owner;
  const see = (d: CardDef, at: Loc, self?: string) => { for (const e of d.effects) if (e.on === 'static' && e.barren && condHolds(s, e.when, owner, at, self)) out = out && out !== e.barren ? 'all' : e.barren; };
  if (!siteSilenced(s, c)) see(cardOf(s, st.inst), { c, r: 'surface' });
  for (const u of Object.values(s.units)) if (u.c === c && !u.avatar && mayHave(s, u, (e) => !!e.barren) && unitCard(s, u).effects.some((e) => e.barren) && !isDisabled(s, u)) see(unitCard(s, u), u, u.id);
  return out;
}
let thMemo: { s: GameState; m: (Thresholds | undefined)[] } | null = null;
export function thresholdOf(s: GameState, p: PlayerId): Thresholds {
  if (frozen !== s || providing || phyxis.length) return thresholdOf0(s, p);
  if (thMemo?.s !== s) thMemo = { s, m: [] };
  return { ...(thMemo.m[p] ??= thresholdOf0(s, p)) };
}
function thresholdOf0(s: GameState, p: PlayerId): Thresholds {
  const t: Thresholds = { air: 0, earth: 0, fire: 0, water: 0 };
  for (const c of sitesOf(s, p)) {
    { const b = siteBarren(s, c); if (b === 'all' || b === 'threshold') continue; }
    if (s.sites[c]!.silenced?.noThreshold && siteSilenced(s, c)) continue; // Sinterfee: "provides no threshold while …"
    const d = cardOf(s, s.sites[c]!.inst!); const k = siteMark(s, c, 'Doubled') ? 2 : 1; // Sow the Earth: "This site provides double mana and threshold"
    if (siteMark(s, c, 'Drowned')) { t.water += Math.max(1, d.thresholds.water) * k; continue; } // "only provide Water threshold"
    const dry = siteMark(s, c, 'Dry');
    for (const e of ELEMENTS) if (!(dry && e === 'water')) t[e] += d.thresholds[e] * k;
    if (d.thresholds.water === 0 && isWater(s, c)) t.water += 1; // Codex "Flooded": a flooded site also gives one water affinity
  }
  for (const c of sitesOf(s, p)) { const a = s.sites[c]!.attuned; if (a && !siteSilenced(s, c)) t[a] += 1; } // Valley of Delight
  if (poolHasKw(s, 'Provides for everyone')) for (const c of sitesOf(s, other(p))) { const st = s.sites[c]!; if (st.inst && !st.trap && !siteSilenced(s, c) && cardOf(s, st.inst).effects.some((e) => e.keyword === 'Provides for everyone')) for (const e of ELEMENTS) t[e] += cardOf(s, st.inst).thresholds[e]; } // Avalon
  for (const x of provided(s, p)) for (const e of ELEMENTS) t[e] += x.el?.[e] ?? 0;
  const ex = s.players[p].extra; if (ex && ex.turn === s.turn) for (const e of ELEMENTS) t[e] += ex.th[e] ?? 0;
  // Tundra / Scoria: "Your (A) and (W) are equal to the higher of the two."
  for (const c of sitesOf(s, p)) for (const e of cardOf(s, s.sites[c]!.inst!).effects) if (e.on === 'static' && e.equalize && !siteSilenced(s, c)) { const [a, b] = e.equalize; const m = Math.max(t[a], t[b]); t[a] = m; t[b] = m; }
  return t;
}
const provideCache = new WeakMap<object, Set<string>>(); let providing = false;
/** Static "Provides …" effects of cards a player controls in the realm (minions, artifacts, auras, sites). */
function provided(s: GameState, p: PlayerId): Effect[] {
  let set = provideCache.get(s.cards);
  if (!set) { set = new Set(Object.values(s.cards).filter((d) => d.effects.some((e) => e.on === 'static' && e.op === 'provide')).map((d) => d.id)); provideCache.set(s.cards, set); }
  if (!set.size) return [];
  const out: Effect[] = [];
  // "(F) — Provides (2) instead": the threshold it needs is counted without such conditional extras (they would otherwise depend on themselves)
  const needOk = (e: Effect) => { if (!e.need) return true; if (providing) return false; providing = true; try { return needMet(s, p, e); } finally { providing = false; } };
  const add = (inst: string, at: Loc, self?: string) => { const d = cardOf(s, inst); if (set!.has(d.id)) for (const e of d.effects) if (e.on === 'static' && e.op === 'provide' && condHolds(s, e.when, p, at, self) && needOk(e)) out.push(e); };
  for (const u of Object.values(s.units)) if (u.owner === p && set.has(cardOf(s, u.inst).id) && !isDisabled(s, u)) add(u.inst, u, u.id);
  for (const m of s.perms) if (m.owner === p) add(m.inst, { c: m.c, r: 'surface' });
  s.sites.forEach((st, c) => { if (st?.inst && st.owner === p) add(st.inst, { c, r: 'surface' }); });
  return out;
}
/** Mana a player gets at the start of the turn: 1 per site plus "Provides ①" abilities. */
/** "Each affected site provides one additional mana" (Abundance): to each site's own controller, whoever controls the aura. */
const auraMana = (s: GameState, p: PlayerId) => s.perms.reduce((n, m) => { if (m.kind !== 'aura') return n; const k = cardOf(s, m.inst).effects.find((e) => e.on === 'static' && e.perAffectedSite)?.perAffectedSite; return k ? n + k * auraArea(m.c).filter((c) => s.sites[c]?.inst && s.sites[c]!.owner === p && siteBarren(s, c) !== 'all').length : n; }, 0);
export const manaIncome = (s: GameState, p: PlayerId) => auraMana(s, p) + sitesOf(s, p).filter((c) => { const b = siteBarren(s, c); return b !== 'all' && b !== 'mana'; }).reduce((n, c) => n + (siteMark(s, c, 'Doubled') ? 2 : 1), 0) + provided(s, p).reduce((n, e) => n + (e.forOpponent ? 0 : (e.n ?? 0) * (e.per?.kind === 'oppUniqueDead' ? s.players[other(p)].cemetery.filter((i) => cardOf(s, i).type === 'Minion' && cardOf(s, i).rarity === 'Unique').length : 1)), 0)
  + (poolHasKw(s, 'Provides for everyone') ? sitesOf(s, other(p)).filter((c) => { const st = s.sites[c]!; return !!st.inst && !st.trap && !siteSilenced(s, c) && cardOf(s, st.inst).effects.some((e) => e.keyword === 'Provides for everyone'); }).length : 0)
  + (provideCache.get(s.cards)?.size ? provided(s, other(p)).reduce((n, e) => n + (e.forOpponent ? e.n ?? 0 : 0), 0) : 0);
// ---------- stat changes and granted keywords ----------
// Two sources: `mods` on the unit (from spells and activated abilities, some only for this turn), and
// static abilities of cards in the realm ("Other allies here have +1 power", "Bearer has Airborne").
const staticCache = new WeakMap<object, Set<string>>();
/** The index of cards with static abilities is kept per card table; call this after changing a table in place. */
export function forgetStatics(cards: Record<string, CardDef>) { staticCache.delete(cards); zoneImmobileCache.delete(cards); siteSilencerCache.delete(cards); provideCache.delete(cards); preventCache.delete(cards); disablerCache.delete(cards); barrenCache.delete(cards); costCache.delete(cards); silencerCache.delete(cards); lastPool = null; dmgCache.delete(cards); kwCache.delete(cards); lentCache.delete(cards); topCache.delete(cards); }
const disablerCache = new WeakMap<object, boolean>();
/** Can anything in this game disable through always-on text? (keeps the common case fast) */
function disablers(s: GameState): boolean {
  let v = disablerCache.get(s.cards);
  if (v === undefined) { v = Object.values(s.cards).some((d) => d.effects.some((e) => e.on === 'static' && e.op === 'grant' && e.keyword === 'Disabled')); disablerCache.set(s.cards, v); }
  return v || !!s.ongoing?.some((o) => o.fx.some((e) => e.keyword === 'Disabled'));
}
/** Is any always-on effect around (static card text, or an ongoing effect from an ability)? */
const anyStatic = (s: GameState) => staticCards(s).size > 0 || !!s.ongoing?.length;
function staticCards(s: GameState): Set<string> {
  let set = staticCache.get(s.cards);
  if (!set) { set = new Set(Object.values(s.cards).filter((d) => d.effects.some((e) => e.on === 'static' && (e.op === 'buff' || e.op === 'grant'))).map((d) => d.id)); staticCache.set(s.cards, set); }
  return set;
}
interface Bonus { atk: number; def: number; kws: string[]; /** has 0 power */ zero?: boolean; /** extra range for Ranged units ("Ranged units atop this site have +1 range") */ range: number }
/** Does a condition on an ability hold, for a card controlled by `p` at `at` (unit `self` if it is one)? */
export function condHolds(s: GameState, w: Effect['when'], p: PlayerId, at: Loc | null, self?: string): boolean {
  if (!w) return true;
  const me = self ? s.units[self] : undefined;
  const subOk = (d: CardDef) => (!w.sub || d.subtypes.some((y) => y.toLowerCase() === w.sub!.toLowerCase())) && (!w.name || d.name === w.name);
  let r = false;
  switch (w.k) {
    case 'moreLife': r = s.players[p].life > s.players[other(p)].life; break;
    case 'lessLife': r = s.players[p].life < s.players[other(p)].life; break;
    case 'fewerSites': r = sitesOf(s, p).length < sitesOf(s, other(p)).length; break;
    case 'occupied': r = !!at && (Object.values(s.units).some((u) => u.c === at.c) || s.perms.some((m) => permCells(s, m).includes(at.c))); break;
    case 'nextToVoid': r = !!at && orthAdjacent(at.c).some((c) => !s.sites[c]); break;
    case 'backRow': r = !!at && xy(at.c)[1] === (p === 0 ? ROWS - 1 : 0); break;
    case 'warded': r = !!me?.ward; break;
    case 'deathsDoor': r = s.players[p].deathsDoor; break;
    case 'control': r = Object.values(s.units).some((u) => u.owner === p && (!w.other || u.id !== self) && subOk(unitCard(s, u))); break;
    case 'lostLife': r = s.players[p].lostTurn === s.turn; break;
    case 'dead': r = ([0, 1] as PlayerId[]).some((q) => s.players[q].cemetery.some((i) => subOk(cardOf(s, i)))); break;
    case 'atop': { const st = at ? s.sites[at.c] : null; r = !!st?.inst && (!me || me.r === 'surface') && subOk(cardOf(s, st.inst)); break; }
    case 'yourTurn': r = s.active === p; break;
    case 'enemyTurn': r = s.active !== p; break;
    case 'inVoid': r = !!at && !s.sites[at.c]; break;
    case 'adjacentAlly': r = !!at && Object.values(s.units).some((u) => u.owner === p && u.id !== self && sameRegion(s, u, at) && [at.c, ...orthAdjacent(at.c)].includes(u.c) && (subOk(unitCard(s, u)) || (!!w.sub && (/^evil$/i.test(w.sub) ? isEvil(s, u) : has(s, u, w.sub))))); break;
    case 'noEnemiesHere': r = !!at && !Object.values(s.units).some((u) => u.owner !== p && u.c === at.c); break;
    case 'stealthed': r = !!me && hasStealth(s, me); break;
    case 'attacking': r = !!me && s.attacking === me.id; break;
    case 'inCemetery': r = s.players[p].cemetery.some((i) => { const cd = cardOf(s, i); return (w.types ?? []).some((t) => (t === 'spell' ? cd.type !== 'Site' : cd.type === t)) || (w.subs ?? []).some((x) => cd.subtypes.some((y) => y.toLowerCase() === x.toLowerCase())) || (w.names ?? []).some((x) => new RegExp(`\\b${x}s?\\b`, 'i').test(cd.name)); }); break;
    case 'noEnemiesNearby': r = !!at && !Object.values(s.units).some((u) => u.owner !== p && sameRegion(s, u, at) && nearby(at.c).includes(u.c)); break;
    case 'died': { const turn = w.span === 'lastTurn' || w.span === 'oppLastTurn' ? s.turn - 1 : s.turn;
      r = happened(s, 'death', turn).some((h) => (!w.side || (w.side === 'ally') === (h.p === p)) && !!h.card && subOk(s.cards[h.card]) && s.cards[h.card].type === 'Minion'); break; }
    case 'bearerPower': { const b = me; if (!b) break; const pw = cardOf(s, b.inst).attack + (b.mods ?? []).reduce((t, m) => t + m.atk, 0); r = w.cmp === 'lt' ? pw < (w.n ?? 0) : pw > (w.n ?? 0); break; }
    case 'bearerKilled': r = !!me?.killed; break;
    case 'bearerRarity': r = !!me && cardOf(s, me.inst).rarity === w.name; break;
    case 'allElements': r = !!me && ELEMENTS.every((el) => cardOf(s, me.inst).thresholds[el] > 0); break;
    case 'nearbyAngelOrWard': r = !!at && (Object.values(s.units).some((u) => u.owner === p && nearby(at.c).includes(u.c) && (u.ward || cardOf(s, u.inst).subtypes.includes('Angel'))) || nearby(at.c).some((c0) => s.sites[c0]?.owner === p && !!s.sites[c0]?.ward)); break;
    case 'refOnEnemySite': r = true; break;
    case 'onElSite': { const st = at ? s.sites[at.c] : null; r = !!st?.inst && cardOf(s, st.inst).thresholds[w.sub as Element] > 0; break; }
    case 'deadMinions': r = false; break;
    case 'enemyAvatarNearby': { const ea = s.units[s.players[other(p)].avatar]; r = !!at && !!ea && nearby(at.c).includes(ea.c); break; }
    case 'royaltyNearby': r = !!at && Object.values(s.units).some((u) => u.id !== self && !u.avatar && nearby(at.c).includes(u.c) && (/\b(?:king|queen|prince|princess)\b/i.test(cardOf(s, u.inst).name) || cardOf(s, u.inst).subtypes.includes('Royalty'))); break;
    case 'furthestForward': { if (!me) break; const row = (u: Unit) => (p === 0 ? -xy(u.c)[1] : xy(u.c)[1]); const mine = Object.values(s.units).filter((u) => u.owner === p); const best = Math.max(...mine.map(row)); r = row(me) === best && mine.filter((u) => row(u) === best).length === 1; break; }
    case 'attackedThisTurn': r = !!me && happened(s, 'attack').some((h) => h.unit === me.id); break;
    case 'castThisTurn': r = happened(s, 'cast').some((h) => h.p === p && !!h.card && (w.notEl ? !(s.cards[h.card].thresholds[w.notEl] > 0) : s.cards[h.card].thresholds[w.sub as Element] > 0)); break;
    case 'carrying': r = !!me && s.perms.some((m) => m.carrier === me.id); break;
    case 'adjacentWard': r = !!at && (Object.values(s.units).some((u) => u.owner === p && u.id !== self && warded(s, u) && sameRegion(s, u, at) && [at.c, ...orthAdjacent(at.c)].includes(u.c)) || [at.c, ...orthAdjacent(at.c)].some((c) => s.sites[c]?.owner === p && !!s.sites[c]?.ward)); break;
  }
  if (w.and && !condHolds(s, w.and, p, at, self)) return !!w.not && false;
  return w.not ? !r : r;
}
/** The squares a minion or artifact can be summoned or conjured to: sites its caster controls; any site for "may be summoned to any site";
 *  and, for a minion with Voidwalk, any void square (Codex "Voidwalk": such a minion can be summoned to void locations). */
export function summonCells(s: GameState, p: PlayerId, d: CardDef): number[] {
  const out: number[] = [];
  const texts = costlyCards(s) ? realmCards(s).flatMap((x) => x.d.effects.filter((e) => e.on === 'static' && e.castTo && needMet(s, x.p, e) && spellFits(e.castTo, d)).map((e) => ({ x, t: e.castTo! }))) : [];
  const any = s.players[p].castAny; const av = s.units[s.players[p].avatar];
  for (let c = 0; c < CELLS; c++) {
    const site = s.sites[c];
    if (texts.some(({ x, t }) => t.block && castToReaches(s, t, x, p, c))) continue; // "Players can't summon minions to this site …"
    { const w0 = d.effects.find((e) => e.castWhere)?.castWhere;
      if (w0 === 'avatar') { if (av && c === av.c) out.push(c); continue; }
      if (w0 === 'backRow' && xy(c)[1] !== (p === 0 ? ROWS - 1 : 0)) continue;
      if (w0 === 'corner' && !CORNERS.includes(c)) continue;
      if ((w0 === 'anyMinion' && Object.values(s.units).some((u) => !u.avatar && u.c === c)) || (w0 === 'anyCarrier' && s.perms.some((m) => m.kind === 'artifact' && m.carrier && s.units[m.carrier]?.c === c))
        || (w0 === 'onMortal' && Object.values(s.units).some((u) => !u.avatar && u.c === c && unitCard(s, u).subtypes.includes('Mortal')))) { out.push(c); continue; }
      if ((w0 === 'eliteSite' && site?.inst && ['Elite', 'Unique'].includes(cardOf(s, site.inst).rarity ?? '')) || (w0 === 'underAny' && site?.inst)) { out.push(c); continue; }
      if (texts.some(({ x, t }) => !t.block && castToReaches(s, t, x, p, c) && (t.voidwalk ? !site : !!site?.inst))) { out.push(c); continue; }
      if (any && any.turn === s.turn && d.type === 'Minion' && d.attack <= any.maxPower && site?.inst && !w0) { out.push(c); continue; } }
    if (d.effects.some((e) => e.onEnemyOccupied) && !(site?.owner === p && Object.values(s.units).some((u) => u.owner !== p && u.c === c))) continue; // "Must be cast to an allied site occupied by an enemy"
    const where = d.effects.find((e) => e.castWhere)?.castWhere;
    if (where === 'outerColumn' && ![0, COLS - 1].includes(xy(c)[0])) continue;
    if (where === 'cornerVoid') { if (!CORNERS.includes(c) || site) continue; out.push(c); continue; }
    if (where === 'submerged' && !(site?.owner === p && isWater(s, c))) continue;
    // "Can and must be cast to any location without allies nearby": any site, whoever controls it (a void only with Voidwalk, since the void banishes the rest: rulebook p12)
    if (where === 'waterSite') { if (site?.inst && isWater(s, c)) out.push(c); continue; } // "Can and must be cast to any water site"
    if (where === 'burrowed' && !(site?.owner === p && site.inst && !isWater(s, c))) continue; // burrowed: under a land site
    if (where === 'noEnemies' && site?.inst && !Object.values(s.units).some((u) => u.owner !== p && u.c === c)) { out.push(c); continue; } // "May be cast to any site without enemies"
    if (d.type === 'Minion' && site?.inst && !where && s.perms.some((m) => m.kind === 'aura' && m.owner === p && auraArea(m.c).includes(c) && cardOf(s, m.inst).effects.some((e) => e.on === 'static' && e.keyword === 'Summon minions here'))) { out.push(c); continue; } // Summoning Sphere
    if (where === 'noAlliesNearby') { if ((site || d.keywords.includes('Voidwalk')) && !Object.values(s.units).some((u) => u.owner === p && nearby(c).includes(u.c) && (u.r === 'surface' || !site))) out.push(c); continue; }
    if (d.type === 'Minion' && s.players[p].portals?.includes(c) && s.players[p].portalTurn !== s.turn && (site || d.keywords.includes('Voidwalk'))) { out.push(c); continue; } // Harbinger's squares
    if (site?.owner === p || (d.type === 'Minion' && ((site?.inst && allows(d, 'Summon to any site')) || (!site && d.keywords.includes('Voidwalk'))))) out.push(c);
  }
  // Jormungand ("occupies all outer locations"): only to a square on the realm's edge (Jacob, 2027-01-02; no primary source)
  if (d.type === 'Minion' && d.effects.some((e) => e.on === 'static' && e.keyword === 'Occupies all outer locations')) return out.filter((c) => OUTER_SET.has(c));
  return out;
}
/** Rulebook p28 "When Sites Move": a site moves only to a void; everything atop and under it goes with it (they
 *  are not considered to have moved), and anything in that void ends up atop the site. Here: nearby voids. */
export function siteMoveCells(s: GameState, from: number): number[] { return siteFixed(s, from) ? [] : nearby(from).filter((c) => c !== from && !s.sites[c]); }
/** A site that "can't be moved, destroyed, or modified" (Bedrock). */
export const siteFixed = (s: GameState, c: number) => { const st = s.sites[c]; return !!st?.inst && (cardOf(s, st.inst).effects.some((e) => e.on === 'static' && e.keyword === "Can't be moved, destroyed, or modified")
  || Object.values(s.units).some((u) => u.c === c && unitCard(s, u).effects.some((e) => e.on === 'static' && e.keyword === 'Fixes its site') && !isDisabled(s, u))); };
function moveSite(s: GameState, from: number, to: number) {
  for (const u of Object.values(s.units)) if (u.c === to) u.r = 'surface';
  for (const u of Object.values(s.units)) if (u.c === from) u.c = to;
  for (const m of s.perms) if (m.c === from && m.kind === 'artifact' && !m.carrier) m.c = to;
  s.sites[to] = s.sites[from]; s.sites[from] = null;
}
/** River Rapids: the Rivers connected to the River at c, sharing borders. */
export function riverRun(s: GameState, c: number): number[] {
  const river = (k: number) => { const st = s.sites[k]; return !!st?.inst && !st.trap && cardOf(s, st.inst).subtypes.some((x) => /^river$/i.test(x)); };
  if (!river(c)) return []; const seen = new Set([c]); const todo = [c];
  while (todo.length) { const k = todo.pop()!; for (const n of orthAdjacent(k)) if (!seen.has(n) && river(n)) { seen.add(n); todo.push(n); } }
  return [...seen];
}
/** Ersatz Platz: "You can play an Exceptional site from your collection here, banishing this site." */
function ersatzOk(s: GameState, p: PlayerId, inst: string, c: number): boolean {
  const st = s.sites[c]; if (!st?.inst || st.trap || st.owner !== p || siteSilenced(s, c) || !(s.players[p].collection ?? []).includes(inst)) return false;
  const d = cardOf(s, inst); return d.type === 'Site' && d.rarity === 'Exceptional' && cardOf(s, st.inst).effects.some((e) => e.keyword === 'Makes way for an Exceptional site');
}
/** Maze Minotaur: the enemy minotaur whose maze (the nine squares nearby it) this path would leave, if any. */
function mazeBlocks(s: GameState, u: Unit, path: Loc[]): Unit | undefined {
  if (!path.length || u.avatar || !poolHasKw(s, 'Maze')) return undefined;
  for (const w of Object.values(s.units)) { if (w.owner === u.owner || !has(s, w, 'Maze')) continue; const maze = nearby(w.c); let at = u.c;
    for (const to of path) { if (maze.includes(at) && !maze.includes(to.c)) return w; at = to.c; } }
  return undefined;
}
/** Two sites change places with everything at them (Atlas Wanderers, Baba Yaga's Hut); units are not considered to have moved (rulebook p28). */
function swapSites(s: GameState, a: number, b: number) {
  const ua = Object.values(s.units).filter((u) => u.c === a), ub = Object.values(s.units).filter((u) => u.c === b);
  const ma = s.perms.filter((m) => m.c === a && !m.carrier), mb = s.perms.filter((m) => m.c === b && !m.carrier);
  for (const u of ua) u.c = b; for (const u of ub) u.c = a; for (const m of ma) m.c = b; for (const m of mb) m.c = a;
  const st = s.sites[a]; s.sites[a] = s.sites[b]; s.sites[b] = st;
}
/** Where a site may change places to: an adjacent site, or (Baba Yaga's Hut) an empty site in your back row. */
export function siteSwapCells(s: GameState, e: Effect, c0: number, p: PlayerId): number[] {
  if (siteFixed(s, c0) || (e.swapWhere === 'backRowEmpty' && s.used?.[`hut:${s.sites[c0]?.inst}`] === s.turn)) return [];
  const ok = (c: number) => c !== c0 && !!s.sites[c]?.inst && !siteFixed(s, c);
  if (e.swapWhere === 'backRowEmpty') { const row = p === 0 ? ROWS - 1 : 0; return Array.from({ length: COLS }, (_, x) => cell(x, row)).filter((c) => ok(c) && !Object.values(s.units).some((u) => u.c === c) && !s.perms.some((m) => m.c === c && !m.carrier)); }
  return orthAdjacent(c0).filter(ok);
}
/** Allied warded units a player chose to break (Divine Lance), without repeats. */
function wardChain(s: GameState, p: PlayerId, ids?: string[]): string[] { return [...new Set(ids ?? [])].filter((id) => s.units[id]?.owner === p && warded(s, s.units[id])); }
/** The damage effect a chain repeats: the targeted damage before it on the card. */
export function chainBase(d: CardDef, idx: number[], i: number): number | undefined {
  return idx.slice(0, idx.indexOf(i)).reverse().find((k) => d.effects[k].op === 'damage' && d.effects[k].who === 'target' && !d.effects[k].ref);
}
/** The Black Plague / The Great Famine: the minions tied for weakest (or strongest) atop the affected sites. */
function cullTied(s: GameState, loc: Loc, extreme: 'weakest' | 'strongest'): Unit[] {
  const area = auraArea(loc.c, loc.one); const here = Object.values(s.units).filter((u) => !u.avatar && u.r === 'surface' && area.includes(u.c) && !!s.sites[u.c]?.inst);
  if (!here.length) return []; const ps = here.map((u) => power(s, u)); const best = extreme === 'weakest' ? Math.min(...ps) : Math.max(...ps);
  return here.filter((u) => power(s, u) === best);
}
/** Remove an aura or artifact from the realm (Codex "Dispel"): to its owner's cemetery. */
function dispelPerm(s: GameState, m: Permanent, why: string) {
  const i = s.perms.indexOf(m); if (i < 0) return; s.perms.splice(i, 1);
  s.players[Number(m.inst[0]) as PlayerId].cemetery.push(m.inst); log(s, `${cardOf(s, m.inst).name} is dispelled (${why}).`, null);
}
/** Auras with this always-on text whose area covers square c. */
function aurasOver(s: GameState, c: number, kw: string): Permanent[] {
  return s.perms.filter((m) => m.kind === 'aura' && m.wall === undefined && auraArea(m.c, m.one).includes(c) && cardOf(s, m.inst).effects.some((e) => e.on === 'static' && e.keyword === kw));
}
/** Walls on the border between two squares. */
const wallsBetween = (s: GameState, a: number, b: number) => s.perms.filter((m) => m.wall !== undefined && ((m.c === a && m.wall === b) || (m.c === b && m.wall === a)));
/** Does a wall stop this unit stepping between the surfaces of two squares? */
function wallStops(s: GameState, u: Unit, from: Loc, to: Loc): string | null {
  if (from.c === to.c || from.r !== 'surface' || to.r !== 'surface') return null;
  // Great Wall, Perilous Bridge: the site's top border (the edge away from its controller; Codex "Forward")
  if (!has(s, u, 'Airborne') && (poolHasKw(s, 'Top border stops enemy ground units') || poolHasKw(s, 'Top border stops ground units'))) for (const [a, b] of [[from.c, to.c], [to.c, from.c]]) { const st = s.sites[a];
    if (!st?.inst || st.owner === null || st.trap || forwardCells({ c: a, owner: st.owner }, 1)[0] !== b || siteSilenced(s, a)) continue; const fx = cardOf(s, st.inst).effects;
    if (fx.some((e) => e.keyword === 'Top border stops ground units') || (u.owner !== st.owner && fx.some((e) => e.keyword === 'Top border stops enemy ground units'))) return `${cardOf(s, st.inst).name}'s top border can't be crossed on the ground`; }
  if (!s.perms.some((m) => m.wall !== undefined)) return null;
  for (const m of wallsBetween(s, from.c, to.c)) for (const e of cardOf(s, m.inst).effects) {
    if (e.on !== 'static') continue;
    if (e.keyword === 'Wall: no ground crossing' && !has(s, u, 'Airborne')) return `${cardOf(s, m.inst).name} can't be crossed on the ground`;
    if (e.keyword === 'Wall: no small or Airborne minions' && !u.avatar && (has(s, u, 'Airborne') || power(s, u) <= (e.n ?? 2))) return `minions with Airborne or ${e.n ?? 2} or less power can't cross ${cardOf(s, m.inst).name}`;
  }
  return null;
}
/** What a wall does to a unit that has just stepped across it. */
function crossWalls(s: GameState, u: Unit, from: Loc, to: Loc) {
  if (from.c === to.c || from.r !== 'surface' || to.r !== 'surface') return;
  for (const m of wallsBetween(s, from.c, to.c)) for (const e of cardOf(s, m.inst).effects) {
    if (e.on !== 'static' || !s.units[u.id]) continue;
    if (e.keyword === 'Wall: burns' || (e.keyword === 'Wall: thorns' && u.owner !== m.owner && !has(s, u, 'Airborne'))) { log(s, `${unitCard(s, u).name} crosses ${cardOf(s, m.inst).name} and takes ${e.n ?? 1} damage.`, null); damageUnit(s, u, e.n ?? 1, false, { card: cardOf(s, m.inst) }); }
  }
}
/** Where an aura may be conjured: the top-left square of a 2×2 area, or the single square / site its text names. */
export function auraPlaces(s: GameState, p: PlayerId, d: CardDef): number[] {
  const at = d.effects.find((e) => e.auraAt)?.auraAt; const all = [...Array(CELLS).keys()];
  const rar = (c: number) => (s.sites[c]?.inst ? cardOf(s, s.sites[c]!.inst!).rarity ?? '' : null);
  switch (at) {
    case undefined: return all.filter((c) => xy(c)[0] <= COLS - 2 && xy(c)[1] <= ROWS - 2);
    case 'eliteSite': return all.filter((c) => ['Elite', 'Unique'].includes(rar(c) ?? '-'));
    case 'plainSite': return all.filter((c) => ['Ordinary', 'Exceptional'].includes(rar(c) ?? '-') || (rar(c) === '' ));
    case 'site': return all.filter((c) => !!s.sites[c]?.inst);
    case 'void': return all.filter((c) => !s.sites[c]);
    case 'siteNearby': { const from = castersFor(s, p, d).map((u) => u.c); return all.filter((c) => !!s.sites[c]?.inst && from.some((f) => nearby(f).includes(c))); }
    case 'border': return sitesOf(s, p);
  }
}
/** The squares an artifact or aura is at (an aura: its four). */
export function permCells(s: GameState, m: Permanent): number[] { return m.kind === 'aura' ? (m.wall !== undefined ? [] : auraArea(m.c, m.one)) : [m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c]; }
/** What effect `i` (who 'object') may choose: minions as for a target, and artifacts / auras in range. */
export function objectsFor(s: GameState, p: PlayerId, d: CardDef, i: number, origins: Loc[], self?: string): { units: string[]; perms: string[] } {
  const e = d.effects[i]; if (!e || e.who !== 'object') return { units: [], perms: [] };
  const kinds = e.kinds ?? ['minion'];
  const asTarget = { ...d, effects: d.effects.map((x, j) => (j === i ? { ...x, who: 'target' as const, only: (e.mine ? 'allyMinion' : 'minion') as Effect['only'] } : x)) };
  const units = kinds.includes('minion') && e.op !== 'ram' ? targetsFor(s, p, asTarget, i, origins, self) : [];
  const perms = e.op === 'ram' ? s.perms.filter((m) => origins.some((o) => (m.wall !== undefined ? [m.c, m.wall].includes(o.c) : m.kind === 'artifact' && cardOf(s, m.inst).subtypes.includes('Monument') && [o.c, ...orthAdjacent(o.c)].includes(m.c)))).map((m) => m.id)
    : s.perms.filter((m) => kinds.includes(m.kind) && (!e.mine || m.owner === p || Number(m.inst[0]) === p) && !(e.op === 'snatch' && cardOf(s, m.inst).subtypes.includes('Monument')) && !(e.op === 'snatch' && !!m.carrier && origins.some((o) => s.units[m.carrier!]?.c === o.c && s.units[m.carrier!]?.owner === p && (m.carrier === self || s.units[m.carrier!]?.avatar))) && origins.some((o) => permCells(s, m).some((c) => squareInRange(o.c, c, e.range)))).map((m) => m.id); // the caster does not snatch what it already holds
  const foeFirst = <X,>(xs: X[], mine: (x: X) => boolean) => [...xs.filter((x) => !mine(x)), ...xs.filter(mine)];
  return { units: e.mine ? units : foeFirst(units, (id) => s.units[id].owner === p), perms: e.mine ? perms : foeFirst(perms, (id) => s.perms.find((m) => m.id === id)!.owner === p) };
}
/** Where a displaced thing may land: one diagonal step (Codex "Teleport"). An aura's square is its top-left one. */
export function displaceCells(s: GameState, c?: Choice | null): number[] {
  const u = c?.target ? s.units[c.target] : undefined; const m = c?.perm ? s.perms.find((x) => x.id === c.perm) : undefined;
  const from = u ? u.c : m ? (m.kind === 'aura' ? m.c : permCells(s, m)[0]) : undefined; if (from === undefined) return [];
  const [x, y] = xy(from);
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([dx, dy]) => [x + dx, y + dy]).filter(([a, b]) => a >= 0 && b >= 0 && a < COLS && b < ROWS && (m?.kind !== 'aura' || (a <= COLS - 2 && b <= ROWS - 2)))
    .map(([a, b]) => cell(a, b)).filter((cl) => (u ? !!s.sites[cl] || !u.avatar : m?.kind === 'artifact' ? !!s.sites[cl] : true));
}
/** Units a chain may add next: valid targets nearby the previous one, not hit already. */
export function chainNext(s: GameState, p: PlayerId, d: CardDef, i: number, prev: string | undefined, used: (string | undefined)[]): string[] {
  const u = prev ? s.units[prev] : undefined; if (!u) return [];
  const asTarget = { ...d, effects: d.effects.map((x, j) => (j === i ? { ...x, who: 'target' as const } : x)) };
  return targetsFor(s, p, asTarget, i, [{ c: u.c, r: u.r }]).filter((x) => !used.includes(x));
}
/** Has the player the threshold an ability asks for ("(A)(A)(A) — …", rulebook p18)? */
export const needMet = (s: GameState, p: PlayerId, e: Effect) => !e.need || ELEMENTS.every((el) => thresholdOf(s, p)[el] >= (e.need![el] ?? 0));
/** Where an aura at top-left square `c` can go in one step: the joints next to its own, up, down, left or right. */
export function auraSteps(c: number): number[] { const [x, y] = xy(c); return [[x, y - 1], [x - 1, y], [x + 1, y], [x, y + 1]].filter(([a, b]) => a >= 0 && b >= 0 && a <= COLS - 2 && b <= ROWS - 2).map(([a, b]) => cell(a, b)); }
/** The four squares an aura at top-left square `c` covers (Codex "Casting Auras"). */
const AREA: number[][] = [];
export function auraArea(c: number, one?: boolean): number[] { if (one) return [c]; return AREA[c] ??= Object.freeze((() => { const [x, y] = xy(c); return [cell(x, y), cell(x + 1, y), cell(x, y + 1), cell(x + 1, y + 1)].filter((n) => n >= 0); })()) as number[]; } // shared and frozen: the grid doesn't change
const AURA_HERE: Partial<Record<Effect['who'], Effect['who']>> = { unitsHere: 'affected', minionsHere: 'affected', enemiesHere: 'affected', alliesHere: 'affected' };
/** Does a static effect of a card (at `at`, controlled by `p`, on unit `self` if it is one) reach unit u? */
const zoneImmobileCache = new WeakMap<object, boolean>();
/** Can anything make a unit Immobile because of where it stands (Quagmire: "units are Immobile while they occupy nearby sites")? */
function immobileZones(s: GameState): boolean {
  if (s.ongoing?.some((o) => o.fx.some((e) => e.keyword === 'Immobile'))) return true;
  let v = zoneImmobileCache.get(s.cards);
  if (v === undefined) { v = Object.values(s.cards).some((d) => d.effects.some((e) => e.on === 'static' && e.op === 'grant' && e.keyword === 'Immobile' && e.who !== 'self' && e.who !== 'bearer')); zoneImmobileCache.set(s.cards, v); }
  return v;
}
/** Would this unit be Immobile standing at `at`? A unit that walks into a Quagmire's area stops there
 *  (rulebook p21: each step is checked as it resolves). Read on a copy, so the per-state bonus memo of the real unit is not touched. */
export function stuckAt(s: GameState, u: Unit, at: Loc): boolean {
  if (!immobileZones(s)) return false;
  return has(s, { ...u, c: at.c, r: at.r }, 'Immobile');
}
/** Name of what leaves the Immobile area at a square, for the explanation: " (Quagmire)". */
function stuckBy(s: GameState, at: Loc): string {
  const o = s.ongoing?.find((x) => x.fx.some((e) => e.keyword === 'Immobile') && nearby(x.loc.c).includes(at.c));
  return o ? ` (${o.from})` : '';
}
function staticReaches(s: GameState, e: Effect, p: PlayerId, at: Loc, u: Unit, self?: string, bearer?: string): boolean {
  if ((e.only === 'minion' || e.only === 'allyMinion' || e.only === 'enemyMinion') && u.avatar) return false;
  if ((e.only === 'ally' || e.only === 'allyMinion') && u.owner !== p) return false;
  if ((e.only === 'enemy' || e.only === 'enemyMinion') && u.owner === p) return false;
  if (e.only === 'avatar' && !u.avatar) return false;
  if (e.sub?.length && (e.op === 'buff' || e.op === 'grant') && !(e.rawSub ? e.sub.some((x) => cardOf(s, u.inst).subtypes.some((y) => y.toLowerCase() === x.toLowerCase())) : subMatch(s, u, e.sub, p))) return false;
  if (e.other && u.id === self) return false;
  if (e.edgeRows && !([0, ROWS - 1].includes(xy(u.c)[1]) && !!s.sites[u.c]?.inst)) return false; // Ruler of Thul
  if (e.companion) { const me = self ? s.units[self] : undefined; const pal = me?.companion ? s.units[me.companion] : undefined; if (!me || !pal || (u.id !== me.id && u.id !== pal.id) || !(me.c === pal.c || orthAdjacent(me.c).includes(pal.c))) return false; }
  if (e.surface && u.r !== 'surface') return false; // "atop"
  if (e.evil && !isEvil(s, u)) return false;
  if (e.ofEl && !(unitCard(s, u).thresholds[e.ofEl] > 0)) return false;
  if (e.rarityOnly && cardOf(s, u.inst).rarity !== e.rarityOnly) return false;
  if (e.fromBearer && !bearer) return false;
  const here = u.c === at.c && (u.r === at.r || !!at.site), near = sameRegion(s, u, at) && nearby(at.c).includes(u.c); // p33: a site's "here" is its surface and subsurface
  const inArea = u.r === 'surface' && auraArea(at.c, at.one).includes(u.c);
  if (at.aura && AURA_HERE[e.who]) { // Codex "Here": for an aura, its four locations
    if (!inArea) return false;
    if (e.who === 'enemiesHere') return u.owner !== p; if (e.who === 'alliesHere') return u.owner === p; return true;
  }
  switch (e.who) {
    case 'affected': return inArea;
    case 'self': return u.id === self;
    case 'bearer': return u.id === bearer;
    case 'ownAvatar': return u.avatar && u.owner === p;
    case 'enemyAvatar': return u.avatar && u.owner !== p;
    case 'allAvatars': return u.avatar;
    case 'alliesHere': return here && u.owner === p;
    case 'enemiesHere': return here && u.owner !== p;
    case 'unitsHere': case 'minionsHere': return here;
    case 'alliesNearby': return near && u.owner === p;
    case 'enemiesNearby': return near && u.owner !== p;
    case 'unitsNearby': return near;
    case 'allyMinions': return !u.avatar && u.owner === p;
    case 'enemyMinions': return !u.avatar && u.owner !== p;
    case 'restHereFront': { // Codex "At Rest": minions not moving or acting right now; "in front" = one step forward (Codex "Forward")
      if (u.avatar || s.busy?.includes(u.id)) return false;
      const [x, y] = xy(at.c); const front = cell(x, y + (p === 0 ? -1 : 1));
      return (u.c === at.c && sameRegion(s, u, at)) || (u.c === front && u.r === at.r && sameRegion(s, u, { c: front, r: at.r }));
    }
    case 'nearbyAnyRegion': return nearby(at.c).includes(u.c);
    case 'restAdjacent': return !u.avatar && u.id !== self && !s.busy?.includes(u.id) && orthAdjacent(at.c).includes(u.c) && sameRegion(s, u, at);
    case 'minionsAbove': { const me = self ? s.units[self] : undefined; return !u.avatar && !!me && me.r === 'under' && u.c === me.c && u.r === 'surface'; }
    case 'allyUnits': return u.owner === p;
    case 'enemyUnits': return u.owner !== p;
    case 'alliesInBody': return u.owner === p && bodyOfKind(s, at.c, isWater(s, at.c) ? 'water' : 'land').includes(u.c) && regionOf(s, u) !== 'void';
    case 'allMinions': return !u.avatar;
    default: return false;
  }
}
/** "for each …" counts, measured from the card's own location. */
function countFor(s: GameState, per: NonNullable<Effect['per']>, d: CardDef, p: PlayerId, at: Loc, self?: string): number {
  const [x, y] = xy(at.c);
  switch (per.kind) {
    case 'bearerElements': { const b = self ? s.units[self] : undefined; void b; return 0; }
    case 'bearerMagicCast': return 0;
    case 'oppUniqueDead': return s.players[other(p)].cemetery.filter((i) => cardOf(s, i).type === 'Minion' && cardOf(s, i).rarity === 'Unique').length;
    case 'subHere': return Object.values(s.units).filter((u) => !u.avatar && u.r === 'surface' && (at.aura ? auraArea(at.c, at.one).includes(u.c) : u.c === at.c) && cardOf(s, u.inst).subtypes.some((y) => y.toLowerCase() === (per.sub ?? '').toLowerCase())).length;
    case 'sameNearby': { const nm0 = per.name ?? d.name; return Object.values(s.units).filter((u) => u.id !== self && countsAs(s, u, nm0) && sameRegion(s, u, at) && nearby(at.c).includes(u.c)).length; }
    case 'adjacentSites': return [at.c, ...orthAdjacent(at.c)].filter((c) => s.sites[c]?.inst).length;
    case 'nearbySites': return nearby(at.c).filter((c) => s.sites[c]?.inst && (!per.el || (per.el === 'water' ? isWater(s, c) : cardOf(s, s.sites[c]!.inst!).thresholds[per.el] > 0))).length;
    case 'wards': return Object.values(s.units).filter((u) => u.ward).length + s.sites.filter((st) => st?.ward).length;
    case 'deadSub': return s.players[p].cemetery.filter((i) => cardOf(s, i).type === 'Minion' && (!per.sub || cardOf(s, i).subtypes.includes(per.sub))).length;
    case 'sameInCemetery': return s.players[p].cemetery.filter((i) => cardOf(s, i).name === d.name).length;
    case 'voidsInRow': return [0, 1, 2, 3, 4].filter((cx) => !s.sites[cell(cx, y)]).length + 0 * x;
    case 'bodySites': return bodyOfKind(s, at.c, per.body ?? 'water').length;
  }
}
/** Codex "Can't be Modified": no abilities gained or lost, no Stealth or Ward marks, characteristics unchanged, can't be
 *  disabled, silenced, immobilized or transformed. "except by Wards" (Monks of Kobalsa) still allows a Ward. */
export function unmodifiable(d: CardDef): 'all' | 'wards' | null {
  const e = d.effects.find((x) => x.on === 'static' && (x.keyword === "Can't be modified" || x.keyword === "Can't be modified except by Wards"));
  return e ? (e.keyword === "Can't be modified" ? 'all' : 'wards') : null;
}
/** While a state is frozen (check / legalActions read it without changing it), each unit's bonus is worked out once. */
let bonusMemo: { s: GameState; m: WeakMap<Unit, Bonus>; q: WeakMap<Unit, Bonus> } | null = null;
export function bonus(s: GameState, u: Unit): Bonus {
  if (frozen === null && s.units[u.id] === u && !bonusStack.size) return readFrozen(s, () => bonus(s, u)); // working out a bonus only reads the state: its inner questions (threshold, silenced sites) are kept for that while
  if (frozen !== s || s.units[u.id] !== u || bonusStack.has(u.id)) return bonus0(s, u); // a unit asked about inside its own working-out gets a partial answer: not kept
  if (bonusMemo?.s !== s) bonusMemo = { s, m: new WeakMap(), q: new WeakMap() };
  // while silence is being worked out every unit reads as unsilenced, so those answers are kept apart (and are the same at any depth)
  const memo = silenceDepth ? bonusMemo.q : bonusMemo.m;
  let b = memo.get(u); if (!b) { b = bonus0(s, u); memo.set(u, b); }
  return b;
}
/** Units whose bonus is being worked out: a condition that asks about the same unit ("Lethal while Stealthed") sees only its own mods, not the always-on texts again. */
const bonusStack = new Set<string>();
function bonus0(s: GameState, u: Unit): Bonus {
  const b: Bonus = { atk: 0, def: 0, kws: [], range: 0 };
  const fixed = !!unmodifiable(unitCard(s, u));
  if (!fixed) for (const m of u.mods ?? []) { b.atk += m.atk; b.def += m.def; if (m.kw) b.kws.push(m.kw); }
  if (bonusStack.has(u.id)) return b;
  bonusStack.add(u.id); try { return bonusStatics(s, u, b, fixed); } finally { bonusStack.delete(u.id); }
}
type StaticSource = [CardDef, PlayerId, Loc, string | undefined, string | undefined];
let srcMemo: { s: GameState; v: StaticSource[] } | null = null;
/** The cards in play whose always-on text may reach a unit, with where each one is. Kept for one read-only pass (readFrozen). */
function staticSources(s: GameState, set: Set<string>): StaticSource[] {
  if (frozen === s && srcMemo?.s === s) return srcMemo.v;
  const out: StaticSource[] = [];
  for (const v of Object.values(s.units)) { const d = unitCard(s, v); if (set.has(d.id) && !d.keywords.includes('Disabled')) out.push([d, v.owner, v, v.id, undefined]); }
  for (const m of s.perms) { const d = cardOf(s, m.inst); if (set.has(d.id) && !permOff(s, m)) out.push([d, m.owner, { c: m.c, r: m.carrier ? s.units[m.carrier]?.r ?? 'surface' : 'surface', ...(m.kind === 'aura' ? { aura: true, ...(m.one ? { one: true } : {}) } : {}) }, undefined, m.carrier]); }
  for (let c = 0; c < CELLS; c++) { const st = s.sites[c]; if (!st?.inst || st.owner === null) continue; const d = cardOf(s, st.inst); if (set.has(d.id) && !siteSilenced(s, c)) out.push([d, st.owner, { c, r: 'surface', site: true }, undefined, undefined]); }
  if (frozen === s) srcMemo = { s, v: out };
  return out;
}
function bonusStatics(s: GameState, u: Unit, b: Bonus, fixed: boolean): Bonus {
  // Codex "Ongoing Effect": effects an ability left behind for a while ("Until your next turn, units are Immobile …")
  if (!fixed) for (const o of s.ongoing ?? []) for (const e of o.fx) if (staticReaches(s, { ...e, on: 'static' } as Effect, o.p, o.loc, u)) {
    if (e.op === 'buff') { b.atk += e.atk ?? 0; b.def += e.def ?? 0; } else if (e.op === 'grant' && e.keyword) b.kws.push(e.keyword);
  }
  const set = staticCards(s); if (!set.size) return b;
  const add = (d: CardDef, p: PlayerId, at: Loc, self?: string, bearer?: string) => {
    if (fixed && self !== u.id) return; // only its own text applies to it
    for (const e of d.effects) if (e.on === 'static' && staticReaches(s, e, p, at, u, self, bearer) && condHolds(s, e.when, p, at, self ?? bearer) && needMet(s, p, e)) {
      if (e.op === 'buff' && e.zeroPower) b.zero = true;
      else if (e.op === 'buff') { const k = !e.per ? 1 : e.per.kind === 'bearerElements' ? ELEMENTS.filter((el) => cardOf(s, u.inst).thresholds[el] > 0).length : e.per.kind === 'bearerMagicCast' ? happened(s, 'cast').filter((h) => h.unit === u.id && !!h.card && s.cards[h.card]?.type === 'Magic').length : countFor(s, e.per, d, p, at, self); b.atk += (e.atk ?? 0) * k; b.def += (e.def ?? 0) * k; b.range += e.rangePlus ?? 0; } else if (e.op === 'grant' && e.keyword) b.kws.push(e.keyword);
    }
  };
  for (const [d, p, at, self, bearer] of staticSources(s, set)) add(d, p, at, self, bearer);
  if (b.kws.includes('Unmodifiable otherwise')) return { atk: 0, def: 0, kws: b.kws.filter((k) => k === 'Silenced' || k === 'Unmodifiable otherwise'), range: 0 }; // Tabula Rasa: "silenced, can't be modified otherwise"
  return b;
}
let disabledDepth = 0;
/** What a card's own text says about being disabled, read once per card. */
const textCache = new WeakMap<CardDef, { never: boolean; shackled: boolean; outerbound: boolean }>();
function disableText(d: CardDef) {
  let t = textCache.get(d);
  if (!t) { t = { never: d.effects.some((e) => e.on === 'static' && e.who === 'self' && e.keyword === "Can't be disabled" && !e.when) || /(?:^|\n|,\s*)can'?t be disabled\b/i.test(d.rules.split('\n').find((l) => /^[^.]*,/.test(l) || l.length < 40) ?? ''),
    shackled: /^disabled until an adjacent spellcaster taps to release/im.test(d.rules), outerbound: /(?:^|\n|,\s*)Outerbound\b/.test(d.rules) }; textCache.set(d, t); }
  return t;
}
/** Squares on the realm's edge: the outer columns and rows (with a 5×4 realm, every square but the middle six). */
export const OUTER_CELLS: number[] = Array.from({ length: CELLS }, (_, c) => c).filter((c) => { const [x, y] = xy(c); return x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1; });

const outerCache = new WeakMap<CardDef, boolean>();
/** A unit on every outer location at once (Jormungand: "Occupies all outer locations safely"). Data-driven: the phrase
 *  reader turns that sentence into the static keyword 'Occupies all outer locations'. Silenced, it has lost it. */
export function occupiesOuter(s: GameState, u: Unit): boolean {
  if (u.avatar || !poolHasKw(s, 'Occupies all outer locations')) return false; const d = unitCard(s, u); let v = outerCache.get(d);
  if (v === undefined) { v = d.effects.some((e) => e.on === 'static' && e.keyword === 'Occupies all outer locations'); outerCache.set(d, v); } return v;
}
/** Is the unit at this square? Its own square; an outer-location unit is at every square on the realm's edge and nowhere else. */
export function isAt(s: GameState, u: Unit, c: number): boolean { if (u.c !== c && !OUTER_SET.has(c)) return false; return occupiesOuter(s, u) ? OUTER_SET.has(c) : u.c === c; }
const OUTER_SET = new Set<number>(OUTER_CELLS);
/** Every square a unit is at: its own; for an outer-location unit, every square on the realm's edge, site or void (never a middle one). */
/** The square a unit's own card is drawn on: its square, or for an outer-location unit pushed into the middle, the nearest edge square. */
export function shownCell(s: GameState, u: Unit): number {
  if (OUTER_SET.has(u.c) || !occupiesOuter(s, u)) return u.c; const [x, y] = xy(u.c);
  return OUTER_CELLS.reduce((b, c) => { const [cx, cy] = xy(c), [bx, by] = xy(b); return Math.abs(cx - x) + Math.abs(cy - y) < Math.abs(bx - x) + Math.abs(by - y) ? c : b; });
}
export function occupiedCells(s: GameState, u: Unit): number[] { return occupiesOuter(s, u) ? OUTER_CELLS : [u.c]; }
export function isDisabled(s: GameState, u: Unit): boolean {
  const card = unitCard(s, u); const k = card.keywords; const txt = disableText(card);
  if (u.mods?.some((m) => m.kw === "Can't be disabled") || txt.never) { if (!k.includes('Disabled')) return false; }
  if ((k.includes('Disabled') && !u.released) || (!u.released && txt.shackled) || (u.mods?.some((m) => m.kw === 'Disabled') && !unmodifiable(card))) return true;
  if (u.belly && s.units[u.belly]) return true; // swallowed
  if (u.carriedBy) { const c = s.units[u.carriedBy]; if (c && c.id !== u.id && carriesDisabled(s, c)) return true; } // Bodach Bogeyman, Hyperparasite
  if (u.caged) return true; // Cage of Sidrak
  if (u.ice) return true;
  if (!u.released && card.effects.some((e) => e.keyword === 'Sleeps until a Mortal or Beast dies nearby')) return true; // Hollow One
  if (txt.outerbound && !isOuter(u.c)) return true; // Codex "Outerbound"
  // disabled by another card's always-on text ("Other minions at rest here … are disabled")
  if (!u.avatar && disablers(s) && disabledDepth === 0) { disabledDepth++; try { if (bonus(s, u).kws.includes('Disabled')) return true; } finally { disabledDepth--; } }
  if (k.includes('Waterbound') && !isWater(s, u.c)) return true;
  if (k.includes('Landbound') && !isLand(s, u.c)) return true;
  return false;
}
/** The kinds of spellcaster a unit is: "Spellcaster" casts anything; "Spellcaster (fire)", "(earth+water)",
 *  "(not fire)", "(not Ordinary)" are limited (rulebook p34 "Spellcaster"; Codex "Spellcaster"). Avatars always are. */
export function casterKinds(s: GameState, u: Unit): string[] {
  if (silenced(s, u)) return []; // Codex "Silenced": can't cast spells
  if (u.avatar) return ['Spellcaster'];
  if (isDisabled(s, u)) return []; // rulebook p33 "Disabled": can't cast spells
  const d = unitCard(s, u); const out = new Set<string>();
  const own = d.effects.filter((e) => e.on === 'static' && e.op === 'grant' && e.who === 'self' && e.keyword?.startsWith('Spellcaster (')).map((e) => e.keyword!);
  own.forEach((k) => out.add(k));
  if (d.keywords.includes('Spellcaster') && !own.length) out.add('Spellcaster'); // the API lists a limited spellcaster's keyword as plain "Spellcaster"
  for (const m of u.mods ?? []) if (m.kw?.startsWith('Spellcaster')) out.add(m.kw);
  const b = anyStatic(s) ? bonus(s, u).kws : [];
  if (b.includes('Loses Spellcaster')) return [];
  for (const k of b) if (k === 'Spellcaster' || k.startsWith('Spellcaster (')) out.add(k);
  return [...out];
}
/** May a spellcaster of this kind cast card d? */
export function kindAllows(kind: string, d: CardDef): boolean {
  const m = kind.match(/^Spellcaster \((.+)\)$/); if (!m) return true;
  const not = m[1].match(/^not (.+)$/);
  if (not) return not[1] === 'Ordinary' ? d.rarity !== 'Ordinary' : !(d.thresholds[not[1] as Element] > 0);
  return m[1].split('+').some((el) => d.thresholds[el as Element] > 0);
}
export function has(s: GameState, u: Unit, kw: string): boolean {
  if (u.ice && (kw === "Can't be targeted by magic" || kw === "Can't be damaged by magic")) return true; // Thing in the Ice
  if ((kw === "Can't be targeted by magic" || kw === "Can't be damaged by magic") && inArcade(s, u)) return true; // Arcade of Bones
  if (kw === 'Spellcaster') return casterKinds(s, u).length > 0;
  if (kw === 'Immobile' && (u.mods?.some((m) => m.kw === "Can't be immobilized") || unitCard(s, u).effects.some((e) => e.on === 'static' && e.who === 'self' && e.keyword === "Can't be immobilized"))) return false;
  if (kw === 'Voidwalk' && occupiesOuter(s, u) && OUTER_SET.has(u.c)) return true; // Jormungand: "occupies all outer locations safely", the void there included
  if (isDisabled(s, u)) return false;
  const b = anyStatic(s) ? bonus(s, u).kws : null;
  if (b?.includes('Loses ' + kw)) return false; // "All other minions lose Airborne"
  if (unitCard(s, u).keywords.includes(kw) || u.mods?.some((m) => m.kw === kw)) return true;
  if (b?.includes(kw)) return true;
  // rulebook p28: a carrier's Airborne, Burrowing, Submerge or Voidwalk is conferred on the units it carries
  if (u.carriedBy && CONFERRED.includes(kw)) { const c = s.units[u.carriedBy]; if (c && c.id !== u.id && !c.carriedBy) return has(s, c, kw); }
  if (kw === 'Immobile' && carryRule(s, u)?.stays && carriedUnits(s, u).length) return true; // Hyperparasite: can't move while carrying
  return false;
}
const CONFERRED = ['Airborne', 'Burrowing', 'Submerge', 'Voidwalk'];
export const hasStealth = (s: GameState, u: Unit) => !u.stealthLost && has(s, u, 'Stealth');
/** Ranged X: printed, or given ("Bearer has Ranged 3"). 0 = not ranged. */
export function rangedOf(s: GameState, u: Unit): number {
  const base = !has(s, u, 'Ranged') && !unitCard(s, u).ranged ? givenNumber(s, u, 'Ranged') : Math.max(unitCard(s, u).ranged, givenNumber(s, u, 'Ranged'), has(s, u, 'Ranged') ? 1 : 0);
  return base > 0 && anyStatic(s) ? base + bonus(s, u).range : base;
}
/** The number on a keyword given by a static ability (Ranged 3, Movement +7). */
function givenNumber(s: GameState, u: Unit, kw: string): number {
  let n = 0; const set = staticCards(s); if (!set.size) return 0;
  const look = (d: CardDef, p: PlayerId, at: Loc, self?: string, bearer?: string) => { for (const e of d.effects) if (e.on === 'static' && e.op === 'grant' && e.keyword === kw && e.n && staticReaches(s, e, p, at, u, self, bearer)) n = Math.max(n, e.n); };
  for (const v of Object.values(s.units)) { const d = unitCard(s, v); if (set.has(d.id)) look(d, v.owner, v, v.id); }
  for (const m of s.perms) { const d = cardOf(s, m.inst); if (set.has(d.id)) look(d, m.owner, { c: m.c, r: 'surface' }, undefined, m.carrier); }
  return n;
}
/** A card in hand that may be put somewhere unusual ("May be summoned to any site", "You may play this site to any corner"). */
const allows = (d: CardDef, what: string) => d.effects.some((e) => e.on === 'static' && e.op === 'grant' && e.keyword === what);
export const summoningSick = (s: GameState, u: Unit) => !u.avatar && u.enteredTurn === s.turn && !has(s, u, 'Charge');
export function unitsAt(s: GameState, l: Loc): Unit[] { return Object.values(s.units).filter((u) => (u.c === l.c || (l.r === 'surface' && OUTER_SET.has(l.c))) && u.r === l.r && isAt(s, u, l.c)); }
export function power(s: GameState, u: Unit): number { const d = unitCard(s, u); if (u.mods?.length || anyStatic(s)) { const b = bonus(s, u); return b.zero ? 0 : Math.max(0, d.attack + b.atk); } return Math.max(0, d.attack); }
/** Extra steps: Movement +X on the card plus any given this turn. */
export const moveOf = (s: GameState, u: Unit) => unitCard(s, u).movement + (u.mods ?? []).reduce((n, m) => n + (m.move ?? 0), 0) + givenNumber(s, u, 'Movement');
/** The power used when an effect compares or checks power ("weaker", "with 3 or less power", "3 or more power"):
 *  for a split-power minion the average of its attack and defense power, rounded down (Codex "Split Power";
 *  rulebook p35 "Stronger … Weaker"). Strikes still use attack power and dying still uses defense power (p23). */
export function powerValue(s: GameState, u: Unit): number {
  const d = unitCard(s, u); const a = power(s, u);
  return d.attack === d.defense ? a : Math.floor((a + defenseOf(s, u)) / 2);
}
export function defenseOf(s: GameState, u: Unit): number { const d = unitCard(s, u); return Math.max(0, d.defense + (u.mods?.length || anyStatic(s) ? bonus(s, u).def : 0)); }

function rand(s: GameState): number {
  let t = (s.rng += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** One random outcome out of n, determined by player p ("you" in the effect that does it); val(i) is how good outcome i is for p.
 *  Kythera Mechanism: "Bearer's controller determines all random outcomes". Black Cat: its controller determines the opponent's.
 *  Lucky Charm: "Whenever you would determine an outcome at random, determine it an extra time and choose one."
 *  A player who determines an outcome takes the one best for them by val; with no val the outcome stays random. */
export function randPick(s: GameState, n: number, p: PlayerId | null, val?: (i: number) => number): number {
  const roll = () => Math.floor(rand(s) * n);
  if (n <= 1 || p === null || !val || !(poolHasKw(s, 'Determines all random outcomes') || poolHasKw(s, "Determines opponent's random outcomes") || poolHasKw(s, 'Lucky charm'))) return roll();
  const bearerOwner = (kw: string) => s.perms.filter((m) => m.carrier && s.units[m.carrier] && !permOff(s, m) && cardOf(s, m.inst).effects.some((e) => e.keyword === kw)).map((m) => s.units[m.carrier!].owner);
  const kyth = bearerOwner('Determines all random outcomes');
  const cat = Object.values(s.units).filter((u) => u.owner !== p && !isDisabled(s, u) && unitCard(s, u).effects.some((e) => e.keyword === "Determines opponent's random outcomes")).map((u) => u.owner);
  const who = kyth.length ? kyth[0] : cat.length ? cat[0] : undefined;
  const score = (i: number) => (who === undefined || who === p ? val(i) : -val(i));
  if (who !== undefined) { let best = 0; for (let i = 1; i < n; i++) if (score(i) > score(best)) best = i; log(s, `${pname(who)} determines the random outcome.`, who); return best; }
  if (bearerOwner('Lucky charm').includes(p)) { const a = roll(), b = roll(); const k = val(b) > val(a) ? b : a; if (a !== b) log(s, `${pname(p)} determines it twice and chooses one (Lucky Charm).`, p); return k; }
  return roll();
}
export function shuffle<T>(s: GameState, a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand(s) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
/** Remember something that happened, for cards that ask about this turn or the last ones. */
function note(s: GameState, h: Omit<Hist, 't'>) { s.hist = [...(s.hist ?? []), { t: s.turn, ...h }]; }
/** The steps a unit can take along the squares chosen, in order, up to n of them: each to an adjacent square on the same level (rule cluster step-strike). */
export function stepPath(s: GameState, u: Unit, cells: number[], n: number): Loc[] {
  const out: Loc[] = []; let at: Loc = { c: u.c, r: u.r };
  for (const c0 of cells.slice(0, n)) { const to: Loc = { c: c0, r: u.r === 'surface' || !s.sites[c0] ? 'surface' : u.r }; if (!orthAdjacent(at.c).includes(c0) || c0 === at.c || !stepOk(s, u, at, to)) break; out.push(to); at = to; }
  return out;
}
/** A Document: an artifact of that kind (Book Burners). */
export const isDocument = (s: GameState, inst: string) => cardOf(s, inst).subtypes.some((x) => /^document$/i.test(x));
/** A unit of this name, or one that "counts as" it (Moonsong Talagelum: "Counts as a Grey Wolves"). */
export const countsAs = (s: GameState, u: Unit, name: string) => { const d = unitCard(s, u); return d.name === name || d.effects.some((e) => e.on === 'static' && e.keyword === `Counts as ${name}`); };
/** Squares next to a site where Imperial Road lets a site be played: void or Rubble, not marked against sites. */
export function roadCells(s: GameState, c: number): number[] { return orthAdjacent(c).filter((x) => x !== c && (!s.sites[x] || !s.sites[x]!.inst) && !siteMark(s, x, 'No sites here')); }
/** The minions given up to help cast a spell that are allowed (rule cluster feed-cost): allied minions at its summoning location or anywhere, minion cards in hand or cemetery. */
function feedOf(s: GameState, p: PlayerId, e: Effect, f: NonNullable<typeof curFeed>): { units: Unit[]; cards: string[] } {
  const from = e.feed!.from; const pl = s.players[p];
  const units = [...new Set(f.ch?.units ?? [])].map((id) => s.units[id]).filter((u): u is Unit => !!u && !u.avatar && u.owner === p && (from.includes('realm') || (from.includes('here') && f.at !== undefined && u.c === f.at)));
  const cards = [...new Set(f.ch?.cards ?? [])].filter((k) => k !== f.inst && cardOf(s, k).type === 'Minion' && ((from.includes('hand') && pl.hand.includes(k)) || (from.includes('cemetery') && pl.cemetery.includes(k))));
  return { units, cards };
}
const feedFor = (s: GameState, a: Action): typeof curFeed => { if (a.t !== 'cast') return undefined; const d = cardOf(s, a.inst); const xi = d.effects.some((e) => e.op === 'castRule' && e.costIs === 'x') ? d.effects.findIndex((e) => e.x) : -1; if (xi >= 0) return { d: d.id, ch: a.choices?.[xi] ?? undefined, at: a.c, inst: a.inst }; const i = d.effects.findIndex((e) => e.op === 'castRule' && (!!e.feed || !!e.orDiscard)); return i < 0 ? undefined : { d: d.id, ch: a.choices?.[i] ?? undefined, at: a.c, inst: a.inst }; };
/** Squares a chess knight's move from c (Flanking Maneuver). */
export function knightCells(c: number): number[] { const [x, y] = xy(c); return [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]].map(([dx, dy]) => cell(x + dx, y + dy)).filter((v) => v >= 0); }
/** Edge of the World: "Must always be adjacent to the void" (rule cluster edge-void). Why a site can't go to c, or ''. */
function edgeBlocks(s: GameState, d: CardDef, c: number): string {
  const voidNear = (c0: number, filled: number) => orthAdjacent(c0).some((x) => x !== filled && !s.sites[x]);
  if (allows(d, 'Next to the void') && !voidNear(c, c)) return `${d.name} must always be adjacent to the void.`;
  const edge = s.sites[c] ? undefined : orthAdjacent(c).find((x) => s.sites[x]?.inst && !s.sites[x]!.trap && !siteSilenced(s, x) && allows(cardOf(s, s.sites[x]!.inst!), 'Next to the void') && !voidNear(x, c));
  return edge !== undefined ? `${cardOf(s, s.sites[edge]!.inst!).name} must always be adjacent to the void: this would fill its last one.` : '';
}
/** Units still in the realm that killed one of p's allies last turn (Codex "Kill Credit"). */
export function killersOf(s: GameState, p: PlayerId): Unit[] {
  const ids = new Set(happened(s, 'death', s.turn - 1).filter((h) => h.p === p && h.killer && h.killerOwner !== p).map((h) => h.killer!));
  return [...ids].map((i) => s.units[i]).filter((u): u is Unit => !!u && u.owner !== p);
}
export const happened = (s: GameState, k: Hist['k'], turn = s.turn) => (s.hist ?? []).filter((h) => h.k === k && h.t === turn);
let curOffer: Offer | undefined; // the special terms of the card being cast right now
/** The terms on which player p may cast card `inst` from outside their hand right now, if any. */
function offerFor(s: GameState, p: PlayerId, inst: string): Offer | undefined {
  const o = s.offers?.find((x) => x.inst === inst && x.p === p && (x.keep ? s.active === p : x.turn === s.turn) && (!x.by || !!s.units[x.by]) && (!x.perm || s.perms.some((m) => m.id === x.perm)));
  if (o) return o;
  // standing permissions to cast from the top of a spellbook (Cradle of Etherrum, Doomsday Cult)
  if (s.players[p].spellbook[0] !== inst || !poolHasTop(s) || s.active !== p) return undefined;
  const d = cardOf(s, inst);
  for (const x of realmCards(s)) for (const e of x.d.effects) { const t = e.castTop; if (!t || e.on !== 'static' || (t.who === 'you' && x.p !== p) || !spellFits(t, d)) continue;
    return { inst, p, turn: s.turn, from: x.d.name, ...(t.here ? { here: x.cells[0] } : {}), ...(t.less ? { less: t.less } : {}) }; }
  return undefined;
}
const topCache = new WeakMap<object, boolean>();
function poolHasTop(s: GameState): boolean { let v = topCache.get(s.cards); if (v === undefined) { v = Object.values(s.cards).some((d) => d.effects.some((e) => e.castTop && e.on === 'static')); topCache.set(s.cards, v); } return v; }
/** Take a card out of whatever zone it is in (hand, a cemetery, a spellbook, a collection). */
function leaveZone(s: GameState, inst: string) {
  for (const pl of s.players) { for (const z of ['hand', 'cemetery', 'spellbook', 'atlas'] as const) { const i = pl[z].indexOf(inst); if (i >= 0) { pl[z].splice(i, 1); return; } }
    const ci = pl.collection?.indexOf(inst) ?? -1; if (ci >= 0) { pl.collection!.splice(ci, 1); return; } }
}
let enteredFromVoid = false; // the unit whose entering is being reacted to came out of the void
let subjectNow: Unit | undefined; // the other unit of the event being reacted to (the victim of a kill)
let arrivedCast = false; // the minion whose arrival is being reacted to was cast from hand
let curFeed: { d: string; ch?: Choice; at?: number; inst: string } | undefined; // the minions given up to help cast the spell being checked or paid for (rule cluster feed-cost)
let killerNow: Unit | undefined; // the unit whose damage is killing, while killUnit runs (Codex "Kill Credit")
function log(s: GameState, text: string, p: PlayerId | null = s.active, manual = false) {
  s.log.push(manual ? { turn: s.turn, p, text, manual } : { turn: s.turn, p, text });
  if (s.log.length > 400) s.log.splice(0, s.log.length - 400);
}
const pname = (p: PlayerId) => `P${p + 1}`;

export function clone(s: GameState): GameState {
  const units: Record<string, Unit> = {};
  for (const k in s.units) { const u = s.units[k]; const c = units[k] = u.mods ? { ...u, mods: u.mods.slice() } : { ...u }; if (u.corners) c.corners = u.corners.slice(); if (u.spent) c.spent = u.spent.slice(); if (u.parts) c.parts = u.parts.map((x) => ({ ...x })); }
  return {
    ...s,
    players: s.players.map((p) => ({ ...p, spellbook: p.spellbook.slice(), atlas: p.atlas.slice(), hand: p.hand.slice(), cemetery: p.cemetery.slice(), ...(p.collection ? { collection: p.collection.slice() } : {}), ...(p.died ? { died: { ...p.died, insts: p.died.insts.slice() } } : {}) })) as [PlayerState, PlayerState],
    sites: s.sites.map((x) => (x ? { ...x } : null)),
    units,
    perms: s.perms.map((p) => (p.visited ? { ...p, visited: p.visited.slice() } : { ...p })),
    pending: s.pending ? { ...s.pending, loc: { ...s.pending.loc }, target: s.pending.target ? { ...s.pending.target } : null } : null,
    log: s.log.slice(),
    ...(s.queue ? { queue: s.queue.map((q) => ({ ...q, fx: q.fx.slice() })) } : {}),
    ...(s.used ? { used: { ...s.used } } : {}),
    ...(s.ongoing ? { ongoing: s.ongoing.slice() } : {}),
    // pushed to in place, so each copy needs its own (a shared list let one line of AI search leak into the real game)
    ...(s.offers ? { offers: s.offers.slice() } : {}),
    ...(s.stolen ? { stolen: s.stolen.slice() } : {}),
    ...(s.mirror ? { mirror: { ...s.mirror } } : {}),
    ...(s.links ? { links: s.links.slice() } : {}),
    ...(s.marks ? { marks: s.marks.slice() } : {}),
    ...(s.busy ? { busy: s.busy.slice() } : {}),
    ...(s.floods ? { floods: s.floods.map((f) => ({ ...f })) } : {}), // entries move with a shifted realm, in place
    ...(s.usedGame ? { usedGame: { ...s.usedGame } } : {}),
    ...(s.gone ? { gone: { ...s.gone } } : {}),
    ...(s.goneAt ? { goneAt: { ...s.goneAt } } : {}),
  };
}

// ---------- setup ----------
/** `stacked`: keep each spellbook and atlas in the order the deck list gives (top card first) instead of shuffling them,
 *  for the story tutorial, whose decks are arranged to bring out one rule at a time. */
export function createGame(cards: Record<string, CardDef>, decks: [DeckList, DeckList], seed: number, first?: PlayerId, opts?: { stacked?: boolean }): GameState {
  const s: GameState = {
    cards, inst: {}, seed, rng: seed | 0, turn: 0, active: 0, first: 0, phase: 'mulligan', winner: null,
    players: [null!, null!], sites: Array(CELLS).fill(null), units: {}, perms: [], pending: null, nextId: 1, log: [],
  };
  ([0, 1] as PlayerId[]).forEach((p) => {
    const d = decks[p];
    const mk = (ids: string[], tag: string) => ids.map((id, i) => { const k = `${p}${tag}${i}`; s.inst[k] = id; return k; });
    const av = `${p}av`; s.inst[av] = d.avatar;
    const unitId = `u${s.nextId++}`;
    s.units[unitId] = { id: unitId, inst: av, owner: p, c: AVATAR_START[p], r: 'surface', tapped: false, damage: 0, enteredTurn: 0, avatar: true, stealthLost: false, lance: false, ...(cards[d.avatar]?.keywords.includes('Ward') ? { ward: true } : {}) };
    const pl: PlayerState = {
      life: cards[d.avatar]?.life || 20, deathsDoor: false, ddTurn: -1, mana: 0,
      spellbook: opts?.stacked ? mk(d.spellbook, 's') : shuffle(s, mk(d.spellbook, 's')), atlas: opts?.stacked ? mk(d.atlas, 'a') : shuffle(s, mk(d.atlas, 'a')), hand: [], cemetery: [], avatar: unitId, mulliganDone: false,
      ...(d.collection?.length ? { collection: mk(d.collection, 'k') } : {}),
    };
    { const txt = cards[d.avatar]?.rules ?? ''; let nA = 3, nS = 3; let w: RegExpMatchArray | null; // opening hands the Avatar's own text changes
      if ((w = txt.match(/start the game with (\d+) spells in hand/i))) nS = +w[1];
      if (/draw no sites during setup/i.test(txt)) nA = 0;
      if (/start with only two spells and two sites in hand/i.test(txt)) { nA = 2; nS = 2; }
      if (/you have no atlas, but your spellbook may contain sites, and you start with seven cards/i.test(txt)) { pl.spellbook = shuffle(s, [...pl.spellbook, ...pl.atlas]); pl.atlas = []; nA = 0; nS = 7; }
      if (/before setup, set aside a unique dragon/i.test(txt)) { const pick = (xs: string[]) => xs.filter((k) => { const c = cards[s.inst[k]]; return c?.rarity === 'Unique' && c.type === 'Minion' && c.subtypes.includes('Dragon'); }).sort((a, b) => cards[s.inst[b]].cost - cards[s.inst[a]].cost)[0]; // Dragonlord: from the collection, else the spellbook (a reading: no primary source)
        const k = pick(pl.collection ?? []) ?? pick(pl.spellbook); if (k) { if (pl.collection?.includes(k)) pl.collection = pl.collection.filter((x) => x !== k); else pl.spellbook = pl.spellbook.filter((x) => x !== k); pl.aside = k; } }
      pl.hand.push(...pl.atlas.splice(0, nA), ...pl.spellbook.splice(0, nS)); }
    // Harbinger: "On setup, determine three random squares." (the card's own text; the Codex has no entry for it yet)
    if (/on setup, determine three random squares/i.test(cards[d.avatar]?.rules ?? '')) { const sq: number[] = []; while (sq.length < 3) { const c = Math.floor(rand(s) * CELLS); if (!sq.includes(c)) sq.push(c); } pl.portals = sq; }
    s.players[p] = pl;
  });
  s.first = first ?? (rand(s) < 0.5 ? 0 : 1);
  s.active = s.first;
  log(s, `${pname(s.first)} goes first. Each player may take one mulligan.`, null);
  return s;
}

/** Who physically makes the decision now: the actor, unless the other player controls them this turn (Courtesan Thaïs). */
export function decider(s: GameState): PlayerId { const a = actor(s); return s.possessed === a ? other(a) : a; }

/** Whose decision it is right now. */
export function actor(s: GameState): PlayerId {
  if (s.pending) return s.pending.by;
  if (s.queue?.length) return s.queue[0].by;
  if (s.phase === 'mulligan') return s.players[s.first].mulliganDone ? other(s.first) : s.first;
  return s.active;
}

function startTurn(s: GameState, p: PlayerId) {
  if (s.phase === 'over') return; // the game ended during the turn's end (an end-of-turn death): no next turn
  s.turn++; s.active = p;
  delete s.possessed; if (s.possess?.includes(p)) { s.possessed = p; s.possess = s.possess.filter((q) => q !== p); if (!s.possess.length) delete s.possess; log(s, `${pname(other(p))} controls ${pname(p)} this turn.`, p); }
  delete s.players[p].named;
  if (s.links) { s.links = s.links.filter((l) => l.turn >= s.turn); if (!s.links.length) delete s.links; }
  for (const c0 of markedSites(s, 'Wedding', p)) { const here = Object.values(s.units).filter((u) => u.c === c0 && u.owner === p).map((u) => unitCard(s, u).name); if (here.some((n) => /\bArthur\b/.test(n)) && here.some((n) => /\bGuinevere\b/.test(n))) { log(s, `Arthur and Guinevere start the turn at ${cardOf(s, s.sites[c0]!.inst!).name}.`, null); win(s, p); return; } }
  if (poolHasKw(s, 'Warden')) { // Tombstone Wardens: a minion on its controller's opponent's turns, an artifact on its controller's own
    for (const m of s.perms.filter((x) => x.kind === 'artifact' && !x.carrier && x.owner !== p && cardOf(s, x.inst).effects.some((e) => e.keyword === 'Warden'))) { s.perms.splice(s.perms.indexOf(m), 1); const id = `u${s.nextId++}`; s.units[id] = { id, inst: m.inst, owner: m.owner, c: m.c, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn - 1, avatar: false, stealthLost: false, lance: false, warden: true }; log(s, `${cardOf(s, m.inst).name} wakes: a 5 power Angel Automaton with Airborne this turn.`, null); }
    for (const u of Object.values(s.units).filter((x) => x.warden && x.owner === p)) { delete s.units[u.id]; for (const m of s.perms) if (m.carrier === u.id) { delete m.carrier; m.c = u.c; } s.perms.push({ id: `p${s.nextId++}`, inst: u.inst, owner: u.owner, c: u.c, kind: 'artifact' }); log(s, `${cardOf(s, u.inst).name} is a monument again.`, null); } }
  delete s.players[p].shieldWall;
  if (s.players[p].feigned) { delete s.players[p].feigned; if (s.players[p].life > 0) { s.players[p].deathsDoor = false; log(s, `${pname(p)} is no longer on Death's Door.`, p); } }
  if (s.players[p].skipTurn) { delete s.players[p].skipTurn; log(s, `Turn ${s.turn} — ${pname(p)} skips this turn.`, p); startTurn(s, other(p)); return; }
  if (s.hist) s.hist = s.hist.filter((h) => h.t >= s.turn - 2);
  if (s.offers) { s.offers = s.offers.filter((o) => (o.keep ? (!o.by || !!s.units[o.by]) && (!o.perm || s.perms.some((m) => m.id === o.perm)) : o.turn >= s.turn)); if (!s.offers.length) delete s.offers; }
  for (const q of [0, 1] as PlayerId[]) { const ms = s.players[q].costMods; if (ms) { const keep = ms.filter((m) => !(m.turn !== undefined && m.turn < s.turn) && !(m.theirTurn && q !== p && s.turn - 1 > (m.after ?? 0))); if (keep.length) s.players[q].costMods = keep; else delete s.players[q].costMods; } }
  for (const u of Object.values(s.units)) if (u.owner === p && u.constrict) { const v = s.units[u.constrict]; delete u.constrict; // Tringh Constrictor: "The next time this would untap, it instead kills that minion if it's still constricted"
    if (v && v.carriedBy === u.id && v.mods?.some((m) => m.kw === 'Constricted')) { u.noUntap = true; log(s, `${unitCard(s, u).name} crushes ${unitCard(s, v).name}.`, p); killUnit(s, v); } }
  for (const u of Object.values(s.units)) if (u.owner === p) { if (u.tapped && has(s, u, "Can't untap")) { log(s, `${unitCard(s, u).name} can't untap.`, p); continue; } if (u.noUntap) { delete u.noUntap; log(s, `${unitCard(s, u).name} does not untap this time.`, p); } else u.tapped = false; }
  for (const m of s.perms) if (m.owner === p) m.tapped = false;
  for (const st of s.sites) if (st?.owner === p) st.tapped = false;
  if (s.ongoing?.length) { s.ongoing = s.ongoing.filter((o) => o.next !== p); if (!s.ongoing.length) delete s.ongoing; }
  if (s.floods) { s.floods = s.floods.filter((f) => f.turn >= s.turn); if (!s.floods.length) delete s.floods; }
  delete s.gone; delete s.goneAt;
  for (const st of s.sites) if (st?.silenced?.next === p || (st?.silenced?.while !== undefined && !s.units[st.silenced.while])) delete st.silenced; // rulebook p16 Start Phase: "Until next turn" effects end
  for (const u of Object.values(s.units)) if (u.mods?.some((m) => m.next === p)) { u.mods = u.mods.filter((m) => m.next !== p); if (!u.mods.length) delete u.mods; }
  s.players[p].mana = s.players[p].income = manaIncome(s, p);
  for (const u of Object.values(s.units)) if (u.dream?.p === p) { const dr = u.dream; delete u.dream; const dq = cardOf(s, dr.inst); const fx = dq.effects.map((x, k) => [x, k] as const).filter(([x]) => x.on === 'asked').map(([, k]) => k);
    if (fx.length && (dr.always || u.mods?.some((m) => m.kw === 'Asleep'))) (s.queue ??= []).push({ id: `q${s.nextId++}`, by: p, inst: dr.inst, fx, loc: { c: u.c, r: u.r }, subject: u.id }); }
  if (s.players[p].peace) { if (s.players[p].peace!.turn === undefined) s.players[p].peace!.turn = s.turn; else delete s.players[p].peace; }
  if (s.players[p].owed) { log(s, `${pname(p)} gains ${s.players[p].owed} mana paid as a toll.`, p); s.players[p].mana += s.players[p].owed!; delete s.players[p].owed; }
  if ((s.phase as string) === 'over') return; // something at the start of the turn ended the game (a kill, a life loss)
  if (s.turn === 1) { s.phase = 'main'; log(s, `Turn 1 — ${pname(p)}. The first player skips the draw.`); fireAll(s, p, 'startTurn'); return; }
  const pl = s.players[p];
  if (!pl.spellbook.length && !pl.atlas.length) { log(s, `${pname(p)} must draw from an empty deck and loses.`); win(s, other(p)); return; }
  s.phase = 'draw';
  log(s, `Turn ${s.turn} — ${pname(p)}.`);
  fireAll(s, p, 'startTurn');
}
function win(s: GameState, p: PlayerId) { s.winner = p; s.phase = 'over'; s.pending = null; log(s, `${pname(p)} wins.`, null); }

// ---------- life, damage, death ----------
function sanctuary(s: GameState, p: PlayerId) { const at = markedSites(s, 'Sanctuary', p)[0]; const av = s.units[s.players[p].avatar]; if (at === undefined || !av) return; av.c = at; av.r = 'surface'; av.ward = true; log(s, `${pname(p)}'s Avatar flees to ${cardOf(s, s.sites[at]!.inst!).name} and gains Ward.`, null); }
function damageAvatar(s: GameState, p: PlayerId, n: number) {
  if (n <= 0 || s.phase === 'over') return;
  const pl = s.players[p];
  if (pl.deathsDoor) {
    if (pl.ddTurn === s.turn) { log(s, `${pname(p)}'s Avatar is at death's door and immune to damage this turn.`, null); return; }
    if (!pl.altarUsed) { const meat = markedSites(s, 'Altar', p).flatMap((c0) => Object.values(s.units).filter((u) => !u.avatar && u.owner === p && u.c === c0 && u.r === 'surface')).sort((a, b) => power(s, a) - power(s, b))[0];
      if (meat) { pl.altarUsed = true; log(s, `${pname(p)} sacrifices ${unitCard(s, meat).name} on the altar instead of dying (once per game).`, null); sacrifice(s, { unit: meat.id }); return; } }
    if (pl.egg && s.perms.some((m) => m.id === pl.egg)) { log(s, `${pname(p)}'s soul is hidden: the death blow does nothing.`, null); return; }
    log(s, `Death blow to ${pname(p)}'s Avatar.`, null); win(s, other(p)); return;
  }
  pl.life = Math.max(0, pl.life - n); pl.lostTurn = s.turn;
  log(s, `${pname(p)}'s Avatar takes ${n} damage (life ${pl.life}).`, null);
  if (pl.life === 0) { pl.deathsDoor = true; pl.ddTurn = s.turn; log(s, `${pname(p)} is at death's door.`, null); sanctuary(s, p); }
}
function loseLife(s: GameState, p: PlayerId, n: number) {
  const pl = s.players[p];
  if (n <= 0 || pl.deathsDoor) return; // life loss cannot deal a death blow
  pl.lostTurn = s.turn;
  pl.life = Math.max(0, pl.life - n);
  log(s, `${pname(p)} loses ${n} life (life ${pl.life}).`, null);
  if (pl.life === 0) { pl.deathsDoor = true; pl.ddTurn = s.turn; log(s, `${pname(p)} is at death's door.`, null); sanctuary(s, p); }
}
/** Codex "Healing": an Avatar heals up to its maximum life, and not at all at death's door. */
export const maxLife = (s: GameState, p: PlayerId) => Math.min(s.players[p].lifeCap ?? Infinity, unitCard(s, s.units[s.players[p].avatar]).life || 20);
function gainLife(s: GameState, p: PlayerId, n: number) {
  const pl = s.players[p];
  if (pl.deathsDoor) { log(s, `${pname(p)} is at death's door and cannot gain life.`, null); return; }
  { const av = s.units[pl.avatar]; const held = av ? aurasOver(s, av.c, 'Holds Avatars')[0] : undefined; if (held) { log(s, `${cardOf(s, held.inst).name}: ${pname(p)}'s Avatar can't heal.`, null); return; } }
  if (poolHasKw(s, 'Healing is halved')) for (const x of realmCards(s)) if (x.d.effects.some((e) => e.keyword === 'Healing is halved')) n = Math.floor(n / 2);
  if (n <= 0) { log(s, `${pname(p)} heals nothing.`, null); return; }
  const before = pl.life; pl.life = Math.min(maxLife(s, p), pl.life + n);
  log(s, pl.life > before ? `${pname(p)} heals ${pl.life - before} (life ${pl.life}).` : `${pname(p)} is already at full life.`, null);
}
/** Codex "Ward": a warded unit or site is protected once from damage, destruction, or being targeted by the opponent; the Ward breaks instead. */
export const warded = (s: GameState, u: Unit) => !!u.ward && !isDisabled(s, u) && !isEvil(s, u);
/** Codex "Outerbound": an outer square has fewer than four adjacent squares. */
export const isOuter = (c: number) => orthAdjacent(c).length < 4;
/** Codex "Protected from X": X can't target, damage, destroy, banish, modify, move or impede the unit. `fromUnit`: the effect
 *  comes from a unit (a strike, or a unit's own ability). */
export function protectedFrom(s: GameState, u: Unit, src: CardDef | undefined, fromUnit: boolean): boolean {
  if (!src) return false;
  const kws = anyStatic(s) ? bonus(s, u).kws : (u.mods ?? []).map((m) => m.kw ?? '');
  if (kws.includes('Protected from sites') && src.type === 'Site') return true;
  if (kws.includes('Protected from magic') && src.type === 'Magic') return true;
  if (kws.includes('Protected from all but units') && !fromUnit) return true;
  return false;
}
/** Codex "Evil": a minion that is an Undead, Demon or Monster (or says Evil). Codex "Ward": Evil minions can't be warded. */
export function isEvil(s: GameState, u: Unit): boolean {
  if (u.avatar) return false;
  if (poolHasKw(s, 'No minion is Evil') && Object.values(s.units).some((x) => cardOf(s, x.inst).effects.some((e) => e.keyword === 'No minion is Evil') && !isDisabled(s, x) && !silenced(s, x))) return false; // Saint of Redemption
  return unitCard(s, u).subtypes.some((x) => /^(undead|demon|monster|evil)$/i.test(x)) || !!u.mods?.some((m) => m.kw === 'Is Demon' || m.kw === 'Is Monster' || m.kw === 'Is Undead' || m.kw === 'Is Evil');
}
/** Evil as player p's cards see it: Persecutor's brand makes an enemy Evil to the branding player's cards this turn
 *  (Codex "Ward": the branded minion keeps its Ward mark, so warded() uses isEvil, not this). */
export const isEvilFor = (s: GameState, u: Unit, p?: PlayerId) => isEvil(s, u) || (p !== undefined && !!u.mods?.some((m) => m.kw === `Branded by ${p}` && m.turn === s.turn));
/** Subtype filter: "Evil" means Undead, Demons and Monsters (Codex "Evil"). */
const cap0 = (x: string) => x.charAt(0).toUpperCase() + x.slice(1).toLowerCase();
function subMatch(s: GameState, u: Unit, subs: string[], p?: PlayerId): boolean {
  return subs.some((x) => (/^evil$/i.test(x) ? isEvilFor(s, u, p) : unitCard(s, u).subtypes.some((y) => y.toLowerCase() === x.toLowerCase()) || !!u.mods?.some((m) => m.kw === `Is ${cap0(x)}`)));
}
function breakWard(s: GameState, u: Unit, why: string) { u.ward = false; log(s, `${unitCard(s, u).name}'s Ward breaks (${why}).`, null); }
// ---------- rulebook p28 "Carrying Units": one mechanism for every "May carry …" unit ----------
export function carryRule(s: GameState, u: Unit): Effect['carry'] | undefined {
  if (isDisabled(s, u)) return undefined;
  return unitCard(s, u).effects.find((e) => e.on === 'static' && !!e.carry)?.carry;
}
function carriesDisabled(s: GameState, c: Unit): boolean { const d = unitCard(s, c); return d.effects.some((e) => e.on === 'static' && (e.carry?.disables || e.keyword === 'Disables what it carries')); }
export const carriedUnits = (s: GameState, u: Unit) => Object.values(s.units).filter((x) => x.carriedBy === u.id);
/** Why `u` can't pick up `t` now, or null if it can. */
/** "May be carried by any Beast" (Sir Tom Thumb): the carried unit's own text lets a carrier of that type take one ally */
const riderRule = (s: GameState, u: Unit, t: Unit): Effect['carry'] | undefined => { const k = unitCard(s, t).effects.find((e) => e.on === 'static' && e.keyword?.startsWith('Carried by '))?.keyword?.slice(11);
  return k && t.owner === u.owner && unitCard(s, u).subtypes.includes(k) && !isDisabled(s, u) ? { n: 1, side: 'ally', minion: true } : undefined; };
export function carryBlock(s: GameState, u: Unit, t: Unit, adding = 1): string | null {
  const r = carryRule(s, u) ?? riderRule(s, u, t); const nm = unitCard(s, u).name, tn = unitCard(s, t).name;
  if (!r) return `${nm} can't carry units.`;
  if (t.id === u.id || t.carriedBy) return `${tn} is already carried.`;
  if (t.mods?.some((m) => m.kw === 'Monument')) return `${tn} is a Monument and can't be carried (rulebook p8).`;
  if (r.adjacent ? !(t.r === u.r && (t.c === u.c || orthAdjacent(u.c).includes(t.c))) : (t.c !== u.c || t.r !== u.r)) return `${tn} isn't ${r.adjacent ? 'at or next to' : 'at'} ${nm}'s location.`;
  if (r.side === 'ally' && t.owner !== u.owner) return `${nm} carries only allies.`;
  if (r.side === 'enemy' && t.owner === u.owner) return `${nm} carries only enemies.`;
  if ((r.minion || r.side === 'any') && t.avatar) return `${nm} can't carry an Avatar.`;
  if (r.weaker && power(s, t) >= power(s, u)) return `${tn} isn't weaker than ${nm}.`;
  if (carriedUnits(s, u).length + adding > r.n) return `${nm} can carry ${r.n === 1 ? 'only one unit' : `at most ${r.n}`}.`;
  if (carriedUnits(s, t).length) return `${tn} is carrying units itself.`;
  return null;
}
/** After each action: a carried unit goes where its carrier went; one that moved away by itself, or whose carrier is gone, is no longer carried. */
function followCarriers(s: GameState) {
  for (const t of Object.values(s.units)) { if (!t.carriedBy) continue; const u = s.units[t.carriedBy]; const at = t.carriedAt;
    if (!u || !at || t.c !== at.c || t.r !== at.r) { delete t.carriedBy; delete t.carriedAt; continue; }
    if (u.c !== at.c || u.r !== at.r) { t.c = u.c; t.r = u.r; t.carriedAt = { c: u.c, r: u.r }; } }
}
function killUnit(s: GameState, u: Unit, force = false) {
  if (!s.units[u.id] || u.avatar) return;
  if (u.undying && !force) { log(s, `${unitCard(s, u).name} doesn't die until it's done.`, null); return; }
  if (u.keeper && !force) { const k = s.units[u.keeper]; if (k && !isDisabled(s, k) && nearby(k.c).includes(u.c)) { log(s, `${unitCard(s, u).name} can't die while ${unitCard(s, k).name} is nearby.`, null); return; } }
  { const aegis = s.perms.find((m) => m.carrier === u.id && cardOf(s, m.inst).effects.some((e) => e.keyword === 'Aegis')); // "If bearer is a minion and would die, instead fully heal it and banish [this]"
    if (aegis) { s.perms.splice(s.perms.indexOf(aegis), 1); u.damage = 0; log(s, `${cardOf(s, aegis.inst).name} is banished instead: ${unitCard(s, u).name} is fully healed.`, null); return; }
    const saver = Object.values(s.units).find((x) => x.id !== u.id && x.owner === u.owner && !isDisabled(s, x) && unitCard(s, x).effects.some((e) => e.on === 'static' && e.keyword === 'Saves nearby allies') && sameRegion(s, x, u) && nearby(x.c).includes(u.c)); // Lady Iseult
    if (saver && unitCard(s, u).category !== 'Token') { log(s, `${unitCard(s, saver).name}: ${unitCard(s, u).name} returns to its owner's hand instead of dying.`, null); removeUnit(s, u, 'hand', unitCard(s, saver).name); return; } }
  (s.gone ??= {})[u.id] = u.owner; (s.goneAt ??= {})[u.id] = u.c;
  if (!force && warded(s, u)) { breakWard(s, u, 'instead of being destroyed'); return; }
  if (!force && has(s, u, "Can't be destroyed")) { log(s, `${unitCard(s, u).name} can't be destroyed.`, null); return; }
  const mute = silenced(s, u); const d = cardOf(s, u.inst);
  for (const m of s.perms) if (m.carrier === u.id) { m.c = u.c; delete m.carrier; if (u.r === 'under' && s.sites[u.c]?.inst) { m.under = true; m.deep = true; } } // what it carried stays where it fell
  delete s.units[u.id];
  note(s, { k: 'death', p: u.owner, card: d.id, unit: u.id, c: u.c, ...(killerNow ? { killer: killerNow.id, killerOwner: killerNow.owner } : {}) });
  if (d.subtypes.some((x) => /^(mortal|beast)$/i.test(x)) && poolHasKw(s, 'Sleeps until a Mortal or Beast dies nearby')) for (const w of Object.values(s.units)) if (!w.released && nearby(w.c).includes(u.c) && cardOf(s, w.inst).effects.some((e) => e.keyword === 'Sleeps until a Mortal or Beast dies nearby')) { w.released = true; log(s, `${cardOf(s, w.inst).name} wakes.`, null); }
  if (d.subtypes.includes('Mortal') && s.sites[u.c]?.inst && !isWater(s, u.c) && poolHasKw(s, 'Rises where Mortals die')) { const pl = s.players[u.owner]; const z = pl.cemetery.find((i) => cardOf(s, i).effects.some((e) => e.keyword === 'Rises where Mortals die'));
    if (z) { pl.cemetery.splice(pl.cemetery.indexOf(z), 1); const zid = `u${s.nextId++}`; s.units[zid] = { id: zid, inst: z, owner: u.owner, c: u.c, r: 'surface', tapped: true, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: false }; log(s, `${cardOf(s, z).name} rises from the cemetery where ${d.name} died, tapped.`, null); } }
  log(s, `${d.name} dies.`, null);
  // Codex "Deathrite" (rulebook p32): its Deathrite resolves before the card is placed in the cemetery. When the
  // Deathrite waits for a choice, the card goes to the cemetery once that ability resolves or passes.
  const before = s.queue?.length ?? 0;
  if (!mute) fire(s, u.inst, 'deathrite', u.owner, { c: u.c, r: u.r });
  if (!mute && effectsOn(d, 'genesis').length && s.sites[u.c]?.inst && !siteSilenced(s, u.c) && cardOf(s, s.sites[u.c]!.inst!).effects.some((e) => e.keyword === 'Genesis here are also Deathrites')) { log(s, `${cardOf(s, s.sites[u.c]!.inst!).name}: ${d.name}'s Genesis happens as a Deathrite.`, null); fire(s, u.inst, 'genesis', u.owner, { c: u.c, r: u.r }); }
  const waiting = (s.queue?.length ?? 0) > before ? s.queue![s.queue!.length - 1] : undefined;
  if (d.category === 'Token') log(s, `${d.name} is a token and is banished.`, null); // Codex "Token"
  else if (u.banishOnDeath || u.banishTurn === s.turn) log(s, `${d.name} is banished.`, null);
  else if (!mute && d.effects.some((e) => e.on === 'deathrite' && e.op === 'resummon')) { // Nosferatu
    const home = cell(Math.floor(COLS / 2), u.owner === 0 ? ROWS - 1 : 0);
    if (s.sites[home]?.inst) { const id = `u${s.nextId++}`; s.units[id] = { id, inst: u.inst, owner: u.owner, c: home, r: 'under', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: false, banishTurn: s.turn }; log(s, `${d.name} is resummoned beneath ${pname(u.owner)}'s starting square.`, null); }
    else toCemetery(s, u.inst); }
  else if (!mute && d.effects.some((e) => e.on === 'deathrite' && e.op === 'unarchive')) log(s, `${d.name} is banished.`, null); // Kairos: "Then banish this."
  else if (!mute && d.effects.some((e) => e.on === 'deathrite' && e.op === 'bounce' && e.who === 'self')) { s.players[Number(u.inst[0]) as PlayerId].hand.push(u.inst); log(s, `${d.name} returns to its owner's hand.`, null); } // "Deathrite → Return to hand."
  else if (waiting) waiting.cemetery = u.inst;
  else toCemetery(s, u.inst);
  if (u.linger && s.sites[u.c]?.inst) spawnToken(s, 'Skeleton', u.owner, u.c);
  react(s, 'dies', u);
}
function spawnToken(s: GameState, name: string, p: PlayerId, c: number, tapped = false): string | undefined {
  const t = Object.values(s.cards).find((x) => x.name.toLowerCase() === name.toLowerCase()); if (!t) return undefined;
  const inst = `${p}tok${s.nextId}`; s.inst[inst] = t.id; const id = `u${s.nextId++}`;
  s.units[id] = { id, inst, owner: p, c, r: 'surface', tapped, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: t.keywords.includes('Lance'), ...(t.keywords.includes('Ward') ? { ward: true } : {}) };
  log(s, `${pname(p)} gets a ${t.name}${t.category === 'Token' ? ' token' : ''}.`, p); return id;
}
/** A unit dies of being underwater. Watery Grave: "Whenever an enemy drowns nearby, summon a Skeleton token atop that site." */
function drownUnit(s: GameState, v: Unit) { const at = v.c; const owner = v.owner; killUnit(s, v, true); if (s.units[v.id]) return;
  for (const q of [0, 1] as PlayerId[]) if (q !== owner) for (const c0 of markedSites(s, 'Watery grave', q)) if (nearby(c0).includes(at)) spawnToken(s, 'Skeleton', q, at); }
/** Roots of Yggdrasil: "When the Roots of Yggdrasil are destroyed, destroy everything." */
function worldEnds(s: GameState) { log(s, 'The Roots of Yggdrasil are destroyed: everything is destroyed.', null);
  for (const u of Object.values(s.units)) if (!u.avatar) killUnit(s, u, true);
  for (const m of [...s.perms]) { s.perms.splice(s.perms.indexOf(m), 1); if (!/tok/.test(m.inst)) s.players[Number(m.inst[0]) as PlayerId].cemetery.push(m.inst); }
  for (let c0 = 0; c0 < CELLS; c0++) { const st = s.sites[c0]; if (!st?.inst) continue; s.players[Number((st.trap ?? st.inst)[0]) as PlayerId].cemetery.push(st.trap ?? st.inst); s.sites[c0] = { inst: null, owner: null }; } }
function toCemetery(s: GameState, inst: string) {
  const own = s.players[Number(inst[0]) as PlayerId]; if (own.cemetery.includes(inst)) return; // a card is in one zone only
  own.cemetery.push(inst);
  if (own.died?.turn !== s.turn) own.died = { turn: s.turn, insts: [] }; own.died.insts.push(inst);
}
/** Where damage comes from, for prevention effects ("takes no damage from units with 4 or more power"). */
interface DmgFrom { unit?: Unit; card?: CardDef; /** already moved to a guardian once */ redirected?: boolean; /** a ranged strike */ ranged?: boolean; /** splash from a strike (it does not splash again) */ splash?: boolean; /** a strike made by an effect ("An ally strikes …") */ strike?: boolean }
const dmgCache = new WeakMap<object, boolean>();
const lentCache = new WeakMap<object, boolean>();
function poolHasLent(s: GameState): boolean { let v = lentCache.get(s.cards); if (v === undefined) { v = Object.values(s.cards).some((d) => d.effects.some((e) => e.lent)); lentCache.set(s.cards, v); } return v; }
const kwCache = new WeakMap<object, Map<string, boolean>>();
/** Is there a card in this game's pool with this always-on mark? (looked up once per pool) */
/** Forced movement refused: logs why. */
function pinned(s: GameState, v: Unit, mover: PlayerId): boolean { if (!forceProof(s, v, mover)) return false; log(s, `${unitCard(s, v).name} can't be moved by force.`, mover); return true; }
/** A unit an enemy can't move: "Can't be moved by force" on it, or a nearby ally of its own that reads "Nearby allies can't be moved by enemy spells and abilities". */
function forceProof(s: GameState, v: Unit, mover: PlayerId): boolean {
  if (has(s, v, "Can't be moved by force")) return true;
  const kw = "Nearby allies can't be moved by enemies";
  return mover !== v.owner && poolHasKw(s, kw) && Object.values(s.units).some((x) => x.owner === v.owner && !isDisabled(s, x) && nearby(x.c).includes(v.c) && unitCard(s, x).effects.some((k) => k.keyword === kw));
}
function poolHasKw(s: GameState, kw: string): boolean {
  let m = kwCache.get(s.cards); if (!m) { m = new Map(); kwCache.set(s.cards, m); }
  let v = m.get(kw); if (v === undefined) { v = Object.values(s.cards).some((d) => d.effects.some((e) => e.keyword === kw)); m.set(kw, v); }
  return v;
}
/** Always-on changes to damage (cards near its source or its victim, or carried by either): doubled, capped, raised. */
function modifiedDamage(s: GameState, u: Unit, n: number, from: DmgFrom | undefined, strike: boolean): number {
  let any = dmgCache.get(s.cards); if (any === undefined) { any = Object.values(s.cards).some((d) => d.effects.some((e) => e.dmg)); dmgCache.set(s.cards, any); }
  if (!any) return n;
  const f = from?.unit;
  for (const x of realmCards(s)) for (const e of x.d.effects) { const k = e.dmg; if (!k || e.on !== 'static') continue;
    if (k.kind === 'strike' && !strike) continue; if (k.kind === 'nonStrike' && strike) continue; if (k.kind === 'ranged' && !(strike && from?.ranged)) continue;
    const nearU = x.cells.some((c0) => nearby(c0).includes(u.c)), nearF = !!f && x.cells.some((c0) => nearby(c0).includes(f.c));
    const ok = k.scope === 'fromNearby' ? nearF : k.scope === 'toNearby' || k.scope === 'struckNearby' ? nearU : k.scope === 'bearerDeals' ? !!f && x.bearer === f.id : k.scope === 'bearerTakes' ? x.bearer === u.id : x.unit?.id === u.id;
    if (!ok || !condHolds(s, e.when, x.p, { c: x.cells[0], r: 'surface' }, x.unit?.id ?? x.bearer)) continue;
    const was = n;
    if (k.zero) n = 0; if (k.mult) n *= k.mult; if (k.cap !== undefined) n = Math.min(n, k.cap); if (k.floor !== undefined) n = Math.max(n, k.floor);
    if (n !== was) log(s, `${x.d.name}: ${was} damage becomes ${n}.`, null);
  }
  return n;
}
/** Golden Harp: "… life loss caused by nearby units is reduced to 2." */
function cappedLifeLoss(s: GameState, by: Unit | undefined, n: number): number {
  if (!by || !poolHasKw(s, 'Caps life loss by nearby units')) return n;
  for (const x of realmCards(s)) for (const e of x.d.effects) if (e.on === 'static' && e.keyword === 'Caps life loss by nearby units' && x.cells.some((c0) => nearby(c0).includes(by.c))) n = Math.min(n, e.n ?? 2);
  return n;
}
const preventCache = new WeakMap<object, Set<string>>();
/** Damage after static prevention effects that reach unit u. */
function afterPrevention(s: GameState, u: Unit, n: number, from?: DmgFrom): number {
  let set = preventCache.get(s.cards);
  if (!set) { set = new Set(Object.values(s.cards).filter((d) => d.effects.some((e) => e.op === 'prevent')).map((d) => d.id)); preventCache.set(s.cards, set); }
  if (!set.size) return n;
  const srcCard = from?.unit ? unitCard(s, from.unit) : from?.card;
  const applies = (e: Effect) => {
    if (e.fromMinPower !== undefined && !(from?.unit && powerValue(s, from.unit) >= e.fromMinPower)) return false;
    if (e.fromSub?.length && !(srcCard && e.fromSub.some((x) => srcCard.subtypes.some((y) => y.toLowerCase() === x.toLowerCase())))) return false;
    if (e.fromMagic && !(from?.card && !from.unit && from.card.type === 'Magic')) return false;
    if (e.fromElement && !(srcCard && srcCard.thresholds[e.fromElement as keyof Thresholds] > 0)) return false;
    if (e.fromSite?.length && !(from?.card?.type === 'Site' && e.fromSite.some((x) => from.card!.subtypes.some((y) => y.toLowerCase() === x.toLowerCase())))) return false;
    return true;
  };
  const visit = (d: CardDef, p: PlayerId, at: Loc, self?: string, bearer?: string) => {
    for (const e of d.effects) if (e.op === 'prevent' && e.on === 'static' && staticReaches(s, e, p, at, u, self, bearer) && applies(e) && condHolds(s, e.when, p, at, self ?? bearer)) n = e.less === undefined ? 0 : Math.max(0, n - e.less);
  };
  for (const v of Object.values(s.units)) { const d = unitCard(s, v); if (set.has(d.id) && !isDisabled(s, v)) visit(d, v.owner, v, v.id); }
  for (const m of s.perms) { const d = cardOf(s, m.inst); if (set.has(d.id)) visit(d, m.owner, { c: m.c, r: 'surface' }, undefined, m.carrier); }
  return n;
}
export function forgetPrevention(cards: Record<string, CardDef>) { preventCache.delete(cards); }
function damageUnit(s: GameState, u: Unit, n0: number, lethal = false, from?: DmgFrom) {
  const killer = from?.unit;
  if (n0 <= 0 || !s.units[u.id]) return;
  if (killer && s.units[killer.id]) killer.stealthLost = true, killer.acted = s.turn; // Codex "Interact": dealing damage (even if prevented) ends Stealth
  if (!u.avatar && poolHasKw(s, 'Leaves skeletons') && !isDisabled(s, u) && unitCard(s, u).effects.some((e) => e.keyword === 'Leaves skeletons') && s.sites[u.c]?.inst) spawnToken(s, 'Skeleton', u.owner, u.c); // Army of the Dead
  const strike = !!killer && (!from?.card || !!from?.strike);
  if (strike && u.avatar && killer && s.players[killer.owner].dungeon?.turn === s.turn) { const c0 = s.players[killer.owner].dungeon!.c; delete s.players[killer.owner].dungeon; // Darkest Dungeon
    if (s.sites[c0]?.inst) for (const v of [killer, u]) if (s.units[v.id] && (v.c !== c0 || v.r !== 'surface') && !has(s, v, 'Immobile') && !(has(s, v, 'Waterbound') && !isWater(s, c0))) { v.c = c0; v.r = 'surface'; log(s, `${unitCard(s, v).name} is dragged into ${cardOf(s, s.sites[c0]!.inst!).name}.`, killer.owner); } }
  if (strike && u.avatar && killer && killer.owner !== u.owner && poolHasKw(s, 'Interrogates')) { const av = s.units[s.players[killer.owner].avatar]; const i = av && !isDisabled(s, av) ? unitCard(s, av).effects.findIndex((e) => e.op === 'ransom') : -1; // Interrogator: the struck Avatar's player answers
    if (av && i >= 0) { (s.queue ??= []).push({ id: `q${s.nextId++}`, by: u.owner, inst: av.inst, fx: [i], loc: { c: av.c, r: av.r }, src: { unit: av.id } }); log(s, `${unitCard(s, av).name}: ${pname(u.owner)} pays life or ${pname(killer.owner)} draws a spell.`, null); } }
  // Royal Bodyguard: "If a nearby Avatar or royalty would take damage, [it] may take that damage instead" (taken whenever it can)
  if (!from?.redirected && poolHasKw(s, 'Takes damage for allies') || !from?.redirected && poolHasKw(s, 'Takes damage for adjacent allies') || !from?.redirected && poolHasKw(s, 'Guards its Avatar')) {
    const g = Object.values(s.units).find((x) => { if (x.id === u.id || x.owner !== u.owner || isDisabled(s, x)) return false; const fx = unitCard(s, x).effects;
      return fx.some((e) => e.keyword === 'Takes damage for allies') || (fx.some((e) => e.keyword === 'Takes damage for adjacent allies') && sameRegion(s, x, u) && [x.c, ...orthAdjacent(x.c)].includes(u.c)) || (u.avatar && fx.some((e) => e.keyword === 'Guards its Avatar') && sameRegion(s, x, u) && nearby(x.c).includes(u.c)); });
    if (g) { log(s, `${unitCard(s, g).name} takes the damage for ${unitCard(s, u).name}.`, null); const draws = unitCard(s, g).effects.some((e) => e.keyword === 'Draws when it dies guarding'); damageUnit(s, g, n0, lethal, { ...from, redirected: true });
      if (draws && !s.units[g.id]) { log(s, `${pname(g.owner)} draws a card.`, null); drawCard(s, g.owner, 'spellbook'); } return; } }
  if (!from?.redirected && (u.avatar || /\b(?:king|queen|prince|princess)\b/i.test(unitCard(s, u).name) || unitCard(s, u).subtypes.includes('Royalty'))) {
    const g = Object.values(s.units).find((x) => x.id !== u.id && x.owner === u.owner && !isDisabled(s, x) && unitCard(s, x).effects.some((e) => e.on === 'static' && e.keyword === 'Bodyguard') && sameRegion(s, x, u) && nearby(x.c).includes(u.c));
    if (g) { log(s, `${unitCard(s, g).name} takes the damage for ${unitCard(s, u).name}.`, null); damageUnit(s, g, n0, lethal, { ...from, redirected: true }); return; } }
  if (warded(s, u)) { breakWard(s, u, `prevents ${n0} damage`); return; }
  // Goswhit Helmet: "If bearer would take strike damage, prevent it and return this helmet to hand."
  if (strike) { const helm = s.perms.find((m) => m.carrier === u.id && cardOf(s, m.inst).effects.some((e) => e.keyword === 'Helmet')); if (helm) { s.perms.splice(s.perms.indexOf(helm), 1); s.players[Number(helm.inst[0]) as PlayerId].hand.push(helm.inst); log(s, `${cardOf(s, helm.inst).name} prevents the strike on ${unitCard(s, u).name} and returns to its owner's hand.`, null); return; } }
  if (strike && killer && s.players[killer.owner].crit === s.turn) { delete s.players[killer.owner].crit; log(s, `Critical strike: ${n0} damage becomes ${n0 * 2}.`, null); n0 *= 2; }
  if (from && unitCard(s, u).effects.some((e) => e.keyword === 'Untouchable by the Ordinary') && (from.unit ? cardOf(s, from.unit.inst) : from.card)?.rarity === 'Ordinary' && !silenced(s, u)) { log(s, `${unitCard(s, u).name} can't be damaged by the Ordinary.`, null); return; }
  n0 = modifiedDamage(s, u, n0, from, strike);
  if (s.players[u.owner].shieldWall) { const k = Object.values(s.units).filter((x) => x.id !== u.id && x.owner === u.owner && sameRegion(s, x, u) && nearby(x.c).includes(u.c)).length; if (k) { log(s, `Shield Wall: ${unitCard(s, u).name} takes ${Math.min(k, n0)} less.`, null); n0 -= k; } }
  if (n0 <= 0) { log(s, `${unitCard(s, u).name} takes no damage.`, null); return; }
  // Flaming Sword: "its strikes splash full damage to each other enemy at a struck unit's location"
  if (strike && killer && !from?.splash && has(s, killer, 'Strikes splash')) for (const v of Object.values(s.units).filter((x) => x.id !== u.id && x.owner !== killer.owner && x.c === u.c && x.r === u.r)) { log(s, `The strike splashes onto ${unitCard(s, v).name} for ${n0}.`, null); damageUnit(s, v, n0, false, { ...from, splash: true }); }
  if (protectedFrom(s, u, from?.unit ? unitCard(s, from.unit) : from?.card, !!from?.unit)) { log(s, `${unitCard(s, u).name} is protected: no damage.`, null); return; }
  // Gnarled Laborers: "Untaps the first time they take damage each turn."
  if (u.tapped && has(s, u, 'Untaps when first damaged each turn') && u.untapTurn !== s.turn) { u.tapped = false; u.untapTurn = s.turn; log(s, `${unitCard(s, u).name} untaps.`, null); }
  // Smoldering Hollow: "Damage dealt to nearby units is increased by 1 this turn."
  if (anyStatic(s)) { const more = bonus(s, u).kws.filter((k) => k === 'Takes 1 more damage').length; if (more) n0 += more; }
  // Enduring Faith: "it takes damage for its nearby allies instead" (until your next turn)
  if (!from?.redirected) { const g = Object.values(s.units).find((x) => x.id !== u.id && x.owner === u.owner && x.mods?.some((m) => m.kw === 'Takes damage for nearby allies') && sameRegion(s, x, u) && nearby(x.c).includes(u.c));
    if (g) { log(s, `${unitCard(s, g).name} takes the damage for ${unitCard(s, u).name}.`, null); damageUnit(s, g, n0, lethal, { ...from, redirected: true }); return; } }
  // Makeshift Barricade: "If one or more allies here would take damage, prevent it. If the damage was 3 or more, the barricade breaks."
  { const bar = s.perms.find((m) => m.kind === 'artifact' && !m.carrier && m.owner === u.owner && m.c === u.c && cardOf(s, m.inst).effects.some((e) => e.on === 'static' && e.keyword === 'Barricade'));
    if (bar && u.r === 'surface') { log(s, `${cardOf(s, bar.inst).name} prevents ${n0} damage to ${unitCard(s, u).name}.`, null); if (n0 >= 3) { s.perms.splice(s.perms.indexOf(bar), 1); s.players[Number(bar.inst[0]) as PlayerId].cemetery.push(bar.inst); log(s, `${cardOf(s, bar.inst).name} breaks.`, null); } return; } }
  // Codex "Replacement Effect": "If this would take fire damage, it gains +1 power this turn instead" (Askelon Phoenix)
  const emp = has(s, u, 'Fire damage empowers') ? unitCard(s, u).effects.find((e) => e.keyword === 'Fire damage empowers')?.n ?? 1 : 0;
  const srcCard = from?.unit ? unitCard(s, from.unit) : from?.card;
  if (emp && srcCard && srcCard.thresholds.fire > 0) { (u.mods ??= []).push({ atk: emp, def: emp, turn: s.turn, from: 'fire' }); log(s, `${unitCard(s, u).name} takes no fire damage and gains +${emp} power this turn instead.`, null); return; }
  if (!u.avatar && !lethal && anyStatic(s) && bonus(s, u).kws.includes('Damage to it is lethal')) lethal = true; // Drums of Doom
  let n = afterPrevention(s, u, n0, from);
  if (has(s, u, 'Immune to damage') || (u.mods ?? []).some((m) => m.kw === 'Immune to damage') || // granted by an effect, it holds even while the unit is disabled (Frost Mage's encasing)
     (from?.card?.type === 'Magic' && !from.unit && has(s, u, "Can't be damaged by magic"))) n = 0;
  else { const src = from?.unit ? unitCard(s, from.unit) : from?.card; const el = ELEMENTS.find((x) => has(s, u, `Immune to ${x} damage`)); if (el && src && src.thresholds[el] > 0) n = 0; }
  if (n <= 0) { log(s, `${unitCard(s, u).name} takes no damage.`, null); return; }
  if (!u.avatar && has(s, u, 'Prevent first damage each turn') && u.shieldTurn !== s.turn) { u.shieldTurn = s.turn; log(s, `${unitCard(s, u).name} prevents the first damage it takes this turn.`, null); return; }
  if (u.mods?.some((m) => m.hurt)) { const mask = u.mods.some((m) => m.hurt && m.adds); const nm0 = cardOf(s, u.inst).name; u.mods = u.mods.filter((m) => !m.hurt); log(s, mask ? `${nm0}'s mask slips.` : `${nm0} wakes up.`, null); }
  if (n < n0) log(s, `${unitCard(s, u).name} takes ${n} instead of ${n0}.`, null);
  // "Its strike damage against units heals you": a strike (not an ability's damage), by the damage that got through
  if (strike && killer && s.units[killer.id] && killer.mods?.some((m) => m.kw === 'Next strike heals you')) { killer.mods = killer.mods!.filter((m) => m.kw !== 'Next strike heals you'); log(s, `${unitCard(s, killer).name}'s strike heals ${pname(killer.owner)} ${n}.`, null); gainLife(s, killer.owner, n); }
  if (killer && !from?.card && s.units[killer.id] && has(s, killer, 'Strike damage heals you')) { log(s, `${unitCard(s, killer).name}'s strike heals ${pname(killer.owner)} ${n}.`, null); gainLife(s, killer.owner, n); }
  if (u.avatar && strike && killer && s.units[killer.id]) { const kf = unitCard(s, killer).effects;
    if (kf.some((e) => e.keyword === 'Struck Avatars discard')) { const h = s.players[u.owner].hand; if (h.length) { const i = randPick(s, h.length, killer.owner, (j) => cardOf(s, h[j]).cost); const [x] = h.splice(i, 1); s.players[u.owner].cemetery.push(x); log(s, `${pname(u.owner)} discards ${cardOf(s, x).name} at random (${unitCard(s, killer).name}).`, null); } }
    if (kf.some((e) => e.keyword === 'Ruins the site of Avatars it strikes')) { const st = s.sites[u.c]; if (st?.inst && !siteFixed(s, u.c)) { if (st.ward) { st.ward = false; log(s, "The site's Ward breaks instead.", null); } else { s.players[Number(st.inst[0]) as PlayerId].cemetery.push(st.trap ?? st.inst); log(s, `${unitCard(s, killer).name} destroys ${cardOf(s, st.inst).name}; other minions there are burrowed.`, null); s.sites[u.c] = { inst: null, owner: null };
      for (const v of Object.values(s.units)) if (!v.avatar && v.id !== killer.id && v.c === u.c && v.r === 'surface') { v.r = 'under'; if (!canOperate(s, v, regionOf(s, v))) killUnit(s, v, true); } } } } }
  if (u.avatar) { damageAvatar(s, u.owner, killer && strike ? cappedLifeLoss(s, killer, n) : n); return; }
  if (u.parts?.length && !lethal) { // Stitched Abomination: the damage goes part by part, the weakest first (a reading: no primary source for who chooses)
    let left = n; for (const pt of [...u.parts].sort((a, b) => a.n - a.dmg - (b.n - b.dmg))) { if (left <= 0) break; const take = Math.min(left, pt.n - pt.dmg); pt.dmg += take; left -= take; }
    const gone = u.parts.filter((pt) => pt.dmg >= pt.n); u.parts = u.parts.filter((pt) => pt.dmg < pt.n); for (const pt of gone) log(s, `${cardOf(s, pt.inst).name}, stitched into ${unitCard(s, u).name}, is torn away.`, null);
    stitchMod(s, u); react(s, 'damaged', u); if (!u.parts.length && s.units[u.id]) { killerNow = killer; try { killUnit(s, u); } finally { killerNow = undefined; } } return; }
  u.damage += n;
  if (has(s, u, 'Shares its damage')) { log(s, `${unitCard(s, u).name}'s controller takes that damage as well.`, null); damageAvatar(s, u.owner, n); } // Hemogolem
  const dies = lethal || u.damage >= defenseOf(s, u);
  if (!dies && has(s, u, 'Heals from damage that does not kill it')) { u.damage = 0; log(s, `${unitCard(s, u).name} heals at once.`, null); }
  if (!dies && poolHasKw(s, 'Heals nearby survivors')) { const doc = Object.values(s.units).find((x) => x.id !== u.id && x.owner === u.owner && !isDisabled(s, x) && unitCard(s, x).effects.some((e) => e.keyword === 'Heals nearby survivors') && sameRegion(s, x, u) && nearby(x.c).includes(u.c)); if (doc) { u.damage = 0; log(s, `${unitCard(s, doc).name} fully heals ${unitCard(s, u).name}.`, null); } }
  react(s, 'damaged', u);
  // not forced: "can't die while nearby" and "doesn't die until it's done" hold against damage too
  if (dies && s.units[u.id]) { killerNow = killer; try { killUnit(s, u); } finally { killerNow = undefined; } if (killer && s.units[killer.id] && !s.units[u.id] && !u.avatar) { killer.killed = true;
      if (killer.mods?.some((m) => m.kw === 'Untaps when it kills') && s.attacking === killer.id) { killer.tapped = false; log(s, `${unitCard(s, killer).name} untaps.`, null); }
      const feast = unitCard(s, killer).subtypes.includes('Giant') ? Object.values(s.units).map((x) => (x.owner === killer.owner && !isDisabled(s, x) ? unitCard(s, x).effects.find((e) => e.keyword === 'Giants feast') : undefined)).find(Boolean) : undefined;
      if (feast) { const own = s.players[Number(u.inst[0]) as PlayerId]; const i = own.cemetery.indexOf(u.inst); if (i >= 0) own.cemetery.splice(i, 1); (killer.mods ??= []).push({ atk: feast.n ?? 1, def: feast.n ?? 1, from: 'Giants feast' }); log(s, `${unitCard(s, killer).name} banishes ${cardOf(s, u.inst).name} and permanently gains +${feast.n ?? 1} power.`, null); }
      if (cardOf(s, u.inst).effects.some((e) => e.keyword === 'Curses its killer')) for (const v of Object.values(s.units)) if (!v.avatar && v.id !== killer.id && v.owner === killer.owner && nearby(killer.c).includes(v.c) && s.units[v.id]) { log(s, `${cardOf(s, u.inst).name}'s curse kills ${unitCard(s, v).name}.`, null); killUnit(s, v); } }
    if (killer && s.units[killer.id] && !s.units[u.id]) react(s, 'kills', killer, u); } // Codex "Kill Credit": the unit that struck or dealt the damage
}
function drawCard(s: GameState, p: PlayerId, deck: 'spellbook' | 'atlas'): boolean {
  const pl = s.players[p];
  if (deck === 'spellbook' && poolHasKw(s, 'One spell draw each turn') && happened(s, 'draw').some((h) => h.p === p && h.card === 'spellbook') && realmCards(s).some((x) => x.d.effects.some((e) => e.keyword === 'One spell draw each turn'))) { log(s, `${pname(p)} can't draw another spell this turn (Garden of Eden).`, null); return false; }
  const top = pl[deck].shift();
  if (!top) return false;
  pl.hand.push(top); note(s, { k: 'draw', p, card: deck });
  if (!drawing && (poolHasKw(s, 'Draws after opponents') || poolHasKw(s, 'Draws tap the strongest') || poolHasKw(s, 'Draws hurt nearby Avatars'))) { drawing = true; try {
    for (const x of realmCards(s)) for (const e of x.d.effects) { if (e.on !== 'static') continue;
      if (e.keyword === 'Draws after opponents' && x.p !== p && s.players[p].hand.length > s.players[x.p].hand.length) { log(s, `${x.d.name}: ${pname(x.p)} draws a card.`, null); drawCard(s, x.p, 'spellbook'); }
      if (e.keyword === 'Draws tap the strongest') { const mine = Object.values(s.units).filter((u) => u.owner === p && !u.avatar && !u.tapped).sort((a, b) => power(s, b) - power(s, a))[0]; if (mine) { mine.tapped = true; log(s, `${x.d.name}: ${unitCard(s, mine).name} is tapped.`, null); } }
      if (e.keyword === 'Draws hurt nearby Avatars') { const av = s.units[s.players[p].avatar]; if (av && x.cells.some((c0) => nearby(c0).includes(av.c))) { const k = happened(s, 'draw').filter((h) => h.p === p).length; log(s, `${x.d.name}: ${pname(p)} loses ${k} life.`, null); loseLife(s, p, k); } }
    } } finally { drawing = false; } }
  return true;
}
let drawing = false;

// ---------- effects ----------
function spellcasters(s: GameState, p: PlayerId, d?: CardDef): Unit[] {
  return Object.values(s.units).filter((u) => u.owner === p && casterKinds(s, u).some((k) => !d || kindAllows(k, d)));
}
function inRange(s: GameState, from: Loc, to: Loc, range: Effect['range'], targeted = false): boolean {
  if (range === 'any' || !range) return !targeted || sameRegion(s, from, to); // rulebook p35 "Target": only within the Spellcaster's or card's region
  if (!sameRegion(s, from, to)) return false; // p15: adjacent and nearby only count locations in the same region
  return squareInRange(from.c, to.c, range);
}
/** Square distance only, for effects that pick a square (a void to fill, a site to flood) rather than a location in a region. */
function squareInRange(from: number, to: number, range: Effect['range']): boolean {
  if (range === 'any' || !range) return true;
  const f = { c: from }, t = { c: to };
  if (range === 'here') return f.c === t.c;
  if (range === 'two' || range === 'three') { const [a, b] = xy(f.c), [c2, d2] = xy(t.c); return Math.abs(a - c2) + Math.abs(b - d2) <= (range === 'two' ? 2 : 3); } // up to N steps away
  if (range === 'adjacent') return f.c === t.c || orthAdjacent(f.c).includes(t.c);
  return nearby(f.c).includes(t.c);
}
/** The effect asks the player for something when it resolves: a target, a number (X), or which deck to draw from. */
export const needsChoice = (e: Effect) => e.op === 'ransom' || (e.op === 'bury' && e.on === 'asked') || (e.op === 'quest' && e.on === 'asked') || (e.op === 'push' && !!e.pushEach) || ['swapTwo', 'siteSwap', 'whirl', 'stampede', 'trade', 'constrict', 'mimic', 'assort', 'grasp', 'shapeshift', 'chant', 'monsterMorph', 'regurg', 'snow', 'ballLightning', 'hide', 'sinkArtifact', 'undertake', 'quake', 'pullApart', 'archimago', 'deathspeak', 'evict', 'bust', 'gargoyle', 'rasputin', 'corpseBlast', 'maw', 'ark', 'contract', 'animate', 'mask', 'animateAura', 'mephSummon', 'stitch', 'pact', 'goblet', 'harpoon', 'scorch', 'link', 'xera', 'legacy', 'sphinx', 'nameSpell', 'knight', 'brawl', 'duel', 'urge', 'tempt', 'joust', 'shatter', 'backstab', 'slideUnit', 'throwAlly', 'fly', 'moveWard', 'stepStrike', 'herd', 'burnBook', 'camlann', 'suffer', 'stepEach', 'roadSite', 'flank'].includes(e.op) || (e.op === 'transform' && !e.fromHand && !e.intoName) || e.who === 'object' || e.op === 'attune' || e.op === 'windblast' || e.op === 'rollForward' || (e.op === 'grid' && !!GRIDS[e.gridOf ?? '']?.turn && GRIDS[e.gridOf ?? '']!.turn !== 'fixed') || !!e.alt || e.op === 'swapSites' || e.op === 'groundSlam' || e.op === 'slide' || e.op === 'shiftRealm' || e.op === 'wardBoost' || (e.op === 'pull' && e.dest !== 'body') || e.op === 'roll' || e.op === 'moveAura' || e.op === 'moveSite' || e.op === 'chain' || (e.op === 'summon' && (e.places === 'allySite' || e.places === 'allyMinion')) || e.op === 'pick' || (e.op === 'teleport' && chosenDest(e)) || (e.op === 'discard' && !e.random && e.who === 'controller') || (e.who === 'target' && !e.ref) || e.op === 'scry' || (e.who === 'atTarget' && !e.refCell) || e.op === 'shoot' || !!e.x || (e.op === 'draw' && !e.deck);
/** Filters shared by targets and groups: subtype, keyword, wounded. */
function fits(s: GameState, e: Effect, u: Unit, self?: string, selfPower?: number, viewer?: PlayerId): boolean {
  if ((e.sub?.length || e.orKw?.length) && !(e.sub?.length && subMatch(s, u, e.sub, viewer)) && !e.orKw?.some((k) => has(s, u, k))) return false;
  if (e.kw && !has(s, u, e.kw)) return false;
  if (e.notSubject && u.id === fitSubj) return false;
  if (e.ofEl && e.on !== 'static' && !(unitCard(s, u).thresholds[e.ofEl] > 0)) return false;
  if (e.nearAllyOnly && !(viewer !== undefined && Object.values(s.units).some((a) => a.owner === viewer && a.id !== u.id && sameRegion(s, a, u) && nearby(a.c).includes(u.c)))) return false;
  if (e.op === 'sink' && e.under && e.on !== 'static' && (u.r === 'under' || !s.sites[u.c]?.inst || (e.under === 'water') !== isWater(s, u.c))) return false; // only a unit on a water site can be submerged (Trial by Water)
  if (e.op === 'grant' && e.keyword === 'Ward' && e.who === 'target' && (u.ward || isEvil(s, u))) return false; // Codex "Ward": an Evil minion can't be warded (Bless)
  if (e.op === 'control' && e.who === 'target' && e.on !== 'static' && viewer !== undefined && u.owner === viewer) return false;
  if (e.op === 'siteRite' && e.on !== 'static' && !s.sites[u.c]?.inst) return false; // Desecrate: the ally must stand on a site to strike it
  if (e.disabledOnly && !isDisabled(s, u)) return false;
  if (e.wardedOnly && !warded(s, u)) return false;
  if (e.below && u.r === 'surface') return false;
  if (e.onAllySite && !(viewer !== undefined && s.sites[u.c]?.inst && s.sites[u.c]!.owner === viewer)) return false;
  if (e.named && unitCard(s, u).name.toLowerCase() !== e.named.toLowerCase()) return false;
  if (e.wounded && !(u.avatar ? s.players[u.owner].life < maxLife(s, u.owner) : u.damage > 0)) return false;
  if (e.surface && u.r !== 'surface') return false;
  if (e.fresh && (u.avatar || u.enteredTurn !== s.turn)) return false;
  if (e.evil && !isEvilFor(s, u, viewer)) return false;
  if (e.rarity?.length && (u.avatar || !e.rarity.includes(unitCard(s, u).rarity ?? ''))) return false;
  if (e.maxPower !== undefined && powerValue(s, u) > e.maxPower) return false;
  if (e.weaker) { const mine = self && s.units[self] ? powerValue(s, s.units[self]) : selfPower; if (mine !== undefined && !(powerValue(s, u) < mine)) return false; } // Codex "Stronger, Weaker": strictly less power
  if (e.minPower !== undefined && powerValue(s, u) < e.minPower) return false;
  return true;
}
/** Squares effect `i` may choose for "at target location" (only squares that have a site or a unit). */
/** Blasted Oak: a spell or ability that could aim at its location or anything there must (a reading of "in order of precedence": the location first) */
function oakCells(s: GameState): number[] { if (!poolHasKw(s, 'Draws every target')) return []; return s.perms.filter((m) => !m.under && !m.carrier && cardOf(s, m.inst).effects.some((e) => e.keyword === 'Draws every target')).map((m) => m.c); }
export function cellsFor(s: GameState, d: CardDef, i: number, origins0: Loc[], p?: PlayerId): number[] {
  const all = cellsFor0(s, d, i, origins0, p); const oak = oakCells(s); const hit = all.filter((c0) => oak.includes(c0)); return hit.length ? hit : all;
}
function cellsFor0(s: GameState, d: CardDef, i: number, origins0: Loc[], p?: PlayerId): number[] {
  const e = d.effects[i]; if (e?.who !== 'atTarget') return [];
  if (e.op === 'creep') { const o = origins0[0]; const m = o ? s.perms.find((x) => x.kind === 'aura' && x.one && x.c === o.c && s.inst[x.inst] === d.id) : undefined; return m ? orthAdjacent(m.c).filter((c0) => !m.visited?.includes(c0)) : []; }
  if (e.op === 'stepSelf') { const o = origins0[0]; const me = o ? Object.values(s.units).find((u) => u.c === o.c && u.r === o.r && u.owner === p && s.inst[u.inst] === d.id) : undefined;
    if (me) return nearby(me.c).filter((c0) => c0 !== me.c && stepOk(s, me, { c: me.c, r: me.r }, { c: c0, r: 'surface' }));
    // chosen as it is cast (a Genesis): the steps the card itself could take from where it arrives
    return o ? (d.keywords.includes('Airborne') ? nearby(o.c) : orthAdjacent(o.c)).filter((c0) => c0 !== o.c && (!!s.sites[c0] || d.keywords.includes('Voidwalk'))) : []; }
  if (e.op === 'mirror') return origins0[0] ? nearby(origins0[0].c).filter((c0) => c0 !== origins0[0].c && !!s.sites[c0]?.inst && !s.sites[c0]!.trap) : [];
  if (e.op === 'retrap') return origins0[0] ? orthAdjacent(origins0[0].c).filter((c0) => { const st = s.sites[c0]; return !!st?.inst && !st.trap && isTrap(cardOf(s, st.inst)); }) : [];
  if (e.op === 'regenesis') return origins0[0] ? nearby(origins0[0].c).filter((c0) => { const st = s.sites[c0]; return !!st?.inst && (!e.sub?.length || e.sub.some((x) => cardOf(s, st.inst!).subtypes.some((y) => y.toLowerCase() === x.toLowerCase()))); }) : [];
  if (e.op === 'voidSite') return origins0[0] ? orthAdjacent(origins0[0].c).filter((c0) => !!s.sites[c0]?.inst && !Object.values(s.units).some((u) => u.avatar && u.c === c0)) : [];
  if (e.op === 'locusts') return origins0[0] ? nearby(origins0[0].c).filter((c0) => !!s.sites[c0]?.inst) : [];
  if (e.op === 'pathfind' && e.stay) return origins0[0] ? orthAdjacent(origins0[0].c).filter((c0) => (!s.sites[c0] || !s.sites[c0]!.inst) && !siteMark(s, c0, 'No sites here')) : [];
  if (e.op === 'playSiteHand') return p !== undefined ? siteCells(s, p) : [];
  if (e.op === 'pathfind') { const av = p !== undefined ? s.units[s.players[p].avatar] : undefined; return av ? orthAdjacent(av.c).filter((c0) => (!s.sites[c0] || !s.sites[c0]!.inst) && !siteMark(s, c0, 'No sites here')) : []; }
  if (e.op === 'starfall') return origins0[0] ? auraArea(origins0[0].c, origins0[0].one).filter((c0) => !!s.sites[c0]?.inst) : [];
  // "… near the caster or an allied Dragon" (Incinerate): allied units of that kind count as origins too
  const origins = e.nearAlly && p !== undefined ? [...origins0, ...Object.values(s.units).filter((u) => u.owner === p && unitCard(s, u).subtypes.some((t) => t.toLowerCase() === e.nearAlly!.toLowerCase())).map((u) => ({ c: u.c, r: u.r }))] : origins0;
  const out: number[] = [];
  for (let c = 0; c < CELLS; c++) {
    if (e.siteKind && (!s.sites[c]?.inst || (e.siteKind === 'water') !== isWater(s, c))) continue;
    if (e.op === 'destroySite' && !s.sites[c]?.inst) continue;
    if (e.inBody && !origins.some((o) => bodyOfKind(s, o.c, 'water').includes(c))) continue;
    if (e.notHere && origins.some((o) => o.c === c)) continue;
    if (e.allySite && (s.sites[c]?.owner !== p || !s.sites[c]?.inst)) continue; // "in this body of water"
    if (e.op === 'rubble' && s.sites[c]) continue;
    if (e.op === 'replaceRubble' && !(s.sites[c] && !s.sites[c]!.inst)) continue;
    if (e.op === 'flood' && !s.sites[c]?.inst) continue;
    if (e.op === 'silence' && !s.sites[c]?.inst) continue;
    if (e.op === 'flood' && e.until !== 'turn' && !nearby(c).some((x) => x !== c && isWater(s, x))) continue; // "near your body of water"
    if ((s.sites[c] || Object.values(s.units).some((u) => u.c === c) || e.op === 'rubble') && origins.some((o) => squareInRange(o.c, c, e.range))) out.push(c);
  }
  const busy = (c: number) => Object.values(s.units).some((u) => u.c === c) ? 0 : 1;
  return out.sort((a, b) => busy(a) - busy(b) || a - b); // squares with units first
}
/** Where a teleport effect may send unit `u`. */
/** Where a movement effect may send unit `u` (`from` is the card's own location, for toward / away / here). */
export function teleportCells(s: GameState, e: Effect, u: Unit | undefined, from?: Loc | null): number[] {
  if (!u) return [];
  if (e.move === 'step' && (has(s, u, 'Immobile') || isDisabled(s, u))) return []; // a step is the unit's own
  const dist = (a: number, b: number) => { const [x1, y1] = xy(a), [x2, y2] = xy(b); return Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2)); };
  const enterable = (c: number) => (!!s.sites[c] || (has(s, u, 'Voidwalk') && !u.avatar)) || e.move === 'drag';
  const out: number[] = [];
  for (let c = 0; c < CELLS; c++) {
    if (c === u.c) continue;
    switch (e.dest) {
      case 'site': if (s.sites[c]?.inst) out.push(c); break;
      case 'adjacent': if (orthAdjacent(u.c).includes(c) && enterable(c) && (!e.siteKind || (s.sites[c]?.inst && (e.siteKind === 'water') === isWater(s, c))) && (!e.inBody || !from || bodyOfKind(s, from.c, 'water').includes(c))) out.push(c); break;
      case 'toward': if (from && orthAdjacent(u.c).includes(c) && enterable(c) && dist(c, from.c) < dist(u.c, from.c)) out.push(c); break;
      case 'closestEvil': { // "step toward the closest Evil" (Persecutor): a step that gets nearer to the nearest Evil minion
        const evil = Object.values(s.units).filter((x) => x.id !== u.id && isEvilFor(s, x, u.owner)); if (!evil.length) break;
        const best = Math.min(...evil.map((x) => dist(u.c, x.c))); const goal = evil.filter((x) => dist(u.c, x.c) === best);
        if (orthAdjacent(u.c).includes(c) && enterable(c) && !(u.avatar && !s.sites[c]) && goal.some((x) => dist(c, x.c) < best)) out.push(c); break; }
      case 'adjacentVoid': if (orthAdjacent(u.c).includes(c) && !s.sites[c] && !u.avatar) out.push(c); break; // "pull it into a void it's adjacent to"
      case 'away': if (from && orthAdjacent(u.c).includes(c) && enterable(c) && dist(c, from.c) > dist(u.c, from.c)) out.push(c); break;
      case 'here': case 'caster': case 'random': case 'to': break;
      default: if (nearby(u.c).includes(c) && enterable(c) && !(u.avatar && !s.sites[c]) && (!e.siteOnly || !!s.sites[c]?.inst)) out.push(c);
    }
  }
  return out;
}
const chosenDest = (e: Effect) => !e.dest || e.dest === 'nearby' || e.dest === 'site' || e.dest === 'adjacent' || e.dest === 'closestEvil';
/** Directions a projectile from `from` would hit something (for the AI and the pop-up). */
export function shotDirs(s: GameState, p: PlayerId, from: Loc, steps = 9): [number, number][] {
  return ([[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]).filter(([dx, dy]) => !!projectileHit(s, p, from, dx, dy, steps));
}
/** Where a projectile lands (rulebook p34 "Projectiles"; Codex "Projectile"): it flies from `from` in a cardinal
 *  direction within the same region and stops at the first square holding a unit it can hit, ignoring the shooter,
 *  allies at its starting square, and Stealthed minions (p34 "Stealth"). Returns every unit it could hit there:
 *  when there are several, the shooter chooses. */
export function projectileCandidates(s: GameState, p: PlayerId, from: Loc, dx: number, dy: number, steps: number, self?: string, wrapY = false): Unit[] {
  const [x, y] = xy(from.c); const region = regionOf(s, from);
  for (let i = 0; i <= steps; i++) {
    if (wrapY && i >= ROWS) return []; // "May shoot across the top and bottom edges": once round, no further
    const c = cell(x + dx * i, wrapY ? (((y + dy * i) % ROWS) + ROWS) % ROWS : y + dy * i); if (c < 0) return [];
    const sees = !!self && !!s.units[self] && has(s, s.units[self], 'Sees Stealth');
    if (i > 0 && poolHasKw(s, 'Projectiles stop at its edge') && s.sites[c]?.inst && !siteSilenced(s, c) && cardOf(s, s.sites[c]!.inst!).effects.some((x) => x.keyword === 'Projectiles stop at its edge')) return []; // Impenetrable Copse
    if (i > 0 && poolHasKw(s, 'Stops enemy projectiles') && Object.values(s.units).some((e) => e.c === c && e.owner !== p && !isDisabled(s, e) && unitCard(s, e).effects.some((x) => x.keyword === 'Stops enemy projectiles'))) return []; // Sir Morien
    const over = (e: Unit) => unitCard(s, e).effects.some((x) => x.keyword === 'Projectiles fly over it' || x.keyword === 'Projectiles fly over it and adjacent allies') || (poolHasKw(s, 'Projectiles fly over it and adjacent allies') && Object.values(s.units).some((k) => k.id !== e.id && k.owner === e.owner && [k.c, ...orthAdjacent(k.c)].includes(e.c) && unitCard(s, k).effects.some((x) => x.keyword === 'Projectiles fly over it and adjacent allies')));
    const there = Object.values(s.units).filter((e) => e.c === c && regionOf(s, e) === region && e.id !== self && !(i === 0 && e.owner === p) && (sees || !hasStealth(s, e)) && !over(e));
    if (there.length) return there.sort((a, b) => Number(a.owner === p) - Number(b.owner === p)); // enemies listed first
  }
  return [];
}
function projectileHit(s: GameState, p: PlayerId, from: Loc, dx: number, dy: number, steps: number, self?: string, pick?: string): Unit | null {
  const there = projectileCandidates(s, p, from, dx, dy, steps, self);
  return there.find((u) => u.id === pick) ?? there[0] ?? null;
}
/** Indices of a card's effects that happen on `on` (and, for activated abilities, come from the same line as effect `fx`). */
export function effectsOn(d: CardDef, on: Trigger, fx?: number): number[] {
  const line = fx === undefined ? undefined : d.effects[fx]?.line;
  return d.effects.map((e, i) => [e, i] as const).filter(([e, i]) => e.on === on && !e.afterSite && (fx === undefined || (line === undefined ? i === fx : e.line === line))).map(([, i]) => i);
}
/** Units effect `i` of card `d` may target, measured from `origins` (spellcasters for magic, the source otherwise). */
export function targetsFor(s: GameState, p: PlayerId, d: CardDef, i: number, origins: Loc[], self?: string): string[] {
  const all = targetsFor0(s, p, d, i, origins, self); const oak = oakCells(s); if (!oak.length) return all; const hit = all.filter((id) => s.units[id] && oak.includes(s.units[id].c)); return hit.length ? hit : all;
}
function targetsFor0(s: GameState, p: PlayerId, d: CardDef, i: number, origins: Loc[], self?: string): string[] {
  const e = d.effects[i];
  if (!e || e.who !== 'target' || e.ref) return [];
  if (e.op === 'cull') return origins[0] ? cullTied(s, origins[0], e.extreme ?? 'weakest').map((u) => u.id) : [];
  if (e.op === 'attachSelf') return origins[0] ? Object.values(s.units).filter((u) => !u.avatar && nearby(origins[0].c).includes(u.c)).map((u) => u.id) : [];
  const targeted = e.targets !== false;
  return Object.values(s.units).filter((u) => {
    if (targeted && u.owner !== p && hasStealth(s, u)) return false; // Codex "Stealth": cannot be targeted by the opponent
    if (targeted && d.type === 'Magic' && has(s, u, "Can't be targeted by magic")) return false;
    if (targeted && protectedFrom(s, u, d, !!self && d.type === 'Minion')) return false;
    if (targeted && u.owner !== p && poolHasKw(s, "Beasts here can't be targeted by enemies") && unitCard(s, u).subtypes.includes('Beast') && s.sites[u.c]?.inst && !siteSilenced(s, u.c) && cardOf(s, s.sites[u.c]!.inst!).effects.some((x) => x.keyword === "Beasts here can't be targeted by enemies")) return false;
    if (targeted && d.rarity === 'Ordinary' && cardOf(s, u.inst).effects.some((x) => x.keyword === 'Untouchable by the Ordinary') && !silenced(s, u)) return false;
    if ((e.op === 'destroy' || e.op === 'banish' || e.op === 'bounce') && u.avatar) return false;
    if (e.tappedOnly && !u.tapped) return false;
    switch (e.only) {
      case 'minion': if (u.avatar) return false; break;
      case 'avatar': if (!u.avatar) return false; break;
      case 'enemy': if (u.owner === p) return false; break;
      case 'ally': if (u.owner !== p) return false; break;
      case 'enemyMinion': if (u.avatar || u.owner === p) return false; break;
      case 'allyMinion': if (u.avatar || u.owner !== p) return false; break;
    }
    if (e.other && u.id === self) return false;
    if (!fits(s, e, u, self, Math.floor((d.attack + d.defense) / 2), p)) return false;
    if (e.inBody && !origins.some((o) => bodyOfKind(s, o.c, 'water').includes(u.c))) return false; // "Staying within this body of water"
    if (e.riverRun) return origins.some((o) => riverRun(s, o.c).includes(u.c)) && u.r === 'surface'; // River Rapids
    if (e.square) return origins.some((o) => o.c === u.c); // its square, above or below (Unland Eel)
    return origins.some((o) => inRange(s, o, u, e.range, targeted));
  }).map((u) => u.id);
}
/** Where targeted magic is measured from. */
export const casterOrigins = (s: GameState, p: PlayerId): Loc[] => spellcasters(s, p).map((u) => ({ c: u.c, r: u.r }));
/** Units a card's first targeted effect may choose (kept for callers that only need one target). */
export function validTargets(s: GameState, p: PlayerId, d: CardDef, origin?: Loc): string[] {
  const on: Trigger = d.type === 'Magic' ? 'cast' : 'genesis';
  const i = d.effects.findIndex((x) => x.who === 'target' && x.on === on);
  if (i < 0) return [];
  return targetsFor(s, p, d, i, origin ? [origin] : casterOrigins(s, p));
}
/** Turn an action's old single `target` into per-effect choices. */
function choicesOf(d: CardDef, idx: number[], choices?: (Choice | null)[], target?: string): (Choice | null)[] {
  const out = (choices ?? []).slice();
  if (target) { const i = idx.find((k) => d.effects[k].who === 'target'); if (i !== undefined && !out[i]?.target) out[i] = { ...(out[i] ?? {}), target }; }
  return out;
}
/** Check the choices for effects `idx` of card `d`. */
function checkChoices(s: GameState, p: PlayerId, d: CardDef, idx: number[], ch: (Choice | null)[], origins: Loc[], self?: string): Check {
  for (const i of idx) {
    const e = d.effects[i]; const c = ch[i] ?? undefined;
    if (e.optional && c?.skip) continue;
    if (e.alt && (ch[e.alt.at]?.alt ?? 0) !== e.alt.opt) continue; // the other option of an either/or
    // "A unless you discard a card": the discard can only be chosen with a card to discard (the card being cast does not count)
    if (e.alt && e.op === 'discard' && !e.random && e.who === 'controller') {
      const h = s.players[p].hand.filter((x) => (e.deck === 'atlas' ? cardOf(s, x).type === 'Site' : e.deck === 'spellbook' ? cardOf(s, x).type !== 'Site' : true));
      if (h.length - (!self && h.some((x) => s.inst[x] === d.id) ? 1 : 0) < 1) return no('You have no card to discard for that option.');
    }
    if (e.who === 'target' && !e.ref) {
      const ok = targetsFor(s, p, d, i, origins, self);
      if (!ok.length) return no(`${d.name} has no valid target in range. A spell that says "target" needs a legal target when it is cast, in range and in the same region as the caster.`, 'Target');
      if (!c?.target || !ok.includes(c.target)) return no('Choose a valid target: in range and in the same region as a spellcaster you control (or the card using the ability), and not a stealthed or otherwise protected enemy.', 'Target');
    }
    if (e.who === 'object') {
      const o = objectsFor(s, p, d, i, origins, self); const words = (e.kinds ?? ['minion']).join(', ').replace(/, ([^,]+)$/, ' or $1');
      if (!o.units.length && !o.perms.length) return no(`${d.name} has no ${words} to choose in range.`, 'Target');
      const okU = !!c?.target && o.units.includes(c.target), okP = !!c?.perm && o.perms.includes(c.perm);
      if (okU === okP) return no(`Choose one ${words} in range.`, 'Target');
      if (e.op === 'displace' && (c?.cell === undefined || !displaceCells(s, okU ? { target: c!.target } : { perm: c!.perm }).includes(c.cell))) return no('Choose the square one diagonal step away where it lands.', 'Teleport');
    }
    if (e.x && c?.n !== undefined && (!Number.isInteger(c.n) || c.n < 0 || c.n > 99)) return no('Choose a number from 0 up.');
    if (e.op === 'playSiteHand') {
      if (!s.players[p].hand.some((x) => cardOf(s, x).type === 'Site')) return no('You have no site in hand to play. Choose to draw a site instead.', 'Site');
      if (!c?.card || !s.players[p].hand.includes(c.card) || cardOf(s, c.card).type !== 'Site') return no('Choose a site from your hand to play.', 'Site');
      const ok = siteCells(s, p); if (!ok.length) return no('There is no square where you can play a site. Choose to draw a site instead.', 'Site');
      if (c.cell === undefined || !ok.includes(c.cell)) return no(sitesOf(s, p).length ? 'A site must go on a void or rubble square next to a site you control (not diagonally).' : "Your first site goes on your Avatar's square.", 'Site');
      continue;
    }
    if (e.who === 'atTarget' && !e.refCell) { const ok = cellsFor(s, d, i, origins, p); if (!ok.length) return no(`${d.name} has no location in range.`); if (c?.cell === undefined || !ok.includes(c.cell)) return no('Choose a location in range.'); }
    if (e.op === 'push' && e.pushEach && c?.pushes && Object.entries(c.pushes).some(([id, to]) => !s.units[id] || !orthAdjacent(s.units[id].c).includes(to))) return no('Each unit is pushed one step, to a square next to it.');
    if (e.op === 'shoot' && (!c?.dir || Math.abs(c.dir[0]) + Math.abs(c.dir[1]) !== 1)) return no('Choose a direction to shoot.');
    if (e.op === 'mask') { const k = c?.card; if (!k || !(s.players[p].collection ?? []).includes(k) || cardOf(s, k).type !== 'Avatar') return no('Choose an Avatar from your collection.'); }
    if (e.op === 'mephSummon') { const me = self ? s.units[self] : undefined; const k = c?.card; if (!me) return no('No one to call it.'); if (s.active !== p) return no('Only on your turn.'); if (s.used?.[`meph:${me.id}`] === s.turn) return no('Once on your turn.');
      if (!k || !s.players[p].hand.includes(k) || cardOf(s, k).type !== 'Minion' || !evilCard(cardOf(s, k))) return no('Choose an Evil minion in your hand.', 'Evil'); if (c?.cell === undefined || !orthAdjacent(me.c).includes(c.cell) || !s.sites[c.cell]?.inst) return no('Choose an adjacent site.'); }
    if (e.op === 'dragonlord') { const pl = s.players[p]; const k = pl.aside; if (!k) return no('No Dragon was set aside.'); const dg = cardOf(s, k); if (s.used?.[`dl:${p}`] === s.turn) return no('Once on your turn.'); if (s.active !== p) return no('Only on your turn.');
      if (!ELEMENTS.every((el) => thresholdOf(s, p)[el] >= (dg.thresholds[el] ?? 0))) return no(`You need ${dg.name}'s threshold.`, 'Threshold'); if (pl.mana < 3) return no('It costs (3).'); }
    if (e.op === 'animate') { const m = c?.perm ? s.perms.find((x) => x.id === c.perm) : undefined; const me = self ? s.units[self] : undefined; if (!m || m.kind !== 'artifact' || m.under || !me || !nearby(me.c).includes(m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c)) return no('Choose a nearby artifact to animate.'); }
    if (e.op === 'contract') { const v = c?.units?.[0] ? s.units[c.units[0]] : undefined; if (v ? !accordOk(s, v, p, e) : s.players[p].life < (e.n ?? 4)) return no(v ? `${unitCard(s, v).name} isn't something the demon will take.` : `${d.name} costs ${e.n ?? 4} life, or a sacrifice.`); }
    if (e.op === 'rasputin') { const v = c?.target ? s.units[c.target] : undefined; if (!v || v.owner !== p || v.avatar || !isEvilFor(s, v, p)) return no('Choose an Evil ally to banish.', 'Evil'); if (s.players[p].mana < d.cost) return no(`Casting ${d.name} costs (${d.cost}).`); }
    if (e.op === 'deathspeak') { const k = c?.cards?.[0]; if (!k || !([0, 1] as PlayerId[]).some((q) => s.players[q].cemetery.includes(k)) || cardOf(s, k).type !== 'Minion') return no('Choose a dead minion.'); if (!s.players[p].deathsDoor && s.players[p].mana < cardOf(s, k).cost) return no(`A copy of ${cardOf(s, k).name} costs (${cardOf(s, k).cost}).`); }
    if (e.op === 'evict') { if (c?.cell === undefined || !sitesOf(s, p).includes(c.cell) || !isWater(s, c.cell)) return no('Choose an allied water site.'); if (!c.dir || Math.abs(c.dir[0]) + Math.abs(c.dir[1]) !== 1) return no('Choose the direction it overflows.'); }
    if (e.op === 'archimago') { const cs = [...new Set(c?.cards ?? [])]; if (cs.length !== (e.n ?? 3) || !cs.every((k) => s.players[p].cemetery.includes(k) && cardOf(s, k).type === 'Magic')) return no(`Choose ${e.n ?? 3} magic spells in your cemetery; the first is the one copied.`); }
    if (e.op === 'pull' && e.dest !== 'body') { const v = c?.target ? s.units[c.target] : undefined; if (c?.cell === undefined || !isWater(s, c.cell)) return no('Choose a water site.'); if (!v || v.r !== 'surface' || !orthAdjacent(c.cell).includes(v.c)) return no('Choose an aboveground unit next to that water site.'); }
    if (e.op === 'slide' && (!c?.dir || c.dir[1] !== 0 || Math.abs(c.dir[0]) !== 1)) return no('Choose left or right.');
    if (e.op === 'shiftRealm' && (!c?.dir || c.dir[0] !== 0 || Math.abs(c.dir[1]) !== 1)) return no('Choose north or south.');
    if (e.op === 'windblast' && (!c?.dir || Math.abs(c.dir[0]) + Math.abs(c.dir[1]) !== 1)) return no('Choose a direction: up, down, left or right.');
    if (e.op === 'roll' && (!c?.dir || Math.abs(c.dir[0]) + Math.abs(c.dir[1]) !== 1)) return no('Choose which way to push it.');
    if (e.op === 'maw' && c?.dir && Math.abs(c.dir[0]) + Math.abs(c.dir[1]) !== 1) return no('Choose which way it rolls.');
    if (e.op === 'shoot' && e.distinctDirs && c?.dirs && new Set(c.dirs.map((x) => x.join())).size !== c.dirs.length) return no('Each projectile goes in a different direction.', 'Projectile');
    if (e.op === 'shoot' && c?.hit && origins[0] && !projectileCandidates(s, p, origins[0], c.dir![0], c.dir![1], 9, self).some((u) => u.id === c.hit)) return no('The projectile stops at the first square with a unit it can hit; that unit is not there.', 'Projectile');
    if (e.op === 'chain' && c?.chain?.length) {
      const k = chainBase(d, idx, i); let prev = k !== undefined ? ch[k]?.target : undefined; const used = [prev];
      for (const id of c.chain) { if (!chainNext(s, p, d, i, prev, used).includes(id)) return no('Each extra target must be a new unit nearby the previous one, in its region.', 'Target'); used.push(id); prev = id; }
      const left = s.players[p].mana - (d.type === 'Magic' && idx.includes(i) && d.effects[i].on === 'cast' ? costOf(s, p, d) : 0);
      if ((e.pay ?? 0) * c.chain.length > left) return no(`Each extra target costs ${e.pay} mana: ${c.chain.length} cost ${(e.pay ?? 0) * c.chain.length} and you would have ${Math.max(0, left)} left.`, 'Mana');
    }
    if (e.op === 'moveSite' && !c?.skip && (c?.cell === undefined || !origins[0] || !siteMoveCells(s, origins[0].c).includes(c.cell))) return no('Choose a nearby void for the site to move to.', 'Site');
    if (e.op === 'moveAura' && (c?.cell === undefined || !origins[0] || !auraSteps(origins[0].c).includes(c.cell))) return no('Choose a neighbouring joint for the aura, or skip the move.', 'Aura');
    if (e.op === 'teleport' && chosenDest(e) && (e.who === 'target' || e.who === 'self')) { const u = c?.target ? s.units[c.target] : self ? s.units[self] : undefined; if (c?.cell === undefined || !teleportCells(s, e, u, origins[0]).includes(c.cell)) return no('Choose where it goes.'); }
  }
  return { ok: true };
}

/** An artifact atop a site where an aura says "Minions and artifacts atop affected sites are disabled" (rulebook p33 "Disabled"). */
/** An artifact switched off by an aura that disables or silences artifacts too. */
export function permOff(s: GameState, m: Permanent): boolean {
  if (m.kind !== 'artifact') return false;
  const at = m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c;
  return s.perms.some((a) => a.kind === 'aura' && a.wall === undefined && auraArea(a.c, a.one).includes(at) && cardOf(s, a.inst).effects.some((e) => e.on === 'static' && (e.keyword === 'Disabled' || e.keyword === 'Silenced') && e.artifactsToo));
}
/** Everything in the realm a player controls that can carry abilities. */
export function sourcesOf(s: GameState, p: PlayerId): { src: Source; inst: string; loc: Loc; unit?: Unit }[] {
  const out: { src: Source; inst: string; loc: Loc; unit?: Unit }[] = [];
  for (const u of Object.values(s.units)) if (u.owner === p && !silenced(s, u)) out.push({ src: { unit: u.id }, inst: u.inst, loc: { c: u.c, r: u.r }, unit: u });
  for (const m of s.perms) if (m.owner === p && !permOff(s, m)) { const b = m.carrier ? s.units[m.carrier] : undefined; out.push({ src: { perm: m.id }, inst: m.inst, loc: b ? { c: b.c, r: b.r } : { c: m.c, r: 'surface', ...(m.kind === 'aura' ? { aura: true, ...(m.one ? { one: true } : {}) } : {}) } }); }
  for (let c = 0; c < CELLS; c++) { const st = s.sites[c]; if (st?.inst && st.owner === p && !siteSilenced(s, c)) out.push({ src: { site: c }, inst: st.inst, loc: { c, r: 'surface' } }); }
  return out;
}
export function sourceOf(s: GameState, src: Source): { inst: string; owner: PlayerId; loc: Loc; unit?: Unit; tapped: boolean } | null {
  if ('unit' in src) { const u = s.units[src.unit]; return u ? { inst: u.inst, owner: u.owner, loc: { c: u.c, r: u.r }, unit: u, tapped: u.tapped } : null; }
  if ('perm' in src) { const m = s.perms.find((x) => x.id === src.perm); if (!m) return null; const b = m.carrier ? s.units[m.carrier] : undefined; return { inst: m.inst, owner: m.owner, loc: b ? { c: b.c, r: b.r } : { c: m.c, r: 'surface', ...(m.kind === 'aura' ? { aura: true, ...(m.one ? { one: true } : {}) } : {}) }, tapped: !!m.tapped }; }
  if ('hand' in src) { const o = ([0, 1] as PlayerId[]).find((q) => s.players[q].hand.includes(src.hand)); if (o === undefined) return null; const av = s.units[s.players[o].avatar]; return { inst: src.hand, owner: o, loc: { c: av.c, r: av.r }, tapped: false }; }
  if ('grave' in src) { const o = ([0, 1] as PlayerId[]).find((q) => s.players[q].cemetery.includes(src.grave)); if (o === undefined) return null; const av = s.units[s.players[o].avatar]; return { inst: src.grave, owner: o, loc: { c: av.c, r: av.r }, tapped: false }; }
  const st = s.sites[src.site]; return st?.inst && st.owner !== null ? { inst: st.trap ?? st.inst, owner: st.owner, loc: { c: src.site, r: 'surface' }, tapped: !!st.tapped } : null;
}
/** Cards in a player's cemetery with an ability that is used from there. */
export function graveSources(s: GameState, p: PlayerId): { src: Source; inst: string; loc: Loc; unit?: Unit }[] {
  const av = s.units[s.players[p].avatar];
  return [...s.players[p].cemetery.filter((i) => cardOf(s, i).effects.some((e) => e.fromGrave)).map((i) => ({ src: { grave: i } as Source, inst: i, loc: { c: av.c, r: av.r } })),
    // and cards in hand with an ability used from there (rule cluster transform-from-hand)
    ...s.players[p].hand.filter((i) => cardOf(s, i).effects.some((e) => e.fromHand)).map((i) => ({ src: { hand: i } as Source, inst: i, loc: { c: av.c, r: av.r } }))];
}
const srcKey = (src: Source) => ('unit' in src ? 'u' + src.unit : 'perm' in src ? 'm' + src.perm : 'grave' in src ? 'g' + src.grave : 'hand' in src ? 'h' + src.hand : 's' + src.site);
/** An ability's mana cost. "Pay the difference in cost to transform …" (Bearserker, Sinister Pond): the new card's cost less the old one's. */
function abilityCost(s: GameState, src: Source, d: CardDef, e: Effect, fx: number, choices?: Choice[]): number {
  if (!e.payDiff) return e.cost ?? 0;
  const i = effectsOn(d, e.on, fx).find((k) => d.effects[k].op === 'transform'); const c = i === undefined ? undefined : choices?.[i];
  const v = c?.target ? s.units[c.target] : undefined; const card = 'hand' in src ? src.hand : c?.card;
  return v && card ? Math.max(0, cardOf(s, card).cost - unitCard(s, v).cost) : 0;
}
const selfUnit = (s: GameState, src?: Source) => (src && 'unit' in src ? src.unit : undefined);
const bearerOf = (s: GameState, src?: Source) => (src && 'perm' in src ? s.perms.find((m) => m.id === src.perm)?.carrier : undefined);

/** A triggered ability: resolve it now when it needs no decision, otherwise queue it for its controller. */
const TRIG_NAME: Partial<Record<Trigger, string>> = { deathrite: 'Deathrite', genesis: 'Genesis', startTurn: 'start of turn', endTurn: 'end of turn', dies: 'reaction', damaged: 'reaction', attacks: 'reaction', enters: 'reaction', kills: 'reaction', casts: 'reaction', asked: 'reaction', expires: 'reaction', summons: 'reaction' };
function fire(s: GameState, inst: string, on: Trigger, p: PlayerId, loc: Loc | null, src?: Source, subject?: string, only?: number[]) {
  const d = cardOf(s, inst); const all = only ?? effectsOn(d, on); const idx = all.filter((i) => needMet(s, p, d.effects[i])); // "(E)(E) — Genesis → …" needs that threshold (p18)
  if (all.length && !idx.length && s.phase !== 'over') { const e = d.effects[all[0]]; log(s, `${d.name}: its ${TRIG_NAME[on] ?? on} ability needs ${ELEMENTS.filter((el) => e.need?.[el]).map((el) => `${e.need![el]} ${el}`).join(' and ')} threshold, which ${pname(p)} doesn't have, so it does nothing.`, p); return; }
  if (!idx.length || s.phase === 'over') return;
  // a forced effect with at most one way to go needs no answer (the weakest minion with no tie, the only square left to spread to)
  const pre: (Choice | null)[] = []; let forced = false;
  if (loc) for (const i of idx) { const e = d.effects[i]; if (e.op !== 'cull' && e.op !== 'creep' && e.op !== 'attachSelf') continue; forced = true;
    const opts = e.who === 'target' ? targetsFor(s, p, d, i, [loc]) : cellsFor(s, d, i, [loc], p);
    if (e.op === 'attachSelf' && src && 'perm' in src && s.perms.find((m) => m.id === src.perm)?.carrier) pre[i] = {}; // still carried: nothing happens
    else if (opts.length <= 1) pre[i] = e.who === 'target' ? { ...(opts[0] ? { target: opts[0] as string } : {}) } : { ...(opts[0] !== undefined ? { cell: opts[0] as number } : {}) };
  }
  if (forced && idx.every((i) => pre[i] || !(needsChoice(d.effects[i]) || d.effects[i].op === 'manual' || d.effects[i].optional))) { resolve(s, d, idx, p, loc, pre, src, subject); return; }
  if (idx.some((i) => needsChoice(d.effects[i]) || d.effects[i].op === 'manual' || d.effects[i].optional)) {
    (s.queue ??= []).push({ id: `q${s.nextId++}`, by: idx.some((i) => d.effects[i].chooser === 'active') ? s.active : p, inst, fx: idx, loc, ...(src ? { src } : {}), ...(subject ? { subject } : {}) });
    log(s, `${d.name}: ${TRIG_NAME[on] ?? on} ability waits for ${pname(p)}.`, p);
    return;
  }
  resolve(s, d, idx, p, loc, [], src, subject);
}
/** Cards chosen by the last pick ("If any are Demons, …") and units that effect brought into the realm ("They gain Charge"). */
let lastPicked: CardDef[] = []; let lastNew: string[] = []; let lastNamed: string | undefined;
/** The unit casting the magic now resolving ("each other unit" leaves it out). */
let castBy: string | undefined;
/** Reactions ("Whenever …") of every card in the realm to something that happened to unit `u`. */
let reacting = 0;
/** `u` is the unit the event is about (for kills and casts: the one who killed or cast); `subject` is what "it" means in the text (the killed unit; default u). */
function react(s: GameState, on: 'dies' | 'damaged' | 'attacks' | 'enters' | 'kills' | 'casts' | 'stops' | 'summons' | 'unburrows' | 'submerges', u: Unit, subject?: Unit, spell?: CardDef) {
  if (reacting > 6 || s.phase === 'over') return; // a chain of reactions stops eventually
  reacting++; const wasSubj = subjectNow; subjectNow = subject;
  try {
    // Rulebook p31 "Triggered Abilities": competing events go on the storyline non-active player first.
    for (const p of [other(s.active), s.active] as PlayerId[]) for (const x of sourcesOf(s, p)) {
      if (on === 'dies' && x.unit?.id === u.id) continue;
      const d = cardOf(s, x.inst);
      const idx = d.effects.map((e, i) => [e, i] as const).filter(([e]) => e.on === on && e.ev && evMatches(s, e.ev, p, x.loc, x.unit?.id, x.src, u) && (!e.ev.magic || spell?.type === 'Magic')).map(([, i]) => i);
      if (x.unit && isDisabled(s, x.unit)) continue;
      if (idx.length && d.effects[idx[0]].ev?.first) (s.used ??= {})['first:' + srcKey(x.src)] = s.turn; // "The first minion that enters here"
      if (idx.length && d.effects[idx[0]].ev?.turnFirst) (s.used ??= {})['tfirst:' + srcKey(x.src)] = s.turn;
      if (idx.length) fire(s, x.inst, on, p, x.loc, x.src, (subject ?? u).id, idx);
    }
  } finally { reacting--; subjectNow = wasSubj; }
  if (on === 'stops') for (const m of s.perms) if (m.carrier === u.id && !m.visited?.includes(u.c) && s.sites[u.c]?.inst) (m.visited ??= []).push(u.c);
  if (on === 'stops' && u.avatar && s.units[u.id]) { const st = s.sites[u.c]; if (st?.inst && !st.trap && !siteSilenced(s, u.c) && !s.usedGame?.[`vault:${u.c}`] && cardOf(s, st.inst).effects.some((e) => e.keyword === 'Vault')) { (s.usedGame ??= {})[`vault:${u.c}`] = true; for (let k = 0; k < 3; k++) drawCard(s, u.owner, 'spellbook'); s.players[u.owner].skipTurn = true; log(s, `${cardOf(s, st.inst).name}: ${pname(u.owner)} draws three cards and will skip their next turn.`, null); } }
  if (on === 'enters' && u.quest === u.c && s.units[u.id] && !isDisabled(s, u)) { delete u.quest; log(s, `${unitCard(s, u).name} reaches the site of his quest: ${pname(u.owner)} draws a card.`, u.owner); drawCard(s, u.owner, 'spellbook');
    if (s.units[u.id]) fire(s, u.inst, 'genesis', u.owner, { c: u.c, r: u.r }, { unit: u.id }); }
  if (on === 'enters' && CORNERS.includes(u.c) && s.units[u.id] && !u.corners?.includes(u.c)) (u.corners ??= []).push(u.c);
}
function evMatches(s: GameState, f: NonNullable<Effect['ev']>, p: PlayerId, at: Loc, self: string | undefined, src: Source, u: Unit): boolean {
  if (f.self && !(u.id === self || ('perm' in src && s.perms.find((m) => m.id === src.perm)?.carrier === u.id))) return false; // the other conditions still apply (Wayfaring Pilgrim: "enters each corner … for the first time")
  if (f.other && u.id === self) return false;
  if (f.notKw && has(s, u, f.notKw)) return false;
  if (f.avatar && !u.avatar) return false;
  if (f.side === 'enemy' && u.owner === p) return false;
  if (f.side === 'ally' && u.owner !== p) return false;
  if (f.minion && u.avatar) return false;
  if (f.cast && !arrivedCast) return false;
  if (f.nearAlliedSite && !(s.sites[u.c]?.inst && s.sites[u.c]!.owner === p && nearby(at.c).includes(u.c))) return false;
  if (f.intoVoid && s.sites[u.c]) return false;
  if (f.fromVoid && !(s.sites[u.c]?.inst && enteredFromVoid)) return false;
  if (f.strongest) { const dead = subjectNow; const pw = dead ? cardOf(s, dead.inst).attack : -1; if (!dead || dead.avatar || Object.values(s.units).some((x) => !x.avatar && x.owner === dead.owner && power(s, x) > pw)) return false; }
  if (f.knightly ? !(knightly(unitCard(s, u)) || f.names?.includes(unitCard(s, u).name)) : f.names && !f.names.includes(unitCard(s, u).name)) return false;
  if (f.sub?.length && !subMatch(s, u, f.sub, p)) return false;
  if (f.range === 'here' && !(at.aura ? auraArea(at.c, at.one).includes(u.c) : u.c === at.c)) return false;
  if (f.range === 'nearby' && !(sameRegion(s, u, at) && nearby(at.c).includes(u.c))) return false;
  if (f.first && s.used?.['first:' + srcKey(src)] !== undefined) return false;
  if (f.turnFirst && s.used?.['tfirst:' + srcKey(src)] === s.turn) return false;
  if (f.inBody && !(s.sites[u.c]?.inst && isWater(s, at.c) && bodyOfKind(s, at.c, 'water').includes(u.c))) return false;
  if (f.lone && Object.values(s.units).some((x) => x.id !== u.id && x.owner === u.owner && x.c === u.c && x.r === u.r)) return false;
  if (f.newSite) { const m = 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; if (!m || !s.sites[u.c]?.inst || m.visited?.includes(u.c)) return false; }
  if (f.affectedWater && !(at.aura && auraArea(at.c, at.one).includes(u.c) && isWater(s, u.c) && u.r === 'surface')) return false;
  if (f.corner && !(CORNERS.includes(u.c) && !u.corners?.includes(u.c))) return false; // Codex "Corner": squares 1, 5, 16, 20
  return true;
}
const CORNERS = [cell(0, 0), cell(COLS - 1, 0), cell(0, ROWS - 1), cell(COLS - 1, ROWS - 1)];
function fireAll(s: GameState, p: PlayerId, on: 'startTurn' | 'endTurn') {
  for (const x of sourcesOf(s, p)) { const d = cardOf(s, x.inst); const idx = effectsOn(d, on).filter((i) => !d.effects[i].eachTurn); if (idx.length) fire(s, x.inst, on, p, x.loc, x.src, undefined, idx); }
  // "At the end of each turn" / "At the start of each player's turn": cards of both players
  for (const q of [p, other(p)] as PlayerId[]) for (const x of sourcesOf(s, q)) { const d = cardOf(s, x.inst); const idx = effectsOn(d, on).filter((i) => d.effects[i].eachTurn); if (idx.length) fire(s, x.inst, on, q, x.loc, x.src, undefined, idx); }
}
/** A site that keeps some units out ("Units with 3 or more power can't enter this site"). */
function entryBlocked(s: GameState, u: Unit, c: number, ground = true): boolean {
  if (!u.avatar && (poolHasKw(s, 'Bars Evil minions') || poolHasKw(s, 'Bars Airborne minions'))) for (const m of s.perms) { if (m.kind !== 'artifact' || m.carrier || m.c !== c) continue; const fx = cardOf(s, m.inst).effects;
    if ((fx.some((e) => e.keyword === 'Bars Evil minions') && isEvil(s, u)) || (fx.some((e) => e.keyword === 'Bars Airborne minions') && has(s, u, 'Airborne'))) return true; }
  const st = s.sites[c]; if (!st?.inst) return false;
  // a site's own rule, or one from a minion standing on it ("Allies can't enter this site")
  if (protectedFrom(s, u, cardOf(s, st.inst), false)) return false; // Protected from sites: they can't impede it
  const holders = [cardOf(s, st.inst), ...Object.values(s.units).filter((x) => x.c === c && x.id !== u.id).map((x) => unitCard(s, x))];
  return holders.some((hd) => hd.effects.some((e) => e.on === 'static' && e.noEnter && (!e.noEnter.ground || (ground && !has(s, u, 'Airborne'))) && (!e.noEnter.occupied || Object.values(s.units).some((x) => x.id !== u.id && !x.avatar && x.c === c && x.r === 'surface')) && (e.noEnter.minPower === undefined || powerValue(s, u) >= e.noEnter.minPower)
    && (!e.noEnter.side || (e.noEnter.side === 'ally' ? u.owner === st.owner : u.owner !== st.owner))));
}

/** Carry out effects `idx` of card `d` for player `p`. `loc` is where the ability happens; `src` what it came from. */
function lastSiteEl(s: GameState, p: PlayerId): Element | null {
  const ids = s.players[p].cast?.ids ?? []; const last = [...ids].reverse().find((x) => x.startsWith('site:'));
  if (!last) return null; const d = s.cards[last.slice(5)]; return d ? (ELEMENTS.find((e) => d.thresholds[e] > 0) ?? null) : null;
}
let fitSubj: string | undefined; // the unit a triggered ability is about, for "another …" targets
let shotCont: Queued['shots']; // set while a queued later projectile resolves
function resolve(s: GameState, d: CardDef, idx: number[], p: PlayerId, loc0: Loc | null, ch: (Choice | null)[], src?: Source, subject?: string) {
  const was = fitSubj; fitSubj = subject;
  try { resolve1(s, d, idx, p, loc0, ch, src, subject); } finally { fitSubj = was; }
}
function resolve1(s: GameState, d: CardDef, idx: number[], p: PlayerId, loc0: Loc | null, ch: (Choice | null)[], src?: Source, subject?: string) {
  const self = selfUnit(s, src), bearer = bearerOf(s, src);
  let loc = loc0;
  const shielded = new Set<string>(); // targets a Ward protected: the rest of the effect on them does not resolve
  let discardedCost = 0; // "damage equal to the discarded card's mana cost"
  let lastHit: string | undefined; // the unit a projectile on this line hit
  let hitAt: Loc | undefined; // where it hit
  let died = 0; // units that died from damage dealt on this line ("for each unit that died")
  let removed = 0; // minions and auras banished on this line ("Draw a spell for each")
  let objAt: Loc | undefined; // where the minion, artifact or aura chosen on this line was ("each unit at its location")
  const dropPerm = (m: Permanent, verb: string) => { const k = s.perms.indexOf(m); if (k < 0) return; s.perms.splice(k, 1); s.players[Number(m.inst[0]) as PlayerId].cemetery.push(m.inst); log(s, `${d.name} ${verb} ${cardOf(s, m.inst).name}.`, p); };
  let declined = false; let prevAt: Loc | undefined; let prevU: string | undefined; // the unit chosen for an effect before, and where it was
  let asked = false; // the other player answers first: the rest of the line waits in the queue
  for (const i of idx) {
    if (asked) break;
    const e = d.effects[i]; const c = ch[i] ?? undefined;
    if (e.fromPrev && prevAt) loc = prevAt;
    if (c?.target && s.units[c.target]) { prevAt = { c: s.units[c.target].c, r: s.units[c.target].r }; prevU = c.target; }
    if (s.phase === 'over') return;
    if (e.ifPrev && declined) continue;
    declined = false;
    if (e.optional && c?.skip) { log(s, `${pname(p)} chooses not to: ${e.text ?? ''}`, p); declined = true; continue; }
    if (e.pay && e.op !== 'chain') { if (s.players[p].mana < e.pay) { log(s, `${pname(p)} cannot pay ${e.pay} mana for ${d.name}.`, p); continue; } s.players[p].mana -= e.pay; log(s, `${pname(p)} pays ${e.pay} mana (${d.name}).`, p); }
    if (e.cond === 'onlyCopy' && sitesOf(s, p).filter((x) => s.sites[x]!.inst && cardOf(s, s.sites[x]!.inst!).name === d.name).length !== 1) continue;
    if (e.refCell) { const prev = idx.slice(0, idx.indexOf(i)).reverse().find((k) => ch[k]?.cell !== undefined); ch = ch.slice(); ch[i] = { ...(ch[i] ?? {}), cell: prev !== undefined ? ch[prev]!.cell : undefined }; }
    const c2 = ch[i] ?? undefined;
    if (e.alt && (ch[e.alt.at]?.alt ?? 0) !== e.alt.opt) continue; // "A, or B": the option the player did not choose
    if (e.when?.k === 'refOnEnemySite') { const prev = idx.slice(0, idx.indexOf(i)).reverse().find((k) => ch[k]?.target); const t = prev !== undefined ? s.units[ch[prev]!.target!] : undefined; if (!t || !s.sites[t.c]?.inst || s.sites[t.c]!.owner !== other(p)) continue; }
    else if (e.when && !condHolds(s, e.when, p, loc, self ?? bearer)) { if (e.on !== 'static') log(s, `${d.name}: the condition is not met (${e.text ?? ''}).`, p); continue; }
    if (e.afterSite && !(s.players[p].cast?.turn === s.turn && lastSiteEl(s, p) === e.afterSite)) continue;
    let n = e.amount === 'airCastThisTurn' ? (s.players[p].cast?.turn === s.turn ? s.players[p].cast!.ids.reduce((t, id) => t + (s.cards[id]?.thresholds.air ?? 0), 0) : 0)
      : e.amount === 'banishedElement' ? s.players[p].banished ?? 0
      : e.amount === 'discardedCost' ? discardedCost
      : e.amount === 'died' ? died
      : e.amount === 'removed' ? removed
      : e.amount === 'pickedPower' ? (lastPicked[0]?.attack ?? 0)
      : e.amount === 'uniqueAllies' ? Object.values(s.units).filter((u) => u.owner === p && cardOf(s, u.inst).rarity === 'Unique').length
      : e.amount === 'allyRarities' ? new Set(Object.values(s.units).filter((u) => u.owner === p && !u.avatar).map((u) => cardOf(s, u.inst).rarity ?? 'Ordinary')).size
      : e.amount === 'sitesInHandPlus1' ? 1 + s.players[p].hand.filter((x) => cardOf(s, x).type === 'Site').length
      : e.amount === 'deadPower' ? (() => { const h = [...(s.hist ?? [])].reverse().find((x) => x.k === 'death' && x.unit === subject); return h?.card ? s.cards[h.card].attack : 0; })()
      : e.amount === 'spellcastersHere' ? (e.n ?? 1) * (loc ? Object.values(s.units).filter((u) => u.owner === p && u.c === loc!.c && u.r === loc!.r && has(s, u, 'Spellcaster')).length : 0)
      : e.amount === 'nearbyEnemySites' ? (loc ? nearby(loc.c).filter((c0) => s.sites[c0]?.inst && Object.values(s.units).some((u) => u.owner !== p && u.c === c0 && u.r === 'surface')).length : 0)
      : e.amount === 'minionsInVoid' ? Object.values(s.units).filter((u) => !u.avatar && !s.sites[u.c]).length
      : e.amount === 'adjacentSame' ? (loc ? orthAdjacent(loc.c).filter((c0) => s.sites[c0]?.inst && !s.sites[c0]!.trap && cardOf(s, s.sites[c0]!.inst!).name === d.name).length : 0)
      : e.x && e.shots !== -1 ? Math.max(0, c?.n ?? 0) : e.n ?? 1; // "Shoot X projectiles … Each deals 1 damage": X counts the shots, not the damage
    const all = Object.values(s.units);
    const auraSrc = !!src && 'perm' in src && s.perms.find((m) => m.id === src.perm)?.kind === 'aura';
    // Rulebook p33 "Here & There": when a site is referenced, here means both its surface and subsurface.
    // a unit on several squares (Jormungand on the realm's edge) counts as here / nearby when any of its squares is (on the surface)
    const here = (u: Unit) => !!loc && (auraSrc ? u.r === 'surface' && auraArea(loc.c, loc.one).some((c0) => isAt(s, u, c0)) : (u.c === loc.c && (u.r === loc.r || (!!src && 'site' in src))) || (u.r === 'surface' && (loc.r === 'surface' || (!!src && 'site' in src)) && isAt(s, u, loc.c)));
    const near = (u: Unit) => !!loc && sameRegion(s, u, loc) && nearby(loc.c).some((c0) => isAt(s, u, c0));
    let victims: Unit[] = []; let objPerm: Permanent | undefined;
    switch (e.who) {
      case 'target': {
        if (e.ref) { const prev = idx.slice(0, idx.indexOf(i)).reverse().find((k) => d.effects[k].who === 'target' && !d.effects[k].ref); const pt = prev !== undefined ? ch[prev]?.target : subject; const t = pt ? s.units[pt] : undefined; if (t && !shielded.has(t.id)) victims = [t]; break; }
        const t = c?.target ? s.units[c.target] : undefined;
        if (t && shielded.has(t.id)) break;
        if (t && e.targets !== false && t.owner !== p && warded(s, t)) { breakWard(s, t, `${d.name} targeted it`); shielded.add(t.id); break; }
        if (t) victims = [t]; break;
      }
      case 'object': {
        const t = c?.target ? s.units[c.target] : undefined; objPerm = c?.perm ? s.perms.find((x) => x.id === c.perm) : undefined;
        if (t && e.targets !== false && t.owner !== p && warded(s, t)) { breakWard(s, t, `${d.name} targeted it`); shielded.add(t.id); break; }
        if (t) { victims = [t]; objAt = { c: t.c, r: t.r }; }
        else if (objPerm) { const b = objPerm.carrier ? s.units[objPerm.carrier] : undefined; objAt = { c: b ? b.c : objPerm.c, r: b ? b.r : 'surface' }; }
        break;
      }
      case 'atObject': { const at = objAt; victims = at ? all.filter((u) => (u.c === at.c && u.r === at.r) || (at.r === 'surface' && u.r === 'surface' && isAt(s, u, at.c))) : []; break; }
      case 'enemyAvatar': victims = [s.units[s.players[other(p)].avatar]]; break;
      case 'ownAvatar': victims = [s.units[s.players[p].avatar]]; break;
      case 'allAvatars': victims = [s.units[s.players[p].avatar], s.units[s.players[other(p)].avatar]]; break;
      case 'nearbyAvatars': victims = all.filter((u) => u.avatar && loc && nearby(loc.c).includes(u.c)); break;
      case 'self': victims = self && s.units[self] ? [s.units[self]] : []; break;
      case 'hit': victims = lastHit && s.units[lastHit] ? [s.units[lastHit]] : []; break;
      case 'bearer': victims = bearer && s.units[bearer] ? [s.units[bearer]] : []; break;
      case 'enemiesHere': victims = all.filter((u) => here(u) && u.owner !== p); break;
      case 'alliesHere': victims = all.filter((u) => here(u) && u.owner === p); break;
      case 'unitsHere': case 'minionsHere': victims = all.filter(here); break;
      case 'affected': victims = loc ? all.filter((u) => u.r === 'surface' && auraArea(loc!.c, loc!.one).some((c0) => isAt(s, u, c0))) : []; break;
      case 'enemiesNearby': victims = all.filter((u) => near(u) && u.owner !== p); break;
      case 'alliesNearby': victims = all.filter((u) => near(u) && u.owner === p); break;
      case 'unitsNearby': victims = all.filter(near); break;
      case 'allMinions': victims = all.filter((u) => !u.avatar); break;
      case 'enemyMinions': victims = all.filter((u) => !u.avatar && u.owner !== p); break;
      case 'allyMinions': victims = all.filter((u) => !u.avatar && u.owner === p); break;
      case 'allyUnits': victims = all.filter((u) => u.owner === p); break;
      case 'summoned': victims = lastNew.map((k) => s.units[k]).filter(Boolean); break;
      case 'nearHit': victims = hitAt ? all.filter((u) => sameRegion(s, u, hitAt!) && [hitAt!.c, ...orthAdjacent(hitAt!.c)].some((c0) => isAt(s, u, c0))) : []; break;
      case 'enemyUnits': victims = all.filter((u) => u.owner !== p); break;
      case 'atTarget': victims = c2?.cell === undefined ? [] : all.filter((u) => (u.c === c2.cell && (u.r === 'surface' || !loc || u.r === loc.r)) || (u.r === 'surface' && isAt(s, u, c2.cell!))); break;
    }
    if (e.who !== 'target') {
      if (e.only === 'minion' || e.who === 'minionsHere') victims = victims.filter((u) => !u.avatar);
      if (e.only === 'enemy' || e.only === 'enemyMinion') victims = victims.filter((u) => u.owner !== p);
      if (e.only === 'ally' || e.only === 'allyMinion') victims = victims.filter((u) => u.owner === p);
      if (e.other) victims = victims.filter((u) => u.id !== self && u.id !== castBy);
      if (['destroy', 'banish', 'bounce', 'teleport', 'buff', 'grant', 'tap', 'sink', 'swallow', 'control'].includes(e.op)) victims = victims.filter((u) => { const pr = protectedFrom(s, u, d, !!self && d.type === 'Minion'); if (pr) log(s, `${unitCard(s, u).name} is protected from ${d.name}.`, p); return !pr; });
      victims = victims.filter((u) => fits(s, e, u, undefined, undefined, p) && !(e.notKw && has(s, u, e.notKw)));
      if (e.random && e.op !== 'discard' && victims.length > e.random) { const pick: Unit[] = []; const pool = victims.slice(); while (pick.length < e.random && pool.length) pick.push(pool.splice(Math.floor(rand(s) * pool.length), 1)[0]); victims = pick; }
    }
    const players: PlayerId[] = e.who === 'opponent' ? [other(p)] : e.who === 'controller' ? [p] : e.who === 'allAvatars' ? [p, other(p)] : [];
    const nm = (u: Unit) => unitCard(s, u).name;
    switch (e.op) {
      case 'damage':
        { const k = idx.slice(idx.indexOf(i) + 1).find((j) => d.effects[j].op === 'wardBoost'); if (k !== undefined) n += wardChain(s, p, ch[k]?.chain).length; } // Divine Lance
        if (e.who === 'siteHere') { const st = loc ? s.sites[loc.c] : null; if (st?.owner != null) { if (st.ward) { st.ward = false; log(s, `The site's Ward breaks and prevents ${d.name}'s damage.`, p); } else { log(s, `${d.name} deals ${n} damage to the site.`, p); loseLife(s, st.owner, n); } } break; }
        if (e.amount === 'sitesInHandPlus1') { for (let k = 0; k < n; k++) for (const v of victims) { if (!s.units[v.id] && !v.avatar) continue; log(s, `${d.name} deals 1 damage to ${nm(v)}.`, p); damageUnit(s, v, 1, false, { card: d }); } break; }
        for (const v of victims) { if (!s.units[v.id] && !v.avatar) continue; log(s, `${d.name} deals ${n} damage to ${nm(v)}.`, p); damageUnit(s, v, n, false, { card: d, ...(self && s.units[self] ? { unit: s.units[self] } : {}) }); if (!v.avatar && !s.units[v.id]) died++; } break;
      case 'strike': {
        const me = self ? s.units[self] : bearer ? s.units[bearer] : s.units[castBy ?? s.players[p].avatar]; if (!me) break; // magic: the caster strikes
        for (const v of victims) { if (!s.units[v.id] && !v.avatar) continue;
          if (e.evilBanish && isEvilFor(s, v, p)) { log(s, `${nm(v)} is Evil: ${d.name} banishes it instead.`, p); removeUnit(s, v, 'banish', d.name); continue; } const dmg = e.dice ? 1 + Math.floor(rand(s) * e.dice) : power(s, me); log(s, `${nm(me)} strikes ${nm(v)} for ${dmg}${e.dice ? ` (rolled on a D${e.dice})` : ''}.`, p); me.stealthLost = true, me.acted = s.turn; damageUnit(s, v, dmg, has(s, me, 'Lethal') && !v.avatar, { unit: me }); }
        break;
      }
      case 'shoot': {
        if (!loc || !c?.dir) break;
        if (e.falloff) { // up to one unit at each of the first locations along the path, the player choosing which (Choice.chain: unit id or '' per location)
          const [x0, y0] = xy(loc.c);
          e.falloff.forEach((dmg, k) => {
            const cc = cell(x0 + c.dir![0] * k, y0 + c.dir![1] * k); if (cc < 0) return;
            const there = Object.values(s.units).filter((u) => u.c === cc && sameRegion(s, u, loc!) && u.id !== self && !(k === 0 && u.owner === p) && !hasStealth(s, u));
            const want = c.chain?.[k]; const v = want === '' ? undefined : there.find((u) => u.id === want) ?? there.find((u) => u.owner !== p) ?? there[0];
            if (v) { log(s, `${d.name} hits ${nm(v)} for ${dmg}.`, p); damageUnit(s, v, dmg, false, { card: d, ...(self && s.units[self] ? { unit: s.units[self] } : {}) }); }
          });
          break;
        }
        if (e.pierce) { // a piercing projectile hits every unit along its path
          const [x0, y0] = xy(loc.c); const hits: Unit[] = [];
          for (let k = 0; k < 9; k++) { const cc = cell(x0 + c.dir[0] * k, y0 + c.dir[1] * k); if (cc < 0) break; hits.push(...Object.values(s.units).filter((u) => u.c === cc && sameRegion(s, u, loc!) && u.id !== self && !(k === 0 && u.owner === p) && !hasStealth(s, u))); }
          if (!hits.length) log(s, `${d.name}'s projectile hits nothing.`, p);
          for (const h of hits) { log(s, `${d.name}'s projectile hits ${nm(h)} for ${n}.`, p); damageUnit(s, h, n, false, { card: d, ...(self && s.units[self] ? { unit: s.units[self] } : {}) }); }
          if (e.thrown) { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; // the artifact itself was the projectile: it comes to rest at the last location along its path
            if (m) { let last = loc.c; for (let k = 1; k < 9; k++) { const cc = cell(x0 + c.dir[0] * k, y0 + c.dir[1] * k); if (cc < 0) break; last = cc; } delete m.carrier; m.c = last; log(s, `${d.name} comes to rest at the end of its path.`, p); } }
          break;
        }
        const cont = shotCont; shotCont = undefined; // a later projectile of the same shot, after its shooter picked what it hits
        const shots = cont ? cont.left : e.shots === -1 ? Math.max(1, c?.n ?? 1) : e.shots ?? 1;
        for (let k = 0; k < shots && (s.phase as string) !== 'over'; k++) {
          const dv = e.aimEach && c.dirs?.[k] ? c.dirs[k] : c.dir;
          // Rulebook p30: with several valid units, the shooter chooses which each projectile hits, one at a time, after the earlier ones resolve
          if (k > 0 && !e.aimEach && !e.explode && idx[idx.length - 1] === i && projectileCandidates(s, p, loc, dv[0], dv[1], e.steps ?? 9, self).length > 1) {
            const qi = Object.keys(s.inst).find((x) => x.startsWith(`${p}shot`) && s.inst[x] === d.id) ?? `${p}shot${s.nextId++}`; s.inst[qi] = d.id; // a handle on the card for the queue
            (s.queue ??= []).unshift({ id: `q${s.nextId++}`, by: p, inst: qi, fx: [i], loc, ...(src ? { src } : {}), shots: { left: shots - k, dir: dv, self, idx: i } });
            log(s, `${pname(p)} chooses what ${d.name}'s next projectile hits.`, p); break;
          }
          const hit = projectileHit(s, p, loc, dv[0], dv[1], e.steps ?? 9, self, k === 0 ? c.hit : undefined);
          if (!hit) { log(s, `${d.name}'s projectile hits nothing.`, p); break; }
          lastHit = hit.id; hitAt = { c: hit.c, r: hit.r };
          if (e.explode) { log(s, `${d.name} explodes on ${nm(hit)}.`, p); continue; }
          if (e.tether) { log(s, `${d.name}'s projectile hits ${nm(hit)}.`, p); continue; } // Grapple Shot: it deals no damage
          if (e.onHit === 'holyWater') { if (hit.avatar) { log(s, `${d.name} hits ${nm(hit)}: no effect on an Avatar.`, p); continue; } if (isEvilFor(s, hit, p)) { log(s, `${d.name} hits ${nm(hit)}: it is Evil and is banished.`, p); removeUnit(s, hit, 'banish', d.name); } else { hit.ward = true; log(s, `${d.name} hits ${nm(hit)}: it gains a Ward.`, p); } continue; }
          if (e.drag && !pinned(s, hit, p)) { log(s, `${d.name}'s projectile hits ${nm(hit)} and drags it here.`, p); if (self) s.units[self].stealthLost = true, s.units[self].acted = s.turn; hit.c = loc.c; hit.r = loc.r; react(s, 'enters', hit); continue; } // Codex "Forced Movement"
          const at: Loc = { c: hit.c, r: hit.r };
          log(s, `${d.name}'s projectile hits ${nm(hit)} for ${n}.`, p); damageUnit(s, hit, n, false, { card: d, ...(self && s.units[self] ? { unit: s.units[self] } : {}) });
          if (e.splash) for (const o of unitsAt(s, at)) if (o.id !== hit.id) { log(s, `${d.name} deals ${e.splash} damage to ${nm(o)}.`, p); damageUnit(s, o, e.splash, false, { card: d }); }
        }
        break;
      }
      case 'provide': {
        if (e.n) { s.players[p].mana += e.n; log(s, `${pname(p)} gains ${e.n} mana (${d.name}).`, p); }
        if (e.el) {
          const pl = s.players[p]; if (!pl.extra || pl.extra.turn !== s.turn) pl.extra = { turn: s.turn, th: {} };
          for (const k of ELEMENTS) if (e.el[k]) pl.extra.th[k] = (pl.extra.th[k] ?? 0) + e.el[k]!;
          log(s, `${d.name} provides ${ELEMENTS.filter((k) => e.el![k]).map((k) => `${e.el![k]} ${k}`).join(', ')} threshold this turn.`, p);
        }
        break;
      }
      case 'summon': {
        const tok = Object.values(s.cards).find((x) => x.name.toLowerCase() === (e.token ?? '').toLowerCase());
        if (e.amount === 'died' && n <= 0) break;
        if (e.who === 'atTarget' && c2?.cell !== undefined) loc = { c: c2.cell, r: 'surface' };
        if (e.places) {
          const av = s.units[s.players[p].avatar];
          const at = e.who === 'target' && e.places === 'adjacentSites' ? victims[0]?.c ?? -1 : loc ? loc.c : av.c;
          if (at < 0) break;
          const cells = e.places === 'adjacentSites' ? orthAdjacent(at).filter((c) => s.sites[c]?.inst) : e.places === 'adjacentLocations' ? orthAdjacent(at).filter((c) => !!s.sites[c])
            : e.places === 'nearAvatar' ? nearby(av.c).filter((c) => s.sites[c]?.inst)
            : e.places === 'bordersEnemy' ? sitesOf(s, p).filter((c) => orthAdjacent(c).some((n) => s.sites[n]?.owner === other(p)))
            : e.places === 'allyMinion' ? (c2?.target && s.units[c2.target] ? [s.units[c2.target].c] : [])
            : e.places === 'whereDied' ? (subject && s.goneAt?.[subject] !== undefined ? [s.goneAt[subject]] : [])
            : e.places === 'affectedEnemyEmpty' ? (loc ? auraArea(loc.c, loc.one).filter((c0) => s.sites[c0]?.inst && s.sites[c0]!.owner === other(p) && !Object.values(s.units).some((u) => u.c === c0)) : [])
            : (c2?.cell !== undefined ? [c2.cell] : []);
          const tok0 = Object.values(s.cards).find((x) => x.name.toLowerCase() === (e.token ?? '').toLowerCase());
          if (!tok0) { log(s, `${d.name}: the ${e.token} token is not in the card pool; summon it by hand.`, p); break; }
          for (const c of cells) for (let k = 0; k < n; k++) { const inst = `${p}tok${s.nextId}`; s.inst[inst] = tok0.id; const id = `u${s.nextId++}`; s.units[id] = { id, inst, owner: p, c, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: false }; }
          log(s, `${d.name} summons ${cells.length * n} ${tok0.name} token(s).`, p);
          break;
        }
        if (!tok || !loc) { log(s, `${d.name}: the ${e.token} token is not in the card pool; summon it by hand.`, p); break; }
        for (let k = 0; k < n; k++) {
          const inst = `${p}tok${s.nextId}`; s.inst[inst] = tok.id; const id = `u${s.nextId++}`;
          s.units[id] = { id, inst, owner: e.forOpponent ? other(p) : p, c: loc.c, r: s.sites[loc.c] ? (e.submerged && isWater(s, loc.c) ? 'under' : 'surface') : loc.r, tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: tok.keywords.includes('Lance'), ...(tok.keywords.includes('Ward') ? { ward: true } : {}) };
        }
        log(s, `${d.name} summons ${n > 1 ? `${n} ${tok.name} tokens` : `a ${tok.name} token`}.`, p);
        break;
      }
      case 'destroy': for (const v of victims) if (!v.avatar && s.units[v.id]) {
        if (e.isCost || e.forced) { log(s, `${pname(p)} sacrifices ${nm(v)} (${d.name}).`, p); killUnit(s, v, true); continue; } // Codex "Sacrifice": it dies; a Ward does not stop it
        log(s, `${d.name} destroys ${nm(v)}.`, p); killUnit(s, v); }
        if (objPerm) dropPerm(objPerm, 'destroys');
        break;
      case 'banish': for (const v of victims) if (!v.avatar && s.units[v.id] && !has(s, v, "Can't be banished")) {
          if (e.withCarried) for (const m of [...s.perms]) if (m.carrier === v.id) { s.perms.splice(s.perms.indexOf(m), 1); log(s, `${cardOf(s, m.inst).name} is banished with its bearer (${d.name}).`, p); }
          removeUnit(s, v, 'banish', d.name); removed++; }
        if (e.aurasToo && e.ofEl && c2?.cell !== undefined) { for (const m of [...s.perms]) if (m.kind === 'aura' && permCells(s, m).includes(c2.cell) && cardOf(s, m.inst).thresholds[e.ofEl] > 0) { s.perms.splice(s.perms.indexOf(m), 1); removed++; log(s, `${cardOf(s, m.inst).name} is banished (${d.name}).`, p); } }
        else if (e.aurasToo && loc) for (const m of [...s.perms]) if (m.kind === 'aura' && permCells(s, m).some((c0) => nearby(loc!.c).includes(c0))) { s.perms.splice(s.perms.indexOf(m), 1); removed++; log(s, `${d.name} banishes ${cardOf(s, m.inst).name}.`, p); }
        if (objPerm && s.perms.includes(objPerm)) { s.perms.splice(s.perms.indexOf(objPerm), 1); log(s, `${d.name} banishes ${cardOf(s, objPerm.inst).name}.`, p); }
        break;
      case 'drainSites': for (const q of players) { const k = e.drainBy === 'evil' ? Object.values(s.units).filter((u) => u.owner === q && !u.avatar && isEvil(s, u)).length + s.players[q].cemetery.filter((x) => evilCard(cardOf(s, x))).length : loc ? nearby(loc.c).filter((c0) => s.sites[c0]?.inst && s.sites[c0]!.owner === q).length : 0; if (k) { log(s, `${d.name}: ${pname(q)} loses life for ${k} ${e.drainBy === 'evil' ? 'Evil minion' : 'nearby site'}${k === 1 ? '' : 's'}.`, p); loseLife(s, q, k * n); } } break;
      case 'purgeDead': { let k = 0; for (const q of [0, 1] as PlayerId[]) { const dead = s.players[q].cemetery.filter((x) => cardOf(s, x).type === 'Minion'); k += dead.length; s.players[q].cemetery = s.players[q].cemetery.filter((x) => !dead.includes(x)); }
        log(s, `${d.name} banishes ${k} dead minion${k === 1 ? '' : 's'}.`, p); if (k) gainLife(s, p, k * n); break; }
      case 'unstealth': for (const v of victims) if (!v.avatar && hasStealth(s, v)) { v.stealthLost = true, v.acted = s.turn; log(s, `${nm(v)} loses Stealth (${d.name}).`, p); } break;
      case 'bounce':
        if (e.who === 'self' && src && 'perm' in src) { const i = s.perms.findIndex((m) => m.id === src.perm); if (i >= 0) { const [m] = s.perms.splice(i, 1); s.players[Number(m.inst[0]) as PlayerId].hand.push(m.inst); log(s, `${d.name} returns to its owner's hand.`, p); } break; }
        for (const v of victims) if (!v.avatar && s.units[v.id]) removeUnit(s, v, 'hand', d.name); break;
      case 'heal':
        if (e.who === 'siteController') { const sc = loc ? s.sites[loc.c]?.owner : undefined; if (sc != null) gainLife(s, sc, n); }
        else if (e.who === 'controller' || e.who === 'opponent') for (const q of players) gainLife(s, q, n);
        else for (const v of victims) {
          const k = e.amount === 'victimBody' ? bodyOfKind(s, v.c, 'water').length : n; if (!k) continue;
          if (v.avatar) gainLife(s, v.owner, k); else { v.damage = Math.max(0, v.damage - k); log(s, `${nm(v)} heals ${k}.`, p); }
        }
        break;
      case 'loseLife': if (e.who === 'subjectController') { const o = subject ? s.units[subject]?.owner ?? s.gone?.[subject] : undefined; if (o !== undefined) loseLife(s, o, n); break; }
      {
        const sc = e.who === 'siteController' && loc ? s.sites[loc.c]?.owner : undefined;
        for (const q of e.who === 'siteController' ? (sc != null ? [sc] : []) : players.length ? players : victims.filter((v) => v.avatar).map((v) => v.owner)) loseLife(s, q, n);
        break;
      }
      case 'mana': s.players[p].mana += n; log(s, `${pname(p)} gains ${n} mana (${d.name}).`, p); break;
      case 'draw': {
        const deck = e.deck ?? c?.deck ?? 'spellbook';
        const who = e.who === 'opponent' ? other(p) : p;
        if (e.fromBottom) { const pl = s.players[who]; const b = pl[deck].pop(); if (b) { pl.hand.push(b); log(s, `${pname(who)} draws the bottom card of the ${deck} (${d.name}).`, p); } break; }
        for (let k = 0; k < n; k++) if (!drawCard(s, who, deck)) { log(s, `${pname(who)} must draw from an empty deck and loses.`, who); win(s, other(who)); break; }
        if ((s.phase as string) !== 'over') log(s, `${pname(who)} draws ${n} from the ${deck} (${d.name}).`, p);
        break;
      }
      case 'scry': {
        const pl = s.players[p]; const deck = e.deck ?? c?.deck ?? 'spellbook';
        if (!pl[deck].length) break;
        if (c?.bottom) { pl[deck].push(pl[deck].shift()!); log(s, `${pname(p)} looks at the top of the ${deck} and puts it on the bottom.`, p); }
        else log(s, `${pname(p)} looks at the top of the ${deck} and leaves it there.`, p);
        break;
      }
      case 'sink': for (const v of victims) {
        const st = s.sites[v.c]; if (!st?.inst || v.r === 'under') continue;
        if (isWater(s, v.c) && poolHasKw(s, "Nearby allies can't be submerged") && Object.values(s.units).some((x) => x.owner === v.owner && !isDisabled(s, x) && nearby(x.c).includes(v.c) && unitCard(s, x).effects.some((k) => k.keyword === "Nearby allies can't be submerged"))) { log(s, `${nm(v)} can't be submerged (Driftwood Marrows).`, p); continue; }
        const water = isWater(s, v.c);
        if (e.under && (e.under === 'water') !== water) continue;
        v.r = 'under'; log(s, `${nm(v)} is ${water ? 'submerged' : 'burrowed'} (${d.name}).`, p);
        if (!v.avatar && !canOperate(s, v, regionOf(s, v))) { log(s, `${nm(v)} can't survive ${water ? 'underwater' : 'underground'} and dies (rulebook p13).`, p); killUnit(s, v, true); }
      } break;
      case 'fight': { // "This may fight it when it arrives"
        const me = self ? s.units[self] : bearer ? s.units[bearer] : undefined; const them = lastHit ? s.units[lastHit] : undefined;
        if (me && them && them.owner !== me.owner && them.c === me.c && them.r === me.r) { log(s, `${nm(me)} fights ${nm(them)}.`, p); fight(s, me.id, [them.id], null); }
        break;
      }
      case 'rollForward': { // Hotwheel: rolls forward step by step on its own; at each location it enters it strikes one other unit there
        const me = self ? s.units[self] : undefined; if (!me) break;
        let k = 0;
        for (const to of forwardCells(me, e.steps ?? 1)) {
          if (!s.units[me.id] || !stepOk(s, me, { c: me.c, r: me.r }, { c: to, r: me.r })) { log(s, `${nm(me)} can't roll any further.`, p); break; }
          me.c = to; k++; react(s, 'enters', me); if (!s.units[me.id]) break;
          const there = Object.values(s.units).filter((v) => v.id !== me.id && v.c === to && sameRegion(s, v, me) && !hasStealth(s, v));
          const want = c?.chain?.[k - 1]; const v = want === '' ? undefined : there.find((x) => x.id === want) ?? there.find((x) => x.owner !== p) ?? there[0];
          if (v) { const dmg = power(s, me); log(s, `${nm(me)} rolls into ${sqName(to)} and strikes ${nm(v)} for ${dmg}.`, p); damageUnit(s, v, dmg, false, { unit: me }); }
          else log(s, `${nm(me)} rolls into ${sqName(to)}.`, p);
        }
        if (k && s.units[me.id]) react(s, 'stops', me);
        break;
      }
      case 'mask': { const pl = s.players[p]; const k = c?.card; const av = s.units[pl.avatar]; if (!k || !av || !(pl.collection ?? []).includes(k) || cardOf(s, k).type !== 'Avatar') break; // Imposter
        pl.collection = pl.collection!.filter((x) => x !== k); av.mods = (av.mods ?? []).filter((m) => !(m.hurt && m.adds)); (av.mods ??= []).push({ atk: 0, def: 0, adds: cardOf(s, k).id, hurt: true, from: cardOf(s, k).name }); log(s, `${pname(p)} banishes ${cardOf(s, k).name} and wears its mask.`, p); break; }
      case 'stitch': { const me = self ? s.units[self] : undefined; if (!me) break; const ks = [...new Set(c?.cards ?? [])].slice(0, e.n ?? 3); const q = ([0, 1] as const).find((x) => ks.length && ks.every((k) => s.players[x].cemetery.includes(k))); // Stitched Abomination
        if (q === undefined) { log(s, `${d.name} has nothing to stitch together.`, p); me.parts = []; stitchMod(s, me); break; } const pl = s.players[q]; const ok = ks.filter((k) => cardOf(s, k).type === 'Minion');
        pl.cemetery = pl.cemetery.filter((k) => !ok.includes(k)); me.parts = ok.map((k) => ({ inst: k, n: cardOf(s, k).attack ?? 0, dmg: 0 })); stitchMod(s, me); log(s, `${d.name} is stitched from ${ok.map((k) => cardOf(s, k).name).join(', ')}.`, p); break; }
      case 'usurp': { const pl = s.players[p]; const me = self ? s.units[self] : undefined; const old = s.units[pl.avatar]; if (!me || !old || me.id === old.id) break; // Mephistopheles: the old Avatar leaves the game (a reading: no primary source); the life total stays
        for (const m of s.perms) if (m.carrier === old.id) { delete m.carrier; m.c = old.c; } delete s.units[old.id]; me.avatar = true; pl.avatar = me.id; log(s, `${nm(me)} takes ${cardOf(s, old.inst).name}'s life and place: ${nm(me)} is ${pname(p)}'s Avatar now.`, p); break; }
      case 'mephSummon': { const pl = s.players[p]; const me = self ? s.units[self] : undefined; const k = c?.card; const at = c?.cell; if (!me || !k || at === undefined || !pl.hand.includes(k)) break;
        pl.hand = pl.hand.filter((x) => x !== k); const cd = cardOf(s, k); const id = `u${s.nextId++}`; s.units[id] = { id, inst: k, owner: p, c: at, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: cd.keywords.includes('Lance') }; (s.used ??= {})[`meph:${me.id}`] = s.turn;
        log(s, `${nm(me)} calls ${cd.name} to serve.`, p); fire(s, k, 'genesis', p, { c: at, r: 'surface' }, { unit: id }); break; }
      case 'dragonlord': { const pl = s.players[p]; const k = pl.aside; const av = s.units[pl.avatar]; if (!k || !av) break; const dg = cardOf(s, k); // Dragonlord
        if (!ELEMENTS.every((el) => thresholdOf(s, p)[el] >= (dg.thresholds[el] ?? 0))) { log(s, `${d.name}: you don't meet ${dg.name}'s threshold.`, p); break; } if (pl.mana < 3) break; pl.mana -= 3;
        (av.mods ??= []).push({ atk: 0, def: 0, adds: dg.id, turn: s.turn, from: dg.name }); (s.used ??= {})[`dl:${p}`] = s.turn; log(s, `${pname(p)} channels ${dg.name}: its abilities this turn.`, p); break; }
      case 'fireHand': s.players[p].fireballs = s.turn; log(s, `${pname(p)}'s fire sites burn in hand: this turn they are also Fireballs.`, p); break; // Avatar of Fire
      case 'animateAura': { const m = c?.perm ? s.perms.find((x) => x.id === c.perm) : undefined; if (!m || m.kind !== 'aura') break; animate(s, m, cardOf(s, m.inst).cost, `next:${p}:${s.turn}`, m.owner); break; } // Enchantress: until her next turn
      case 'animate': { const m = c?.perm ? s.perms.find((x) => x.id === c.perm) : undefined; if (!m || !self || !s.units[self]) break; const at = m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c; if (!nearby(s.units[self].c).includes(at)) break; // Grösse Poltergeist
        if (m.carrier) { delete m.carrier; m.c = at; } animate(s, m, cardOf(s, m.inst).cost, self, p); break; }
      case 'contract': { const v = c?.units?.[0] ? s.units[c.units[0]] : undefined; if (v && accordOk(s, v, p, e)) { log(s, `${pname(p)} seals the contract with ${nm(v)}.`, p); killUnit(s, v, true); } else { log(s, `${pname(p)} signs in blood: ${e.n ?? 4} life.`, p); loseLife(s, p, e.n ?? 4); } break; } // Demonic Contract
      case 'ark': { const keep = new Set(arkKeeps(s, p, c?.units)); // The Flood: one minion of each subtype stays afloat, the caster's pick; avatars stay too (a reading: no primary source)
        for (const v of Object.values(s.units)) { if (v.avatar || keep.has(v.id) || v.r !== 'surface' || v.carriedBy) continue; v.r = 'under'; log(s, `${nm(v)} is submerged (${d.name}).`, p); if (!canOperate(s, v, regionOf(s, v))) { log(s, `${nm(v)} can't survive underwater and dies (rulebook p13).`, p); drownUnit(s, v); } }
        for (const m of s.perms) if (m.kind === 'artifact' && !m.carrier && !m.under) m.under = true; break; }
      case 'maw': { const at = loc?.c; const pl = s.players[p]; const k0 = (pl.collection ?? []).find((k) => cardOf(s, k).name === 'Rolling Boulder'); // Bouldermaw: the boulder rolls out of the site and stops where it ends (a reading: no primary source)
        if (at === undefined || !k0) { log(s, `${d.name}: no Rolling Boulder in the collection.`, p); break; } const dir = c?.dir ?? [0, p === 0 ? -1 : 1]; pl.collection = pl.collection!.filter((k) => k !== k0);
        const m: Permanent = { id: `m${s.nextId++}`, inst: k0, owner: p, kind: 'artifact', c: at }; s.perms.push(m); const [x0, y0] = xy(at); let k = 1;
        for (;; k++) { const nc = cell(x0 + dir[0] * k, y0 + dir[1] * k); if (nc < 0 || !s.sites[nc]) break; m.c = nc; for (const v of Object.values(s.units).filter((u) => u.c === nc && u.r === 'surface')) { log(s, `Rolling Boulder rolls over ${nm(v)} for ${n}.`, p); damageUnit(s, v, n, false, { card: cardOf(s, k0) }); } }
        log(s, `${d.name} spits out a Rolling Boulder; it rolls ${k - 1} square${k === 2 ? '' : 's'}.`, p); break; }
      case 'roll': {
        const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined;
        if (!m || m.carrier || !c?.dir) break;
        const pusher = idx.map((k) => d.effects[k].isCost && d.effects[k].op === 'tap' ? ch[k]?.target : undefined).find(Boolean);
        const [x0, y0] = xy(m.c); let k = 1;
        for (;; k++) { const nc = cell(x0 + c.dir[0] * k, y0 + c.dir[1] * k); if (nc < 0 || !s.sites[nc]) break; // it rolls on until the edge of the realm or the void
          m.c = nc;
          for (const v of Object.values(s.units).filter((u) => u.c === nc && u.r === 'surface' && u.id !== pusher)) { log(s, `${d.name} rolls over ${nm(v)} for ${n}.`, p); damageUnit(s, v, n, false, { card: d }); }
        }
        log(s, k > 1 ? `${d.name} rolls ${k - 1} square${k > 2 ? 's' : ''}.` : `${d.name} can't roll that way.`, p);
        break;
      }
      case 'swapSites': { if (!loc || c2?.cell === undefined || !orthAdjacent(loc.c).includes(c2.cell) || !s.sites[c2.cell] || siteFixed(s, loc.c) || siteFixed(s, c2.cell)) break;
        const a1 = loc.c, b1 = c2.cell; const sa = s.sites[a1], sb = s.sites[b1];
        for (const u of Object.values(s.units)) { if (u.c === a1) u.c = b1; else if (u.c === b1) u.c = a1; }
        for (const m of s.perms) if (m.kind === 'artifact' && !m.carrier) { if (m.c === a1) m.c = b1; else if (m.c === b1) m.c = a1; }
        s.sites[a1] = sb; s.sites[b1] = sa; log(s, `${d.name} trades places with the site next to it.`, p); break; } // rulebook p28: things on a moving site go with it
      case 'groundSlam': { const ally = c?.target ? s.units[c.target] : undefined; if (!ally) break; const st = s.sites[ally.c];
        if (st?.inst && st.owner !== null) { log(s, `${nm(ally)} strikes its site.`, p); if (st.ward) { st.ward = false; log(s, "The site's Ward breaks.", p); } else hitSite(s, ally.c, st.owner, power(s, ally), false); }
        for (const v of Object.values(s.units).filter((x) => x.id !== ally.id && s.sites[x.c] && sameRegion(s, x, ally) && nearby(ally.c).includes(x.c))) { log(s, `${d.name} deals ${n} damage to ${nm(v)}.`, p); damageUnit(s, v, n, false, { card: d }); }
        break; }
      case 'thinIce': { if (!loc) break; const on = Object.values(s.units).filter((x) => !x.avatar && x.c === loc!.c && x.r === 'surface');
        if (on.reduce((t, x) => t + power(s, x), 0) >= n) for (const v of on) { v.r = 'under'; log(s, `The ice breaks: ${nm(v)} is submerged.`, p); if (!canOperate(s, v, regionOf(s, v))) { log(s, `${nm(v)} can't survive underwater and dies (rulebook p13).`, p); drownUnit(s, v); } }
        break; }
      case 'grid': {
        const g = GRIDS[e.gridOf ?? d.name]; if (!g) break;
        const prevCell = idx.slice(0, idx.indexOf(i)).reverse().map((k) => ch[k]?.cell).find((x) => x !== undefined);
        const casterU = castBy ? s.units[castBy] : self ? s.units[self] : undefined;
        let at: Loc | null = g.anchor === 'caster' ? (casterU ? { c: casterU.c, r: casterU.r } : loc) : g.anchor === 'target' ? (prevCell !== undefined ? { c: prevCell, r: 'surface' } : null) : g.anchor === 'impact' ? hitAt ?? null : g.anchor === 'edge' ? { c: 0, r: 'surface' } : loc;
        // Holy Nova: "You may break an allied Ward to center this spell on that location instead of the caster's."
        if (d.name === 'Holy Nova' && c?.target && s.units[c.target]?.owner === p && warded(s, s.units[c.target])) { const w = s.units[c.target]; breakWard(s, w, `${d.name} centres on it`); at = { c: w.c, r: w.r }; }
        if (!at) { log(s, `${d.name}: nothing to centre the area on.`, p); break; }
        const [ax, ay] = xy(at.c);
        const dirs = g.arms ? (c?.dirs?.length ? c.dirs.slice(0, g.arms) : ([[0, -1], [1, 0]] as [number, number][])) : [c?.dir ?? ([0, -1] as [number, number])];
        const hits = new Map<number, number>();
        for (const dv of dirs) for (const q of gridSquares(g, { x: ax, y: ay }, dv, !!c?.flip, COLS, ROWS)) { const k = cell(q.x, q.y); hits.set(k, Math.max(hits.get(k) ?? 0, q.n)); }
        const exclude = g.other ? [castBy, self].filter(Boolean) : [];
        // rulebook "Occupying Multiple Sites": a unit on several of the squares (Jormungand on the realm's edge) takes the sum of
        // the damage at all the locations it occupies, dealt as one amount (so a "+1 damage" bonus is added once)
        const total = new Map<string, number>(); const order: Unit[] = [];
        for (const [sq, dmg] of hits) {
          if (!dmg && !g.disable) continue;
          for (const v of Object.values(s.units).filter((u) => isAt(s, u, sq))) {
            if (exclude.includes(v.id)) continue;
            if (v.c !== sq && v.r !== 'surface') continue;
            if (g.layers === 'sitesBoth' ? !s.sites[sq] : g.layers === 'sitesSurface' ? !(s.sites[sq] && v.r === 'surface') : !sameRegion(s, v, g.anchor === 'edge' ? { c: sq, r: 'surface' } : at)) continue;
            if (g.only === 'minion' && v.avatar) continue; if (g.only === 'enemy' && v.owner === p) continue;
            if (!total.has(v.id)) order.push(v); total.set(v.id, (total.get(v.id) ?? 0) + dmg);
          }
        }
        for (const v of order) {
          const dmg = total.get(v.id)!; if (!s.units[v.id]) continue;
          if (dmg) { log(s, `${d.name} deals ${dmg} damage to ${nm(v)}.`, p); damageUnit(s, v, dmg, !!g.lethal && !v.avatar, { card: d, ...(self && s.units[self] ? { unit: s.units[self] } : {}) }); }
          if (g.disable && s.units[v.id]) { (v.mods ??= []).push({ atk: 0, def: 0, kw: 'Disabled', next: p, from: d.name }); v.stealthLost = true, v.acted = s.turn; }
        }
        break;
      }
      case 'destroyPerms': {
        if (e.randomArtifact) { const arts = s.perms.filter((m) => m.kind === 'artifact'); if (arts.length) dropPerm(arts[randPick(s, arts.length, p, (j) => (arts[j].owner === p ? -1 : 1) * (1 + cardOf(s, arts[j].inst).cost))], 'destroys'); else log(s, `${d.name}: there is no artifact to destroy.`, p); break; }
        if (e.artifactsOnly) { // "Destroy all artifacts … nearby": every artifact at a nearby square, carried or not
          if (loc) for (const m of [...s.perms]) { const at = m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c; if (m.kind === 'artifact' && nearby(loc.c).includes(at)) { s.perms.splice(s.perms.indexOf(m), 1); s.players[Number(m.inst[0]) as PlayerId].cemetery.push(m.inst); log(s, `${d.name} destroys ${cardOf(s, m.inst).name}.`, p); } }
          break; }
        if (e.artifactsHere && c2?.cell !== undefined) { for (const m of [...s.perms]) if (m.kind === 'artifact' && (m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c) === c2.cell) dropPerm(m, 'destroys'); break; }
        const at0 = e.atSelf && loc ? loc.c : c2?.cell;
        if (at0 === undefined) break; // Codex "Dispel": an aura that dies is dispelled
        for (const m of [...s.perms]) if ((m.kind === 'artifact' && (m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c) === at0 && !(src && 'perm' in src && src.perm === m.id)) || (m.kind === 'aura' && permCells(s, m).includes(at0))) { s.perms.splice(s.perms.indexOf(m), 1); s.players[Number(m.inst[0]) as PlayerId].cemetery.push(m.inst); log(s, `${d.name} destroys ${cardOf(s, m.inst).name}.`, p); }
        break; }
      case 'rise': { // sacrifice the chosen token (Codex "Sacrifice"), then this card comes back from the cemetery where the token was
        const g = src && 'grave' in src ? src.grave : undefined; const v = victims[0];
        if (!g || !v || !s.units[v.id] || !s.players[p].cemetery.includes(g)) break;
        const at: Loc = { c: v.c, r: v.r };
        log(s, `${pname(p)} sacrifices ${nm(v)} (${d.name}).`, p); killUnit(s, v, true);
        s.players[p].cemetery = s.players[p].cemetery.filter((i) => i !== g);
        const id = `u${s.nextId++}`;
        s.units[id] = { id, inst: g, owner: p, c: at.c, r: at.r, tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: d.keywords.includes('Lance'), ...(d.keywords.includes('Ward') ? { ward: true } : {}) };
        log(s, `${d.name} is summoned from the cemetery.`, p);
        resolve(s, d, effectsOn(d, 'genesis').filter((k) => !needsChoice(d.effects[k])), p, at, [], { unit: id });
        break; }
      case 'silence': { // Codex "Silenced": the site's printed abilities don't work
        const hush = (c0: number, z: NonNullable<Site['silenced']>) => {
          const st = s.sites[c0]; if (!st?.inst) return;
          if (siteFixed(s, c0)) { log(s, `${cardOf(s, st.inst).name} can't be modified.`, p); return; }
          if (e.targets && st.ward && st.owner !== p) { st.ward = false; log(s, `The site's Ward breaks instead (${d.name}).`, p); return; }
          st.silenced = z; log(s, `${d.name} silences ${cardOf(s, st.inst).name}.`, p);
        };
        if (e.who === 'atTarget') { if (c2?.cell !== undefined && self && s.units[self]) hush(c2.cell, { while: self, ...(e.noThreshold ? { noThreshold: true } : {}) }); }
        else if (loc) for (const c0 of nearby(loc.c)) hush(c0, { next: p });
        break; }
      case 'displace': { // Codex "Teleport": put one diagonal step away; not a step, so Immobile does not stop it
        const to = c2?.cell; if (to === undefined) break;
        if (objPerm) { if (objPerm.carrier) delete objPerm.carrier; objPerm.c = to; log(s, `${d.name} teleports ${cardOf(s, objPerm.inst).name} one diagonal step.`, p); break; }
        for (const v of victims) {
          if (!s.units[v.id]) continue;
          if (forceProof(s, v, p)) { log(s, `${nm(v)} can't be moved by force.`, p); continue; }
          v.c = to; v.r = 'surface'; log(s, `${nm(v)} teleports one diagonal step (${d.name}).`, p);
          if (!s.sites[v.c] && !v.avatar && !has(s, v, 'Voidwalk')) removeUnit(s, v, 'banish', 'the void');
          react(s, 'enters', v);
        }
        break; }
      case 'shiftRealm': { if (flatRealm(s)) { log(s, `${d.name}: the edges of the realm can't be shifted (Flat Realm Society).`, p); break; } // every site one step north (up the board) or south, wrapping top to bottom; a site that can't be moved stays, and so does a site it blocks
        const dy = c?.dir?.[1]; if (dy !== 1 && dy !== -1) break;
        const dest = (c0: number) => { const [x, y] = xy(c0); return cell(x, (y + dy + ROWS) % ROWS); };
        const stay = new Set<number>(); for (let c0 = 0; c0 < CELLS; c0++) if (s.sites[c0] && siteFixed(s, c0)) stay.add(c0);
        for (let again = true; again;) { again = false; for (let c0 = 0; c0 < CELLS; c0++) if (s.sites[c0] && !stay.has(c0) && stay.has(dest(c0))) { stay.add(c0); again = true; } }
        const old = s.sites.slice(); const moved = (c0: number) => !!old[c0] && !stay.has(c0);
        for (let c0 = 0; c0 < CELLS; c0++) if (moved(c0)) s.sites[c0] = null;
        for (let c0 = 0; c0 < CELLS; c0++) if (moved(c0)) s.sites[dest(c0)] = old[c0];
        // rulebook p28: what is atop or under a moving site goes with it (it has not "moved"); what was in a void ends up atop the site that arrives
        for (const u of Object.values(s.units)) { if (moved(u.c)) u.c = dest(u.c); else if (!old[u.c] && s.sites[u.c]) u.r = 'surface'; }
        for (const m of s.perms) if (m.kind === 'artifact' && !m.carrier && moved(m.c)) m.c = dest(m.c);
        for (const f of s.floods ?? []) if (moved(f.c)) f.c = dest(f.c);
        for (const q of [0, 1] as PlayerId[]) { const fl = s.players[q].flooded; if (fl !== undefined && moved(fl)) s.players[q].flooded = dest(fl); }
        log(s, `${d.name} shifts the realm one step ${dy < 0 ? 'north' : 'south'}.`, p);
        break; }
      case 'allyStrikes': { const me = victims[0]; if (!me || !s.units[me.id]) break; // the chosen ally strikes; each enemy where it stands is struck
        for (const v of Object.values(s.units).filter((u) => u.owner !== me.owner && u.c === me.c && u.r === me.r)) { if (!s.units[me.id]) break; if (!s.units[v.id] && !v.avatar) continue; const dmg = power(s, me); log(s, `${nm(me)} strikes ${nm(v)} for ${dmg} (${d.name}).`, p); me.stealthLost = true, me.acted = s.turn; damageUnit(s, v, dmg, has(s, me, 'Lethal') && !v.avatar, { unit: me }); }
        break; }
      case 'morph': { const tok = Object.values(s.cards).find((x) => x.name.toLowerCase() === (e.token ?? '').toLowerCase());
        if (!tok) { log(s, `${d.name}: the ${e.token} token is not in the card pool; transform it by hand.`, p); break; }
        for (const v of victims) { if (v.avatar || !s.units[v.id]) continue; if (unmodifiable(unitCard(s, v))) { log(s, `${nm(v)} can't be modified.`, p); continue; }
          const was = nm(v); const inst = `${v.owner}tok${s.nextId++}`; s.inst[inst] = tok.id; v.inst = inst; delete v.mods; v.ward = false; log(s, `${was} is transformed into a ${tok.name} token; ${was} is banished (${d.name}).`, p); }
        break; }
      case 'revive': { const pl2 = s.players[p]; if (pl2.deathsDoor) { pl2.deathsDoor = false; pl2.life = Math.max(1, n); log(s, `${pname(p)} returns from Death's Door to ${pl2.life} life (${d.name}).`, p); } else log(s, `${d.name}: ${pname(p)} is not on Death's Door.`, p); break; }
      case 'shuffleIn': for (const v of victims) { if (v.avatar || !s.units[v.id]) continue; const owner = Number(v.inst[0]) as PlayerId; const token = unitCard(s, v).category === 'Token'; const name = nm(v); const inst = v.inst;
        removeUnit(s, v, 'banish', d.name); if (!token) { s.players[owner].spellbook.push(inst); s.players[owner].spellbook = shuffle(s, s.players[owner].spellbook); log(s, `${name} is shuffled into ${pname(owner)}'s spellbook instead (${d.name}).`, p); } } break;
      case 'burnOut': { const me = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; if (!me) break;
        for (const c0 of auraArea(me.c)) {
          for (const v of Object.values(s.units)) if (!v.avatar && v.c === c0 && v.r === 'surface' && s.units[v.id]) { log(s, `${d.name} destroys ${nm(v)}.`, p); killUnit(s, v); }
          for (const m of [...s.perms]) if (m.kind === 'artifact' && permCells(s, m)[0] === c0) dropPerm(m, 'destroys');
          const st = s.sites[c0]; if (!st?.inst) continue;
          if (siteFixed(s, c0)) { log(s, `${cardOf(s, st.inst).name} can't be destroyed.`, p); continue; }
          if (st.ward) { st.ward = false; log(s, `The site's Ward breaks instead (${d.name}).`, p); continue; }
          s.players[Number((st.trap ?? st.inst)[0]) as PlayerId].cemetery.push(st.trap ?? st.inst); log(s, `${d.name} destroys ${cardOf(s, st.inst).name}; it leaves Rubble.`, p); s.sites[c0] = { inst: null, owner: null };
        }
        dropPerm(me, 'burns out:'); break; }
      case 'dispel': { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; // Codex "Dispel"
        if (m) { s.perms.splice(s.perms.indexOf(m), 1); const own = s.players[Number(m.inst[0]) as PlayerId]; if (e.toHand) { own.hand.push(m.inst); log(s, `${d.name} returns to its owner's hand.`, p); } else { own.cemetery.push(m.inst); log(s, `${d.name} is dispelled.`, p); } }
        break; }
      case 'swap': { const a2 = c?.target ? s.units[c.target] : undefined, b2 = c?.chain?.[0] ? s.units[c.chain[0]] : undefined;
        if (a2 && b2 && a2.id !== b2.id && !b2.avatar && unitCard(s, b2).type === 'Minion') { const [ac, ar] = [a2.c, a2.r]; a2.c = b2.c; a2.r = b2.r; b2.c = ac; b2.r = ar; log(s, `${d.name}: ${nm(a2)} and ${nm(b2)} trade places.`, p); react(s, 'enters', a2); react(s, 'enters', b2); }
        break; }
      case 'gather': { if (c2?.cell === undefined) break; const to: Loc = { c: c2.cell, r: 'surface' };
        for (const v of Object.values(s.units).filter((u) => !u.avatar && orthAdjacent(c2.cell!).includes(u.c) && u.r === 'surface')) { if (!has(s, v, 'Immobile') && !isDisabled(s, v) && stepOk(s, v, { c: v.c, r: v.r }, to)) { v.c = to.c; log(s, `${nm(v)} steps toward the water (${d.name}).`, p); react(s, 'enters', v); } }
        for (const v of Object.values(s.units).filter((u) => !u.avatar && u.c === c2.cell && u.r === 'surface')) { v.r = 'under'; log(s, `${nm(v)} is submerged (${d.name}).`, p); if (!canOperate(s, v, regionOf(s, v))) { log(s, `${nm(v)} can't survive underwater and dies (rulebook p13).`, p); drownUnit(s, v); } }
        break; }
      case 'transform': { // Codex "Transform": same object (no summoning sickness, no Genesis); the old card is banished
        const v = c?.target ? s.units[c.target] : undefined;
        if (e.intoName && v) { const nd0 = Object.values(s.cards).find((x) => x.name.toLowerCase() === e.intoName!.toLowerCase()); if (!nd0) { log(s, `${d.name}: ${e.intoName} is not in the card pool.`, p); break; }
          if (unmodifiable(unitCard(s, v))) { log(s, `${nm(v)} can't be modified.`, p); break; }
          const inst = `${p}col${s.nextId++}`; s.inst[inst] = nd0.id; const was = nm(v); v.inst = inst; v.owner = v.owner; log(s, `${was} transforms into ${nd0.name}; ${was} is banished (${d.name}).`, p); break; } // from your collection (Codex "Collection", casual play)
        const card = src && 'hand' in src ? src.hand : c?.card;
        if (!v || !card || !s.players[p].hand.includes(card) || !transformCardOk(s, d, e, card)) break;
        const nd = cardOf(s, card); s.players[p].hand.splice(s.players[p].hand.indexOf(card), 1);
        if (e.sacTarget) { // Moon Clan Werewolf: the ally is sacrificed and this is summoned to its location
          const at = { c: v.c, r: v.r }; log(s, `${unitCard(s, v).name} is sacrificed (${nd.name}).`, p); killUnit(s, v, true);
          const id = `u${s.nextId++}`;
          s.units[id] = { id, inst: card, owner: p, c: at.c, r: at.r, tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: nd.keywords.includes('Lance'), ...(nd.keywords.includes('Ward') ? { ward: true } : {}) };
          log(s, `${pname(p)} summons ${nd.name} from hand.`, p); fire(s, card, 'genesis', p, at, { unit: id }); break; }
        const old = v.inst; v.inst = card; if (e.untap) v.tapped = false;
        log(s, `${cardOf(s, old).name} transforms into ${nd.name}; ${cardOf(s, old).name} is banished.`, p); break; }
      case 'creep': { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; if (!m) break;
        const open = orthAdjacent(m.c).filter((c0) => !m.visited?.includes(c0));
        if (!open.length) { dispelPerm(s, m, 'nowhere new to spread'); break; }
        const to = c2?.cell !== undefined && open.includes(c2.cell) ? c2.cell : open[0];
        m.c = to; (m.visited ??= []).push(to); log(s, `${d.name} spreads to an adjacent location.`, p); break; }
      case 'sunset': { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; if (!m) break;
        const area = auraArea(m.c, m.one);
        for (const v of Object.values(s.units).filter((u) => !u.avatar && regionOf(s, u) === 'surface')) if (s.units[v.id]) { const k = area.includes(v.c) ? n : e.atk ?? 1; log(s, `${nm(v)} burns for ${k} (${d.name}).`, p); damageUnit(s, v, k, false, { card: d }); }
        const [x, y] = xy(m.c); if (x - 1 < 0) dispelPerm(s, m, 'the sun has set'); else { m.c = cell(x - 1, y); log(s, `${d.name} moves one step west.`, p); }
        break; }
      case 'cull': { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined;
        const tied = loc ? cullTied(s, loc, e.extreme ?? 'weakest') : [];
        const v = tied.find((u) => u.id === c?.target) ?? tied[0];
        if (!v) { if (m) dispelPerm(s, m, 'none died'); break; }
        log(s, `${d.name}: ${nm(v)} is the ${e.extreme ?? 'weakest'} minion there and dies.`, p); killUnit(s, v);
        if (s.units[v.id] && m) dispelPerm(s, m, 'none died');
        break; }
      case 'drown': { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; if (!loc) break;
        for (const c0 of auraArea(loc.c, loc.one)) { const st = s.sites[c0]; if (!st?.inst) continue;
          if (siteFixed(s, c0)) { log(s, `${cardOf(s, st.inst).name} can't be destroyed.`, p); continue; }
          if (st.ward) { st.ward = false; log(s, `The site's Ward breaks instead (${d.name}).`, p); continue; }
          s.players[Number((st.trap ?? st.inst)[0]) as PlayerId].cemetery.push(st.trap ?? st.inst); log(s, `${d.name} destroys ${cardOf(s, st.inst).name} and floods the Rubble.`, p);
          s.sites[c0] = { inst: null, owner: null, flooded: true };
          for (const v of Object.values(s.units).filter((u) => u.c === c0 && u.r === 'surface')) { v.r = 'under'; log(s, `${nm(v)} is submerged (${d.name}).`, p); if (!v.avatar && !canOperate(s, v, regionOf(s, v))) { log(s, `${nm(v)} can't survive underwater and dies (rulebook p13).`, p); drownUnit(s, v); } }
        }
        if (m) dispelPerm(s, m, 'its work is done');
        break; }
      case 'starfall': { const pl = s.players[p]; const inst = c?.card; const at = c2?.cell;
        if (!inst || at === undefined || !loc || !pl.hand.includes(inst) || cardOf(s, inst).type !== 'Minion' || !auraArea(loc.c, loc.one).includes(at) || !s.sites[at]?.inst) { log(s, `${d.name}: no minion is summoned.`, p); break; }
        pl.hand.splice(pl.hand.indexOf(inst), 1); const cd = cardOf(s, inst); const id = `u${s.nextId++}`;
        s.units[id] = { id, inst, owner: p, c: at, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: cd.keywords.includes('Lance'), ...(cd.keywords.includes('Ward') ? { ward: true } : {}) };
        log(s, `${d.name}: ${cd.name} lands from ${pname(p)}'s hand.`, p);
        for (const v of Object.values(s.units).filter((u) => u.id !== id && u.c === at && u.r === 'surface')) { if (!s.units[id]) break; const dmg = power(s, s.units[id]); log(s, `${cd.name} strikes ${nm(v)} for ${dmg}.`, p); damageUnit(s, v, dmg, has(s, s.units[id], 'Lethal') && !v.avatar, { unit: s.units[id] }); }
        fire(s, inst, 'genesis', p, { c: at, r: 'surface' }, { unit: id });
        break; }
      case 'playSiteHand': { // "Genesis → Play or draw a site": the site is played as the Avatar would, without tapping it
        const inst = c2?.card; const at = c2?.cell;
        if (!inst || at === undefined || !s.players[p].hand.includes(inst) || cardOf(s, inst).type !== 'Site' || !siteCells(s, p).includes(at)) { log(s, `${d.name}: no site is played.`, p); break; }
        log(s, `${d.name}: ${pname(p)} plays a site from hand.`, p); placeHandSite(s, p, inst, at); break; }
      case 'playTop': { const top = s.players[p].atlas[0]; if (!loc || !top || s.sites[loc.c]) { log(s, `${d.name}: no site is played.`, p); break; }
        s.players[p].atlas.shift(); const at = loc.c;
        if (isTrap(cardOf(s, top))) { const face = `${p}trapface${s.nextId++}`; s.inst[face] = trapFace(s, cardOf(s, top)); s.sites[at] = { inst: face, owner: p, trap: top }; }
        else s.sites[at] = { inst: top, owner: p, ...(cardOf(s, top).keywords.includes('Ward') ? { ward: true } : {}) };
        log(s, `${d.name}: ${pname(p)} plays ${s.sites[at]!.trap ? 'a site face down' : cardOf(s, top).name} there.`, p); sitePlayed(s, at, p);
        fire(s, s.sites[at]!.inst!, 'genesis', p, { c: at, r: 'surface' }, { site: at });
        break; }
      case 'attachSelf': { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; if (!m || m.carrier) break; // only while abandoned
        const cands = Object.values(s.units).filter((u) => !u.avatar && nearby(m.c).includes(u.c));
        const v = cands.find((u) => u.id === c?.target) ?? cands[0]; if (!v) break;
        m.carrier = v.id; m.c = v.c; m.owner = v.owner; log(s, `${d.name} is attached to ${nm(v)}.`, s.active); break; }
      case 'ironBite': if (loc) for (const m of s.perms.filter((x) => x.kind === 'artifact' && x.carrier && s.units[x.carrier] && auraArea(loc!.c, loc!.one).includes(s.units[x.carrier].c))) { const b = s.units[m.carrier!]; if (!b) continue; log(s, `${cardOf(s, m.inst).name} deals ${n} damage to ${nm(b)} (${d.name}).`, p); damageUnit(s, b, n, false, { card: d }); } break;
      case 'crit': s.players[p].crit = s.turn; log(s, `${d.name}: the next time one of ${pname(p)}'s units strikes this turn, it deals double damage.`, p); break;
      case 'dropAll': for (const v of victims) for (const m of s.perms) if (m.carrier === v.id) { if (cardOf(s, m.inst).effects.some((x) => x.keyword === "Can't be dropped")) continue; m.c = v.c; delete m.carrier; log(s, `${nm(v)} drops ${cardOf(s, m.inst).name} (${d.name}).`, p); } break;
      case 'millOffer': for (const q of e.who === 'subjectController' ? (subject !== undefined && (s.units[subject]?.owner ?? s.gone?.[subject]) !== undefined ? [(s.units[subject]?.owner ?? s.gone![subject]) as PlayerId] : []) : [other(p)]) {
        const top = s.players[q].spellbook.splice(0, n); s.players[q].cemetery.push(...top);
        log(s, `${pname(q)} discards ${top.map((x) => cardOf(s, x).name).join(', ') || 'nothing'} from the top of the spellbook (${d.name}); ${pname(p)} may cast ${top.length === 1 ? 'it' : 'each'} once this turn, ignoring threshold.`, p);
        for (const inst0 of top) (s.offers ??= []).push({ inst: inst0, p, turn: s.turn, noThreshold: true, from: d.name });
      } break;
      case 'peekCast': { const pl = s.players[p]; const top = pl.spellbook[0]; if (!top) break; pl.peek = { inst: top, turn: s.turn };
        const cd = cardOf(s, top); const ok = !e.castTop || spellFits(e.castTop, cd);
        log(s, `${pname(p)} looks at their next spell (${d.name})${ok ? '; it may be cast now' : ''}.`, p);
        if (ok && !s.offers?.some((o) => o.inst === top && o.turn === s.turn)) (s.offers ??= []).push({ inst: top, p, turn: s.turn, from: d.name, ...(self ? { by: self } : {}) });
        break; }
      case 'drawBurn': { const pl = s.players[p]; const top = pl.spellbook[0]; if (!top) { log(s, `${pname(p)} has no spell to draw.`, p); break; }
        const cd = cardOf(s, top); drawCard(s, p, 'spellbook'); log(s, `${pname(p)} reveals and draws ${cd.name} (${d.name}).`, p);
        const b = bearer ? s.units[bearer] : self ? s.units[self] : undefined; if (b && cd.cost > 0) damageUnit(s, b, cd.cost, false, { card: d });
        break; }
      case 'throwSelf': { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; if (!m || !loc) break;
        if (c?.target && s.units[c.target] && !s.units[c.target].avatar) { const v = s.units[c.target]; delete m.carrier; m.c = v.c; log(s, `${d.name} is thrown at ${nm(v)}: it teleports there and kills it.`, p); killUnit(s, v); }
        break; }
      case 'eachPlayer': { const k = Object.values(s.units).filter((u) => !u.avatar && e.sub!.some((x) => unitCard(s, u).subtypes.some((y) => y.toLowerCase() === x.toLowerCase()))).length; if (!k) break;
        for (const q of [s.active, other(s.active)] as PlayerId[]) { if (e.keyword === 'draw') { for (let j = 0; j < k; j++) drawCard(s, q, 'spellbook'); log(s, `${d.name}: ${pname(q)} draws ${k} spell${k === 1 ? '' : 's'}.`, p); }
          else for (let j = 0; j < k; j++) { const h = s.players[q].hand.filter((x) => cardOf(s, x).type !== 'Site'); if (!h.length) break; const x = h[randPick(s, h.length, p, (j) => (q === p ? -1 : 1) * cardOf(s, h[j]).cost)]; s.players[q].hand.splice(s.players[q].hand.indexOf(x), 1); s.players[q].cemetery.push(x); log(s, `${d.name}: ${pname(q)} discards ${cardOf(s, x).name} (chosen at random by the app).`, p); } }
        break; }
      case 'capLife': for (const q of [0, 1] as PlayerId[]) { s.players[q].lifeCap = s.players[q].life; log(s, `${d.name}: ${pname(q)}'s maximum life is now ${s.players[q].life}.`, p); } break;
      case 'endNow': s.endNow = true; log(s, `${d.name}: the turn proceeds to its end phase.`, p); break;
      case 'stepSelf': { const pm = !self && src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined;
        if (pm && !pm.carrier && c2?.cell !== undefined) { pm.c = c2.cell; loc = { c: pm.c, r: 'surface' }; log(s, `${d.name} moves to an adjacent location.`, p); break; } // an artifact that moves itself (Purge Juggernaut)
        const me = self ? s.units[self] : undefined; if (!me || c2?.cell === undefined) break; const to: Loc = { c: c2.cell, r: 'surface' };
        if (!stepOk(s, me, { c: me.c, r: me.r }, to)) { log(s, `${nm(me)} can't take that step.`, p); break; }
        me.c = to.c; me.r = to.r; log(s, `${nm(me)} takes a step (${d.name}).`, p); react(s, 'enters', me); if (s.units[me.id]) loc = { c: me.c, r: me.r }; break; }
      case 'popUp': { const me = self ? s.units[self] : undefined; const it = subject ? s.units[subject] : undefined; // Pass-plug Serpent
        if (!me || !it || me.r !== 'under' || it.r !== 'surface' || !s.sites[it.c]?.inst || isDisabled(s, me)) break;
        me.c = it.c; me.r = 'surface'; log(s, `${nm(me)} bursts up from underground beside ${nm(it)}.`, p); react(s, 'unburrows', me); if (s.units[me.id]) react(s, 'enters', me);
        if (e.fightIt && s.units[me.id] && s.units[it.id] && s.units[it.id].c === me.c && s.units[it.id].r === me.r) { log(s, `${nm(me)} fights ${nm(it)}.`, p); fight(s, me.id, [it.id], null); } break; }
      case 'whirl': { const tl = c?.cell; if (tl === undefined || xy(tl)[0] >= COLS - 1 || xy(tl)[1] >= ROWS - 1) { log(s, `${d.name}: no area chosen.`, p); break; } // Whirlwind
        const [x0, y0] = xy(tl); const ring = [cell(x0, y0), cell(x0 + 1, y0), cell(x0 + 1, y0 + 1), cell(x0, y0 + 1)]; const ccw = c?.alt === 1;
        const next = (k: number) => ring[(ring.indexOf(k) + (ccw ? 3 : 1)) % 4];
        const us = Object.values(s.units).filter((u) => ring.includes(u.c) && u.r === 'surface' && !!s.sites[u.c]?.inst && !pinned(s, u, p));
        const ms = s.perms.filter((m) => m.kind === 'artifact' && !m.carrier && ring.includes(m.c) && !!s.sites[m.c]?.inst);
        const to = new Map(us.map((u) => [u.id, next(u.c)])); const tm = new Map(ms.map((m) => [m.id, next(m.c)]));
        log(s, `${d.name} spins everything atop the area ${ccw ? 'counterclockwise' : 'clockwise'}.`, p);
        for (const m of ms) { const k = tm.get(m.id)!; if (!s.sites[k]) { log(s, `${cardOf(s, m.inst).name} is blown into the void and banished.`, p); s.perms = s.perms.filter((x) => x.id !== m.id); } else m.c = k; }
        for (const u of us) { const k = to.get(u.id)!; if (!s.units[u.id]) continue; const v = s.units[u.id];
          if (!s.sites[k] && !has(s, v, 'Voidwalk')) { if (v.avatar) continue; v.c = k; log(s, `${nm(v)} is blown into the void: it is banished (rulebook p12).`, p); removeUnit(s, v, 'banish', 'the void'); continue; }
          v.c = k; }
        for (const u of us) if (s.units[u.id]) react(s, 'enters', s.units[u.id]);
        break; }
      case 'assault': { const me = victims[0]; if (!me || !s.units[me.id]) break; let left = power(s, me); // Abyssal Assault
        for (const [id, k0] of Object.entries(c?.split ?? {})) { const v = s.units[id]; const k = Math.min(Math.max(0, Math.floor(k0)), left); if (!v || !k || !nearby(me.c).includes(v.c)) continue; left -= k;
          log(s, `${nm(me)} deals ${k} damage to ${nm(v)} (${d.name}).`, p); damageUnit(s, v, k, false, { unit: me, card: d }); }
        break; }
      case 'stampede': { const me = self ? s.units[self] : undefined; const to0 = c?.cell; if (!me || to0 === undefined || !orthAdjacent(me.c).includes(to0)) break; // Bull Demons of Adum
        const [dx, dy] = [xy(to0)[0] - xy(me.c)[0], xy(to0)[1] - xy(me.c)[1]];
        for (let k = 0; k < (e.steps ?? 3); k++) { const nx = cell(xy(me.c)[0] + dx, xy(me.c)[1] + dy); if (nx < 0 || !stepOk(s, me, { c: me.c, r: me.r }, { c: nx, r: 'surface' })) break;
          me.c = nx; me.r = 'surface'; react(s, 'enters', me); if (!s.units[me.id]) break;
          for (const v of Object.values(s.units).filter((x) => x.id !== me.id && x.c === me.c && x.r === me.r && !x.tapped)) { if (!s.units[v.id] || !s.units[me.id]) continue; log(s, `${nm(me)} tramples ${nm(v)} for ${power(s, me)}.`, p); damageUnit(s, v, power(s, me), has(s, me, 'Lethal') && !v.avatar, { unit: me }); }
          if (!s.units[me.id]) break; }
        break; }
      case 'dream': { const v = victims[0]; const inst = Object.keys(s.inst).find((k) => s.inst[k] === d.id && (s.players[p].cemetery.includes(k) || s.players[p].hand.includes(k))) ?? Object.keys(s.inst).find((k) => s.inst[k] === d.id); // Dream-Quest
        if (v && s.units[v.id] && inst) { v.dream = { p, inst, ...(e.always ? { always: true } : {}) }; if (!e.always) log(s, `${nm(v)} falls asleep.`, p); } break; }
      case 'wake': { const v = subject ? s.units[subject] : undefined; if (!v?.mods?.some((m) => m.kw === 'Asleep')) { log(s, `${d.name}: it is no longer asleep.`, p); return; }
        v.mods = v.mods.filter((m) => !(m.hurt && (m.kw === 'Asleep' || m.kw === 'Disabled'))); if (!v.mods.length) delete v.mods; log(s, `${nm(v)} wakes from the dream.`, p); break; }
      case 'heir': { const me = self ? s.units[self] : undefined; const k = c?.cards?.[0]; if (!me || !k) break; // Vengeful Heir
        const q = ([0, 1] as PlayerId[]).find((x) => s.players[x].cemetery.includes(k)); if (q === undefined || !knightly(cardOf(s, k))) break;
        s.players[q].cemetery = s.players[q].cemetery.filter((x) => x !== k); const c0 = cardOf(s, k);
        me.mods = [...(me.mods ?? []).filter((m) => !m.copy), { atk: 0, def: 0, copy: c0.id, from: d.name }]; log(s, `${pname(p)} banishes ${c0.name} from the cemetery: ${d.name} is summoned as a copy of it.`, p); break; }
      case 'offering': { const me = self ? s.units[self] : undefined; const st = me ? s.sites[me.c] : undefined; if (!me || !st?.inst || st.owner === null || st.owner === me.owner) break; // Peace Offering
        const q = st.owner; const was = me.owner; me.owner = q; s.players[q].peace = { by: was }; log(s, `${pname(was)} gives ${nm(me)} to ${pname(q)}: ${pname(q)}'s units can't attack ${pname(was)} on their next turn.`, was); break; }
      case 'cocoon': { const v = victims[0]; if (!v || !loc || v.avatar) break; // Gargantula
        if ((v.c !== loc.c || v.r !== loc.r) && !pinned(s, v, p)) { v.c = loc.c; v.r = loc.r; log(s, `${d.name} drags ${nm(v)} in.`, p); react(s, 'enters', v); }
        if (s.units[v.id] && v.c === loc.c) { (v.mods ??= []).push({ atk: 0, def: 0, kw: 'Disabled', release: true, cocoon: true, from: d.name }); delete v.released; log(s, `${nm(v)} is wrapped in a cocoon.`, p); } break; }
      case 'trade': { const pl = s.players[p]; const [h, k] = c?.cards ?? []; // Trade Encampment
        if (!h || !k || !pl.hand.includes(h) || !(pl.collection ?? []).includes(k)) { log(s, `${d.name}: no trade.`, p); break; }
        const a0 = cardOf(s, h), b0 = cardOf(s, k); if (a0.type !== 'Artifact' || b0.type !== 'Artifact' || a0.rarity !== b0.rarity) { log(s, `${d.name}: the trade needs two artifacts of equal rarity.`, p); break; }
        pl.hand = pl.hand.filter((x) => x !== h); pl.collection = [...pl.collection!.filter((x) => x !== k), h]; pl.hand.push(k); log(s, `${pname(p)} trades ${a0.name} for ${b0.name} from the collection.`, p); break; }
      case 'constrict': { const me = self ? s.units[self] : undefined; if (!me) break; // Tringh Constrictor
        if (c?.cell !== undefined && c.cell !== me.c && stepOk(s, me, { c: me.c, r: me.r }, { c: c.cell, r: me.r })) { me.c = c.cell; log(s, `${nm(me)} slithers a step.`, p); react(s, 'enters', me); if (!s.units[me.id]) break; }
        const v = c?.units?.[0] ? s.units[c.units[0]] : undefined; if (!v || v.avatar || v.id === me.id || v.c !== me.c || v.r !== me.r || v.carriedBy) { log(s, `${d.name}: nothing is constricted.`, p); break; }
        v.carriedBy = me.id; v.carriedAt = { c: me.c, r: me.r }; (v.mods ??= []).push({ atk: 0, def: 0, kw: 'Disabled', from: d.name }, { atk: 0, def: 0, kw: 'Constricted', from: d.name }); me.constrict = v.id;
        log(s, `${nm(me)} constricts ${nm(v)} and carries it, disabled.`, p); break; }
      case 'mimic': { const me = self ? s.units[self] : undefined; const m = c?.perm ? s.perms.find((x) => x.id === c.perm) : undefined; // Mimic
        if (!me || !m || m.kind !== 'artifact' || cardOf(s, m.inst).subtypes.includes('Monument')) break;
        const b = m.carrier ? s.units[m.carrier] : undefined; const at: Loc = b ? { c: b.c, r: b.r } : { c: m.c, r: 'surface' };
        s.perms = s.perms.filter((x) => x.id !== m.id); s.players[Number(m.inst[0]) as PlayerId].cemetery.push(m.inst);
        me.c = at.c; me.r = at.r; log(s, `${cardOf(s, m.inst).name} was ${d.name} all along!`, p); react(s, 'enters', me); break; }
      case 'grasp': { // Grasping Ground: each burrowed ally drags down one minion standing above it
        const used = new Set<string>();
        for (const id of c?.perms ?? []) { const m = s.perms.find((x) => x.id === id); if (!m || m.kind !== 'artifact' || m.carrier || m.under || isWater(s, m.c) || !s.sites[m.c]?.inst) continue; const g = Object.values(s.units).find((a) => a.owner === p && a.r === 'under' && a.c === m.c && !used.has(a.id) && !isDisabled(s, a)); if (!g) continue; used.add(g.id); m.under = true; m.deep = true; log(s, `${nm(g)} drags ${cardOf(s, m.inst).name} underground (${d.name}).`, p); }
        for (const id of c?.units ?? []) { const v = s.units[id]; if (!v || v.avatar || v.r !== 'surface' || !s.sites[v.c]?.inst || isWater(s, v.c)) continue;
          const g = Object.values(s.units).find((a) => a.owner === p && a.r === 'under' && a.c === v.c && !used.has(a.id) && !isDisabled(s, a)); if (!g) continue;
          used.add(g.id); v.r = 'under'; log(s, `${nm(g)} drags ${nm(v)} underground (${d.name}).`, p);
          if (!canOperate(s, v, regionOf(s, v))) { log(s, `${nm(v)} can't survive underground and dies (rulebook p13).`, p); killUnit(s, v, true); } }
        break; }
      case 'assort': { const pl = s.players[p]; const x = Math.max(0, c?.n ?? 0); const want = [...new Set(c?.cards ?? [])].filter((k) => pl.spellbook.includes(k)); // Assorted Animals
        const isBeast = (k: string) => { const cd = cardOf(s, k); return cd.type === 'Minion' && cd.subtypes.some((y) => /^beast$/i.test(y)); };
        const names = want.map((k) => cardOf(s, k).name); const sum = want.reduce((a, k) => a + cardOf(s, k).cost, 0);
        const ok = want.every(isBeast) && new Set(names).size === names.length && sum <= x;
        if (ok && want.length) { pl.spellbook = pl.spellbook.filter((k) => !want.includes(k)); pl.hand.push(...want); log(s, `${pname(p)} reveals ${names.join(', ')} and puts them in hand (${d.name}).`, p); } else log(s, `${d.name}: ${pname(p)} finds no Beasts.`, p);
        for (let k = pl.spellbook.length - 1; k > 0; k--) { const j = Math.floor(rand(s) * (k + 1)); [pl.spellbook[k], pl.spellbook[j]] = [pl.spellbook[j], pl.spellbook[k]]; } break; }
      case 'dungeon': if (loc && s.sites[loc.c]?.inst) { s.players[p].dungeon = { turn: s.turn, c: loc.c }; log(s, `${d.name}: the next ally to strike an Avatar this turn drags both here.`, p); } break;
      case 'howl': { const pl = s.players[p]; // Howl from Beyond
        const voids = Array.from({ length: ROWS }, (_, y) => [cell(0, y), cell(COLS - 1, y)]).flat().filter((k) => !s.sites[k]);
        const top = pl.spellbook.splice(0, Math.min(voids.length, pl.spellbook.length));
        const keep = top.filter((k) => { const cd = cardOf(s, k); return cd.type === 'Minion' && (cd.keywords.includes('Voidwalk') || cd.subtypes.some((x) => /^monster$/i.test(x))); });
        pl.hand.push(...keep); log(s, `${d.name} deals ${top.length} spell${top.length === 1 ? '' : 's'} into the outer voids; ${pname(p)} draws ${keep.map((k) => cardOf(s, k).name).join(', ') || 'none'} and banishes the rest.`, p); break; }
      case 'hunt': { const me = self ? s.units[self] : undefined; const it = subject ? s.units[subject] : undefined; if (!me || !it || me.id === it.id || isDisabled(s, me)) break; // Giant Shark
        if (me.c !== it.c || me.r !== it.r) { me.c = it.c; me.r = it.r; log(s, `${nm(me)} rushes through the water to ${nm(it)}.`, p); react(s, 'enters', me); }
        if (s.units[me.id] && s.units[it.id] && me.c === it.c && me.r === it.r) brawl(s, me, it); break; }
      case 'pounce': { const me = self ? s.units[self] : undefined; const it = subject ? s.units[subject] : undefined; if (!me || !it || isDisabled(s, me)) break;
        const dist = (c0: number) => Math.max(Math.abs(xy(c0)[0] - xy(it.c)[0]), Math.abs(xy(c0)[1] - xy(it.c)[1]));
        const opts = nearby(me.c).filter((c0) => c0 !== me.c && stepOk(s, me, { c: me.c, r: me.r }, { c: c0, r: 'surface' }) && dist(c0) < dist(me.c)).sort((x, y) => dist(x) - dist(y) || (Math.abs(xy(x)[0] - xy(it.c)[0]) + Math.abs(xy(x)[1] - xy(it.c)[1])) - (Math.abs(xy(y)[0] - xy(it.c)[0]) + Math.abs(xy(y)[1] - xy(it.c)[1])));
        if (opts.length) { me.c = opts[0]; me.r = 'surface'; log(s, `${nm(me)} steps closer to ${nm(it)}.`, p); react(s, 'enters', me); }
        if (s.units[me.id] && s.units[it.id] && [me.c, ...orthAdjacent(me.c)].includes(it.c)) { log(s, `${nm(me)} strikes ${nm(it)} for ${power(s, me)}.`, p); me.stealthLost = true, me.acted = s.turn; damageUnit(s, it, power(s, me), has(s, me, 'Lethal') && !it.avatar, { unit: me }); }
        break; }
      case 'wrapStep': { const me = self ? s.units[self] : undefined; if (!me) break; const [x, y] = xy(me.c); if (y !== 0 && y !== ROWS - 1) { log(s, `${nm(me)} is not at the top or bottom edge.`, p); break; }
        const to = cell(x, y === 0 ? ROWS - 1 : 0); if (!s.sites[to] && !has(s, me, 'Voidwalk')) { log(s, `${nm(me)} can't step into the void there.`, p); break; }
        if (flatRealm(s)) { log(s, `The edges of the realm can't be crossed.`, p); break; }
        me.c = to; me.r = 'surface'; me.stealthLost = false; (me.mods ??= []).push({ atk: 0, def: 0, kw: 'Stealth', from: d.name }); log(s, `${nm(me)} steps across the edge of the realm and gains Stealth.`, p); react(s, 'enters', me); break; }
      case 'mutate': { const me = self ? s.units[self] : undefined; if (!me) break; const k = Math.floor(rand(s) * 4); const kw = ['Airborne', 'Ranged', 'Lethal'][k];
        (me.mods ??= []).push(kw ? { atk: 0, def: 0, kw, turn: s.turn, from: d.name } : { atk: n, def: n, turn: s.turn, from: d.name }); log(s, `${nm(me)} mutates: ${kw ?? `+${n} power`} this turn.`, p); break; }
      case 'rollFor': { const roll = 1 + randPick(s, 20, p, (j) => j); log(s, `${pname(p)} rolls a d20 for ${d.name}: ${roll}.`, p);
        if (roll >= n) { const me = self ? s.units[self] : undefined; if (me) removeUnit(s, me, 'banish', d.name); for (let j = 0; j < 3; j++) drawCard(s, p, 'spellbook'); log(s, `${pname(p)} draws three spells.`, p); }
        break; }
      case 'stealWard': { const v = victims[0]; const me = self ? s.units[self] : undefined; if (!v || !v.ward) { const sc = loc ? nearby(loc.c).find((c0) => s.sites[c0]?.ward) : undefined; if (sc === undefined || !me) break; s.sites[sc]!.ward = false; me.ward = true; log(s, `${d.name} steals the Ward of a nearby site.`, p); break; }
        v.ward = false; if (me && !isEvil(s, me)) me.ward = true; log(s, `${d.name} steals ${nm(v)}'s Ward.`, p); break; }
      case 'brawl': { const a1 = victims[0]; const b1 = c?.chain?.[0] ? s.units[c.chain[0]] : undefined;
        if (!a1 || !b1 || a1.id === b1.id || a1.c !== b1.c || a1.r !== b1.r || (e.only === 'enemyMinion' && (b1.avatar || b1.owner === p)) || b1.id === self) { log(s, `${d.name}: it needs two units at the same location.`, p); break; }
        log(s, `${d.name}: ${nm(a1)} and ${nm(b1)} fight each other.`, p); brawl(s, a1, b1); break; }
      case 'lilith': { const q = other(p); const top = s.players[q].spellbook[0]; if (!top || !loc) break; const cd = cardOf(s, top); s.players[q].spellbook.shift(); log(s, `${d.name} reveals ${pname(q)}'s top spell: ${cd.name}.`, p);
        if (cd.type === 'Minion') { const id = `u${s.nextId++}`; s.units[id] = { id, inst: top, owner: p, c: loc.c, r: loc.r, tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: cd.keywords.includes('Lance'), ...(cd.keywords.includes('Ward') ? { ward: true } : {}) }; log(s, `${pname(p)} summons it.`, p); fire(s, top, 'genesis', p, loc, { unit: id }); }
        else { s.players[q].spellbook.push(top); log(s, 'It goes to the bottom of the spellbook.', p); }
        break; }
      case 'swoop': { const v = victims[0]; const me = self ? s.units[self] : undefined; if (!v || !me) break;
        me.c = v.c; me.r = 'surface'; log(s, `${nm(me)} teleports to ${nm(v)}.`, p); react(s, 'enters', me);
        if (s.units[v.id] && s.sites[v.c]?.inst && !isWater(s, v.c) && v.r !== 'under') { v.r = 'under'; log(s, `${nm(v)} is burrowed (${d.name}).`, p); if (!v.avatar && !canOperate(s, v, regionOf(s, v))) { log(s, `${nm(v)} can't survive underground and dies (rulebook p13).`, p); killUnit(s, v, true); } }
        break; }
      case 'push': {
        const push1 = (v: Unit, to: number) => {
          if (pinned(s, v, p)) return;
          if (!s.sites[to] && !has(s, v, 'Voidwalk') && !v.avatar) { v.c = to; log(s, `${d.name} pushes ${nm(v)} into the void: it is banished (rulebook p12).`, p); removeUnit(s, v, 'banish', 'the void'); return; }
          if (v.avatar && !s.sites[to]) return;
          v.c = to; v.r = 'surface'; log(s, `${d.name} pushes ${nm(v)} one step.`, p); react(s, 'enters', v);
        };
        if (e.pushEach) { // one at a time, each to its own square
          for (const v of victims) { const to = c2?.pushes?.[v.id]; if (to === undefined || !s.units[v.id] || !orthAdjacent(v.c).includes(to)) continue; push1(s.units[v.id], to); }
          break;
        }
        const v = victims[0]; if (!v || c?.cell === undefined || !orthAdjacent(v.c).includes(c.cell)) { log(s, `${d.name}: nothing is pushed.`, p); break; }
        push1(v, c.cell); break; }
      case 'siteToHand': { const st = loc ? s.sites[loc.c] : null; if (!st?.inst || !loc) break; const inst = st.trap ?? st.inst; s.players[Number(inst[0]) as PlayerId].hand.push(inst); s.sites[loc.c] = { inst: null, owner: null }; log(s, `${d.name} returns to its owner's hand, leaving Rubble.`, p); break; }
      case 'feignDeath': { const pl = s.players[p]; if (!pl.deathsDoor) { pl.deathsDoor = true; pl.ddTurn = s.turn; pl.feigned = true; log(s, `${d.name}: ${pname(p)} is on Death's Door until their next turn.`, p); } break; }
      case 'hushCourts': for (let c0 = 0; c0 < CELLS; c0++) { const st = s.sites[c0]; if (!st?.inst || (loc && c0 === loc.c) || !/\bCourt\b/.test(cardOf(s, st.inst).name)) continue; st.silenced = { next: p }; log(s, `${d.name}: ${cardOf(s, st.inst).name} is disabled until ${pname(p)}'s next turn.`, p); } break;
      case 'banishCemeteries': { const dead = [...s.players[0].cemetery, ...s.players[1].cemetery].filter((i) => cardOf(s, i).type === 'Minion').length; if (dead < n) { log(s, `${d.name}: there are fewer than ${n} dead minions.`, p); break; }
        s.players[0].cemetery = []; s.players[1].cemetery = []; log(s, `${d.name} banishes all cemeteries.`, p); break; }
      case 'attune': { const el = ELEMENTS[Math.max(0, Math.min(3, c?.n ?? 0))];
        if (e.until === 'turn') { const pl = s.players[p]; if (pl.extra?.turn !== s.turn) pl.extra = { turn: s.turn, th: {} }; pl.extra.th[el] = (pl.extra.th[el] ?? 0) + 1; log(s, `${d.name}: ${pname(p)} gains ${el} threshold this turn.`, p); }
        else if (loc && s.sites[loc.c]) { s.sites[loc.c]!.attuned = el; log(s, `${d.name} provides ${el} threshold from now on.`, p); }
        break; }
      case 'raiseAll': if (c2?.cell !== undefined) for (const v of Object.values(s.units)) if (!v.avatar && v.c === c2.cell && v.r === 'under') { v.r = 'surface'; log(s, `${nm(v)} is brought to the surface (${d.name}).`, p); } break;
      case 'conjureToken': { const tok = Object.values(s.cards).find((x) => x.name.toLowerCase() === (e.token ?? '').toLowerCase() && x.type === 'Artifact'); if (!tok || !loc) { log(s, `${d.name}: the ${e.token} token is not in the card pool; conjure it by hand.`, p); break; }
        const inst = `${p}tok${s.nextId}`; s.inst[inst] = tok.id; s.perms.push({ id: `m${s.nextId++}`, inst, owner: p, c: loc.c, kind: 'artifact' }); log(s, `${d.name} conjures a ${tok.name} token.`, p); break; }
      case 'armageddon': { const hit = (cd: CardDef) => !e.rarity || e.rarity.includes(cd.rarity ?? '');
        for (const v of Object.values(s.units)) if (!v.avatar && s.units[v.id] && hit(cardOf(s, v.inst))) { log(s, `${d.name} destroys ${nm(v)}.`, p); killUnit(s, v); }
        for (const m of [...s.perms]) if (hit(cardOf(s, m.inst))) dropPerm(m, 'destroys');
        for (let c0 = 0; c0 < CELLS; c0++) { const st = s.sites[c0]; if (!st?.inst || !hit(cardOf(s, st.trap ?? st.inst)) || siteFixed(s, c0)) continue; if (st.ward) { st.ward = false; log(s, `A site's Ward breaks instead (${d.name}).`, p); continue; }
          s.players[Number((st.trap ?? st.inst)[0]) as PlayerId].cemetery.push(st.trap ?? st.inst); log(s, `${d.name} destroys ${cardOf(s, st.inst).name}; it leaves Rubble.`, p); s.sites[c0] = { inst: null, owner: null }; }
        break; }
      case 'wardSite': { const st = c2?.cell !== undefined ? s.sites[c2.cell] : null; if (st?.inst) { st.ward = true; log(s, `${d.name} wards ${cardOf(s, st.inst).name}.`, p); } break; }
      case 'halveLife': for (const q of [0, 1] as PlayerId[]) { const cap = Math.ceil(maxLife(s, q) / 2); s.players[q].lifeCap = cap; if (s.players[q].life > cap) s.players[q].life = cap; log(s, `${d.name}: ${pname(q)}'s maximum life is now ${cap}.`, p); } break;
      case 'duel': { const foe = victims[0]; const ally = c?.chain?.[0] ? s.units[c.chain[0]] : Object.values(s.units).find((u) => u.owner === p && foe && sameRegion(s, u, foe) && [foe.c, ...orthAdjacent(foe.c)].includes(u.c) && !isDisabled(s, u));
        if (!foe || !ally || ally.owner !== p || ![foe.c, ...orthAdjacent(foe.c)].includes(ally.c)) { log(s, `${d.name}: it needs an ally adjacent to the enemy.`, p); break; }
        log(s, `${d.name}: ${nm(ally)} fights ${nm(foe)}.`, p); brawl(s, ally, foe); break; }
      case 'triggerDeathrite': for (const v of victims) { const cd = unitCard(s, v); if (!effectsOn(cd, 'deathrite').length) { log(s, `${nm(v)} has no Deathrite.`, p); continue; } log(s, `${d.name} triggers ${nm(v)}'s Deathrite.`, p); fire(s, v.inst, 'deathrite', v.owner, { c: v.c, r: v.r }, { unit: v.id }); } break;
      case 'freeSite': s.players[p].freeSite = { turn: s.turn, kind: e.siteKind === 'water' ? 'water' : 'land' }; log(s, `${d.name}: ${pname(p)} may play a ${e.siteKind} site this turn.`, p); break;
      case 'searing': { const q = victims[0]?.owner; if (q === undefined) break; const got: CardDef[] = [];
        for (let k = 0; k < 2; k++) { const top = s.players[q].spellbook[0]; if (top && drawCard(s, q, 'spellbook')) got.push(cardOf(s, top)); }
        const dmg = Math.max(0, ...got.map((x) => x.cost)); log(s, `${d.name}: ${pname(q)} draws and reveals ${got.map((x) => x.name).join(' and ') || 'nothing'}, and takes ${dmg} damage.`, p); if (dmg) damageUnit(s, s.units[s.players[q].avatar], dmg, false, { card: d }); break; }
      case 'rubbleMany': { const mine = sitesOf(s, p); const voids = [...Array(CELLS).keys()].filter((c0) => !s.sites[c0]).sort((x, y) => Number(!mine.some((m) => orthAdjacent(m).includes(x))) - Number(!mine.some((m) => orthAdjacent(m).includes(y))));
        const take = voids.slice(0, n); for (const c0 of take) { s.sites[c0] = { inst: null, owner: null }; for (const v of Object.values(s.units)) if (v.c === c0) v.r = 'surface'; } log(s, `${d.name} fills ${take.length} void${take.length === 1 ? '' : 's'} with Rubble.`, p); break; }
      case 'snatch': { const me = s.units[castBy ?? self ?? s.players[p].avatar]; if (!objPerm || objPerm.kind !== 'artifact' || !me) break; if (cardOf(s, objPerm.inst).subtypes.includes('Monument')) { log(s, `${cardOf(s, objPerm.inst).name} is a Monument and can't be carried.`, p); break; }
        objPerm.carrier = me.id; objPerm.c = me.c; objPerm.owner = me.owner; log(s, `${nm(me)} snatches ${cardOf(s, objPerm.inst).name}.`, p); break; }
      case 'bouncePerms': if (c2?.cell !== undefined) for (const m of [...s.perms]) if (m.kind === 'artifact' && (m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c) === c2.cell) { s.perms.splice(s.perms.indexOf(m), 1); if (cardOf(s, m.inst).category !== 'Token') s.players[Number(m.inst[0]) as PlayerId].hand.push(m.inst); log(s, `${cardOf(s, m.inst).name} returns to its owner's hand (${d.name}).`, p); } break;
      case 'windblast': { const dir = c?.dir; if (!dir || Math.abs(dir[0]) + Math.abs(dir[1]) !== 1) break;
        const order = Object.values(s.units).filter((u) => u.r === 'surface' && !!s.sites[u.c]).sort((x, y) => (xy(y.c)[0] - xy(x.c)[0]) * dir[0] + (xy(y.c)[1] - xy(x.c)[1]) * dir[1]);
        for (const v of order) { if (!s.units[v.id] || has(s, v, 'Immobile')) continue; const [x, y] = xy(v.c); const to = cell(x + dir[0], y + dir[1]); if (to < 0) continue;
          if (pinned(s, v, p)) continue;
          if (!s.sites[to]) { if (v.avatar) continue; v.c = to; if (!has(s, v, 'Voidwalk')) { log(s, `${d.name} blows ${nm(v)} into the void: it is banished (rulebook p12).`, p); removeUnit(s, v, 'banish', 'the void'); } continue; }
          v.c = to; react(s, 'enters', v); }
        for (const m of s.perms) if (m.kind === 'artifact' && !m.carrier && s.sites[m.c]) { const [x, y] = xy(m.c); const to = cell(x + dir[0], y + dir[1]); if (to >= 0 && s.sites[to]) m.c = to; }
        log(s, `${d.name} pushes everything atop sites one step.`, p); break; }
      case 'shieldWall': s.players[p].shieldWall = true; log(s, `${d.name}: until ${pname(p)}'s next turn, each ally takes 1 less damage for each other ally near it.`, p); break;
      case 'powerwish': for (const q of [0, 1] as PlayerId[]) { const mine = Object.values(s.units).filter((u) => u.owner === q && !u.avatar); for (const v of mine) if (s.units[v.id]) killUnit(s, v, true); const av = s.units[s.players[q].avatar];
        if (av && mine.length) { (av.mods ??= []).push({ atk: n * mine.length, def: 0, from: d.name }); log(s, `${d.name}: ${pname(q)} sacrifices ${mine.length} minion${mine.length === 1 ? '' : 's'}; their Avatar permanently gains +${n * mine.length} power.`, p); } } break;
      case 'infiltrate': for (const v of victims) { if (v.avatar || v.owner === p) continue; v.stealthLost = false; (v.mods ??= []).push({ atk: 0, def: 0, kw: 'Stealth', from: d.name }); v.tapped = true; v.ctrl = { was: v.ctrl?.was ?? v.owner, stealth: true }; v.owner = p; log(s, `${d.name}: ${nm(v)} gains Stealth and taps; ${pname(p)} controls it while it has Stealth.`, p); } break;
      case 'doom': for (const v of victims) { const pw = power(s, v); (v.mods ??= []).push({ atk: pw, def: pw, turn: s.turn, from: d.name }, { atk: 0, def: 0, kw: 'Untaps when it kills', turn: s.turn, from: d.name }); v.doomed = s.turn; log(s, `${d.name}: ${nm(v)}'s power is doubled this turn; it untaps when it attacks and kills, and dies at the end of the turn.`, p); } break;
      case 'goThere': { const me = s.units[self ?? s.players[p].avatar]; if (!me || c2?.cell === undefined || !s.sites[c2.cell]) break; me.c = c2.cell; me.r = 'surface'; log(s, `${nm(me)} teleports there (${d.name}).`, p); react(s, 'enters', me); break; }
      case 'fly': { const v = victims[0]; const to = c?.cell; if (!v || to === undefined || !loc || !nearby(loc.c).includes(to) || !s.sites[to]?.inst) { log(s, `${d.name}: no unit is flown.`, p); break; } v.c = to; v.r = 'surface'; log(s, `${d.name} flies ${nm(v)} to a nearby site.`, p); react(s, 'enters', v); break; }
      case 'pathfind': { const pl = s.players[p]; const top = pl.atlas[0]; const at = c2?.cell; const av = s.units[pl.avatar]; if (!top || at === undefined || !av) { log(s, `${d.name}: no site is played.`, p); break; }
        pl.atlas.shift(); if (isTrap(cardOf(s, top))) { const face = `${p}trapface${s.nextId++}`; s.inst[face] = trapFace(s, cardOf(s, top)); s.sites[at] = { inst: face, owner: p, trap: top }; } else s.sites[at] = { inst: top, owner: p, ...(cardOf(s, top).keywords.includes('Ward') ? { ward: true } : {}) };
        log(s, `${pname(p)} plays ${s.sites[at]!.trap ? 'a site face down' : cardOf(s, top).name} to an adjacent square (${d.name}).`, p); sitePlayed(s, at, p); fire(s, s.sites[at]!.inst!, 'genesis', p, { c: at, r: 'surface' }, { site: at });
        if (!e.stay) { av.c = at; av.r = 'surface'; react(s, 'enters', av); }
        if (e.settle && self && s.units[self]) { const me = s.units[self]; me.c = at; me.r = 'surface'; (me.spent ??= []).push(d.effects.indexOf(e)); react(s, 'enters', me); } break; }
      case 'siteToll': { const owner = loc ? s.sites[loc.c]?.owner : undefined; if (owner === undefined || owner === null || owner !== s.active) break; // only on that player's own turn
        if (e.amount === 'unspentMana') { const k = Math.max(0, s.players[owner].mana); if (k) { log(s, `${d.name}: ${pname(owner)} loses ${k} life for unspent mana.`, owner); loseLife(s, owner, k); } break; }
        log(s, `${d.name}: ${pname(owner)} loses ${n} life and gains ${e.atk ?? 0} mana this turn.`, owner); loseLife(s, owner, n); s.players[owner].mana += e.atk ?? 0; break; }
      case 'privateDraw': { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; const who = e.who === 'target' ? victims[0] : self ? s.units[self] : undefined; if (!m && !who) break; const q = m ? m.owner : who!.owner;
        for (let k = 0; k < n; k++) { const top = s.players[q].spellbook.shift(); if (!top) break; (s.offers ??= []).push({ inst: top, p: q, turn: s.turn, keep: true, from: m ? d.name : nm(who!), ...(m ? { perm: m.id } : { by: who!.id }) }); }
        log(s, `${m ? d.name : nm(who!)} draws ${n === 1 ? 'a spell' : `${n} spells`} only it can cast.`, q); break; }
      case 'ram': if (objPerm) dropPerm(objPerm, 'destroys'); break;
      case 'sphinx': { const ks = c?.cards ?? []; if (c?.skip || ks.length !== 2 || ks[0] === ks[1]) break; const where = ks.map((k) => ([0, 1] as PlayerId[]).find((q) => s.players[q].cemetery.includes(k)));
        if (where.some((q) => q === undefined) || cardOf(s, ks[0]).name !== cardOf(s, ks[1]).name || cardOf(s, ks[0]).type === 'Site') { log(s, `${d.name}: it needs two identical spells from cemeteries.`, p); break; }
        if (where.some((q) => q !== p && markedSites(s, 'Guards its cemetery', q!).length)) { log(s, `${d.name}: that cemetery can't be touched.`, p); break; }
        ks.forEach((k, j) => { const cem = s.players[where[j]!].cemetery; cem.splice(cem.indexOf(k), 1); }); log(s, `${pname(p)} banishes two ${cardOf(s, ks[0]).name} and draws a spell (${d.name}).`, p); drawCard(s, p, 'spellbook'); break; }
      case 'link': { const cells = e.linkOf === 'pair' ? (c?.cells ?? []) : c2?.cell === undefined ? [] : e.linkOf === 'water' ? bodyOf(s, c2.cell) : landSpan(s, c2.cell);
        if (e.linkOf === 'pair' ? cells.length !== 2 || cells[0] === cells[1] || !cells.every((x) => !!s.sites[x]?.inst) : cells.length < 2) { log(s, `${d.name}: nothing is joined.`, p); break; }
        (s.links ??= []).push({ turn: s.turn, cells: [...cells], ...(e.linkOf === 'pair' ? {} : { p }) }); log(s, `${d.name}: ${cells.length} sites are joined this turn${e.linkOf === 'pair' ? '' : ` for ${pname(p)}'s units`}.`, p); break; }
      case 'harvest': { const at = c2?.cell; if (at === undefined || s.sites[at]?.owner !== p || !s.sites[at]?.inst) break; for (const nmx of e.cardNames ?? []) { const coll = s.players[p].collection ?? []; let inst = coll.find((k) => cardOf(s, k).name.toLowerCase() === nmx.toLowerCase()); const cd = inst ? cardOf(s, inst) : Object.values(s.cards).find((x) => x.name.toLowerCase() === nmx.toLowerCase()); if (!cd) { log(s, `${d.name}: no ${nmx} in the collection.`, p); continue; }
          if (inst) coll.splice(coll.indexOf(inst), 1); else { inst = `${p}col${s.nextId}`; s.inst[inst] = cd.id; } const id = `u${s.nextId++}`; s.units[id] = { id, inst, owner: p, c: at, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: cd.keywords.includes('Lance'), ...(cd.keywords.includes('Ward') ? { ward: true } : {}) }; log(s, `${pname(p)} summons ${cd.name} from the collection (${d.name}).`, p); }
        break; }
      case 'urge': { const v = victims[0]; const ally = c?.chain?.[0] ? s.units[c.chain[0]] : undefined; if (!v || !ally || ally.owner !== p || ally.id === v.id || power(s, v) >= power(s, ally)) { log(s, `${d.name}: it needs an ally and a weaker minion.`, p); break; }
        ally.c = v.c; ally.r = v.r === 'under' ? 'surface' : v.r; log(s, `${nm(ally)} flies to ${nm(v)}.`, p); react(s, 'enters', ally); if (s.units[ally.id] && s.units[v.id]) { ally.stealthLost = true, ally.acted = s.turn; log(s, `${nm(ally)} strikes ${nm(v)} for ${power(s, ally)}.`, p); damageUnit(s, v, power(s, ally), has(s, ally, 'Lethal'), { unit: ally, strike: true }); } break; }
      case 'tempt': { const v = victims[0]; const ally = c?.chain?.[0] ? s.units[c.chain[0]] : undefined; if (!v || !ally || ally.owner !== p || !nearby(ally.c).includes(v.c) || v.c === ally.c || !s.sites[v.c]?.inst) { log(s, `${d.name}: it needs an ally and an enemy minion at a nearby site.`, p); break; }
        const [ax, ay] = xy(ally.c), [vx, vy] = xy(v.c); const to = vx !== ax ? cell(vx + Math.sign(ax - vx), vy) : cell(vx, vy + Math.sign(ay - vy)); if (to < 0 || !stepOk(s, v, { c: v.c, r: v.r }, { c: to, r: v.r })) { log(s, `${nm(v)} can't take that step.`, p); break; }
        if (pinned(s, v, p)) break; v.c = to; log(s, `${nm(ally)} tempts ${nm(v)} a step closer.`, p); react(s, 'enters', v); break; }
      case 'joust': { const v = victims[0]; const ally = c?.chain?.[0] ? s.units[c.chain[0]] : undefined; if (!v || !ally || ally.owner !== p || !orthAdjacent(ally.c).includes(v.c) || ally.r !== v.r) { log(s, `${d.name}: it needs an ally next to an enemy.`, p); break; }
        const a0 = ally.c, v0 = v.c; ally.c = v0; v.c = a0; log(s, `${nm(ally)} and ${nm(v)} charge past each other and swap places.`, p); brawl(s, ally, v); if (s.units[ally.id]) react(s, 'enters', ally); if (s.units[v.id]) react(s, 'enters', v); break; }
      case 'shatter': { const v = victims[0]; const ally = c?.chain?.[0] ? s.units[c.chain[0]] : undefined; if (!v || !ally || ally.owner !== p || !(orthAdjacent(ally.c).includes(v.c) || ally.c === v.c)) { log(s, `${d.name}: it needs an ally next to an enemy.`, p); break; }
        const art = s.perms.find((m) => m.carrier === v.id && m.kind === 'artifact'); if (art) dropPerm(art, 'destroys'); ally.stealthLost = true, ally.acted = s.turn; log(s, `${nm(ally)} strikes ${nm(v)} for ${power(s, ally)}.`, p); damageUnit(s, v, power(s, ally), has(s, ally, 'Lethal') && !v.avatar, { unit: ally, strike: true }); break; }
      case 'backstab': { const a1 = victims[0]; const b1 = c?.chain?.[0] ? s.units[c.chain[0]] : undefined; if (!a1 || !b1 || a1.id === b1.id || b1.avatar || !b1.tapped || !(a1.c === b1.c || orthAdjacent(a1.c).includes(b1.c))) { log(s, `${d.name}: it needs a minion and a tapped minion at or next to its location.`, p); break; }
        if (a1.c !== b1.c) { a1.c = b1.c; a1.r = b1.r; react(s, 'enters', a1); } if (s.units[a1.id] && s.units[b1.id]) { a1.stealthLost = true, a1.acted = s.turn; log(s, `${nm(a1)} strikes ${nm(b1)} for ${power(s, a1)} (${d.name}).`, p); damageUnit(s, b1, power(s, a1), has(s, a1, 'Lethal'), { unit: a1, strike: true }); } break; }
      case 'slideUnit': { const v = victims[0]; const dir = c?.dir; if (!v || !dir || Math.abs(dir[0]) + Math.abs(dir[1]) !== 1 || !(v.owner === p || isDisabled(s, v))) { log(s, `${d.name}: it needs an ally or a disabled enemy, and a direction.`, p); break; }
        let moved = 0; for (;;) { const [x, y] = xy(v.c); const to = cell(x + dir[0], y + dir[1]); if (to < 0 || !s.sites[to] || entryBlocked(s, v, to) || wallStops(s, v, { c: v.c, r: v.r }, { c: to, r: v.r })) break; v.c = to; moved++; react(s, 'enters', v); if (!s.units[v.id]) break; }
        log(s, `${d.name} slides ${nm(v)} ${moved} step${moved === 1 ? '' : 's'}.`, p); break; }
      case 'pact': { const caster = castBy ? s.units[castBy] : undefined; if (c?.alt === 0 && caster && !caster.avatar) { log(s, `${pname(p)} sacrifices ${nm(caster)} (${d.name}).`, p); sacrifice(s, { unit: caster.id }); } else { const k = Math.ceil(s.players[p].life / 2); log(s, `${pname(p)} loses half their life (${k}) (${d.name}).`, p); loseLife(s, p, k); } break; }
      case 'legacy': { const pl2 = s.players[p]; const ks = (c?.cards ?? []).filter((k) => pl2.cemetery.includes(k) && cardOf(s, k).rarity === 'Unique'); for (const k of ks) { pl2.cemetery.splice(pl2.cemetery.indexOf(k), 1); pl2[cardOf(s, k).type === 'Site' ? 'atlas' : 'spellbook'].push(k); }
        if (ks.length) { shuffle(s, pl2.spellbook); shuffle(s, pl2.atlas); } log(s, `${pname(p)} shuffles ${ks.length} Unique card${ks.length === 1 ? '' : 's'} from the cemetery into the decks (${d.name}).`, p); break; }
      case 'replicate': { const caster = s.units[castBy ?? s.players[p].avatar]; const m = caster ? s.perms.find((x) => x.carrier === caster.id && x.kind === 'artifact' && (!c?.perm || x.id === c.perm)) : undefined; if (!m || !caster) { log(s, `${d.name}: the caster carries no artifact.`, p); break; }
        const inst = `${p}tok${s.nextId}`; s.inst[inst] = cardOf(s, m.inst).id; s.perms.push({ id: `p${s.nextId++}`, inst, owner: p, c: caster.c, kind: 'artifact', carrier: caster.id }); log(s, `${pname(p)} conjures a copy of ${cardOf(s, m.inst).name}.`, p); break; }
      case 'scorch': { for (const at of [...new Set(c?.cells ?? [])]) { const st = s.sites[at]; if (!st?.inst || st.owner !== p) continue; if (siteFixed(s, at)) { log(s, `${cardOf(s, st.inst).name} can't be destroyed.`, p); continue; }
          for (const v of Object.values(s.units)) if (v.c === at && !v.avatar) killUnit(s, v, true); for (const m of [...s.perms]) if ((m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c) === at && m.wall === undefined && (m.kind === 'artifact' || m.one)) dropPerm(m, 'destroys');
          s.players[Number((st.trap ?? st.inst)[0]) as PlayerId].cemetery.push(st.trap ?? st.inst); log(s, `${d.name} destroys ${cardOf(s, st.inst).name} and everything there; it leaves Rubble.`, p); s.sites[at] = { inst: null, owner: null }; }
        break; }
      case 'banName': if (lastNamed) { s.players[p].named = lastNamed; log(s, `${lastNamed} can't be cast until ${pname(p)}'s next turn (${d.name}).`, p); } break;
      case 'feast': { if (!lastNamed) break; const q = other(p); const own = s.players[q]; let nb = 0; for (const z of ['hand', 'spellbook', 'cemetery'] as const) { if (z === 'cemetery' && markedSites(s, 'Guards its cemetery', q).length) continue; const keep = own[z].filter((k) => cardOf(s, k).name !== lastNamed); nb += own[z].length - keep.length; own[z] = keep; }
        shuffle(s, own.spellbook); log(s, `${d.name}: ${nb} card${nb === 1 ? '' : 's'} named ${lastNamed} ${nb === 1 ? 'is' : 'are'} banished from ${pname(q)}'s hand, spellbook and cemetery; they shuffle.`, p); break; }
      case 'possess': s.possess = [other(p), p]; log(s, `${d.name}: during their next turn, each player is controlled by the other.`, p); break; // two players: "the previous one" is the other
      case 'band': { const at = castBy && s.units[castBy] ? s.units[castBy].c : loc?.c; if (at === undefined) break; const names = new Set<string>(); for (const u of Object.values(s.units)) if (!u.avatar && nearby(at).includes(u.c) && unitCard(s, u).subtypes.includes('Undead')) names.add(unitCard(s, u).name);
        for (const m of s.perms) if (m.kind === 'artifact' && nearby(at).includes(m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c) && cardOf(s, m.inst).subtypes.includes('Instrument')) names.add(cardOf(s, m.inst).name);
        log(s, `${d.name}: ${names.size} join the band.`, p); for (let k = 0; k < names.size; k++) if (!drawCard(s, p, c?.deck ?? 'spellbook')) break; break; }
      case 'blasphemy': { for (const v of Object.values(s.units)) { if (v.avatar || !s.units[v.id]) continue; const st = s.sites[v.c]; if (st?.inst && st.owner !== null) { log(s, `${nm(v)} deals ${n} damage to ${cardOf(s, st.inst).name}.`, p); loseLife(s, st.owner, n); }
          const art = s.perms.find((m) => m.kind === 'artifact' && (m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c) === v.c); if (art) dropPerm(art, 'destroys'); v.tapped = true; v.noUntap = true; }
        log(s, `${d.name}: every minion taps and won't untap next time.`, p); break; }
      case 'knight': { const k = c?.cards?.[0]; const at = c?.cell; const pl2 = s.players[p]; if (c?.skip || !k || at === undefined || !pl2.hand.includes(k)) break; const cd = cardOf(s, k);
        if (cd.type !== 'Minion' || !(cd.subtypes.includes('Knight') || /^(Sir|Dame)\b/.test(cd.name)) || !Object.values(s.units).some((u) => u.owner === p && !u.avatar && u.c === at && cardOf(s, u.inst).rarity === 'Ordinary' && unitCard(s, u).subtypes.includes('Mortal'))) { log(s, `${d.name}: it needs a Knight, Sir or Dame in hand and an Ordinary Mortal of yours there.`, p); break; }
        pl2.hand.splice(pl2.hand.indexOf(k), 1); const id = `u${s.nextId++}`; s.units[id] = { id, inst: k, owner: p, c: at, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: cd.keywords.includes('Lance'), ...(cd.keywords.includes('Ward') ? { ward: true } : {}) }; log(s, `${pname(p)} summons ${cd.name} (${d.name}).`, p);
        resolve(s, cd, effectsOn(cd, 'genesis').filter((x) => !needsChoice(cd.effects[x])), p, { c: at, r: 'surface' }, [], { unit: id }); break; }
      case 'accuse': { const q = other(p); const own = s.players[q]; if (!own.hand.length) { log(s, `${pname(q)} reveals an empty hand (${d.name}).`, p); break; } log(s, `${pname(q)} reveals their hand: ${own.hand.map((k) => cardOf(s, k).name).join(', ')} (${d.name}).`, p);
        seen(s, q, false); if (!own.hand.length) break;
        const evil = own.hand.some((k) => { const cd = cardOf(s, k); return ['Undead', 'Demon', 'Monster'].some((x) => cd.subtypes.includes(x)); }) || Object.values(s.units).some((u) => u.owner === q && isEvil(s, u));
        const pick = evil && c?.cards?.[0] && own.hand.includes(c.cards[0]) ? c.cards[0] : own.hand[randPick(s, own.hand.length, p, (j) => (own === s.players[p] ? -1 : 1) * cardOf(s, own.hand[j]).cost)]; own.hand.splice(own.hand.indexOf(pick), 1); log(s, `${cardOf(s, pick).name} is banished${evil && c?.cards?.[0] === pick ? ` (${pname(p)} chose it)` : ''}.`, p); break; }
      case 'ransom': if (c?.alt === 0 && s.players[p].life > n) { log(s, `${pname(p)} pays ${n} life (${d.name}).`, p); loseLife(s, p, n); } else { log(s, `${pname(other(p))} draws a spell (${d.name}).`, p); drawCard(s, other(p), 'spellbook'); } break;
      case 'hurl': { const v = victims[0]; const me = self ? s.units[self] : undefined; const m = me ? s.perms.find((x) => x.carrier === me.id && x.kind === 'artifact' && (!c?.perm || x.id === c.perm)) : undefined; if (!v || !me || !m) { log(s, `${d.name} carries no artifact to throw.`, p); break; }
        const cd = cardOf(s, m.inst); delete m.carrier; m.c = v.c; log(s, `${d.name} throws ${cd.name} at ${nm(v)} for ${cd.cost}.`, p); if (cd.cost > 0) damageUnit(s, v, cd.cost, false, { unit: me, card: d }); break; }
      case 'steal': { const v = victims[0]; const me = self ? s.units[self] : undefined; const m = v ? s.perms.find((x) => x.carrier === v.id && x.kind === 'artifact' && (!c?.perm || x.id === c.perm)) : undefined; if (!v || !me || !m) { log(s, `${d.name}: nothing to steal.`, p); break; }
        if (cardOf(s, m.inst).effects.some((k) => k.keyword === "Can't be dropped")) { log(s, `${cardOf(s, m.inst).name} can't be taken.`, p); break; }
        m.carrier = me.id; m.c = me.c; m.owner = me.owner; me.stealthLost = false; log(s, `${d.name} steals ${cardOf(s, m.inst).name} from ${nm(v)} and stays hidden.`, p); break; }
      case 'swapTwo': { const cs = c?.cells ?? []; const at = self && s.units[self] ? s.units[self].c : loc?.c; const empty = (x: number) => !!s.sites[x]?.inst && !Object.values(s.units).some((u) => u.c === x);
        if (c?.skip || at === undefined || cs.length !== 2 || cs[0] === cs[1] || !cs.every((x) => nearby(at).includes(x) && empty(x)) || cs.some((x) => siteFixed(s, x))) { log(s, `${d.name}: no two nearby empty sites are swapped.`, p); break; }
        const [a0, b0] = cs; const t0 = s.sites[a0]; s.sites[a0] = s.sites[b0]; s.sites[b0] = t0; for (const m of s.perms) if (!m.carrier && m.wall === undefined) { if (m.c === a0) m.c = b0; else if (m.c === b0) m.c = a0; } // rulebook p28: what is atop a site moves with it
        log(s, `${d.name} swaps ${cardOf(s, s.sites[a0]!.inst!).name} and ${cardOf(s, s.sites[b0]!.inst!).name}.`, p); break; }
      case 'floodAll': s.floodAll = true; log(s, `${d.name} floods the whole realm, voids included, for good.`, p); break;
      case 'freezeHere': { if (!self || !loc) break; const st = s.sites[loc.c]; if (st?.inst) { st.frozenBy = self; log(s, `${d.name} freezes ${cardOf(s, st.inst).name}.`, p); } for (const v of victims) if (!v.avatar && v.id !== self) { v.caged = self; log(s, `${nm(v)} is frozen: disabled until ${d.name} leaves the realm.`, p); } break; }
      case 'locusts': { if (c2?.cell === undefined || !s.sites[c2.cell]?.inst) break; if (Object.values(s.units).some((u) => u.owner === p && u.enteredTurn === s.turn && cardOf(s, u.inst).id === d.id)) { log(s, `${d.name}: new ${d.name} were summoned this turn already.`, p); break; }
        const inst = `${p}tok${s.nextId}`; s.inst[inst] = d.id; const id = `u${s.nextId++}`; s.units[id] = { id, inst, owner: p, c: c2.cell, r: 'surface', tapped: true, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: false }; log(s, `${pname(p)} summons a tapped copy of ${d.name} nearby.`, p); react(s, 'enters', s.units[id]); break; }
      case 'voidSite': { const at = c2?.cell; if (at === undefined || c2?.skip || !s.sites[at]?.inst) break; if (Object.values(s.units).some((u) => u.avatar && u.c === at)) { log(s, `${d.name}: there's an Avatar there.`, p); break; }
        const st = s.sites[at]!; log(s, `${d.name} banishes ${cardOf(s, st.inst!).name}.`, p); s.sites[at] = null; for (const v of Object.values(s.units)) if (v.c === at && !has(s, v, 'Voidwalk') && !v.avatar) { log(s, `${nm(v)} is lost to the void.`, p); removeUnit(s, v, 'banish', 'the void'); } break; }
      case 'resummon': break; // done as the minion dies (killUnit)
      case 'harpoon': { const v = c2?.target ? s.units[c2.target] : undefined; if (!v || v.avatar || !loc || !orthAdjacent(loc.c).includes(v.c) || !isWater(s, v.c) || !s.sites[v.c]?.inst) { log(s, `${d.name}: no minion above or below an adjacent water site.`, p); break; }
        log(s, `${d.name} harpoons ${nm(v)}.`, p); damageUnit(s, v, n, false, { card: d, ...(self && s.units[self] ? { unit: s.units[self] } : {}) }); if (s.units[v.id] && !pinned(s, v, p)) { v.c = loc.c; v.r = loc.r; log(s, `${nm(v)} is pulled in.`, p); react(s, 'enters', v); } break; }
      case 'throwAlly': { const v = victims[0]; const me = self ? s.units[self] : undefined; const to = c?.cell; if (!v || !me || to === undefined || !nearby(me.c).includes(to) || !s.sites[to]?.inst || power(s, v) >= power(s, me)) { log(s, `${d.name}: no weaker ally is thrown.`, p); break; }
        v.c = to; v.r = 'surface'; log(s, `${d.name} throws ${nm(v)} to a nearby location.`, p); react(s, 'enters', v); break; }
      case 'companion': { const me = self ? s.units[self] : undefined; if (me && victims[0]) { me.companion = victims[0].id; log(s, `${nm(victims[0])} is ${d.name}'s companion.`, p); } break; }
      case 'shuffleSelf': { const me = self ? s.units[self] : undefined; if (!me || !lastPicked.length) break; delete s.units[me.id]; for (const m of s.perms) if (m.carrier === me.id) { delete m.carrier; m.c = me.c; } const own = s.players[Number(me.inst[0]) as PlayerId]; own.spellbook.push(me.inst); shuffle(s, own.spellbook); log(s, `${d.name} is shuffled into its owner's spellbook.`, p); break; }
      case 'becomeCopy': { // from the minion just picked (Assimilator Snail) or a chosen minion's printed card (Selfsame Simulacrum: a "basic copy")
        const me = self ? s.units[self] : undefined; const c0 = e.who === 'target' ? victims[0] && cardOf(s, victims[0].inst) : lastPicked[0]; if (!me || !c0 || c0.type !== 'Minion') break;
        const lasting = e.until === 'permanent';
        me.mods = [...(me.mods ?? []).filter((m) => !m.copy), { atk: 0, def: 0, copy: c0.id, ...(lasting ? {} : { next: p }), from: d.name }];
        if (e.evilTwin && victims[0]) me.mods.push({ atk: 0, def: 0, kw: 'Is Evil', from: d.name }, { atk: 0, def: 0, kw: `Strikes first vs ${victims[0].id}`, from: d.name }); // Evil Twin
        log(s, `${d.name} becomes a copy of ${c0.name}${lasting ? '' : ' until your next turn'}.`, p); break; }
      case 'linger': for (const k of lastNew) if (s.units[k]) s.units[k].linger = true; break;
      case 'ward2': if (self) for (const k of lastNew) if (s.units[k]) s.units[k].keeper = self; break;
      case 'tie': if (self) for (const k of lastNew) if (s.units[k]) s.units[k].tiedTo = self; break;
      case 'horror': { if (!loc) break; const spots = nearby(loc.c).filter((c0) => c0 !== loc!.c); let k = 0;
        for (const q of [p, other(p)] as PlayerId[]) for (const inst of s.players[q].cemetery.slice()) { const cd = cardOf(s, inst); if (cd.type !== 'Minion' || !cd.keywords.includes('Voidwalk') || !spots.length) continue;
          s.players[q].cemetery.splice(s.players[q].cemetery.indexOf(inst), 1); const at = spots[k++ % spots.length]; const id = `u${s.nextId++}`; s.units[id] = { id, inst, owner: p, c: at, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: cd.keywords.includes('Lance') }; log(s, `${d.name} summons ${cd.name} from the dead.`, p); }
        break; }
      case 'angler': { const me = self ? s.units[self] : undefined; if (!me || me.r !== 'under') break; for (const v of Object.values(s.units)) if (!v.avatar && v.owner !== p && v.r === 'surface' && orthAdjacent(me.c).includes(v.c) && s.sites[v.c]?.inst && !has(s, v, 'Immobile') && !pinned(s, v, p)) { v.c = me.c; log(s, `${d.name} lures ${nm(v)} one step closer.`, p); react(s, 'enters', v); } break; }
      case 'xera': { const ks = c?.cards ?? []; const pl2 = s.players[p]; if (c?.skip || ks.length !== 3 || new Set(ks).size !== 3 || !ks.every((k) => pl2.cemetery.includes(k) && cardOf(s, k).type === 'Minion')) break;
        for (const k of ks) pl2.cemetery.splice(pl2.cemetery.indexOf(k), 1); pl2.hand.push(ks[0]); log(s, `${d.name}: ${pname(p)} banishes ${cardOf(s, ks[1]).name} and ${cardOf(s, ks[2]).name} to return ${cardOf(s, ks[0]).name} to hand.`, p); break; }
      case 'dragIn': { const v = victims[0]; const me = self ? s.units[self] : undefined; if (!v || !me || pinned(s, v, p)) break; v.c = me.c; v.r = me.r; log(s, `${d.name} drags in ${nm(v)}.`, p); react(s, 'enters', v); if (s.units[v.id] && s.units[me.id] && !c?.skip) { log(s, `${d.name} strikes ${nm(v)}.`, p); damageUnit(s, v, power(s, me), has(s, me, 'Lethal'), { unit: me, strike: true }); } break; }
      case 'reap': { const dead = subjectNow; if (!dead || dead.avatar) break; const cid = cardOf(s, dead.inst).id; const q = Number(dead.inst[0]) as PlayerId; const own = s.players[q]; let nb = 0;
        for (const z of ['cemetery', 'hand', 'spellbook'] as const) { const keep = own[z].filter((i) => cardOf(s, i).id !== cid); nb += own[z].length - keep.length; own[z] = keep; }
        for (const v of Object.values(s.units)) if (!v.avatar && v.id !== dead.id && cardOf(s, v.inst).id === cid) { removeUnit(s, v, 'banish', d.name); nb++; }
        shuffle(s, own.spellbook); log(s, `${d.name} banishes ${cardOf(s, dead.inst).name} and ${nb} cop${nb === 1 ? 'y' : 'ies'}; ${pname(q)} shuffles.`, p); break; }
      case 'nameSpell': { const k = c?.cards?.[0]; const cd = k ? (s.cards[k.replace(/^card:/, '')] ?? (s.inst[k] ? cardOf(s, k) : undefined)) : undefined; lastNamed = cd?.name; if (!cd) { log(s, `${d.name}: no spell is named.`, p); break; } log(s, `${pname(p)} names ${cd.name} (${d.name}).`, p); break; }
      case 'cage': { const m = src && 'perm' in src ? src.perm : undefined; if (!m) break; for (const v of victims) if (!v.avatar && power(s, v) <= n) { v.caged = m; v.tapped = true; log(s, `${nm(v)} is locked in ${d.name}, tapped and disabled.`, p); } break; }
      case 'goblet': { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; if (!m) break;
        if (m.full === undefined) { const v = c2?.target ? s.units[c2.target] : undefined; if (!v || v.avatar || v.owner !== p || v.c !== (loc?.c ?? m.c)) break; m.full = power(s, v); log(s, `${pname(p)} fills ${d.name} with ${nm(v)} (power ${m.full}).`, p); sacrifice(s, { unit: v.id }); }
        else { const k = m.full; delete m.full; if (c2?.alt === 1) { log(s, `${pname(p)} empties ${d.name} and heals ${k}.`, p); gainLife(s, p, k); } else { s.players[p].mana += k; log(s, `${pname(p)} empties ${d.name} and gains ${k} mana.`, p); } }
        break; }
      case 'sentinel': { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; if (!m) break; const f = m.facing ?? 0; const fwd = m.owner === 0 ? -1 : 1;
        const [dx, dy] = [[0, fwd], [-fwd, 0], [0, -fwd], [fwd, 0]][f]; const [x, y] = xy(m.c); const at = cell(x + dx, y + dy);
        if (at >= 0) for (const v of Object.values(s.units).filter((u) => u.c === at && u.r === 'surface')) { log(s, `${d.name} deals ${n} damage to ${nm(v)}.`, p); damageUnit(s, v, n, false, { card: d }); }
        m.facing = (f + 1) % 4; log(s, `${d.name} turns a quarter clockwise.`, p); break; }
      case 'costMod': { const k = e.costMod!; const { whose, thisTurn, byBearer, here, ...rest } = k;
        const q = whose === 'you' ? p : whose === 'opponent' ? other(p) : (c?.target && s.units[c.target] ? s.units[c.target].owner : other(p));
        const bearer = src && 'perm' in src ? s.perms.find((m) => m.id === src.perm)?.carrier : self;
        if (byBearer && !bearer) { log(s, `${d.name}: nobody is carrying it, so nothing changes.`, p); break; }
        const mod: CostMod = { ...rest, from: d.name, ...(thisTurn ? { turn: s.turn } : {}), ...(rest.theirTurn ? { after: s.turn } : {}), ...(byBearer ? { by: bearer } : {}), ...(here && loc ? { at: loc.c } : {}) };
        s.players[q].costMods = [...(s.players[q].costMods ?? []), mod];
        const what = mod.life ? 'costs life instead of mana' : mod.zero ? 'costs (0)' : `cost${mod.once ? 's' : ''} ${Math.abs(mod.n ?? 0)} ${(mod.n ?? 0) < 0 ? 'more' : 'less'}${mod.noThreshold ? ' and needs no threshold' : ''}`;
        log(s, `${d.name}: ${mod.once ? `${pname(q)}'s next ${mod.elem ?? (mod.sub?.[0] ?? (mod.anyEl ? 'elemental' : ''))} spell${mod.by ? ` cast by ${s.units[mod.by] ? nm(s.units[mod.by]) : 'its bearer'}` : ''}${mod.at !== undefined ? ' cast there' : ''}`.replace(/  +/g, ' ') : `${pname(q)}'s spells`} ${what}${mod.theirTurn ? ' on their next turn' : ' this turn'}.`, p);
        break; }
      case 'castAnySite': s.players[p].castAny = { turn: s.turn, maxPower: e.n ?? 0 }; log(s, `${d.name}: this turn ${pname(p)} can cast minions with ${e.n ?? 0} or less power to any site.`, p); break;
      case 'discountHere': if (loc) { s.players[p].discount = { turn: s.turn, c: loc.c, n: e.n ?? 1, ...(e.sub?.[0] ? { sub: e.sub[0] } : {}) }; log(s, `${d.name}: the next ${e.sub?.[0] ?? 'Evil'} cast here this turn costs ${e.n ?? 1} less and ignores threshold.`, p); } break;
      case 'takeSite': { const st = loc ? s.sites[loc.c] : null; if (st?.inst && st.owner !== p) { if (siteFixed(s, loc!.c)) { log(s, `${cardOf(s, st.inst).name} can't be modified.`, p); break; } st.owner = p; log(s, `${pname(p)} gains control of ${cardOf(s, st.inst).name} (${d.name}).`, p); } break; }
      case 'glory': for (const v of victims) { // "An ally fights each enemy near it, one at a time. It doesn't die until it's done."
        v.undying = true;
        for (const f of Object.values(s.units).filter((x) => x.owner !== v.owner && sameRegion(s, x, v) && nearby(v.c).includes(x.c))) { if (!s.units[v.id] || !s.units[f.id]) continue; log(s, `${nm(v)} fights ${nm(f)}.`, p); fight(s, v.id, [f.id], null); }
        delete v.undying; if (s.units[v.id] && v.damage >= defenseOf(s, v) && v.damage > 0) killUnit(s, v);
      } break;
      case 'becomeIfPicked': { const me = self ? s.units[self] : undefined; const sb = e.sub?.[0] ?? '';
        if (me && lastPicked.some((x) => x.subtypes.some((t) => t.toLowerCase() === sb.toLowerCase()))) { (me.mods ??= []).push({ atk: e.atk ?? 0, def: e.def ?? 0, kw: `Is ${sb}`, from: d.name }); log(s, `${nm(me)} becomes a ${sb} and gains +${e.atk ?? 0} power.`, p); }
        break; }
      case 'wardBoost': for (const id of wardChain(s, p, c?.chain)) breakWard(s, s.units[id], `${d.name}: +1 damage`); break;
      case 'slide': { // "Slide all units at land sites in this column one step left or right" (forced movement)
        if (!loc || !c?.dir || c.dir[1] !== 0 || Math.abs(c.dir[0]) !== 1) break; const [x] = xy(loc.c);
        for (const v of Object.values(s.units).filter((u) => xy(u.c)[0] === x && isLand(s, u.c))) {
          const to = cell(x + c.dir[0], xy(v.c)[1]); if (to < 0) continue;
          if (!s.sites[to] && v.avatar) continue; // an Avatar never enters the void
          v.c = to; if (!s.sites[to]) v.r = 'surface'; log(s, `${d.name} slides ${nm(v)} one step.`, p);
          if (!s.sites[to] && !has(s, v, 'Voidwalk')) { removeUnit(s, v, 'banish', 'slid into the void'); continue; } // rulebook p12
          react(s, 'enters', v);
        }
        break;
      }
      case 'dealOut': { // Golden Dawn
        const pl = s.players[p]; const back = sitesOf(s, p).filter((c0) => xy(c0)[1] === (p === 0 ? ROWS - 1 : 0));
        for (const c0 of back) {
          const top = pl.spellbook.shift(); if (!top) break; const cd = cardOf(s, top);
          if (cd.type === 'Minion') { const id = `u${s.nextId++}`; s.units[id] = { id, inst: top, owner: p, c: c0, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: cd.keywords.includes('Lance'), ...(cd.keywords.includes('Ward') ? { ward: true } : {}) };
            if (e.when === undefined && pl.deathsDoor) (s.units[id].mods ??= []).push({ atk: 0, def: 0, kw: 'Charge', turn: s.turn, from: d.name });
            log(s, `${d.name} deals out ${cd.name}: summoned${pl.deathsDoor ? ' with Charge' : ''}.`, p); fire(s, top, 'genesis', p, { c: c0, r: 'surface' }, { unit: id }); }
          else { pl.spellbook.push(top); log(s, `${d.name} deals out ${cd.name}: to the bottom.`, p); }
        }
        break;
      }
      case 'swallow': { const me = self ? s.units[self] : undefined; for (const v of victims) if (me && v.id !== me.id && !v.avatar) { v.belly = me.id; log(s, `${nm(me)} swallows ${nm(v)}.`, p); } break; }
      case 'surface': { const me = self ? s.units[self] : undefined; if (me && me.r === 'under') { me.r = 'surface'; loc = { c: me.c, r: 'surface' }; log(s, `${nm(me)} surfaces.`, p); } break; }
      case 'pull': {
        // Riptide: "Target water site pulls in an aboveground unit it's adjacent to"; Maelström: "pull in each minion in this body of water one step"
        if (e.dest === 'body' && loc) {
          const body = bodyOfKind(s, loc.c, 'water');
          for (const v of Object.values(s.units).filter((u) => !u.avatar && body.includes(u.c) && u.c !== loc!.c)) {
            const [vx, vy] = xy(v.c), [tx, ty] = xy(loc.c); const nx = vx + Math.sign(tx - vx), ny = vy + (nx !== vx ? 0 : Math.sign(ty - vy)); const to = cell(nx, ny);
            if (to >= 0 && s.sites[to] && !pinned(s, v, p)) { v.c = to; log(s, `${d.name} pulls ${nm(v)} one step.`, p); react(s, 'enters', v); }
          }
        } else if (c2?.cell !== undefined && c2.target && s.units[c2.target]) { const v = s.units[c2.target]; v.c = c2.cell; v.r = 'surface'; log(s, `${d.name} pulls ${nm(v)} in.`, p); react(s, 'enters', v); }
        break;
      }
      case 'monsterMorph': { // Monstermorphosis: Codex "Transform" (same object; the old card is banished)
        const v = subject ? s.units[subject] : undefined; if (!v || v.avatar || unmodifiable(unitCard(s, v))) break; const pl = s.players[p];
        if (c?.alt === 1) { const hh = Object.values(s.cards).find((x) => x.name === 'Horrible Hybrids'); if (!hh) { log(s, `${d.name}: Horrible Hybrids is not in the card pool.`, p); break; }
          const inst = `${p}col${s.nextId++}`; s.inst[inst] = hh.id; const was = nm(v); v.inst = inst; log(s, `${was} transforms into ${hh.name}; ${was} is banished (${d.name}).`, p); break; }
        const card = c?.card; if (!card || !pl.hand.includes(card)) break; const nd = cardOf(s, card); if (nd.type !== 'Minion' || !nd.subtypes.some((x) => /^monster$/i.test(x))) break;
        pl.hand.splice(pl.hand.indexOf(card), 1); const was = nm(v); v.inst = card; log(s, `${was} transforms into ${nd.name}; ${was} is banished (${d.name}).`, p); break; }
      case 'deathspeak': { const k = c?.cards?.[0]; const q = ([0, 1] as PlayerId[]).find((x) => !!k && s.players[x].cemetery.includes(k)); if (!k || q === undefined) break; const cd = cardOf(s, k); if (cd.type !== 'Minion') break; // Deathspeaker
        const pl = s.players[p]; const cost = pl.deathsDoor ? 0 : cd.cost; if (pl.mana < cost) break; pl.mana -= cost; s.players[q].cemetery.splice(s.players[q].cemetery.indexOf(k), 1);
        const av = s.units[pl.avatar]; const at: Loc = loc ?? { c: av.c, r: av.r }; const inst = `${p}cp${s.nextId++}`; s.inst[inst] = cd.id; const id = `u${s.nextId++}`;
        s.units[id] = { id, inst, owner: p, c: at.c, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: false };
        log(s, `${pname(p)} banishes ${cd.name} and casts a copy of it for (${cost}) (${d.name}).`, p);
        resolve(s, cd, effectsOn(cd, 'genesis').filter((x) => !needsChoice(cd.effects[x])), p, { c: at.c, r: 'surface' }, [], { unit: id });
        if (s.units[id]) { delete s.units[id]; log(s, `The copy of ${cd.name} is banished.`, p); } break; }
      case 'crave': { const me = self ? s.units[self] : undefined; if (!me || isDisabled(s, me)) break; // Crave Golem: any minion, either side, is food
        const rc = reach(s, me); const prey = Object.values(s.units).filter((v) => !v.avatar && v.id !== me.id && !v.carriedBy && rc.has(locKey({ c: v.c, r: v.r })));
        if (prey.length) { const v = prey[Math.floor(rand(s) * prey.length)]; const path = rc.get(locKey({ c: v.c, r: v.r }))!; if (path.length) { const end = path[path.length - 1]; me.c = end.c; me.r = end.r; } me.tapped = true;
          log(s, `${nm(me)} lunges at ${nm(v)}.`, p); fight(s, me.id, [v.id], null); break; }
        const mins = Object.values(s.units).filter((v) => !v.avatar && v.id !== me.id); if (!mins.length) break; const [mx, my] = xy(me.c); const d0 = (c0: number) => { const [x, y] = xy(c0); return Math.abs(x - mx) + Math.abs(y - my); };
        const goal = mins.sort((a2, b2) => d0(a2.c) - d0(b2.c))[0]; const [gx, gy] = xy(goal.c); const dd = (c0: number) => { const [x, y] = xy(c0); return Math.abs(x - gx) + Math.abs(y - gy); };
        const step = [...rc.entries()].filter(([, pth]) => pth.length === 1).map(([, pth]) => pth[0]).filter((l) => dd(l.c) < dd(me.c)).sort((a2, b2) => dd(a2.c) - dd(b2.c))[0];
        if (step) { me.c = step.c; me.r = step.r; log(s, `${nm(me)} lurches toward ${nm(goal)}.`, p); } break; }
      case 'rasputin': { const v = c?.target ? s.units[c.target] : undefined; const me = src && 'grave' in src ? src.grave : undefined; const pl = s.players[p]; // Grigori Rasputin
        if (!v || !me || !pl.cemetery.includes(me) || pl.mana < d.cost) break; pl.mana -= d.cost; const at = { c: v.c, r: v.r }; const pw = power(s, v); const vd = cardOf(s, v.inst).id; log(s, `${pname(p)} banishes ${nm(v)}.`, p); removeUnit(s, v, 'banish', d.name);
        pl.cemetery.splice(pl.cemetery.indexOf(me), 1); const id = `u${s.nextId++}`; s.units[id] = { id, inst: me, owner: p, c: at.c, r: at.r, tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: false, mods: [{ atk: pw, def: pw, adds: vd, from: d.name }] };
        log(s, `${d.name} rises from the cemetery, taking on their power and abilities.`, p); fire(s, me, 'genesis', p, at, { unit: id }); break; }
      case 'gargoyle': { const me = self ? s.units[self] : undefined; if (!me) break; me.mods = (me.mods ?? []).filter((m) => m.from !== 'gargoyle'); // Monastery Gargoyle: Monuments can't be carried (rulebook p8)
        const stone = c?.alt === 1; me.mods.push({ atk: 0, def: 0, kw: stone ? 'Monument' : 'Airborne', from: 'gargoyle' }); log(s, `${nm(me)} ${stone ? 'turns to stone: a Monument' : 'takes wing: Airborne'}.`, p); break; }
      case 'bust': { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; const k = c?.cards?.[0]; const q = ([0, 1] as PlayerId[]).find((x) => !!k && s.players[x].cemetery.includes(k)); // The Pallid Bust
        if (!m || !k || q === undefined || cardOf(s, k).type !== 'Minion') break; s.players[q].cemetery.splice(s.players[q].cemetery.indexOf(k), 1); m.held = s.inst[k]; log(s, `${d.name} banishes ${cardOf(s, k).name} and takes its likeness.`, p); break; }
      case 'mirror': { const at = c2?.cell; const me = loc ? s.sites[loc.c] : null; const st = at !== undefined ? s.sites[at] : null; if (!me?.inst || !st?.inst || at === loc!.c) break; // Mirror Realm
        const mine = me.inst; (s.mirror ??= {})[mine] ??= s.inst[mine]; s.inst = { ...s.inst, [mine]: s.inst[st.inst] }; const nd = cardOf(s, mine); log(s, `${d.name} enters the realm as a copy of ${nd.name}.`, p); // a fresh map: earlier states share the old one
        if (effectsOn(nd, 'genesis').length) fire(s, mine, 'genesis', p, { c: loc!.c, r: 'surface' }, { site: loc!.c }); break; }
      case 'evict': { const from = c?.cell; const dv = c?.dir; if (from === undefined || !dv) break; const path = snowPath(s, from, dv[0], dv[1]).slice(1); if (!path.length) { log(s, `${d.name}: the waters have nowhere to go.`, p); break; } // Wave of Eviction
        for (const k of path) (s.floods ??= []).push({ c: k, turn: s.turn }); const end = path[path.length - 1];
        const gone = Object.values(s.units).filter((u) => path.includes(u.c) && u.owner !== p && u.r === 'surface' && !u.carriedBy && u.c !== end && !forceProof(s, u, p));
        log(s, `${cardOf(s, s.sites[from]!.inst!).name} overflows, flooding ${path.length} site${path.length === 1 ? '' : 's'} this turn.`, p);
        for (const u of gone) { u.c = end; for (const m of s.perms) if (m.carrier === u.id) m.c = end; log(s, `${nm(u)} is carried away by the flood.`, p); react(s, 'enters', u); }
        break; }
      case 'archimago': { const pl = s.players[p]; const cs = [...new Set(c?.cards ?? [])].filter((k) => pl.cemetery.includes(k)); if (cs.length < (e.n ?? 3)) break; // Archimago: the copy is cast as usual this turn, paying its cost (a reading: no primary source)
        for (const k of cs) pl.cemetery.splice(pl.cemetery.indexOf(k), 1); const inst = `${p}cp${s.nextId++}`; s.inst[inst] = s.inst[cs[0]]; (pl.collection ??= []).push(inst);
        (s.offers ??= []).push({ inst, p, turn: s.turn, from: d.name }); log(s, `${pname(p)} banishes ${cs.map((k) => cardOf(s, k).name).join(', ')} and may cast a copy of ${cardOf(s, cs[0]).name} (${d.name}).`, p); break; }
      case 'pullApart': { const from = c?.cell; const dv = c?.dir; const L = from !== undefined && dv ? pullLine(s, from, dv as [number, number]) : null; if (!L) { log(s, `${d.name}: nothing pulled apart.`, p); break; } // Lavamancer
        const order = [...L.seg].reverse(); let to = L.gap; // the far end moves first, into the void
        for (const k of order) { s.sites[to] = s.sites[k]; for (const u of Object.values(s.units)) if (u.c === k) u.c = to; for (const m of s.perms) if (m.c === k && !m.carrier) m.c = to; to = k; }
        s.sites[from!] = { inst: null, owner: null }; log(s, `${d.name} pulls the realm apart; Rubble fills the rift.`, p);
        for (const v of Object.values(s.units).filter((u) => !u.avatar && nearby(from!).includes(u.c))) if (s.units[v.id]) { log(s, `The Rubble deals 1 damage to ${nm(v)}.`, p); damageUnit(s, v, 1, false, { card: d }); }
        break; }
      case 'archive': { const me = self; const rec = { units: Object.values(s.units).filter((u) => u.id !== me).map((u) => ({ ...u, mods: u.mods?.map((m) => ({ ...m })) })), perms: s.perms.map((m) => ({ ...m })), sites: {} as Record<number, Site> }; // Kairos the Archivist
        for (let c0 = 0; c0 < CELLS; c0++) { const st = s.sites[c0]; if (st?.inst) rec.sites[c0] = { ...st }; } s.archive = { ...(s.archive ?? {}), [`${p}:${d.id}`]: rec }; log(s, `${d.name} records the realm as it stands.`, p); break; }
      case 'unarchive': { const key = `${p}:${d.id}`; const rec = s.archive?.[key]; if (!rec) break; const { [key]: _gone, ...rest } = s.archive!; s.archive = rest; // Kairos: what left the realm since comes back from the cemeteries; what is still here goes back where it was (a reading: no primary source for cards that are now in hands, decks or banished)
        const fromGrave = (inst: string) => { const q = ([0, 1] as const).find((x) => s.players[x].cemetery.includes(inst)); if (q === undefined) return false; s.players[q].cemetery.splice(s.players[q].cemetery.indexOf(inst), 1); return true; };
        const ids: Record<string, string> = {}; let n = 0;
        for (const u0 of rec.units) { const cur = Object.values(s.units).find((x) => x.inst === u0.inst);
          if (cur) { ids[u0.id] = cur.id; if (cur.c !== u0.c || cur.r !== u0.r || cur.damage !== u0.damage) n++; cur.c = u0.c; cur.r = u0.r; cur.damage = u0.damage; cur.tapped = u0.tapped; cur.owner = u0.owner; delete cur.carriedBy; continue; }
          if (u0.avatar || !fromGrave(u0.inst)) continue; const id = `u${s.nextId++}`; ids[u0.id] = id; s.units[id] = { ...u0, id, mods: u0.mods?.map((m) => ({ ...m })) }; delete s.units[id].carriedBy; n++; }
        for (const m0 of rec.perms) { const carrier = m0.carrier ? ids[m0.carrier] : undefined; const cur = s.perms.find((m) => m.inst === m0.inst);
          const put = (m: Permanent) => { m.c = m0.c; if (carrier && s.units[carrier]) m.carrier = carrier; else delete m.carrier; };
          if (cur) { put(cur); continue; } if (!fromGrave(m0.inst)) continue; const m: Permanent = { ...m0, id: `m${s.nextId++}` }; put(m); s.perms.push(m); n++; }
        for (const [k, st] of Object.entries(rec.sites)) { const c0 = Number(k); if (s.sites[c0]?.inst || !fromGrave(st.inst!)) continue; s.sites[c0] = { ...st }; n++; }
        log(s, `${d.name}'s record is read back: ${n} card(s) return to how they were.`, p); break; }
      case 'corpseBlast': { const tl = c?.cell; if (tl === undefined || xy(tl)[0] >= COLS - 1 || xy(tl)[1] >= ROWS - 1) { log(s, `${d.name}: no area chosen.`, p); break; } // Corpse Explosion: corpses go to the area's sites in reading order
        const spots = [tl, tl + 1, tl + COLS, tl + COLS + 1].filter((c0) => !!s.sites[c0]?.inst); const dead = (c?.cards ?? []).filter((k, i, a) => a.indexOf(k) === i && ([0, 1] as const).some((q) => s.players[q].cemetery.includes(k)) && cardOf(s, k).type === 'Minion');
        spots.forEach((c0, i) => { const k = dead[i]; if (!k) return; const q = ([0, 1] as const).find((x) => s.players[x].cemetery.includes(k))!; const pw = cardOf(s, k).attack ?? 0;
          log(s, `${d.name} hurls ${cardOf(s, k).name}'s corpse (${pw}).`, p); for (const v of Object.values(s.units).filter((u) => u.c === c0 && u.r === 'surface')) damageUnit(s, v, pw, false, { card: d });
          const pl = s.players[q]; const ix = pl.cemetery.indexOf(k); if (ix >= 0) pl.cemetery.splice(ix, 1); }); break; }
      case 'quake': { const tl = c?.cell; if (tl === undefined || xy(tl)[0] >= COLS - 1 || xy(tl)[1] >= ROWS - 1) { log(s, `${d.name}: no area chosen.`, p); break; } // Earthquake
        const [x0, y0] = xy(tl); const ring = [cell(x0, y0), cell(x0 + 1, y0), cell(x0 + 1, y0 + 1), cell(x0, y0 + 1)];
        const dest = c?.cells?.length === 4 && new Set(c.cells).size === 4 && c.cells.every((k) => ring.includes(k)) && ring.every((k, i) => !siteFixed(s, k) || c.cells![i] === k) ? c.cells : ring;
        const sites0 = ring.map((k) => s.sites[k]); const us = ring.map((k) => Object.values(s.units).filter((u) => u.c === k)); const ms = ring.map((k) => s.perms.filter((m) => m.c === k && !m.carrier));
        ring.forEach((_k, i) => { s.sites[dest[i]] = sites0[i]; for (const u of us[i]) u.c = dest[i]; for (const m of ms[i]) m.c = dest[i]; });
        if (dest.some((k, i) => k !== ring[i])) log(s, `${d.name} rearranges the sites.`, p);
        for (const k of ring) { if (!s.sites[k]?.inst || isWater(s, k)) continue;
          for (const v of Object.values(s.units).filter((u) => u.c === k && !u.avatar && u.r === 'surface' && !u.carriedBy)) { v.r = 'under'; log(s, `${nm(v)} is burrowed (${d.name}).`, p); if (!canOperate(s, v, regionOf(s, v))) { log(s, `${nm(v)} can't survive underground and dies (rulebook p13).`, p); killUnit(s, v, true); } }
          for (const m of s.perms.filter((x) => x.kind === 'artifact' && x.c === k && !x.carrier && !x.under)) { m.under = true; m.deep = true; } }
        for (const k of ring) for (const u of Object.values(s.units).filter((x) => x.c === k)) if (s.units[u.id]) react(s, 'enters', u);
        break; }
      case 'undertake': { if (!loc) break; const at = loc.c; if (!s.sites[at]?.inst || isWater(s, at)) break; // Undertaker Engine: each chosen minion or artifact here changes between surface and underground
        for (const id of c?.units ?? []) { const v = s.units[id]; if (!v || v.avatar || v.c !== at || v.carriedBy || pinned(s, v, p)) continue; const down = v.r === 'surface'; v.r = down ? 'under' : 'surface'; log(s, `${nm(v)} is ${down ? 'burrowed' : 'unburrowed'} (${d.name}).`, p);
          if (down && !canOperate(s, v, regionOf(s, v))) { log(s, `${nm(v)} can't survive underground and dies (rulebook p13).`, p); killUnit(s, v, true); } else if (!down) react(s, 'unburrows', v); }
        for (const id of c?.perms ?? []) { const m = s.perms.find((x) => x.id === id); if (!m || m.kind !== 'artifact' || m.carrier || m.c !== at) continue; if (m.under) delete m.under; else { m.under = true; m.deep = true; } log(s, `${cardOf(s, m.inst).name} is ${m.under ? 'burrowed' : 'unburrowed'} (${d.name}).`, p); }
        break; }
      case 'bury': { // Buried / Sunken Treasure: the opponent chooses an allied site of the caster's; it lies beneath it
        if (e.on !== 'asked') { const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined; const ask = d.effects.findIndex((x) => x.op === 'bury' && x.on === 'asked'); if (!m || ask < 0) break;
          delete m.carrier; m.under = true; m.deep = true; (s.queue ??= []).push({ id: `q${s.nextId++}`, by: other(p), inst: m.inst, fx: [ask], loc: { c: m.c, r: 'under' }, subject: m.id }); break; }
        const m = subject ? s.perms.find((x) => x.id === subject) : undefined; if (!m) break; const okc = buryCells(s, other(p), e.buryOn ?? 'land');
        const to = c2?.cell !== undefined && okc.includes(c2.cell) ? c2.cell : okc[0]; if (to === undefined) break;
        m.c = to; m.under = true; m.deep = true; log(s, `${pname(p)} buries ${d.name} beneath ${cardOf(s, s.sites[to]!.inst!).name}.`, p); break; }
      case 'hide': { const me = self ? s.units[self] : undefined; const m = c?.perm ? s.perms.find((x) => x.id === c.perm) : undefined; // Frisky Red Squirrel
        if (!me || !m || m.kind !== 'artifact' || cardOf(s, m.inst).subtypes.includes('Monument')) break; const at = m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c; if (!nearby(me.c).includes(at) || !s.sites[me.c]?.inst) break;
        delete m.carrier; m.c = me.c; m.under = true; m.deep = true; log(s, `${nm(me)} hides ${cardOf(s, m.inst).name} beneath ${cardOf(s, s.sites[me.c]!.inst!).name}.`, p); break; }
      case 'sinkArtifact': { const k = c?.card; const pl = s.players[p]; if (!loc || !k || !pl.hand.includes(k) || cardOf(s, k).type !== 'Artifact') break; // Dozmary Pool
        pl.hand.splice(pl.hand.indexOf(k), 1); s.perms.push({ id: `p${s.nextId++}`, inst: k, owner: p, c: loc.c, kind: 'artifact', under: true, deep: true }); log(s, `${pname(p)} submerges ${cardOf(s, k).name} beneath ${d.name}.`, p); break; }
      case 'rockPull': { const rock = src && 'perm' in src ? s.perms.find((m) => m.id === src.perm) : undefined; if (!rock || rock.carrier) break; const [rx, ry] = xy(rock.c); // Red Rock of Ravannis
        const moved = new Set<string>();
        for (const m of s.perms.filter((x) => x.kind === 'artifact' && x.id !== rock.id)) { const b = m.carrier ? s.units[m.carrier] : undefined; const at = b ? b.c : m.c; if (at === rock.c) continue;
          const [x0, y0] = xy(at); const dx = Math.sign(rx - x0), dy = Math.sign(ry - y0); const to = Math.abs(rx - x0) >= Math.abs(ry - y0) ? cell(x0 + dx, y0) : cell(x0, y0 + dy); if (to < 0) continue;
          if (b) { if (to === rock.c || moved.has(b.id) || forceProof(s, b, p) || (!s.sites[to] && !has(s, b, 'Voidwalk'))) continue; moved.add(b.id); b.c = to; if (!s.sites[to]) b.r = 'surface'; for (const o of s.perms) if (o.carrier === b.id) o.c = to; log(s, `${d.name} pulls ${cardOf(s, m.inst).name} and ${nm(b)} one step closer.`, p); react(s, 'enters', b); }
          else { m.c = to; log(s, `${d.name} pulls ${cardOf(s, m.inst).name} one step closer.`, p); } }
        break; }
      case 'terraform': { if (!loc) break; const x0 = xy(loc.c)[0]; // Terraform: "this column" read as the caster's column; the old sites go to their owners' cemeteries (no primary source for either)
        const ys = Array.from({ length: ROWS }, (_, k) => (p === 0 ? ROWS - 1 - k : k));
        for (const y0 of ys) { const c0 = cell(x0, y0); const st = s.sites[c0]; if (!st?.inst || st.owner === null || siteFixed(s, c0)) continue; const q = st.owner; const top = s.players[q].atlas.shift(); if (!top) continue;
          const old = st.trap ?? st.inst; s.players[Number(old[0]) as PlayerId].cemetery.push(old); s.sites[c0] = { inst: top, owner: q }; log(s, `${cardOf(s, old).name} is replaced by ${cardOf(s, top).name} (${d.name}).`, p); }
        break; }
      case 'twister': { const v = victims[0]; if (!v || v.avatar || pinned(s, v, p)) break; // Chaos Twister: a digital table can't blow a card off a hand; it lands on a random site (no primary source for this stand-in)
        const where = s.sites.map((st, k) => (st?.inst ? k : -1)).filter((k) => k >= 0); if (!where.length) break; const to = where[Math.floor(rand(s) * where.length)];
        const pw = power(s, v); v.c = to; v.r = 'surface'; log(s, `${nm(v)} is blown away and lands on ${cardOf(s, s.sites[to]!.inst!).name}.`, p);
        for (const u of Object.values(s.units).filter((x) => x.c === to && x.r === 'surface')) if (s.units[u.id]) { log(s, `${nm(u)} takes ${pw} damage.`, p); damageUnit(s, u, pw, false, { card: d }); }
        if (s.units[v.id]) react(s, 'enters', v); break; }
      case 'ballLightning': { if (!loc) break; const dirs = c?.dirs ?? (c?.dir ? [c.dir] : []); let at: Loc = loc; let prev: [number, number] | undefined; // Ball Lightning
        for (let k = 0; k < (e.falloff ?? []).length && (s.phase as string) !== 'over'; k++) { const dv = dirs[k]; if (!dv || (prev && dv[0] === prev[0] && dv[1] === prev[1])) break;
          const hit = boltNext(s, p, at, dv[0], dv[1], k === 0); if (!hit) { log(s, `${d.name} flies off and fades.`, p); break; }
          const dmg = e.falloff![k]; at = { c: hit.c, r: hit.r }; prev = dv; log(s, `${d.name} strikes ${nm(hit)} for ${dmg}.`, p); damageUnit(s, hit, dmg, false, { card: d }); }
        break; }
      case 'snow': { // Snowball / When the Peaks Fell / Avalanche: rolls over sites, picking up surface units and carrying them to where it stops
        const roll = (from: number, dx: number, dy: number, skip: (u: Unit, k: number) => boolean): Unit[] => { const path = snowPath(s, from, dx, dy); const got: Unit[] = [];
          path.forEach((c0, k) => { for (const u of Object.values(s.units)) if (u.c === c0 && u.r === 'surface' && !u.carriedBy && !got.includes(u) && !skip(u, k) && !forceProof(s, u, p)) got.push(u); });
          const end = path[path.length - 1]; for (const u of got) { if (u.c !== end) { u.c = end; } } if (got.length) log(s, `${d.name} rolls ${got.map((u) => nm(u)).join(', ')} to the end of its path.`, p); return got; };
        if (e.snow === 'ball') { if (!loc || !c?.dir) break; const got = roll(loc.c, c.dir[0], c.dir[1], (u, k) => u.id === self || (k === 0 && u.owner === p)); const n0 = got.length;
          for (const u of got) if (s.units[u.id]) { log(s, `${nm(u)} takes ${n0} damage in the snowball.`, p); damageUnit(s, u, n0, false, { card: d }); }
          for (const u of got) if (s.units[u.id]) react(s, 'enters', u); break; }
        const dy0 = p === 0 ? -1 : 1; const done = new Set<string>();
        const froms = e.snow === 'avalanche' ? (loc ? [loc.c] : []) : [...new Set(c?.cells ?? [])].filter((c0) => s.sites[c0]?.inst && s.sites[c0]!.owner === p);
        for (const f of froms) { const got = roll(f, 0, dy0, (u) => done.has(u.id)); for (const u of got) done.add(u.id);
          for (const u of got) { if (e.snow === 'peaks' && s.units[u.id]) { log(s, `${nm(u)} takes 3 damage.`, p); damageUnit(s, u, 3, false, { card: d }); } if (s.units[u.id]) { (u.mods ??= []).push({ atk: 0, def: 0, kw: 'Disabled', next: p, from: d.name }); } }
          for (const u of got) if (s.units[u.id]) react(s, 'enters', u); }
        break; }
      case 'regurg': { const me = self ? s.units[self] : undefined; if (!me || !loc) break; // Regurgitator
        if (me.gut === undefined) { const k = c?.cards?.[0]; const q = ([0, 1] as PlayerId[]).find((x) => !!k && s.players[x].cemetery.includes(k)); if (!k || q === undefined || cardOf(s, k).type !== 'Minion') { log(s, `${nm(me)} finds nothing to eat.`, p); break; }
          s.players[q].cemetery.splice(s.players[q].cemetery.indexOf(k), 1); me.gut = cardOf(s, k).attack; log(s, `${nm(me)} eats ${cardOf(s, k).name}; it is banished (${d.name}).`, p); break; }
        const n0 = me.gut; delete me.gut; const dv = c?.dir; if (!dv) { log(s, `${nm(me)} empties its belly at nothing.`, p); break; }
        const hit = projectileHit(s, p, { c: me.c, r: me.r }, dv[0], dv[1], 9, me.id); if (!hit) { log(s, `${nm(me)}'s projectile hits nothing.`, p); break; }
        log(s, `${nm(me)} spits a corpse at ${nm(hit)} for ${n0}.`, p); damageUnit(s, hit, n0, false, { card: d, unit: me }); break; }
      case 'pith': { const me = self ? s.units[self] : undefined; const q = other(p); const hand = s.players[q].hand.filter((k) => cardOf(s, k).type !== 'Site'); if (!me || !hand.length) break; // Pith Imp
        const k = hand[randPick(s, hand.length, p, (j) => cardOf(s, hand[j]).cost)]; s.players[q].hand.splice(s.players[q].hand.indexOf(k), 1); (s.stolen ??= []).push({ by: me.id, inst: k, from: q });
        log(s, `${nm(me)} steals a spell from ${pname(q)}'s hand.`, p); break; }
      case 'chant': { // Dhol Chants: tap nearby allies, reveal that many spells, one may be cast for free (this turn); the rest go to the bottom
        const at = loc?.c; if (at === undefined) break; const pl = s.players[p]; let n0 = 0;
        for (const id of new Set(c?.units ?? [])) { const u = s.units[id]; if (!u || u.owner !== p || u.tapped || !nearby(at).includes(u.c)) continue; u.tapped = true; n0++; }
        const top = pl.spellbook.splice(0, n0); pl.spellbook.push(...top); const grp = `chant${s.nextId++}`;
        log(s, `${pname(p)} taps ${n0} ${n0 === 1 ? 'ally' : 'allies'} and reveals ${top.map((k) => cardOf(s, k).name).join(', ') || 'nothing'} (${d.name}); one may be cast for free.`, p);
        for (const k of top) (s.offers ??= []).push({ inst: k, p, turn: s.turn, free: true, group: grp, from: d.name });
        break; }
      case 'shapeshift': { // Shapeshift: Codex "Transform" (same object, the old card is banished); the rest of the five go to the bottom in a random order
        const v = c?.target ? s.units[c.target] : undefined; const book = s.players[p].spellbook; const top = book.slice(0, e.n ?? 5);
        const card = c?.card && top.includes(c.card) && cardOf(s, c.card).type === 'Minion' ? c.card : undefined;
        if (card && v && !v.avatar && v.owner === p && !unmodifiable(unitCard(s, v))) { book.splice(book.indexOf(card), 1); const was = nm(v); v.inst = card; log(s, `${was} transforms into ${cardOf(s, card).name}; ${was} is banished (${d.name}).`, p); }
        else log(s, `${pname(p)} looks at ${top.length} spells and keeps the old form (${d.name}).`, p);
        const rest = top.filter((k) => k !== card && book.includes(k)); for (const k of rest) book.splice(book.indexOf(k), 1); shuffle(s, rest); book.push(...rest);
        break; }
      case 'retrap': { // Trapper's Rest: a face-up Trap's ability is used again, for (1) less (reading of "reactivate": no primary source)
        const at = c2?.cell; const st = at !== undefined ? s.sites[at] : null; if (!st?.inst || st.trap) break; const td = cardOf(s, st.inst); const k = td.effects.findIndex((x) => x.on === 'trap'); if (k < 0) break;
        const cost = Math.max(0, (td.effects[k].cost ?? 0) - (e.n ?? 1)); if (s.players[p].mana < cost) { log(s, `${pname(p)} can't pay (${cost}) to reactivate ${td.name}.`, p); break; }
        s.players[p].mana -= cost; log(s, `${pname(p)} reactivates ${td.name} for (${cost}) (${d.name}).`, p); fire(s, st.inst, 'trap', p, { c: at!, r: 'surface' }, { site: at! });
        break; }
      case 'regenesis': { // "Reactivate the Genesis abilities of your nearby Deserts"
        if (!loc) break;
        if (e.who === 'atTarget') { const st = c2?.cell !== undefined ? s.sites[c2.cell] : null; if (st?.inst && st.owner !== null && effectsOn(cardOf(s, st.inst), 'genesis').length) { log(s, `${d.name} triggers ${cardOf(s, st.inst).name}'s Genesis.`, p); fire(s, st.inst, 'genesis', st.owner, { c: c2!.cell!, r: 'surface' }, { site: c2!.cell! }); } break; }
        for (const c0 of nearby(loc.c)) { const st = s.sites[c0]; if (c0 === loc.c || !st?.inst || st.owner !== p) continue; const sd = cardOf(s, st.inst);
          if (e.sub?.length && !e.sub.some((x) => sd.subtypes.some((y) => y.toLowerCase() === x.toLowerCase()))) continue;
          if (effectsOn(sd, 'genesis').length) { log(s, `${d.name} reactivates ${sd.name}'s Genesis.`, p); fire(s, st.inst, 'genesis', p, { c: c0, r: 'surface' }, { site: c0 }); } }
        break;
      }
      case 'ongoing': {
        if (e.who === 'atTarget') { if (c2?.cell === undefined) break; loc = { c: c2.cell, r: 'surface', site: true }; }
        if (!loc || !e.fx?.length) break;
        (s.ongoing ??= []).push({ id: `o${s.nextId++}`, p, from: d.name, loc: { ...loc, ...(src && 'site' in src ? { site: true } : {}) }, fx: e.fx, next: p, ...(e.thisTurn ? { turn: s.turn } : {}) });
        log(s, `${d.name}: ${e.text ?? 'an effect'} (${e.thisTurn ? 'this turn' : `until ${pname(p)}'s next turn`}).`, p);
        break;
      }
      case 'chain': {
        const k = chainBase(d, idx, i); if (k === undefined) break;
        const dmg = d.effects[k].n ?? 1; const hit = [ch[k]?.target];
        for (const id of c?.chain ?? []) {
          const t = s.units[id]; if (!t || hit.includes(id)) continue;
          if (s.players[p].mana < (e.pay ?? 0)) { log(s, `${pname(p)} cannot pay ${e.pay} more mana for ${d.name}.`, p); break; }
          s.players[p].mana -= e.pay ?? 0; hit.push(id);
          if (t.owner !== p && warded(s, t)) { breakWard(s, t, `${d.name} targeted it`); continue; }
          log(s, `${pname(p)} pays ${e.pay} mana: ${d.name} also deals ${dmg} damage to ${nm(t)}.`, p); damageUnit(s, t, dmg, false, { card: d });
        }
        break;
      }
      case 'moveSite': {
        const from = loc?.c; if (from === undefined || c?.cell === undefined || !siteMoveCells(s, from).includes(c.cell)) break;
        moveSite(s, from, c.cell); log(s, `${d.name} flies to ${'ABCDE'[xy(c.cell)[0]]}${4 - xy(c.cell)[1]}, with everything on it.`, p);
        break;
      }
      case 'moveAura': {
        const m = src && 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined;
        if (m && m.kind === 'aura' && c?.cell !== undefined && auraSteps(m.c).includes(c.cell)) { m.c = c.cell; log(s, `${pname(p)} moves ${d.name} one step.`, p); }
        break;
      }
      case 'teleport': {
        // Codex "Forced Movement" / "Teleport": the unit is put at the destination; a step needs it to be able to step
        const mover = e.dest === 'to' ? (self ? s.units[self] : undefined) : undefined;
        const list = e.dest === 'to' ? (mover ? [mover] : []) : victims;
        for (const v of list) {
          if (!s.units[v.id]) continue;
          let to: number | undefined;
          if (e.dest === 'here') to = loc?.c;
          else if (e.dest === 'caster') to = s.units[s.players[p].avatar]?.c;
          else if (e.dest === 'to') { const t = c2?.target ? s.units[c2.target] : undefined; to = t?.c; }
          else if (e.dest === 'random') { const opts = [...Array(CELLS).keys()].filter((x) => x !== v.c); to = opts[Math.floor(rand(s) * opts.length)]; }
          else if (e.dest === 'toward' || e.dest === 'away' || e.dest === 'adjacentVoid') { const opts = teleportCells(s, e, v, loc); to = c2?.cell !== undefined && opts.includes(c2.cell) ? c2.cell : opts[0]; } // no square chosen: the first that fits
          else to = c2?.cell;
          if (to === undefined || to === v.c) continue;
          if (e.move !== 'step' && forceProof(s, v, p)) { log(s, `${nm(v)} can't be moved by force.`, p); continue; }
          if (e.move === 'step' && !teleportCells(s, { ...e, dest: e.dest === 'toward' || e.dest === 'away' ? e.dest : 'adjacent' }, v, loc).includes(to) && e.dest !== 'here') { log(s, `${nm(v)} cannot take that step.`, p); continue; }
          v.c = to; v.r = 'surface';
          if (v.id === self) loc = { c: to, r: 'surface' }; // what follows on the line happens where it arrived
          log(s, `${nm(v)} ${e.move === 'step' ? 'takes a step' : e.move === 'drag' ? 'is dragged' : 'teleports'} (${d.name}).`, p);
          if (!s.sites[v.c] && !v.avatar && !has(s, v, 'Voidwalk')) removeUnit(s, v, 'banish', 'the void');
          else if (!s.sites[v.c] && v.avatar) { /* Codex "Mandatory Actions": an Avatar in the void must play a site under it */ }
          react(s, 'enters', v);
        }
        break;
      }
      case 'avenge': { // rule cluster killer-last-turn: "If an ally died last turn, … the killer"
        const me = self ? s.units[self] : undefined; if (!me) break;
        const ks = killersOf(s, p).filter((k) => k.r === 'surface' && (e.avenge !== 'drag' || (orthAdjacent(me.c).includes(k.c) && !!s.sites[k.c]?.inst)));
        const k = (c?.target ? ks.find((x) => x.id === c.target) : undefined) ?? ks[0];
        if (!k) { log(s, `${d.name}: no killer of an ally from last turn is in reach.`, p); break; }
        if (e.avenge === 'drag') { if (forceProof(s, k, p)) { log(s, `${nm(k)} can't be moved by force.`, p); break; } k.c = me.c; k.r = me.r; log(s, `${d.name} drags ${nm(k)} here.`, p); react(s, 'enters', k); break; }
        me.c = k.c; me.r = 'surface'; loc = { c: k.c, r: 'surface' }; log(s, `${d.name} teleports to ${nm(k)}.`, p); react(s, 'enters', me);
        if (s.units[me.id] && s.units[k.id]) { const n0 = power(s, me); log(s, `${d.name} strikes ${nm(k)} for ${n0}.`, p); damageUnit(s, k, n0, has(s, me, 'Lethal') && !k.avatar, { unit: me }); }
        break; }
      case 'swapLife': { const o = (1 - p) as PlayerId; const A = s.players[p], B = s.players[o];
        if (A.deathsDoor || B.deathsDoor) { log(s, `${d.name}: a player is at death's door; resolve the exchange by hand.`, p); break; }
        [A.life, B.life] = [B.life, A.life]; log(s, `${pname(p)} and ${pname(o)} exchange life totals (${d.name}): ${A.life} and ${B.life}.`, p); break; }
      case 'moveWard': { if (!loc) break; const near = nearby(loc.c); // rule cluster move-ward
        const fromU = c?.target ? s.units[c.target] : undefined; const fromS = c?.cell !== undefined ? s.sites[c.cell] : undefined;
        const toU = c?.onto?.unit ? s.units[c.onto.unit] : undefined; const toS = c?.onto?.site !== undefined ? s.sites[c.onto.site] : undefined;
        const fromOk = fromU ? fromU.ward && near.includes(fromU.c) : !!(fromS?.ward && near.includes(c!.cell!));
        const toOk = toU ? !toU.avatar && !toU.ward && near.includes(toU.c) && toU !== fromU : !!(toS?.inst && !toS.ward && near.includes(c!.onto!.site!) && toS !== fromS);
        if (!fromOk || !toOk) { log(s, `${d.name}: no Ward is moved.`, p); break; }
        if (fromU) fromU.ward = false; else fromS!.ward = false;
        if (toU) toU.ward = true; else toS!.ward = true;
        log(s, `${d.name} moves a Ward onto ${toU ? nm(toU) : 'a site'}.`, p); break; }
      case 'stepStrike': { const me = victims[0]; if (!me || !s.units[me.id]) break; // rule cluster step-strike
        const path = stepPath(s, me, c?.cells ?? [], e.steps ?? 2); const seen = [{ c: me.c, r: me.r }];
        for (const to of path) { me.c = to.c; me.r = to.r; if (!seen.some((l) => l.c === to.c && l.r === to.r)) seen.push(to); log(s, `${nm(me)} takes a step (${d.name}).`, p); react(s, 'enters', me); if (!s.units[me.id]) break; }
        for (const at of seen) for (const v of Object.values(s.units).filter((u) => u.owner !== me.owner && u.c === at.c && u.r === at.r)) {
          if (!s.units[me.id]) break; if (!s.units[v.id]) continue; const dmg = power(s, me); log(s, `${nm(me)} strikes ${nm(v)} for ${dmg} (${d.name}).`, p); me.stealthLost = true, me.acted = s.turn; damageUnit(s, v, dmg, has(s, me, 'Lethal') && !v.avatar, { unit: me }); }
        break; }
      case 'herd': { const at = c2?.cell; if (at === undefined) break; // rule cluster herd
        const group = (c2?.units ?? []).map((id) => s.units[id]).filter((u): u is Unit => !!u && u.owner !== p && u.c === at && victims.some((v) => v.id === u.id));
        const to = c2?.to; if (to === undefined || !group.length || !orthAdjacent(at).includes(to)) { log(s, `${d.name}: nobody is led astray.`, p); break; }
        for (const u of group) { const dest: Loc = { c: to, r: 'surface' }; if (forceProof(s, u, p) || !stepOk(s, u, { c: u.c, r: u.r }, dest)) { log(s, `${nm(u)} doesn't take the step.`, p); continue; } u.c = to; u.r = 'surface'; log(s, `${nm(u)} takes a step (${d.name}).`, p); }
        for (const u of group) if (s.units[u.id] && u.c === to) { if (!s.sites[to] && !has(s, u, 'Voidwalk')) removeUnit(s, u, 'banish', 'the void'); else react(s, 'enters', u); }
        break; }
      case 'burnBook': { // rule cluster burn-book
        const m = c2?.perm ? s.perms.find((x) => x.id === c2.perm && isDocument(s, x.inst)) : undefined; const g = c2?.cards?.[0];
        if (m) { s.perms.splice(s.perms.indexOf(m), 1); log(s, `${d.name} banishes ${cardOf(s, m.inst).name}.`, p); break; }
        const o = g ? ([0, 1] as PlayerId[]).find((q) => s.players[q].cemetery.includes(g)) : undefined;
        if (g && o !== undefined && cardOf(s, g).type === 'Magic') { s.players[o].cemetery = s.players[o].cemetery.filter((x) => x !== g); log(s, `${d.name} banishes ${cardOf(s, g).name} from ${pname(o)}'s cemetery.`, p); break; }
        log(s, `${d.name}: nothing is banished.`, p); break; }
      case 'camlann': { // rule cluster keep-one: "Each player chooses one of their minions. Kill the rest."
        const mine = (q: PlayerId) => Object.values(s.units).filter((u) => !u.avatar && u.owner === q);
        const pick = (q: PlayerId) => { const k = c2?.target ? s.units[c2.target] : undefined; return k && !k.avatar && k.owner === q ? k.id : mine(q).sort((x, y) => power(s, y) - power(s, x))[0]?.id ?? ''; };
        if (e.on !== 'asked') { const keep = pick(p); const ask = d.effects.findIndex((x) => x.op === 'camlann' && x.on === 'asked'); const inst = Object.keys(s.inst).find((k) => s.inst[k] === d.id);
          log(s, `${pname(p)} keeps ${keep ? nm(s.units[keep]) : 'no minion'} (${d.name}).`, p);
          if (ask >= 0 && inst && mine(other(p)).length) { (s.queue ??= []).push({ id: `q${s.nextId++}`, by: other(p), inst, fx: [ask], loc: loc ?? { c: 0, r: 'surface' }, subject: keep }); break; }
          for (const u of Object.values(s.units)) if (!u.avatar && s.units[u.id] && u.id !== keep) { log(s, `${d.name} kills ${nm(u)}.`, p); killUnit(s, u); }
          break; }
        const keep2 = pick(p); log(s, `${pname(p)} keeps ${keep2 ? nm(s.units[keep2]) : 'no minion'} (${d.name}).`, p);
        for (const u of Object.values(s.units)) if (!u.avatar && s.units[u.id] && u.id !== keep2 && u.id !== subject) { log(s, `${d.name} kills ${nm(u)}.`, p); killUnit(s, u); }
        break; }
      case 'suffer': { // rule cluster suffer-same: "Sacrifice up to one minion, artifact, and aura. Your opponent must sacrifice the same."
        const u = c2?.target ? s.units[c2.target] : undefined; const kindOf = (m: Permanent) => m.kind;
        const ps = (c2?.perms ?? []).map((id) => s.perms.find((m) => m.id === id)).filter((m): m is Permanent => !!m && m.owner === p);
        const arts = ps.filter((m) => kindOf(m) === 'artifact').slice(0, 1), auras = ps.filter((m) => kindOf(m) === 'aura').slice(0, 1);
        const kinds = e.on === 'asked' ? (subject ?? '').split(',').filter(Boolean) : ['minion', 'artifact', 'aura'];
        const done: string[] = [];
        if (kinds.includes('minion') && u && !u.avatar && u.owner === p) { log(s, `${pname(p)} sacrifices ${nm(u)} (${d.name}).`, p); killUnit(s, u, true); done.push('minion'); }
        for (const m of [...(kinds.includes('artifact') ? arts : []), ...(kinds.includes('aura') ? auras : [])]) { dropPerm(m, 'sacrifices'); done.push(m.kind); }
        if (e.on === 'asked') { // "must": a kind left unchosen is the first one they have
          for (const k of kinds.filter((k0) => !done.includes(k0))) {
            if (k === 'minion') { const w = Object.values(s.units).filter((x) => !x.avatar && x.owner === p).sort((x, y) => power(s, x) - power(s, y))[0]; if (w) { log(s, `${pname(p)} sacrifices ${nm(w)} (${d.name}).`, p); killUnit(s, w, true); } }
            else { const m = s.perms.find((x) => x.owner === p && x.kind === k); if (m) dropPerm(m, 'sacrifices'); } }
          break; }
        const ask = d.effects.findIndex((x) => x.op === 'suffer' && x.on === 'asked'); const inst = Object.keys(s.inst).find((k) => s.inst[k] === d.id);
        if (done.length && ask >= 0 && inst) (s.queue ??= []).push({ id: `q${s.nextId++}`, by: other(p), inst, fx: [ask], loc: loc ?? { c: 0, r: 'surface' }, subject: done.join(',') });
        break; }
      case 'stepEach': { // rule cluster step-each: "One at a time, each ally takes up to two steps."
        for (const [id, cells] of Object.entries(c2?.paths ?? {})) { const u = s.units[id]; if (!u || u.owner !== p) continue;
          for (const to of stepPath(s, u, cells, e.steps ?? 2)) { if (!s.units[id]) break; u.c = to.c; u.r = to.r; log(s, `${nm(u)} takes a step (${d.name}).`, p); react(s, 'enters', u); } }
        break; }
      case 'quest': { // Sir Perceval: "An opponent chooses a site. When this enters that site, draw a card, then reactivate his Genesis ability."
        if (e.on !== 'asked') { const me = self ? s.units[self] : undefined; const ask = d.effects.findIndex((x) => x.op === 'quest' && x.on === 'asked'); if (!me || ask < 0) break;
          (s.queue ??= []).push({ id: `q${s.nextId++}`, by: other(p), inst: me.inst, fx: [ask], loc: { c: me.c, r: me.r }, subject: me.id }); break; }
        const me = subject ? s.units[subject] : undefined; const at = c2?.cell; if (!me) break;
        if (at === undefined || !s.sites[at]?.inst) { const any = s.sites.findIndex((x) => !!x?.inst); if (any < 0) break; me.quest = any; } else me.quest = at;
        log(s, `${pname(p)} sets ${nm(me)} a quest: ${cardOf(s, s.sites[me.quest]!.inst!).name}.`, p); break; }
      case 'roadSite': { if (!loc) break; // rule cluster road-site
        if (e.on !== 'asked') { const ask = d.effects.findIndex((x) => x.op === 'roadSite' && x.on === 'asked'); const inst = src && 'site' in src ? s.sites[src.site]?.inst : undefined; if (ask < 0 || !inst) break;
          for (const q of [other(p), p]) (s.queue ??= []).push({ id: `q${s.nextId++}`, by: q, inst, fx: [ask], loc });
          break; }
        const card = c2?.card; const at = c2?.cell; const pl = s.players[p];
        if (!card || at === undefined || !pl.hand.includes(card) || cardOf(s, card).type !== 'Site' || !roadCells(s, loc.c).includes(at)) { log(s, `${pname(p)} plays no site (${d.name}).`, p); break; }
        log(s, `${d.name}: ${pname(p)} plays a site beside it.`, p); placeHandSite(s, p, card, at); break; }
      case 'ask': { const fx = d.effects.map((x, k) => [x, k] as const).filter(([x]) => x.on === 'asked' && x.line === e.line).map(([, k]) => k); const inst = Object.keys(s.inst).find((k) => s.inst[k] === d.id);
        if (fx.length && inst) { (s.queue ??= []).push({ id: `q${s.nextId++}`, by: other(p), inst, fx, loc: loc ?? { c: 0, r: 'surface' } });
          const rest = idx.slice(idx.indexOf(i) + 1); // what follows happens after the answer
          if (rest.length) { s.queue.push({ id: `q${s.nextId++}`, by: p, inst, fx: rest, loc: loc ?? { c: 0, r: 'surface' }, ...(src ? { src } : {}) }); asked = true; } }
        break; }
      case 'swapEnds': { const q = other(p); const b = s.players[q].spellbook; if (b.length < 2) break;
        [b[0], b[b.length - 1]] = [b[b.length - 1], b[0]]; log(s, `${pname(p)} exchanges the top and bottom spells of ${pname(q)}'s spellbook (${d.name}).`, p); break; }
      case 'flank': { const at = c2?.cell; const to = c2?.to; if (at === undefined || to === undefined || !knightCells(at).includes(to)) { if (c2?.units?.length) log(s, `${d.name}: that is not a knight's move.`, p); break; } // rule cluster flank
        for (const id of c2?.units ?? []) { const u = s.units[id]; if (!u || u.owner !== p || u.c !== at) continue; u.c = to; u.r = 'surface'; log(s, `${nm(u)} teleports a knight's move away (${d.name}).`, p);
          if (!s.sites[to] && !u.avatar && !has(s, u, 'Voidwalk')) removeUnit(s, u, 'banish', 'the void'); else react(s, 'enters', u); }
        break; }
      case 'grapple': { const me = prevU ? s.units[prevU] : undefined; const them = lastHit ? s.units[lastHit] : undefined; if (!me || !them || !hitAt) break; // rule cluster grapple
        if (me.c !== hitAt.c || me.r !== hitAt.r) { me.c = hitAt.c; me.r = hitAt.r; log(s, `${nm(me)} is dragged to ${nm(them)} (${d.name}).`, p); react(s, 'enters', me); }
        if (e.strikeHit && c2?.skip !== true && s.units[me.id] && s.units[them.id] && them.c === me.c) { const dmg = power(s, me); log(s, `${nm(me)} strikes ${nm(them)} for ${dmg} (${d.name}).`, p); damageUnit(s, them, dmg, has(s, me, 'Lethal') && !them.avatar, { unit: me }); }
        break; }
      case 'toll': { // rule cluster toll: "strike it unless they discard a card"
        if (e.on !== 'asked') { const v = (subject ? s.units[subject] : undefined) ?? victims[0]; const inst = Object.keys(s.inst).find((k) => s.inst[k] === d.id); const ask = d.effects.findIndex((x) => x.op === 'toll' && x.on === 'asked'); if (!v || !s.units[v.id] || !inst || ask < 0) break;
          (s.queue ??= []).push({ id: `q${s.nextId++}`, by: v.owner, inst, fx: [ask], loc: loc ?? { c: v.c, r: v.r }, subject: v.id, ...(src ? { src } : {}) }); break; }
        const v = subject ? s.units[subject] : undefined; if (!v) break; const h = s.players[p].hand;
        if (c2?.card && h.includes(c2.card)) { h.splice(h.indexOf(c2.card), 1); s.players[p].cemetery.push(c2.card); log(s, `${pname(p)} discards ${cardOf(s, c2.card).name} to cross ${d.name}.`, p); break; }
        const n0 = d.attack; log(s, `${d.name} strikes ${nm(v)} for ${n0}.`, p); damageUnit(s, v, n0, false, { card: d, strike: true }); break; }
      case 'siteRite': { const v = victims[0]; const st = v ? s.sites[v.c] : undefined; if (!v || !st?.inst || v.r !== 'surface') { log(s, `${d.name}: no site there.`, p); break; } // rule cluster site-rite
        if (e.rite === 'ward') { st.ward = true; log(s, `${nm(v)} wards its site (${d.name}).`, p); }
        else if (st.owner !== null) { const n0 = power(s, v); if (st.ward) { st.ward = false; log(s, `The site's Ward breaks and prevents the strike.`, p); } else { log(s, `${nm(v)} strikes its site for ${n0} (${d.name}).`, p); hitSite(s, v.c, st.owner, n0, false, v); } }
        break; }
      case 'siteInto': { const at = prevAt?.c; const st = at !== undefined ? s.sites[at] : undefined; const nd = Object.values(s.cards).find((x) => x.name.toLowerCase() === (e.intoName ?? '').toLowerCase());
        if (!st?.inst || !nd) { if (!nd) log(s, `${d.name}: ${e.intoName} is not in the card pool.`, p); break; }
        const old = st.inst; const inst = `${p}col${s.nextId++}`; s.inst[inst] = nd.id; st.inst = inst; delete st.trap;
        log(s, `${cardOf(s, old).name} transforms into ${nd.name}; ${cardOf(s, old).name} is banished (${d.name}).`, p); break; }
      case 'siteSwap': { const c0 = src && 'site' in src ? src.site : self && s.units[self] ? s.units[self].c : loc?.c; if (c0 === undefined || !s.sites[c0]?.inst) break; // rule cluster site-swap
        const to = c?.cell; if (to === undefined || !siteSwapCells(s, e, c0, p).includes(to)) { log(s, `${d.name}: no site changes places.`, p); break; }
        const nm0 = cardOf(s, s.sites[c0]!.inst!).name, nm1 = cardOf(s, s.sites[to]!.inst!).name; if (e.swapWhere === 'backRowEmpty') (s.used ??= {})[`hut:${s.sites[c0]!.inst}`] = s.turn; swapSites(s, c0, to); log(s, `${nm0} and ${nm1} change places, carrying everything with them.`, p); break; }
      case 'siteRise': { const c0 = src && 'site' in src ? src.site : undefined; const st = c0 !== undefined ? s.sites[c0] : undefined; if (c0 === undefined || !st?.inst || st.owner === null) break; // rule cluster site-rise
        const inst = st.inst; const owner = st.owner; const flood = e.flood || d.effects.some((x) => x.keyword === 'Flooded rubble'); s.sites[c0] = { inst: null, owner: null, ...(flood ? { flooded: true } : {}) };
        const id = `u${s.nextId++}`; const kind = e.sub?.[0];
        s.units[id] = { id, inst, owner, c: c0, r: 'surface', tapped: false, damage: 0, enteredTurn: 0, avatar: false, stealthLost: false, lance: false, ...(kind ? { mods: [{ atk: 0, def: 0, kw: `Is ${kind}`, from: d.id }] } : {}) };
        log(s, `${d.name} rises as a ${kind ?? 'minion'}, leaving ${flood ? 'flooded ' : ''}Rubble underneath.`, p); break; }
      case 'choose': break;
      case 'control': for (const v of victims) {
        if (v.avatar || v.owner === p || (e.tappedOnly && !v.tapped)) continue;
        v.ctrl = { was: v.owner, ...(e.until === 'turn' ? { turn: s.turn } : {}), ...(e.byBearer && bearer ? { by: bearer } : e.bySelf && self ? { by: self } : {}) }; v.owner = p;
        log(s, `${pname(p)} gains control of ${nm(v)}${e.until === 'turn' ? ' this turn' : ''} (${d.name}).`, p);
      } break;
      case 'pick': { const was = new Set(Object.keys(s.units)); const zs = e.pick?.zones ?? []; resolvePick(s, d, e, p, loc, c2, src); if (zs.includes('oppHand') || zs.includes('oppSpellbook')) seen(s, other(p), zs.includes('oppSpellbook')); lastNew = Object.keys(s.units).filter((k) => !was.has(k)); break; }
      case 'unward': {
        for (const v of victims) if (v.ward) { v.ward = false; log(s, `${nm(v)}'s Ward breaks (${d.name}).`, p); }
        if (loc && (e.who === 'unitsNearby' || e.who === 'enemiesNearby' || e.who === 'alliesNearby')) for (const c0 of nearby(loc.c)) { const st = s.sites[c0]; if (st?.ward) { st.ward = false; log(s, `A site's Ward breaks (${d.name}).`, p); } }
        break;
      }
      case 'raise': {
        const dead = ([0, 1] as PlayerId[]).flatMap((q) => s.players[q].cemetery.map((inst) => ({ q, inst }))).filter((x) => cardOf(s, x.inst).type === 'Minion');
        if (!dead.length || c2?.cell === undefined) { log(s, `${d.name}: there is no dead minion.`, p); break; }
        const pick = dead[Math.floor(rand(s) * dead.length)]; const cem = s.players[pick.q].cemetery; cem.splice(cem.indexOf(pick.inst), 1);
        const id = `u${s.nextId++}`; const dc = cardOf(s, pick.inst);
        s.units[id] = { id, inst: pick.inst, owner: p, c: c2.cell, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: dc.keywords.includes('Lance'), ...(dc.keywords.includes('Ward') ? { ward: true } : {}) };
        log(s, `${d.name} summons ${dc.name} from the cemetery.`, p);
        break;
      }
      case 'noUntap': for (const v of victims) { v.noUntap = true; } if (victims.length) log(s, `${victims.map(nm).join(', ')} will not untap next time (${d.name}).`, p); break;
      case 'flood': if (e.allNearWater) { // "Flood all sites adjacent to a body of water this turn"
          const near = new Set<number>(); for (let x = 0; x < CELLS; x++) if (isWater(s, x)) for (const y of orthAdjacent(x)) if (s.sites[y]?.inst && !isWater(s, y) && !siteFixed(s, y)) near.add(y);
          for (const y of near) (s.floods ??= []).push({ c: y, turn: s.turn }); log(s, `${d.name} floods ${near.size} site${near.size === 1 ? '' : 's'} this turn.`, p); break; }
        if (c2?.cell !== undefined && s.sites[c2.cell]?.inst && siteFixed(s, c2.cell)) { log(s, `${cardOf(s, s.sites[c2.cell]!.inst!).name} can't be modified.`, p); break; }
        if (c2?.cell !== undefined && s.sites[c2.cell]?.inst && e.until === 'turn') { (s.floods ??= []).push({ c: c2.cell, turn: s.turn }); log(s, `${d.name} floods ${cardOf(s, s.sites[c2.cell]!.inst!).name} this turn.`, p); }
        else if (c2?.cell !== undefined && s.sites[c2.cell]?.inst) { s.players[p].flooded = c2.cell; log(s, `${d.name} floods ${cardOf(s, s.sites[c2.cell]!.inst!).name}: it is a water site until ${pname(p)} floods another.`, p); } break;
      case 'rubble': if (c2?.cell !== undefined && !s.sites[c2.cell]) { s.sites[c2.cell] = { inst: null, owner: null }; log(s, `${d.name} fills the void with Rubble.`, p); } break;
      case 'replaceRubble': {
        const st = c2?.cell !== undefined ? s.sites[c2.cell] : null; const top = s.players[p].atlas[0];
        if (!st || st.inst || !top) break;
        s.players[p].atlas.shift();
        if (e.played) { // the site is played: a Trap goes face down (Codex "Trap"), a Ward site is warded, and its Genesis happens
          const at = c2!.cell!;
          if (isTrap(cardOf(s, top))) { const face = `${p}trapface${s.nextId++}`; s.inst[face] = trapFace(s, cardOf(s, top)); s.sites[at] = { inst: face, owner: p, trap: top }; }
          else s.sites[at] = { inst: top, owner: p, ...(cardOf(s, top).keywords.includes('Ward') ? { ward: true } : {}) };
          const shown = s.sites[at]!.inst!;
          log(s, `${d.name}: ${pname(p)} plays ${s.sites[at]!.trap ? 'a site face down' : cardOf(s, top).name} onto the Rubble.`, p); sitePlayed(s, at, p);
          fire(s, shown, 'genesis', p, { c: at, r: 'surface' }, { site: at });
          break;
        }
        s.sites[c2!.cell!] = { inst: top, owner: p }; log(s, `${d.name} replaces the Rubble with ${cardOf(s, top).name}.`, p);
        break;
      }
      case 'destroySite': {
        const cc = e.who === 'siteHere' && loc ? { ...(c ?? {}), cell: loc.c } : e.atVictim ? (victims[0] ? { cell: victims[0].c } : undefined) : c; // "Sacrifice this site"
        if (e.atVictim && victims[0]) for (const m of [...s.perms]) if (m.kind === 'artifact' && (m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c) === victims[0].c) dropPerm(m, 'destroys');
        const st = cc?.cell !== undefined ? s.sites[cc.cell] : null;
        if (!st?.inst) break;
        if (siteFixed(s, cc!.cell!) && !e.isCost) { log(s, `${cardOf(s, st.inst).name} can't be destroyed.`, p); break; }
        if (!e.isCost && poolHasKw(s, "Opponent can't destroy nearby sites") && Object.values(s.units).some((x) => x.owner !== p && !isDisabled(s, x) && nearby(x.c).includes(cc!.cell!) && unitCard(s, x).effects.some((k) => k.keyword === "Opponent can't destroy nearby sites"))) { log(s, `${cardOf(s, st.inst).name} can't be destroyed by ${pname(p)} (Order of the Sacred Oak).`, p); break; }
        if (e.isCost) { s.players[st.owner ?? p].cemetery.push(st.inst); s.sites[cc!.cell!] = { inst: null, owner: null }; log(s, `${pname(p)} sacrifices ${cardOf(s, st.inst).name}; Rubble is left.`, p); break; } // Codex "Sacrifice"
        if (st.ward) { st.ward = false; log(s, `The site's Ward breaks instead (${d.name}).`, p); break; }
        s.players[Number(st.inst[0]) as PlayerId].cemetery.push(st.inst); if (st.below) s.players[Number(st.below[0]) as PlayerId].cemetery.push(st.below); log(s, `${d.name} destroys ${cardOf(s, st.inst).name}; it leaves Rubble.`, p);
        s.sites[cc!.cell!] = { inst: null, owner: null };
        break;
      }
      case 'mill': { const pl = s.players[p]; const deck = e.deck ?? 'spellbook'; const top = pl[deck].splice(0, n); pl.cemetery.push(...top); log(s, `${pname(p)} discards the top ${top.length} of the ${deck}: ${top.map((x) => cardOf(s, x).name).join(', ') || 'nothing'}.`, p); break; }
      case 'discard':
        if (!e.random && e.who === 'controller') { const h = s.players[p].hand; const fits = (x: string) => (e.deck === 'atlas' ? cardOf(s, x).type === 'Site' : e.deck === 'spellbook' ? cardOf(s, x).type !== 'Site' : true) && (!e.ofEl || cardOf(s, x).thresholds[e.ofEl] > 0); const pickI = c?.card && h.includes(c.card) && fits(c.card) ? c.card : h.find(fits); if (pickI) { discardedCost = cardOf(s, pickI).cost; h.splice(h.indexOf(pickI), 1); s.players[p].cemetery.push(pickI); log(s, `${pname(p)} discards ${cardOf(s, pickI).name} (${d.name}).`, p); } break; }
        for (const q of players.length ? players : victims.filter((v) => v.avatar).map((v) => v.owner)) for (let k = 0; k < n; k++) {
        const h = s.players[q].hand; if (!h.length) break;
        const [x] = h.splice(randPick(s, h.length, p, (j) => (q === p ? -1 : 1) * cardOf(s, h[j]).cost), 1); s.players[q].cemetery.push(x);
        log(s, `${pname(q)} discards ${cardOf(s, x).name} (${d.name}).`, p);
      } break;
      case 'tap': case 'untap': {
        const on = e.op === 'tap';
        if (e.who === 'self' && src && 'site' in src && s.sites[src.site]) s.sites[src.site]!.tapped = on;
        else if (e.who === 'self' && src && 'perm' in src) { const m = s.perms.find((x) => x.id === src.perm); if (m) m.tapped = on; }
        for (const v of victims) { v.tapped = on; log(s, `${d.name} ${on ? 'taps' : 'untaps'} ${nm(v)}.`, p); }
        break;
      }
      case 'buff': case 'grant':
        if (e.who === 'siteHere' && e.keyword === 'Ward') { const st = loc ? s.sites[loc.c] : null; if (st?.inst) { st.ward = true; log(s, `${d.name} wards the site.`, p); } break; }
        { const keep = victims.filter((v) => { const fx = unmodifiable(unitCard(s, v)); if (!fx || (fx === 'wards' && e.keyword === 'Ward')) return true; log(s, `${nm(v)} can't be modified (${d.name} has no effect on it).`, p); return false; }); victims.length = 0; victims.push(...keep); }
        if (e.keyword === 'Ward') { for (const v of victims) { if (isEvil(s, v)) { log(s, `${nm(v)} is Evil and can't be warded (${d.name}).`, p); continue; } v.ward = true; log(s, `${nm(v)} gains a Ward (${d.name}).`, p); } break; }
        if (e.keyword === 'Iced') { for (const v of victims) { v.ice = e.n ?? 3; log(s, `${nm(v)} is frozen for ${v.ice} of its controller's turns.`, p); } break; }
        if (e.keyword === 'Lance' && e.on !== 'static') { for (const v of victims) { v.lance = true; log(s, `${nm(v)} takes up a Lance (${d.name}).`, p); } break; }
        if (e.keyword === 'Branded') { for (const v of victims) { (v.mods ??= []).push({ atk: 0, def: 0, kw: `Branded by ${p}`, turn: s.turn, from: d.name }); log(s, `${d.name} brands ${nm(v)}: ${pname(p)}'s cards treat it as Evil this turn.`, p); } break; }
        if (e.keyword === 'Disabled') { const keep = victims.filter((v) => { const no2 = has(s, v, "Can't be disabled"); if (no2) log(s, `${nm(v)} can't be disabled.`, p); return !no2; }); victims.length = 0; victims.push(...keep); for (const v of victims) v.stealthLost = true, v.acted = s.turn; }
        if (e.keyword === 'Stealth') for (const v of victims) if (!v.avatar) v.stealthLost = false; // Codex "Stealth": gaining Stealth gives a mark // Codex "Stealth": a minion that becomes disabled loses its Stealth mark
        for (const v of victims) {
          if (e.keyword === 'Movement') { (v.mods ??= []).push({ atk: 0, def: 0, move: e.n ?? 1, ...(e.until === 'turn' ? { turn: s.turn } : e.until === 'next' ? { next: p } : {}), from: d.name }); log(s, `${nm(v)} gets Movement +${e.n ?? 1} (${d.name}).`, p); continue; }
          const zb = e.op === 'buff' && !!e.zeroPower; // "Set the base power of … to 0": its printed power is taken away for a while; other changes still count
          if (zb) { (v.mods ??= []).push({ atk: -unitCard(s, v).attack, def: v.avatar ? 0 : -unitCard(s, v).defense, ...(e.until === 'turn' ? { turn: s.turn } : e.until === 'next' ? { next: p } : {}), from: d.name }); log(s, `${nm(v)}'s base power is 0${e.until === 'next' ? ' until your next turn' : ' this turn'} (${d.name}).`, p); if (!v.avatar && v.damage > 0 && v.damage >= defenseOf(s, v)) killUnit(s, v); continue; }
          const mult = e.op === 'buff' && e.amount ? n : 1;
          (v.mods ??= []).push({ atk: e.op === 'buff' ? (e.atk ?? 0) * mult : 0, def: e.op === 'buff' ? (e.def ?? 0) * mult : 0, ...(e.keyword ? { kw: e.keyword } : {}), ...(e.until === 'turn' ? { turn: s.turn } : e.until === 'next' ? { next: p } : e.until === 'release' ? { release: true } : e.until === 'hurt' ? { hurt: true } : {}), from: d.name });
          if (e.keyword === 'Stealth') v.stealthLost = false;
          log(s, `${nm(v)} ${e.op === 'buff' ? `gets ${(e.atk ?? 0) >= 0 ? '+' : ''}${e.atk ?? 0} power` : `gains ${e.keyword}`}${e.until === 'turn' ? ' this turn' : e.until === 'next' ? ' until your next turn' : ''} (${d.name}).`, p);
          if (!v.avatar && v.damage >= defenseOf(s, v)) killUnit(s, v);
        }
        break;
      case 'manual': s.log.push({ turn: s.turn, p, text: `${d.name}: “${e.text ?? ''}” — not automated; resolve by hand.`, manual: true }); break;
    }
  }
}
/** Codex "Sacrifice": the card is destroyed and nothing prevents it. A sacrificed site leaves Rubble. */
function sacrifice(s: GameState, src: Source) {
  if ('unit' in src) { const u = s.units[src.unit]; if (u && !u.avatar) { log(s, `${unitCard(s, u).name} is sacrificed.`, u.owner); killUnit(s, u, true); } return; }
  if ('perm' in src) { const i = s.perms.findIndex((m) => m.id === src.perm); if (i >= 0) { const [m] = s.perms.splice(i, 1); s.players[Number(m.inst[0]) as PlayerId].cemetery.push(m.inst); log(s, `${cardOf(s, m.inst).name} is sacrificed.`, m.owner); } return; }
  if ('grave' in src || 'hand' in src) return;
  const st = s.sites[src.site]; if (!st?.inst) return;
  s.players[Number(st.inst[0]) as PlayerId].cemetery.push(st.inst); log(s, `${cardOf(s, st.inst).name} is sacrificed and leaves Rubble.`, st.owner);
  s.sites[src.site] = { inst: null, owner: null };
}
// ---------- choosing cards from a zone (search, look at, reveal, return, collection) ----------
export interface PickOption { key: string; inst?: string; cardId: string; zone: Zone; owner: PlayerId }
function matchesFilter(s: GameState, f: CardFilter | undefined, d: CardDef, self: CardDef, p: PlayerId, inst?: string): boolean {
  if (!f) return true;
  if (f.anyOf && !f.anyOf.some((g) => matchesFilter(s, g, d, self, p, inst))) return false;
  if (f.same && d.name !== self.name) return false;
  if (f.name && ![f.name, f.name.replace(/e?s$/i, ''), f.name.replace(/s$/i, '')].some((n) => n.toLowerCase() === d.name.toLowerCase())) return false; // "Summon two Hellhounds": the card is Hellhound
  if (f.nameHas && !new RegExp(`\\b${f.nameHas}s?\\b`, 'i').test(d.name)) return false;
  if (f.type && !f.type.includes(d.type)) return false;
  if (f.notType?.includes(d.type)) return false;
  if (f.minion && d.type !== 'Minion') return false;
  if (f.sub?.length && !f.sub.some((x) => d.subtypes.some((y) => y.toLowerCase() === x.toLowerCase()))) return false;
  if (f.maxCost !== undefined && d.cost > f.maxCost) return false;
  if (f.rarity?.length && !f.rarity.includes(d.rarity ?? '')) return false;
  if (f.rarityUpToSub) { const RK = ['Ordinary', 'Exceptional', 'Elite', 'Unique']; const sub = f.rarityUpToSub.toLowerCase(); // Demonic Contract
    const top = Math.max(-1, ...Object.values(s.units).filter((u) => u.owner === p && !u.avatar && unitCard(s, u).subtypes.some((x) => x.toLowerCase() === sub)).map((u) => RK.indexOf(unitCard(s, u).rarity ?? '')));
    if (d.type === 'Site' || d.type === 'Avatar' || RK.indexOf(d.rarity ?? '') > top) return false; }
  if (f.kw && !d.keywords.includes(f.kw)) return false;
  if (f.diedThisTurn && !(inst && s.players[p].died?.turn === s.turn && s.players[p].died!.insts.includes(inst))) return false;
  return true;
}
/** What a pick effect may choose from right now. Hidden cards are only offered to their controller. */
export function pickOptions(s: GameState, p: PlayerId, d: CardDef, e: Effect): PickOption[] {
  const pk = e.pick; if (!pk) return [];
  const out: PickOption[] = []; const seen = new Set<string>();
  const add = (inst: string, zone: Zone, owner: PlayerId) => { const cd = cardOf(s, inst); if (matchesFilter(s, pk.filter, cd, d, owner, inst)) out.push({ key: inst, inst, cardId: cd.id, zone, owner }); };
  for (const z of pk.zones) {
    const me = s.players[p], opp = s.players[other(p)];
    if (z === 'spellbook' || z === 'atlas') { const deck = me[z]; const hay = !pk.top && markedSites(s, 'Haystack', other(p)).length > 0; const slice = hay ? deck.slice(0, 3) : pk.top ? (pk.fromBottom ? deck.slice(-pk.top) : deck.slice(0, pk.top)) : deck; slice.forEach((i) => add(i, z, p)); }
    else if (z === 'oppSpellbook') (pk.top ? opp.spellbook.slice(0, pk.top) : opp.spellbook).forEach((i) => add(i, z, other(p)));
    else if (z === 'hand') me.hand.forEach((i) => add(i, z, p));
    else if (z === 'oppHand') opp.hand.forEach((i) => add(i, z, other(p)));
    else if (z === 'oppCollection') (opp.collection ?? []).forEach((i) => add(i, z, other(p)));
    else if (z === 'cemetery') me.cemetery.forEach((i) => add(i, z, p));
    else if (z === 'anyCemetery') { me.cemetery.forEach((i) => add(i, 'cemetery', p)); if (!markedSites(s, 'Guards its cemetery', other(p)).length) opp.cemetery.forEach((i) => add(i, 'cemetery', other(p))); }
    else if (z === 'collection') {
      (me.collection ?? []).forEach((i) => { add(i, z, p); seen.add(cardOf(s, i).name); });
      // Codex "Collection", casual play: a card named by the effect can always be taken from your collection
      if (pk.filter?.name && !seen.has(pk.filter.name)) { const nd = Object.values(s.cards).find((x) => x.name.toLowerCase() === pk.filter!.name!.toLowerCase()); if (nd) out.push({ key: 'card:' + nd.id, cardId: nd.id, zone: z, owner: p }); }
    }
  }
  return out;
}
function takeFromZone(s: GameState, o: PickOption, p: PlayerId): string {
  if (!o.inst) { const inst = `${p}col${s.nextId++}`; s.inst[inst] = o.cardId; return inst; } // a named card fetched for the collection
  const pl = s.players[o.owner];
  for (const z of ['spellbook', 'atlas', 'hand', 'cemetery'] as const) { const i = pl[z].indexOf(o.inst); if (i >= 0) { pl[z].splice(i, 1); return o.inst; } }
  const ci = pl.collection?.indexOf(o.inst) ?? -1; if (ci >= 0) pl.collection!.splice(ci, 1);
  return o.inst;
}
function resolvePick(s: GameState, d: CardDef, e: Effect, p: PlayerId, loc: Loc | null, c: Choice | undefined, src?: Source) {
  const pk = e.pick!; const opts = pickOptions(s, p, d, e);
  let chosenKeys = (c?.cards ?? []).filter((k) => opts.some((o) => o.key === k));
  if (pk.take === 'all') chosenKeys = opts.map((o) => o.key);
  else chosenKeys = chosenKeys.slice(0, pk.take);
  if (chosenKeys.length && pk.zones.some((z) => /cemetery|collection/i.test(z)) && markedSites(s, 'Bureau').length) { // Bureau of Occult Control
    if (s.players[p].mana < 2) { log(s, `${pname(p)} can't pay (2) to access the ${pk.zones.join(' / ')} (Bureau of Occult Control).`, p); lastPicked = []; return; }
    s.players[p].mana -= 2; log(s, `${pname(p)} pays (2) for access (Bureau of Occult Control).`, p); }
  lastPicked = chosenKeys.map((k) => s.cards[opts.find((o) => o.key === k)!.cardId]).filter(Boolean);
  const looked = pk.top ? (() => { const deck = s.players[p][pk.zones.includes('atlas') ? 'atlas' : 'spellbook']; return pk.fromBottom ? deck.slice(-pk.top) : deck.slice(0, pk.top); })() : [];
  const names = chosenKeys.map((k) => cardOf(s, opts.find((o) => o.key === k)!.inst ?? '') ?? s.cards[opts.find((o) => o.key === k)!.cardId]).map((x) => x?.name ?? '?');
  const where = pk.zones.join(' / ');
  if (!chosenKeys.length) log(s, `${pname(p)} ${pk.top ? `looks at ${pk.top} card(s)` : `searches ${where}`} for ${d.name} and takes nothing.`, p);
  let summonAt: Loc | null = loc;
  if ((pk.to === 'summon' || pk.to === 'cast') && pk.where === 'choose' && c?.cell !== undefined) summonAt = { c: c.cell, r: 'surface' };
  if ((pk.to === 'summon' || pk.to === 'cast') && pk.where === 'avatar') { const av = s.units[s.players[p].avatar]; summonAt = { c: av.c, r: av.r }; }
  const eachAdj = pk.where === 'adjacentEach' && loc ? orthAdjacent(loc.c).filter((x) => s.sites[x]) : null; // Rat King: one to each other adjacent site
  if (eachAdj) chosenKeys = chosenKeys.slice(0, eachAdj.length);
  for (const [ki, key] of chosenKeys.entries()) {
    const o = opts.find((x) => x.key === key)!;
    const cd = s.cards[o.cardId];
    if (eachAdj) summonAt = { c: eachAdj[ki], r: 'surface' };
    if (pk.to === 'cast') {
      const pl = s.players[p];
      if (pl.mana < cd.cost) { log(s, `${pname(p)} cannot pay ${cd.cost} mana to cast ${cd.name}.`, p); continue; }
      pl.mana -= cd.cost;
    }
    if (pk.to === 'offer') { // the card stays where it is; it may be cast from there this turn
      let inst0 = o.inst; if (!inst0) { inst0 = `${p}col${s.nextId++}`; s.inst[inst0] = o.cardId; (s.players[p].collection ??= []).push(inst0); }
      const bearer0 = src && 'perm' in src ? s.perms.find((m) => m.id === src.perm)?.carrier : undefined; const self0 = src && 'unit' in src ? src.unit : undefined; const f = pk.offer ?? {};
      (s.offers ??= []).push({ inst: inst0, p, turn: s.turn, from: d.name, ...(f.by === 'bearer' && bearer0 ? { by: bearer0 } : f.by === 'self' && self0 ? { by: self0 } : {}), ...(f.free ? { free: true } : {}), ...(f.noThreshold ? { noThreshold: true } : {}), ...(f.banish ? { banish: true } : {}), ...(f.undead ? { undead: true } : {}), ...(f.disabled ? { disabled: true } : {}), ...(f.here && loc ? { here: loc.c } : {}) });
      log(s, `${pname(p)} may cast ${cd.name} this turn (${d.name}).`, p); continue; }
    const inst = takeFromZone(s, o, p);
    switch (pk.to) {
      case 'hand': s.players[p].hand.push(inst); log(s, `${pname(p)} puts ${pk.reveal || o.zone === 'cemetery' ? cd.name : 'a card'} into their hand (${d.name}).`, p); break;
      case 'summon': case 'cast': {
        if (summonAt && cd.type === 'Artifact') { s.perms.push({ id: `p${s.nextId++}`, inst, owner: p, c: summonAt.c, kind: 'artifact' }); log(s, `${pname(p)} conjures ${cd.name} (${d.name}).`, p); break; }
        if (!summonAt || cd.type !== 'Minion') { s.players[Number(inst[0]) as PlayerId].cemetery.push(inst); break; }
        const id = `u${s.nextId++}`;
        s.units[id] = { id, inst, owner: p, c: summonAt.c, r: s.sites[summonAt.c] ? (pk.under && isWater(s, summonAt.c) ? 'under' : 'surface') : summonAt.r, tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: cd.keywords.includes('Lance'), ...(cd.keywords.includes('Ward') ? { ward: true } : {}) };
        log(s, `${pname(p)} ${pk.to === 'cast' ? 'casts' : 'summons'} ${cd.name} (${d.name}).`, p);
        resolve(s, cd, effectsOn(cd, 'genesis').filter((k) => !needsChoice(cd.effects[k])), p, summonAt, [], { unit: id });
        break;
      }
      case 'bottom': s.players[o.owner][o.zone === 'atlas' || (o.zone === 'cemetery' && cd.type === 'Site') ? 'atlas' : 'spellbook'].push(inst); log(s, `${pname(p)} puts a card on the bottom (${d.name}).`, p); break;
      case 'top': s.players[o.owner][o.zone === 'atlas' ? 'atlas' : 'spellbook'].unshift(inst); log(s, `${pname(p)} puts a card on top (${d.name}).`, p); break;
      case 'banish': log(s, `${cd.name} is banished (${d.name}).`, p); break;
      case 'discard': s.players[o.owner].cemetery.push(inst); log(s, `${cd.name} goes to the cemetery (${d.name}).`, p); break;
      case 'none': s.players[o.owner][o.zone === 'oppHand' ? 'hand' : o.zone === 'atlas' ? 'atlas' : 'spellbook'].push(inst); break;
    }
  }
  if (pk.top && pk.rest && pk.rest !== 'stay') {
    const deckName = pk.zones.includes('atlas') ? 'atlas' : 'spellbook'; const deck = s.players[p][deckName];
    const rest = looked.filter((i) => deck.includes(i));
    for (const i of rest) deck.splice(deck.indexOf(i), 1);
    if (pk.rest === 'bottom') deck.push(...rest);
    else if (pk.rest === 'top') deck.unshift(...rest);
    else if (pk.rest === 'shuffle') { deck.push(...rest); shuffle(s, deck); }
    else if (pk.rest === 'banish') { /* banished */ }
    else s.players[p].cemetery.push(...rest);
    if (rest.length) log(s, `The other ${rest.length} go${rest.length === 1 ? 'es' : ''} ${pk.rest === 'bottom' ? 'to the bottom' : pk.rest === 'top' ? 'back on top' : pk.rest === 'shuffle' ? 'back and the deck is shuffled' : pk.rest === 'banish' ? 'into banishment' : 'to the cemetery'}.`, p);
  }
  // the player's order for the looked-at cards that stayed in the deck (first = nearest the top)
  if (pk.top && c?.order?.length && !pk.shuffle && pk.rest !== 'shuffle') {
    const deck = s.players[p][pk.zones.includes('atlas') ? 'atlas' : 'spellbook'];
    const back = looked.filter((i) => deck.includes(i));
    const want = c.order.filter((i) => back.includes(i));
    if (back.length > 1 && want.length === back.length && new Set(want).size === want.length) {
      const pos = back.map((i) => deck.indexOf(i)).sort((x, y) => x - y);
      pos.forEach((ix, k) => { deck[ix] = want[k]; });
      log(s, `${pname(p)} puts ${back.length} cards back in an order of their choosing (${d.name}).`, p);
    }
  }
  if (pk.shuffle) { for (const z of pk.zones) if (z === 'spellbook' || z === 'atlas') shuffle(s, s.players[p][z]); log(s, `${pname(p)} shuffles.`, p); }
  void names; void src;
}
function removeUnit(s: GameState, u: Unit, to: 'banish' | 'hand', why: string) {
  (s.gone ??= {})[u.id] = u.owner; (s.goneAt ??= {})[u.id] = u.c;
  for (const m of s.perms) if (m.carrier === u.id) { m.c = u.c; delete m.carrier; }
  delete s.units[u.id];
  const owner = Number(u.inst[0]) as PlayerId;
  if (to === 'hand' && unitCard(s, u).category === 'Token') log(s, `${unitCard(s, u).name} is a token and is banished instead.`, null);
  else if (to === 'hand') { s.players[owner].hand.push(u.inst); log(s, `${unitCard(s, u).name} returns to ${pname(owner)}'s hand (${why}).`, null); }
  else log(s, `${unitCard(s, u).name} is banished (${why}).`, null);
}

/** Codex "Ongoing Effect" (its example is King of the Realm): "You control all Mortals" gives the King's controller
 *  every unit of that kind while the King is in the realm and not disabled; they go back when it leaves. */
function followControl(s: GameState) {
  const kings = Object.values(s.units).filter((k) => !isDisabled(s, k) && unitCard(s, k).effects.some((e) => e.on === 'static' && (e.keyword?.startsWith('Controls all ') || e.keyword === 'Controls the weak')));
  const arthur = poolHasKw(s, 'No borrowed cards') && Object.values(s.units).some((k) => !isDisabled(s, k) && unitCard(s, k).effects.some((e) => e.keyword === 'No borrowed cards'));
  if (arthur) { for (const u of Object.values(s.units)) { const own = Number(u.inst[0]) as PlayerId; if (!u.avatar && u.owner !== own) { u.owner = own; delete u.ctrl; log(s, `${unitCard(s, u).name} returns to its owner: players can't control cards owned by others.`, null); } } for (const m of s.perms) { const own = Number(m.inst[0]) as PlayerId; if (!m.carrier && m.owner !== own) m.owner = own; } return; }
  for (const u of Object.values(s.units)) {
    if (u.avatar) continue;
    const k = kings.find((x) => x.id !== u.id && unitCard(s, x).effects.some((e) => e.on === 'static' && ((e.keyword?.startsWith('Controls all ') && unitCard(s, u).subtypes.some((t) => t.toLowerCase() === e.keyword!.slice(13).toLowerCase())) || (e.keyword === 'Controls the weak' && power(s, u) <= (e.n ?? 1)))));
    if (k && u.owner !== k.owner) { u.ctrl = { was: u.ctrl?.was ?? u.owner, by: k.id }; u.owner = k.owner; log(s, `${unitCard(s, k).name}: ${pname(k.owner)} now controls ${unitCard(s, u).name}.`, k.owner); }
    else if (!k && u.ctrl?.by && s.units[u.ctrl.by] && !unitCard(s, s.units[u.ctrl.by]).effects.some((e) => e.keyword?.startsWith('Controls all ') || e.keyword === 'Controls the weak')) { /* held by a bearer that is still in the realm */ }
    else if (!k && u.ctrl?.by) { const was = u.ctrl.was; delete u.ctrl; if (u.owner !== was) { u.owner = was; log(s, `${unitCard(s, u).name} returns to ${pname(was)}'s control.`, null); } }
  }
}
/** Codex "Mana" (current; the Oct 2024 rulebook p17 said the opposite for a lost site): mana sources you gain or
 *  lose during your turn change your available mana at once. Available = sources you control now + mana you gained
 *  − mana you spent, so it can sit below zero after a source is lost (shown as 0) until a new source covers it. */
function followMana(s: GameState) {
  if (s.phase !== 'main') return;
  const pl = s.players[s.active]; const now = manaIncome(s, s.active);
  if (pl.income !== undefined && now !== pl.income) pl.mana += now - pl.income;
  pl.income = now;
}

// ---------- movement ----------
/** Can this unit live in that region? Rulebook p13 (subsurface), p12 (void), p5/p35 (Avatars never enter the void). */
function canOperate(s: GameState, u: Unit, r: RealmRegion): boolean {
  if (r === 'surface') return true;
  if (u.avatar) return false; // rulebook p5: "Avatars can never enter a region other than the surface"
  if (r === 'void') return !u.avatar && has(s, u, 'Voidwalk');
  return r === 'underwater' ? has(s, u, 'Submerge') : has(s, u, 'Burrowing');
}
/** One step (rulebook p15 "Steps": between adjacent locations, which p15 keeps within one region). Airborne steps
 *  diagonally on the surface (p32); Burrowing/Submerge step between a site's surface and subsurface (p32, p35);
 *  Voidwalk steps into the void, between voids, and out of it to a site's surface or, when the unit can live
 *  there, straight to its subsurface (p35 "Voidwalk"; Codex "Voidwalk"). */
function stepOk(s: GameState, u: Unit, from: Loc, to: Loc): boolean {
  if (from.c !== to.c && occupiesOuter(s, u) && OUTER_SET.has(from.c) && !OUTER_SET.has(to.c)) return false; // Jormungand stays on the realm's edge, which it already fills
  if (!s.sites[to.c] && to.r !== 'surface') return false; // a void square has one location
  if (wallStops(s, u, from, to)) return false;
  if (from.c !== to.c && poolHasKw(s, "Artifacts can't be carried here") && s.perms.some((m) => m.carrier === u.id) && s.perms.some((m) => m.kind === 'artifact' && !m.carrier && m.c === to.c && cardOf(s, m.inst).effects.some((e) => e.keyword === "Artifacts can't be carried here"))) return false; // Red Rock of Ravannis
  // rulebook p33 "Ground Movement": a step between the surfaces of two sites, unless Airborne
  if (from.c !== to.c && entryBlocked(s, u, to.c, from.r === 'surface' && to.r === 'surface' && !!s.sites[from.c])) return false;
  const rf = regionOf(s, from), rt = regionOf(s, to);
  if (from.c === to.c) {
    if (from.r === to.r || rt === 'void') return false;
    if (!u.avatar && isWater(s, from.c) && poolHasKw(s, 'Freezes nearby waters') && nearby(from.c).some((c0) => { const st = s.sites[c0]; return !!st?.inst && !st.trap && !siteSilenced(s, c0) && cardOf(s, st.inst).effects.some((e) => e.keyword === 'Freezes nearby waters'); })) return false; // Iceberg
    return canOperate(s, u, rf === 'surface' ? rt : rf);
  }
  if (s.links && from.c !== to.c && from.r === to.r && s.links.some((l) => l.turn === s.turn && (l.p === undefined || l.p === u.owner) && l.cells.includes(from.c) && l.cells.includes(to.c)) && !entryBlocked(s, u, to.c) && canOperate(s, u, regionOf(s, to))) return true; // Waypoint Portal, Marine Voyage, Minecart Madness
  if (!s.sites[from.c] !== !s.sites[to.c] && from.r === 'surface' && to.r === 'surface' && has(s, u, 'Voidwalk') && markedSites(s, 'Void port').includes(s.sites[from.c] ? from.c : to.c)) return true; // Astral Alcazar
  if (from.r === 'under' && to.r === 'under' && from.c !== to.c && s.sites[from.c]?.owner === u.owner && s.sites[to.c]?.owner === u.owner && !!s.sites[from.c]?.inst && !!s.sites[to.c]?.inst && !isWater(s, from.c) && !isWater(s, to.c) && has(s, u, 'Burrowing')) { const tn = markedSites(s, 'Tunnel', u.owner); if (tn.includes(from.c) || tn.includes(to.c)) return true; } // Secret Tunnel
  if (!u.avatar && !s.sites[from.c] && s.sites[to.c]?.inst && poolHasKw(s, 'Fenced')) { const sp = landSpan(s, to.c); if (markedSites(s, 'Fenced').some((c0) => sp.includes(c0))) return false; } // Endless Fence
  const [x1, y1] = xy(from.c), [x2, y2] = xy(to.c);
  const flat = flatRealm(s); const allEdges = !flat && has(s, u, 'Wraps all edges');
  const dx = allEdges && Math.abs(x1 - x2) === COLS - 1 ? 1 : Math.abs(x1 - x2);
  // Codex "As If Connected": a unit that moves as if the top and bottom edges were connected steps from one to the other
  const dy = (allEdges || (!flat && has(s, u, 'Wraps top and bottom'))) && Math.abs(y1 - y2) === ROWS - 1 ? 1 : Math.abs(y1 - y2);
  // Felbog Frog Men: "Can leap entirely over adjacent sites in one step"
  if (((Math.abs(x1 - x2) === 2 && y1 === y2) || (Math.abs(y1 - y2) === 2 && x1 === x2)) && from.r === 'surface' && to.r === 'surface' && !!s.sites[cell((x1 + x2) / 2, (y1 + y2) / 2)]?.inst && has(s, u, 'Leaps')) return !!s.sites[to.c] ? !entryBlocked(s, u, to.c) : has(s, u, 'Voidwalk');
  if (dx > 1 || dy > 1) return false;
  if (has(s, u, 'Moves only sideways') && dy !== 0) return false; // Sedge Crabs
  // Codex "Forward": away from your starting edge, relative to the controller (Dalcean Phalanx)
  if (has(s, u, 'Moves only forward') && !(x1 === x2 && y2 - y1 === (u.owner === 0 ? -1 : 1))) return false;
  if (dx + dy === 2 && !(rf === 'surface' && rt === 'surface' && has(s, u, 'Airborne'))) return false;
  if (rf === 'void' || rt === 'void') return !u.avatar && has(s, u, 'Voidwalk') && canOperate(s, u, rt);
  // Codex "Submerge": with Burrowing and Submerge, one step goes straight between underground and underwater next door
  if (rf !== rt && !((rf === 'underground' && rt === 'underwater') || (rf === 'underwater' && rt === 'underground')) ) return false;
  if (rf !== rt && !(has(s, u, 'Burrowing') && has(s, u, 'Submerge'))) return false;
  return canOperate(s, u, rt);
}
/** Why a step can't be taken now, for the warning. */
function stepWhyNot(s: GameState, u: Unit, from: Loc, to: Loc): Check {
  const name = unitCard(s, u).name;
  if (from.c !== to.c && occupiesOuter(s, u) && OUTER_SET.has(from.c) && !OUTER_SET.has(to.c)) return no(`${name} occupies every outer location: it stays on the realm's edge.`);
  if (from.c !== to.c && entryBlocked(s, u, to.c)) return no(`${name} can't enter that site: a card there keeps it out.`);
  if (!s.sites[to.c]) return no(u.avatar ? 'An Avatar can never enter the void.' : 'That square is void. A minion entering the void is banished unless it has Voidwalk.', 'Voidwalk');
  const rt = regionOf(s, to), rf = regionOf(s, from);
  if (rt === 'underground' || rt === 'underwater') if (!canOperate(s, u, rt)) return no(`Only ${rt === 'underwater' ? 'Submerge units can go underwater' : 'Burrowing units can go underground'}.`, rt === 'underwater' ? 'Submerge' : 'Burrowing');
  if (rf === 'void' && !has(s, u, 'Voidwalk')) return no(`${name} is in the void: only Voidwalk units step from the void.`, 'Voidwalk');
  if (from.c !== to.c && rf !== rt && rf !== 'void') return no('A step stays in one region: from the surface to the surface, underground to underground, underwater to underwater.', 'Region');
  return no('A step goes to a bordering square. Diagonal steps need Airborne.', 'Airborne');
}
/** The follow-up actions a unit may take right now (Kite Archer's step, Skirmishers of Mu's shot along its path). */
export function followUps(s: GameState, u: Unit): Action[] {
  const f = u.follow; if (!f || f.turn !== s.turn) return [];
  const out: Action[] = [];
  if (f.kind === 'step' && !isDisabled(s, u) && !has(s, u, 'Immobile')) { const at: Loc = { c: u.c, r: u.r }; for (const c of nearby(u.c)) for (const r of ['surface', 'under'] as const) { const to = { c, r }; if ((c !== u.c || r !== u.r) && stepOk(s, u, at, to)) out.push({ t: 'step', unit: u.id, to }); } }
  if (f.kind === 'attack') for (const attack of attackTargets(s, u, { c: u.c, r: u.r })) { const a: Action = { t: 'move', unit: u.id, path: [], attack }; if (attack.unit && check(s, a).ok) out.push(a); }
  if (f.kind === 'shot') (f.from ?? []).forEach((at, i) => { for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const th = projectileCandidates(s, u.owner, at, dx, dy, rangedOf(s, u), u.id); for (const h of th) out.push({ t: 'shoot', unit: u.id, dx, dy, from: i, hit: h.id }); } });
  return out;
}
/** A unit that "is disabled until an adjacent Spellcaster taps to release" it (Shackled Demon, Bind Evil). */
export const shackled = (s: GameState, u: Unit) => (!u.released && /^disabled until an adjacent spellcaster taps to release/im.test(unitCard(s, u).rules)) || !!u.mods?.some((m) => m.release);
/** Spellcasters of player p that could tap now to release unit u. */
export function releasers(s: GameState, p: PlayerId, u: Unit): Unit[] {
  if (!shackled(s, u)) return [];
  if (u.mods?.some((m) => m.cocoon)) return Object.values(s.units).filter((x) => x.owner === p && x.id !== u.id && canAct(s, x).ok && x.c === u.c && x.r === u.r); // Gargantula: a unit at its location taps to free it
  return Object.values(s.units).filter((x) => x.owner === p && x.id !== u.id && has(s, x, 'Spellcaster') && canAct(s, x).ok && sameRegion(s, x, u) && [u.c, ...orthAdjacent(u.c)].includes(x.c)); // rulebook p32 "Adjacent"
}
/** Codex "Silenced": a silenced site's printed abilities don't work. */
let phyxis: number[] = [];
let siteMemo: { s: GameState; m: Map<number, boolean> } | null = null;
export function siteSilenced(s: GameState, c: number): boolean {
  if (frozen !== s || phyxis.length) return siteSilenced0(s, c);
  if (siteMemo?.s !== s) siteMemo = { s, m: new Map() };
  let v = siteMemo.m.get(c); if (v === undefined) { v = siteSilenced0(s, c); siteMemo.m.set(c, v); }
  return v;
}
/** Does any card in this game silence sites by its text? (Most games have none: then only a site's own marks matter.) */
const siteSilencerCache = new WeakMap<object, boolean>();
function siteSilencers(s: GameState): boolean {
  let v = siteSilencerCache.get(s.cards);
  if (v === undefined) { v = Object.values(s.cards).some((d) => d.effects.some((e) => (e.who === 'affectedSites' && (e.keyword === 'Silenced' || e.keyword === 'Drowned')) || e.keyword === 'Disables its site' || e.keyword === 'Silences other nearby sites' || e.keyword === 'Silences the site in front' || e.fx?.some((x) => x.keyword === 'Silenced'))); siteSilencerCache.set(s.cards, v); }
  return v;
}
function siteSilenced0(s: GameState, c: number): boolean {
  if (!siteSilencers(s) && !s.ongoing?.length) { const st = s.sites[c]; if (!st?.silenced && !st?.frozenBy) return false; }
  if (siteMark(s, c, 'Silenced') || siteMark(s, c, 'Drowned')) return true; // Acid Rain; Atlantean Fate: "lose all other abilities"
  if (s.sites[c]?.frozenBy) return true; // Hibernal Legion
  if (poolHasKw(s, 'Disables its site') && s.perms.some((m) => m.kind === 'artifact' && (m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c) === c && cardOf(s, m.inst).effects.some((e) => e.keyword === 'Disables its site'))) return true; // Blightstone
  if (s.ongoing?.some((o) => o.fx.some((e) => e.keyword === 'Silenced' && e.who === 'affectedSites') && nearby(o.loc.c).includes(c))) return true; // Leadworks: "Until your next turn, sites are silenced while nearby"
  // Fields of Phyxis: "The site directly in front is silenced" (in front as its controller sees it; Codex "Forward")
  if (poolHasKw(s, 'Silences other nearby sites') && !phyxis.includes(c)) for (const b of nearby(c)) { const st = s.sites[b]; if (b === c || !st?.inst || st.trap || !cardKws(cardOf(s, st.inst)).has('Silences other nearby sites')) continue;
    phyxis.push(c); try { if (!siteSilenced(s, b)) return true; } finally { phyxis.pop(); } }
  if (poolHasKw(s, 'Silences the site in front') && !phyxis.includes(c)) for (let b = 0; b < CELLS; b++) { const st = s.sites[b]; if (b === c || !st?.inst || st.owner === null || st.trap) continue;
    if (!cardKws(cardOf(s, st.inst)).has('Silences the site in front') || !cardOf(s, st.inst).effects.some((e) => e.on === 'static' && e.keyword === 'Silences the site in front') || forwardCells({ c: b, owner: st.owner }, 1)[0] !== c) continue;
    phyxis.push(c); try { if (!siteSilenced(s, b)) return true; } finally { phyxis.pop(); } }
  const z = s.sites[c]?.silenced; if (!z) return false;
  if (z.while !== undefined) return !!s.units[z.while];
  return true; // until its `next` turn starts (cleared in startTurn)
}
/** Codex "Trap": while face down a trap counts as the Ordinary draft site of its element. */
const DRAFT: Record<Element, string> = { air: 'Spire', water: 'Stream', earth: 'Valley', fire: 'Wasteland' };
export const isTrap = (d: CardDef) => d.type === 'Site' && d.effects.some((e) => e.on === 'trap');
function trapFace(s: GameState, trap: CardDef): string {
  const el = ELEMENTS.find((e) => trap.thresholds[e] > 0) ?? 'earth'; const name = DRAFT[el];
  const found = Object.values(s.cards).find((c) => c.type === 'Site' && c.name === name);
  if (found) return found.id;
  const id = `draft:${name}`; if (!s.cards[id]) s.cards[id] = { id, slug: id, name, type: 'Site', rarity: 'Ordinary', rules: '', cost: 0, attack: 0, defense: 0, life: 0, thresholds: { air: 0, earth: 0, fire: 0, water: 0, [el]: 1 }, subtypes: [], keywords: [], movement: 0, ranged: 0, typeline: 'An Ordinary Site', printings: [], source: 'custom', effects: [] };
  return id;
}
/** What a step costs against the unit's steps: 0 when it "moves freely" (rulebook p34 "Moves Freely": the step's
 *  start and end satisfy the condition), e.g. an Airborne minion leaving a site that lets it move freely away. */
/** Squares of sites with this always-on mark that are working (not silenced), optionally only one player's. */
function markedSites(s: GameState, kw: string, p?: PlayerId): number[] {
  if (!poolHasKw(s, kw)) return []; const out: number[] = [];
  for (let c = 0; c < CELLS; c++) { const st = s.sites[c]; if (st?.inst && !st.trap && (p === undefined || st.owner === p) && !siteSilenced(s, c) && cardOf(s, st.inst).effects.some((e) => e.keyword === kw && (st.owner === null || needMet(s, st.owner, e)))) out.push(c); }
  return out;
}
/** The span of land a site is part of: land sites joined edge to edge (rulebook p12). */
function landSpan(s: GameState, c: number): number[] { const land = (x: number) => !!s.sites[x]?.inst && !isWater(s, x); if (!land(c)) return []; const seen = new Set([c]); const q = [c]; while (q.length) { const x = q.pop()!; for (const n of orthAdjacent(x)) if (land(n) && !seen.has(n)) { seen.add(n); q.push(n); } } return [...seen]; }
const flatRealm = (s: GameState): boolean => poolHasKw(s, 'Flat realm') && Object.values(s.units).some((u) => cardOf(s, u.inst).effects.some((e) => e.keyword === 'Flat realm') && !isDisabled(s, u));
const arcadeRows = (s: GameState): number[] => (poolHasKw(s, 'Arcade') ? s.perms.filter((m) => !m.carrier && cardOf(s, m.inst).effects.some((e) => e.keyword === 'Arcade')).map((m) => xy(m.c)[1]) : []);
const inArcade = (s: GameState, u: Unit, c = u.c): boolean => !u.avatar && poolHasKw(s, 'Arcade') && cardOf(s, u.inst).subtypes.includes('Undead') && arcadeRows(s).includes(xy(c)[1]);
export function stepCost(s: GameState, u: Unit, from: Loc, to: Loc): number {
  if (from.c === to.c) return 1;
  if (occupiesOuter(s, u) && OUTER_SET.has(from.c) && OUTER_SET.has(to.c) && from.r === 'surface' && to.r === 'surface') return 0; // already at every outer location: no steps spent along the edge (rulebook p27 "Moving Freely")
  if (!u.avatar) { const mk = (k: string) => poolHasKw(s, k) && unitCard(s, u).effects.some((e) => e.keyword === k) && !isDisabled(s, u); const land = (c: number) => !!s.sites[c]?.inst && !isWater(s, c);
    if (mk('Moves freely sideways') && xy(from.c)[1] === xy(to.c)[1]) return 0;
    if (mk('Moves freely on water') && isWater(s, from.c) && isWater(s, to.c)) return 0;
    if (mk('Moves freely on empty land') && land(from.c) && land(to.c) && !Object.values(s.units).some((x) => x.id !== u.id && (x.c === from.c || x.c === to.c))) return 0;
    if (inArcade(s, u, from.c) && inArcade(s, u, to.c)) return 0; }
  if (from.r !== 'surface' || u.avatar) return 1;
  const st = s.sites[from.c]; if (!st?.inst) return 1;
  return cardOf(s, st.inst).effects.some((e) => e.on === 'static' && e.keyword === 'Moves freely away' && (!e.kw || has(s, u, e.kw))) ? 0 : 1;
}
/** Every location the unit can end a move on, with one path to it. Includes staying put (empty path). */
/** A square the fire passed this turn, for the board to show. */
function markFire(s: GameState, c: number, from: string) { if (!(s.marks ??= []).some((m) => m.c === c && m.kind === 'fire')) s.marks.push({ c, kind: 'fire', from }); }
/** Whether the way a unit goes matters, not only where it ends: it leaves a trail of fire (Blaze), burns the sites it
 *  leaves (Slag Slug), or may shoot from any square on its path. The table then lets the player plot the route step by step. */
export function pathMatters(s: GameState, u: Unit): boolean {
  return !!u.mods?.some((m) => m.kw?.startsWith('Trail of fire') && m.turn === s.turn) || unitCard(s, u).effects.some((e) => e.keyword === 'Burns where it leaves') || has(s, u, 'Shoots while moving');
}
const sqName = (c: number) => `${'ABCDE'[xy(c)[0]]}${4 - xy(c)[1]}`;
/** Codex "Forward": away from the controller's starting edge. The squares `n` steps ahead, stopping at the edge of the realm. */
/** Lavamancer: pulling apart a line from `from` toward direction `dir` needs a void further along it; returns the squares that shift, nearest first, and that void, or null. */
/** The Flood: the minions that stay above water, one per subtype. A pick is kept where it is legal; each type it leaves open gets the caster's strongest minion of that type, else the strongest. */
/** Demonic Contract: a coin, egg, frog, gem, goat, rune, treasure or Mortal soul you control will do in place of the life */
export function accordOk(s: GameState, v: Unit, p: PlayerId, e: Effect): boolean { const cd = unitCard(s, v); return v.owner === p && !v.avatar && (e.accord ?? []).some((w) => cd.subtypes.some((x) => x.toLowerCase() === w.toLowerCase()) || new RegExp(`\\b${w}s?\\b`, 'i').test(cd.name)); }
/** An artifact becomes an Automaton minion: it leaves the perms for the units, keeping its card */
function animate(s: GameState, m: Permanent, n: number, by: string, p: PlayerId): string { s.perms.splice(s.perms.indexOf(m), 1); const id = `u${s.nextId++}`; const aura = m.kind === 'aura'; s.units[id] = { id, inst: m.inst, owner: p, c: m.c, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: false, anim: { n, by, was: m.owner, ...(aura ? { aura } : {}) } }; log(s, `${cardOf(s, m.inst).name} comes alive: ${aura ? 'an aura minion' : 'an Automaton'} with ${n} power.`, p); return id; }
function unAnimate(s: GameState, u: Unit) { delete s.units[u.id]; for (const m of s.perms) if (m.carrier === u.id) { delete m.carrier; m.c = u.c; } s.perms.push({ id: `m${s.nextId++}`, inst: u.inst, owner: u.anim!.was, c: u.c, kind: u.anim!.aura ? 'aura' : 'artifact', ...(u.r !== 'surface' && !u.anim!.aura ? { under: true } : {}) }); log(s, `${cardOf(s, u.inst).name} is ${u.anim!.aura ? 'an aura' : 'an artifact'} again.`, null); }
/** Animist: a magic cast as a Spirit minion with power equal to its cost */
const spiritCache = new Map<string, CardDef>();
export function spiritOf(d: CardDef): CardDef { let c = spiritCache.get(d.id); if (!c) { c = { ...d, id: `spirit~${d.id}`, type: 'Minion', attack: d.cost, defense: d.cost, subtypes: ['Spirit'], keywords: [], effects: [] } as CardDef; spiritCache.set(d.id, c); } return c; }
export function animist(s: GameState, p: PlayerId): boolean { const av = s.units[s.players[p].avatar]; return !!av && unitCard(s, av).effects.some((e) => e.keyword === 'Casts magics as Spirits'); }
/** The Inquisition: when the opponent sees it in your hand (or spellbook), it is summoned, to your Avatar's site if it has one, else your first site (a reading: no primary source for where; the "may" is always taken) */
function seen(s: GameState, q: PlayerId, book: boolean) { const pl = s.players[q]; for (const zone of book ? (['hand', 'spellbook'] as const) : (['hand'] as const)) for (const k of [...pl[zone]]) { const cd = cardOf(s, k); if (cd.type !== 'Minion' || !cd.effects.some((e) => e.keyword === 'Summons itself when seen')) continue;
  const av = s.units[pl.avatar]; const at = av && s.sites[av.c]?.inst && s.sites[av.c]!.owner === q ? av.c : sitesOf(s, q)[0]; if (at === undefined) continue; pl[zone] = pl[zone].filter((x) => x !== k);
  const id = `u${s.nextId++}`; s.units[id] = { id, inst: k, owner: q, c: at, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: cd.keywords.includes('Lance') }; log(s, `Nobody expects ${cd.name}! Seen in ${pname(q)}'s ${zone}, it is summoned.`, q); fire(s, k, 'genesis', q, { c: at, r: 'surface' }, { unit: id }); } }
function stitchMod(s: GameState, u: Unit) { const t = (u.parts ?? []).reduce((a, pt) => a + pt.n, 0); u.mods = (u.mods ?? []).filter((m) => m.from !== 'stitched'); u.mods.push({ atk: t, def: t, from: 'stitched' }); }
/** Avatar of Fire: the Fireball fire sites become, from the card pool */
export function fireballFor(s: GameState): CardDef | undefined { return Object.values(s.cards).find((c) => c.name === 'Fireball' && c.type === 'Magic'); }
export function arkKeeps(s: GameState, p: PlayerId, pick?: string[]): string[] {
  const mins = Object.values(s.units).filter((u) => !u.avatar && u.r === 'surface' && !u.carriedBy); const out: string[] = []; const covered = new Set<string>();
  for (const id of pick ?? []) { const u = s.units[id]; if (!u || !mins.includes(u)) continue; const ts = unitCard(s, u).subtypes.filter((t) => !covered.has(t)); if (!ts.length) continue; out.push(id); ts.forEach((t) => covered.add(t)); }
  const types = [...new Set(mins.flatMap((u) => unitCard(s, u).subtypes))].filter((t) => !covered.has(t));
  for (const t of types) { if (covered.has(t)) continue; const of = mins.filter((u) => unitCard(s, u).subtypes.includes(t) && !out.includes(u.id)).sort((a, b) => (b.owner === p ? 1 : 0) - (a.owner === p ? 1 : 0) || power(s, b) - power(s, a)); if (!of[0]) continue; out.push(of[0].id); unitCard(s, of[0]).subtypes.forEach((x) => covered.add(x)); }
  return out;
}
export function pullLine(s: GameState, from: number, dir: [number, number]): { seg: number[]; gap: number } | null {
  if (!s.sites[from] || siteFixed(s, from)) return null; const [x, y] = xy(from); const seg = [from];
  for (let k = 1; k < 9; k++) { const c0 = cell(x + dir[0] * k, y + dir[1] * k); if (c0 < 0) return null; if (!s.sites[c0]) return { seg, gap: c0 }; if (siteFixed(s, c0)) return null; seg.push(c0); }
  return null;
}
/** Buried / Sunken Treasure: the sites of `q` it may be buried beneath */
export function buryCells(s: GameState, q: PlayerId, kind: 'land' | 'water'): number[] { return sitesOf(s, q).filter((c0) => isWater(s, c0) === (kind === 'water')); }
/** Snow (Snowball, When the Peaks Fell, Avalanche): the squares it rolls over from `from` in a direction, as far as there are sites. */
export function snowPath(s: GameState, from: number, dx: number, dy: number): number[] {
  const [x, y] = xy(from); const out = [from];
  for (let k = 1; k < 9; k++) { const c0 = cell(x + dx * k, y + dy * k); if (c0 < 0 || !s.sites[c0]?.inst) break; out.push(c0); }
  return out;
}
/** Ball Lightning: the next unit a bouncing bolt meets from `from` (the square it last hit), enemies first; none at that square itself. */
export function boltNext(s: GameState, p: PlayerId, from: Loc, dx: number, dy: number, first: boolean): Unit | null {
  if (first) return projectileHit(s, p, from, dx, dy, 9);
  const [x, y] = xy(from.c); const region = regionOf(s, from);
  for (let i = 1; i <= 9; i++) { const c0 = cell(x + dx * i, y + dy * i); if (c0 < 0) return null; const there = Object.values(s.units).filter((u) => u.c === c0 && regionOf(s, u) === region && (u.owner === p || !hasStealth(s, u))); if (there.length) return there.sort((a, b) => Number(a.owner === p) - Number(b.owner === p))[0]; }
  return null;
}
export function forwardCells(u: { c: number; owner: PlayerId }, n: number): number[] {
  const [x, y] = xy(u.c); const dy = u.owner === 0 ? -1 : 1; const out: number[] = [];
  for (let k = 1; k <= n; k++) { const c = cell(x, y + dy * k); if (c < 0) break; out.push(c); }
  return out;
}
export function reach(s: GameState, u: Unit): Map<string, Loc[]> {
  const out = new Map<string, Loc[]>();
  const start: Loc = { c: u.c, r: u.r };
  out.set(locKey(start), []);
  if (has(s, u, 'Immobile') || unitCard(s, u).keywords.includes('Immobile')) return out;
  const budget = 1 + moveOf(s, u);
  const best = new Map<string, number>([[locKey(start), 0]]);
  const queue: { at: Loc; path: Loc[]; cost: number }[] = [{ at: start, path: [], cost: 0 }];
  while (queue.length) {
    const { at: from, path, cost } = queue.shift()!;
    if (path.length && stuckAt(s, u, from)) continue; // it can get here, but can't step on from here (Quagmire)
    const [fx0, fy0] = xy(from.c); const flat = flatRealm(s); const all4 = !flat && has(s, u, 'Wraps all edges');
    const far: number[] = [];
    if (s.links) for (const l of s.links) if (l.turn === s.turn && (l.p === undefined || l.p === u.owner) && l.cells.includes(from.c)) far.push(...l.cells);
    if (poolHasKw(s, 'Void port') && has(s, u, 'Voidwalk')) { const ports = markedSites(s, 'Void port'); if (ports.includes(from.c)) for (let c0 = 0; c0 < CELLS; c0++) { if (!s.sites[c0]) far.push(c0); } else if (!s.sites[from.c]) far.push(...ports); }
    if (poolHasKw(s, 'Tunnel') && from.r === 'under') { const tn = markedSites(s, 'Tunnel', u.owner); if (tn.includes(from.c)) far.push(...sitesOf(s, u.owner)); else if (s.sites[from.c]?.owner === u.owner) far.push(...tn); }
    const leaps = has(s, u, 'Leaps') ? [cell(fx0 + 2, fy0), cell(fx0 - 2, fy0), cell(fx0, fy0 + 2), cell(fx0, fy0 - 2)].filter((c) => c >= 0) : [];
    const wrap = all4 || (!flat && has(s, u, 'Wraps top and bottom')) ? [cell(fx0, (fy0 + 1) % ROWS), cell(fx0, (fy0 + ROWS - 1) % ROWS), ...(all4 ? [cell((fx0 + 1) % COLS, fy0), cell((fx0 + COLS - 1) % COLS, fy0)] : [])] : [];
    const cands: Loc[] = [{ c: from.c, r: from.r === 'surface' ? 'under' : 'surface' }, ...[...new Set([...nearby(from.c), ...wrap, ...leaps, ...far])].filter((c) => c !== from.c).flatMap((c) => [{ c, r: 'surface' as const }, { c, r: 'under' as const }])];
    for (const to of cands) {
      if (!stepOk(s, u, from, to)) continue;
      const c2 = cost + stepCost(s, u, from, to); const k = locKey(to);
      if (c2 > budget || (best.has(k) && best.get(k)! <= c2)) continue;
      best.set(k, c2); const p = [...path, to]; out.set(k, p); queue.push({ at: to, path: p, cost: c2 });
    }
  }
  return out;
}
function canAct(s: GameState, u: Unit): Check {
  if (u.tapped) return { ok: false, reason: `${unitCard(s, u).name} is tapped. Tapped units cannot move, attack or use tap abilities until they untap at the start of your turn.`, keyword: 'Tap' };
  if (summoningSick(s, u)) return { ok: false, reason: `${unitCard(s, u).name} entered this turn and has summoning sickness (it cannot tap until your next turn, unless it has Charge).`, keyword: 'Summoning Sickness' };
  if (isDisabled(s, u)) return { ok: false, reason: `${unitCard(s, u).name} is disabled and cannot take actions.`, keyword: 'Disabled' };
  return { ok: true };
}
export function attackTargets(s: GameState, u: Unit, at: Loc): { unit?: string; site?: boolean }[] {
  const out: { unit?: string; site?: boolean }[] = [];
  if (has(s, u, "Can't attack")) return out;
  const siteSafe = !!s.sites[at.c]?.inst && (Object.values(s.units).some((x) => x.c === at.c && has(s, x, 'Protects this site from attacks'))
    || s.perms.some((m) => m.kind === 'aura' && permCells(s, m).includes(at.c) && cardOf(s, m.inst).effects.some((e) => e.on === 'static' && e.who === 'affectedSites' && e.keyword === "Can't be attacked"))
    || Object.values(s.units).some((x) => nearby(x.c).includes(at.c) && unitCard(s, x).effects.some((e) => e.on === 'static' && e.keyword === 'Shelters nearby sites') && !isDisabled(s, x)));
  for (const e of unitsAt(s, at)) {
    if (e.owner === u.owner) continue;
    if (hasStealth(s, e) && !has(s, u, 'Sees Stealth')) continue; // Codex "Stealth": attacks cannot target it (Truesight Crossbow: its bearer "can see stealthed enemies")
    if (has(s, e, "Can't be attacked") || siteSafe) continue;
    if (has(s, e, 'Airborne') && !has(s, u, 'Airborne')) continue;
    out.push({ unit: e.id });
  }
  if (at.r === 'surface' && s.sites[at.c]?.inst && !siteSafe && poolHasKw(s, 'Exposes the subsurface nearby') && Object.values(s.units).some((x) => nearby(x.c).includes(at.c) && has(s, x, 'Exposes the subsurface nearby'))) // Putrid Presence
    for (const e of Object.values(s.units)) { if (e.c !== at.c || e.r !== 'under' || e.owner === u.owner || (hasStealth(s, e) && !has(s, u, 'Sees Stealth')) || has(s, e, "Can't be attacked")) continue; out.push({ unit: e.id }); }
  const site = s.sites[at.c];
  if (at.r === 'surface' && site && site.owner === other(u.owner) && !has(s, u, "Can't attack sites") && !siteSafe && !(site.inst && cardOf(s, site.inst).effects.some((e) => e.on === 'static' && e.keyword === "Can't be attacked"))) out.push({ site: true });
  return out;
}
function defenders(s: GameState, attacker: Unit, at: Loc, target?: string): string[] {
  if (hasStealth(s, attacker) || has(s, attacker, "Its attacks can't be defended")) return [];
  { const t = target ? s.units[target] : undefined; if (t?.avatar && (aurasOver(s, t.c, 'Holds Avatars').length || t.mods?.some((m) => m.kw === 'Betrayed'))) return []; }
  return Object.values(s.units).filter((d) => d.owner !== attacker.owner && !d.tapped && !isDisabled(s, d) && d.id !== target && !has(s, d, "Can't defend")
    && (has(s, d, "Can't move to defend") ? d.c === at.c && d.r === at.r : reach(s, d).has(locKey(at)))).map((d) => d.id);
}
function interceptors(s: GameState, mover: Unit): string[] {
  if (hasStealth(s, mover) || has(s, mover, "Can't be intercepted")) return [];
  const air = has(s, mover, 'Airborne');
  return unitsAt(s, mover).filter((d) => d.owner !== mover.owner && !d.tapped && !isDisabled(s, d) && !has(s, d, "Can't intercept") && (!air || has(s, d, 'Airborne') || rangedOf(s, d) > 0)).map((d) => d.id);
}
/** Units the responding player may commit to the pending defend/intercept. */
export function responders(s: GameState): string[] { return readFrozen(s, () => responders0(s)); }
function responders0(s: GameState): string[] {
  const p = s.pending; if (!p) return [];
  const a = s.units[p.attacker]; if (!a) return [];
  if (p.kind === 'allocate') return [];
  return p.kind === 'defend' ? defenders(s, a, p.loc, p.target?.unit) : interceptors(s, a);
}

/** Peacemaker Arbalest: the bearer's strikes deal 1 more damage for each of these the struck unit is: Evil, an artifact
 *  bearer, a spellcaster, a voidwalker, a submerger, a burrower, a Frog. */
function strikeBonus(s: GameState, from: Unit, to: Unit): number {
  if (!s.perms.some((m) => m.carrier === from.id && cardOf(s, m.inst).effects.some((e) => e.keyword === 'Arbalest strikes'))) return 0;
  return [isEvilFor(s, to, from.owner), s.perms.some((m) => m.carrier === to.id), has(s, to, 'Spellcaster'), has(s, to, 'Voidwalk'), has(s, to, 'Submerge'), has(s, to, 'Burrowing'), unitCard(s, to).subtypes.some((x) => /^frog$/i.test(x)) || /^frog$/i.test(unitCard(s, to).name)].filter(Boolean).length;
}
/** How much damage a unit's strike deals (its power, +1 for a lance's first strike: Codex "Lance"). */
export const strikeOf = (s: GameState, u: Unit) => power(s, u) + (u.lance ? 1 : 0);
/** A suggested split of the attacker's strike: enough to kill the weakest enemies first, the rest on the next
 *  in line. Used by the AI and as the starting point of the allocation prompt; the player decides. */
export function autoSplit(s: GameState, attackerId: string, foeIds: string[]): Record<string, number> {
  const a = s.units[attackerId]; const out: Record<string, number> = {}; if (!a) return out;
  const lethal = has(s, a, 'Lethal'); let left = strikeOf(s, a);
  const foes = foeIds.map((id) => s.units[id]).filter(Boolean);
  const need = (u: Unit) => (u.avatar ? Infinity : lethal ? 1 : Math.max(1, defenseOf(s, u) - u.damage));
  const order = [...foes].sort((x, y) => need(x) - need(y));
  for (const f of foes) out[f.id] = 0;
  for (const f of order) { const n = need(f); if (n <= left) { out[f.id] = n; left -= n; } }
  if (left > 0 && order.length) { const rest = order.find((f) => !out[f.id]) ?? order[0]; out[rest.id] += left; }
  return out;
}
/** A site takes damage: its controller loses that much life (rulebook p22), unless an aura over it says otherwise. */
function hitSite(s: GameState, c: number, owner: PlayerId, n: number, attacked: boolean, by?: Unit) {
  n = cappedLifeLoss(s, by, n);
  for (const m of aurasOver(s, c, 'Soil guards sites')) { // Mortal Soil: "banish a minion from your cemetery to prevent it. If you can't, dispel this."
    const pl = s.players[m.owner]; const dead = pl.cemetery.filter((i) => cardOf(s, i).type === 'Minion').sort((a, b) => cardOf(s, a).cost - cardOf(s, b).cost)[0];
    if (dead) { pl.cemetery.splice(pl.cemetery.indexOf(dead), 1); log(s, `${cardOf(s, m.inst).name}: ${cardOf(s, dead).name} is banished from ${pname(m.owner)}'s cemetery and the damage to the site is prevented.`, null); return; }
    dispelPerm(s, m, 'no dead minion to banish');
  }
  loseLife(s, owner, n);
  if (attacked) for (const m of aurasOver(s, c, 'Dispel if an affected site is attacked')) dispelPerm(s, m, 'an affected site was attacked');
  { const st = s.sites[c]; if (attacked && st?.inst && !st.struck) { st.struck = true; if (!siteSilenced(s, c) && cardOf(s, st.inst).effects.some((e) => e.keyword === 'Costs a spell when first attacked')) { const h = s.players[owner].hand.filter((x) => cardOf(s, x).type !== 'Site'); if (h.length) { const x = h[Math.floor(rand(s) * h.length)]; s.players[owner].hand.splice(s.players[owner].hand.indexOf(x), 1); s.players[owner].cemetery.push(x); log(s, `${cardOf(s, st.inst).name} is attacked for the first time: ${pname(owner)} discards ${cardOf(s, x).name} (chosen at random by the app).`, null); } } } }
  { const st = s.sites[c]; if (st?.inst && n > 0 && !siteSilenced(s, c) && cardOf(s, st.inst).effects.some((e) => e.on === 'static' && e.keyword === 'Destroyed when damaged' && needMet(s, owner, e)) && !siteFixed(s, c)) { // City of Glass
    s.players[Number(st.inst[0]) as PlayerId].cemetery.push(st.inst); log(s, `${cardOf(s, st.inst).name} is damaged and destroyed; it leaves Rubble.`, null); s.sites[c] = { inst: null, owner: null }; } }
}
/** The unit `by` (controlled by p) using an ability that card `src` lends to units around it, or undefined if it may not. */
function lentUser(s: GameState, src: Source, info: { loc: Loc; unit?: Unit }, fx: number, by: string, p: PlayerId): Unit | undefined {
  const u = s.units[by]; const inst = 'unit' in src ? s.units[src.unit]?.inst : 'perm' in src ? s.perms.find((m) => m.id === src.perm)?.inst : 'site' in src ? s.sites[src.site]?.inst : undefined;
  const e = inst ? cardOf(s, inst).effects[fx] : undefined; if (!u || u.owner !== p || !e?.lent) return undefined;
  const m = 'perm' in src ? s.perms.find((x) => x.id === src.perm) : undefined;
  const cells = m ? permCells(s, m) : [info.loc.c];
  switch (e.lent) {
    case 'minionsHere': return !u.avatar && cells.includes(u.c) ? u : undefined;
    case 'unitsHere': return cells.includes(u.c) ? u : undefined;
    case 'othersHere': return cells.includes(u.c) && u.id !== info.unit?.id ? u : undefined;
    case 'avatarsNearby': return u.avatar && cells.some((c0) => nearby(c0).includes(u.c)) ? u : undefined;
  }
}
/** Mask of Mayhem: "Whenever a nearby minion can attack, it must." The first of the turn player's minions near one that has an attack open. */
function forcedAttack(s: GameState, p: PlayerId): { by: Unit; card: string } | null {
  if (s.phase !== 'main' || s.pending || s.queue?.length) return null;
  if (poolHasKw(s, 'Must attack units') || poolHasKw(s, 'Enemies must attack it')) for (const u of Object.values(s.units)) {
    if (u.owner !== p || u.avatar || u.tapped || !canAct(s, u).ok) continue; const self = has(s, u, 'Must attack units');
    for (const [, path] of reach(s, u)) { const at = path.length ? path[path.length - 1] : { c: u.c, r: u.r };
      for (const t of attackTargets(s, u, at)) { const tu = t.unit ? s.units[t.unit] : undefined; if (!tu) continue;
        if ((self || (!isDisabled(s, tu) && unitCard(s, tu).effects.some((e) => e.keyword === 'Enemies must attack it'))) && check(s, { t: 'move', unit: u.id, path, attack: t }).ok) return { by: u, card: self ? 'its own text' : unitCard(s, tu).name }; } }
  }
  if (!poolHasKw(s, 'Nearby minions must attack')) return null;
  const masks = realmCards(s).filter((x) => x.d.effects.some((e) => e.on === 'static' && e.keyword === 'Nearby minions must attack'));
  for (const m of masks) for (const u of Object.values(s.units)) {
    if (u.owner !== p || u.avatar || u.tapped || !m.cells.some((c0) => nearby(c0).includes(u.c)) || !canAct(s, u).ok) continue;
    for (const [, path] of reach(s, u)) { const at = path.length ? path[path.length - 1] : { c: u.c, r: u.r };
      for (const t of attackTargets(s, u, at)) if (check(s, { t: 'move', unit: u.id, path, attack: t }).ok) return { by: u, card: m.d.name }; }
  }
  return null;
}
/** Two units fight each other where they stand: each strikes the other at once (Instigator Imp, Lord of Lies). */
function brawl(s: GameState, a: Unit, b: Unit) {
  const da = power(s, a), db = power(s, b); const la = has(s, a, 'Lethal'), lb = has(s, b, 'Lethal');
  log(s, `${unitCard(s, a).name} strikes ${unitCard(s, b).name} for ${da}; ${unitCard(s, b).name} strikes back for ${db}.`, null);
  damageUnit(s, b, da, la && !b.avatar, { unit: a }); damageUnit(s, a, db, lb && !a.avatar, { unit: b });
}
/** A site has just been played to square c by player p: what other sites do about it. */
function sitePlayed(s: GameState, c: number, p: PlayerId) {
  const st = s.sites[c]; if (!st?.inst) return;
  if (cardOf(s, st.trap ?? st.inst).effects.some((e) => e.keyword === "Enters under the opponent's control")) { st.owner = other(p); log(s, `${cardOf(s, st.inst).name} enters under ${pname(other(p))}'s control.`, null); }
  if (poolHasKw(s, 'Bones rise beside it')) for (const b of orthAdjacent(c)) { const o = s.sites[b]; if (!o?.inst || o.owner === null || o.trap || siteSilenced(s, b) || !cardOf(s, o.inst).effects.some((e) => e.keyword === 'Bones rise beside it')) continue;
    const tok = Object.values(s.cards).find((x) => x.name === 'Skeleton'); if (!tok) { log(s, `${cardOf(s, o.inst).name}: the Skeleton token is not in the card pool; summon it by hand.`, o.owner); continue; }
    const inst = `${o.owner}tok${s.nextId}`; s.inst[inst] = tok.id; const id = `u${s.nextId++}`; s.units[id] = { id, inst, owner: o.owner, c, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: false }; log(s, `${cardOf(s, o.inst).name} summons a Skeleton token at the new site.`, o.owner); }
  if (poolHasKw(s, 'Curses sites played nearby')) for (const b of nearby(c)) { const o = s.sites[b]; if (b === c || !o?.inst || o.trap || siteSilenced(s, b)) continue; const e = cardOf(s, o.inst).effects.find((x) => x.keyword === 'Curses sites played nearby'); if (!e || st.owner === null) continue; log(s, `${cardOf(s, o.inst).name}: ${pname(st.owner)} loses ${e.n ?? 2} life.`, null); loseLife(s, st.owner, e.n ?? 2); }
}
/** Mordric Druids: "Whenever you lose life due to an undefended attack nearby, the attacker's controller also loses that much life." */
function undefendedLoss(s: GameState, attacker: Unit, victim: PlayerId, at: number, n: number) {
  if (n <= 0 || !poolHasKw(s, 'Returns undefended life loss')) return;
  for (const x of Object.values(s.units)) if (x.owner === victim && !isDisabled(s, x) && nearby(x.c).includes(at) && unitCard(s, x).effects.some((e) => e.keyword === 'Returns undefended life loss')) { log(s, `${unitCard(s, x).name}: ${pname(attacker.owner)} also loses ${n} life.`, null); loseLife(s, attacker.owner, n); }
}
/** Lance (the artifact): "Bearer's next strike against units deals +1 damage and strikes first, then Lance breaks." */
function lanceArtifact(s: GameState, from: Unit, to: Unit): boolean {
  void to; const m = s.perms.find((x) => x.carrier === from.id && cardOf(s, x.inst).effects.some((e) => e.keyword === 'Lance artifact')); if (!m) return false;
  s.perms.splice(s.perms.indexOf(m), 1); s.players[Number(m.inst[0]) as PlayerId].cemetery.push(m.inst); log(s, `${unitCard(s, from).name} strikes with ${cardOf(s, m.inst).name}: +1 damage, first; it breaks.`, from.owner); return true;
}
let attackFirstTarget: string | undefined; // the unit an attack was declared against
let siteRedirect: string | undefined; // City of Souls: the unit an attacker sends the site's damage to
function fight(s: GameState, attackerId: string, enemyIds: string[], siteOwner: PlayerId | null, split?: Record<string, number>) {
  const a = s.units[attackerId]; if (!a) return;
  a.stealthLost = true, a.acted = s.turn;
  if (!enemyIds.length) {
    if (siteOwner !== null) {
      const st = s.sites[a.c];
      if (siteRedirect && s.units[siteRedirect] && st?.inst && !siteSilenced(s, a.c) && cardOf(s, st.inst).effects.some((e) => e.keyword === 'Enemies may redirect its damage' && needMet(s, siteOwner, e))) { const v = s.units[siteRedirect]; log(s, `${unitCard(s, a).name} strikes the site; the damage is sent to ${unitCard(s, v).name}.`, a.owner); damageUnit(s, v, power(s, a), false, { unit: a, card: cardOf(s, st.inst) }); return; }
      if (st?.ward) { st.ward = false; log(s, `${unitCard(s, a).name} strikes the site; its Ward breaks and prevents the damage.`, a.owner); }
      else { const boost = poolHasKw(s, 'Allies hit sites harder') ? Object.values(s.units).filter((x) => x.id !== a.id && x.owner === a.owner && !isDisabled(s, x)).map((x) => unitCard(s, x).effects.find((e) => e.keyword === 'Allies hit sites harder')?.n ?? 0).reduce((t, k) => t + k, 0) : 0;
        const dmg = power(s, a) + boost; const at = a.c;
        log(s, `${unitCard(s, a).name} strikes the site${boost ? ` (+${boost})` : ''}.`, a.owner); hitSite(s, at, siteOwner, dmg, true, a);
        undefendedLoss(s, a, siteOwner, at, dmg);
        if (has(s, a, 'Destroys sites it strikes') && s.sites[at]?.inst && !siteFixed(s, at)) { const st2 = s.sites[at]!; s.players[Number(st2.inst![0]) as PlayerId].cemetery.push(st2.trap ?? st2.inst!); log(s, `${unitCard(s, a).name} destroys ${cardOf(s, st2.inst!).name} and the other minions there.`, a.owner); s.sites[at] = { inst: null, owner: null };
          for (const v of Object.values(s.units)) if (!v.avatar && v.id !== a.id && v.c === at) killUnit(s, v); } }
    }
    return;
  }
  type Strike = { from: Unit; to: Unit; dmg: number; lethal: boolean; first: boolean };
  const strikes: Strike[] = [];
  const mk = (from: Unit, to: Unit) => {
    if (isDisabled(s, from)) return;
    const art = lanceArtifact(s, from, to); const lance = from.lance || art; from.lance = false; from.stealthLost = true, from.acted = s.turn;
    strikes.push({ from, to, dmg: power(s, from) + (lance ? 1 : 0) + strikeBonus(s, from, to), lethal: has(s, from, 'Lethal') || (has(s, from, 'Lethal to Evil') && isEvilFor(s, to, from.owner)), first: lance || has(s, from, 'Strikes first') || !!from.mods?.some((m) => m.kw === `Strikes first vs ${to.id}`) });
  };
  // Rulebook p23 "Multiple Combatants" / Codex "Fight": the attacker's controller divides its single strike among
  // the enemies (some may get 0). With one enemy it all goes there; with several the player chose (`split`).
  if (!isDisabled(s, a)) {
    const art = enemyIds.some((id) => s.units[id] && lanceArtifact(s, a, s.units[id])); if (art) a.lance = true;
    const lance = a.lance || has(s, a, 'Strikes first while attacking') || has(s, a, 'Strikes first');
    const twinOf = (f: Unit) => !!a.mods?.some((m) => m.kw === `Strikes first vs ${f.id}`);
    const lethal = has(s, a, 'Lethal');
    const give = enemyIds.length === 1 ? { [enemyIds[0]]: strikeOf(s, a) } : split ?? autoSplit(s, a.id, enemyIds);
    a.lance = false;
    for (const id of enemyIds) { const f = s.units[id]; if (f && give[id]) strikes.push({ from: a, to: f, dmg: give[id] + strikeBonus(s, a, f), lethal: lethal || (has(s, a, 'Lethal to Evil') && isEvilFor(s, f, a.owner)), first: lance || twinOf(f) }); }
  }
  for (const id of enemyIds) { const dfn = s.units[id]; if (dfn && has(s, dfn, "Doesn't strike back while defending")) { log(s, `${unitCard(s, dfn).name} does not strike back.`, dfn.owner); continue; } mk(dfn, a); }
  for (const pass of [true, false]) {
    const batch = strikes.filter((x) => x.first === pass && s.units[x.from.id]);
    const wardHit = new Set<string>(); // Codex: all simultaneous damage to a warded unit is prevented when the Ward breaks
    for (const x of batch) {
      if (!s.units[x.to.id] && !x.to.avatar) continue;
      if (wardHit.has(x.to.id)) { log(s, `${unitCard(s, x.from).name}'s strike on ${unitCard(s, x.to).name} is prevented.`, x.from.owner); continue; }
      if (warded(s, x.to) && x.dmg > 0) wardHit.add(x.to.id);
      log(s, `${unitCard(s, x.from).name} strikes ${unitCard(s, x.to).name} for ${x.dmg}.`, x.from.owner);
      const undead = unitCard(s, x.to).subtypes.some((t) => /^undead$/i.test(t));
      const room = x.to.avatar ? Infinity : defenseOf(s, x.to) - x.to.damage; const lifeWas = s.players[x.to.owner].life;
      damageUnit(s, x.to, x.dmg, x.lethal && !x.to.avatar && !has(s, x.to, 'Immune to Lethal'), { unit: x.from });
      if (x.from.id === a.id && x.dmg > room && s.units[a.id] && has(s, a, 'Tramples its site')) { const st = s.sites[a.c]; if (st?.inst && st.owner !== null && st.owner !== a.owner) { log(s, `${unitCard(s, a).name}'s excess ${x.dmg - room} damage goes to the site.`, a.owner); hitSite(s, a.c, st.owner, x.dmg - room, false, a); } }
      if (x.from.id === a.id && x.to.avatar && enemyIds.length === 1) undefendedLoss(s, a, x.to.owner, x.to.c, lifeWas - s.players[x.to.owner].life);
      if (undead && s.units[x.from.id] && has(s, x.from, 'Untaps after striking Undead')) { s.units[x.from.id].tapped = false; log(s, `${unitCard(s, x.from).name} untaps after striking Undead.`, x.from.owner); }
      if ((s.phase as string) === 'over') return;
    }
  }
  // after the fight
  for (const u of [a, ...enemyIds.map((id) => s.units[id])]) if (u && s.units[u.id]) { if (u.foughtTurn !== s.turn && has(s, u, 'Untaps after its first fight each turn')) { u.tapped = false; log(s, `${unitCard(s, u).name} untaps after its first fight this turn.`, u.owner); } u.foughtTurn = s.turn; }
  if (s.units[a.id] && attackFirstTarget && has(s, a, 'Untaps after attacking a weaker minion')) { const t = s.units[attackFirstTarget]; const tc = t ? unitCard(s, t) : s.hist?.slice().reverse().find((h) => h.k === 'death' && h.unit === attackFirstTarget)?.card ? s.cards[s.hist!.slice().reverse().find((h) => h.k === 'death' && h.unit === attackFirstTarget)!.card!] : undefined;
    if (tc && tc.type === 'Minion' && tc.attack < power(s, a)) { a.tapped = false; log(s, `${unitCard(s, a).name} untaps: its target was weaker.`, a.owner); } }
  if (poolHasKw(s, 'Strikes what allies attack nearby')) for (const id of enemyIds) { const foe = s.units[id]; if (!foe) continue;
    for (const k of Object.values(s.units)) if (s.units[foe.id] && k.id !== a.id && k.owner === a.owner && !isDisabled(s, k) && has(s, k, 'Strikes what allies attack nearby') && sameRegion(s, k, foe) && [k.c, ...orthAdjacent(k.c)].includes(foe.c)) { const keep = k.stealthLost; log(s, `${unitCard(s, k).name} strikes ${unitCard(s, foe).name} afterwards for ${power(s, k)}.`, k.owner); damageUnit(s, foe, power(s, k), has(s, k, 'Lethal'), { unit: k }); if (s.units[k.id]) k.stealthLost = keep; } }
}

// ---------- legality ----------
/** A site from hand is played to square c: a Trap goes face down, a Ward site is warded, +1 mana, its Genesis happens. Who pays for it (the Avatar's tap, a free site, a Genesis) is the caller's business. */
function placeHandSite(s: GameState, p: PlayerId, inst: string, c: number): void {
  const pl = s.players[p];
  pl.hand.splice(pl.hand.indexOf(inst), 1);
  if (isTrap(cardOf(s, inst))) { const face = `${p}trapface${s.nextId++}`; s.inst[face] = trapFace(s, cardOf(s, inst)); s.sites[c] = { inst: face, owner: p, trap: inst }; }
  else s.sites[c] = { inst: inst, owner: p, ...(cardOf(s, inst).keywords.includes('Ward') ? { ward: true } : {}) };
  const shown = s.sites[c]!.inst!; // a trap shows only its draft face
  log(s, s.sites[c]!.trap ? `${pname(p)} plays a site face down: it counts as ${cardOf(s, shown).name} until it is sprung (+1 mana).` : `${pname(p)} plays ${cardOf(s, inst).name} (+1 mana).`); // the +1 comes from followMana below
  (s.players[p].cast ??= { turn: s.turn, ids: [] }); if (s.players[p].cast!.turn !== s.turn) s.players[p].cast = { turn: s.turn, ids: [] };
  s.players[p].cast!.ids.push('site:' + s.inst[shown]);
  note(s, { k: 'site', p, c: c, card: s.inst[shown] }); sitePlayed(s, c, p);
  if (cardOf(s, shown).thresholds.earth > 0 && poolHasKw(s, 'Rises on earth sites')) for (const z of pl.cemetery.filter((i) => cardOf(s, i).effects.some((e) => e.keyword === 'Rises on earth sites'))) { pl.cemetery.splice(pl.cemetery.indexOf(z), 1); const zid = `u${s.nextId++}`; s.units[zid] = { id: zid, inst: z, owner: p, c: c, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: false }; log(s, `${cardOf(s, z).name} rises from the cemetery to the new site.`, p); }
  fire(s, shown, 'genesis', p, { c: c, r: 'surface' }, { site: c });
}

function siteCells(s: GameState, p: PlayerId): number[] {
  const mine = sitesOf(s, p);
  const open = (c: number) => (!s.sites[c] || !s.sites[c]!.inst) && !siteMark(s, c, 'No sites here');
  if (mine.length) { const set = new Set<number>(); for (const c of mine) for (const n of orthAdjacent(c)) if (open(n)) set.add(n); return [...set]; }
  const av = s.units[s.players[p].avatar];
  if (open(av.c)) return [av.c];
  const [ax, ay] = xy(av.c);
  const dist = (c: number) => Math.abs(xy(c)[0] - ax) + Math.abs(xy(c)[1] - ay);
  const cands = [...Array(CELLS).keys()].filter(open);
  const best = Math.min(...cands.map(dist));
  return cands.filter((c) => dist(c) === best);
}
/** What a spell costs right now: its printed cost less "Costs (N) less to cast if …" (Codex "Cost": never below 0). */
function costlyCards(s: GameState): boolean { let costly = costCache.get(s.cards); if (costly === undefined) { costly = Object.values(s.cards).some((x) => x.effects.some((e) => e.castCost || e.castTo)); costCache.set(s.cards, costly); } return costly; }
const knightly = (d: CardDef) => d.type === 'Minion' && (d.subtypes.some((x) => /^knight$/i.test(x)) || /^(sir|dame) /i.test(d.name));
const elsOf = (d: CardDef) => ELEMENTS.filter((e) => d.thresholds[e] > 0);
function spellFits(k: SpellFilter, d: CardDef): boolean {
  if (d.type === 'Site' || d.type === 'Avatar') return false;
  if (k.minion && d.type !== 'Minion') return false;
  if (k.type && !k.type.includes(d.type)) return false;
  if (k.rarity && !k.rarity.includes(d.rarity ?? '')) return false;
  if (k.sub && !k.sub.some((x) => d.subtypes.some((y) => y.toLowerCase() === x.toLowerCase()))) return false;
  if (k.evil && !evilCard(d)) return false;
  if (k.elem && !(d.thresholds[k.elem] > 0)) return false;
  if (k.knightly && !knightly(d)) return false;
  if (k.maxPower !== undefined && !(d.type === 'Minion' && d.attack <= k.maxPower)) return false;
  return true;
}
interface RealmCard { d: CardDef; p: PlayerId; cells: number[]; bearer?: string; unit?: Unit; aura?: boolean; site?: boolean }
/** Cards in the realm whose always-on text is working: sites that are not silenced, units that are not disabled, artifacts and auras. */
function realmCards(s: GameState): RealmCard[] {
  if (frozen === s && frozenRealm) return frozenRealm;
  const out: RealmCard[] = [];
  for (let c = 0; c < CELLS; c++) { const st = s.sites[c]; if (st?.inst && st.owner !== null && !st.trap && !siteSilenced(s, c)) out.push({ d: cardOf(s, st.inst), p: st.owner, cells: [c], site: true }); }
  for (const u of Object.values(s.units)) if (!isDisabled(s, u) && !silenced(s, u)) out.push({ d: unitCard(s, u), p: u.owner, cells: [u.c], unit: u });
  for (const m of s.perms) if (!permOff(s, m)) out.push({ d: cardOf(s, m.inst), p: m.owner, cells: permCells(s, m), ...(m.carrier ? { bearer: m.carrier } : {}), ...(m.kind === 'aura' ? { aura: true } : {}) });
  if (frozen === s) frozenRealm = out;
  return out;
}
/** Does a "may cast … here / to affected sites" text (or its `block`) cover player p casting to square `at`? */
function castToReaches(s: GameState, t: NonNullable<Effect['castTo']>, x: RealmCard, p: PlayerId, at: number): boolean {
  if (t.who === 'you' ? x.p !== p : t.who === 'opponent' ? x.p === p : false) return false;
  if (t.block === 'hereAndFront') return x.cells.includes(at) || forwardCells({ c: x.cells[0], owner: x.p }, 1).includes(at);
  if (t.reach === 'affected') return !!x.aura && x.cells.includes(at) && !!s.sites[at]?.inst;
  return x.cells.includes(at);
}
const modFits = (s: GameState, m: CostMod, p: PlayerId, d: CardDef, at?: number, caster?: Unit) => spellFits(m, d)
  && (m.turn === undefined || m.turn === s.turn) && (!m.theirTurn || (s.active === p && s.turn > (m.after ?? 0)))
  && (!m.by || caster?.id === m.by) && (!m.anyEl || elsOf(d).length > 0) && (m.at === undefined || at === m.at);
/** What casting card d costs player p right now, cast to square `at` by `caster`: mana (or life), and whether threshold is waived. */
export function spellTerms(s: GameState, p: PlayerId, d: CardDef, at?: number, caster?: Unit): { cost: number; noThreshold: boolean; life: boolean; once: CostMod[] } {
  let c = d.cost; let noThreshold = false, life = false, zero = false; const once: CostMod[] = []; let alt: number | undefined;
  for (const e of d.effects) if (e.op === 'castRule' && e.feed && curFeed?.d === d.id) { const f = feedOf(s, p, e, curFeed); c -= e.feed.n * (f.units.length + f.cards.length); }
  const byDiscard = d.effects.some((e) => e.op === 'castRule' && e.orDiscard) && curFeed?.d === d.id && curFeed.ch?.alt === 1 && s.players[p].hand.some((k) => k !== curFeed!.inst); // Aramos Mercenaries
  for (const e of d.effects) if (e.op === 'castRule' && e.costIs === 'x') c = curFeed?.d === d.id ? Math.max(0, curFeed.ch?.n ?? 0) : 0; // X costs X
  for (const e of d.effects) if (e.op === 'castRule' && e.costIs === 'lifeDiff') c = Math.abs(s.players[p].life - s.players[(1 - p) as PlayerId].life);
  for (const e of d.effects) if (e.op === 'castRule' && e.less2 && condHolds(s, e.when, p, null)) c -= e.less2;
  for (const e of d.effects) if (e.op === 'castRule' && e.lessPer && at !== undefined) {
    const k = e.lessPer.kind === 'unitsAdjacent' ? Object.values(s.units).filter((u) => orthAdjacent(at).includes(u.c)).length
      : Object.values(s.units).filter((u) => u.owner !== p && bodyOfKind(s, at, 'water').includes(u.c)).length;
    c -= e.lessPer.n * k;
  }
  const costly = costlyCards(s);
  if (costly && d.type !== 'Site' && d.type !== 'Avatar') for (const x of realmCards(s)) for (const e of x.d.effects) {
    if (e.on !== 'static' || !needMet(s, x.p, e)) continue;
    const k = e.castCost;
    if (k && spellFits(k, d)) {
      let ok = k.reach === 'all' ? true : k.reach === 'you' ? x.p === p : k.reach === 'here' ? at !== undefined && x.cells.includes(at) && (!!k.anyone || x.p === p)
        : k.reach === 'nearby' ? at !== undefined && x.p === p && x.cells.some((c0) => nearby(c0).includes(at))
        : k.reach === 'nearbyCaster' ? !!caster && x.cells.some((c0) => nearby(c0).includes(caster.c)) : !!caster && x.bearer === caster.id;
      if (ok && k.first === 'turn' && happened(s, 'cast').some((h) => h.p === p && !!h.card && spellFits(k, s.cards[h.card]))) ok = false;
      if (ok && k.first === 'element') { const done = new Set(happened(s, 'cast').filter((h) => h.unit === caster!.id && h.card).flatMap((h) => elsOf(s.cards[h.card!]))); if (!elsOf(d).some((el) => !done.has(el))) ok = false; }
      if (ok && condHolds(s, e.when, x.p, { c: x.cells[0], r: 'surface' })) { if (k.set !== undefined) alt = Math.min(alt ?? 99, k.set); else { c -= k.n; if (k.noThreshold) noThreshold = true; } }
    }
    const t = e.castTo;
    if (t && !t.block && at !== undefined && spellFits(t, d) && castToReaches(s, t, x, p, at)) { c -= t.less ?? 0; if (t.noThreshold) noThreshold = true; }
  }
  if (at !== undefined && s.players[p].portals?.includes(at) && d.type === 'Minion' && s.players[p].portalTurn !== s.turn) c -= 1; // Harbinger
  const dc = s.players[p].discount; if (dc && dc.turn === s.turn && at === dc.c && discounted(dc, d)) { c -= dc.n; noThreshold = true; } // Den of Evil
  for (const m of s.players[p].costMods ?? []) if (modFits(s, m, p, d, at, caster)) { c -= m.n ?? 0; if (m.zero) zero = true; if (m.life) life = true; if (m.noThreshold) noThreshold = true; if (m.once) once.push(m); }
  if (zero || byDiscard) c = 0;
  if (curOffer && cardOf(s, curOffer.inst).id === d.id) { c -= curOffer.less ?? 0; if (curOffer.free) zero = true; if (curOffer.noThreshold || curOffer.free) noThreshold = true; if (zero) c = 0; }
  if (alt !== undefined) { const th = thresholdOf(s, p); const met = noThreshold || ELEMENTS.every((el) => th[el] >= d.thresholds[el]); if (!met || alt < c) { c = alt; noThreshold = true; } }
  return { cost: Math.max(0, c), noThreshold, life, once };
}
export function costOf(s: GameState, p: PlayerId, d: CardDef, at?: number, caster?: Unit): number { return spellTerms(s, p, d, at, caster).cost; }
const castRules = (d: CardDef) => d.effects.filter((e) => e.op === 'castRule');
/** Where magic is measured from: your spellcasters, plus allies when the card says "May be cast by any ally". */
/** Who may cast card d (rulebook p17: a spell is cast by a Spellcaster you control, from its location): your
 *  spellcasters that can cast it, plus allies when the card says "May be cast by any ally". Avatar first. */
export function castersFor(s: GameState, p: PlayerId, d: CardDef): Unit[] {
  if (curOffer?.by && s.units[curOffer.by] && cardOf(s, curOffer.inst).id === d.id) return [s.units[curOffer.by]]; // "Bearer may cast …": that unit casts it
  const by = castRules(d).find((e) => e.byAlly);
  const extra = by ? Object.values(s.units).filter((u) => u.owner === p && !isDisabled(s, u) && (!by.bySub?.length || by.bySub.some((x) => unitCard(s, u).subtypes.some((y) => y.toLowerCase() === x.toLowerCase())))) : [];
  const all = [...spellcasters(s, p, d), ...extra];
  return all.filter((u, i) => all.indexOf(u) === i).sort((a, b) => Number(b.avatar) - Number(a.avatar));
}
function castOrigins(s: GameState, p: PlayerId, d: CardDef, caster?: string): Loc[] {
  if (curOffer?.perm && cardOf(s, curOffer.inst).id === d.id) { const m = s.perms.find((x) => x.id === curOffer!.perm); return m ? [{ c: m.c, r: 'surface' }] : []; }
  return castersFor(s, p, d).filter((u) => !caster || u.id === caster).map((u) => ({ c: u.c, r: u.r }));
}
/** The spellcaster a cast uses: the one chosen, else the first (Avatar first) from which its choices are legal. */
function casterFor(s: GameState, p: PlayerId, d: CardDef, idx: number[], ch: (Choice | null)[], chosen?: string, at?: number): Unit | undefined {
  const all = castersFor(s, p, d);
  if (chosen) return all.find((u) => u.id === chosen);
  // unless one is named, the caster it is cheapest for (a bearer's discount, a nearby surcharge); the Avatar on a tie
  const cheap = all.length > 1 && (costCache.get(s.cards) || s.players[p].costMods?.length) ? [...all].sort((a, b) => spellTerms(s, p, d, at, a).cost - spellTerms(s, p, d, at, b).cost) : all;
  if (d.type !== 'Magic') return cheap.find((u) => affordable(s, p, d, at, u).ok) ?? cheap[0];
  return cheap.find((u) => checkChoices(s, p, d, idx, ch, [{ c: u.c, r: u.r }]).ok && affordable(s, p, d, at, u).ok) ?? cheap.find((u) => checkChoices(s, p, d, idx, ch, [{ c: u.c, r: u.r }]).ok) ?? cheap[0];
}
const discounted = (dc: { sub?: string }, d: CardDef) => (dc.sub ? d.type === 'Minion' && d.subtypes.some((x) => x.toLowerCase() === dc.sub!.toLowerCase()) : evilCard(d));
/** Which card from hand may a transform bring in: the ability's own card, or any of a kind (Sinister Pond: "into Evil"). */
export function transformCardOk(s: GameState, d: CardDef, e: Effect, card: string): boolean {
  const nd = cardOf(s, card); if (nd.type !== 'Minion') return false;
  if (e.intoSub) return /^evil$/i.test(e.intoSub) ? evilCard(nd) || nd.subtypes.some((x) => /^evil$/i.test(x)) : nd.subtypes.some((x) => x.toLowerCase() === e.intoSub!.toLowerCase());
  return nd.name === d.name;
}
const evilCard = (d: CardDef) => d.type === 'Minion' && d.subtypes.some((x) => /^(undead|demon|monster)$/i.test(x));
function affordable(s: GameState, p: PlayerId, d: CardDef, at?: number, caster?: Unit): Check {
  const { cost, noThreshold, life } = spellTerms(s, p, d, at, caster);
  if (life) { if (s.players[p].deathsDoor || s.players[p].life < cost) return { ok: false, reason: `${d.name} costs ${cost} life this time and you have ${s.players[p].life}.`, keyword: 'Cost' }; }
  else if (s.players[p].mana < cost) return { ok: false, reason: `${d.name} costs ${cost} mana${cost !== d.cost ? ` (${d.cost} printed)` : ''} and you have ${Math.max(0, s.players[p].mana)}. Sites give 1 mana each at the start of your turn.`, keyword: 'Mana' };
  const t = thresholdOf(s, p);
  if (!noThreshold) for (const e of ELEMENTS) if (t[e] < d.thresholds[e]) return { ok: false, reason: `${d.name} needs ${d.thresholds[e]} ${e} threshold and your sites provide ${t[e]}. Threshold is counted from the element symbols on sites you control; it is not spent.`, keyword: 'Threshold' };
  return { ok: true };
}
const no = (reason: string, keyword?: string): Check => ({ ok: false, reason, keyword });

/** While a read-only question about state `s` is being answered (check, legalActions), what is worked out about the realm can be kept. */
let frozen: GameState | null = null; let frozenRealm: RealmCard[] | null = null;
/** Run a query that only reads `s` with the per-pass memos on (see check / legalActions). */
export function readFrozen<T>(s: GameState, f: () => T): T {
  if (frozen === s) return f();
  const was = frozen, wasR = frozenRealm, wasB = bonusMemo; frozen = s; frozenRealm = null; bonusMemo = null; siteMemo = null; srcMemo = null; thMemo = null; realmSilMemo = null;
  try { return f(); } finally { frozen = was; frozenRealm = wasR; bonusMemo = wasB; }
}
export function check(s: GameState, a: Action): Check {
  if (a.t === 'cast' && a.as === 'spirit') { const p0 = actor(s); const pl = s.players[p0]; const d0 = cardOf(s, a.inst); // Animist
    if (!animist(s, p0) || !pl.hand.includes(a.inst) || d0.type !== 'Magic') return { ok: false, reason: 'Only a magic in your hand, with the Animist as your Avatar.' };
    const sp = spiritOf(d0); const { as: _as, ...rest } = a; return check({ ...s, cards: { ...s.cards, [sp.id]: sp }, inst: { ...s.inst, [a.inst]: sp.id } }, rest); }
  if (a.t === 'cast' && a.as) { const pl = s.players[actor(s)]; const fb = fireballFor(s); const d0 = cardOf(s, a.inst); // Avatar of Fire
    if (pl.fireballs !== s.turn || !fb || a.as !== fb.id || !pl.hand.includes(a.inst) || d0.type !== 'Site' || !(d0.thresholds.fire > 0)) return { ok: false, reason: 'Only a fire site in hand, on the turn your Avatar of Fire made them Fireballs.' };
    const { as: _as, ...rest } = a; return check({ ...s, inst: { ...s.inst, [a.inst]: fb.id } }, rest); }
  const wasF = curFeed; curFeed = feedFor(s, a); try { return check1(s, a); } finally { curFeed = wasF; }
}
function check1(s: GameState, a: Action): Check {
  const wasO = curOffer; curOffer = a.t === 'cast' && s.phase !== 'over' && (s.offers?.length || poolHasTop(s)) ? offerFor(s, actor(s), a.inst) : undefined;
  if (frozen === s) { try { return check0(s, a); } finally { curOffer = wasO; } }
  const was = frozen, wasR = frozenRealm, wasB = bonusMemo; frozen = s; frozenRealm = null; bonusMemo = null; siteMemo = null; srcMemo = null; thMemo = null; realmSilMemo = null;
  try { return check0(s, a); } finally { frozen = was; frozenRealm = wasR; bonusMemo = wasB; curOffer = wasO; }
}
function check0(s: GameState, a: Action): Check {
  if (s.phase === 'over') return no('The game is over.');
  const p = actor(s);
  const pl = s.players[p];
  if (a.t === 'manual') return s.pending ? no('Resolve the pending defend or intercept first.', 'Defend') : { ok: true };
  if (!s.pending && s.queue?.length) {
    if (a.t !== 'trigger') return no(`${pname(s.queue[0].by)} must first resolve ${cardOf(s, s.queue[0].inst).name}'s triggered ability.`, 'Triggered ability');
    let at = 0;
    if (a.id) { // only one of the same player's abilities waiting together at the front of the queue
      at = s.queue.findIndex((x) => x.id === a.id);
      if (at < 0 || s.queue.slice(0, at + 1).some((x) => x.by !== s.queue![0].by)) return no('That ability is not next on the storyline.', 'Storyline');
    }
    if (a.skip) return s.queue[at].shots ? no('Every projectile is shot: choose what this one hits.', 'Projectile') : { ok: true };
    const q = s.queue[at]; const d = cardOf(s, q.inst);
    const self = q.src && 'unit' in q.src ? q.src.unit : undefined;
    const wasS = fitSubj; fitSubj = q.subject;
    try { return checkChoices(s, q.by, d, q.fx, a.choices ?? [], q.loc ? [q.loc] : casterOrigins(s, q.by), self); } finally { fitSubj = wasS; }
  }
  if (a.t === 'trigger') return no('There is no triggered ability waiting.');
  if (s.pending?.kind === 'allocate') {
    if (a.t !== 'allocate') return no(`${pname(s.pending.by)} must first split ${unitCard(s, s.units[s.pending.attacker]).name}'s damage among the enemies in the fight.`, 'Fight');
    const foes = (s.pending.foes ?? []).filter((id) => s.units[id]); if (!s.units[s.pending.attacker]) return { ok: true }; const total = strikeOf(s, s.units[s.pending.attacker]);
    if (Object.keys(a.split).some((id) => !foes.includes(id))) return no('Damage can only go to the enemies in this fight.', 'Fight');
    if (Object.values(a.split).some((n) => !Number.isInteger(n) || n < 0)) return no('Each share is a whole number from 0 up.', 'Fight');
    const sum = Object.values(a.split).reduce((x, y) => x + y, 0);
    if (sum !== total) return no(`The shares must add up to the strike: ${total} damage (now ${sum}).`, 'Fight');
    return { ok: true };
  }
  if (a.t === 'allocate') return no('There is no fight waiting for its damage to be split.');
  if (s.pending) {
    if (a.t !== 'respond') return no(`${pname(s.pending.by)} must choose whether to ${s.pending.kind} first.`, s.pending.kind === 'defend' ? 'Defend' : 'Intercept');
    const ok = responders(s);
    for (const id of a.units) if (!ok.includes(id)) return no('That unit cannot respond: it must be untapped, not disabled, and able to reach the fight.', 'Defend');
    if (a.evade || a.boost) {
      const pd = s.pending; if (pd.kind !== 'defend') return no('Only an attack can be evaded or answered with a spell.', 'Defend');
      const t = pd.target?.unit ? s.units[pd.target.unit] : undefined;
      if (a.evade) {
        if (a.units.length) return no('A unit that evades the attack is not also defended.', 'Defend');
        if (!t || t.owner !== pd.by || isDisabled(s, t)) return no('Only an attacked ally that is not disabled can evade.', 'Defend');
        if (a.evade.inst && (!reactionCards(s, pd.by, 'attacked').includes(a.evade.inst) || a.evade.how !== 'step')) return no('That spell is not in your hand, or is not cast when an ally is attacked.', 'Defend');
        if (a.evade.how === 'teleport' && !has(s, t, 'Evades by teleport')) return no(`${unitCard(s, t).name} can't teleport away from attacks.`, 'Defend');
        if (a.evade.how === 'step' && !a.evade.inst) return no('Stepping away from an attack needs a spell that allows it.', 'Defend');
        if (a.evade.how === 'bounce' && !rescuer(s, t)) return no('No stronger ally here can send it back to hand.', 'Defend');
        if (a.evade.how !== 'bounce' && (a.evade.to === undefined || !evadeCells(s, a.evade.how, t).includes(a.evade.to))) return no('It cannot get to that location.', 'Defend');
      }
      if (a.boost && (!a.units.includes(a.boost.unit) || !reactionCards(s, pd.by, 'defends').includes(a.boost.inst))) return no('That spell is cast on one of the defenders, from your hand.', 'Defend');
    }
    if (a.units.length === 1 && s.pending.kind === 'defend' && poolHasKw(s, "Enemies can't defend alone") && Object.values(s.units).some((x) => x.owner !== s.pending!.by && !isDisabled(s, x) && unitCard(s, x).effects.some((e) => e.keyword === "Enemies can't defend alone"))) return no("Enemies of the Lord of Fear can't defend alone: send two or more defenders, or none.");
    return { ok: true };
  }
  if (a.t === 'respond') return no('There is nothing to respond to.');
  if (s.phase === 'mulligan') {
    if (a.t !== 'mulligan') return no('Finish the mulligan first.', 'Setup');
    if (a.cards.length > 3) return no('A mulligan returns at most 3 cards.', 'Setup');
    if (a.cards.some((c) => !pl.hand.includes(c))) return no('Those cards are not in your hand.');
    return { ok: true };
  }
  if (s.phase === 'draw') {
    if (a.t !== 'draw') return no('Draw a card from your spellbook or atlas first: every turn starts with a draw (except the first player\'s first turn).', 'Start phase');
    // rulebook "Winning the Game": a player who attempts to draw from an empty deck loses. With both empty (a start-of-turn effect can empty them) the draw is still taken, and loses.
    if (!pl[a.deck].length && (pl.spellbook.length || pl.atlas.length)) return no(`Your ${a.deck} is empty. Drawing from an empty deck loses the game, so choose the other one.`, 'Winning');
    return { ok: true };
  }
  const avatar = s.units[pl.avatar];
  switch (a.t) {
    case 'endTurn': { const f = forcedAttack(s, p); if (f) return no(`${unitCard(s, f.by).name} can attack and must before the turn ends (${f.card}).`); return { ok: true }; }
    case 'drawSite':
      if (avatar.tapped) return no('Your Avatar is tapped. Its ability (tap: play or draw a site) can be used once per turn.', 'Avatar');
      if (!pl.atlas.length) return no('Your atlas is empty.');
      return { ok: true };
    case 'playSite': {
      const ersatz = !pl.hand.includes(a.inst) && ersatzOk(s, p, a.inst, a.c);
      if (!pl.hand.includes(a.inst) && !ersatz) return no('That card is not in your hand.');
      const d = cardOf(s, a.inst);
      if (d.type !== 'Site') return no(`${d.name} is not a site.`);
      const free = pl.freeSite?.turn === s.turn && (pl.freeSite.kind === 'water') === (d.thresholds.water > 0 || d.keywords.includes('Flood'));
      if (avatar.tapped && !free) return no('Your Avatar is tapped. Playing a site taps your Avatar, so it is one site per turn.', 'Site');
      const corner = allows(d, 'Play to any corner') && [0, 4, 15, 19].includes(a.c) && (!s.sites[a.c] || !s.sites[a.c]!.inst);
      const over = allows(d, 'Replaces your own site') && !!s.sites[a.c]?.inst && s.sites[a.c]!.owner === p && (s.sites[a.c]!.trap ?? s.sites[a.c]!.inst!).startsWith(String(p)); // Mirage: a site you own and control
      const heir = allows(d, 'Replaces an Elite or Unique site') && !!s.sites[a.c]?.inst && !s.sites[a.c]!.trap && ['Elite', 'Unique'].includes(cardOf(s, s.sites[a.c]!.inst!).rarity ?? '') && !siteFixed(s, a.c); // Heirloom Lost
      const babel = allows(d, 'Babel apex') && !!s.sites[a.c]?.inst && s.sites[a.c]!.owner === p && !s.sites[a.c]!.trap && allows(cardOf(s, s.sites[a.c]!.inst!), 'Babel base'); // The Tower of Babel
      if (a.dir) { if (!allows(d, 'Plays into a rift')) return no(`${d.name} can't pull the realm apart.`, 'Site'); if (Math.abs(a.dir[0]) + Math.abs(a.dir[1]) !== 1 || !pullLine(s, a.c, a.dir)) return no('That line can\'t be pulled apart there: it needs a void at its far end, and no fixed site in it.', 'Site');
        if (!(s.sites[a.c]?.owner === p || orthAdjacent(a.c).some((c0) => s.sites[c0]?.inst && s.sites[c0]!.owner === p))) return no('The rift must open next to a site you control.', 'Site'); { const why = edgeBlocks(s, d, a.c); if (why) return no(why, 'Site'); } return { ok: true }; } // Rift Valley
      if (!corner && !over && !ersatz && !heir && !babel && !siteCells(s, p).includes(a.c)) return no(sitesOf(s, p).length ? 'A site must go on a void or rubble square next to a site you control (not diagonally).' : "Your first site goes on your Avatar's square.", 'Site');
      { const why = edgeBlocks(s, d, a.c); if (why) return no(why, 'Site'); }
      return { ok: true };
    }
    case 'cast': {
      const fromCem = !pl.hand.includes(a.inst) && pl.cemetery.includes(a.inst);
      { const nm0 = cardOf(s, a.inst).name; if (s.players.some((q) => q.named === nm0)) return no(`${nm0} was named: it can't be cast until the naming player's next turn (Hyter Sprites).`); }
      if (curOffer?.perm) { const m = s.perms.find((x) => x.id === curOffer!.perm); const cd = cardOf(s, a.inst); const kinds = m ? cardOf(s, m.inst).effects.filter((e) => e.keyword?.startsWith('Spellcaster')).map((e) => e.keyword!) : [];
        if (!m) return no('The artifact that drew that spell is gone.');
        if (kinds.length && !kinds.some((k) => kindAllows(k, cd))) return no(`${cardOf(s, m.inst).name} can't cast ${cd.name}: it is a ${kinds.join(' / ').replace(/Spellcaster \((.+)\)/g, '$1 Spellcaster').replace(/\+/g, ' and ')}.`, 'Spellcaster');
        if (cd.type === 'Minion' && a.c !== m.c) return no(`Minions ${cardOf(s, m.inst).name} casts must be summoned where it is.`); }
      if (curOffer?.here !== undefined && cardOf(s, a.inst).type === 'Minion' && a.c !== curOffer.here) return no(`${cardOf(s, a.inst).name} must be summoned where ${curOffer.from} is.`);
      if (curOffer?.by && a.caster && a.caster !== curOffer.by) return no(`${curOffer.from} lets one unit cast it.`);
      if (!curOffer && !pl.hand.includes(a.inst) && !(fromCem && castRules(cardOf(s, a.inst)).some((e) => e.fromCemetery))) return no(fromCem ? `${cardOf(s, a.inst).name} cannot be cast from the cemetery.` : 'That card is not in your hand.', 'Casting spells');
      const d = cardOf(s, a.inst);
      { const rx = castRules(d).find((e) => e.reaction); if (rx) return no(`${d.name} is cast only ${rx.reaction === 'attacked' ? 'when an ally is attacked' : 'when an ally defends'}, as part of the answer to the attack.`, 'Defend'); }
      if (d.type === 'Site') return no('Sites are played with your Avatar ability, not cast.', 'Site');
      if (d.type === 'Avatar') return no('Avatars are not cast.');
      { const on0: Trigger = d.type === 'Magic' ? 'cast' : 'genesis'; const idx0 = effectsOn(d, on0); const at0 = d.type === 'Magic' ? undefined : a.c;
        const byCaster = costlyCards(s) || !!pl.costMods?.length; // who casts it only matters to the cost when some card says so
        const aff = affordable(s, p, d, at0, byCaster ? casterFor(s, p, d, idx0, choicesOf(d, idx0, a.choices, a.target), a.caster, at0) : undefined); if (!aff.ok) return aff; }
      for (const ce of d.effects) if (ce.isCost && ce.op === 'discard' && !pl.hand.some((x) => x !== a.inst && (ce.deck === 'atlas' ? cardOf(s, x).type === 'Site' : ce.deck === 'spellbook' ? cardOf(s, x).type !== 'Site' : true))) return no(`${d.name} has an additional cost: discard a ${ce.deck === 'atlas' ? 'site' : ce.deck === 'spellbook' ? 'spell' : 'card'}, and you have none in hand.`, 'Discard');
      const casters = curOffer?.perm ? [avatar] : castersFor(s, p, d);
      if (!casters.length) return no(`None of your units can cast ${d.name}. Your Avatar can't cast right now, and your other spellcasters are limited to other elements or kinds of spell.`, 'Spellcaster');
      if (a.caster && !casters.some((u) => u.id === a.caster)) { const u = s.units[a.caster]; return no(u ? `${unitCard(s, u).name} can't cast ${d.name}${casterKinds(s, u).length ? `: it is a ${casterKinds(s, u).join(' / ').replace(/Spellcaster \((.+)\)/g, '$1 Spellcaster').replace(/\+/g, ' and ')}` : ': it is not a spellcaster'}.` : 'Choose a spellcaster you control.', 'Spellcaster'); }
      // rulebook p19 "Casting Artifacts": "atop any site you control or directly into the waiting hands of one of your units", wherever that unit stands
      const intoHands = d.type === 'Artifact' && !!a.target && a.c !== undefined && s.units[a.target]?.owner === p && s.units[a.target].c === a.c && !effectsOn(d, 'genesis').some((i) => d.effects[i].who === 'target');
      if (d.type === 'Minion' || d.type === 'Artifact') {
        if (a.c === undefined || (!intoHands && !summonCells(s, p, d).includes(a.c))) return no(`${d.type === 'Minion' ? 'Minions are summoned' : 'Artifacts are conjured'} on a site you control${d.type === 'Minion' ? ' (a minion with Voidwalk can also be summoned to the void)' : ''}.`, d.type === 'Minion' && !s.sites[a.c ?? -1] ? 'Voidwalk' : 'Casting spells');
      } else if (d.type === 'Aura') {
        if (a.c === undefined || a.c < 0 || a.c >= CELLS) return no('Choose where the aura goes.');
        const where = d.effects.find((e) => e.auraAt)?.auraAt;
        if (!where && (xy(a.c)[0] > COLS - 2 || xy(a.c)[1] > ROWS - 2)) return no('An aura sits where four squares meet (a 2×2 area); choose the top-left square of that area.', 'Aura');
        if (where && !auraPlaces(s, p, d).includes(a.c)) return no(`${d.name} is conjured ${({ eliteSite: 'atop an Elite or Unique site', plainSite: 'atop an Ordinary or Exceptional site', site: 'to a single site', void: 'to a single void square', siteNearby: 'atop a single site near its caster', border: 'atop the border of a site you control' } as Record<string, string>)[where]}.`, 'Aura');
        if (where === 'border' && (a.to === undefined || !orthAdjacent(a.c).includes(a.to))) return no(`${d.name} goes on one border of the site: choose the square on its other side.`, 'Aura');
      }
      { const w0 = d.effects.find((e) => e.castWhere)?.castWhere; const own = s.sites[a.c ?? -1]?.owner === p;
        if (w0 === 'onMortal' && a.target) { const b = s.units[a.target]; if (!b || b.avatar || b.c !== a.c || !unitCard(s, b).subtypes.includes('Mortal')) return no(`${d.name} is cast to a Mortal: choose one on that square.`); return { ok: true }; }
        if ((w0 === 'anyMinion' || w0 === 'anyCarrier' || w0 === 'onMortal') && !own && !a.target) return no(`${d.name} is cast to a ${w0 === 'onMortal' ? 'Mortal' : w0 === 'anyMinion' ? 'minion' : 'unit carrying an artifact'} there: choose which.`); }
      const on: Trigger = d.type === 'Magic' ? 'cast' : 'genesis';
      const idx = effectsOn(d, on);
      const needsTarget = idx.some((i) => d.effects[i].who === 'target');
      if (d.type === 'Artifact' && !needsTarget && a.target) { // conjured straight into a unit's hands
        const b = s.units[a.target]; const w0 = d.effects.find((e) => e.castWhere)?.castWhere;
        if (b && b.c === a.c && ((w0 === 'anyMinion' && !b.avatar) || (w0 === 'anyCarrier' && s.perms.some((m) => m.kind === 'artifact' && m.carrier === b.id)))) return { ok: true };
        if (!b || b.owner !== p || b.c !== a.c) return no('An artifact can be handed to one of your own units: choose the unit where it stands.', 'Carry');
        if (d.subtypes.includes('Monument')) return no(`${d.name} is a Monument and can't be carried (rulebook p8): conjure it atop one of your sites.`, 'Carry');
        if (poolHasKw(s, "Artifacts can't be carried here") && s.perms.some((m) => m.kind === 'artifact' && !m.carrier && m.c === b.c && cardOf(s, m.inst).effects.some((e) => e.keyword === "Artifacts can't be carried here"))) return no(`Artifacts can't be carried at ${s.sites[b.c] ? cardOf(s, s.sites[b.c]!.inst!).name : 'this location'} (Red Rock of Ravannis).`, 'Carry');
        return { ok: true };
      }
      return checkChoices(s, p, d, idx, choicesOf(d, idx, a.choices, a.target), d.type === 'Magic' ? castOrigins(s, p, d, a.caster) : [{ c: a.c!, r: 'surface' }]);
    }
    case 'ability': {
      const src0 = sourceOf(s, a.src); const lentTo = a.by !== undefined && src0 ? lentUser(s, a.src, src0, a.fx, a.by, p) : undefined;
      if (a.by !== undefined && !lentTo) return no('That unit has no such ability to use.');
      const src = lentTo ? { ...src0!, owner: p, loc: { c: lentTo.c, r: lentTo.r }, unit: lentTo, tapped: lentTo.tapped } : src0;
      if (!src || src.owner !== p) return no('That is not yours.');
      const d = cardOf(s, src.inst); const e = d.effects[a.fx];
      if (src.unit?.spent && d.effects.some((x, k) => x.line === e?.line && src.unit!.spent!.includes(k))) return no(`${d.name} has lost that ability.`);
      if (e?.lent && !lentTo) return no(`${d.name} gives that ability to other units: choose the unit that uses it.`);
      if (!e || (e.on !== 'tap' && e.on !== 'activated' && e.on !== 'trap') || e.afterSite) return no(`${d.name} has no ability to use there.`);
      if (!lentTo && src.unit && silenced(s, src.unit)) return no(`${d.name} is silenced: it has lost its abilities.`, 'Silenced');
      if (lentTo && src0!.unit && (silenced(s, src0!.unit) || isDisabled(s, src0!.unit))) return no(`${d.name} is silenced or disabled, so it gives no ability.`);
      if (('hand' in a.src) !== !!e.fromHand) return no(e.fromHand ? `${d.name} uses that ability from your hand.` : `${d.name} is in your hand, and that ability works only in the realm.`);
      if (('grave' in a.src) !== !!e.fromGrave) return no(e.fromGrave ? `${d.name} uses that ability from your cemetery.` : `${d.name} is in the cemetery, and that ability works only in the realm.`);
      if (e.on === 'trap') { // Codex "Trap": pay X to flip a face-down trap; not while it is silenced or disabled
        const st = 'site' in a.src ? s.sites[a.src.site] : null;
        if (!st?.trap) return no(`${d.name} has already been sprung. A face-up trap works again only when an effect reactivates it.`, 'Trap');
        if ('site' in a.src && siteSilenced(s, a.src.site)) return no(`${d.name} is silenced, so its Trap can't be activated.`, 'Trap');
      }
      if (!effectsOn(d, e.on, a.fx).length) return no(`${d.name} has no ability to use there.`);
      if (src.unit && isDisabled(s, src.unit)) return no(`${d.name} is disabled and its abilities do not work.`, 'Disabled');
      const bearerU = 'perm' in a.src ? (() => { const m = s.perms.find((x) => x.id === (a.src as { perm: string }).perm); return m?.carrier ? s.units[m.carrier] : undefined; })() : undefined;
      const tapB = effectsOn(d, e.on, a.fx).some((i) => d.effects[i].tapBearer); // "Tap bearer and another ally here, Discard a card →": any part of the cost may carry it
      if (tapB) {
        if (!bearerU) return no(`${d.name} must be carried: its cost taps the bearer.`, 'Carry');
        const can = canAct(s, bearerU); if (!can.ok) return can;
      }
      for (const i of effectsOn(d, e.on, a.fx)) { const ce = d.effects[i]; if (!(ce.isCost && ce.op === 'tap')) continue;
        const t = a.choices?.[i]?.target ? s.units[a.choices[i]!.target!] : undefined;
        const ok = (x: Unit) => x.owner === p && !x.tapped && !summoningSick(s, x) && !isDisabled(s, x) && x.c === src.loc.c && x.r === src.loc.r && !(ce.other && x.id === bearerU?.id);
        if (!Object.values(s.units).some(ok)) return no(`That ability's cost taps ${ce.other ? 'another' : 'an'} untapped ally here, and there is none (units that arrived this turn can't tap unless they have Charge).`, 'Tap');
        if (!t || !ok(t)) return no(`Choose ${ce.other ? 'another' : 'an'} untapped ally here to tap for the cost.`, 'Tap');
      }
      if (e.on === 'tap' && tapB) { /* the bearer pays, checked above */ }
      else if (e.on === 'tap') {
        if (src.unit) { const can = canAct(s, src.unit); if (!can.ok) return can; }
        else if (src.tapped) return no(`${d.name} is already tapped. A tap ability can be used again after it untaps at the start of your turn.`, 'Tap');
      } else if (!e.repeat && s.used?.[`${srcKey(a.src)}:${e.line ?? a.fx}`] === s.turn) return no(`${d.name}'s ability can be used once per turn.`, 'Activated ability');
      const cost = abilityCost(s, a.src, d, e, a.fx, a.choices);
      if (cost > pl.mana) return no(`That ability costs ${cost} mana and you have ${pl.mana}.`, 'Mana');
      for (const i of effectsOn(d, e.on, a.fx)) { const ce = d.effects[i]; if (ce.isCost && ce.op === 'pick' && (!pickOptions(s, p, d, ce).length || !(a.choices?.[i]?.cards?.length))) return no(pickOptions(s, p, d, ce).length ? 'Choose the dead minion to banish for the cost.' : 'That ability\'s cost is to banish a dead minion, and no cemetery has one.', 'Banish'); }
      for (const i of effectsOn(d, e.on, a.fx)) { const ce = d.effects[i]; if (ce.isCost && ce.op === 'discard' && !pl.hand.some((x) => (ce.deck === 'atlas' ? cardOf(s, x).type === 'Site' : ce.deck === 'spellbook' ? cardOf(s, x).type !== 'Site' : true) && (!ce.ofEl || cardOf(s, x).thresholds[ce.ofEl] > 0))) return no(`That ability's cost is to discard a ${ce.ofEl ? ce.ofEl + ' ' : ''}${ce.deck === 'atlas' ? 'site' : ce.deck === 'spellbook' ? 'spell' : 'card'}, and you have none in hand.`, 'Discard'); }
      if (e.oncePerGame && s.usedGame?.[`${srcKey(a.src)}:${e.line ?? a.fx}`]) return no(`${d.name}'s ability can be used once per game, and it has been.`, 'Activated ability');
      if (e.breakStealth && !(src.unit && hasStealth(s, src.unit))) return no(`${d.name}'s ability costs its Stealth mark, and it has none.`, 'Stealth');
      if (!needMet(s, p, e)) return no(`That ability needs ${ELEMENTS.filter((el) => e.need![el]).map((el) => `${e.need![el]} ${el}`).join(' and ')} threshold, from the element symbols on sites you control.`, 'Threshold');
      if (e.banishDead && !pl.cemetery.some((i) => cardOf(s, i).type === 'Minion' && cardOf(s, i).thresholds[e.banishDead!] > 0)) return no(`You have no dead ${e.banishDead} minions to banish.`);
      const idx = effectsOn(d, e.on, a.fx);
      for (const i of idx) if (d.effects[i].op === 'transform' && !d.effects[i].intoName) { // rule cluster transform-from-hand
        const card = 'hand' in a.src ? a.src.hand : a.choices?.[i]?.card;
        if (!card || !pl.hand.includes(card) || !transformCardOk(s, d, d.effects[i], card)) return no(d.effects[i].intoSub ? `Choose ${/^[aeiou]/i.test(d.effects[i].intoSub!) ? 'an' : 'a'} ${d.effects[i].intoSub} minion from your hand to transform into.` : `${d.name} must be in your hand.`, 'Transform');
      }
      return checkChoices(s, p, d, idx, a.choices ?? [], [src.loc], src.unit?.id);
    }
    case 'move': {
      const u = s.units[a.unit];
      if (!u || u.owner !== p) return no('That is not your unit.');
      const bladeAtk = u.follow?.kind === 'attack' && u.follow.turn === s.turn && !a.path.length && !!a.attack; // Bladedancer: the attack after her step
      const can = bladeAtk ? { ok: true } as Check : canAct(s, u); if (!can.ok) return can;
      if (!a.path.length && !a.attack) return no('Choose a square to move to or something to attack.', 'Move and Attack');
      { let cost = 0, at: Loc = { c: u.c, r: u.r }; for (const to of a.path) { cost += stepCost(s, u, at, to); at = to; }
        if (cost > 1 + moveOf(s, u)) return no(`${unitCard(s, u).name} can take ${1 + moveOf(s, u)} step(s) per move.`, 'Movement'); }
      if (u.avatar && a.path.length) { const held = aurasOver(s, u.c, 'Holds Avatars')[0]; if (held && a.path.some((l) => !auraArea(held.c, held.one).includes(l.c))) return no(`${cardOf(s, held.inst).name}: Avatars here can't leave.`); }
      if (a.path.length && unitCard(s, u).effects.some((e) => e.keyword === 'Follows its Avatar') && !silenced(s, u)) return no(`${unitCard(s, u).name} follows its Avatar and can't move itself away.`);
      if (a.path.length && (has(s, u, 'Immobile') || unitCard(s, u).keywords.includes('Immobile'))) return no(`${unitCard(s, u).name} is Immobile and cannot take steps.`, 'Immobile');
      { const mz = mazeBlocks(s, u, a.path); if (mz) return no(`${unitCard(s, u).name} is lost in ${unitCard(s, mz).name}'s maze and can't move itself out of it.`); }
      // Rulebook p21: declare every step, then resolve them in order. The only limit on declaring is that a step
      // (from one location to the next) is not repeated; each step is checked as it resolves and an illegal one is
      // skipped. A declaration with no step that could be taken right now is refused, with the reason.
      const start: Loc = { c: u.c, r: u.r }; const used = new Set<string>();
      let from = start, decl = start, firstBad: Check | null = null;
      for (const to of a.path) {
        const k = locKey(decl) + '>' + locKey(to);
        if (used.has(k)) return no('A path may not repeat a step (the same move from one location to the same next one). Coming back to a square is fine.', 'Move and Attack');
        used.add(k); decl = to;
        if (from !== start && stuckAt(s, u, from)) return no(`${unitCard(s, u).name} would be Immobile once it reaches that square${stuckBy(s, from)}, so it can't take steps past it.`, 'Immobile');
        if (stepOk(s, u, from, to)) from = to; else firstBad ??= stepWhyNot(s, u, from, to);
      }
      if (a.path.length && from === start && firstBad) return firstBad;
      if (a.attack && s.players[p].peace?.turn === s.turn) { const by = s.players[p].peace!.by; const tu = a.attack.unit ? s.units[a.attack.unit] : undefined; const tgtOwner = tu ? tu.owner : s.sites[from.c]?.owner;
        if (tgtOwner === by) return no(`You accepted ${pname(by)}'s peace offering: your units can't attack ${pname(by)} this turn.`, 'Move and Attack'); }
      if (a.attack) {
        const ts = attackTargets(s, u, from);
        if (a.attack.site) { if (!ts.some((t) => t.site)) return no('There is no enemy site surface to attack at that location.', 'Move and Attack'); }
        else if (!ts.some((t) => t.unit === a.attack!.unit)) {
          const e = a.attack.unit ? s.units[a.attack.unit] : undefined;
          if (e && has(s, e, 'Airborne')) return no('Airborne units can only be attacked by Airborne units.', 'Airborne');
          if (e && hasStealth(s, e) && !has(s, u, 'Sees Stealth')) return no(`${unitCard(s, e).name} has Stealth: it cannot be targeted by attacks until it interacts with the realm.`, 'Stealth');
          return no('You can only attack an enemy at the location where the move ends.', 'Move and Attack');
        }
        if (a.attack.also?.length) { const n = has(s, u, 'Attacks up to three units') ? 2 : 0; const t0 = a.attack.unit;
          if (!t0 || a.attack.also.length > n || new Set(a.attack.also).size !== a.attack.also.length || a.attack.also.some((id) => id === t0 || !ts.some((x) => x.unit === id))) return no(`${unitCard(s, u).name} can attack only one unit at a time.`, 'Move and Attack'); }
      }
      return { ok: true };
    }
    case 'pickup': case 'drop': {
      const u = s.units[a.unit]; if (!u || u.owner !== p) return no('That is not your unit.');
      if (isDisabled(s, u)) return no(`${unitCard(s, u).name} is disabled.`, 'Disabled');
      const us = a.units ?? [];
      if ((!a.perms.length && !us.length) || new Set(a.perms).size !== a.perms.length || new Set(us).size !== us.length) return no('Choose the artifacts or units.');
      if (a.t === 'pickup' && us.length) { if (u.pickedTurn === s.turn) return no(`${unitCard(s, u).name} has already picked up this turn (rulebook p25: once per turn).`);
        for (let i = 0; i < us.length; i++) { const t = s.units[us[i]]; if (!t) return no('That unit is gone.'); const why = carryBlock(s, u, t, i + 1); if (why) return no(why + ' (rulebook p28, Carrying Units)'); } }
      if (a.t === 'drop' && us.length) { if (u.dropTurn === s.turn) return no(`${unitCard(s, u).name} has already dropped this turn (rulebook p25: once per turn).`);
        if (u.acted === s.turn) return no(`${unitCard(s, u).name} has interacted with the realm this turn and can't Drop (rulebook p25).`);
        for (const k of us) if (s.units[k]?.carriedBy !== u.id) return no('It can only drop what it carries.'); }
      if (!a.perms.length) return { ok: true };
      if (a.t === 'pickup') {
        if (a.perms.length && poolHasKw(s, "Artifacts can't be carried here") && s.perms.some((m) => m.kind === 'artifact' && !m.carrier && m.c === u.c && cardOf(s, m.inst).effects.some((e) => e.keyword === "Artifacts can't be carried here"))) return no(`Artifacts can't be carried at ${s.sites[u.c] ? cardOf(s, s.sites[u.c]!.inst!).name : 'this location'} (Red Rock of Ravannis).`);
        if (u.pickedTurn === s.turn) return no(`${unitCard(s, u).name} has already picked up this turn (rulebook p25: once per turn).`);
        const pockets = unitCard(s, u).effects.some((e) => e.keyword === 'Picks pockets');
        for (const k of a.perms) { const m = s.perms.find((x) => x.id === k); const cd = m ? cardOf(s, m.inst) : undefined; const at = m?.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m?.c;
          if (!m || !cd || m.kind !== 'artifact' || at !== u.c || m.carrier === u.id) return no('Only artifacts at its own location can be picked up.');
          if (cd.subtypes.includes('Monument')) return no(`${cd.name} is a Monument and can't be carried (rulebook p8).`);
          if (m.under && !m.carrier && u.r !== 'under') return no(`${cd.name} lies beneath the site: only a unit below can reach it.`);
          if (m.carrier && !(pockets && cd.cost <= 1)) return no(`${cd.name} is carried by another unit.`); }
        return { ok: true }; }
      if (u.dropTurn === s.turn) return no(`${unitCard(s, u).name} has already dropped this turn (rulebook p25: once per turn).`);
      if (u.acted === s.turn) return no(`${unitCard(s, u).name} has interacted with the realm this turn and can't Drop (rulebook p25).`);
      if (unitCard(s, u).effects.some((e) => e.keyword === "Can't drop artifacts")) return no(`${unitCard(s, u).name} can't drop artifacts.`);
      for (const k of a.perms) { const m = s.perms.find((x) => x.id === k); if (!m || m.carrier !== u.id) return no('It can only drop what it carries.'); if (cardOf(s, m.inst).effects.some((e) => e.keyword === "Can't be dropped")) return no(`${cardOf(s, m.inst).name} can't be dropped.`); }
      return { ok: true };
    }
    case 'release': {
      const u = s.units[a.unit]; const by = s.units[a.by];
      if (!u || !shackled(s, u)) return no('That unit is not waiting to be released.');
      if (!by || !releasers(s, p, u).some((x) => x.id === by.id)) return no('An untapped Spellcaster of yours, adjacent to it and able to tap, must release it.', 'Spellcaster');
      return { ok: true };
    }
    case 'step': {
      const u = s.units[a.unit];
      if (!u || u.owner !== p) return no('That is not your unit.');
      if (u.follow?.kind !== 'step' || u.follow.turn !== s.turn) return no(`${unitCard(s, u).name} has no step to take right now.`, 'Step');
      if (isDisabled(s, u) || has(s, u, 'Immobile')) return no(`${unitCard(s, u).name} can't take steps.`, 'Immobile'); // rulebook p28: a unit that can't move itself can't take granted steps
      if (!stepOk(s, u, { c: u.c, r: u.r }, a.to)) return stepWhyNot(s, u, { c: u.c, r: u.r }, a.to);
      return { ok: true };
    }
    case 'shoot': {
      const u = s.units[a.unit];
      if (!u || u.owner !== p) return no('That is not your unit.');
      if (!rangedOf(s, u)) return no(`${unitCard(s, u).name} is not Ranged.`, 'Ranged');
      if (Math.abs(a.dx) + Math.abs(a.dy) !== 1) return no('Projectiles travel in a straight line along the grid.', 'Projectile');
      if (a.from !== undefined) { // a follow-up shot from a location it moved through
        const f = u.follow; if (f?.kind !== 'shot' || f.turn !== s.turn || !f.from?.[a.from]) return no(`${unitCard(s, u).name} has no shot to take from there.`, 'Ranged');
        const th = projectileCandidates(s, u.owner, f.from[a.from], a.dx, a.dy, rangedOf(s, u), u.id);
        if (!th.length) return no('No unit would be hit in that direction within range.', 'Ranged');
        if (a.hit && !th.some((x) => x.id === a.hit)) return no('The projectile stops at the first square with a unit it can hit; that unit is not there.', 'Projectile');
        return { ok: true };
      }
      const can = canAct(s, u); if (!can.ok) return can;
      const there = shotCandidates(s, u, a.dx, a.dy);
      if (!there.length) return no('No unit would be hit in that direction within range.', 'Ranged');
      if (a.hit && !there.some((x) => x.id === a.hit)) return no('The projectile stops at the first square with a unit it can hit; that unit is not there.', 'Projectile');
      return { ok: true };
    }
    default: return no('Unknown action.');
  }
}
/** Codex "Projectile": it starts at the shooter's location (allies there are ignored) and stops at the
 *  first unit it reaches, ally or enemy. Stealthed minions are not hit. Ranged X: it stops after X steps. */
/** Ranged X: a projectile that stops after X steps (rulebook p34 "Ranged X"). */
export const shotCandidates = (s: GameState, u: Unit, dx: number, dy: number) => projectileCandidates(s, u.owner, { c: u.c, r: u.r }, dx, dy, rangedOf(s, u), u.id, has(s, u, 'Shoots across top and bottom'));
function shotTarget(s: GameState, u: Unit, dx: number, dy: number, pick?: string): Unit | null {
  const there = shotCandidates(s, u, dx, dy); return there.find((e) => e.id === pick) ?? there[0] ?? null;
}

// ---------- apply ----------
/** Vindictive Nation: "Opponent loses 1, 3, or 7 life respectively if they modify, move, or destroy a nearby allied site." */
type VindRow = { q: PlayerId; from: string; c: number; inst: string; key: string };
const vindKey = (st: Site) => JSON.stringify([st.inst, st.trap ?? null, st.silenced ?? null, st.flooded ?? false, st.attuned ?? null, st.frozenBy ?? null]);
function vindSnap(s: GameState, p: PlayerId): VindRow[] {
  const out: VindRow[] = [];
  for (let c0 = 0; c0 < CELLS; c0++) { const st = s.sites[c0]; if (!st?.inst || st.trap || st.owner === null || st.owner === p || siteSilenced(s, c0) || !cardOf(s, st.inst).effects.some((e) => e.keyword === 'Vindictive')) continue;
    for (const c1 of nearby(c0)) { const o = s.sites[c1]; if (o?.inst && o.owner === st.owner) out.push({ q: st.owner, from: st.inst, c: c1, inst: o.trap ?? o.inst, key: vindKey(o) }); } }
  return out;
}
function vindCheck(s: GameState, p: PlayerId, rows: VindRow[]) {
  const where = (inst: string) => s.sites.findIndex((x) => !!x?.inst && (x.trap ?? x.inst) === inst);
  const done = new Set<string>();
  for (const r of rows) { if (done.has(r.from + r.c)) continue; const now = s.sites[r.c]; const at = where(r.inst); let n = 0, what = '';
    if (at === r.c) { if (vindKey(now!) !== r.key) { n = 1; what = 'modifies'; } }
    else if (at >= 0) { n = 3; what = 'moves'; }
    else if (now?.inst && now.owner === r.q) { n = 1; what = 'modifies'; } // transformed into another site
    else if (r.inst !== r.from) { n = 7; what = 'destroys'; }
    if (!n) continue; done.add(r.from + r.c);
    log(s, `${pname(p)} ${what} a site near ${cardOf(s, r.from).name} and loses ${n} life.`, p); loseLife(s, p, n); }
}
export function apply(state: GameState, a: Action): GameState {
  if (a.t === 'cast' && a.as === 'spirit') { const chk0 = check(state, a); if (!chk0.ok) throw new Error(chk0.reason); const was = state.inst[a.inst]; const sp = spiritOf(cardOf(state, a.inst)); const { as: _as, ...rest } = a;
    const out = apply({ ...state, cards: { ...state.cards, [sp.id]: sp }, inst: { ...state.inst, [a.inst]: sp.id } }, rest); out.mirror = { ...(out.mirror ?? {}), [a.inst]: was }; return out; } // Animist: a magic card again once the Spirit leaves the realm
  if (a.t === 'cast' && a.as) { const chk0 = check(state, a); if (!chk0.ok) throw new Error(chk0.reason); const was = state.inst[a.inst]; const { as: _as, ...rest } = a;
    const out = apply({ ...state, inst: { ...state.inst, [a.inst]: a.as } }, rest); out.inst = { ...out.inst, [a.inst]: was }; return out; } // the card is a site again wherever it goes
  curOffer = undefined;
  const chk = check(state, a);
  if (!chk.ok) throw new Error(chk.reason);
  const s = clone(state);
  const p = actor(s); const pl = s.players[p];
  const before = new Set(Object.keys(s.units)); const fromHand = a.t === 'cast' && pl.hand.includes(a.inst) ? a.inst : undefined;
  const vind = a.t !== 'endTurn' && poolHasKw(s, 'Vindictive') ? vindSnap(s, p) : null;
  const idol = poolHasKw(s, 'Tapping near it draws the opponent a spell') ? Object.values(s.units).filter((u) => !u.avatar && !u.tapped).map((u) => u.id) : null;
  const deadBefore = poolHasKw(s, 'Cemeteries are closed') ? new Set([...s.players[0].cemetery, ...s.players[1].cemetery]) : null;
  // a follow-up is offered only straight after the action that granted it
  if (!(a.t === 'step' || (a.t === 'shoot' && a.from !== undefined) || a.t === 'respond' || a.t === 'allocate' || a.t === 'trigger')) for (const u of Object.values(s.units)) if (u.follow && u.owner === p) delete u.follow;
  switch (a.t) {
    case 'mulligan': {
      if (a.cards.length) {
        let nS = 0, nA = 0;
        for (const c of a.cards) {
          pl.hand.splice(pl.hand.indexOf(c), 1);
          if (cardOf(s, c).type === 'Site') { pl.atlas.push(c); nA++; } else { pl.spellbook.push(c); nS++; }
        }
        pl.hand.push(...pl.atlas.splice(0, nA), ...pl.spellbook.splice(0, nS));
        log(s, `${pname(p)} mulligans ${a.cards.length} card(s).`, p);
      } else log(s, `${pname(p)} keeps.`, p);
      pl.mulliganDone = true;
      if (s.players[0].mulliganDone && s.players[1].mulliganDone) startTurn(s, s.first);
      break;
    }
    case 'draw': if (!s.players[p][a.deck].length) { log(s, `${pname(p)} must draw from an empty deck and loses.`); win(s, other(p)); break; } drawCard(s, p, a.deck); s.phase = 'main'; log(s, `${pname(p)} draws from the ${a.deck}.`); break;
    case 'drawSite': s.units[pl.avatar].tapped = true; drawCard(s, p, 'atlas'); log(s, `${pname(p)}'s Avatar taps to draw a site.`); break;
    case 'playSite': {
      { const d0 = cardOf(s, a.inst); const free = pl.freeSite?.turn === s.turn && (pl.freeSite.kind === 'water') === (d0.thresholds.water > 0 || d0.keywords.includes('Flood')); if (free) delete pl.freeSite; else s.units[pl.avatar].tapped = true; }
      if (a.dir) { const L = pullLine(s, a.c, a.dir); if (L) { let to = L.gap; for (const k of [...L.seg].reverse()) { s.sites[to] = s.sites[k]; for (const u of Object.values(s.units)) if (u.c === k) u.c = to; for (const m of s.perms) if (m.c === k && !m.carrier) m.c = to; to = k; } s.sites[a.c] = null; log(s, `${pname(p)} pulls the realm apart to open a rift.`, p); } } // Rift Valley
      if (!pl.hand.includes(a.inst) && ersatzOk(s, p, a.inst, a.c)) { log(s, `${cardOf(s, s.sites[a.c]!.inst!).name} is banished; ${pname(p)} plays ${cardOf(s, a.inst).name} from the collection in its place.`, p); pl.collection = (pl.collection ?? []).filter((x) => x !== a.inst); pl.hand.push(a.inst); s.sites[a.c] = null; } // Ersatz Platz
      if (allows(cardOf(s, a.inst), 'Babel apex') && s.sites[a.c]?.inst && s.sites[a.c]!.owner === p && allows(cardOf(s, s.sites[a.c]!.inst!), 'Babel base')) { const base = s.sites[a.c]!.inst!; s.sites[a.c] = null; placeHandSite(s, p, a.inst, a.c); s.sites[a.c]!.below = base; // The Tower of Babel is built
        log(s, `${pname(p)} builds The Tower of Babel!`, p); drawCard(s, p, 'spellbook'); const grp = `babel${s.nextId++}`;
        for (const k of pl.hand) if (cardOf(s, k).type !== 'Site') (s.offers ??= []).push({ inst: k, p, turn: s.turn, free: true, group: grp, from: cardOf(s, a.inst).name }); }
      else if (allows(cardOf(s, a.inst), 'Replaces an Elite or Unique site') && s.sites[a.c]?.inst && s.sites[a.c]!.owner !== null) { const st = s.sites[a.c]!; const was = st.owner!; const old = st.inst!; // Heirloom Lost
        s.players[Number(old[0]) as PlayerId].cemetery.push(old); s.sites[a.c] = null; placeHandSite(s, p, a.inst, a.c); s.sites[a.c]!.owner = was; log(s, `${cardOf(s, a.inst).name} replaces ${cardOf(s, old).name}, under ${pname(was)}'s control.`, p); }
      else { const old = s.sites[a.c]?.inst ? s.sites[a.c]!.trap ?? s.sites[a.c]!.inst! : undefined; // Mirage: the site it replaces returns to its owner's hand
        placeHandSite(s, p, a.inst, a.c);
        if (old) { pl.hand.push(old); log(s, `${cardOf(s, old).name} returns to ${pname(p)}'s hand.`, p); } }
      // the Avatar's own "If you played an earth site, …" follow-ups
      const av = s.units[pl.avatar]; const avd = unitCard(s, av); const follow = avd.effects.map((e, i) => [e, i] as const).filter(([e]) => e.afterSite).map(([, i]) => i);
      if (follow.length) fire(s, av.inst, 'tap', p, { c: av.c, r: av.r }, { unit: av.id }, undefined, follow);
      break;
    }
    case 'cast': {
      const d = cardOf(s, a.inst);
      const offer = curOffer = s.offers?.length || poolHasTop(s) ? offerFor(s, p, a.inst) : undefined;
      const fromCem = !pl.hand.includes(a.inst) && !offer && pl.cemetery.includes(a.inst);
      if (offer) { leaveZone(s, a.inst); log(s, `${pname(p)} casts ${d.name} by ${offer.from}.`, p); }
      else leaveZone(s, a.inst); // from hand, or from a cemetery
      // once cast, a card is offered nowhere else (a private draw kept for later, a top-of-spellbook permission)
      if (s.offers?.some((o) => o.inst === a.inst)) { const grp = s.offers.find((o) => o.inst === a.inst)?.group; s.offers = s.offers.filter((o) => o.inst !== a.inst && (!grp || o.group !== grp)); if (!s.offers.length) delete s.offers; }
      if (d.type === 'Minion' && a.c !== undefined && pl.portals?.includes(a.c) && pl.portalTurn !== s.turn) pl.portalTurn = s.turn; // Harbinger: once on your turn
      const on: Trigger = d.type === 'Magic' ? 'cast' : 'genesis';
      const idx = effectsOn(d, on);
      const ch = choicesOf(d, idx, a.choices, a.target);
      const at = d.type === 'Magic' ? undefined : a.c;
      const caster = casterFor(s, p, d, idx, ch, a.caster, at) ?? s.units[pl.avatar];
      { curFeed = feedFor(s, a); const feedE = d.effects.find((e) => e.op === 'castRule' && !!e.feed); const fed = curFeed && feedE ? feedOf(s, p, feedE, curFeed) : { units: [], cards: [] };
        const terms = spellTerms(s, p, d, at, caster); curFeed = undefined;
        for (const u of fed.units) if (s.units[u.id]) { if (feedE!.feed!.how === 'banish') { log(s, `${pname(p)} banishes ${unitCard(s, u).name} to help cast ${d.name}.`, p); removeUnit(s, u, 'banish', d.name); } else { log(s, `${pname(p)} sacrifices ${unitCard(s, u).name} to help cast ${d.name}.`, p); killUnit(s, u, true); } }
        for (const k of fed.cards) { pl.hand = pl.hand.filter((x) => x !== k); pl.cemetery = pl.cemetery.filter((x) => x !== k); log(s, `${pname(p)} banishes ${cardOf(s, k).name} to help cast ${d.name}.`, p); }
        if (curFeed === undefined && d.effects.some((e) => e.op === 'castRule' && e.orDiscard) && feedFor(s, a)?.ch?.alt === 1) { const rest = pl.hand.filter((k) => k !== a.inst); if (rest.length) { const k = rest[Math.floor(rand(s) * rest.length)]; pl.hand = pl.hand.filter((x) => x !== k); pl.cemetery.push(k); log(s, `${pname(p)} discards ${cardOf(s, k).name} at random instead of paying for ${d.name}.`, p); } }
        if (terms.life) { log(s, `${d.name} costs ${terms.cost} life instead of mana.`, p); loseLife(s, p, terms.cost); } else pl.mana -= terms.cost;
        if (terms.once.length) { const left = (pl.costMods ?? []).filter((m) => !terms.once.includes(m)); if (left.length) pl.costMods = left; else delete pl.costMods; } }
      if (pl.discount?.turn === s.turn && a.c === pl.discount.c && discounted(pl.discount, d)) delete pl.discount;
      if (fromCem) log(s, `${pname(p)} casts ${d.name} from the cemetery.`);
      if (!pl.cast || pl.cast.turn !== s.turn) pl.cast = { turn: s.turn, ids: [] }; pl.cast.ids.push(d.id);
      note(s, { k: 'cast', p, card: d.id, ...(caster ? { unit: caster.id } : {}), ...(at !== undefined ? { c: at } : {}) });
      if (poolHasKw(s, 'Levels up')) for (const m of s.perms) if (cardOf(s, m.inst).effects.some((e) => e.keyword === 'Levels up') && d.cost === (m.level ?? 0)) { m.level = (m.level ?? 0) + 1; drawCard(s, p, 'spellbook'); log(s, `${cardOf(s, m.inst).name}: ${pname(p)} played a card of cost ${d.cost}, draws a card and adds a level counter (level ${m.level}).`, p); }
      if ((d.rarity === 'Elite' || d.rarity === 'Unique') && poolHasKw(s, 'Elite and Unique spells cost life')) for (const x of realmCards(s)) if (x.site && x.d.effects.some((e) => e.keyword === 'Elite and Unique spells cost life')) { const k = d.rarity === 'Elite' ? 1 : 2; log(s, `${x.d.name}: ${pname(p)} loses ${k} life for casting ${d.rarity === 'Elite' ? 'an Elite' : 'a Unique'} spell.`, null); loseLife(s, p, k); }
      if (caster?.avatar && poolHasKw(s, 'Casts hurt nearby Avatars')) for (const x of realmCards(s)) if (x.d.effects.some((e) => e.on === 'static' && e.keyword === 'Casts hurt nearby Avatars') && x.cells.some((c0) => nearby(c0).includes(caster.c))) { const k = happened(s, 'cast').filter((h) => h.p === p).length; log(s, `${x.d.name}: ${pname(p)} loses ${k} life.`, null); loseLife(s, p, k); }
      if (caster) {
        if (!caster.avatar) log(s, `${unitCard(s, caster).name} casts it.`, p);
        caster.stealthLost = true, caster.acted = s.turn; // Codex "Interact": casting a spell ends Stealth
        react(s, 'casts', caster, caster, d);
      }
      const hand = d.effects.some((e) => e.op === 'manual') ? ' Part of its text is not automated; resolve it by hand.' : '';
      if (d.type === 'Minion') {
        const id = `u${s.nextId++}`;
        s.units[id] = { id, inst: a.inst, owner: p, c: a.c!, r: d.effects.some((e) => e.castWhere === 'submerged' || e.castWhere === 'burrowed' || (e.castWhere === 'underAny' && s.sites[a.c!]?.owner !== p)) ? 'under' : 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: d.keywords.includes('Lance'), ...(d.keywords.includes('Ward') ? { ward: true } : {}), ...(d.effects.some((e) => e.keyword === 'Dies if it leaves its summoning site') ? { home: a.c! } : {}) };
        if (offer?.undead) (s.units[id].mods ??= []).push({ atk: 0, def: 0, kw: 'Becomes Undead', from: offer.from });
        if (offer?.banish) s.units[id].banishOnDeath = true;
        if (offer?.disabled) (s.units[id].mods ??= []).push({ atk: 0, def: 0, kw: 'Disabled', next: p, from: offer.from });
        if (a.target && d.effects.some((e) => e.castWhere === 'onMortal')) { const v = s.units[a.target]; // Jack the Ripper: "silencing then killing them"
          if (v) { (v.mods ??= []).push({ atk: 0, def: 0, kw: 'Silenced', from: d.name }); log(s, `${d.name} silences ${unitCard(s, v).name}, then kills it.`, p); killUnit(s, v); } }
        if (costlyCards(s) && s.sites[a.c!]?.owner !== p) for (const x of realmCards(s)) for (const e of x.d.effects) { const t = e.castTo; // cast there by another card's leave
          if (!t || t.block || e.on !== 'static' || !spellFits(t, d) || !castToReaches(s, t, x, p, a.c!)) continue;
          if (t.stealth && !s.units[id].mods?.some((m) => m.kw === 'Stealth')) { (s.units[id].mods ??= []).push({ atk: 0, def: 0, kw: 'Stealth', from: x.d.name }); log(s, `${d.name} arrives Stealthed (${x.d.name}).`, p); }
          if (t.voidwalk && !s.sites[a.c!] && !d.keywords.includes('Voidwalk')) (s.units[id].mods ??= []).push({ atk: 0, def: 0, kw: 'Voidwalk', void: true, from: x.d.name });
        }
        log(s, `${pname(p)} summons ${d.name}.${hand}`);
        if (s.units[id] && silenced(s, s.units[id])) log(s, `${d.name} arrives silenced: its Genesis does not happen.`, p);
        else { resolve(s, d, idx, p, { c: a.c!, r: 'surface' }, ch, { unit: id });
          if (s.units[id] && effectsOn(d, 'deathrite').length && s.sites[a.c!]?.inst && !siteSilenced(s, a.c!) && cardOf(s, s.sites[a.c!]!.inst!).effects.some((e) => e.keyword === 'Deathrites here are also Genesis')) { log(s, `${cardOf(s, s.sites[a.c!]!.inst!).name}: ${d.name}'s Deathrite happens as a Genesis.`, p); fire(s, a.inst, 'deathrite', p, { c: a.c!, r: 'surface' }, { unit: id }); } }
      } else if (d.type === 'Artifact' || d.type === 'Aura') {
        const bearer = d.type === 'Artifact' && !idx.some((i) => d.effects[i].who === 'target') ? a.target : undefined;
        const mid = `m${s.nextId++}`;
        const where = d.type === 'Aura' ? d.effects.find((e) => e.auraAt)?.auraAt : undefined;
        s.perms.push({ id: mid, inst: a.inst, owner: p, c: a.c!, kind: d.type === 'Aura' ? 'aura' : 'artifact', ...(bearer ? { carrier: bearer } : {}), ...(where === 'border' ? { wall: a.to! } : where ? { one: true, visited: [a.c!] } : {}) });
        if (bearer && d.effects.some((e) => e.castWhere === 'anyCarrier')) for (const m of [...s.perms]) if (m.kind === 'artifact' && m.carrier === bearer && m.id !== mid) { s.perms.splice(s.perms.indexOf(m), 1); log(s, `${d.name} knocks ${cardOf(s, m.inst).name} out of ${unitCard(s, s.units[bearer]).name}'s hands: it is banished.`, p); break; } // Just a Rock
        if (bearer) { log(s, `${unitCard(s, s.units[bearer]).name} takes up ${d.name}.`); s.perms.find((m) => m.id === mid)!.owner = s.units[bearer].owner; }
        log(s, `${pname(p)} conjures ${d.name}.${hand}`);
        resolve(s, d, idx, p, { c: a.c!, r: 'surface', ...(d.type === 'Aura' ? { aura: true, ...(where && where !== 'border' ? { one: true } : {}) } : {}) }, ch, { perm: mid });
      } else {
        log(s, `${pname(p)} casts ${d.name}.${hand}`);
        castBy = offer?.perm ? undefined : caster?.id; const om = offer?.perm ? s.perms.find((x) => x.id === offer.perm) : undefined;
        try { resolve(s, d, idx, p, om ? { c: om.c, r: 'surface' } : caster ? { c: caster.c, r: caster.r } : null, ch); } finally { castBy = undefined; }
        if (d.type === 'Magic' && caster && s.phase !== 'over' && poolHasKw(s, 'Copies the first nearby magic each turn')) for (const m of s.perms) { // Orb of Ba'al Berith: the copy keeps the targets (a reading: choosing new ones isn't offered)
          if (m.under || !cardOf(s, m.inst).effects.some((e) => e.keyword === 'Copies the first nearby magic each turn') || !nearby(m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c).includes(caster.c) || s.used?.[`orb:${m.id}`] === s.turn) continue;
          (s.used ??= {})[`orb:${m.id}`] = s.turn; log(s, `${cardOf(s, m.inst).name} creates a copy of ${d.name}.`, p); castBy = caster.id; try { resolve(s, d, idx, p, { c: caster.c, r: caster.r }, ch); } finally { castBy = undefined; } }
        if (d.type === 'Magic' && caster && poolHasKw(s, 'Blesses') && s.perms.some((m) => m.carrier === caster.id && cardOf(s, m.inst).effects.some((e) => e.keyword === 'Blesses'))) { // Book of Blessings
          const picked = [...new Set([a.target, ...(ch ?? []).map((x) => x?.target)].filter((x): x is string => !!x))]; const v = picked.length === 1 ? s.units[picked[0]] : undefined;
          if (v && !v.avatar && v.owner === p && !isEvil(s, v) && !v.ward) { v.ward = true; log(s, `${unitCard(s, v).name} gains Ward (Book of Blessings).`, p); } } // the spell happens where its caster is (rulebook p17)
        if ((fromCem && castRules(d).some((e) => e.banishAfter)) || offer?.banish) log(s, `${d.name} is banished.`); else s.players[Number(a.inst[0]) as PlayerId].cemetery.push(a.inst);
      }
      curOffer = undefined;
      break;
    }
    case 'ability': {
      const src0 = sourceOf(s, a.src)!; const lentTo = a.by !== undefined ? s.units[a.by] : undefined;
      const src = lentTo ? { ...src0, owner: p, loc: { c: lentTo.c, r: lentTo.r }, unit: lentTo, tapped: lentTo.tapped } : src0; const d = cardOf(s, src.inst); const e = d.effects[a.fx];
      if (e.on === 'tap' && effectsOn(d, e.on, a.fx).some((i) => d.effects[i].tapBearer)) { const m = s.perms.find((x) => 'perm' in a.src && x.id === a.src.perm); if (m?.carrier && s.units[m.carrier]) s.units[m.carrier].tapped = true; }
      else if (e.on === 'tap') {
        if (src.unit) s.units[src.unit.id].tapped = true;
        else if ('perm' in a.src) { const m = s.perms.find((x) => x.id === (a.src as { perm: string }).perm); if (m) m.tapped = true; }
        else if ('site' in a.src) s.sites[a.src.site]!.tapped = true;
      } else (s.used ??= {})[`${srcKey(a.src)}:${e.line ?? a.fx}`] = s.turn;
      if (e.oncePerGame) (s.usedGame ??= {})[`${srcKey(a.src)}:${e.line ?? a.fx}`] = true;
      if (e.on === 'trap' && 'site' in a.src) { const st = s.sites[a.src.site]!; st.inst = st.trap!; delete st.trap; log(s, `${pname(p)} springs a trap: ${d.name}!`, p); }
      if (src.unit && s.units[src.unit.id]) s.units[src.unit.id].stealthLost = true, s.units[src.unit.id].acted = s.turn; // Codex "Interact" / rulebook p34: activating a special ability ends Stealth
      const paid = abilityCost(s, a.src, d, e, a.fx, a.choices); if (paid) pl.mana -= paid;
      if (e.sacUser && lentTo && s.units[lentTo.id]) { log(s, `${pname(p)} sacrifices ${unitCard(s, lentTo).name} (${d.name}).`, p); killUnit(s, s.units[lentTo.id], true); }
      if (e.banishSelf && 'grave' in a.src) { const g = a.src.grave; pl.cemetery = pl.cemetery.filter((i) => i !== g); log(s, `${pname(p)} banishes ${d.name} from the cemetery.`); }
      if (e.banishDead) {
        const dead = pl.cemetery.filter((i) => cardOf(s, i).type === 'Minion' && cardOf(s, i).thresholds[e.banishDead!] > 0);
        pl.cemetery = pl.cemetery.filter((i) => !dead.includes(i));
        pl.banished = dead.reduce((n, i) => n + cardOf(s, i).thresholds[e.banishDead!], 0);
        log(s, `${pname(p)} banishes ${dead.length} dead ${e.banishDead} minion(s) (${pl.banished} ${e.banishDead}).`);
      }
      log(s, `${pname(p)} uses ${d.name}${'hand' in a.src ? ' from hand' : ''}${e.on === 'tap' ? ' (tap)' : ''}${paid ? `, paying ${paid} mana` : ''}.`);
      resolve(s, d, effectsOn(d, e.on, a.fx), p, src.loc, a.choices ?? [], a.src);
      if (e.sacrifice) sacrifice(s, a.src);
      break;
    }
    case 'trigger': {
      const at = a.id ? s.queue!.findIndex((x) => x.id === a.id) : 0;
      const q = s.queue!.splice(at, 1)[0]; const d = cardOf(s, q.inst);
      if (a.skip) log(s, `${pname(q.by)} lets ${d.name}'s ability pass.`, q.by);
      else { shotCont = q.shots; try { resolve(s, d, q.fx, q.by, q.loc, q.shots ? (a.choices ?? []).map((c0, j) => (j === q.shots!.idx ? { ...(c0 ?? {}), dir: q.shots!.dir } : c0)) : a.choices ?? [], q.src, q.subject); } finally { shotCont = undefined; } }
      if (q.cemetery) toCemetery(s, q.cemetery); // a dead minion whose Deathrite waited for this
      if (!s.queue!.length) delete s.queue;
      break;
    }
    case 'move': {
      const u = s.units[a.unit];
      u.tapped = true;
      // Rulebook p21: resolve the declared steps one at a time, confirming each is legal at that moment; an illegal
      // step is skipped and the rest continue. p28: a unit enters every location it passes, even for a moment.
      (s.busy ??= []).push(u.id); // not at rest while it moves and fights (Codex "At Rest")
      let took = 0; const passed: Loc[] = [{ c: u.c, r: u.r }]; let trail: Loc[] | undefined;
      for (const to of a.path) {
        if (!s.units[u.id] || u.halted) break;
        const from: Loc = { c: u.c, r: u.r };
        if (took && stuckAt(s, u, from)) { log(s, `${unitCard(s, u).name} is Immobile where it now stands and stops there.`); break; }
        if (!stepOk(s, u, from, to)) { log(s, `${unitCard(s, u).name} can't take a step it declared (${(stepWhyNot(s, u, from, to) as { reason: string }).reason}); it skips it.`); continue; }
        // "Minions here can traverse the void, gaining Voidwalk until leaving it" (Planar Gate)
        if (!s.sites[to.c] && s.sites[from.c]?.inst && cardOf(s, s.sites[from.c]!.inst!).effects.some((e) => e.keyword === 'Void gate') && !u.mods?.some((m) => m.void)) (u.mods ??= []).push({ atk: 0, def: 0, kw: 'Voidwalk', void: true, from: cardOf(s, s.sites[from.c]!.inst!).name });
        if (s.sites[to.c] && u.mods?.some((m) => m.void)) { u.mods = u.mods.filter((m) => !m.void); if (!u.mods.length) delete u.mods; }
        if (u.mods?.some((m) => m.kw?.startsWith('Trail of fire') && m.turn === s.turn) && to.c !== from.c) { (trail ??= []).push(from); markFire(s, from.c, unitCard(s, u).name); }
        // Slag Slug: "Whenever the Slug leaves a site, it deals 2 damage to units there."
        { const burn = unitCard(s, u).effects.find((e) => e.keyword === 'Burns where it leaves'); if (burn && s.sites[from.c] && to.c !== from.c) markFire(s, from.c, unitCard(s, u).name); if (burn && s.sites[from.c] && to.c !== from.c) for (const v of Object.values(s.units).filter((x) => x.id !== u.id && x.c === from.c)) { log(s, `${unitCard(s, u).name} burns ${unitCard(s, v).name} for ${burn.n ?? 2} as it leaves.`); damageUnit(s, v, burn.n ?? 2, false, { unit: u }); } }
        if (to.c !== from.c && !u.avatar && s.sites[from.c]?.ward && markedSites(s, 'Passes Ward').includes(from.c) && !isEvil(s, u)) { s.sites[from.c]!.ward = false; u.ward = true; log(s, `${cardOf(s, s.sites[from.c]!.inst!).name} passes its Ward to ${unitCard(s, u).name}.`, null); }
        u.c = to.c; u.r = to.r; took++; passed.push({ ...to });
        if (from.r === 'under' && to.r === 'surface' && !isWater(s, from.c)) react(s, 'unburrows', u);
        if (from.r === 'surface' && to.r === 'under' && isWater(s, to.c)) react(s, 'submerges', u);
        if (to.c !== from.c && s.sites[from.c]?.inst && poolHasKw(s, 'Leaves skeletons') && unitCard(s, u).effects.some((e) => e.keyword === 'Leaves skeletons')) spawnToken(s, 'Skeleton', u.owner, from.c);
        crossWalls(s, u, from, to); if (!s.units[u.id]) break;
        enteredFromVoid = !s.sites[from.c]; try { if (to.c !== from.c) react(s, 'enters', u); } finally { enteredFromVoid = false; }
      }
      if (trail?.length) { // Blaze: "When it stops, each unit along the trail takes 2 damage"
        const n = parseInt(u.mods!.find((m) => m.kw?.startsWith('Trail of fire'))!.kw!.slice(14), 10) || 2;
        for (const at of trail) for (const v of Object.values(s.units).filter((x) => x.c === at.c && x.r === at.r)) { log(s, `The trail of fire burns ${unitCard(s, v).name} for ${n}.`); damageUnit(s, v, n); }
      }
      if (s.units[u.id] && took && rangedOf(s, u) && has(s, u, 'Shoots while moving')) s.units[u.id].follow = { turn: s.turn, kind: 'shot', from: passed };
      if (s.units[u.id]) delete s.units[u.id].halted;
      if (s.units[u.id] && took && !u.stealthLost && unitCard(s, u).effects.some((e) => e.on === 'static' && e.keyword === 'Loses Stealth if it moves')) { u.stealthLost = true, u.acted = s.turn; log(s, `${unitCard(s, u).name} moved and loses Stealth.`, null); }
      if (s.units[u.id] && took) react(s, 'stops', u); // "Whenever the flame stops at a new site"
      if (!s.units[u.id]) break; // a reaction to it entering killed it
      if (a.path.length && !took) log(s, `${unitCard(s, u).name} takes no steps, so it has not moved.`);
      const at: Loc = { c: u.c, r: u.r };
      // rulebook p23: as the attack resolves, confirm the target is legal at that moment; if not, the unit has not attacked
      const attackOk = !!a.attack && attackTargets(s, u, at).some((t) => (a.attack!.site ? t.site : t.unit === a.attack!.unit));
      if (a.attack && !attackOk) log(s, `${unitCard(s, u).name}'s attack target can't be attacked from where it ended up, so it does not attack.`);
      if (a.attack && attackOk) {
        note(s, { k: 'attack', p, unit: u.id, c: at.c }); attackFirstTarget = a.attack.unit;
        if (a.attack.unit && s.units[a.attack.unit]?.mods?.some((m) => m.kw === 'Betrayed')) { log(s, `${pname(p)} draws a card: the betrayed Avatar is attacked.`, p); drawCard(s, p, 'spellbook'); }
        react(s, 'attacks', u);
        { const tu = a.attack.unit ? s.units[a.attack.unit] : undefined; // Bridge Troll: "Whenever an enemy attacks this, they must spend all of their remaining mana to give to you on your next turn"
          if (tu && tu.owner !== p && has(s, tu, 'Attacking it costs all remaining mana')) { const n = Math.max(0, s.players[p].mana); s.players[p].mana = 0; s.players[tu.owner].owed = (s.players[tu.owner].owed ?? 0) + n; log(s, `${pname(p)} pays all ${n} remaining mana as a toll to ${unitCard(s, tu).name}.`, p); } }
        if (!s.units[u.id] || (a.attack.unit && !s.units[a.attack.unit])) break;
        const what = a.attack.site ? 'the site' : unitCard(s, s.units[a.attack.unit!]).name;
        log(s, `${unitCard(s, u).name} ${a.path.length ? 'moves and ' : ''}attacks ${what}.`);
        s.attacking = u.id;
        s.pending = { kind: 'defend', by: other(p), attacker: u.id, loc: at, target: a.attack };
        const from0 = passed[0].c; const thicket = s.sites[from0]?.inst && !siteSilenced(s, from0) && cardOf(s, s.sites[from0]!.inst!).effects.some((e) => e.keyword === 'First attack out of it each turn is undefended') && s.used?.[`thicket:${from0}`] !== s.turn;
        if (thicket) { (s.used ??= {})[`thicket:${from0}`] = s.turn; log(s, `${cardOf(s, s.sites[from0]!.inst!).name}: the first attack out of it this turn can't be defended.`, p); resolvePending(s, [], false); }
        else if (!responders(s).length && !reactionResponses(s, []).some((x) => check(s, x).ok)) resolvePending(s, [], false);
      } else {
        log(s, `${unitCard(s, u).name} moves.`);
        s.pending = { kind: 'intercept', by: other(p), attacker: u.id, loc: at, target: null };
        if (!responders(s).length) s.pending = null;
      }
      break;
    }
    case 'respond': resolvePending(s, a.units, !!a.removeOriginal, a.evade, a.boost); break;
    case 'allocate': { const pd = s.pending!; s.pending = null; if (s.units[pd.attacker]) fight(s, pd.attacker, (pd.foes ?? []).filter((id) => s.units[id]), null, Object.fromEntries(Object.entries(a.split).filter(([id]) => s.units[id]))); break; } // a foe that has left the realm (an animated artifact that is an artifact again) takes no share
    case 'pickup': { const u = s.units[a.unit]; u.pickedTurn = s.turn;
      for (const k of a.units ?? []) { const t = s.units[k]; t.c = u.c; t.r = u.r; t.carriedBy = u.id; t.carriedAt = { c: u.c, r: u.r }; log(s, `${unitCard(s, u).name} picks up ${unitCard(s, t).name}.`, p); }
      for (const k of a.perms) { const m = s.perms.find((x) => x.id === k)!; const cd = cardOf(s, m.inst); m.carrier = u.id; m.c = u.c; m.owner = u.owner; delete m.under; log(s, `${unitCard(s, u).name} picks up ${cd.name}.`, p);
        if (cd.effects.some((e) => e.keyword === 'Treasures')) { drawCard(s, u.owner, 'spellbook'); delete m.carrier; m.c = Math.floor(rand(s) * CELLS); log(s, `${cd.name}: ${pname(u.owner)} draws a card, and the Treasures teleport to a random square.`, p); } }
      break; }
    case 'drop': { const u = s.units[a.unit]; u.dropTurn = s.turn; for (const k of a.units ?? []) { const t = s.units[k]; delete t.carriedBy; delete t.carriedAt; log(s, `${unitCard(s, u).name} sets down ${unitCard(s, t).name}.`, p); } for (const k of a.perms) { const m = s.perms.find((x) => x.id === k)!; delete m.carrier; m.c = u.c; if (u.r === 'under' && s.sites[u.c]?.inst) { m.under = true; m.deep = true; } log(s, `${unitCard(s, u).name} drops ${cardOf(s, m.inst).name}.`, p); } break; }
    case 'release': {
      const u = s.units[a.unit]; const by = s.units[a.by]; by.tapped = true; by.stealthLost = true, by.acted = s.turn;
      u.released = true; if (u.mods) { u.mods = u.mods.filter((m) => !m.release); if (!u.mods.length) delete u.mods; }
      log(s, `${unitCard(s, by).name} taps to release ${unitCard(s, u).name}.`); break;
    }
    case 'step': {
      const u = s.units[a.unit]; const from = u.c; const fromL: Loc = { c: u.c, r: u.r }; const atkNext = !!u.follow?.atk; delete u.follow;
      u.c = a.to.c; u.r = a.to.r; log(s, `${unitCard(s, u).name} takes a step.`);
      if (atkNext) u.follow = { turn: s.turn, kind: 'attack' };
      crossWalls(s, u, fromL, a.to); if (!s.units[u.id]) break;
      if (a.to.c !== from) react(s, 'enters', u);
      break;
    }
    case 'shoot': {
      const u = s.units[a.unit];
      if (a.from !== undefined) {
        const at = u.follow!.from![a.from]; delete u.follow;
        const th = projectileCandidates(s, u.owner, at, a.dx, a.dy, rangedOf(s, u), u.id); const t = th.find((x) => x.id === a.hit) ?? th[0];
        u.stealthLost = true, u.acted = s.turn;
        log(s, `${unitCard(s, u).name} shoots from ${'ABCDE'[xy(at.c)[0]]}${4 - xy(at.c)[1]} on its path, hitting ${unitCard(s, t).name} for ${power(s, u)}.`);
        damageUnit(s, t, power(s, u), has(s, u, 'Lethal') && !t.avatar, { unit: u, ranged: true });
        break;
      }
      const t = shotTarget(s, u, a.dx, a.dy, a.hit)!;
      u.tapped = true; u.stealthLost = true, u.acted = s.turn;
      const sb = strikeBonus(s, u, t), lethalEvil = has(s, u, 'Lethal to Evil') && isEvilFor(s, t, u.owner);
      if (has(s, u, 'Steps after shooting')) u.follow = { turn: s.turn, kind: 'step' };
      log(s, `${unitCard(s, u).name} shoots ${unitCard(s, t).name} for ${power(s, u) + sb}.`);
      damageUnit(s, t, power(s, u) + sb, (has(s, u, 'Lethal') || lethalEvil) && !t.avatar, { unit: u, ranged: true });
      break;
    }
    case 'endTurn': {
      fireAll(s, p, 'endTurn');
      // Rulebook p16 End Phase: step 1 triggers end-of-turn abilities, step 2 removes damage. A trigger that waits for a
      // choice (Tusslin' Trolls' target) must resolve before the rest of the end phase, so the turn pauses here.
      if (s.phase !== 'over' && (s.pending || s.queue?.length)) { s.ending = p; break; }
      finishEndPhase(s, p);
      break;
    }
    case 'manual': manual(s, a); break;
  }
  if (vind?.length) vindCheck(s, p, vind);
  if (s.cemSwap || poolHasKw(s, 'Swaps cemeteries')) { // Mismanaged Mortuary: "Treat your opponent's cemetery as yours, and vice versa" (each player's cemetery is the other's while it is in the realm)
    const n = s.sites.filter((st, c0) => st?.inst && !st.trap && !siteSilenced(s, c0) && cardOf(s, st.inst).effects.some((e) => e.keyword === 'Swaps cemeteries')).length;
    if ((n % 2 === 1) !== !!s.cemSwap) { const [a0, b0] = [s.players[0].cemetery, s.players[1].cemetery]; s.players[0].cemetery = b0; s.players[1].cemetery = a0; if (s.cemSwap) delete s.cemSwap; else s.cemSwap = true; log(s, n % 2 ? 'Each player now treats the other\'s cemetery as their own.' : 'The cemeteries are their owners\' again.', null); } }
  if (poolHasKw(s, 'Disables here are permanent')) for (const u of Object.values(s.units)) { if (!u.mods) continue; // Permafrost
    const st = s.sites[u.c]; const frost = !u.avatar && !!st?.inst && !st.trap && !siteSilenced(s, u.c) && cardOf(s, st.inst).effects.some((e) => e.keyword === 'Disables here are permanent');
    if (frost) for (const m of u.mods) { if (m.kw === 'Disabled' && m.frost === undefined && (m.turn !== undefined || m.next !== undefined || m.hurt)) { delete m.turn; delete m.next; delete m.hurt; m.frost = u.c; } }
    if (u.mods.some((m) => m.frost !== undefined && (m.frost !== u.c || !frost))) { u.mods = u.mods.filter((m) => m.frost === undefined || (m.frost === u.c && frost)); if (!u.mods.length) delete u.mods; log(s, `${unitCard(s, u).name} thaws out.`, u.owner); } }
  if (a.t === 'move' && a.attack && s.units[a.unit] && s.phase !== 'over' && has(s, s.units[a.unit], 'Steps after first attack') && s.used?.[`blade:${a.unit}`] !== s.turn) { (s.used ??= {})[`blade:${a.unit}`] = s.turn; s.units[a.unit].follow = { turn: s.turn, kind: 'step', atk: true }; } // Bladedancer
  if (idol?.length) for (const m of s.perms) { if (permOff(s, m) || !cardOf(s, m.inst).effects.some((e) => e.keyword === 'Tapping near it draws the opponent a spell')) continue; // False Idol
    const c0 = m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c;
    for (const id of idol) { const u = s.units[id]; if (!u?.tapped || !nearby(c0).includes(u.c) || s.phase === 'over') continue; log(s, `${cardOf(s, m.inst).name}: ${unitCard(s, u).name} taps, so ${pname(other(u.owner))} draws a spell.`, other(u.owner)); drawCard(s, other(u.owner), 'spellbook'); } }
  // Order of the White Wing: "If a minion would be summoned nearby and it wasn't cast from hand, banish it."
  for (const u of Object.values(s.units)) if (!before.has(u.id) && !u.avatar && u.inst !== fromHand && Object.values(s.units).some((w) => w.id !== u.id && !isDisabled(s, w) && unitCard(s, w).effects.some((e) => e.on === 'static' && e.keyword === 'Banishes minions summoned nearby') && sameRegion(s, w, u) && nearby(w.c).includes(u.c))) removeUnit(s, u, 'banish', 'Order of the White Wing: not cast from hand');
  for (const u of Object.values(s.units)) if (!before.has(u.id) && !u.avatar && s.units[u.id]) { note(s, { k: 'summon', p: u.owner, card: unitCard(s, u).id, unit: u.id, c: u.c }); arrivedCast = u.inst === fromHand;
    if (poolHasKw(s, 'No minion is Evil') && Object.values(s.units).some((x) => x.id !== u.id && cardOf(s, x.inst).effects.some((e) => e.keyword === 'No minion is Evil') && !isDisabled(s, x))) u.tapped = true; react(s, 'summons', u); }
  for (const m of [...s.perms]) if (m.kind === 'aura' && m.wall === undefined) for (const e of cardOf(s, m.inst).effects) { if (e.on !== 'static' || !s.perms.includes(m)) continue; const area = auraArea(m.c, m.one);
    if (e.keyword === 'Needs kind here' && !Object.values(s.units).some((u) => u.r === 'surface' && area.includes(u.c) && e.sub!.some((x) => unitCard(s, u).subtypes.some((y) => y.toLowerCase() === x.toLowerCase())))) dispelPerm(s, m, `no ${e.sub![0]} here`);
    if (e.keyword === 'Buries the restless') for (const u of Object.values(s.units)) if (!u.avatar && u.r === 'surface' && area.includes(u.c) && s.sites[u.c]?.inst && !isWater(s, u.c) && e.sub!.some((x) => unitCard(s, u).subtypes.some((y) => y.toLowerCase() === x.toLowerCase()))) {
      u.r = 'under'; log(s, `${unitCard(s, u).name} is burrowed (${cardOf(s, m.inst).name}).`, null); if (!canOperate(s, u, regionOf(s, u))) { log(s, `${unitCard(s, u).name} can't survive underground and dies (rulebook p13).`, null); killUnit(s, u, true); } }
  }
  if (poolHasKw(s, 'Kills what is below nearby sites')) for (let c0 = 0; c0 < CELLS; c0++) { const st = s.sites[c0]; if (!st?.inst || st.trap || siteSilenced(s, c0) || !cardOf(s, st.inst).effects.some((e) => e.keyword === 'Kills what is below nearby sites')) continue;
    for (const u of Object.values(s.units)) if (!u.avatar && u.r === 'under' && nearby(c0).includes(u.c) && s.units[u.id]) { log(s, `${unitCard(s, u).name} is below a site near ${cardOf(s, st.inst).name} and dies.`, null); killUnit(s, u); } }
  if (poolHasKw(s, 'Soul egg') && s.phase !== 'over') { for (const m of s.perms) { if (m.soul !== undefined || !cardOf(s, m.inst).effects.some((e) => e.keyword === 'Soul egg')) continue; const b = m.carrier ? s.units[m.carrier] : undefined;
      if (b?.avatar) { m.soul = b.owner; m.turns = 0; s.players[b.owner].egg = m.id; log(s, `${pname(b.owner)}'s Avatar hides its soul in ${cardOf(s, m.inst).name}: no death blows, and three turns left.`, null); } else m.soul = -1 as unknown as PlayerId; }
    for (const q of [0, 1] as PlayerId[]) { const eg = s.players[q].egg; if (eg && !s.perms.some((m) => m.id === eg) && (s.phase as string) !== 'over') { log(s, `The egg holding ${pname(q)}'s soul has left the realm.`, null); delete s.players[q].egg; win(s, other(q)); } } }
  if (poolHasKw(s, 'Throne')) for (const m of s.perms) { const t = cardOf(s, m.inst).effects.find((e) => e.keyword === 'Throne'); if (!t || (m.level ?? 0) < (t.n ?? 8) || s.phase === 'over') continue; const here = Object.values(s.units).filter((u) => u.c === m.c); if (here.length === 1 && here[0].avatar) { log(s, `${cardOf(s, m.inst).name}: ${pname(here[0].owner)}'s Avatar sits alone on the throne at level ${m.level} and wins the game.`, null); win(s, here[0].owner); } }
  if (poolHasKw(s, 'Deed')) for (let c0 = 0; c0 < CELLS; c0++) { const st = s.sites[c0]; if (!st?.inst || st.owner === null) continue; // Land Deed: its bearer's controller controls the site the bearer stands on
    const holder = s.perms.find((m) => m.carrier && s.units[m.carrier]?.c === c0 && cardOf(s, m.inst).effects.some((e) => e.keyword === 'Deed')); const hp = holder ? s.units[holder.carrier!].owner : undefined;
    if (hp !== undefined && st.owner !== hp) { st.deed = st.deed ?? st.owner; st.owner = hp; log(s, `${cardOf(s, holder!.inst).name}: ${pname(hp)} controls ${cardOf(s, st.inst).name}.`, null); }
    else if (hp === undefined && st.deed !== undefined) { st.owner = st.deed; delete st.deed; log(s, `${cardOf(s, st.inst).name} returns to ${pname(st.owner)}'s control.`, null); } }
  if (poolHasKw(s, 'World tree')) { const inRealm = () => s.sites.flatMap((st) => (st?.inst && cardOf(s, st.inst).effects.some((e) => e.keyword === 'World tree') ? [st.trap ?? st.inst] : []));
    const now = inRealm(); if ((s.rootsIn ?? []).some((k) => !now.includes(k) && (s.players[0].cemetery.includes(k) || s.players[1].cemetery.includes(k)))) worldEnds(s);
    const left = inRealm(); if (left.length) s.rootsIn = left; else delete s.rootsIn; }
  for (const u of Object.values(s.units)) if (u.tiedTo && !s.units[u.tiedTo]) { delete u.tiedTo; log(s, `${unitCard(s, u).name} is banished: what it was tied to has left the realm.`, null); removeUnit(s, u, 'banish', 'its summoner'); }
  for (let c0 = 0; c0 < CELLS; c0++) { const st = s.sites[c0]; if (st?.frozenBy && !s.units[st.frozenBy]) delete st.frozenBy; }
  if (poolHasKw(s, 'Animates adjacent artifacts') || Object.values(s.units).some((u) => u.anim)) { // Infusion Factory, Grösse Poltergeist
    const fac = (c0: number) => !!s.sites[c0]?.inst && !siteSilenced(s, c0) && cardOf(s, s.sites[c0]!.inst!).effects.some((e) => e.keyword === 'Animates adjacent artifacts');
    for (const u of Object.values(s.units)) { if (!u.anim) continue; const by = u.anim.by; const nx = by.startsWith('next:') ? by.split(':') : null; const keep = nx ? !(s.active === +nx[1] && s.turn > +nx[2]) : by.startsWith('site:') ? fac(+by.slice(5)) && orthAdjacent(+by.slice(5)).includes(u.c) && u.r === 'surface' : !!s.units[by]; if (!keep) unAnimate(s, u); }
    for (let c0 = 0; c0 < CELLS; c0++) if (fac(c0)) for (const m of [...s.perms]) if (m.kind === 'artifact' && !m.carrier && !m.under && orthAdjacent(c0).includes(m.c) && !Object.values(s.units).some((u) => u.inst === m.inst)) animate(s, m, 2, `site:${c0}`, m.owner);
  }
  if (poolHasKw(s, 'Treasure to the surface')) for (const m of [...s.perms]) { const b = m.deep && m.carrier ? s.units[m.carrier] : undefined; if (!b || b.r !== 'surface' || !cardOf(s, m.inst).effects.some((e) => e.keyword === 'Treasure to the surface')) continue; // Buried / Sunken Treasure
    s.perms.splice(s.perms.indexOf(m), 1); s.players[Number(m.inst[0]) as PlayerId].cemetery.push(m.inst); log(s, `${cardOf(s, m.inst).name} is carried to the surface: ${pname(b.owner)} sacrifices it and draws two cards.`, b.owner); drawCard(s, b.owner, 'spellbook'); drawCard(s, b.owner, 'spellbook'); }
  if (s.perms.some((m) => m.held) || Object.values(s.units).some((u) => u.mods?.some((x) => x.bust))) { // The Pallid Bust: its minion bearer has the banished minion's printed types and abilities
    for (const u of Object.values(s.units)) if (u.mods?.some((x) => x.bust && s.perms.find((m) => m.id === x.bust)?.carrier !== u.id)) { u.mods = u.mods.filter((x) => !(x.bust && s.perms.find((m) => m.id === x.bust)?.carrier !== u.id)); if (!u.mods.length) delete u.mods; }
    for (const m of s.perms) { const b = m.held && m.carrier ? s.units[m.carrier] : undefined; if (b && !b.avatar && !b.mods?.some((x) => x.bust === m.id)) (b.mods ??= []).push({ atk: 0, def: 0, adds: m.held, bust: m.id, from: cardOf(s, m.inst).name }); } }
  if (s.mirror) { const on = new Set([...s.sites.flatMap((x) => (x?.inst ? [x.inst] : [])), ...Object.values(s.units).map((u) => u.inst)]); for (const [k, id] of Object.entries(s.mirror)) if (!on.has(k)) { s.inst = { ...s.inst, [k]: id }; delete s.mirror[k]; } if (!Object.keys(s.mirror).length) delete s.mirror; } // Mirror Realm left the realm: it is itself again
  if (s.stolen?.some((x) => !s.units[x.by])) { for (const x of s.stolen.filter((y) => !s.units[y.by])) { s.players[x.from].hand.push(x.inst); log(s, `${cardOf(s, x.inst).name} returns to ${pname(x.from)}'s hand.`, null); } s.stolen = s.stolen.filter((y) => !!s.units[y.by]); if (!s.stolen.length) delete s.stolen; } // Pith Imp left the realm
  for (const u of Object.values(s.units)) if (u.caged && !s.perms.some((m) => m.id === u.caged) && !s.units[u.caged]) { delete u.caged; log(s, `${unitCard(s, u).name} is free of the cage.`, null); }
  for (const u of Object.values(s.units)) if (u.ctrl?.stealth && !hasStealth(s, u)) { const was = u.ctrl.was; delete u.ctrl; if (u.owner !== was) { u.owner = was; log(s, `${unitCard(s, u).name} has lost its Stealth and returns to ${pname(was)}'s control.`, null); } }
  for (const u of Object.values(s.units)) if (u.home !== undefined && u.c !== u.home && s.units[u.id]) { log(s, `${unitCard(s, u).name} left its summoning site.`, u.owner); killUnit(s, u); }
  for (const u of Object.values(s.units)) if (!u.avatar && unitCard(s, u).effects.some((e) => e.keyword === 'Follows its Avatar') && !silenced(s, u)) { const av = s.units[s.players[u.owner].avatar]; if (av && (u.c !== av.c || u.r !== av.r)) { u.c = av.c; u.r = av.r; log(s, `${unitCard(s, u).name} follows its Avatar.`, u.owner); } }
  // "Nearby enemies permanently lose Stealth" (Scent Hounds): the mark is gone for good
  for (const u of Object.values(s.units)) if (!u.stealthLost && (unitCard(s, u).keywords.includes('Stealth') || u.mods?.some((m) => m.kw === 'Stealth')) && anyStatic(s) && bonus(s, u).kws.includes('Loses Stealth')) u.stealthLost = true, u.acted = s.turn;
  // "Nearby sites and units lose Ward" (Order of the Pale Worm): a Ward mark near it is gone, as with Stealth above
  if (anyStatic(s)) {
    for (const u of Object.values(s.units)) if (u.ward && bonus(s, u).kws.includes('Loses Ward')) { u.ward = false; log(s, `${unitCard(s, u).name} loses its Ward.`, null); }
    for (const w of Object.values(s.units)) if (unitCard(s, w).effects.some((e) => e.on === 'static' && e.keyword === 'Loses Ward' && e.sitesToo) && !isDisabled(s, w)) for (const c0 of nearby(w.c)) { const st = s.sites[c0]; if (st?.ward) { st.ward = false; log(s, `A site near ${unitCard(s, w).name} loses its Ward.`, null); } }
  }
  for (const u of Object.values(s.units)) if (u.belly) { const f = s.units[u.belly]; if (f) { u.c = f.c; u.r = f.r; } else { delete u.belly; log(s, `${unitCard(s, u).name} is free again.`, u.owner); } }
  // rulebook ("Damage"): a minion with damage equal to or more than its power dies at once. Damage is checked where it is dealt;
  // this catches the other way there, power falling under damage already taken (a "+2 power if …" ends, a buff wears off)
  if (!s.pending) for (const u of Object.values(s.units)) if (!u.avatar && u.damage > 0 && s.units[u.id] && u.damage >= defenseOf(s, u)) { log(s, `${unitCard(s, u).name} can't survive the damage it has taken.`, u.owner); killUnit(s, u); }
  if (!s.pending && !s.queue?.length) { delete s.busy; delete s.attacking; } // everyone is at rest again once the storyline is empty
  followControl(s);
  followMana(s);
  followCarriers(s);
  // carried artifacts go where their bearer goes; if the bearer is gone they stay where it fell
  for (const m of s.perms) if (m.carrier) { const b = s.units[m.carrier]; if (b) m.c = b.c; else delete m.carrier; }
  if (deadBefore) { const kor = realmCards(s).find((x) => x.site && x.d.effects.some((e) => e.keyword === 'Cemeteries are closed' && needMet(s, x.p, e))); // Kor Crematory: "If a card would be placed in a cemetery, banish it instead."
    if (kor) for (const pl2 of s.players) { const gone = pl2.cemetery.filter((i) => !deadBefore.has(i)); if (gone.length) { pl2.cemetery = pl2.cemetery.filter((i) => deadBefore.has(i)); log(s, `${kor.d.name}: ${gone.map((i) => cardOf(s, i).name).join(', ')} ${gone.length === 1 ? 'is' : 'are'} banished instead of going to the cemetery.`, null); } } }
  if (s.ending !== undefined && !s.pending && !s.queue?.length) { const q = s.ending; delete s.ending; if (s.phase !== 'over') finishEndPhase(s, q); }
  if (s.endNow && !s.pending && !s.queue?.length && s.phase === 'main') { delete s.endNow; if (a.t !== 'endTurn' && check(s, { t: 'endTurn' }).ok) { log(s, 'The turn goes to its end phase.', null); return apply(s, { t: 'endTurn' }); } }
  return s;
}
/** End Phase after its triggers (rulebook p16 steps 2-3), then the next player's turn. */
function finishEndPhase(s: GameState, p: PlayerId) {
  const pl = s.players[p];
  if (markedSites(s, 'Defiles').length) { const k = sitesOf(s, p).filter((c0) => Object.values(s.units).some((u) => u.c === c0 && isEvil(s, u))).length; if (k) { log(s, `Defiler Spire: ${pname(p)} loses ${k} life for sites occupied by Evil.`, p); loseLife(s, p, k); } }
  if (pl.egg) { const m = s.perms.find((x) => x.id === pl.egg); if (m) { m.turns = (m.turns ?? 0) + 1; if (m.turns >= 3 && s.phase !== 'over') { log(s, `Three of ${pname(p)}'s turns have passed since the soul was hidden.`, null); win(s, other(p)); return; } } }
  for (const u of Object.values(s.units)) if (u.doomed === s.turn && s.units[u.id]) { log(s, `${unitCard(s, u).name} dies at the end of the turn.`, null); killUnit(s, u, true); }
  for (const u of Object.values(s.units)) if (u.ice && u.owner === p) { u.ice -= 1; if (!u.ice) { delete u.ice; log(s, `${unitCard(s, u).name}'s ice melts.`, null); } }
  for (const u of Object.values(s.units)) if (u.ctrl?.turn !== undefined) { log(s, `${unitCard(s, u).name} returns to ${pname(u.ctrl.was)}'s control.`, null); u.owner = u.ctrl.was; delete u.ctrl; }
  for (const m of [...s.perms]) { // Codex "Lasts 3 of Your Turns": a counter each end of turn, dispelled at N
    if (m.owner !== p) continue;
    const n = cardOf(s, m.inst).effects.find((e) => e.op === 'lasts')?.n; if (!n) continue;
    m.turns = (m.turns ?? 0) + 1;
    if (m.turns >= n) { const at: Loc = { c: m.c, r: 'surface', ...(m.kind === 'aura' ? { aura: true, ...(m.one ? { one: true } : {}) } : {}) };
      s.perms.splice(s.perms.indexOf(m), 1); s.players[Number(m.inst[0]) as PlayerId].cemetery.push(m.inst); log(s, `${cardOf(s, m.inst).name} is dispelled (it lasted ${n} turns).`, p);
      fire(s, m.inst, 'expires', p, at); }
  }
  if (s.ongoing?.length) { s.ongoing = s.ongoing.filter((o) => o.turn === undefined); if (!s.ongoing.length) delete s.ongoing; } // "this turn" effects end (p16 End Phase step 3)
  delete s.marks; // the burning squares were this turn's
  // Rulebook p16 End Phase step 2: "Players remove all damage from their minions" — both players, not just the active one.
  for (const u of Object.values(s.units)) { if (!u.avatar) u.damage = 0; if (u.mods?.some((m) => m.turn !== undefined)) { u.mods = u.mods.filter((m) => m.turn === undefined); if (!u.mods.length) delete u.mods; } }
  pl.mana = 0;
  startTurn(s, other(p));
}
/** The defending player's other answers to an attack (rule cluster evade-attack): the attacked unit gets away, or a reaction spell from hand. */
function reactionCards(s: GameState, p: PlayerId, kind: 'attacked' | 'defends'): string[] {
  return s.players[p].hand.filter((k) => castRules(cardOf(s, k)).some((e) => e.reaction === kind) && cardOf(s, k).cost <= 0 && ELEMENTS.every((el) => thresholdOf(s, p)[el] >= cardOf(s, k).thresholds[el])); // mana is spent only on your own turn (rulebook p17): these cost nothing
}
function evadeCells(s: GameState, how: 'teleport' | 'step', u: Unit): number[] {
  if (how === 'teleport') return nearby(u.c).filter((c) => c !== u.c && (!!s.sites[c]?.inst || has(s, u, 'Voidwalk')));
  return orthAdjacent(u.c).filter((c) => stepOk(s, u, { c: u.c, r: u.r }, { c, r: 'surface' }));
}
function rescuer(s: GameState, u: Unit): Unit | undefined {
  if (u.avatar) return undefined;
  return Object.values(s.units).find((h) => h.id !== u.id && h.owner === u.owner && h.c === u.c && !isDisabled(s, h) && unitCard(s, h).effects.some((e) => e.keyword === 'Rescues weaker allies here') && power(s, u) < power(s, h));
}
function reactionResponses(s: GameState, listed: Action[]): Action[] {
  const pd = s.pending!; const out: Action[] = []; const t = pd.target?.unit ? s.units[pd.target.unit] : undefined;
  if (t && t.owner === pd.by && !isDisabled(s, t)) {
    if (has(s, t, 'Evades by teleport')) for (const c of evadeCells(s, 'teleport', t).slice(0, 3)) out.push({ t: 'respond', units: [], evade: { how: 'teleport', to: c } });
    if (rescuer(s, t)) out.push({ t: 'respond', units: [], evade: { how: 'bounce' } });
    for (const k of reactionCards(s, pd.by, 'attacked').slice(0, 1)) for (const c of evadeCells(s, 'step', t).slice(0, 3)) out.push({ t: 'respond', units: [], evade: { how: 'step', to: c, inst: k } });
  }
  for (const k of reactionCards(s, pd.by, 'defends').slice(0, 1)) for (const a of listed) if (a.t === 'respond' && a.units.length && !a.evade) out.push({ ...a, boost: { inst: k, unit: a.units[0] } });
  return out;
}
function resolvePending(s: GameState, ids: string[], removeOriginal: boolean, evade?: Extract<Action, { t: 'respond' }>['evade'], boost?: Extract<Action, { t: 'respond' }>['boost']) {
  const pd = s.pending!; s.pending = null;
  const a = s.units[pd.attacker]; if (!a) return;
  const castReaction = (inst: string) => { const pl = s.players[pd.by]; pl.hand.splice(pl.hand.indexOf(inst), 1); pl.cemetery.push(inst); log(s, `${pname(pd.by)} casts ${cardOf(s, inst).name}.`, pd.by); };
  if (evade && pd.target?.unit && s.units[pd.target.unit]) {
    const t = s.units[pd.target.unit]; const nm0 = unitCard(s, t).name;
    if (evade.inst) castReaction(evade.inst);
    if (evade.how === 'bounce') { log(s, `${unitCard(s, rescuer(s, t)!).name} sends ${nm0} back to hand before the attack lands.`, pd.by); removeUnit(s, t, 'hand', 'evaded'); }
    else { t.c = evade.to!; t.r = 'surface'; log(s, `${nm0} ${evade.how === 'teleport' ? 'teleports' : 'moves'} away and evades the attack.`, pd.by); react(s, 'enters', t); }
    s.attacking = undefined; return;
  }
  if (boost && s.units[boost.unit]) { castReaction(boost.inst); const n = castRules(cardOf(s, boost.inst)).find((e) => e.n)?.n ?? 0; const u = s.units[boost.unit]; (u.mods ??= []).push({ atk: n, def: n, turn: s.turn, from: cardOf(s, boost.inst).name }); log(s, `${unitCard(s, u).name} gains +${n} power this turn.`, pd.by); }
  for (const id of ids) { const d = s.units[id]; d.tapped = true; d.c = pd.loc.c; d.r = pd.loc.r; (s.busy ??= []).push(id); }
  if (ids.length) log(s, `${ids.map((id) => unitCard(s, s.units[id]).name).join(', ')} ${pd.kind === 'defend' ? 'defend' : 'intercept'}.`, pd.by);
  if (pd.kind === 'intercept' && !ids.length) return;
  const enemies = [...ids];
  let siteOwner: PlayerId | null = null;
  if (pd.target?.unit) { if (!(removeOriginal && ids.length) && s.units[pd.target.unit]) enemies.unshift(pd.target.unit); }
  if (pd.target?.unit && pd.target.also?.length) for (const id of pd.target.also) { const v = s.units[id]; if (v && !enemies.includes(id) && v.c === pd.loc.c && v.r === pd.loc.r) enemies.push(id); } // Karkemish Chimera
  else if (pd.target?.site && !ids.length) siteOwner = s.sites[pd.loc.c]?.owner ?? null;
  // several enemies: the attacker's controller decides how its strike is split (rulebook p23; Codex "Fight")
  if (enemies.length > 1 && !isDisabled(s, a) && strikeOf(s, a) > 0) {
    s.pending = { kind: 'allocate', by: a.owner, attacker: a.id, loc: pd.loc, target: null, foes: enemies };
    log(s, `${unitCard(s, a).name} faces ${enemies.length} enemies: ${pname(a.owner)} splits its ${strikeOf(s, a)} damage.`, a.owner);
    return;
  }
  if (siteOwner !== null && !enemies.length && has(s, a, 'Summons a Mortal instead of hitting a site') && !isDisabled(s, a)) { // Dame Britomart: the strongest Mortal comes instead of the hit
    const pl = s.players[a.owner]; const m = pl.cemetery.filter((k) => { const d = cardOf(s, k); return d.type === 'Minion' && d.subtypes.some((x) => /^mortal$/i.test(x)); }).sort((x, y) => (cardOf(s, y).attack ?? 0) - (cardOf(s, x).attack ?? 0))[0];
    if (m) { pl.cemetery.splice(pl.cemetery.indexOf(m), 1); const id = `u${s.nextId++}`; const cd = cardOf(s, m); s.units[id] = { id, inst: m, owner: a.owner, c: a.c, r: 'surface', tapped: false, damage: 0, enteredTurn: s.turn, avatar: false, stealthLost: false, lance: cd.keywords.includes('Lance') };
      log(s, `${unitCard(s, a).name} calls ${cd.name} from the cemetery instead of striking the site.`, a.owner); fire(s, m, 'genesis', a.owner, { c: a.c, r: 'surface' }, { unit: id }); return; }
  }
  siteRedirect = pd.target?.redirect; try { fight(s, a.id, enemies, siteOwner); } finally { siteRedirect = undefined; }
}
function manual(s: GameState, a: ManualOp) {
  const say = (t: string) => log(s, `Manual: ${t}`, s.active, true);
  switch (a.op) {
    case 'life': { const pl = s.players[a.p]; pl.life = Math.max(0, pl.life + a.n); if (pl.life > 0) pl.deathsDoor = false; else if (!pl.deathsDoor) { pl.deathsDoor = true; pl.ddTurn = s.turn; } say(`${pname(a.p)} life ${a.n >= 0 ? '+' : ''}${a.n} (now ${pl.life}).`); break; }
    case 'mana': s.players[a.p].mana = Math.max(0, s.players[a.p].mana + a.n); say(`${pname(a.p)} mana ${a.n >= 0 ? '+' : ''}${a.n}.`); break;
    case 'damage': { const u = s.units[a.unit]; if (u) { say(`${a.n} damage to ${unitCard(s, u).name}.`); damageUnit(s, u, a.n); } break; }
    case 'destroy': { const u = s.units[a.unit]; if (u && !u.avatar) { say(`destroy ${unitCard(s, u).name}.`); killUnit(s, u, true); } break; }
    case 'destroyPerm': { const i = s.perms.findIndex((x) => x.id === a.perm); if (i >= 0) { const [m] = s.perms.splice(i, 1); s.players[Number(m.inst[0]) as PlayerId].cemetery.push(m.inst); say(`destroy ${cardOf(s, m.inst).name}.`); } break; }
    case 'tap': { const u = s.units[a.unit]; if (u) { u.tapped = !u.tapped; say(`${u.tapped ? 'tap' : 'untap'} ${unitCard(s, u).name}.`); } break; }
    case 'draw': if (drawCard(s, a.p, a.deck)) say(`${pname(a.p)} draws from the ${a.deck}.`); break;
    case 'discard': { const pl = s.players[a.p]; const i = pl.hand.indexOf(a.inst); if (i >= 0) { pl.hand.splice(i, 1); pl.cemetery.push(a.inst); say(`${pname(a.p)} discards ${cardOf(s, a.inst).name}.`); } break; }
    case 'carry': { const m = s.perms.find((x) => x.id === a.perm); const u = a.unit ? s.units[a.unit] : undefined;
      if (m && m.kind === 'artifact' && m.carrier && (cardOf(s, m.inst).effects.some((e) => e.keyword === "Can't be dropped") || aurasOver(s, m.c, "Artifacts here can't be dropped").length)) { say(`${cardOf(s, m.inst).name} can't be dropped.`); break; }
      if (m && m.kind === 'artifact') { if (u && u.c === m.c) { m.carrier = u.id; m.owner = u.owner; say(`${unitCard(s, u).name} picks up ${cardOf(s, m.inst).name}.`); } else if (!a.unit) { delete m.carrier; say(`${cardOf(s, m.inst).name} is put down.`); } }
      break; }
    case 'buff': { const u = s.units[a.unit]; if (u) { (u.mods ??= []).push({ atk: a.atk, def: a.def, ...(a.turn ? { turn: s.turn } : {}), from: 'manual' }); say(`${unitCard(s, u).name} ${a.atk >= 0 ? '+' : ''}${a.atk} power${a.turn ? ' this turn' : ''}.`); if (!u.avatar && u.damage >= defenseOf(s, u)) killUnit(s, u); } break; }
    case 'grant': { const u = s.units[a.unit]; if (u) { (u.mods ??= []).push({ atk: 0, def: 0, kw: a.keyword, ...(a.turn ? { turn: s.turn } : {}), from: 'manual' }); say(`${unitCard(s, u).name} gains ${a.keyword}${a.turn ? ' this turn' : ''}.`); } break; }
    case 'untap': { const u = s.units[a.unit]; if (u) { u.tapped = false; say(`untap ${unitCard(s, u).name}.`); } break; }
    case 'banish': { const u = s.units[a.unit]; if (u && !u.avatar) { say(`banish ${unitCard(s, u).name}.`); removeUnit(s, u, 'banish', 'by hand'); } break; }
    case 'bounce': { const u = s.units[a.unit]; if (u && !u.avatar) { say(`return ${unitCard(s, u).name} to its owner's hand.`); removeUnit(s, u, 'hand', 'by hand'); } break; }
    case 'note': say(a.text.slice(0, 200)); break;
    case 'teleport': { const u = s.units[a.unit]; if (u && a.c >= 0 && a.c < CELLS) { u.c = a.c; u.r = 'surface'; say(`move ${unitCard(s, u).name}.`); } break; }
  }
}

// ---------- enumeration (AI + move highlighting) ----------
/** Candidate choices for effects `idx`: every target for the first targeted effect, the first valid one for the rest. X is 1. */
/** The next projectile of a multi-shot: one choice per unit it could hit, enemies first (the weakest first, so the AI finishes what it can). */
function shotSets(s: GameState, q: Queued): Choice[][] {
  const sh = q.shots!; const e = cardOf(s, q.inst).effects[sh.idx];
  const there = projectileCandidates(s, q.by, q.loc!, sh.dir[0], sh.dir[1], e?.steps ?? 9, sh.self)
    .sort((a, b) => Number(a.owner === q.by) - Number(b.owner === q.by) || (defenseOf(s, a) - a.damage) - (defenseOf(s, b) - b.damage));
  return there.map((u) => { const c: Choice[] = []; c[sh.idx] = { dir: sh.dir, hit: u.id }; return c; });
}
function choiceSets(s: GameState, p: PlayerId, d: CardDef, idx: number[], origins: Loc[], self?: string): Choice[][] {
  // "A, or B": each option is offered on its own, so one with nothing to act on (no target, no square) does not hide the other
  const alt = idx.map((i) => d.effects[i].alt).find((a) => !!a);
  if (alt && !d.effects.some((e) => e.op === 'playSiteHand')) {
    const opt0 = choiceSets0(s, p, d, idx.filter((i) => d.effects[i].alt?.opt !== 1), origins, self);
    let opt1 = choiceSets0(s, p, d, idx.filter((i) => d.effects[i].alt?.opt !== 0), origins, self).map((c) => { const k = c.slice(); k[alt.at] = { ...(k[alt.at] ?? {}), alt: 1 }; return k; });
    // the second option acts on the first option's target ("Submerge target minion, or pull it into a void"): pick that target for it here
    const ri = idx.find((i) => d.effects[i].alt?.opt === 1 && d.effects[i].who === 'target' && d.effects[i].ref); const t0 = idx.find((i) => d.effects[i].alt?.opt === 0 && d.effects[i].who === 'target' && !d.effects[i].ref);
    if (ri !== undefined && t0 !== undefined && opt1.length) { const e1 = d.effects[ri], e0 = d.effects[t0];
      const cands = Object.values(s.units).filter((u) => u.owner !== p && !(e0.only === 'minion' && u.avatar) && (e1.op !== 'teleport' || !chosenDest(e1) || teleportCells(s, e1, u, origins[0]).length));
      opt1 = cands.flatMap((u) => opt1.slice(0, 1).map((c) => { const k = c.slice(); k[t0] = { ...(k[t0] ?? {}), target: u.id, alt: 1 }; if (e1.op === 'teleport' && chosenDest(e1)) k[ri] = { ...(k[ri] ?? {}), cell: teleportCells(s, e1, u, origins[0])[0] }; return k; })); }
    return [...opt0, ...opt1];
  }
  // Dozmary Pool: every artifact in hand is its own choice, so the player picks which one sinks
  const sk = idx.find((i) => d.effects[i].op === 'sinkArtifact');
  if (sk !== undefined) { const base = choiceSets0(s, p, d, idx, origins, self); if (!base.length) return base; const arts = s.players[p].hand.filter((x) => cardOf(s, x).type === 'Artifact');
    return arts.map((k) => { const c = base[0].slice(); c[sk] = { card: k }; return c; }); }
  return choiceSets0(s, p, d, idx, origins, self);
}
function choiceSets0(s: GameState, p: PlayerId, d: CardDef, idx: number[], origins: Loc[], self?: string): Choice[][] {
  const base: Choice[] = []; let spread = -1;
  for (const i of idx) {
    const e = d.effects[i];
    if (e.who === 'target' && !e.ref) { const t = targetsFor(s, p, d, i, origins, self); if (!t.length) return []; if (spread < 0) spread = i; base[i] = { target: t[0] }; }
    if (e.who === 'object') {
      const o = objectsFor(s, p, d, i, origins, self); const pick: Choice | null = o.units.length ? { target: o.units[0] } : o.perms.length ? { perm: o.perms[0] } : null; if (!pick) return [];
      if (e.op === 'displace') { const cl = displaceCells(s, pick); if (!cl.length) return []; pick.cell = cl[0]; }
      base[i] = pick; continue;
    }
    if (e.x) base[i] = { ...(base[i] ?? {}), n: d.effects.some((x) => x.op === 'castRule' && x.costIs === 'x') ? Math.max(0, s.players[p].mana) : 1 }; // an X cost: the AI spends what it has
    if (e.op === 'maw') { const at = origins[0]?.c; if (at === undefined) return []; const [x0, y0] = xy(at); let bd: [number, number] = [0, p === 0 ? -1 : 1], bs = -1e9; // the AI rolls the boulder through the most enemies
      for (const dv of [[0, -1], [0, 1], [-1, 0], [1, 0]] as [number, number][]) { let sc = 0; for (let k = 1; ; k++) { const nc = cell(x0 + dv[0] * k, y0 + dv[1] * k); if (nc < 0 || !s.sites[nc]) break; for (const u of Object.values(s.units)) if (u.c === nc && u.r === 'surface') sc += (u.owner === p ? -1 : 1) * (u.avatar ? 2 : 1) * Math.min(4, power(s, u) + 1); } if (sc > bs) { bs = sc; bd = dv; } }
      base[i] = { dir: bd }; continue; }
    if (e.op === 'windblast') { base[i] = { dir: [0, p === 0 ? -1 : 1] }; continue; }
    if (e.op === 'attune') { const th = thresholdOf(s, p); base[i] = { n: ELEMENTS.indexOf([...ELEMENTS].sort((x, y) => th[x] - th[y])[0]) }; continue; }
    if (e.op === 'allyStrikes' && base[i]?.target) { // Spin Attack: the ally with the most enemies beside it
      const al = targetsFor(s, p, d, i, origins, self).map((x) => s.units[x]).filter((u) => !!u).map((u) => ({ u, n: Object.values(s.units).filter((v) => v.owner !== p && v.c === u.c && v.r === u.r).length })).filter((x) => x.n > 0).sort((a2, b2) => b2.n - a2.n)[0];
      if (!al) return []; base[i] = { ...base[i], target: al.u.id }; }
    if (e.op === 'swap' && base[i]?.target) { const t0 = s.units[base[i]!.target!]; const others = targetsFor(s, p, d, i, origins, self).filter((x) => x !== t0.id && s.units[x] && s.units[x].c !== t0.c);
      if (!others.length) return []; const b = others.find((x) => (s.units[x].owner === p) !== (t0.owner === p)) ?? others[0]; base[i] = { ...base[i], chain: [b] }; } // the second target: the AI trades an ally's place with an enemy's when it can
    if (e.op === 'push' && base[i]?.target && s.units[base[i]!.target!]) { const v = s.units[base[i]!.target!]; base[i] = { ...base[i], cell: orthAdjacent(v.c).find((c0) => !s.sites[c0]) ?? orthAdjacent(v.c)[0] }; }
    if (e.op === 'brawl' && base[i]?.target && s.units[base[i]!.target!]) { const v = s.units[base[i]!.target!]; const mate = Object.values(s.units).find((u) => u.id !== v.id && u.id !== self && (u.c === v.c && u.r === v.r && (e.only !== 'enemyMinion' || (u.owner !== p && !u.avatar)))); if (!mate) return []; base[i] = { ...base[i], chain: [mate.id] }; }
    if (e.op === 'draw' && !e.deck) base[i] = { ...(base[i] ?? {}), deck: 'spellbook' };
    if (e.op === 'pull' && e.dest !== 'body') { const cl = cellsFor(s, d, i, origins, p).find((x) => Object.values(s.units).some((u) => u.owner !== p && u.r === 'surface' && orthAdjacent(x).includes(u.c))); if (cl === undefined) return []; base[i] = { cell: cl, target: Object.values(s.units).find((u) => u.owner !== p && u.r === 'surface' && orthAdjacent(cl).includes(u.c))!.id }; continue; }
    if (['urge', 'tempt', 'joust', 'shatter', 'backstab', 'duel'].includes(e.op)) continue; // two units: the second is picked with each target below
    if (e.op === 'ransom') { base[i] = { alt: 1 }; continue; }
    if (e.op === 'swapTwo') { base[i] = { skip: true }; continue; }
    if (e.op === 'slideUnit') { base[i] = { ...(base[i] ?? {}), dir: [0, p === 0 ? -1 : 1] }; continue; }
    if (e.op === 'pact') { base[i] = { alt: 1 }; continue; }
    if (e.op === 'link' && e.linkOf !== 'pair') { // Marine Voyage / Minecart Madness: the biggest body of water or span of land that holds one of its own units
      const span = (c0: number) => (e.linkOf === 'water' ? (s.sites[c0]?.inst && isWater(s, c0) ? bodyOf(s, c0) : []) : (s.sites[c0]?.inst && !isWater(s, c0) ? landSpan(s, c0) : []));
      const best = cellsFor(s, d, i, origins, p).map((c0) => ({ c0, n: span(c0).length, mine: Object.values(s.units).some((u) => u.owner === p && span(c0).includes(u.c)) })).filter((x) => x.n >= 2 && x.mine).sort((a2, b2) => b2.n - a2.n)[0];
      if (!best) return []; base[i] = { ...(base[i] ?? {}), cell: best.c0 }; continue; }
    if (e.op === 'link' && e.linkOf === 'pair') { const mine = sitesOf(s, p); if (mine.length < 2) return []; base[i] = { cells: [mine[0], mine[mine.length - 1]] }; continue; }
    if (e.op === 'nameSpell') { // the AI names the spell it has seen most in the opponent's cemetery (open knowledge only)
      const seenN = new Map<string, number>(); for (const k of s.players[other(p)].cemetery) { const cd = cardOf(s, k); if (cd.type !== 'Site') seenN.set(cd.id, (seenN.get(cd.id) ?? 0) + 1); }
      if (!seenN.size) { for (const u of Object.values(s.units)) if (u.owner === other(p) && !u.avatar && !cardOf(s, u.inst).subtypes.includes('Token') && cardOf(s, u.inst).category !== 'Token') seenN.set(cardOf(s, u.inst).id, (seenN.get(cardOf(s, u.inst).id) ?? 0) + 1); for (const m of s.perms) if (m.owner === other(p) && cardOf(s, m.inst).type !== 'Site' && cardOf(s, m.inst).category !== 'Token') seenN.set(cardOf(s, m.inst).id, (seenN.get(cardOf(s, m.inst).id) ?? 0) + 1); } // else a spell the opponent has in play (also open knowledge)
      const top = [...seenN.entries()].sort((a2, b2) => b2[1] - a2[1])[0]; if (!top && e.on === 'cast') return []; base[i] = top ? { cards: [`card:${top[0]}`] } : {}; continue; }
    if (e.op === 'knight') { // Knighthood: the costliest Knight, Sir or Dame in hand, onto an Ordinary Mortal of its own
      const at = Object.values(s.units).find((u) => u.owner === p && !u.avatar && cardOf(s, u.inst).rarity === 'Ordinary' && unitCard(s, u).subtypes.includes('Mortal'))?.c;
      const k = s.players[p].hand.filter((x) => { const cd = cardOf(s, x); return cd.type === 'Minion' && (cd.subtypes.includes('Knight') || /^(Sir|Dame)\b/.test(cd.name)); }).sort((a2, b2) => cardOf(s, b2).cost - cardOf(s, a2).cost)[0];
      if ((!k || at === undefined) && e.on === 'cast' && d.effects.filter((x) => x.on === 'cast').length === 1) return []; // nothing to knight: not worth a card
      base[i] = k && at !== undefined ? { cards: [k], cell: at } : { skip: true }; continue; }
    if (e.op === 'scorch') { // Scorched Earth: its own sites where enemies stand and no ally does
      const cells = sitesOf(s, p).filter((c0) => Object.values(s.units).some((u) => u.c === c0 && u.owner !== p) && !Object.values(s.units).some((u) => u.c === c0 && u.owner === p)); if (!cells.length && d.effects.filter((x) => x.on === 'cast').length === 1) return []; base[i] = cells.length ? { cells } : {}; continue; }
    if (e.op === 'legacy') { base[i] = { cards: s.players[p].cemetery.filter((k) => cardOf(s, k).rarity === 'Unique') }; continue; } // the AI shuffles back every Unique it lost
    if (e.op === 'replicate') { const m = s.perms.filter((x) => x.kind === 'artifact' && x.carrier && s.units[x.carrier]?.owner === p && (s.units[x.carrier].avatar || has(s, s.units[x.carrier], 'Spellcaster')) && (!origins.length || origins.some((o) => o.c === s.units[x.carrier!].c))).sort((a2, b2) => cardOf(s, b2.inst).cost - cardOf(s, a2.inst).cost)[0]; if (!m) return []; base[i] = { ...(base[i] ?? {}), perm: m.id }; continue; } // the AI: copy the costliest artifact the caster carries
    if (e.op === 'accuse') { base[i] = {}; continue; }
    if (e.op === 'sphinx') { const all = [...s.players[0].cemetery, ...s.players[1].cemetery].filter((k) => cardOf(s, k).type !== 'Site'); const pair = all.flatMap((a, x) => all.slice(x + 1).filter((b) => cardOf(s, a).name === cardOf(s, b).name).map((b) => [a, b]))[0]; base[i] = pair ? { cards: pair } : { skip: true }; continue; }
    if (e.op === 'harpoon') { const v = Object.values(s.units).find((u) => !u.avatar && u.owner !== p && origins.some((o) => orthAdjacent(o.c).includes(u.c)) && isWater(s, u.c) && !!s.sites[u.c]?.inst); if (!v) return []; base[i] = { target: v.id }; continue; }
    if (e.op === 'throwAlly') { const cl = origins[0] ? nearby(origins[0].c).filter((c0) => c0 !== origins[0].c && !!s.sites[c0]?.inst) : []; if (!cl.length) return []; base[i] = { ...(base[i] ?? {}), cell: cl[0] }; continue; }
    if (e.op === 'xera') { const dead = s.players[p].cemetery.filter((k) => cardOf(s, k).type === 'Minion').sort((a, b) => cardOf(s, b).cost - cardOf(s, a).cost); base[i] = dead.length >= 3 ? { cards: dead.slice(0, 3) } : { skip: true }; continue; }
    if (e.op === 'voidSite') { const cl = origins[0] ? orthAdjacent(origins[0].c).filter((c0) => !!s.sites[c0]?.inst && s.sites[c0]!.owner !== p && !Object.values(s.units).some((u) => u.c === c0 && (u.avatar || u.owner === p))) : []; base[i] = cl.length ? { cell: cl[0] } : { skip: true }; continue; }
    if (e.op === 'goblet') { const m = s.perms.find((x) => cardOf(s, x.inst).id === d.id && origins.some((o) => o.c === (x.carrier && s.units[x.carrier] ? s.units[x.carrier].c : x.c))); if (!m) return []; if (m.full !== undefined) { base[i] = { alt: 0 }; continue; }
      const here = Object.values(s.units).filter((u) => !u.avatar && u.owner === p && origins.some((o) => o.c === u.c)).sort((a, b) => power(s, a) - power(s, b)); if (!here.length) return []; base[i] = { target: here[0].id }; continue; }
    if (e.op === 'stepStrike' && base[i]?.target && s.units[base[i]!.target!]) { // the AI's path: the one past the most enemies
      const me = s.units[base[i]!.target!]; const foes = (at: Loc) => Object.values(s.units).filter((u) => u.owner !== me.owner && u.c === at.c && u.r === at.r).length;
      let best: number[] = [], bestN = -1;
      for (const a1 of [-1, ...orthAdjacent(me.c)]) for (const a2 of [-1, ...(a1 < 0 ? [] : orthAdjacent(a1))]) { const want = [a1, a2].filter((x) => x >= 0); const path = stepPath(s, me, want, e.steps ?? 2); if (path.length !== want.length) continue;
        const k = [{ c: me.c, r: me.r }, ...path].filter((l, j, all) => all.findIndex((y) => y.c === l.c && y.r === l.r) === j).reduce((t0, l) => t0 + foes(l), 0); if (k > bestN) { bestN = k; best = want; } }
      base[i] = { ...base[i], cells: best };
    }
    if (e.op === 'harvest') { const own = sitesOf(s, p).filter((c0) => !!s.sites[c0]?.inst); if (!own.length) return []; const foe = s.units[s.players[other(p)].avatar]; // Harvest Festival: the allied site nearest the enemy Avatar
      const dist = (c0: number) => { if (!foe) return 0; const [x, y] = xy(c0), [fx, fy] = xy(foe.c); return Math.abs(x - fx) + Math.abs(y - fy); }; base[i] = { ...(base[i] ?? {}), cell: own.sort((a2, b2) => dist(a2) - dist(b2))[0] }; }
    if (e.on === 'cast' && d.effects.filter((x) => x.on === 'cast').every((x) => x.who === 'unitsHere' && x.only === 'minion') && origins.length && !origins.some((o) => Object.values(s.units).some((u) => !u.avatar && u.c === o.c && u.r === o.r))) return []; // the AI: Psionic Blast with no minion here
    if (e.op === 'herd') { // Led Astray: the square with the most enemy minions that can all step together somewhere
      const foesAt = (at: number) => Object.values(s.units).filter((u) => u.owner !== p && !u.avatar && u.c === at && u.r === 'surface');
      const opts = cellsFor(s, d, i, origins, p).map((at) => { const foes = foesAt(at); const to = foes.length ? orthAdjacent(at).find((x) => foes.every((u) => stepOk(s, u, { c: at, r: 'surface' }, { c: x, r: 'surface' }))) : undefined; return { at, foes, to }; })
        .filter((x) => x.to !== undefined).sort((a2, b2) => b2.foes.length - a2.foes.length);
      if (!opts.length) return []; base[i] = { ...base[i], cell: opts[0].at, units: opts[0].foes.map((u) => u.id), to: opts[0].to }; }
    if (e.op === 'burnBook') { const o = other(p); const doc = s.perms.find((m) => m.owner === o && isDocument(s, m.inst)); const mag = s.players[o].cemetery.find((x) => cardOf(s, x).type === 'Magic');
      if (!doc && !mag) return []; base[i] = doc ? { perm: doc.id } : { cards: [mag!] }; continue; }
    if (e.op === 'suffer') { const weakest = Object.values(s.units).filter((u) => !u.avatar && u.owner === p).sort((x, y) => power(s, x) - power(s, y))[0];
      const ps = (['artifact', 'aura'] as const).map((k) => s.perms.find((m) => m.owner === p && m.kind === k)?.id).filter((x): x is string => !!x);
      base[i] = { ...(weakest ? { target: weakest.id } : {}), perms: e.on === 'asked' ? ps : [] }; continue; }
    if (e.op === 'stepEach') { // the AI walks each ally towards the enemy Avatar
      const foe = s.units[s.players[other(p)].avatar]; const dist = (c0: number) => Math.abs(xy(c0)[0] - xy(foe.c)[0]) + Math.abs(xy(c0)[1] - xy(foe.c)[1]); const paths: Record<string, number[]> = {};
      for (const u of Object.values(s.units).filter((x) => x.owner === p && !x.avatar && x.r === 'surface')) { const path: number[] = []; let at = u.c;
        for (let k = 0; k < (e.steps ?? 2); k++) { const nx = orthAdjacent(at).filter((x) => !!s.sites[x]?.inst && dist(x) < dist(at) && stepPath(s, u, [...path, x], e.steps ?? 2).length === path.length + 1)[0]; if (nx === undefined) break; path.push(nx); at = nx; }
        if (path.length) paths[u.id] = path; }
      if (!Object.keys(paths).length) return []; base[i] = { paths }; continue; }
    if (e.op === 'siteSwap') { const c0 = self && s.units[self] ? s.units[self].c : origins[0]?.c; const cl = c0 === undefined ? [] : siteSwapCells(s, e, c0, p); if (!cl.length) { if (e.optional) { base[i] = { skip: true }; continue; } return []; } base[i] = { cell: cl[0] }; continue; }
    if (e.op === 'assault' && base[i]?.target && s.units[base[i]!.target!]) { const me = s.units[base[i]!.target!]; const foes = Object.values(s.units).filter((u) => u.owner !== p && nearby(me.c).includes(u.c)).sort((a, b) => (a.avatar ? 1 : 0) - (b.avatar ? 1 : 0) || (cardOf(s, a.inst).defense - a.damage) - (cardOf(s, b.inst).defense - b.damage));
      let left = power(s, me); const split: Record<string, number> = {}; for (const f of foes) { if (left <= 0) break; const k = f.avatar ? left : Math.min(left, Math.max(1, cardOf(s, f.inst).defense - f.damage)); split[f.id] = k; left -= k; }
      if (!Object.keys(split).length) return []; base[i] = { ...base[i], split }; continue; }
    if (e.op === 'stampede') { const me = self ? s.units[self] : undefined; if (!me) return []; const foe = s.units[s.players[other(p)].avatar]; // the AI charges toward the enemy Avatar
      const dirs = orthAdjacent(me.c).filter((k) => stepOk(s, me, { c: me.c, r: me.r }, { c: k, r: 'surface' })).sort((a, b) => (Math.abs(xy(a)[0] - xy(foe.c)[0]) + Math.abs(xy(a)[1] - xy(foe.c)[1])) - (Math.abs(xy(b)[0] - xy(foe.c)[0]) + Math.abs(xy(b)[1] - xy(foe.c)[1])));
      if (!dirs.length) return []; base[i] = { cell: dirs[0] }; continue; }
    if (e.op === 'heir') { const dead = ([0, 1] as PlayerId[]).flatMap((q) => s.players[q].cemetery).filter((k) => knightly(cardOf(s, k))).sort((a, b) => cardOf(s, b).attack - cardOf(s, a).attack); if (dead.length) base[i] = { cards: [dead[0]] }; continue; }
    if (e.op === 'trade') { const pl = s.players[p]; let pair: string[] | undefined; for (const h of pl.hand) { const a0 = cardOf(s, h); if (a0.type !== 'Artifact') continue; const k = (pl.collection ?? []).find((x) => { const b0 = cardOf(s, x); return b0.type === 'Artifact' && b0.rarity === a0.rarity && b0.cost > a0.cost; }); if (k) { pair = [h, k]; break; } }
      base[i] = pair ? { cards: pair } : { skip: true }; continue; }
    if (e.op === 'constrict') { const me = self ? s.units[self] : undefined; if (!me) return []; let best: Choice | undefined, bp = -1; // the AI grabs the strongest enemy minion it can reach
      for (const c0 of [me.c, ...orthAdjacent(me.c)]) { if (c0 !== me.c && !stepOk(s, me, { c: me.c, r: me.r }, { c: c0, r: me.r })) continue; for (const v of Object.values(s.units)) if (v.c === c0 && v.r === me.r && !v.avatar && v.owner !== p && !v.carriedBy && power(s, v) > bp) { bp = power(s, v); best = { ...(c0 !== me.c ? { cell: c0 } : {}), units: [v.id] }; } }
      if (!best) return []; base[i] = best; continue; }
    if (e.op === 'mimic') { const m = s.perms.filter((x) => x.kind === 'artifact' && x.owner !== p && !cardOf(s, x.inst).subtypes.includes('Monument')).sort((a, b) => cardOf(s, b.inst).cost - cardOf(s, a.inst).cost)[0]; base[i] = m ? { perm: m.id } : { skip: true }; continue; }
    if (e.op === 'monsterMorph') { const v = fitSubj ? s.units[fitSubj] : undefined; const mon = s.players[p].hand.filter((k) => { const cd = cardOf(s, k); return cd.type === 'Minion' && cd.subtypes.some((x) => /^monster$/i.test(x)); }).sort((a, b) => cardOf(s, b).attack - cardOf(s, a).attack)[0];
      base[i] = !v ? {} : v.owner === p ? (mon && cardOf(s, mon).attack > power(s, v) ? { card: mon } : { skip: true }) : { skip: true }; continue; } // the AI only improves its own minions
    if (e.op === 'deathspeak') { const dd = s.players[p].deathsDoor; const dead = ([0, 1] as PlayerId[]).flatMap((q) => s.players[q].cemetery).filter((k) => { const cd = cardOf(s, k); return cd.type === 'Minion' && effectsOn(cd, 'genesis').some((x) => !needsChoice(cd.effects[x])) && (dd || cd.cost <= s.players[p].mana); }).sort((a, b) => cardOf(s, b).cost - cardOf(s, a).cost); // the AI echoes the costliest Genesis it can afford
      if (!dead.length) return []; base[i] = { cards: [dead[0]] }; continue; }
    if (e.op === 'animate') { const me = self ? s.units[self] : undefined; const m = me ? s.perms.filter((x) => x.kind === 'artifact' && !x.under && nearby(me.c).includes(x.carrier && s.units[x.carrier] ? s.units[x.carrier].c : x.c) && !cardOf(s, x.inst).subtypes.includes('Monument')).sort((a2, b2) => (b2.owner !== p ? 1 : 0) - (a2.owner !== p ? 1 : 0) || cardOf(s, b2.inst).cost - cardOf(s, a2.inst).cost)[0] : undefined; if (!m || cardOf(s, m.inst).cost < 1) return []; base[i] = { perm: m.id }; continue; } // the AI takes the enemy's dearest artifact
    if (e.op === 'animateAura') { const m = s.perms.filter((x) => x.kind === 'aura' && x.owner === p).sort((a2, b2) => cardOf(s, b2.inst).cost - cardOf(s, a2.inst).cost)[0]; base[i] = m && cardOf(s, m.inst).cost >= 2 ? { perm: m.id } : { skip: true }; continue; } // the AI wakes its own dearest aura
    if (e.op === 'stitch') { let best: string[] = []; for (const q of [0, 1] as const) { const ks = s.players[q].cemetery.filter((k) => cardOf(s, k).type === 'Minion').sort((a2, b2) => (cardOf(s, b2).attack ?? 0) - (cardOf(s, a2).attack ?? 0)).slice(0, e.n ?? 3); const t = (xs: string[]) => xs.reduce((a2, k) => a2 + (cardOf(s, k).attack ?? 0), 0); if (t(ks) > t(best)) best = ks; } base[i] = { cards: best }; continue; } // the AI stitches the strongest three of one cemetery
    if (e.op === 'mephSummon') { const me = self ? s.units[self] : undefined; const k = s.players[p].hand.filter((x) => cardOf(s, x).type === 'Minion' && evilCard(cardOf(s, x))).sort((a2, b2) => cardOf(s, b2).cost - cardOf(s, a2).cost)[0]; const at = me ? orthAdjacent(me.c).find((c0) => !!s.sites[c0]?.inst) : undefined; if (!k || at === undefined) return []; base[i] = { card: k, cell: at }; continue; } // the AI calls its dearest Evil minion
    if (e.op === 'mask') { const k = (s.players[p].collection ?? []).find((x) => cardOf(s, x).type === 'Avatar'); if (!k) return []; base[i] = { card: k }; continue; }
    if (e.op === 'contract') { const v = Object.values(s.units).filter((u) => accordOk(s, u, p, e)).sort((a2, b2) => power(s, a2) - power(s, b2))[0]; if (v && (power(s, v) <= 1 || s.players[p].life <= (e.n ?? 4) + 4)) base[i] = { units: [v.id] }; else if (s.players[p].life <= (e.n ?? 4) + 4) return []; else base[i] = {}; continue; } // the AI pays in kind when it's cheap or life is short
    if (e.op === 'rasputin') { const v = Object.values(s.units).filter((u) => u.owner === p && !u.avatar && isEvilFor(s, u, p)).sort((a, b) => power(s, b) - power(s, a))[0]; if (!v || s.players[p].mana < d.cost) return []; base[i] = { target: v.id }; continue; } // the AI rises in its strongest Evil ally
    if (e.op === 'gargoyle') { base[i] = { alt: e.on === 'endTurn' ? 1 : 0 }; continue; } // the AI flies on its turn and stands as stone through the other's
    if (e.op === 'bust') { const dead = ([0, 1] as PlayerId[]).flatMap((q) => s.players[q].cemetery).filter((k) => cardOf(s, k).type === 'Minion').sort((a, b) => cardOf(s, b).effects.length - cardOf(s, a).effects.length); base[i] = dead.length ? { cards: [dead[0]] } : {}; continue; } // the AI takes the dead minion with the most abilities
    if (e.op === 'evict') { let best: Choice | undefined, bs = 0; for (const k of sitesOf(s, p).filter((x) => isWater(s, x))) for (const dv of [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]) { const path = snowPath(s, k, dv[0], dv[1]).slice(1); const sc = Object.values(s.units).filter((u) => u.owner !== p && u.r === 'surface' && path.slice(0, -1).includes(u.c)).length; if (sc > bs) { bs = sc; best = { cell: k, dir: dv }; } } // the AI sweeps the most enemies away
      if (!best) return []; base[i] = best; continue; }
    if (e.op === 'archimago') { const mags = s.players[p].cemetery.filter((k) => cardOf(s, k).type === 'Magic').sort((a, b) => cardOf(s, b).cost - cardOf(s, a).cost); if (mags.length < (e.n ?? 3) || cardOf(s, mags[0]).cost > s.players[p].mana) return []; base[i] = { cards: mags.slice(0, e.n ?? 3) }; continue; } // the AI copies its costliest magic it can afford
    if (e.op === 'pullApart') { let best: Choice | undefined, bs = 0; for (let k = 0; k < CELLS; k++) for (const dv of [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]) { const L = pullLine(s, k, dv); if (!L) continue; // the AI tears the realm where enemy minions stand around the rift
        const sc = Object.values(s.units).filter((u) => !u.avatar && nearby(k).includes(u.c) && !L.seg.includes(u.c)).reduce((a, u) => a + (u.owner === p ? -1 : 1), 0); if (sc > bs) { bs = sc; best = { cell: k, dir: dv }; } }
      if (!best) return []; base[i] = best; continue; }
    if (e.op === 'corpseBlast') { const dead = ([0, 1] as const).flatMap((q) => s.players[q].cemetery).filter((k) => cardOf(s, k).type === 'Minion').sort((a2, b2) => (cardOf(s, b2).attack ?? 0) - (cardOf(s, a2).attack ?? 0)); if (!dead.length) return [];
      let best = -1, bs = 0; for (let y = 0; y < ROWS - 1; y++) for (let x = 0; x < COLS - 1; x++) { const tl = cell(x, y); let sc = 0, k = 0; for (const c0 of [tl, tl + 1, tl + COLS, tl + COLS + 1]) { if (!s.sites[c0]?.inst) continue; const dk = dead[k++]; const pw = dk ? cardOf(s, dk).attack ?? 0 : 0; for (const u of Object.values(s.units).filter((u2) => u2.c === c0 && u2.r === 'surface')) sc += (u.owner === p ? -1 : 1) * Math.min(pw, power(s, u) + 1) * (u.avatar ? 2 : 1); } if (sc > bs) { bs = sc; best = tl; } }
      if (best < 0) return []; base[i] = { cell: best, cards: dead.slice(0, 4) }; continue; } // the AI hurls its heaviest corpses where they hurt the enemy most
    if (e.op === 'quake') { let best = -1, bs = 0; for (let y = 0; y < ROWS - 1; y++) for (let x = 0; x < COLS - 1; x++) { const ring = [cell(x, y), cell(x + 1, y), cell(x + 1, y + 1), cell(x, y + 1)]; // the AI buries enemies that can't live underground
        const sc = Object.values(s.units).filter((u) => ring.includes(u.c) && !u.avatar && u.r === 'surface' && !!s.sites[u.c]?.inst && !isWater(s, u.c)).reduce((a, u) => a + (canOperate(s, u, 'underground') ? 0 : (u.owner === p ? -1 : 1) * Math.max(1, power(s, u))), 0); if (sc > bs) { bs = sc; best = ring[0]; } }
      if (best < 0) return []; base[i] = { cell: best }; continue; }
    if (e.op === 'undertake') { const at = origins[0]?.c; base[i] = at === undefined ? { skip: true } : { units: Object.values(s.units).filter((u) => u.c === at && !u.avatar && !u.carriedBy && (u.owner === p ? u.r === 'under' : u.r === 'surface' && !canOperate(s, u, 'underground'))).map((u) => u.id) }; continue; } // the AI buries enemies that can't live underground and raises its own
    if (e.op === 'bury' && e.on === 'asked') { const q = other(p); const av = s.units[s.players[q].avatar]; const okc = buryCells(s, q, e.buryOn ?? 'land'); // the AI buries it as far from its owner's Avatar as it can
      const far = okc.sort((a, b) => { const [ax, ay] = xy(a), [bx, by] = xy(b), [vx, vy] = av ? xy(av.c) : [0, 0]; return (Math.abs(bx - vx) + Math.abs(by - vy)) - (Math.abs(ax - vx) + Math.abs(ay - vy)); })[0]; base[i] = far !== undefined ? { cell: far } : {}; continue; }
    if (e.op === 'hide') { const me = self ? s.units[self] : undefined; const m = me ? s.perms.find((x) => x.kind === 'artifact' && x.owner !== p && !cardOf(s, x.inst).subtypes.includes('Monument') && nearby(me.c).includes(x.carrier && s.units[x.carrier] ? s.units[x.carrier].c : x.c)) : undefined; base[i] = m ? { perm: m.id } : {}; continue; } // the AI hides an enemy artifact
    if (e.op === 'sinkArtifact') { const k = s.players[p].hand.filter((x) => cardOf(s, x).type === 'Artifact').sort((a2, b2) => cardOf(s, b2).cost - cardOf(s, a2).cost)[0]; base[i] = k ? { card: k } : { skip: true }; continue; } // the AI sinks its costliest artifact for free
    if (e.op === 'ballLightning') { const o = origins[0]; if (!o) return []; const out: [number, number][] = []; let at: Loc = o; let prev: [number, number] | undefined; const D: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (let k = 0; k < (e.falloff ?? []).length; k++) { const opts = D.filter((dv) => !prev || dv[0] !== prev[0] || dv[1] !== prev[1]); const dv = opts.find((x) => { const h = boltNext(s, p, at, x[0], x[1], k === 0); return !!h && h.owner !== p; }); if (!dv) break; // the AI bounces it only between enemies
        const h = boltNext(s, p, at, dv[0], dv[1], k === 0)!; out.push(dv); at = { c: h.c, r: h.r }; prev = dv; }
      base[i] = { dirs: out }; continue; }
    if (e.op === 'snow') { const score = (path: number[], k0: (u: Unit) => boolean) => Object.values(s.units).filter((u) => path.includes(u.c) && u.r === 'surface' && !k0(u) && !(u.avatar && u.owner !== p && s.players[u.owner].ddTurn === s.turn)).reduce((a, u) => a + (u.owner === p ? -1 : 1) * (u.avatar ? 2 : 1), 0); // the AI rolls snow over more enemies than allies (an Avatar immune at death's door doesn't count)
      if (e.snow === 'ball') { const o = origins[0]; if (!o) return []; let best: [number, number] | undefined, bs = 0; for (const dv of [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]) { const sc = score(snowPath(s, o.c, dv[0], dv[1]), (u) => u.id === self || (u.c === o.c && u.owner === p)); if (sc > bs) { bs = sc; best = dv; } } if (!best) return []; base[i] = { dir: best }; continue; } // no roll gathers more enemies than allies: not worth the card
      if (e.snow === 'peaks') { const cl = sitesOf(s, p).filter((c0) => score(snowPath(s, c0, 0, p === 0 ? -1 : 1), () => false) > 0); if (!cl.length) return []; base[i] = { cells: cl }; continue; }
      continue; }
    if (e.op === 'regurg') { const me = self ? s.units[self] : undefined; if (!me) return [];
      if (me.gut === undefined) { const dead = ([0, 1] as PlayerId[]).flatMap((q) => s.players[q].cemetery).filter((k) => cardOf(s, k).type === 'Minion').sort((a, b) => cardOf(s, b).attack - cardOf(s, a).attack); base[i] = dead.length ? { cards: [dead[0]] } : {}; continue; }
      const dirs = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]).filter(([dx, dy]) => { const h = projectileHit(s, p, { c: me.c, r: me.r }, dx, dy, 9, me.id); return !!h && h.owner !== p; }); // the AI spits at an enemy, or anywhere it can
      base[i] = { dir: dirs[0] ?? shotDirs(s, p, { c: me.c, r: me.r })[0] ?? [1, 0] }; continue; }
    if (e.on === 'cast' && e.who === 'enemiesNearby' && d.effects.filter((x) => x.on === 'cast').length === 1 && origins.length && !origins.some((o) => Object.values(s.units).some((u) => u.owner !== p && (e.only !== 'minion' || !u.avatar) && nearby(o.c).includes(u.c) && fits(s, e, u, self, undefined, p)))) return []; // the AI: Frost Nova with no enemy nearby does nothing
    if (e.on === 'cast' && e.op === 'draw' && e.amount === 'uniqueAllies' && d.effects.filter((x) => x.on === 'cast').length === 1 && !Object.values(s.units).some((u) => u.owner === p && cardOf(s, u.inst).rarity === 'Unique')) return []; // the AI: King's Council with no Unique ally draws nothing
    if (e.on === 'cast' && d.effects.filter((x) => x.on === 'cast' && x.op !== 'castRule').length === 1 && ( // the AI: nothing for the spell to do
      (e.op === 'summon' && e.places === 'bordersEnemy' && !sitesOf(s, p).some((c) => orthAdjacent(c).some((n) => s.sites[n]?.owner === other(p)))) // Border Militia
      || (e.op === 'heal' && e.who === 'allyUnits' && !Object.values(s.units).some((u) => u.owner === p && u.damage > 0)) // Font of Life
      || (e.op === 'heal' && e.who === 'controller' && (s.players[p].deathsDoor || s.players[p].life >= maxLife(s, p))) // Divine Healing at full life
      || (e.op === 'raise' && ![0, 1].some((q) => s.players[q].cemetery.some((k) => cardOf(s, k).type === 'Minion'))) // Raise Dead with no dead minion
      || (e.op === 'pick' && e.pick?.to === 'hand' && e.pick.zones?.length === 1 && e.pick.zones[0] === 'cemetery' && e.pick.filter?.type?.length === 1 && !s.players[p].cemetery.some((k) => cardOf(s, k).type === e.pick!.filter!.type![0])) // Rescue with no minion in the cemetery
      || (e.op === 'damage' && e.who === 'enemyMinions' && !Object.values(s.units).some((u) => u.owner !== p && !u.avatar && (!e.surface || u.r === 'surface'))) // Murder of Crows with no enemy minion
      || (e.op === 'teleport' && e.who === 'allyMinions' && e.dest === 'caster' && !Object.values(s.units).some((u) => u.owner === p && !u.avatar && !origins.some((o) => o.c === u.c))) // Recall with every ally already here
      || (e.op === 'draw' && e.amount === 'allyRarities' && !Object.values(s.units).some((u) => u.owner === p && !u.avatar)) // Unlikely Alliance with no allied minion
      || (e.op === 'band' && !origins.some((o) => Object.values(s.units).some((u) => !u.avatar && nearby(o.c).includes(u.c) && unitCard(s, u).subtypes.includes('Undead')) || s.perms.some((m) => m.kind === 'artifact' && nearby(o.c).includes(m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c) && cardOf(s, m.inst).subtypes.includes('Instrument')))) // Necronomiconcert with no Undead or Instrument nearby
      || (e.op === 'grasp' && !Object.values(s.units).some((u) => u.owner === p && u.r === 'under')) // Grasping Ground with no burrowed ally
      || (e.op === 'pick' && e.pick?.to === 'summon' && e.pick.zones?.length === 1 && e.pick.zones[0] === 'anyCemetery' && !!e.pick.filter?.sub?.length && ![0, 1].some((q) => s.players[q].cemetery.some((k) => { const cd = cardOf(s, k); return cd.type === 'Minion' && cd.subtypes.some((x) => e.pick!.filter!.sub!.some((y) => y.toLowerCase() === x.toLowerCase())); }))) // Carrionette with no Undead in a cemetery
      || (e.op === 'rubbleMany' && [...Array(CELLS).keys()].every((c0) => !!s.sites[c0])))) return []; // Star-seeds of Uhr
    if (e.on === 'cast' && (e.who === 'unitsNearby' || e.who === 'allMinions') && ['banish', 'damage', 'destroy'].includes(e.op) && d.effects.filter((x) => x.on === 'cast' && x.op !== 'castRule').length === 1 && origins.length) { // the AI: Deliverance with no Evil foe nearby, or more allies than enemies caught
      const hit = Object.values(s.units).filter((u) => !(e.only === 'minion' && u.avatar) && u.id !== self && (e.who === 'allMinions' ? !u.avatar : origins.some((o) => nearby(o.c).includes(u.c))) && fits(s, e, u, self, undefined, p));
      const foes = hit.filter((u) => u.owner !== p).length, mine = hit.filter((u) => u.owner === p).length; if (!foes || mine > foes) return []; }
    if (e.on === 'cast' && e.op === 'banish' && e.aurasToo && e.who === 'unitsNearby' && origins.length && !origins.some((o) => Object.values(s.units).some((u) => !u.avatar && nearby(o.c).includes(u.c) && fits(s, e, u, self, undefined, p)) || s.perms.some((m) => m.kind === 'aura' && permCells(s, m).some((c0) => nearby(o.c).includes(c0))))) return []; // the AI: Sjaelström with no Spirit or aura nearby
    if (e.on === 'cast' && e.op === 'swapLife' && s.players[p].life >= s.players[other(p)].life) return []; // the AI: Twist of Fate only when behind on life
    if (e.on === 'cast' && e.op === 'revive' && !s.players[p].deathsDoor && d.effects.filter((x) => x.on === 'cast').length === 1) return []; // the AI: Divine Intervention does nothing off Death's Door
    if (e.op === 'chant') { const at = origins[0]?.c; const us = at === undefined ? [] : Object.values(s.units).filter((u) => u.owner === p && !u.avatar && !u.tapped && nearby(at).includes(u.c)).slice(0, 3).map((u) => u.id); if (!us.length) return []; base[i] = { units: us }; continue; } // the AI chants with up to three idle minions
    if (e.op === 'shapeshift') { const mine = Object.values(s.units).filter((u) => u.owner === p && !u.avatar).sort((a, b) => power(s, a) - power(s, b))[0]; // the AI turns its weakest minion into the strongest it sees
      const best = s.players[p].spellbook.slice(0, e.n ?? 5).filter((k) => cardOf(s, k).type === 'Minion').sort((a, b) => cardOf(s, b).attack - cardOf(s, a).attack)[0];
      base[i] = mine && best && cardOf(s, best).attack > power(s, mine) ? { target: mine.id, card: best } : mine ? { target: mine.id } : {}; continue; }
    if (e.op === 'grasp') { const pick: string[] = []; const used = new Set<string>(); // the AI drags down the strongest enemies above its burrowed allies
      for (const v of Object.values(s.units).filter((u) => u.owner !== p && !u.avatar && u.r === 'surface').sort((a, b) => power(s, b) - power(s, a))) { const g = Object.values(s.units).find((a) => a.owner === p && a.r === 'under' && a.c === v.c && !used.has(a.id)); if (g && !isWater(s, v.c)) { used.add(g.id); pick.push(v.id); } }
      base[i] = { units: pick }; continue; }
    if (e.op === 'assort') { const x = Math.max(0, s.players[p].mana); const seen = new Set<string>(); const pick: string[] = []; let left = x;
      for (const k of [...s.players[p].spellbook].sort((a, b) => cardOf(s, b).cost - cardOf(s, a).cost)) { const cd = cardOf(s, k); if (cd.type !== 'Minion' || !cd.subtypes.some((y) => /^beast$/i.test(y)) || seen.has(cd.name) || cd.cost > left) continue; seen.add(cd.name); pick.push(k); left -= cd.cost; }
      if (!pick.length) return []; // no Beast it could fetch: not worth a card
      base[i] = { n: x - left, cards: pick }; continue; }
    if (e.op === 'whirl') { let best = -1, bs = -99; // the AI spins enemies off the edge, or else anywhere with enemies
      for (let y = 0; y < ROWS - 1; y++) for (let x = 0; x < COLS - 1; x++) for (const alt of [0, 1]) { const ring = [cell(x, y), cell(x + 1, y), cell(x + 1, y + 1), cell(x, y + 1)]; let sc = 0;
        for (const u of Object.values(s.units)) { if (!ring.includes(u.c) || u.r !== 'surface' || !s.sites[u.c]?.inst) continue; const k = ring[(ring.indexOf(u.c) + (alt ? 3 : 1)) % 4]; const w = u.owner === p ? -1 : 1; sc += w * (!s.sites[k] && !u.avatar ? 5 : 0.1); }
        if (sc > bs) { bs = sc; best = cell(x, y) * 2 + alt; } }
      if (bs <= 0) return []; base[i] = { cell: best >> 1, alt: best & 1 }; continue; }
    if (e.op === 'quest' && e.on === 'asked') { const me = origins[0]; const far = s.sites.map((x, k) => (x?.inst ? k : -1)).filter((k) => k >= 0).sort((a, b) => (me ? Math.abs(xy(b)[0] - xy(me.c)[0]) + Math.abs(xy(b)[1] - xy(me.c)[1]) - Math.abs(xy(a)[0] - xy(me.c)[0]) - Math.abs(xy(a)[1] - xy(me.c)[1]) : 0)); if (!far.length) return []; base[i] = { cell: far[0] }; continue; } // the opponent picks the farthest site
    if (e.op === 'roadSite' && e.on === 'asked') { const site = s.players[p].hand.find((x) => cardOf(s, x).type === 'Site'); const cl = origins[0] ? roadCells(s, origins[0].c) : [];
      base[i] = site && cl.length ? { card: site, cell: cl[0] } : { skip: true }; continue; }
    if (e.op === 'flank') { base[i] = { units: [] }; continue; } // the AI keeps its allies where they are
    if (e.op === 'toll' && e.on === 'asked') { const h = s.players[p].hand; const cheap = [...h].sort((x, y) => cardOf(s, x).cost - cardOf(s, y).cost)[0]; base[i] = cheap ? { card: cheap } : {}; continue; }
    if (e.op === 'transform' && !e.fromHand && !e.intoName) { const card = s.players[p].hand.find((x) => transformCardOk(s, d, e, x)); if (!card) return []; base[i] = { ...(base[i] ?? {}), card }; }
    if (e.op === 'slide') { base[i] = { dir: [p === 0 ? 1 : -1, 0] }; continue; }
    if (e.op === 'shiftRealm') { base[i] = { dir: [0, p === 0 ? -1 : 1] }; continue; }
    if (e.op === 'grid') { const g = GRIDS[e.gridOf ?? d.name]; if (g?.arms) base[i] = { dirs: [[0, p === 0 ? -1 : 1], [1, 0]] }; else if (g && g.turn !== 'fixed') base[i] = { dir: [0, p === 0 ? -1 : 1] };
      if (g && (g.anchor === 'caster' || !g.anchor) && origins.length && (g.arms ?? 1) <= 2) { const fixedG = g.turn === 'fixed'; // the AI aims the area where it hurts enemies most
        const o = origins[0]; const [ax, ay] = xy(o.c); const C: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
        const opts: Choice[] = fixedG ? [{ dir: [0, -1] }] : g.arms === 2 ? C.flatMap((a2, k) => C.slice(k + 1).map((b2) => ({ dirs: [a2, b2] as [number, number][] }))) : C.map((dv) => ({ dir: dv }));
        const score = (ch: Choice) => { const hits = new Map<number, number>(); for (const dv of ch.dirs ?? [ch.dir!]) for (const q of gridSquares(g, { x: ax, y: ay }, dv, false, COLS, ROWS)) { const k = cell(q.x, q.y); hits.set(k, Math.max(hits.get(k) ?? 0, q.n)); }
          let v = 0; for (const [sq, dmg] of hits) for (const u of Object.values(s.units)) { if (!isAt(s, u, sq) || u.id === self || (u.r !== o.r && g.layers !== 'sitesBoth') || (g.only === 'minion' && u.avatar) || (g.only === 'enemy' && u.owner === p)) continue; const w = Math.max(dmg, g.disable ? 1 : 0); v += u.owner === p ? -w * 1.5 : w; } return v; };
        const best = opts.map((ch) => ({ ch, v: score(ch) })).sort((a2, b2) => b2.v - a2.v)[0];
        if (best.v <= 0 && d.effects.filter((x) => x.on === 'cast' && x.op !== 'castRule').length === 1) return [];
        if (best.v > 0 && !fixedG) base[i] = best.ch; } }
    if (e.op === 'moveSite') { const cl = origins[0] ? siteMoveCells(s, origins[0].c) : []; if (!cl.length) return []; base[i] = { cell: cl[0] }; }
    if (e.op === 'moveAura') base[i] = e.optional ? { skip: true } : { cell: origins[0] ? auraSteps(origins[0].c)[0] : undefined }; // the AI leaves its auras where they are
    if (e.op === 'playSiteHand') { // the AI plays its first site where it can, or else draws one
      const site = s.players[p].hand.find((x) => cardOf(s, x).type === 'Site'); const cl = siteCells(s, p);
      base[i] = site && cl.length ? { alt: 0, card: site, cell: cl[0] } : { alt: 1 }; continue; }
    if (e.who === 'atTarget' && !e.refCell && e.op === 'destroyPerms') { // Dispel: where the enemy's auras and artifacts outnumber its own
      const at = (m: Permanent) => (m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c); const cl = cellsFor(s, d, i, origins, p);
      const best = cl.map((c) => ({ c, v: s.perms.filter((m) => (m.kind === 'aura' ? auraArea(m.c, m.one).includes(c) : at(m) === c)).reduce((n, m) => n + (m.owner === p ? -1 : 1), 0) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v)[0];
      if (!best) return []; base[i] = { ...(base[i] ?? {}), cell: best.c }; }
    else if (e.who === 'atTarget' && !e.refCell && e.op === 'grant' && e.only === 'allyMinion') { // Baptize: the square with the most allied minions it helps
      const gain = (c0: number) => Object.values(s.units).filter((u) => u.owner === p && !u.avatar && u.c === c0 && !(e.keyword === 'Ward' ? u.ward || isEvil(s, u) : has(s, u, e.keyword ?? ''))).length;
      const cl = cellsFor(s, d, i, origins, p).map((c0) => ({ c0, n: gain(c0) })).sort((a2, b2) => b2.n - a2.n); if (!cl.length || !cl[0].n) return []; base[i] = { ...(base[i] ?? {}), cell: cl[0].c0 }; }
    else if (e.who === 'atTarget' && !e.refCell && !['damage', 'destroy', 'banish', 'strike', 'tap', 'sink', 'choose', 'bounce'].includes(e.op)) { const cl = cellsFor(s, d, i, origins, p); if (!cl.length) return []; if (base[i]?.cell === undefined || !cl.includes(base[i]!.cell!)) base[i] = { ...(base[i] ?? {}), cell: cl[0] }; } // keep a square an op above already chose (Led Astray)
    else if (e.who === 'atTarget' && !e.refCell) {
      // the AI aims area effects at squares with more enemies than allies
      // counting only the units the effect would touch (minions only, of a kind, of an element)
      const touches = (u: Unit) => !((e.only === 'minion' || e.only === 'enemyMinion') && u.avatar) && (!e.sub?.length || e.sub.some((t) => unitCard(s, u).subtypes.some((x) => x.toLowerCase() === t.toLowerCase()))) && (!e.ofEl || unitCard(s, u).thresholds[e.ofEl as Element] > 0);
      const cells = cellsFor(s, d, i, origins, p).map((c) => ({ c, v: Object.values(s.units).filter((u) => u.c === c && touches(u)).reduce((n, u) => n + (u.owner === p ? -1 : 1), 0) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
      if (!cells.length) return []; base[i] = { ...(base[i] ?? {}), cell: cells[0].c };
    }
    if (e.op === 'push' && e.pushEach) { // the AI pushes enemies into the void where it can, and its own units onto sites
      const at = e.who === 'atTarget' ? base[i]?.cell : origins[0]?.c; const r0 = e.who === 'atTarget' ? undefined : origins[0]?.r;
      const vs = at === undefined ? [] : Object.values(s.units).filter((u) => u.c === at && (r0 === undefined || u.r === r0) && (e.who !== 'enemiesHere' || u.owner !== p) && !(e.only === 'enemyMinion' && u.avatar));
      const pushes: Record<string, number> = {};
      for (const u of vs) { const adj = orthAdjacent(u.c); const to = u.owner !== p && !u.avatar && !has(s, u, 'Voidwalk') ? adj.find((x) => !s.sites[x]) ?? adj.find((x) => !!s.sites[x]) : adj.find((x) => !!s.sites[x]); if (to !== undefined && (u.owner !== p || e.who === 'atTarget')) pushes[u.id] = to; }
      base[i] = { ...(base[i] ?? {}), pushes };
    }
    if (e.op === 'pick' && e.pick && e.pick.take !== 'all') {
      const opts = pickOptions(s, p, d, e).sort((a, b) => (s.cards[b.cardId]?.cost ?? 0) - (s.cards[a.cardId]?.cost ?? 0));
      const usable = e.pick.to === 'cast' ? opts.filter((o) => (s.cards[o.cardId]?.cost ?? 0) <= s.players[p].mana) : opts;
      base[i] = { ...(base[i] ?? {}), cards: usable.slice(0, e.pick.take).map((o) => o.key) };
      if (e.pick.where === 'choose') { const cl = cellsFor(s, d, i, origins, p); if (cl.length) base[i] = { ...base[i]!, cell: cl[0] }; }
    }
    if (e.op === 'teleport' && chosenDest(e) && (e.who === 'target' || e.who === 'self')) { const t = base[i]?.target ? s.units[base[i]!.target!] : self ? s.units[self] : undefined; const cl = teleportCells(s, e, t, origins[0]); if (!cl.length) return []; base[i] = { ...(base[i] ?? {}), cell: cl[0] }; }
    if (e.op === 'shoot') { // the AI shoots only in a direction where the projectile hits an enemy; "an ally shoots" fires from that ally
      const aim = (o0: Loc | undefined, by?: string) => (o0 ? shotDirs(s, p, o0) : []).find(([dx, dy]) => { const h = projectileHit(s, p, o0!, dx, dy, e.steps ?? 9, by); return !!h && h.owner !== p; });
      const j = e.fromPrev ? idx.filter((x) => x < i && base[x]?.target).pop() : undefined; let dir: [number, number] | undefined;
      if (j !== undefined) { for (const t of targetsFor(s, p, d, j, origins, self)) { const u = s.units[t]; if (!u) continue; dir = aim({ c: u.c, r: u.r }, u.id); if (dir) { base[j] = { ...base[j]!, target: t }; break; } } }
      else dir = aim(origins[0], self);
      if (!dir) return []; base[i] = { ...(base[i] ?? {}), dir }; }
  }
  if (spread < 0) return [base];
  return targetsFor(s, p, d, spread, origins, self).map((target) => {
    const c = base.slice(); c[spread] = { ...(c[spread] ?? {}), target };
    for (const k of idx) { const f = d.effects[k]; if (k <= spread || f.op !== 'shoot' || !f.fromPrev) continue; const u = s.units[target]; if (!u) return null; // "an ally shoots": aim again from this ally
      const dir = shotDirs(s, p, { c: u.c, r: u.r }).find(([dx, dy]) => { const h = projectileHit(s, p, { c: u.c, r: u.r }, dx, dy, f.steps ?? 9, u.id); return !!h && h.owner !== p; }); if (!dir) return null; c[k] = { ...(c[k] ?? {}), dir }; }
    const e = d.effects[spread];
    { const tu = s.units[target]; if (tu?.avatar && tu.owner !== p && s.players[tu.owner].ddTurn === s.turn && e.op === 'damage' && d.effects.filter((x) => x.on === e.on && x.op !== 'castRule').every((x) => x.op === 'damage')) return null; if (tu && tu.owner === p && e.op === 'damage' && d.effects.filter((x) => x.on === e.on && x.op !== 'castRule').every((x) => x.op === 'damage')) return null; // the AI: an Avatar that reached death's door this turn takes no damage; and a plain damage spell never at its own unit
      if (tu && d.effects.filter((x) => x.on === e.on && x.op !== 'castRule').every((x) => (x.op === 'morph' && !tu.avatar && unmodifiable(unitCard(s, tu))) || (x.op === 'grant' && x.keyword === 'Disabled' && has(s, tu, "Can't be disabled")))) return null; } // nor a transform at a unit that can't be modified, nor a disable at one that can't be disabled
    if (e.op === 'teleport' && chosenDest(e)) { const cl = teleportCells(s, e, s.units[target], origins[0]); if (!cl.length) return null; c[spread] = { ...c[spread]!, cell: cl[0] }; } // the destination depends on which unit moves
    if (e.op === 'swap') { const t0 = s.units[target]; if (!t0) return null; const others = targetsFor(s, p, d, spread, origins, self).filter((x) => x !== t0.id && s.units[x] && s.units[x].c !== t0.c); // the second target, for this first one
      if (!others.length) return null; c[spread] = { ...c[spread]!, chain: [others.find((x) => (s.units[x].owner === p) !== (t0.owner === p)) ?? others[0]] }; }
    if (e.op === 'control' && e.on === 'cast' && poolHasKw(s, 'No borrowed cards') && Object.values(s.units).some((x) => !isDisabled(s, x) && unitCard(s, x).effects.some((k2) => k2.keyword === 'No borrowed cards'))) return null; // the AI: control would end at once while a card says no one controls cards owned by others
    if (e.op === 'allyStrikes') { const v = s.units[target]; if (!v || !Object.values(s.units).some((x) => x.owner !== p && x.c === v.c && x.r === v.r)) return null; } // the AI: Spin Attack only with an ally that has enemies where it stands
    if (e.op === 'glory' && e.on === 'cast') { const v = s.units[target]; if (!v || !Object.values(s.units).some((x) => x.owner !== v.owner && sameRegion(s, x, v) && nearby(v.c).includes(x.c))) return null; } // the AI: Blaze of Glory on an ally with enemies near it
    if (['urge', 'tempt', 'joust', 'shatter', 'backstab', 'duel'].includes(e.op)) { // the AI: the second unit of a pair spell, as its resolution requires
      const v = s.units[target]; if (!v) return null; const mine = Object.values(s.units).filter((u) => u.owner === p && u.id !== v.id);
      const two = e.op === 'backstab'
        ? (v.owner === p ? Object.values(s.units).filter((u) => u.owner !== p && !u.avatar && u.tapped && (u.c === v.c || orthAdjacent(v.c).includes(u.c))).sort((a2, b2) => b2.damage - a2.damage)[0] : undefined)
        : v.owner === p ? undefined
        : e.op === 'urge' ? mine.filter((u) => power(s, v) < power(s, u)).sort((a2, b2) => power(s, b2) - power(s, a2))[0]
        : e.op === 'tempt' ? mine.find((u) => { if (!nearby(u.c).includes(v.c) || u.c === v.c || !s.sites[v.c]?.inst) return false; const [ax, ay] = xy(u.c), [vx, vy] = xy(v.c); const to = vx !== ax ? cell(vx + Math.sign(ax - vx), vy) : cell(vx, vy + Math.sign(ay - vy)); return to >= 0 && stepOk(s, v, { c: v.c, r: v.r }, { c: to, r: v.r }); })
        : e.op === 'joust' ? mine.find((u) => orthAdjacent(u.c).includes(v.c) && u.r === v.r)
        : e.op === 'duel' ? mine.filter((u) => sameRegion(s, u, v) && [v.c, ...orthAdjacent(v.c)].includes(u.c) && !isDisabled(s, u)).sort((a2, b2) => power(s, b2) - power(s, a2))[0]
        : mine.find((u) => orthAdjacent(u.c).includes(v.c) || u.c === v.c);
      if (!two) return null; c[spread] = { ...c[spread]!, chain: [two.id] }; }
    return c;
  }).filter((c): c is Choice[] => !!c);
}

export function playableSiteCells(s: GameState, p: PlayerId): number[] { return siteCells(s, p); }

export function legalActions(s: GameState): Action[] {
  if (frozen === s) return legal0(s);
  const was = frozen, wasR = frozenRealm, wasB = bonusMemo; frozen = s; frozenRealm = null; bonusMemo = null; siteMemo = null; srcMemo = null; thMemo = null; realmSilMemo = null;
  // every action offered must pass check(): the table highlights these, and the AI picks from them
  try { return legal0(s).filter((a) => (a.t !== 'cast' && a.t !== 'move') || check(s, a).ok); } finally { frozen = was; frozenRealm = wasR; bonusMemo = wasB; }
}
function legal0(s: GameState): Action[] {
  if (s.phase === 'over') return [];
  const p = actor(s); const pl = s.players[p]; const out: Action[] = [];
  if (s.pending?.kind === 'allocate') {
    // the suggested split, and everything on each single enemy
    const pd = s.pending; const foes = (pd.foes ?? []).filter((id) => s.units[id]); if (!s.units[pd.attacker]) return [{ t: 'allocate', split: {} }]; const total = strikeOf(s, s.units[pd.attacker]);
    out.push({ t: 'allocate', split: autoSplit(s, pd.attacker, foes) });
    for (const f of foes) out.push({ t: 'allocate', split: Object.fromEntries(foes.map((x) => [x, x === f ? total : 0])) });
    return out;
  }
  if (s.pending) {
    const r = responders(s);
    out.push({ t: 'respond', units: [] });
    for (const id of r) { const a1: Action = { t: 'respond', units: [id] }; if (check(s, a1).ok) out.push(a1); }
    if (s.pending.kind === 'defend' && s.pending.target?.unit) for (const id of r) { const a2: Action = { t: 'respond', units: [id], removeOriginal: true }; if (check(s, a2).ok) out.push(a2); }
    if (s.pending.kind === 'defend') for (const a4 of reactionResponses(s, out)) if (check(s, a4).ok) out.push(a4);
    // Lord of Fear ("Enemies can't defend alone"): a single defender is refused, so offer pairs
    if (s.pending.kind === 'defend' && r.length > 1 && poolHasKw(s, "Enemies can't defend alone") && !out.some((a) => a.t === 'respond' && a.units.length)) {
      for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const a3: Action = { t: 'respond', units: [r[i], r[j]] }; if (check(s, a3).ok) out.push(a3); }
    }
    return out;
  }
  if (s.queue?.length) {
    const q = s.queue[0]; const d = cardOf(s, q.inst);
    const self = q.src && 'unit' in q.src ? q.src.unit : undefined;
    const wasS = fitSubj; fitSubj = q.subject; let sets: Choice[][]; try { sets = q.shots && q.loc ? shotSets(s, q) : choiceSets(s, q.by, d, q.fx, q.loc ? [q.loc] : casterOrigins(s, q.by), self); } finally { fitSubj = wasS; }
    for (const choices of sets) { const a: Action = { t: 'trigger', choices }; if (check(s, a).ok) out.push(a); }
    if (!q.shots) out.push({ t: 'trigger', skip: true });
    return out;
  }
  if (s.phase === 'mulligan') return [{ t: 'mulligan', cards: [] }];
  if (s.phase === 'draw') { for (const deck of ['spellbook', 'atlas'] as const) if (pl[deck].length) out.push({ t: 'draw', deck }); if (!out.length) out.push({ t: 'draw', deck: 'spellbook' }); return out; }
  const avatar = s.units[pl.avatar];
  if (!avatar.tapped) {
    const cells = siteCells(s, p); const seen = new Set<string>();
    for (const inst of pl.hand) {
      const d = cardOf(s, inst);
      if (d.type !== 'Site' || seen.has(d.id)) continue; seen.add(d.id);
      const fit = (c: number) => !edgeBlocks(s, d, c);
      for (const c of cells) if (fit(c)) out.push({ t: 'playSite', inst, c });
      if (allows(d, 'Replaces an Elite or Unique site')) for (let c = 0; c < CELLS; c++) { const st = s.sites[c]; if (!cells.includes(c) && st?.inst && !st.trap && ['Elite', 'Unique'].includes(cardOf(s, st.inst).rarity ?? '') && !siteFixed(s, c)) out.push({ t: 'playSite', inst, c }); }
      if (allows(d, 'Plays into a rift') && !cells.length) for (const c of sitesOf(s, p)) for (const dv of [[0, -1], [0, 1], [-1, 0], [1, 0]] as [number, number][]) { const a: Action = { t: 'playSite', inst, c, dir: dv }; if (check(s, a).ok) { out.push(a); break; } } // Rift Valley, when there is no plain void to play into
      if (allows(d, 'Babel apex')) for (const c of sitesOf(s, p)) { const st = s.sites[c]; if (st?.inst && !st.trap && allows(cardOf(s, st.inst), 'Babel base')) out.push({ t: 'playSite', inst, c }); } // build The Tower of Babel
      if (allows(d, 'Play to any corner')) for (const c of [0, 4, 15, 19]) if (!cells.includes(c) && (!s.sites[c] || !s.sites[c]!.inst) && fit(c)) out.push({ t: 'playSite', inst, c });
    }
    if (pl.collection?.length && poolHasKw(s, 'Makes way for an Exceptional site')) for (let c = 0; c < CELLS; c++) for (const inst of pl.collection) if (ersatzOk(s, p, inst, c) && !edgeBlocks(s, cardOf(s, inst), c)) out.push({ t: 'playSite', inst, c }); // Ersatz Platz
    if (pl.atlas.length) out.push({ t: 'drawSite' });
  }
  if (animist(s, p)) for (const inst of pl.hand.filter((k) => cardOf(s, k).type === 'Magic').slice(0, 3)) { const sp = spiritOf(cardOf(s, inst)); const s2 = { ...s, cards: { ...s.cards, [sp.id]: sp }, inst: { ...s.inst, [inst]: sp.id } }; // Animist
    for (const c of summonCells(s2, p, sp).slice(0, 3)) { const a: Action = { t: 'cast', as: 'spirit', inst, c }; if (check(s, a).ok) out.push(a); } }
  if (pl.fireballs === s.turn) { const fb = fireballFor(s); if (fb) for (const inst of pl.hand.filter((k) => cardOf(s, k).type === 'Site' && cardOf(s, k).thresholds.fire > 0).slice(0, 2)) { const s2 = { ...s, inst: { ...s.inst, [inst]: fb.id } }; let n = 0; // Avatar of Fire
    for (const choices of choiceSets(s2, p, fb, effectsOn(fb, 'cast'), castOrigins(s2, p, fb))) { const a: Action = { t: 'cast', as: fb.id, inst, ...(choices.length ? { choices } : {}) }; if (check(s, a).ok) { out.push(a); if (++n >= 6) break; } } } }
  const mine = sitesOf(s, p); const seen = new Set<string>();
  for (const inst of [...pl.hand, ...pl.cemetery.filter((i) => castRules(cardOf(s, i)).some((e) => e.fromCemetery))]) {
    const d = cardOf(s, inst);
    // a cost change for one caster only ("bearer's next Fire spell") is not seen by affordable() without that caster: check in full
    const placeCost = (d.type === 'Minion' && (d.effects.some((e) => e.lessPer) || !!pl.portals?.length || pl.discount?.turn === s.turn)) || !!pl.costMods?.some((m) => m.by);
    { const od = d.type === 'Minion' ? d.effects.findIndex((e) => e.op === 'castRule' && e.orDiscard) : -1; // Aramos Mercenaries: pay with a random card from hand
      if (od >= 0 && pl.hand.includes(inst) && pl.hand.some((x) => x !== inst) && !seen.has(d.id + '~')) { seen.add(d.id + '~');
        for (const c of summonCells(s, p, d)) for (const choices of choiceSets(s, p, d, effectsOn(d, 'genesis'), [{ c, r: 'surface' }])) { const ch = [...choices]; ch[od] = { alt: 1 }; const a1: Action = { t: 'cast', inst, c, choices: ch }; if (check(s, a1).ok) out.push(a1); } } }
    if (d.type === 'Site' || d.type === 'Avatar' || seen.has(d.id) || (!placeCost && !costlyCards(s) && !affordable(s, p, d).ok)) continue; seen.add(d.id);
    if (d.effects.some((ce) => ce.isCost && ce.op === 'discard' && !pl.hand.some((x) => x !== inst && (ce.deck === 'atlas' ? cardOf(s, x).type === 'Site' : ce.deck === 'spellbook' ? cardOf(s, x).type !== 'Site' : true)))) continue;
    if (!pl.hand.includes(inst) && !castRules(d).some((e) => e.fromCemetery)) continue;
    if (d.type === 'Magic') {
      // when costs can change with the target or the board (costlyCards), each candidate is checked in full
      const full = placeCost || costlyCards(s);
      for (const choices of choiceSets(s, p, d, effectsOn(d, 'cast'), castOrigins(s, p, d))) { const a1: Action = { t: 'cast', inst, ...(choices.length ? { choices } : {}) }; if (!full || check(s, a1).ok) out.push(a1); }
    } else {
      const places = d.type === 'Aura' ? auraPlaces(s, p, d) : summonCells(s, p, d); const where = d.type === 'Aura' ? d.effects.find((e) => e.auraAt)?.auraAt : undefined;
      for (const c of places) if (affordable(s, p, d, d.type === 'Minion' ? c : undefined).ok) for (const to of where === 'border' ? orthAdjacent(c) : [undefined]) for (const choices of choiceSets(s, p, d, effectsOn(d, 'genesis'), [{ c, r: 'surface', ...(d.type === 'Aura' ? { aura: true, ...(where ? { one: true } : {}) } : {}) }])) out.push({ t: 'cast', inst, c, ...(to !== undefined ? { to } : {}), ...(choices.length ? { choices } : {}) });
      { const w0 = d.effects.find((e) => e.castWhere)?.castWhere; // cast "to" a unit: one action per unit it may go to
        if (w0 === 'anyMinion' || w0 === 'anyCarrier' || w0 === 'onMortal') for (const c of places) for (const u of Object.values(s.units)) if (u.c === c && affordable(s, p, d, d.type === 'Minion' ? c : undefined).ok) { const a2: Action = { t: 'cast', inst, c, target: u.id }; if (check(s, a2).ok) out.push(a2); } }
    }
  }
  // activated abilities (the AI leaves out ones that are only text to resolve by hand)
  for (const x of [...sourcesOf(s, p), ...graveSources(s, p)]) {
    const d = cardOf(s, x.inst); const lines = new Set<string>();
    d.effects.forEach((e, i) => {
      if ((e.on !== 'tap' && e.on !== 'activated') || lines.has(`${e.on}:${e.line ?? i}`)) return;
      lines.add(`${e.on}:${e.line ?? i}`);
      const idx = effectsOn(d, e.on, i);
      if (idx.every((k) => d.effects[k].op === 'manual')) return;
      if (e.lent) return; // offered below, to the units it is lent to
      for (const choices of choiceSets(s, p, d, idx, [x.loc], x.unit?.id)) { const a: Action = { t: 'ability', src: x.src, fx: i, choices }; if (check(s, a).ok) out.push(a); }
    });
  }
  for (const u of Object.values(s.units)) {
    if (u.owner === p) for (const f of followUps(s, u)) out.push(f);
    for (const r of releasers(s, p, u)) out.push({ t: 'release', unit: u.id, by: r.id });
    if (u.owner === p && u.pickedTurn !== s.turn && !isDisabled(s, u)) for (const t of Object.values(s.units)) if (t.id !== u.id && t.r === u.r && (t.c === u.c || orthAdjacent(u.c).includes(t.c)) && !t.carriedBy && !carryBlock(s, u, t)) out.push({ t: 'pickup', unit: u.id, perms: [], units: [t.id] });
    if (u.owner === p && u.dropTurn !== s.turn && u.acted !== s.turn && !isDisabled(s, u)) { const held = carriedUnits(s, u); if (held.length) out.push({ t: 'drop', unit: u.id, perms: [], units: held.map((x) => x.id) }); }
    if (u.owner === p && s.perms.length && u.pickedTurn !== s.turn && !isDisabled(s, u)) { const loose = s.perms.filter((m) => m.kind === 'artifact' && !m.carrier && m.c === u.c && !cardOf(s, m.inst).subtypes.includes('Monument')).map((m) => m.id); const pa: Action = { t: 'pickup', unit: u.id, perms: loose }; if (loose.length && check(s, pa).ok) out.push(pa); }
    if (u.owner !== p || !canAct(s, u).ok) continue;
    for (const path of reach(s, u).values()) {
      if (mazeBlocks(s, u, path)) continue;
      const end = path.length ? path[path.length - 1] : { c: u.c, r: u.r };
      { const pz = s.players[p].peace?.turn === s.turn ? s.players[p].peace!.by : undefined; const ts = attackTargets(s, u, end).filter((x) => pz === undefined || (x.unit ? s.units[x.unit]?.owner : s.sites[end.c]?.owner) !== pz); for (const attack of ts) out.push({ t: 'move', unit: u.id, path, attack });
        if (ts.length > 1 && has(s, u, 'Attacks up to three units')) { const us = ts.filter((x) => x.unit).map((x) => x.unit!); // Karkemish Chimera: the AI also tries the most it may
          if (us.length > 1) out.push({ t: 'move', unit: u.id, path, attack: { unit: us[0], also: us.slice(1, 3) } }); } }
      if (path.length) out.push({ t: 'move', unit: u.id, path });
    }
    if (rangedOf(s, u)) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const there = shotCandidates(s, u, dx, dy); if (there.length === 1) out.push({ t: 'shoot', unit: u.id, dx, dy }); else for (const h of there) out.push({ t: 'shoot', unit: u.id, dx, dy, hit: h.id }); }
  }
  // cards that may be cast from outside the hand (offers; the top of the spellbook under Cradle of Etherrum or Doomsday Cult)
  { const insts = new Set<string>((s.offers ?? []).filter((o) => o.p === p && (o.keep || o.turn === s.turn)).map((o) => o.inst)); if (poolHasTop(s) && pl.spellbook[0]) insts.add(pl.spellbook[0]);
    for (const inst of insts) { const o = offerFor(s, p, inst); if (!o) continue; const d = cardOf(s, inst); const wasO = curOffer; curOffer = o;
      try {
        if (d.type === 'Magic') { for (const choices of choiceSets(s, p, d, effectsOn(d, 'cast'), castOrigins(s, p, d))) { const a: Action = { t: 'cast', inst, ...(choices.length ? { choices } : {}) }; if (check(s, a).ok) out.push(a); } }
        else for (const c of o.perm && d.type === 'Minion' ? s.perms.filter((m) => m.id === o.perm).map((m) => m.c) : o.here !== undefined && d.type === 'Minion' ? [o.here] : d.type === 'Aura' ? auraPlaces(s, p, d) : summonCells(s, p, d)) { const a: Action = { t: 'cast', inst, c }; if (check(s, a).ok) out.push(a); }
      } finally { curOffer = wasO; } } }
  // abilities other cards lend ("Minions here have 'Tap → Gain (1)'"), whoever controls the card
  if (poolHasLent(s)) for (const q of [0, 1] as PlayerId[]) for (const x of sourcesOf(s, q)) { const d = cardOf(s, x.inst);
    d.effects.forEach((e, i) => { if (!e.lent || (e.on !== 'tap' && e.on !== 'activated') || effectsOn(d, e.on, i)[0] !== i) return;
      for (const u of Object.values(s.units)) if (u.owner === p && lentUser(s, x.src, x, i, u.id, p)) for (const choices of choiceSets(s, p, d, effectsOn(d, e.on, i), [{ c: u.c, r: u.r }], u.id)) { const a: Action = { t: 'ability', src: x.src, fx: i, by: u.id, choices }; if (check(s, a).ok) out.push(a); } }); }
  if (check(s, { t: 'endTurn' }).ok) out.push({ t: 'endTurn' });
  return out;
}
