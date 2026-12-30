// The card-text reader. Every card's rules text is split into lines and sentences, and each sentence is
// matched against the phrase rules below. A sentence that matches becomes an Effect the engine carries
// out; a sentence that does not becomes a `manual` entry, which the cast pop-up shows next to the hand
// tools so the player can resolve it. Nothing here is per-card: a new set is covered automatically as
// long as its cards use phrasing these rules already know. `analyzeCards` reports what is and is not
// covered, grouped by ability type, so new phrasing shows up after a Card Sync.
//
// Source of the phrasing: the rules text of every card in GET https://api.sorcerytcg.com/api/cards, read
// on 2026-11-12 (1,100 cards), and the Codex at https://sorcerytcg.com/codex for what the words mean
// (nearby, adjacent, here, heal, Ward, projectile …). `node tests/coverage.mjs cards.json` reports what
// is still by hand.
import { GRIDS } from '../data/grids';
import type { CardDef, CardFilter, CardType, Cond, Effect, Element, EventFilter, Thresholds, Trigger, Who, Zone, ZonePick } from './types';

export const KEYWORDS = ['Airborne', 'Burrowing', 'Charge', 'Deathrite', 'Disabled', 'Flood', 'Genesis', 'Immobile', 'Lance', 'Landbound', 'Lethal', 'Movement', 'Ranged', 'Spellcaster', 'Stealth', 'Submerge', 'Voidwalk', 'Ward', 'Waterbound'];
const EL_WORD = '(?:air|earth|fire|water)';
const KEYWORD_LINE = new RegExp(`^((?:${EL_WORD}(?: and ${EL_WORD})? |non-(?:air|earth|fire|water|ordinary) )?(?:${KEYWORDS.join('|')}))(\\s*\\+?\\s*\\d+)?$`, 'i');
/** "Fire Spellcaster" → "Spellcaster (fire)": a spellcaster limited to spells of an element (rulebook p34 "Spellcaster";
 *  Codex "Spellcaster"). "Earth and Water" → "(earth+water)", "Non-fire" → "(not fire)", "Non-Ordinary" → "(not Ordinary)". */
export function limitedSpellcaster(prefix: string): string | null {
  const p = prefix.trim().toLowerCase(); if (!p) return null;
  const non = p.match(/^non-(\w+)$/); if (non) return `Spellcaster (not ${non[1] === 'ordinary' ? 'Ordinary' : non[1]})`;
  const els = p.split(/ and /); return els.every((x) => /^(air|earth|fire|water)$/.test(x)) ? `Spellcaster (${els.join('+')})` : null;
}
const LIMITED_SC = new RegExp(`^(${EL_WORD}(?: and ${EL_WORD})?|non-(?:air|earth|fire|water|ordinary)) spellcaster$`, 'i');
const GRANTABLE = KEYWORDS.filter((k) => !['Deathrite', 'Genesis', 'Flood', 'Movement', 'Ranged'].includes(k));

export type Category =
  | 'Damage' | 'Removal' | 'Life' | 'Cards' | 'Mana' | 'Power boosts' | 'Keyword grants' | 'Tap / untap'
  | 'Avatar site ability'
  // categories for sentences the reader does not automate (by what they talk about)
  | 'Summons & tokens' | 'Search & reveal' | 'Movement & position' | 'Sites & threshold' | 'Costs & mana rules'
  | 'Combat rules' | 'Reactions (whenever …)' | 'Conditions (if …)' | 'Protection & restrictions' | 'Other';

export const OP_CATEGORY: Record<Effect['op'], Category> = {
  becomeCopy: 'Summons & tokens', grasp: 'Movement & position', retrap: 'Sites & threshold', shapeshift: 'Summons & tokens', chant: 'Cards', monsterMorph: 'Summons & tokens', pith: 'Cards', regurg: 'Damage', snow: 'Movement & position', ballLightning: 'Damage', twister: 'Damage', terraform: 'Sites & threshold', rockPull: 'Movement & position', bury: 'Movement & position', hide: 'Movement & position', sinkArtifact: 'Movement & position', undertake: 'Movement & position', quake: 'Movement & position', pullApart: 'Sites & threshold', archimago: 'Cards', deathspeak: 'Summons & tokens', evict: 'Movement & position', mirror: 'Sites & threshold', bust: 'Keyword grants', gargoyle: 'Keyword grants', rasputin: 'Summons & tokens', crave: 'Damage', corpseBlast: 'Damage', archive: 'Movement & position', unarchive: 'Movement & position', maw: 'Damage', ark: 'Removal', contract: 'Life', animate: 'Summons & tokens', fireHand: 'Damage', dragonlord: 'Keyword grants', mask: 'Keyword grants', animateAura: 'Summons & tokens', usurp: 'Summons & tokens', mephSummon: 'Summons & tokens', stitch: 'Power boosts', popUp: 'Movement & position', siteSwap: 'Movement & position', quest: 'Cards', hunt: 'Damage', whirl: 'Movement & position', howl: 'Cards', dungeon: 'Movement & position', assault: 'Damage', stampede: 'Damage', heir: 'Summons & tokens', cocoon: 'Movement & position', trade: 'Cards', constrict: 'Removal', mimic: 'Removal', assort: 'Search & reveal', offering: 'Movement & position', dream: 'Keyword grants', wake: 'Keyword grants', avenge: 'Damage', swapLife: 'Life', moveWard: 'Keyword grants', stepStrike: 'Damage', herd: 'Movement & position', burnBook: 'Removal', camlann: 'Removal', suffer: 'Removal', stepEach: 'Movement & position', roadSite: 'Sites & threshold', ask: 'Other', swapEnds: 'Cards', flank: 'Movement & position', grapple: 'Movement & position', toll: 'Damage', siteRite: 'Sites & threshold', siteInto: 'Sites & threshold', siteRise: 'Summons & tokens', rollForward: 'Damage', grid: 'Damage', swapTwo: 'Sites & threshold', steal: 'Removal', hurl: 'Damage', treasure: 'Cards', ransom: 'Life', accuse: 'Removal', knight: 'Summons & tokens', blasphemy: 'Damage', band: 'Cards', possess: 'Other', banName: 'Protection & restrictions', feast: 'Removal', scorch: 'Removal', replicate: 'Summons & tokens', legacy: 'Cards', pact: 'Life', slideUnit: 'Movement & position', backstab: 'Damage', shatter: 'Removal', joust: 'Movement & position', tempt: 'Movement & position', urge: 'Movement & position', harvest: 'Summons & tokens', link: 'Movement & position', sphinx: 'Cards', settle: 'Sites & threshold', tie: 'Removal', nameSpell: 'Protection & restrictions', reap: 'Removal', dragIn: 'Movement & position', xera: 'Cards', angler: 'Movement & position', horror: 'Summons & tokens', ward2: 'Protection & restrictions', linger: 'Summons & tokens', shuffleSelf: 'Cards', companion: 'Power boosts', throwAlly: 'Movement & position', surfaceAt: 'Movement & position', harpoon: 'Damage', resummon: 'Summons & tokens', voidSite: 'Removal', locusts: 'Summons & tokens', freezeHere: 'Protection & restrictions', floodAll: 'Sites & threshold', cage: 'Protection & restrictions', goblet: 'Life', levelUp: 'Other', sentinel: 'Damage', ram: 'Removal', privateDraw: 'Cards', siteToll: 'Life', pathfind: 'Sites & threshold', fly: 'Movement & position', goThere: 'Movement & position', doom: 'Removal', wardSite: 'Keyword grants', infiltrate: 'Other', powerwish: 'Removal', shieldWall: 'Protection & restrictions', windblast: 'Movement & position', bouncePerms: 'Removal', snatch: 'Movement & position', rubbleMany: 'Sites & threshold', searing: 'Damage', freeSite: 'Sites & threshold', halveLife: 'Life', triggerDeathrite: 'Other', duel: 'Damage', armageddon: 'Removal', conjureToken: 'Summons & tokens', raiseAll: 'Movement & position', attune: 'Sites & threshold', banishCemeteries: 'Removal', hushCourts: 'Sites & threshold', feignDeath: 'Life', siteToHand: 'Sites & threshold', push: 'Movement & position', swoop: 'Movement & position', lilith: 'Summons & tokens', brawl: 'Damage', stealWard: 'Keyword grants', rollFor: 'Cards', mutate: 'Keyword grants', wrapStep: 'Movement & position', pounce: 'Movement & position', stepSelf: 'Movement & position', endNow: 'Other', capLife: 'Life', eachPlayer: 'Cards', throwSelf: 'Damage', drawBurn: 'Cards', peekCast: 'Cards', millOffer: 'Cards', dropAll: 'Movement & position', crit: 'Damage', ironBite: 'Damage', attachSelf: 'Movement & position', playTop: 'Sites & threshold', playSiteHand: 'Sites & threshold', starfall: 'Summons & tokens', drown: 'Removal', cull: 'Removal', sunset: 'Damage', creep: 'Movement & position', costMod: 'Mana', castAnySite: 'Mana',
  swapSites: 'Movement & position', groundSlam: 'Damage', thinIce: 'Movement & position',
  destroyPerms: 'Removal',
  swap: 'Movement & position', gather: 'Movement & position', transform: 'Other', discountHere: 'Mana',
  glory: 'Damage', becomeIfPicked: 'Power boosts',
  wardBoost: 'Damage', slide: 'Movement & position', dealOut: 'Cards',
  swallow: 'Removal',
  surface: 'Movement & position', pull: 'Movement & position',
  regenesis: 'Other',
  fight: 'Damage',
  roll: 'Damage',
  ongoing: 'Keyword grants',
  chain: 'Damage',
  moveSite: 'Movement & position',
  damage: 'Damage', destroy: 'Removal', banish: 'Removal', bounce: 'Removal', heal: 'Life', loseLife: 'Life',
  draw: 'Cards', discard: 'Cards', mana: 'Mana', buff: 'Power boosts', grant: 'Keyword grants', tap: 'Tap / untap', untap: 'Tap / untap', manual: 'Other',
  prevent: 'Protection & restrictions', control: 'Movement & position', moveAura: 'Movement & position', dispel: 'Removal', castRule: 'Costs & mana rules', lasts: 'Other', pick: 'Search & reveal', unward: 'Protection & restrictions', raise: 'Summons & tokens', takeSite: 'Sites & threshold', allyStrikes: 'Combat rules', morph: 'Summons & tokens', revive: 'Life', shuffleIn: 'Removal', burnOut: 'Removal', drainSites: 'Life', purgeDead: 'Removal', unstealth: 'Keyword grants', shiftRealm: 'Sites & threshold', displace: 'Movement & position', silence: 'Sites & threshold', rise: 'Summons & tokens', destroySite: 'Sites & threshold', choose: 'Other', rubble: 'Sites & threshold', replaceRubble: 'Sites & threshold', flood: 'Sites & threshold', noUntap: 'Tap / untap', provide: 'Mana', summon: 'Summons & tokens', shoot: 'Damage', strike: 'Damage', mill: 'Cards', scry: 'Search & reveal', sink: 'Movement & position', teleport: 'Movement & position',
};

/** Guess what an unautomated sentence is about, so the coverage report can group it. */
export function categorize(sentence: string): Category {
  const t = sentence.toLowerCase();
  if (/^whenever|^when |^after /.test(t)) return 'Reactions (whenever …)';
  if (/^if |^unless |^while /.test(t)) return 'Conditions (if …)';
  if (/summon|token|create|conjure/.test(t)) return 'Summons & tokens';
  if (/search|look at|reveal|shuffle|top of|bottom of/.test(t)) return 'Search & reveal';
  if (/can't|cannot|prevent|immune|ignore|instead/.test(t)) return 'Protection & restrictions';
  if (/strike|attack|defend|intercept|fight|combat/.test(t)) return 'Combat rules';
  if (/\bmove|step|teleport|push|swap|carr(y|ies)|pick up|location/.test(t)) return 'Movement & position';
  if (/threshold|site|rubble|flood|void|atlas/.test(t)) return 'Sites & threshold';
  if (/cost|mana|[①-⑳]/.test(t)) return 'Costs & mana rules';
  if (/damage/.test(t)) return 'Damage';
  if (/destroy|kill|banish|sacrifice/.test(t)) return 'Removal';
  if (/life/.test(t)) return 'Life';
  if (/draw|discard|hand/.test(t)) return 'Cards';
  if (/power|defen[cs]e/.test(t)) return 'Power boosts';
  if (/\btap|untap/.test(t)) return 'Tap / untap';
  return 'Other';
}

// ---- small grammar pieces ----
const WORDNUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const NUM = '(\\d+|a|an|one|two|three|four|five|six|seven|x)';
const amount = (w: string): Pick<Effect, 'n' | 'x'> => (/^x$/i.test(w) ? { x: true } : { n: WORDNUM[w.toLowerCase()] ?? +w });
/** Mana in card text: ① .. ⑳ (U+2460..), "(1)", or "1 mana" */
const MANA = '([\\u2460-\\u2473]|\\(\\d+\\)|\\d+ mana)';
const manaOf = (w: string) => (/^[①-⑳]$/.test(w) ? w.charCodeAt(0) - 0x245f : parseInt(w.replace(/\D/g, ''), 10));
/** Element symbols in card text: (A) air, (E) earth, (F) fire, (W) water */
const EL: Record<string, Element> = { A: 'air', E: 'earth', F: 'fire', W: 'water' };
const elementsOf = (t: string) => { const o: Partial<Record<Element, number>> = {}; for (const m of t.matchAll(/\(([AEFW])\)/g)) o[EL[m[1]]] = (o[EL[m[1]]] ?? 0) + 1; return o; };

/** Subtypes and umbrella words that narrow a noun ("Undead allies", "target nearby Giant"). From the API's subtype list. */
const SUBTYPES = ['Angel', 'Beast', 'Demon', 'Dragon', 'Dwarf', 'Faerie', 'Giant', 'Gnome', 'Goblin', 'Merfolk', 'Monster', 'Mortal', 'Ogre', 'Spirit', 'Sphinx', 'Troll', 'Undead', 'Knight', 'Royalty', 'Evil', 'Desert', 'River', 'Tower', 'Village', 'Weapon', 'Armor', 'Relic', 'Device', 'Document', 'Instruments', 'Monument', 'Potion', 'Automaton'];
const subOf = (w: string): string | null => {
  const t = w.toLowerCase().replace(/ies$/, 'y').replace(/(?<=[a-z])s$/, '').replace(/^faery$/, 'faerie');
  return SUBTYPES.find((x) => x.toLowerCase() === t || x.toLowerCase() === w.toLowerCase()) ?? null;
};

/** "minions", "Evil minions", "earth minions", "Spirits", "Knights, Sirs, or Dames", "Weapons and Armor", "spells": which spells a casting text is about. */
function spellKind(t0: string): import('./types').SpellFilter | null {
  const t = t0.trim().toLowerCase(); let m: RegExpMatchArray | null;
  if (/^spells?$/.test(t)) return {};
  if (/^(minions?|minion spells?)$/.test(t)) return { minion: true };
  if (/^(magics?|magic spells?)$/.test(t)) return { type: ['Magic'] };
  if (/^evil( minions?)?$/.test(t)) return { evil: true, minion: true };
  if ((m = t.match(/^(air|earth|fire|water) (minions?|spells?)$/))) return { elem: m[1] as Element, ...(m[2].startsWith('minion') ? { minion: true } : {}) };
  if (/^knights?, sirs?,? (?:or|and) dames?$/.test(t)) return { knightly: true };
  if (/^weapons and armor$/.test(t)) return { type: ['Artifact'], sub: ['Weapon', 'Armor'] };
  const sb = subOf(t); if (sb) return { sub: [sb], minion: true };
  return null;
}
/** Sentences that are an always-on mark the engine acts on by name. */
const MARKS: [RegExp, string][] = [
  [/^when picked up, bearer'?s controller draws a card\. teleport (?:this|the treasures) to the top of a random site or void\.$/i, 'Treasures'],
  [/^may pick up carried artifacts with cost \(1\) or less\.$/i, 'Picks pockets'],
  [/^can'?t drop artifacts\.$/i, "Can't drop artifacts"],
  [/^once per game, if you would die, you may sacrifice a minion atop this(?: altar)? instead\.$/i, 'Altar'],
  [/^units can move between this site and any void as if they were adjacent\.$/i, 'Void port'],
  [/^sites occupied by evil have "at the end of your turn, you lose 1 life\.?"\.?$/i, 'Defiles'],
  [/^minions can'?t enter this span of land from the void\.$/i, 'Fenced'],
  [/^if an opponent would search a deck, they search the top three cards instead\.$/i, 'Haystack'],
  [/^when your avatar arrives at death'?s door, they flee here and gain ward\.$/i, 'Sanctuary'],
  [/^when a minion leaves here, transfer this site'?s ward to it\.$/i, 'Passes Ward'],
  [/^when (?:the roots of yggdrasil|this(?: of yggdrasil)?) (?:are|is) destroyed, destroy everything\.$/i, 'World tree'],
  [/^burrowed allies can move as if this were adjacent to your other sites\.$/i, 'Tunnel'],
  [/^whenever an enemy drowns nearby, summon a skeleton token atop that site\.$/i, 'Watery grave'],
  [/^opponents can'?t affect cards in your cemetery\.$/i, 'Guards its cemetery'],
  [/^treat your opponent'?s cemetery as yours, and vice versa\.$/i, 'Swaps cemeteries'],
  [/^bearer'?s controller determines all random outcomes\.$/i, 'Determines all random outcomes'],
  [/^bearer'?s controller has [“"]whenever you would determine an outcome at random, determine it an extra time and choose one\.?[”"]\.?$/i, 'Lucky charm'],
  [/^determine opponent'?s random outcomes\.$/i, "Determines opponent's random outcomes"],
  [/^players must pay \(2\) to access a collection or cemetery\.$/i, 'Bureau'],
  [/^can leap entirely over adjacent sites in one step\.$/i, 'Leaps'],
  [/^edges of the realm can'?t be connected, crossed, or shifted\.$/i, 'Flat realm'],
  [/^enemy avatars within (?:this|.+?)'?s? range of motion play with their hands revealed\.$/i, 'Reveals hands in range'],
  [/^can'?t be targeted or damaged by magic until the ice melts\.$/i, 'Iced'],
  [/^whenever this(?: army)? moves or takes damage, it leaves a skeleton token behind\.$/i, 'Leaves skeletons'],
  [/^moves freely sideways\.$/i, 'Moves freely sideways'],
  [/^moves freely between water locations\.$/i, 'Moves freely on water'],
  [/^moves freely between land sites not occupied by other units\.$/i, 'Moves freely on empty land'],
  [/^while in this row, undead move freely and can'?t be targeted or damaged by magic\.$/i, 'Arcade'],
  [/^whenever bearer casts magic that chooses a single allied minion, ward that ally\.$/i, 'Blesses'],
  [/^during your opponent'?s turn, this is a 5 power angel automaton with airborne\.$/i, 'Warden'],
  [/^genesis\s*→\s*avatar bearer hides its soul in (?:this|[^,]+), becoming immune to death blows\. after three of your turns, or if (?:the egg|this) leaves the realm, you lose\.$/i, 'Soul egg'],
  [/^this site is disabled\.$/i, 'Disables its site'],
  [/^evil minions can'?t enter this location\.$/i, 'Bars Evil minions'],
  [/^airborne minions can'?t enter this location\.$/i, 'Bars Airborne minions'],
  [/^nearby allies can'?t be submerged\.$/i, "Nearby allies can't be submerged"],
  [/^nearby allies can'?t be moved by enemy spells and abilities\.$/i, "Nearby allies can't be moved by enemies"],
  [/^you control this site\.$/i, 'Deed'],
  [/^at level (\d+) or more, an avatar here alone wins the game\.$/i, 'Throne'],
  [/^whenever anyone plays a card with cost equal to the number of level counters on this, they draw a card and add a level counter\.$/i, 'Levels up'],
  [/^(?:this )?provides mana and threshold for everyone\.$/i, 'Provides for everyone'],
  [/^whenever another site is played to an adjacent square, summon a skeleton token there\.$/i, 'Bones rise beside it'],
  [/^whenever another site is played nearby, its controller loses (\d+) life\.$/i, 'Curses sites played nearby'],
  [/^the first attack out of this site each turn can'?t be defended\.$/i, 'First attack out of it each turn is undefended'],
  [/^if a spell or non-basic ability can target\s*[—-]\s*in order of precedence\s*[—-]\s*this, its site or location, or anything else at its site or location, it must\.$/i, 'Draws every target'], // Blasted Oak
  [/^you may pull apart a partial row or column to make a void in which to play this\.$/i, 'Plays into a rift'], // Rift Valley
  [/^adjacent artifacts are automatons with 2 power and their own bearer abilities\.$/i, 'Animates adjacent artifacts'], // Infusion Factory
  [/^you may cast magics in your hand as spirits with power equal to their cost\.$/i, 'Casts magics as Spirits'], // Animist
  [/^this has the other printed abilities of all avatars and spellcasters in the realm, wherever (?:she|he|it) is\.$/i, 'Has every Avatar and Spellcaster ability'], // Vivien the Enchantress
  [/^when an opponent can see this card in your hand or spellbook, you may summon it\.$/i, 'Summons itself when seen'], // The Inquisition
  [/^the first time each turn a magic spell is cast nearby, this creates a copy\. the spell'?s controller may choose new targets\.$/i, 'Copies the first nearby magic each turn'], // Orb of Ba'al Berith
  [/^if this would successfully attack an enemy site, (?:she|he|it) may summon a mortal from your cemetery to (?:her|his|its) location instead\.$/i, 'Summons a Mortal instead of hitting a site'], // Dame Britomart
  [/^players can'?t draw more than one spell each turn\.$/i, 'One spell draw each turn'],
  [/^enemy units can'?t move through this site'?s top border on the ground\.$/i, 'Top border stops enemy ground units'],
  [/^units can'?t traverse this site'?s top border on the ground\.$/i, 'Top border stops ground units'],
  [/^minions occupying nearby sites can'?t submerge or surface\.$/i, 'Freezes nearby waters'],
  [/^projectiles can'?t enter this site from the outside\.$/i, 'Projectiles stop at its edge'],
  [/^players lose 1 life whenever they cast an elite spell, and 2 for uniques\.$/i, 'Elite and Unique spells cost life'],
  [/^(?:this )?enters the realm under an opponent'?s control\.$/i, "Enters under the opponent's control"],
  [/^all healing is halved, rounded down\.$/i, 'Healing is halved'],
  [/^minions below nearby sites die\.$/i, 'Kills what is below nearby sites'],
  [/^other nearby sites lose their abilities\.$/i, 'Silences other nearby sites'],
  [/^beasts here can'?t be targeted by enemies\.$/i, "Beasts here can't be targeted by enemies"],
  [/^discard a spell when this site is first attacked successfully\.$/i, 'Costs a spell when first attacked'],
  [/^if a card would be placed in a cemetery, banish it instead\.$/i, 'Cemeteries are closed'],
  [/^deathrite abilities here are also genesis abilities\.$/i, 'Deathrites here are also Genesis'],
  [/^genesis abilities here are also deathrite abilities\.$/i, 'Genesis here are also Deathrites'],
  [/^the first time an avatar stops here, they draw three cards and skip their next turn\.$/i, 'Vault'],
  [/^enemies can'?t defend alone\.$/i, "Enemies can't defend alone"],
  [/^your opponent can'?t destroy nearby sites\.$/i, "Opponent can't destroy nearby sites"],
  [/^no minion is evil, but all enter the realm tapped\.$/i, 'No minion is Evil'],
  [/^you control all minions with (\d+) or less power\.$/i, 'Controls the weak'],
  [/^players can'?t control cards owned by other players\.$/i, 'No borrowed cards'],
  [/^this is disabled until a mortal or beast dies nearby\.$/i, 'Sleeps until a Mortal or Beast dies nearby'],
  [/^disabled until a mortal or beast dies nearby\.$/i, 'Sleeps until a Mortal or Beast dies nearby'],
  [/^after an opponent draws a card, if they have more cards than you, you may draw a card\.$/i, 'Draws after opponents'],
  [/^whenever a player draws a card, that player taps their strongest untapped minion\.$/i, 'Draws tap the strongest'],
  [/^whenever a nearby avatar draws a card, they lose life equal to the number of cards they'?ve drawn this turn\.$/i, 'Draws hurt nearby Avatars'],
  [/^whenever a nearby avatar casts a spell, they lose life equal to the number of spells they'?ve cast this turn\.$/i, 'Casts hurt nearby Avatars'],
  [/^whenever you play an earth site, you may summon this from your cemetery to that site\.$/i, 'Rises on earth sites'],
  [/^whenever an allied mortal dies on land, you may summon this from your cemetery to its location, tapped\.$/i, 'Rises where Mortals die'],
  [/^projectiles fly over this\.$/i, 'Projectiles fly over it'],
  [/^projectiles fly over this and other adjacent allies\.$/i, 'Projectiles fly over it and adjacent allies'],
  [/^enemy projectiles can'?t enter here\.$/i, 'Stops enemy projectiles'],
  [/^this has all elements and minion types\.$/i, 'Has all elements and types'],
  [/^while near your avatar, this takes damage for them\.$/i, 'Guards its Avatar'],
  [/^this takes damage for other allies\.$/i, 'Takes damage for allies'],
  [/^this takes damage for other adjacent allies\.$/i, 'Takes damage for adjacent allies'],
  [/^if (?:he|she|it|this) dies from damage taken this way, draw a card\.$/i, 'Draws when it dies guarding'],
  [/^if a nearby allied minion survives damage, fully heal it\.$/i, 'Heals nearby survivors'],
  [/^this can'?t be targeted or damaged by the ordinary\.$/i, 'Untouchable by the Ordinary'],
  [/^while attacking, this'?s? excess damage is dealt to its site\.$/i, 'Tramples its site'],
  [/^(?:this )?destroys sites it strikes and other minions there\.$/i, 'Destroys sites it strikes'],
  [/^whenever this strikes? an avatar, that avatar discards a random card\.$/i, 'Struck Avatars discard'],
  [/^whenever this strikes an avatar, destroy that avatar'?s site then burrow other minions and artifacts there\.$/i, 'Ruins the site of Avatars it strikes'],
  [/^whenever you lose life due to an undefended attack nearby, the attacker'?s controller also loses that much life\.$/i, 'Returns undefended life loss'],
  [/^other allies have \+(\d+) power while successfully attacking sites\.$/i, 'Allies hit sites harder'],
  [/^allied giants banish the minions they kill to permanently gain \+(\d+) power\.$/i, 'Giants feast'],
  [/^when a unit kills this, kill that unit'?s other allied minions it'?s nearby\.$/i, 'Curses its killer'],
  [/^whenever this fights for the first time each turn, untap (?:him|her|it|this)\.$/i, 'Untaps after its first fight each turn'],
  [/^whenever this targets a weaker minion, (?:he|she|it) untaps\.$/i, 'Untaps after attacking a weaker minion'],
  [/^whenever this can attack a unit, (?:he|she|it) must\.$/i, 'Must attack units'],
  [/^whenever an enemy minion can attack this, it must\.$/i, 'Enemies must attack it'],
  [/^whenever another ally attacks an enemy adjacent to this, (?:he|she|it) strikes that enemy afterwards without losing stealth\.$/i, 'Strikes what allies attack nearby'],
];
/** What a noun phrase picks out. */
type Sel = Pick<Effect, 'who' | 'range' | 'only' | 'other' | 'sub' | 'kw' | 'wounded' | 'ref' | 'siteKind' | 'targets' | 'weaker'>;

/**
 * The noun-phrase grammar for units in card text:
 *   [each|all|every|target|an|a|another] [other] [nearby|adjacent] [enemy|allied|opposing] [wounded]
 *   [Subtype…|Keyword] [unit(s)|minion(s)|ally|allies|enemy|enemies|Avatar(s)|Subtype(s)]
 *   [here|there|nearby|adjacent|atop this site|at its location|at target [nearby|adjacent] location/site]
 * A target is chosen by the player; "an ally" and "another ally" are chosen too (range anywhere).
 */
function nounPhrase(np: string, mode: 'unit' | 'minion' = 'unit'): Sel | null {
  let t = np.replace(/\s+/g, ' ').trim().replace(/[.,]$/, '');
  let maxPower: number | undefined, minPower: number | undefined, surface = false, rnd = 0;
  let pm: RegExpMatchArray | null; let siteKind: 'land' | 'water' | undefined;
  if ((pm = t.match(/ (?:target|a) (land|water) site/i))) { siteKind = pm[1].toLowerCase() as 'land' | 'water'; t = t.replace(` ${pm[1]} site`, ' site'); }
  let fresh = false; if ((pm = t.match(/ that was summoned this turn$/i))) { fresh = true; t = t.slice(0, pm.index); }
  if ((pm = t.match(/ with (\d+) or (less|more) power/i))) { if (pm[2].toLowerCase() === 'less') maxPower = +pm[1]; else minPower = +pm[1]; t = t.replace(pm[0], ''); }
  if ((pm = t.match(/ (?:on the surface|aboveground|above ground)$/i))) { surface = true; t = t.slice(0, pm.index); }
  if ((pm = t.match(/^(?:each |all )?(?:aboveground|surface) /i))) { surface = true; t = (/^(each|all)/i.test(pm[0]) ? pm[0].split(' ')[0] + ' ' : '') + t.slice(pm[0].length); }
  if ((pm = t.match(/^(?:a|one|another) random /i))) { rnd = 1; t = (/^another/i.test(pm[0]) ? 'each other ' : 'each ') + t.slice(pm[0].length); }
  const extra = { ...(fresh ? { fresh: true } : {}), ...(siteKind ? { siteKind } : {}), ...(maxPower !== undefined ? { maxPower } : {}), ...(minPower !== undefined ? { minPower } : {}), ...(surface ? { surface: true } : {}), ...(rnd ? { random: rnd } : {}) };
  const r0 = nounPhrase0(t, mode);
  if (!r0) return null;
  if (rnd && (r0.who === 'target' || r0.who === 'self')) return null;
  return { ...r0, ...extra } as Sel;
}
function nounPhrase0(np: string, mode: 'unit' | 'minion'): Sel | null {
  let t = np;
  const tl = t.toLowerCase();
  if (/^(this|itself|this (minion|unit))$/.test(tl)) return { who: 'self' };
  if (/^(it|them|that (minion|unit|ally|enemy))$/.test(tl)) return { who: 'target', ref: true } as Sel;
  if (/^(its |the )?bearer$/.test(tl)) return { who: 'bearer' };
  if (/^your avatar$|^you$/.test(tl)) return { who: 'ownAvatar' };
  if (/^(the |each )?enemy avatars?$|^the opposing avatar$|^your opponent'?s? avatar$|^opposing avatars?$/.test(tl)) return { who: 'enemyAvatar' };
  if (/^(each|every|all|both) avatars?$/.test(tl)) return { who: 'allAvatars' };
  if (/^(each )?nearby avatars?$/.test(tl)) return { who: 'nearbyAvatars' };
  let m = t.match(/^(each|all|every|target|an|a|another|one)\s+/i);
  const q = m ? m[1].toLowerCase() : ''; if (m) t = t.slice(m[0].length);
  let other = q === 'another';
  if ((m = t.match(/^other\s+/i))) { other = true; t = t.slice(m[0].length); }
  let range: Effect['range'] | undefined; let atTarget = false; let aff = false;
  const steps = t.match(/ up to (two|three) steps away$/i); if (steps) { t = t.slice(0, steps.index); range = steps[1].toLowerCase() as Effect['range']; }
  if ((m = t.match(/^(nearby|adjacent)\s+/i))) { range = m[1].toLowerCase() as Effect['range']; t = t.slice(m[0].length); }
  // trailing location
  if ((m = t.match(/\s+(?:at|atop|occupying|in) affected (?:sites|locations|squares)$/i)) || (m = t.match(/^affected\s+/i))) { aff = true; t = m.index === 0 ? t.slice(m[0].length) : t.slice(0, m.index); }
  const tail = t.match(/\s+(here|there|nearby|adjacent|(?:occupying|atop) nearby sites|atop this site|at (?:this|its) location|at its site|(?:at|atop|occupying) (?:target|a) (?:(nearby|adjacent) )?(?:land |water )?(?:location|site)(?: (nearby|adjacent))?(?: up to (two|three) steps away)?|atop target (?:(nearby|adjacent) )?site)$/i);
  if (tail) {
    t = t.slice(0, tail.index);
    const w = tail[1].toLowerCase();
    if (/target|^(at|atop|occupying) a /.test(w)) { atTarget = true; range = ((tail[2] || tail[3] || tail[4] || tail[5] || '').toLowerCase() as Effect['range']) || range || 'any'; }
    else range = /here|there|this|its/.test(w) ? 'here' : /nearby sites/.test(w) ? 'nearby' : (w as Effect['range']);
  }
  let side: 'enemy' | 'ally' | '' = '';
  if ((m = t.match(/^(enemy|allied|opposing|your)\s+/i))) { side = /enemy|opposing/i.test(m[1]) ? 'enemy' : 'ally'; t = t.slice(m[0].length); }
  let wounded = false; let weaker = false;
  if ((m = t.match(/^wounded\s+/i))) { wounded = true; t = t.slice(m[0].length); }
  if ((m = t.match(/^weaker\s+(?:(enemy|allied)\s+)?/i))) { weaker = true; t = t.slice(m[0].length); if (m[1]) side = /enemy/i.test(m[1]) ? 'enemy' : 'ally'; }
  const words = t.split(' ');
  const noun = words.pop()!.toLowerCase();
  const subs: string[] = []; let kw: string | undefined;
  const rar: string[] = [];
  for (const w of words) {
    if (/^(or|and)$/i.test(w)) continue;
    const rr = RARITIES.find((x) => x.toLowerCase() === w.replace(/,$/, '').toLowerCase()); if (rr) { rar.push(rr); continue; }
    const sb = subOf(w.replace(/,$/, '')); if (sb) { subs.push(sb); continue; }
    const k = KEYWORDS.find((x) => x.toLowerCase() === w.toLowerCase()); if (k) { kw = k; continue; }
    return null; // a word we do not understand (Unique, Elite, Ordinary …): leave the sentence for the hand tools
  }
  let kind: 'unit' | 'minion' | 'avatar';
  if (/^units?$/.test(noun)) kind = 'unit';
  else if (/^minions?$/.test(noun)) kind = 'minion';
  else if (/^avatars?$/.test(noun)) kind = 'avatar';
  else if (/^all(y|ies)$/.test(noun)) { kind = 'unit'; side = 'ally'; }
  else if (/^enem(y|ies)$/.test(noun)) { kind = 'unit'; side = 'enemy'; }
  else { const sb = subOf(noun); if (!sb) return null; subs.push(sb); kind = 'minion'; }
  if (mode === 'minion' && kind === 'unit') kind = 'minion';
  const filters = { ...(rar.length ? { rarity: rar } : {}), ...(weaker ? { weaker: true } : {}), ...(subs.length ? { sub: subs } : {}), ...(kw ? { kw } : {}), ...(wounded ? { wounded: true } : {}), ...(other ? { other: true } : {}) };
  const only: Effect['only'] = kind === 'avatar' ? 'avatar' : kind === 'minion' ? (side === 'enemy' ? 'enemyMinion' : side === 'ally' ? 'allyMinion' : 'minion') : side === 'enemy' ? 'enemy' : side === 'ally' ? 'ally' : undefined;
  if (aff) return { who: 'affected', ...(only ? { only } : {}), ...filters };
  if (atTarget) return { who: 'atTarget', range: range ?? 'any', targets: /target/i.test(np), ...(only ? { only } : {}), ...filters };
  const chosen = q === 'target' || q === 'an' || q === 'a' || q === 'another' || q === 'one';
  if (chosen) return { who: 'target', range: range ?? 'any', targets: q === 'target', ...(only ? { only } : {}), ...filters };
  // a group needs each/all, a plural, or a place
  if (!q && !/s$/.test(noun) && !/ies$/.test(noun) && !range && !(subs.length && other)) return null;
  const here = range === 'here', near = range === 'nearby' || range === 'adjacent';
  let who: Who;
  if (kind === 'avatar') { if (near) who = 'nearbyAvatars'; else if (side === 'enemy') who = 'enemyAvatar'; else if (side === 'ally') who = 'ownAvatar'; else who = 'allAvatars'; return { who }; }
  if (here) who = side === 'enemy' ? 'enemiesHere' : side === 'ally' ? 'alliesHere' : 'unitsHere';
  else if (near) who = side === 'enemy' ? 'enemiesNearby' : side === 'ally' ? 'alliesNearby' : 'unitsNearby';
  else if (kind === 'unit' && side && !subs.length) return { who: side === 'enemy' ? 'enemyUnits' : 'allyUnits', ...filters }; // "each ally": Avatar included (rulebook p32 "Ally")
  else who = side === 'enemy' ? 'enemyMinions' : side === 'ally' ? 'allyMinions' : 'allMinions';
  if (!range && kind === 'unit' && !subs.length && side === '') return null; // "each unit" anywhere: Avatars too, not modelled
  return { who, ...(kind === 'minion' || (!range && kind === 'unit') ? { only: 'minion' as const } : {}), ...filters };
}
const minionOnly = (v: Sel | null): Sel | null => {
  if (!v || ['enemyAvatar', 'ownAvatar', 'allAvatars', 'nearbyAvatars'].includes(v.who) || v.only === 'avatar') return null;
  if (v.who === 'target' || v.who === 'atTarget') return { ...v, only: v.only === 'enemy' ? 'enemyMinion' : v.only === 'ally' ? 'allyMinion' : v.only ?? 'minion' };
  return v;
};


// ---- choosing cards from zones (search, look at, reveal, return, collection) ----
const RARITIES = ['Ordinary', 'Exceptional', 'Elite', 'Unique'];
const TYPE_WORDS: Record<string, CardType[]> = { minion: ['Minion'], magic: ['Magic'], artifact: ['Artifact'], aura: ['Aura'], site: ['Site'], spell: ['Minion', 'Magic', 'Artifact', 'Aura'], card: [] };
/** "an Exceptional Mortal", "up to three Beasts", "another Brother Knight", "an artifact that costs ① or less" → how many, and which cards. */
export function cardFilter(text: string, self = ''): { count: number | 'all'; filter: CardFilter } | null {
  let t = text.trim().replace(/[.,]$/, ''); const f: CardFilter = {}; let count: number | 'all' = 1; let m: RegExpMatchArray | null;
  if ((m = t.match(/^(?:all|any number of|every) /i))) { count = 'all'; t = t.slice(m[0].length); }
  else if ((m = t.match(/^up to (\w+) /i))) { count = WORDNUM[m[1].toLowerCase()] ?? +m[1]; t = t.slice(m[0].length); }
  else if ((m = t.match(/^(a|an|one|any|another)\s+/i))) { if (/another/i.test(m[1])) f.same = true; t = t.slice(m[0].length); }
  else if ((m = t.match(/^(two|three|four|five|six|seven|\d+)(?: different)?\s+/i))) { count = WORDNUM[m[1].toLowerCase()] ?? +m[1]; t = t.slice(m[0].length); }
  if ((m = t.match(/ that died this turn$/i))) { f.diedThisTurn = true; t = t.slice(0, m.index); }
  if ((m = t.match(new RegExp(`(?: that costs?| with mana cost) ${MANA} or less$`, 'i')))) { f.maxCost = manaOf(m[1]); t = t.slice(0, m.index); }
  if ((m = t.match(new RegExp(`(?: with (\\w+) and mana cost ${MANA} or less)$`, 'i')))) { f.kw = KEYWORDS.find((k) => k.toLowerCase() === m![1].toLowerCase()); f.maxCost = manaOf(m[2]); t = t.slice(0, m.index); if (!f.kw) return null; }
  if (/^dead minions?$/i.test(t)) { f.minion = true; return { count, filter: f }; }
  const words = t.split(' '); const last = words[words.length - 1].toLowerCase().replace(/s$/, '').replace(/ie$/, 'y');
  if (f.same && (words.join(' ').toLowerCase() === self.toLowerCase() || /^this$/i.test(t))) return { count, filter: { ...f, same: true } };
  // a card's name that ends in a subtype ("Penitent Knight") is a name, not "Penitent" + Knight
  const nameLike = words.length > 1 && words.every((w) => /^[A-Z]/.test(w) || /^(of|the|and)$/.test(w)) && words.slice(0, -1).some((w) => /^[A-Z]/.test(w) && !subOf(w) && !RARITIES.some((x) => x.toLowerCase() === w.toLowerCase()) && !KEYWORDS.some((k) => k.toLowerCase() === w.toLowerCase()));
  if (!nameLike && (TYPE_WORDS[last] || subOf(words[words.length - 1]))) {
    for (const w of words.slice(0, -1)) {
      const r = RARITIES.find((x) => x.toLowerCase() === w.toLowerCase()); if (r) { (f.rarity ??= []).push(r); continue; }
      const sb = subOf(w); if (sb) { (f.sub ??= []).push(sb); continue; }
      const kw = KEYWORDS.find((k) => k.toLowerCase() === w.toLowerCase()); if (kw) { f.kw = kw; continue; }
      if (/^(different|other)$/i.test(w)) continue;
      return null;
    }
    if (TYPE_WORDS[last]) { if (TYPE_WORDS[last].length) f.type = TYPE_WORDS[last]; if (last === 'spell') f.notType = ['Site']; }
    else { (f.sub ??= []).push(subOf(words[words.length - 1])!); f.minion = true; }
    return { count, filter: f };
  }
  // otherwise it names a card ("two Hellhounds", "a Ghoul", "Horrible Hybrids")
  if (!/^[A-Z][\w'’-]*(?: (?:of|the|and|[A-Z][\w'’-]*))*$/.test(t)) return null;
  f.same = false; f.name = t.replace(/’/g, "'"); return { count, filter: f };
}
const ZONE_WORDS: Record<string, Zone> = { hand: 'hand', cemetery: 'cemetery', spellbook: 'spellbook', atlas: 'atlas' };
const zonesOf = (t: string): Zone[] | null => { const z = t.toLowerCase().split(/, or |, and |, | or | and /).map((w) => ZONE_WORDS[w.trim()]); return z.every(Boolean) ? (z as Zone[]) : null; };
const pickFx = (pick: ZonePick, optional: boolean, extra: Partial<Effect> = {}): Omit<Effect, 'on'> => ({ op: 'pick', who: 'controller', pick, ...(optional ? { optional: true } : {}), ...extra });
/**
 * Read one search / look-at / return / collection sentence (and the sentences after it that finish it:
 * "Shuffle if needed.", "Put the rest at the bottom …"). Returns the effect and how many sentences it used.
 */
function readPick(ss: string[], k: number, self: string): { fx: Omit<Effect, 'on'>; used: number } | null {
  const t = ss[k]; let m: RegExpMatchArray | null; let used = 1;
  const next = (re: RegExp) => { const n = ss[k + used]; if (n && re.test(n)) { used++; return n.match(re); } return null; };
  const shuffleNext = () => !!next(/^(?:Shuffle(?: if needed| your spellbook| afterward)?|Then shuffle)\.$/i);
  // Search your <zones> for <cards>, (reveal it,) and put it into your hand / summon it here|nearby.
  if ((m = t.match(/^(you may )?search your ([a-z, ]+?) for (.+?)(?:, reveal (?:it|them),)?,? (?:and )?(put (?:it|them) (?:in|into) your hand|summon (?:it|them) (here|nearby|there))(?:, then shuffle(?: afterward)?)?\.$/i))) {
    const zones = zonesOf(m[2]); const cf = cardFilter(m[3], self); if (!zones || !cf) return null;
    const summon = /^summon/i.test(m[4]);
    const sh = /then shuffle/i.test(t) || shuffleNext();
    return { fx: pickFx({ zones, take: cf.count, filter: cf.filter, to: summon ? 'summon' : 'hand', where: summon ? (m[5]?.toLowerCase() === 'nearby' ? 'choose' : 'here') : undefined, shuffle: sh || zones.includes('spellbook'), reveal: !summon }, !!m[1], summon && m[5]?.toLowerCase() === 'nearby' ? { who: 'atTarget', range: 'nearby' } : {}), used };
  }
  // Search your top N spells (for a minion to discard). + You may summon/reveal and draw … from among them. + Put the rest at the bottom.
  if ((m = t.match(/^search your top (\w+) (spells|sites)(?: for (.+?) to discard)?\.$/i))) {
    const n = WORDNUM[m[1].toLowerCase()] ?? +m[1]; const zone: Zone = /site/i.test(m[2]) ? 'atlas' : 'spellbook';
    let pick: ZonePick | null = null; let optional = false;
    if (m[3]) { const cf = cardFilter(m[3], self); if (!cf) return null; pick = { zones: [zone], top: n, take: cf.count, filter: cf.filter, to: 'discard' }; }
    else {
      const f = next(/^(You may )?(summon|reveal and draw|draw|put) (.+?) from among them(?: into your hand)?(?: to each other adjacent site)?(?:, then shuffle)?\.$/i);
      if (!f) return null;
      const each = / to each other adjacent site/i.test(f[0]);
      const cf = cardFilter(f[3], self) ?? (each && (m = f[3].match(/^an? (ordinary|exceptional|elite|unique) ([a-z]+)$/i)) ? { count: 1 as const, filter: { rarity: [m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()], nameHas: m[2], minion: true } } : null); if (!cf) return null; optional = !!f[1];
      pick = { zones: [zone], top: n, take: each ? 8 : cf.count, filter: cf.filter, to: /summon/i.test(f[2]) ? 'summon' : 'hand', where: each ? 'adjacentEach' : 'here', reveal: true, rest: /then shuffle/i.test(f[0]) ? 'shuffle' : 'stay' };
    }
    if (next(/^(?:Put the rest (?:at|on) the bottom(?: of your (?:spellbook|atlas))?(?: in (?:a random|any) order)?|Bottom the rest)\.$/i)) pick.rest = 'bottom';
    else if (next(/^(?:Then )?shuffle\.$/i)) pick.rest = 'shuffle';
    return { fx: pickFx(pick, optional), used };
  }
  // Look at your next / top / bottom N spells. + Put one in your hand and the rest on the bottom … / Put three on the bottom … / Put one on top … / Put them back in any order.
  if ((m = t.match(/^look at your (next|top|topmost|bottom) (\w+) (spells|sites)\.$/i))) {
    const n = WORDNUM[m[2].toLowerCase()] ?? +m[2]; const zone: Zone = /site/i.test(m[3]) ? 'atlas' : 'spellbook'; const bottom = /bottom/i.test(m[1]);
    let f: RegExpMatchArray | null;
    if ((f = next(/^Put (\w+) (?:in|into) your hand and the rest (?:on|at) the bottom(?: of your (?:spellbook|atlas))?(?: in any order)?\.$/i)))
      return { fx: pickFx({ zones: [zone], top: n, fromBottom: bottom, take: WORDNUM[f[1].toLowerCase()] ?? 1, to: 'hand', rest: 'bottom' }, false), used };
    if ((f = next(/^Put (\w+) on the bottom(?: of your (?:spellbook|atlas))?\.$/i)))
      return { fx: pickFx({ zones: [zone], top: n, fromBottom: bottom, take: WORDNUM[f[1].toLowerCase()] ?? 1, to: 'bottom', rest: 'stay' }, false), used };
    if ((f = next(/^Put (\w+) on top(?: of your (?:spellbook|atlas))?\.$/i)))
      return { fx: pickFx({ zones: [zone], top: n, fromBottom: bottom, take: WORDNUM[f[1].toLowerCase()] ?? 1, to: 'top', rest: 'stay' }, false), used };
    if (next(/^Put them back in any order\.$/i)) return { fx: pickFx({ zones: [zone], top: n, take: 0, to: 'none', rest: 'stay' }, false), used };
    return null;
  }
  // (Bearer may) cast an Exceptional spell from your collection / an Ordinary magic from a cemetery, banishing it afterward / a dead minion.
  if ((m = t.match(/^(?:(bearer|this|you) )?(?:may )?cast (an? .+?) from (your collection|a cemetery|your cemetery|any cemetery)(?<here> here)?( that targets an enemy spellcaster, or their location or site)?(, banishing it afterward)?(?<dis>, disabled until your next turn)?\.$/i)) || (m = t.match(/^()cast (a dead minion)()()()\.$/i))) {
    const cf = cardFilter(m[2].replace(/@ /, ''), self); // Ancient Thaw's API text has a stray "@" before "Beast" (a lost symbol; read as any Beast)
    if (cf) { const undead = next(/^It becomes Undead instead and is banished if it dies\.$/i);
    const zone: Zone = /collection/i.test(m[3]) ? 'collection' : /your cemetery/i.test(m[3]) ? 'cemetery' : 'anyCemetery';
      return { fx: pickFx({ zones: [zone], take: 1, filter: m[3] ? cf.filter : { minion: true }, to: 'offer', offer: { by: /^this$/i.test(m[1] ?? '') ? 'self' : 'bearer', ...(m[5] ? { banish: true } : {}), ...(undead ? { undead: true, banish: true } : {}), ...(m.groups?.here ? { here: true } : {}), ...(m.groups?.dis ? { disabled: true } : {}) } }, false), used }; } // Ancient Thaw: "… from your collection here, disabled until your next turn"
  }
  // (You may) return a minion (that died this turn) from your cemetery to your hand.
  if ((m = t.match(/^(you may )?return (.+?) from your cemetery to your hand\.$/i))) {
    const cf = cardFilter(m[2], self); if (!cf) return null;
    return { fx: pickFx({ zones: ['cemetery'], take: cf.count, filter: cf.filter, to: 'hand' }, !!m[1]), used };
  }
  // (You may) summon <cards> from <your|a|any> cemetery <here|to its location|to a nearby location>.
  if ((m = t.match(/^(you may |each player may )?summon (.+?) from (your|a|any|their) cemetery (here|there|to (?:its|this|her|his|her) location|to (?:this|that) site|to a nearby location)\.$/i)) || (m = t.match(/^(you may )?summon (a dead minion) ()(here|there)\.$/i))) {
    const cf = cardFilter(m[2], self); if (!cf) return null;
    const near = /nearby/i.test(m[4]);
    return { fx: pickFx({ zones: [m[3] && /your|their/i.test(m[3]) ? 'cemetery' : 'anyCemetery'], take: cf.count, filter: { ...cf.filter, ...(cf.filter.type ? {} : { minion: true }) }, to: 'summon', where: near ? 'choose' : 'here' }, !!m[1], near ? { who: 'atTarget', range: 'nearby' } : {}), used };
  }
  // (You may) cast / summon <named card> from your collection <to this site | here | to your Avatar's location>.
  if ((m = t.match(/^(you may )?(cast|summon) (.+?)( submerged)? (?:here )?from your collection(?: (to this site|here|there|to this location|to (?:this|its) location|to your avatar's location))?\.$/i)) && (m[5] || /submerged here|here from/i.test(t))) {
    const cf = cardFilter(m[3].replace(/ submerged$/i, ''), self); if (!cf) return null;
    return { fx: pickFx({ zones: ['collection'], take: cf.count, filter: cf.filter, to: m[2].toLowerCase() === 'cast' ? 'cast' : 'summon', where: /avatar/i.test(m[5] ?? '') ? 'avatar' : 'here', ...(m[4] ? { under: true } : {}) }, !!m[1]), used };
  }
  // Reveal your next N spells, then summon all X from among them to this site. + Put the rest on the bottom …
  if ((m = t.match(/^reveal your (?:next|top) (\w+) spells, then summon all (.+?) from among them (?:to this site|here)\.$/i))) {
    const cf = cardFilter(m[2].replace(/^/, 'all '), self); if (!cf) return null;
    const pick: ZonePick = { zones: ['spellbook'], top: WORDNUM[m[1].toLowerCase()] ?? +m[1], take: 'all', filter: cf.filter, to: 'summon', where: 'here', reveal: true, rest: 'stay' };
    if (next(/^Put the rest (?:at|on) the bottom(?: of your spellbook)?(?: in (?:a random|any) order)?\.$/i)) pick.rest = 'bottom';
    return { fx: pickFx(pick, false), used };
  }
  // Reveal your topmost spell. + If it's a minion, you may summon it here.
  if (/^reveal your top(?:most)? spell\.$/i.test(t)) {
    const f = next(/^If it'?s an? (minion|magic|artifact|aura), you may summon it here\.$/i);
    if (!f) return null;
    return { fx: pickFx({ zones: ['spellbook'], top: 1, take: 1, filter: { type: [cap(f[1].toLowerCase()) as CardType] }, to: 'summon', where: 'here', reveal: true, rest: 'stay' }, true), used };
  }
  // Target opponent reveals their hand. + You may banish a card from it. / Look at each opponent's hand.
  if ((m = t.match(/^(?:target opponent reveals their hand|look at (?:each|your) opponent'?s'? hand)( and banishes a card)?\.$/i))) {
    const f = next(/^You may banish a card from it\.$/i);
    return { fx: pickFx({ zones: ['oppHand'], take: f || m[1] ? 1 : 0, to: f || m[1] ? 'banish' : 'none' }, !!f), used };
  }
  return null;
}

interface Rule { id: string; label: string; re: RegExp; build: (m: RegExpMatchArray, on: Trigger, type: CardType) => Omit<Effect, 'on'>[] | null }
const KW = `(?:${GRANTABLE.join('|')})`;
const UNTIL = '( this turn| until the end of (?:the|this) turn| until your next turn)?';
const until = (w: string | undefined, on: Trigger): Effect['until'] => (on === 'static' ? 'permanent' : !w ? 'permanent' : /next/.test(w) ? 'next' : 'turn');
const num = (x?: string) => (x ? parseInt(x.replace('−', '-'), 10) : 0);
const kwList = (t: string) => t.split(/, and |, | and /).map((k) => GRANTABLE.find((g) => g.toLowerCase() === k.trim().toLowerCase())).filter((k): k is string => !!k);

export const RULES: Rule[] = [
  // On an Avatar's "Tap →" line this is the Avatar's own site ability, which the engine handles itself. Anywhere else
  // ("Genesis → Play or draw a site", Reed Cord Measurer) it is a choice: play a site from hand, or draw a site.
  { id: 'avatar-site', label: 'Play or draw a site', re: /^play or draw a site\.?$/i,
    build: (_m, on) => { if (on === 'tap') return []; if (on === 'static') return null; const g = --altGroup; return [{ op: 'playSiteHand', who: 'atTarget', alt: { at: g, opt: 0 } }, { op: 'draw', who: 'controller', n: 1, deck: 'atlas', alt: { at: g, opt: 1 } }]; } },
  // damage
  { id: 'damage', label: 'Deal N damage to …', re: new RegExp(`^deal ${NUM} damage to (.+?)\\.$`, 'i'),
    build: (m) => { if (/^this site$/i.test(m[2])) return [{ op: 'damage', ...amount(m[1]), who: 'siteHere' }]; const v = nounPhrase(m[2]); return v ? [{ op: 'damage', ...amount(m[1]), ...v }] : null; } },
  { id: 'takes-damage', label: '… takes N damage', re: new RegExp(`^(.+?) takes? ${NUM} damage\\.$`, 'i'),
    build: (m) => { const v = nounPhrase(m[1]); return v ? [{ op: 'damage', ...amount(m[2]), ...v }] : null; } },
  { id: 'strike', label: 'Strike …', re: /^(?:this |it )?strikes? (.+?)\.$/i,
    build: (m, on, type) => { if (type === 'Site' || type === 'Aura') return null; const v = nounPhrase(m[1]); return v && v.who !== 'self' ? [{ op: 'strike', ...v }] : null; } },
  { id: 'shoot', label: 'Shoot a projectile that deals N damage', re: new RegExp(`^shoot (?:a|one) (?:${NUM}-damage )?projectile(?: that deals ${NUM} damage)?\\.$`, 'i'),
    build: (m) => { const n = m[1] ?? m[2]; return n ? [{ op: 'shoot', ...amount(n), who: 'controller' }] : null; } },
  // removal
  { id: 'destroy', label: 'Destroy / kill …', re: /^(?:destroy|kill|slay) (.+?)\.$/i, build: (m) => { const v = minionOnly(nounPhrase(m[1], 'minion')); return v ? [{ op: 'destroy', ...v }] : null; } },
  { id: 'banish', label: 'Banish …', re: /^banish (.+?)\.$/i, build: (m) => { const v = minionOnly(nounPhrase(m[1], 'minion')); return v ? [{ op: 'banish', ...v }] : null; } },
  { id: 'bounce', label: "Return … to its owner's hand", re: /^return (.+?) to (?:its|their) owner'?s'? hands?\.$/i, build: (m) => { const v = minionOnly(nounPhrase(m[1], 'minion')); return v ? [{ op: 'bounce', ...v }] : null; } },
  { id: 'tap', label: 'Tap / untap …', re: /^(tap|untap) (.+?)\.$/i, build: (m) => { const v = nounPhrase(m[2]); return v ? [{ op: m[1].toLowerCase() as 'tap' | 'untap', ...v }] : null; } },
  // life
  { id: 'gain-life', label: 'You heal / gain N life', re: new RegExp(`^(?:you |your avatar )?(?:gains?|heals?) ${NUM}(?: life)?\\.$`, 'i'), build: (m) => [{ op: 'heal', ...amount(m[1]), who: 'controller' }] },
  { id: 'heal-unit', label: 'Heal …', re: new RegExp(`^(?:fully )?heal (.+?)(?: by ${NUM})?\\.$`, 'i'), build: (m) => { const v = nounPhrase(m[1]); return v && m[2] ? [{ op: 'heal', ...amount(m[2]), ...v }] : null; } },
  { id: 'avatars-heal', label: 'Each nearby Avatar heals N', re: new RegExp(`^each (nearby )?avatar (?:heals|gains) ${NUM}(?: life)?\\.$`, 'i'), build: (m) => [{ op: 'heal', ...amount(m[2]), who: m[1] ? 'nearbyAvatars' : 'allAvatars' }] },
  { id: 'lose-life', label: 'You lose N life', re: new RegExp(`^(?:you )?lose ${NUM} life\\.$`, 'i'), build: (m) => [{ op: 'loseLife', ...amount(m[1]), who: 'controller' }] },
  { id: 'opponent-loses', label: 'Opponent loses N life', re: new RegExp(`^(?:your |each )?(opponents?|enemy|other players?|players?)s? loses? ${NUM} life\\.$`, 'i'),
    build: (m) => [{ op: 'loseLife', ...amount(m[2]), who: /^players?$/i.test(m[1]) ? 'allAvatars' : 'opponent' }] },
  // cards
  { id: 'draw', label: 'Draw N spells / sites / cards', re: new RegExp(`^(?:you (?:may )?)?draw ${NUM} (spell|site|card)s?\\.$`, 'i'),
    build: (m) => [{ op: 'draw', ...amount(m[1]), who: 'controller', ...(m[2].toLowerCase() === 'card' ? {} : { deck: m[2].toLowerCase() === 'site' ? 'atlas' as const : 'spellbook' as const }) }] },
  { id: 'opponent-draws', label: 'Your opponent draws', re: new RegExp(`^(?:your |each )?opponent draws ${NUM} (spell|site)s?\\.$`, 'i'),
    build: (m) => [{ op: 'draw', ...amount(m[1]), who: 'opponent', deck: m[2].toLowerCase() === 'site' ? 'atlas' : 'spellbook' }] },
  { id: 'discard-random', label: 'Discard at random', re: new RegExp(`^(?:(your |each )?(opponent) |you )?discards? ${NUM} (?:random )?(?:card|spell)s?(?: at random)?\\.$`, 'i'),
    build: (m) => (/random/i.test(m[0]) ? [{ op: 'discard', ...amount(m[3]), who: m[2] ? 'opponent' : 'controller', random: 1 }] : null) },
  { id: 'discard-choose', label: 'Discard a spell / site / card (you choose)', re: /^discard (?:a|one) (spell|site|card)\.$/i,
    build: (m) => [{ op: 'discard', n: 1, who: 'controller', ...(m[1].toLowerCase() === 'card' ? {} : { deck: m[1].toLowerCase() === 'site' ? 'atlas' as const : 'spellbook' as const }) }] },
  // mana and threshold
  { id: 'mana', label: 'Gain mana this turn', re: new RegExp(`^(?:you )?gain ${MANA}(?: this turn)?\\.$`, 'i'), build: (m) => [{ op: 'mana', n: manaOf(m[1]), who: 'controller' }] },
  { id: 'mana-only-copy', label: 'If this is the only …, gain mana', re: new RegExp(`^if this is the only .+ you control, gain ${MANA} this turn\\.$`, 'i'),
    build: (m, on) => (on === 'genesis' ? [{ op: 'mana', n: manaOf(m[1]), who: 'controller', cond: 'onlyCopy' }] : null) },
  { id: 'provides-mana-first', label: 'Provides an additional ① and (E)(F)…', re: new RegExp(`^(?:this site |this )?provides? (?:an additional )?${MANA} and ((?:\\([AEFW]\\))+)\\.$`, 'i'),
    build: (m, on) => (on === 'static' ? [{ op: 'provide', who: 'controller', n: manaOf(m[1]), el: elementsOf(m[2]) }] : null) },
  { id: 'provides', label: 'Provides mana / threshold', re: /^(?:this site |this )?provides? ((?:\([AEFW]\))*)(?:\s*(?:and|,)?\s*(?:an additional )?([①-⑳]|\(\d+\)))?( to its controller)?( this turn)?\.?$/i,
    build: (m, on) => {
      const el = elementsOf(m[1] ?? ''); const n = m[2] ? manaOf(m[2]) : 0;
      if (!Object.keys(el).length && !n) return null;
      if (on === 'static' && m[4]) return null;
      if (on !== 'static' && !m[4]) return null;
      return [{ op: 'provide', who: 'controller', ...(Object.keys(el).length ? { el } : {}), ...(n ? { n } : {}) }];
    } },
  // power and keywords
  { id: 'power', label: '… gets / has +N power', re: new RegExp(`^(?:give )?(.+?) (?:gets?|gains?|has|have|\\+)? ?([+\\-−]\\d+) power(?: and ([+\\-−]\\d+) defen[cs]e)?${UNTIL}\\.$`, 'i'),
    build: (m, on) => {
      const v = nounPhrase(m[1]); if (!v || (on === 'static' && ((v.who === 'target' && !v.ref) || v.who === 'atTarget'))) return null;
      if (on === 'static' && m[4]) return null;
      return [{ op: 'buff', ...v, atk: num(m[2]), def: m[3] ? num(m[3]) : num(m[2]), until: until(m[4], on) }];
    } },
  // rulebook p12 "Bodies of Water & Land"
  { id: 'allies-in-body', label: 'Other allies occupying this body of water have +N power', re: /^(other )?allies (?:occupying|in) this(?:'s)? (body of water|span of land) have \+(\d+) power\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'buff', who: 'alliesInBody', ...(m[1] ? { other: true } : {}), atk: +m[3], def: +m[3], until: 'permanent' }] : null) },
  { id: 'heal-body', label: 'Each ally heals the number of sites in its body of water', re: /^each ally heals an amount equal to the number of sites in its body of water\.$/i,
    build: (_m, on) => (on !== 'static' ? [{ op: 'heal', who: 'allyUnits', amount: 'victimBody' }] : null) },
  { id: 'power-per', label: '… has +N power for each …', re: /^(.+?) (?:has|have) \+(\d+) power for each (.+?)\.$/i,
    build: (m, on) => {
      if (on !== 'static') return null;
      const v = nounPhrase(m[1]); if (!v || (v.who !== 'self' && v.who !== 'ownAvatar' && v.who !== 'bearer')) return null;
      const w = m[3].toLowerCase(); let per: Effect['per'] | null = null; let mm: RegExpMatchArray | null;
      if (/^other this nearby$/.test(w)) per = { kind: 'sameNearby' };
      else if (/^adjacent site$/.test(w)) per = { kind: 'adjacentSites' };
      else if ((mm = w.match(/^nearby (?:(air|earth|fire|water) )?site$/))) per = { kind: 'nearbySites', ...(mm[1] ? { el: mm[1] as Element } : {}) };
      else if (/^ward in the realm$/.test(w)) per = { kind: 'wards' };
      else if ((mm = w.match(/^of your dead (\w+)$/))) { const sb = subOf(mm[1]); per = sb ? { kind: 'deadSub', sub: sb } : /^minions$/.test(mm[1]) ? { kind: 'deadSub' } : null; }
      else if (/^this in your cemetery$/.test(w)) per = { kind: 'sameInCemetery' };
      else if (/^void in (?:their|its|this's) row$/.test(w)) per = { kind: 'voidsInRow' };
      else if ((mm = w.match(/^site in (?:her|his|their|its|this's) (body of water|span of land)$/))) per = { kind: 'bodySites', body: mm[1] === 'body of water' ? 'water' : 'land' }; // rulebook p12
      return per ? [{ op: 'buff', ...v, atk: +m[2], def: +m[2], until: 'permanent', per }] : null;
    } },
  { id: 'has-list', label: '… has +N power, a keyword, and …', re: /^(.+?) (?:has|have|gains?|gets?) ((?:[^,]+, )*[^,]+?,? and [^,]+?)( this turn| until your next turn)?\.$/i,
    build: (m, on) => {
      const v = nounPhrase(m[1]); if (!v || (on === 'static' && ((v.who === 'target' && !v.ref) || v.who === 'atTarget'))) return null;
      const items = m[2].split(/, and |, | and /).map((x) => x.trim()); if (items.length < 2) return null;
      const out: Omit<Effect, 'on'>[] = [];
      for (const it of items) {
        let mm: RegExpMatchArray | null;
        if ((mm = it.match(/^([+\-−]\d+) power$/i))) out.push({ op: 'buff', ...v, atk: num(mm[1]), def: num(mm[1]), until: until(m[3], on) });
        else if ((mm = it.match(/^(ranged|movement) \+?(\d+)$/i))) out.push({ op: 'grant', ...v, keyword: cap(mm[1].toLowerCase()), n: +mm[2], until: until(m[3], on) });
        else { const k = GRANTABLE.concat(['Ranged']).find((g) => g.toLowerCase() === it.toLowerCase()); if (!k) return null; out.push({ op: 'grant', ...v, keyword: k, until: until(m[3], on) }); }
      }
      return out;
    } },
  // "Your Evil, Spellcaster, and Spirit allies gain Airborne and +1 power this turn." — an ally that is any one of the listed kinds
  { id: 'your-kinds-gain', label: 'Your <kind>, <kind>, and <kind> allies gain …', re: /^your ((?:\w+, )+(?:and |or )?\w+|\w+ (?:and|or) \w+) (allies|minions) (?:gain|get|have) (.+?)( this turn| until your next turn)?\.$/i,
    build: (m, on) => {
      const sub: string[] = [], orKw: string[] = [];
      for (const w of m[1].split(/, (?:and |or )?| (?:and|or) /)) { const sb = subOf(w); const k = KEYWORDS.find((x) => x.toLowerCase() === w.toLowerCase()); if (sb) sub.push(sb); else if (k) orKw.push(k); else return null; }
      const v = { who: (m[2].toLowerCase() === 'allies' ? 'allyUnits' : 'allyMinions') as Who, ...(sub.length ? { sub } : {}), ...(orKw.length ? { orKw } : {}) };
      const out: Omit<Effect, 'on'>[] = [];
      for (const it of m[3].split(/, and |, | and /).map((x) => x.trim())) {
        const mm = it.match(/^([+\-−]\d+) power$/i);
        if (mm) out.push({ op: 'buff', ...v, atk: num(mm[1]), def: num(mm[1]), until: until(m[4], on) });
        else { const k = GRANTABLE.find((g) => g.toLowerCase() === it.toLowerCase()); if (!k) return null; out.push({ op: 'grant', ...v, keyword: k, until: until(m[4], on) }); }
      }
      return out;
    } },
  // Order of the Pale Worm
  { id: 'nearby-lose-ward', label: 'Nearby sites and units lose Ward', re: /^nearby sites and units lose ward\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'unitsNearby', keyword: 'Loses Ward', until: 'permanent', sitesToo: true }] : null) },
  // Aria Wraith
  { id: 'destroy-artifacts-disabled', label: 'Destroy all artifacts and disabled minions nearby', re: /^destroy all artifacts and disabled minions nearby\.$/i,
    build: () => [{ op: 'destroy', who: 'unitsNearby', only: 'minion', disabledOnly: true }, { op: 'destroyPerms', who: 'unitsNearby', artifactsOnly: true }] },
  // Man-made Ice Age
  { id: 'affected-disabled', label: 'Minions and artifacts atop affected sites are disabled', re: /^minions( and artifacts)? atop affected sites are disabled\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'affected', only: 'minion', keyword: 'Disabled', until: 'permanent', ...(m[1] ? { artifactsToo: true } : {}) }] : null) },
  // Blizzard
  { id: 'affected-safe', label: "Affected sites and units atop them can't be attacked or intercepted", re: /^affected sites and units atop them can'?t be attacked or intercepted\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'affected', keyword: "Can't be attacked", until: 'permanent' }, { op: 'grant', who: 'affected', keyword: "Can't be intercepted", until: 'permanent' }, { op: 'grant', who: 'affectedSites', keyword: "Can't be attacked", until: 'permanent' }] : null) },
  { id: 'dispel-this', label: 'Dispel this', re: /^dispel this\.$/i, build: (m, on, type) => (type === 'Aura' && on !== 'static' ? [{ op: 'dispel', who: 'self' }] : null) },
  // Draconian Bonekite
  { id: 'token-per-death', label: 'Summon a <token> there for each unit that died', re: /^summon an? (skeleton|foot soldier|frog) token there for each (?:unit|minion) that died\.$/i,
    build: (m) => [{ op: 'summon', who: 'atTarget', refCell: true, token: m[1].replace(/\b\w/g, (c) => c.toUpperCase()), amount: 'died' }] },
  { id: 'gains-quoted', label: '… gains "<keywords>"', re: /^(.+?) (?:gains?|has|have) [“"](.+?)\.?[”"]\.?$/i,
    build: (m, on) => {
      const v = nounPhrase(m[1]); if (!v || on === 'static') return null;
      const out: Omit<Effect, 'on'>[] = [];
      for (const it of m[2].split(/, and |, | and /).map((x) => x.trim())) {
        const k = GRANTABLE.find((g) => g.toLowerCase() === it.toLowerCase()) ?? (/^can'?t be disabled$/i.test(it) ? "Can't be disabled" : undefined);
        if (!k) return null; out.push({ op: 'grant', ...(out.length && v.who === 'target' ? { ...v, ref: true } : v), keyword: k, until: 'permanent' });
      }
      return out;
    } },
  // Shatter, Detonate, Displace: an artifact or aura can be the thing chosen
  { id: 'destroy-artifact-or-disabled', label: 'Destroy a nearby target artifact or disabled minion', re: /^destroy (?:a |an )?(nearby |adjacent )?target artifact or disabled minion\.$/i,
    build: (m) => [{ op: 'destroy', who: 'object', kinds: ['artifact', 'minion'], disabledOnly: true, range: (m[1]?.trim().toLowerCase() || 'any') as Effect['range'], targets: true }] },
  { id: 'destroy-own-thing', label: 'Destroy a minion or artifact you own or control', re: /^destroy a minion or artifact you (?:own or )?control\.$/i,
    build: () => [{ op: 'destroy', who: 'object', kinds: ['minion', 'artifact'], mine: true, range: 'any', targets: false }] },
  { id: 'it-explodes', label: 'It explodes, dealing N damage to each unit at its location', re: /^it explodes, dealing (\d+) damage to each (unit|minion) at its location\.$/i,
    build: (m) => [{ op: 'damage', who: 'atObject', n: +m[1], ...(m[2].toLowerCase() === 'minion' ? { only: 'minion' as const } : {}) }] },
  { id: 'displace', label: 'Teleport target minion, artifact, or aura one diagonal step', re: /^teleport target minion, artifact,? or aura one diagonal step\.$/i,
    build: () => [{ op: 'displace', who: 'object', kinds: ['minion', 'artifact', 'aura'], range: 'any', targets: true }] },
  // Polar Shift (Codex "As If Connected"; rulebook p28 "When Sites Move")
  { id: 'shift-realm', label: 'Shift the realm north or south, moving all sites one step', re: /^shift the realm north or south, moving all sites one step as if the top and bottom edges were connected\.$/i,
    build: () => [{ op: 'shiftRealm', who: 'controller' }] },
  // ---- sites that provide nothing for a while
  { id: 'barren-back-row', label: 'Only provides mana and threshold while in your back row', re: /^only provides mana and threshold while in your back row\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'provide', who: 'controller', n: 0, barren: 'all', when: { k: 'backRow', not: true } }] : null) },
  { id: 'barren-occupied', label: 'Provides no mana or threshold unless completely empty', re: /^provides no mana or threshold unless completely empty\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'provide', who: 'controller', n: 0, barren: 'all', when: { k: 'occupied' } }] : null) },
  { id: 'barren-no-void', label: 'Provides no mana or threshold if not adjacent to the void', re: /^provides no mana or threshold if not adjacent to the void\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'provide', who: 'controller', n: 0, barren: 'all', when: { k: 'nextToVoid', not: true } }] : null) },
  { id: 'barren-threshold', label: "This site doesn't provide threshold", re: /^this site doesn'?t provide threshold\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'provide', who: 'controller', n: 0, barren: 'threshold' }] : null) },
  { id: 'barren-mana', label: 'Provides no mana', re: /^provides no mana\.$/i, build: (_m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'provide', who: 'controller', n: 0, barren: 'mana' }] : null) },
  // ---- sites that change what spells cost
  { id: 'site-cost-less', label: '<Rarity> minions cost (N) less to cast to this site / nearby sites', re: new RegExp(`^(ordinary|exceptional|elite|unique) minions cost ${MANA} less to cast to (this site|nearby sites)\\.$`, 'i'),
    build: (m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'castRule', who: 'controller', castCost: { n: manaOf(m[2]), rarity: [cap(m[1].toLowerCase())], minion: true, reach: /nearby/i.test(m[3]) ? 'nearby' : 'here' } }] : null) },
  { id: 'site-cost-more', label: 'Ordinary minions cost an additional (N) to summon', re: new RegExp(`^(ordinary|exceptional|elite|unique) minions cost an additional ${MANA} to (?:summon|cast)\\.$`, 'i'),
    build: (m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'castRule', who: 'controller', castCost: { n: -manaOf(m[2]), rarity: [cap(m[1].toLowerCase())], minion: true, reach: 'all' } }] : null) },
  { id: 'site-cost-more-2', label: 'Elite spells cost an additional (N) to cast, and Uniques (M)', re: new RegExp(`^elite spells cost an additional ${MANA} to cast, and uniques ${MANA}\\.$`, 'i'),
    build: (m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'castRule', who: 'controller', castCost: { n: -manaOf(m[1]), rarity: ['Elite'], reach: 'all' } }, { op: 'castRule', who: 'controller', castCost: { n: -manaOf(m[2]), rarity: ['Unique'], reach: 'all' } }] : null) },
  // ---- strikes that heal
  { id: 'strike-heals', label: "This's strike damage against units heals you", re: /^this'?s? strike damage against units heals you\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Strike damage heals you', until: 'permanent' }] : null) },
  // ---- always-on marks the engine looks for by name (one sentence each)
  { id: 'mark', label: 'An always-on mark', re: /^.+$/i, build: (m, on) => { if (on !== 'static') return null; const t = m[0];
      for (const [re, kw] of MARKS) { const w = t.match(re); if (w) return [{ op: 'grant', who: 'self', keyword: kw, until: 'permanent', ...(w[1] && /^\d+$/.test(w[1]) ? { n: +w[1] } : {}) }]; }
      return null; } },
  { id: 'each-player', label: 'Players draw / discard a spell for each Faerie in the realm', re: /^players (draw|discard) a spell for each (\w+) in the realm\.$/i, build: (m, on) => { const sb = subOf(m[2]); return sb && on !== 'static' ? [{ op: 'eachPlayer', who: 'controller', sub: [sb], keyword: m[1].toLowerCase() }] : null; } },
  { id: 'cap-life', label: "Set players' maximum life to their current life", re: /^set players'? maximum life to their current life\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'capLife', who: 'controller' }] : null) },
  { id: 'end-now', label: 'Proceed to the end phase', re: /^proceed to the end phase\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'endNow', who: 'controller' }] : null) },
  { id: 'damage-to-untap', label: 'Deal N damage to … to untap it', re: /^deal (\d+) damage to (.+?) to untap it\.$/i, build: (m, on) => { const v = nounPhrase(m[2]); return v && on !== 'static' ? [{ op: 'damage', ...v, n: +m[1] }, { op: 'untap', who: 'target', ref: true }] : null; } },
  { id: 'sac-to-draw', label: 'Sacrifice another minion here to draw a spell', re: /^sacrifice another minion here to draw a (spell|site|card)\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'destroy', who: 'target', only: 'allyMinion', range: 'here', other: true, targets: false, forced: true } as Omit<Effect, 'on'>, { op: 'draw', who: 'controller', n: 1, ...(m[1] === 'card' ? {} : { deck: m[1] === 'site' ? 'atlas' as const : 'spellbook' as const }), ifPrev: true }] : null) },
  { id: 'sac-a-minion', label: 'Sacrifice a minion', re: /^sacrifice a minion\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'destroy', who: 'target', only: 'allyMinion', range: 'any', targets: false, forced: true } as Omit<Effect, 'on'>] : null) },
  { id: 'this-deals-you', label: 'This deals N damage to you', re: /^this deals (\d+) damage to you\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'damage', who: 'ownAvatar', n: +m[1] }] : null) },
  { id: 'ward-avatar', label: 'Ward a nearby Avatar', re: /^ward (a nearby avatar)\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'grant', who: 'target', only: 'avatar', range: 'nearby', targets: false, keyword: 'Ward', until: 'permanent' }] : null) },
  { id: 'strike-avatar', label: 'Strike a nearby Avatar', re: /^strike (a nearby avatar)\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'strike', who: 'target', only: 'avatar', range: 'nearby', targets: false }] : null) },
  { id: 'step-then-strike', label: 'This takes a step, then strikes all enemies at its location', re: /^this takes a step, then strikes all enemies at (?:his|her|its) location\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'stepSelf', who: 'atTarget', range: 'adjacent', targets: false }, { op: 'strike', who: 'enemiesHere' }] : null) },
  { id: 'kills-all-there', label: 'It kills all enemies there', re: /^(?:this|he|she|it) kills all enemies there\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'destroy', who: 'enemiesHere' }] : null) },
  { id: 'destroy-everything-else', label: 'Destroy everything else here, including this site', re: /^destroy everything else here, including this site\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'destroy', who: 'unitsHere', only: 'minion', other: true }, { op: 'destroyPerms', who: 'controller', atSelf: true } as Omit<Effect, 'on'>, { op: 'destroySite', who: 'siteHere' }] : null) },
  { id: 'token-for-opponent', label: "Summon a token here under your opponent's control", re: /^summon an? (skeleton|foot soldier|frog) token here under your opponent'?s control\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'summon', who: 'controller', token: m[1].replace(/\b\w/g, (c) => c.toUpperCase()), n: 1, forOpponent: true }] : null) },
  { id: 'mutate', label: 'This gains a random mutation until the end of turn', re: /^this gains a random mutation until the end of turn: airborne, ranged, lethal, or \+(\d+) power\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'mutate', who: 'self', n: +m[1] }] : null) },
  { id: 'roll-d20', label: 'Roll a d20. On a N+, banish this and draw three spells', re: /^roll a d20\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'rollFor', who: 'controller', n: 14 }] : null) },
  { id: 'roll-d20-2', label: 'On a 14+, banish this and draw three spells', re: /^on a (\d+)\+, banish this and draw three spells\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'steal-ward', label: 'Steal a nearby Ward', re: /^steal a nearby ward\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'stealWard', who: 'target', range: 'nearby', targets: false, wardedOnly: true }] : null) },
  { id: 'brawl', label: 'Make two enemy minions at target nearby location fight each other', re: /^(?:make two enemy minions at target nearby location fight each other|have two other target units at a nearby location fight)\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'brawl', who: 'target', range: 'nearby', ...(/enemy minions/i.test(m[0]) ? { only: 'enemyMinion' as const } : { other: true }) }] : null) },
  { id: 'regenesis-one', label: 'Trigger the Genesis of a nearby River', re: /^trigger the genesis of a nearby (\w+)\.$/i, build: (m, on) => { const sb = subOf(m[1]); return sb && on !== 'static' ? [{ op: 'regenesis', who: 'atTarget', range: 'nearby', targets: false, sub: [sb] }] : null; } },
  { id: 'lilith', label: "Reveal opponent's top spell; summon it here if a minion, else bottom it", re: /^reveal opponent'?s top spell\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'lilith', who: 'controller' }] : null) },
  { id: 'lilith-2', label: "If it's a minion, summon it here", re: /^if it'?s a minion, summon it here\.$/i, build: (_m, on, type) => (on === 'endTurn' && type === 'Minion' ? [] : null) },
  { id: 'lilith-3', label: 'Otherwise, put it at the bottom of the deck', re: /^otherwise, put it at the bottom of the deck\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'swoop', label: 'Teleport to target tapped minion to burrow it', re: /^teleport to target tapped minion to burrow it\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'swoop', who: 'target', only: 'minion', range: 'any', tappedOnly: true } as Omit<Effect, 'on'>] : null) },
  // rule cluster push-each: several units pushed one step, each to its own square
  { id: 'push-each', label: 'For each enemy minion here, you may push it to an adjacent location or void', re: /^for each enemy minion here, you may push it to an adjacent location or void\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'push', who: 'enemiesHere', only: 'enemyMinion', pushEach: true }] : null) },
  { id: 'push-each', label: 'Push everything at target location one step, one at a time', re: /^push everything at target (nearby )?location one step, one at a time\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'push', who: 'atTarget', range: m[1] ? 'nearby' : 'any', targets: true, pushEach: true }] : null) },
  { id: 'push-another', label: 'Push another X here away one step', re: /^push another (\w+) here (?:away )?one step\.$/i, build: (m, on) => (on !== 'static' && subOf(m[1]) ? [{ op: 'push', who: 'target', range: 'here', sub: [subOf(m[1])!], notSubject: true, targets: false }] : null) },
  { id: 'drag-down', label: 'It may drag another minion here down with it', re: /^(?:it|this) (may )?drags? another minion here down with it\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'sink', who: 'target', only: 'minion', range: 'here', square: true, other: true, targets: false, ...(m[1] ? { optional: true } : {}) }] : null) },
  { id: 'site-swap', label: 'This site and an adjacent site change places', re: /^this site and an adjacent site change places, carrying along everything(?: of normal size)?\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'siteSwap', who: 'controller', swapWhere: 'adjacent' }] : null) },
  { id: 'site-swap-back', label: 'This may swap positions with an empty site in your back row', re: /^(?:this may )?swap positions with an empty site in your back row\.$/i, build: (_m, on, type) => (type === 'Site' ? [{ op: 'siteSwap', who: 'controller', swapWhere: 'backRowEmpty', trigger: 'activated' }] : null) },
  { id: 'quest', label: 'An opponent chooses a site for this to reach', re: /^an opponent chooses a site\.$/i, build: (_m, on, type) => (type === 'Minion' && on === 'genesis' ? [{ op: 'quest', who: 'controller' }, { op: 'quest', who: 'controller', trigger: 'asked' }] : null) },
  { id: 'quest-2', label: 'When this enters that site, draw a card, then reactivate his Genesis', re: /^when this enters that site, draw a card, then reactivate (?:his|her|its) genesis ability\.$/i, build: () => [] },
  { id: 'push-river', label: 'Push a minion on connected Rivers one step', re: /^(?:you may )?push a minion on connected rivers one step\.$/i, build: (_m, on, type) => (type === 'Site' && on !== 'static' ? [{ op: 'push', who: 'target', only: 'minion', range: 'any', riverRun: true, targets: false }] : null) },
  { id: 'whirl', label: 'Choose clockwise or counterclockwise', re: /^choose clockwise or counterclockwise\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'whirl', who: 'controller' }] : null) },
  { id: 'whirl-2', label: 'Each unit and artifact atop a two-by-two area is pushed one step that way', re: /^each unit and artifact atop sites in a two-by-two area is pushed one step in that direction\.$/i, build: () => [] },
  { id: 'howl', label: 'Deal your top spells to each void in the outer columns', re: /^deal out your top spells, one to each void in the outer columns\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'howl', who: 'controller' }] : null) },
  { id: 'howl-2', label: 'Draw the minions with Voidwalk or Monsters among them, banish the rest', re: /^draw any minions with voidwalk or monsters from among them and banish the rest\.$/i, build: () => [] },
  { id: 'dungeon', label: 'The next time an ally strikes an Avatar this turn, drag both here', re: /^the next time an ally strikes an avatar this turn, drag both here if able\.$/i, build: (_m, on, type) => (type === 'Site' && on === 'genesis' ? [{ op: 'dungeon', who: 'controller' }] : null) },
  { id: 'assault', label: 'For each point of its power, an allied X may deal 1 damage near it', re: /^for each point of its power, an allied (\w+) may deal 1 damage to a unit in a square near it\.$/i, build: (m, on) => (on !== 'static' && subOf(m[1]) ? [{ op: 'assault', who: 'target', only: 'ally', range: 'any', targets: false, sub: [subOf(m[1])!] }] : null) },
  { id: 'stampede', label: 'Move N steps in a cardinal direction, striking each untapped unit entered', re: /^move (\w+) steps in a cardinal direction\.$/i, build: (m, on, type) => (type === 'Minion' && on !== 'static' && WORDNUM[m[1].toLowerCase()] ? [{ op: 'stampede', who: 'self', steps: WORDNUM[m[1].toLowerCase()] }] : null) },
  { id: 'stampede-2', label: 'When this enters each location, it strikes each untapped unit there', re: /^when this enters? each location, (?:it|they) strikes? each untapped unit there\.$/i, build: () => [] },
  { id: 'evil-twin', label: 'Enters the realm as an Evil copy of an enemy minion, striking first against it', re: /^enters the realm as an evil copy of an enemy minion, and strikes first if they fight\.$/i, build: (_m, on, type) => (type === 'Minion' ? [{ op: 'becomeCopy', who: 'target', only: 'enemyMinion', range: 'any', targets: false, until: 'permanent', evilTwin: true, trigger: 'genesis' }] : null) },
  { id: 'dream-sleep', label: 'An allied Spellcaster falls asleep and is disabled until hurt', re: /^an allied spellcaster falls asleep and is disabled until hurt\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'grant', who: 'target', only: 'ally', kw: 'Spellcaster', range: 'any', targets: false, keyword: 'Disabled', until: 'hurt' }, { op: 'grant', who: 'target', ref: true, keyword: 'Asleep', until: 'hurt' }, { op: 'dream', who: 'target', ref: true }] : null) },
  { id: 'dream-wake', label: 'At the start of your next turn, if still asleep, you may wake it to search your spellbook for a card', re: /^at the start of your next turn, if it'?s still asleep, you may wake it up to search your spellbook for a card and put it into your hand\.$/i,
    build: () => [{ op: 'wake', who: 'controller', trigger: 'asked' }, { op: 'pick', who: 'controller', pick: { zones: ['spellbook'], take: 1, filter: {}, to: 'hand', shuffle: true }, trigger: 'asked' }] },
  { id: 'shuffle-if', label: 'Shuffle if needed', re: /^shuffle if needed\.$/i, build: () => [] },
  { id: 'shuffle-book', label: 'Shuffle your spellbook (after a search)', re: /^shuffle your spellbook\.$/i, build: () => [] },
  { id: 'heir', label: 'You may banish a dead Knight, Sir or Dame to be summoned as a copy of it', re: /^as an additional cost to cast this, you may banish a dead knight, sir, or dame\.$/i, build: (_m, _on, type) => (type === 'Minion' ? [{ op: 'heir', who: 'controller', trigger: 'genesis' }] : null) },
  { id: 'heir-2', label: 'If you do, this is summoned as a copy of that minion', re: /^if you do, this is summoned as a copy of that minion\.$/i, build: () => [] },
  { id: 'cocoon', label: 'This may drag an adjacent minion here, disabled in a cocoon until a unit there taps to free it', re: /^this may drag an adjacent minion here, disabling it in a cocoon until a unit at its location taps to free it\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'cocoon', who: 'target', only: 'minion', range: 'adjacent', targets: false, optional: true }] : null) },
  { id: 'trade', label: 'Trade an artifact in your hand for one of equal rarity from your collection', re: /^you may trade an artifact in your hand with one of equal rarity from your collection\.?$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'trade', who: 'controller', optional: true }] : null) },
  { id: 'constrict', label: 'This may take a step, then constricts a minion there and carries it disabled', re: /^this may take a step, then it constricts target minion here and carries it disabled\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'constrict', who: 'self' }] : null) },
  { id: 'constrict-2', label: 'The next time this would untap, it kills that minion instead', re: /^the next time this would untap, it instead kills that minion if it'?s still constricted\.$/i, build: () => [] },
  { id: 'grasp', label: 'Each burrowed ally may drag down a minion above it', re: /^each burrowed ally may drag down a target minion or artifact above them\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'grasp', who: 'controller', targets: false }] : null) },
  { id: 'retrap', label: 'You may reactivate an adjacent Trap for (1) less', re: /^you may reactivate an adjacent trap for \((\d+)\) less\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'retrap', who: 'atTarget', range: 'adjacent', targets: false, optional: true, n: +m[1] }] : null) },
  { id: 'shapeshift', label: 'An allied minion tries to transform into a minion among your next five spells', re: /^an allied minion tries to transform\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'shapeshift', who: 'target', range: 'any', targets: false, only: 'allyMinion', n: 5 }] : null) },
  { id: 'shapeshift-2', label: 'Look at your next five spells and choose a minion among them as the new form', re: /^look at your next five spells: you may choose a minion among them to be the new form\.$/i, build: () => [] },
  { id: 'shapeshift-3', label: 'Put the rest on the bottom in a random order', re: /^put the rest on the bottom in a random order\.$/i, build: () => [] },
  { id: 'chant', label: 'Tap nearby allies; reveal that many spells and cast one for free', re: /^tap any number of nearby allies\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'chant', who: 'controller', targets: false }] : null) },
  { id: 'chant-2', label: 'Reveal that many spells from the top of your spellbook and cast one for free', re: /^reveal that many spells from the top of your spellbook and cast one for free\.$/i, build: () => [] },
  { id: 'chant-3', label: 'Put the rest at the bottom of your spellbook', re: /^put the rest at the bottom of your spellbook\.$/i, build: (_m, on) => (on === 'cast' ? [] : null) },
  { id: 'morph', label: 'At the start of that turn, you may transform it into a Monster from your hand or Horrible Hybrids from your collection', re: /^at the start of that turn, you may transform it into a monster from your hand or a horrible hybrids from your collection\.$/i,
    build: (_m, on) => (on === 'cast' ? [{ op: 'dream', who: 'target', ref: true, always: true }, { op: 'monsterMorph', who: 'controller', optional: true, trigger: 'asked' }] : null) },
  { id: 'pith', label: "Steals a random spell from your opponent's hand until it leaves the realm", re: /^steals a random spell from your opponent'?s hand until it leaves the realm\.$/i, build: (_m, on) => (on === 'genesis' ? [{ op: 'pith', who: 'controller' }] : null) },
  { id: 'regurg', label: 'Fill its empty belly with a dead minion, or empty its full belly by shooting it', re: /^this must either fill its empty belly by banishing a dead minion, or empty its full belly by shooting a projectile that deals damage equal to the eaten minion'?s power\.$/i, build: (_m, on) => (on === 'endTurn' ? [{ op: 'regurg', who: 'controller' }] : null) },
  { id: 'snow-ball', label: 'It picks up all other units along its path and carries them with it', re: /^it picks up all other units along its path and carries them with it\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'snow', who: 'controller', snow: 'ball' }] : null) },
  { id: 'snow-ball-2', label: 'When it stops, units there take damage equal to the number of units in the snowball', re: /^when it stops, units there take damage equal to the number of units in the snowball\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'snow-peaks', label: 'Choose any number of allied sites', re: /^choose any number of allied sites\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'snow', who: 'controller', snow: 'peaks' }] : null) },
  { id: 'snow-peaks-2', label: 'Snow rolls forward from them, carrying surface units as far as possible', re: /^snow rolls forward from them, picking up surface units in its path and carrying them as far as possible\.$/i, build: (_m, on) => (on === 'cast' ? [] : null) },
  { id: 'snow-peaks-3', label: 'When it stops, they take 3 damage and are disabled until your next turn', re: /^when it stops, they take 3 damage and are disabled until your next turn\.$/i, build: (_m, on) => (on === 'cast' ? [] : null) },
  { id: 'snow-avalanche', label: 'Snow flows forward, carrying and disabling surface units until your next turn', re: /^snow flows forward, carrying and disabling surface units until your next turn\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'snow', who: 'controller', snow: 'avalanche' }] : null) },
  { id: 'twister', label: 'Blow target minion off your hand: it lands on a random site', re: /^place target minion on the back of your hand, then blow it off from a height of at least one foot\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'twister', who: 'target', range: 'any', only: 'minion', targets: true }] : null) },
  { id: 'twister-2', label: 'Deal damage equal to its power to each unit atop the site it lands on, itself included', re: /^deal damage equal to its power to each unit atop the site it lands on, including itself\.$/i, build: (_m, on) => (on === 'cast' ? [] : null) },
  { id: 'terraform', label: "Replace sites in the caster's column with the tops of their controllers' atlases", re: /^replace sites in this column with ones from the top of their controller'?s atlas, starting at your back row going forwards\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'terraform', who: 'controller' }] : null) },
  { id: 'rock-no-carry', label: "Artifacts can't be carried here", re: /^artifacts can'?t be carried here\.$/i, build: (_m, on, type) => (on === 'static' && type === 'Artifact' ? [{ op: 'grant', who: 'self', keyword: "Artifacts can't be carried here", until: 'permanent', trigger: 'static' }] : null) },
  { id: 'rock-pull', label: 'Pull each artifact one step towards this, along with its bearer', re: /^pull each artifact one step towards this(?: site)?, along with its bearer\.$/i, build: (_m, on) => (on === 'endTurn' ? [{ op: 'rockPull', who: 'controller' }] : null) },
  { id: 'bury', label: "If cast, it is conjured beneath an allied site of an opponent's choice", re: /^if cast, conjure this under an allied (land|water) site of an opponent'?s choice\.$/i, build: (m, on, type) => (on === 'static' && type === 'Artifact' ? [{ op: 'bury', who: 'controller', buryOn: m[1].toLowerCase() as 'land' | 'water', trigger: 'genesis' }, { op: 'bury', who: 'controller', buryOn: m[1].toLowerCase() as 'land' | 'water', trigger: 'asked' }] : null) },
  { id: 'treasure-up', label: 'When carried to the surface, its controller sacrifices it and draws two cards', re: /^when this is carried to the surface, its controller sacrifices it and draws two cards\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Treasure to the surface', until: 'permanent', trigger: 'static' }] : null) },
  { id: 'hide', label: 'Take target nearby artifact and hide it beneath this site', re: /^take target nearby artifact that can be carried and hide it beneath this site\.$/i, build: (_m, on) => (on === 'genesis' ? [{ op: 'hide', who: 'controller' }] : null) },
  { id: 'sink-artifact', label: 'You may submerge an artifact from your hand here', re: /^you may submerge an artifact from your hand here\.$/i, build: (_m, on) => (on === 'genesis' ? [{ op: 'sinkArtifact', who: 'controller', optional: true }] : null) },
  { id: 'undertake', label: 'Burrow and/or unburrow any artifacts and minions here', re: /^you may burrow and\/or unburrow any combination of artifacts and minions at this site\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'undertake', who: 'controller', optional: true }] : null) },
  { id: 'stitch', label: 'Banish up to three minions from one cemetery to stitch together', re: /^banish up to three minions from one cemetery to stitch together\.$/i, build: (_m, on) => (on === 'genesis' ? [{ op: 'stitch', who: 'self', n: 3 }] : null) },
  { id: 'stitch-2', label: 'It has their combined power; each part is damaged and destroyed separately', re: /^this has their combined power, but each part may be damaged and destroyed separately\.$/i, build: (_m, on) => (on === 'genesis' ? [] : null) },
  { id: 'animate-aura', label: 'You may animate target aura until your next turn (an aura minion with power equal to its cost)', re: /^you may animate target aura until your next turn\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'animateAura', who: 'controller', optional: true }] : null) },
  { id: 'animate-aura-2', label: 'It is an aura minion with power equal to its cost', re: /^it'?s an aura minion with power equal to its cost\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'mask', label: 'Banish an Avatar from your collection to mask yourself', re: /^banish an avatar from your collection to mask yourself\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'mask', who: 'controller' }] : null) },
  { id: 'mask-2', label: 'Gain their abilities until damaged or until you put on a new mask', re: /^gain their abilities until damaged or until you put on a new mask\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'fire-hand', label: 'This turn, fire sites in your hand are also Fireballs', re: /^this turn, fire sites in your hand are also fireballs\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'fireHand', who: 'controller' }] : null) },
  { id: 'animate', label: 'Until this leaves the realm, take a nearby artifact and animate it (an Automaton with power equal to its cost)', re: /^until (?:grosse )?this leaves the realm, gain control of a nearby artifact and animate it\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'animate', who: 'self' }] : null) },
  { id: 'animate-2', label: 'It is an Automaton with power equal to its cost', re: /^it'?s an automaton with power equal to its cost, and has its own bearer abilities\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'ark', label: 'Submerge everything except one minion of each type', re: /^submerge everything except one minion of each type\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'ark', who: 'controller' }] : null) },
  { id: 'maw', label: 'Roll a Rolling Boulder from your collection out of this site', re: /^roll a rolling boulder in your collection from here\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'maw', who: 'controller', n: 4 }] : null) },
  { id: 'archive', label: 'Archive the state of the realm', re: /^archive the state of the realm\.$/i, build: (_m, on) => (on === 'genesis' ? [{ op: 'archive', who: 'self' }] : null) },
  { id: 'unarchive-2', label: 'Then banish this (from the cemetery)', re: /^then banish this\.$/i, build: (_m, on) => (on === 'deathrite' ? [] : null) },
  { id: 'unarchive', label: 'Return all archived cards to their recorded state', re: /^return all archived cards to their recorded state\.$/i, build: (_m, on) => (on === 'deathrite' ? [{ op: 'unarchive', who: 'self' }] : null) },
  { id: 'corpse-blast', label: 'Deal a dead minion to each site of a two-by-two area', re: /^deal a dead minion to each site in a two-by-two area\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'corpseBlast', who: 'controller' }] : null) },
  { id: 'corpse-blast-2', label: "Each corpse deals damage equal to its power to units there, then is banished", re: /^deal damage equal to each corpse'?s power to units there, then banish the corpses\.$/i, build: (_m, on) => (on === 'cast' ? [] : null) },
  { id: 'quake', label: 'Rearrange the sites of a two-by-two area, with everything on them', re: /^you may rearrange sites within a two-by-two area, carrying along everything of normal size\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'quake', who: 'controller' }] : null) },
  { id: 'quake-2', label: 'Then burrow all minions and artifacts on those sites', re: /^then burrow all minions and artifacts on those sites\.$/i, build: (_m, on) => (on === 'cast' ? [] : null) },
  { id: 'pull-apart', label: 'Pull apart a partial row or column; Rubble fills the gap and deals 1 damage to minions near it', re: /^pull apart a partial row or column, filling the resulting void with rubble that deals 1 damage to minions near it\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'pullApart', who: 'controller' }] : null) },
  { id: 'evict', label: 'An allied water site overflows: the sites beyond flood this turn and enemies there are carried away', re: /^an allied water site overflows in a cardinal direction, flooding sites there this turn and carrying away enemies one step at a time\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'evict', who: 'controller' }] : null) },
  { id: 'babel-base', label: 'You may build The Tower of Babel by playing The Apex of Babel atop this', re: /^you may build the tower of (?:babel|this) by playing the apex of (?:babel|this) atop this\.$/i, build: (_m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'grant', who: 'self', keyword: 'Babel base', until: 'permanent', trigger: 'static' }] : null) },
  { id: 'babel-apex', label: 'When the Tower of Babel is built, draw a spell, then you may cast a spell for free', re: /^when the tower of (?:babel|this) is built, draw a spell, then you may cast a spell for free\.$/i, build: (_m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'grant', who: 'self', keyword: 'Babel apex', until: 'permanent', trigger: 'static' }] : null) },
  { id: 'mirror', label: 'This site enters the realm as a copy of another nearby site', re: /^this site enters the realm as a copy of another nearby site\.$/i, build: (_m, on, type) => (type === 'Site' && on === 'static' ? [{ op: 'mirror', who: 'atTarget', range: 'nearby', targets: false, trigger: 'genesis' }] : null) },
  { id: 'bust', label: 'Banish a dead minion: its printed types and abilities pass to the minion bearer', re: /^banish a dead minion\.$/i, build: (_m, on, type) => (on === 'genesis' && type === 'Artifact' ? [{ op: 'bust', who: 'controller' }] : null) },
  { id: 'bust-2', label: "Minion bearer has the banished minion's printed types and abilities", re: /^minion bearer has the banished minion'?s printed types and abilities\.$/i, build: (_m, on) => (on === 'static' ? [] : null) },
  { id: 'mimic', label: 'As you summon this, you may transform a carriable artifact into it', re: /^as you summon this(?: [\w']+)*, you may transform a carriable artifact into it, under your control\.$/i, build: (_m, _on, type) => (type === 'Minion' ? [{ op: 'mimic', who: 'controller', optional: true, trigger: 'genesis' }] : null) },
  { id: 'assort', label: 'Search for different Beasts with a combined mana cost of X or less', re: /^search your spellbook for different (\w+) with a combined mana cost of x or less, reveal them, and put them in your hand\.$/i, build: (m, on) => (on !== 'static' && /^beasts$/i.test(m[1]) ? [{ op: 'assort', who: 'controller', x: true }] : null) },
  { id: 'push-one', label: 'Push a unit here one step', re: /^push a unit here one step\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'push', who: 'target', range: 'here', targets: false }] : null) },
  { id: 'pounce', label: 'This steps closer then strikes it if adjacent', re: /^this steps closer then strikes it if adjacent\.$/i, build: (_m, on) => (on === 'casts' ? [{ op: 'pounce', who: 'self' }] : null) },
  { id: 'wrap-step', label: 'Take a step between the top and bottom edges of the realm to gain Stealth', re: /^take a step between the top and bottom edges of the realm to gain stealth\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'wrapStep', who: 'self' }] : null) },
  { id: 'balor', label: 'Deal N damage to one unit at each other location in a cardinal direction', re: /^deal (\d+) damage to one unit at each other location in a cardinal direction\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'shoot', who: 'controller', pierce: true, falloff: [0, +m[1], +m[1], +m[1], +m[1]], gaze: true } as Omit<Effect, 'on'>] : null) },
  { id: 'ice', label: 'Disabled for three of your turns', re: /^disabled for (\w+) of your turns\.$/i, build: (m, on) => (on === 'genesis' ? [{ op: 'grant', who: 'self', keyword: 'Iced', n: WORDNUM[m[1].toLowerCase()] ?? +m[1], until: 'permanent' }] : null) },
  { id: 'ice-2', label: "Can't be targeted or damaged by magic until the ice melts", re: /^can'?t be targeted or damaged by magic until the ice melts\.$/i, build: (_m, on) => (on === 'genesis' ? [] : null) },
  { id: 'provide-per-avatar', label: 'Provides N for each nearby enemy Avatar', re: new RegExp(`^(?:this )?provides ${MANA} for each nearby enemy avatar\\.$`, 'i'), build: (m, on) => (on === 'static' ? [{ op: 'provide', who: 'controller', n: manaOf(m[1]), when: { k: 'enemyAvatarNearby' } }] : null) },
  { id: 'bailiff', label: 'Has +N power while in your back row and no royalty is nearby', re: /^this has \+(\d+) power while in your back row and no royalty is nearby\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'buff', who: 'self', atk: +m[1], def: +m[1], until: 'permanent', when: { k: 'backRow', and: { k: 'royaltyNearby', not: true } } }] : null) },
  { id: 'vanguard', label: 'Has +N power if it alone is the furthest forward of your units', re: /^this (?:has|have) \+(\d+) power if (?:they|it) alone (?:are|is) the furthest forward of your units\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'buff', who: 'self', atk: +m[1], def: +m[1], until: 'permanent', when: { k: 'furthestForward' } }] : null) },
  { id: 'gorgons', label: 'Other minions at rest at adjacent locations are disabled', re: /^other minions at rest at adjacent locations are disabled\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'restAdjacent', keyword: 'Disabled', until: 'permanent' }] : null) },
  { id: 'root-spider', label: 'While this is burrowed, minions directly above it are disabled', re: /^while this is burrowed, minions directly above it are disabled\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'minionsAbove', keyword: 'Disabled', until: 'permanent' }] : null) },
  { id: 'hellmouth', label: 'Evil minions nearby or being summoned nearby have Burrowing', re: /^evil minions nearby or being summoned nearby have (\w+)\.$/i, build: (m, on) => { const k = KEYWORDS.find((x) => x.toLowerCase() === m[1].toLowerCase()); return k && on === 'static' ? [{ op: 'grant', who: 'nearbyAnyRegion', only: 'minion', evil: true, keyword: k, until: 'permanent' }] : null; } },
  { id: 'trophy-room', label: "Provides an additional (1) for each Unique minion in an opponent's cemetery", re: new RegExp(`^(?:this )?provides an additional ${MANA} for each unique minion in an opponent'?s cemetery\\.$`, 'i'), build: (m, on) => (on === 'static' ? [{ op: 'provide', who: 'controller', n: manaOf(m[1]), per: { kind: 'oppUniqueDead' } }] : null) },
  { id: 'empyrean', label: 'Provides (A)(E)(F)(W) if you control a nearby Angel or Ward', re: /^(?:this )?provides \(A\)\(E\)\(F\)\(W\) if you control a nearby angel or ward\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'provide', who: 'controller', el: { air: 1, earth: 1, fire: 1, water: 1 }, when: { k: 'nearbyAngelOrWard' } }] : null) },
  { id: 'site-to-hand', label: 'Return this site to hand, leaving Rubble behind', re: /^return this site to hand, leaving rubble behind\.$/i, build: (_m, on, type) => (on !== 'static' && type === 'Site' ? [{ op: 'siteToHand', who: 'controller' }] : null) },
  { id: 'feign-death', label: "You're on Death's Door until your next turn", re: /^you'?re on death'?s door until your next turn\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'feignDeath', who: 'controller' }] : null) },
  { id: 'hush-courts', label: 'Other Courts are disabled until your next turn', re: /^other courts are disabled until your next turn\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'hushCourts', who: 'controller' }] : null) },
  { id: 'banish-cemeteries', label: 'If there are three or more dead minions, banish all cemeteries', re: /^if there are (\w+) or more dead minions, banish all cemeteries\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'banishCemeteries', who: 'controller', n: WORDNUM[m[1].toLowerCase()] ?? +m[1] }] : null) },
  { id: 'attune', label: 'Choose one: (A), (E), (F), (W)', re: /^choose one: \(A\), \(E\), \(F\), \(W\)\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'attune', who: 'controller', until: 'permanent' }] : null) },
  { id: 'attune-2', label: 'This site provides that permanently', re: /^this site provides that permanently\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'attune-turn', label: 'Gain (A), (E), (F), or (W) this turn', re: /^gain \(A\), \(E\), \(F\), or \(W\) this turn\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'attune', who: 'controller', until: 'turn' }] : null) },
  { id: 'raise-all', label: 'Surface or unburrow each minion occupying target site nearby', re: /^surface or unburrow each minion occupying target site nearby\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'raiseAll', who: 'atTarget', range: 'nearby' }] : null) },
  { id: 'conjure-token', label: 'Conjure a Lance token here', re: /^conjure an? (lance) token here\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'conjureToken', who: 'controller', token: cap(m[1].toLowerCase()) }] : null) },
  { id: 'banish-three-cards', label: 'Banish (up to) three cards from one cemetery', re: /^banish (up to )?(\w+) cards from (?:one|any|a) cemetery\.$/i, build: (m, on) => (on !== 'static' ? [pickFx({ zones: ['anyCemetery'], take: WORDNUM[m[2].toLowerCase()] ?? +m[2], to: 'banish' }, !!m[1])] : null) },
  { id: 'moloch', label: 'Sacrifice a minion here to gain mana', re: new RegExp(`^sacrifice a minion here to gain ${MANA}\\.$`, 'i'), build: (m, on) => (on !== 'static' ? [{ op: 'mana', who: 'controller', n: manaOf(m[1]) }] : null) },
  { id: 'bog', label: 'Until your next turn, units are Immobile while atop target nearby site', re: /^until your next turn, units are immobile while atop target nearby site\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'ongoing', who: 'atTarget', range: 'nearby', fx: [{ op: 'grant', who: 'unitsHere', surface: true, keyword: 'Immobile', until: 'permanent' }] }] : null) },
  { id: 'armageddon', label: 'Destroy everything (Unique or Elite) in the realm', re: /^destroy everything( unique or elite in the realm)?\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'armageddon', who: 'controller', ...(m[1] ? { rarity: ['Unique', 'Elite'] } : {}) }] : null) },
  { id: 'bless', label: 'Ward a nearby minion or site', re: /^ward a nearby minion or site\.$/i, build: (_m, on) => { if (on === 'static') return null; const g = --altGroup; return [{ op: 'grant', who: 'target', only: 'minion', range: 'nearby', targets: false, keyword: 'Ward', until: 'permanent', alt: { at: g, opt: 0 } }, { op: 'wardSite', who: 'atTarget', range: 'nearby', alt: { at: g, opt: 1 } }]; } },
  { id: 'halve-life', label: "Halve each Avatar's maximum life", re: /^halve each avatar'?s maximum life\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'halveLife', who: 'controller' }] : null) },
  { id: 'duel', label: 'An ally fights target enemy adjacent to it', re: /^an ally fights target enemy adjacent to it\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'duel', who: 'target', only: 'enemy', range: 'any' }] : null) },
  { id: 'dredge', label: 'Surface / unburrow everything at target site and summon two Skeleton tokens there', re: /^(?:surface|unburrow) everything at target (water|land) site and summon (\w+) (skeleton|frog|foot soldier) tokens there\.$/i,
    build: (m, on) => (on !== 'static' ? [{ op: 'raiseAll', who: 'atTarget', range: 'any', siteKind: m[1].toLowerCase() as 'water' }, { op: 'summon', who: 'atTarget', refCell: true, token: m[3].replace(/\b\w/g, (c) => c.toUpperCase()), n: WORDNUM[m[2].toLowerCase()] ?? 2 }] : null) },
  { id: 'extinguish', label: 'Banish all fire minions and fire auras occupying target site', re: /^banish all (air|earth|fire|water) minions and \1 auras occupying target site up to two steps away\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'banish', who: 'atTarget', range: 'two', only: 'minion', ofEl: m[1].toLowerCase() as Element, aurasToo: true }] : null) },
  { id: 'fade', label: 'Give an allied minion Stealth', re: /^give an allied minion stealth\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'grant', who: 'target', only: 'allyMinion', range: 'any', targets: false, keyword: 'Stealth', until: 'permanent' }] : null) },
  { id: 'fade-2', label: 'If it occupies an enemy site, draw a card', re: /^if it occupies an enemy site, draw a (card|spell|site)\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'draw', who: 'controller', n: 1, ...(m[1] === 'card' ? {} : { deck: m[1] === 'site' ? 'atlas' as const : 'spellbook' as const }), when: { k: 'refOnEnemySite' } }] : null) },
  { id: 'trigger-deathrite', label: "Trigger an allied minion's Deathrite", re: /^trigger an allied minion'?s deathrite\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'triggerDeathrite', who: 'target', only: 'allyMinion', range: 'any', targets: false }] : null) },
  { id: 'geyser', label: 'This turn, flood target site and give each minion there Airborne', re: /^this turn, flood target site and give each minion there (\w+)\.$/i, build: (m, on) => { const k = KEYWORDS.find((x) => x.toLowerCase() === m[1].toLowerCase()); return k && on !== 'static' ? [{ op: 'flood', who: 'atTarget', range: 'any', until: 'turn' }, { op: 'grant', who: 'atTarget', refCell: true, only: 'minion', keyword: k, until: 'turn' }] : null; } },
  { id: 'raven', label: 'Choose an allied minion. The next time they strike a unit this turn, the damage heals you', re: /^choose an allied minion\.$/i, build: (_m, on, type) => (on === 'cast' && type === 'Magic' ? [{ op: 'grant', who: 'target', only: 'allyMinion', range: 'any', targets: false, keyword: 'Next strike heals you', until: 'turn' }] : null) },
  { id: 'raven-2', label: 'The next time they strike a unit this turn, the damage heals you', re: /^the next time they strike a unit this turn, the damage heals you\.$/i, build: (_m, on) => (on === 'cast' ? [] : null) },
  { id: 'draw-per', label: 'Draw a card for each Unique ally / each rarity among allied minions', re: /^draw a card for each (unique ally|rarity among allied minions)\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'draw', who: 'controller', n: 1, deck: 'spellbook', amount: /unique/i.test(m[1]) ? 'uniqueAllies' : 'allyRarities' }] : null) },
  { id: 'free-site', label: 'You may play a land / water site', re: /^you may play an? (land|water) site\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'freeSite', who: 'controller', siteKind: m[1].toLowerCase() as 'land' }] : null) },
  { id: 'raze', label: 'An ally destroys its site and all artifacts there', re: /^an ally destroys its site and all artifacts there\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'destroySite', who: 'target', only: 'ally', range: 'any', targets: false, atVictim: true } as Omit<Effect, 'on'>] : null) },
  { id: 'searing', label: 'Target player draws and reveals two spells, then takes damage equal to the higher mana cost', re: /^target player draws and reveals two spells, then takes damage equal to the higher mana cost\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'searing', who: 'target', only: 'avatar', range: 'any' }] : null) },
  { id: 'sleep', label: 'Target minion … falls asleep', re: /^(target minion at a location up to two steps away) falls asleep\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'grant', who: 'target', only: 'minion', range: 'two', targets: true, keyword: 'Disabled', until: 'hurt' }] : null) },
  { id: 'sleep-2', label: "It's disabled until it takes damage", re: /^it'?s disabled until it takes damage\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'star-seeds', label: 'Fill up to N voids with Rubble', re: /^fill up to (\w+) voids with rubble\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'rubbleMany', who: 'controller', n: WORDNUM[m[1].toLowerCase()] ?? 13 }] : null) },
  { id: 'stone-rain', label: 'Target a site up to two steps away. Deal 1 damage to everything atop it, repeating for each site in your hand', re: /^target a site up to two steps away\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'damage', who: 'atTarget', range: 'two', n: 1, amount: 'sitesInHandPlus1', surface: true }] : null) },
  { id: 'stone-rain-2', label: 'Deal 1 damage to everything atop it, repeating for each site in your hand', re: /^deal 1 damage to everything atop it, repeating for each site in your hand\.$/i, build: (_m, on) => (on === 'cast' ? [] : null) },
  { id: 'snatch', label: 'Caster snatches and picks up target nearby artifact they can carry', re: /^caster snatches and picks up target nearby artifact they can carry\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'snatch', who: 'object', kinds: ['artifact'], range: 'nearby' }] : null) },
  { id: 'trial-water', label: "An ally submerges target minion it's nearby", re: /^an ally submerges target minion it'?s nearby\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'sink', who: 'target', only: 'minion', range: 'any', under: 'water', nearAllyOnly: true } as Omit<Effect, 'on'>] : null) },
  { id: 'unravel', label: 'Destroy all artifacts and Undead minions at a location up to two steps away', re: /^destroy all artifacts and (\w+) minions at a location up to two steps away\.$/i, build: (m, on) => { const sb = subOf(m[1]); return sb && on !== 'static' ? [{ op: 'destroy', who: 'atTarget', range: 'two', only: 'minion', sub: [sb] }, { op: 'destroyPerms', who: 'atTarget', refCell: true, artifactsHere: true } as Omit<Effect, 'on'>] : null; } },
  { id: 'upwelling', label: "Target a nearby site. Return each artifact and minion there to its owner's hand", re: /^target a nearby site\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'bounce', who: 'atTarget', range: 'nearby', only: 'minion' }, { op: 'bouncePerms', who: 'atTarget', refCell: true }] : null) },
  { id: 'upwelling-2', label: "Return each artifact and minion there to its owner's hand", re: /^return each artifact and minion there to its owner'?s hand\.$/i, build: (_m, on) => (on === 'cast' ? [] : null) },
  { id: 'warp-spasm', label: "This turn, double an allied minion's power, and whenever it attacks and kills a unit, it untaps", re: /^this turn, double an allied minion'?s power, and whenever it attacks and kills a unit, it untaps\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'doom', who: 'target', only: 'allyMinion', range: 'any', targets: false }] : null) },
  { id: 'warp-spasm-2', label: 'At the end of the turn, it dies', re: /^at the end of the turn, it dies\.$/i, build: (_m, on) => (on === 'cast' ? [] : null) },
  { id: 'windblast', label: 'Push everything atop sites one step in a cardinal direction', re: /^push everything atop sites one step in a cardinal direction\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'windblast', who: 'controller' }] : null) },
  { id: 'shield-wall', label: "Until your next turn, each ally takes 1 less damage for each other ally it's nearby", re: /^until your next turn, each ally takes 1 less damage for each other ally it'?s nearby\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'shieldWall', who: 'controller' }] : null) },
  { id: 'kiss-judas', label: "This turn, attacks against target Avatar can't be defended and you draw a card whenever they are attacked", re: /^this turn, attacks against target avatar can'?t be defended and you draw a card whenever they are attacked\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'grant', who: 'target', only: 'avatar', range: 'any', keyword: 'Betrayed', until: 'turn' }] : null) },
  { id: 'infiltrate', label: 'Target enemy minion gains Stealth and taps. You control it until it no longer has Stealth', re: /^target enemy minion gains stealth and taps\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'infiltrate', who: 'target', only: 'enemyMinion', range: 'any' }] : null) },
  { id: 'infiltrate-2', label: 'You control it until it no longer has Stealth', re: /^you control it until it no longer has stealth\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'powerwish', label: 'Each Avatar sacrifices all of their minions, permanently gaining +1 power for each', re: /^each avatar sacrifices all of their minions, permanently gaining \+(\d+) power for each\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'powerwish', who: 'controller', n: +m[1] }] : null) },
  { id: 'witch', label: 'Curse target Avatar, choose one …', re: new RegExp(`^curse target avatar, choose one: their spells cost ${MANA} more to cast on their next turn, they lose (\\d+) life, or they have -(\\d+) power until your next turn\\.$`, 'i'),
    build: (m, on) => { if (on === 'static') return null; const g = --altGroup; return [{ op: 'costMod', who: 'target', only: 'avatar', range: 'any', costMod: { whose: 'target', theirTurn: true, n: -manaOf(m[1]) }, alt: { at: g, opt: 0 } }, { op: 'loseLife', who: 'target', only: 'avatar', range: 'any', n: +m[2], alt: { at: g, opt: 1 } }, { op: 'buff', who: 'target', only: 'avatar', range: 'any', atk: -+m[3], def: 0, until: 'next', alt: { at: g, opt: 2 } }]; } },
  { id: 'setup-rule', label: 'A setup or deck-building rule (applied when the game is set up)', re: /^(?:start the game with \d+ spells in hand|draw no sites during setup|your atlas can'?t contain duplicates|your spellbook and atlas can only contain matching pairs of uniques and you start with only two spells and two sites in hand|you have no atlas, but your spellbook may contain sites, and you start with seven cards|play a site)\.$/i, build: (_m, on, type) => (type === 'Avatar' ? [] : null) },
  { id: 'corruptor', label: 'Your Beasts are Monsters, your Mortals are Undead, and your Angels are Demons', re: /^your (\w+) are (\w+), your (\w+) are (\w+), and your (\w+) are (\w+)\.$/i,
    build: (m, on) => { const pairs = [[m[1], m[2]], [m[3], m[4]], [m[5], m[6]]].map(([a, b]) => [subOf(a), subOf(b)]); return on === 'static' && pairs.every(([a, b]) => a && b) ? pairs.map(([a, b]) => ({ op: 'grant' as const, who: 'allyMinions' as const, sub: [a!], rawSub: true, keyword: 'Also ' + b, until: 'permanent' as const })) : null; } },
  { id: 'go-there', label: 'You may teleport there', re: /^teleport there\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'goThere', who: 'controller', refCell: true }] : null) },
  { id: 'fly-unit', label: 'Fly a unit atop it to a nearby site', re: /^fly a unit atop it to a nearby site\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'fly', who: 'target', range: 'here', targets: false }] : null) },
  { id: 'pathfind', label: 'If able, play the topmost site of your atlas to an adjacent location and move there', re: /^play the topmost site of your atlas to an adjacent location and move there\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'pathfind', who: 'atTarget', range: 'adjacent', targets: false }] : null) },
  { id: 'bearer-ignores-sites', label: 'Bearer ignores site abilities', re: /^bearer ignores site abilities\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'bearer', keyword: 'Protected from sites', until: 'permanent' }] : null) },
  { id: 'edges-connected', label: 'Opposite edges of the realm are connected', re: /^opposite edges of the realm are connected\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'allMinions', keyword: 'Wraps all edges', until: 'permanent' }, { op: 'grant', who: 'allAvatars', keyword: 'Wraps all edges', until: 'permanent' }] : null) },
  { id: 'control-until-bearer', label: 'Gain control of … until bearer leaves the realm', re: /^gain control of (.+?) until bearer leaves the realm\.$/i, build: (m, on) => { const v = minionOnly(nounPhrase(m[1], 'minion')); return v && on !== 'static' ? [{ op: 'control', ...v, until: 'permanent', byBearer: true } as Omit<Effect, 'on'>] : null; } },
  { id: 'wiccan', label: 'This turn, bearer gains Spellcaster and their spells require no threshold', re: /^this turn, bearer gains spellcaster and their spells require no threshold\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'grant', who: 'bearer', keyword: 'Spellcaster', until: 'turn' }, { op: 'costMod', who: 'controller', costMod: { whose: 'you', thisTurn: true, byBearer: true, noThreshold: true } }] : null) },
  { id: 'play-top-adjacent', label: 'Play your top site to an adjacent void or Rubble', re: /^play your top site to an adjacent void or rubble\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'pathfind', who: 'atTarget', range: 'adjacent', targets: false, stay: true } as Omit<Effect, 'on'>] : null) },
  { id: 'juggernaut', label: 'This taps and moves to an adjacent location', re: /^this taps and moves to an adjacent location\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'tap', who: 'self' }, { op: 'stepSelf', who: 'atTarget', range: 'adjacent', targets: false }] : null) },
  { id: 'kill-others-there', label: 'Kill all other minions there', re: /^kill all other minions there\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'destroy', who: 'unitsHere', only: 'minion', other: true }] : null) },
  { id: 'pendulum', label: 'This kills all minions at its current location and another adjacent location of that player\'s choice', re: /^this kills all minions at its current location and another adjacent location of that player'?s choice\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'destroy', who: 'unitsHere', only: 'minion' }, { op: 'destroy', who: 'atTarget', range: 'adjacent', notHere: true, only: 'minion', chooser: 'active' }] : null) },
  { id: 'draw-from-collection', label: 'Draw a card from your collection', re: /^draw a card from your collection\.$/i, build: (_m, on) => (on !== 'static' ? [pickFx({ zones: ['collection'], take: 1, to: 'hand' }, false)] : null) },
  { id: 'become-copy', label: 'May be summoned as a basic copy of a nearby minion', re: /^may be summoned as a basic copy of a nearby minion\.$/i,
    build: (_m, on) => { if (on !== 'static') return null; const v = nounPhrase('target nearby minion', 'minion'); return v ? [{ op: 'becomeCopy', ...v, until: 'permanent', trigger: 'genesis' } as Omit<Effect, 'on'>] : null; } },
  { id: 'become-copy', label: 'This becomes a copy of that minion until your next turn', re: /^this becomes a copy of that minion until your next turn\.$/i, build: (_m, on) => (on === 'activated' ? [{ op: 'becomeCopy', who: 'self' }] : null) },
  { id: 'catapult', label: "Deal damage equal to the banished minion's power to each unit at target location up to three steps away", re: /^deal damage equal to the banished minion'?s power to each unit at target location up to three steps away\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'damage', who: 'atTarget', range: 'three', n: 1, amount: 'pickedPower' }] : null) },
  { id: 'private-draw', label: 'Draws a spell which only it can cast', re: /^(?:this (?:omphalos )?draws a spell, which only it can cast|(?:this )?draws (?:his|her|its) own spell, which only (?:he|she|it) can cast|this draws (?:his|her|its) own hand of (\w+) spells, which only (?:he|she|it) can cast)\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'privateDraw', who: 'self', n: m[1] ? WORDNUM[m[1].toLowerCase()] ?? 3 : 1 }] : null) },
  { id: 'private-draw-other', label: 'Choose another allied minion. They draw a spell, which only they can cast', re: /^choose another allied minion\.$/i, build: (_m, on, type) => (on === 'genesis' && type === 'Minion' ? [{ op: 'privateDraw', who: 'target', only: 'allyMinion', other: true, range: 'any', targets: false, n: 1 }] : null) },
  { id: 'private-draw-other-2', label: 'They draw a spell, which only they can cast', re: /^they draw a spell, which only they can cast\.$/i, build: (_m, on) => (on === 'genesis' ? [] : null) },
  { id: 'omphalos-here', label: 'Minions it casts must be summoned here', re: /^minions it casts must be summoned here\.$/i, build: (_m, on, type) => (type === 'Artifact' ? [] : null) },
  { id: 'cage', label: 'Lock all minions with 2 or less power in this cage, tapped and disabled', re: /^lock all minions with (\d+) or less power in this cage, tapped and disabled\.$/i, build: (m, on) => (on === 'genesis' ? [{ op: 'cage', who: 'unitsHere', only: 'minion', n: +m[1] }] : null) },
  { id: 'wrap-tb', label: 'Allied units (here) can move as if the top and bottom edges of the realm were connected', re: /^(allied units here|allies) can move as if the top and bottom edges of the realm were connected\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'grant', who: /here/i.test(m[1]) ? 'alliesHere' : 'allyUnits', keyword: 'Wraps top and bottom', until: 'permanent' }] : null) },
  { id: 'edge-row-power', label: 'Other allies occupying sites there have +N power', re: /^other allies occupying sites there have \+(\d+) power\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'buff', who: 'allyUnits', other: true, atk: +m[1], def: +m[1], until: 'permanent', edgeRows: true }] : null) },
  { id: 'control-here-until-leaves', label: 'Gain control of all tapped minions here until this leaves the realm', re: /^gain control of all tapped minions here until this leaves the realm\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'control', who: 'unitsHere', only: 'minion', tappedOnly: true, until: 'permanent', bySelf: true }] : null) },
  { id: 'flood-all', label: 'Permanently flood the entire realm, including voids', re: /^permanently flood the entire realm, including voids\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'floodAll', who: 'controller' }] : null) },
  { id: 'freeze-here', label: 'Freeze this site and other minions here', re: /^freeze this site and other minions here\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'freezeHere', who: 'unitsHere', only: 'minion', other: true }] : null) },
  { id: 'freeze-here-2', label: "They're disabled until this leaves the realm", re: /^they'?re disabled until this leaves the realm\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'poachers', label: 'Search a spellbook for up to three Beasts, banish them, then shuffle', re: /^search a spellbook for up to (\w+) (\w+?)s, banish them, then shuffle\.$/i, build: (m, on) => (on !== 'static' ? [pickFx({ zones: ['oppSpellbook', 'spellbook'], take: WORDNUM[m[1].toLowerCase()] ?? 3, filter: { sub: [cap(m[2])] }, to: 'banish', shuffle: true }, true)] : null) },
  { id: 'gall', label: 'Look at a collection and banish three cards from it', re: /^look at a collection and banish (\w+) cards from it\.$/i, build: (m, on) => (on !== 'static' ? [pickFx({ zones: ['oppCollection', 'collection'], take: WORDNUM[m[1].toLowerCase()] ?? 3, to: 'banish' }, false)] : null) },
  { id: 'locusts', label: 'If no new copies have been summoned this turn, summon a tapped copy of this nearby', re: /^if no new (?:this|\w+) have been summoned this turn, summon a tapped copy of this nearby\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'locusts', who: 'atTarget', range: 'nearby', targets: false }] : null) },
  { id: 'void-site', label: "This may banish an adjacent site, unless there's an Avatar there", re: /^this may banish an adjacent site, unless there'?s an avatar there\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'voidSite', who: 'atTarget', range: 'adjacent', targets: false, optional: true }] : null) },
  { id: 'resummon', label: 'Resummon this beneath your starting square', re: /^resummon this beneath your starting square\.$/i, build: (_m, on) => (on === 'deathrite' ? [{ op: 'resummon', who: 'controller' }] : null) },
  { id: 'resummon-2', label: 'If it dies again this turn, banish it instead', re: /^if (?:he|she|it|this) dies again this turn, banish (?:him|her|it|this) instead\.$/i, build: (_m, on) => (on === 'deathrite' ? [] : null) },
  { id: 'harpoon', label: 'Deal N damage to target minion above or below an adjacent water site and pull it here', re: /^deal (\d+) damage to target minion above or below an adjacent water site and pull (?:that minion|it) to (?:this location|the caster'?s location)\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'harpoon', who: 'controller', n: +m[1] }] : null) },
  { id: 'throw-ally', label: 'This may throw a weaker ally here through the air to a nearby location', re: /^(?:this may )?throw a weaker ally here through the air to a nearby location\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'throwAlly', who: 'target', only: 'allyMinion', range: 'here', targets: false, other: true }] : null) },
  { id: 'companion', label: 'Choose an allied Beast', re: /^choose an allied beast\.$/i, build: (_m, on) => (on === 'genesis' ? [{ op: 'companion', who: 'target', only: 'allyMinion', sub: ['Beast'], rawSub: true, range: 'any', targets: false }] : null) },
  { id: 'companion-power', label: 'This and its Beast companion have +N power while adjacent to each other', re: /^this and (?:his|her|its) beast companion have \+(\d+) power while adjacent to each other\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'buff', who: 'allyUnits', atk: +m[1], def: +m[1], until: 'permanent', companion: true }] : null) },
  { id: 'lady', label: "You may summon a Mortal or artifact from your cemetery to this's location", re: /^you may summon a mortal or artifact from your cemetery to (?:lady of )?this'?s? location\.$/i, build: (_m, on) => (on !== 'static' ? [pickFx({ zones: ['cemetery'], take: 1, filter: { anyOf: [{ sub: ['Mortal'] }, { type: ['Artifact'] }] }, to: 'summon', where: 'here' }, true)] : null) },
  { id: 'lady-2', label: "If you do, shuffle this into its owner's spellbook", re: /^if you do, shuffle (?:her|him|it|this) into (?:her|his|its) owner'?s spellbook\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'shuffleSelf', who: 'self', ifPrev: true }] : null) },
  { id: 'scavenge', label: 'Conjure a broken artifact to this location', re: /^conjure a broken artifact to this location\.$/i, build: (_m, on) => (on !== 'static' ? [pickFx({ zones: ['cemetery'], take: 1, filter: { type: ['Artifact'] }, to: 'summon', where: 'here' }, false)] : null) },
  { id: 'linger', label: 'It has "Deathrite → Summon a Skeleton token to this site."', re: /^it has [“"]deathrite\s*→\s*summon a skeleton token to this site\.?[”"]\.?$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'linger', who: 'controller' }] : null) },
  { id: 'keeper', label: "They can't die while nearby", re: /^they can'?t die while nearby\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'ward2', who: 'controller' }] : null) },
  { id: 'tie', label: 'It is banished if this ever leaves the realm', re: /^the \w+ is banished if this ever leaves? the realm\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'tie', who: 'controller' }] : null) },
  { id: 'horror', label: 'Summon each other dead Voidwalk minion to a nearby site or void', re: /^summon each other dead voidwalk minion to a nearby site or void\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'horror', who: 'controller' }] : null) },
  { id: 'angler', label: 'If this is submerged, force each enemy minion atop adjacent sites to take a step toward this one', re: /^if this is submerged, force each enemy minion atop adjacent sites to take a step toward this one\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'angler', who: 'controller' }] : null) },
  { id: 'xera', label: 'You may choose three of your dead minions. Banish two to return the remaining one to hand', re: /^you may choose three of your dead minions\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'xera', who: 'controller', optional: true }] : null) },
  { id: 'xera-2', label: 'Banish two to return the remaining one to hand', re: /^banish two to return the remaining one to hand\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'drag-in', label: 'Drags in target adjacent unit and may strike it when it arrives', re: /^drags? in target adjacent unit and may strike it when it arrives\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'dragIn', who: 'target', range: 'adjacent' }] : null) },
  { id: 'reap', label: 'Banish that minion and all copies', re: /^banish that minion and all copies\.$/i, build: (_m, on) => (on === 'kills' ? [{ op: 'reap', who: 'controller' }] : null) },
  { id: 'reap-2', label: "Search its owner's cemetery, hand, and spellbook and banish any copies", re: /^search its owner'?s cemetery, hand, and spellbook and banish any copies\.$/i, build: (_m, on) => (on === 'kills' ? [] : null) },
  { id: 'reap-3', label: 'They shuffle', re: /^they shuffle\.$/i, build: (_m, on) => (on === 'kills' ? [] : null) },
  { id: 'name-spell', label: 'Name a spell', re: /^name a spell\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'nameSpell', who: 'controller' }] : null) },
  { id: 'name-spell-2', label: "Spells with that name can't be cast until your next turn", re: /^spells with that name can[’']t be cast until your next turn\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'banName', who: 'controller' }] : null) },
  { id: 'feast', label: "Search an opponent's hand, spellbook and cemetery for cards with that name, and banish them", re: /^search an opponent'?s hand, spellbook and cemetery for cards with that name, and banish them\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'feast', who: 'controller' }] : null) },
  { id: 'they-shuffle', label: 'They shuffle', re: /^they shuffle\.$/i, build: (_m, on) => (on === 'cast' ? [] : null) },
  { id: 'link-body', label: 'This turn, your units can move between any sites in a chosen body of water / span of land as if they were adjacent', re: /^this turn, your units can move between any sites in a chosen (body of water|span of land) as if they were adjacent\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'link', who: 'atTarget', range: 'any', targets: false, linkOf: /water/i.test(m[1]) ? 'water' : 'land' }] : null) },
  { id: 'link-pair', label: 'Choose two different sites', re: /^choose two different sites\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'link', who: 'controller', linkOf: 'pair' }] : null) },
  { id: 'link-pair-2', label: 'This turn, units can move between them as if they were adjacent', re: /^this turn, units can move between them as if they were adjacent\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'harvest', label: 'Summon A and B from your collection to an allied site', re: /^summon (\w+) and (\w+) (\w+) from your collection to an allied site\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'harvest', who: 'atTarget', range: 'any', targets: false, cardNames: [`${m[1]} ${m[3]}`, `${m[2]} ${m[3]}`] }] : null) },
  { id: 'urge', label: 'An ally flies to target weaker minion and strikes it upon arrival', re: /^an ally flies to target weaker minion and strikes it(?: upon arrival)?\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'urge', who: 'target', only: 'minion', range: 'any' }] : null) },
  { id: 'tempt', label: 'An ally tempts an enemy minion at a nearby site into taking a step closer', re: /^an ally tempts an enemy minion at a nearby site into taking a step closer\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'tempt', who: 'target', only: 'enemyMinion', range: 'any', targets: false }] : null) },
  { id: 'joust', label: "An ally targets an enemy they're adjacent to, then they both take a step to swap places", re: /^an ally targets an enemy they[’']re adjacent to, then they both take a step to swap places\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'joust', who: 'target', only: 'enemy', range: 'any' }] : null) },
  { id: 'joust-2', label: 'If they pass each other, they fight', re: /^if they pass each other, they fight\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'shatter-strike', label: "An ally targets an enemy adjacent to them, destroying an artifact they're carrying and then striking them", re: /^an ally targets an enemy adjacent to them, destroying an artifact they[’']re carrying and then striking them\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'shatter', who: 'target', only: 'enemy', range: 'any' }] : null) },
  { id: 'backstab', label: 'Target minion moves to an adjacent location, if needed, to strike another target tapped minion there', re: /^target minion moves to an adjacent location, if needed, to strike another target tapped minion there\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'backstab', who: 'target', only: 'minion', range: 'any' }] : null) },
  { id: 'slide-unit', label: 'Slide an ally or disabled enemy as far as possible in a cardinal direction', re: /^slide an ally or disabled enemy as far as possible in a cardinal direction\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'slideUnit', who: 'target', range: 'any', targets: false }] : null) },
  { id: 'pact', label: 'Sacrifice the caster or lose half your life, rounding up', re: /^sacrifice the caster or lose half your life, rounding up\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'pact', who: 'controller' }] : null) },
  { id: 'if-you-do-draw', label: 'If you do, draw N cards', re: /^if you do, draw (\w+) cards\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'draw', who: 'controller', n: WORDNUM[m[1].toLowerCase()] ?? +m[1], ifPrev: true }] : null) },
  { id: 'snatch-elsewhere', label: 'This snatches an artifact from elsewhere into its hands', re: /^this snatches an artifact from elsewhere into (?:his|her|its) hands\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'snatch', who: 'object', kinds: ['artifact'], range: 'any' }] : null) },
  { id: 'hurl', label: 'This throws an artifact it carries at target adjacent unit', re: /^this throws an artifact (?:he|she|it) carries at target adjacent unit\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'hurl', who: 'target', range: 'adjacent' }] : null) },
  { id: 'hurl-2', label: "It takes damage equal to the artifact's mana cost", re: /^it takes damage equal to the artifact'?s mana cost\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'steal', label: 'Steal an artifact out of the hands of another target unit here, and stay Stealthed', re: /^steal an artifact out of the hands of another target unit here, and stay stealthed\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'steal', who: 'target', range: 'here', other: true }] : null) },
  { id: 'swap-two', label: 'Swap two nearby empty sites', re: /^swap two nearby empty sites\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'swapTwo', who: 'controller' }] : null) },
  { id: 'legacy', label: 'Shuffle any number of Unique cards from your cemetery into your decks', re: /^shuffle any number of unique cards from your cemetery into your decks\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'legacy', who: 'controller' }] : null) },
  { id: 'return-nature', label: 'Return up to three cards from a cemetery to the bottom of their decks', re: /^return up to (\w+) cards from a cemetery to the bottom of their decks\.$/i, build: (m, on) => (on !== 'static' ? [pickFx({ zones: ['anyCemetery'], take: WORDNUM[m[1].toLowerCase()] ?? 3, to: 'bottom' }, true)] : null) },
  { id: 'replicate', label: 'Conjure a copy of an artifact carried by the caster', re: /^conjure a copy of an artifact carried by the caster\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'replicate', who: 'controller' }] : null) },
  { id: 'scorch', label: 'Choose any number of sites you control', re: /^choose any number of sites you control\.$/i, build: (_m, on) => (on === 'cast' ? [{ op: 'scorch', who: 'controller' }] : null) },
  { id: 'scorch-2', label: 'Destroy each of those sites and everything there', re: /^destroy each of those sites and everything there\.$/i, build: (_m, on) => (on === 'cast' ? [] : null) },
  { id: 'possess', label: 'During their next turn, each player is controlled by the previous one', re: /^during their next turn, each player is controlled by the previous one\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'possess', who: 'controller' }] : null) },
  { id: 'band', label: 'Each differently named Undead and Instrument nearby joins the band to play', re: /^each differently named undead and instrument nearby joins the band to play\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'band', who: 'controller' }] : null) },
  { id: 'band-2', label: 'Draw a card for each', re: /^draw a card for each\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'blasphemy', label: 'Each minion deals 1 damage to its site, destroys an artifact there, then taps', re: /^each minion deals (\d+) damage to its site, destroys an artifact there, then taps\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'blasphemy', who: 'controller', n: +m[1] }] : null) },
  { id: 'blasphemy-2', label: "They don't untap the next time they would", re: /^they don[’']t untap the next time they would\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'knighthood', label: 'If you control an Ordinary Mortal, you may summon a Knight, Sir, or Dame from your hand to their location', re: /^if you control an ordinary mortal, you may summon a knight, sir, or dame from your hand to their location\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'knight', who: 'controller', optional: true }] : null) },
  { id: 'accuse', label: 'Target opponent reveals their hand and banishes a card', re: /^target opponent reveals their hand and banishes a card\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'accuse', who: 'controller' }] : null) },
  { id: 'accuse-2', label: 'If any of their cards or allies are Evil, you may choose which', re: /^if any of their cards or allies are evil, you may choose which\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'settle', label: 'Reveal and play your topmost site to an adjacent void or Rubble', re: /^reveal and play your topmost site to an adjacent void or rubble\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'pathfind', who: 'atTarget', range: 'adjacent', targets: false, stay: true, settle: true } as Omit<Effect, 'on'>] : null) },
  { id: 'settle-2', label: 'This moves there and loses this ability', re: /^this moves? there and loses? this ability\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'wedding', label: 'Provides no mana, but if Arthur and Guinevere start your turn here, you win', re: /^provides no mana, but if arthur and guinevere start your turn here, you win\.$/i, build: (_m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'provide', who: 'controller', n: 0, barren: 'mana' }, { op: 'grant', who: 'self', keyword: 'Wedding', until: 'permanent' }] : null) },
  { id: 'battlefield', label: 'Conjure a broken Weapon or Armor here', re: /^conjure a broken weapon or armor here\.$/i, build: (_m, on) => (on !== 'static' ? [pickFx({ zones: ['cemetery'], take: 1, filter: { type: ['Artifact'], anyOf: [{ sub: ['Weapon'] }, { sub: ['Armor'] }] }, to: 'summon', where: 'here' }, false)] : null) },
  { id: 'lure-here', label: 'Lure an adjacent minion to step here', re: /^lure an adjacent minion to step here\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'teleport', who: 'target', only: 'minion', range: 'adjacent', targets: false, move: 'step', dest: 'toward' }] : null) },
  { id: 'sphinx', label: 'Banish two identical spells from cemeteries to draw a spell', re: /^banish two identical spells from cemeteries to draw a spell\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'sphinx', who: 'controller', optional: true }] : null) },
  { id: 'ram', label: 'Destroy target adjacent Wall or Monument', re: /^destroy target adjacent wall or monument\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'ram', who: 'object', kinds: ['artifact', 'aura'], range: 'adjacent' }] : null) },
  { id: 'sentinel', label: "This deals N damage to each unit at the adjacent location it's facing, then rotates 90 degrees clockwise", re: /^this deals (\d+) damage to each unit at the adjacent location it'?s facing, then rotates 90 degrees clockwise\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'sentinel', who: 'controller', n: +m[1] }] : null) },
  { id: 'gains-dead-power', label: 'This permanently gains its power', re: /^this permanently gains its power\.$/i, build: (_m, on) => (on === 'dies' ? [{ op: 'buff', who: 'self', atk: 1, def: 1, amount: 'deadPower', until: 'permanent' }] : null) },
  { id: 'drops-everything', label: "It drops everything it's carrying", re: /^it drops everything it'?s carrying\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'dropAll', who: 'target', ref: true }] : null) },
  // ---- damage on its way: doubled, capped, raised, sent elsewhere
  { id: 'dmg-harp', label: 'Strike damage and life loss caused by nearby units is reduced to N', re: /^strike damage and life loss caused by nearby units is reduced to (\d+)\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', dmg: { scope: 'fromNearby', kind: 'strike', cap: +m[1] } }, { op: 'grant', who: 'self', keyword: 'Caps life loss by nearby units', n: +m[1], until: 'permanent' }] : null) },
  { id: 'dmg-pipes', label: 'Damage caused by nearby units is increased to N', re: /^damage caused by nearby units is increased to (\d+)\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', dmg: { scope: 'fromNearby', floor: +m[1] } }] : null) },
  { id: 'dmg-prophet', label: 'Nearby units take double damage, except from strikes', re: /^nearby units take double damage, except from strikes\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', dmg: { scope: 'toNearby', kind: 'nonStrike', mult: 2 } }] : null) },
  { id: 'dmg-mask', label: 'Nearby strikes against units deal double damage', re: /^nearby strikes against units deal double damage\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', dmg: { scope: 'struckNearby', kind: 'strike', mult: 2 } }] : null) },
  { id: 'must-attack', label: 'Whenever a nearby minion can attack, it must', re: /^whenever a nearby minion can attack, it must\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Nearby minions must attack', until: 'permanent' }] : null) },
  { id: 'dmg-guisarme', label: 'Bearer takes and deals double strike damage against units', re: /^bearer takes and deals double strike damage against units\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', dmg: { scope: 'bearerDeals', kind: 'strike', mult: 2 } }, { op: 'castRule', who: 'controller', dmg: { scope: 'bearerTakes', kind: 'strike', mult: 2 } }] : null) },
  { id: 'flaming-sword', label: 'Bearer has +N power, and its strikes splash full damage', re: /^bearer has \+(\d+) power, and its strikes splash full damage to each other enemy at a struck unit'?s location\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'buff', who: 'bearer', atk: +m[1], def: +m[1], until: 'permanent' }, { op: 'grant', who: 'bearer', keyword: 'Strikes splash', until: 'permanent' }] : null) },
  { id: 'crit', label: 'The next time an ally strikes a unit this turn, it deals double damage', re: /^the next time an ally strikes a unit this turn, it deals double damage\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'crit', who: 'controller' }] : null) },
  { id: 'no-ranged-dmg', label: 'Takes no damage from ranged strikes', re: /^this takes no damage from ranged strikes\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', dmg: { scope: 'selfTakes', kind: 'ranged', zero: true } }] : null) },
  { id: 'helmet', label: 'If bearer would take strike damage, prevent it and return this to hand', re: /^if bearer would take strike damage, prevent it and return this(?: helmet)? to (?:its owner'?s )?hand\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Helmet', until: 'permanent' }] : null) },
  { id: 'aegis', label: 'If bearer is a minion and would die, instead fully heal it and banish this', re: /^if bearer is a minion and would die, instead fully heal it and banish this\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Aegis', until: 'permanent' }] : null) },
  { id: 'iseult', label: 'If another nearby allied minion would die, return it to hand', re: /^if another nearby allied minion would die, return it to hand\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Saves nearby allies', until: 'permanent' }] : null) },
  { id: 'hemogolem', label: "Damage dealt by its strikes heals you, but damage it takes is dealt to you as well", re: /^damage dealt to units by this'?s? strikes heals you, but damage it takes is dealt to you as well\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Strike damage heals you', until: 'permanent' }, { op: 'grant', who: 'self', keyword: 'Shares its damage', until: 'permanent' }] : null) },
  { id: 'bodyguard', label: 'If a nearby Avatar or royalty would take damage, this may take that damage instead', re: /^if a nearby avatar or royalty would take damage, this may take that damage instead\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Bodyguard', until: 'permanent' }] : null) },
  { id: 'lance-artifact', label: "Bearer's next strike against units deals +1 damage and strikes first, then this breaks", re: /^bearer'?s next strike against units deals \+1 damage and strikes first, then (?:this|lance) breaks\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Lance artifact', until: 'permanent' }] : null) },
  { id: 'enemies-drop', label: 'Enemies drop their artifacts', re: /^enemies drop their artifacts\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'dropAll', who: 'enemyUnits' }] : null) },
  { id: 'allies-strike-first', label: 'Allied units strike first this turn', re: /^allied units strike first this turn\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'grant', who: 'allyUnits', keyword: 'Strikes first', until: 'turn' }] : null) },
  { id: 'plate-whale', label: 'Bearer is immobile if it has less than N power', re: /^bearer is immobile if it has less than (\d+) power\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'bearer', keyword: 'Immobile', until: 'permanent', when: { k: 'bearerPower', cmp: 'lt', n: +m[1] } }] : null) },
  { id: 'plate-whale-2', label: 'If it has more than N power, prevent the first instance of damage it would take each turn', re: /^if it has more than (\d+) power, prevent the first instance of damage it would take each turn\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'bearer', keyword: 'Prevent first damage each turn', until: 'permanent', when: { k: 'bearerPower', cmp: 'gt', n: +m[1] } }] : null) },
  { id: 'crown-victor', label: "Bearer has +N power if they've ever killed a minion", re: /^bearer has \+(\d+) power if they'?ve ever killed a minion\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'buff', who: 'bearer', atk: +m[1], def: +m[1], until: 'permanent', when: { k: 'bearerKilled' } }] : null) },
  { id: 'excalibur', label: 'Bearer has +1 power for each of their elements', re: /^bearer has \+(\d+) power for each of their elements\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'buff', who: 'bearer', atk: +m[1], def: +m[1], until: 'permanent', per: { kind: 'bearerElements' } }] : null) },
  { id: 'excalibur-2', label: 'If they have all four, they are also immune to damage', re: /^if they have all four, they are also immune to damage\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'bearer', keyword: 'Immune to damage', until: 'permanent', when: { k: 'allElements' } }] : null) },
  { id: 'fourberie', label: 'Bearer minion takes no damage from units with N or more power, and is also a Faerie', re: /^bearer minion takes no damage from units with (\d+) or more power, and is also an? (\w+)\.$/i,
    build: (m, on) => { const sb = subOf(m[2]); return sb && on === 'static' ? [{ op: 'prevent', who: 'bearer', only: 'minion', fromMinPower: +m[1] }, { op: 'grant', who: 'bearer', only: 'minion', keyword: 'Also ' + sb, until: 'permanent' }] : null; } },
  { id: 'merlins-staff', label: "Bearer has Spellcaster and +1 power for each magic spell they've cast this turn", re: /^bearer has spellcaster and \+(\d+) power for each magic spell they'?ve cast this turn while holding this\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'bearer', keyword: 'Spellcaster', until: 'permanent' }, { op: 'buff', who: 'bearer', atk: +m[1], def: +m[1], until: 'permanent', per: { kind: 'bearerMagicCast' } }] : null) },
  { id: 'truesight', label: 'Bearer has Ranged and can see stealthed enemies', re: /^bearer has ranged and can see stealthed enemies\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'bearer', keyword: 'Ranged', until: 'permanent' }, { op: 'grant', who: 'bearer', keyword: 'Sees Stealth', until: 'permanent' }] : null) },
  { id: 'bearer-strikes-first', label: 'Bearer strikes first', re: /^bearer strikes first\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'bearer', keyword: 'Strikes first', until: 'permanent' }] : null) },
  { id: 'damage-for-life', label: 'Deal N damage to … to have you gain M life', re: /^deal (\d+) damage to (.+?) to (?:have you gain (\d+) life|heal you (\d+))\.$/i, build: (m, on) => { const v = nounPhrase(m[2]); return v && on !== 'static' ? [{ op: 'damage', ...v, n: +m[1] }, { op: 'heal', who: 'controller', n: +(m[3] ?? m[4]), ifPrev: true }] : null; } },
  { id: 'nearby-ordinary-allies', label: 'Nearby Ordinary allies have +N power', re: /^nearby ordinary allies have \+(\d+) power\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'buff', who: 'alliesNearby', atk: +m[1], def: +m[1], until: 'permanent', rarityOnly: 'Ordinary', fromBearer: true } as Omit<Effect, 'on'>] : null) },
  { id: 'mill-offer', label: 'Its controller discards their topmost spell(s); you may cast them this turn, ignoring threshold', re: new RegExp(`^(?:its controller|the defending player) discards their topmost (?:(${Object.keys(WORDNUM).join('|')}) )?spells?\\.$`, 'i'),
    build: (m, on) => (on !== 'static' ? [{ op: 'millOffer', who: /^its/i.test(m[0]) ? 'subjectController' : 'opponent', n: m[1] ? WORDNUM[m[1].toLowerCase()] : 1 }] : null) },
  { id: 'mill-offer-2', label: 'You may cast that spell once this turn, ignoring threshold', re: /^you may cast (?:that spell|each of those spells) once this turn, ignoring threshold(?: requirements)?\.$/i, build: (_m, on) => (on !== 'static' ? [] : null) },
  { id: 'cast-top-here', label: 'You may cast … from the top of your spellbook here', re: new RegExp(`^(you|players) may cast (.+?) from the top of (?:your|their) spellbook here(?: for ${MANA} less)?\\.$`, 'i'),
    build: (m, on) => { const k = spellKind(m[2]); return k && on === 'static' ? [{ op: 'castRule', who: 'controller', castTop: { ...k, who: /^you$/i.test(m[1]) ? 'you' : 'anyone', here: true, ...(m[3] ? { less: manaOf(m[3]) } : {}) } }] : null; } },
  { id: 'look-next', label: 'Any time during your turn, you may look at your next spell', re: /^any time during your turn, you may look at your next spell\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Shows its controller their next spell', until: 'permanent' }] : null) },
  { id: 'top-revealed', label: 'Players play with the top card of their spellbook revealed', re: /^players play with the top card of their spellbook revealed\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Top spells are revealed', until: 'permanent' }] : null) },
  { id: 'throw-kill', label: 'Throw this at any minion anywhere; it teleports there and kills it', re: /^throw this at any minion anywhere\.$/i, build: (_m, on, type) => (type === 'Artifact' && on !== 'static' ? [{ op: 'throwSelf', who: 'target', only: 'minion', range: 'any', targets: false }] : null) },
  { id: 'throw-kill-2', label: "It teleports to that minion's location and kills it", re: /^it teleports to that minion'?s location and kills it\.$/i, build: (_m, on, type) => (type === 'Artifact' && on !== 'static' ? [] : null) },
  { id: 'it-untaps', label: 'It untaps', re: /^it untaps\.$/i, build: (_m, on, type) => (on !== 'static' ? [{ op: 'untap', who: type === 'Artifact' ? 'bearer' : 'self' }] : null) },
  { id: 'city-glass', label: 'Provides N instead but is destroyed when damaged', re: new RegExp(`^provides ${MANA} instead but is destroyed when damaged\\.$`, 'i'), build: (m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'provide', who: 'controller', n: manaOf(m[1]) - 1 }, { op: 'grant', who: 'self', keyword: 'Destroyed when damaged', until: 'permanent' }] : null) },
  { id: 'city-plenty', label: 'Provides N instead but also provides M for your opponent', re: new RegExp(`^provides ${MANA} instead but also provides ${MANA} for your opponent\\.$`, 'i'), build: (m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'provide', who: 'controller', n: manaOf(m[1]) - 1 }, { op: 'provide', who: 'controller', n: manaOf(m[2]), forOpponent: true }] : null) },
  { id: 'city-souls', label: 'Provides N instead but enemies can redirect damage dealt to this site to any unit', re: new RegExp(`^provides ${MANA} instead but enemies can redirect damage dealt to this site to any unit\\.$`, 'i'), build: (m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'provide', who: 'controller', n: manaOf(m[1]) - 1 }, { op: 'grant', who: 'self', keyword: 'Enemies may redirect its damage', until: 'permanent' }] : null) },
  // ---- auras: where they go and what they do to their sites
  { id: 'aura-at', label: 'Conjure atop a single site / a border / a void square', re: /^conjure(?: this)? (?:(atop an elite or unique site)|(atop an ordinary or exceptional site)|(to a single site)(, destroying it)?|(to a single void square)(, playing your top site there)?|(atop a single site nearby)|(atop the border of (?:a site you control|an allied site)))\.$/i,
    build: (m, on, type) => (type === 'Aura' && on === 'static' ? [{ op: 'castRule', who: 'controller', auraAt: m[1] ? 'eliteSite' : m[2] ? 'plainSite' : m[3] ? 'site' : m[5] ? 'void' : m[7] ? 'siteNearby' : 'border' } as Omit<Effect, 'on'>,
      ...(m[4] ? [{ op: 'destroySite', who: 'siteHere', trigger: 'genesis' } as Omit<Effect, 'on'>] : []), ...(m[6] ? [{ op: 'playTop', who: 'controller', trigger: 'genesis' } as Omit<Effect, 'on'>] : [])] : null) },
  { id: 'ablaze', label: 'Destroy this site, minions atop it, and this', re: /^destroy this site,(?: and)? minions atop it, and this\.$/i,
    build: (_m, on, type) => (type === 'Aura' && on !== 'static' ? [{ op: 'destroy', who: 'affected', only: 'minion' }, { op: 'destroySite', who: 'siteHere' }, { op: 'dispel', who: 'self' }] : null) },
  { id: 'no-sites-here', label: "Sites can't be played here", re: /^sites can'?t be played here\.$/i, build: (_m, on, type) => (type === 'Aura' && on === 'static' ? [{ op: 'grant', who: 'affectedSites', keyword: 'No sites here', until: 'permanent' }] : null) },
  { id: 'site-doubled', label: 'This site provides double mana and threshold', re: /^this site provides double mana and threshold\.$/i, build: (_m, on, type) => (type === 'Aura' && on === 'static' ? [{ op: 'grant', who: 'affectedSites', keyword: 'Doubled', until: 'permanent' }] : null) },
  { id: 'sites-dry', label: "Affected sites aren't water sites, and provide no water threshold", re: /^affected sites aren'?t water sites, and provide no water threshold\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'affectedSites', keyword: 'Dry', until: 'permanent' }] : null) },
  { id: 'silence-affected-sites', label: 'Silence affected sites and artifacts there', re: /^silence affected sites( and artifacts there)?\.$/i, build: (m, on, type) => (type === 'Aura' && on === 'static' ? [{ op: 'grant', who: 'affectedSites', keyword: 'Silenced', until: 'permanent', ...(m[1] ? { artifactsToo: true } : {}) }] : null) },
  { id: 'wall-air', label: "Minions with Airborne or N or less power can't traverse this", re: /^minions with airborne or (\d+) or less power can'?t traverse this\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Wall: no small or Airborne minions', n: +m[1], until: 'permanent' }] : null) },
  { id: 'wall-thorns', label: 'Whenever an enemy traverses this wall on the ground, it takes N damage', re: /^whenever an enemy traverses this(?: wall)? on the ground, it takes (\d+) damage\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Wall: thorns', n: +m[1], until: 'permanent' }] : null) },
  { id: 'wall-fire', label: 'Whenever a unit passes through this, it takes N damage', re: /^whenever a unit passes through this, it takes (\d+) damage\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Wall: burns', n: +m[1], until: 'permanent' }] : null) },
  { id: 'wall-ice', label: "Units can't traverse this on the ground", re: /^units can'?t traverse this on the ground\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Wall: no ground crossing', until: 'permanent' }] : null) },
  { id: 'midsummer', label: 'Mortals here are disabled and each give +1 power to all Faeries here', re: /^(\w+) here are disabled and each give \+(\d+) power to all (\w+) here\.$/i,
    build: (m, on, type) => { const a = subOf(m[1]), b = subOf(m[3]); return a && b && type === 'Aura' && on === 'static' ? [{ op: 'grant', who: 'affected', only: 'minion', sub: [a], keyword: 'Disabled', until: 'permanent' }, { op: 'buff', who: 'affected', only: 'minion', sub: [b], atk: +m[2], def: +m[2], per: { kind: 'subHere', sub: a } }] : null; } },
  { id: 'dispel-without', label: 'Dispel if there are no … here', re: /^dispel if there are no (\w+) here\.$/i, build: (m, on, type) => { const a = subOf(m[1]); return a && type === 'Aura' && on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Needs kind here', sub: [a], until: 'permanent' }] : null; } },
  { id: 'dispel-if-attacked', label: 'Dispel if an affected site is successfully attacked', re: /^dispel if an affected site is successfully attacked\.$/i, build: (_m, on, type) => (type === 'Aura' && on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Dispel if an affected site is attacked', until: 'permanent' }] : null) },
  { id: 'rest-in-peace', label: 'Whenever a Spirit or Undead minion occupies affected land sites, burrow it', re: /^whenever an? (\w+) or (\w+) minion occupies affected land sites, burrow it\.$/i,
    build: (m, on, type) => { const a = subOf(m[1]), b = subOf(m[2]); return a && b && type === 'Aura' && on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Buries the restless', sub: [a, b], until: 'permanent' }] : null; } },
  { id: 'mortal-soil', label: 'Whenever an affected site takes damage, banish a minion from your cemetery to prevent it', re: /^whenever an affected site takes damage, banish a minion from your cemetery to prevent it\.$/i, build: (_m, on, type) => (type === 'Aura' && on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Soil guards sites', until: 'permanent' }] : null) },
  { id: 'mortal-soil-2', label: "If you can't, dispel this", re: /^if you can'?t, dispel this\.$/i, build: (_m, on, type) => (type === 'Aura' && on === 'static' ? [] : null) },
  { id: 'holds-avatars', label: "Avatars here can't leave, heal, or be defended", re: /^avatars here can'?t leave, heal, or be defended\.$/i, build: (_m, on, type) => (type === 'Aura' && on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Holds Avatars', until: 'permanent' }] : null) },
  { id: 'iron-bite', label: 'Each artifact here deals N damage to its bearer', re: /^each artifact here deals (\d+) damage to its bearer\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'ironBite', who: 'controller', n: +m[1] }] : null) },
  { id: 'attach-self', label: 'Attach this to a nearby minion', re: /^attach this to a nearby minion\.$/i, build: (_m, on, type) => (type === 'Artifact' && on !== 'static' ? [{ op: 'attachSelf', who: 'target', only: 'minion', range: 'nearby', targets: false, chooser: 'active' }] : null) },
  { id: 'invasion', label: 'Summon a token to each affected enemy site with no units', re: /^summon an? (foot soldier|skeleton|frog) token to each affected enemy site with no units\.$/i, build: (m, on, type) => (type === 'Aura' && on !== 'static' ? [{ op: 'summon', who: 'controller', token: m[1].replace(/\b\w/g, (c) => c.toUpperCase()), n: 1, places: 'affectedEnemyEmpty' }] : null) },
  { id: 'submerge-affected', label: 'Submerge all minions and artifacts atop affected sites', re: /^submerge all minions(?: and artifacts)? atop affected sites\.$/i, build: (_m, on, type) => (type === 'Aura' && on !== 'static' ? [{ op: 'sink', who: 'affected', only: 'minion', under: 'water' }] : null) },
  // ---- silence
  { id: 'silenced-affected', label: 'Minions occupying affected sites are silenced', re: /^minions occupying affected sites are silenced\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'affected', only: 'minion', keyword: 'Silenced', until: 'permanent' }] : null) },
  { id: 'silenced-nearby', label: 'Other nearby minions are silenced', re: /^(other )?(?:nearby minions|(minions nearby)) are silenced\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'unitsNearby', only: 'minion', keyword: 'Silenced', until: 'permanent', ...(m[1] ? { other: true } : {}), ...(m[2] ? { surface: true } : {}) }] : null) },
  { id: 'onslaught', label: "This turn, allies gain +N power, a keyword, and can't be immobilized, silenced, or disabled", re: new RegExp(`^this turn, allies gain \\+(\\d+) power, (${KW}), and can'?t be immobilized, silenced, or disabled\\.$`, 'i'),
    build: (m, on) => (on !== 'static' ? [{ op: 'buff', who: 'allyUnits', atk: +m[1], def: +m[1], until: 'turn' }, ...[GRANTABLE.find((g) => g.toLowerCase() === m[2].toLowerCase())!, "Can't be immobilized", "Can't be silenced", "Can't be disabled"].map((k) => ({ op: 'grant' as const, who: 'allyUnits' as const, keyword: k, until: 'turn' as const }))] : null) },
  { id: 'cast-any-minion', label: 'May be cast to any minion', re: /^may be (?:cast|conjured) to (?:any|target enemy) minion\.$/i, build: (_m, on, type) => (on === 'static' && type === 'Artifact' ? [{ op: 'castRule', who: 'controller', castWhere: 'anyMinion' }] : null) },
  { id: 'cast-any-carrier', label: 'May be cast into the hands of any unit already carrying an artifact to banish that artifact', re: /^may be cast into the hands of any unit already carrying an artifact to banish that artifact\.$/i, build: (_m, on, type) => (on === 'static' && type === 'Artifact' ? [{ op: 'castRule', who: 'controller', castWhere: 'anyCarrier' }] : null) },
  { id: 'cast-on-mortal', label: 'May be cast to any Mortal, silencing then killing them, without breaking Stealth', re: /^may be cast to any mortal, silencing then killing them, without breaking stealth\.$/i, build: (_m, on, type) => (on === 'static' && type === 'Minion' ? [{ op: 'castRule', who: 'controller', castWhere: 'onMortal' }] : null) },
  { id: 'bearer-silenced', label: "Bearer is silenced and can't drop this", re: /^bearer is silenced(, can'?t be modified otherwise,)? and can'?t drop this\.$/i,
    build: (m, on, type) => (on === 'static' && type === 'Artifact' ? [{ op: 'grant', who: 'bearer', keyword: 'Silenced', until: 'permanent' }, { op: 'grant', who: 'self', keyword: "Can't be dropped", until: 'permanent' }, ...(m[1] ? [{ op: 'grant' as const, who: 'bearer' as const, keyword: 'Unmodifiable otherwise', until: 'permanent' as const }] : [])] : null) },
  { id: 'site-in-front-silenced', label: 'The site directly in front is silenced', re: /^the site directly in front is silenced\.$/i, build: (_m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'grant', who: 'self', keyword: 'Silences the site in front', until: 'permanent' }] : null) },
  { id: 'sites-silenced-nearby', label: 'Sites are silenced while nearby', re: /^sites are silenced while nearby\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'affectedSites', keyword: 'Silenced', until: 'permanent' }] : null) },
  { id: 'minions-silenced-atop-nearby', label: 'Minions are silenced while atop nearby sites', re: /^minions are silenced while atop nearby sites\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'unitsNearby', only: 'minion', surface: true, keyword: 'Silenced', until: 'permanent' }] : null) },
  { id: 'mortals-become-beasts', label: 'Mortals in the realm become Beasts and are silenced', re: /^(\w+) in the realm become (\w+) and are silenced\.$/i,
    build: (m, on) => { const a = subOf(m[1]), b = subOf(m[2]); return a && b && on === 'static' ? [{ op: 'grant', who: 'allMinions', sub: [a], rawSub: true, keyword: 'Silenced', until: 'permanent' }, { op: 'grant', who: 'allMinions', sub: [a], rawSub: true, keyword: 'Becomes ' + b, until: 'permanent' }] : null; } },
  { id: 'silence-target', label: 'Silence target … this turn', re: new RegExp(`^silence (.+?)${UNTIL}\\.$`, 'i'), build: (m, on) => { const v = nounPhrase(m[1]); return v && on !== 'static' ? [{ op: 'grant', ...v, keyword: 'Silenced', until: until(m[2], on) }] : null; } },
  { id: 'tap-it', label: 'Tap it', re: /^tap (it|them)\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'tap', who: 'target', ref: true }] : null) },
  // ---- what spells cost, and who may cast what where
  { id: 'cost-nearby-caster', label: 'Spells cast by a nearby Spellcaster cost N more', re: new RegExp(`^spells cast by a nearby spellcaster cost ${MANA} (more|less)(?: to cast)?\\.$`, 'i'),
    build: (m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castCost: { n: (m[2].toLowerCase() === 'more' ? -1 : 1) * manaOf(m[1]), reach: 'nearbyCaster' } }] : null) },
  { id: 'cost-first-element', label: 'The first spell of each element cast by the bearer each turn costs N less', re: new RegExp(`^the first spell of each element cast by (?:the )?bearer each turn costs ${MANA} less\\.$`, 'i'),
    build: (m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castCost: { n: manaOf(m[1]), reach: 'bearer', first: 'element' } }] : null) },
  { id: 'bearer-casts-for', label: 'Bearer may cast … for N, ignoring threshold', re: new RegExp(`^(?:spellcaster )?bearer may cast (.+?) for ${MANA}, ignoring threshold\\.$`, 'i'),
    build: (m, on) => { const k = spellKind(m[1]); return k && on === 'static' ? [{ op: 'castRule', who: 'controller', castCost: { ...k, n: 0, set: manaOf(m[2]), reach: 'bearer' } }] : null; } },
  { id: 'cost-first-kind', label: 'The first … you cast each turn costs N less', re: new RegExp(`^the first (.+?) you cast each turn costs ${MANA} (less|more)\\.$`, 'i'),
    build: (m, on) => { const k = spellKind(m[1]); return k && on === 'static' ? [{ op: 'castRule', who: 'controller', castCost: { ...k, n: (m[3].toLowerCase() === 'more' ? -1 : 1) * manaOf(m[2]), reach: 'you', first: 'turn' } }] : null; } },
  { id: 'cast-to-here', label: 'Anyone / you may cast … here', re: new RegExp(`^(anyone|you|players|your opponent) (?:may|can) (?:cast|summon|conjure) (.+?) (here|to this site|to affected sites|to this void)(?:,? and (?:they )?(?:may do so )?(?:for )?(?:${MANA} less|(no threshold)))?( stealthed)?(, granting them voidwalk until they'?re no longer in the void)?\\.$`, 'i'),
    build: (m, on) => { const k = spellKind(m[2]); if (!k || on !== 'static') return null; const w = m[1].toLowerCase();
      return [{ op: 'castRule', who: 'controller', castTo: { ...k, who: w === 'you' ? 'you' : w === 'your opponent' ? 'opponent' : 'anyone', reach: /affected/i.test(m[3]) ? 'affected' : 'here', ...(m[4] ? { less: manaOf(m[4]) } : {}), ...(m[5] ? { noThreshold: true } : {}), ...(m[6] ? { stealth: true } : {}), ...(m[7] ? { voidwalk: true } : {}) } }]; } },
  { id: 'kinds-cast-here', label: '… cast to this site require no threshold and cost N less', re: new RegExp(`^(.+?) cast (?:to this site|here) require no threshold and cost ${MANA} less\\.$`, 'i'),
    build: (m, on) => { const k = spellKind(m[1]); return k && on === 'static' ? [{ op: 'castRule', who: 'controller', castCost: { ...k, n: manaOf(m[2]), reach: 'here', anyone: true, noThreshold: true } }] : null; } },
  { id: 'city-of-traitors', label: 'Provides N instead but your opponent can cast minions to this site Stealthed', re: new RegExp(`^provides ${MANA} instead but your opponent can cast minions to this site stealthed\\.$`, 'i'),
    build: (m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'provide', who: 'controller', n: manaOf(m[1]) - 1 }, { op: 'castRule', who: 'controller', castTo: { minion: true, who: 'opponent', reach: 'here', stealth: true } }] : null) },
  { id: 'no-summons-here', label: "Players can't summon minions to this site or the one in front of it", re: /^players can'?t summon minions to this site or to the one directly in front of it\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castTo: { minion: true, who: 'anyone', reach: 'here', block: 'hereAndFront' } }] : null) },
  { id: 'cast-for-zero', label: 'May be cast for (0)', re: /^may be cast for (?:\(0\)|⓪|0)\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', less2: 99 }] : null) },
  { id: 'opp-next-turn-cost', label: "On your opponent's next turn, their spells cost N more", re: new RegExp(`^on your opponent'?s next turn, their spells cost ${MANA} (more|less)(?: to cast)?\\.$`, 'i'),
    build: (m, on) => (on !== 'static' ? [{ op: 'costMod', who: 'controller', costMod: { whose: 'opponent', theirTurn: true, n: (m[2].toLowerCase() === 'more' ? -1 : 1) * manaOf(m[1]) } }] : null) },
  { id: 'bearer-next-spell', label: "This turn, bearer's next <element> spell requires no threshold and costs N less", re: new RegExp(`^this turn, bearer'?s next (air|earth|fire|water|elemental) spell requires no threshold and costs ${MANA} less(?: to cast)?\\.$`, 'i'),
    build: (m, on) => (on !== 'static' ? [{ op: 'costMod', who: 'controller', costMod: { whose: 'you', thisTurn: true, byBearer: true, once: true, noThreshold: true, n: manaOf(m[2]), ...(m[1].toLowerCase() === 'elemental' ? { anyEl: true } : { elem: m[1].toLowerCase() as Element }) } }] : null) },
  { id: 'next-spell-life', label: 'The next spell you cast this turn costs life instead of mana', re: /^the next spell you cast this turn costs life instead of mana\.$/i,
    build: (_m, on) => (on !== 'static' ? [{ op: 'costMod', who: 'controller', costMod: { whose: 'you', thisTurn: true, once: true, life: true } }] : null) },
  { id: 'next-kind-here', label: 'The next … you cast to this location costs N this turn', re: new RegExp(`^the next (.+?) you cast to this location costs ${MANA} this turn\\.$`, 'i'),
    build: (m, on) => { const k = spellKind(m[1]); return k && on !== 'static' && manaOf(m[2]) === 0 ? [{ op: 'costMod', who: 'controller', costMod: { ...k, whose: 'you', thisTurn: true, once: true, zero: true, here: true } }] : null; } },
  { id: 'cast-any-site-small', label: 'You can cast minions with N or less power to any site this turn', re: /^you can cast minions with (\d+) or less power to any site this turn\.$/i,
    build: (m, on) => (on !== 'static' ? [{ op: 'castAnySite', who: 'controller', n: +m[1] }] : null) },
  { id: 'occupying-affected', label: '… allies occupying affected sites have +N power', re: /^(evil allies|allied (air|earth|fire|water) minions) occupying affected sites have \+(\d+) power\.$/i,
    build: (m, on, type) => (on === 'static' && type === 'Aura' ? [{ op: 'buff', who: 'alliesHere', only: 'minion', atk: +m[3], def: +m[3], ...(m[2] ? { ofEl: m[2].toLowerCase() as Element } : { evil: true }) }] : null) },
  { id: 'give-it-kw', label: 'Give it <keyword>', re: new RegExp(`^give it (${KW})${UNTIL}\\.$`, 'i'),
    build: (m, on) => { const k = GRANTABLE.find((g) => g.toLowerCase() === m[1].toLowerCase()); return k && on !== 'static' ? [{ op: 'grant', who: 'target', ref: true, keyword: k, until: until(m[2], on) }] : null; } },
  { id: 'return-to-hand', label: 'Return to hand (itself)', re: /^return (?:this )?to (?:its owner'?s |your )?hand\.$/i, build: (_m, on, type) => (type !== 'Magic' && on !== 'static' ? [{ op: 'bounce', who: 'self' }] : null) },
  { id: 'cast-elite-site', label: 'May be cast to any Elite or Unique site', re: /^may be cast to any elite or unique site\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'eliteSite' }] : null) },
  { id: 'cast-avatar-location', label: 'Must be summoned to your location', re: /^must be (?:cast|summoned) to your (?:avatar'?s )?location\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'avatar' }] : null) },
  { id: 'cast-back-row', label: 'Must be cast to your back row', re: /^must be cast to your back row\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'backRow' }] : null) },
  { id: 'cast-corner', label: 'Must be cast to a corner', re: /^must be cast to a corner\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'corner' }] : null) },
  { id: 'cast-under-any', label: 'May be cast under any site', re: /^may be cast under any site\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'underAny' }] : null) },
  { id: 'dies-leaving-home', label: 'Dies if it leaves its summoning site', re: /^dies if it leaves its summoning site\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Dies if it leaves its summoning site', until: 'permanent' }] : null) },
  { id: 'follows-avatar', label: "Automatically follows you and can't move itself away", re: /^this automatically follows you and can'?t move itself away\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Follows its Avatar', until: 'permanent' }] : null) },
  // ---- where it may be cast
  { id: 'cast-no-enemies', label: 'May be cast to any site without enemies', re: /^may be cast to any site without enemies\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'noEnemies' }] : null) },
  { id: 'cast-water', label: 'Can and must be cast to any water site', re: /^can and must be cast to any water site\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'waterSite' }] : null) },
  { id: 'summon-burrowed', label: 'Summoned burrowed', re: /^summon this burrowed safely\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'burrowed' }] : null) },
  { id: 'cast-burrowed', label: 'Must be cast burrowed', re: /^must be cast burrowed(, but may be cast from the cemetery)?\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'burrowed' }, ...(m[1] ? [{ op: 'castRule' as const, who: 'self' as const, fromCemetery: true }] : [])] : null) },
  // ---- small one-off wordings
  { id: 'attacks-undefended', label: "Units attacked by this can't be defended", re: /^units attacked by (?:[a-z]+ )?this can'?t be defended\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: "Its attacks can't be defended", until: 'permanent' }] : null) },
  { id: 'fixes-site', label: "This's site can't be moved, destroyed, or modified", re: /^this'?s? site can'?t be moved, destroyed, or modified\.$/i,
    build: (_m, on, type) => (on === 'static' && type === 'Minion' ? [{ op: 'grant', who: 'self', keyword: 'Fixes its site', until: 'permanent' }] : null) },
  { id: 'drain-sites', label: 'Players lose N life for each nearby site they control', re: /^(players|enemy avatars|each player|your opponent) loses? (\d+) life for each nearby site they control\.$/i,
    build: (m, on) => (on !== 'static' ? [{ op: 'drainSites', who: /enemy|opponent/i.test(m[1]) ? 'opponent' : 'allAvatars', n: +m[2] }] : null) },
  { id: 'mana-per-enemy-site', label: 'Gain (N) for each nearby site with an enemy atop it', re: new RegExp(`^gain ${MANA} for each nearby site with an enemy atop it\\.$`, 'i'),
    build: (m, on) => (on !== 'static' && manaOf(m[1]) === 1 ? [{ op: 'mana', who: 'controller', amount: 'nearbyEnemySites' }] : null) },
  { id: 'draw-per-void-minion', label: 'Draw a spell for each minion in the void', re: /^draw a spell for each minion in the void\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'draw', who: 'controller', deck: 'spellbook', amount: 'minionsInVoid' }] : null) },
  { id: 'draw-per-same-site', label: 'Draw a spell for each other adjacent <this site>', re: /^draw a spell for each other adjacent this\.$/i, build: (_m, on, type) => (on !== 'static' && type === 'Site' ? [{ op: 'draw', who: 'controller', deck: 'spellbook', amount: 'adjacentSame' }] : null) },
  { id: 'purge-dead', label: 'Banish all dead minions, and you heal N life for each', re: /^banish all dead minions, and you heal (\d+) life for each\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'purgeDead', who: 'controller', n: +m[1] }] : null) },
  { id: 'lose-stealth-now', label: '… lose Stealth (once)', re: /^(.+?) loses? stealth\.$/i, build: (m, on) => { const v = nounPhrase(m[1]); return v && on !== 'static' && v.who !== 'target' ? [{ op: 'unstealth', ...v }] : null; } },
  { id: 'give-keyword-to', label: 'Give a keyword to …', re: new RegExp(`^give (${KW}) to (.+?)${UNTIL}\\.$`, 'i'),
    build: (m, on) => { const v = nounPhrase(m[2]); const k = GRANTABLE.find((g) => g.toLowerCase() === m[1].toLowerCase()); return v && k && on !== 'static' ? [{ op: 'grant', ...v, keyword: k, until: until(m[3], on) }] : null; } },
  { id: 'sink-self', label: 'Burrow / submerge (itself)', re: /^(burrow|submerge)s?\.$/i, build: (m, on, type) => (on !== 'static' && type === 'Minion' ? [{ op: 'sink', who: 'self', under: /^submerge/i.test(m[1]) ? 'water' : 'land' }] : null) },
  { id: 'summon-submerged', label: 'Summon N submerged Frog tokens here', re: new RegExp(`^summon ${NUM} submerged (frog)(?: token)?s?(?: tokens?)? here\\.$`, 'i'),
    build: (m) => [{ op: 'summon', ...amount(m[1]), who: 'controller', token: 'Frog', submerged: true }] },
  { id: 'destroy-random-artifact', label: 'Destroy a random artifact', re: /^destroy a random artifact\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'destroyPerms', who: 'controller', randomArtifact: true }] : null) },
  { id: 'banish-sub-or-aura', label: 'Banish target adjacent Demon, Spirit, or aura', re: /^banish target (adjacent |nearby )?((?:\w+, )*\w+),? or aura\.$/i,
    build: (m) => { const subs = m[2].split(/, /).map((w) => subOf(w)); return subs.every(Boolean) ? [{ op: 'banish', who: 'object', kinds: ['minion', 'aura'], sub: subs as string[], range: (m[1]?.trim().toLowerCase() || 'any') as Effect['range'], targets: true }] : null; } },
  { id: 'control-warded', label: 'Gain control of nearby Warded minions', re: /^gain control of nearby warded minions\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'control', who: 'unitsNearby', only: 'minion', wardedOnly: true, until: 'permanent' }] : null) },
  // ---- magic and artifacts, third pass
  { id: 'banish-with-carried', label: 'Banish target minion nearby, and everything it carries', re: /^banish (.+?), and everything it carries\.$/i,
    build: (m) => { const v = minionOnly(nounPhrase(m[1].replace(/^target minion nearby$/i, 'target nearby minion'), 'minion')); return v ? [{ op: 'banish', ...v, withCarried: true }] : null; } },
  { id: 'destroy-all-at-site', label: 'Destroy all minions, artifacts, and auras at target nearby site', re: /^destroy all minions, artifacts,? and auras at target (nearby |adjacent )?site\.$/i,
    build: (m) => { const range = (m[1]?.trim().toLowerCase() || 'any') as Effect['range']; return [{ op: 'destroy', who: 'atTarget', range, targets: true, only: 'minion', siteOnly: true }, { op: 'destroyPerms', who: 'atTarget', refCell: true }]; } },
  { id: 'kill-all-and-one', label: 'Kill all <subtype>, and one other target minion', re: /^kill all (\w+), and one other target minion\.$/i,
    build: (m) => { const sb = subOf(m[1]); return sb ? [{ op: 'destroy', who: 'allMinions', sub: [sb] }, { op: 'destroy', who: 'target', only: 'minion', range: 'any', targets: true }] : null; } },
  { id: 'ally-strikes-here', label: 'An ally strikes each enemy at its location', re: /^an ally strikes each enemy at its location\.$/i, build: () => [{ op: 'allyStrikes', who: 'target', only: 'ally', range: 'any', targets: false }] },
  { id: 'mana-per-caster', label: 'Gain (N) this turn for each allied Spellcaster here', re: new RegExp(`^gain ${MANA} this turn for each allied spellcaster here\\.$`, 'i'),
    build: (m, on) => (on !== 'static' ? [{ op: 'mana', who: 'controller', n: manaOf(m[1]), amount: 'spellcastersHere' }] : null) },
  { id: 'morph-token', label: 'Transform … into a <token> token', re: /^transform (.+?) into an? (frog|foot soldier|skeleton) token\.$/i,
    build: (m) => { const v = minionOnly(nounPhrase(m[1].replace(/^target nearby minion$/i, 'target nearby minion'), 'minion')); return v ? [{ op: 'morph', ...v, token: m[2].replace(/\b\w/g, (c) => c.toUpperCase()) }] : null; } },
  { id: 'shrink', label: 'Set the base power of … to 0 until your next turn', re: /^set the base power of (.+?) to 0( this turn| until your next turn)\.$/i,
    build: (m, on) => { const v = nounPhrase(m[1]); return v && on !== 'static' ? [{ op: 'buff', ...v, zeroPower: true, until: until(m[2], on) }] : null; } },
  { id: 'token-around-target', label: 'Summon a <token> to each other site adjacent to target enemy', re: /^summon an? (skeleton|foot soldier|frog) token to each other site adjacent to target (enemy|minion|unit)\.$/i,
    build: (m) => [{ op: 'summon', who: 'target', range: 'any', targets: true, ...(m[2].toLowerCase() === 'enemy' ? { only: 'enemy' as const } : m[2].toLowerCase() === 'minion' ? { only: 'minion' as const } : {}), n: 1, token: m[1].replace(/\b\w/g, (c) => c.toUpperCase()), places: 'adjacentSites' }] },
  { id: 'revive', label: "Return from Death's Door to N life", re: /^return from death'?s door to (\d+) life\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'revive', who: 'controller', n: +m[1] }] : null) },
  { id: 'banish-spirits-auras', label: 'Banish all nearby <subtype> and auras', re: /^banish all nearby (\w+) and auras\.$/i,
    build: (m) => { const sb = subOf(m[1]); return sb ? [{ op: 'banish', who: 'unitsNearby', only: 'minion', sub: [sb], aurasToo: true }] : null; } },
  { id: 'draw-for-each-removed', label: 'Draw a spell for each (banished just now)', re: /^draw a spell for each\.$/i, build: (_m, on) => (on !== 'static' ? [{ op: 'draw', who: 'controller', deck: 'spellbook', amount: 'removed' }] : null) },
  { id: 'hellfire', label: 'Destroy everything below sites, then deal N damage to each minion above', re: /^destroy everything below sites, then deal (\d+) damage to each minion above\.$/i,
    build: (m) => [{ op: 'destroy', who: 'allMinions', below: true }, { op: 'damage', who: 'allMinions', surface: true, n: +m[1] }] },
  { id: 'shuffle-in', label: "Shuffle target minion occupying an allied site into its owner's spellbook", re: /^shuffle target minion (occupying an allied site )?into its owner'?s spellbook\.$/i,
    build: (m) => [{ op: 'shuffleIn', who: 'target', only: 'minion', range: 'any', targets: true, ...(m[1] ? { onAllySite: true } : {}) }] },
  { id: 'lethal-nearby', label: 'Damage dealt to minions nearby is lethal', re: /^damage dealt to (?:minions nearby|nearby minions) is lethal\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'unitsNearby', only: 'minion', keyword: 'Damage to it is lethal', until: 'permanent' }] : null) },
  { id: 'abundance', label: 'Each affected site provides one additional mana', re: /^each affected site provides (one|two|\d+) additional mana\.$/i,
    build: (m, on, type) => (on === 'static' && type === 'Aura' ? [{ op: 'provide', who: 'controller', n: 0, perAffectedSite: WORDNUM[m[1].toLowerCase()] ?? +m[1] }] : null) },
  { id: 'summon-to-affected', label: 'You may summon minions to affected sites', re: /^you may summon minions to affected sites\.$/i,
    build: (_m, on, type) => (on === 'static' && type === 'Aura' ? [{ op: 'grant', who: 'affectedSites', keyword: 'Summon minions here', until: 'permanent' }] : null) },
  { id: 'burn-out', label: 'Destroy affected sites and everything here, including this', re: /^destroy affected sites and everything here, including this\.$/i, build: (_m, on, type) => (on !== 'static' && type === 'Aura' ? [{ op: 'burnOut', who: 'self' }] : null) },
  { id: 'cemetery-card-for-token', label: 'Banish a card from a cemetery to summon a <token> token here', re: /^banish a card from a cemetery to summon an? (skeleton|foot soldier|frog) token here\.$/i,
    build: (m, on) => (on === 'activated' ? [{ op: 'pick', who: 'controller', pick: { zones: ['anyCemetery'], take: 1, to: 'banish' }, isCost: true }, { op: 'summon', who: 'controller', n: 1, token: m[1].replace(/\b\w/g, (c) => c.toUpperCase()) }] : null) },
  { id: 'loses-stealth-moving', label: 'Loses Stealth if it moves', re: /^(?:this )?loses stealth if it moves\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Loses Stealth if it moves', until: 'permanent' }] : null) },
  { id: 'shelter-nearby', label: "Other minions and locations nearby can't be attacked", re: /^other minions and locations nearby can'?t be attacked\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'unitsNearby', only: 'minion', other: true, keyword: "Can't be attacked", until: 'permanent' }, { op: 'grant', who: 'self', keyword: 'Shelters nearby sites', until: 'permanent' }] : null) },
  { id: 'drain-evil', label: 'Players lose N life for each Evil minion they control or in their cemetery', re: /^players lose (\d+) life for each evil minion they control or in their cemetery\.$/i,
    build: (m, on) => (on !== 'static' ? [{ op: 'drainSites', who: 'allAvatars', n: +m[1], drainBy: 'evil' }] : null) },
  { id: 'take-site', label: 'Permanently gain control of it (this site)', re: /^permanently gain control of (?:it|this site)\.$/i, build: (_m, on, type) => (on !== 'static' && type === 'Minion' ? [{ op: 'takeSite', who: 'siteHere' }] : null) },
  { id: 'give-power', label: 'Give … +N power', re: new RegExp(`^give (.+?) ([+\\-−]\\d+) power${UNTIL}\\.$`, 'i'),
    build: (m, on) => { const v = nounPhrase(m[1]); return v && on !== 'static' ? [{ op: 'buff', ...v, atk: num(m[2]), def: num(m[2]), until: until(m[3], on) }] : null; } },
  { id: 'grant', label: '… gains / has a keyword', re: new RegExp(`^(.+?) (?:gets?|gains?|has|have) (${KW}(?:(?:, | and |, and )${KW})*)${UNTIL}\\.$`, 'i'),
    build: (m, on) => {
      const v = nounPhrase(m[1]); if (!v || (on === 'static' && ((v.who === 'target' && !v.ref) || v.who === 'atTarget'))) return null;
      if (on === 'static' && m[3]) return null;
      return kwList(m[2]).map((keyword) => ({ op: 'grant' as const, ...v, keyword, until: until(m[3], on) }));
    } },
  { id: 'give-keyword', label: 'Give … a keyword', re: new RegExp(`^give (.+?) (${KW}(?:(?:, | and |, and )${KW})*)${UNTIL}\\.$`, 'i'),
    build: (m, on) => { const v = nounPhrase(m[1]); return v && on !== 'static' ? kwList(m[2]).map((keyword) => ({ op: 'grant' as const, ...v, keyword, until: until(m[3], on) })) : null; } },
  { id: 'ward', label: 'Ward …', re: /^(?:give )?(.+?) (?:gains? )?(?:a )?ward\.$|^ward (.+?)\.$/i,
    build: (m, on) => { const v = nounPhrase(m[1] ?? m[2]); return v && on !== 'static' ? [{ op: 'grant', ...v, keyword: 'Ward', until: 'permanent' }] : null; } },
  { id: 'disable', label: 'Disable …', re: new RegExp(`^disable (.+?)${UNTIL}\\.$`, 'i'),
    build: (m, on) => { const v = minionOnly(nounPhrase(m[1], 'minion')); return v && on !== 'static' ? [{ op: 'grant', ...v, keyword: 'Disabled', until: until(m[2], on) }] : null; } },
  { id: 'bearer-spellcaster', label: 'Bearer has +N power and is a (Fire …) Spellcaster', re: /^(bearer|this) has ([+\-−]\d+) power and is an? (?:((?:air|earth|fire|water)(?: and (?:air|earth|fire|water))?|non-\w+) )?spellcaster\.$/i,
    build: (m, on) => { const kw = m[3] ? limitedSpellcaster(m[3]) : 'Spellcaster'; return on === 'static' && kw ? [{ op: 'buff', who: m[1].toLowerCase() === 'bearer' ? 'bearer' : 'self', atk: num(m[2]), def: num(m[2]), until: 'permanent' }, { op: 'grant', who: m[1].toLowerCase() === 'bearer' ? 'bearer' : 'self', keyword: kw, until: 'permanent' }] : null; } },
  { id: 'ward-site', label: 'Ward this site', re: /^ward (?:this|its) site\.$/i, build: (m, on) => (on !== 'static' ? [{ op: 'grant', who: 'siteHere', keyword: 'Ward', until: 'permanent' }] : null) },
  { id: 'mill', label: 'Discard your top N spells', re: new RegExp(`^discard your top(?:most)? (?:${NUM} )?(spell|site)s?\\.$`, 'i'),
    build: (m) => [{ op: 'mill', ...amount(m[1] ?? 'a'), who: 'controller', deck: m[2].toLowerCase() === 'site' ? 'atlas' : 'spellbook' }] },
  { id: 'avatars-discard', label: 'Each nearby Avatar discards a random card', re: /^each (nearby )?avatar discards a random (?:card|spell)\.$/i,
    build: (m) => [{ op: 'discard', n: 1, who: m[1] ? 'nearbyAvatars' : 'allAvatars', random: 1 }] },
  { id: 'draw-bottom', label: 'Draw your bottommost spell', re: /^draw your bottom(?:most)? (spell|site)\.$/i, build: (m) => [{ op: 'draw', n: 1, who: 'controller', deck: m[1].toLowerCase() === 'site' ? 'atlas' : 'spellbook', fromBottom: true }] },
  { id: 'sink', label: 'Submerge / burrow …', re: /^(submerge|burrow) (.+?)(?:, if able)?\.$/i,
    build: (m) => { const v = minionOnly(nounPhrase(m[2].replace(/ or artifacts?\b| and artifacts\b|,? minions and artifacts/gi, (x) => (/minions/i.test(x) ? ' minions' : '')), 'minion')); return v ? [{ op: 'sink', ...v, under: m[1].toLowerCase() === 'submerge' ? 'water' : 'land' }] : null; } },
  { id: 'lure', label: 'Lure / force … to step closer', re: /^(?:lure|force|tempt) (.+?) (?:to|into) (?:take a step|taking a step|step) (closer|towards? (?:her|him|this|this one|it|them))\.$/i,
    build: (m) => { const v = minionOnly(nounPhrase(m[1], 'minion')); return v ? [{ op: 'teleport', ...v, move: 'step', dest: 'toward' }] : null; } },
  { id: 'make-step', label: 'Make it step closer / away', re: /^make (?:it|them) (?:take a )?step (closer|away)\.$/i,
    build: (m) => [{ op: 'teleport', who: 'target', ref: true, move: 'step', dest: m[1].toLowerCase() === 'away' ? 'away' : 'toward' }] },
  { id: 'teleport-here', label: 'Teleport / drag … to this location', re: /^(teleport|drag|pull)s? (?:in )?(.+?)(?: from an adjacent site)? to (this location|here|its location|the caster'?s location|your location)(?:, ignoring regions)?\.$|^(drag)s? in (.+?)\.$/i,
    build: (m) => { const v = nounPhrase(m[2] ?? m[5]); if (!v || v.who === 'self') return null; const dest = /caster/i.test(m[3] ?? '') ? 'caster' : 'here'; return [{ op: 'teleport', ...v, move: /teleport/i.test(m[1] ?? '') ? 'teleport' : 'drag', dest }]; } },
  { id: 'teleport-all', label: 'Teleport any number of … to …', re: /^teleport (?:any number of|all) (.+?) (here|to the caster'?s location|to this location)\.$/i,
    build: (m) => { const v = nounPhrase('all ' + m[1]); return v && v.who !== 'target' ? [{ op: 'teleport', ...v, move: 'teleport', dest: /caster/i.test(m[2]) ? 'caster' : 'here' }] : null; } },
  { id: 'aura-step', label: 'Move this aura one step', re: /^move (?:this|it) one step\.$/i, build: (_m, _on, type) => (type === 'Aura' ? [{ op: 'moveAura', who: 'self' }] : null) },
  { id: 'teleport-random', label: 'Teleport to a random site or void', re: /^(?:this )?teleports? (?:this )?to the top of a random site or void\.$/i, build: () => [{ op: 'teleport', who: 'self', move: 'teleport', dest: 'random' }] },
  { id: 'teleport-self-nearby', label: 'Teleport to another nearby location', re: /^(?:this )?(?:may )?teleports? to (?:another|a) nearby location(?: or void)?\.$/i, build: () => [{ op: 'teleport', who: 'self', move: 'teleport', dest: 'nearby' }] },
  { id: 'take-step', label: '… takes a step', re: /^(.+?) (?:may )?takes? a step\.$/i,
    build: (m) => { const v = nounPhrase(m[1]); return v && (v.who === 'self' || v.who === 'target') ? [{ op: 'teleport', ...v, move: 'step', dest: 'adjacent' }] : null; } },
  { id: 'fly-to', label: 'Fly to … (to Ward / strike it)', re: /^fly to (.+?)(?: to (ward|strike) it)?\.$/i,
    build: (m) => { const v = nounPhrase(m[1]); if (!v || v.who !== 'target') return null; const fx: Omit<Effect, 'on'>[] = [{ op: 'teleport', ...v, move: 'teleport', dest: 'to' }]; if (m[2]) fx.push(m[2].toLowerCase() === 'ward' ? { op: 'grant', who: 'target', ref: true, keyword: 'Ward', until: 'permanent' } : { op: 'strike', who: 'target', ref: true }); return fx; } },
  { id: 'teleport', label: 'Teleport an ally …', re: /^(?:teleport (an? ally|an allied minion|target (?:allied )?minion|target ally) to (?:the surface of )?(?:target|a) site|(an? ally|an allied minion) teleports to a location (?:it'?s|it is) nearby)\.$/i,
    build: (m) => { const v = nounPhrase(m[1] ?? m[2]); return v?.who === 'target' ? [{ op: 'teleport', ...v, dest: m[1] ? 'site' : 'nearby' }] : null; } },
  { id: 'give-movement', label: 'Give … Movement +N', re: new RegExp(`^give (.+?) movement \\+(\\d+)${UNTIL}\\.$`, 'i'),
    build: (m, on) => { const v = nounPhrase(m[1]); return v && on !== 'static' ? [{ op: 'grant', ...v, keyword: 'Movement', n: +m[2], until: until(m[3], on) }] : null; } },
  { id: 'site-flooded', label: 'This site is flooded', re: /^(this site is )?flooded\.$/i, build: (m, on, type) => (on === 'static' && (m[1] || type === 'Site') ? [{ op: 'grant', who: 'siteHere', keyword: 'Flood', until: 'permanent' }] : null) },
  { id: 'reminder', label: 'Reminder sentence (nothing to do)', re: /^(?:it|this) is a water site\.$|^they'?re water sites\.$/i, build: () => [] },
  // rulebook p28 "Carrying Units": "May carry an ally", "May carry a weaker allied minion", "May carry any number of (allied) minions"
  { id: 'carry-units', label: 'May carry units', re: /^may carry (an ally|an allied minion|a weaker allied minion|any number of allied minions|any number of minions)\.?$/i,
    build: (m, on) => { if (on !== 'static') return null; const t = m[1].toLowerCase();
      return [{ op: 'grant', who: 'self', keyword: 'Carries units', until: 'permanent', carry: { n: /any number/.test(t) ? 99 : 1, side: /all(y|ied)/.test(t) ? 'ally' : 'any', minion: /minion/.test(t), ...(/weaker/.test(t) ? { weaker: true } : {}) } }]; } },
  // Bodach Bogeyman, Hyperparasite: carriers that pick up minions against their will
  { id: 'carry-units', label: 'Can pick up minions, disabling them', re: /^can pick up (adjacent )?(weaker enemy minions|a single minion)(, disabling them)?(, but can'?t move while carrying them)?\.$/i,
    build: (m, on) => (on !== 'static' ? null : [{ op: 'grant', who: 'self', keyword: 'Carries units', until: 'permanent', carry: { n: /single/i.test(m[2]) ? 1 : 99, side: /enemy/i.test(m[2]) ? 'enemy' : 'any', minion: true, ...(/weaker/i.test(m[2]) ? { weaker: true } : {}), ...(m[1] ? { adjacent: true } : {}), ...(m[3] ? { disables: true } : {}), ...(m[4] ? { stays: true } : {}) } }]) },
  { id: 'carry-units', label: 'What it carries is disabled', re: /^they'?re disabled?s? while carried\.$/i, build: (_m, on) => (on !== 'static' ? null : [{ op: 'grant', who: 'self', keyword: 'Disables what it carries', until: 'permanent' }]) },
  { id: 'carried-by', label: 'May be carried by …', re: /^may be carried by any (\w+?)s?\.?$/i,
    build: (m, on) => (on !== 'static' ? null : [{ op: 'grant', who: 'self', keyword: `Carried by ${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}`, until: 'permanent' }]) },
  { id: 'passive-flags', label: 'Passive rules on itself', re: /^(?:this )?(doesn'?t strike back while defending|may be summoned to any site|you may play this site to any corner|immediately heals from damage that doesn'?t kill it|the first time this would take damage each turn, prevent that damage)\.$/i,
    build: (m, on) => {
      if (on !== 'static') return null;
      const t = m[1].toLowerCase();
      const kw = /strike back/.test(t) ? "Doesn't strike back while defending" : /summoned to any site/.test(t) ? 'Summon to any site' : /any corner/.test(t) ? 'Play to any corner' : /first time/.test(t) ? 'Prevent first damage each turn' : 'Heals from damage that does not kill it';
      return [{ op: 'grant', who: 'self', keyword: kw, until: 'permanent' }];
    } },
  { id: 'lance-token', label: 'Acquire a Lance token', re: /^(?:this )?acquires? a lance(?: token)?\.$/i, build: () => [{ op: 'grant', who: 'self', keyword: 'Lance', until: 'permanent' }] },
  { id: 'first-strike-attacking', label: 'Strikes first while attacking', re: /^(?:this )?strikes first while attacking\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Strikes first while attacking', until: 'permanent' }] : null) },
  { id: 'site-controller-life', label: "The controller of this's site heals / loses N life", re: /^the controller of (?:this'?s?|its) site (heals|loses) (\d+)(?: life)?\.$/i,
    build: (m) => [{ op: /heal/i.test(m[1]) ? 'heal' : 'loseLife', n: +m[2], who: 'siteController' }] },
  // rulebook p34 "Moves Freely": a step whose start and end meet the condition costs no step
  // rulebook p28 "When Sites Move": everything atop and under it moves with it
  { id: 'site-fly', label: 'This site flies to a nearby void', re: /^(?:this site )?(?:may )?fly to a nearby void\.$/i,
    build: (_m, on) => (on !== 'static' ? [{ op: 'moveSite', who: 'siteHere', dest: 'nearbyVoid' }] : null) },
  { id: 'chain', label: 'Any number of times, spend ② to also target a new unit nearby the previous one', re: /^any number of times, you may spend ([①-⑳]|\(\d+\)) to additionally target a new (unit|minion) nearby the previous one\.$/i,
    build: (m, on) => (on !== 'static' ? [{ op: 'chain', who: 'controller', range: 'nearby', targets: true, pay: manaOf(m[1]), ...(m[2].toLowerCase() === 'minion' ? { only: 'minion' as const } : {}) }] : null) },
  // follow-up actions (the engine offers them right after the triggering action)
  { id: 'step-after-shot', label: 'After a ranged strike, this may take a step', re: /^immediately after performing a ranged strike, this may take a step\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Steps after shooting', until: 'permanent' }] : null) },
  { id: 'shoot-while-moving', label: 'During basic movement, this may shoot from along its path', re: /^during basic movement, this may perform a ranged strike from any location along (?:their|its|the) path\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Shoots while moving', until: 'permanent' }] : null) },
  // Jormungand: on every outer location at once (rules.ts occupiesOuter); "safely" = the void there doesn't banish it
  { id: 'outer-locations', label: "Occupies all outer locations safely (and can't be modified)", re: /^occupies all outer locations safely(, and can'?t be modified)?\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Occupies all outer locations', until: 'permanent' }, ...(m[1] ? [{ op: 'grant' as const, who: 'self' as const, keyword: "Can't be modified", until: 'permanent' as const }] : [])] : null) },
  // Codex "Can't be Modified"
  { id: 'cant-modify', label: "Can't be modified (except by Wards)", re: /^(?:this )?can'?t be modified(, except by wards)?\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: m[1] ? "Can't be modified except by Wards" : "Can't be modified", until: 'permanent' }] : null) },
  { id: 'site-fixed', label: "Can't be moved, destroyed, or modified (a site)", re: /^(?:this )?can'?t be moved, destroyed, or modified\.$/i,
    build: (_m, on, type) => (on === 'static' && type === 'Site' ? [{ op: 'grant', who: 'siteHere', keyword: "Can't be moved, destroyed, or modified", until: 'permanent' }] : null) },
  { id: 'range-plus', label: 'Ranged units atop this site have +N range', re: /^ranged units (?:atop this site|here) have \+(\d+) range\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'buff', who: 'unitsHere', surface: true, kw: 'Ranged', atk: 0, def: 0, rangePlus: +m[1], until: 'permanent' }] : null) },
  { id: 'forward-only', label: 'Can only move themselves forward', re: /^(?:this )?can only move (?:themselves|itself) forward\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Moves only forward', until: 'permanent' }] : null) },
  // Codex "Ongoing Effect": "Until your next turn, units are Immobile while they occupy nearby sites."
  { id: 'until-next-ongoing', label: 'Until your next turn, … (an ongoing effect)', re: /^until your next turn, (.+)\.$/i,
    build: (m, on, type) => {
      if (on === 'static') return null;
      // "units are Immobile while they occupy nearby sites" → "units nearby are Immobile"
      const body = cap(m[1].replace(/^(.+?) (are|is) (.+?) while (?:they occupy|atop) (nearby sites|this site|here)$/i, (_x, who, verb, what, w) => `${who} ${/nearby/i.test(w) ? 'nearby' : 'here'} ${verb} ${what}`)) + '.';
      const r = matchSentence(body, 'static', type, false);
      return r && r.got.every((e) => (e.op === 'grant' || e.op === 'buff') && e.who !== 'target' && e.who !== 'self') ? [{ op: 'ongoing', who: 'controller', fx: r.got }] : null;
    } },
  { id: 'control-all', label: 'You control all <subtype>', re: /^you control all (\w+)\.$/i,
    build: (m, on) => { const sb = subOf(m[1]); return on === 'static' && sb ? [{ op: 'grant', who: 'self', keyword: `Controls all ${sb}`, until: 'permanent' }] : null; } },
  { id: 'damage-discarded', label: "Deal damage equal to the discarded card's mana cost to …", re: /^deal damage equal to the discarded card'?s mana cost to (.+)\.$/i,
    build: (m) => { const v = nounPhrase(m[1]); return v ? [{ op: 'damage', ...v, amount: 'discardedCost' }] : null; } },
  { id: 'additional-discard', label: 'As an additional cost to cast this, discard a site/spell/card', re: /^as an additional cost to cast this, discard an? (site|spell|card)\.$/i,
    build: (m, on) => (on === 'cast' || on === 'genesis' ? [{ op: 'discard', who: 'controller', n: 1, isCost: true, ...(m[1].toLowerCase() === 'site' ? { deck: 'atlas' as const } : m[1].toLowerCase() === 'spell' ? { deck: 'spellbook' as const } : {}) }] : null) },
  // the area of effect is a shape printed on the card, not in its text: the site is destroyed here, the damage is left by hand
  { id: 'destroy-site-aoe', label: 'Destroy target site and deal damage … in the area of effect', re: /^destroy target site and deal damage to (.+?) in the area of effect:?\.?$/i,
    build: (m) => [{ op: 'destroySite', who: 'atTarget', range: 'any', targets: true }, { op: 'manual', who: 'controller', text: `Deal damage to ${m[1]} in the area of effect shown on the card.` }] },
  { id: 'basilisk', label: 'Other minions at rest here or one step in front of this are disabled', re: /^other minions at rest here or one step in front of this are disabled\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'restHereFront', other: true, keyword: 'Disabled', until: 'permanent' }] : null) },
  { id: 'strike-self-or-adjacent', label: 'This strikes itself or another target adjacent unit', re: /^(?:this )?strikes? (?:themselves|itself) or another target adjacent unit\.$/i,
    build: () => [{ op: 'strike', who: 'target', range: 'adjacent', targets: true }] },
  { id: 'fire-empowers', label: 'If this would take fire damage, it gains +N power this turn instead', re: /^if this would take fire damage, it gains \+(\d+) power this turn instead\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Fire damage empowers', n: +m[1], until: 'permanent' }] : null) },
  { id: 'damage-near-ally', label: 'Deal N damage to each other unit at target location near the caster or an allied X', re: /^deal (\d+) damage to each (other )?unit at target location near the caster or an allied (\w+)\.$/i,
    build: (m) => { const sb = subOf(m[3]); return sb ? [{ op: 'damage', who: 'atTarget', range: 'nearby', targets: true, n: +m[1], ...(m[2] ? { other: true } : {}), nearAlly: sb }] : null; } },
  { id: 'regenesis', label: 'Reactivate the Genesis abilities of your nearby X', re: /^reactivate the genesis abilities of your nearby (\w+)\.$/i,
    build: (m) => { const sb = subOf(m[1]); return sb ? [{ op: 'regenesis', who: 'controller', range: 'nearby', sub: [sb] }] : null; } },
  { id: 'blaze', label: 'This turn, give an ally Movement +N, it can\'t be intercepted, and it leaves a trail of fire', re: /^this turn, give an ally movement \+(\d+), it can'?t be intercepted, and it leaves a trail of fire at departed locations\.$/i,
    build: (m) => [{ op: 'grant', who: 'target', only: 'ally', range: 'any', targets: false, keyword: 'Movement', n: +m[1], until: 'turn' }, { op: 'grant', who: 'target', ref: true, keyword: "Can't be intercepted", until: 'turn' }, { op: 'grant', who: 'target', ref: true, keyword: 'Trail of fire 2', until: 'turn' }] },
  { id: 'trail-damage', label: 'When it stops, each unit along the trail takes N damage', re: /^when it stops, each unit along the trail takes (\d+) damage\.$/i,
    build: () => [] }, // carried by the trail granted in the sentence before (the 2 there is this number on Blaze)
  { id: 'move-sideways', label: 'Can only move themselves sideways', re: /^(?:this )?can only move (?:themselves|itself) sideways\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Moves only sideways', until: 'permanent' }] : null) },
  // Codex "As If Connected"
  { id: 'wrap-edges', label: 'Can move as if the top and bottom edges of the realm were connected', re: /^(?:this )?can move as if the top and bottom edges of the realm were connected\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Wraps top and bottom', until: 'permanent' }] : null) },
  { id: 'surface-strike', label: 'Surface to strike each other unit nearby', re: /^surface to strike each other unit nearby\.$/i,
    build: () => [{ op: 'surface', who: 'self' }, { op: 'strike', who: 'unitsNearby', other: true }] },
  { id: 'flood-adjacent-turn', label: 'Flood an adjacent site this turn', re: /^(?:you may )?flood an adjacent site this turn\.$/i,
    build: () => [{ op: 'flood', who: 'atTarget', range: 'adjacent', until: 'turn' }] },
  { id: 'riptide', label: 'Target water site pulls in an aboveground unit it\'s adjacent to', re: /^target water site pulls in an aboveground unit it'?s adjacent to\.$/i,
    build: () => [{ op: 'pull', who: 'atTarget', range: 'any', siteKind: 'water', targets: true }] },
  { id: 'maelstrom', label: 'Pull in each minion in this body of water one step', re: /^(?:you may )?pull in each minion in this body of water one step\.$/i,
    build: () => [{ op: 'pull', who: 'controller', dest: 'body' }] },
  { id: 'flood-near-body', label: 'Flood all sites adjacent to a body of water this turn', re: /^flood all sites adjacent to a body of water this turn\.$/i,
    build: () => [{ op: 'flood', who: 'controller', allNearWater: true, until: 'turn' }] },
  // Codex "Submerge": a forced submerge works on minions without Submerge too (they can't live there and die, p13). Artifacts are not moved here.
  { id: 'submerge-all', label: 'Submerge all minions (and artifacts) on water', re: /^(?:then )?submerge all minions(?: and artifacts)? on water\.$/i,
    build: () => [{ op: 'sink', who: 'allMinions', under: 'water' }] },
  { id: 'undertow', label: 'Staying within this body of water, move target unit one step', re: /^staying within this body of water, move target unit one step\.$/i,
    build: () => [{ op: 'teleport', who: 'target', range: 'any', targets: true, dest: 'adjacent', inBody: true }] },
  { id: 'submerge-it-return', label: 'Submerge it and return this to its owner\'s hand', re: /^submerge it and return this to its owner'?s hand\.$/i,
    build: () => [{ op: 'sink', who: 'target', ref: true }, { op: 'bounce', who: 'self' }] },
  { id: 'swallow', label: 'This swallows another target minion here', re: /^this swallows another target minion here\.$/i,
    build: () => [{ op: 'swallow', who: 'target', range: 'here', only: 'minion', other: true, targets: true }] },
  { id: 'belly', label: 'He carries it disabled in his belly until he leaves the realm', re: /^(?:he|she|it|they) carr(?:y|ies) it disabled in (?:his|her|its|their) belly until (?:he|she|it|they) leaves? the realm\.$/i,
    build: () => [] }, // part of the swallow: the engine carries and disables it
  { id: 'zero-power', label: '… has 0 power', re: /^(.+?) (?:has|have) 0 power\.$/i,
    build: (m, on) => { const v = nounPhrase(m[1]); return on === 'static' && v && v.who !== 'target' ? [{ op: 'buff', ...v, zeroPower: true, until: 'permanent' }] : null; } },
  { id: 'evil-no-power', label: 'Evil has no power here', re: /^evil has no power here\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'buff', who: 'unitsHere', evil: true, zeroPower: true, until: 'permanent' }] : null) },
  { id: 'white-wing', label: "If a minion would be summoned nearby and it wasn't cast from hand, banish it", re: /^if a minion would be summoned nearby and it wasn'?t cast from hand, banish it\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Banishes minions summoned nearby', until: 'permanent' }] : null) },
  { id: 'untap-undead', label: 'Untaps after striking Undead', re: /^(?:this )?untaps after striking undead\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Untaps after striking Undead', until: 'permanent' }] : null) },
  { id: 'cast-on-enemy', label: 'Must be cast to an allied site occupied by an enemy', re: /^must be cast to an allied site occupied by an enemy\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', onEnemyOccupied: true }] : null) },
  { id: 'guardian', label: 'Until your next turn, it takes damage for its nearby allies instead', re: /^until your next turn, it takes damage for its nearby allies instead\.$/i,
    build: () => [{ op: 'grant', who: 'target', ref: true, keyword: 'Takes damage for nearby allies', until: 'next' }] },
  { id: 'ward-boost', label: 'You may break any number of allied Wards to increase the damage by 1 for each', re: /^(?:you may )?break any number of allied wards to increase the damage by 1 for each\.$/i,
    build: () => [{ op: 'wardBoost', who: 'controller' }] },
  { id: 'slide-column', label: 'Slide all units at land sites in this column one step left or right', re: /^slide all units at land sites in this column one step left or right\.$/i,
    build: () => [{ op: 'slide', who: 'controller' }] },
  { id: 'barricade', label: 'If one or more allies here would take damage, prevent it', re: /^if one or more allies here would take damage, prevent it\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Barricade', until: 'permanent' }] : null) },
  { id: 'barricade-breaks', label: 'If the damage was 3 or more, the barricade breaks', re: /^if the damage was 3 or more, the barricade breaks\.$/i,
    build: (_m, on) => (on === 'static' ? [] : null) }, // carried out by the Barricade rule above
  { id: 'heal-and-drain', label: 'You heal N and your opponent loses M life', re: /^you heal (\d+) and your opponent loses (\d+) life\.$/i,
    build: (m) => [{ op: 'heal', who: 'controller', n: +m[1] }, { op: 'loseLife', who: 'opponent', n: +m[2] }] },
  { id: 'shoot-deals', label: 'Shoot a projectile that deals N damage', re: /^(?:shoot|throw) a projectile that deals (?:(\d+) damage|damage (\d+))\.$/i,
    build: (m) => [{ op: 'shoot', who: 'controller', n: +(m[1] ?? m[2]) }] },
  { id: 'step-closest-evil', label: 'Step toward the closest Evil', re: /^(?:this )?(?:may )?step toward the closest evil\.$/i,
    build: () => [{ op: 'teleport', who: 'self', dest: 'closestEvil', move: 'step' }] },
  { id: 'brand', label: 'Brand an enemy so your cards treat them as Evil this turn', re: /^brand an enemy so your cards treat (?:them|it) as evil this turn\.$/i,
    build: () => [{ op: 'grant', who: 'target', only: 'enemy', range: 'any', targets: true, keyword: 'Branded', until: 'turn' }] },
  { id: 'lethal-to-evil', label: 'Lethal to Evil', re: /^(?:this is )?lethal to evil\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Lethal to Evil', until: 'permanent' }] : null) },
  { id: 'they-gain', label: 'They gain <keyword> this turn (the units just brought in)', re: new RegExp(`^they gain (${KEYWORDS.join('|')}) this turn\\.$`, 'i'),
    build: (m) => [{ op: 'grant', who: 'summoned', keyword: KEYWORDS.find((k) => k.toLowerCase() === m[1].toLowerCase())!, until: 'turn' }] },
  { id: 'tap-and-ward', label: 'Tap and Ward …', re: /^tap and ward (.+)\.$/i,
    build: (m) => { const v = minionOnly(nounPhrase(m[1], 'minion')); return v && v.who === 'target' ? [{ op: 'tap', ...v }, { op: 'grant', who: 'target', ref: true, keyword: 'Ward', until: 'permanent' }] : null; } },
  { id: 'its-controller-loses', label: 'Its controller loses N life', re: /^its controller loses (\d+) life\.$/i,
    build: (m) => [{ op: 'loseLife', who: 'subjectController', n: +m[1] }] },
  { id: 'release-disable', label: 'Disable … until an adjacent Spellcaster taps to release it', re: /^disable (.+?) until an adjacent spellcaster taps to release (?:it|him|her|them)\.$/i,
    build: (m) => { const v = minionOnly(nounPhrase(m[1], 'minion')); return v ? [{ op: 'grant', ...v, keyword: 'Disabled', until: 'release' }] : null; } },
  { id: 'shackled', label: 'Disabled until an adjacent Spellcaster taps to release it', re: /^disabled until an adjacent spellcaster taps to release (?:it|him|her|them)\.$/i,
    build: (_m, on) => (on === 'static' ? [] : null) }, // the printed Disabled keyword; the table offers the release (rules.ts shackled)
  { id: 'glory', label: 'An ally fights each enemy near it, one at a time', re: /^an ally fights each enemy near it, one at a time\.$/i,
    build: () => [{ op: 'glory', who: 'target', only: 'ally', range: 'any', targets: false }] },
  { id: 'glory-undying', label: "It doesn't die until it's done", re: /^it doesn'?t die until it'?s done\.$/i, build: () => [] }, // part of glory
  { id: 'become-if-picked', label: 'If any are <subtype>, this becomes one and gains +N power permanently', re: /^if any are (\w+), this becomes one and gains \+(\d+) power permanently\.$/i,
    build: (m) => { const sb = subOf(m[1]); return sb ? [{ op: 'becomeIfPicked', who: 'self', sub: [sb], atk: +m[2], def: +m[2] }] : null; } },
  { id: 'banish-from-cemeteries', label: 'Banish up to N cards from cemeteries', re: /^banish up to (\w+) cards? from (?:any |all )?cemeteries\.$/i,
    build: (m) => [{ op: 'pick', who: 'controller', pick: { zones: ['anyCemetery'], take: WORDNUM[m[1].toLowerCase()] ?? +m[1], to: 'banish' } }] },
  { id: 'arbalest', label: 'Bearer has Ranged and its strikes deal 1 more damage for each of: Evil, artifact bearers, …', re: /^bearer has ranged and its strikes deal 1 more damage to units for each of the following they are: evil, artifact bearers, spellcasters, voidwalkers, submergers, burrowers, and frogs\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'bearer', keyword: 'Ranged', until: 'permanent' }, { op: 'grant', who: 'self', keyword: 'Arbalest strikes', until: 'permanent' }] : null) },
  { id: 'harbinger-setup', label: 'On setup, determine three random squares', re: /^on setup, determine three random squares\.$/i, build: (_m, on) => (on === 'static' ? [] : null) }, // createGame
  { id: 'harbinger-cast', label: 'Once on your turn, you can cast a minion to one of them and for (1) less', re: /^once on your turn, you can cast a minion to one of them and for \(1\) less\.$/i, build: (_m, on) => (on === 'static' ? [] : null) }, // summonCells, costOf
  // Full-tilt Goliaths, Sinterfee (Codex "Silenced")
  { id: 'silence-nearby', label: 'Cover nearby sites with silencing snow until your next turn', re: /^cover nearby sites with silencing snow until your next turn\.$/i,
    build: () => [{ op: 'silence', who: 'controller' }] },
  { id: 'silence-site', label: 'Target adjacent site is silenced (and provides no threshold) while this is in the realm', re: /^target (adjacent|nearby) site is silenced( and provides no threshold)? while this is in the realm\.$/i,
    build: (m) => [{ op: 'silence', who: 'atTarget', range: m[1].toLowerCase() as Effect['range'], targets: true, ...(m[2] ? { noThreshold: true } : {}) }] },
  // Lone Wolf
  { id: 'cast-alone', label: 'Can and must be cast to any location without allies nearby', re: /^can and must be cast to any location without allies nearby\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'noAlliesNearby' }] : null) },
  { id: 'cast-outer', label: 'Must be cast to an outer column', re: /^must be cast to an outer column\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'outerColumn' }] : null) },
  { id: 'cast-corner-void', label: 'Must be cast to a corner void, costing (N) less for each unit in an adjacent square', re: /^must be cast to a corner void, costing \((\d+)\) less for each unit in an adjacent square\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'cornerVoid', lessPer: { n: +m[1], kind: 'unitsAdjacent' } }] : null) },
  { id: 'cast-submerged', label: 'Must be cast submerged, and costs (N) less for each enemy in its body of water', re: /^must be cast submerged(?:, and costs \((\d+)\) less for each enemy in its body of water)?\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'castRule', who: 'controller', castWhere: 'submerged', ...(m[1] ? { lessPer: { n: +m[1], kind: 'enemiesInBody' as const } } : {}) }] : null) },
  { id: 'first-enters-stealth', label: 'The first minion that enters here gains Stealth', re: /^the first minion that enters here gains stealth\.$/i, build: () => [] }, // line-level (below)
  { id: 'kelp', label: 'Deal N damage to each minion at target site in this body of water', re: /^deal (\d+) damage to each minion at target site in this body of water\.$/i,
    build: (m) => [{ op: 'damage', who: 'atTarget', range: 'any', only: 'minion', inBody: true, n: +m[1] }] },
  { id: 'swap', label: 'Swap the location of target minion with another target minion', re: /^swap the location of target minion(?: or artifact)? with another target minion(?: or artifact)?\.$/i,
    build: () => [{ op: 'swap', who: 'target', only: 'minion', range: 'any', targets: true }] },
  { id: 'call-sea', label: 'Minions adjacent to target water site step towards it', re: /^minions adjacent to target water site step towards? it\.$/i,
    build: () => [{ op: 'gather', who: 'atTarget', range: 'any', siteKind: 'water', targets: true }] },
  { id: 'call-sea-2', label: 'Then submerge all minions there', re: /^then submerge all minions there\.$/i, build: () => [] }, // part of gather
  { id: 'den-of-evil', label: 'This turn, the next Evil cast to this site costs (N) less, ignoring threshold', re: /^this turn, the next (\w+) cast to this site costs \((\d+)\) less, ignoring threshold\.$/i,
    build: (m) => { const sb = subOf(m[1]); return sb ? [{ op: 'discountHere', who: 'controller', n: +m[2], ...(sb === 'Evil' ? {} : { sub: [sb] }) }] : null; } },
  { id: 'pull-void', label: "Pull it into a void it's adjacent to", re: /^pull it into a void it'?s adjacent to\.$/i,
    build: () => [{ op: 'teleport', who: 'target', ref: true, dest: 'adjacentVoid', move: 'drag' }] },
  { id: 'transform-from-hand', label: 'Transform an ally … into this from your hand', re: /^transform an ally(?: with (\w+))? into this from your hand\.$/i,
    build: (m) => [{ op: 'transform', who: 'target', only: 'allyMinion', range: 'any', targets: false, fromHand: true, ...(m[1] ? { kw: KEYWORDS.find((k) => k.toLowerCase() === m[1].toLowerCase()) } : {}) }] },
  // Bitter Departed: "If an ally died last turn, may teleport to the killer to strike it." Megalurker: "… this may drag the killer from an adjacent site to here."
  { id: 'killer-last-turn', label: 'If an ally died last turn, teleport to the killer to strike it / drag the killer here', re: /^if an ally died last turn, (?:this )?may (teleport to the killer to strike it|drag the killer from an adjacent site to here)\.$/i,
    build: (m) => [{ op: 'avenge', who: 'self', avenge: /^drag/i.test(m[1]) ? 'drag' : 'strike', optional: true, when: { k: 'died', side: 'ally', span: 'lastTurn' } }] },
  { id: 'swap-life', label: 'Exchange life totals with target opponent', re: /^exchange life totals with (?:target |your )?opponent\.$/i, build: () => [{ op: 'swapLife', who: 'opponent' }] },
  { id: 'swap-life', label: '(X) is the difference between your life totals', re: /^\(x\) is the difference between your life totals\.$/i, build: () => [{ op: 'castRule', who: 'controller', costIs: 'lifeDiff' }] },
  { id: 'move-ward', label: 'Transfer a nearby Ward onto a nearby minion or site', re: /^(?:you may )?transfer a nearby ward onto a nearby minion or site\.$/i, build: () => [{ op: 'moveWard', who: 'controller', optional: true }] },
  { id: 'sacrifice-shoot', label: 'Sacrifice a <kind> to shoot a projectile from its location', re: /^sacrifice an? (?:allied )?(\w+) to shoot a projectile from its location that deals (\d+) damage\.$/i,
    build: (m) => { const sb = subOf(m[1]); return sb ? [{ op: 'destroy', who: 'target', only: 'allyMinion', range: 'any', targets: false, sub: [sb], isCost: true }, { op: 'shoot', n: +m[2], who: 'controller', fromPrev: true }] : null; } },
  { id: 'step-strike', label: 'An ally may take up to N steps, then strikes each enemy along its path', re: /^an ally may take up to (\w+) steps?, and then strikes each enemy along (?:their|its) entire path\.$/i,
    build: (m) => { const k = WORDNUM[m[1].toLowerCase()] ?? +m[1]; return k ? [{ op: 'stepStrike', who: 'target', only: 'ally', range: 'any', targets: false, steps: k }] : null; } },
  { id: 'herd', label: 'Choose any number of enemies at target location; they take a step together', re: /^choose any number of enemies at target location\.$/i,
    build: () => [{ op: 'herd', who: 'atTarget', range: 'any', targets: true, only: 'enemy' }] },
  { id: 'herd-2', label: 'They take a step together to another location they are adjacent to', re: /^they take a step together to another location they'?re adjacent to\.$/i, build: () => [] }, // part of herd
  { id: 'burn-book', label: 'Banish a Document from the realm or a magic from a cemetery', re: /^banish a document from the realm or a magic from a cemetery\.$/i, build: () => [{ op: 'burnBook', who: 'controller', optional: true }] },
  // Mirage: "You may play this to a site you own and control, returning that site to your hand."
  { id: 'replace-own-site', label: 'You may play this to a site you own and control, returning that site to your hand', re: /^(?:you may )?play this to a site you own and control, returning that site to your hand\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Replaces your own site', until: 'permanent' }] : null) },
  { id: 'troll-toll', label: 'An enemy that attacks this spends its remaining mana for you', re: /^whenever an enemy attacks this, they must spend all of their remaining mana to give to you on your next turn\.$/i, build: () => [{ op: 'grant', who: 'self', keyword: 'Attacking it costs all remaining mana', until: 'permanent', trigger: 'static' }] },
  { id: 'vindictive', label: 'Opponent loses 1, 3 or 7 life for modifying, moving or destroying a nearby allied site', re: /^opponent loses 1, 3, or 7 life respectively if they modify, move, or destroy a nearby allied site\.$/i, build: () => [{ op: 'grant', who: 'self', keyword: 'Vindictive', until: 'permanent', trigger: 'static' }] },
  { id: 'or-discard', label: 'You may discard a random card rather than pay the mana cost', re: /^you may discard a random card rather than pay this spell'?s mana cost\.$/i, build: () => [{ op: 'castRule', who: 'controller', orDiscard: true, trigger: 'static' }] },
  { id: 'idol-tap', label: 'Whenever a nearby minion taps, its opponent draws a spell', re: /^whenever a nearby minion taps, its opponent draws a spell\.$/i, build: () => [{ op: 'grant', who: 'self', keyword: 'Tapping near it draws the opponent a spell', until: 'permanent', trigger: 'static' }] },
  { id: 'multi-attack', label: 'Can attack up to three units at the same location at once', re: /^can simultaneously attack up to three units at the same location\.$/i, build: () => [{ op: 'grant', who: 'self', keyword: 'Attacks up to three units', until: 'permanent', trigger: 'static' }] },
  { id: 'blade-step', label: 'After its first attack each turn, this may take a step', re: /^after (?:her|his|its) first attack each turn, this may take a step\.$/i, build: () => [{ op: 'grant', who: 'self', keyword: 'Steps after first attack', until: 'permanent', trigger: 'static' }] },
  { id: 'blade-step-2', label: 'When it does, it may attack a unit there', re: /^when (?:she|he|it) does, (?:she|he|it) may attack a unit there\.$/i, build: () => [] },
  { id: 'maze', label: "Enemy minions can't move themselves out of the nine locations nearby", re: /^enemy minions can[’']t move themselves out of a maze of nine locations nearby this\.$/i, build: () => [{ op: 'grant', who: 'self', keyword: 'Maze', until: 'permanent', trigger: 'static' }] },
  { id: 'permafrost', label: 'Disable effects on minions here are permanent, but end if they leave', re: /^disable effects on minions here are permanent, but are removed if they leave\.$/i, build: () => [{ op: 'grant', who: 'self', keyword: 'Disables here are permanent', until: 'permanent', trigger: 'static' }] },
  { id: 'subsurface', label: 'The subsurface of nearby sites can be attacked', re: /^the subsurface of nearby sites can be attacked\.$/i, build: () => [{ op: 'grant', who: 'self', keyword: 'Exposes the subsurface nearby', until: 'permanent', trigger: 'static' }] },
  { id: 'ersatz', label: 'You can play an Exceptional site from your collection here, banishing this site', re: /^you can play an exceptional site from your collection here, banishing this site\.$/i, build: (_m, _on, type) => (type === 'Site' ? [{ op: 'grant', who: 'self', keyword: 'Makes way for an Exceptional site', until: 'permanent', trigger: 'static' }] : null) },
  { id: 'heirloom', label: "You may play this to replace any player's Elite or Unique site, under their control", re: /^you may play this to replace any player'?s elite or unique site, under their control\.$/i, build: (_m, _on, type) => (type === 'Site' ? [{ op: 'grant', who: 'self', keyword: 'Replaces an Elite or Unique site', until: 'permanent', trigger: 'static' }] : null) },
  { id: 'edge-void', label: 'Must always be adjacent to the void', re: /^must always be adjacent to the void\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Next to the void', until: 'permanent' }] : null) },
  { id: 'keep-one', label: 'Each player chooses one of their minions', re: /^each player chooses one of their minions\.$/i, build: () => [{ op: 'camlann', who: 'controller' }, { op: 'camlann', who: 'controller', trigger: 'asked' }] },
  { id: 'keep-one-2', label: 'Kill the rest', re: /^kill the rest\.$/i, build: () => [] }, // part of keep-one
  { id: 'suffer-same', label: 'Sacrifice up to one minion, artifact, and aura', re: /^sacrifice up to one minion, artifact,? and aura\.$/i, build: () => [{ op: 'suffer', who: 'controller' }, { op: 'suffer', who: 'controller', trigger: 'asked' }] },
  { id: 'suffer-same-2', label: 'Your opponent must sacrifice the same', re: /^your opponent must sacrifice the same\.$/i, build: () => [] }, // part of suffer-same
  { id: 'counts-as', label: 'Counts as a <name> and has +1 power for each other <name> nearby', re: /^counts as an? (.+?) and has \+(\d+) power for each other \1 nearby\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: `Counts as ${m[1]}`, until: 'permanent' }, { op: 'buff', who: 'self', atk: +m[2], def: +m[2], until: 'permanent', per: { kind: 'sameNearby', name: m[1] } }] : null) },
  { id: 'step-each', label: 'One at a time, each ally takes up to N steps', re: /^one at a time, each ally takes up to (\w+) steps?\.$/i,
    build: (m) => { const k = WORDNUM[m[1].toLowerCase()] ?? +m[1]; return k ? [{ op: 'stepEach', who: 'controller', steps: k }] : null; } },
  { id: 'road-site', label: 'Target opponent, then you, may play a site adjacent to this one', re: /^target opponent, then you, may play a site adjacent to this one\.$/i,
    build: () => [{ op: 'roadSite', who: 'controller' }, { op: 'roadSite', who: 'controller', trigger: 'asked', optional: true }] },
  // Chorus of Condemnation: "Each player chooses another to discard a card." With two players, each makes the other discard a card of their own choice.
  { id: 'each-other-discard', label: 'Each player chooses another to discard a card', re: /^each player chooses another to discard a card\.$/i,
    build: () => [{ op: 'discard', who: 'controller', n: 1 }, { op: 'ask', who: 'controller' }, { op: 'discard', who: 'controller', n: 1, trigger: 'asked' }] },
  { id: 'feed-cost', label: 'This costs (N) less to cast for each minion you sacrifice at its summoning location', re: /^this costs \((\d+)\) less to cast for each minion you sacrifice at its summoning location\.$/i,
    build: (m) => [{ op: 'castRule', who: 'controller', feed: { n: +m[1], from: ['here'], how: 'sacrifice' } }] },
  { id: 'feed-cost', label: 'You may banish minions under your control, or from your hand or cemetery, to help cast this', re: /^(?:you may )?banish minions under your control, or from your hand or cemetery, to help cast this\.$/i,
    build: () => [{ op: 'castRule', who: 'controller', feed: { n: 1, from: ['realm', 'hand', 'cemetery'], how: 'banish' } }] },
  { id: 'feed-cost-2', label: 'It costs (N) less to cast for each', re: /^it costs \((\d+)\) less to cast for each\.$/i, build: () => [] }, // part of feed-cost (Colossus: 1 each)
  { id: 'flank', label: "Teleport any number of allies at one location a chess knight's move away", re: /^teleport any number of allies at one location to another location a chess knight'?s move away\.$/i, build: () => [{ op: 'flank', who: 'controller' }] },
  { id: 'grapple', label: 'An ally shoots a projectile', re: /^an ally shoots a projectile\.$/i, build: () => [{ op: 'choose', who: 'target', only: 'ally', range: 'any', targets: false }, { op: 'shoot', n: 0, who: 'controller', fromPrev: true, tether: true }] },
  { id: 'grapple', label: 'If it hits a unit, the ally is dragged to that location, and may strike the hit unit', re: /^if it hits a unit, the ally is dragged to that location, and may strike the hit unit when it arrives\.$/i, build: () => [{ op: 'grapple', who: 'controller', strikeHit: true }] },
  { id: 'toll', label: 'The first time a lone enemy enters here each turn, strike it unless they discard a card', re: /^the first time a lone enemy enters here each turn, strike it unless they discard a card\.$/i,
    build: () => [{ op: 'toll', who: 'target', ref: true, trigger: 'enters', ev: { side: 'enemy', range: 'here', turnFirst: true, lone: true } }, { op: 'toll', who: 'controller', trigger: 'asked' }] },
  { id: 'transform-collection', label: 'Transform a minion here into a <named card> from your collection', re: /^transform a minion here into an? (.+?) from your collection\.$/i,
    build: (m) => [{ op: 'transform', who: 'target', only: 'minion', range: 'here', targets: true, intoName: m[1] }] },
  { id: 'site-rite', label: 'An ally Wards its site / An Evil ally strikes its site, then may transform it into a <site> from your collection', re: /^an (evil )?ally (wards|strikes) its site, then may transform it into an? (.+?) from your collection\.$/i,
    build: (m) => [{ op: 'siteRite', who: 'target', only: 'ally', range: 'any', targets: false, rite: /^ward/i.test(m[2]) ? 'ward' : 'strike', ...(m[1] ? { evil: true } : {}) }, { op: 'siteInto', who: 'controller', intoName: m[3], optional: true }] },
  { id: 'site-rise', label: 'May transform into a <kind>. Place Rubble underneath', re: /^may transform into an? (\w+)\.$/i, build: (m, on, type) => (type === 'Site' && subOf(m[1]) ? [{ trigger: on === 'static' ? 'activated' : on, op: 'siteRise', who: 'controller', sub: [subOf(m[1])!] }] : null) },
  { id: 'site-rise-2', label: 'Place (flooded) Rubble underneath', re: /^place (flooded )?rubble underneath\.$/i, build: (m, on, type) => (type === 'Site' ? (m[1] ? [{ trigger: on === 'static' ? 'activated' : on, op: 'castRule', who: 'controller', keyword: 'Flooded rubble' }] : []) : null) },
  // Bearserker: "You may pay the difference in cost to transform a Mortal or Bear into this from hand, untapped."
  { id: 'transform-from-hand', label: 'Pay the difference in cost to transform a <kind> into this from hand', re: /^(?:you may )?pay the difference in cost to transform an? (\w+)(?: or (\w+))? into this from (?:your )?hand(, untapped)?\.$/i,
    build: (m) => { const sb = [m[1], m[2]].filter(Boolean).map((x) => subOf(x) ?? cap(x)); return [{ trigger: 'activated', op: 'transform', who: 'target', only: 'allyMinion', range: 'any', targets: false, sub: sb, fromHand: true, payDiff: true, optional: true, ...(m[3] ? { untap: true } : {}) }]; } },
  // Sir Gareth: "Reveal from hand → Transform an allied Mortal into this."
  { id: 'transform-from-hand', label: 'Reveal from hand → Transform an allied <kind> into this', re: /^reveal (?:this )?from (?:your )?hand → transform an allied (\w+) into this\.$/i,
    build: (m) => [{ trigger: 'activated', op: 'transform', who: 'target', only: 'allyMinion', range: 'any', targets: false, sub: [subOf(m[1]) ?? cap(m[1])], fromHand: true }] },
  // Moon Clan Werewolf: "Sacrifice an allied Mortal → Summon this from your hand to the Mortal's location."
  { id: 'transform-from-hand', label: "Sacrifice an allied <kind> → Summon this from your hand to its location", re: /^sacrifice an allied (\w+) → summon this from (?:your )?hand to the \w+'?s location\.$/i,
    build: (m) => [{ trigger: 'activated', op: 'transform', who: 'target', only: 'allyMinion', range: 'any', targets: false, sub: [subOf(m[1]) ?? cap(m[1])], fromHand: true, sacTarget: true }] },
  // Sinister Pond: "Mortals here may transform into Evil from hand by paying the difference in cost."
  { id: 'transform-from-hand', label: 'Mortals here may transform into <kind> from hand by paying the difference in cost', re: /^(\w+) here may transform into (\w+) from hand by paying the difference in cost\.$/i,
    build: (m) => [{ trigger: 'activated', op: 'transform', who: 'target', only: 'allyMinion', range: 'here', targets: false, sub: [subOf(m[1].replace(/s$/i, '')) ?? cap(m[1].replace(/s$/i, ''))], intoSub: subOf(m[2]) ?? cap(m[2]), payDiff: true, optional: true, repeat: true }] },
  { id: 'token-to-ally', label: 'Summon a <token> token to an allied minion', re: /^summon an? (skeleton|foot soldier|frog|rubble) token to an allied minion\.$/i,
    build: (m) => [{ op: 'summon', who: 'controller', n: 1, token: m[1].replace(/\b\w/g, (c) => c.toUpperCase()), places: 'allyMinion' }] },
  { id: 'token-where-died', label: 'Summon a <token> where it died', re: /^summon an? (skeleton|foot soldier|frog) token where it died\.$/i,
    build: (m) => [{ op: 'summon', who: 'controller', n: 1, token: m[1].replace(/\b\w/g, (c) => c.toUpperCase()), places: 'whereDied' }] },
  { id: 'another-adjacent-location', label: 'Deal N damage to each unit at another target adjacent location', re: /^deal (\d+) damage to each (unit|minion) at another target adjacent location\.$/i,
    build: (m) => [{ op: 'damage', who: 'atTarget', range: 'adjacent', targets: true, notHere: true, n: +m[1], ...(m[2].toLowerCase() === 'minion' ? { only: 'minion' as const } : {}) }] },
  { id: 'tap-adjacent-site', label: 'Tap minions at one adjacent site', re: /^tap (minions|units) at one adjacent site\.$/i,
    build: (m) => [{ op: 'tap', who: 'atTarget', range: 'adjacent', siteKind: undefined, ...(m[1].toLowerCase() === 'minions' ? { only: 'minion' as const } : {}) }] },
  { id: 'each-there-takes', label: 'Each unit/minion there takes N damage (and is disabled until your next turn)', re: /^each (unit|minion) there takes (\d+) damage( and is disabled until your next turn)?\.$/i,
    build: (m) => { const only = m[1].toLowerCase() === 'minion' ? { only: 'minion' as const } : {}; const fx: Omit<Effect, 'on'>[] = [{ op: 'damage', who: 'atTarget', refCell: true, n: +m[2], ...only }]; if (m[3]) fx.push({ op: 'grant', who: 'atTarget', refCell: true, keyword: 'Disabled', until: 'next', ...only }); return fx; } },
  { id: 'encase', label: 'Encase target minion in ice: disabled and takes no damage until your next turn', re: /^encase (.+?) in ice\.$/i,
    build: (m) => { const v = minionOnly(nounPhrase(m[1], 'minion')); return v ? [{ op: 'grant', ...v, keyword: 'Disabled', until: 'next' }] : null; } },
  { id: 'encase-2', label: 'It is disabled and takes no damage until your next turn', re: /^it is disabled and takes no damage until your next turn\.$/i,
    build: () => [{ op: 'grant', who: 'target', ref: true, keyword: 'Immune to damage', until: 'next' }] },
  { id: 'impact-disable', label: 'On impact, all adjacent units are disabled until your next turn', re: /^on impact, all adjacent (units|minions) are disabled until your next turn\.$/i,
    build: (m) => [{ op: 'grant', who: 'nearHit', keyword: 'Disabled', until: 'next', ...(m[1].toLowerCase() === 'minions' ? { only: 'minion' as const } : {}) }] },
  { id: 'dispel-location', label: 'Destroy all auras and artifacts at target location', re: /^destroy all auras and artifacts at target location(?: up to (two|three) steps away)?\.$/i,
    build: (m) => [{ op: 'destroyPerms', who: 'atTarget', range: (m[1]?.toLowerCase() ?? 'any') as Effect['range'], targets: true }] },
  // Hotwheel: "Rolls forward two steps, striking another unit at each location it enters." (Codex "Forward", "Strike")
  { id: 'roll-forward', label: 'Rolls forward N steps, striking another unit at each location it enters', re: /^rolls forward (\w+) steps?, striking another unit at each location it enters\.$/i,
    build: (m, on) => (on !== 'static' ? [{ op: 'rollForward', who: 'self', steps: WORDNUM[m[1].toLowerCase()] ?? +m[1] }] : null) },
  // Codex "Protected from X"
  { id: 'protected', label: '… are Protected from sites / magic / all but units', re: /^(.+?) (?:are|is) protected from (sites|magic|all but units)\.$/i,
    build: (m, on) => { const v = nounPhrase(m[1]); return v && v.who !== 'target' ? [{ op: 'grant', ...v, keyword: `Protected from ${m[2].toLowerCase()}`, until: on === 'static' ? 'permanent' : 'turn' }] : null; } },
  // Codex "As If Connected"
  { id: 'wrap-all', label: 'Can move as if the opposite edges of the realm were connected', re: /^(?:this )?can move as if the opposite edges of the realm were connected\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Wraps all edges', until: 'permanent' }] : null) },
  { id: 'shoot-across', label: 'May shoot across the top and bottom edges of the realm', re: /^(?:this )?may shoot across the top and bottom edges of the realm\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Shoots across top and bottom', until: 'permanent' }] : null) },
  // Codex "Random": a D6
  { id: 'strike-d6', label: 'Strike target adjacent minion for D6 damage', re: /^strike target adjacent (minion|unit) for d6 damage\.$/i,
    build: (m) => [{ op: 'strike', who: 'target', range: 'adjacent', targets: true, dice: 6, ...(m[1].toLowerCase() === 'minion' ? { only: 'minion' as const } : {}) }] },
  { id: 'untap-damaged', label: 'Untaps the first time they take damage each turn', re: /^(?:this )?untaps the first time (?:they|it) takes? damage each turn\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Untaps when first damaged each turn', until: 'permanent' }] : null) },
  { id: 'move-water', label: 'Move to an adjacent water site', re: /^move to an adjacent water site\.$/i,
    build: () => [{ op: 'teleport', who: 'self', dest: 'adjacent', siteKind: 'water', move: 'step' }] },
  { id: 'ground-slam', label: 'An ally strikes its site. Deal N damage to other units at nearby sites', re: /^an ally strikes its site\.$/i,
    build: () => [] }, // with the next sentence (line pair below)
  { id: 'thin-ice', label: 'If minions atop this site total N or more power, submerge them', re: /^if minions atop this site total (\d+) or more power, submerge them\.$/i,
    build: (m) => [{ op: 'thinIce', who: 'controller', n: +m[1] }] },
  { id: 'equalize', label: 'Your (A) and (W) are equal to the higher of the two', re: /^your \(([AEFW])\) and \(([AEFW])\) are equal to the higher of the two\.$/i,
    build: (m, on) => { const E = { A: 'air', E: 'earth', F: 'fire', W: 'water' } as const; return on === 'static' ? [{ op: 'grant', who: 'controller', keyword: 'Threshold rule', until: 'permanent', equalize: [E[m[1].toUpperCase() as 'A'], E[m[2].toUpperCase() as 'A']] }] : null; } },
  { id: 'damage-up-nearby', label: 'Damage dealt to nearby units is increased by N this turn', re: /^damage dealt to nearby units is increased by 1 this turn\.$/i,
    build: (_m, on) => (on !== 'static' ? [{ op: 'ongoing', who: 'controller', thisTurn: true, fx: [{ op: 'grant', who: 'unitsNearby', keyword: 'Takes 1 more damage', until: 'permanent' }] }] : null) },
  { id: 'landslide', label: 'Swap this site with another adjacent site', re: /^swap this site with another adjacent site\.$/i,
    build: () => [{ op: 'swapSites', who: 'atTarget', range: 'adjacent', notHere: true }] },
  { id: 'fling', label: 'Fling / fly a unit atop this site onto a nearby site', re: /^(?:fling|fly) an? (unit|minion) atop (?:this site|here) onto a nearby site\.$/i,
    build: (m) => [{ op: 'teleport', who: 'target', range: 'here', surface: true, targets: false, dest: 'nearby', siteOnly: true, ...(m[1].toLowerCase() === 'minion' ? { only: 'minion' as const } : {}) }] },
  { id: 'eruption', label: 'Shoot three N-damage projectiles in different cardinal directions', re: /^shoot (\w+) (\d+)-damage projectiles in different cardinal directions\.$/i,
    build: (m) => [{ op: 'shoot', who: 'controller', n: +m[2], shots: WORDNUM[m[1].toLowerCase()] ?? 3, aimEach: true, distinctDirs: true }] },
  { id: 'shoot-n-damage', label: 'Shoot a N-damage projectile', re: /^shoot an? (\d+)-damage projectile\.$/i, build: (m) => [{ op: 'shoot', who: 'controller', n: +m[1] }] },
  { id: 'ash-of-effort', label: 'Sacrifice a site to draw N sites', re: /^sacrifice a site to draw (\w+) sites\.$/i,
    build: (m) => [{ op: 'destroySite', who: 'atTarget', range: 'any', allySite: true, isCost: true }, { op: 'draw', who: 'controller', n: WORDNUM[m[1].toLowerCase()] ?? +m[1], deck: 'atlas' }] },
  { id: 'cant-disabled-moved', label: "Can't be disabled or moved by force", re: /^(?:this )?can'?t be disabled or moved by force\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: "Can't be disabled", until: 'permanent' }, { op: 'grant', who: 'self', keyword: "Can't be moved by force", until: 'permanent' }] : null) },
  { id: 'void-gate', label: 'Minions here can traverse the void, gaining Voidwalk until leaving it', re: /^minions here can traverse the void, gaining voidwalk until leaving it\.$/i,
    build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'minionsHere', keyword: 'Voidwalk', until: 'permanent' }, { op: 'grant', who: 'siteHere', keyword: 'Void gate', until: 'permanent' }] : null) },
  { id: 'move-freely-away', label: '(Airborne) minions atop this move freely away', re: /^(airborne )?minions atop this (?:site )?move freely away\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'siteHere', keyword: 'Moves freely away', until: 'permanent', ...(m[1] ? { kw: 'Airborne' } : {}) }] : null) },
  { id: 'no-enter', label: "… can't enter this site", re: /^(units with (\d+) or more power|allies|enemies|enemy units|minions) can'?t (?:enter|move to) (?:this site|here)( on the ground)?( if there'?s already a minion atop)?\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'siteHere', keyword: 'No entry', until: 'permanent', noEnter: { ...(m[2] ? { minPower: +m[2] } : {}), ...(/^allies/i.test(m[1]) ? { side: 'ally' as const } : /^enem/i.test(m[1]) ? { side: 'enemy' as const } : {}), ...(m[4] ? { occupied: true } : {}), ...(m[3] ? { ground: true } : {}) } }] : null) },
  { id: 'gain-control', label: 'Gain control of …', re: /^gain control of (.+?)( this turn)?( and untap it)?\.$/i,
    build: (m) => { const v = minionOnly(nounPhrase(m[1], 'minion')); if (!v) return null; const fx: Omit<Effect, 'on'>[] = [{ op: 'control', ...v, until: m[2] ? 'turn' : 'permanent' }]; if (m[3]) fx.push({ op: 'untap', who: 'target', ref: true }); return fx; } },
  { id: 'summon-token-each', label: 'Summon a token to each … site', re: new RegExp(`^summon ${NUM} (foot soldier|skeleton|frog)(?: tokens?)? (?:token )?to (each other adjacent site|each adjacent location|each (?:site you control|allied site) that borders an enemy site|each site near your avatar|an allied site|an allied minion)\\.$`, 'i'),
    build: (m) => { const w = m[3].toLowerCase(); const places = /adjacent location/.test(w) ? 'adjacentLocations' : /adjacent/.test(w) ? 'adjacentSites' : /borders/.test(w) ? 'bordersEnemy' : /avatar/.test(w) ? 'nearAvatar' : /allied minion/.test(w) ? 'allyMinion' : 'allySite';
      return [{ op: 'summon', ...amount(m[1]), token: m[2].replace(/\b\w/g, (c) => c.toUpperCase()), places, ...(places === 'allyMinion' ? { who: 'target' as const, only: 'allyMinion' as const, range: 'any' as const } : places === 'allySite' ? { who: 'atTarget' as const, range: 'any' as const } : { who: 'controller' as const }) }]; } },
  // Codex "Outerbound": the engine reads the word from the card's text (isDisabled); this only marks the sentence as read
  { id: 'outerbound', label: 'Outerbound', re: /^outerbound\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Outerbound', until: 'permanent' }] : null) },
  { id: 'lasts', label: 'Lasts N of your turns', re: /^lasts (\w+) of your turns\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'lasts', who: 'self', n: WORDNUM[m[1].toLowerCase()] ?? +m[1] }] : null) },
  { id: 'affected-flooded', label: 'Affected sites are flooded', re: /^affected (?:\w+ )?sites are flooded\.$/i, build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'affectedSites', keyword: 'Flood', until: 'permanent' }] : null) },
  // rule cluster evade-attack: an attacked unit gets away instead of fighting; reaction spells cast during an attack
  { id: 'evade-attack', label: 'When attacked, may teleport away to evade the attack', re: /^whenever .+? (?:is|are) attacked, (?:it|they) may teleport to another nearby location(?: or void)? to evade the attack\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Evades by teleport', until: 'permanent' }] : null) },
  { id: 'evade-attack', label: 'When a weaker ally here is attacked, may return it to hand', re: /^whenever a weaker allied minion here is attacked, you may return it to its owner'?s hand\.$/i, build: (_m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Rescues weaker allies here', until: 'permanent' }] : null) },
  { id: 'evade-attack', label: 'May be cast when an ally is attacked / defends', re: /^may be cast when an ally (is attacked|defends a site or another unit)\.$/i, build: (m, _on, type) => (type === 'Magic' ? [{ op: 'castRule', who: 'controller', reaction: /attacked/i.test(m[1]) ? 'attacked' as const : 'defends' as const }] : null) },
  { id: 'evade-attack', label: 'An attacked ally may move to an adjacent location to evade', re: /^an attacked ally may move to another adjacent location to evade the attack\.$/i, build: (_m, on, type) => (type === 'Magic' ? [{ op: 'castRule', who: 'controller', reaction: 'attacked' as const }] : null) },
  { id: 'evade-attack', label: 'The defending ally gains +N power this turn', re: /^the ally gains \+(\d+) power this turn\.$/i, build: (m, _on, type) => (type === 'Magic' ? [{ op: 'castRule', who: 'controller', reaction: 'defends' as const, n: +m[1] }] : null) },
  { id: 'first-damage', label: 'Prevent the first damage each turn', re: /^the first time .+? would take damage each turn, prevent that damage\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: 'self', keyword: 'Prevent first damage each turn', until: 'permanent' }] : null) },
  { id: 'destroy-site', label: 'Destroy a nearby site', re: /^destroy (?:a|target) (nearby |adjacent )?site\.$/i,
    build: (m) => [{ op: 'destroySite', who: 'atTarget', range: (m[1]?.trim() || 'any') as Effect['range'], siteKind: undefined }] },
  { id: 'after-site-rubble', label: 'If you played an earth site, fill a void with Rubble', re: /^if you played an? (air|earth|fire|water) site, fill a void adjacent to you with rubble\.$/i,
    build: (m) => [{ op: 'rubble', who: 'atTarget', range: 'adjacent', afterSite: m[1].toLowerCase() as Element }] },
  { id: 'replace-rubble', label: 'Replace an adjacent Rubble with your top site', re: /^(?:replace an adjacent rubble with the top(?:most)? site of your atlas|play a site from the top of your atlas to an adjacent rubble)\.$/i,
    build: (m) => [{ op: 'replaceRubble', who: 'atTarget', range: 'adjacent', ...(/^play/i.test(m[0]) ? { played: true } : {}) }] },
  { id: 'choose-location', label: 'Target a location', re: /^target (?:an? )?(nearby |adjacent )?location(?: up to (two|three) steps away)?\.$/i, build: (m) => [{ op: 'choose', who: 'atTarget', range: (m[1]?.trim() || m[2]?.toLowerCase() || 'any') as Effect['range'], targets: true }] },
  { id: 'damage-air-cast', label: 'Damage equal to the (A) on spells cast this turn', re: /^deal damage to another random unit there equal to the sum of \((A|E|F|W)\) on spells you'?ve cast this turn\.$/i,
    build: (m) => (m[1] === 'A' ? [{ op: 'damage', who: 'atTarget', refCell: true, random: 1, other: true, amount: 'airCastThisTurn' }] : null) },
  { id: 'flood-near-water', label: 'Flood a site near your body of water', re: /^flood a site (?:near|adjacent to) your body of water until you do so again\.$/i, build: () => [{ op: 'flood', who: 'atTarget', range: 'any' }] },
  { id: 'tap-without', label: 'Tap minions without a keyword there', re: /^tap minions without (\w+) there\.$/i,
    build: (m) => { const k = KEYWORDS.find((x) => x.toLowerCase() === m[1].toLowerCase()); return k ? [{ op: 'tap', who: 'atTarget', refCell: true, only: 'minion', notKw: k }] : null; } },
  { id: 'lose-keyword', label: '… lose a keyword', re: new RegExp(`^(.+?) (?:permanently )?loses? (${KEYWORDS.join('|')})\\.$`, 'i'),
    build: (m, on) => { const v = nounPhrase(m[1]); const k = KEYWORDS.find((x) => x.toLowerCase() === m[2].toLowerCase()); return v && k && on === 'static' && v.who !== 'target' ? [{ op: 'grant', ...v, keyword: 'Loses ' + k, until: 'permanent' }] : null; } },
  { id: 'protection', label: "… can't be targeted / damaged / attacked / moved / destroyed", re: /^(.+?) can'?t be ((?:targeted|damaged|attacked|intercepted|moved by force|moved|destroyed|banished|immobilized|disabled|modified)(?:(?:, | or |, or )(?:targeted|damaged|attacked|intercepted|moved by force|moved|destroyed|banished|immobilized|disabled|modified))*)( by magic)?\.$/i,
    build: (m, on) => {
      if (on !== 'static') return null;
      const t = m[1].toLowerCase(); const siteToo = /^this site and minions here$/.test(t);
      const v = siteToo ? { who: 'self' as const } : nounPhrase(m[1]); if (!v || v.who === 'target') return null;
      const out: Omit<Effect, 'on'>[] = [];
      for (const w0 of m[2].split(/, or |, | or /)) {
        const w = w0.trim().toLowerCase(); const magic = !!m[3];
        const kw = w === 'targeted' ? (magic ? "Can't be targeted by magic" : null) : w === 'damaged' ? (magic ? "Can't be damaged by magic" : 'Immune to damage') : w === 'attacked' ? "Can't be attacked"
          : w === 'moved by force' || w === 'moved' ? "Can't be moved by force" : w === 'destroyed' ? "Can't be destroyed" : w === 'banished' ? "Can't be banished" : w === 'intercepted' ? "Can't be intercepted" : w === 'immobilized' ? "Can't be immobilized" : w === 'disabled' ? "Can't be disabled" : w === 'modified' && v.who === 'self' ? "Can't be modified" : null;
        if (kw === null) return null;
        out.push({ op: 'grant', ...v, keyword: siteToo ? 'Protects this site from attacks' : kw, until: 'permanent' });
      }
      return out;
    } },
  { id: 'immune', label: 'Immune to fire damage / Lethal', re: /^(?:this is |(.+?) (?:are|is) )?immune to (fire|water|air|earth) damage\.$|^(?:this is |(.+?) (?:are|is) )?immune to (lethal|damage|death blows)\.$/i,
    build: (m, on) => { if (on !== 'static') return null; const who = m[1] ?? m[3]; const v = who ? nounPhrase(who) : { who: 'self' as const }; if (!v || v.who === 'target') return null; const kw = m[2] ? `Immune to ${m[2].toLowerCase()} damage` : /lethal/i.test(m[4]) ? 'Immune to Lethal' : /damage/i.test(m[4]) ? 'Immune to damage' : null; return kw ? [{ op: 'grant', ...v, keyword: kw, until: 'permanent' }] : null; } },
  { id: 'cant-act', label: "… can't untap / attack / defend", re: /^(.+?) can'?t (untap|attack|attack or defend|defend)\.$/i,
    build: (m, on) => { const v = nounPhrase(m[1]); if (!v || on !== 'static' || v.who === 'target') return null; const w = m[2].toLowerCase(); return (w === 'attack or defend' ? ["Can't attack", "Can't defend"] : [w === 'untap' ? "Can't untap" : w === 'attack' ? "Can't attack" : "Can't defend"]).map((keyword) => ({ op: 'grant' as const, ...v, keyword, until: 'permanent' as const })); } },
  { id: 'lose-and-are', label: '… lose X and are Y', re: new RegExp(`^(.+?) loses? (${KEYWORDS.join('|')}) and (?:are|is) (${KEYWORDS.join('|')})\\.$`, 'i'),
    build: (m, on) => { const v = nounPhrase(m[1]); const a = KEYWORDS.find((x) => x.toLowerCase() === m[2].toLowerCase()), b = KEYWORDS.find((x) => x.toLowerCase() === m[3].toLowerCase()); return v && a && b && on === 'static' && v.who !== 'target' ? [{ op: 'grant', ...v, keyword: 'Loses ' + a, until: 'permanent' }, { op: 'grant', ...v, keyword: b, until: 'permanent' }] : null; } },
  { id: 'are-keyword', label: '… are Spellcasters / are disabled', re: new RegExp(`^(.+?) (?:is|are) (?:an? )?(${KEYWORDS.join('|')}|spellcasters|disabled)\\.$`, 'i'),
    build: (m, on) => { const v = nounPhrase(m[1]); const w = m[2].toLowerCase().replace(/s$/, ''); const k = KEYWORDS.find((x) => x.toLowerCase() === w); return v && k && on === 'static' && v.who !== 'target' && v.who !== 'self' ? [{ op: 'grant', ...v, keyword: k, until: 'permanent' }] : null; } },
  { id: 'break-wards', label: 'Break nearby Wards', re: /^break (nearby|adjacent|all) wards\.$/i,
    build: (m) => [{ op: 'unward', who: m[1].toLowerCase() === 'all' ? 'allMinions' : 'unitsNearby' }] },
  { id: 'fully-heal', label: 'Fully heal …', re: /^fully heal (.+?)\.$/i, build: (m) => { const v = nounPhrase(m[1]); return v ? [{ op: 'heal', n: 99, ...v }] : null; } },
  { id: 'bearer-number', label: 'Bearer has Ranged N / Movement +N', re: /^(bearer|this) has (ranged|movement) \+?(\d+)\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'grant', who: m[1].toLowerCase() === 'bearer' ? 'bearer' : 'self', keyword: m[2].toLowerCase() === 'ranged' ? 'Ranged' : 'Movement', n: +m[3], until: 'permanent' }] : null) },
  { id: 'have-additional', label: 'You have an additional (E)(F)(W)(A)', re: /^you have an additional ((?:\([AEFW]\))+)\.$/i,
    build: (m, on) => (on === 'static' ? [{ op: 'provide', who: 'controller', el: elementsOf(m[1]) }] : null) },
  { id: 'summon-anywhere', label: 'Summon N tokens (you choose where)', re: new RegExp(`^summon ${NUM} (foot soldier|skeleton|frog)(?: token)?s?(?: tokens?)?\\.$`, 'i'),
    build: (m) => [{ op: 'summon', ...amount(m[1]), who: 'atTarget', range: 'any', token: m[2].replace(/\b\w/g, (c) => c.toUpperCase()) }] },
  { id: 'raise-dead', label: 'Summon a random dead minion', re: /^summon a random dead minion\.$/i, build: () => [{ op: 'raise', who: 'atTarget', range: 'any' }] },
  { id: 'cost-less', label: 'Costs (N) less to cast if …', re: new RegExp(`^costs? ${MANA} less to cast(?: if (.+?))?\\.$`, 'i'),
    build: (m) => { if (!m[2]) return [{ op: 'castRule', who: 'self', less2: manaOf(m[1]) }]; const w = condOf(m[2]); return w ? [{ op: 'castRule', who: 'self', less2: manaOf(m[1]), when: w }] : null; } },
  { id: 'cast-from-cemetery', label: 'May be cast from your cemetery', re: /^(?:you )?may (?:be )?cast(?: this(?: spell)?)? from your cemetery(, banishing it afterward)?\.$/i,
    build: (m) => [{ op: 'castRule', who: 'self', fromCemetery: true, ...(m[1] ? { banishAfter: true } : {}) }] },
  { id: 'cast-by-ally', label: 'May be cast by any ally / an allied X', re: /^may be cast by (?:any ally|an? (?:allied )?(\w+)(?: or (\w+))?|(\w+) and (\w+))\.$/i,
    build: (m) => { const subs = [m[1], m[2], m[3], m[4]].filter(Boolean).map((x) => subOf(x!)); if (subs.some((x) => !x)) return null; return [{ op: 'castRule', who: 'self', byAlly: true, ...(subs.length ? { bySub: subs as string[] } : {}) }]; } },
  // deck-building rules apply when the deck is built (Decks screen), not during play
  // "may include any number of" is enforced by the deck builder (src/data/decks.ts copyLimit); "can't / must contain" is shown, not enforced
  { id: 'deckbuilding', label: 'Deck-building rule', re: /^your (?:spellbook|atlas|deck) (?:may include any number of|can'?t contain|must contain) .+\.$/i, build: () => [] },
  { id: 'prevent', label: 'Takes no / less damage (from …)', re: /^(.+?) takes? (no|(\d+) less) damage(?: from (.+?))?\.$/i,
    build: (m, on) => {
      if (on !== 'static') return null;
      const v = nounPhrase(m[1]); if (!v || v.who === 'target' || v.who === 'atTarget') return null;
      const f: Partial<Effect> = m[3] ? { less: +m[3] } : {};
      if (m[4]) {
        const src = m[4].toLowerCase(); let mm: RegExpMatchArray | null;
        if ((mm = src.match(/^units with (\d+) or more power$/))) f.fromMinPower = +mm[1];
        else if ((mm = src.match(/^(fire|water|air|earth) spells$/))) { f.fromElement = mm[1]; f.fromMagic = true; }
        else if (/^magic(?: spells)?$|^spells$/.test(src)) f.fromMagic = true;
        else if ((mm = src.match(/^(deserts|rivers|towers|villages)$/))) f.fromSite = [mm[1].replace(/s$/, '').replace(/^./, (c) => c.toUpperCase())];
        else { const subs = src.replace(/ minions$/, '').split(/,? (?:and|or) |, /).map((w) => subOf(w.trim())); if (!subs.length || subs.some((x) => !x)) return null; f.fromSub = subs as string[]; }
      }
      return [{ op: 'prevent', ...v, ...f }];
    } },
  // restrictions on itself
  { id: 'cant', label: "Can't defend / intercept", re: /^(?:this )?can'?t (defend or intercept|defend|intercept|move to defend)\.$/i,
    build: (m, on) => (on === 'static' ? (/defend or intercept/i.test(m[1]) ? ["Can't defend", "Can't intercept"] : [m[1].toLowerCase() === 'defend' ? "Can't defend" : m[1].toLowerCase() === 'intercept' ? "Can't intercept" : "Can't move to defend"]).map((keyword) => ({ op: 'grant' as const, who: 'self' as const, keyword, until: 'permanent' as const })) : null) },
  // tokens
  { id: 'summon-token', label: 'Summon a … token here', re: new RegExp(`^summon ${NUM} (foot soldier|skeleton|frog|bruin|tawny)(?: token)?s?(?: tokens?)? (?:here|there|to (?:its|this) location|at (?:its|this) location)\\.$`, 'i'),
    build: (m) => [{ op: 'summon', ...amount(m[1]), who: 'controller', token: m[2].replace(/\b\w/g, (c) => c.toUpperCase()) }] },
];

/** Which ops make sense for each trigger. A static line can only change stats, keywords, prevention and what a card provides. */
const OK_FOR: Partial<Record<Trigger, Effect['op'][]>> = { static: ['buff', 'grant', 'provide', 'prevent', 'lasts', 'castRule'] };

export interface ReadLine { text: string; on: Trigger | 'keywords'; effects: Effect[]; manual: string[] }
export interface Reading { effects: Effect[]; lines: ReadLine[]; manual: string[] }

/** Normalize card text: reminder text in parentheses is dropped, but symbols such as (A) (F) (1) (X) are kept. */
const strip = (t: string) => t.replace(/\r/g, '').replace(/^((?:Lance|Charge|Airborne|Stealth|Ward|Lethal|Burrowing|Submerge|Voidwalk|Spellcaster)(?:, \w+)*)\. (Genesis|Deathrite|Tap)\b/gm, '$1\n\n$2').replace(/\([^()]*\)/g, (p) => (/^\((\d+|[AEFWX])\)$/.test(p) ? p : '')).replace(/->/g, '→').replace(/[‘’]/g, "'").replace(/[ \t]+/g, ' ');

/** Split a line's body into sentences. */
const sentences = (body: string) => body.split(/(?<=[.!])\s+(?=[A-Z①-⑳(])/).map((x) => x.trim()).filter(Boolean).map((x) => (/[.!]$/.test(x) ? x : x + '.'));

function matchSentence(sentence: string, on: Trigger, type: CardType, top = true): { got: Omit<Effect, 'on'>[]; rule: string } | null {
  // "This shoot a projectile." (plural card names): the verb without its subject
  const plural = sentence.match(/^this (shoot|strike|deal|draw|gain|heal|untap|tap|summon|kill|destroy|banish) (.+)$/i);
  if (plural) return matchSentence(cap(plural[1]) + ' ' + plural[2], on, type, top);
  // "You may pay ① to X." — X costs mana and is optional
  const pay = sentence.match(new RegExp(`^(?:you may )?pay ${MANA} to (.+)$`, 'i'));
  if (pay) { const r = matchSentence(cap(pay[2]), on, type, false); if (r) return { got: r.got.map((e, i) => ({ ...e, ...(i === 0 ? { pay: manaOf(pay[1]) } : {}), ...(/^you may/i.test(sentence) ? { optional: true } : {}) })), rule: 'pay+' + r.rule }; }
  { const ia = sentence.match(/^if able, (.+)$/i); if (ia) return matchSentence(cap(ia[1]), on, type, top); }
  // conditions: "X while Warded." "If you're on Death's Door, X." "X unless adjacent to an allied Spellcaster."
  let cm: RegExpMatchArray | null;
  if (top && ((cm = sentence.match(/^(?:if|while) ([^,]+), (.+)$/i)) || (cm = sentence.match(/^(.+?),? (?:while|if|unless|during) (.+?)\.$/i)))) {
    const lead = /^(?:if|while) /i.test(sentence);
    const condText = lead ? cm[1] : cm[2]; const body = lead ? cap(cm[2]) : cm[1] + '.';
    const w = condOf(condText, /\bunless\b/i.test(sentence) && !lead, /\bduring\b/i.test(sentence) && !lead);
    if (w) { const r = matchSentence(body, on, type, false); if (r) return { got: r.got.map((e) => ({ ...e, when: w })), rule: 'cond+' + r.rule }; }
  }
  // a bare keyword on a permanent: "Disabled." (after a condition was taken off)
  const bare = sentence.match(new RegExp(`^(${KEYWORDS.join('|')})\\.$`, 'i'));
  if (bare && on === 'static') return { got: [{ op: 'grant', who: 'self', keyword: KEYWORDS.find((k) => k.toLowerCase() === bare[1].toLowerCase())!, until: 'permanent' }], rule: 'bare-keyword' };
  // wrappers that do not change what happens: "When it arrives, …", "… on arrival", "… if it is untapped"
  let w: RegExpMatchArray | null;
  if ((w = sentence.match(/^(?:when it arrives|upon arrival|on arrival|just for fun), (.+)$/i))) return matchSentence(cap(w[1]), on, type, top);
  if ((w = sentence.match(/^(.+?) (?:on arrival|upon arrival|when it arrives|if (?:it is|it's) untapped|if able)\.$/i))) { const r = matchSentence(w[1] + '.', on, type, top); if (r) return r; }
  if ((w = sentence.match(/^(.+?) anywhere in the realm\.$/i))) return matchSentence(w[1] + '.', on, type, top);
  if (/^(?:he|she) (?:gains|takes|strikes|kills|untaps|may|has|deals) /i.test(sentence) && type !== 'Magic') return matchSentence('This ' + sentence.replace(/^\w+ /, ''), on, type, top);
  // a sentence with no subject is about the card itself: "Has Airborne." "Gains +1 power this turn."
  if (/^can'?t (be |untap|attack|defend)|^is immune/i.test(sentence) && type !== 'Magic') return matchSentence('This ' + sentence.charAt(0).toLowerCase() + sentence.slice(1), on, type, top);
  if (/^(has|have|gains|takes) /i.test(sentence) && type !== 'Magic') { const r = matchSentence('This ' + sentence.charAt(0).toLowerCase() + sentence.slice(1), on, type, top); if (r) return r; }
  if (/^gain [+\-−]\d+ power/i.test(sentence) || new RegExp(`^gain (?:${KEYWORDS.join('|')}) this turn\\.$`, 'i').test(sentence)) return matchSentence('This gains ' + sentence.slice(5), on, type, top);
  // ", if it's a minion": only a minion bearer gets it, an Avatar bearer does not (rulebook p5: Avatars never leave the surface)
  if (/, if it'?s a minion\.$/i.test(sentence)) { const r = matchSentence(sentence.replace(/, if it'?s a minion\.$/i, '.'), on, type, top); return r ? { got: r.got.map((e) => ({ ...e, only: 'minion' as const })), rule: r.rule + '+minion' } : null; }
  // "You may X." / "May X." / "This may X.": X is optional for the player
  const may = top && sentence.match(/^(?:you |this |it |she |he |they |bearer )?may (.+)$/i);
  if (may) { const r = matchSentence(may[1].replace(/^./, (c) => c.toUpperCase()), on, type, false); if (r) return { got: r.got.map((e) => (e.ifPrev ? e : { ...e, optional: true })), rule: 'may+' + r.rule }; }
  for (const r of RULES) {
    const mm = sentence.match(r.re); if (!mm) continue;
    const b = r.build(mm, on, type);
    if (b && b.every((e) => e.trigger || !OK_FOR[on] || OK_FOR[on]!.includes(e.op))) return { got: b, rule: r.id };
  }
  // "A, then B." / "A and you heal 3." — both halves must read on their own
  const parts = sentence.replace(/\.$/, '').split(/,? (?:and )?then |, and (?=(?:you|deal|draw|gain|heal|untap|tap|kill|destroy|banish|summon|give|return|each|your)\b)| and (?=(?:you heal|you gain|draw|untap|tap|deal|make|may)\b)/i);
  if (parts.length > 1) {
    const all: Omit<Effect, 'on'>[] = []; const ids: string[] = [];
    for (const part of parts) {
      // "…, then you may X": that half is the player's option
      const opt = part.trim().match(/^you may (.+)$/i); const text = (opt ? opt[1] : part.trim()).replace(/^./, (c) => c.toUpperCase()) + '.';
      const r = matchSentence(text, on, type, false); if (!r) return null;
      all.push(...(opt ? r.got.map((e) => ({ ...e, optional: true })) : r.got)); ids.push((opt ? 'may+' : '') + r.rule);
    }
    return { got: all, rule: ids.join('+') };
  }
  return null;
}

const cap = (t: string) => t.replace(/^./, (c) => c.toUpperCase());
/** The conditions the reader understands. Null when the wording is not one of them. */
function condOf(t0: string, unless = false, during = false): Cond | null {
  const t = t0.trim().toLowerCase().replace(/’/g, "'"); let m: RegExpMatchArray | null; let w: Cond | null = null;
  if (during) { if (/^(enemy|opponents?'?s?|your opponent'?s?) turns?$/.test(t)) w = { k: 'enemyTurn' }; else if (/^your turns?$/.test(t)) w = { k: 'yourTurn' }; }
  else if (/^(?:it'?s |this is |in )?(?:in )?your back row$/.test(t)) w = { k: 'backRow' };
  else if (/^you have more life than (?:each|your) opponents?$/.test(t)) w = { k: 'moreLife' };
  else if (/^you have less life than (?:each|your) opponents?$/.test(t)) w = { k: 'lessLife' };
  else if (/^you control fewer sites than (?:any|each|your) opponents?$/.test(t)) w = { k: 'fewerSites' };
  else if (/^no enemy units occupy this site$/.test(t)) w = { k: 'noEnemiesHere' };
  else if (/^(?:this is |it'?s )?warded$/.test(t)) w = { k: 'warded' };
  else if (/^(?:it'?s |this is )?adjacent to an allied ward$/.test(t)) w = { k: 'adjacentWard' };
  else if (/^(?:it'?s |this is )?stealthed$/.test(t)) w = { k: 'stealthed' };
  else if (/^(?:it'?s |this is )?attacking$/.test(t)) w = { k: 'attacking' };
  else if ((m = t.match(/^there are ([\w ]+?) in your cemetery$/))) { const kinds = m[1].split(/ or | and |, /).map((x) => x.trim()); const subs = kinds.map((x) => subOf(x)); const types = kinds.map((x) => ({ sites: 'Site', site: 'Site', minions: 'Minion', spells: 'spell' } as Record<string, string>)[x]);
    const names = kinds.filter((x, i) => !subs[i] && !types[i]).map((x) => cap(x.replace(/s$/, '')));
    if (names.every((x) => /^[A-Z][a-z]+$/.test(x))) w = { k: 'inCemetery', subs: subs.filter(Boolean) as string[], types: types.filter(Boolean) as string[], ...(names.length ? { names } : {}) }; }
  else if (/^(?:there are )?no enemies are nearby$|^there are no enemies nearby$/.test(t)) w = { k: 'noEnemiesNearby' };
  else if (/^(?:you'?re|you are) on death'?s door$/.test(t)) w = { k: 'deathsDoor' };
  else if (/^you'?ve lost life this turn$/.test(t)) w = { k: 'lostLife' };
  else if (/^(?:this is |it'?s )?in the void$/.test(t)) w = { k: 'inVoid' };
  else if (/^there are no enemies here$/.test(t)) w = { k: 'noEnemiesHere' };
  else if ((m = t.match(/^you control (another|an?) (\w+)$/))) { const sb = subOf(m[2]); if (sb) w = { k: 'control', sub: sb, ...(m[1] === 'another' ? { other: true } : {}) }; }
  else if ((m = t.match(/^there are dead (\w+)$/))) { const sb = subOf(m[1]); w = sb ? { k: 'dead', sub: sb } : { k: 'dead', name: cap(m[1]) }; }
  else if ((m = t.match(/^(?:this is |it'?s )?atop an? (\w+)$/))) { const sb = subOf(m[1]) ?? cap(m[1].replace(/s$/, '')); w = { k: 'atop', sub: sb }; }
  else if ((m = t.match(/^adjacent to an? (\w+) ally$/)) && subOf(m[1])) w = { k: 'adjacentAlly', sub: subOf(m[1])! };
  else if ((m = t.match(/^adjacent to an allied (\w+)$/))) { const sb = subOf(m[1]) ?? KEYWORDS.find((k) => k.toLowerCase() === m![1]); if (sb) w = { k: 'adjacentAlly', sub: sb }; }
  else if ((m = t.match(/^an? (allied |enemy )?(\w+?)(?: minion)? died (this turn|last turn|on your opponent'?s last turn)$/))) {
    const sb = m[2] === 'minion' || m[2] === 'ally' || m[2] === 'enemy' ? undefined : subOf(m[2]);
    if (sb !== null) w = { k: 'died', ...(sb ? { sub: sb } : {}), ...(m[1] || m[2] === 'ally' ? { side: /enemy/.test(m[1] ?? '') ? 'enemy' as const : 'ally' as const } : m[2] === 'enemy' ? { side: 'enemy' as const } : {}), span: /opponent/.test(m[3]) ? 'oppLastTurn' : m[3] === 'last turn' ? 'lastTurn' : 'thisTurn' };
  }
  else if ((m = t.match(/^you cast an? (non-)?(air|earth|fire|water) spell this turn$/))) w = { k: 'castThisTurn', ...(m[1] ? { notEl: m[2] as Element } : { sub: m[2] }) };
  if (w && unless) w.not = true;
  return w;
}
/** "Whenever a nearby allied minion dies" → which deaths count. Null when a word is not understood. */
function eventFilter(q: string, np: string, where?: string): EventFilter | null {
  const sel = nounPhrase(`${q.toLowerCase() === 'another' ? 'another' : 'an'} ${np}`); if (!sel) return null;
  const f: EventFilter = {};
  if (sel.only === 'minion' || sel.only === 'enemyMinion' || sel.only === 'allyMinion') f.minion = true;
  if (sel.only === 'enemy' || sel.only === 'enemyMinion') f.side = 'enemy';
  if (sel.only === 'ally' || sel.only === 'allyMinion') f.side = 'ally';
  if (sel.only === 'avatar') return null;
  if (sel.sub) f.sub = sel.sub;
  if (sel.other) f.other = true;
  const w = (where ?? '').trim().toLowerCase() || (sel.range && sel.range !== 'any' ? sel.range : '');
  if (w === 'here') f.range = 'here'; else if (w === 'nearby' || w === 'adjacent') f.range = 'nearby';
  return f;
}
/** Codex "Abilities that Reference the Card's Own Name": a card may call itself by part of its name ("Four Waters" on Four Waters of Paradise,
 *  "the Colossus" on I Am Colossus!, "this Omphalos" on Algor Omphalos, "Michael" on Saint Michael). Those become the full name here. */
const NAME_STOP = new Set(['the', 'of', 'and', 'a', 'an', 'in', 'to', 'for', 'from', 'this', 'that', 'his', 'her', 'its', 'saint', 'sir', 'dame', 'king', 'queen', 'lord', 'lady', 'captain', 'old', 'great', 'grand', 'young', 'mother', 'father', 'brother', 'sister',
  ...['air', 'earth', 'fire', 'water', 'site', 'minion', 'artifact', 'aura', 'magic', 'avatar', 'spell', 'spellcaster', 'unit', 'token', 'realm', 'void', 'ward', 'tower', 'river', 'desert', 'village', 'land', 'death', 'life', 'power', 'mana', 'evil']]);
function nameParts(rules: string, name: string): string {
  if (!name || !/\s/.test(name) && !/[!?]$/.test(name)) return rules;
  const words = name.replace(/[!?,]/g, '').split(/\s+/);
  const cands = new Set<string>();
  if (/[!?]$/.test(name)) cands.add(name.replace(/[!?]+$/, ''));
  const lead = name.split(/ of | the |, | in | from /)[0]; if (lead && lead !== name && lead.split(' ').length > 1) cands.add(lead);
  for (const w of words) if (/^\p{Lu}[\p{L}'’]{3,}$/u.test(w) && !NAME_STOP.has(w.toLowerCase()) && !KEYWORDS.some((k) => k.toLowerCase() === w.toLowerCase()) && !subOf(w)) cands.add(w.replace(/['’]s$/, ''));
  let out = rules;
  for (const c of [...cands].sort((a, b) => b.length - a.length)) {
    const e = c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // only where the full name is not what is written, and never inside a longer capitalised name
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:[Tt]he |[Tt]his )?${e}(?![\\p{L}\\p{N}])(?! (?:an?|the|target|all|each|any|your|up)\\b)`, 'gu'), (hit, off: number, all: string) => {
      const i = all.lastIndexOf(name, off + hit.length); if (i >= 0 && i <= off && off + hit.length <= i + name.length) return hit; // part of the full name
      if (/^ tokens?\b/i.test(all.slice(off + hit.length))) return hit; // a token's name (Gift of the Frog: "Summon a Frog token")
      const before = all.slice(Math.max(0, off - 2), off); const next = all.slice(off + hit.length).match(/^ (\p{Lu}\p{L}+)/u);
      if (/^\p{Lu}/u.test(all.slice(off + hit.length + 1)) && next && !/^(?:Genesis|Deathrite)$/.test(next[1]) && !words.includes(next[1])) return hit; // another name ("Michael Scott")
      // at the start of a sentence a word of the name is usually the verb of an instruction ("Freeze nearby enemies", "Shift the realm"): there only when a verb follows it
      const starts = off === 0 || /(?:[.!→\n]\s*|—\s*)$/.test(all.slice(Math.max(0, off - 3), off));
      if (starts && !/^(?:the|this) /i.test(hit) && !/^ (?:may|can|can'?t|cannot|must|has|is|isn'?t|doesn'?t|deals|takes|gains|loses|enters|leaves|attacks|strikes|dies|draws|casts|moves|flows|automatically|fights|kills|destroys|banishes|summons|shoots|untaps|taps|gets|becomes|costs|heals|steps|returns|carries|comes|goes|provides|counts|and|or|'s)\b/i.test(all.slice(off + hit.length))) return hit;
      void before; return name; });
  }
  return out;
}
/** Read a card's whole rules text into effects. Unread sentences become `manual` effects. */
let altGroup = 0;
export function readRules(type: CardType, rules: string, name = ''): Reading {
  const out: Reading = { effects: [], lines: [], manual: [] };
  // a paragraph with a second ability after the first ("You may summon Spirits to affected sites. When you summon a Spirit here, …") is read as two lines
  const joined = rules.replace(/\r/g, '').split('\n').reduce<string[]>((acc, l) => { const t = l.trim(); if (!t) { acc.push(''); return acc; } // a sentence the card breaks across two lines ("… summon a¶Foot Soldier token …") is one line
    let k = acc.length - 1; while (k >= 0 && !acc[k]) k--; const prev = k >= 0 ? acc[k] : '';
    if (prev && !/[.!:"”)]$/.test(prev) && (/\b(?:an?|the|of|to|and|or|this|wall)$/i.test(prev) && !KEYWORD_LINE.test(prev)) ) { acc[k] = prev + ' ' + t; return acc; }
    acc.push(t); return acc; }, []).join('\n');
  const lines = strip(nameParts(joined, name)).split('\n').map((l) => l.trim()).filter(Boolean).flatMap((l) => (type === 'Magic' ? [l] : l.split(/(?<=[.!])\s+(?=(?:Whenever |When you |When (?:this|bearer|an?|another) |When the star falls|At the (?:start|end|beginning) of |After each turn|Lasts \w+ of your turns))/)));
  // 'Bearer has "Tap → …"', 'Minions here have "Tap → Gain (1)."': the quoted ability is read as a line of its own, then marked
  const lentLines = new Map<number, NonNullable<Effect['lent']>>(); const bearerLines = new Map<number, string>();
  { const out2: string[] = [];
    for (const l of lines) { let w: RegExpMatchArray | null;
      if ((w = l.match(/^(?:(Spellcaster|Ordinary) )?Bearer( strikes first and)? has [“"](.+?)\.?[”"]\.?$/i))) {
        if (w[2]) out2.push('Bearer strikes first.');
        bearerLines.set(out2.length, (w[1] ?? '').toLowerCase()); out2.push(w[3].replace(/\b(?:this unit|they)\b/gi, 'bearer').replace(/->/g, '→').replace(/^bearer/, 'Bearer') + '.'); continue; }
      if ((w = l.match(/^(Minions|Units|Other units|Avatars) (here|at this site|nearby) have [“"](Tap|Discard an? (?:card|spell|site))(.+?)\.?[”"]\.?$/i)) && !/give (?:this|.+?) a push/i.test(l)) {
        lentLines.set(out2.length, /^avatars/i.test(w[1]) ? 'avatarsNearby' : /^other/i.test(w[1]) ? 'othersHere' : /^minions/i.test(w[1]) ? 'minionsHere' : 'unitsHere'); out2.push(w[3] + w[4] + '.'); continue; }
      out2.push(l);
    }
    lines.splice(0, lines.length, ...out2); }
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const needs = new Map<number, Partial<Thresholds>>();
  lines.forEach((raw0, lineNo) => {
    let raw = raw0;
    // "(A)(A)(A) — …": the ability needs that threshold (rulebook p18: symbols to the left of abilities)
    const sym = raw.match(/^((?:\([AEFW]\))+)\s*(?:[—–]|-{1,2}|,)\s*/);
    if (sym) { const t: Partial<Thresholds> = {}; for (const ch of sym[1].match(/[AEFW]/g)!) { const el = ({ A: 'air', E: 'earth', F: 'fire', W: 'water' } as const)[ch as 'A']; t[el] = (t[el] ?? 0) + 1; } needs.set(lineNo, t); }
    // the card's own name means "this" — unless the name is a word used as a verb ("Teleport an ally …")
    raw = raw.replace(/^(?:\([AEFW]\))+\s*(?:[—–]|-{1,2}|,)\s*/, '');
    // "(W)(W)(W)(W) → …" (Gilman House): the symbols are the ability's only requirement, its cost is nothing
    { const symArrow = raw.match(/^((?:\([AEFW]\))+)\s*→\s*/); if (symArrow) { const t2: Partial<Thresholds> = {}; for (const ch of symArrow[1].match(/[AEFW]/g)!) { const el = ({ A: 'air', E: 'earth', F: 'fire', W: 'water' } as const)[ch as 'A']; t2[el] = (t2[el] ?? 0) + 1; } needs.set(lineNo, t2); raw = '(0) → ' + raw.slice(symArrow[0].length); } }
    const line = (name && !KEYWORDS.some((k) => k.toLowerCase() === name.toLowerCase()) ? raw.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])(?! (?:an?|the|target|all|each|any|your|up)\\b)`, 'gu'), 'this') : raw).replace(/(^|[.!→]\s+)this\b/g, (_, a) => a + 'This');
    const parts = line.replace(/\.$/, '').split(/,\s*/);
    const PASSIVE: Record<string, string> = { "can't be disabled": "Can't be disabled", "can't defend": "Can't defend", "can't intercept": "Can't intercept", "can't attack sites": "Can't attack sites", "can't move to defend": "Can't move to defend", "can't attack or defend": "Can't attack", "immune to fire damage": 'Immune to fire damage', outerbound: 'Outerbound' };
    const readable = (x: string) => !KEYWORD_LINE.test(x.trim()) && !PASSIVE[x.trim().toLowerCase().replace('’', "'")] && !!matchSentence(cap(x.trim()) + '.', 'static', type);
    if (parts.length > 1 && type !== 'Magic' && parts.every((x) => KEYWORD_LINE.test(x.trim()) || readable(x)) && parts.some(readable)) {
      const fx = parts.filter(readable).flatMap((x) => matchSentence(cap(x.trim()) + '.', 'static', type)!.got.map((e) => ({ ...e, on: 'static' as const, line: lineNo, text: x.trim(), rule: 'keyword-line', auto: true })));
      out.lines.push({ text: raw, on: 'static', effects: fx, manual: [] }); out.effects.push(...fx); return;
    }
    if (parts.length > 1 && parts.every((x) => KEYWORD_LINE.test(x.trim()) || PASSIVE[x.trim().toLowerCase().replace('’', "'")]) && parts.some((x) => PASSIVE[x.trim().toLowerCase().replace('’', "'")])) {
      const fx = parts.filter((x) => PASSIVE[x.trim().toLowerCase().replace('’', "'")]).map((x) => ({ on: 'static' as const, op: 'grant' as const, who: 'self' as const, keyword: PASSIVE[x.trim().toLowerCase().replace('’', "'")], until: 'permanent' as const, line: lineNo, text: x.trim(), rule: 'keyword-passive', auto: true }));
      out.lines.push({ text: raw, on: 'static', effects: fx, manual: [] }); out.effects.push(...fx); return;
    }
    if (line.replace(/\.$/, '').split(/,\s*/).every((part) => KEYWORD_LINE.test(part.trim()))) {
      // a limited spellcaster in the keyword line ("Airborne, Fire Spellcaster") keeps its limit as a static grant
      const fx = parts.map((x) => x.trim().match(LIMITED_SC)).filter(Boolean).map((mm) => ({ on: 'static' as const, op: 'grant' as const, who: 'self' as const, keyword: limitedSpellcaster(mm![1])!, until: 'permanent' as const, line: lineNo, text: mm![0], rule: 'limited-spellcaster', auto: true }));
      out.lines.push({ text: raw, on: fx.length ? 'static' : 'keywords', effects: fx, manual: [] }); out.effects.push(...fx); return;
    }
    // a whole line that is an always-on mark, whatever it starts with ("Whenever a nearby Avatar casts a spell, they lose life …")
    { const mk0 = type !== 'Magic' ? MARKS.find(([re]) => re.test(line)) : undefined; if (mk0) { const w0 = line.match(mk0[0])!; const fx: Effect[] = [{ on: 'static', op: 'grant', who: 'self', keyword: mk0[1], until: 'permanent', ...(w0[1] && /^\d+$/.test(w0[1]) ? { n: +w0[1] } : {}), line: lineNo, text: raw, rule: 'mark', auto: true }]; out.lines.push({ text: raw, on: 'static', effects: fx, manual: [] }); out.effects.push(...fx); return; } }
    if (/^When you empty the goblet, you gain mana or heal life equal to that minion'?s power\.$/i.test(line)) { out.lines.push({ text: raw, on: 'static', effects: [], manual: [] }); return; }
    if (/^Must be cast to your Avatar'?s location, taking their life and replacing them as your Avatar\.$/i.test(line)) { const fx: Effect[] = [{ on: 'static', op: 'castRule', who: 'controller', castWhere: 'avatar', line: lineNo, text: raw, rule: 'usurp', auto: true }, { on: 'genesis', op: 'usurp', who: 'self', line: lineNo, text: raw, rule: 'usurp', auto: true }]; out.lines.push({ text: raw, on: 'genesis', effects: fx, manual: [] }); out.effects.push(...fx); return; } // Mephistopheles
    if (/^Once on your turn, you may summon an Evil minion from your hand to an adjacent site\.$/i.test(line)) { const fx: Effect[] = [{ on: 'activated', op: 'mephSummon', who: 'self', line: lineNo, text: raw, rule: 'meph-summon', auto: true }]; out.lines.push({ text: raw, on: 'activated', effects: fx, manual: [] }); out.effects.push(...fx); return; }
    if (/^Before setup, set aside a Unique Dragon\. Once on your turn, if you meet its threshold, you may pay \(3\) to gain its abilities this turn\.$/i.test(line)) { const fx: Effect[] = [{ on: 'activated', op: 'dragonlord', who: 'controller', line: lineNo, text: raw, rule: 'dragonlord', auto: true }]; out.lines.push({ text: raw, on: 'activated', effects: fx, manual: [] }); out.effects.push(...fx); return; } // Dragonlord
    if (/^Once on your turn, you may fill the goblet by sacrificing a minion here, or empty it if it'?s full\.$/i.test(line)) { const fx: Effect[] = [{ on: 'activated', op: 'goblet', who: 'controller', line: lineNo, text: raw, rule: 'goblet', auto: true }]; out.lines.push({ text: raw, on: 'activated', effects: fx, manual: [] }); out.effects.push(...fx); return; }
    { const iq = line.match(/^Whenever an ally strikes an enemy Avatar, draw a spell unless they pay (\d+) life\.$/i); if (iq) { const fx: Effect[] = [{ on: 'static', op: 'grant', who: 'self', keyword: 'Interrogates', until: 'permanent', line: lineNo, text: raw, rule: 'interrogate', auto: true }, { on: 'asked', op: 'ransom', who: 'controller', n: +iq[1], line: lineNo, text: raw, rule: 'interrogate', auto: true }]; out.lines.push({ text: raw, on: 'static', effects: fx, manual: [] }); out.effects.push(...fx); return; } }
    const extra: Effect[] = []; let lineWhen: Cond | undefined; let costFirst = false; let lentAll: Effect['lent'] | undefined; let sacUser = false;
    let on: Trigger; let body = line; let cost = 0; let repeat = false; let m: RegExpMatchArray | null; let ev: EventFilter | null = null; let sac = false; let banishDead: Element | undefined; let both = false; let eachTurn = false; let discardCost = ''; let tapBearer = false; let tapAlly: '' | 'other' | 'any' = ''; let roll = 0; let holyWater = false; let thorns: number[] | null = null; let breakSt = false; let sacHere = false; let oncePerGame = false; let banishOne = false; let slag = 0; let rise = ''; let graveBanish = false;
    if ((m = line.match(/^Genesis\s*&\s*Deathrite\s*→\s*(.+)$/i))) { on = 'genesis'; body = m[1]; both = true; }
    else if ((m = line.match(/^(Genesis|Deathrite)\s*→\s*(.+)$/i))) { on = m[1].toLowerCase() as Trigger; body = m[2]; }
    else if ((m = line.match(/^(?:([①-⑳]|\(\d+\)|\d+)\s*,\s*)?Tap\s*→\s*(.+)$/i))) { on = 'tap'; body = m[2]; cost = m[1] ? manaOf(m[1]) : 0; }
    else if ((m = line.match(/^At the (?:start|beginning) of your turn,\s*(.+)$/i))) { on = 'startTurn'; body = m[1].replace(/^./, (c) => c.toUpperCase()); }
    else if ((m = line.match(/^At the end of your turn,\s*(.+)$/i))) { on = 'endTurn'; body = m[1].replace(/^./, (c) => c.toUpperCase()); }
    else if ((m = line.match(/^If this ha(?:ve|s)n'?t attacked by the end of your turn, (?:they|it) dies?\.$/i))) { on = 'endTurn'; body = ''; extra.push({ on: 'endTurn', op: 'destroy', who: 'self', when: { k: 'attackedThisTurn', not: true }, line: lineNo, text: raw, rule: 'redcap', auto: true }); }
    else if ((m = line.match(/^Untap this whenever (?:he|she|it|they) attacks? and kills? an enemy(?: minion)?\.$/i))) { on = 'kills'; ev = { self: true }; body = 'Untap this.'; }
    else if ((m = line.match(/^If this is carrying an artifact at the start of your turn,\s*(.+)$/i))) { on = 'startTurn'; body = cap(m[1]); lineWhen = { k: 'carrying' }; }
    else if ((m = line.match(/^Whenever a minion is summoned nearby,\s*(.+)$/i))) { on = 'summons'; ev = { minion: true, range: 'nearby' }; body = cap(m[1]); }
    else if ((m = line.match(/^Whenever this kills the strongest enemy minion,\s*(.+)$/i))) { on = 'kills'; ev = { self: true, strongest: true }; body = cap(m[1]); }
    else if ((m = line.match(/^When an enemy unit moves onto the ground above them, they unburrow and fight\.$/i))) { on = 'enters'; ev = { side: 'enemy', range: 'here' }; body = ''; extra.push({ on: 'enters', op: 'popUp', who: 'self', fightIt: true, ev: { side: 'enemy', range: 'here' }, line: lineNo, text: line, rule: 'pop-up', auto: true }); } // Awakened Mummies
    else if ((m = line.match(/^Whenever an enemy enters the surface of a nearby allied site, if this is underground, it may unburrow there\.$/i))) { on = 'enters'; ev = { side: 'enemy', nearAlliedSite: true }; body = ''; extra.push({ on: 'enters', op: 'popUp', who: 'self', optional: true, ev: { side: 'enemy', nearAlliedSite: true }, line: lineNo, text: line, rule: 'pop-up', auto: true }); }
    else if ((m = line.match(/^Whenever another unit enters or moves between sites in this body of water, this moves to that unit to fight it\.$/i))) { on = 'enters'; ev = { other: true, inBody: true }; body = ''; extra.push({ on: 'enters', op: 'hunt', who: 'self', ev: { other: true, inBody: true }, line: lineNo, text: raw, rule: 'hunt', auto: true }); }
    else if ((m = line.match(/^Whenever this enters another player'?s site, you may give them (?:the )?this(?: \w+)?\. If you do, their units can'?t attack you on their next turn\.$/i))) { on = 'enters'; ev = { self: true }; body = ''; extra.push({ on: 'enters', op: 'offering', who: 'self', optional: true, ev: { self: true }, line: lineNo, text: raw, rule: 'offering', auto: true }); }
    else if ((m = line.match(/^Whenever this submerges,\s*(.+)$/i))) { on = 'submerges'; ev = { self: true }; body = cap(m[1]); }
    else if ((m = line.match(/^Whenever this unburrows,\s*(.+)$/i))) { on = 'unburrows'; ev = { self: true }; body = cap(m[1]); }
    else if ((m = line.match(/^Whenever this enters (?:the void|a void location),\s*(.+)$/i))) { on = 'enters'; ev = { self: true, intoVoid: true }; body = cap(m[1]); }
    else if ((m = line.match(/^Whenever this enters a site from the void,\s*(.+)$/i))) { on = 'enters'; ev = { self: true, fromVoid: true }; body = cap(m[1]); }
    else if ((m = line.match(/^Once on your turn, discard an? (air|earth|fire|water) card\s*→\s*(.+)$/i))) { on = 'activated'; body = m[2]; extra.push({ on: 'activated', op: 'discard', who: 'controller', n: 1, ofEl: m[1].toLowerCase() as Element, isCost: true, line: lineNo, text: `Discard a ${m[1]} card`, rule: 'discard-cost', auto: true }); costFirst = true; }
    else if ((m = line.match(/^Discard an? (air|earth|fire|water) (spell|site|card)\s*→\s*(.+?)(?: Use only once per turn\.)?$/i))) { on = 'activated'; body = m[3]; repeat = !/use only once per turn/i.test(line); extra.push({ on: 'activated', op: 'discard', who: 'controller', n: 1, ofEl: m[1].toLowerCase() as Element, ...(m[2] === 'site' ? { deck: 'atlas' as const } : m[2] === 'spell' ? { deck: 'spellbook' as const } : {}), isCost: true, ...(repeat ? { repeat: true } : {}), line: lineNo, text: `Discard a ${m[1]} ${m[2]}`, rule: 'discard-cost', auto: true }); costFirst = true; }
    else if ((m = line.match(/^After this casts a magic spell,\s*(.+)$/i))) { on = 'casts'; ev = { self: true, magic: true }; body = cap(m[1]); }
    else if ((m = line.match(/^Whenever you cast a spell,\s*(.+)$/i))) { on = 'casts'; ev = { side: 'ally' }; body = cap(m[1]); }
    else if ((m = line.match(/^Whenever an enemy casts magic,\s*(.+)$/i))) { on = 'casts'; ev = { side: 'enemy', magic: true }; body = cap(m[1]); }
    else if ((m = line.match(/^Once on each player'?s turn, they may (sacrifice a minion here to gain .+)$/i))) { on = 'activated'; body = cap(m[1]); lentAll = 'minionsHere'; sacUser = true; }
    else if ((m = line.match(/^Tap an allied (\w+) here\s*→\s*(.+)$/i)) && subOf(m[1])) { on = 'activated'; repeat = true; body = m[2]; extra.push({ on: 'activated', op: 'tap', who: 'target', only: 'ally', sub: [subOf(m[1])!], range: 'here', targets: false, isCost: true, repeat: true, line: lineNo, text: `Tap an allied ${m[1]} here`, rule: 'tap-ally-cost', auto: true }); costFirst = true; }
    else if ((m = line.match(/^Whenever (\w+) enters? (?:this site|here),\s*(.+)$/i)) && subOf(m[1].replace(/s$/, ''))) { on = 'enters'; ev = { minion: true, range: 'here', sub: [subOf(m[1].replace(/s$/, ''))!] }; body = cap(m[2]); }
    else if ((m = line.match(/^When a minion enters here,\s*(.+)$/i))) { on = 'enters'; ev = { minion: true, range: 'here' }; body = cap(m[1]); }
    else if ((m = line.match(/^Nearby allied sites have [“"]Whenever an enemy enters here, it takes (\d+) damage\.?[”"]\.?$/i))) { on = 'enters'; ev = { side: 'enemy', nearAlliedSite: true }; body = `Deal ${m[1]} damage to it.`; }
    else if ((m = line.match(/^Once on your turn, if you occupy an? (air|earth|fire|water) site, you may (.+)$/i))) { on = 'activated'; body = cap(m[2]); lineWhen = { k: 'onElSite', sub: m[1].toLowerCase() }; }
    else if ((m = line.match(new RegExp(`^This'?s? site has [“"]At the start of your turn, lose (\\d+) life and gain ${MANA} this turn\\.?[”"]\\.?$`, 'i')))) { on = 'startTurn'; eachTurn = true; body = ''; extra.push({ on: 'startTurn', eachTurn: true, op: 'siteToll', who: 'controller', n: +m[1], atk: manaOf(m[2]), line: lineNo, text: raw, rule: 'site-toll', auto: true }); }
    else if ((m = line.match(/^At the end of their turn, this site'?s controller loses life equal to their unspent mana\.$/i))) { on = 'endTurn'; eachTurn = true; body = ''; extra.push({ on: 'endTurn', eachTurn: true, op: 'siteToll', who: 'controller', amount: 'unspentMana', line: lineNo, text: raw, rule: 'site-toll', auto: true }); }
    else if ((m = line.match(/^(?:Banish this(?: coin)?|Rip this to pieces)\s*→\s*(.+)$/i))) { on = 'activated'; body = m[1]; sac = true; }
    else if ((m = line.match(/^Once on your turn, you may banish a dead minion\. (.+)$/i))) { on = 'activated'; body = cap(m[1]); banishOne = true; }
    else if ((m = line.match(/^Once on your turn, you may banish a dead minion to (.+)$/i))) { on = 'activated'; body = cap(m[1]); banishOne = true; }
    else if ((m = line.match(/^Tap bearer and another ally here, Banish a dead minion\s*→\s*(.+)$/i))) { on = 'tap'; body = m[1]; tapBearer = true; tapAlly = 'other'; banishOne = true; }
    else if ((m = line.match(/^When the star falls,\s*(.+)$/i))) { on = 'expires'; body = cap(m[1]); }
    else if ((m = line.match(/^Artifacts here can'?t be dropped and each deals (\d+) damage to its bearer at the end of each turn\.$/i))) { on = 'endTurn'; eachTurn = true; body = `Each artifact here deals ${m[1]} damage to its bearer.`; extra.push({ on: 'static', op: 'grant', who: 'affected', keyword: "Artifacts here can't be dropped", until: 'permanent', line: lineNo, text: "Artifacts here can't be dropped", rule: 'cursed-iron', auto: true }); }
    else if ((m = line.match(/^At the end of each player'?s turn, if this is abandoned, that player attaches it to a nearby minion\.$/i))) { on = 'endTurn'; eachTurn = true; body = 'Attach this to a nearby minion.'; }
    else if ((m = line.match(/^Whenever this stops,\s*(.+)$/i))) { on = 'stops'; ev = { self: true }; body = cap(m[1]); }
    else if ((m = line.match(/^After each turn,\s*(.+)$/i))) { on = 'endTurn'; body = cap(m[1]); eachTurn = true; }
    else if (/^At the start of each player'?s turn, .+ attacks a random minion within its range of motion, or takes a step toward the closest minion if it can'?t\.$/i.test(line)) { on = 'startTurn'; eachTurn = true; body = ''; extra.push({ on: 'startTurn', eachTurn: true, op: 'crave', who: 'self', line: lineNo, text: line, rule: 'crave', auto: true }); } // Crave Golem
    else if ((m = line.match(/^At the (end|start) of each (?:player's )?turn,\s*(.+)$/i))) { on = m[1].toLowerCase() === 'end' ? 'endTurn' : 'startTurn'; body = cap(m[2]); eachTurn = true; }
    else if ((m = line.match(/^(Once (?:on your|per|each) turn,\s*)?([①-⑳]|\(\d+\))\s*→\s*(.+)$/i))) { on = 'activated'; cost = manaOf(m[2]); repeat = !m[1]; body = m[3]; }
    else if ((m = line.match(/^Once (?:on your turn|per turn|each turn),\s*(?:(?:this|its|the)\s+)?(?:spellcaster bearer|bearer|minion|unit|site|artifact|you|this)?\s*may\s+(.+)$/i))) { on = 'activated'; body = m[1].replace(/^./, (c) => c.toUpperCase()); }
    else if ((m = line.match(/^(Dies|Untaps|Gains (\w+)) at the end of your turn\.$/i))) { on = 'endTurn'; body = /^dies/i.test(m[1]) ? 'Kill this.' : /^untaps/i.test(m[1]) ? 'Untap this.' : `This gains ${m[2]}.`; }
    else if ((m = line.match(/^(?:([①-⑳]|\(\d+\))\s*,\s*)?Sacrifice an? (\w+) token\s*→\s*Summon this(?: minion)? from your cemetery (?:there|to that site)\.$/i))) { on = 'activated'; body = ''; cost = m[1] ? manaOf(m[1]) : 0; rise = cap(m[2].toLowerCase()); }
    else if ((m = line.match(/^(?:([①-⑳]|\(\d+\))\s*,\s*)?Banish this from your cemetery\s*→\s*(.+)$/i))) { on = 'activated'; body = m[2]; cost = m[1] ? manaOf(m[1]) : 0; graveBanish = true; repeat = true; }
    else if ((m = line.match(/^Sacrifice(?: this)?\s*→\s*(.+)$/i))) { on = 'activated'; body = m[1]; sac = true; }
    else if ((m = line.match(/^Tap, Sacrifice(?: this)?\s*→\s*(.+)$/i))) { on = 'tap'; body = cap(m[1]); sac = true; }
    else if ((m = line.match(/^Any time during your turn, (?:this|you) may look at your next spell(?: and may cast it if it'?s an? (magic|minion)(?: spell)?)?\.$/i))) { on = 'activated'; repeat = true; body = ''; extra.push({ on: 'activated', op: 'peekCast', who: 'controller', repeat: true, ...(m[1] ? { castTop: { who: 'you', ...(m[1].toLowerCase() === 'magic' ? { type: ['Magic' as const] } : { minion: true }) } } : { castTop: { who: 'you', type: [] } }), line: lineNo, text: raw, rule: 'peek-cast', auto: true }); }
    else if ((m = line.match(/^Break Stealth\s*→\s*(.+)$/i))) { on = 'activated'; body = m[1]; breakSt = true; }
    else if ((m = line.match(/^The first minion that enters here gains Stealth\.$/i))) { on = 'enters'; ev = { minion: true, range: 'here', first: true }; body = 'It gains Stealth.'; }
    else if ((m = line.match(/^Sacrifice a minion here\s*→\s*(.+)$/i))) { on = 'activated'; body = m[1]; sacHere = true; repeat = true; }
    else if ((m = line.match(/^Tap bearer and another ally here(, discard an? (?:spell|site|card))?\s*→\s*(.+)$/i))) { on = 'tap'; body = m[2]; tapBearer = true; tapAlly = 'other'; if (m[1]) discardCost = m[1].match(/(spell|site|card)/i)![1].toLowerCase(); }
    else if ((m = line.match(/^Units here have [“"]Tap → Give (?:this|.+?) a push\. It rolls as far as possible and deals (\d+) damage to each other unit along its path\.?[”"]\.?$/i))) { on = 'activated'; body = ''; tapAlly = 'any'; repeat = true; roll = +m[1]; }
    else if ((m = line.match(/^(?:Bearer has [“"])?Tap, Sacrifice this(?: \w+)* → Throw a projectile\. If it hits a minion, banish it if Evil, Ward it if not\.?(?:[”"]\.?)?$/i))) { on = 'tap'; body = ''; tapBearer = true; sac = true; holyWater = true; }
    else if ((m = line.match(/^Bearer has \+(\d+) power, but it can'?t drop this \w+ and its controller loses (\d+) life at the end of their turn\.$/i))) { on = 'static'; body = ''; thorns = [+m[1], +m[2]]; }
    else if ((m = line.match(/^Whenever the (?:flame|this) stops at a new site,\s*(.+)$/i))) { on = 'stops'; ev = { self: true, newSite: true }; body = cap(m[1]); }
    else if ((m = line.match(/^Whenever (?:this|the \w+) leaves a site, it deals (\d+) damage to units there\.$/i))) { on = 'static'; body = ''; slag = +m[1]; }
    else if ((m = line.match(/^Whenever a minion enters an affected water site,\s*(.+)$/i))) { on = 'enters'; ev = { minion: true, affectedWater: true }; body = cap(m[1]); }
    else if ((m = line.match(/^Whenever this enters each corner of the realm for the first time,\s*(.+)$/i))) { on = 'enters'; ev = { self: true, corner: true }; body = cap(m[1]); }
    else if ((m = line.match(/^Trap \((\d+)\)\s*→\s*(.+)$/i))) { on = 'trap'; cost = +m[1]; body = m[2]; } // Codex "Trap"
    else if ((m = line.match(/^(?:([①-⑳]|\(\d+\))\s*,\s*)?Once (?:on your|per|each) turn\s*→\s*(.+)$/i))) { on = 'activated'; cost = m[1] ? manaOf(m[1]) : 0; body = m[2]; }
    else if ((m = line.match(/^Once per game\s*→\s*(.+)$/i))) { on = 'activated'; body = m[1]; oncePerGame = true; }
    else if ((m = line.match(/^Discard an? (spell|site|card)\s*→\s*(.+)$/i))) { on = 'activated'; body = m[2]; repeat = true; discardCost = m[1].toLowerCase(); }
    else if ((m = line.match(/^Tap, Banish all your dead (air|earth|fire|water) minions\s*→\s*(.+)$/i))) { on = 'tap'; body = m[2]; banishDead = m[1].toLowerCase() as Element; }
    else if ((m = line.match(/^Tap, Banish a dead minion\s*→\s*(.+)$/i))) { on = 'tap'; body = m[1]; banishOne = true; }
    else if (/^You may banish a dead minion each turn to cast a copy of it, and for \(0\) if you['’]re on Death['’]s Door\. The copy enters the realm, uses its Genesis, then is banished\.$/i.test(line)) { on = 'activated'; body = ''; extra.push({ on: 'activated', op: 'deathspeak', who: 'controller', line: lineNo, text: line, rule: 'deathspeak', auto: true }); } // Deathspeaker
    else if (/^Banish an Evil ally → Cast (?:this|[\w ]+) from your cemetery to there\. He adds their power and abilities to his own until he dies again\.$/i.test(line)) { on = 'activated'; body = ''; extra.push({ on: 'activated', op: 'rasputin', who: 'target', only: 'allyMinion', range: 'any', targets: false, evil: true, fromGrave: true, line: lineNo, text: line, rule: 'rasputin', auto: true }); } // Grigori Rasputin
    else if ((m = line.match(/^You may only search for a spell that has rarity lower or equal to an? (\w+) minion that you control\. As an additional cost to cast .+ you must pay (\d+) life, or reach another accord with said \w+ by sacrificing an? (.+)\.$/i)) && out.effects.some((x) => x.op === 'pick')) { // Demonic Contract
      const pk = [...out.effects].reverse().find((x) => x.op === 'pick')!; pk.pick = { ...pk.pick!, filter: { ...(pk.pick!.filter ?? {}), rarityUpToSub: cap(m[1]) } }; on = 'cast'; body = '';
      extra.push({ on: 'cast', op: 'contract', who: 'controller', n: +m[2], accord: m[3].replace(/,? or /, ', ').split(/,\s*/).map((w) => cap(w.replace(/ soul$/i, ''))), line: lineNo, text: line, rule: 'contract', auto: true }); }
    else if (/^At the start and end of your turn, choose whether .+ has Airborne or is a Monument\.$/i.test(line)) { on = 'startTurn'; body = ''; extra.push({ on: 'startTurn', op: 'gargoyle', who: 'self', line: lineNo, text: line, rule: 'gargoyle', auto: true }, { on: 'endTurn', op: 'gargoyle', who: 'self', line: lineNo, text: line, rule: 'gargoyle', auto: true }); } // Monastery Gargoyle
    else if (/^Banish three magic spells in your cemetery\s*→\s*Cast a copy of one of them\.$/i.test(line)) { on = 'activated'; body = ''; extra.push({ on: 'activated', op: 'archimago', who: 'controller', n: 3, line: lineNo, text: line, rule: 'archimago', auto: true }); } // Archimago
    else if ((m = line.match(/^When(?:ever)? this dies,\s*(.+)$/i))) { on = 'deathrite'; body = cap(m[1]); }
    else if ((m = line.match(/^Whenever (?:this|bearer) (?:takes damage|is damaged),\s*(.+)$/i))) { on = 'damaged'; ev = { self: true }; body = cap(m[1]); }
    else if ((m = line.match(/^When(?:ever)? this is struck,\s*(.+)$/i))) { on = 'damaged'; ev = { self: true }; body = cap(m[1]); }
    else if ((m = line.match(/^Whenever (?:this|bearer) (?:attacks and )?kills? (?:an? (?:enemy|minion|unit)|an enemy minion),\s*(.+)$/i))) { on = 'kills'; ev = { self: true }; body = cap(m[1]); }
    else if ((m = line.match(/^(?:Whenever|After) (this|bearer|an? (?:nearby |enemy )?avatar|an enemy|your opponent|an opponent) casts? (?:a |an )?(spell|magic(?: spell)?),\s*(.+)$/i))) { on = 'casts'; ev = /this|bearer/i.test(m[1]) ? { self: true } : { ...( /enemy|opponent/i.test(m[1]) ? { side: 'enemy' as const } : {}), ...(/avatar/i.test(m[1]) ? { avatar: true } : {}), ...(/nearby/i.test(m[1]) ? { range: 'nearby' as const } : {}) }; if (/magic/i.test(m[2])) ev.magic = true; body = cap(m[3]); }
    else if ((m = line.match(/^When(?:ever)? you summon King Arthur, or a Knight, Sir, or Dame to this,\s*(.+)$/i))) { on = 'summons'; ev = { side: 'ally', knightly: true, names: ['King Arthur'], range: 'here' }; body = cap(m[1]); }
    else if ((m = line.match(/^When(?:ever)? you summon (an?|another) (.+?)( here| nearby)?,\s*(.+)$/i)) && (ev = eventFilter(m[1], m[2], m[3]))) { on = 'summons'; ev.side = 'ally'; body = cap(m[4]); }
    else if ((m = line.match(/^When(?:ever)? you (cast|summon) an? (\w+)(?: or (\w+))? (?:to|atop|at) an affected site,\s*(.+)$/i)) && subOf(m[2]) && (!m[3] || subOf(m[3]))) { on = 'summons'; ev = { side: 'ally', minion: true, sub: [subOf(m[2])!, ...(m[3] ? [subOf(m[3])!] : [])], range: 'here', ...(m[1].toLowerCase() === 'cast' ? { cast: true } : {}) }; body = cap(m[4]); }
    else if ((m = line.match(/^Whenever (?:this|bearer) attacks(?: a unit or site)?,\s*(.+)$/i))) { on = 'attacks'; ev = { self: true }; body = cap(m[1]); }
    else if ((m = line.match(/^Whenever (an?|another) (.+?) dies( nearby| here)?,\s*(.+)$/i)) && (ev = eventFilter(m[1], m[2], m[3]))) { on = 'dies'; body = cap(m[4]); }
    else if ((m = line.match(/^When(?:ever)? (an?|another) (non-(\w+) )?(.+?) enters (?:or leaves )?(?:here|this site|its site),\s*(.+)$/i)) && (ev = eventFilter(m[1], m[4], ' here'))) { on = 'enters'; if (m[3]) ev.notKw = KEYWORDS.find((k) => k.toLowerCase() === m![3].toLowerCase()); body = cap(m[5]); }
    else on = type === 'Magic' ? 'cast' : 'static';
    const rl: ReadLine = { text: raw, on, effects: [], manual: [] };
    const ss = sentences(body);
    for (let k = 0; k < ss.length; k++) {
      let sentence = ss[k];
      // cards with a damage grid printed on them (src/data/grids.ts): the area sentence becomes the grid; the sentences
      // that only set it up (choose a direction, where it flows from) are asked for by the grid's own pop-up line
      if (GRIDS[name]) {
        const g = GRIDS[name]; const base = { on, line: lineNo, rule: 'damage-grid', auto: true, ...(cost ? { cost } : {}) };
        if (/^(?:choose (?:a|two different) (?:cardinal )?directions?(?: from (?:the caster|this))?|(?:lava|this) flows from the caster'?s site in a cardinal direction|this flows horizontally, from one edge of the realm to the other|you may break an allied ward to center this spell on that location instead of the caster'?s)\.$/i.test(sentence)) continue;
        if (g.anchor === 'impact' && /^shoot a projectile\.$/i.test(sentence)) { rl.effects.push({ ...base, op: 'shoot', who: 'controller', n: 0, explode: true, text: sentence }); continue; }
        if (/area of effect|affected (?:locations|sites)/i.test(sentence)) {
          const pre: Omit<Effect, 'on'>[] = /^destroy target site and /i.test(sentence) ? [{ op: 'destroySite', who: 'atTarget', range: 'any', targets: true }] : [];
          rl.effects.push(...pre.map((e) => ({ ...e, ...base, text: sentence })), { ...base, op: 'grid', who: 'controller', gridOf: name, text: sentence });
          if (/^sacrifice this site to /i.test(sentence)) rl.effects.push({ ...base, op: 'destroySite', who: 'siteHere', isCost: true, text: 'Sacrifice this site' });
          continue;
        }
      }
      // an always-on sentence at the end of a triggered line ("Whenever you cast a Beast …, draw a spell. Dispel if an affected site is successfully attacked.")
      if (on !== 'static' && on !== 'cast') { const mk0 = MARKS.find(([re]) => re.test(sentence)); if (mk0) { const w0 = sentence.match(mk0[0])!; rl.effects.push({ on: 'static', op: 'grant', who: 'self', keyword: mk0[1], until: 'permanent', ...(w0[1] && /^\d+$/.test(w0[1]) ? { n: +w0[1] } : {}), line: lineNo, text: sentence, rule: 'mark', auto: true }); continue; } }
      if (on !== 'static' && /^dispel if /i.test(sentence)) { const r0 = matchSentence(sentence, 'static', type); if (r0) { rl.effects.push(...r0.got.map((e) => ({ ...e, on: 'static' as const, line: lineNo, text: sentence, rule: r0.rule, auto: true }))); continue; } }
      if (/^reveal your topmost spell and draw it\.$/i.test(sentence) && /^bearer takes damage equal to that card'?s cost\.$/i.test(ss[k + 1] ?? '')) { rl.effects.push({ on, op: 'drawBurn', who: 'controller', line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'draw-burn', auto: true }); k++; continue; }
      if (/^shoot a projectile\.$/i.test(sentence) && /^if a unit is hit, drag it here, and bearer may fight it when it arrives\.$/i.test(ss[k + 1] ?? '')) { rl.effects.push({ on, op: 'shoot', who: 'controller', n: 0, drag: true, line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'shoot-drag', auto: true }, { on, op: 'fight', who: 'bearer', optional: true, line: lineNo, text: 'Bearer may fight it when it arrives', rule: 'fight-dragged', auto: true }); k++; continue; }
      { const mk = (fx: Omit<Effect, 'on'>[], used: number, rule: string) => { rl.effects.push(...fx.map((e) => ({ ...e, on, line: lineNo, text: ss.slice(k, k + used).join(' '), rule, auto: true, ...(eachTurn ? { eachTurn: true } : {}) }))); k += used - 1; };
        let w: RegExpMatchArray | null;
        if ((w = sentence.match(/^each unit here takes (\d+) damage, then move this to an adjacent location it hasn'?t visited before\.$/i)) && /^if none remain, dispel this\.$/i.test(ss[k + 1] ?? '')) { mk([{ op: 'damage', who: 'affected', n: +w[1] }, { op: 'creep', who: 'atTarget', range: 'any', targets: false }], 2, 'wildfire'); continue; }
        if (/^minions on the surface burn\.$/i.test(sentence) && (w = (ss[k + 1] ?? '').match(/^those here take (\d+) damage, those elsewhere take (\d+)\.$/i)) && /^then the sun moves one step westward, or it is dispelled\.$/i.test(ss[k + 2] ?? '')) { mk([{ op: 'sunset', who: 'controller', n: +w[1], atk: +w[2] }], 3, 'sunset'); continue; }
        if ((w = sentence.match(/^the (weakest|strongest) minion occupying affected sites dies\.$/i)) && /^if tied, choose one\.$/i.test(ss[k + 1] ?? '') && /^dispel if none die\.$/i.test(ss[k + 2] ?? '')) { mk([{ op: 'cull', who: 'target', only: 'minion', range: 'any', targets: false, extreme: w[1].toLowerCase() as 'weakest' }], 3, 'cull'); continue; }
        if (/^destroy affected sites and flood the resulting rubble\.$/i.test(sentence) && /^submerge everything atop them and dispel this\.$/i.test(ss[k + 1] ?? '')) { mk([{ op: 'drown', who: 'controller' }], 2, 'drown'); continue; }
        if (/^you may summon a minion from your hand atop an affected site\.$/i.test(sentence) && /^it strikes each other unit where it lands\.$/i.test(ss[k + 1] ?? '')) { mk([{ op: 'starfall', who: 'atTarget', range: 'any', targets: false, optional: true }], 2, 'starfall'); continue; }
        if (/^affected non-ordinary sites are flooded\.$/i.test(sentence) && /^they are water sites, only provide water threshold, and lose all other abilities\.$/i.test(ss[k + 1] ?? '') && on === 'static') { mk([{ op: 'grant', who: 'affectedSites', keyword: 'Drowned', nonOrdinary: true, until: 'permanent' }], 2, 'atlantean'); continue; }
      }
      // "An ally strikes its site." + "Deal 2 damage to other units at nearby sites." (Ground Slam)
      if (/^an ally strikes its site\.$/i.test(sentence) && /^deal (\d+) damage to other units at nearby sites\.$/i.test(ss[k + 1] ?? '')) { rl.effects.push({ on, op: 'groundSlam', who: 'target', only: 'ally', range: 'any', targets: false, n: +ss[k + 1].match(/(\d+)/)![1], line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'ground-slam', auto: true }); k++; continue; }
      // "Strike target adjacent enemy." + "If it's Evil, banish it instead." (Smite)
      if (/^if it'?s evil, banish it instead\.$/i.test(ss[k + 1] ?? '')) { const st = matchSentence(sentence, on, type); if (st && st.got.length === 1 && st.got[0].op === 'strike') { rl.effects.push({ ...st.got[0], on, evilBanish: true, line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'strike-evil-banish', auto: true, ...(cost ? { cost } : {}) }); k++; continue; } }
      // Golden Dawn
      if (/^deal out your top spells, one to each site in your back row\.$/i.test(sentence) && /^summon any that are minions and put the rest at the bottom of your spellbook\.$/i.test(ss[k + 1] ?? '')) {
        const dd = /^if you'?re on death'?s door, they gain charge\.$/i.test(ss[k + 2] ?? '');
        rl.effects.push({ on, op: 'dealOut', who: 'controller', line: lineNo, text: ss.slice(k, k + (dd ? 3 : 2)).join(' '), rule: 'deal-out', auto: true });
        k += dd ? 2 : 1; continue;
      }
      // "Shoot a piercing projectile." + "Deal 3, then 2, then 1 damage to up to one hit unit at each of the first three locations along its path." (Ice Lance)
      const fall = ss[k + 1]?.match(/^Deal ((?:\d+, then )+\d+) damage to up to one hit unit at each of the first \w+ locations along its path\.$/i);
      if (/^shoot a piercing projectile\.$/i.test(sentence) && fall) {
        rl.effects.push({ on, op: 'shoot', who: 'controller', pierce: true, falloff: fall[1].split(/, then /).map(Number), line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'shoot-falloff', auto: true, ...(cost ? { cost } : {}) });
        k++; continue;
      }
      // "Shoot a projectile." + "If it hits a unit, drag it to this location." [+ "This may fight it when it arrives."] (Pudge Butcher)
      if (/^shoot a projectile\.$/i.test(sentence) && /^if it hits a unit, (?:drag|pull) it (?:to this location|here)\.$/i.test(ss[k + 1] ?? '')) {
        rl.effects.push({ on, op: 'shoot', who: 'controller', n: 0, drag: true, line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'shoot-drag', auto: true, ...(cost ? { cost } : {}) });
        k++;
        if (/^this may submerge it\.$/i.test(ss[k + 1] ?? '')) { rl.effects.push({ on, op: 'sink', who: 'hit', under: 'water', optional: true, line: lineNo, text: ss[k + 1], rule: 'shoot-drag', auto: true }); k++; } // Nelly Longarms
        if (/^(?:this|\w+) may fight it when it arrives\.$/i.test(ss[k + 1] ?? '')) /* the card's own name or part of it (Codex "Abilities that Reference the Card's Own Name") */ { rl.effects.push({ on, op: 'fight', who: 'self', optional: true, line: lineNo, text: ss[k + 1], rule: 'fight-dragged', auto: true }); k++; }
        continue;
      }
      // "Shoot a projectile." + "It deals N damage on impact[, and M damage to each other unit at that location]."
      const imp = ss[k + 1]?.match(/^It deals (\d+) damage(?: on impact)?(?:,? and (\d+) damage to each other unit (?:at|there|at that location)[^.]*)?\.$/i);
      const many = sentence.match(new RegExp(`^shoot ${NUM} projectiles( in the same direction)?, one at a time\\.$`, 'i'));
      const each = ss[k + 1]?.match(/^Each deals (\d+) damage(?: but melts before the (\w+) step)?\.$/i);
      if (many && each) {
        const a = amount(many[1]);
        rl.effects.push({ on, op: 'shoot', who: 'controller', n: +each[1], ...(many[2] ? {} : { aimEach: true }), ...(each[2] ? { steps: (WORDNUM[each[2].replace(/(st|nd|rd|th)$/, '')] ?? ({ first: 1, second: 2, third: 3, fourth: 4 } as Record<string, number>)[each[2].toLowerCase()] ?? 3) - 1 } : {}), shots: a.x ? -1 : a.n, ...(a.x ? { x: true } : {}), line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'shoot-many', auto: true, ...(cost ? { cost } : {}) });
        k++; continue;
      }
      if (/^shoot a piercing projectile\.$/i.test(sentence) && /^It picks up all other units along its path/i.test(ss[k + 1] ?? '')) continue; // Snowball: read with the next sentence
      if (/^shoot a projectile\.$/i.test(sentence) && /^It deals (\d+) damage on impact, then changes direction\.$/i.test(ss[k + 1] ?? '') && /^Its next impact deals (\d+), then it changes direction\.$/i.test(ss[k + 2] ?? '') && /^Its final impact deals (\d+)\.$/i.test(ss[k + 3] ?? '')) { // Ball Lightning
        const ns = [ss[k + 1], ss[k + 2], ss[k + 3]].map((x) => +x.match(/(\d+)/)![1]);
        rl.effects.push({ on, op: 'ballLightning', who: 'controller', falloff: ns, line: lineNo, text: ss.slice(k, k + 4).join(' '), rule: 'ball-lightning', auto: true, ...(cost ? { cost } : {}) }); k += 3; continue; }
      const pierce = ss[k + 1]?.match(/^Deal (\d+) damage to each hit unit\.$/i);
      if (/^(?:shoot a piercing projectile|throw this as a piercing projectile)\.$/i.test(sentence) && pierce) {
        rl.effects.push({ on, op: 'shoot', who: 'controller', n: +pierce[1], pierce: true, ...(/^throw/i.test(sentence) ? { thrown: true } : {}), line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'shoot-pierce', auto: true, ...(cost ? { cost } : {}) });
        k++; continue;
      }
      const pk = readPick(ss, k, name);
      if (pk) { rl.effects.push({ ...pk.fx, on, line: lineNo, text: ss.slice(k, k + pk.used).join(' '), rule: 'pick', auto: true, ...(cost ? { cost } : {}), ...(sac ? { sacrifice: true } : {}) }); k += pk.used - 1; continue; }
      if (/^That enemy doesn'?t untap the next time it would\.$/i.test(sentence)) { const prev = [...rl.effects].reverse().find((e) => e.op === 'tap' && e.who === 'target'); if (prev) { rl.effects.push({ ...prev, op: 'noUntap', ref: true, text: sentence, rule: 'no-untap' }); continue; } }
      if (/^They don'?t untap the next time they would\.$/i.test(sentence)) {
        const prev = [...rl.effects].reverse().find((e) => e.op === 'tap' && (e.refCell || e.who === 'atTarget'));
        if (prev) { rl.effects.push({ ...prev, op: 'noUntap', refCell: true, text: sentence, rule: 'no-untap' }); continue; }
      }
      const sum = ss[k + 1]?.match(/^It deals damage equal to (?:to )?the sum of their \(([AEFW])\)\.$/i);
      if (/^shoot a projectile\.$/i.test(sentence) && sum && banishDead) {
        rl.effects.push({ on, op: 'shoot', who: 'controller', amount: 'banishedElement', line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'shoot-banished', auto: true, banishDead });
        k++; continue;
      }
      if (/^Fall asleep\.$/i.test(sentence) && /^this is disabled until hurt\.$/i.test(ss[k + 1] ?? '')) {
        rl.effects.push({ on, op: 'grant', who: 'self', keyword: 'Disabled', until: 'hurt', line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'sleep', auto: true });
        k++; continue;
      }
      if (/^Look at your topmost site or spell\.$/i.test(sentence) && /^You may put it on the bottom of its deck\.$/i.test(ss[k + 1] ?? '')) { rl.effects.push({ on, op: 'scry', n: 1, who: 'controller', line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'scry', auto: true }); k++; continue; }
      const look = sentence.match(/^Look at your (?:next|top(?:most)?) (spell|site)\.$/i);
      if (look && /^You may put it on the bottom of your spellbook, then an opponent may exchange your top and bottommost spells\.$/i.test(ss[k + 1] ?? '')) { // Riddle Sphinx
        const base0 = { on, who: 'controller' as const, line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'scry-riddle', auto: true };
        rl.effects.push({ ...base0, op: 'scry', n: 1, deck: 'spellbook' }, { ...base0, op: 'ask' }, { ...base0, on: 'asked', op: 'swapEnds', who: 'opponent', optional: true });
        k++; continue;
      }
      if (look && /^You may put it (?:on the bottom of your (spellbook|atlas)|at the bottom)\.$/i.test(ss[k + 1] ?? '')) {
        rl.effects.push({ on, op: 'scry', n: 1, who: 'controller', deck: look[1].toLowerCase() === 'site' ? 'atlas' : 'spellbook', line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'scry', auto: true });
        k++; continue;
      }
      if (/^(?:this )?shoots? a projectile\.$/i.test(sentence) && imp) {
        rl.effects.push({ on, op: 'shoot', who: 'controller', n: +imp[1], ...(imp[2] ? { splash: +imp[2] } : {}), line: lineNo, text: `${sentence} ${ss[k + 1]}`, rule: 'shoot-impact', auto: true, ...(cost ? { cost } : {}) });
        k++; continue;
      }
      // "Freeze nearby enemy minions." + "They're disabled until your next turn." / "Deal 1 damage to each minion here." + the same
      if (/^they'?re disabled until your next turn\.$/i.test(ss[k + 1] ?? '')) {
        const fr = sentence.match(/^freeze (.+?)\.$/i); const grp = fr ? nounPhrase(fr[1]) : null; const first = fr ? null : matchSentence(sentence, on, type);
        const sel = grp ?? (first?.got.length === 1 && first.got[0].op === 'damage' && first.got[0].who !== 'target' ? first.got[0] : null);
        if (sel && on !== 'static' && sel.who !== 'target') {
          const base = { on, line: lineNo, auto: true, ...(cost ? { cost } : {}) };
          if (first) rl.effects.push({ ...first.got[0], ...base, text: sentence, rule: first.rule });
          const { n: _n, x: _x, amount: _a, ...who } = sel as Omit<Effect, 'on'>; void _n; void _x; void _a;
          rl.effects.push({ ...who, ...base, op: 'grant', keyword: 'Disabled', until: 'next', text: fr ? `${sentence} ${ss[k + 1]}` : ss[k + 1], rule: 'then-disabled' });
          k++; continue;
        }
      }
      let hit = matchSentence(sentence, on, type);
      // "A, or B." / "X gains or loses N power": the player chooses one (both must read on their own)
      if (!hit) {
        const gl = sentence.match(/^(.+?) gains or loses (\d+) power( this turn)?\.$/i);
        const un = sentence.match(/^(.+?) unless you (discard (?:a|one) (?:card|spell|site))\.$/i);
        const pair = un ? [cap(un[2]) + '.', un[1] + '.'] : gl ? [`${gl[1]} gains +${gl[2]} power${gl[3] ?? ''}.`, `${gl[1]} gains -${gl[2]} power${gl[3] ?? ''}.`] : sentence.match(/^(.+), or (.+)\.$/) ? [sentence.match(/^(.+), or (.+)\.$/)![1] + '.', cap(sentence.match(/^(.+), or (.+)\.$/)![2]) + '.']
          : sentence.match(/^(.+?) or (this .+)\.$/i) ? [sentence.match(/^(.+?) or (this .+)\.$/i)![1] + '.', cap(sentence.match(/^(.+?) or (this .+)\.$/i)![2]) + '.']
          : sentence.match(/^(Strike|Ward) or (Strike|Ward) (.+)\.$/i) ? [`${sentence.match(/^(\w+) or (\w+) (.+)\.$/)![1]} ${sentence.match(/^(\w+) or (\w+) (.+)\.$/)![3]}.`, `${cap(sentence.match(/^(\w+) or (\w+) (.+)\.$/)![2])} ${sentence.match(/^(\w+) or (\w+) (.+)\.$/)![3]}.`] : null;
        const a = pair && matchSentence(pair[0], on, type), b0 = pair && matchSentence(cap(pair[1]), on, type);
        // in "gains or loses", the second half is about the same target as the first
        const b = gl && a && b0 ? { got: b0.got.map((e) => (e.who === 'target' && !e.ref ? { ...e, ref: true } : e)), rule: b0.rule } : b0;
        if (a && b && on !== 'static') { const g = --altGroup; hit = { got: [...a.got.map((e) => ({ ...e, alt: { at: g, opt: 0 } })), ...b.got.map((e) => ({ ...e, alt: { at: g, opt: 1 } }))], rule: `either(${a.rule}|${b.rule})` }; }
      }
      // "there" after a location was chosen on this line ("Target a location … Each unit there takes 2 damage") is that location
      if (hit && /\bthere\b/i.test(sentence) && rl.effects.some((e) => e.who === 'atTarget')) {
        const ONLY: Record<string, Effect['only'] | undefined> = { unitsHere: undefined, minionsHere: 'minion', enemiesHere: 'enemy', alliesHere: 'ally' };
        hit = { ...hit, got: hit.got.map((e) => (e.who in ONLY ? { ...e, who: 'atTarget' as const, refCell: true, ...(ONLY[e.who] ? { only: ONLY[e.who] } : {}) } : e)) };
      }
      // in a reaction about the card itself ("When this is struck, destroy it"), "it" is the card
      if (hit && on === 'static' && hit.got.some((e) => e.ref)) hit = { ...hit, got: hit.got.map((e) => (e.ref ? { ...e, who: 'self' as const, ref: undefined, only: undefined, range: undefined, targets: undefined } : e)) };
      if (hit && ev?.self) hit = { ...hit, got: hit.got.map((e) => (e.ref ? { ...e, who: 'self' as const, ref: undefined, only: undefined, range: undefined } : e)) };
      // "it" must have something to point back to on this line
      if (hit?.got.some((e) => e.ref) && !(ev && !ev.self) && ![...rl.effects, ...hit.got].some((e, i, arr) => e.who === 'target' && !e.ref && i < arr.findIndex((x) => x.ref))) hit = null;
      if (hit) rl.effects.push(...hit.got.map(({ trigger, ...e }) => ({ ...e, on: trigger ?? on, line: lineNo, text: e.op === 'manual' && e.text ? e.text : sentence, rule: hit!.rule, auto: true, ...(cost ? { cost } : {}), ...(on === 'activated' && repeat ? { repeat } : {}), ...(ev ? { ev } : {}), ...(sac ? { sacrifice: true } : {}), ...(banishDead ? { banishDead } : {}), ...(eachTurn ? { eachTurn: true } : {}) })));
      else { sentence = ss[k]; rl.manual.push(sentence); rl.effects.push({ on, op: 'manual', who: 'controller', line: lineNo, text: sentence, auto: true, ...(cost ? { cost } : {}), ...(ev ? { ev } : {}) }); }
    }
    if (breakSt) rl.effects.forEach((e) => { e.breakStealth = true; });
    // abilities used from the cemetery
    if (lineWhen) rl.effects.forEach((e) => { e.when ??= lineWhen; });
    if (costFirst) rl.effects.unshift(...extra); else rl.effects.push(...extra);
    if (lentAll) rl.effects.forEach((e) => { e.lent = lentAll; if (sacUser) e.sacUser = true; });
    if (rise) rl.effects.push({ on, op: 'rise', who: 'target', only: 'allyMinion', range: 'any', targets: false, named: rise, fromGrave: true, repeat: true, line: lineNo, text: raw, rule: 'rise', auto: true, ...(cost ? { cost } : {}) });
    if (graveBanish) rl.effects.forEach((e) => { e.fromGrave = true; e.banishSelf = true; });
    if (oncePerGame) rl.effects.forEach((e) => { e.oncePerGame = true; });
    if (slag) rl.effects.push({ on: 'static', op: 'grant', who: 'self', keyword: 'Burns where it leaves', n: slag, until: 'permanent', line: lineNo, text: raw, rule: 'slag', auto: true });
    // "Tap, Banish a dead minion → …": banishing one dead minion (from any cemetery) is part of the cost
    if (banishOne) rl.effects.unshift({ on, op: 'pick', who: 'controller', pick: { zones: ['anyCemetery'], take: 1, filter: { minion: true }, to: 'banish' }, isCost: true, line: lineNo, text: 'Banish a dead minion', rule: 'banish-dead-cost', auto: true });
    if (sacHere) rl.effects.unshift({ on, op: 'destroy', who: 'target', only: 'allyMinion', range: 'here', targets: false, isCost: true, repeat: true, line: lineNo, text: 'Sacrifice a minion here', rule: 'sacrifice-cost', auto: true });
    if (holyWater) rl.effects.push({ on, op: 'shoot', who: 'controller', n: 0, onHit: 'holyWater', sacrifice: true, line: lineNo, text: 'Throw a projectile: an Evil minion it hits is banished, any other minion is warded', rule: 'holy-water', auto: true });
    if (thorns) rl.effects.push({ on: 'static', op: 'buff', who: 'bearer', atk: thorns[0], def: thorns[0], until: 'permanent', line: lineNo, text: `Bearer has +${thorns[0]} power`, rule: 'thorns', auto: true },
      { on: 'static', op: 'grant', who: 'bearer', keyword: "Can't drop", until: 'permanent', line: lineNo, text: "It can't drop this", rule: 'thorns', auto: true },
      { on: 'endTurn', op: 'loseLife', who: 'controller', n: thorns[1], line: lineNo, text: `Its controller loses ${thorns[1]} life at the end of their turn`, rule: 'thorns', auto: true });
    if (roll) rl.effects.push({ on, op: 'roll', who: 'controller', n: roll, repeat: true, line: lineNo, text: `Push it: it rolls as far as possible, ${roll} damage to each other unit along its path`, rule: 'roll', auto: true });
    // "Tap bearer and another ally here →" / "Units here have 'Tap → …'": tapping an ally here is part of the cost
    if (tapAlly) rl.effects.unshift({ on, op: 'tap', who: 'target', only: 'ally', range: 'here', targets: false, isCost: true, ...(tapAlly === 'other' ? { other: true } : {}), ...(repeat ? { repeat: true } : {}), line: lineNo, text: tapAlly === 'other' ? 'Tap another ally here' : 'Tap a unit here', rule: 'tap-cost', auto: true });
    if (tapBearer) rl.effects.forEach((e) => { e.tapBearer = true; });

    // "Discard a spell → …": the discard is the cost, paid first (the ability can't be used without a card to discard)
    if (discardCost) rl.effects.unshift({ on, op: 'discard', who: 'controller', n: 1, ...(discardCost === 'spell' ? { deck: 'spellbook' as const } : discardCost === 'site' ? { deck: 'atlas' as const } : {}), isCost: true, repeat: true, line: lineNo, text: `Discard a ${discardCost}`, rule: 'discard-cost', auto: true });
    if (both) rl.effects.push(...rl.effects.map((e) => ({ ...e, on: 'deathrite' as const })));
    if (bearerLines.has(lineNo)) { const kind = bearerLines.get(lineNo)!; rl.effects.forEach((e) => { if (e.on === 'tap') e.tapBearer = true; if (kind === 'ordinary') e.when = { k: 'bearerRarity', name: 'Ordinary' }; }); }
    if (lentLines.has(lineNo)) rl.effects.forEach((e) => { e.lent = lentLines.get(lineNo)!; });
    out.lines.push(rl); out.effects.push(...rl.effects); out.manual.push(...rl.manual);
  });
  // either/or groups: point each option at the index of the group's first effect
  out.effects = out.effects.map((e, i, all) => (e.alt && e.alt.at < 0 ? { ...e, alt: { at: all.findIndex((x) => x.alt?.at === e.alt!.at), opt: e.alt.opt } } : e));
  if (needs.size) out.effects = out.effects.map((e) => (e.line !== undefined && needs.has(e.line) ? { ...e, need: needs.get(e.line) } : e));
  return out;
}

// ---- coverage report ----
export type Coverage = 'auto' | 'partial' | 'manual' | 'plain';
export interface CardCoverage { id: string; name: string; type: CardType; status: Coverage; categories: Category[]; manual: string[]; rules: string; sets: string[] }
export interface CoverageReport {
  total: number;
  counts: Record<Coverage, number>;
  /** ability type -> cards that have it, split by whether the engine handles it */
  byCategory: { category: Category; auto: number; manual: number; cards: string[] }[];
  /** unautomated sentences with numbers and names normalized, most common first: the next phrases worth adding */
  shapes: { shape: string; count: number; category: Category; examples: string[] }[];
  cards: CardCoverage[];
}
export const shapeOf = (sentence: string) => sentence.toLowerCase().replace(/[①-⑳]/g, '①').replace(/\b\d+\b/g, 'N').replace(/\s+/g, ' ').trim();

export function coverageOf(card: CardDef): CardCoverage {
  const manual = card.effects.filter((e) => e.op === 'manual').map((e) => e.text ?? '');
  const done = card.effects.filter((e) => e.op !== 'manual');
  const cats = new Set<Category>();
  for (const e of done) cats.add(e.rule === 'avatar-site' ? 'Avatar site ability' : OP_CATEGORY[e.op]);
  for (const t of manual) cats.add(categorize(t));
  const hasText = !!strip(card.rules).split('\n').map((l) => l.trim()).filter((l) => l && !l.split(/,\s*/).every((p) => KEYWORD_LINE.test(p.trim()))).length;
  const status: Coverage = !hasText ? 'plain' : !manual.length ? 'auto' : done.length ? 'partial' : 'manual';
  return { id: card.id, name: card.name, type: card.type, status, categories: [...cats], manual, rules: card.rules, sets: [...new Set(card.printings.map((p) => p.set).filter(Boolean))] };
}

export function analyzeCards(cards: CardDef[]): CoverageReport {
  const list = cards.map(coverageOf);
  const counts: Record<Coverage, number> = { auto: 0, partial: 0, manual: 0, plain: 0 };
  const cats = new Map<Category, { auto: number; manual: number; cards: string[] }>();
  const shapes = new Map<string, { count: number; category: Category; examples: string[] }>();
  for (const [i, c] of list.entries()) {
    counts[c.status]++;
    const card = cards[i];
    const autoCats = new Set(card.effects.filter((e) => e.op !== 'manual').map((e) => (e.rule === 'avatar-site' ? 'Avatar site ability' : OP_CATEGORY[e.op]) as Category));
    for (const cat of c.categories) {
      const row = cats.get(cat) ?? { auto: 0, manual: 0, cards: [] };
      if (c.manual.some((t) => categorize(t) === cat)) row.manual++; else if (autoCats.has(cat)) row.auto++;
      row.cards.push(c.name); cats.set(cat, row);
    }
    for (const t of c.manual) {
      const k = shapeOf(t.replace(new RegExp(c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '~'));
      const row = shapes.get(k) ?? { count: 0, category: categorize(t), examples: [] };
      row.count++; if (row.examples.length < 3) row.examples.push(c.name); shapes.set(k, row);
    }
  }
  return {
    total: list.length, counts,
    byCategory: [...cats].map(([category, v]) => ({ category, ...v })).sort((a, b) => b.auto + b.manual - (a.auto + a.manual)),
    shapes: [...shapes].map(([shape, v]) => ({ shape, ...v })).sort((a, b) => b.count - a.count),
    cards: list,
  };
}
