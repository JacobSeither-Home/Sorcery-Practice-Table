// Engine types. The engine has no UI or browser dependencies.

export type Element = 'air' | 'earth' | 'fire' | 'water';
export const ELEMENTS: Element[] = ['air', 'earth', 'fire', 'water'];
export type CardType = 'Avatar' | 'Minion' | 'Magic' | 'Aura' | 'Artifact' | 'Site';
export type Thresholds = Record<Element, number>;
export type PlayerId = 0 | 1;
export type Region = 'surface' | 'under';
export interface Loc { c: number; r: Region; /** an aura's location: its 2×2 area */ aura?: boolean; /** an aura on a single square */ one?: boolean; /** a site's location: "here" is its surface and subsurface (rulebook p33) */ site?: boolean }

/** When an ability happens.
 *  cast      — a magic spell resolves
 *  genesis   — the card enters the realm (minion summoned, site played, artifact/aura conjured)
 *  deathrite — the minion dies
 *  tap       — activated: the controller taps the card (or the unit carrying it) whenever they choose
 *  activated — activated without tapping, whenever the controller chooses (once per turn unless `repeat`)
 *  startTurn / endTurn — at the start / end of its controller's turn
 *  static    — always on while the card is in the realm (stat changes and granted keywords) */
export type Trigger = 'cast' | 'genesis' | 'deathrite' | 'tap' | 'activated' | 'startTurn' | 'endTurn' | 'static'
  /** reactions ("Whenever …"): a unit dies, this takes damage, this attacks, a unit enters here; `ev` narrows which */
  | 'dies' | 'damaged' | 'attacks' | 'enters' | 'kills' | 'casts'
  /** a burrowed unit comes up to the surface (Khamaseen Mummy) */
  | 'unburrows'
  /** a unit goes under the water (Unland Eel) */
  | 'submerges'
  /** a minion comes into the realm (cast or summoned): "Whenever you summon a Spirit here" */
  | 'summons'
  /** never fires by itself: the engine queues it for the other player to answer (Interrogator) */
  | 'asked'
  /** a "Lasts N of your turns" card runs out: "When the star falls, …" */
  | 'expires'
  /** the unit (or the bearer) ends a move: "Whenever the flame stops at a new site" */
  | 'stops'
  /** Trap (X) → …: a face-down trap site is flipped, paying X, and this resolves (Codex "Trap") */
  | 'trap';
export const TRIGGERS: Trigger[] = ['cast', 'genesis', 'deathrite', 'tap', 'activated', 'startTurn', 'endTurn', 'static', 'dies', 'damaged', 'attacks', 'enters', 'kills', 'casts', 'stops', 'trap', 'unburrows', 'submerges'];
/** Which events a reaction listens to, relative to the card that has it. */
export interface EventFilter { self?: boolean; side?: 'enemy' | 'ally'; minion?: boolean; range?: 'here' | 'nearby'; sub?: string[]; other?: boolean; /** units without this keyword ("a non-Airborne minion") */ notKw?: string; /** casts: only magic */ magic?: boolean; /** enters: a corner of the realm it has not entered before */ corner?: boolean; /** enters: a water site in the aura's area */ affectedWater?: boolean; /** stops: at a site this artifact has not stopped at before */ newSite?: boolean; /** enters: only the first unit ever to do so (Dark Alley) */ first?: boolean; /** the event's unit is an Avatar */ avatar?: boolean; /** a Knight, Sir or Dame */ knightly?: boolean; /** kills: the victim was the strongest enemy minion */ strongest?: boolean; /** enters: a site its controller controls, near this card (Druid) */ nearAlliedSite?: boolean; /** enters: into the void / a site from the void */ intoVoid?: boolean; fromVoid?: boolean; /** summons: only a minion cast from hand */ cast?: boolean; /** or a minion with one of these names */ names?: string[]; /** enters: the first time each turn (Troll Bridge) */ turnFirst?: boolean; /** enters: a unit with no ally of its own there (Troll Bridge: "a lone enemy") */ lone?: boolean; /** enters: a site in this card's body of water (Giant Shark) */ inBody?: boolean }
export type Op =
  /** this unit becomes a copy of the minion just picked, until its controller's next turn (Assimilator Snail; Mod.copy) */
  | 'becomeCopy'
  /** an aura moves one step: to a neighbouring joint, chosen by its controller (Choice.cell = the new top-left square) */
  | 'moveAura'
  /** the aura this ability is on is dispelled: it goes to its owner's cemetery (Codex "Dispel") */
  | 'dispel'
  /** damage every unit on the card's damage grid (src/data/grids.ts; Codex "Damage Grid") */
  | 'grid'
  /** this site trades squares with an adjacent site, everything on both moving with them (Landslide) */
  | 'swapSites'
  /** an ally strikes its own site (its controller loses life), then N damage to other units at nearby sites (Ground Slam) */
  | 'groundSlam'
  /** if minions atop this site total N or more power, submerge them (Thin Ice) */
  | 'thinIce'
  /** destroy all auras and artifacts at the chosen location */
  | 'destroyPerms'
  /** two units trade places (Choice.target and Choice.chain[0]) */
  | 'swap'
  /** minions adjacent to the chosen water site step into it, then all minions there are submerged (Call of the Sea) */
  | 'gather'
  /** the target ally becomes the copy of this card from your hand (Choice.card) (Codex "Transform") */
  | 'transform'
  /** the unit that killed an ally last turn: this teleports to it and strikes it, or drags it here from an adjacent site (Bitter Departed, Megalurker) */
  | 'avenge'
  /** exchange life totals with the opponent (Twist of Fate) */
  | 'swapLife'
  /** move a nearby Ward (Choice.target: a unit's, Choice.cell: a site's) onto a nearby minion or site (Choice.onto) (Seraphim) */
  | 'moveWard'
  /** the chosen ally takes up to N steps (Choice.cells, in order), then strikes each enemy at every location of its path (Whirling Blades) */
  | 'stepStrike'
  /** any number of enemies at the chosen location (Choice.units) take a step together to an adjacent square (Choice.to) (Led Astray) */
  | 'herd'
  /** banish a Document artifact from the realm (Choice.perm) or a magic from a cemetery (Choice.cards) (Book Burners) */
  | 'burnBook'
  /** each player keeps one of their minions (Choice.target), the rest die; the caster chooses, then the other player is asked (Fields of Camlann) */
  | 'camlann'
  /** sacrifice up to one minion (Choice.target), artifact and aura (Choice.perms); then the other player sacrifices one of each kind chosen (Symmetric Suffering) */
  | 'suffer'
  /** one at a time, each ally takes up to N steps (Choice.paths) (Tactical Move) */
  | 'stepEach'
  /** the opponent, then you, may play a site from hand (Choice.card) to a void or Rubble adjacent to this one (Choice.cell) (Imperial Road) */
  | 'roadSite'
  /** the other player answers this line's 'asked' effects (Chorus of Condemnation: they discard a card of their choice) */
  | 'ask'
  /** exchange the top and bottom spells of the other player's spellbook (Riddle Sphinx, answered by the opponent) */
  | 'swapEnds'
  /** any number of allies at one location (Choice.cell, Choice.units) teleport a chess knight's move away (Choice.to) (Flanking Maneuver) */
  | 'flank'
  /** the ally chosen earlier on the line is dragged to where its projectile hit, and may strike the unit it hit (Grapple Shot) */
  | 'grapple'
  /** the unit that entered pays a card or is struck: its controller is asked to discard (Choice.card) or take this card's strike (Troll Bridge) */
  | 'toll'
  /** the chosen ally Wards its site, or strikes it (Consecrate, Desecrate) */
  | 'siteRite'
  /** the site where the unit chosen earlier on the line stands becomes a named site from your collection (Codex "Transform": the same object) */
  | 'siteInto'
  /** this site becomes a minion of a kind (Effect.sub[0]), leaving Rubble (flooded with Effect.flood) underneath (Horns of Behemoth, Island Leviathan) */
  | 'siteRise'
  /** Pass-plug Serpent: this, if underground, comes up where the enemy entered */
  | 'popUp'
  /** this site (or this minion's site) changes places with another, carrying everything (Atlas Wanderers, Baba Yaga's Hut) */
  | 'siteSwap'
  /** Sir Perceval: the opponent names a site; reaching it draws a card and repeats his Genesis */
  | 'quest'
  /** Giant Shark: this moves to the unit that set off the reaction and fights it */
  | 'hunt'
  /** Whirlwind: everything atop a 2×2 area moves one step around it */
  | 'whirl'
  /** Howl from Beyond: top spells to the outer voids; keep Voidwalkers and Monsters */
  | 'howl'
  /** Darkest Dungeon: the next ally to strike an Avatar this turn drags both here */
  | 'dungeon'
  /** Abyssal Assault: an allied Monster deals its power as 1-damage pieces to units near it */
  | 'assault'
  /** Bull Demons of Adum: move straight up to three steps, striking each untapped unit at each location entered */
  | 'stampede'
  /** Vengeful Heir: banish a dead Knight, Sir or Dame to be summoned as a copy of it */
  | 'heir'
  /** Gargantula: drag an adjacent minion here, disabled in a cocoon */
  | 'cocoon'
  /** Trade Encampment: swap an artifact in hand for one of equal rarity in the collection */
  | 'trade'
  /** Tringh Constrictor: may step, then carries a minion there, disabled, and kills it the next time this would untap */
  | 'constrict'
  /** Mimic: a carriable artifact turns out to be this minion */
  | 'mimic'
  /** Assorted Animals: different Beasts from the spellbook with combined cost X or less, to hand */
  | 'assort' | 'grasp' | 'retrap' | 'shapeshift' | 'chant' | 'monsterMorph' | 'pith' | 'regurg' | 'snow' | 'ballLightning' | 'twister' | 'terraform' | 'rockPull' | 'bury' | 'hide' | 'sinkArtifact' | 'possess' | 'undertake' | 'quake' | 'pullApart' | 'archimago' | 'deathspeak' | 'evict' | 'mirror' | 'bust' | 'gargoyle' | 'rasputin' | 'crave' | 'corpseBlast' | 'archive' | 'unarchive' | 'maw' | 'ark' | 'contract' | 'animate' | 'fireHand' | 'dragonlord' | 'mask' | 'animateAura' | 'usurp' | 'mephSummon' | 'stitch'
  /** Peace Offering: given to the site's controller; their units can't attack you on their next turn */
  | 'offering'
  /** Dream-Quest: the sleeper may wake at the start of your next turn; `wake` ends the sleep */
  | 'dream' | 'wake'
  /** this turn, the next Evil cast to this site costs `n` less and ignores threshold (Den of Evil) */
  | 'discountHere'
  /** an ally fights each enemy near it, one at a time, and doesn't die until it's done (Blaze of Glory) */
  | 'glory'
  /** "If any are Demons, this becomes one and gains +2 power permanently" (after a pick) */
  | 'becomeIfPicked'
  /** break any number of allied Wards (Choice.chain) to add 1 damage each to the damage before it (Divine Lance) */
  | 'wardBoost'
  /** slide all units at land sites in this column one step left or right (Choice.dir) */
  | 'slide'
  /** deal out your top spells, one to each site in your back row: summon minions there, the rest to the bottom (Golden Dawn) */
  | 'dealOut'
  /** this unit swallows the target: carries it disabled until it leaves the realm */
  | 'swallow'
  /** the unit (self) comes up from the subsurface to the surface of its site */
  | 'surface'
  /** pull: a unit adjacent to the chosen water site / each minion in this body of water moves one step toward it (forced) */
  | 'pull'
  /** fire the Genesis abilities of your nearby sites (of subtypes `sub`) again */
  | 'regenesis'
  /** this unit fights the unit an earlier effect on the line brought to it (Pudge Butcher) */
  | 'fight'
  /** this artifact rolls in a chosen direction as far as it can, dealing `n` damage to each other unit along its path (Rolling Boulder) */
  | 'roll'
  /** Hotwheel: the unit moves `steps` squares forward on its own (Codex "Forward"), striking one other unit at each location it enters */
  | 'rollForward'
  /** leave an ongoing effect (`fx`, read like static text) at the ability's location until the controller's next turn */
  | 'ongoing'
  /** "Any number of times, you may spend ② to additionally target a new unit nearby the previous one": the earlier
   *  damage again on each unit of Choice.chain, each nearby the one before and paid for with `pay` mana */
  | 'chain'
  /** the site this card is (or is at) moves to a chosen square (Choice.cell), with everything atop and under it (rulebook p28) */
  | 'moveSite'
  | 'damage' | 'heal' | 'loseLife' | 'draw' | 'mana' | 'destroy' | 'banish' | 'bounce'
  | 'tap' | 'untap' | 'buff' | 'grant' | 'discard'
  /** mana and/or threshold: static ("Provides (F)") or for this turn ("Genesis → Provides (A)(E) this turn") */
  | 'provide'
  /** put a token minion (by card name) into the realm at the ability's location */
  | 'summon'
  /** shoot a projectile from the source (or the caster) in a chosen direction */
  | 'shoot'
  /** the source unit strikes the victims with its power */
  | 'strike'
  /** put the top N cards of a deck into the cemetery ("Discard your top two spells") */
  | 'mill'
  /** look at the top card of a deck; the player may put it on the bottom */
  | 'scry'
  /** move a unit below the surface: submerge at a water site, burrow at a land site */
  | 'sink'
  /** move a unit straight to a chosen location (Choice.cell) */
  | 'teleport'
  /** only choose a location for the effects after it on the line ("Target nearby location.") */
  | 'choose'
  /** fill a chosen void with Rubble; or replace a chosen Rubble with the top site of your atlas */
  | 'rubble' | 'replaceRubble'
  /** flood a chosen site until this ability is used again */
  | 'flood'
  /** the units do not untap the next time they would */
  | 'noUntap'
  /** "Lasts N of your turns": dispelled at the end of its controller's Nth turn */
  | 'lasts'
  /** take control of the units (Codex "Ownership and Control": the owner never changes) */
  | 'control'
  /** casting rules on the card itself: cost change ("Costs (2) less to cast if …"), where it may be cast from, and who may cast it */
  | 'castRule'
  /** choose cards from a zone (Effect.pick) */
  | 'pick'
  /** remove Ward marks from the units (and sites) it reaches */
  | 'unward'
  /** summon a random dead minion from any cemetery at a chosen location, under your control */
  | 'raise'
  /** artifacts, 2026-12-14 */
  | 'siteToll' | 'privateDraw' | 'ram' | 'sentinel' | 'levelUp' | 'goblet' | 'cage'
  | 'link' | 'harvest' | 'urge' | 'tempt' | 'joust' | 'shatter' | 'backstab' | 'slideUnit' | 'pact' | 'legacy' | 'replicate' | 'scorch' | 'feast' | 'banName' | 'band' | 'blasphemy' | 'knight' | 'accuse'
  | 'hurl' | 'steal' | 'swapTwo' | 'treasure' | 'ransom' | 'sphinx' | 'floodAll' | 'freezeHere' | 'locusts' | 'voidSite' | 'resummon' | 'harpoon' | 'surfaceAt' | 'throwAlly' | 'companion' | 'shuffleSelf' | 'linger' | 'ward2' | 'horror' | 'angler' | 'xera' | 'dragIn' | 'reap' | 'nameSpell' | 'tie' | 'settle'
  /** avatars, 2026-12-14 */
  | 'goThere' | 'fly' | 'pathfind'
  /** magic, 2026-12-14: see the resolve cases */
  | 'armageddon' | 'duel' | 'triggerDeathrite' | 'halveLife' | 'freeSite' | 'searing' | 'rubbleMany' | 'snatch' | 'bouncePerms' | 'windblast' | 'shieldWall' | 'powerwish' | 'infiltrate' | 'wardSite' | 'doom'
  /** sites, 2026-12-14: see the resolve cases */
  | 'siteToHand' | 'feignDeath' | 'hushCourts' | 'banishCemeteries' | 'attune' | 'raiseAll' | 'conjureToken'
  /** small one-card effects (2026-12-14): see the resolve cases */
  | 'eachPlayer' | 'capLife' | 'endNow' | 'stepSelf' | 'pounce' | 'wrapStep' | 'mutate' | 'rollFor' | 'stealWard' | 'brawl' | 'lilith' | 'swoop' | 'push'
  /** a player discards their top n spells; the controller may cast each once this turn, ignoring threshold (Sea Raider) */
  | 'millOffer'
  /** look at your next spell; if it fits (Effect.castTop) it may be cast now (Merlin) */
  | 'peekCast'
  /** reveal and draw your top spell; the bearer takes damage equal to its cost */
  | 'drawBurn'
  /** the artifact is thrown: as a piercing projectile (Choice.dir), or at a minion anywhere which it kills (Choice.target) */
  | 'throwSelf'
  /** Critical Strike: the controller's next strike this turn is doubled */
  | 'crit'
  /** the units drop what they carry */
  | 'dropAll'
  /** a single-square aura moves to an adjacent location it has not been at (Choice.cell); with none left it is dispelled (Wildfire) */
  | 'creep'
  /** None Survive the Sun: surface minions burn (20 here, 1 elsewhere), then the aura moves one step west or is dispelled */
  | 'sunset'
  /** the weakest / strongest minion atop affected sites dies (Choice.target on a tie); dispelled if none die */
  | 'cull'
  /** destroy affected sites, flood the Rubble, submerge what was atop them, dispel this */
  | 'drown'
  /** summon a minion from hand (Choice.card) atop an affected site (Choice.cell); it strikes each other unit there */
  | 'starfall'
  /** play the top site of your atlas to this aura's square */
  | 'playTop'
  /** play a site from your hand to a square where you could play one (Reed Cord Measurer's "Genesis → Play or draw a site"); the Avatar does not tap */
  | 'playSiteHand'
  /** an abandoned artifact is attached to a nearby minion the turn player chooses */
  | 'attachSelf'
  /** each carried artifact in the area deals n damage to its bearer */
  | 'ironBite'
  /** put a timed cost change on a player (Effect.costMod) */
  | 'costMod'
  /** this turn, minions with `maxPower` or less power may be cast to any site */
  | 'castAnySite'
  /** take control of the site this card is at */
  | 'takeSite'
  /** a chosen ally strikes each enemy at its own location (Spin Attack) */
  | 'allyStrikes'
  /** transform the units into a token (Effect.token); Codex "Transform": the same object, the old card is banished */
  | 'morph'
  /** back from Death's Door to `n` life */
  | 'revive'
  /** shuffle the units into their owners' spellbooks */
  | 'shuffleIn'
  /** an aura's start-of-turn burn-out: destroy the affected sites, the minions and artifacts there, and the aura */
  | 'burnOut'
  /** each player it reaches loses `n` life for each nearby site they control */
  | 'drainSites'
  /** banish every dead minion from both cemeteries; you heal `n` for each */
  | 'purgeDead'
  /** the units lose their Stealth mark ("Enemies lose Stealth") */
  | 'unstealth'
  /** every site moves one step north or south (Choice.dir), the top and bottom edges joined; what is atop or under a site goes with it (rulebook p28 "When Sites Move") */
  | 'shiftRealm'
  /** teleport the chosen minion, artifact or aura one diagonal step (Choice.cell: where it lands; for an aura, its new top-left square) */
  | 'displace'
  /** silence sites (Codex "Silenced"): every nearby site until your next turn, or a chosen site while this unit is in the realm */
  | 'silence'
  /** sacrifice the chosen token and summon this card from your cemetery where it was ("Sacrifice a Skeleton token → Summon this from your cemetery there") */
  | 'rise'
  /** destroy the site at a chosen square (it leaves Rubble) */
  | 'destroySite'
  /** static damage prevention for the units it reaches ("takes no damage from …", "take 1 less damage") */
  | 'prevent'
  /** a sentence the engine cannot carry out: the cast pop-up offers the hand tools for it */
  | 'manual';
export type Who =
  | 'target' | 'enemyAvatar' | 'ownAvatar' | 'enemiesHere' | 'controller' | 'nearbyAvatars'
  | 'opponent' | 'self' | 'alliesHere' | 'unitsHere' | 'minionsHere' | 'enemiesNearby' | 'alliesNearby' | 'unitsNearby'
  | 'allMinions' | 'enemyMinions' | 'allyMinions' | 'allAvatars' | 'bearer'
  /** every ally / enemy unit, Avatars included (rulebook p32 "Ally": a unit you control, including your Avatar) */
  | 'allyUnits' | 'enemyUnits'
  /** allies occupying the body of water / span of land the card is in (rulebook p12) */
  | 'alliesInBody'
  /** other minions at rest here or one step in front of this (Hillock Basilisk) */
  | 'restHereFront'
  /** other minions at rest at adjacent locations (Stone-gaze Gorgons); minions directly above this while it is under its site (Root Spider) */
  | 'restAdjacent' | 'minionsAbove'
  /** minions at nearby squares, whatever region they are in (Hellmouth) */
  | 'nearbyAnyRegion'
  /** the units the effect before it brought into the realm ("They gain Charge this turn") */
  | 'summoned'
  /** the controller of the unit the reaction is about ("its controller loses 1 life") */
  | 'subjectController'
  /** units at or adjacent to where the projectile on this line hit ("On impact, all adjacent units …") */
  | 'nearHit'
  /** units at a location the player chooses (Choice.cell), within `range` */
  | 'atTarget'
  /** the site this card is at: damage to it costs its controller life */
  | 'siteHere'
  /** the controller of the site this card is at */
  | 'siteController'
  /** an aura's area (Codex "Casting Auras": the four squares around its intersection): the units atop them, or the sites */
  | 'affected' | 'affectedSites'
  /** one minion, artifact or aura the player chooses (Effect.kinds): Choice.target for a minion, Choice.perm for an artifact or aura */
  | 'object'
  /** the units where the thing chosen earlier on the line was ("each unit at its location") */
  | 'atObject'
  /** the unit the projectile shot earlier on the line hit (Nelly Longarms: "Nelly may submerge it") */
  | 'hit';

/** Data-driven ability. Most cards are data entries, not code. */
export interface Effect {
  /** popUp: it fights the intruder once up (Awakened Mummies) */ fightIt?: boolean;
  /** dream: the follow-up is asked whether or not it still sleeps (Monstermorphosis) */ always?: boolean;
  /** bury: the kind of allied site the opponent chooses (Buried / Sunken Treasure) */ buryOn?: 'land' | 'water';
  /** snow: how it rolls (Snowball: a projectile; Peaks: forward from chosen allied sites; Avalanche: forward from this site) */ snow?: 'ball' | 'peaks' | 'avalanche';
  on: Trigger;
  op: Op;
  n?: number;
  /** the number is chosen by the player when the ability resolves (the card says X) */
  x?: boolean;
  /** who/what the effect applies to */
  who: Who;
  /** only applies when this is the single copy of the card (by name) among the sites its controller has */
  cond?: 'onlyCopy';
  /** for who:'target' — how far from a spellcaster (or from the unit itself for genesis and activated abilities) */
  range?: 'here' | 'adjacent' | 'nearby' | 'two' | 'three' | 'any';
  deck?: 'spellbook' | 'atlas';
  /** reactions: which events trigger it */
  ev?: EventFilter;
  /** "You may …": the player can skip this part when it resolves */
  optional?: boolean;
  /** startTurn / endTurn: on every player's turn, not just yours ("At the end of each turn") */
  eachTurn?: boolean;
  /** summon: where the tokens go (one at the source by default) */
  places?: 'adjacentSites' | 'adjacentLocations' | 'bordersEnemy' | 'nearAvatar' | 'allyMinion' | 'allySite' | 'whereDied' | 'affectedEnemyEmpty';
  /** cull: which end dies */
  extreme?: 'weakest' | 'strongest';
  /** static on a site: units that can't enter it */
  /** occupied: only while a minion is already atop ("if there's already a minion atop") */
  /** the ability needs this threshold ("(A)(A)(A) — …", rulebook p18) */
  need?: Partial<Thresholds>;
  /** op ongoing: what applies meanwhile */
  fx?: Omit<Effect, 'on'>[];
  /** buff: extra range for Ranged units it reaches */
  rangePlus?: number;
  /** this effect is the ability's cost ("Discard a spell → …"): the ability can't be used unless it can be paid */
  isCost?: boolean;
  /** grid: the card whose grid to use (default: this card) */
  gridOf?: string;
  /** shoot: the projectile only marks where it lands (its grid deals the damage) */
  explode?: boolean;
  /** strike: random damage, 1 to this number (a D6: Codex "Random") instead of the striker's power */
  dice?: number;
  /** atTarget / teleport: only sites you control / only sites (not voids) */
  allySite?: boolean; siteOnly?: boolean;
  /** shoot: each projectile in a different cardinal direction */
  distinctDirs?: boolean;
  /** ongoing: ends when this turn ends instead of at your next turn */
  thisTurn?: boolean;
  /** activated: once per game */
  oncePerGame?: boolean;
  /** atTarget: not the card's own square ("another target adjacent location") */
  notHere?: boolean;
  /** static: these two elements of your threshold are each the higher of the two (Tundra, Scoria) */
  equalize?: [Element, Element];
  /** shoot: the projectile travels at most this many steps ("melts before the third step" = 2) */
  steps?: number;
  /** several shots, each aimed on its own (Choice.dirs) */
  aimEach?: boolean;
  /** cost: break this unit's own Stealth mark ("Break Stealth → …") */
  breakStealth?: boolean;
  /** shoot: what happens to the unit it hits instead of damage (Holy Water: banish if Evil, else Ward) */
  onHit?: 'holyWater';
  /** target filter: a minion that was summoned this turn */
  fresh?: boolean;
  /** target filter: these rarities ("Unique or Elite minion") */
  rarity?: string[];
  /** "A, or B": this effect belongs to option `opt` of the either/or that starts at effect `at` (the player picks with Choice.alt there) */
  alt?: { at: number; opt: number };
  /** strike: an Evil victim is banished instead ("If it's Evil, banish it instead") */
  evilBanish?: boolean;
  /** buff: the units it reaches have 0 power ("Has 0 power unless …", "Evil has no power here") */
  zeroPower?: boolean;
  /** static: only Evil minions (Codex "Evil") */
  evil?: boolean;
  /** summon restriction: "Must be cast to an allied site occupied by an enemy" */
  onEnemyOccupied?: boolean;
  /** castRule: where it must be cast ("to an outer column", "to a corner void", "submerged") */
  /** push: every victim, each to its own square (Choice.pushes) */
  pushEach?: boolean;
  /** a spell cast only as a reaction, during the other player's attack (Dodge Roll: an ally is attacked; Valor: an ally defends) */
  reaction?: 'attacked' | 'defends';
  castWhere?: 'outerColumn' | 'cornerVoid' | 'submerged' | 'noAlliesNearby' | 'noEnemies' | 'waterSite' | 'burrowed' | 'eliteSite' | 'avatar' | 'backRow' | 'underAny' | 'corner' | 'anyMinion' | 'anyCarrier' | 'onMortal';
  /** silence: the site also provides no threshold meanwhile (Sinterfee) */
  noThreshold?: boolean;
  /** castRule: costs `n` less for each … at the square it is cast to */
  lessPer?: { n: number; kind: 'unitsAdjacent' | 'enemiesInBody' };
  /** shoot (piercing): damage at each of the first locations along the path, up to one unit at each (Ice Lance: 3, 2, 1) */
  falloff?: number[];
  /** teleport/step: stays within the body of water of the card's site (Undertow) */
  inBody?: boolean;
  /** flood: every site next to a body of water (Wrath of the Sea) */
  allNearWater?: boolean;
  /** atTarget: the location may also be near an allied unit of this subtype ("near the caster or an allied Dragon") */
  nearAlly?: string;
  /** shoot: the hit unit is dragged to the shooter's location (forced movement) */
  drag?: boolean;
  /** the ability taps the artifact's bearer as (part of) its cost ("Tap bearer and another ally here →") */
  tapBearer?: boolean;
  /** shoot: the artifact itself is the projectile and leaves its bearer's hands */
  thrown?: boolean;
  /** destroy: a sacrifice (Wards and "can't be destroyed" don't stop it); only tapped units may be chosen; shoot: not a projectile, an evil eye */
  forced?: boolean; tappedOnly?: boolean; gaze?: boolean; /** control: until this unit leaves the realm */ bySelf?: boolean; /** link: what is joined */ linkOf?: 'water' | 'land' | 'pair'; /** harvest: the named cards */ cardNames?: string[]; /** static buff: only units on sites of the top and bottom rows */ edgeRows?: boolean; /** static buff: this unit and its chosen companion, while adjacent */ companion?: boolean; /** control: while the bearer of this artifact stays in the realm */ byBearer?: boolean; /** pathfind: the Avatar does not move there; measured from this card */ stay?: boolean; /** pathfind: the unit using it moves there and can't use it again (Frontier Settlers) */ settle?: boolean; /** destroySite: the site the chosen unit stands on, and the artifacts there */ atVictim?: boolean; /** destroyPerms: every artifact at the chosen square */ artifactsHere?: boolean; /** the target must be near one of your units */ nearAllyOnly?: boolean; /** destroyPerms: the artifacts and auras where this card is */ atSelf?: boolean;
  /** happens only if the effect before it on the line happened (it was not declined) */
  ifPrev?: boolean;
  /** the ability is one this card gives to other units ("Minions here have 'Tap → Gain (1)'"): any unit in that scope may use it, for its own controller */
  lent?: 'minionsHere' | 'unitsHere' | 'othersHere' | 'avatarsNearby';
  /** a lent ability whose cost is to sacrifice the minion using it (Temple of Moloch) */
  sacUser?: boolean;
  noEnter?: { minPower?: number; side?: 'ally' | 'enemy'; ground?: boolean; occupied?: boolean };
  /** castRule: mana off the cost; may be cast from the cemetery (and is banished afterwards); may be cast by any ally (of these subtypes) */
  /** castRule: the spell's (X) is the difference between the players' life totals (Twist of Fate) */
  costIs?: 'lifeDiff' | 'x';
  /** castRule: the spell costs n less for each minion given up as it is cast (Choice.units: allied minions, Choice.cards: minion cards in hand or cemetery) (Gnarled Wendigo, I Am Colossus!) */
  feed?: { n: number; from: ('here' | 'realm' | 'hand' | 'cemetery')[]; how: 'sacrifice' | 'banish' };
  less2?: number; fromCemetery?: boolean; banishAfter?: boolean; byAlly?: boolean; bySub?: string[];
  /** only while / if this holds ("while Warded", "if you're on Death's Door", "during enemy turns" …) */
  when?: Cond;
  /** pick: the zone step */
  pick?: ZonePick;
  /** the text says "target" (Codex "Target"): Stealth and Ward apply, and the source must be in the same region. A choice without the word ("an ally") is not a target. */
  targets?: boolean;
  /** "it" / "them": the unit chosen for the previous targeted effect on the same line */
  ref?: boolean;
  /** group effects (each, all …): leave out the card's own unit */
  other?: boolean;
  /** effects read from the same line of text resolve together (an activated ability and what it does) */
  line?: number;
  /** restrict a targeted effect */
  only?: 'minion' | 'enemy' | 'ally' | 'enemyMinion' | 'allyMinion' | 'avatar';
  /** only units with one of these subtypes (Mortal, Undead, Evil …) */
  sub?: string[];
  /** only units with this keyword ("target Spellcaster minion") */
  kw?: string;
  /** together with `sub`: a unit with one of these keywords also counts ("Your Evil, Spellcaster, and Spirit allies") */
  orKw?: string[];
  /** replaceRubble: the site is played ("Play a site from the top of your atlas to …"), so it enters as a played site does: face down if a Trap, with its Ward, and its Genesis runs */
  played?: boolean;
  /** who 'object': which kinds of card may be chosen; mine: only ones you control (artifacts and auras: own or control) */
  kinds?: ('minion' | 'artifact' | 'aura')[]; mine?: boolean;
  /** static on a site (or a unit atop one): while its condition holds the site provides no mana and threshold ('all'), no threshold, or no mana */
  barren?: 'all' | 'threshold' | 'mana';
  /** static on a site: spells cost `n` less (negative: more) — only minions / these rarities; cast to this site, to a nearby site (its controller only), or anywhere by anyone */
  castCost?: SpellFilter & { n: number;
    /** here / nearby: spells cast to this card's square (its controller only, unless `anyone`) or to a nearby one; all: every spell; you: its controller's spells;
     *  nearbyCaster: spells cast by a Spellcaster near this card; bearer: spells its bearer casts */
    reach: 'here' | 'nearby' | 'all' | 'you' | 'nearbyCaster' | 'bearer'; anyone?: boolean;
    /** only the first such spell each turn, or the first spell of each element its caster casts each turn */
    first?: 'turn' | 'element'; noThreshold?: boolean;
    /** the spell may be cast for exactly this much instead, ignoring threshold ("may cast minion spells for (5), ignoring threshold") */
    set?: number };
  /** static: spells that may be cast from the top of a spellbook while this is in the realm (Cradle of Etherrum, Doomsday Cult); op peekCast: which top card may be cast */
  castTop?: SpellFilter & { who: 'you' | 'anyone'; here?: boolean; less?: number };
  /** static: who may cast which spells to where this card is ("Anyone may cast minions here", "You may cast Evil minions to affected sites"),
   *  or who may not (`block`). less / noThreshold: what such a cast saves; stealth / voidwalk: what the minion enters with. */
  /** reader only: this part of an always-on sentence happens at another time ("Conjure to a single site, destroying it": the destroying is a Genesis) */
  trigger?: Trigger;
  /** an always-on change to damage on its way to a unit (Golden Harp, Grim Guisarme, Doomsday Prophet) */
  dmg?: { scope: 'fromNearby' | 'toNearby' | 'bearerDeals' | 'bearerTakes' | 'selfTakes' | 'struckNearby'; kind?: 'strike' | 'nonStrike' | 'ranged'; mult?: number; cap?: number; floor?: number; zero?: boolean };
  /** static provide: the mana goes to the site's controller's opponent (City of Plenty) */
  forOpponent?: boolean;
  /** where an aura is conjured, when not on a 2×2 area: a single site of some kind, a single void, a single site near the caster, or a site's border */
  auraAt?: 'eliteSite' | 'plainSite' | 'site' | 'void' | 'siteNearby' | 'border';
  /** static grant to affected sites: only sites that are not Ordinary */
  nonOrdinary?: boolean;
  /** static grant: the subtype filter looks at the printed card (Bower of Bliss turns Mortals into Beasts, and still finds them) */
  rawSub?: boolean;
  /** a choice made by the player whose turn it is, not by the card's controller (Magnetic Muzzle) */
  chooser?: 'active';
  /** static buff / grant: only units whose card has this rarity; fromBearer: "nearby" is measured from the bearer */
  rarityOnly?: string; fromBearer?: boolean;
  /** static buff / grant: only minions with this element */
  ofEl?: Element;
  /** dispel: back to its owner's hand instead of the cemetery */
  toHand?: boolean;
  castTo?: SpellFilter & { who: 'you' | 'anyone' | 'opponent'; reach: 'here' | 'affected'; block?: 'here' | 'hereAndFront'; less?: number; noThreshold?: boolean; stealth?: boolean; voidwalk?: boolean };
  /** op costMod: the timed change to what spells cost (Tax Collector, Mix Aer, Blood Mana); whose: who it is put on */
  costMod?: Omit<CostMod, 'from' | 'turn' | 'after' | 'by' | 'at'> & { whose: 'you' | 'opponent' | 'target'; thisTurn?: boolean; byBearer?: boolean; here?: boolean };
  /** banish: what the unit carries is banished with it / nearby auras are banished too */
  withCarried?: boolean; aurasToo?: boolean;
  /** only units under a site (burrowed or submerged) */
  below?: boolean;
  /** target filter: a minion at a site its chooser controls */
  onAllySite?: boolean;
  /** static provide on an aura: each affected site gives its controller this much more mana */
  perAffectedSite?: number;
  /** drainSites: count Evil minions each player controls or has in the cemetery instead of nearby sites */
  drainBy?: 'evil';
  /** only warded units */
  wardedOnly?: boolean;
  /** summon: the tokens enter submerged */
  submerged?: boolean;
  /** destroyPerms: one artifact in the realm, picked at random */
  randomArtifact?: boolean;
  /** only units with this card name ("a Skeleton token") */
  named?: string;
  /** Demonic Contract: what may be sacrificed instead of paying life */ accord?: string[];
  /** activated: the ability is used while the card is in your cemetery; banishSelf: and the card is banished as part of the cost */
  fromGrave?: boolean; banishSelf?: boolean;
  /** an ability used from its owner's hand (rule cluster transform-from-hand: "Transform an ally into this from your hand") */
  /** "another …": not the unit the triggered ability is about */
  notSubject?: boolean;
  /** castRule (Aramos Mercenaries): choice alt 1 = discard a random card instead of paying the mana cost */
  orDiscard?: boolean;
  /** a target at its square in any region ("drag another minion here down") */
  square?: boolean;
  /** siteSwap: which sites it may change places with */
  swapWhere?: 'adjacent' | 'backRowEmpty';
  /** a target on the Rivers connected to this site (River Rapids) */
  riverRun?: boolean;
  /** becomeCopy (Evil Twin): the copy is Evil and strikes first against the minion it copies */
  evilTwin?: boolean;
  fromHand?: boolean;
  /** transform: the cost is the difference in cost between the card from hand and the unit it replaces */
  payDiff?: boolean;
  /** transform: the card from hand must be of this kind (Sinister Pond: "into Evil") */
  intoSub?: string;
  /** transform: the unit is untapped afterwards (Bearserker) */
  untap?: boolean;
  /** transform: the ally is sacrificed instead and the card from hand is summoned to its location (Moon Clan Werewolf) */
  sacTarget?: boolean;
  /** shoot: the projectile starts where the unit chosen for the effect before it was (Bone Spear: "Sacrifice an Undead to shoot a projectile from its location") */
  fromPrev?: boolean;
  /** siteRise: the Rubble left is flooded for good */
  flood?: boolean;
  /** siteRite: what the ally does to its site */
  rite?: 'ward' | 'strike';
  /** transform / siteInto: the named card it becomes, taken from your collection (Gilman House, Consecrate) */
  intoName?: string;
  /** shoot: the projectile only marks what it hits (Grapple Shot) */
  tether?: boolean;
  /** grapple: the ally may strike the hit unit when it arrives */
  strikeHit?: boolean;
  /** avenge: what this does to the killer */
  avenge?: 'strike' | 'drag';
  /** only disabled units ("disabled minions nearby") */
  disabledOnly?: boolean;
  /** destroyPerms: artifacts only, at every nearby square instead of a chosen one ("Destroy all artifacts … nearby") */
  artifactsOnly?: boolean;
  /** static "Loses Ward" / "Disabled": nearby sites lose their Ward too / artifacts atop the affected sites are disabled too */
  sitesToo?: boolean; artifactsToo?: boolean;
  /** only units on the surface ("aboveground", "on the surface") */
  surface?: boolean;
  /** only units with at most / at least this much power */
  maxPower?: number; minPower?: number;
  /** groups: pick this many of them at random ("a random unit at target location") */
  random?: number;
  /** shoot: how many projectiles in the chosen direction (-1: X); pierce: hits every unit along the path */
  shots?: number; pierce?: boolean;
  /** atTarget: only land or water sites ("target land site") */
  siteKind?: 'land' | 'water';
  /** buff: multiply by a count ("+1 power for each adjacent site") */
  per?: { kind: 'oppUniqueDead' | 'bearerElements' | 'bearerMagicCast' | 'subHere' | 'sameNearby' | 'adjacentSites' | 'wards' | 'deadSub' | 'sameInCemetery' | 'voidsInRow' | 'nearbySites' | 'bodySites'; sub?: string; /** sameNearby: units of this name (Moonsong Talagelum counts Grey Wolves) */ name?: string; el?: Element; /** bodySites: which kind of body */ body?: 'water' | 'land' };
  /** prevent: damage removed (undefined = all of it), and which sources it applies to */
  less?: number; fromMinPower?: number; fromSub?: string[]; fromMagic?: boolean; fromElement?: string; fromSite?: string[];
  /** the number comes from the game: the (A) on spells you cast this turn, or the (F) on dead minions banished for the cost */
  /** victimBody: each victim's own body of water's site count ("heals an amount equal to the number of sites in its body of water") */
  /** discardedCost: the mana cost of the card discarded to pay for this ability */
  /** died: the units that died from the damage dealt earlier on this line ("for each unit that died") */
  /** nearbyEnemySites: nearby sites with an enemy atop; minionsInVoid; adjacentSame: other adjacent sites with this card's name */
  amount?: 'airCastThisTurn' | 'banishedElement' | 'victimBody' | 'discardedCost' | 'died' | 'nearbyEnemySites' | 'minionsInVoid' | 'adjacentSame'
    /** removed: what the banish earlier on the line removed; casterAllies: allied Spellcasters where the caster is, times `n` */
    | 'removed' | 'spellcastersHere'
    /** the power of the minion whose death this reacts to */
    | 'deadPower' | 'uniqueAllies' | 'allyRarities' | 'sitesInHandPlus1' | 'pickedPower' | 'unspentMana';
  /** use the location chosen by the previous effect on the line ("… there") */
  refCell?: boolean;
  /** leave out units with this keyword ("minions without Submerge") */
  notKw?: string;
  /** activated cost: banish all your dead minions of this element */
  banishDead?: Element;
  /** only when the Avatar's site ability played a site of this element ("If you played an earth site") */
  afterSite?: Element;
  /** pay this much mana first; the effect does not happen if it cannot be paid */
  pay?: number;
  /** draw: from the bottom of the deck */
  fromBottom?: boolean;
  /** teleport (movement): where to. Chosen: a nearby / adjacent location or any site; fixed: this card's location ("here"),
   *  the caster's, one step toward / away from this card, a random site or void, or the location of the chosen unit ("to") */
  dest?: 'nearby' | 'site' | 'adjacent' | 'here' | 'caster' | 'toward' | 'away' | 'random' | 'to' | 'nearbyVoid' | 'body' | 'closestEvil' | 'adjacentVoid';
  /** movement kind (Codex "Forced Movement"): teleport and drag move anyone; a step is the unit's own and Immobile stops it */
  move?: 'teleport' | 'drag' | 'step';
  /** only units with less power than this card ("target weaker minion") */
  weaker?: boolean;
  /** sink: which way under (Submerge = water sites, Burrowing = land sites, either when unset) */
  under?: 'water' | 'land';
  /** only wounded units (damaged this turn) */
  wounded?: boolean;
  /** provide: elements given */
  el?: Partial<Record<Element, number>>;
  /** summon: the token's card name; shoot: extra damage to each other unit where it hits */
  token?: string; splash?: number;
  /** buff: power and defense change */
  atk?: number; def?: number;
  /** grant: the keyword given */
  keyword?: string;
  /** rulebook p28 "Carrying Units": what this unit may carry ("May carry an ally", "… any number of allied minions") */
  carry?: { n: number; side: 'ally' | 'enemy' | 'any'; minion: boolean; weaker?: boolean; /** may pick up from an adjacent location (the unit comes here) */ adjacent?: boolean; /** what it carries is disabled */ disables?: boolean; /** can't move while carrying */ stays?: boolean };
  /** buff/grant: how long it lasts (static abilities last while the card is in the realm) */
  until?: 'turn' | 'next' | 'permanent' | 'hurt' | 'release';
  /** activated abilities: the card itself is sacrificed as part of the cost */
  sacrifice?: boolean;
  /** activated abilities: mana paid on use */
  cost?: number;
  /** activated without tapping: may be used more than once per turn */
  repeat?: boolean;
  /** the sentence of card text this was read from (shown in the cast pop-up) */
  text?: string;
  /** id of the phrase rule that produced it (see phrases.ts) */
  rule?: string;
  /** true when this entry was read from the card's rules text instead of entered by hand */
  auto?: boolean;
}

/** One choice made in the cast pop-up for the effect at the same index. */
export interface Choice { /** assault: damage dealt to each unit (Abyssal Assault) */ split?: Record<string, number>; /** stepEach: each ally's steps, in order (Tactical Move) */ paths?: Record<string, number[]>; /** suffer: the artifacts and auras chosen (Symmetric Suffering) */ perms?: string[]; /** herd: the units chosen, and the square they step to together (Led Astray) */ units?: string[]; to?: number; /** moveWard: where the Ward goes (Seraphim) */ onto?: { unit?: string; site?: number }; /** several chosen squares (Waypoint Portal, Scorched Earth) */ cells?: number[]; /** cards chosen from a zone: instance ids, or "card:<id>" for a named card from the collection */ cards?: string[]; /** a card in hand (discard by choice) */ card?: string; target?: string; /** who 'object': the chosen artifact or aura (a Permanent id) */ perm?: string; n?: number; deck?: 'spellbook' | 'atlas'; skip?: boolean; /** scry: put the card on the bottom */ bottom?: boolean; /** "put them back in any order": instance ids of the looked-at cards that go back, nearest the top first */ order?: string[]; /** a chosen square (who: 'atTarget') */ cell?: number; /** a projectile's direction */ dir?: [number, number]; /** push each (Nightmare, Scatter): where each unit goes, by unit id; a unit left out stays */ pushes?: Record<string, number>; /** which unit the projectile hits when several are where it lands (rulebook p34) */ hit?: string; /** op chain: the extra targets, in order */ chain?: string[]; /** either/or: which option (0 or 1) */ alt?: number; /** shots aimed one by one */ dirs?: [number, number][]; /** grid: mirrored (or, for Flame Wave, from the right edge) */ flip?: boolean }

/** Normalized card definition the engine plays with. Built from CardAPIDTO, the practice set, or custom entries. */
export interface CardDef {
  id: string;
  name: string;
  slug: string;
  type: CardType;
  rarity: string | null;
  rules: string;
  cost: number;
  attack: number;
  defense: number;
  life: number;
  thresholds: Thresholds;
  subtypes: string[];
  keywords: string[];
  /** X in "Movement +X" */
  movement: number;
  /** X in "Ranged X" (0 = not ranged) */
  ranged: number;
  typeline: string;
  printings: { slug: string; set: string; finish?: string; product?: string; /** the printing's artist, from the card list */ artist?: string }[];
  source: 'api' | 'practice' | 'custom';
  /** the API's engine.category: 'Token' cards are banished when they leave the realm */
  category?: string;
  /** an Automaton: a minion that is also an artifact (the Codex changelog speaks of "an Automaton that is a minion and an artifact"). It plays as a minion. */
  artifact?: boolean;
  effects: Effect[];
}

export interface Unit {
  id: string;
  inst: string; // card instance id ('' never; avatars use their own instance)
  owner: PlayerId;
  c: number;
  r: Region;
  tapped: boolean;
  damage: number;
  enteredTurn: number;
  avatar: boolean;
  stealthLost: boolean;
  /** set by an effect that stops the unit's movement part-way (rulebook p33 "Movement +X": triggers may stop the motion) */
  halted?: boolean;
  /** banished instead of going to a cemetery when it dies (Book of the Dead) */
  banishOnDeath?: boolean;
  /** Thing in the Ice: disabled, and safe from magic, for this many more of its controller's turns */
  ice?: number;
  /** it dies at the end of this turn (Warp Spasm) */
  doomed?: number;
  /** the turn it last interacted with the realm (struck, dealt damage, cast, used an ability): Codex "Interact" */ acted?: number; /** the turns it last used Pick Up and Drop */ pickedTurn?: number; dropTurn?: number;
  /** rulebook p28 "Carrying Units": the unit carrying this one, and where they last stood together */ carriedBy?: string; carriedAt?: { c: number; r: Region };
  /** Sir Yvain's Beast */ companion?: string; /** it leaves a Skeleton token when it dies (Those Who Linger's Ghoul) */ linger?: boolean; /** it can't die while this unit is nearby (Young Master Damion) */ keeper?: string; /** banished when this unit leaves the realm (Apostles of Thamariel) */ tiedTo?: string; /** banished if it dies on this turn (Nosferatu) */ banishTurn?: number; /** this unit's "lose this ability" abilities already used (card effect indices) */ spent?: number[];
  /** locked in this artifact, tapped and disabled, while it stays (Cage of Sidrak) */
  caged?: string;
  /** Tombstone Wardens: an artifact that is a minion for now */
  warden?: boolean;
  /** Stitched Abomination: the minions stitched into it, each with its own damage */ parts?: { inst: string; n: number; dmg: number }[];
  /** an artifact animated as an Automaton of this power (Grösse Poltergeist, Infusion Factory); `by` is the unit or the site square that animates it, `was` its controller as an artifact */ anim?: { n: number; by: string; was: PlayerId; /** Enchantress: an aura minion, an aura again after */ aura?: boolean };
  /** the turn it last fought (Sir Lancelot) */
  foughtTurn?: number;
  /** it has killed a minion at some point (Crown of the Victor) */
  killed?: boolean;
  /** the square it was summoned to (Castle Haunt: "Dies if it leaves its summoning site") */
  home?: number;
  /** corners of the realm it has entered (Wayfaring Pilgrim) */
  corners?: number[];
  /** the turn it last untapped from being damaged (Gnarled Laborers) */
  untapTurn?: number;
  /** swallowed: carried, disabled, by this unit until it leaves the realm (Brobdingnag Bullfrog) */
  belly?: string;
  /** doesn't die until an effect is done (Blaze of Glory) */
  undying?: boolean;
  /** a Disabled that lasts until an adjacent Spellcaster taps to release it (Shackled Demon, Bind Evil); true when released */
  released?: boolean;
  /** a follow-up it may take straight away: a step after a ranged strike (Kite Archer), or a ranged strike from a
   *  location it passed while moving (Skirmishers of Mu). Ends when its controller does anything else. */
  follow?: { turn: number; kind: 'step' | 'shot' | 'attack'; from?: Loc[]; /** Bladedancer: the step may be followed by an attack */ atk?: boolean };
  lance: boolean;
  /** control taken by an effect: who controlled it before, and until when ("this turn") */
  /** control changed: `was` the controller before; `turn` set for "this turn"; `by` = the id of the unit whose ongoing
   *  "You control all X" holds it (King of the Realm), handed back when that unit leaves */
  ctrl?: { was: PlayerId; turn?: number; by?: string ; /** only while it keeps its Stealth (Infiltrate) */ stealth?: boolean };
  /** skips its next untap */
  noUntap?: boolean;
  /** turn on which a "the first time … would take damage each turn, prevent it" shield was used */
  shieldTurn?: number;
  /** Dream-Quest: asleep; its caster may wake it at the start of their next turn */
  dream?: { p: PlayerId; inst: string; /** Monstermorphosis: asked at the start of that turn whatever its state */ always?: boolean };
  /** Tringh Constrictor: the minion it holds */
  constrict?: string;
  /** Regurgitator: the power of the minion in its belly */ gut?: number;
  /** Sir Perceval: the site of his quest */
  quest?: number;
  /** Ward mark (Codex "Ward"): breaks instead of the unit being damaged, destroyed or targeted by the opponent */
  ward?: boolean;
  /** power/defense changes and granted keywords from abilities; `turn` = expires at the end of that turn */
  mods?: Mod[];
}
export interface Mod { atk: number; def: number; kw?: string; /** The Pallid Bust: this card's printed types and abilities are added to the unit's, while it bears that artifact (`bust`) */ adds?: string; bust?: string; /** the unit is a copy of this card while the mod lasts (Assimilator Snail) */ copy?: string; /** extra steps (Movement +N) */ move?: number; /** ends when the unit takes damage */ hurt?: boolean; turn?: number; /** lasts until the start of this player's next turn */ next?: PlayerId; /** ends when the unit leaves the void (Planar Gate) */ void?: boolean; /** ends when an adjacent Spellcaster taps to release it */ release?: boolean; /** Gargantula: any unit at its location may tap to free it */ cocoon?: boolean; /** Permafrost: a disable made permanent at this square, removed when the unit leaves it */ frost?: number; from: string }

export interface Site { inst: string | null; owner: PlayerId | null; /** The Tower of Babel: the Base beneath the Apex */ below?: string; tapped?: boolean; ward?: boolean; /** an element the site was told to provide for good (Valley of Delight) */ attuned?: Element; /** frozen by this unit until it leaves the realm (Hibernal Legion) */ frozenBy?: string; /** Land Deed: who controlled it before the deed's bearer stood here */ deed?: PlayerId; /** it has been attacked successfully before (Wizard's Den) */ struck?: boolean; /** flooded for good (Rubble left by The Great Drowning of Men) */ flooded?: boolean; /** a face-down trap: the real card; `inst` is then the Ordinary draft site it counts as (Codex "Trap") */ trap?: string; /** silenced (Codex "Silenced"): its printed abilities don't work, until `next`'s turn starts or while unit `while` is in the realm; `noThreshold`: it provides no threshold meanwhile */ silenced?: { next?: PlayerId; while?: string; noThreshold?: boolean } } // inst null = rubble
export interface Permanent { id: string; inst: string; owner: PlayerId; /** The Pallid Bust: the card of the minion it banished */ held?: string; /** an artifact buried or submerged beneath its site: only a unit below can pick it up */ under?: boolean; /** it has been underground (Buried / Sunken Treasure: carried to the surface) */ deep?: boolean; /** Koschei's Egg: the player whose Avatar's soul is in it */ soul?: PlayerId; /** Hemogoblet: the power of the minion it holds */ full?: number; /** level counters (The Immortal Throne) */ level?: number; /** Sentinel Trap: 0 forward, then clockwise */ facing?: number; /** an aura conjured to a single square (Wildfire, Salt the Earth) */ one?: boolean; /** an aura on the border between its square `c` and this one (Wall of Ice) */ wall?: number; /** sites it has stopped at (Flame of the First Ones) */ visited?: number[]; /** artifact: its square; aura: the top-left square of its 2×2 area */ c: number; kind: 'artifact' | 'aura'; /** "Lasts N of your turns": end-of-turn counters so far */ turns?: number; /** unit id of the bearer, when a unit carries this artifact */ carrier?: string; tapped?: boolean }

export interface PlayerState {
  life: number;
  deathsDoor: boolean;
  /** turn number on which death's door was reached (immune for the rest of that turn) */
  ddTurn: number;
  /** available mana this turn; below zero after a mana source was lost mid-turn (shown as 0) */
  mana: number;
  /** mana from sources counted into `mana` this turn (sites, "Provides (1)"), so a source gained or lost mid-turn changes it */
  income?: number;
  spellbook: string[];
  atlas: string[];
  hand: string[];
  cemetery: string[];
  avatar: string; // unit id
  mulliganDone: boolean;
  /** Codex "Collection": instance ids of the cards outside the decks */
  collection?: string[];
  /** turn on which this player last lost life ("if you've lost life this turn") */
  lostTurn?: number;
  /** minions of this player that died this turn (instance ids), for "a minion that died this turn" */
  died?: { turn: number; insts: string[] };
  /** spells cast this turn (card ids), for "the sum of (A) on spells you've cast this turn" */
  cast?: { turn: number; ids: string[] };
  /** Avatar of Fire: the turn fire sites in hand are also Fireballs */ fireballs?: number;
  /** Dragonlord: the Unique Dragon set aside before setup */ aside?: string;
  /** the site this player's "until you do so again" flood is on */
  flooded?: number;
  /** Harbinger: the three random squares chosen at setup, and the turn their once-per-turn cast was used */
  portals?: number[]; portalTurn?: number;
  /** Den of Evil: the next Evil cast to this site this turn costs less and ignores threshold */
  discount?: { turn: number; c: number; n: number; /** which minions: Evil (default) or this subtype */ sub?: string };
  /** Critical Strike: the next strike by an ally on this turn deals double damage */
  crit?: number;
  /** the top card of this player's spellbook that they have looked at this turn (Merlin, Cradle of Etherrum) */
  peek?: { inst: string; turn: number };
  /** Orpheus' Crossing: on Death's Door only until this player's next turn */
  feigned?: boolean;
  /** Vaults of Zul: this player's next turn is skipped */
  skipTurn?: boolean;
  /** Landmass / Overflow: one more site of this kind may be played this turn without tapping the Avatar */
  freeSite?: { turn: number; kind: 'land' | 'water' };
  /** Shield Wall: until this player's next turn, each ally takes 1 less damage for each other ally near it */
  shieldWall?: boolean;
  /** Altar of Malachai: its once-per-game rescue is spent */
  altarUsed?: boolean;
  /** Hyter Sprites: a spell name nobody may cast until this player's next turn */
  named?: string;
  /** Koschei's Egg: the artifact holding this player's soul */
  egg?: string;
  /** Peace Offering: this player's units can't attack `by` during their next turn (`turn` is set when it starts) */
  peace?: { by: PlayerId; turn?: number };
  /** Darkest Dungeon: where the next strike on an Avatar this turn drags both units */
  dungeon?: { turn: number; c: number };
  /** Bridge Troll: mana this player gains at the start of their next turn */
  owed?: number;
  /** Hemogoblin: maximum life was set to this */
  lifeCap?: number;
  /** timed changes to what this player's spells cost */
  costMods?: CostMod[];
  /** Spore Spouts: this turn, minions up to this power may be cast to any site */
  castAny?: { turn: number; maxPower: number };
  /** the element total of the cards banished for the last ability's cost */
  banished?: number;
  /** threshold (and mana already added) from "Provides … this turn" effects, for the turn given */
  extra?: { turn: number; th: Partial<Record<Element, number>> };
}

export type Pending = {
  /** defend / intercept: the other player may commit units. allocate: the attacker's controller splits its strike
   *  among several enemies in the fight (rulebook p23 "Multiple Combatants"; Codex "Fight"). */
  kind: 'defend' | 'intercept' | 'allocate';
  by: PlayerId;
  attacker: string;
  loc: Loc;
  target: { unit?: string; site?: boolean; redirect?: string; also?: string[] } | null;
  /** allocate: the enemies in the fight */
  foes?: string[];
};

/** Where an ability comes from on the table. */
/** `grave`: a card in its owner's cemetery whose ability is used from there ("Banish this from your cemetery → …") */
export type Source = { unit: string } | { site: number } | { perm: string } | { grave: string } | { hand: string };

/** A triggered ability waiting for its controller to make choices (targets, numbers) or to skip it. */
export interface Queued {
  id: string;
  /** a dead minion's card, placed in the cemetery after this (its Deathrite) resolves (Codex "Deathrite") */
  cemetery?: string;
  by: PlayerId;
  inst: string;
  /** indices into the card's effects that resolve together */
  fx: number[];
  loc: Loc | null;
  /** the unit/permanent/site it came from, when it is still on the table */
  src?: Source;
  /** reactions: the unit the event happened to ("it" in the card text) */
  subject?: string;
  /** the rest of a multi-projectile shot, waiting for its shooter to pick what the next projectile hits (rulebook p30, Firebolts) */
  shots?: { left: number; dir: [number, number]; self?: string; idx: number };
}

export interface LogEntry { turn: number; p: PlayerId | null; text: string; manual?: boolean }

/** Which spells a cost change or casting permission is about. */
export interface SpellFilter { minion?: boolean; type?: CardType[]; rarity?: string[]; sub?: string[]; evil?: boolean; elem?: Element; knightly?: boolean; maxPower?: number }
/** A change to what a player's spells cost for a while. */
export interface CostMod extends SpellFilter {
  /** mana off (negative: more) */ n?: number; /** costs (0) */ zero?: boolean; /** costs life instead of mana */ life?: boolean; noThreshold?: boolean;
  /** only on this turn */ turn?: number; /** only on that player's own turns after turn `after`; gone when the first of them ends */ theirTurn?: boolean; after?: number;
  /** only spells this unit casts */ by?: string; /** only spells with an element / with this element */ anyEl?: boolean; /** only spells cast to this square */ at?: number;
  /** used up by the first spell it applies to */ once?: boolean; from: string }
/** Something that happened this turn or last, for cards that ask ("if an ally died last turn", "the first Knight you cast each turn"). */
export interface Hist { t: number; k: 'cast' | 'death' | 'draw' | 'summon' | 'site' | 'attack'; p: PlayerId; /** card id (draw: the deck) */ card?: string; /** the unit that cast / died / was summoned / attacked */ unit?: string; c?: number; killer?: string; killerOwner?: PlayerId }
/** A card a player may cast this turn from somewhere other than their hand, or on special terms (Silver Bullet, Skeleton Mage, Sea Raider, Merlin). */
export interface Offer { inst: string; p: PlayerId; turn: number; /** only one card of the group may be cast (Dhol Chants) */ group?: string; /** it stays castable on later turns (a spell drawn by an Omphalos or by Runeling) */ keep?: boolean; /** the artifact that casts it: the spell happens where it is */ perm?: string; /** the unit that casts it */ by?: string; free?: boolean; noThreshold?: boolean; less?: number;
  /** banished after it resolves, or (a minion) when it dies */ banish?: boolean; /** the minion becomes Undead */ undead?: boolean; /** a minion must be summoned to this square */ here?: number; /** the minion arrives disabled until its controller's next turn */ disabled?: boolean; from: string }
export interface GameState {
  /** static, shared between clones */
  cards: Record<string, CardDef>;
  inst: Record<string, string>; // instance id -> card id
  seed: number;
  rng: number;
  turn: number;
  active: PlayerId;
  first: PlayerId;
  phase: 'mulligan' | 'draw' | 'main' | 'over';
  winner: PlayerId | null;
  players: [PlayerState, PlayerState];
  sites: (Site | null)[]; // 20 cells, null = void
  units: Record<string, Unit>;
  perms: Permanent[];
  pending: Pending | null;
  /** triggered abilities that need a decision, first one first */
  queue?: Queued[];
  /** the unit attacking in the fight now resolving ("while attacking") */
  attacking?: string;
  /** activated abilities used once per game, by source key and line */
  usedGame?: Record<string, true>;
  /** burning squares left this turn by a trail of fire or a unit that burns where it leaves; shown on the board, cleared at the end of the turn */
  marks?: { c: number; kind: 'fire'; from: string }[];
  /** controllers of units that left the realm this turn, by unit id ("its controller" after it died) */
  gone?: Record<string, PlayerId>;
  /** where those units were ("summon a Skeleton token where it died") */
  goneAt?: Record<string, number>;
  /** sites flooded "this turn" (they stop being flooded when the turn ends) */
  floods?: { c: number; turn: number }[];
  /** cards that may be cast from outside the hand this turn */
  offers?: Offer[];
  /** Candlemas Monks: the turn goes to its end phase once nothing is waiting */
  endNow?: boolean;
  /** the end phase of this player's turn is waiting for its end-of-turn triggers to resolve */
  ending?: PlayerId;
  /** what happened this turn and the two before it */
  hist?: Hist[];
  /** squares joined for a turn: units (of player p, or anyone) move between them as if adjacent */
  links?: { turn: number; cells: number[]; p?: PlayerId }[];
  /** Roots of Yggdrasil sites in the realm after the last action (instance ids), to notice when one is destroyed */
  rootsIn?: string[];
  /** Great Old One: every square, voids included, is water for good */
  floodAll?: boolean;
  /** units not "at rest" while the current action resolves: the mover and its defenders (Codex "At Rest") */
  busy?: string[];
  /** effects abilities left behind for a while (Codex "Ongoing Effect"): applied like static text from `loc`, ending at the start of `next`'s turn */
  /** Courtesan Thaïs: players whose next turn the other player controls, and the player being controlled right now */ possess?: PlayerId[]; possessed?: PlayerId;
  /** Mismanaged Mortuary: the two players' cemeteries are swapped (an odd number of them in the realm) */ cemSwap?: boolean;
  /** Mirror Realm: a site card shown as a copy of another; its own card id, restored when it leaves the realm */ mirror?: Record<string, string>;
  /** Kairos the Archivist: the realm as it was at his Genesis, by his card */ archive?: Record<string, { units: Unit[]; perms: Permanent[]; sites: Record<number, Site> }>;
  /** cards held by a unit until it leaves the realm (Pith Imp), then returned to their owner's hand */ stolen?: { by: string; inst: string; from: PlayerId }[];
  ongoing?: { id: string; p: PlayerId; from: string; loc: Loc; fx: Omit<Effect, 'on'>[]; next: PlayerId; turn?: number }[];
  /** activated abilities used this turn: `${source}:${effect index}` -> turn */
  used?: Record<string, number>;
  nextId: number;
  log: LogEntry[];
}

export type ManualOp =
  | { op: 'life'; p: PlayerId; n: number }
  | { op: 'mana'; p: PlayerId; n: number }
  | { op: 'damage'; unit: string; n: number }
  | { op: 'destroy'; unit: string }
  | { op: 'destroyPerm'; perm: string }
  | { op: 'tap'; unit: string }
  | { op: 'draw'; p: PlayerId; deck: 'spellbook' | 'atlas' }
  | { op: 'discard'; p: PlayerId; inst: string }
  | { op: 'teleport'; unit: string; c: number }
  | { op: 'buff'; unit: string; atk: number; def: number; turn: boolean }
  | { op: 'grant'; unit: string; keyword: string; turn: boolean }
  | { op: 'untap'; unit: string }
  | { op: 'banish'; unit: string }
  | { op: 'bounce'; unit: string }
  | { op: 'note'; text: string }
  /** give an artifact to a unit at its location, or (unit omitted) put it down on the site */
  | { op: 'carry'; perm: string; unit?: string };

export type Action =
  | { t: 'mulligan'; cards: string[] }
  | { t: 'draw'; deck: 'spellbook' | 'atlas' }
  | { t: 'playSite'; inst: string; c: number; /** Rift Valley: pull the line apart this way to make the void */ dir?: [number, number] }
  | { t: 'drawSite' }
  /** `caster`: which of your spellcasters casts it (rulebook p17); default the Avatar, else the first that can */
  | { t: 'cast'; /** Avatar of Fire: a fire site from hand cast as this card (the Fireball) */ as?: string; inst: string; c?: number; target?: string; choices?: Choice[]; caster?: string; /** a wall: the square on the other side of the border */ to?: number }
  /** use an activated ability (Tap → … or similar) of a unit, site or permanent you control */
  | { t: 'ability'; src: Source; fx: number; choices?: Choice[]; /** a lent ability: the unit using it */ by?: string }
  /** resolve (or skip) the first triggered ability in the queue; `id` picks another of the same player's
   *  waiting abilities from the front of the queue (rulebook p31: a player orders their own simultaneous events) */
  | { t: 'trigger'; id?: string; choices?: Choice[]; skip?: boolean }
  | { t: 'move'; unit: string; path: Loc[]; attack?: { unit?: string; site?: boolean; /** Karkemish Chimera: up to two more units at the target's location attacked at once */ also?: string[]; /** City of Souls: the unit that takes the damage instead of the site */ redirect?: string } }
  /** Ranged: shoot in a direction; `hit` picks the unit when several are where the projectile lands (rulebook p34) */
  | { t: 'shoot'; unit: string; dx: number; dy: number; hit?: string; /** a follow-up shot: from this location of the move it just made */ from?: number }
  /** a follow-up step ("may take a step" right after something) */
  | { t: 'step'; unit: string; to: Loc }
  /** an adjacent Spellcaster taps to release a unit disabled "until an adjacent Spellcaster taps to release it" */
  | { t: 'release'; unit: string; by: string }
  /** Pick Up / Drop, two of the basic abilities (rulebook p21, p25): once a turn each; Drop only before the unit has interacted with the realm that turn */
  | { t: 'pickup'; unit: string; perms: string[]; units?: string[] }
  | { t: 'drop'; unit: string; perms: string[]; units?: string[] }
  /** `evade`: instead of defending, the attacked unit gets away and the attack does not happen (Wills-o'-the-Wisp teleports,
   *  Witherwing Hero returns a weaker ally to hand, Dodge Roll from hand steps it to an adjacent location).
   *  `boost`: a reaction spell from hand cast on a defender as it defends (Valor). */
  | { t: 'respond'; units: string[]; removeOriginal?: boolean; evade?: { how: 'teleport' | 'step' | 'bounce'; to?: number; inst?: string }; boost?: { inst: string; unit: string } }
  /** split the attacker's strike among the enemies in a fight: damage per enemy unit id, adding up to its strike */
  | { t: 'allocate'; split: Record<string, number> }
  | { t: 'endTurn' }
  | ({ t: 'manual' } & ManualOp);

export type Check = { ok: true } | { ok: false; reason: string; keyword?: string };

export interface DeckList { name: string; avatar: string; spellbook: string[]; atlas: string[]; /** Codex "Collection": extra cards outside the decks (card ids) */ collection?: string[];
  /** cards being considered for the deck: kept with it while building, never used in play or in the deck checks */ maybe?: string[];
  /** what a pasted deck page said about the deck (author, format, when it was updated), with the day it was imported */ meta?: DeckMeta;
  /** card id -> picture (art variant) chosen for it in this deck; only the variant's name, never the image */ art?: Record<string, string>;
  /** for a precon and copies of it: the card API set code whose printings the deck shows unless art says otherwise */ printSet?: string }
export interface DeckMeta { author?: string; format?: string; updated?: string; views?: string; likes?: string; importedAt?: string }

/** A condition on an ability ("while …", "if …", "unless …", "during …"), measured from the card that has it. */
export interface Cond {
  k: 'occupied' | 'nextToVoid' | 'lessLife' | 'fewerSites' | 'moreLife' | 'backRow' | 'warded' | 'deathsDoor' | 'control' | 'lostLife' | 'dead' | 'atop' | 'yourTurn' | 'enemyTurn' | 'inVoid' | 'adjacentAlly' | 'noEnemiesHere' | 'adjacentWard' | 'noEnemiesNearby' | 'stealthed' | 'attacking' | 'inCemetery' | 'died' | 'bearerPower' | 'bearerKilled' | 'allElements' | 'bearerRarity' | 'attackedThisTurn' | 'castThisTurn' | 'carrying' | 'royaltyNearby' | 'furthestForward' | 'enemyAvatarNearby' | 'nearbyAngelOrWard' | 'deadMinions' | 'refOnEnemySite' | 'onElSite';
  /** both must hold */
  and?: Cond;
  /** castThisTurn: a spell without this element */
  notEl?: Element;
  /** bearerPower: less / more than n */
  cmp?: 'lt' | 'gt'; n?: number;
  sub?: string; name?: string; other?: boolean; not?: boolean;
  /** died: whose minion, and when */
  side?: 'ally' | 'enemy'; span?: 'thisTurn' | 'lastTurn' | 'oppLastTurn';
  /** inCemetery: any of these subtypes or card types ("Bears or sites") */
  subs?: string[]; types?: string[];
  /** inCemetery: a card with this word in its name ("Bears": Polar Bears). No primary source defines it; it follows the way the Codex defines Royalty by a word in the name. */
  names?: string[];
}

/** Which cards a "search / look at / return / summon from …" effect may pick. */
export interface CardFilter {
  type?: CardType[]; minion?: boolean; sub?: string[]; name?: string; same?: boolean; maxCost?: number;
  rarity?: string[]; kw?: string; diedThisTurn?: boolean; notType?: CardType[];
  /** any one of these fits ("a Mortal or artifact") */ anyOf?: CardFilter[];
  /** the name holds this word ("an Ordinary rat": Rat King) */ nameHas?: string;
  /** a spell no rarer than a minion of this subtype that you control (Demonic Contract) */ rarityUpToSub?: string;
}
export type Zone = 'spellbook' | 'atlas' | 'hand' | 'cemetery' | 'anyCemetery' | 'collection' | 'oppHand' | 'oppSpellbook' | 'oppCollection';
/** One "choose cards from a zone" step: search, look at, reveal, return, summon or cast from a zone. */
export interface ZonePick {
  zones: Zone[];
  /** only the top (or bottom) N cards of the deck */
  top?: number; fromBottom?: boolean;
  /** how many may be chosen ('all' = every match is taken) */
  take: number | 'all';
  filter?: CardFilter;
  /** where chosen cards go */
  to: 'hand' | 'summon' | 'cast' | 'bottom' | 'top' | 'banish' | 'discard' | 'none' | 'offer';
  /** to 'offer': the chosen card may be cast this turn, on these terms (by: the bearer or the card itself casts it) */
  offer?: { by?: 'bearer' | 'self'; free?: boolean; noThreshold?: boolean; banish?: boolean; undead?: boolean; here?: boolean; disabled?: boolean };
  /** what happens to the other cards looked at */
  rest?: 'bottom' | 'top' | 'shuffle' | 'stay' | 'banish' | 'discard';
  /** shuffle the deck afterwards */
  shuffle?: boolean;
  /** summon/cast: where (the ability's location, or a square the player chooses) */
  where?: 'here' | 'choose' | 'avatar' | 'adjacentEach';
  /** summon/cast: submerged ("Cast a Shoggoth submerged here") */
  under?: boolean;
  /** the chosen card is shown to everyone */
  reveal?: boolean;
}

export const COLS = 5;
export const ROWS = 4;
export const CELLS = COLS * ROWS;
