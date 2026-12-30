// The spell-casting pop-up. It opens when a card with rules text is played, when the player uses an
// activated ability (Tap → …), and when a triggered ability (Deathrite, start of turn …) needs a decision.
// It lists what the card will do, collects the choices (targets, X, which deck), plays a casting
// animation, then sends one action to the engine. Sentences the engine does not automate get a
// second step: the hand tools, which change life, mana, cards and units through logged manual actions.
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, Reorder, motion, useDragControls } from 'motion/react';
import {
  type Action, type CardDef, type Choice, type Effect, type GameState, type Loc, type PlayerId, type Source, type Trigger,
  type ManualOp, type Unit, transformCardOk, stepPath, isDocument, roadCells, siteSwapCells, buryCells, pullLine, arkKeeps, accordOk, knightCells, nearby, sitesOf, power, isWater, KEYWORDS, KEYWORD_HELP, RULE_TERMS, actor, decider, codexUrl, auraArea, auraSteps, cardOf, casterOrigins, castersFor, cellsFor, pickOptions, projectileCandidates, shotDirs, siteMoveCells, chainBase, chainNext, objectsFor, displaceCells, permCells, orthAdjacent, cell, teleportCells, forwardCells, check, effectsOn, graveSources, needsChoice, other, sourceOf, targetsFor, unitCard, xy,
} from '../engine';
import { type Game, useStore } from '../store';
import { CardFace, clearZoom, hoverProps, mainElement } from './CardFace';
import { TRIGGER_SHORT, describe } from './abilityText';
import { usePace } from './pace';
import { HowItWorks } from './Explain';
import { GRIDS, gridSquares } from '../data/grids';
import { focusCells, useBoardPick } from './boardPick';

export type CastReq =
  /** at / unit: where a magic was dropped on the realm: preselects that location and that unit as its choices */
  | { k: 'cast'; inst: string; c?: number; bearer?: string; at?: number; unit?: string }
  | { k: 'ability'; src: Source; fx: number }
  | { k: 'trigger'; id: string }
  /** after an action: only the hand tools for the sentences that were not automated */
  | { k: 'hand'; inst: string; lines: string[]; title: string };

/** A copy of a list with the item at n moved d places (−1 left, +1 right), kept inside the list. */
/** "Tap" on a touch screen, "Click" with a mouse. */
const tapWord = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click';
const shift = <T,>(xs: T[], n: number, d: number): T[] => { const m = n + d; if (m < 0 || m >= xs.length) return xs; const out = xs.slice(); [out[n], out[m]] = [out[m], out[n]]; return out; };

/** One card in a deck-order list: drag the card itself, or tap the arrows under it when dragging is awkward
 *  (small phone screens, a trackpad). The drag starts only from the card, so the arrows stay tappable. */
function OrderCard({ k, card, n, count, onMove }: { k: string; card: CardDef; n: number; count: number; onMove: (d: -1 | 1) => void }) {
  const drag = useDragControls();
  return (
    <Reorder.Item as="div" value={k} className="look-card drag" dragListener={false} dragControls={drag} whileDrag={{ scale: 1.06, zIndex: 5 }} {...hoverProps(card)}>
      <span className="ord">{n === 0 ? 'Top' : n === count - 1 ? `${n + 1} (last of these)` : n + 1}</span>
      <div className="grab" onPointerDown={(e) => drag.start(e)}><CardFace card={card} size="md" /></div>
      <span className="ord-arrows">
        <button type="button" disabled={n === 0} onClick={() => onMove(-1)} aria-label={`Move ${card.name} toward the top of the deck`} data-tip="Toward the top (drawn sooner)">◀</button>
        <button type="button" disabled={n === count - 1} onClick={() => onMove(1)} aria-label={`Move ${card.name} deeper in the deck`} data-tip="Deeper (drawn later)">▶</button>
      </span>
    </Reorder.Item>);
}

/** The squares in a straight line from a square, for lighting up a projectile's path. */
const lineFrom = (c0: number | undefined, [dx, dy]: [number, number]) => { if (c0 === undefined) return []; const out: number[] = []; let [x, y] = xy(c0); for (;;) { x += dx; y += dy; const c = cell(x, y); if (c < 0) break; out.push(c); } return out; };
const sq = (c: number) => `${'ABCDE'[xy(c)[0]]}${4 - xy(c)[1]}`;

/** The squares a line lets the player choose on the board, or null when the line does not choose a square there. */
function locCells(s: GameState, pl: Plan, i: number, c?: Choice): number[] | null {
  const e = pl.d.effects[i];
  if (c?.skip) return null;
  if (e.who === 'atTarget' && !e.refCell) return cellsFor(s, pl.d, i, pl.origins, pl.p);
  if (e.op === 'moveSite' && pl.origins[0]) return siteMoveCells(s, pl.origins[0].c);
  if (e.op === 'displace') return c?.target || c?.perm ? displaceCells(s, c) : null;
  if (e.op === 'teleport' && (c?.target || e.who === 'self') && (!e.dest || ['nearby', 'site', 'adjacent', 'toward', 'away', 'closestEvil'].includes(e.dest))) {
    const mover = c?.target ? s.units[c.target] : pl.self ? s.units[pl.self] : undefined; return teleportCells(s, e, mover, pl.origins[0]);
  }
  return null;
}

interface Plan { d: CardDef; p: PlayerId; on: Trigger; idx: number[]; origins: Loc[]; self?: string; verb: string; title: string }
function plan(s: GameState, req: CastReq): Plan | null {
  if (req.k === 'cast') {
    if (!s.inst[req.inst]) return null;
    const d = cardOf(s, req.inst); const p = Number(req.inst[0]) as PlayerId; const on: Trigger = d.type === 'Magic' ? 'cast' : 'genesis';
    const verb = d.type === 'Magic' ? 'Cast' : d.type === 'Minion' ? 'Summon' : 'Conjure';
    return { d, p, on, idx: effectsOn(d, on), origins: d.type === 'Magic' ? castersFor(s, p, d).map((u) => ({ c: u.c, r: u.r })) : [{ c: req.c ?? 0, r: 'surface' }], verb, title: `${verb} ${d.name}${req.bearer && s.units[req.bearer] && d.type === 'Artifact' && !effectsOn(d, on).some((i) => d.effects[i].who === 'target') ? ` into ${unitCard(s, s.units[req.bearer]).name}'s hands` : req.c !== undefined && d.type !== 'Magic' ? ` at ${sq(req.c)}` : ''}` };
  }
  if (req.k === 'ability') {
    const src = sourceOf(s, req.src); if (!src) return null;
    const d = cardOf(s, src.inst); const e = d.effects[req.fx]; if (!e) return null;
    return { d, p: src.owner, on: e.on, idx: effectsOn(d, e.on, req.fx), origins: [src.loc], self: src.unit?.id, verb: e.on === 'tap' ? 'Tap and invoke' : 'Invoke', title: `${d.name}: ${TRIGGER_SHORT[e.on]} ability` };
  }
  if (req.k === 'trigger') {
    const q = s.queue?.find((x) => x.id === req.id); if (!q) return null;
    const d = cardOf(s, q.inst); const on = d.effects[q.fx[0]].on;
    return { d, p: q.by, on, idx: q.fx, origins: q.loc ? [q.loc] : casterOrigins(s, q.by), self: q.src && 'unit' in q.src ? q.src.unit : undefined, verb: 'Resolve', title: `${d.name}: ${TRIGGER_SHORT[on]}` };
  }
  const d = cardOf(s, req.inst);
  return { d, p: Number(req.inst[0]) as PlayerId, on: 'cast', idx: [], origins: [], verb: '', title: req.title };
}

export function CastModal({ g, req, close, focus }: { g: Game; req: CastReq; close: (next?: CastReq) => void; focus: (unit: string | null) => void }) {
  const s = g.state; const act = useStore((st) => st.act); const toast = useStore((st) => st.toast); const pace = usePace();
  const pl0 = useMemo(() => plan(s, req), [req]); // fixed when the pop-up opens; the state moves on under it
  // rulebook p17: a spell is cast by one of your spellcasters, from where it stands
  const casters = useMemo(() => (req.k === 'cast' && pl0 ? castersFor(s, pl0.p, pl0.d) : []), [pl0]);
  const [caster, setCaster] = useState<string | undefined>();
  const pl = useMemo(() => { const u = caster ? s.units[caster] : undefined; return pl0 && u && pl0.d.type === 'Magic' ? { ...pl0, origins: [{ c: u.c, r: u.r }] } : pl0; }, [pl0, caster]);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [phase, setPhase] = useState<'choose' | 'casting'>('choose');
  const [why, setWhy] = useState(''); const [whyKw, setWhyKw] = useState<string | undefined>();
  // choosing a square on the board: the pop-up steps aside while the squares glow
  const owned = useRef(new Set<number>()); // the board picks this pop-up started
  const [picking, setPicking] = useState<number | null>(null); const [declined, setDeclined] = useState<number[]>([]); const [ready, setReady] = useState(false);
  // choosing units (or several squares) on the board for one list on the card: its key, e.g. '2:target'
  const [field, setField] = useState<string | null>(null); const [declinedF, setDeclinedF] = useState<string[]>([]);
  const boardLabel = useBoardPick((b) => b.label); const boardMulti = useBoardPick((b) => b.multi); const boardUnits = useBoardPick((b) => !!b.units); const boardCount = useBoardPick((b) => (b.units ?? b.cells ?? []).length);
  useEffect(() => { if (!pl) close(); }, [pl]);
  // pick the only possible target and sensible defaults straight away
  useEffect(() => {
    if (!pl || req.k === 'hand') return;
    const c: Choice[] = [];
    for (const i of pl.idx) {
      const e = pl.d.effects[i];
      if (e.who === 'target' && !e.ref) { const t = targetsFor(s, pl.p, pl.d, i, pl.origins, pl.self); if (t.length === 1) c[i] = { target: t[0] }; else if (req.k === 'cast' && req.unit && t.includes(req.unit)) c[i] = { target: req.unit }; }
      // dropped on a square: that is the target location (and its unit, when the spell picks one there)
      if (req.k === 'cast' && req.at !== undefined && e.who === 'atTarget' && !e.refCell && cellsFor(s, pl.d, i, pl.origins, pl.p).includes(req.at)) c[i] = { ...(c[i] ?? {}), cell: req.at };
      const sh = req.k === 'trigger' ? s.queue?.find((x) => x.id === req.id)?.shots : undefined; // a later projectile of a multi-shot keeps the shot's direction
      if (e.op === 'shoot') { const dirs = sh ? [sh.dir] : shotDirs(s, pl.p, pl.origins[0] ?? { c: 0, r: 'surface' }); if (dirs.length === 1) c[i] = { ...(c[i] ?? {}), dir: dirs[0] }; }
      if (e.x) c[i] = { ...(c[i] ?? {}), n: 1 };
      if (e.op === 'draw' && !e.deck) c[i] = { ...(c[i] ?? {}), deck: 'spellbook' };
      if (e.op === 'playSiteHand') { // "Play or draw a site": with no site in hand, or nowhere to put one, it starts on "draw"
        const sites = s.players[pl.p].hand.filter((x) => cardOf(s, x).type === 'Site');
        c[i] = sites.length && cellsFor(s, pl.d, i, pl.origins, pl.p).length ? { ...(c[i] ?? {}), alt: 0, ...(sites.length === 1 ? { card: sites[0] } : {}) } : { ...(c[i] ?? {}), alt: 1 };
      }
    }
    for (const i of pl.idx) { const cl = locCells(s, pl, i, c[i]); if (cl?.length === 1 && c[i]?.cell === undefined) c[i] = { ...(c[i] ?? {}), cell: cl[0] }; }
    setChoices(c); setReady(true);
  }, [pl]);
  const mine0 = req.k === 'hand' || g.mode === 'hotseat' || decider(s) === g.local;
  // the next line that still needs a square goes straight to the board
  useEffect(() => {
    if (!pl || !ready || !mine0 || req.k === 'hand' || phase !== 'choose' || picking !== null || field !== null) return;
    for (const i of pl.idx) {
      const e = pl.d.effects[i]; if (e.alt && (choices[e.alt.at]?.alt ?? 0) !== e.alt.opt) continue;
      if (!declined.includes(i) && choices[i]?.cell === undefined) { const cl = locCells(s, pl, i, choices[i]); if (cl && cl.length > 1) { setPicking(i); return; } }
    }
  }, [ready, choices, declined, declinedF, picking, field, phase]);
  useEffect(() => {
    if (picking === null || !pl) { useBoardPick.getState().clear(owned.current); return; }
    const i = picking; const cl = locCells(s, pl, i, choices[i]) ?? []; clearZoom();
    owned.current.add(useBoardPick.getState().start(cl, `${pl.d.name}: ${describe(pl.d.effects[i])}`,
      (c) => { setChoices((cs) => { const n = cs.slice(); n[i] = { ...(n[i] ?? {}), cell: c }; return n; }); setPicking(null); },
      () => { setDeclined((d) => [...d, i]); setPicking(null); }));
  }, [picking]);
  useEffect(() => () => { useBoardPick.getState().clear(owned.current); focusCells([]); }, []);
  if (!pl) return null;
  const { d } = pl; const el = mainElement(d);
  const set = (i: number, p: Partial<Choice>) => setChoices((c) => { const n = c.slice(); n[i] = { ...(n[i] ?? {}), ...p }; return n; });
  const manualLines = req.k === 'hand' ? req.lines : pl.idx.filter((i) => d.effects[i].op === 'manual').map((i) => d.effects[i].text ?? '');
  const others = req.k === 'cast' && d.type !== 'Magic' ? d.effects.filter((e) => e.on !== pl.on) : [];

  const action = (): Action | null => {
    const ch = choices.length ? choices : undefined;
    if (req.k === 'cast') return { t: 'cast', inst: req.inst, ...(caster ? { caster } : {}), ...(req.c !== undefined ? { c: req.c } : {}), ...(req.bearer && !pl.idx.some((i) => d.effects[i].who === 'target') ? { target: req.bearer } : {}), ...(ch ? { choices: ch } : {}) };
    if (req.k === 'ability') return { t: 'ability', src: req.src, fx: req.fx, ...(ch ? { choices: ch } : {}) };
    if (req.k === 'trigger') return { t: 'trigger', id: req.id, ...(ch ? { choices: ch } : {}) };
    return null;
  };
  const go = () => {
    const a = action(); if (!a) return;
    const r = check(s, a); if (!r.ok) { setWhy(r.reason); setWhyKw(r.keyword); return; }
    setPhase('casting'); focus(null);
    setTimeout(() => {
      if (!act(a)) { setPhase('choose'); return; }
      close(manualLines.length ? { k: 'hand', inst: req.k === 'cast' ? req.inst : (req.k === 'ability' ? sourceOf(s, req.src)!.inst : s.queue!.find((x) => x.id === (req as { id: string }).id)!.inst), lines: manualLines, title: `${d.name}: resolve by hand` } : undefined);
    }, useStore.getState().settings.reduceMotion ? 0 : 900 * pace);
  };
  const skip = () => { if (act({ t: 'trigger', skip: true })) close(); };
  const mine = req.k === 'hand' || g.mode === 'hotseat' || decider(s) === g.local;
  // with something to choose, the pop-up sits at the side so the board stays in view (and lights up what is pointed at)
  // Codex "May and Can": an effect is optional only when it says "may" or "can". A triggered ability that doesn't can still pass when it has nothing to act on
  const allMay = pl.idx.every((i) => d.effects[i].optional || d.effects[i].op === 'manual');
  const stuck = pl.idx.some((i) => { const e = d.effects[i]; if (e.optional) return false;
    if (e.who === 'target' && !e.ref) return !targetsFor(s, pl.p, d, i, pl.origins, pl.self).length;
    if (e.who === 'object') { const o = objectsFor(s, pl.p, d, i, pl.origins, pl.self); return !o.units.length && !o.perms.length; }
    if (e.who === 'atTarget' && !e.refCell) return !cellsFor(s, d, i, pl.origins).length; return false; });
  const canPass = allMay || stuck;
  const docked = req.k !== 'hand' && (casters.length > 1 || pl.idx.some((i) => needsChoice(d.effects[i])));

  return (
    <motion.div className={`spell-veil el-${el} ${phase} ${picking !== null || field !== null ? 'picking' : ''} ${docked ? 'docked' : ''}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 * pace }}
      onClick={() => !docked && req.k !== 'trigger' && phase === 'choose' && close()} style={{ '--sp': `var(--${el}, var(--brass))` } as React.CSSProperties}>
      {picking !== null && <div className="pick-bar" role="status" onClick={(e) => e.stopPropagation()}>
        <span><b>Choose a square on the board.</b> {pl.d.name}: {describe(d.effects[picking])}</span>
        <button onClick={() => { setDeclined((x) => [...x, picking]); setPicking(null); }}>Back to the card</button>
        <button onClick={() => { setPicking(null); close(); }}>Cancel</button>
      </div>}
      {field !== null && picking === null && <div className="pick-bar" role="status" onClick={(e) => e.stopPropagation()}>
        <span><b>{boardMulti ? `${tapWord} the glowing ${boardUnits ? 'units' : 'squares'} to choose them; ${tapWord.toLowerCase()} again to undo.` : `Choose one of the ${boardCount} glowing ${boardUnits ? 'units' : 'squares'}.`}</b> {boardLabel}</span>
        <button className={boardMulti ? 'primary' : ''} onClick={() => { setDeclinedF((x) => [...x, field]); setField(null); }}>{boardMulti ? 'Done' : 'Back to the card'}</button>
        <button onClick={() => { setField(null); close(); }}>Cancel</button>
      </div>}
      <div className="spell-sigil" aria-hidden><Sigil /></div>
      <motion.div className="spell-card" role="dialog" aria-label={pl.title} onClick={(e) => e.stopPropagation()}
        initial={{ y: 30, scale: 0.94, opacity: 0 }} animate={phase === 'casting' ? { y: -40, scale: 1.04, opacity: 0 } : { y: 0, scale: 1, opacity: 1 }}
        transition={phase === 'casting' ? { duration: 0.85 * pace, ease: [0.4, 0, 0.2, 1] } : { type: 'spring', stiffness: 260 / pace, damping: 24 }}>
        <div className="spell-art"><CardFace card={d} size="md" /></div>
        <div className="spell-body">
          <h2>{pl.title}</h2>
          {req.k === 'hand' ? <p className="spell-sub">This part of the card is not automated. Use the tools below to carry it out; each change is marked in the log.</p>
            : <p className="spell-sub">{req.k === 'trigger' ? `${TRIGGER_SHORT[pl.on]} ability. Choose, then resolve it or let it pass.` : pl.idx.length ? 'What happens:' : d.rules ? 'Nothing here needs a choice.' : 'This card has no rules text.'}</p>}

          {casters.length > 1 && <BoardField k="caster" s={s} what={`${d.name}: who casts it`} field={field} setField={mine ? setField : undefined} focus={focus} label="Cast by:" units={casters.map((u) => u.id)} picked={caster ? [caster] : []}
            onPick={(id) => setCaster(caster === id ? undefined : (id as string))} none="Not chosen: the table uses your Avatar, or the first spellcaster that can reach your choices." />}
          {req.k !== 'hand' && <ol className="incant">
            {pl.idx.map((i) => <Line key={i} s={s} pl={pl} i={i} e={d.effects[i]} c={choices[i]} all={choices} set={(p) => set(i, p)} focus={focus} pickOnBoard={mine ? () => setPicking(i) : undefined} field={field} setField={mine && phase === 'choose' ? setField : undefined} declined={declinedF} busy={picking !== null} />)}
          </ol>}
          {req.k === 'cast' && (() => { const fi = d.effects.findIndex((e) => e.op === 'castRule' && !!e.feed); if (fi < 0) return null; const f = d.effects[fi].feed!; const c = choices[fi] ?? {};
            const units = Object.values(s.units).filter((u) => !u.avatar && u.owner === pl.p && (f.from.includes('realm') || (f.from.includes('here') && req.c !== undefined && u.c === req.c)));
            const cardsIn = [...(f.from.includes('hand') ? s.players[pl.p].hand : []), ...(f.from.includes('cemetery') ? s.players[pl.p].cemetery : [])].filter((k) => k !== req.inst && cardOf(s, k).type === 'Minion');
            const on = c.units ?? [], onC = c.cards ?? []; const verb = f.how === 'banish' ? 'Banish' : 'Sacrifice';
            return <div className="chips targets"><small>{verb} to pay {f.n} less each:</small>{units.map((u) => <button key={u.id} className={`chip ${on.includes(u.id) ? 'on' : ''}`} onClick={() => set(fi, { units: on.includes(u.id) ? on.filter((x) => x !== u.id) : [...on, u.id] })}>{unitCard(s, u).name}</button>)}
              {cardsIn.map((k) => <button key={k} className={`chip ${onC.includes(k) ? 'on' : ''}`} onClick={() => set(fi, { cards: onC.includes(k) ? onC.filter((x) => x !== k) : [...onC, k] })}>{cardOf(s, k).name}<small> ({s.players[pl.p].hand.includes(k) ? 'hand' : 'cemetery'})</small></button>)}
              {!units.length && !cardsIn.length && <small className="none"> — none</small>}</div>; })()}
          {req.k === 'cast' && (() => { const fi = d.effects.findIndex((e) => e.op === 'castRule' && !!e.orDiscard); if (fi < 0) return null; const on = choices[fi]?.alt === 1;
            return <div className="chips targets"><small>Pay with:</small><button className={`chip ${!on ? 'on' : ''}`} onClick={() => set(fi, { alt: 0 })}>Mana</button><button className={`chip ${on ? 'on' : ''}`} onClick={() => set(fi, { alt: 1 })}>A random card from hand</button></div>; })()}
          {others.length > 0 && <div className="spell-other"><b>Its other abilities</b>{others.map((e, i) => <p key={i}><span className="trig">{TRIGGER_SHORT[e.on]}</span> {describe(e)}{e.op === 'manual' ? <em> (by hand)</em> : ''}</p>)}</div>}
          {manualLines.length > 0 && req.k === 'hand' && <HandTools g={g} lines={manualLines} p={pl.p} />}
          {why && phase === 'choose' && <div className="spell-why" role="alert"><b>Not allowed:</b> {why}
            {whyKw && (KEYWORD_HELP[whyKw] || RULE_TERMS[whyKw]) && <p className="toast-rule"><b>The rule — {whyKw}:</b> {(KEYWORD_HELP[whyKw] ?? RULE_TERMS[whyKw]).text} <a href={codexUrl(whyKw)} target="_blank" rel="noreferrer">Read it in the Codex ↗</a></p>}</div>}
          <HowItWorks card={d} />

          <div className="spell-actions">
            {req.k === 'hand' ? <button className="primary cast-btn" onClick={() => close()}>Done</button> : mine ? <>
              {req.k === 'trigger' ? (canPass ? <button onClick={skip} data-tip={allMay ? 'The card says you may' : 'It has nothing it can do right now'}>Let it pass</button> : null) : <button onClick={() => close()}>Cancel</button>}
              <button className="primary cast-btn" disabled={phase !== 'choose'} onClick={go}><span aria-hidden>✦</span> {pl.verb}</button>
            </> : <p className="spell-sub">Waiting for the other player…</p>}
          </div>
        </div>
      </motion.div>
      <AnimatePresence>{phase === 'casting' && <motion.div className="spell-burst" initial={{ scale: 0.2, opacity: 0.9 }} animate={{ scale: 2.4, opacity: 0 }} transition={{ duration: 0.9 * pace }} aria-hidden />}</AnimatePresence>
    </motion.div>
  );
}

/**
 * A choice of units or squares made on the board instead of from a list: shows what is chosen and a button that
 * lights the options up on the realm (the pop-up steps aside while `field` is this one's key).
 */
function BoardField({ k, s, field, setField, focus, label, what, units, cells, picked, multi, onPick, none, children, auto, declined = [], busy }: {
  k: string; what?: string; auto?: boolean; declined?: string[]; busy?: boolean; s: GameState; field: string | null; setField?: (k: string | null) => void; focus: (u: string | null) => void; label?: string;
  units?: string[]; cells?: number[]; picked: (string | number)[]; multi?: boolean; onPick: (x: string | number) => void; none?: string; children?: ReactNode;
}) {
  const active = field === k; const opts = units ?? cells ?? [];
  const pickRef = useRef(onPick); pickRef.current = onPick;
  // a choice the card needs goes straight to the board (top line first), unless the player stepped back from it
  useEffect(() => { if (auto && setField && !busy && field === null && !picked.length && opts.length > 1 && !declined.includes(k)) setField(k); }, [auto, busy, field, picked.length, opts.length, declined.length]);
  useEffect(() => {
    if (!active || !setField || busy) return;
    const bp = useBoardPick.getState(); const text = what ?? (label ?? '').replace(/:$/, '');
    const after = () => { if (!multi) setField(null); };
    const tok = units ? bp.startUnits(units, text, (id) => { pickRef.current(id); after(); }, () => setField(null), { picked: picked as string[], multi })
      : bp.start(cells ?? [], text, (c) => { pickRef.current(c); after(); }, () => setField(null), { picked: picked as number[], multi });
    return () => useBoardPick.getState().clear(tok);
  }, [active, busy, JSON.stringify(opts), JSON.stringify(picked)]);
  const name = (x: string | number) => typeof x === 'string' ? (s.units[x] ? `${unitCard(s, s.units[x]).name} · ${sq(s.units[x].c)}${s.units[x].r === 'under' ? ' below' : ''}` : '?') : `${sq(x)}${s.sites[x]?.inst ? ' ' + cardOf(s, s.sites[x]!.inst!).name : ''}`;
  if (!opts.length) return null;
  return <div className="chips targets board-field">{label && <small>{label}</small>}
    {picked.length ? picked.map((x) => <span key={String(x)} className={`chip on ${typeof x === 'string' && s.units[x] ? 'p' + s.units[x].owner : ''}`}
      onPointerEnter={() => (typeof x === 'string' ? focus(x) : focusCells([x]))} onPointerLeave={() => { focus(null); focusCells([]); }}>{name(x)}</span>)
      : <small>{none ?? 'Nothing chosen yet.'}</small>}
    {setField && <button className="chip" onClick={() => setField(k)}>{picked.length ? (multi ? 'Change on the board' : 'Change it on the board') : 'Choose on the board'} ({opts.length})</button>}
    {children}</div>;
}

/** One ability line, with whatever choice it needs. */
function Line({ s, pl, i, e, c, all, set, focus, pickOnBoard, field, setField, declined, busy }: { s: GameState; pl: Plan; i: number; e: Effect; c?: Choice; all: Choice[]; set: (p: Partial<Choice>) => void; focus: (u: string | null) => void; pickOnBoard?: () => void; field: string | null; setField?: (k: string | null) => void; declined: string[]; busy: boolean }) {
  const BF = (k: string, p: Omit<Parameters<typeof BoardField>[0], 'k' | 's' | 'field' | 'setField' | 'focus' | 'declined' | 'busy'>) => <BoardField k={`${i}:${k}`} s={s} field={field} setField={setField} focus={focus} declined={declined} busy={busy} what={`${pl.d.name}: ${describe(e)}`} {...p} />;
  const loc = locCells(s, pl, i, c);
  const locName = (cl: number) => { const here = Object.values(s.units).filter((u) => u.c === cl); return here.length ? here.map((u) => unitCard(s, u).name).join(', ') : s.sites[cl]?.inst ? cardOf(s, s.sites[cl]!.inst!).name : s.sites[cl] ? 'Rubble' : 'void'; };
  const targets = e.who === 'target' && !e.ref ? targetsFor(s, pl.p, pl.d, i, pl.origins, pl.self) : [];
  const cells = e.who === 'atTarget' && !e.refCell ? cellsFor(s, pl.d, i, pl.origins, pl.p) : [];
  const q0 = s.queue?.[0]; const shq = pl.verb === 'Resolve' && q0?.shots && q0.by === pl.p && q0.shots.idx === i && cardOf(s, q0.inst).id === pl.d.id ? q0.shots : undefined;
  const dirs = e.op === 'shoot' ? (shq ? [shq.dir] : shotDirs(s, pl.p, pl.origins[0] ?? { c: 0, r: 'surface' })) : [];
  // where each direction's projectile lands: aimed by choosing that square on the board
  const land = new Map<number, [number, number]>();
  if (e.op === 'shoot' && !(e.aimEach && (e.shots ?? 1) > 1) && dirs.length > 1 && pl.origins[0]) for (const dv of dirs) { const u = projectileCandidates(s, pl.p, pl.origins[0], dv[0], dv[1], 9, pl.self)[0]; if (u && !land.has(u.c)) land.set(u.c, dv); }
  const DIR: Record<string, string> = { '0,-1': '↑ Up', '0,1': '↓ Down', '-1,0': '← Left', '1,0': '→ Right' };
  return (
    <li className={e.op === 'manual' ? 'by-hand' : needsChoice(e) ? 'choose' : 'auto'}>
      <span className="glyph" aria-hidden>{e.op === 'manual' ? '✋' : needsChoice(e) ? '◈' : '✓'}</span>
      <div>
        <span className="what" style={c?.skip ? { textDecoration: 'line-through', opacity: 0.6 } : undefined}>{describe(e)}</span>
        {e.alt && e.alt.at === i && (() => { const opts = pl.idx.filter((k) => pl.d.effects[k].alt?.at === i); const pick = c?.alt ?? 0;
          return <span className="xpick">{[0, 1].map((o) => <button key={o} className={pick === o ? 'on' : ''} onClick={() => set({ alt: o })}>{o === 0 ? 'This' : 'Or this'}: {opts.filter((k) => pl.d.effects[k].alt!.opt === o).map((k) => describe(pl.d.effects[k])).join('; ')}</button>)}</span>; })()}
        {e.alt && (all[e.alt.at]?.alt ?? 0) !== e.alt.opt && <small className="none"> — not chosen</small>}
        {e.optional && <button className={`maybe ${c?.skip ? '' : 'on'}`} onClick={() => set({ skip: !c?.skip })} aria-pressed={!c?.skip} data-tip="The card says you may: choose whether this part happens">{c?.skip ? 'Skipped — do it' : 'You may: skip it'}</button>}
        {e.op === 'manual' && <small> — not automated: the hand tools open after it resolves</small>}
        {loc && (loc.length ? <div className="chips targets loc-pick">{c?.cell !== undefined ? <span className="chip on" onPointerEnter={() => focusCells([c.cell!])} onPointerLeave={() => focusCells([])}>{sq(c.cell)}<small> {locName(c.cell)}</small></span> : <small>No square chosen yet.</small>}
          {pickOnBoard && loc.length > 1 && <button className="chip" onClick={pickOnBoard}>{c?.cell !== undefined ? 'Change it on the board' : 'Choose it on the board'}</button>}</div>
          : <small className="none"> — {e.op === 'moveSite' ? 'no void nearby' : e.op === 'teleport' ? 'nowhere to go' : 'no location in range'}</small>)}
        {e.op === 'raise' && (() => { const dead = ([0, 1] as PlayerId[]).flatMap((q) => s.players[q].cemetery.map((x) => ({ q, x }))).filter((o) => cardOf(s, o.x).type === 'Minion');
          return dead.length ? <div className="lookrow many"><small>One of these comes back at random:</small><div className="look-cards">{dead.map((o) => <div key={o.x} className="look-card" {...hoverProps(cardOf(s, o.x))}><CardFace card={cardOf(s, o.x)} size="sm" /><span className="from">{o.q === pl.p ? 'your' : 'their'} cemetery</span></div>)}</div></div> : <small className="none"> — no dead minion in either cemetery</small>; })()}
        {e.op === 'pick' && e.pick && (() => {
          const opts = pickOptions(s, pl.p, pl.d, e); const pk = e.pick!; const chosen = c?.cards ?? [];
          const max = pk.take === 'all' ? opts.length : pk.take;
          const ZONE: Record<string, string> = { spellbook: 'spellbook', atlas: 'atlas', hand: 'hand', cemetery: 'cemetery', collection: 'collection', oppHand: "opponent's hand", oppSpellbook: "opponent's spellbook", anyCemetery: 'cemetery' };
          if (pk.take === 'all') return <small> — {opts.length ? `${opts.length} match${opts.length === 1 ? 'es' : ''}: ${opts.map((o) => s.cards[o.cardId].name).join(', ')}` : 'nothing matches'}</small>;
          if (!opts.length) return <small className="none"> — nothing there matches</small>;
          // Looking at the top of a deck: the cards are laid out in deck order and, when the card says
          // "in any order", can be dragged into a new one. The left end is the top of the deck.
          const fromTop = !!pk.top && opts.every((o) => o.inst);
          const canOrder = fromTop && max === 0 && (pk.rest ?? 'stay') === 'stay' && opts.length > 1;
          if (canOrder) {
            const byKey = new Map(opts.map((o) => [o.key, o]));
            const order = (c?.order?.length === opts.length && c.order.every((k) => byKey.has(k)) ? c.order : opts.map((o) => o.key));
            return <div className="lookrow">
              <small>Drag the cards, or use the arrows under each one, to put them in the order you want them back on the deck.</small>
              <div className="deck-ends"><b>◀ Top of the deck</b><span>drawn first</span><i /><span>drawn later</span><b>Deeper in the deck ▶</b></div>
              <Reorder.Group as="div" axis="x" values={order} onReorder={(v) => set({ order: v as string[] })} className="look-cards">
                {order.map((k, n) => { const cd = s.cards[byKey.get(k)!.cardId]; return (
                  <OrderCard key={k} k={k} card={cd} n={n} count={order.length} onMove={(d) => set({ order: shift(order, n, d) })} />); })}
              </Reorder.Group>
            </div>;
          }
          return <div className={`lookrow ${opts.length > 8 ? 'many' : ''}`}>
            <small>{max === 0 ? 'You see:' : `Choose up to ${max}:`}{fromTop ? ' (left is the top of the deck)' : ''}</small>
            <div className="look-cards">{opts.map((o) => { const on = chosen.includes(o.key); const cd = s.cards[o.cardId];
              return <button key={o.key} className={`look-card ${on ? 'on' : ''}`} aria-pressed={on} disabled={max === 0} {...hoverProps(cd)}
                onClick={() => set({ cards: on ? chosen.filter((k) => k !== o.key) : [...chosen, o.key].slice(-max) })}><CardFace card={cd} size={opts.length > 8 ? 'sm' : 'md'} /><span className="from">{ZONE[o.zone] ?? o.zone}{o.owner !== pl.p ? ' (theirs)' : ''}</span></button>; })}</div>
          </div>;
        })()}
        {e.op === 'playSiteHand' && (c?.alt ?? 0) === 0 && (() => {
          const sites = s.players[pl.p].hand.filter((x) => cardOf(s, x).type === 'Site');
          return sites.length ? <div className={`lookrow ${sites.length > 8 ? 'many' : ''}`}><small>Play which site:</small><div className="look-cards">{sites.map((x) => { const on = c?.card === x;
            return <button key={x} className={`look-card ${on ? 'on' : ''}`} aria-pressed={on} {...hoverProps(cardOf(s, x))} onClick={() => set({ card: x })}><CardFace card={cardOf(s, x)} size={sites.length > 8 ? 'sm' : 'md'} /></button>; })}</div></div> : <small className="none"> — no site in hand: choose to draw one</small>;
        })()}
        {e.op === 'discard' && !e.random && e.who === 'controller' && (() => {
          const hand = s.players[pl.p].hand.filter((x) => (pl.d && x !== (pl as { inst?: string }).inst) && (e.deck === 'atlas' ? cardOf(s, x).type === 'Site' : e.deck === 'spellbook' ? cardOf(s, x).type !== 'Site' : true));
          return hand.length ? <div className={`lookrow ${hand.length > 8 ? 'many' : ''}`}><small>Discard:</small><div className="look-cards">{hand.map((x) => { const on = c?.card === x;
            return <button key={x} className={`look-card ${on ? 'on' : ''}`} aria-pressed={on} {...hoverProps(cardOf(s, x))} onClick={() => set({ card: x })}><CardFace card={cardOf(s, x)} size={hand.length > 8 ? 'sm' : 'md'} /></button>; })}</div></div> : <small className="none"> — nothing to discard</small>;
        })()}
        {e.op === 'scry' && (() => { const top = s.players[pl.p][e.deck ?? 'spellbook'][0]; return top ? <div className="lookrow"><small>Only you see this. It is the top card of your {e.deck ?? 'spellbook'}.</small>
          <div className="look-cards"><div className="look-card" {...hoverProps(cardOf(s, top))}><CardFace card={cardOf(s, top)} size="md" /></div>
            <span className="xpick col"><button className={!c?.bottom ? 'on' : ''} onClick={() => set({ bottom: false })}>▲ Leave it on top</button><button className={c?.bottom ? 'on' : ''} onClick={() => set({ bottom: true })}>▼ Put it on the bottom</button></span></div></div> : <small className="none"> — the deck is empty</small>; })()}
        {e.op === 'chain' && (() => {
          const k = chainBase(pl.d, pl.idx, i); const chosen = c?.chain ?? []; const used = [k !== undefined ? all[k]?.target : undefined, ...chosen];
          const prev = used[used.length - 1]; const next = chainNext(s, pl.p, pl.d, i, prev, used);
          if (!prev) return <small className="none"> — choose the first target above, then add more here</small>;
          // in order: clicking a chosen one takes it and the ones after it back off
          return <>{BF('chain', { label: `Extra targets (${e.pay} mana each)${chosen.length ? `: ${chosen.length} chosen, ${chosen.length * (e.pay ?? 0)} mana` : ''}`, units: [...chosen, ...next.filter((id) => !chosen.includes(id))], picked: chosen, multi: true, none: 'None added.',
            onPick: (id) => set({ chain: chosen.includes(id as string) ? chosen.slice(0, chosen.indexOf(id as string)) : [...chosen, id as string] }) })}
            {!next.length && <small> — no new unit nearby the last one</small>}</>;
        })()}
        {e.op === 'pull' && e.dest !== 'body' && c?.cell !== undefined && (() => { const ok = Object.values(s.units).filter((u) => u.r === 'surface' && orthAdjacent(c.cell!).includes(u.c));
          return ok.length ? BF('pull', { auto: true,  label: 'Pull in:', units: ok.map((u) => u.id), picked: c.target ? [c.target] : [], onPick: (id) => set({ target: id as string }) }) : <small className="none"> — no aboveground unit next to that site</small>; })()}
        {e.op === 'shoot' && e.falloff && c?.dir && pl.origins[0] && (() => { const [x0, y0] = xy(pl.origins[0].c);
          return <div className="chips targets col">{e.falloff.map((dmg, k) => { const cc = cell(x0 + c.dir![0] * k, y0 + c.dir![1] * k); if (cc < 0) return null;
            const there = Object.values(s.units).filter((u) => u.c === cc && u.r === pl.origins[0].r && !(k === 0 && u.owner === pl.p)); if (!there.length) return null;
            const pick = c.chain?.[k] ?? (there.find((u) => u.owner !== pl.p) ?? there[0]).id; const setK = (v: string) => { const ch = [...(c.chain ?? [])]; for (let j = 0; j < e.falloff!.length; j++) ch[j] ??= undefined as unknown as string; ch[k] = v; set({ chain: ch }); };
            return <div key={k}><small>{sq(cc)} — {dmg} damage to:</small> {there.map((u) => <button key={u.id} className={`chip p${u.owner} ${pick === u.id ? 'on' : ''}`} onClick={() => setK(u.id)}>{unitCard(s, u).name}</button>)}<button className={`chip ${pick === '' ? 'on' : ''}`} onClick={() => setK('')}>nobody</button></div>; })}</div>; })()}
        {e.op === 'rollForward' && pl.origins[0] && (() => { const cs = forwardCells({ c: pl.origins[0].c, owner: pl.p }, e.steps ?? 1);
          return <div className="chips targets col">{cs.map((cc, k) => { const there = Object.values(s.units).filter((u) => u.c === cc && u.r === pl.origins[0].r && u.id !== pl.self);
            const pick = c?.chain?.[k] ?? (there.find((u) => u.owner !== pl.p) ?? there[0])?.id; const setK = (v: string) => { const ch = [...(c?.chain ?? [])]; for (let j = 0; j < cs.length; j++) ch[j] ??= undefined as unknown as string; ch[k] = v; set({ chain: ch }); };
            return <div key={k} onPointerEnter={() => focusCells([cc])} onPointerLeave={() => focusCells([])}><small>Step {k + 1}, {sq(cc)} — strikes:</small> {there.length ? <>{there.map((u) => <button key={u.id} className={`chip p${u.owner} ${pick === u.id ? 'on' : ''}`} onClick={() => setK(u.id)} onPointerEnter={() => focus(u.id)} onPointerLeave={() => focus(null)}>{unitCard(s, u).name}</button>)}<button className={`chip ${pick === '' ? 'on' : ''}`} onClick={() => setK('')}>nobody</button></> : <small className="none">nobody there now</small>}</div>; })}
            {!cs.length && <small className="none"> — it is at the far edge: it can't roll forward</small>}</div>; })()}
        {e.op === 'shiftRealm' && <span className="xpick">{([[0, -1], [0, 1]] as [number, number][]).map((dv) => <button key={dv.join()} className={c?.dir?.join() === dv.join() ? 'on' : ''} onClick={() => set({ dir: dv })}>{dv[1] < 0 ? 'North (up the board)' : 'South (down the board)'}</button>)}</span>}
        {e.op === 'slide' && <span className="xpick">{([[-1, 0], [1, 0]] as [number, number][]).map((dv) => <button key={dv.join()} className={c?.dir?.join() === dv.join() ? 'on' : ''} onClick={() => set({ dir: dv })}>{DIR[dv.join()]}</button>)}</span>}
        {e.op === 'wardBoost' && (() => { const ws = Object.values(s.units).filter((u) => u.owner === pl.p && u.ward); const on = c?.chain ?? [];
          return ws.length ? BF('wards', { label: 'Break these Wards (+1 damage each):', units: ws.map((u) => u.id), picked: on, multi: true, none: 'None.', onPick: (id) => set({ chain: on.includes(id as string) ? on.filter((x) => x !== id) : [...on, id as string] }) }) : <small className="none"> — you have no warded units</small>; })()}
        {e.op === 'shoot' && e.aimEach && (e.shots ?? 1) > 1 && c?.dir && <div className="chips targets col">{Array.from({ length: e.shots ?? 1 }, (_, k) => <div key={k}><small>Projectile {k + 1}:</small> {dirs.map((dv) => { const cur = c.dirs?.[k] ?? c.dir!; return <button key={dv.join()} className={`chip ${cur.join() === dv.join() ? 'on' : ''}`} onClick={() => { const ds = Array.from({ length: e.shots ?? 1 }, (_, j) => c.dirs?.[j] ?? c.dir!); ds[k] = dv; set({ dirs: ds }); }}>{DIR[dv.join()]}</button>; })}</div>)}</div>}
        {e.op === 'grid' && GRIDS[e.gridOf ?? ''] && (() => {
          const g = GRIDS[e.gridOf ?? '']!; const D4: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
          const prevCell = pl.idx.slice(0, pl.idx.indexOf(i)).reverse().map((k) => all[k]?.cell).find((x) => x !== undefined);
          const holyWard = pl.d.name === 'Holy Nova' && c?.target ? s.units[c.target] : undefined;
          const anchor = holyWard ? holyWard.c : g.anchor === 'target' ? prevCell : g.anchor === 'edge' || g.anchor === 'impact' ? undefined : pl.origins[0]?.c;
          const dirs = g.arms ? (c?.dirs ?? [[0, -1], [1, 0]] as [number, number][]) : [c?.dir ?? [0, -1] as [number, number]];
          const cellsHit = new Map<number, number>();
          if (anchor !== undefined || g.anchor === 'edge') { const [ax, ay] = anchor !== undefined ? xy(anchor) : [0, 0]; for (const dv of dirs) for (const q of gridSquares(g, { x: ax, y: ay }, dv, !!c?.flip)) { const k = cell(q.x, q.y); cellsHit.set(k, Math.max(cellsHit.get(k) ?? 0, q.n)); } }
          return <div className="gridpick">
            {(g.turn === 'rotate' || g.turn === 'both') && !g.arms && <span className="xpick">{D4.map((dv) => <button key={dv.join()} className={(c?.dir ?? [0, -1]).join() === dv.join() ? 'on' : ''} onClick={() => set({ dir: dv })}>{DIR[dv.join()]}</button>)}</span>}
            {g.arms && Array.from({ length: g.arms }, (_, k) => <span key={k} className="xpick"><small>Direction {k + 1}:</small>{D4.map((dv) => <button key={dv.join()} className={dirs[k]?.join() === dv.join() ? 'on' : ''} onClick={() => { const ds = [...dirs]; ds[k] = dv; set({ dirs: ds }); }}>{DIR[dv.join()]}</button>)}</span>)}
            {(g.turn === 'reflect' || g.turn === 'both') && <span className="xpick">{g.anchor === 'edge' ? <><button className={!c?.flip ? 'on' : ''} onClick={() => set({ flip: false })}>From the left edge</button><button className={c?.flip ? 'on' : ''} onClick={() => set({ flip: true })}>From the right edge</button></> : <button className={c?.flip ? 'on' : ''} onClick={() => set({ flip: !c?.flip })}>Mirror it</button>}</span>}
            {pl.d.name === 'Holy Nova' && (() => { const ws = Object.values(s.units).filter((u) => u.owner === pl.p && u.ward); return ws.length ? BF('nova', { label: 'Break an allied Ward to centre it there instead (optional):', units: ws.map((u) => u.id), picked: c?.target ? [c.target] : [], onPick: (id) => set({ target: c?.target === id ? undefined : id as string }), none: 'Not used.' }) : null; })()}
            {g.anchor === 'impact' ? <small className="none"> — centred where the projectile lands</small> : anchor === undefined && g.anchor !== 'edge' ? <small className="none"> — choose the location above first</small> : (
              <div className="gridprev" aria-label="Squares the area hits" onPointerEnter={() => focusCells([...cellsHit.keys()])} onPointerLeave={() => focusCells([])}>{Array.from({ length: 20 }, (_, k) => <span key={k} className={`${cellsHit.has(k) ? 'hit' : ''} ${k === anchor ? 'anchor' : ''}`}>{cellsHit.get(k) || (k === anchor ? '•' : '')}</span>)}</div>)}
          </div>;
        })()}
        {e.op === 'maw' && <span className="xpick">{([[0, -1], [0, 1], [-1, 0], [1, 0]] as [number, number][]).map((dv) => <button key={dv.join()} className={c?.dir?.join() === dv.join() ? 'on' : ''} onClick={() => set({ dir: dv })}>{DIR[dv.join()]}</button>)}</span>}
        {e.op === 'roll' && <span className="xpick">{([[0, -1], [0, 1], [-1, 0], [1, 0]] as [number, number][]).map((dv) => <button key={dv.join()} className={c?.dir?.join() === dv.join() ? 'on' : ''} onClick={() => set({ dir: dv })}>{DIR[dv.join()]}</button>)}</span>}
        {e.op === 'moveAura' && !c?.skip && pl.origins[0] && <div className="chips targets"><small>Move it to cover:</small>{auraSteps(pl.origins[0].c).map((cl) => { const a = auraArea(cl);
          return <button key={cl} className={`chip ${c?.cell === cl ? 'on' : ''}`} onClick={() => set({ cell: cl })} onPointerEnter={() => focusCells(a)} onPointerLeave={() => focusCells([])} data-tip={`The joint between ${a.map(sq).join(', ')}`}>{sq(a[0])}–{sq(a[3])}<small> {a.map(sq).join(' ')}</small></button>; })}</div>}
        {e.op === 'shoot' && land.size < 2 && (dirs.length ? <span className="xpick">{dirs.map((dv) => <button key={dv.join()} className={c?.dir?.join() === dv.join() ? 'on' : ''} onClick={() => set({ dir: dv, hit: undefined })} onPointerEnter={() => focusCells(lineFrom(pl.origins[0]?.c, dv))} onPointerLeave={() => focusCells([])}>{DIR[dv.join()]}</button>)}</span> : <small className="none"> — nothing in a straight line to hit</small>)}
        {land.size > 1 && (() => { // aim at the square it lands on, on the board
          const at = c?.dir ? [...land].find(([, dv]) => dv.join() === c.dir!.join())?.[0] : undefined;
          return BF('aim', { label: 'Aim at:', what: `${pl.d.name}: where the projectile flies`, cells: [...land.keys()], picked: at !== undefined ? [at] : [], auto: true, onPick: (cl) => set({ dir: land.get(cl as number), hit: undefined }) }); })()}
        {e.op === 'shoot' && !e.pierce && c?.dir && pl.origins[0] && (() => { const there = projectileCandidates(s, pl.p, pl.origins[0], c.dir[0], c.dir[1], 9, pl.self); return there.length > 1
          ? BF('hit', { label: `It lands where ${there.length} units are — you choose which it hits:`, what: `${pl.d.name}: which unit the projectile hits`, units: there.map((u) => u.id), picked: c.hit ? [c.hit] : [], none: `${unitCard(s, there[0]).name} unless you choose`, auto: true, onPick: (id) => set({ hit: id as string }) }) : null; })()}
        {['brawl', 'duel', 'urge', 'tempt', 'joust', 'shatter', 'backstab'].includes(e.op) && (() => {
          const first = c?.target ? s.units[c.target] : undefined;
          const ok = (u: Unit) => u.id !== first?.id && (e.op === 'brawl' ? !!first && u.c === first.c && u.r === first.r && u.id !== pl.self
            : e.op === 'backstab' ? !u.avatar && u.tapped && !!first && (u.c === first.c || orthAdjacent(first.c).includes(u.c))
            : u.owner === pl.p && (!first || e.op === 'urge' || (e.op === 'tempt' ? nearby(u.c).includes(first.c) && u.c !== first.c : u.c === first.c || orthAdjacent(u.c).includes(first.c))));
          const opts = Object.values(s.units).filter(ok); const on = c?.chain?.[0];
          return opts.length ? BF('second', { auto: true,  label: e.op === 'brawl' ? 'It fights:' : e.op === 'backstab' ? 'The tapped minion it strikes:' : 'Your ally:', units: opts.map((u) => u.id), picked: on ? [on] : [], onPick: (id) => set({ chain: [id as string] }) }) : <small className="none"> — choose the first unit, then one in reach of it</small>;
        })()}
        {(e.op === 'pact' || e.op === 'ransom') && <span className="xpick">{(e.op === 'pact' ? ['Sacrifice the caster', 'Lose half your life'] : [`Pay ${e.n ?? 0} life`, 'Let them draw a spell']).map((t, k) => <button key={k} className={c?.alt === k ? 'on' : ''} onClick={() => set({ alt: k })}>{t}</button>)}</span>}
        {e.op === 'goblet' && (() => {
          const m = s.perms.find((x) => cardOf(s, x.inst).id === pl.d.id && pl.origins.some((o) => o.c === (x.carrier && s.units[x.carrier] ? s.units[x.carrier].c : x.c)));
          if (m?.full !== undefined) return <span className="xpick">{[`Empty it: gain ${m.full} mana`, `Empty it: heal ${m.full} life`].map((t, k) => <button key={k} className={c?.alt === k ? 'on' : ''} onClick={() => set({ alt: k })}>{t}</button>)}</span>;
          const here = Object.values(s.units).filter((u) => !u.avatar && u.owner === pl.p && pl.origins.some((o) => o.c === u.c));
          return here.length ? BF('sacrifice', { auto: true,  label: 'Sacrifice to fill it:', units: here.map((u) => u.id), picked: c?.target ? [c.target] : [], onPick: (id) => set({ target: id as string }) }) : <small className="none"> — no minion of yours here</small>;
        })()}
        {e.op === 'harpoon' && (() => { const opts = Object.values(s.units).filter((u) => !u.avatar && pl.origins.some((o) => orthAdjacent(o.c).includes(u.c)) && isWater(s, u.c) && !!s.sites[u.c]?.inst);
          return opts.length ? BF('harpoon', { auto: true,  units: opts.map((u) => u.id), picked: c?.target ? [c.target] : [], onPick: (id) => set({ target: id as string }) }) : <small className="none"> — no minion above or below an adjacent water site</small>; })()}
        {e.op === 'slideUnit' && <span className="xpick">{([[0, -1], [0, 1], [-1, 0], [1, 0]] as [number, number][]).map((dv) => <button key={dv.join()} className={c?.dir?.join() === dv.join() ? 'on' : ''} onClick={() => set({ dir: dv })}>{DIR[dv.join()]}</button>)}</span>}
        {(e.op === 'throwAlly' || e.op === 'fly') && pl.origins[0] && BF('to', { auto: true,  label: 'To:', cells: nearby(pl.origins[0].c).filter((x) => x !== pl.origins[0].c && !!s.sites[x]?.inst), picked: c?.cell !== undefined ? [c.cell] : [], onPick: (x) => set({ cell: x as number }) })}
        {(e.op === 'scorch' || e.op === 'swapTwo' || (e.op === 'link' && e.linkOf === 'pair')) && (() => { const opts = e.op === 'scorch' ? sitesOf(s, pl.p) : e.op === 'swapTwo' ? (pl.origins[0] ? nearby(pl.origins[0].c).filter((x) => !!s.sites[x]?.inst && !Object.values(s.units).some((u) => u.c === x)) : []) : s.sites.flatMap((st, x) => (st?.inst ? [x] : [])); const on = c?.cells ?? [];
          return BF('sites', { auto: e.op !== 'scorch', label: e.op === 'scorch' ? 'Sites to destroy (any number):' : e.op === 'swapTwo' ? 'Two empty sites to swap:' : 'Two sites to join:', cells: opts, picked: on, multi: true,
            onPick: (x) => set({ cells: on.includes(x as number) ? on.filter((y) => y !== x) : e.op === 'scorch' ? [...on, x as number] : [...on, x as number].slice(-2), skip: false }) }); })()}
        {(e.op === 'xera' || e.op === 'legacy' || e.op === 'sphinx') && (() => {
          const mine = s.players[pl.p].cemetery; const all2 = e.op === 'sphinx' ? [...s.players[0].cemetery, ...s.players[1].cemetery].filter((k) => cardOf(s, k).type !== 'Site') : e.op === 'xera' ? mine.filter((k) => cardOf(s, k).type === 'Minion') : mine.filter((k) => cardOf(s, k).rarity === 'Unique');
          const max = e.op === 'xera' ? 3 : e.op === 'sphinx' ? 2 : 99; const on = c?.cards ?? [];
          return <div className="chips targets"><small>{e.op === 'xera' ? 'Three dead minions; the first one chosen returns to hand:' : e.op === 'sphinx' ? 'Two identical spells:' : 'Unique cards to shuffle back:'}</small>
            {all2.length ? all2.map((k) => <button key={k} className={`chip ${on.includes(k) ? 'on' : ''}`} aria-pressed={on.includes(k)} onClick={() => set({ cards: on.includes(k) ? on.filter((y) => y !== k) : [...on, k].slice(-max), skip: false })}>{on.includes(k) ? `${on.indexOf(k) + 1}. ` : ''}{cardOf(s, k).name}</button>) : <small className="none"> — nothing to choose</small>}
            {e.optional && <button className={`chip ${c?.skip ? 'on' : ''}`} onClick={() => set({ skip: true, cards: [] })}>Don't</button>}</div>;
        })()}
        {e.op === 'nameSpell' && (() => { const named = c?.cards?.[0]?.replace(/^card:/, ''); const listId = `names-${i}`;
          return <span className="xpick"><input list={listId} placeholder="Card name" defaultValue={named ? s.cards[named]?.name ?? '' : ''} onChange={(ev) => { const hit = Object.values(s.cards).find((x) => x.type !== 'Site' && x.type !== 'Avatar' && x.name.toLowerCase() === ev.target.value.trim().toLowerCase()); set({ cards: hit ? ['card:' + hit.id] : [] }); }} />
            <datalist id={listId}>{[...new Set(Object.values(s.cards).filter((x) => x.type !== 'Site' && x.type !== 'Avatar').map((x) => x.name))].sort().map((n) => <option key={n} value={n} />)}</datalist>
            <small>{named && s.cards[named] ? ` ✓ ${s.cards[named].name}` : ' — type a card name'}</small></span>; })()}
        {e.op === 'knight' && (() => { const hand = s.players[pl.p].hand.filter((k) => { const cd = cardOf(s, k); return cd.type === 'Minion' && (cd.subtypes.includes('Knight') || /^(Sir|Dame)\b/.test(cd.name)); });
          const spots = [...new Set(Object.values(s.units).filter((u) => u.owner === pl.p && !u.avatar && cardOf(s, u.inst).rarity === 'Ordinary' && unitCard(s, u).subtypes.includes('Mortal')).map((u) => u.c))];
          return <div className="chips targets col"><div className="chips targets"><small>From hand:</small>{hand.length ? hand.map((k) => <button key={k} className={`chip ${c?.cards?.[0] === k ? 'on' : ''}`} onClick={() => set({ cards: [k], skip: false })}>{cardOf(s, k).name}</button>) : <small className="none"> — no Knight, Sir or Dame in hand</small>}</div>
            <div className="chips targets"><small>Where an Ordinary Mortal of yours stands:</small>{spots.length ? spots.map((x) => <button key={x} className={`chip ${c?.cell === x ? 'on' : ''}`} onClick={() => set({ cell: x, skip: false })}>{sq(x)}<small> {locName(x)}</small></button>) : <small className="none"> — none</small>}<button className={`chip ${c?.skip ? 'on' : ''}`} onClick={() => set({ skip: true })}>Don't</button></div></div>; })()}
        {e.op === 'transform' && !e.fromHand && (() => { const hand = s.players[pl.p].hand.filter((k) => transformCardOk(s, pl.d, e, k));
          return <div className="chips targets"><small>Becomes:</small>{hand.length ? hand.map((k) => <button key={k} className={`chip ${c?.card === k ? 'on' : ''}`} onClick={() => set({ card: k })}>{cardOf(s, k).name}<small> ({cardOf(s, k).cost})</small></button>) : <small className="none"> — nothing in hand it can become</small>}</div>; })()}
        {e.op === 'moveWard' && pl.origins[0] && (() => { const near = nearby(pl.origins[0].c);
          const fromU = Object.values(s.units).filter((u) => u.ward && near.includes(u.c)), fromS = near.filter((x) => s.sites[x]?.ward);
          const toU = Object.values(s.units).filter((u) => !u.avatar && !u.ward && near.includes(u.c) && u.id !== c?.target), toS = near.filter((x) => s.sites[x]?.inst && !s.sites[x]!.ward && x !== c?.cell);
          return <div className="chips targets col"><div className="chips targets"><small>The Ward of:</small>{fromU.map((u) => <button key={u.id} className={`chip ${c?.target === u.id ? 'on' : ''}`} onClick={() => set({ target: u.id, cell: undefined, skip: false })}>{unitCard(s, u).name}</button>)}{fromS.map((x) => <button key={x} className={`chip ${c?.cell === x ? 'on' : ''}`} onClick={() => set({ cell: x, target: undefined, skip: false })}>{locName(x)}<small> (site)</small></button>)}{!fromU.length && !fromS.length && <small className="none"> — no Ward nearby</small>}</div>
            <div className="chips targets"><small>Goes to:</small>{toU.map((u) => <button key={u.id} className={`chip ${c?.onto?.unit === u.id ? 'on' : ''}`} onClick={() => set({ onto: { unit: u.id }, skip: false })}>{unitCard(s, u).name}</button>)}{toS.map((x) => <button key={x} className={`chip ${c?.onto?.site === x ? 'on' : ''}`} onClick={() => set({ onto: { site: x }, skip: false })}>{cardOf(s, s.sites[x]!.inst!).name}<small> (site)</small></button>)}<button className={`chip ${c?.skip ? 'on' : ''}`} onClick={() => set({ skip: true })}>Don't</button></div></div>; })()}
        {e.op === 'herd' && c?.cell !== undefined && (() => { const at = c.cell; const foes = Object.values(s.units).filter((u) => u.owner !== pl.p && u.c === at && u.r === 'surface'); const on = c.units ?? [];
          return <div className="chips targets col"><div className="chips targets"><small>Led astray:</small>{foes.map((u) => <button key={u.id} className={`chip ${on.includes(u.id) ? 'on' : ''}`} onClick={() => set({ units: on.includes(u.id) ? on.filter((x) => x !== u.id) : [...on, u.id] })}>{unitCard(s, u).name}</button>)}{!foes.length && <small className="none"> — no enemy there</small>}</div>
            <div className="chips targets"><small>They step to:</small>{orthAdjacent(at).map((x) => <button key={x} className={`chip ${c.to === x ? 'on' : ''}`} onClick={() => set({ to: x })}>{sq(x)}<small> {locName(x)}</small></button>)}</div></div>; })()}
        {e.op === 'burnBook' && (() => { const docs = s.perms.filter((m) => isDocument(s, m.inst)); const mags = ([0, 1] as PlayerId[]).flatMap((q) => s.players[q].cemetery.filter((x) => cardOf(s, x).type === 'Magic').map((x) => ({ q, x })));
          return <div className="chips targets"><small>Banish:</small>{docs.map((m) => <button key={m.id} className={`chip ${c?.perm === m.id ? 'on' : ''}`} onClick={() => set({ perm: m.id, cards: undefined, skip: false })}>{cardOf(s, m.inst).name}</button>)}{mags.map(({ q, x }) => <button key={x} className={`chip ${c?.cards?.[0] === x ? 'on' : ''}`} onClick={() => set({ cards: [x], perm: undefined, skip: false })}>{cardOf(s, x).name}<small> ({q === pl.p ? 'your' : 'their'} cemetery)</small></button>)}<button className={`chip ${c?.skip ? 'on' : ''}`} onClick={() => set({ skip: true })}>Don't</button></div>; })()}
        {e.op === 'camlann' && (() => { const mine = Object.values(s.units).filter((u) => !u.avatar && u.owner === pl.p);
          return mine.length ? BF('keep', { label: 'Keep:', units: mine.map((u) => u.id), picked: c?.target ? [c.target] : [], onPick: (id) => set({ target: id as string }) }) : <small className="none"> — you have no minion to keep</small>; })()}
        {e.op === 'suffer' && (() => { const mine = Object.values(s.units).filter((u) => !u.avatar && u.owner === pl.p); const ps = s.perms.filter((m) => m.owner === pl.p); const on = c?.perms ?? [];
          return <div className="chips targets col"><div className="chips targets"><small>Minion:</small>{mine.map((u) => <button key={u.id} className={`chip ${c?.target === u.id ? 'on' : ''}`} onClick={() => set({ target: c?.target === u.id ? undefined : u.id })}>{unitCard(s, u).name}</button>)}{!mine.length && <small className="none"> — none</small>}</div>
            <div className="chips targets"><small>Artifact and aura:</small>{ps.map((m) => <button key={m.id} className={`chip ${on.includes(m.id) ? 'on' : ''}`} onClick={() => set({ perms: on.includes(m.id) ? on.filter((x) => x !== m.id) : [...on.filter((x) => s.perms.find((y) => y.id === x)?.kind !== m.kind), m.id] })}>{cardOf(s, m.inst).name}<small> ({m.kind})</small></button>)}{!ps.length && <small className="none"> — none</small>}</div></div>; })()}
        {e.op === 'stepEach' && (() => { const allies = Object.values(s.units).filter((u) => u.owner === pl.p); const paths = c?.paths ?? {};
          return <div className="chips targets col">{allies.map((u) => { const path = paths[u.id] ?? []; const end = path.length ? path[path.length - 1] : u.c;
            const next = path.length < (e.steps ?? 2) ? orthAdjacent(end).filter((x) => stepPath(s, u, [...path, x], e.steps ?? 2).length === path.length + 1) : [];
            return <div key={u.id} className="chips targets"><small>{unitCard(s, u).name}{path.length ? `: ${path.map(sq).join(' → ')}` : ''}</small>{next.map((x) => <button key={x} className="chip" onClick={() => set({ paths: { ...paths, [u.id]: [...path, x] } })}>{sq(x)}</button>)}{path.length > 0 && <button className="chip" onClick={() => { const nx = { ...paths }; delete nx[u.id]; set({ paths: nx }); }}>Stay</button>}</div>; })}</div>; })()}
        {e.op === 'assault' && c?.target && s.units[c.target] && (() => { const me = s.units[c.target!]; const sp = c.split ?? {}; const used = Object.values(sp).reduce((a, b) => a + b, 0); const max = power(s, me);
          const near = Object.values(s.units).filter((u) => u.id !== me.id && nearby(me.c).includes(u.c));
          return <div className="chips targets"><small>Damage ({max - used} left):</small>{near.map((u) => <button key={u.id} className={`chip ${sp[u.id] ? 'on' : ''}`} onClick={() => set({ split: { ...sp, [u.id]: used < max ? (sp[u.id] ?? 0) + 1 : 0 } })}>{unitCard(s, u).name}{sp[u.id] ? ` ×${sp[u.id]}` : ''}</button>)}{!near.length && <small className="none"> — no unit near it</small>}</div>; })()}
        {e.op === 'constrict' && pl.origins[0] && (() => { const at = c?.cell ?? pl.origins[0].c; const here = Object.values(s.units).filter((u) => !u.avatar && u.c === at && u.r === pl.origins[0].r && !u.carriedBy && !(pl.self && u.id === pl.self));
          return <div className="chips targets col">{BF('constrict', { label: 'Step to (optional):', cells: orthAdjacent(pl.origins[0].c), picked: c?.cell !== undefined ? [c.cell] : [], onPick: (x) => set({ cell: c?.cell === x ? undefined : x as number, units: [] }) })}
            <div className="chips targets"><small>Constrict:</small>{here.map((u) => <button key={u.id} className={`chip ${c?.units?.[0] === u.id ? 'on' : ''}`} onClick={() => set({ units: [u.id] })}>{unitCard(s, u).name}</button>)}{!here.length && <small className="none"> — no minion there</small>}</div></div>; })()}
        {e.op === 'monsterMorph' && (() => { const mon = s.players[pl.p].hand.filter((k) => { const cd = cardOf(s, k); return cd.type === 'Minion' && cd.subtypes.some((x) => /^monster$/i.test(x)); });
          return <div className="chips targets"><small>New form:</small>{mon.map((k) => <button key={k} className={`chip ${c?.card === k ? 'on' : ''}`} onClick={() => set({ card: c?.card === k ? undefined : k, alt: undefined })}>{cardOf(s, k).name}</button>)}<button className={`chip ${c?.alt === 1 ? 'on' : ''}`} onClick={() => set({ alt: c?.alt === 1 ? undefined : 1, card: undefined })}>Horrible Hybrids</button></div>; })()}
        {e.op === 'evict' && <div className="chips targets col">{BF('evict', { label: 'Water site:', cells: sitesOf(s, pl.p).filter((x) => isWater(s, x)), picked: c?.cell !== undefined ? [c.cell] : [], onPick: (x) => set({ cell: x as number }) })}
          <div className="chips targets"><small>Overflows:</small>{([[0, -1, 'North'], [1, 0, 'East'], [0, 1, 'South'], [-1, 0, 'West']] as const).map(([dx, dy, nm0]) => <button key={nm0} className={`chip ${c?.dir?.[0] === dx && c?.dir?.[1] === dy ? 'on' : ''}`} onClick={() => set({ dir: [dx, dy] })}>{nm0}</button>)}</div></div>}
        {e.op === 'gargoyle' && <div className="chips targets"><small>Become:</small><button className={`chip ${c?.alt !== 1 ? 'on' : ''}`} onClick={() => set({ alt: 0 })}>Airborne</button><button className={`chip ${c?.alt === 1 ? 'on' : ''}`} onClick={() => set({ alt: 1 })}>A Monument</button></div>}
        {e.op === 'deathspeak' && (() => { const dead = ([0, 1] as const).flatMap((q) => s.players[q].cemetery).filter((k) => cardOf(s, k).type === 'Minion');
          return <div className="chips targets"><small>Echo the Genesis of:</small>{dead.map((k) => <button key={k} className={`chip ${c?.cards?.[0] === k ? 'on' : ''}`} onClick={() => set({ cards: [k] })}>{cardOf(s, k).name}</button>)}{!dead.length && <small className="none"> — no dead minion</small>}</div>; })()}
        {e.op === 'archimago' && (() => { const mags = s.players[pl.p].cemetery.filter((k) => cardOf(s, k).type === 'Magic'); const on = c?.cards ?? [];
          return <div className="chips targets"><small>Banish three (the first is copied):</small>{mags.map((k) => <button key={k} className={`chip ${on.includes(k) ? 'on' : ''}`} onClick={() => set({ cards: on.includes(k) ? on.filter((x) => x !== k) : [...on, k].slice(0, e.n ?? 3) })}>{on.indexOf(k) === 0 ? '★ ' : ''}{cardOf(s, k).name}</button>)}{mags.length < (e.n ?? 3) && <small className="none"> — fewer than three magics in your cemetery</small>}</div>; })()}
        {e.op === 'pullApart' && <div className="chips targets col"><div className="chips targets"><small>Pull toward:</small>{([[0, -1, 'North'], [1, 0, 'East'], [0, 1, 'South'], [-1, 0, 'West']] as const).map(([dx, dy, nm0]) => <button key={nm0} className={`chip ${c?.dir?.[0] === dx && c?.dir?.[1] === dy ? 'on' : ''}`} onClick={() => set({ dir: [dx, dy], cell: undefined })}>{nm0}</button>)}</div>
          {c?.dir && BF('pullApart', { label: 'Rift opens at:', cells: Array.from({ length: 20 }, (_, k) => k).filter((k) => !!pullLine(s, k, c.dir as [number, number])), picked: c?.cell !== undefined ? [c.cell] : [], onPick: (x) => set({ cell: x as number }) })}</div>}
        {e.op === 'animateAura' && (() => { const ms = s.perms.filter((m) => m.kind === 'aura');
          return <div className="chips targets"><small>Wake:</small>{ms.map((m) => <button key={m.id} className={`chip ${c?.perm === m.id ? 'on' : ''}`} onClick={() => set({ perm: m.id, skip: undefined })}>{cardOf(s, m.inst).name} <small>({cardOf(s, m.inst).cost})</small></button>)}{!ms.length && <small className="none"> — no aura in the realm</small>}</div>; })()}
        {e.op === 'stitch' && (() => { const dead = ([0, 1] as const).flatMap((q) => s.players[q].cemetery.filter((k) => cardOf(s, k).type === 'Minion').map((k) => [q, k] as const)); const on = c?.cards ?? []; const q0 = on.length ? dead.find(([, k]) => k === on[0])?.[0] : undefined;
          return <div className="chips targets"><small>Stitch up to three, from one cemetery:</small>{dead.map(([q, k]) => <button key={k} disabled={q0 !== undefined && q !== q0} className={`chip ${on.includes(k) ? 'on' : ''}`} onClick={() => set({ cards: on.includes(k) ? on.filter((x) => x !== k) : [...on, k].slice(0, e.n ?? 3) })}>{cardOf(s, k).name} <small>({cardOf(s, k).attack ?? 0})</small></button>)}{!dead.length && <small className="none"> — no dead minion</small>}</div>; })()}
        {e.op === 'mephSummon' && pl.self && s.units[pl.self] && (() => { const me = s.units[pl.self!]; const evil = s.players[pl.p].hand.filter((k) => cardOf(s, k).type === 'Minion' && cardOf(s, k).subtypes.some((x) => /^(undead|demon|monster)$/i.test(x)));
          return <div className="chips targets col"><div className="chips targets"><small>Call:</small>{evil.map((k) => <button key={k} className={`chip ${c?.card === k ? 'on' : ''}`} onClick={() => set({ card: k })}>{cardOf(s, k).name}</button>)}{!evil.length && <small className="none"> — no Evil minion in hand</small>}</div>
            {BF('mephSummon', { label: 'To:', cells: orthAdjacent(me.c).filter((c0) => !!s.sites[c0]?.inst), picked: c?.cell !== undefined ? [c.cell] : [], onPick: (x) => set({ cell: x as number }) })}</div>; })()}
        {e.op === 'mask' && (() => { const avs = (s.players[pl.p].collection ?? []).filter((k) => cardOf(s, k).type === 'Avatar');
          return <div className="chips targets"><small>Mask:</small>{avs.map((k) => <button key={k} className={`chip ${c?.card === k ? 'on' : ''}`} onClick={() => set({ card: k })}>{cardOf(s, k).name}</button>)}{!avs.length && <small className="none"> — no Avatar in your collection</small>}</div>; })()}
        {e.op === 'animate' && pl.self && s.units[pl.self] && (() => { const me = s.units[pl.self!]; const ms = s.perms.filter((m) => m.kind === 'artifact' && !m.under && nearby(me.c).includes(m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c));
          return <div className="chips targets"><small>Haunt:</small>{ms.map((m) => <button key={m.id} className={`chip ${c?.perm === m.id ? 'on' : ''}`} onClick={() => set({ perm: m.id })}>{cardOf(s, m.inst).name} <small>({cardOf(s, m.inst).cost})</small></button>)}{!ms.length && <small className="none"> — no artifact nearby</small>}</div>; })()}
        {e.op === 'contract' && (() => { const ok = Object.values(s.units).filter((u) => accordOk(s, u, pl.p, e)); const on = c?.units?.[0];
          return <div className="chips targets"><small>Pay:</small><button className={`chip ${!on ? 'on' : ''}`} onClick={() => set({ units: undefined })}>{e.n ?? 4} life</button>{ok.map((u) => <button key={u.id} className={`chip ${on === u.id ? 'on' : ''}`} onClick={() => set({ units: [u.id] })}>Sacrifice {unitCard(s, u).name}</button>)}</div>; })()}
        {e.op === 'ark' && (() => { const mins = Object.values(s.units).filter((u) => !u.avatar && u.r === 'surface' && !u.carriedBy); const keep = arkKeeps(s, pl.p, c?.units); const on = c?.units ?? [];
          return <div className="chips targets"><small>Afloat, one of each type:</small>{mins.filter((u) => unitCard(s, u).subtypes.length).map((u) => <button key={u.id} className={`chip ${keep.includes(u.id) ? 'on' : ''}`} onClick={() => set({ units: on.includes(u.id) ? on.filter((x) => x !== u.id) : [u.id, ...on] })}>{unitCard(s, u).name} <small>({unitCard(s, u).subtypes.join(', ')})</small></button>)}</div>; })()}
        {e.op === 'corpseBlast' && (() => { const tl = c?.cell; const dead = ([0, 1] as const).flatMap((q) => s.players[q].cemetery).filter((k) => cardOf(s, k).type === 'Minion'); const on = c?.cards ?? [];
          return <div className="chips targets col">{BF('corpseBlast', { label: 'Top-left square:', cells: Array.from({ length: 20 }, (_, k) => k).filter((k) => k % 5 < 4 && Math.floor(k / 5) < 3), picked: tl !== undefined ? [tl] : [], onPick: (x) => set({ cell: x as number }) })}
            <div className="chips targets"><small>Corpses, in reading order:</small>{dead.map((k) => <button key={k} className={`chip ${on.includes(k) ? 'on' : ''}`} onClick={() => set({ cards: on.includes(k) ? on.filter((x) => x !== k) : [...on, k].slice(0, 4) })}>{on.includes(k) ? `${on.indexOf(k) + 1}. ` : ''}{cardOf(s, k).name}</button>)}{!dead.length && <small className="none"> — no dead minion</small>}</div></div>; })()}
        {e.op === 'quake' && (() => { const tl = c?.cell; const ring = tl === undefined ? [] : [tl, tl + 1, tl + 6, tl + 5]; // squares are numbered by row of five
          const ways: [string, number[]][] = ring.length ? [['As they are', [0, 1, 2, 3]], ['Turn clockwise', [1, 2, 3, 0]], ['Turn counterclockwise', [3, 0, 1, 2]], ['Swap top and bottom', [3, 2, 1, 0]], ['Swap left and right', [1, 0, 3, 2]]] : [];
          return <div className="chips targets col">{BF('quake', { label: 'Top-left square:', cells: Array.from({ length: 20 }, (_, k) => k).filter((k) => k % 5 < 4 && Math.floor(k / 5) < 3), picked: tl !== undefined ? [tl] : [], onPick: (x) => set({ cell: x as number, cells: undefined }) })}
            {ways.length > 0 && <div className="chips targets"><small>Rearrange:</small>{ways.map(([lb, ix]) => { const dest = ix.map((k) => ring[k]); const on = (c?.cells ?? ring).every((x, k) => x === dest[k]); return <button key={lb} className={`chip ${on ? 'on' : ''}`} onClick={() => set({ cells: dest })}>{lb}</button>; })}</div>}</div>; })()}
        {e.op === 'undertake' && pl.origins[0] && (() => { const at = pl.origins[0].c; const us = Object.values(s.units).filter((u) => u.c === at && !u.avatar && !u.carriedBy); const ms = s.perms.filter((m) => m.kind === 'artifact' && !m.carrier && m.c === at); const on = c?.units ?? [], pon = c?.perms ?? [];
          return <div className="chips targets"><small>Burrow or unburrow:</small>{us.map((u) => <button key={u.id} className={`chip ${on.includes(u.id) ? 'on' : ''}`} onClick={() => set({ units: on.includes(u.id) ? on.filter((x) => x !== u.id) : [...on, u.id] })}>{unitCard(s, u).name}{u.r === 'under' ? ' ↑' : ' ↓'}</button>)}{ms.map((m) => <button key={m.id} className={`chip ${pon.includes(m.id) ? 'on' : ''}`} onClick={() => set({ perms: pon.includes(m.id) ? pon.filter((x) => x !== m.id) : [...pon, m.id] })}>{cardOf(s, m.inst).name}{m.under ? ' ↑' : ' ↓'}</button>)}</div>; })()}
        {e.op === 'bury' && e.on === 'asked' && BF('bury', { label: 'Bury it beneath:', cells: buryCells(s, other(pl.p), e.buryOn ?? 'land'), picked: c?.cell !== undefined ? [c.cell] : [], onPick: (x) => set({ cell: x as number }) })}
        {e.op === 'hide' && pl.origins[0] && (() => { const at = pl.origins[0].c; const arts = s.perms.filter((m) => m.kind === 'artifact' && !cardOf(s, m.inst).subtypes.includes('Monument') && nearby(at).includes(m.carrier && s.units[m.carrier] ? s.units[m.carrier].c : m.c));
          return <div className="chips targets"><small>Hide:</small>{arts.map((m) => <button key={m.id} className={`chip ${c?.perm === m.id ? 'on' : ''}`} onClick={() => set({ perm: m.id })}>{cardOf(s, m.inst).name}</button>)}{!arts.length && <small className="none"> — no artifact nearby</small>}</div>; })()}
        {e.op === 'sinkArtifact' && (() => { const arts = s.players[pl.p].hand.filter((k) => cardOf(s, k).type === 'Artifact');
          return <div className="chips targets"><small>Submerge:</small>{arts.map((k) => <button key={k} className={`chip ${c?.card === k ? 'on' : ''}`} onClick={() => set({ card: c?.card === k ? undefined : k })}>{cardOf(s, k).name}</button>)}{!arts.length && <small className="none"> — no artifact in hand</small>}</div>; })()}
        {e.op === 'ballLightning' && <div className="chips targets col">{(e.falloff ?? []).map((dmg, k) => <div key={k} className="chips targets"><small>{k === 0 ? 'Shoot' : 'Then'} ({dmg}):</small>{([[0, -1, 'North'], [1, 0, 'East'], [0, 1, 'South'], [-1, 0, 'West']] as const).map(([dx, dy, nm0]) => { const ds = c?.dirs ?? []; const on = ds[k]?.[0] === dx && ds[k]?.[1] === dy;
          return <button key={nm0} className={`chip ${on ? 'on' : ''}`} onClick={() => { const nd = ds.slice(0, k); nd[k] = [dx, dy]; set({ dirs: nd }); }}>{nm0}</button>; })}</div>)}</div>}
        {e.op === 'snow' && e.snow === 'ball' && <div className="chips targets"><small>Roll:</small>{([[0, -1, 'North'], [1, 0, 'East'], [0, 1, 'South'], [-1, 0, 'West']] as const).map(([dx, dy, nm0]) => <button key={nm0} className={`chip ${c?.dir?.[0] === dx && c?.dir?.[1] === dy ? 'on' : ''}`} onClick={() => set({ dir: [dx, dy] })}>{nm0}</button>)}</div>}
        {e.op === 'snow' && e.snow === 'peaks' && BF('snow', { label: 'Snow rolls from:', cells: sitesOf(s, pl.p), picked: c?.cells ?? [], onPick: (x) => { const on = c?.cells ?? []; set({ cells: on.includes(x as number) ? on.filter((y) => y !== x) : [...on, x as number] }); } })}
        {e.op === 'regurg' && pl.self && s.units[pl.self] && (() => { const me = s.units[pl.self!];
          if (me.gut === undefined) { const dead = ([0, 1] as const).flatMap((q) => s.players[q].cemetery).filter((k) => cardOf(s, k).type === 'Minion');
            return <div className="chips targets"><small>Eat:</small>{dead.map((k) => <button key={k} className={`chip ${c?.cards?.[0] === k ? 'on' : ''}`} onClick={() => set({ cards: [k] })}>{cardOf(s, k).name}</button>)}{!dead.length && <small className="none"> — no dead minion</small>}</div>; }
          return <div className="chips targets"><small>Spit ({me.gut}):</small>{([[0, -1, 'North'], [1, 0, 'East'], [0, 1, 'South'], [-1, 0, 'West']] as const).map(([dx, dy, nm0]) => <button key={nm0} className={`chip ${c?.dir?.[0] === dx && c?.dir?.[1] === dy ? 'on' : ''}`} onClick={() => set({ dir: [dx, dy] })}>{nm0}</button>)}</div>; })()}
        {e.op === 'chant' && pl.origins[0] && (() => { const at = pl.origins[0].c; const mine = Object.values(s.units).filter((u) => u.owner === pl.p && !u.tapped && nearby(at).includes(u.c)); const on = c?.units ?? [];
          return <div className="chips targets"><small>Tap to chant:</small>{mine.map((u) => <button key={u.id} className={`chip ${on.includes(u.id) ? 'on' : ''}`} onClick={() => set({ units: on.includes(u.id) ? on.filter((x) => x !== u.id) : [...on, u.id] })}>{unitCard(s, u).name}</button>)}{!mine.length && <small className="none"> — no untapped ally nearby</small>}</div>; })()}
        {e.op === 'shapeshift' && (() => { const top = s.players[pl.p].spellbook.slice(0, e.n ?? 5).filter((k) => cardOf(s, k).type === 'Minion');
          return <div className="chips targets"><small>New form:</small>{top.map((k) => <button key={k} className={`chip ${c?.card === k ? 'on' : ''}`} onClick={() => set({ card: c?.card === k ? undefined : k })}>{cardOf(s, k).name}</button>)}{!top.length && <small className="none"> — no minion among your next five spells</small>}</div>; })()}
        {e.op === 'grasp' && (() => { const above = Object.values(s.units).filter((v) => !v.avatar && v.r === 'surface' && !v.carriedBy && Object.values(s.units).some((a) => a.owner === pl.p && a.r === 'under' && a.c === v.c)); const on = c?.units ?? [];
          return <div className="chips targets"><small>Drag down:</small>{above.map((v) => <button key={v.id} className={`chip ${on.includes(v.id) ? 'on' : ''}`} onClick={() => set({ units: on.includes(v.id) ? on.filter((x) => x !== v.id) : [...on, v.id] })}>{unitCard(s, v).name}</button>)}{s.perms.filter((m) => m.kind === 'artifact' && !m.carrier && !m.under && Object.values(s.units).some((a) => a.owner === pl.p && a.r === 'under' && a.c === m.c)).map((m) => { const ps = c?.perms ?? []; return <button key={m.id} className={`chip ${ps.includes(m.id) ? 'on' : ''}`} onClick={() => set({ perms: ps.includes(m.id) ? ps.filter((x) => x !== m.id) : [...ps, m.id] })}>{cardOf(s, m.inst).name}</button>; })}{!above.length && <small className="none"> — nothing above your burrowed allies</small>}</div>; })()}
        {e.op === 'assort' && (() => { const book = s.players[pl.p].spellbook.filter((k) => { const cd = cardOf(s, k); return cd.type === 'Minion' && cd.subtypes.some((y) => /^beast$/i.test(y)); }); const on = c?.cards ?? []; const sum = on.reduce((a, k) => a + cardOf(s, k).cost, 0); const names = new Set(on.map((k) => cardOf(s, k).name)); const seen = new Set<string>();
          return <div className="chips targets"><small>Beasts ({sum} of X = {c?.n ?? 0}):</small>{book.filter((k) => { const n = cardOf(s, k).name; if (seen.has(n)) return false; seen.add(n); return true; }).map((k) => <button key={k} className={`chip ${on.includes(k) ? 'on' : ''}`} disabled={!on.includes(k) && names.has(cardOf(s, k).name)} onClick={() => set({ cards: on.includes(k) ? on.filter((x) => x !== k) : [...on, k] })}>{cardOf(s, k).name}<small> ({cardOf(s, k).cost})</small></button>)}{!book.length && <small className="none"> — no Beasts in your spellbook</small>}</div>; })()}
        {e.op === 'mimic' && (() => { const arts = s.perms.filter((m) => m.kind === 'artifact' && !cardOf(s, m.inst).subtypes.includes('Monument'));
          return <div className="chips targets"><small>Artifact:</small>{arts.map((m) => <button key={m.id} className={`chip ${c?.perm === m.id ? 'on' : ''}`} onClick={() => set({ perm: m.id, skip: false })}>{cardOf(s, m.inst).name}</button>)}<button className={`chip ${c?.skip ? 'on' : ''}`} onClick={() => set({ skip: true, perm: undefined })}>Don't</button></div>; })()}
        {e.op === 'trade' && (() => { const pp = s.players[pl.p]; const hand = pp.hand.filter((k) => cardOf(s, k).type === 'Artifact'); const [h, k] = c?.cards ?? []; const coll = (pp.collection ?? []).filter((x) => cardOf(s, x).type === 'Artifact' && (!h || cardOf(s, x).rarity === cardOf(s, h).rarity));
          return <div className="chips targets col"><div className="chips targets"><small>Give:</small>{hand.map((x) => <button key={x} className={`chip ${h === x ? 'on' : ''}`} onClick={() => set({ cards: [x], skip: false })}>{cardOf(s, x).name}</button>)}{!hand.length && <small className="none"> — no artifact in hand</small>}<button className={`chip ${c?.skip ? 'on' : ''}`} onClick={() => set({ skip: true, cards: [] })}>Don't</button></div>
            {h && <div className="chips targets"><small>Take:</small>{coll.map((x) => <button key={x} className={`chip ${k === x ? 'on' : ''}`} onClick={() => set({ cards: [h, x] })}>{cardOf(s, x).name}</button>)}{!coll.length && <small className="none"> — none of that rarity in your collection</small>}</div>}</div>; })()}
        {e.op === 'heir' && (() => { const dead = [...s.players[0].cemetery, ...s.players[1].cemetery].filter((k) => { const cd = cardOf(s, k); return cd.type === 'Minion' && (cd.subtypes.some((x) => /^knight$/i.test(x)) || /^(sir|dame) /i.test(cd.name)); });
          return <div className="chips targets"><small>Banish:</small>{dead.map((k) => <button key={k} className={`chip ${c?.cards?.[0] === k ? 'on' : ''}`} onClick={() => set({ cards: c?.cards?.[0] === k ? [] : [k] })}>{cardOf(s, k).name}</button>)}{!dead.length && <small className="none"> — no dead Knight, Sir or Dame</small>}</div>; })()}
        {e.op === 'stampede' && pl.origins[0] && BF('stampede', { label: 'Toward:', cells: orthAdjacent(pl.origins[0].c), picked: c?.cell !== undefined ? [c.cell] : [], onPick: (x) => set({ cell: x as number }) })}
        {e.op === 'whirl' && <div className="chips targets col"><div className="chips targets"><small>Spin:</small><button className={`chip ${c?.alt !== 1 ? 'on' : ''}`} onClick={() => set({ alt: 0 })}>Clockwise</button><button className={`chip ${c?.alt === 1 ? 'on' : ''}`} onClick={() => set({ alt: 1 })}>Counterclockwise</button></div>
          {BF('whirl', { label: 'Top-left square:', cells: Array.from({ length: 20 }, (_, k) => k).filter((k) => k % 5 < 4 && Math.floor(k / 5) < 3), picked: c?.cell !== undefined ? [c.cell] : [], onPick: (x) => set({ cell: x as number }) })}</div>}
        {e.op === 'quest' && e.on === 'asked' && BF('quest', { label: 'Quest site:', cells: s.sites.map((x, k) => (x?.inst ? k : -1)).filter((k) => k >= 0), picked: c?.cell !== undefined ? [c.cell] : [], onPick: (x) => set({ cell: x as number }) })}
        {e.op === 'swap' && c?.target && (() => { const others = targetsFor(s, pl.p, pl.d, i, pl.origins, pl.self).filter((x) => x !== c.target && s.units[x]?.c !== s.units[c.target!]?.c);
          return BF('swap2', { label: 'Trades places with:', units: others, picked: c.chain?.[0] ? [c.chain[0]] : [], onPick: (id) => set({ chain: [id as string] }) }); })()}
        {e.op === 'siteSwap' && pl.origins[0] && (() => { const cl = siteSwapCells(s, e, pl.origins[0].c, pl.p);
          return BF('swap', { label: 'With:', cells: cl, picked: c?.cell !== undefined ? [c.cell] : [], onPick: (x) => set({ cell: x as number, skip: false }) }); })()}
        {e.op === 'roadSite' && e.on === 'asked' && pl.origins[0] && (() => { const hand = s.players[pl.p].hand.filter((k) => cardOf(s, k).type === 'Site'); const cl = roadCells(s, pl.origins[0].c);
          return <div className="chips targets col"><div className="chips targets"><small>Site:</small>{hand.map((k) => <button key={k} className={`chip ${c?.card === k ? 'on' : ''}`} onClick={() => set({ card: k, skip: false })}>{cardOf(s, k).name}</button>)}{!hand.length && <small className="none"> — no site in hand</small>}<button className={`chip ${c?.skip ? 'on' : ''}`} onClick={() => set({ skip: true })}>Don't</button></div>
            {BF('road', { label: 'To:', cells: cl, picked: c?.cell !== undefined ? [c.cell] : [], onPick: (x) => set({ cell: x as number, skip: false }) })}</div>; })()}
        {e.op === 'flank' && (() => { const spots = [...new Set(Object.values(s.units).filter((u) => u.owner === pl.p).map((u) => u.c))]; const at = c?.cell; const here = at === undefined ? [] : Object.values(s.units).filter((u) => u.owner === pl.p && u.c === at); const on = c?.units ?? [];
          return <div className="chips targets col"><div className="chips targets"><small>From:</small>{spots.map((x) => <button key={x} className={`chip ${at === x ? 'on' : ''}`} onClick={() => set({ cell: x, units: [], to: undefined })}>{sq(x)}<small> {locName(x)}</small></button>)}</div>
            {at !== undefined && <div className="chips targets"><small>Allies:</small>{here.map((u) => <button key={u.id} className={`chip ${on.includes(u.id) ? 'on' : ''}`} onClick={() => set({ units: on.includes(u.id) ? on.filter((x) => x !== u.id) : [...on, u.id] })}>{unitCard(s, u).name}</button>)}</div>}
            {at !== undefined && BF('flank', { label: 'To:', cells: knightCells(at), picked: c?.to !== undefined ? [c.to] : [], onPick: (x) => set({ to: x as number }) })}</div>; })()}
        {e.op === 'toll' && e.on === 'asked' && (() => { const h = s.players[pl.p].hand;
          return <div className="chips targets"><small>Discard to cross:</small>{h.map((k) => <button key={k} className={`chip ${c?.card === k ? 'on' : ''}`} onClick={() => set({ card: k })}>{cardOf(s, k).name}</button>)}<button className={`chip ${!c?.card ? 'on' : ''}`} onClick={() => set({ card: undefined })}>Take the strike</button></div>; })()}
        {e.op === 'stepStrike' && c?.target && s.units[c.target] && (() => { const me = s.units[c.target]; const path = c.cells ?? []; const end = path.length ? path[path.length - 1] : me.c;
          const next = path.length < (e.steps ?? 2) ? orthAdjacent(end).filter((x) => stepPath(s, me, [...path, x], e.steps ?? 2).length === path.length + 1) : [];
          return <div className="chips targets"><small>Steps{path.length ? `: ${path.map(sq).join(' → ')}` : ''}</small>{next.map((x) => <button key={x} className="chip" onClick={() => set({ cells: [...path, x] })}>{sq(x)}<small> {locName(x)}</small></button>)}{path.length > 0 && <button className="chip" onClick={() => set({ cells: [] })}>Stay</button>}</div>; })()}
        {e.who === 'target' && !e.ref && (targets.length ? BF('target', { auto: true,  units: targets, picked: c?.target ? [c.target] : [], onPick: (id) => set({ target: id as string }) }) : <small className="none"> — nothing in range to target</small>)}
        {e.who === 'object' && (() => { const o = objectsFor(s, pl.p, pl.d, i, pl.origins, pl.self); const sqs = (m: { id: string }) => permCells(s, s.perms.find((x) => x.id === m.id)!);
          return o.units.length + o.perms.length ? <>{BF('object', { auto: true,  units: o.units, picked: c?.target ? [c.target] : [], onPick: (id) => set({ target: id as string, perm: undefined, cell: undefined }) })}
            {o.perms.length > 0 && <div className="chips targets">{o.perms.map((id) => { const m = s.perms.find((x) => x.id === id)!; const on = c?.perm === id; return <button key={id} className={`chip p${m.owner} ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => set({ perm: id, target: undefined, cell: undefined })}>{cardOf(s, m.inst).name}<small> {m.kind} · {m.owner === pl.p ? 'yours' : 'enemy'} · {sq(sqs(m)[0])}{m.carrier ? ' (carried)' : ''}</small></button>; })}</div>}
          </> : <small className="none"> — nothing in range to choose</small>; })()}
        {e.x && <span className="xpick"><button onClick={() => set({ n: Math.max(0, (c?.n ?? 1) - 1) })} aria-label="Less">−</button><b>X = {c?.n ?? 1}</b><button onClick={() => set({ n: (c?.n ?? 1) + 1 })} aria-label="More">+</button></span>}
        {e.op === 'draw' && !e.deck && <span className="xpick">{(['spellbook', 'atlas'] as const).map((k) => <button key={k} className={(c?.deck ?? 'spellbook') === k ? 'on' : ''} onClick={() => set({ deck: k })}>{k === 'spellbook' ? 'Spellbook' : 'Atlas'}</button>)}</span>}
      </div>
    </li>
  );
}

/** The hand tools: everything a card's unautomated sentence could ask for, as logged manual actions. */
export function HandTools({ g, lines, p }: { g: Game; lines: string[]; p: PlayerId }) {
  const s = useStore((st) => st.game?.state) ?? g.state; const act = useStore((st) => st.act);
  const [unit, setUnit] = useState<string | null>(null); const [kw, setKw] = useState('Airborne'); const [turn, setTurn] = useState(true);
  const u = unit ? s.units[unit] : undefined;
  const m = (a: ManualOp) => act({ t: 'manual', ...a });
  return (
    <div className="handtools">
      <div className="quotes">{lines.map((t, i) => <blockquote key={i}>“{t}”</blockquote>)}</div>
      <div className="ht-players">{([p, other(p)] as PlayerId[]).map((q) => (
        <div key={q} className={`ht-player p${q}`}>
          <b>{g.names[q]}</b>
          <span>♥ {s.players[q].life}<button onClick={() => m({ op: 'life', p: q, n: -1 })} aria-label="Lose 1 life">−</button><button onClick={() => m({ op: 'life', p: q, n: 1 })} aria-label="Gain 1 life">+</button></span>
          <span>✦ {Math.max(0, s.players[q].mana)}<button onClick={() => m({ op: 'mana', p: q, n: -1 })} aria-label="1 less mana">−</button><button onClick={() => m({ op: 'mana', p: q, n: 1 })} aria-label="1 more mana">+</button></span>
          <span><button onClick={() => m({ op: 'draw', p: q, deck: 'spellbook' })}>Draw spell</button><button onClick={() => m({ op: 'draw', p: q, deck: 'atlas' })}>Draw site</button></span>
        </div>
      ))}</div>
      <div className="chips">{Object.values(s.units).map((x) => <button key={x.id} className={`chip p${x.owner} ${unit === x.id ? 'on' : ''}`} onClick={() => setUnit(unit === x.id ? null : x.id)}>{unitCard(s, x).name}<small> {sq(x.c)}</small></button>)}</div>
      {u ? <div className="ht-unit">
        <b>{unitCard(s, u).name}</b>
        <button onClick={() => m({ op: 'damage', unit: u.id, n: 1 })}>1 damage</button>
        <button onClick={() => m({ op: 'buff', unit: u.id, atk: 1, def: 1, turn })}>+1 power</button>
        <button onClick={() => m({ op: 'buff', unit: u.id, atk: -1, def: -1, turn })}>−1 power</button>
        <span className="kw"><select value={kw} onChange={(e) => setKw(e.target.value)} aria-label="Keyword">{KEYWORDS.filter((k) => !['Genesis', 'Deathrite'].includes(k)).map((k) => <option key={k}>{k}</option>)}</select><button onClick={() => m({ op: 'grant', unit: u.id, keyword: kw, turn })}>Give</button></span>
        <label className="switch"><input type="checkbox" checked={turn} onChange={(e) => setTurn(e.target.checked)} /> this turn only</label>
        <button onClick={() => m({ op: u.tapped ? 'untap' : 'tap', unit: u.id })}>{u.tapped ? 'Untap' : 'Tap'}</button>
        {!u.avatar && <><button onClick={() => { m({ op: 'bounce', unit: u.id }); setUnit(null); }}>To hand</button><button onClick={() => { m({ op: 'banish', unit: u.id }); setUnit(null); }}>Banish</button><button className="danger" onClick={() => { m({ op: 'destroy', unit: u.id }); setUnit(null); }}>Destroy</button></>}
      </div> : <p className="spell-sub">Choose a unit above to change it.</p>}
    </div>
  );
}

/** Two counter-rotating rings of runes. */
function Sigil() {
  const runes = 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ';
  return (
    <svg viewBox="-100 -100 200 200">
      <g className="ring outer">
        <circle r="92" /><circle r="80" />
        {[...runes].map((ch, i) => { const a = (i / runes.length) * Math.PI * 2; return <text key={i} x={Math.cos(a) * 86} y={Math.sin(a) * 86 + 3} transform={`rotate(${(a * 180) / Math.PI + 90} ${Math.cos(a) * 86} ${Math.sin(a) * 86})`}>{ch}</text>; })}
      </g>
      <g className="ring inner">
        <circle r="62" /><polygon points={[0, 1, 2, 3, 4].map((k) => { const a = (k * 4 * Math.PI) / 5 - Math.PI / 2; return `${Math.cos(a) * 60},${Math.sin(a) * 60}`; }).join(' ')} />
        <circle r="24" />
      </g>
    </svg>
  );
}

/** Activated abilities a player can use now (for the Abilities list on the table). */
export function abilityList(s: GameState, p: PlayerId): { src: Source; fx: number; name: string; label: string; ok: boolean; why: string; on: Trigger }[] {
  const out: { src: Source; fx: number; name: string; label: string; ok: boolean; why: string; on: Trigger }[] = [];
  const srcs: { src: Source; inst: string }[] = [
    ...Object.values(s.units).filter((u) => u.owner === p).map((u) => ({ src: { unit: u.id } as Source, inst: u.inst })),
    ...s.perms.filter((m) => m.owner === p).map((m) => ({ src: { perm: m.id } as Source, inst: m.inst })),
    ...s.sites.map((st, c) => (st?.inst && st.owner === p ? { src: { site: c } as Source, inst: st.trap ?? st.inst } : null)).filter((x): x is { src: Source; inst: string } => !!x),
    ...graveSources(s, p).map((x) => ({ src: x.src, inst: x.inst })),
  ];
  for (const { src, inst } of srcs) {
    const d = cardOf(s, inst); const seen = new Set<string>();
    d.effects.forEach((e, i) => {
      if (e.on !== 'tap' && e.on !== 'activated' && e.on !== 'trap') return;
      const key = `${e.on}:${e.line ?? i}`; if (seen.has(key)) return; seen.add(key);
      const idx = effectsOn(d, e.on, i); const so = sourceOf(s, src)!;
      const ch: Choice[] = [];
      for (const k of idx) {
        const t = targetsFor(s, p, d, k, [so.loc], so.unit?.id); if (t.length) ch[k] = { target: t[0] };
        const cl = cellsFor(s, d, k, [so.loc]); if (cl.length) ch[k] = { ...(ch[k] ?? {}), cell: cl[0] };
        if (d.effects[k].op === 'shoot') { const dv = shotDirs(s, p, so.loc); if (dv.length) ch[k] = { ...(ch[k] ?? {}), dir: dv[0] }; }
      }
      const r = check(s, { t: 'ability', src, fx: i, choices: ch });
      out.push({ src, fx: i, name: d.name, label: idx.map((k) => describe(d.effects[k])).join(' · '), ok: r.ok, why: r.ok ? '' : r.reason, on: e.on });
    });
  }
  return out;
}
