import type { CardDef, CardType, Effect } from './types';
import { readRules } from './phrases';

// Field names taken from the CardAPIDTO schema published on api.sorcerytcg.com (read 2026-11-10).
// The API states that fields can change without notice, so everything here is defensive:
// unknown fields are reported, missing fields get safe defaults, nothing throws.
const KNOWN_TOP = ['id', 'name', 'slug', 'engine', 'printings'];
const KNOWN_ENGINE = ['type', 'category', 'rarity', 'slot', 'rules', 'cost', 'attack', 'defense', 'life',
  'water', 'earth', 'fire', 'air', 'elements', 'subtypes', 'keywords', 'umbrellas', 'back'];
const KNOWN_PRINTING = ['id', 'slug', 'printedAt', 'set', 'meta'];
const TYPES: CardType[] = ['Avatar', 'Minion', 'Magic', 'Aura', 'Artifact', 'Site'];

const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

export function slugify(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** "Movement +2" / "Ranged 2" carry their number in the rules text; the keyword array only has the bare word. */
export function keywordNumber(rules: string, word: 'Movement' | 'Ranged'): number {
  const m = rules.match(word === 'Movement' ? /Movement\s*\+\s*(\d+)/i : /Ranged\s*(\d+)/i);
  return m ? parseInt(m[1], 10) : 0;
}


// ---- reading rules text ----
// The phrase rules live in phrases.ts. Every sentence that matches a known phrase becomes an effect;
// every other sentence becomes a `manual` effect that the cast pop-up offers to resolve by hand.
// Hand-entered effects (Card library) always take precedence.
/** A spell the API sends with no cost whose text uses X (Arcane Barrage): its cost is the X the caster chooses. */
function withXCost(cost: unknown, type: string, fx: Effect[]): Effect[] {
  return cost === null && type !== 'Site' && type !== 'Avatar' && fx.some((e) => e.x) ? [...fx, { on: 'static', op: 'castRule', who: 'controller', costIs: 'x', text: 'Its cost is X.', rule: 'x-cost', auto: true }] : fx;
}
export function effectsFromText(type: CardType, rules: string, name = ''): Effect[] { return readRules(type, rules, name).effects; }

/** The keywords a card actually prints. The API's keyword list also names keywords the text only mentions
 *  (Scent Hounds "…lose Stealth", Hailstriker "…is disabled", Accursed Tower "Break nearby Wards"), which would give
 *  the card those keywords itself. A keyword counts as printed when it stands on its own in a comma-separated part
 *  of a line ("Airborne, Movement +2", "Ranged 3, Stealth", "Fire Spellcaster"), or starts a Genesis / Deathrite line. */
/** Site kinds the API leaves out. Card text names Towers, Villages, Rivers and Deserts ("If Spire Lich is atop a Tower",
 *  "Reactivate the Genesis abilities of your nearby Deserts"), but the API's subtypes give Village, River and Desert to
 *  only some of those sites (Humble Village has it, Blessed Village does not) and Tower to none. No rulebook or Codex
 *  entry defines these words. The Codex defines Royalty the same way, by a word in the card's name (Codex "Royalty"),
 *  so a site whose name has the word on its own counts as that kind. Watchtower is not a Tower by this reading.
 *  Listed in docs/RULES_COVERAGE.md as a reading without a primary source. */
const SITE_KINDS = ['Desert', 'River', 'Tower', 'Village'];
function siteKinds(type: string, name: string, subs: string[]): string[] {
  if (type !== 'Site') return subs;
  const add = SITE_KINDS.filter((k) => !subs.includes(k) && new RegExp(`\\b${k}\\b`).test(name));
  return add.length ? [...subs, ...add] : subs;
}

export function printedKeywords(rules: string, api: string[]): string[] {
  const lines = rules.replace(/\r/g, '').split('\n').map((l) => l.trim().replace(/^(?:\([AEFW]\))+\s*(?:[—–]|-{1,2})\s*/, '')).filter(Boolean);
  // a keyword line: every comma part is a short phrase ("Stealth, Can't be disabled"), not a sentence ("If …, it has +2 power, Ranged, and …")
  const parts = lines.map((l) => l.replace(/\.$/, '').split(/,\s*/).map((x) => x.trim().toLowerCase())).filter((ps) => ps.every((x) => x.split(/\s+/).length <= 4 && !/^(and|or) /.test(x))).flat();
  return api.filter((k) => {
    const kl = k.toLowerCase();
    if ((k === 'Genesis' || k === 'Deathrite') && lines.some((l) => new RegExp(`^(?:genesis\\s*&\\s*)?${kl}\\b`, 'i').test(l))) return true;
    return parts.some((x) => x === kl || new RegExp(`^(?:(?:air|earth|fire|water)(?: and (?:air|earth|fire|water))? |non-\\w+ )?${kl}(?:\\s*\\+?\\s*\\d+)?$`).test(x));
  });
}

export interface NormalizeReport { cards: CardDef[]; unknownFields: string[]; skipped: string[] }

export function normalizeApiCards(raw: unknown, overlays: Record<string, Effect[]> = {}): NormalizeReport {
  const unknown = new Set<string>();
  const skipped: string[] = [];
  const cards: CardDef[] = [];
  if (!Array.isArray(raw)) return { cards, unknownFields: ['(response is not an array)'], skipped };
  for (const item of raw) {
    if (!item || typeof item !== 'object') { skipped.push('(non-object entry)'); continue; }
    const o = item as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!KNOWN_TOP.includes(k)) unknown.add(k);
    const e = (o.engine && typeof o.engine === 'object' ? o.engine : {}) as Record<string, unknown>;
    for (const k of Object.keys(e)) if (!KNOWN_ENGINE.includes(k)) unknown.add('engine.' + k);
    const name = str(o.name);
    const type = str(e.type) as CardType;
    if (!name || !TYPES.includes(type)) {
      if (name && str(e.type)) unknown.add('engine.type=' + str(e.type));
      skipped.push(name || '(unnamed)');
      continue;
    }
    const rules = str(e.rules);
    const automaton = type === 'Artifact' && [...arr(e.subtypes), ...arr(e.umbrellas)].some((x) => /^automaton$/i.test(x));
    const playAs: CardType = automaton ? 'Minion' : type; // an Automaton is a minion and an artifact: it is summoned, moves and fights
    const keywords = printedKeywords(rules, arr(e.keywords));
    const printingsRaw = Array.isArray(o.printings) ? (o.printings as Record<string, unknown>[]) : [];
    for (const p of printingsRaw) if (p && typeof p === 'object') for (const k of Object.keys(p)) if (!KNOWN_PRINTING.includes(k)) unknown.add('printings.' + k);
    const first = printingsRaw[0] as { meta?: { typeline?: unknown } } | undefined;
    const slug = str(o.slug) || slugify(name);
    const id = str(o.id) || slug;
    cards.push({
      id, name, slug, type: playAs, ...(automaton ? { artifact: true } : {}),
      rarity: str(e.rarity) || null,
      rules,
      // Rulebook p7: a minion's power "also describes how much damage they can take before dying"; a separate
      // defence value is printed only on split-power cards. The API sends defense: null for the rest (38
      // minions on 2026-11-13), so a null defense takes the power. Other null numbers mean "not printed"
      // (a site's cost, a Magic's power) or "set by the card's text" (Evil Twin and Stitched Abomination
      // ship attack: null; their text decides their power), and read as 0.
      cost: num(e.cost), attack: num(e.attack), defense: typeof e.defense === 'number' && isFinite(e.defense) ? e.defense : num(e.attack), life: num(e.life),
      thresholds: { air: num(e.air), earth: num(e.earth), fire: num(e.fire), water: num(e.water) },
      subtypes: siteKinds(type, name, [...arr(e.subtypes), ...arr(e.umbrellas)]),
      keywords,
      movement: keywords.includes('Movement') ? Math.max(1, keywordNumber(rules, 'Movement')) : 0,
      ranged: keywords.includes('Ranged') ? Math.max(1, keywordNumber(rules, 'Ranged')) : 0,
      typeline: str(first?.meta?.typeline),
      printings: printingsRaw.map((p) => { const meta = (p?.meta ?? {}) as Record<string, unknown>; const artist = str((meta.artist as Record<string, unknown> | undefined)?.name) || undefined; return { slug: str(p?.slug), set: str((p?.set as Record<string, unknown> | undefined)?.name), finish: str(meta.finish) || undefined, product: str(meta.product) || undefined, ...(artist ? { artist } : {}) }; }).filter((p) => p.slug),
      source: 'api', category: str(e.category) || undefined,
      effects: overlays[id] ?? overlays[slug] ?? withXCost(e.cost, type, effectsFromText(playAs, rules, name)),
    });
  }
  return { cards, unknownFields: [...unknown].sort(), skipped };
}

/** Helper for the practice set, tests, and custom cards. */
export function makeCard(p: Partial<CardDef> & { name: string; type: CardType }): CardDef {
  const slug = p.slug ?? slugify(p.name);
  const rules = p.rules ?? '';
  const keywords = p.keywords ?? [];
  const automaton = p.type === 'Artifact' && (p.subtypes ?? []).some((x) => /^automaton$/i.test(x));
  return {
    id: p.id ?? slug, slug, name: p.name, type: automaton ? 'Minion' : p.type, ...(automaton || p.artifact ? { artifact: true } : {}), rarity: p.rarity ?? 'Ordinary', rules,
    cost: p.cost ?? 0, attack: p.attack ?? 0, defense: p.defense ?? p.attack ?? 0, life: p.life ?? 0,
    thresholds: { air: 0, earth: 0, fire: 0, water: 0, ...(p.thresholds ?? {}) },
    subtypes: p.subtypes ?? [], keywords,
    movement: p.movement ?? (keywords.includes('Movement') ? Math.max(1, keywordNumber(rules, 'Movement')) : 0),
    ranged: p.ranged ?? (keywords.includes('Ranged') ? Math.max(1, keywordNumber(rules, 'Ranged')) : 0),
    typeline: p.typeline ?? '', printings: p.printings ?? [], source: p.source ?? 'custom', effects: p.effects ?? [], ...(p.category ? { category: p.category } : {}),
  };
}
