# Rules coverage

Sources: the official rulebook PDF on Google Drive (SorceryRulebook.pdf, file last modified 2026-10-12; its own
cover and colophon say "October 2024"), read on 2026-11-14 through Google Drive. Page numbers cited in the code
(`pNN`) are that text's. The 2026-11-13 audit cited a different local copy whose page numbers differ; where the two
disagreed, the claim was checked against the text above and the Codex. Earlier work used a community rulebook
reader (2026-11-10). And the Codex at https://sorcerytcg.com/codex, read on
2026-11-12 from a development workspace (one page load; the app itself never fetches it). Card
wording was checked against all 1,100 cards from GET https://api.sorcerytcg.com/api/cards on
2026-11-12. In the app, every keyword and rule term links to its exact Codex entry
(`src/engine/keywords.ts`) next to a one-line reminder in our own words.

## Self-play passes (from 2026-12-17; tests: "Self-play findings" blocks in `tests/rulebook.test.ts`)

`tests/selfplay.mjs <cards.json> <ledger.json> [games] [seed] [minutes]` plays AI against AI with two-element decks weighted toward the cards a ledger has seen least, and checks after every action: engine errors, minions left on the board with lethal damage, a card in two zones, bad life or mana, unfinished games, and slow AI choices. The ledger and the card list stay outside the repository.

Shared changes from the first pass (2026-12-17):
- **Offered actions are legal actions.** `legalActions` passes every cast and move through `check()`. Before, the table and the AI could be offered spells blocked by spellcaster limits, minions whose cost rises with the square, Magic made unaffordable by a cost-changing card, and moves of units bound to their Avatar. One filter covers all of these.
- **Self-referential conditions.** While a unit's bonus is being worked out, a condition about the same unit ("Lethal while Stealthed") sees only the unit's own mods. This ended an endless loop through `bonus()`, and it applies to any "X while Y" text where Y depends on X's own statics.
- **Speed.** While `check`/`legalActions` read a frozen state, each unit's bonus, each site's silencing and each player's threshold are worked out once. `provided()` skips units that provide nothing before asking whether they are disabled.
- **Medium AI budget.** The one-step lookahead stops after 1.5 s and leaves the rest unscored. Self-play had found single choices taking up to 100 s on crowded boards.

Second pass (2026-12-18):
- **Lethal damage is state-based.** After each action, any minion whose damage equals or exceeds its power dies. Damage had been checked only where it was dealt, so a minion survived when its power dropped later (Vanguard Knights losing "+2 power if furthest forward").
- **Speed.** Defender and interceptor lookups run as a frozen read. `bonus()` checks that a site is an always-on card before asking whether it is silenced. Moves on busy boards had taken 0.5 to 2 s each.
- **Rule-cluster meter.** `node tests/clusters.mjs <cards.json> [ledger.json]` lists the reader clusters (the `rule` names on effects) that no test wording reaches. With a ledger, it sets each card's status: tested means automated, every cluster tested, and used in self-play; done means tested, used 3 or more times, and no anomalies. On 2026-12-18: 278 of 513 clusters were tested, with new tests for power-per, protection, takes-damage, give-keyword, strike-heals, no-enter, passive-flags, cant, minion-only bearer and lose-life.
- **Self-play checks added.** Spells that change nothing, casts without threshold, and the action that put a card in two zones. One game showed two cards (Full-tilt Goliaths, Gyre Hippogriffs) listed twice in one cemetery. It was not reproduced yet.

Third pass (2026-12-19):
- **Carrying units** (rulebook p28 "Carrying"). One mechanism reads every "May carry …" line (an ally, an allied minion, a weaker allied minion, any number of minions) and "May be carried by any Beast". A carried unit moves with its carrier, and gets Airborne, Burrowing, Submerge, or Voidwalk from it while carried. The unit's menu has Carry and Set down.
- **Forced movement near an anchor.** "Nearby allies can't be moved by enemy spells and abilities" stops an enemy's teleport or push of those units; their controller's own spells still move them. Whether the card protects itself is not stated in the rulebook; here it counts itself as one of its nearby allies, as the reader already does for "Nearby allies can't be submerged".
- **Becoming a copy.** A unit that becomes a copy of a picked minion uses that card (power, types, abilities) until its controller's next turn, then reverts.
- **"Enemies can't defend alone."** The defence choices offered to a player or the AI are none, or two or more defenders. Self-play had offered a lone defend-and-swap, which the rules then refused.
- Test wordings now reach the pay, bounce, onslaught, bearer-silenced, banish, are-keyword, and thorns clusters.

Fourth pass (2026-12-20):
- **Copies of the game are independent.** The AI tries moves on copies of the game. A few lists (offers to cast a card, the cards that died this turn, burning squares, links, some per-unit lists) were shared between a copy and the real game, so a private draw tried by the AI could show up in the real game. This was the cause of cards appearing in two places in earlier nights.
- **Carrying against a minion's will.** "Can pick up adjacent weaker enemy minions" (from the next square too), "They're disabled while carried", and "Can pick up a single minion, disabling them, but can't move while carrying them". Picking up from next door is read as: the minion is brought to the carrier's location. The rulebook's carrying section speaks of units at the same location; this reading of "adjacent" has no primary source.
- **Forced movement.** Every push, pull, drag, lure and gust checks "Can't be moved by force" and the Old Salt Anchorman aura, as teleports already did.
- **Copy on arrival.** "May be summoned as a basic copy of a nearby minion": the minion becomes the chosen minion's printed card for good.
- **Lists of legal moves.** A spell discounted for one caster only ("bearer's next Fire spell …") is now offered; a waiting trigger offers only choices the rules accept.
- **Speed.** The AI scores a position with the per-state memos on; quick checks skip scanning units for flood and barren text and the front-site silencing loop when no card in the game has them.

## Changed after reading the Codex (2026-11-12)

- **Ward** (Codex "Ward") is enforced for units and sites: a card with the keyword enters with a Ward; the first damage, destruction, or targeting by an opponent's spell or ability breaks the Ward instead (simultaneous damage in a fight is all prevented). Sacrifice and the hand tools' Destroy ignore it.
- **Healing** (Codex "Healing") stops at the Avatar's maximum life; healing a minion removes damage.
- **Flooded** sites count as water sites.
- **Projectiles** (Codex "Projectile") start at the shooter's location, ignore allies there, and stop at the first unit they reach, ally or enemy; stealthed minions are not hit.
- **Tokens** (Codex "Token") are banished instead of going to the cemetery or hand.
- **"Up to two steps away"** is counted in orthogonal steps.

## Changed 2026-11-14 (tests in `tests/rulebook.test.ts`)

- **API null defense**: a minion with `defense: null` takes its printed power (p7, p23); 38 minions entered with 0 before.
- **Four regions** (p13, p34 "Region"; Codex "Region"): surface, underground, underwater, void. Adjacent, nearby and targets stay in one region (p15, p35). Avatars never leave the surface (p5). Voidwalk steps from the void straight to a subsurface it can live in (Codex "Voidwalk"); Burrowing + Submerge step between underground and underwater next door (Codex "Submerge").
- **Movement step by step** (p21, p28): declared steps resolve in order, an illegal step is skipped, only repeating a step is refused, every square passed counts as entered, the attack target is checked when the attack resolves. "Moves freely" steps cost nothing (p34). "As if the top and bottom edges were connected" (Codex "As If Connected"). Forward-only and sideways-only movers.
- **Storyline order** (p31): competing triggers go on non-active player first; a player picks the order of their own.
- **End phase**: damage leaves both players' minions (p16).
- **Mana** follows sources gained or lost mid-turn (Codex "Mana"). The rulebook text (p17) says a lost site's mana stays; the Codex, being newer, is followed.
- **Fights with several enemies** (p23; Codex "Fight"): the attacker's player splits the strike in a prompt (default: kill the weakest first).
- **Projectiles** (p34): when several units are where it lands, the shooter picks; projectiles stay in their region.
- **Which spellcaster casts** (p17): a cast can name its caster and happens where it stands. Limited spellcasters ("Fire Spellcaster", "Earth and Water", "Non-fire", "Non-Ordinary", "is a Water Spellcaster") keep their limit (p34; Codex "Spellcaster").
- **Evil** (Codex "Evil", "Ward"): Undead, Demons and Monsters; they can't be warded. Persecutor's brand makes an enemy Evil to that player's cards only.
- **Stealth** ends on any interaction (Codex "Interact"): striking, dealing damage, casting, activating an ability; and when disabled.
- **Deathrite** resolves before the card reaches the cemetery (p32; Codex "Deathrite").
- **Bodies of water / spans of land** (p12; Codex): a contiguous cluster sharing borders.
- **Split power** compares by the average of its two numbers, rounded down (Codex "Split Power").
- **Can't be modified** (Codex): no gained or lost abilities, marks or stat changes; "except by Wards".
- **Ongoing effects** (Codex "Ongoing Effect"): "Until your next turn, …" left behind by an ability; "You control all Mortals".
- **At rest** (Codex "At Rest"): the moving unit and its defenders are not at rest while the move resolves.
- **Ability thresholds** ("(A)(A)(A) — …", p18) are required.
- **Either/or** ("A, or B", "gains or loses N power"): the player picks one in the pop-up.
- **Follow-up actions**: a step right after a ranged strike; a ranged strike from a square on the path just taken.
- **Costs**: discard a card/spell/site, tap the bearer and another ally here, tap a unit here, sacrifice a minion here, break Stealth, additional discard on cast; casting-location rules (outer column, corner void, submerged, allied site with an enemy) and costs that depend on the square.
- **Site kinds from the name** (no primary source): the API gives Village, River and Desert as subtypes to only some of those sites and Tower to none, so a site whose name has the word Tower, Village, River or Desert on its own counts as that kind (Spire Lich "atop a Tower"). This follows the way the Codex defines Royalty by a word in the name; no rulebook or Codex entry defines these site kinds. Watchtower does not count as a Tower.
- **Immobile given by another card** (Quagmire) now stops a player's own moves; before, only the AI was held by it.
- **Routes that matter** (Blaze's trail of fire, Slag Slug, shooting while moving): the player plots the route square by square; the squares the fire left burn on the board until the end of the turn. Any unit with Movement can also be given a route by hand ("Choose the route").
- **Release**: units disabled "until an adjacent Spellcaster taps to release" get a release action.
- **Traps** (Codex "Trap"): a Trap site enters face down as its draft-site counterpart and is revealed for its Trap cost when its condition is met.
- **Silenced sites**, **Protected from X**, **Outerbound**, **Can't be disabled** (Codex entries of the same names).
- **Edges that wrap** ("Wraps top and bottom", "Wraps all edges", "as if the opposite edges were connected"; Codex "As If Connected") and shots across the top and bottom edges.
- **D6 strikes** (Codex "Random").
- **Damage grids** (Codex "Damage Grid"): the area and numbers come from the card pictures, which the API does not carry. They are typed in by hand in `src/data/grids.ts` from the card images Jacob shared, so they are only as right as that reading: Cone of Flame, Craterize, Major Explosion, Hellstar, Fireball, Flame Wave, Frost Breath, Lava Flow, Southpaw Dyrodor, King Krakalak, Flame Strike, Holy Nova, Wreathed in Righteousness, Burning Hands, Firebreathing, Mester Stoor Worm. Meteor Shower, Doomsday Device and Rite of Eruption are not in yet. The pop-up shows the grid on a 5×4 preview and lets the player turn or mirror it.
- **Frost Mage vs Lavamancer** cards: Slag Slug (damage where it leaves), Ground Slam, Thin Ice, Tundra / Scoria (equal thresholds), Highgate Guide, Iron Man Talus / Arctic Fox, Landslide, Tusslin' Trolls, Volcanic Eruption, Ash of Effort, Wuthering Heights / Springstem Meadow, and others. 38 of the product's 120 cards still have a sentence resolved by hand (measured with a scratch script that is not committed). The two decklists come from screenshots of the official deck pages that Jacob supplied on 2026-11-14 (the API lists the product's cards, not the decks).

## Changed 2026-12-13 (tests in `tests/rulebook.test.ts`, "Precon batch 2026-12-13")

Card text for this batch came from `public.card_catalog` (the copy Card Sync wrote on 2026-11-15); the card API could not be
reached from the workspace, so `tests/coverage.mjs` was not re-run on the whole pool and the totals further down are still the
2026-11-14 ones. Of the 68 precon cards the catalog listed as not fully automated, 16 were read in full by this batch, Hotwheel had already been done after
the catalog was written, and 51 are still open.

- **Abilities used from the cemetery** (new kind of source, `{ grave }`): "(1), Sacrifice a Skeleton token → Summon this from your
  cemetery there" (Bone Jumble, Fowl Bones: the token is sacrificed, the card rises where it stood and its Genesis runs) and
  "(1), Banish this from your cemetery → An ally gains "Stealth, Can't be disabled."" (Arctic Fox). They show in the ✦ Abilities list.
- **Silenced sites** (Codex "Silenced"): "Cover nearby sites with silencing snow until your next turn" (Full-tilt Goliaths) and
  "Target adjacent site is silenced and provides no threshold while this is in the realm" (Sinterfee). The engine already honoured
  a silenced site; nothing set one before. A site that can't be modified is left alone; an opponent's Ward on a targeted site breaks instead.
- **Auras over their four squares**: "Minions and artifacts atop affected sites are disabled" (Man-made Ice Age: an artifact there has
  no always-on text, abilities or triggers; Avatars are not minions) and "Affected sites and units atop them can't be attacked or
  intercepted" + "At the start of your turn, dispel this" (Blizzard, Sandstorm).
- **"Nearby sites and units lose Ward"** (Order of the Pale Worm): Ward marks near it are removed, on both sides, and a Ward gained
  near it goes at once. No primary source read for whether the mark returns when the Worm leaves; here it does not (the same
  choice as "lose Stealth").
- **"Your Evil, Spellcaster, and Spirit allies gain Airborne and +1 power this turn"** (Witching Hour): an ally that is any one of
  the three. "Allies" includes your Avatar (rulebook p32 "Ally"), and the engine counts an Avatar as a Spellcaster, so it gets
  the bonus too. No primary source read for that last point.
- **"Has Charge if there are Bears or sites in your cemetery"** (Nanurluk): "Bears" is no subtype in the API, so it is read as a
  card with the word Bear(s) in its name (Polar Bears), the way the Codex defines Royalty. No primary source for that reading.
- **"Strikes your Avatar unless you discard a card"** (Dreadwing): the player picks; the discard can't be picked with no other card in hand.
- **"Summon a Skeleton token there for each unit that died"** (Draconian Bonekite): counts the deaths from the damage on the same line.
- **"Destroy all artifacts and disabled minions nearby"** (Aria Wraith), **"Play a site from the top of your atlas to an adjacent
  Rubble"** (Emberleaf Dryad: the site is played, so its Genesis runs and a Trap goes down face down; the Geomancer's "Replace an adjacent Rubble" still puts its site down without a Genesis), **"Can and must be cast to any
  location without allies nearby"** (Lone Wolf: any site, whoever controls it; a void only with Voidwalk), **"Stealth, Outerbound"**
  as a keyword line (A Yeti So Shy).
- Looked at and left by hand: Shatter and Detonate (an artifact can't be chosen as a target yet), Toolbox (casting a non-minion
  from the collection), Landmass (no effect plays a site from hand), Leadworks (its silence is ongoing for sites that arrive later,
  unlike the snow), Ancient Thaw (the catalog text has "an @ Beast"; the symbol was not identified).

### Later on 2026-12-13

- **An artifact or aura as the thing chosen** (new selector `who: 'object'`, `Choice.perm`): "Destroy a nearby target artifact or
  disabled minion" (Shatter), "Destroy a minion or artifact you own or control. It explodes, dealing 3 damage to each unit at its
  location" (Detonate; "own or control" is read as control for minions, own or control for artifacts) and "Teleport target minion,
  artifact, or aura one diagonal step" (Displace: a carried artifact leaves its bearer; a minion put in a void without Voidwalk is
  banished; an aura moves to the diagonal joint). The cast pop-up lists artifacts and auras next to minions.
- **Polar Shift**: every site moves one step north (up the board) or south, the top and bottom edges joined; units and loose artifacts
  at a site go with it, units in a void stay and end up atop whatever arrives (rulebook p28 "When Sites Move"). A site that can't be
  moved stays, and so does a site it blocks. Auras stay where they are. "North" as up the board has no primary source.
- 21 of the 68 precon cards from the catalog now read in full (20 from this day's work, Hotwheel from before); 47 are open. Not done from the list in `docs/HANDOFF.md`:
  single-site auras (Wildfire, Hamlet's Ablaze!: placing and drawing an aura on one square needs work in `Table.tsx`; Rite of Eruption
  also needs its damage grid from the card picture), snow and water that carry units (Avalanche, When the Peaks Fell, Snowball, Wave
  of Eviction), the other moving sites (Earthquake, Terraform, Lavamancer: where a replaced site goes was not found in a primary
  source), and oversized units (Mountain Giant, Jormungand, Yog-Sothoth: the Codex "Oversized Units" entry was not readable from the
  workspace, and the engine keeps one square per unit).

### Pool batches, late 2026-12-13 (tests: "Pool batch 2026-12-13" in `tests/rulebook.test.ts`)

Worked from the unread sentences in `public.card_catalog`, picking wordings the engine could carry out with small additions. About 75
more cards read in full (42 + 24 + 9 in three passes), on top of the 20 precon cards above. The catalog's own counts stay stale until
the next Card Sync; the whole pool was not re-measured.

- **Sites that provide nothing for a while**: "Only provides mana and threshold while in your back row" (5 sites), "…unless completely
  empty", "…if not adjacent to the void", "This site doesn't provide threshold" (a minion atop it), "Provides no mana".
- **Sites that change costs**: "<Rarity> minions cost (1) less to cast to this site / nearby sites" (its controller only), "Ordinary
  minions cost an additional (1) to summon" and "Elite spells cost an additional (1) to cast, and Uniques (2)" (read as applying to
  every player; no primary source for that), "This turn, the next Beast cast to this site costs (1) less, ignoring threshold".
- **Strikes that heal** ("…'s strike damage against units heals you", 5 cards): by the damage that got through, strikes only.
- **Casting places**: any site without enemies, any water site, burrowed under your own land site (and from the cemetery).
- **Protection words now enforced**: can't be intercepted / immobilized / disabled / modified (on the card itself).
- **Genesis, Deathrite and magic one-offs**: life lost per nearby site or per Evil minion, mana per enemy-held site, spells per minion in
  the void or per adjacent copy, all dead minions banished for life, enemies lose Stealth, Stealth given, control of nearby Warded
  minions, a random artifact destroyed, a Demon / Spirit / aura banished, freeze and damage-then-disable, transform into a Frog or Foot
  Soldier token, base power 0 until your next turn, Skeletons around a target, back from Death's Door, banish with what it carries,
  Spirits and auras banished for spells, below-and-above damage, an ally strikes where it stands, a minion shuffled into its owner's
  spellbook, a site taken at end of turn.
- **Auras and artifacts**: Abundance (one more mana per affected site, to each site's controller), Summoning Sphere, Year of the Blaze
  (destroys the affected sites, the minions and artifacts there, and itself), Drums of Doom (damage to nearby minions is lethal),
  Pile of Skulls.
- **Card names with letters outside A–Z** (Älvalinne Dryads) are now read as "this"; a card whose name is a keyword (Charge) keeps its
  text as written.
- Judgement calls without a primary source: "everything below sites" (Hellfire) is every unit under a site; "Set the base power to 0"
  takes away the printed power and defence until your next turn without killing an undamaged minion; a minion transformed into a
  token keeps its controller and damage and loses its Ward and temporary changes.
- Tried and left: wordings that name the card by part of its name ("Michael takes a step", "Varistus enters"), since replacing single
  name words could not be checked against the whole pool from here; silenced minions (the engine has site silence only); carrying
  allies; triggers on a site being played; cards that copy other cards.

## Changed 2026-12-14, overnight card pass (tests: the "2026-12-14" blocks in `tests/rulebook.test.ts`)

Branch `rules-2026-12-13`, not merged to `main`. Work list: the 540 cards whose text the reader could not fully
read when the pass started (from the Card Sync saved in Supabase). 381 of them now read completely; 159 still have
at least one sentence the engine does not act on. Figures are from `readRules` run over that list; the whole
1,169-card pool was not re-measured (the stored library's effects are computed at Card Sync, so it needs a new sync
with this build).

Checks run on the last commit: `tsc --noEmit` clean, `vitest run` 271 passed, `npm run build` passes,
`node tests/arena.mjs` (30 AI games, no unfinished game). Not checked: anything in a browser.

### Systems added

- **Costs and casting places**: cost changes by caster, by place, by turn ("the first … each turn"), timed cost
  changes, casting from outside the hand (offers), spells only one card may cast (Omphalos, Runeling, Morgana).
- **Turn history** for "this turn" conditions (attacked, cast, died, summoned).
- **Silence** of units and sites; single-square auras; auras on borders (walls); auras with turn effects.
- **Damage on its way**: multipliers, caps, guards, redirection, splash.
- **Automatons** as minions that are artifacts; abilities an artifact or unit lends to others.
- **Forced attacks**, site strikes with their riders, brawls between any two units.
- **Free steps** ("moves freely"), leaps, joined edges, joined squares for a turn, void ports and tunnels.
- **Artifacts with state**: level counters, facing, a held soul, a filled goblet; artifacts that move or wake.
- **Choices for the other player**: a queued choice can belong to the player who is not acting (Interrogator).
- **Pick Up and Drop** as actions (rulebook p21, p25): once a turn each, artifacts at the unit's own location, never
  a Monument, no Drop once the unit has interacted with the realm that turn (struck, dealt damage, cast, used an
  ability). On the table they are offered when a selected unit's own square is clicked. The AI picks up loose
  artifacts and never drops.
- **Searches**: opponent's collection as a zone, "A or B" card filters, artifacts conjured from a cemetery.

### Still open after this pass (159 cards)

- **Artifacts (15)**: Blasted Oak, Buried Treasure, Crave Golem, Doomsday Device, False Idol, I Am Colossus!, Kairos the Archivist, Kythera Mechanism, Lucky Charm, Orb of Ba'al Berith, Red Rock of Ravannis, Sunken Treasure, The Pallid Bust, The Rack, Undertaker Engine.
- **Auras (1)**: Rite of Eruption.
- **Avatars (10)**: Animist, Archimago, Avatar of Fire, Bladedancer, Deathspeaker, Dragonlord, Enchantress, Imposter, Lavamancer, Realm-Eater.
- **Magic (36)**: Abyssal Assault, Assorted Animals, Ball Lightning, Bone Spear, Chaos Twister, Chaoswish, Chorus of Condemnation, Consecrate, Corpse Explosion, Day of Judgment, Demonic Contract, Desecrate, Dhol Chants, Dodge Roll, Dream-Quest, Earthquake, Flanking Maneuver, Grapple Shot, Grasping Ground, Howl from Beyond, Led Astray, Meteor Shower, Monstermorphosis, Scatter, Shapeshift, Snowball, Symmetric Suffering, Tactical Move, Terraform, The Flood, Twist of Fate, Valor, Wave of Eviction, When the Peaks Fell, Whirling Blades, Whirlwind.
- **Minions (65)**: Aethermoeba, Aramos Mercenaries, Assimilator Snail, Atlas Wanderers, Awakened Mummies, Bearserker, Beast of Burden, Bitter Departed, Black Cat, Bodach Bogeyman, Book Burners, Bridge Troll, Bull Demons of Adum, Courtesan Thaïs, Dame Britomart, Evil Twin, Fine Courser, Frisky Red Squirrel, Gargantula, Giant Shark, Gnarled Wendigo, Grigori Rasputin, Grösse Poltergeist, Haast Eagle, Hyperparasite, Jormungand, Karkemish Chimera, Khamaseen Mummy, Maze Minotaur, Megalurker, Megamoeba, Mephistopheles, Mimic, Monastery Gargoyle, Moon Clan Werewolf, Moonsong Talagelum, Mountain Giant, Nelly Longarms, Nightmare, Old Salt Anchorman, Pass-plug Serpent, Peace Offering, Phantom Steed, Pith Imp, Putrid Presence, Rat King, Regurgitator, Riddle Sphinx, Selfsame Simulacrum, Seraphim, Sir Gareth, Sir Perceval, Sir Tom Thumb, Stagecoach, Stitched Abomination, The Inquisition, Tringh Constrictor, Unland Eel, Vengeful Heir, Vivien the Enchantress, War Horse, Wills-o'-the-Wisp, Witherwing Hero, Yog-Sothoth, Zephyranne Airship.
- **Sites (32)**: Ancient Thaw, Avalanche, Baba Yaga's Hut, Bouldermaw, Darkest Dungeon, Dozmary Pool, Edge of the World, Ersatz Platz, Fields of Camlann, Free City, Gilman House, Heirloom Lost, Horns of Behemoth, Imperial Road, Infusion Factory, Island Leviathan, Merlin's Tower, Mirage, Mirror Realm, Mismanaged Mortuary, Permafrost, Rift Valley, River Rapids, Sinister Pond, Sold-out Cemetery, The Apex of Babel, The Base of Babel, The Void, Trade Encampment, Trapper's Rest, Troll Bridge, Vindictive Nation.

Recurring reasons: oversized units and units that occupy several squares; copies of cards and spells; sites that
move or are rearranged; units carrying units; reactions the other player answers while an attack is being
declared (Dodge Roll, Valor, Witherwing Hero, Wills-o'-the-Wisp); cards that hand a random outcome to a player
(Kythera Mechanism, Lucky Charm, Black Cat); damage patterns printed on the
art (Rite of Eruption, Doomsday Device, Meteor Shower, Day of Judgment); Ancient Thaw (element symbol missing
from the synced text).

### Choices and the table UI

Controls added to `CastModal` in this pass, type-checked and loaded without errors, but **not tried by hand in a
browser**: a second unit for brawls, duels, Harpyon Urge, Lure, Joust!, Shatter Strike and Backstab; Pact with the
Devil's and the Interrogator's two options; the Hemogoblet's fill / empty; harpoon targets; Slide's direction;
throw / fly destinations; several squares for Scorched Earth and Waypoint Portal; cards from a cemetery for
Xeraphine Konrul, Pendragon Legacy and Sphinx Sarcophagus; a card name for Hyter Sprites and Feast for Crows;
Knighthood's card and square.

Still no controls (the engine accepts and tests them; the AI uses the ones it can): a wall's far side (`to`); a
lent ability's user (`by`); a redirected site attack; push destinations; an element to attune; Windblast's
direction; Falling Star's card and square; offers (spells castable from outside the hand), revealed top spells
and the peek display; Accusation's pick; which artifact Replication copies.

### Readings and limits recorded during the pass

#### Readings made without a primary source (card text only)
- Automatons (Artifact cards with subtype Automaton) play as minions that are also artifacts. Source: a search-result snippet of the Codex changelog ("an Automaton that is a minion and an artifact"); the page itself was not opened.
- Royal Bodyguard, Queen of Midland, Bone Rabble, Scourge Zombies: their "may" is taken every time (no prompt).
- Unseelie Court: each player's discards are chosen at random by the app.
- Golden Harp "reduced to 2" = capped at 2; Panpipes of Pnom "increased to 2" = raised to at least 2.
- None Survive the Sun: "westward" = toward the left edge as player 1 sees the board.
- Rhongomyniad thrown: it comes to rest at the last square along its path.
- Wildfire: an "adjacent location" may be a void square.
- Mortal Soil banishes the cheapest dead minion.
- Mask of Mayhem / Tvinnax Berserker / The Green Knight "must attack": the turn can't be ended while such an attack is open.
- The Malleus Maleficarum: any magic from the collection is offered; "that targets an enemy Spellcaster, or their location or site" is not checked.
- Sow the Earth doubles the printed threshold and the site's 1 mana. Atlantean Fate: a flooded site gives its printed water threshold, at least 1.
- Walls act on a unit's own steps; pushes, pulls and teleports across a wall are not affected.
- Jack the Ripper's kill is an ordinary kill (a Ward stops it).
- Sturmgeist "strikes it if adjacent": at the same location or one orthogonal step away.
- Balor's gaze uses the projectile path code (one unit per location, own location skipped) but is not a projectile.
- Thing in the Ice: the three turns are counted at the end of each of its controller's turns.
- Lord of Fear: a single defender is refused; two or more may defend.
- Kill credit for "Crown of the Victor": any kill by damage it dealt.

#### Not automated, with the reason
- Rite of Eruption, Doomsday Device: their damage pattern is printed on the card art, which was not available.
- Great Wall / Perilous Bridge: a site's "top border" is taken as the edge away from its controller (Codex "Forward").
- Wizard's Den: the discarded spell is chosen at random by the app.
- Iceberg: only water sites nearby are affected (submerge / surface are water moves).
- Orpheus' Crossing: Death's Door lasts until the start of that player's next turn; life is unchanged.
- Vaults of Zul: "draw three cards" draws three spells.
- Kor Crematory: cards that reach a cemetery during an action are banished when the action ends.
- Saintweald / The Geistwood: the extra trigger happens right after the ordinary one.
- Temple of Moloch: the player whose turn it is sacrifices one of their own minions there.
- Hellmouth: nearby Evil minions have Burrowing in any region.
- Deathwish: an odd maximum is halved rounding up; life above the new maximum drops to it.
- Star-seeds of Uhr: the app picks the voids (those next to the caster's sites first).
- Windblast: units pushed off a site into the void are banished unless they have Voidwalk; Avatars and Immobile units stay.
- Kiss of Judas: the card drawn is a spell. Unlikely Alliance / King's Council: the cards drawn are spells.
- Gift of the Raven: the life gained is the damage that got through.
- Powerwish: the Avatar's bonus is to its power only (it has no toughness of its own).
- Landmass / Overflow: the extra site is played without tapping the Avatar, this turn only.
- Bless on a site: any nearby site may be chosen.

#### Artifacts batch (2026-12-14, later)
- Blightstone "This site is disabled": read as the site losing its abilities (rulebook p33 "loses all abilities"); it still gives mana and threshold. No primary source says what a disabled site provides.
- Black Obelisk / Nadir Seed: the bill goes to whoever controls the site the artifact sits on, on that player's own turn only.
- Sentinel Trap starts facing forward (away from its controller's back row), then turns clockwise as that player sees the table. The starting facing is my choice; the card text does not give one.
- Purge Juggernaut and Pendulum of Peril: the adjacent location is a queued choice (the Juggernaut's by its controller; the Pendulum's by the player whose turn is ending).
- Land Deed: control of the site follows the bearer's controller while the bearer stands there, and returns when it leaves.
- The Immortal Throne: "plays a card" counts spells cast (not sites played); the win is checked whenever an Avatar is the only unit on the throne's square at level 8+.
- Omphalos / Runeling / Morgana / Gabriel: the drawn spells sit outside the hand as offers only that card can cast; an Omphalos casts with its controller's mana and threshold, from its own square.
- Magellan Globe: all four edges wrap, for every unit's steps.
- Clay Golem's site goes to a void or Rubble next to where it died.
- Corpse Catapult damage = printed power of the banished minion.

#### Artifacts and minions, third stretch (2026-12-14)
- Tombstone Wardens: becomes a unit (5 power Angel Automaton, Airborne) as its controller's opponent's turn starts and an artifact again as its controller's turn starts; damage on it does not carry over.
- Koschei's Egg: the three turns are counted at the end of the bearer's controller's turns after the soul is hidden.
- Cage of Sidrak: "all minions" is read as the minions at the cage's location.
- Hemogoblet: the choice between mana and life is made when it is emptied.
- Arcade of Bones, East-West Dragon, Sir Pelleas, Outback Strider: "moves freely" steps cost no step (rulebook p34 as already recorded for other cards).
- Ruler of Thul: "sites there" is read as sites in the top and bottom rows. No primary source.
- Sir Yvain: "adjacent" counts the same location and the four bordering ones.
- Great Old One: every square counts as water afterwards, voids included; nothing else about voids changes.
- Hibernal Legion: a frozen site loses its abilities (same reading as Blightstone).
- Ultimate Horror: dead Voidwalk minions of both cemeteries arrive under the caster's control, spread over the nearby squares by the app.
- Unland Angler: an adjacent minion's step toward it ends at the Angler's site, on the surface.
- Xeraphine Konrul: the first of the three chosen cards returns; the other two are banished.
- Hyter Sprites: the name is chosen from the card list; it binds both players until the namer's next turn.
- Nosferatu: needs a site on the starting square; otherwise he goes to the cemetery.
- Locusts of Illyria: the copy is a token copy of the card.
- Lord of the Void: units without Voidwalk on the banished site are banished with it (not Avatars: the ability can't be used on an Avatar's site).
- Swiven Scout: marked only; hands are not hidden in hotseat play, and online play does not reveal them yet.
- Legion of Gall / Kingswood Poachers: the opponent's collection / spellbook is offered first, then your own.

#### Sites, second batch (2026-12-14)
- Altar of Malachai: the "may" is taken automatically, with the weakest minion atop it.
- Mount Ussar Sanctuary: the Avatar moves to the first such site the player controls.
- Defiler Spire: counts every site the active player controls that an Evil unit occupies, anywhere in the realm.
- Roots of Yggdrasil: "everything" = all minions, artifacts, auras and sites (sites leave Rubble); Avatars stay. The engine notices the destruction when the action that caused it settles.
- Astral Alcazar: only units that can enter the void (Voidwalk) use the link.
- Secret Tunnel: links the Tunnel underground to the controller's other land sites for Burrowing allies.
- Watery Grave: "drowns" = dies of being underwater (rulebook p13).
- Bureau of Occult Control: the (2) is paid as cards are chosen from a cemetery or collection; with less than 2 mana nothing is taken.
- Haystack: an opponent's search of their own decks sees the top three cards.
- Not read: Ancient Thaw (the element symbol is missing from the synced text: "an @ Beast").

#### Magic, second batch (2026-12-14)
- Marine Voyage / Minecart Madness / Waypoint Portal: the joined sites count as adjacent for steps until the turn ends; a unit still has to be able to enter the square.
- Harpyon Urge, Lure, Joust!, Shatter Strike, Backstab: the ally (or second minion) is a second choice with the spell; the AI does not cast these yet.
- Joust!: the two always pass each other, so they always fight; "adjacent" is the four bordering squares.
- Slide: stops at the realm's edge, a void, a wall, or a site the unit can't enter.
- Pact with the Devil: an Avatar caster can't be sacrificed, so it loses half its controller's life.
- Accusation: with no Evil on the opponent's side the banished card is picked at random by the app; the card says the opponent picks. Not a primary-source reading.
- Blasphemy: each minion's 1 damage is life lost by its site's controller; one artifact at its location is destroyed per minion, first found.
- Necronomiconcert: "nearby" is measured from the caster; all the cards come from one deck.
- Harvest Festival: the named Townsfolk come from the collection, or from the card list when the collection has none (Codex "Collection", casual play, as already used elsewhere).
- Feast for Crows / Hyter Sprites: the name is chosen from the card list.

#### Pick Up / Drop and a third minion batch
- 13 Treasures of Britain: the drawn card comes from the spellbook; the new square is any of the 20, chosen at random.
- Sneak Thief: Stealth is restored after the theft even if it had been lost earlier that turn.
- Far East Assassin: the thrown artifact comes to rest, uncarried, at the target's location.
- Mover of Mountains: "empty" = no units on the site; loose artifacts move with their site.

## Changed 2026-12-22 (tests: the "2026-12-22" blocks in `tests/rulebook.test.ts`)
- collection-offer (widened): "Cast … from your collection here, disabled until your next turn" offers the card for this turn, only to that site, and it arrives disabled (Ancient Thaw). The API text has a stray "@" before "Beast"; it is read as any Beast. No primary source for what the symbol was.
- swap-cemeteries (new): "Treat your opponent's cemetery as yours, and vice versa" swaps the two players' cemetery piles while an odd number of such sites are in the realm, and swaps them back when that changes (Mismanaged Mortuary). Reading from the card text alone: cards put into "your cemetery" meanwhile go to the pile you now treat as yours.
- A site's own "Flooded." line makes it a water site (as the keyword does).
- random-control (new): random outcomes go through one helper. Kythera Mechanism's controller and Black Cat's controller (for the opponent's outcomes) choose; Lucky Charm determines twice and keeps one. The app makes the choice for the chooser, taking the outcome best for them (the higher d20 roll; the costlier card when an opponent discards or loses one at random; an enemy artifact over your own). Random picks with no clear "better" (a random square, a random unit) stay random. Black Cat's "Has nine lives" is not automated: no primary source for what it does.
- Lethal damage no longer bypasses "can't die while nearby" (Young Master Damion's Ghouls) or "doesn't die until it's done" (glory); found by a test.
- "Summon two Hellhounds / two Ghouls from your collection" matches the cards by their singular name.
- Arcane Barrage-style "Shoot X projectiles … Each deals 1 damage": X counts the shots.
- Fight: a foe that leaves the realm before its controller's opponent splits the strike takes no share (found in self-play).

## Enforced by the engine (`src/engine/rules.ts`, tests in `tests/engine.test.ts` and `tests/rulebook.test.ts`)

- 5×4 realm, Avatars start mid back row; 3 sites + 3 spells opening hand; one mulligan of up to 3
- Turn order: untap, 1 mana per site, draw from either deck (first player skips the first draw), main phase, end of turn (damage clears from all minions, mana is lost)
- Avatar ability: tap to play or draw a site. First site on the Avatar's square, later sites orthogonally next to a site you control (void or rubble)
- Mana cost and elemental threshold (counted from controlled sites, not spent)
- Minions and artifacts onto your own sites; magic resolves and goes to the cemetery
- Summoning sickness and Charge
- Move and Attack: one step plus Movement +X, resolved step by step, no repeated steps, tap to act
- Fights are simultaneous; separate attack and defense values; damage ≥ defense kills
- Attacking a site: its controller loses life (life loss, never a death blow)
- Defend (untapped units in reach may tap, move in and join; a defended site leaves the fight; the original target may be taken out) and Intercept
- Death's door: at 0 life, immune for the rest of that turn, no life gain, next damage is a death blow
- Losing by drawing with both decks empty
- Keywords: Airborne, Burrowing, Charge, Disabled, Flood, Immobile, Lance, Landbound, Lethal, Movement, Ranged, Spellcaster, Stealth, Submerge, Voidwalk, Ward, Waterbound, plus Genesis/Deathrite through data-driven effects

## General systems added 2026-11-13 (one each, shared by every card that uses the wording)

- **Targets** (Codex "Target"): only effects that say "target" target; Stealth and Ward protect against targets only; the caster or source must be in the same region; Stealth also blocks attacks. A choice without the word ("an ally") is made when the effect resolves and is not a target.
- **Choosing cards from a zone**: one effect and one pop-up control for search, look at the top / bottom N, reveal, return from the cemetery, summon or cast from a zone, and the opponent's hand. Cards are filtered by type, subtype, rarity, keyword, cost, name or "another copy of this card"; the rest go to the bottom, top, or are shuffled.
- **The collection** (Codex "Collection"): a deck can list up to 10 cards outside its decks (Decks screen); they are a hidden zone in the game. A card that names a specific card can always fetch it (casual play).
- **Movement** (Codex "Forced Movement", "Teleport"): teleport, drag or the unit's own step, to a chosen nearby / adjacent location or site, to this card or the caster, one step toward / away, a random site or void, or to a chosen unit. Immobile stops steps, not forced movement.
- **Auras** (Codex "Casting Auras"): conjured anywhere on an intersection and occupying the four squares around it; "here" and "affected" mean those squares; "Lasts N of your turns" is counted at the end of each of your turns.
- **Conditions**: while Warded, in your back row, on Death's Door, you control (another) X, you lost life this turn, there are dead X, atop a site type, during enemy / your turns, in the void, adjacent to an allied X, no enemies here, more life than the opponent.
- **Reactions**: a unit dies (nearby / here / of a side or subtype), this takes damage, this attacks, a unit enters (non-Airborne etc.), this kills (Codex "Kill Credit"), a spell is cast; "each turn" triggers.
- **Casting rules**: conditional cost reductions, casting from the cemetery (and banishing), "May be cast by any ally / an allied X".
- **Protections**: can't be targeted / damaged by magic, attacked, moved by force, destroyed, banished; can't untap / attack / defend; immune to element damage, Lethal or damage; sites and minions that keep units out.
- **Control** (Codex "Ownership and Control"): gaining control of a unit, permanently or this turn; the owner never changes.
- **Illegal moves** are refused with a "Not allowed" message: the reason, a one-line reminder of the rule and a link to its Codex entry.

## Simplified or not automated

- **Card text** is read sentence by sentence (`src/engine/phrases.ts`). Each sentence that matches a known phrase becomes an effect the engine carries out; each sentence that does not is kept as a "by hand" entry, and the cast pop-up offers the hand tools for it after the rest resolves. Hand-entered effects in Card library replace what was read. What is read today:
  - triggers: cast (magic), Genesis →, Deathrite → / "When this dies", Tap → (with an optional mana cost), "② → …" and "Once on your turn, … may …", "At the start / end of your turn, …", reactions ("Whenever a [nearby] [allied/enemy] minion dies", "Whenever this takes damage", "Whenever this attacks", "Whenever an enemy enters here"), and plain sentences on permanents as always-on abilities
  - effects: damage (target, group, Avatar, a chosen location, this site); strikes; projectiles (one, several in one direction, piercing, splash on impact); destroy / kill, banish, return to hand; tap / untap; heal, lose life, opponent loses life; draw (spell / site / card, from the bottom); discard at random; discard the top of a deck; look at the top card and maybe bottom it; gain mana; "Provides (A) and ①" (always, or this turn); "+N power" and keywords (this turn, until your next turn, or always); Movement +N; Ward a unit or this site; disable; submerge / burrow; teleport an ally; summon Foot Soldier / Skeleton / Frog / Bruin / Tawny tokens; "Can't defend / intercept"; "This site is flooded"; sacrifice-cost abilities ("Sacrifice this → …"); destroy a site (Rubble); damage prevention ("takes no / 1 less damage [from units with 4 or more power / fire spells / Demons …]", "the first time … each turn"); power that counts ("+1 power for each adjacent site / Ward / dead Beast / copy nearby"); losing keywords ("All other minions lose Airborne"); "Minions here are Spellcasters"; break Wards; fully heal; discard a card of your choice; "Dies / Untaps / Gains Stealth at the end of your turn"; sleep until hurt; "Doesn't strike back while defending"; "May be summoned to any site"; corner sites; the Beta Avatars' second abilities (damage from the (A) cast this turn; banish dead fire minions for a projectile; Rubble after an earth site and replacing Rubble; flood near water, tap, skip the next untap)
  - targets and groups: "[each/all/target/an/another] [other] [nearby/adjacent] [enemy/allied] [wounded] [Subtype/Keyword] unit/minion/ally/enemy/Avatar [here/nearby/adjacent/at target location/up to two steps away/on the surface] [with N or less power]", plus "a random unit at target location", "this", "your Avatar", "bearer", and "it"/"them" for the unit chosen earlier on the line
  - "You may …" parts can be skipped in the pop-up; "You may pay ① to …" costs mana when done
  - Coverage measured with `node tests/coverage.mjs cards.json` on 2026-11-14: of 1,169 cards, 441 fully automated, 88 keywords only, 54 partly automated, 586 still have at least one sentence resolved by hand. Precon decks (cards still needing hand work): Beta Air 1, Earth 1, Fire 1, Water 2, Gothic Harbinger 6, Persecutor 0, Savior 1, Necromancer 19. On 2026-11-13 the eight decks had 124 such cards.
  - X: the player picks the number in the pop-up (the AI uses 1)
  - These phrase rules were written from the card text shapes in the tests and general Sorcery wording, not checked against the full live card list from this workspace. Settings → Card Sync and Card library → Rules coverage show, after a sync, exactly which sentences are still by hand, grouped by ability type and by how often each wording occurs.
- **Unread sentences on the AI's cards** are logged as "not automated; resolve by hand". The AI does not play magic whose text is entirely by hand, and does not use activated abilities that are entirely by hand.
- **Static abilities** read today only change power/defense and give keywords. Static mana, threshold, cost and movement rules stay by hand.
- **Triggered abilities that need a choice** (a target, X, which deck) wait in a queue for their controller before anything else happens; ones with no choice resolve on their own.
- **Auras** with a shape other than 2×2 ("Conjure atop the border of a site", walls) are placed as 2×2.
- **Area templates printed as pictures** ("in the area of effect:") are not in the card text, so those spells stay by hand.
- **Artifacts** can be conjured onto a site or handed to one of your units there (drop the card on the unit); a carried artifact moves with its bearer and is left where the bearer dies. Picking up and putting down afterwards is a Manual tools action. The rulebook's own rules for carrying and for who may pick up were not read; this is a table convenience, and artifact text is not applied to the bearer.
- **Void**: a unit without Voidwalk may not step into the void on its own (the rulebook lets it and banishes it). Forced movement into the void banishes it. Avatars never enter the void.
- **Landbound** is implemented by analogy with Waterbound (disabled off land). Not verified.
- **Empty deck**: the draw step only offers decks that still have cards; a player loses when both are empty at the draw step, or when an effect draws from an empty deck.
- **Oversized units** (Mountain Giant, Yog-Sothoth) occupy one square here; the Codex "Oversized Units" rules are not built.
- **Random outcomes** are not rerolled for Lucky Charm.
- **No primary source in the October 2024 rulebook** for "Protected from …" or D6 damage; Outerbound has a Codex entry but is not built yet. Those cards stay by hand.
- Undo exists only against the AI and only for moves that revealed nothing (see `src/store.ts`).
- Games against the AI and hot-seat games are saved after every move (this browser; the signed-in account too) and restored on reload. Online games are not.
- The built-in decks are the four Beta precons and the four Gothic precons (with their collection cards); the lists are names only, resolved against the synced pool.

## Not verified

- Whether `api.sorcerytcg.com` allows browser requests from another origin (CORS). The API page does not say. Settings has "Import cards.json" for the case where it does not.
- The file naming in the official image folder. The API page does not document it; Art Sync matches on printing slug, card slug, or card name inside the filename and reports what it could not match.
- Online play. It uses PeerJS and its public broker to connect two browsers; it could not be exercised from the build environment.
