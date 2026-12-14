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
