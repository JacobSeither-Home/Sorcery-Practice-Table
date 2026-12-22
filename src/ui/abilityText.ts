// Plain-language labels for abilities, shared by the card library editor and the cast pop-up.
import type { Effect, Op, Trigger, Who } from '../engine';
import { GRIDS } from '../data/grids';

export const TRIGGER_LABEL: Record<Trigger, string> = {
  cast: 'When cast', genesis: 'When it enters (Genesis)', deathrite: 'When it dies (Deathrite)', tap: 'Tap → (use any time on your turn)',
  activated: 'Ability (use on your turn)', startTurn: 'At the start of your turn', endTurn: 'At the end of your turn', static: 'Always (while in the realm)',
  dies: 'Whenever a unit dies', damaged: 'Whenever this takes damage', attacks: 'Whenever this attacks', enters: 'Whenever a unit enters here',
  kills: 'Whenever this kills', casts: 'Whenever a spell is cast', asked: 'When the other player is asked', expires: 'When it runs out', summons: 'Whenever a minion is summoned', stops: 'Whenever it (or its bearer) stops moving', unburrows: 'Whenever this unburrows', submerges: 'Whenever this submerges', trap: 'Trap (pay to spring it, face down only)',
};
export const TRIGGER_SHORT: Record<Trigger, string> = {
  cast: 'Cast', genesis: 'Genesis', deathrite: 'Deathrite', tap: 'Tap', activated: 'Ability', startTurn: 'Start of turn', endTurn: 'End of turn', static: 'Always',
  dies: 'When a unit dies', damaged: 'When damaged', attacks: 'When it attacks', enters: 'When a unit enters',
  kills: 'When it kills', casts: 'When a spell is cast', asked: 'When asked', expires: 'When it runs out', summons: 'When a minion is summoned', stops: 'When it stops', unburrows: 'When it unburrows', submerges: 'When it submerges', trap: 'Trap',
};
export const OP_LABEL: Record<Op, string> = {
  becomeCopy: 'Become a copy of the banished minion', grasp: 'Burrowed allies drag down what stands above', retrap: 'Spring an adjacent Trap again, for less', shapeshift: 'Take a new form from your next spells', chant: 'Chant: tap allies to reveal spells, cast one free', monsterMorph: 'Transform it into a Monster', pith: 'Steal a spell from the enemy hand', regurg: 'Eat a corpse, or spit it out', snow: 'Snow rolls, carrying units along', ballLightning: 'A bolt that bounces between targets', twister: 'Hurl a minion to a random site', terraform: 'Remake the sites of a column', rockPull: 'Draw every artifact one step closer', bury: 'Buried beneath a site', hide: 'Hide an artifact underground', sinkArtifact: 'Sink an artifact beneath the waters', undertake: 'Bury or raise what is here', quake: 'The earth shifts and swallows', pullApart: 'Tear the realm apart', archimago: 'Banish three magics to cast a copy of one', deathspeak: 'Speak to the dead: their Genesis echoes', evict: 'A flood sweeps enemies away', mirror: 'Mirror a nearby site', bust: 'Wear the likeness of the dead', gargoyle: 'Take wing, or turn to stone', rasputin: 'Rise again in an Evil ally', crave: 'Hunger for the nearest minion', corpseBlast: 'Hurl the dead', archive: 'Record the realm', unarchive: 'Restore the record', maw: 'Loose the boulder', ark: 'Two by two, one of each', contract: 'Sign in blood, or in kind', animate: 'Haunt an artifact', fireHand: 'Sites kindle into Fireballs', dragonlord: 'Channel the dragon', mask: 'Put on a mask', animateAura: 'Wake an aura', usurp: 'Take the Avatar\'s place', mephSummon: 'Call an Evil servant', popUp: 'Come up under the intruder', siteSwap: 'Sites change places', quest: 'Name the site of his quest', hunt: 'Rush to it and fight', whirl: 'Spin a two-by-two area', howl: 'Deal spells into the outer voids', dungeon: 'Drag the next Avatar fight here', assault: 'Share out its power as damage', stampede: 'Charge in a straight line', heir: 'Take up a fallen knight', cocoon: 'Drag in and wrap in a cocoon', trade: 'Trade an artifact with the collection', constrict: 'Constrict a minion', mimic: 'Turn an artifact into it', assort: 'Gather Beasts', offering: 'Give the offering', dream: 'Fall asleep', wake: 'Wake from the dream', avenge: 'Avenge an ally: go after its killer', swapLife: 'Exchange life totals', moveWard: 'Move a Ward', stepStrike: 'Step, then strike along the way', herd: 'Lead enemies a step astray', burnBook: 'Banish a Document or a dead magic', camlann: 'Each player keeps one minion; the rest die', suffer: 'Sacrifice, and the opponent sacrifices the same', stepEach: 'Each ally takes steps', roadSite: 'Play a site beside it', ask: 'The other player answers', swapEnds: 'Exchange their top and bottom spells', flank: "Teleport allies a knight's move", grapple: 'Dragged to what it hit', toll: 'Pay a card or be struck', siteRite: 'An ally acts on its site', siteInto: 'The site becomes another', siteRise: 'The site rises as a minion', dispel: 'Dispel this aura', rollForward: 'Roll forward, striking', grid: 'Damage grid', swapSites: 'Swap with an adjacent site', groundSlam: 'Ground slam', thinIce: 'Thin ice', destroyPerms: 'Destroy auras and artifacts at a location', swap: 'Swap two units', gather: 'Call minions into the water', transform: 'Transform', discountHere: 'Cheaper Evil here', glory: 'Fight each enemy near it', becomeIfPicked: 'Become one of them', wardBoost: 'Break Wards for more damage', slide: 'Slide units', dealOut: 'Deal out spells to your back row', swallow: 'Swallow a minion', surface: 'Surface', pull: 'Pull a unit in', regenesis: 'Reactivate Genesis abilities', fight: 'Fight the unit brought here', roll: 'Roll this artifact', ongoing: 'Leave an effect until your next turn', chain: 'Chain to more targets', moveSite: 'Move this site to a nearby void', moveAura: 'Move this aura one step', damage: 'Deal damage', heal: 'Gain / heal life', loseLife: 'Lose life', draw: 'Draw cards', mana: 'Gain mana', destroy: 'Destroy', banish: 'Banish',
  bounce: "Return to owner's hand", tap: 'Tap', untap: 'Untap', buff: 'Change power', grant: 'Give a keyword', discard: 'Discard at random', manual: 'Resolve by hand',
  provide: 'Provide mana / threshold', summon: 'Summon a token', shoot: 'Shoot a projectile', strike: 'Strike', mill: 'Discard from the top of a deck',
  costMod: 'Change what spells cost', swapTwo: 'Swap two nearby empty sites', steal: "Steal an artifact out of a unit's hands", hurl: 'Throw a carried artifact at an adjacent unit', treasure: 'When picked up: draw, then it teleports away', ransom: 'Pay life, or the other player draws a spell', accuse: 'The opponent reveals their hand and banishes a card', knight: 'Summon a Knight where an Ordinary Mortal stands', blasphemy: 'Each minion hurts its site, breaks an artifact and taps', band: 'Draw a card for each band member', banName: "The named spell can't be cast", feast: 'Banish every card with the named name', scorch: 'Destroy chosen sites of yours and everything there', replicate: 'Conjure a copy of a carried artifact', legacy: 'Shuffle Unique cards from your cemetery into your decks', pact: 'Sacrifice the caster or lose half your life', slideUnit: 'Slide a unit as far as it goes', backstab: 'Step in and strike a tapped minion', shatter: 'Break what it carries, then strike it', joust: 'Swap places and fight', tempt: 'An ally tempts an enemy a step closer', urge: 'An ally flies to a weaker minion and strikes it', harvest: 'Summon the named minions from your collection', link: 'Join squares for this turn', sphinx: 'Banish two identical spells to draw a spell', settle: 'Play your top site next door and move there', tie: 'Banished if this leaves the realm', nameSpell: "Name a spell that can't be cast", reap: 'Banish the killed minion and all copies', dragIn: 'Drag in an adjacent unit', xera: 'Banish two dead minions to return a third', angler: 'Lure adjacent enemy minions one step closer', horror: 'Summon each other dead Voidwalk minion nearby', ward2: "They can't die while nearby", linger: 'It leaves a Skeleton when it dies', shuffleSelf: "Shuffle this into its owner's spellbook", companion: 'Choose a Beast companion', throwAlly: 'Throw a weaker ally to a nearby location', surfaceAt: 'Unburrow where the enemy entered', harpoon: 'Harpoon a minion and pull it here', resummon: 'Return beneath your starting square', voidSite: 'Banish an adjacent site', locusts: 'Summon a tapped copy nearby', freezeHere: 'Freeze this site and the other minions here', floodAll: 'Flood the whole realm for good', cage: 'Lock weak minions in the cage', goblet: 'Fill or empty the goblet', levelUp: 'Level counters', sentinel: 'Damage where it faces, then turn', ram: 'Destroy an adjacent Wall or Monument', privateDraw: 'Draws a spell only it can cast', siteToll: "The site's controller pays or gains", pathfind: 'Play your top site next to you and move there', fly: 'Fly a unit to a nearby site', goThere: 'Move there', doom: 'It dies at the end of the turn', wardSite: 'Ward a site', infiltrate: 'Control a minion while it has Stealth', powerwish: 'Each Avatar sacrifices its minions for power', shieldWall: 'Allies shield each other', windblast: 'Push everything one step', bouncePerms: "Return artifacts to their owners' hands", snatch: 'The caster picks up an artifact', rubbleMany: 'Fill voids with Rubble', searing: 'A player draws two spells and takes damage', freeSite: 'You may play a site of a kind', halveLife: 'Halve maximum life', triggerDeathrite: "Trigger a minion's Deathrite", duel: 'An ally fights an adjacent enemy', armageddon: 'Destroy everything (of a kind)', conjureToken: 'Conjure an artifact token here', raiseAll: 'Surface the minions at a site', attune: 'Choose an element this site provides', banishCemeteries: 'Banish all cemeteries', hushCourts: 'Other Courts are disabled until your next turn', feignDeath: "On Death's Door until your next turn", siteToHand: 'Return this site to hand, leaving Rubble', push: 'Push a unit one step', swoop: 'Teleport to a tapped minion and burrow it', lilith: "Reveal the opponent's top spell; summon it if a minion", brawl: 'Two units fight each other', stealWard: 'Steal a nearby Ward', rollFor: 'Roll a d20', mutate: 'A random mutation this turn', wrapStep: 'Step between the top and bottom edges', pounce: 'It steps closer, then strikes if adjacent', stepSelf: 'It takes a step', endNow: 'Proceed to the end phase', capLife: 'Set maximum life to current life', eachPlayer: 'Each player draws or discards', throwSelf: 'Throw this artifact', drawBurn: 'Reveal and draw your top spell; the bearer takes damage equal to its cost', peekCast: 'Look at your next spell; it may be cast', millOffer: 'Discard top spells; they may be cast this turn', dropAll: 'Units drop the artifacts they carry', crit: 'The next strike by an ally this turn deals double damage', ironBite: 'Carried artifacts here damage their bearers', attachSelf: 'Attach this to a nearby minion', playTop: 'Play your top site here', playSiteHand: 'Play a site from your hand', starfall: 'Summon a minion from hand atop an affected site', drown: 'Destroy and flood the affected sites', cull: 'The weakest or strongest minion here dies', sunset: 'Surface minions burn, then the aura moves west', creep: 'The aura moves to an adjacent location', castAnySite: 'Cast minions to any site', control: 'Gain control', castRule: 'Casting rule', lasts: 'Lasts N turns', pick: 'Choose cards from a zone', unward: 'Break Wards', raise: 'Summon a dead minion', takeSite: 'Take control of this site', allyStrikes: 'An ally strikes each enemy where it is', morph: 'Transform into a token', revive: "Back from Death's Door", shuffleIn: "Shuffle into its owner's spellbook", burnOut: 'Destroy the affected sites and everything there', drainSites: 'Lose life for each nearby site', purgeDead: 'Banish all dead minions', unstealth: 'Lose Stealth', shiftRealm: 'Shift the realm', displace: 'Teleport one diagonal step', silence: 'Silence sites', rise: 'Summon this from your cemetery', destroySite: 'Destroy a site', choose: 'Choose a location', rubble: 'Fill a void with Rubble', replaceRubble: 'Replace Rubble with your top site', flood: 'Flood a site', noUntap: 'Skip the next untap', scry: 'Look at the top card', sink: 'Submerge / burrow', teleport: 'Teleport', prevent: 'Prevent damage',
};
export const WHO_LABEL: Record<Who, string> = {
  hit: 'the unit it hit', object: 'a chosen minion, artifact or aura', atObject: 'each unit where it was', target: 'a chosen unit', enemyAvatar: 'the enemy Avatar', ownAvatar: 'your Avatar', enemiesHere: 'each enemy here', controller: 'you', nearbyAvatars: 'each nearby Avatar',
  opponent: 'your opponent', self: 'this unit', alliesHere: 'each ally here', unitsHere: 'each unit here', minionsHere: 'each minion here', enemiesNearby: 'each enemy nearby',
  alliesNearby: 'each ally nearby', unitsNearby: 'each unit nearby', allMinions: 'every minion', enemyMinions: 'every enemy minion', allyMinions: 'every allied minion',
  nearbyAnyRegion: 'nearby minions, above or below', restAdjacent: 'other minions at rest next to it', minionsAbove: 'minions directly above it', allAvatars: 'both Avatars', bearer: 'the bearer', allyUnits: 'every ally (your Avatar too)', enemyUnits: 'every enemy (their Avatar too)', alliesInBody: 'each ally in its body of water or span of land', restHereFront: 'other minions at rest here or one step in front of it', summoned: 'the units it just brought in', nearHit: 'each unit at or next to where it hit', subjectController: 'its controller', atTarget: 'each unit at a chosen location', siteHere: 'this site', affected: 'each unit in its 2×2 area', affectedSites: 'the sites in its 2×2 area', siteController: "the controller of this card's site",
};
/** Which "applies to" choices make sense for an op. */
export function whoFor(op: Op): Who[] {
  if (op === 'draw' || op === 'mana' || op === 'manual') return ['controller'];
  if (op === 'discard') return ['opponent', 'controller'];
  if (op === 'provide' || op === 'summon' || op === 'shoot') return ['controller'];
  if (op === 'heal' || op === 'loseLife') return ['controller', 'opponent', 'nearbyAvatars', 'allAvatars', 'target'];
  return ['target', 'atTarget', 'self', 'bearer', 'enemyAvatar', 'ownAvatar', 'enemiesHere', 'alliesHere', 'unitsHere', 'enemiesNearby', 'alliesNearby', 'unitsNearby', 'enemyMinions', 'allyMinions', 'allMinions'];
}
const RANGE: Record<string, string> = { here: ' here', adjacent: ' adjacent', nearby: ' nearby', two: ' up to two steps away', three: ' up to three steps away', any: '' };
const ONLY: Record<string, string> = { minion: 'minion', enemy: 'enemy', ally: 'ally', enemyMinion: 'enemy minion', allyMinion: 'allied minion', avatar: 'Avatar' };

/** One line describing what an effect does, for the pop-up. */
export function describe(e: Effect): string {
  const n = e.amount === 'airCastThisTurn' ? 'the (A) on spells you cast this turn' : e.amount === 'banishedElement' ? `the (${(e.banishDead ?? 'f')[0].toUpperCase()}) on the minions banished` : e.x ? 'X' : String(e.n ?? 1);
  const group = e.only === 'minion' ? WHO_LABEL[e.who].replace(/\b(enemy|ally|unit)\b/, (w) => (w === 'unit' ? 'minion' : `${w === 'ally' ? 'allied' : w} minion`)) : WHO_LABEL[e.who];
  const filt = [e.random && !e.refCell ? 'one at random' : '', e.surface ? 'on the surface' : '', e.wounded ? 'wounded' : '', ...(e.sub ?? []), e.kw ?? '', e.maxPower !== undefined ? `power ${e.maxPower} or less` : '', e.minPower !== undefined ? `power ${e.minPower} or more` : ''].filter(Boolean).join(', ');
  const who0 = e.ref ? 'that unit' : e.refCell ? `${e.random ? 'a random other unit' : e.only === 'minion' ? 'minions' : 'units'} there${e.notKw ? ` without ${e.notKw}` : ''}` : e.who === 'target' ? `target ${ONLY[e.only ?? ''] ?? 'unit'}${RANGE[e.range ?? 'any']}` : (e.other ? group.replace(/^each /, 'each other ') : group);
  const who = filt ? `${who0} (${filt} only)` : who0;
  switch (e.op) {
    case 'damage': return `Deal ${n} damage to ${who}`;
    case 'heal': return e.who === 'controller' ? `Gain ${n} life` : `${who[0].toUpperCase() + who.slice(1)} heals ${n}`;
    case 'loseLife': return `${e.who === 'controller' ? 'You lose' : e.who === 'opponent' ? 'Your opponent loses' : 'Each Avatar loses'} ${n} life`;
    case 'draw': if (e.fromBottom) return `Draw the bottom card of your ${e.deck === 'atlas' ? 'atlas' : 'spellbook'}`;
      return `Draw ${n} from ${e.deck === 'atlas' ? 'your atlas' : e.deck === 'spellbook' ? 'your spellbook' : 'a deck you choose'}`;
    case 'mana': return `Gain ${n} mana this turn${e.cond === 'onlyCopy' ? ' (only copy)' : ''}`;
    case 'destroy': return `Destroy ${who}`;
    case 'banish': return `Banish ${who}`;
    case 'bounce': return `Return ${who} to its owner's hand`;
    case 'tap': return `Tap ${who}`;
    case 'untap': return `Untap ${who}`;
    case 'buff': if (e.per) return `${who[0].toUpperCase() + who.slice(1)}: +${e.atk ?? 0} power for each ${({ sameNearby: 'other copy nearby', adjacentSites: 'adjacent site', nearbySites: `nearby ${e.per.el ? e.per.el + ' ' : ''}site`, wards: 'Ward in the realm', deadSub: `dead ${e.per.sub ?? 'minion'} of yours`, sameInCemetery: 'copy in your cemetery', voidsInRow: 'void in its row', bodySites: `site in its ${e.per.body === 'land' ? 'span of land' : 'body of water'}` } as Record<string, string>)[e.per.kind]}`;
      return `${who[0].toUpperCase() + who.slice(1)}: ${(e.atk ?? 0) >= 0 ? '+' : ''}${e.atk ?? 0} power${e.until === 'turn' ? ' this turn' : ''}`;
    case 'grant': if (e.keyword === 'Movement') return `${who[0].toUpperCase() + who.slice(1)} gets Movement +${e.n ?? 1}${e.until === 'turn' ? ' this turn' : ''}`;
      if (e.until === 'hurt') return `${who[0].toUpperCase() + who.slice(1)} falls asleep: disabled until it takes damage`;
      if (e.keyword && /^(Doesn|Summon to|Play to|Prevent first|Heals from|Loses Stealth|Can)/.test(e.keyword)) return `${who[0].toUpperCase() + who.slice(1)}: ${e.keyword.toLowerCase()}`;
      if (e.who === 'siteHere') return `This site ${e.keyword === 'Ward' ? 'gains a Ward' : 'is flooded (a water site)'}`;
      if (e.noEnter) return `Units ${e.noEnter.minPower !== undefined ? `with ${e.noEnter.minPower} or more power ` : ''}${e.noEnter.side === 'ally' ? "(its controller's) " : e.noEnter.side === 'enemy' ? '(enemies) ' : ''}can't enter this site${e.noEnter.ground ? ' on the ground' : ''}`;
      if (e.who === 'affectedSites') return `The sites in its 2×2 area are flooded (water sites)`;
      return `${who[0].toUpperCase() + who.slice(1)} gains ${e.keyword}${e.until === 'turn' ? ' this turn' : ''}`;
    case 'discard': if (!e.random && e.who === 'controller') return `Discard a ${e.deck === 'atlas' ? 'site' : e.deck === 'spellbook' ? 'spell' : 'card'} of your choice`;
      return `${e.who === 'controller' ? 'You discard' : 'Your opponent discards'} ${n} at random`;
    case 'provide': { const el = Object.entries(e.el ?? {}).map(([k, v]) => `${v} ${k}`).join(', '); return `Provides ${[el && `${el} threshold`, e.n ? `${e.n} mana` : ''].filter(Boolean).join(' and ')}${e.on === 'static' ? ' while in the realm' : ' this turn'}`; }
    case 'summon': return `Summon ${n === '1' ? 'a' : n} ${e.token} token${n === '1' ? '' : 's'} ${({ adjacentSites: 'to each other adjacent site', adjacentLocations: 'to each adjacent location', bordersEnemy: 'to each site you control that borders an enemy site', nearAvatar: 'to each site near your Avatar', allyMinion: "to an allied minion's location", allySite: 'to a site you choose' } as Record<string, string>)[e.places ?? ''] ?? (e.who === 'atTarget' ? 'at a location you choose' : 'here')}`;
    case 'shoot': return e.pierce ? `Shoot a piercing projectile: ${n} damage to each unit it passes` : `Shoot ${e.shots && e.shots !== 1 ? (e.shots === -1 ? 'X projectiles' : `${e.shots} projectiles`) : 'a projectile'} for ${n} damage${e.shots && e.shots !== 1 ? ' each, in one direction' : ''}${e.splash ? ` (and ${e.splash} to each other unit where it hits)` : ''}`;
    case 'strike': return `Strike ${who}`;
    case 'prevent': return `${who[0].toUpperCase() + who.slice(1)} take${e.who === 'self' ? 's' : ''} ${e.less === undefined ? 'no' : `${e.less} less`} damage${e.fromMinPower !== undefined ? ` from units with ${e.fromMinPower} or more power` : ''}${e.fromElement ? ` from ${e.fromElement} spells` : e.fromMagic ? ' from magic' : ''}${e.fromSub ? ` from ${e.fromSub.join(', ')}` : ''}${e.fromSite ? ` from ${e.fromSite.join(', ')} sites` : ''}`;
    case 'control': return `Gain control of ${who}${e.until === 'turn' ? ' this turn' : ''}`;
    case 'castRule': return e.less2 ? `Costs ${e.less2} less to cast${e.when ? ' when its condition holds' : ''}` : e.fromCemetery ? `May be cast from your cemetery${e.banishAfter ? ' (then it is banished)' : ''}` : e.byAlly ? `May be cast by ${e.bySub?.length ? `an allied ${e.bySub.join(' or ')}` : 'any ally'}` : 'Casting rule';
    case 'lasts': return `Lasts ${e.n} of your turns, then it is dispelled`;
    case 'pick': { const pk = e.pick!; const f = pk.filter ?? {};
      const what = [f.rarity?.join('/'), f.kw ? `with ${f.kw}` : '', f.sub?.join('/'), f.name ?? (f.same ? 'another copy of this card' : f.minion ? 'minion' : f.type ? f.type.join('/').toLowerCase() : 'card'), f.maxCost !== undefined ? `costing ${f.maxCost} or less` : '', f.diedThisTurn ? 'that died this turn' : ''].filter(Boolean).join(' ');
      const from = pk.top ? `the ${pk.fromBottom ? 'bottom' : 'top'} ${pk.top} of your ${pk.zones[0]}` : pk.zones.map((z) => ({ oppHand: "the opponent's hand", anyCemetery: 'any cemetery' } as Record<string, string>)[z] ?? `your ${z}`).join(' or ');
      const n = pk.take === 'all' ? 'every' : pk.take === 0 ? '' : pk.take === 1 ? 'a' : `up to ${pk.take}`;
      const to = { hand: 'put into your hand', summon: 'summon', cast: 'cast (paying its cost)', bottom: 'put on the bottom', top: 'put on top', banish: 'banish', discard: 'discard', none: 'look', offer: 'may cast this turn' }[pk.to];
      return pk.take === 0 ? `Look at ${from}` : `From ${from}: ${to} ${n} ${what}${pk.where === 'choose' ? ' at a location you choose' : pk.where === 'avatar' ? " at your Avatar's location" : pk.to === 'summon' || pk.to === 'cast' ? ' here' : ''}${pk.rest && pk.rest !== 'stay' ? `; the rest go ${pk.rest === 'shuffle' ? 'back (shuffled)' : `to the ${pk.rest}`}` : ''}${pk.shuffle ? '; then shuffle' : ''}`; }
    case 'unward': return `Break the Wards of ${who}`;
    case 'rise': return `Sacrifice a ${e.named ?? ''} token you control: summon this from your cemetery where it was`;
    case 'silence': return e.who === 'atTarget' ? `Silence a site you choose${RANGE[e.range ?? 'any']} while this is in the realm${e.noThreshold ? ' (it provides no threshold meanwhile)' : ''}` : 'Silence the nearby sites until your next turn';
    case 'displace': return `Teleport a chosen ${(e.kinds ?? ['minion']).join(', ')} one diagonal step`;
    case 'shiftRealm': return 'Shift every site one step north or south (you choose); the top and bottom edges are joined, and everything at a site goes with it';
    case 'drainSites': return `${e.who === 'opponent' ? 'Your opponent loses' : 'Each player loses'} ${e.n ?? 1} life for each ${e.drainBy === 'evil' ? 'Evil minion they control or have in their cemetery' : 'nearby site they control'}`;
    case 'purgeDead': return `Banish all dead minions; you heal ${e.n ?? 1} for each`;
    case 'unstealth': return `${who} lose Stealth`;
    case 'allyStrikes': return 'An ally you choose strikes each enemy at its location';
    case 'morph': return `Transform ${who} into a ${e.token} token`;
    case 'revive': return `Return from Death's Door to ${e.n ?? 1} life`;
    case 'shuffleIn': return `Shuffle ${who} into its owner's spellbook`;
    case 'burnOut': return 'Destroy the affected sites, the minions and artifacts there, and this aura';
    case 'takeSite': return 'Gain control of the site this is at, permanently';
    case 'raise': return 'Summon a random dead minion (from any cemetery) at a location you choose';
    case 'choose': return `Choose a location${RANGE[e.range ?? 'any']}`;
    case 'rubble': return `${e.afterSite ? `After you play an ${e.afterSite} site: ` : ''}fill a void adjacent to you with Rubble`;
    case 'replaceRubble': return 'Replace an adjacent Rubble with the top site of your atlas';
    case 'flood': return 'Flood a site near water (until you flood another)';
    case 'noUntap': return 'Those minions do not untap the next time they would';
    case 'destroySite': return `Destroy a site you choose${RANGE[e.range ?? 'any']} (it leaves Rubble)`;
    case 'scry': return `Look at the top card of your ${e.deck === 'atlas' ? 'atlas' : 'spellbook'}; you may put it on the bottom`;
    case 'sink': return `${e.under === 'water' ? 'Submerge' : e.under === 'land' ? 'Burrow' : 'Submerge or burrow'} ${who}`;
    case 'dispel': return 'Dispel this aura';
    case 'moveAura': return 'Move this aura one step, to a neighbouring joint';
    case 'grid': return `Damage on the card's grid${GRIDS[e.gridOf ?? '']?.turn && GRIDS[e.gridOf ?? '']!.turn !== 'fixed' ? ', turned the way you choose' : ''}: ${(GRIDS[e.gridOf ?? '']?.cells ?? []).map((x) => x[2]).filter(Boolean).sort((a, b) => b - a).filter((x, i, a) => a.indexOf(x) === i).join('/')} damage`;
    case 'swapSites': return 'This site trades places with a chosen adjacent site, everything on both moving with them';
    case 'groundSlam': return `A chosen ally strikes its own site, then ${e.n ?? 2} damage to other units at nearby sites`;
    case 'thinIce': return `If minions atop this site total ${e.n ?? 5} or more power, they are submerged`;
    case 'destroyPerms': return 'Destroy every aura and artifact at the chosen location';
    case 'swap': return 'Two chosen units trade places';
    case 'gather': return 'Minions next to the chosen water site step into it, then all minions there are submerged';
    case 'transform': return 'The chosen ally becomes the copy of this card from your hand';
    case 'discountHere': return `This turn, the next Evil cast here costs ${e.n ?? 1} less and ignores threshold`;
    case 'glory': return 'An ally fights each enemy near it, one at a time, and does not die until it is done';
    case 'becomeIfPicked': return `If any chosen card is a ${e.sub?.[0] ?? '?'}, this becomes one and gains +${e.atk ?? 0} power permanently`;
    case 'wardBoost': return 'Break any number of your Wards: +1 damage each';
    case 'slide': return 'Slide every unit at land sites in this column one step left or right (you choose)';
    case 'dealOut': return 'Deal your top spells to the sites in your back row: minions are summoned there, the rest go to the bottom';
    case 'swallow': return 'It swallows another minion here: carried and disabled until it leaves the realm';
    case 'surface': return 'It comes up to the surface';
    case 'pull': return e.dest === 'body' ? 'Each minion in its body of water moves one step toward it' : 'A water site you choose pulls in an aboveground unit next to it';
    case 'regenesis': return `Your nearby ${e.sub?.join('/') ?? 'site'}s do their Genesis again`;
    case 'fight': return 'It fights the unit it dragged here (you may skip this)';
    case 'rollForward': return `It rolls ${e.steps ?? 1} step${(e.steps ?? 1) > 1 ? 's' : ''} forward on its own and strikes another unit at each location it enters (you pick which when there are several)`;
    case 'roll': return `Push it: it rolls as far as it can in the direction you choose, dealing ${e.n} damage to each other unit along its path`;
    case 'ongoing': return `Until your next turn: ${(e.fx ?? []).map((x) => describe({ ...x, on: 'static' } as Effect)).join('; ')}`;
    case 'chain': return `Any number of times, pay ${e.pay ?? 0} mana to hit one more new unit nearby the previous one the same way`;
    case 'moveSite': return 'This site flies to a nearby void, with everything atop and under it';
    case 'teleport': {
      const verb = e.move === 'step' ? 'takes a step' : e.move === 'drag' ? 'is dragged' : 'teleports';
      const subj = e.who === 'self' ? 'This' : who[0].toUpperCase() + who.slice(1);
      const where = ({ here: "to this card's location", caster: "to the caster's location", toward: 'one step closer to this card', away: 'one step away from this card', random: 'to a random site or void', to: '', adjacent: 'to an adjacent location you choose', site: 'to the surface of a site you choose', nearby: 'to a nearby location you choose' } as Record<string, string>)[e.dest ?? 'nearby'];
      if (e.dest === 'to') return `This flies to ${who}`;
      return `${subj} ${verb} ${where}`;
    }
    case 'teleport-old' as never: return `Teleport ${who} to ${e.dest === 'site' ? 'the surface of a site you choose' : 'a nearby location you choose'}`;
    case 'mill': return `Discard the top ${n} of your ${e.deck === 'atlas' ? 'atlas' : 'spellbook'}`;
    case 'manual': return e.text ?? 'Resolve by hand';
  }
  return e.text ?? e.op;
}
