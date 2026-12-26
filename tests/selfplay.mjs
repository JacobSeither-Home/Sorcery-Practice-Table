// Instrumented self-play for the card pass: node tests/selfplay.mjs <cards.json> <ledger.json> [games] [seed] [minutes]
// Builds two-element decks weighted toward the cards the ledger has seen least, plays AI vs AI, checks
// invariants after every action, and writes back per-card counts and anomalies. Not part of `npm test`.
// cards.json is a Card Sync response (never committed); the ledger lives outside the repo.
import { createServer } from 'vite'; import fs from 'fs';
const [cardsFile, ledgerFile, gamesArg, seedArg, minArg] = process.argv.slice(2);
if (!cardsFile || !ledgerFile) { console.error('usage: node tests/selfplay.mjs <cards.json> <ledger.json> [games] [seed] [minutes]'); process.exit(1); }
const v = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const E = await v.ssrLoadModule('/src/engine/index.ts');
const { chooseAction } = await v.ssrLoadModule('/src/ai/ai.ts');
const pool = {}; for (const c of E.normalizeApiCards(JSON.parse(fs.readFileSync(cardsFile, 'utf8'))).cards) pool[c.id] = c;
const ledger = fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile, 'utf8')) : { cards: {}, nights: [] };
// WEIGHTS=<ledger.json>: an earlier ledger whose counts also steer deck building (parallel workers each write their own ledger)
const base = process.env.WEIGHTS && fs.existsSync(process.env.WEIGHTS) ? JSON.parse(fs.readFileSync(process.env.WEIGHTS, 'utf8')).cards : {};
const L = (id) => (ledger.cards[id] ??= { name: pool[id]?.name, games: 0, used: 0, anomalies: 0, status: 'untested' });
const games = +(gamesArg ?? 20); let seed = +(seedArg ?? Date.now() % 100000); const until = Date.now() + 60000 * +(minArg ?? 30);
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const weighted = (a) => { const w = a.map((c) => 1 / (1 + (ledger.cards[c.id]?.games ?? 0) + (base[c.id]?.used ?? 0) * 2 + (base[c.id]?.games ?? 0) * 0.2) ** 2); let t = w.reduce((x, y) => x + y, 0) * rnd(); for (let i = 0; i < a.length; i++) if ((t -= w[i]) <= 0) return a[i]; return a[a.length - 1]; };
const all = Object.values(pool); const EL = ['air', 'earth', 'fire', 'water'];
const fits = (c, els) => EL.every((e) => !c.thresholds[e] || els.includes(e));
function deck() {
  const r0 = rnd(); const drop = pick(EL); const els = r0 < 0.12 ? [...EL] : r0 < 0.35 ? EL.filter((e) => e !== drop) : [pick(EL), pick(EL)]; // some three- and four-element decks, so cards that need three or four elements are dealt too (King Arthur, Armageddon)
  const spells = all.filter((c) => !['Site', 'Avatar'].includes(c.type) && c.category !== 'Token' && fits(c, els));
  const sites = all.filter((c) => c.type === 'Site' && c.category !== 'Token' && fits(c, els));
  return { name: els.join('+'), avatar: weighted(all.filter((c) => c.type === 'Avatar')).id, spellbook: Array.from({ length: 40 }, () => weighted(spells).id), atlas: Array.from({ length: 20 }, () => weighted(sites).id),
    collection: Array.from({ length: 5 }, () => weighted(spells).id) };
}
const anomalies = []; const note = (kind, card, detail, g) => { anomalies.push({ kind, card, detail, game: g }); if (card) { const id = Object.keys(pool).find((k) => pool[k].name === card); if (id) L(id).anomalies++; } };
const dupSeen = new Set();
function invariants(s, a, g) {
  for (const u of Object.values(s.units)) {
    if (!s.inst[u.inst]) throw new Error('unit without a card');
    const d = E.unitCard(s, u);
    if (!s.pending && !u.avatar && d.type === 'Minion' && E.defenseOf(s, u) > 0 && u.damage >= E.defenseOf(s, u) && !u.keeper && !E.has(s, u, "Can't be destroyed")) note('lethal damage left on board', d.name, `damage ${u.damage} vs defense ${E.defenseOf(s, u)} after ${a.t}`, g);
  }
  const seen = new Map();
  for (const u of Object.values(s.units)) { if (seen.has(u.inst) && !dupSeen.has(`${g}:${u.inst}`)) { dupSeen.add(`${g}:${u.inst}`); note('card in two zones', E.cardOf(s, u.inst).name, `two units on the board after ${JSON.stringify(a).slice(0, 200)} :: ${s.log.slice(-8).map((l) => l.text).join(' | ')} :: units ${JSON.stringify(Object.values(s.units).filter((x) => x.inst === u.inst))}`, g); } seen.set(u.inst, 'board'); }
  // a private draw (an Omphalos' own spells: a kept offer) holds the card itself; other offers are permissions on a card that stays in its zone
  for (const o of (s.offers ?? []).filter((x) => x.keep)) { if (seen.has(o.inst) && !dupSeen.has(`${g}:${o.inst}`)) { dupSeen.add(`${g}:${o.inst}`); note('card in two zones', E.cardOf(s, o.inst).name, `${seen.get(o.inst)} and an offer (${o.from}) after ${JSON.stringify(a).slice(0, 160)} :: ${s.log.slice(-8).map((l) => l.text).join(' | ')}`, g); } seen.set(o.inst, `offer (${o.from})`); }
  for (const [p, pl] of s.players.entries()) for (const z of ['hand', 'spellbook', 'atlas', 'cemetery']) for (const i of pl[z]) { if (seen.has(i) && !dupSeen.has(`${g}:${i}`)) { dupSeen.add(`${g}:${i}`); note('card in two zones', E.cardOf(s, i).name, `${seen.get(i)} and p${p}.${z} after ${JSON.stringify(a).slice(0, 160)} :: ${s.log.slice(-6).map((l) => l.text).join(' | ')}${seen.get(i) === 'board' ? ` :: units ${JSON.stringify(Object.values(s.units).filter((u) => u.inst === i))}` : ''}`, g); } seen.set(i, `p${p}.${z}`); }
  for (const pl of s.players) if (!Number.isFinite(pl.life) || !Number.isFinite(pl.mana) || pl.mana < -20) throw new Error('bad life/mana after ' + JSON.stringify(a).slice(0, 200));
}
// A cast that changed nothing on the board or in the players' numbers, apart from paying for it, is worth a look:
// either the spell fizzled for a good reason or its effect never happened. Counted per card, not thrown.
const sig = (s) => JSON.stringify([Object.values(s.units).map((u) => [u.id, u.c, u.r, u.damage, u.tapped, u.mods?.length ?? 0, u.owner, u.inst, !!u.ward, u.follow ? 1 : 0, u.acted ?? 0]), s.sites.map((x) => x && [x.inst, x.owner, JSON.stringify({ ...x, inst: 0, owner: 0 })]), s.perms.map((m) => [m.id, m.c, m.carrier, m.owner, m.inst]), s.offers?.length ?? 0, s.players.map((p) => JSON.stringify({ ...p, hand: 0, spellbook: 0, atlas: 0, cemetery: 0, mana: 0, cast: 0, spent: 0 })), (s.effects ?? s.lasting ?? []).length, Object.keys(s).filter((k) => !['log', 'units', 'sites', 'perms', 'players', 'turn', 'nextId', 'inst', 'cards', 'rng', 'seed', 'hist'].includes(k)).map((k) => [k, JSON.stringify(s[k])?.length]),
  s.players.map((p) => [p.life, p.hand.length, p.spellbook.length, p.atlas.length, p.cemetery.length]), s.ongoing?.length ?? 0, s.queue?.length ?? 0, !!s.pending]);
const effectSeen = (a0, a1, act, g) => {
  const d = E.cardOf(a0, act.inst); if (d.type !== 'Magic' || !d.effects.some((e) => e.on === 'cast' && e.op !== 'manual') || d.effects.some((e) => e.on === 'cast' && e.op === 'mana')) return; // mana gained isn't in the signature (paying changes it too)
  const p = E.actor(a0); const b = structuredClone({ ...a0, log: [] }); // what paying alone would do: the card from hand to cemetery
  b.players[p].hand = b.players[p].hand.filter((i) => i !== act.inst); b.players[p].cemetery = [...b.players[p].cemetery, act.inst];
  if (sig(b) === sig(a1)) note('spell changed nothing', d.name, `turn ${a0.turn}: ${a1.log.slice(-2).map((l) => l.text).join(' | ')}`, g);
  const th = E.thresholdOf(a0, p); if (E.ELEMENTS.some((el) => th[el] < (d.thresholds[el] ?? 0)) && !d.effects.some((e) => e.costMod?.noThreshold) && !(act.caster ? [a0.units[act.caster]] : [undefined, ...Object.values(a0.units).filter((u) => u.owner === p)]).some((u) => E.spellTerms(a0, p, d, act.at ?? act.c, u).noThreshold) && !(a0.offers ?? []).some((o) => o.inst === act.inst && (o.noThreshold || o.free))) { note('cast without threshold', d.name, `have ${JSON.stringify(th)}`, g); if (process.env.DUMP) fs.writeFileSync('/tmp/thdump-' + seedArg + '.json', JSON.stringify({ act, s: a0 })); }
};
let played = 0, finished = 0, stuck = 0, errors = 0; const t0 = Date.now();
for (let g = 0; g < games && Date.now() < until; g++) {
  const decks = [deck(), deck()]; const inDeck = new Set(decks.flatMap((d) => [d.avatar, ...d.spellbook, ...d.atlas, ...d.collection]));
  for (const id of inDeck) L(id).games++;
  let s = E.createGame(pool, decks, seed + g); let n = 0, last = null; played++; const gEnd = Date.now() + 120000;
  try {
    while (s.phase !== 'over' && n++ < 1500 && Date.now() < gEnd) {
      const ta = Date.now();
      const a = await chooseAction(s, n % 3 ? 'easy' : 'medium', 15); last = a;
      if (Date.now() - ta > 3000) { if (process.env.DUMP && Date.now() - ta > 5000) fs.writeFileSync('/tmp/slow-' + seedArg + '.json', JSON.stringify(s)); const tl = Date.now(); const nl = E.legalActions(s).length; note('slow AI choice', null, `${Date.now() - ta} ms (listing ${nl} options takes ${Date.now() - tl} ms), turn ${s.turn}, hand ${s.players[E.actor(s)].hand.map((i) => E.cardOf(s, i).name).join(', ')}`, g); }
      if (!a) throw new Error(`no legal action (phase ${s.phase}, queue ${s.queue?.length ?? 0}, pending ${!!s.pending})`);
      const inst = a.t === 'cast' ? a.inst : a.t === 'ability' ? E.sourceOf(s, a.src)?.inst : a.t === 'trigger' ? s.queue?.[0]?.inst : a.t === 'respond' ? (a.evade?.inst ?? a.boost?.inst ?? null) : null; // a spell cast in answer to an attack counts too (Dodge Roll, Valor)
      if (inst) L(s.inst[inst]).used++;
      // a site is used when played; an Avatar when its "Tap → Play or draw a site" is
      if (a.t === 'playSite') L(s.inst[a.inst]).used++;
      if (a.t === 'playSite' || a.t === 'drawSite') { const av = s.units[s.players[E.actor(s)].avatar]; if (av) L(s.inst[av.inst]).used++; }
      const before = s; try { s = E.apply(s, a); } catch (err) { if (process.env.DUMP) fs.writeFileSync('/tmp/err-' + seedArg + '-' + g + '.json', JSON.stringify({ s: before, a, stack: String(err.stack).split('\n').slice(0, 8) })); throw err; } invariants(s, a, g);
      for (const k of [...Object.values(s.units).map((u) => u.inst), ...s.perms.map((m) => m.inst)]) { const cid = s.inst[k]; if (pool[cid]?.category === 'Token' && !inDeck.has(cid)) { inDeck.add(cid); L(cid).games++; L(cid).used++; } } // a token is dealt, and used, when it appears
      if (a.t === 'cast') effectSeen(before, s, a, g);
    }
    console.error(`game ${g}: ${s.phase === 'over' ? 'over' : 'unfinished'} turn ${s.turn} actions ${n} ${Math.round((Date.now() - gEnd + 120000) / 1000)}s`);
    if (s.phase === 'over') finished++; else { stuck++; note('unfinished game', null, `turn ${s.turn}, phase ${s.phase}, last ${s.log.slice(-2).map((l) => l.text).join(' | ')}`, g); }
  } catch (e) {
    errors++; let nm = ''; if (process.env.DUMP && !fs.existsSync('/tmp/err-' + seedArg + '-' + g + '.json')) fs.writeFileSync('/tmp/err-' + seedArg + '-' + g + '.json', JSON.stringify({ s, a: last, outside: true, stack: String(e.stack).split('\n').slice(0, 12) }));
    try { nm = last?.t === 'cast' ? E.cardOf(s, last.inst).name : last?.t === 'ability' ? E.cardOf(s, E.sourceOf(s, last.src).inst).name : last?.t === 'trigger' ? E.cardOf(s, s.queue[0].inst).name : ''; } catch {}
    console.error(`game ${g}: ERROR ${nm} ${e.message.slice(0, 120)}`);
    note('engine error', nm || null, `${e.message} :: ${(JSON.stringify(last) ?? "").slice(0, 200)} :: ${s.log.slice(-2).map((l) => l.text).join(' | ')}`, g);
  }
}
for (const [id, c] of Object.entries(ledger.cards)) if (c.status === 'untested' && c.used > 0) c.status = 'played';
const summary = { at: new Date().toISOString(), played, finished, unfinished: stuck, errors, anomalies: anomalies.length, seconds: Math.round((Date.now() - t0) / 1000), cardsSeen: Object.values(ledger.cards).filter((c) => c.games > 0).length, cardsUsed: Object.values(ledger.cards).filter((c) => c.used > 0).length, pool: all.length };
(ledger.runs ??= []).push(summary);
fs.writeFileSync(ledgerFile, JSON.stringify(ledger));
fs.writeFileSync(ledgerFile.replace(/\.json$/, '') + '-anomalies.json', JSON.stringify(anomalies, null, 1));
console.log(summary);
const byKind = {}; for (const a of anomalies) { const k = `${a.kind} | ${a.card ?? ''}`; byKind[k] = (byKind[k] ?? 0) + 1; }
for (const [k, n] of Object.entries(byKind).sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`${n}× ${k}`);
await v.close();
