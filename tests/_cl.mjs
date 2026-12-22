// Which cards use given rule clusters: node tests/_cl.mjs <cards.json> cluster1,cluster2 (dev helper, not part of npm test)
import { createServer } from 'vite'; import fs from 'fs';
const v = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const E = await v.ssrLoadModule('/src/engine/index.ts');
const { cards } = E.normalizeApiCards(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
const want = new Set(process.argv[3].split(','));
for (const c of cards) for (const e of c.effects) for (const p of (e.rule ?? '').split('+')) if (want.has(p)) console.log(p, '|', c.name, '|', c.type, '|', JSON.stringify(e).slice(0, 400));
await v.close();
