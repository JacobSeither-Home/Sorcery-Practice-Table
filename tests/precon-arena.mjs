// AI tiers on the official precon decks: node tests/precon-arena.mjs <cards.json> [games] [budgetMs]. Not part of `npm test`.
import { createServer } from 'vite'; import fs from 'fs';
const v = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const E = await v.ssrLoadModule('/src/engine/index.ts');
const { chooseAction } = await v.ssrLoadModule('/src/ai/ai.ts');
const { resolveOfficial } = await v.ssrLoadModule('/src/data/officialDecks.ts');
const pool = {}; for (const c of E.normalizeApiCards(JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))).cards) pool[c.id] = c;
const decks = resolveOfficial(pool).filter((r) => !r.missing.length).map((r) => r.deck);
const games = +(process.argv[3] ?? 6), budget = +(process.argv[4] ?? 60);
console.log(`${decks.length} precons resolved`);
async function match(a, b) {
  let wins = 0, draws = 0, turns = 0;
  for (let g = 0; g < games; g++) {
    const flip = g % 2 === 1; const levels = flip ? [b, a] : [a, b];
    const d0 = decks[(g * 3) % decks.length], d1 = decks[(g * 5 + 1) % decks.length];
    let s = E.createGame(pool, [d0, d1], 500 + g, g % 4 < 2 ? 0 : 1); let n = 0; const end = Date.now() + 60000 * +(process.env.GAME_MIN ?? 3);
    while (s.phase !== 'over' && n++ < 2000 && Date.now() < end) s = E.apply(s, await chooseAction(s, levels[E.decider(s)], budget));
    turns += s.turn; if (s.winner === null || s.winner === undefined) draws++; else if ((s.winner === 0) !== flip) wins++;
  }
  console.log(`${a} vs ${b}: ${a} won ${wins}/${games}, unfinished ${draws}, avg turns ${(turns / games).toFixed(1)}`);
}
const t = Date.now();
// MATCHES=hard-easy,hard-medium runs only those pairings
for (const m of (process.env.MATCHES ?? 'medium-easy,hard-easy,hard-medium').split(',')) { const [a, b] = m.split('-'); await match(a, b); }
console.log('seconds', ((Date.now() - t) / 1000).toFixed(0)); await v.close(); process.exit(0);
