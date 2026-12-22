import type { CardDef } from '../../engine';

/**
 * What a card looks and sounds like when it enters the realm, read from its name, types and rules text.
 * Pure data: the effect and sound code (RealmFx, audio) only ever sees these theme names.
 * The words matched here are ordinary English words, not card text copied into the repo.
 */
export type LandTheme = 'volcanic' | 'sea' | 'river' | 'frost' | 'desert' | 'grove' | 'stone' | 'sky' | 'haunted' | 'holy' | 'settlement' | 'plain';
export type BeingTheme = 'dragon' | 'undead' | 'spirit' | 'demon' | 'beast' | 'faerie' | 'giant' | 'aquatic' | 'construct' | 'holy' | 'mortal' | 'monster';
export type SpellTheme = 'lightning' | 'fire' | 'frost' | 'water' | 'earth' | 'wind' | 'death' | 'heal' | 'summon' | 'teleport' | 'arcane';
export type El = 'fire' | 'water' | 'earth' | 'air' | 'none';

const LAND: [LandTheme, RegExp][] = [
  ['frost', /\b(snow|ice|iceberg|icicle|frost|permafrost|tundra|thaw|winter|glacier|avalanche)\b/i],
  ['holy', /(holy|blessed|consecrat|chapel|shrine|saint|pilgrim|sanctuary|eden|avalon|empyrean|paradise|osiros|zeiros|glastonbury|altar)/i],
  ['volcanic', /(lair|volcan|lava|molten|scoria|sulfur|vesuvius|eruption|pyre|bonfire|flame|\bash\b|cremator|smolder|forge|hellmouth|smokestack|combust|maar)/i],
  ['haunted', /(tomb|grave|crypt|bone|mausoleum|cemetery|mortuary|ghost|geist|cursed|accursed|desecrat|purgatory|perdition|plague|dungeon|souls|blood|\bdark|evil|defiler|moloch|traitor|poison|sinister|dread|vault|\bvoid\b|colour out|pit\b|gilman|innsmouth|sarcophag)/i],
  ['sea', /(\bsea\b|ocean|maelstr|undertow|kelp|leviathan|dock|port\b|island|lighthouse|edge of the world)/i],
  ['river', /(river|stream|brook|spring|pond|pool|well\b|aqueduct|flood|bog|swamp|quagmire|marsh|tadpole|oasis|rapids|watery|algae|crossing)/i],
  ['desert', /(desert|sand|dune|mirage|wasteland|steppe|arid|no man)/i],
  ['sky', /(cloud|sky|spire|tower|updraft|lookout|watchtower|observatory|heights|windmill|beacon|vantage|astral|alcazar|apex|ridge|mirror)/i],
  ['grove', /(forest|wood|grove|thicket|copse|briar|orchard|bloom|meadow|garden|yggdrasil|weald|brocéliande|treetop|spore|haystack|fertile|valley|hummock|bower|springstem|hunter|trapper|varmint)/i],
  ['settlement', /(village|town|city|hamlet|court|camelot|keep|castle|\binn\b|fair|market|road|crossroads|lodge|hall|manor|temple|garde|caerleon|tintagel|encampment|tournament|battlefield|camlann|factory|leadworks|bureau|platz|boulevard|alley|nation|fence|gate|den\b|hut|house|base of|babel|wall|agartha|bridge|plenty|glass|room|heirloom)/i],
  ['stone', /(mountain|peak|pass\b|bedrock|boulder|landslide|mud|rift|sinkhole|cavern|hollow|stones|henge|tump|tor\b|cornerstone|ruins|rubble|warrens|hills|behemoth|paths|ground|land)/i],
];

const BEING: [BeingTheme, RegExp][] = [
  ['dragon', /\b(dragon|drake|wyrm|wyvern)/i],
  ['undead', /\b(undead|skeleton|zombie|ghoul|lich|mummy|mummies|wraith|vampire|bone)/i],
  ['demon', /\b(demon|devil|imp|fiend|hellhound)/i],
  ['holy', /\b(angel|seraph|cherub|saint|paladin|priest|monk|templar)/i],
  ['spirit', /\b(spirit|ghost|phantom|spectre|specter|wisp|shade|elemental)/i],
  ['faerie', /\b(faerie|fairy|fae|pixie|sprite|gnome|nymph|dryad)/i],
  ['giant', /\b(giant|troll|ogre|titan|behemoth|colossus|golem)/i],
  ['aquatic', /\b(merfolk|mermaid|fish|kraken|leviathan|shark|crab|eel|serpent|octopus|squid|whale|turtle)/i],
  ['construct', /\b(automaton|construct|clockwork|mechan|machine|engine|cannon)/i],
  ['beast', /\b(beast|wolf|bear|boar|cat|hound|horse|stag|bird|hawk|eagle|owl|raven|crow|spider|snake|rat|bat|lion|tiger|ape|frog|toad|insect|bee|wasp)/i],
  ['monster', /\b(monster|horror|abomination|beholder|chimera|hydra|basilisk|worm)/i],
];

const SPELL: [SpellTheme, RegExp][] = [
  ['arcane', /(missile|barrage|arcane)/i], // bolts of raw magic
  ['lightning', /(lightning|thunder|storm|shock|spark|chain)/i],
  ['fire', /(fire|burn|flame|blaze|inferno|ember|incinerat|scorch|lava|magma|heat)/i],
  ['frost', /(frost|freez|\bice\b|snow|cold|chill|frozen|winter|hail)/i],
  ['earth', /(earthquake|quake|stone|rock|boulder|crush|bury|burrow|tremor|avalanche|landslide)/i],
  ['water', /(flood|wave|drown|tide|\bwater|submerge|rain|sea\b|deluge)/i],
  ['wind', /(wind|gust|blow|tornado|whirl|cyclone|airborne|breeze)/i],
  ['heal', /(heal|gains? \d* ?life|restore|prevent|protect|ward|bless)/i],
  ['death', /(destroy|kill|slay|dies|death|curse|banish|sacrific|decay|wither|plague|rot)/i],
  ['summon', /(summon|token|conjure)/i],
  ['teleport', /(teleport|move|swap|switch|return)/i],
  ['arcane', /(draw|search|look at|scry|reveal|spellbook|atlas)/i],
];

export function elementsOf(d: CardDef): El[] {
  const e = (['fire', 'water', 'earth', 'air'] as const).filter((x) => (d.thresholds as Record<string, number>)[x] > 0);
  return e.length ? [...e] : ['none'];
}

const byEl: Record<El, LandTheme> = { fire: 'volcanic', water: 'river', earth: 'stone', air: 'sky', none: 'plain' };
export function landTheme(d: CardDef): LandTheme {
  for (const [t, re] of LAND) if (re.test(d.name)) return t;
  for (const s of d.subtypes) { if (/river/i.test(s)) return 'river'; if (/desert/i.test(s)) return 'desert'; if (/village/i.test(s)) return 'settlement'; }
  return byEl[elementsOf(d)[0]];
}

export function beingTheme(d: CardDef): BeingTheme {
  const hay = `${d.subtypes.join(' ')} ${d.name}`;
  for (const [t, re] of BEING) if (re.test(hay)) return t;
  if (d.artifact) return 'construct';
  if (d.subtypes.some((x) => /mortal/i.test(x))) return 'mortal';
  return 'monster';
}

const spellByEl: Record<El, SpellTheme> = { fire: 'fire', water: 'water', earth: 'earth', air: 'wind', none: 'arcane' };
export function spellTheme(d: CardDef): SpellTheme {
  // the name says the most about how a spell looks; the rules text comes next, then the element
  for (const [t, re] of SPELL) if (re.test(d.name)) return t;
  for (const [t, re] of SPELL) if (re.test(d.rules)) return t;
  return spellByEl[elementsOf(d)[0]];
}

/** Light colours of each element and theme, brightest first. */
export const ELEMENT_COLORS: Record<El, string[]> = {
  fire: ['#ffd27a', '#ff8a3a', '#e8452a'], water: ['#d6f6ff', '#7fd6ff', '#2f8fc8'], earth: ['#f0dca0', '#c69a52', '#7a5a32'],
  air: ['#ffffff', '#d4e6ff', '#9fbfe8'], none: ['#fff4d8', '#d8c8ff', '#a08cd8'],
};
export const LAND_COLORS: Record<LandTheme, string[]> = {
  volcanic: ['#ffe08a', '#ff7a2a', '#c8321e'], sea: ['#e6fbff', '#6fcff5', '#1f6fa8'], river: ['#e6fbff', '#8fe0ff', '#3a9ad0'],
  frost: ['#ffffff', '#cdeeff', '#8ccbf0'], desert: ['#fff0c0', '#e8c070', '#b88a40'], grove: ['#e8ffc0', '#8fd060', '#3f8a3a'],
  stone: ['#e8dcc0', '#a89070', '#6a5a48'], sky: ['#ffffff', '#d8e8ff', '#a8c4f0'], haunted: ['#c8ffd8', '#8a6ad0', '#3a2a5a'],
  holy: ['#fffbe8', '#ffe08a', '#e0b45a'], settlement: ['#fff0d0', '#ffc878', '#c89050'], plain: ['#fff4d8', '#d8c8a0', '#8a7a60'],
};
export const BEING_COLORS: Record<BeingTheme, string[]> = {
  dragon: ['#ffe08a', '#ff7a2a', '#b02a1a'], undead: ['#e0ffe8', '#9ad8a8', '#4a6a58'], spirit: ['#ffffff', '#c8d8ff', '#8a9ae8'],
  demon: ['#ffb08a', '#e0302a', '#5a0a1a'], beast: ['#f0e0a0', '#b0905a', '#6a8a3a'], faerie: ['#ffffff', '#ffc8f0', '#a8f0ff'],
  giant: ['#f0e0c0', '#a8906a', '#5a4a3a'], aquatic: ['#e6fbff', '#6fcff5', '#1f6fa8'], construct: ['#fff8e0', '#ffd890', '#a8a8b8'],
  holy: ['#fffbe8', '#ffe08a', '#e0b45a'], mortal: ['#fff4d8', '#ffd890', '#c8a060'], monster: ['#f0d0ff', '#b080e0', '#5a3a7a'],
};
export const SPELL_COLORS: Record<SpellTheme, string[]> = {
  lightning: ['#ffffff', '#cfe0ff', '#7aa0ff'], fire: ['#ffe08a', '#ff7a2a', '#d0301a'], frost: ['#ffffff', '#cdeeff', '#7ac0f0'],
  water: ['#e6fbff', '#6fcff5', '#1f6fa8'], earth: ['#f0dca0', '#b08a4e', '#6a5232'], wind: ['#ffffff', '#e0ecff', '#a8c4f0'],
  death: ['#d8ffd0', '#7a4ab0', '#2a1040'], heal: ['#fffbe0', '#b8ffb0', '#60d890'], summon: ['#fff4d8', '#ffd890', '#a08cd8'],
  teleport: ['#ffffff', '#d0b8ff', '#7a5ae0'], arcane: ['#ffffff', '#d8c8ff', '#8a6ae0'],
};
