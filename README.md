# Sorcery Practice Table

**Play it here: https://jacobseither-home.github.io/Sorcery-Practice-Table/** (sign-in required; access is by invitation)

**Unofficial fan project, not affiliated with Erik's Curiosa.** Free, non-commercial, for practice and teaching a few friends.
Sorcery: Contested Realm is a trademark of Erik's Curiosa Limited. See their Community Use & Copyright Policy: https://sorcerytcg.com/community-use

## Run

```
npm install
npm run dev        # local table at http://localhost:5173 (sign-in required)
                   # http://localhost:5173/?local skips sign-in for development; nothing is saved to an account
npm test           # rules engine + AI tests
npm run build      # static site in dist/
```

## Installing as an app

The built site is a Progressive Web App: Chrome and Edge (Windows, Mac, Android, ChromeOS) can install it into its own window, and Safari on iPhone and iPad can add it to the Home Screen. Settings > App has the install button where the browser offers one. The service worker (`pwa/sw.js`, written into `dist/sw.js` by `vite.config.ts` with the build's file list) keeps only the app's own files for offline use; card art stays in each device's IndexedDB as before, and requests to other sites (card API, Supabase, Google) are never cached. The dev server and the single-file build (`--mode single`) have no service worker.

## Sources and rules this repo follows

- Card data comes only from the official public API, `GET https://api.sorcerytcg.com/api/cards`, on a manual **Card Sync** click. It is stored in the browser and diffed against the previous copy. Nothing syncs on load.
- No scraping of sorcerytcg.com or curiosa.io.
- Card art is never in this repo and never hosted. **Art Sync** reads a folder or zip on the user's own disk (the official public image folder is linked from api.sorcerytcg.com) and caches it in the browser.
- On a phone, **Art Sync** can instead connect to a Google Drive folder of loose images: the official public image folder as it is, or a person's own copy shared as "Anyone with the link". Each card's image is fetched from Google by that person's browser the first time the card is shown, shrunk, and kept in the browser up to a size cap (least recently used images are dropped first). Reading a link-shared folder needs a Google API key (restricted to the site and to the Drive API); the deploy reads it from the repository variable `GOOGLE_API_KEY`, or each person can paste one in Settings. See `src/data/driveFolder.ts`.
- Rules reminders link to the Codex at sorcerytcg.com/codex instead of restating rulings.
- Settings → Official rules links to the official rulebook PDF ([December 2025](https://drive.google.com/file/d/1sgQo0xf0N2teIR0zlyl91g9j6LVncZnr/view), hosted by Erik's Curiosa on Google Drive; the current link is always on their [How to Play](https://www.sorcerytcg.com/how-to-play) page).
- The app ships with no cards. Official precon decks are bundled as card names and counts only (`src/data/officialDecks.ts`) and become playable after Card Sync. Placeholder cards exist only as test fixtures in `tests/fixtures/`.

## Layout

- `src/engine/` rules engine, no UI dependencies (`rules.ts`, `cards.ts`, `phrases.ts` card-text reader, `types.ts`)
- `src/ai/` Easy / Medium / Hard opponent
- `src/tutorial/` the story tutorial ("The Sparring Circle"): lessons, stacked Beta Sparkmage and Flamecaller decks, the rival's script; `src/ui/Story.tsx` shows it
- `src/data/` card sync, art sync, decks, official precon lists
- `src/net/` online play (moves only)
- `src/feedback/` wishlist + problem reports
- `src/ui/` React table; `CastModal.tsx` is the spell-casting pop-up for card abilities and the hand tools
- `tests/` vitest; `tests/fixtures/practiceSet.ts` holds made-up cards used only by tests; `node tests/arena.mjs` pits the AI tiers against each other
- `docs/HANDOFF.md` how the pieces fit, what is verified, and what is open
- `docs/RULES_COVERAGE.md` what the engine enforces and what is simplified
- `src/cloud/` sign-in, access list, saved data across devices (Supabase project `sorcery-practice-table`)
- `supabase/migrations/` the database tables and access rules, as applied
- `.github/workflows/pages.yml` builds and publishes to GitHub Pages on every push to `main`
