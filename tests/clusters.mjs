// Rule-cluster test coverage: node tests/clusters.mjs <cards.json> [ledger.json]. Not part of `npm test`.
// Every effect the reader makes carries the name of the rule (cluster) that read it, e.g. "cond+bare-keyword".
// A cluster counts as tested when some wording in the test files is read by it. With a ledger, each card's status
// is set from that and from self-play: tested = automated, every cluster tested, used in self-play at least once;
// done = tested, used at least 3 times, and no anomalies.
import { createServer } from 'vite'; import fs from 'fs';
const [cardsFile, ledgerFile] = process.argv.slice(2);
const v = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const E = await v.ssrLoadModule('/src/engine/index.ts');
const { cards } = E.normalizeApiCards(JSON.parse(fs.readFileSync(cardsFile, 'utf8')));
const parts = (r) => (r ?? '').split('+').filter(Boolean);
// wordings in the tests: every quoted string, with \n escapes turned into line breaks
const tested = new Set();
for (const f of fs.readdirSync('tests').filter((f) => f.endsWith('.test.ts'))) {
  const src = fs.readFileSync(`tests/${f}`, 'utf8');
  // a '// covers: a, b' comment marks clusters whose tests can't be found from a wording (keyed by card name)
  for (const m of src.matchAll(/\/\/ covers: ([\w, -]+?)(?: \(|$)/gm)) for (const r of m[1].split(/,\s*/)) tested.add(r.trim());
  // every string, short ones included, so that a short string's closing quote never opens a long one
  for (const m of src.matchAll(/'((?:[^'\\\n]|\\.)*)'|`([^`\n]*)`|"((?:[^"\\\n]|\\.)*)"/g)) {
    if ((m[1] ?? m[2] ?? m[3]).length < 12) continue;
    const txt = (m[1] ?? m[2] ?? m[3]).replace(/\\n/g, '\n').replace(/\\'/g, "'");
    // tests name their stand-in cards "Test …": read the wording with that name too, as the card's own name becomes "this"
    const names = ['', ...new Set([...txt.matchAll(/\bTest(?: [A-Z][\w'-]*)+/g), ...txt.matchAll(/\b(?:[A-Z][\w'-]* (?:of |the )?)+Test(?: [A-Z][\w'-]*)+/g)].map((x) => x[0]))]; // "Test Ice", "Wall of Test Ice"
    for (const nm of names) for (const type of ['Minion', 'Magic', 'Artifact', 'Aura', 'Site']) for (const e of E.readRules(type, txt, nm).effects) for (const p of parts(e.rule)) tested.add(p);
  }
}
const all = new Map(); const rep = E.analyzeCards(cards); const status = new Map(rep.cards.map((c) => [c.name, c.status]));
for (const c of cards) for (const e of c.effects) for (const p of parts(e.rule)) all.set(p, (all.get(p) ?? 0) + 1);
const untested = [...all].filter(([p]) => !tested.has(p)).sort((a, b) => b[1] - a[1]);
console.log(`clusters used by cards: ${all.size}, with a test wording: ${[...all.keys()].filter((p) => tested.has(p)).length}`);
console.log('untested clusters, by cards using them:', untested.slice(0, process.env.ALL ? 9999 : 20).map(([p, n]) => `${p} ${n}`).join(', '));
if (ledgerFile) {
  const L = JSON.parse(fs.readFileSync(ledgerFile, 'utf8')); const n = { untested: 0, played: 0, tested: 0, done: 0 };
  for (const c of cards) {
    const l = (L.cards[c.id] ??= { name: c.name, games: 0, used: 0, anomalies: 0, status: 'untested' });
    const st = status.get(c.name); const auto = st === 'auto' || st === 'plain';
    const covered = c.effects.every((e) => parts(e.rule).every((p) => tested.has(p)));
    l.status = auto && covered && l.used >= 3 && !l.anomalies ? 'done' : auto && covered && l.used >= 1 ? 'tested' : l.used > 0 ? 'played' : 'untested';
    n[l.status]++;
  }
  fs.writeFileSync(ledgerFile, JSON.stringify(L)); console.log('ledger statuses:', n);
}
await v.close(); process.exit(0);
