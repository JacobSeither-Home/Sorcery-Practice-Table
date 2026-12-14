# Handoff notes (state on 2026-11-12)

For whoever picks this up next. Read with `docs/RULES_COVERAGE.md`.

## Where things are

| Piece | File | Notes |
|---|---|---|
| Rules engine | `src/engine/rules.ts` | Pure functions over `GameState`. `check(s, a)` explains illegality, `apply(s, a)` returns a new state, `legalActions(s)` enumerates. `actor(s)` says whose decision it is (pending defend/intercept, mulligan, or the active player). |
| Types | `src/engine/types.ts` | `Action` union is the whole input surface, including `manual` ops. |
| Card normalization | `src/engine/cards.ts` | `normalizeApiCards` (tolerant, reports unknown fields), `effectsFromText` (calls the phrase reader), `makeCard`. |
| Card-text reader | `src/engine/phrases.ts` | `readRules` splits text into lines (trigger prefix) and sentences, matches each against `RULES`; unknown sentences become `op: 'manual'` effects. `analyzeCards` is the coverage report (status per card, ability types, most common unread wordings). New card sets work without code changes when their wording matches existing rules. |
| Abilities in the engine | `src/engine/rules.ts` | `resolve()` carries out effects; `fire()` runs triggers or queues them (`state.queue`, resolved with the `trigger` action); `ability` action for Tap → / once-per-turn abilities (`state.used`); `bonus()` adds unit `mods` and static abilities to `power`, `defenseOf`, `has`. Choices travel as `choices[effectIndex]`. |
| Cast pop-up | `src/ui/CastModal.tsx` | Opens for any card with text, for activated abilities (✦ Abilities button, or the selected unit's buttons) and for queued triggers. Second step "resolve by hand" offers the hand tools for unread sentences. Labels in `src/ui/abilityText.ts`. |
| After a sync | `src/data/coverage.ts` | Coverage report, wishlist entry with a Claude Code prompt for cards newly not fully automated (once per card, `coverage:reported`), cards folder (cards.json, cards-text.csv, coverage.md via the folder picker; downloads elsewhere). `uploadCatalog` in `cloud.ts` writes `public.card_catalog`. |
| Saved game | `src/store.ts` | `serializeGame` after every move to IndexedDB `game:current` (cards it uses included), restored in `init`; in the account blob as `game`, newest copy wins on sign-in. |
| AI | `src/ai/ai.ts` | Easy: random. Medium: one-ply greedy on `evaluate`. Hard: beam search over its own turn (`planTurn`, width 5, depth 9) in several determinized worlds; each finished turn is scored by `afterReply`, which plays the opponent's greedy turn. `aiActions` removes spells the engine cannot resolve. |
| Store | `src/store.ts` | zustand. Game loop, AI scheduling, online link, art job, settings. `buildPool` = API cards + custom cards (+ effect overlays). |
| Sign-in and saved data | `src/cloud/cloud.ts` | Supabase project `sorcery-practice-table` (org JacobSeither-ForFun). Gate in `src/ui/App.tsx`. `?local` skips sign-in under `npm run dev` only. |
| Official decks | `src/data/officialDecks.ts` | Name lists resolved against the synced pool. Only the four Beta precons so far. |
| Art | `src/data/artSync.ts` | Streaming zip reader, per-card variants keyed `cardId|variant`. |
| UI | `src/ui/Table.tsx`, `Screens.tsx`, `CardFace.tsx`, `styles.css` | Void backdrop canvas `VoidBackdrop.tsx`. Pace multiplier `pace.ts` (`settings.pace` scales springs, CSS `--pace`, AI delay, toasts). Opponent callout (`useHerald` in Table.tsx) is a diff of the previous and next state. Long-press / right-click opens `Inspector`. Layouts: >1100 three columns, 820–1100 no right rail, ≤820 strips above/below the board, short landscape puts hand and actions in a right column. |

## How to check work

- `npm test` (191 tests on 2026-12-13; the count below is older) (91 tests: engine, Codex rules, card-text reading, abilities and triggers, AI legality, art matching, official lists).
- `node tests/arena.mjs 8 50` plays the tiers against each other on the fixture decks. Last run: medium beat easy 8/8, hard beat easy 8/8, hard beat medium 7/8.
- UI: `npm run dev`, open `http://localhost:5173/?local`, Settings → Import cards.json. Headless Chromium via Python Playwright works in the cloud workspace for screenshots and drag tests. Under `npm run dev` the store is on `window.__store`; a script can `import('/tests/fixtures/practiceSet.ts')`, set `pool`, and call `newGame` to get a board without a Card Sync.
- The cloud workspace's environment allows api.sorcerytcg.com and sorcerytcg.com (added 2026-11-12). Keep requests to the card API to a single download per working session (the API allows 30 per minute and asks consumers to keep their own copy); keep the file outside the repository (card text is never committed).
- `node tests/coverage.mjs <cards.json> [out-dir]`: coverage of the reader against a card list.
- `node tests/stress.mjs <cards.json> [games] [seed]`: random decks from the full card list played AI vs AI; reports engine errors (last runs: 0 errors in 250+ games).

## Facts verified against the live API on 2026-11-10

- `GET /api/cards` is the only documented endpoint. It answered a browser request from the Pages origin, so Card Sync works in the browser.
- 1,100 cards, 3,088 printings. Top-level keys `id, name, slug, engine, printings`. Types: Minion 489, Site 208, Magic 202, Artifact 129, Aura 38, Avatar 34.
- Printing slugs look like `004-13_treasures_of_britain-b-s` (set code, name, product letter, finish letter). Finishes: Standard, Foil, Rainbow.
- Keywords present: Airborne, Burrowing, Charge, Deathrite, Disabled, Flood, Genesis, Immobile, Lance, Landbound, Lethal, Movement, Ranged, Spellcaster, Stealth, Submerge, Voidwalk, Ward, Waterbound.
- 30 of 34 Avatars start with "Tap → Play or draw a site." and add their own ability, which is not automated.

## Rules source limits

The engine was written from the rulebook as read through a community reader, not from sorcerytcg.com. Ward, Landbound and Voidwalk definitions were cut off there. Codex ids for keyword links are not filled in (`src/engine/keywords.ts`).

## Project rules that shaped decisions

- Card data only from the public API, on a manual sync. No fetching from curiosa.io or sorcerytcg.com by the app. Curiosa refuses automated readers (robots), so the Gothic precon lists (Savior, Harbinger, Necromancer, Persecutor) were not read; they need to arrive as text.
- The Beta lists were transcribed from the decklist images on the announcement page Jacob linked; names were checked against the API.
- Art is never committed or hosted. It is read from the user's disk into IndexedDB.
- Supabase and GitHub are Jacob's personal accounts, not the AMR work ones.

## State on 2026-12-13

- Work is on branch `rules-2026-12-13`, cut from `claude/confident-johnson-59bk32` (main plus the Valley / face-down trap reload fix). Not merged to main, so not on the live site.
- The workspace could not reach api.sorcerytcg.com that day. Card text came from `public.card_catalog` (Supabase), which holds every card's text and the reader's status as of the last Card Sync (2026-11-15). The catalog's status column is stale until the next Card Sync with a build that has these changes.
- Still open among precon cards (51): see the 2026-12-13 section of `docs/RULES_COVERAGE.md` for what was tried and left. The larger pieces are artifacts as targets (Shatter, Detonate, Displace), single-site auras (Wildfire, Hamlet's Ablaze!, Rite of Eruption), snow and water that carry units (Avalanche, When the Peaks Fell, Snowball, Wave of Eviction), sites that move (Earthquake, Polar Shift, Terraform, Lavamancer), and oversized units (Mountain Giant, Jormungand, Yog-Sothoth).

## Tracker (2026-12-13)

`src/ui/Tracker.tsx` (menu entry "Tracker") and `src/data/tracker.ts` (the sheet and its few rules; tests in `tests/tracker.test.ts`). A counter sheet for games with real cards: life with Death's Door, mana, sites, threshold per element. "Two players" splits the screen along its long side, and "Across the table" turns each half to face its own end (180° when stacked, ±90° side by side; CSS container units). "Just me" is one sheet. Saved in `localStorage` (`tracker:v1`) on that device only; nothing is sent anywhere. The element signs are the classical alchemical triangles drawn in the component, not card art. Checked in headless Chromium at 626×890, 890×626 and 390×844; not on a real phone.

## Art zips from Google Drive (2026-12-13)

`src/data/driveArt.ts` and the "Read the zip from your Google Drive" block in Settings → art. The zip reader (`zipEntriesIndexed` in `artSync.ts`) now takes anything that can hand over byte ranges (`ZipSource`), so a zip in the user's own Drive is read image by image with HTTP Range requests instead of being downloaded whole; images are shrunk and cached in IndexedDB as before. Sign-in is Google's OAuth implicit flow by full-page redirect, scope `drive.readonly`; the token lives in `sessionStorage` for about an hour. `index.html` has a small inline script that takes Google's answer out of the address before the app starts, because supabase-js also reads `#access_token` from the address. The client ID is a setting (`settings.driveClientId`), so it follows the account to other devices.
- Needs, outside the repo: a Google Cloud project with the Drive API enabled and an OAuth client ID of type "Web application" whose authorised redirect URI is the app's address exactly as Settings shows it. While the consent screen is in "Testing", only listed test users can sign in.
- Not verified against Google (no Google account in the build workspace). Tested with a stand-in for `fetch` (`tests/driveArt.test.ts`) and the return from sign-in in headless Chromium. Open questions for the first real run: whether Drive answers Range requests to a browser with CORS headers for a multi-gigabyte file, and how iOS Safari's storage limit copes with the full image set.
- The plain file input still works on a phone too (iOS shows Google Drive as a location in the Files picker when the Drive app is installed); that route downloads the whole zip to the phone first.

## Card faces, notes and the refresh reminder (2026-12-13)

- **Stand-in card face** (`CardFace.tsx`, used when a card has no art cached): laid out like a printed card from memory, not checked against card images: cost and threshold signs top left, power top right (life and power for an Avatar), picture window, then name, type line and text. Tinted by element, or by card type when the card has no element. Threshold signs are the classical alchemical triangles drawn in code (`ElementSign`), also used in card text (`RulesText` turns `(A)`, `(1)`, `①` into signs), the table's threshold strips and the tracker.
- **How the table plays a card** is behind a small ⓘ button, closed by default: `HowItWorks` on the card sheet and cast pop-up, and the effects editor in Card library.
- **Refresh reminder**: `vite.config.ts` stamps each build with an id and writes `version.json` beside the app; `useNewerBuild` in `App.tsx` asks for it on load, when the page becomes visible again, and every ten minutes, and shows a bar at the top with a Refresh button when the id is no longer its own. Checked against a local build by changing `version.json`.

## State on 2026-12-14 (overnight card pass)

- All of it is on branch `rules-2026-12-13`; `main` and the live site are unchanged.
- 381 of the 540 cards that were open at the start of the pass now read completely; the 159 that do not are listed
  by name in `docs/RULES_COVERAGE.md` ("Still open after this pass"), with the recurring reasons.
- The engine is ahead of the UI: `docs/RULES_COVERAGE.md` ("Choices and the table UI") lists the controls added
  to `CastModal` in this pass (not tried by hand in a browser) and the choices that still have none. Cards that need
  the latter can be cast by the AI or in tests, not by hand at the table.
- The stored card library keeps the effects computed at the last Card Sync. A Card Sync with this build is what
  moves the new readings into the library and the per-card coverage numbers.
- Readings made from card text alone, with no rulebook or Codex entry behind them, are listed card by card in
  `docs/RULES_COVERAGE.md` ("Readings and limits recorded during the pass").
- Not checked: any browser run of this branch; Google Drive art loading against Google.

## Picking up new cards (a new set, or wording the reader does not know)

1. In the app: Card Sync (signed in). It writes every card to `public.card_catalog` and, when cards arrive that are not fully automated, adds a wishlist entry whose details are a ready-made Claude Code prompt.
2. In Claude Code: read the catalog with the Supabase tools, e.g. `select name, type, rules, unmatched from public.card_catalog where status in ('partial','manual')`, and the wishlist entry (`public.wishlist`, title starting "Card rules to implement").
3. Add phrase rules in `src/engine/phrases.ts` for the most common unread wordings (Card library → Rules coverage lists them), a new op in `resolve()` only when none fits, a test per phrase, then update `docs/RULES_COVERAGE.md`.

## Open items, roughly by value

1. Card text: 661 of 1,100 cards still have a sentence resolved by hand (`node tests/coverage.mjs <cards.json> <out-dir>` writes shapes.tsv and open.tsv). Biggest groups left: search/look at, "instead" replacement and damage prevention ("takes no damage from …"), area templates drawn on the card ("in the area of effect:" — the shape is an image, not text), control changes, forced movement (drag, push, step toward), conditional power ("+1 power for each …", "while …"), spell-casting permissions ("May be cast by any ally"), and the four Beta Avatars' own abilities.
2. Rules gaps listed in RULES_COVERAGE.md (Ward, Flood, auras on intersections, carried artifacts, entering the void, attacker-chosen damage split, spellcaster element limits).
3. AI: it treats unautomated spells as unplayable and values minions by stats and keywords only. It does not use tap abilities. `evaluate` weights were set by hand and checked only with the arena script.
4. Untested on real hardware: online play (PeerJS), touch devices, the full 3.3 GB art load, account sync across two devices.
5. Supabase Auth "Site URL" may still be the default; confirmation-email links depend on it.
6. No deck generator, no second administrator screen. Online games are not saved or resumable.
