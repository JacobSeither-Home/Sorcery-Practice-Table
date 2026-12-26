// Rule words in card text, explained from the official rulebook's "Glossary of Terms and Keywords"
// (Sorcery: Contested Realm rulebook released October 2026, pages 32 to 36; the text copy is
// rules/SorceryRulebook-2025.12.txt in the project files). Each explanation is a sentence or two kept close to
// the glossary's own wording. Nothing here is set up per card: the words are found in any card's text,
// so cards from new sets get them after a Card Sync.
// Teleport and token are explained elsewhere in the rulebook (pages 28 and 7). Evil and Dispel are not explained in the
// rulebook, so they only link to their Codex entries. Knight and Royalty have neither and are left out.
import { CODEX_IDS, CODEX_INDEX, RULE_TERMS } from './keywords';

export const GLOSSARY_SOURCE = 'Rulebook, October 2026';

export interface GlossaryTerm {
  /** the explanation, close to the glossary's wording */ text: string;
  /** rulebook page that explains it; none for a word only the Codex explains (then `text` says so and `codex` links it) */ page?: number;
  /** the forms the word takes in card text; matched as whole words, case ignored unless `exact` */ forms: RegExp;
  /** the Codex entry, where its address is already known (read from the Codex index on 2026-11-12) */ codex?: string;
}

const T = (page: number | undefined, forms: RegExp, text: string): Omit<GlossaryTerm, 'codex'> => ({ ...(page ? { page } : {}), forms, text });
const CODEX_ONLY = 'The rulebook doesn\'t explain this word. Its official Codex entry does.';

const TERMS: Record<string, Omit<GlossaryTerm, 'codex'>> = {
  // ---- keywords (the card list's keywords field, every set so far)
  Airborne: T(32, /\bAirborne\b/, 'This unit may fly while on the surface: when taking a step it may move diagonally, and it can only be intercepted by units with Airborne or Ranged. It can\'t be targeted by attacks unless the attacker has Airborne.'),
  Burrowing: T(32, /\bBurrowing\b/, 'This unit can be summoned to, exist in and operate normally underground. When taking a step, it can move from the surface of a land site to the underground there, or back.'),
  Charge: T(32, /\bCharge\b/, 'This unit can tap, or be tapped, to pay for costs of any ability on the turn it is summoned.'),
  Deathrite: T(33, /\bDeathrites?\b/, 'When this unit dies, do what is stated before placing it in the cemetery.'),
  Disabled: T(33, /\bdisabl(?:e|es|ed|ing)\b/i, 'A disabled minion loses all abilities (even Move and Attack), doesn\'t strike when fighting, can\'t cast spells and can\'t take any action. It can still be moved or tapped by effects.'),
  Flooded: T(33, /\bflood(?:s|ed)?\b/i, 'A flooded site has at least one water affinity in addition to its other affinities, so it is a water site.'),
  Genesis: T(33, /\bGenesis\b/, 'When this card enters the realm, do what is stated.'),
  Immobile: T(33, /\bimmobil(?:e|ized?|izes)\b/i, 'This unit can\'t take steps.'),
  Lance: T(34, /\bLances?\b/, 'The minion enters carrying a lance artifact token. The first time a unit strikes while carrying it, it deals an extra damage and strikes first; then the lance breaks.'),
  Bound: T(32, /\b(?:Water|Land|Air|Fire|Earth|Void)bound\b/, 'This minion is disabled while not occupying that type of location: with Waterbound, while not on a water location; with Landbound, while not on a land location.'),
  Lethal: T(34, /\blethal\b/i, 'Any damage above zero that this card deals to a minion is enough to kill it.'),
  Movement: T(34, /\bMovement \+(?:\d+|X)\b/, 'This unit may move up to that many extra steps when using Move and Attack or Defend, one step at a time along a path you choose.'),
  Ranged: T(34, /\bRanged(?: \d+| X)?\b/, 'This unit has "Tap → Shoot a projectile that stops after 1 (or X) steps. Strike the impacted unit." It may also intercept Airborne units.'),
  Spellcaster: T(35, /\bspellcasters?\b/i, 'This card may cast spells. Some may cast only spells of one element (a Fire Spellcaster, only spells with a fire threshold).'),
  Stealth: T(35, /\bStealth\b/, 'Opponents\' spells and abilities (attacks included) can\'t target it, it can\'t be intercepted, its attacks can\'t be defended and projectiles can\'t hit it. It is lost once the minion interacts with the realm.'),
  Submerge: T(36, /\bsubmerg(?:e|es|ed|ing)\b/i, 'This unit can be summoned to, exist in and operate normally underwater. When taking a step, it can move from the surface of a water site to underwater there, or back.'),
  Voidwalk: T(36, /\bvoidwalk(?:s|ing)?\b/i, 'This unit can be summoned to any void location and exist there safely. A step can take it into an adjacent void, or out of the void onto an adjacent site.'),
  Ward: T(36, /\bWard(?:s|ed)?\b/, 'If a warded site or unit would be damaged, destroyed, or targeted by an opponent\'s spell or special ability, the Ward breaks instead. Nothing has more than one Ward, and Evil minions can\'t be warded.'),
  Threshold: T(33, /\bthresholds?\b/i, 'The least elemental affinity (from sites and other cards) needed to cast a spell, or to trigger or activate some abilities.'),
  // ---- other glossary terms that card text uses
  Adjacent: T(32, /\badjacent\b/i, 'The card\'s own square and the squares that share a border with it.'),
  Nearby: T(34, /\bnearby\b/i, 'The card\'s own square and every square around it, diagonals included.'),
  Ally: T(32, /\b(?:all(?:y|ies|ied))\b/i, 'A unit that you control, your Avatar included.'),
  Enemy: T(33, /\benem(?:y|ies)\b/i, 'A unit, Avatars included, that an opponent controls.'),
  Banish: T(32, /\bbanish(?:es|ed|ing)?\b/i, 'Remove from the game.'),
  Conjure: T(32, /\bconjur(?:e|es|ed|ing)\b/i, 'Put the card directly into play.'),
  Summon: T(36, /\bsummon(?:s|ed|ing)?\b/i, 'Put the card directly into play.'),
  Dies: T(33, /\b(?:dies|die|died|dying|destroy(?:s|ed|ing)?|kill(?:s|ed|ing)?)\b/i, 'When a card dies, is destroyed or is killed, place it in the cemetery.'),
  Sacrifice: T(35, /\bsacrific(?:e|es|ed|ing)\b/i, 'Remove something you control from the realm and put it straight into its owner\'s cemetery. A sacrificed minion dies (its Deathrite happens); a sacrificed site becomes rubble.'),
  Silence: T(35, /\bsilenc(?:e|es|ed|ing)\b/i, 'A silenced card loses its printed abilities and can\'t cast spells, but keeps its characteristics, basic abilities and abilities from other sources.'),
  Transform: T(36, /\btransform(?:s|ed|ing)?\b/i, 'It stays the same game object, under the same player, with no new summoning sickness. The original card is removed from the game.'),
  'Strike first': T(36, /\bstrikes? first\b/i, 'These strikes resolve before their target can strike back. Units that all strike first strike together, then any survivors without it strike.'),
  Strike: T(35, /\bstrik(?:e|es|ing)\b|\bstruck\b/i, 'A unit deals damage equal to its power.'),
  Fight: T(33, /\bfight(?:s|ing)?\b|\bfought\b/i, 'Units that fight strike each other at the same time. With more than two units, each side splits its damage among the enemy as it likes.'),
  Interact: T(34, /\binteract(?:s|ed|ing)?\b/i, 'A unit interacts with the realm if it strikes, deals damage, casts a spell or activates a special ability.'),
  'Body of Water': T(32, /\bbod(?:y|ies) of water\b/i, 'A connected group of adjacent water sites.'),
  'Span of Land': T(35, /\bspans? of land\b/i, 'A connected group of adjacent land sites.'),
  Projectile: T(34, /\bprojectiles?\b/i, 'It starts at the shooter\'s location and travels in a cardinal direction within its region until the edge, or the first unit in its path (ally or enemy), ignoring allies where it started.'),
  Rubble: T(34, /\brubble\b/i, 'A destroyed site is replaced with rubble: a neutral land site that no player controls, giving no mana or threshold.'),
  "Death's Door": T(32, /\bdeath['’]s door\b/i, 'At 0 life an Avatar is at death\'s door and can no longer gain life. It is immune to damage for the rest of that turn; after that, any damage to it is a death blow.'),
  'Death Blow': T(32, /\bdeath blows?\b/i, 'Any damage dealt to an Avatar at death\'s door is a death blow, and that player is defeated.'),
  Void: T(36, /\bvoid\b/i, 'A square with no site. Avatars can never enter the void, and minions there are banished unless they have Voidwalk.'),
  Underground: T(36, /\bunderground\b/i, 'The lower level of a land site.'),
  Underwater: T(36, /\bunderwater\b/i, 'The lower level of a water site.'),
  Stronger: T(36, /\b(?:strong|weak)(?:er|est)\b/i, 'Compares power, strictly: stronger means more power, strongest the highest, weaker less, weakest the lowest. On a tie the active player chooses.'),
  'Moves freely': T(34, /\bmoves? freely\b/i, 'Using Move and Attack or Defend, it spends no steps on a step whose start and end meet the condition.'),
  'Range of Motion': T(34, /\branges? of motion\b/i, 'Every location the unit could reach using Move and Attack.'),
  'Cardinal directions': T(32, /\bcardinal(?: directions?)?\b/i, 'All the squares in the direction shown: front, rear, left and right.'),
  Collection: T(32, /\bcollections?\b/i, 'Cards you own that didn\'t start the game in your decks. A card added from your collection stays across all game zones.'),
  Target: T(36, /\btarget(?:s|ed|ing)?\b/i, 'Spells and abilities can only target things in the same region as the spellcaster or the card that refers to them.'),
  Mana: T(34, /\bmana\b/i, 'What you spend to cast spells, usually equal to the number of sites you control.'),
  Step: T(35, /\bsteps?\b/i, 'The smallest distance, between two adjacent locations.'),
  Tap: T(36, /\b(?:un)?tap(?:s|ped|ping)?\b/i, 'Turn a card 90° as a cost. Only untapped cards can tap, and all of yours untap at the start of your turn.'),
  Region: T(34, /\bregions?\b/i, 'The realm has four: the surface, underground, underwater and the void.'),
  // ---- explained elsewhere in the rulebook (not in its glossary)
  Teleport: T(28, /\bteleport(?:s|ed|ing|ation)?\b/i, 'Teleportation moves a unit directly to a specified location without taking any steps in between.'),
  Token: T(7, /\btokens?\b/i, 'Tokens work much like regular cards in the realm, but are never part of a deck. If a token would be put anywhere other than the realm, it is removed from the game instead.'),
  // ---- not explained in the rulebook: linked to their Codex entries, whose addresses were read from the Codex index on 2026-11-12
  Evil: T(undefined, /\bEvil\b/, CODEX_ONLY),
  Dispel: T(undefined, /\bdispel(?:s|led|ling)?\b/i, CODEX_ONLY),
};

/** Glossary entries whose Codex address is known (keyword entries and rule terms read from the Codex index). */
const CODEX_FOR: Record<string, string> = { Disabled: 'Disabled', Flooded: 'Flood', Bound: 'Waterbound', Dies: 'Destroy', Tap: 'Tap' };
// (Evil and Dispel: RULE_TERMS ids; a Codex-only word without a known address would have no link, so none is added without one)
export const GLOSSARY: Record<string, GlossaryTerm> = Object.fromEntries(Object.entries(TERMS).map(([k, v]) => {
  const key = CODEX_FOR[k] ?? k; const id = CODEX_IDS[key] ?? RULE_TERMS[key]?.id;
  return [k, { ...v, ...(id ? { codex: `${CODEX_INDEX}/${id}` } : {}) }];
}));

export type TextPart = string | { term: string; word: string };
/** Split card text into plain runs and glossary words. Longer phrases win ("strikes first" over "strikes"),
 *  then whichever starts first; nothing overlaps. Words inside `names` (the card's own name, as in "Lord of the Void") are left alone. */
export function glossaryParts(text: string, names: string[] = []): TextPart[] {
  type Hit = { at: number; end: number; term: string };
  const hits: Hit[] = [];
  const masked: Hit[] = []; // a card named after a rule word (Charge, Lance) keeps it
  for (const n of names) if (n.length > 2 && !Object.values(GLOSSARY).some((g) => new RegExp(`^(?:${g.forms.source})$`, g.forms.flags.replace('g', '')).test(n))) { let i = text.indexOf(n); while (i >= 0) { masked.push({ at: i, end: i + n.length, term: '' }); i = text.indexOf(n, i + n.length); } }
  for (const [term, g] of Object.entries(GLOSSARY)) {
    const re = new RegExp(g.forms.source, g.forms.flags.includes('g') ? g.forms.flags : g.forms.flags + 'g');
    for (const m of text.matchAll(re)) hits.push({ at: m.index!, end: m.index! + m[0].length, term });
  }
  hits.sort((a, b) => (b.end - b.at) - (a.end - a.at) || a.at - b.at);
  const taken: Hit[] = [...masked];
  for (const h of hits) if (!taken.some((t) => h.at < t.end && t.at < h.end)) taken.push(h);
  const words = taken.filter((h) => h.term).sort((a, b) => a.at - b.at);
  const out: TextPart[] = []; let i = 0;
  for (const h of words) { if (h.at > i) out.push(text.slice(i, h.at)); out.push({ term: h.term, word: text.slice(h.at, h.end) }); i = h.end; }
  if (i < text.length) out.push(text.slice(i));
  return out;
}
