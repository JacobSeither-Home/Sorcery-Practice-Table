import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { create } from 'zustand';
import {
  type Action, hasStealth, type GameState, type Loc, type PlayerId, type Unit, CELLS, COLS, ELEMENTS, KEYWORD_HELP,
  actor, decider, permCells, attackTargets, cardOf, cell, check, legalActions, codexUrl, defenseOf, has, isDisabled, permOff, siteStatuses, power, summonCells, isWater, other, playableSiteCells, reach, responders,
  sitesOf, summoningSick, thresholdOf, unitCard, occupiedCells, shownCell, validTargets, xy, autoSplit, strikeOf, shotCandidates, warded, followUps, castersFor, cellsFor, siteMoveCells, pathMatters, moveOf, rangedOf, type Choice,
} from '../engine';
import { type Game, useArt, useStore } from '../store';
import { BACK_ID, artCount } from '../data/artSync';
import { type CardDef } from '../engine';
import { PACES } from '../store';
import { useBoardFocus, useBoardPick } from './boardPick';
import { CardFace, ElementSign, GlossaryRules, type InspectOpts, Pips, RulesText, STATUSES, TokenLayer, type ZoomToken, clearZoom, statusClass, holdZoom, hoverProps, mainElement, useStatusPop, useHover, useInspect, useRailHost, useStack, HOVER_ZOOM } from './CardFace';
import { ArtChooser, DeckArtPick } from './ArtPick';
import { spring, usePace } from './pace';
import { type CastReq, CastModal, abilityList } from './CastModal';
import { HowItWorks } from './Explain';
import { openSettings } from './Screens';
import { LessonGoal, hasLessonGoal } from './Story';
import { RealmFx } from './fx/RealmFx';
import { Reveal } from './fx/Reveal';
import { uiSound } from './fx/audio';
import { type LandTheme, landTheme } from './fx/themes';
import { fitTilt, screenToMat } from './plane';
declare const __APP_VERSION__: string;
import { submit as submitFeedback, recentErrors } from '../feedback/feedback';
import { feedbackRemote, useAuth } from '../cloud/cloud';

/** site: one of your sites whose ability moves it (Cloud City), waiting for the void to go to */
type Sel = null | { k: 'hand'; inst: string; c?: number } | { k: 'unit'; id: string; /** the route being plotted step by step, when the way matters */ route?: Loc[] } | { k: 'site'; c: number; fx: number };
interface Opt { label: string; hint?: string; action?: Action; run?: () => void; off?: boolean }

const PNAME = (g: Game, p: PlayerId) => g.names[p];
/** how far the realm leans back in the perspective view; styles.css reads the same angle as --tilt */
const TILT_DEG = 30;
/** Each player's own hand order, kept across re-renders of the table while the page is open. */
const HAND_ORDER = new Map<PlayerId, string[]>();
const sqName = (c: number) => `${'ABCDE'[xy(c)[0]]}${4 - xy(c)[1]}`;

export function Table() {
  const g = useStore((s) => s.game)!;
  const act = useStore((s) => s.act);
  const toast = useStore((s) => s.toast);
  const aiThinking = useStore((s) => s.aiThinking);
  // the AI's last move is still playing out: your controls and prompts wait until it has landed
  const settling = useStore((s) => s.aiSettling);
  const canUndo = useStore((s) => s.canUndo); const undo = useStore((s) => s.undo);
  const s = g.state;
  const who = actor(s);
  const hot = g.mode === 'hotseat';
  // who decides: usually whoever acts, but on a turn one player steers for the other (Courtesan Thaïs) the steerer
  // decides, sees the hand of the player they steer, and plays it for them
  /** whether the local player makes a decision that belongs to player p (on a steered turn, the steerer makes it) */
  const decides = (p: PlayerId) => (s.possessed === p ? other(p) : p) === g.local;
  const steering = !hot && decider(s) === g.local && who !== g.local;
  const viewer: PlayerId = hot ? (s.pending ? s.active : who) : steering ? who : g.local;
  const myInput = s.phase !== 'over' && (hot || (decider(s) === g.local && !settling));
  const flip = !hot && g.local === 1;

  const [sel, setSel] = useState<Sel>(null);
  const [menu, setMenu] = useState<{ c: number; opts: Opt[] } | null>(null);
  const [manual, setManual] = useState(false);
  // with a mouse, resting the pointer already enlarges a card (unless Settings turns that off), so the ⤢ buttons are for touch screens
  const mouseZoom = useStore((x) => (x.settings.hoverZoom ?? HOVER_ZOOM) > 0) && matchMedia('(hover: hover) and (pointer: fine)').matches;
  const [mull, setMull] = useState<string[]>([]);
  const [picks, setPicks] = useState<string[]>([]);
  const [removeOrig, setRemoveOrig] = useState(false);
  const [boostOn, setBoostOn] = useState(true);
  const [split, setSplit] = useState<Record<string, number>>({});
  const [curtainFor, setCurtainFor] = useState<PlayerId | null>(null);
  const [seen, setSeen] = useState<PlayerId>(viewer);
  const [tableMenu, setTableMenu] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [cast, setCast] = useState<CastReq | null>(null);
  const [focusUnit, setFocusUnit] = useState<string | null>(null);
  const [abilOpen, setAbilOpen] = useState(false);
  // Esc steps back out of whatever is half done: choosing a square for a pop-up, the pop-up, the abilities list, a square's menu, a selection
  const escRef = useRef<() => boolean>(() => false);
  escRef.current = () => {
    const bp = useBoardPick.getState(); if (bp.cells || bp.units) { bp.cancel?.(); return true; }
    if (cast && cast.k !== 'trigger') { setCast(null); setFocusUnit(null); return true; }
    if (abilOpen) { setAbilOpen(false); return true; }
    if (menu) { setMenu(null); return true; }
    if (sel) { setSel(null); return true; }
    return false;
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null; if (t?.closest('input, textarea, select')) return;
      // V: switch between the overhead and perspective views
      if ((e.key === 'v' || e.key === 'V') && !e.ctrlKey && !e.metaKey && !e.altKey) { const st = useStore.getState(); st.setSettings({ view: st.settings.view === 'perspective' ? 'overhead' : 'perspective' }); return; }
      if (e.key !== 'Escape' || useInspect.getState().card) return; if (escRef.current()) e.preventDefault(); };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, []);
  const settings = useStore((st) => st.settings);
  const setSettings = useStore((st) => st.setSettings);
  const aiWaiting = useStore((st) => st.aiWaiting);
  const pace = settings.pace ?? 1;
  const boardSize = settings.boardSize ?? 'fit';
  const tilt = settings.view === 'perspective';
  const narrow = useMedia('(max-width: 820px)');
  // the right-hand card viewer exists from 1101px up (styles.css); there a right-click reads the card in it, opening it if it is closed
  const railFits = useMedia('(min-width: 1101px)');
  const pinnedHead = useInspect((x) => x.card); const pinStack = useInspect((x) => x.opts.stack); const pinTokens = useInspect((x) => x.opts.tokens);
  const [pinned, pinNav] = useStack(pinnedHead, pinStack, railFits);
  useEffect(() => { useRailHost.setState({ on: railFits }); return () => useRailHost.setState({ on: false }); }, [railFits]);
  useEffect(() => () => useInspect.getState().open(null), []);
  useEffect(() => { if (railFits && pinned && !railCovered() && useStore.getState().settings.infoPanel !== true) useStore.getState().setSettings({ infoPanel: true }); }, [railFits, pinnedHead]);
  const scroller = useRef<HTMLDivElement>(null);
  const zoomLayer = useRef<HTMLDivElement>(null);
  const [zoomed, unzoom] = usePinchZoom(scroller, zoomLayer, `${tilt}|${boardSize}`);
  const [playUpright, setPlayUpright] = useState(false);
  const upright = useUprightPhone() && !playUpright;
  // The table is landscape only. Where the browser lets a page lock the screen (Android, installed apps) it does;
  // Safari on iPhone and iPad doesn't (WebKit bug 257695), so there an upright phone shows a "turn sideways" screen instead.
  useEffect(() => { const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }; o?.lock?.('landscape').catch(() => {}); return () => { try { o?.unlock?.(); } catch { /* not supported */ } }; }, []);
  // roomy views start centred; the fit view never scrolls (a scroll left over from roomy would push the board under the turn bar)
  useEffect(() => { const el = scroller.current; if (!el) return; if (boardSize === 'fit') { el.scrollLeft = 0; el.scrollTop = 0; return; } el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2; el.scrollTop = (el.scrollHeight - el.clientHeight) / 2; }, [boardSize]);
  // Fit view: centre the board on the screen rather than on the column between the side panels, as far as the spare room allows.
  useEffect(() => {
    const el = scroller.current; const wrap = el?.parentElement; if (!el || !wrap) return;
    const place = () => {
      const mat = el.querySelector<HTMLElement>('.mat'); const bar = wrap.querySelector<HTMLElement>('.turnbar');
      if (boardSize !== 'fit' || !mat) { wrap.style.removeProperty('--shift'); wrap.style.removeProperty('--shift-bar'); return; }
      const r = el.getBoundingClientRect(); const off = window.innerWidth / 2 - (r.left + r.width / 2);
      const cap = (w: number) => { const free = Math.max(0, (r.width - w) / 2); return Math.round(Math.max(-free, Math.min(free, off))); };
      const bank = mat.querySelector<HTMLElement>('.bank'); const rim = bank && bank.offsetParent ? bank.offsetWidth + 22 : 0; // the decks beside the realm
      wrap.style.setProperty('--shift', `${cap(mat.offsetWidth + 2 * rim)}px`);
      wrap.style.setProperty('--shift-bar', `${cap(bar?.offsetWidth ?? r.width)}px`);
    };
    place(); const ro = new ResizeObserver(place); ro.observe(el); window.addEventListener('resize', place);
    return () => { ro.disconnect(); window.removeEventListener('resize', place); };
  }, [boardSize, settings.infoPanel]);
  // Perspective view: the realm leans back about its middle. Work out the scale that lets the leaning board fill the
  // play area (it grows, since leaning back frees height) and the lift that centres it; the near row ends up largest.
  useEffect(() => {
    const el = scroller.current; const mat = el?.querySelector<HTMLElement>('.mat'); if (!el || !mat) return;
    if (!tilt) { for (const k of ['--tilt-s', '--tilt-dy']) mat.style.removeProperty(k); el.style.removeProperty('--persp'); return; }
    const place = () => {
      const W = mat.offsetWidth, H = mat.offsetHeight, P = Math.round(Math.max(700, H * 1.7));
      el.style.setProperty('--persp', `${P}px`);
      if (boardSize !== 'fit') { mat.style.setProperty('--tilt-s', '1'); mat.style.setProperty('--tilt-dy', '0px'); return; }
      // the decks beside the realm lean back with it: fit the board and them together
      const bank = mat.querySelector<HTMLElement>('.bank'); const rim = bank && getComputedStyle(bank).display !== 'none' ? bank.offsetWidth + 16 : 0;
      const { scale, dy } = fitTilt(W + 2 * rim, H, el.clientWidth - 8, el.clientHeight - 6, TILT_DEG, P);
      mat.style.setProperty('--tilt-s', scale.toFixed(4)); mat.style.setProperty('--tilt-dy', `${dy.toFixed(1)}px`);
    };
    place(); const ro = new ResizeObserver(place); ro.observe(el); ro.observe(mat);
    return () => ro.disconnect();
  }, [tilt, boardSize, settings.infoPanel]);

  // the small sounds of the hands: a unit taken up, a menu opened
  const selKey = sel?.k === 'unit' ? sel.id : ''; useEffect(() => { if (selKey) uiSound('pick'); }, [selKey]);
  useEffect(() => { if (menu) uiSound('open'); }, [menu?.c]); // eslint-disable-line react-hooks/exhaustive-deps
  // clear transient UI whenever the game state moves on
  useEffect(() => { const fu = Object.values(s.units).find((u) => u.owner === actor(s) && followUps(s, u).length); setSel(fu ? { k: 'unit', id: fu.id } : null); setMenu(null); setPicks([]); setRemoveOrig(false); setMull([]); setSplit(s.pending?.kind === 'allocate' ? autoSplit(s, s.pending.attacker, s.pending.foes ?? []) : {}); }, [s]);
  // a triggered ability waiting for this player opens the pop-up by itself
  const q0 = s.queue?.[0];
  // a trigger's panel closes once its ability is gone from the queue (resolved elsewhere, or taken back by Undo)
  useEffect(() => { if (cast?.k === 'trigger' && !s.queue?.some((q) => q.id === cast.id)) setCast(null); }, [s, cast]);
  useEffect(() => { if (q0 && !s.pending && !settling && (hot || decides(q0.by)) && (!cast || cast.k === 'hand')) { if (!cast) setCast({ k: 'trigger', id: q0.id }); } }, [q0?.id, cast, settling]);
  /** Play a card from hand: straight onto the table when it has no text, through the cast pop-up when it does. */
  const play = (inst: string, c0?: number, bearer?: string) => {
    const d = cardOf(s, inst);
    // an aura sits where four squares meet: a click on the last column or row means the area just inside it
    const c = d.type === 'Aura' && c0 !== undefined ? cell(Math.min(xy(c0)[0], COLS - 2), Math.min(xy(c0)[1], 2)) : c0;
    if (d.effects.length || d.type === 'Magic') { setSel(null); setCast({ k: 'cast', inst, ...(c !== undefined ? { c } : {}), ...(bearer ? { bearer } : {}) }); return; }
    const a: Action = { t: 'cast', inst, ...(c !== undefined ? { c } : {}), ...(bearer ? { target: bearer } : {}) };
    if (explain(a)) act(a); else setSel(null);
  };
  const abilities = useMemo(() => (myInput && !s.pending && !s.queue?.length && s.phase === 'main' ? abilityList(s, who) : []), [s, myInput, who]);
  /** Plays the table has no gesture of its own for, offered where they happen and in the abilities list:
   *  a site into a rift (Rift Valley), a site from the collection (Ersatz Platz), a card cast as something else
   *  (Avatar of Fire, Animist), an attack on several units at once (Karkemish Chimera). */
  const alts = useMemo(() => (myInput && !s.pending && !s.queue?.length && s.phase === 'main' ? legalActions(s).filter((a) =>
    (a.t === 'playSite' && (!!a.dir || !s.players[who].hand.includes(a.inst))) || (a.t === 'cast' && !!a.as) || (a.t === 'move' && !!a.attack?.also?.length)) : []), [s, myInput, who]);
  const altLabel = (a: Action): string => {
    const DIR: Record<string, string> = { '0,-1': 'up', '0,1': 'down', '-1,0': 'left', '1,0': 'right' }; const dn = (d?: [number, number]) => (d ? DIR[d.join(',')] ?? '' : '');
    if (a.t === 'playSite' && a.dir) return `${cardOf(s, a.inst).name}: open a rift at ${sqName(a.c)}, pushing the line ${flip ? dn([-a.dir[0], -a.dir[1]] as [number, number]) : dn(a.dir)}`;
    if (a.t === 'playSite') return `${cardOf(s, a.inst).name} from your collection, in place of ${s.sites[a.c]?.inst ? cardOf(s, s.sites[a.c]!.inst!).name : 'the site'} at ${sqName(a.c)}`;
    if (a.t === 'cast' && a.as === 'spirit') return `${cardOf(s, a.inst).name} as a Spirit at ${sqName(a.c!)}`;
    if (a.t === 'cast' && a.as) {
      const ch = (a.choices ?? []).filter(Boolean).map((c) => c.dir ? `aimed ${flip ? dn([-c.dir[0], -c.dir[1]] as [number, number]) : dn(c.dir)}` : c.target && s.units[c.target] ? `at ${unitCard(s, s.units[c.target]).name}` : c.cell !== undefined ? `at ${sqName(c.cell)}` : '').filter(Boolean);
      return `${cardOf(s, a.inst).name} as ${s.cards[a.as]?.name ?? 'a spell'}${ch.length ? ', ' + ch.join(', ') : ''}`;
    }
    if (a.t === 'move' && a.attack) { const names = [a.attack.unit!, ...(a.attack.also ?? [])].map((id) => unitCard(s, s.units[id]).name); return `${unitCard(s, s.units[a.unit]).name}: attack ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} at once`; }
    return a.t;
  };
  const altOpt = (a: Action): Opt => ({ label: altLabel(a), action: a });
  // abilities live on the cards that have them: a ✦ marks a card on the board whose ability can be used now, and clicking it offers them
  /** With a square's menu open, its attack choices are on the board too: click the unit, or the site itself. */
  const menuAttack = (pick: { unit?: string; site?: boolean }) => menu?.opts.find((o) => o.action?.t === 'move' && o.action.attack && (pick.site ? o.action.attack.site : o.action.attack.unit === pick.unit));
  const runOpt = (o: Opt) => { setMenu(null); if (o.run) o.run(); else if (o.action) act(o.action); };
  const abilOpt = (x: (typeof abilities)[number]): Opt => ({ label: `✦ ${x.on === 'tap' ? 'Tap: ' : ''}${x.label}`, hint: x.ok ? x.name : `${x.name}: ${x.why}`, off: !x.ok, run: () => { setSel(null); setCast({ k: 'ability', src: x.src, fx: x.fx }); } });
  const abilReady = useMemo(() => { const m = new Set<string>(); for (const x of abilities) if (x.ok) m.add('unit' in x.src ? 'u:' + x.src.unit : 'perm' in x.src ? 'p:' + x.src.perm : 'site' in x.src ? 's:' + x.src.site : ''); return m; }, [abilities]);
  /** A unit's own abilities and those of the artifacts it carries (and, for the Avatar, drawing a site). */
  const unitAbilOpts = (u: Unit): Opt[] => [
    ...abilities.filter((x) => ('unit' in x.src && x.src.unit === u.id) || ('perm' in x.src && s.perms.find((m) => m.id === (x.src as { perm: string }).perm)?.carrier === u.id)).map(abilOpt),
    ...(u.avatar && u.owner === who && myInput && !s.pending && s.phase === 'main' ? [{ label: '✦ Tap: draw a site', hint: u.tapped ? 'Your Avatar is tapped' : !s.players[who].atlas.length ? 'Your atlas is empty' : 'Instead of playing a site this turn', off: u.tapped || !s.players[who].atlas.length, action: { t: 'drawSite' } as Action }] : []),
  ];
  /** The abilities of a site and of the artifacts lying on that square. */
  const cellAbilOpts = (c: number): Opt[] => abilities.filter((x) => ('site' in x.src && x.src.site === c) || ('perm' in x.src && (() => { const m = s.perms.find((q) => q.id === (x.src as { perm: string }).perm); return !!m && !m.carrier && m.c === c; })())).map(abilOpt);
  // hotseat: hide the hand while the device changes hands
  useEffect(() => { if (hot && !s.pending && s.phase !== 'over' && viewer !== seen) setCurtainFor(viewer); }, [hot, viewer, seen, s.pending, s.phase]);

  // ---- herald: what the opponent just did, held on screen long enough to follow ----
  const herald = useHerald(g, s, hot, pace, aiWaiting);

  const me = s.players[viewer];
  const selUnit = sel?.k === 'unit' ? s.units[sel.id] : undefined;
  // plotting a route: the squares chosen so far, where it stands at the end, and the squares one more step can reach
  const route = sel?.k === 'unit' && selUnit?.owner === who ? sel.route : undefined;
  const routeEnd: Loc | undefined = selUnit && route ? (route.length ? route[route.length - 1] : { c: selUnit.c, r: selUnit.r }) : undefined;
  const nextSteps = useMemo(() => {
    if (!selUnit || !route || !routeEnd) return [] as Loc[];
    const [x, y] = xy(routeEnd.c); const out: Loc[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { if (!dx && !dy) continue; const c = cell(x + dx, y + dy); if (c < 0) continue;
      const to: Loc = { c, r: routeEnd.r }; if (check(s, { t: 'move', unit: selUnit.id, path: [...route, to] }).ok) out.push(to); }
    return out;
  }, [s, selUnit?.id, route]);
  const selCard = sel?.k === 'hand' ? cardOf(s, sel.inst) : undefined;

  // ---- legal-move highlights (teaching aid) ----
  const boardPick = useBoardPick((b) => b.cells); const pickUnits = useBoardPick((b) => b.units); const pickedOnBoard = useBoardPick((b) => b.picked); const lit = useBoardFocus((b) => b.cells);
  const { cells: hiCells, units: hiUnits } = useMemo(() => {
    const cells = new Map<number, 'go' | 'hit' | 'place'>(); const units = new Set<string>();
    if (boardPick) { for (const c of boardPick) cells.set(c, 'place'); return { cells, units }; } // an open pop-up is waiting for a location
    if (pickUnits) return { cells, units }; // ... or for a unit: those glow on their own (see `respond` on the tokens)
    if (!myInput || s.pending) return { cells, units };
    if (selCard && sel?.k === 'hand') {
      const needs = selCard.effects.some((e) => e.who === 'target' && e.on === (selCard.type === 'Magic' ? 'cast' : 'genesis'));
      if (selCard.type === 'Site') { if (!s.units[me.avatar].tapped) for (const c of playableSiteCells(s, who)) cells.set(c, 'place'); }
      for (const a of alts) { if (a.t === 'playSite' && a.dir && a.inst === sel.inst) cells.set(a.c, 'place'); else if (a.t === 'cast' && a.as === 'spirit' && a.inst === sel.inst && a.c !== undefined && !cells.has(a.c)) cells.set(a.c, 'place'); }
      // (braced: without them the branches below hung off the loop, so a minion with no alternative casts lit no square)
      if (selCard.type === 'Site') { /* above */ }
      else if (selCard.type === 'Magic') {
        if (needs) for (const id of validTargets(s, who, selCard)) units.add(id);
        // spells that act "at target location": the squares it may be dropped on
        const origins = castersFor(s, who, selCard).map((u) => ({ c: u.c, r: u.r }));
        selCard.effects.forEach((e, i) => { if (e.on === 'cast' && e.who === 'atTarget' && !e.refCell) for (const c of cellsFor(s, selCard, i, origins, who)) cells.set(c, 'place'); });
      }
      else if (selCard.type === 'Aura') { /* auras go on a joint between four squares: the joint markers are drawn over the realm instead */ }
      else { for (const c of summonCells(s, who, selCard)) cells.set(c, 'place');
        // an artifact may also go straight into the hands of one of your units (rulebook p19): those glow too
        if (selCard.type === 'Artifact' && !needs) for (const u of Object.values(s.units)) if (u.owner === who && !u.carriedBy && check(s, { t: 'cast', inst: sel.inst, c: u.c, target: u.id }).ok) units.add(u.id); }
    }
    if (sel?.k === 'site') for (const c of siteMoveCells(s, sel.c)) cells.set(c, 'go');
    if (selUnit && route && routeEnd) {
      for (const n of nextSteps) cells.set(n.c, 'go');
      if (!route.length) for (const h of shotTargets(selUnit)) { units.add(h.id); cells.set(h.c, 'hit'); }
      if (attackTargets(s, selUnit, routeEnd).length) cells.set(routeEnd.c, 'hit');
    } else if (selUnit) {
      for (const f of followUps(s, selUnit)) { if (f.t === 'step') cells.set(f.to.c, 'go'); if (f.t === 'shoot' && f.hit) cells.set(s.units[f.hit].c, 'hit'); }
      if (selUnit.tapped) return { cells, units }; // tapped: only its follow-up (Kite Archer's step after a shot) can be taken now
      for (const h of shotTargets(selUnit)) { units.add(h.id); cells.set(h.c, 'hit'); } // Ranged: the units a shot can hit glow, even past where it can walk
      for (const path of reach(s, selUnit).values()) {
        const end: Loc = path.length ? path[path.length - 1] : { c: selUnit.c, r: selUnit.r };
        const hits = attackTargets(s, selUnit, end);
        if (hits.length) cells.set(end.c, 'hit'); else if (path.length && !cells.has(end.c)) cells.set(end.c, 'go');
      }
    }
    return { cells, units };
  }, [s, sel, myInput, boardPick, pickUnits, nextSteps, alts]);

  const explain = (a: Action) => { const r = check(s, a); if (!r.ok) { uiSound('nope'); toast(r.reason, 'error', r.keyword); } return r.ok; };

  /** Ranged (rulebook p34): each cardinal direction the unit may shoot in now, with the units the projectile could hit there */
  function shotLines(u: Unit): { dx: number; dy: number; there: Unit[] }[] {
    if (!rangedOf(s, u) || u.owner !== who) return [];
    const out: { dx: number; dy: number; there: Unit[] }[] = [];
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) if (check(s, { t: 'shoot', unit: u.id, dx, dy }).ok) out.push({ dx, dy, there: shotCandidates(s, u, dx, dy) });
    return out;
  }
  /** the enemies a shot can hit now (allies in the way can be shot too, from the menu on their square, but don't glow: a tap on one still chooses it) */
  function shotTargets(u: Unit): Unit[] { const m = new Map<string, Unit>(); for (const l of shotLines(u)) for (const h of l.there) if (h.owner !== u.owner) m.set(h.id, h); return [...m.values()]; }
  /** The shots that hit something on square c (an enemy on the shooter's own square can be hit in any direction) */
  function shootOpts(u: Unit, c: number): Opt[] {
    const opts: Opt[] = []; const seen = new Set<string>();
    for (const { dx, dy, there } of shotLines(u)) {
      const here = there.filter((h) => h.c === c && !seen.has(h.id)); if (!here.length) continue;
      for (const h of here) {
        seen.add(h.id);
        const many = there.length > 1; // rulebook p34: when several units are where the projectile lands, the shooter chooses which it hits
        opts.push({ label: `Shoot ${unitCard(s, h).name}`, hint: `${h.owner === u.owner ? 'Your own unit · ' : ''}Ranged: stays put, no strike back`, action: { t: 'shoot', unit: u.id, dx, dy, ...(many ? { hit: h.id } : {}) } });
      }
    }
    return opts;
  }

  function unitOptions(u: Unit, c: number): Opt[] {
    const opts: Opt[] = [];
    if (route && routeEnd && u.id === selUnit?.id) { // the route is chosen: move along it, and attack from where it ends
      if (!route.length) opts.push(...shootOpts(u, c)); // no step taken yet: it may still shoot instead
      if (c !== routeEnd.c) return opts;
      const via = route.length ? ` via ${route.map((l) => sqName(l.c)).join(' → ')}` : '';
      for (const t of attackTargets(s, u, routeEnd)) opts.push({ label: `${route.length ? 'Move' + via + ', attack ' : 'Attack '}${t.site ? 'the site' : unitCard(s, s.units[t.unit!]).name}`, action: { t: 'move', unit: u.id, path: route, attack: t } });
      if (route.length) opts.push({ label: `Move here${via}`, action: { t: 'move', unit: u.id, path: route } });
      return opts;
    }
    const sqn = (x: number) => `${'ABCDE'[xy(x)[0]]}${4 - xy(x)[1]}`;
    opts.push(...shootOpts(u, c));
    for (const f of followUps(s, u)) { // a follow-up offered straight after a shot or a move
      if (f.t === 'step' && f.to.c === c) opts.push({ label: `Take a step here${f.to.r === 'under' ? (isWater(s, c) ? ' (underwater)' : ' (underground)') : ''}`, hint: `${unitCard(s, u).name} may step right after its ranged strike`, action: f });
      if (f.t === 'shoot' && f.hit && s.units[f.hit]?.c === c) opts.push({ label: `Shoot ${unitCard(s, s.units[f.hit]).name} from ${sqn(u.follow!.from![f.from!].c)}`, hint: 'A ranged strike from a square on the path it just took', action: f });
    }
    for (const path of reach(s, u).values()) {
      const end: Loc = path.length ? path[path.length - 1] : { c: u.c, r: u.r };
      if (end.c !== c) continue;
      const where = end.r === 'under' ? (isWater(s, c) ? ' underwater' : ' underground') : '';
      const verb = path.length ? (end.c === u.c ? (end.r === 'under' ? `Go${where}` : 'Surface') : `Move here${where}`) : '';
      for (const t of attackTargets(s, u, end)) {
        const name = t.site ? 'the site' : unitCard(s, s.units[t.unit!]).name;
        const tu = t.unit ? s.units[t.unit] : undefined;
        const stats = tu ? `${unitCard(s, tu).name}: power ${power(s, tu)}${tu.avatar ? `, ${s.players[tu.owner].life} life` : `, ${Math.max(0, defenseOf(s, tu) - tu.damage)} more damage kills it`}${tu.tapped ? ', tapped' : ''}${isDisabled(s, tu) ? ', disabled' : ''}${warded(s, tu) ? ', Ward' : ''}` : '';
        opts.push({ label: `${path.length ? (end.c === u.c ? verb + ', attack ' : `Move${where}, attack `) : 'Attack '}${name}`, hint: t.site ? `${PNAME(g, other(u.owner))} loses ${power(s, u)} life if nobody defends` : `${stats}. Both strike at once`, action: { t: 'move', unit: u.id, path, attack: t } });
      }
      if (path.length) opts.push({ label: verb, action: { t: 'move', unit: u.id, path } });
      for (const a of alts) if (a.t === 'move' && a.unit === u.id && JSON.stringify(a.path) === JSON.stringify(path)) opts.push({ ...altOpt(a), hint: 'Every unit named takes the strike; each strikes back' });
    }
    if (c === u.c && s.perms.length) { // Pick Up / Drop (rulebook p25): offered on the unit's own square
      const here = s.perms.filter((m) => m.kind === 'artifact' && m.carrier !== u.id && (m.carrier ? s.units[m.carrier]?.c === u.c : m.c === u.c));
      const ok = here.filter((m) => check(s, { t: 'pickup', unit: u.id, perms: [m.id] }).ok);
      for (const m of ok) opts.push({ label: `Pick up ${cardOf(s, m.inst).name}`, hint: 'Once per turn', action: { t: 'pickup', unit: u.id, perms: [m.id] } });
      if (ok.length > 1) opts.push({ label: `Pick up all ${ok.length}`, hint: 'Once per turn', action: { t: 'pickup', unit: u.id, perms: ok.map((m) => m.id) } });
      for (const m of s.perms.filter((x) => x.carrier === u.id)) { const a: Action = { t: 'drop', unit: u.id, perms: [m.id] }; if (check(s, a).ok) opts.push({ label: `Drop ${cardOf(s, m.inst).name}`, hint: 'Once per turn, before it interacts with the realm', action: a }); }
    }
    if (c === u.c) { // carrying units (rulebook p28): picked up and set down like artifacts
      for (const t of Object.values(s.units)) if (t.id !== u.id && t.r === u.r && !t.carriedBy && Math.abs(t.c - u.c) <= COLS) { const a: Action = { t: 'pickup', unit: u.id, perms: [], units: [t.id] }; if (check(s, a).ok) opts.push({ label: `${t.owner === u.owner ? 'Carry' : 'Seize'} ${unitCard(s, t).name}`, hint: 'Once per turn', action: a }); }
      for (const t of Object.values(s.units).filter((x) => x.carriedBy === u.id)) { const a: Action = { t: 'drop', unit: u.id, perms: [], units: [t.id] }; if (check(s, a).ok) opts.push({ label: `Set down ${unitCard(s, t).name}`, hint: 'Once per turn, before it interacts with the realm', action: a }); }
    }
    return opts;
  }

  function clickCell(c: number) {
    if (dragged.current) return;
    if (menu?.c === c) { const o = menuAttack({ site: true }); if (o) { runOpt(o); return; } }
    { const bp = useBoardPick.getState(); if (bp.cells) { if (bp.cells.includes(c)) bp.pick?.(c); else toast('Choose one of the glowing squares, or Cancel at the top.'); return; }
      if (bp.units) { toast('Choose one of the glowing units, or go back at the top.'); return; } }
    if (cast) return; // a pop-up is open at the side: finish or cancel it first
    if (!myInput || s.pending) return;
    setMenu(null);
    if (sel?.k === 'hand' && selCard) {
      const here = alts.filter((a) => (a.t === 'playSite' && a.dir || a.t === 'cast' && a.as === 'spirit') && a.inst === sel.inst && (a as { c?: number }).c === c);
      if (selCard.type === 'Site') {
        const a0: Action = { t: 'playSite', inst: sel.inst, c };
        if (!here.length) { if (explain(a0)) act(a0); return; }
        setMenu({ c, opts: [...(check(s, a0).ok ? [{ label: `Play ${selCard.name} here`, action: a0 }] : []), ...here.map(altOpt)] }); return;
      }
      if (selCard.type === 'Magic') {
        if (here.length) { const inst = sel.inst; setMenu({ c, opts: [{ label: `Cast ${selCard.name}`, run: () => { setSel(null); setCast({ k: 'cast', inst, at: c }); } }, ...here.map(altOpt)] }); return; }
        setSel(null); setCast({ k: 'cast', inst: sel.inst, at: c }); return; } // that square is its target location
      if (selCard.type === 'Aura') return; // an aura is placed on a joint, not a square
      if (!summonCells(s, who, selCard).includes(c)) { explain({ t: 'cast', inst: sel.inst, c }); return; }
      play(sel.inst, c);
      return;
    }
    // a site that can fly (Cloud City): choose the void, the ability opens with it chosen
    if (sel?.k === 'site') { const st = s.sites[sel.c]; const d = st?.inst ? cardOf(s, st.trap ?? st.inst) : null; setSel(null);
      if (d && siteMoveCells(s, sel.c).includes(c)) { const ch: Choice[] = []; ch[sel.fx] = { cell: c }; const a: Action = { t: 'ability', src: { site: sel.c }, fx: sel.fx, choices: ch }; if (explain(a)) act(a); }
      return; }
    if (!sel) { const fx = flyFx(c); if (fx >= 0) { setSel({ k: 'site', c, fx }); toast(`${cardOf(s, s.sites[c]!.inst!).name} may fly: choose a glowing void next to it, or drag the site there.`); return; } }
    if (!sel) { const ao = [...cellAbilOpts(c), ...alts.filter((a) => a.t === 'playSite' && !a.dir && a.c === c).map(altOpt)]; if (ao.length) { setMenu(menu?.c === c ? null : { c, opts: ao }); return; } } // a site or artifact with abilities (or a site from the collection that may replace it): they open right there
    if (selUnit && route && routeEnd) { // plotting: a glowing square adds a step, a square on the route goes back to it
      const nx = nextSteps.find((l) => l.c === c);
      if (nx && c !== routeEnd.c) { setSel({ k: 'unit', id: selUnit.id, route: [...route, nx] }); return; }
      const back = route.findIndex((l) => l.c === c);
      if (c === selUnit.c && route.length && c !== routeEnd.c) { setSel({ k: 'unit', id: selUnit.id, route: [] }); return; }
      if (back >= 0 && back < route.length - 1) { setSel({ k: 'unit', id: selUnit.id, route: route.slice(0, back + 1) }); return; }
      const opts = unitOptions(selUnit, c);
      if (opts.length) setMenu({ c, opts }); else explain({ t: 'move', unit: selUnit.id, path: [...route, { c, r: routeEnd.r }] });
      return;
    }
    if (selUnit) {
      const opts = unitOptions(selUnit, c);
      if (!opts.length) { explain({ t: 'move', unit: selUnit.id, path: [{ c, r: selUnit.r }] }); return; }
      // one option elsewhere is taken straight away; on its own square the choice is always shown (attack the site or a unit there)
      if (opts.length === 1 && c !== selUnit.c) runOpt(opts[0]); else setMenu({ c, opts });
    }
  }
  function clickUnit(u: Unit, e: React.MouseEvent) {
    e.stopPropagation();
    if (dragged.current) return; // the click that ends dragging a unit along its path
    if (menu?.c === u.c) { const o = menuAttack({ unit: u.id }); if (o) { runOpt(o); return; } }
    { const bp = useBoardPick.getState();
      if (bp.units) { if (bp.units.includes(u.id)) bp.pickUnit?.(u.id); else toast(`${unitCard(s, u).name} can't be chosen for this. Choose one of the glowing units.`); return; }
      if (bp.cells) { clickCell(u.c); return; } }
    if (cast) return;
    if (manual) { setMenu(null); setSel({ k: 'unit', id: u.id }); return; }
    if (s.pending && s.pending.kind !== 'allocate' && (hot || decides(s.pending.by))) { // choosing defenders or interceptors on the table
      const verb = s.pending.kind === 'defend' ? 'defend' : 'intercept';
      if (responders(s).includes(u.id)) setPicks(picks.includes(u.id) ? picks.filter((x) => x !== u.id) : [...picks, u.id]);
      else if (u.id === s.pending.attacker) toast(`${unitCard(s, u).name} is the attacker.`);
      else toast(u.owner !== s.pending.by ? `${unitCard(s, u).name} isn't yours.` : `${unitCard(s, u).name} can't ${verb}: ${u.tapped ? "it's tapped" : `it's out of reach or unable to ${verb}`}. Only the glowing units can.`);
      return;
    }
    if (!myInput || s.pending) return;
    if (sel?.k === 'hand' && selCard?.type === 'Magic') { setSel(null); setCast({ k: 'cast', inst: sel.inst, at: u.c, unit: u.id }); return; }
    if (sel?.k === 'hand' && selCard?.type === 'Artifact' && u.owner === who && !selCard.effects.some((e) => e.who === 'target' && e.on === 'genesis')) {
      play(sel.inst, u.c, u.id); return; // hand the artifact to this unit
    }
    if (sel?.k === 'hand') { clickCell(u.c); return; }
    // with a unit chosen, a tap on another of yours that stands on a glowing square goes to that square (moving onto a crowded square by touch); Cancel first to choose the other unit
    if (u.owner === who && !(selUnit && selUnit.id !== u.id && hiCells.has(u.c))) {
      if (selUnit?.id === u.id) { clickCell(u.c); return; }
      setMenu(null); setSel({ k: 'unit', id: u.id, ...(pathMatters(s, u) && !u.tapped && moveOf(s, u) > 0 ? { route: [] } : {}) });
      if (pathMatters(s, u) && !u.tapped && moveOf(s, u) > 0) toast(`The way ${unitCard(s, u).name} goes matters: choose its route one glowing square at a time, then click the last square again to move or attack.`);
      const why = followUps(s, u).length ? `${unitCard(s, u).name} may ${u.follow?.kind === 'step' ? 'take a step now' : 'shoot from a square on its path now'}: choose a glowing square, or do something else to skip it.` : u.tapped ? `${unitCard(s, u).name} is tapped.` : summoningSick(s, u) ? `${unitCard(s, u).name} entered this turn. It can act next turn (summoning sickness).` : isDisabled(s, u) ? `${unitCard(s, u).name} is disabled.` : '';
      if (why) toast(why);
      return;
    }
    clickCell(u.c);
  }
  // Touch: hand cards overlap, so a first tap (or a slide along the hand) lifts one card clear of the rest, and a tap on the lifted card picks it.
  const [peek, setPeek] = useState<string | null>(null);
  const touchUI = useMemo(() => matchMedia('(pointer: coarse)').matches, []);
  const handTouch = useRef<{ touch: boolean; slid: boolean }>({ touch: false, slid: false });
  useEffect(() => { if (peek && !me.hand.includes(peek)) setPeek(null); }, [me.hand, peek]);
  function tapHand(inst: string) {
    const h = handTouch.current;
    if (h.touch) {
      if (h.slid) { h.slid = false; return; } // the finger slid along the hand to lift a card: lifting was the whole gesture
      if (peek !== inst && !(sel?.k === 'hand' && sel.inst === inst)) { setPeek(inst); return; }
    }
    setPeek(null); clickHand(inst);
  }
  function slideHand(e: React.PointerEvent) {
    if (e.pointerType === 'mouse' || !e.buttons || drag) return;
    // which card's strip the finger is over, by where the cards sit in the row (not what is drawn on top: the lifted card is enlarged over its neighbours)
    const hand = (e.currentTarget as HTMLElement).closest<HTMLElement>('.hand'); if (!hand) return;
    const cards = [...hand.querySelectorAll<HTMLElement>('.handcard')]; const hr = hand.getBoundingClientRect(); const x = e.clientX - hr.left;
    const left = (el: HTMLElement) => el.offsetLeft - (el.offsetParent === hand ? 0 : hand.offsetLeft);
    let at: string | undefined; for (const el of cards) if (x >= left(el)) at = el.dataset.inst;
    if (cards.length && x < left(cards[0])) at = cards[0].dataset.inst;
    if (at && at !== peek) { setPeek(at); handTouch.current.slid = true; }
  }
  function clickHand(inst: string) {
    if (dragged.current) return; // the click that ends a drag
    if (!myInput || s.pending || s.phase !== 'main') { if (s.phase === 'draw' && myInput) toast('Draw a card first: choose your spellbook or atlas.'); return; }
    setMenu(null);
    const asSpirit = alts.some((a) => a.t === 'cast' && a.as === 'spirit' && a.inst === inst);
    // magic goes straight to the cast pop-up; one that may also be summoned as a Spirit (Animist) waits for a square first, and a second click casts it
    if (cardOf(s, inst).type === 'Magic' && (!asSpirit || (sel?.k === 'hand' && sel.inst === inst))) { play(inst); return; }
    if (asSpirit && !(sel?.k === 'hand' && sel.inst === inst)) toast(`Choose a glowing square to summon ${cardOf(s, inst).name} as a Spirit, or click the card again to cast it.`);
    else if (alts.some((a) => a.t === 'cast' && a.as && a.as !== 'spirit' && a.inst === inst) && !(sel?.k === 'hand' && sel.inst === inst)) toast(`${cardOf(s, inst).name} may also be cast as ${s.cards[(alts.find((a) => a.t === 'cast' && a.inst === inst) as { as: string }).as]?.name ?? 'a spell'}: see ✦ Abilities.`);
    if (!(sel?.k === 'hand' && sel.inst === inst)) uiSound('pick');
    setSel(sel?.k === 'hand' && sel.inst === inst ? null : { k: 'hand', inst });
  }

  // ---- dragging a hand card onto the realm ----
  const [drag, setDrag] = useState<{ inst: string; c: number | null; unit: string | null; j?: number | null } | null>(null);
  const [hoverJoint, setHoverJoint] = useState<number | null>(null);
  const dragged = useRef(false);
  const under = (x: number, y: number) => {
    let c: number | null = null, unit: string | null = null;
    for (const el of document.elementsFromPoint(x, y) as HTMLElement[]) {
      if (unit === null && el.dataset?.unit) unit = el.dataset.unit;
      if (el.dataset?.cell !== undefined) { c = Number(el.dataset.cell); break; }
    }
    return { c, unit };
  };
  const canDrag = myInput && !s.pending && s.phase === 'main';
  // the player's own order for the hand (dragging a card within the hand), kept while the game is open
  const [handOrder, setHandOrderState] = useState<string[]>(() => HAND_ORDER.get(viewer) ?? []);
  const setHandOrder = (o: string[]) => { HAND_ORDER.set(viewer, o); setHandOrderState(o); };
  const shownHand = useMemo(() => { const pos = new Map(handOrder.map((k, i) => [k, i])); return [...me.hand].sort((a, b) => (pos.get(a) ?? 1e6 + me.hand.indexOf(a)) - (pos.get(b) ?? 1e6 + me.hand.indexOf(b))); }, [me.hand, handOrder]);
  /** A site of yours that may fly now (Cloud City): the index of its moveSite ability, else -1. */
  function flyFx(c: number): number {
    if (!myInput || s.pending || s.phase !== 'main' || s.sites[c]?.owner !== who || !s.sites[c]?.inst) return -1;
    const st = s.sites[c]!; const fx = cardOf(s, st.trap ?? st.inst!).effects.findIndex((e) => e.op === 'moveSite'); if (fx < 0) return -1;
    const to = siteMoveCells(s, c)[0]; if (to === undefined) return -1;
    const ch: Choice[] = []; ch[fx] = { cell: to }; return check(s, { t: 'ability', src: { site: c }, fx, choices: ch }).ok ? fx : -1;
  }
  /** Drag a flying site (Cloud City) onto a void next to it. */
  function siteDown(c: number, e: React.PointerEvent) {
    if (e.button !== 0 || sel || manual) return; const fx = flyFx(c); if (fx < 0) return;
    let moved = false;
    const mv = (ev: PointerEvent) => { if (pinch.on) { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); if (moved) { setTimeout(() => { dragged.current = false; }, 0); setSel(null); } return; } const t = under(ev.clientX, ev.clientY).c; if (!moved && t !== null && t !== c) { moved = true; dragged.current = true; setSel({ k: 'site', c, fx }); } };
    const up = (ev: PointerEvent) => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up); if (!moved) return;
      setTimeout(() => { dragged.current = false; }, 0); setSel(null);
      const t = under(ev.clientX, ev.clientY).c;
      if (t !== null && t !== c) { const ch: Choice[] = []; ch[fx] = { cell: t }; const a: Action = { t: 'ability', src: { site: c }, fx, choices: ch }; if (explain(a)) act(a); }
    };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  }
  /**
   * Drag one of your units across the squares it should move through: each square it enters is the next step when
   * the move is legal, and dragging back over a square already on the path (or its starting square) erases the steps
   * after it. Letting go moves it along that path, or offers the attacks from where the path ends.
   */
  const [unitGhost, setUnitGhost] = useState<{ id: string; x: number; y: number } | null>(null);
  /** the follow-up steps a unit may take right now (Kite Archer after its ranged strike, Bladedancer after its first attack) */
  const followSteps = (u: Unit) => followUps(s, u).filter((f): f is Extract<Action, { t: 'step' }> => f.t === 'step');
  const canMoveUnit = (u: Unit) => myInput && !s.pending && s.phase === 'main' && !manual && !cast && u.owner === who && ((!u.tapped && !summoningSick(s, u) && !isDisabled(s, u)) || followSteps(u).length > 0)
    && !useBoardPick.getState().cells && !useBoardPick.getState().units && !(sel?.k === 'hand');
  /** Drag a unit that may take only a follow-up step (it is tapped after its shot): letting go on a glowing square takes the step. */
  function stepDown(u: Unit, e: React.PointerEvent, steps: Extract<Action, { t: 'step' }>[]) {
    e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY; let moving = false; let to: number | null = null;
    const mv = (ev: PointerEvent) => {
      if (pinch.on) { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); setUnitGhost(null); if (moving) setTimeout(() => { dragged.current = false; }, 0); return; }
      if (!moving) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 8) return; moving = true; dragged.current = true; setMenu(null); holdZoom(true); setSel({ k: 'unit', id: u.id }); }
      setUnitGhost({ id: u.id, x: ev.clientX, y: ev.clientY });
      to = under(ev.clientX, ev.clientY).c;
    };
    const up = () => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      setUnitGhost(null); if (!moving) return; holdZoom(false);
      setTimeout(() => { dragged.current = false; }, 0);
      if (to === null || to === u.c) return;
      const here = steps.filter((f) => f.to.c === to);
      if (!here.length) { explain({ t: 'step', unit: u.id, to: { c: to, r: u.r } }); return; }
      if (here.length === 1) { act(here[0]); return; }
      setMenu({ c: to, opts: unitOptions(u, to) }); // the surface or underground/underwater: let the player choose
    };
    addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }
  function unitDown(u: Unit, e: React.PointerEvent) {
    if (e.button !== 0 || !canMoveUnit(u)) return;
    if (u.tapped || summoningSick(s, u) || isDisabled(s, u)) { stepDown(u, e, followSteps(u)); return; }
    e.stopPropagation(); // not the site's own drag (a flying site under it)
    const x0 = e.clientX, y0 = e.clientY; let moving = false;
    let path: Loc[] = []; const start: Loc = { c: u.c, r: u.r };
    const endOf = () => (path.length ? path[path.length - 1] : start);
    const show = () => setSel({ k: 'unit', id: u.id, route: path.slice() });
    const mv = (ev: PointerEvent) => {
      if (pinch.on) { // a second finger came down: this is a pinch of the realm, not a drag
        removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
        setUnitGhost(null); if (moving) { setTimeout(() => { dragged.current = false; }, 0); setSel(null); } return;
      }
      if (!moving) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 8) return; moving = true; dragged.current = true; setMenu(null); holdZoom(true); show(); }
      setUnitGhost({ id: u.id, x: ev.clientX, y: ev.clientY });
      const c = under(ev.clientX, ev.clientY).c; if (c === null || c === endOf().c) return;
      if (c === start.c) { if (path.length) { path = []; show(); } return; } // back to where it started: the whole path is erased
      const back = path.findIndex((l) => l.c === c);
      if (back >= 0) { path = path.slice(0, back + 1); show(); return; } // back over the path: erase the steps after that square
      const to: Loc = { c, r: endOf().r };
      if (check(s, { t: 'move', unit: u.id, path: [...path, to] }).ok) { path = [...path, to]; show(); }
    };
    const up = () => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      setUnitGhost(null); if (!moving) return; holdZoom(false);
      setTimeout(() => { dragged.current = false; }, 0);
      if (!path.length) { setSel({ k: 'unit', id: u.id }); return; }
      const end = endOf(); const via = path.map((l) => sqName(l.c)).join(' → ');
      const opts: Opt[] = [...shootOpts(u, end.c), ...attackTargets(s, u, end).map((tg): Opt => ({ label: `Move via ${via}, attack ${tg.site ? 'the site' : unitCard(s, s.units[tg.unit!]).name}`, action: { t: 'move', unit: u.id, path, attack: tg } }))];
      const moveOnly: Action = { t: 'move', unit: u.id, path };
      if (!opts.length) { if (explain(moveOnly)) act(moveOnly); else setSel({ k: 'unit', id: u.id }); return; }
      if (check(s, moveOnly).ok) opts.push({ label: `Move here via ${via}`, action: moveOnly });
      setMenu({ c: end.c, opts });
    };
    addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }
  function startDrag(inst: string) { dragged.current = true; setMenu(null); setSel({ k: 'hand', inst }); setDrag({ inst, c: null, unit: null }); }
  /** The joint (where four squares meet) nearest a point over the realm, as the engine's top-left square of that 2×2 area. */
  const jointAt = (x: number, y: number): number | null => {
    const mat = scroller.current?.querySelector<HTMLElement>('.mat'); if (!mat) return null;
    // the point on the board's own plane (the perspective view tilts it, so a plain offset from its screen box is wrong)
    const toMat = screenToMat(mat); const W = mat.offsetWidth, H = mat.offsetHeight;
    const [lx, ly] = toMat ? toMat(x, y) : (() => { const r = mat.getBoundingClientRect(); return [((x - r.left) / r.width) * W, ((y - r.top) / r.height) * H]; })();
    if (!(lx >= 0 && lx <= W && ly >= 0 && ly <= H)) return null;
    const gap = parseFloat(getComputedStyle(mat).paddingLeft) || 0;
    const jx = Math.max(1, Math.min(COLS - 1, Math.round(((lx - gap) / (W - 2 * gap)) * COLS)));
    const jy = Math.max(1, Math.min(CELLS / COLS - 1, Math.round(((ly - gap) / (H - 2 * gap)) * (CELLS / COLS))));
    return jointCell(jx, jy);
  };
  function moveDrag(inst: string, x: number, y: number) {
    if (cardOf(s, inst).type === 'Aura') { const j = jointAt(x, y); setDrag((d) => (d && d.j === j ? d : { inst, c: null, unit: null, j })); return; }
    const u = under(x, y); setDrag((d) => (d && d.c === u.c && d.unit === u.unit ? d : { inst, ...u }));
  }
  function dropHand(inst: string, x: number, y: number) {
    const { c, unit } = under(x, y);
    setDrag(null); setTimeout(() => { dragged.current = false; }, 0);
    // let go over the hand: the card moves to that place in the hand (the order is yours alone; the game does not use it)
    { const hand = document.querySelector<HTMLElement>('.hand'); const r = hand?.getBoundingClientRect();
      if (r && c === null && y >= r.top - 30 && y <= r.bottom + 30 && x >= r.left - 60 && x <= r.right + 60) {
        const others = [...hand!.querySelectorAll<HTMLElement>('.handcard')].filter((el) => el.dataset.inst !== inst);
        const at = others.filter((el) => { const b = el.getBoundingClientRect(); return b.left + b.width / 2 < x; }).length;
        const now = shownHand.filter((k) => k !== inst); now.splice(at, 0, inst); setHandOrder(now); setSel(null); return;
      } }
    if (!canDrag) { setSel(null); return; }
    if (cardOf(s, inst).type === 'Aura') { const j = jointAt(x, y); if (j === null) setSel(null); else play(inst, j); return; }
    if (c === null) { setSel(null); return; } // let go outside the realm: back to hand
    const d = cardOf(s, inst);
    if (d.type === 'Site') { const a: Action = { t: 'playSite', inst, c }; if (explain(a)) act(a); else setSel(null); return; }
    if (d.type === 'Magic') { setSel(null); setCast({ k: 'cast', inst, at: c, ...(unit ? { unit } : {}) }); return; } // the square it was dropped on is the target location
    if (d.type === 'Artifact' && unit && s.units[unit]?.owner === who && !d.effects.some((e) => e.who === 'target' && e.on === 'genesis')) { play(inst, c, unit); return; } // dropped on one of your units: it carries the artifact
    if (!summonCells(s, who, d).includes(c)) { explain({ t: 'cast', inst, c }); setSel(null); return; }
    play(inst, c);
  }
  const bottomPlayer: PlayerId = flip ? 1 : 0; // whose home row is at the bottom of the screen

  const order = [...Array(CELLS).keys()]; if (flip) order.reverse();
  /** Joint jx,jy on screen (1-based, counted from the top-left) → the engine's top-left square of the four around it. */
  function jointCell(jx: number, jy: number) { const di = (jy - 1) * COLS + (jx - 1); const o = [...Array(CELLS).keys()]; if (flip) o.reverse(); return Math.min(o[di], o[di + 1], o[di + COLS], o[di + COLS + 1]); }
  const areaPos = (c: number) => { const idx = [c, c + 1, c + COLS, c + COLS + 1].map((x) => order.indexOf(x)); return { left: Math.min(...idx.map((i) => i % COLS)), top: Math.min(...idx.map((i) => Math.floor(i / COLS))) }; };
  const placingAura = myInput && !s.pending && sel?.k === 'hand' && selCard?.type === 'Aura';
  const auraAt = placingAura ? (drag ? drag.j ?? null : hoverJoint) : null;
  const rubble = useMemo(() => Object.values(s.cards).find((c) => c.name.toLowerCase() === 'rubble'), [s.cards]);
  const unitsByCell = useMemo(() => { const m = new Map<number, Unit[]>(); for (const u of Object.values(s.units)) { const c = shownCell(s, u); if (!m.has(c)) m.set(c, []); m.get(c)!.push(u); } return m; }, [s]);
  // a unit that occupies several squares (Jormungand: all outer locations) is also shown, as a linked copy, on each of its other squares
  const echoesByCell = useMemo(() => { const m = new Map<number, Unit[]>(); for (const u of Object.values(s.units)) for (const c of occupiedCells(s, u)) if (c !== shownCell(s, u)) { if (!m.has(c)) m.set(c, []); m.get(c)!.push(u); } return m; }, [s]);
  const pend = settling ? undefined : s.pending; // a prompt for you waits until the AI's move has landed
  const pendUnits = pend ? responders(s) : [];
  // other answers to an attack: the attacked unit gets away, or a reaction spell from hand (rule cluster evade-attack)
  const pendActs = pend && pend.kind === 'defend' ? legalActions(s).filter((a): a is Extract<Action, { t: 'respond' }> => a.t === 'respond') : [];
  const evades = pendActs.filter((a) => a.evade);
  const boost = pendActs.find((a) => a.boost)?.boost?.inst;
  const responding = !!pend && pend.kind !== 'allocate' && (hot || decides(pend.by));

  const cellPos = (c: number) => { const i = order.indexOf(c); return [((i % COLS) + 0.5) * 100, (Math.floor(i / COLS) + 0.5) * 100] as const; };
  // the seats stay put on a steered turn: your panel at the bottom, the other player's at the top
  const seat: PlayerId = hot ? viewer : g.local; const opp = other(seat);
  const openMenu = () => setTableMenu(true);
  const leaveGame = () => { if (confirm('Leave this game?')) { useStore.getState().leave(); useStore.setState({ game: null }); } };

  return (
    <div className={`table board-${boardSize} view-${tilt ? 'perspective' : 'overhead'} ${settings.infoPanel !== true ? 'no-info' : ''} ${settings.logHidden ? 'log-hidden' : ''} land-${settings.landMotion ?? 'calm'}`} style={{ '--pace': pace, ...(settings.railWidth ? { '--rw-user': `${settings.railWidth}px` } : {}) } as React.CSSProperties}
      onClick={(e) => { // a click on empty table puts down what was picked up
        if (peek && !(e.target as HTMLElement).closest('.handcard')) setPeek(null);
        if (dragged.current || (e.target as HTMLElement).closest('button, a, input, select, textarea, label, summary, [role=dialog], [data-cell], [data-unit], .cellmenu, .handcard, .spell-veil, .sheet-veil, .cardlink')) return;
        if (sel || menu) { setSel(null); setMenu(null); }
      }}>
      <ElementAura s={s} />
      {upright && <div className="turn-sideways" role="alert"><span className="turn-phone" aria-hidden /><p>Turn your phone sideways to play.</p>
        <button className="ghost" onClick={() => setPlayUpright(true)}>Play upright anyway</button></div>}

      <main className="mat-wrap">
        <OppHand g={g} p={opp} pace={pace} />
        <PlayerStrip g={g} p={opp} manual={manual} onLog={() => setLogOpen(true)} />
        <div className="turnbar">
          <AnimatePresence mode="wait">
            <motion.div key={s.turn + ':' + s.active + s.phase} className={`turnchip p${s.active} ${aiThinking && !myInput ? 'thinking' : ''}`} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 * pace }}>
              {s.phase === 'over' ? `${PNAME(g, s.winner!)} wins` : s.phase === 'mulligan' ? 'Opening hands' : `Turn ${s.turn} · ${PNAME(g, s.active)}${s.possessed === s.active ? `, steered by ${PNAME(g, other(s.active))}` : ''}`}
            </motion.div>
          </AnimatePresence>
          {herald && !(myInput && s.phase === 'draw') ? <Herald h={herald} /> : g.tutorial && myInput && s.phase !== 'draw' && !pend && !drag && !selCard && !selUnit && !placingAura && hasLessonGoal(g) ? <LessonGoal /> : <span className="hint">
            {s.phase === 'over' ? '' : !myInput ? (aiWaiting ? `${PNAME(g, who)} moved. Tap Continue for the next move.` : '')
              : pend ? '' : s.phase === 'draw' ? 'Draw a card: your spellbook or your atlas.'
              : placingAura ? 'An aura goes on a joint where four squares meet and affects those four. Choose a glowing joint, or drag the card to one.'
              : drag ? 'Drag onto a glowing square and let go.' : selCard ? (selCard.type === 'Site' ? 'Choose a glowing square for this site.' : selCard.type === 'Magic' ? (alts.some((a) => a.t === 'cast' && a.as === 'spirit' && sel?.k === 'hand' && a.inst === sel.inst) ? 'A glowing square summons it as a Spirit; click the card again to cast it.' : 'Opening the spell…') : selCard.type === 'Artifact' && hiUnits.size ? 'Choose one of your sites, or a glowing unit to carry it.' : 'Choose one of your sites.')
              : selUnit ? (selUnit.owner === who && selUnit.follow?.kind === 'step' && followSteps(selUnit).length ? `${unitCard(s, selUnit).name} may take one step now: tap a green square or drag it there, or do something else to skip it.`
                : selUnit.owner === who && shotTargets(selUnit).length ? 'Green squares: move. Red: attack, or shoot it (Ranged).' : 'Green squares: move. Red squares: something to attack.') : ''}
          </span>}
          <button className="viewchip pacechip" onClick={() => setSettings({ view: tilt ? 'overhead' : 'perspective' })} aria-pressed={tilt}
            aria-label={tilt ? 'Perspective view: switch to the overhead view' : 'Overhead view: switch to the perspective view'}
            data-tip={tilt ? 'Perspective: your side of the realm is nearer and larger. Click for the overhead view, every square the same size. (V)' : 'Overhead: every square the same size. Click to lean the realm back so your side is nearer and larger. (V)'}>
            <span aria-hidden>{tilt ? '◭' : '▦'}</span><span className="lbl">{tilt ? 'Perspective' : 'Overhead'}</span>
          </button>
          <button className="pacechip menuchip" onClick={openMenu} aria-label="Menu: leave the game, game log, table options" data-tip="Leave the game, the game log, manual tools, speed, board and sound">
            <span aria-hidden>☰</span><span className="lbl">Menu</span>
          </button>
        </div>

        {/* the square's menu (move, attack, shoot...) opens at the left of the table, outside the realm, so the Perspective tilt
            and the turn line can't squash or hide it; the chosen square keeps its outline on the board */}
        <AnimatePresence>
          {menu && !narrow && (
            <motion.div key={menu.c} className="cellmenu side" role="dialog" aria-label="Choose an action" initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18 * pace }} onClick={(e) => e.stopPropagation()}>
              <header><h2>{selUnit ? unitCard(s, selUnit).name : 'Choose'} → {'ABCDE'[xy(menu.c)[0]]}{4 - xy(menu.c)[1]}</h2><button className="iconbtn" onClick={() => setMenu(null)} aria-label="Close">✕</button></header>
              {menu.opts.map((o, i) => <button key={i} disabled={o.off} onClick={() => runOpt(o)}>{o.label}{o.hint && <small>{o.hint}</small>}</button>)}
              {menu.opts.some((o) => o.action?.t === 'move' && o.action.attack) && <small className="menu-note">Or click the red-outlined target on the board.</small>}
              {s.sites[menu.c] && !s.sites[menu.c]!.inst && menu.opts.some((o) => o.action?.t === 'move') && <small className="menu-note">Rubble belongs to no player, so it can't be attacked; units on it can.</small>}
              <button className="ghost" onClick={() => setMenu(null)}>Cancel</button>
            </motion.div>
          )}
        </AnimatePresence>

        <div className={`board-scroll ${zoomed ? 'zoomed' : ''}`} ref={scroller}>
          <div className="realm-zoom" ref={zoomLayer}>
          <div className={`mat ${pickUnits || (responding && pendUnits.length) ? 'pick-units' : ''} ${boardPick ? 'pick-cells' : ''}`} onClick={() => { if (dragged.current) return; setSel(null); setMenu(null); }}>
            <RealmPlatform />
            <svg className="rune-ring" viewBox="-100 -100 200 200" aria-hidden><RuneRing /></svg>
            {(['tl', 'tr', 'br', 'bl'] as const).map((k) => <i key={k} className={`mat-corner ${k}`} aria-hidden />)}
            {order.map((c, di) => {
              const site = s.sites[c]; const d = site?.inst ? cardOf(s, site.inst) : undefined; const hi = hiCells.get(c);
              const rub = site && !site.inst ? rubble : undefined; // Rubble is a token card in the pool: show its art and let it be read like any card
              const [x, y] = xy(c); const mark = herald?.marks.get(c);
              // a long press on a square with cards on it opens the battlefield view of it; an empty site opens its card as before
              // a long press on anything in a square holding two or more cards opens it too, since the pieces there are small and overlap
              const here = (unitsByCell.get(c)?.length ?? 0) + (echoesByCell.get(c)?.length ?? 0) + s.perms.filter((m) => m.c === c && !m.carrier && m.kind !== 'aura').length;
              const sTags = site ? siteStatuses(s, c) : []; const sHp = hoverProps(d ?? rub, sTags.length ? statusTokens(sTags) : undefined, here ? () => openField(c) : undefined); const crowdLong = here > 1 ? (id?: string) => () => openField(c, id) : undefined;
              return (
                <div key={c} className={`cell ${site ? (site.inst ? 'site' : 'rubble') : 'void'} ${site?.owner != null ? 'own' + site.owner : ''} ${site?.inst && site.owner === other(bottomPlayer) ? 'away' : ''} ${new Set([...(unitsByCell.get(c) ?? []), ...(echoesByCell.get(c) ?? [])].map((u) => u.owner)).size > 1 ? 'both' : ''} ${hi ? 'hi-' + hi : ''} ${boardPick && pickedOnBoard.includes(c) ? 'picked' : ''} ${d ? 'el-' + mainElement(d) : ''} ${mark ? `mark-${mark} mp${herald!.p}` : ''} ${drag?.c === c ? (hi || (selCard?.type === 'Magic' && !hiUnits.size) ? 'drop-ok' : 'drop-no') : ''} ${menu?.c === c && menuAttack({ site: true }) ? 'site-tgt' : ''} ${menu?.c === c || (selUnit?.c === c && selUnit.owner === who && !menu) ? 'menu-open' : ''} ${lit.includes(c) ? 'lit' : ''}`}
                  onClick={(e) => { e.stopPropagation(); clickCell(c); }} {...sHp} onPointerDown={(e) => { sHp.onPointerDown(e); siteDown(c, e); }} data-cell={c}>
                  {d && <><span className="land-slab" aria-hidden /><span className="land-drain" aria-hidden /><span className="land-ripple" aria-hidden /></>}
                  {d && <SiteArt id={d.id} />}
                  {d && <LandEdge theme={landTheme(d)} />}
                  {rub && <SiteArt id={rub.id} upright={rub.type !== 'Site'} />}
                  {d && <div className="site-label" style={{ '--nl': d.name.length, '--np': Object.values(d.thresholds).reduce((a, b) => a + b, 0) } as React.CSSProperties}><span>{d.name}</span><Pips t={d.thresholds} /></div>}
                  {site && !site.inst && <div className="site-label"><span>Rubble</span></div>}
                  {sTags.length > 0 && <StatusTags names={sTags} site />}
                  {route && route.some((l) => l.c === c) && <span className="route-step" aria-label="On the chosen route">{route.map((l, k) => (l.c === c ? k + 1 : null)).filter(Boolean).join(', ')}</span>}
                  {s.marks?.some((m) => m.c === c && m.kind === 'fire') && <span className="burn-mark" data-tip={`Burning: ${s.marks.find((m) => m.c === c)!.from} passed through here this turn`} aria-label="Burning">🔥</span>}
                  {site?.trap && site.owner === viewer && <span className="trap-mark" {...hoverProps(cardOf(s, site.trap))} onMouseLeave={clearZoom} aria-label={`Your face-down trap: ${cardOf(s, site.trap).name}. Your opponent sees ${d?.name ?? 'an Ordinary site'}.`}>⚠ {cardOf(s, site.trap).name}</span>}
                  <span className="coord">{'ABCDE'[x]}{4 - y}</span>
                  {abilReady.has('s:' + c) && <span className="abil-mark site" data-tip="This site has an ability you can use now: click the square">✦</span>}
                  {selUnit && selUnit.c === c && selUnit.owner === who && myInput && !menu && !cast && !unitGhost && (() => { const ao = unitAbilOpts(selUnit); return ao.length > 0 && (
                    <div className="abil-pop" onClick={(e) => e.stopPropagation()} role="group" aria-label={`${unitCard(s, selUnit).name}: abilities`}>
                      {ao.map((o, i) => <button key={i} disabled={o.off} data-tip={o.hint} onClick={() => runOpt(o)}>{o.label.length > 40 ? o.label.slice(0, 38) + '…' : o.label}</button>)}
                    </div>); })()}
                  {([0, 1] as PlayerId[]).filter((q) => s.players[q].portals?.includes(c)).map((q) => <span key={q} className={`portal p${q}`} data-tip={`${PNAME(g, q)}'s Harbinger square: once on their turn they may cast a minion here for 1 less`}>✧</span>)}
                  {([other(bottomPlayer), bottomPlayer] as PlayerId[]).map((p) => (
                    <div key={p} className={`side ${p === bottomPlayer ? 'near' : 'far'}`}>
                      {s.perms.filter((m) => m.c === c && m.owner === p && !m.carrier && m.kind !== 'aura').map((m) => {
                        const pc = cardOf(s, m.inst); const off = permOff(s, m); const hp = hoverProps(pc, off ? statusTokens(['Disabled']) : undefined, crowdLong?.(), undefined, false);
                        return <span key={m.id} className={`perm p${m.owner} ${abilReady.has('p:' + m.id) ? 'has-abil' : ''} ${off ? 'off' : ''}`} {...hp} onClick={(e) => { if (manual) { e.stopPropagation(); act({ t: 'manual', op: 'destroyPerm', perm: m.id }); return; } const ao = abilities.filter((x) => 'perm' in x.src && x.src.perm === m.id).map(abilOpt); if (ao.length && !cast) { e.stopPropagation(); setSel(null); setMenu({ c, opts: ao }); } }} data-tip={manual ? 'Manual: destroy' : pc.name}>{m.kind === 'aura' ? '◌' : '◆'}</span>;
                      })}
                      {(unitsByCell.get(c) ?? []).filter((u) => u.owner === p).map((u) => <UnitToken key={u.id} s={s} u={u} away={p !== bottomPlayer} pace={pace} selected={selUnit?.id === u.id} target={hiUnits.has(u.id) || focusUnit === u.id || (menu?.c === c && !!menuAttack({ unit: u.id })) || (responding && u.id === pend!.attacker) || (pend?.kind === 'allocate' && !!pend.foes?.includes(u.id))} respond={pickUnits ? (pickUnits.includes(u.id) ? (pickedOnBoard.includes(u.id) ? 'on' : 'can') : undefined) : responding && pendUnits.includes(u.id) ? (picks.includes(u.id) ? 'on' : 'can') : undefined} dropping={drag?.unit === u.id && hiUnits.has(u.id)} dragging={unitGhost?.id === u.id} grab={canMoveUnit(u)} abil={abilReady.has('u:' + u.id) || s.perms.some((m) => m.carrier === u.id && abilReady.has('p:' + m.id))} onClick={(e) => clickUnit(u, e)} onPointerDown={(e) => unitDown(u, e)} onLong={crowdLong?.(u.id)} />)}
                      {(echoesByCell.get(c) ?? []).filter((u) => u.owner === p).map((u) => <UnitToken key={'echo:' + u.id} echo s={s} u={u} away={p !== bottomPlayer} pace={pace} selected={selUnit?.id === u.id} target={hiUnits.has(u.id) || focusUnit === u.id} onClick={(e) => clickUnit(u, e)} onLong={crowdLong?.(u.id)} />)}
                    </div>
                  ))}
                  {drag?.c === c && hi === 'place' && <span className="drop-label">{selCard?.type === 'Magic' ? 'Release to cast it here' : 'Release to play here'}</span>}
                </div>
              );
            })}
            {(() => {
              // each aura's area (2×2, or a single square) is outlined over the squares it affects, and the aura's own card sits where
              // those squares meet (a single square: on its corner; a border aura: on the middle of its border). Several at one spot fan out.
              const seen = new Map<string, number>();
              return s.perms.filter((m) => m.kind === 'aura').map((m) => {
                const pc = cardOf(s, m.inst); const lasts = pc.effects.find((e) => e.op === 'lasts')?.n;
                const cells = m.wall !== undefined ? [m.c, m.wall] : permCells(s, m);
                const area = cells.map((c) => order.indexOf(c)).filter((i) => i >= 0); if (!area.length) return null;
                const xs = area.map((i) => i % COLS), ys = area.map((i) => Math.floor(i / COLS));
                const left = Math.min(...xs), top = Math.min(...ys); const aw = Math.max(...xs) - left + 1, ah = Math.max(...ys) - top + 1;
                // where the card goes, in squares from the realm's top-left corner
                const wall = m.wall !== undefined; const one = !wall && area.length === 1;
                const px = one ? left + 0.82 : left + aw / 2, py = one ? top + 0.2 : top + ah / 2;
                const spot = `${px},${py}`; const k = seen.get(spot) ?? 0; seen.set(spot, k + 1);
                const ao = abilities.filter((x) => 'perm' in x.src && x.src.perm === m.id).map(abilOpt);
                const tip = manual ? 'Manual: dispel' : `${pc.name}${lasts ? ` (${m.turns ?? 0} of ${lasts} turns)` : ''}${one ? ': affects this square' : wall ? ': on the border between these squares' : ': affects the four squares around it'}`;
                return <Fragment key={m.id}>
                  {!wall && <div className={`aura-area p${m.owner}`} style={{ '--ax': left, '--ay': top, '--aw': aw, '--ah': ah } as React.CSSProperties} aria-hidden />}
                  <AuraCard card={pc} owner={m.owner} away={m.owner !== bottomPlayer} k={k} x={px} y={py} lasts={lasts ? `${m.turns ?? 0}/${lasts}` : undefined} abil={abilReady.has('p:' + m.id)} tip={tip}
                    onClick={(e) => { e.stopPropagation(); if (manual) { act({ t: 'manual', op: 'destroyPerm', perm: m.id }); return; } if (ao.length && !cast) { setSel(null); setMenu({ c: m.c, opts: ao }); } }} />
                </Fragment>;
              });
            })()}
            {placingAura && auraAt !== null && (() => { const a = areaPos(auraAt); return <div className="aura-area preview" style={{ '--ax': a.left, '--ay': a.top } as React.CSSProperties} aria-hidden />; })()}
            {placingAura && Array.from({ length: (COLS - 1) * (CELLS / COLS - 1) }, (_, k) => {
              const jx = (k % (COLS - 1)) + 1, jy = Math.floor(k / (COLS - 1)) + 1; const c = jointCell(jx, jy);
              return <button key={k} className={`joint ${auraAt === c ? 'on' : ''}`} style={{ '--jx': jx, '--jy': jy } as React.CSSProperties} aria-label={`Place the aura on the joint between row ${jy} and ${jy + 1}, column ${jx} and ${jx + 1}`}
                data-tip="Place the aura here: it affects the four squares around this joint"
                onMouseEnter={() => setHoverJoint(c)} onMouseLeave={() => setHoverJoint((h) => (h === c ? null : h))}
                onClick={(e) => { e.stopPropagation(); setHoverJoint(null); play(sel!.inst, c); }} />;
            })}
            {([bottomPlayer, other(bottomPlayer)] as PlayerId[]).map((p) => <PileBank key={p} g={g} p={p} near={p === bottomPlayer}
              canDraw={p === who && myInput && !pend && s.phase === 'draw'} onDraw={(deck) => act({ t: 'draw', deck })} />)}
            <RealmFx s={s} viewer={seat} near={bottomPlayer} />
            {!hot && <Reveal s={s} viewer={viewer} near={bottomPlayer} at={(c) => { const [x, y] = cellPos(c); return [x / COLS, y / 4]; }} />}
          </div>
          </div>
          {zoomed && <button className="zoom-fit" onClick={(e) => { e.stopPropagation(); unzoom(); }} aria-label="Zoom back out to the whole realm">⤢</button>}
        </div>

        <div className="actionbar">
          {responding && pend && <div className="respondbar" role="group" aria-label={pend.kind === 'defend' ? 'Defend' : 'Intercept'}>
            <p><b>{PNAME(g, pend.by)}: {pend.kind === 'defend' ? 'defend?' : 'intercept?'}</b>{' '}
              {unitCard(s, s.units[pend.attacker]).name} {pend.kind === 'defend' ? `attacks ${pend.target?.site ? 'your site' : unitCard(s, s.units[pend.target!.unit!]).name}` : 'moved in with your untapped units'} at {'ABCDE'[xy(pend.loc.c)[0]]}{4 - xy(pend.loc.c)[1]}.
              {pendUnits.length ? ` ${touchUI ? 'Tap' : 'Click'} the glowing units to ${pend.kind} with them.` : ` None of your units can ${pend.kind}.`}</p>
            {pend.kind === 'defend' && pend.target?.unit && picks.length > 0 && <label className="switch"><input type="checkbox" checked={removeOrig} onChange={(e) => setRemoveOrig(e.target.checked)} /> Take {unitCard(s, s.units[pend.target.unit]).name} out of the fight</label>}
            <div className="row">
              <button onClick={() => act({ t: 'respond', units: [] })}>{pend.kind === 'defend' ? 'No defenders' : 'Let it pass'}</button>
              {evades.map((a, i) => <button key={i} onClick={() => act(a)} data-tip={a.evade?.inst ? RULE_TIP(s, a.evade.inst) : undefined}>{evadeLabel(s, a)}</button>)}
              <button className="primary" disabled={!picks.length} onClick={() => act({ t: 'respond', units: picks, removeOriginal: removeOrig, ...(boost && boostOn && picks.length ? { boost: { inst: boost, unit: picks[0] } } : {}) })}>{pend.kind === 'defend' ? 'Defend' : 'Intercept'}{picks.length ? ` with ${picks.length}` : ''}</button>
            </div>
            {boost && picks.length > 0 && <label className="switch"><input type="checkbox" checked={boostOn} onChange={(e) => setBoostOn(e.target.checked)} /> Cast {cardOf(s, boost).name} on {unitCard(s, s.units[picks[0]]).name}</label>}
            </div>}
          {aiWaiting && <button className="primary pulse" onClick={() => useStore.getState().aiNext()}>Continue ▸ <small>{PNAME(g, who)}'s next move</small></button>}
          {myInput && !pend && s.phase === 'draw' && (<>
            <button className="deckpile bar spellbook" disabled={!me.spellbook.length} onClick={() => act({ t: 'draw', deck: 'spellbook' })} data-tip="Draw a spell: minions, magic, auras, artifacts" aria-label={`Draw a spell (${me.spellbook.length} left)`}><span className="pile-sigil" aria-hidden>✦</span><span className="pile-name">Spellbook</span><span className="pile-n">{me.spellbook.length}</span></button>
            <button className="deckpile bar atlas" disabled={!me.atlas.length} onClick={() => act({ t: 'draw', deck: 'atlas' })} data-tip="Draw a site: sites give mana and threshold" aria-label={`Draw a site (${me.atlas.length} left)`}><span className="pile-sigil" aria-hidden>◈</span><span className="pile-name">Atlas</span><span className="pile-n">{me.atlas.length}</span></button>
          </>)}
          {myInput && !pend && s.phase === 'main' && (<>
            {(abilities.length > 0 || alts.length > 0 || me.cemetery.some((i) => cardOf(s, i).effects.some((e) => e.op === 'castRule' && e.fromCemetery))) && <button className="ability" onClick={() => setAbilOpen(true)} data-tip="Abilities of your units, sites and artifacts that you use when you choose">✦<span className="long"> Abilities</span> ({abilities.filter((x) => x.ok).length + alts.length})</button>}
            <button disabled={s.units[me.avatar].tapped || !me.atlas.length} onClick={() => act({ t: 'drawSite' })} data-tip="Avatar ability: tap to draw a site instead of playing one"><span className="long">Tap Avatar: draw a site</span><span className="short">Draw a site</span></button>
            {g.mode === 'ai' && !g.tutorial && <button disabled={!canUndo} onClick={undo} data-tip={canUndo ? 'Take back your last move' : 'Nothing to take back. Moves that draw a card, pass the turn, or that the opponent has answered cannot be undone.'}>Undo</button>}
            {selUnit && selUnit.owner === who && !selUnit.tapped && moveOf(s, selUnit) > 0 && (route
              ? <span className="route-bar"><b>Route:</b> {route.length ? route.map((l) => sqName(l.c)).join(' → ') : 'choose the first glowing square'}
                  <button disabled={!route.length} onClick={() => setSel({ k: 'unit', id: selUnit.id, route: route.slice(0, -1) })}>Undo step</button>
                  {!pathMatters(s, selUnit) && <button onClick={() => setSel({ k: 'unit', id: selUnit.id })} data-tip="Go back to choosing only where it ends up">Any route</button>}</span>
              : <button onClick={() => setSel({ k: 'unit', id: selUnit.id, route: [] })} data-tip="Choose the squares it passes through, one step at a time">Choose the route</button>)}
            {(sel || menu) && <button className="cancel-act" onClick={() => escRef.current()} data-tip="Stop what you started: put the selected card or unit back (Esc does the same)">✕ Cancel <kbd>Esc</kbd></button>}
            <button className="end" onClick={() => act({ t: 'endTurn' })} data-tip="Damage on your minions clears and unspent mana is lost">End turn</button>
          </>)}
          {manual && selUnit && (<span className="manualbar">
            <b>{unitCard(s, selUnit).name}</b>
            <button onClick={() => act({ t: 'manual', op: 'damage', unit: selUnit.id, n: 1 })}>1 damage</button>
            <button onClick={() => act({ t: 'manual', op: 'tap', unit: selUnit.id })}>Tap / untap</button>
            {!selUnit.avatar && <button onClick={() => act({ t: 'manual', op: 'destroy', unit: selUnit.id })}>Destroy</button>}
            {s.perms.filter((m) => m.kind === 'artifact' && m.c === selUnit.c && !m.carrier).map((m) => <button key={m.id} onClick={() => act({ t: 'manual', op: 'carry', perm: m.id, unit: selUnit.id })}>Pick up {cardOf(s, m.inst).name}</button>)}
            {s.perms.filter((m) => m.carrier === selUnit.id).map((m) => <button key={m.id} onClick={() => act({ t: 'manual', op: 'carry', perm: m.id })}>Put down {cardOf(s, m.inst).name}</button>)}
          </span>)}
        </div>

        <PlayerStrip g={g} p={seat} manual={manual} onLog={() => setLogOpen(true)} near />
        <div className="hand" style={{ '--n': Math.max(1, me.hand.length) } as React.CSSProperties}>
          <AnimatePresence>
            {(curtainFor === null ? shownHand : []).map((inst, i) => {
              const d = cardOf(s, inst); const on = sel?.k === 'hand' && sel.inst === inst;
              const mid = (me.hand.length - 1) / 2; const hp = hoverProps(d); const lifted = touchUI && peek === inst && !on;
              return (
                <motion.button key={inst} layout layoutId={inst} className={`handcard ${on ? 'on' : ''} ${lifted ? 'lifted' : ''}`} initial={{ y: 60, opacity: 0 }}
                  animate={{ y: lifted ? '-42%' : on ? -22 : Math.abs(i - mid) * 3, opacity: 1, rotate: on || lifted ? 0 : (i - mid) * 1.6, scale: lifted ? 1.28 : 1, zIndex: lifted ? 30 : on ? 6 : 0 }} exit={{ y: -40, opacity: 0 }}
                  whileHover={{ y: lifted ? '-42%' : -18, rotate: 0, zIndex: lifted ? 30 : 5 }} transition={spring(pace, 420, 30)} onClick={() => tapHand(inst)} {...hp}
                  onPointerDown={(e) => { handTouch.current = { touch: e.pointerType !== 'mouse', slid: false }; hp.onPointerDown(e); }}
                  onPointerMove={(e) => { hp.onPointerMove(e); if (e.pointerType === 'mouse') sheen(e); else slideHand(e); }}
                  data-inst={inst} drag={!touchUI || lifted || on} dragSnapToOrigin dragMomentum={false} dragElastic={0} whileDrag={{ scale: 0.9, rotate: 0, zIndex: 60, opacity: 0.95, filter: 'drop-shadow(0 28px 22px rgba(0,0,0,.75))' }}
                  style={drag?.inst === inst ? { pointerEvents: 'none', zIndex: 60 } : undefined}
                  onDragStart={() => startDrag(inst)} onDrag={(_e, info) => moveDrag(inst, info.point.x - window.scrollX, info.point.y - window.scrollY)} onDragEnd={(_e, info) => dropHand(inst, info.point.x - window.scrollX, info.point.y - window.scrollY)}
                  onContextMenu={(e) => { if (manual) { e.preventDefault(); act({ t: 'manual', op: 'discard', p: viewer, inst }); } else hp.onContextMenu(e); }}>
                  <CardFace card={d} size="sm" />
                </motion.button>
              );
            })}
          </AnimatePresence>
        </div>
      </main>

      {/* one column on the right: the opponent's plate, the card viewer and the game log between, your plate.
          The CARD and LOG tabs on its inner edge put either away; with both away it slims to the two plates. */}
      <RailGrip width={settings.railWidth} />
      <div className="rail-tabs">
        <button className="info-toggle" aria-expanded={settings.infoPanel === true} aria-label={settings.infoPanel !== true ? 'Show the card viewer' : 'Hide the card viewer'}
          onClick={() => useStore.getState().setSettings({ infoPanel: settings.infoPanel !== true })}
          data-tip={settings.infoPanel !== true ? 'Show the card viewer' : 'Hide the card viewer and give the board the room'}>
          <span aria-hidden>{settings.infoPanel !== true ? '‹' : '›'}</span><small aria-hidden>Card</small>
        </button>
        <button className="log-toggle" aria-expanded={!settings.logHidden} aria-label={settings.logHidden ? 'Show the game log' : 'Hide the game log'}
          onClick={() => useStore.getState().setSettings({ logHidden: !settings.logHidden })}
          data-tip={settings.logHidden ? 'Show the game log' : 'Hide the game log and give the board the room'}>
          <span aria-hidden>{settings.logHidden ? '‹' : '›'}</span><small aria-hidden>Log</small>
        </button>
      </div>
      <aside className="rail right">
        <PlayerPanel g={g} p={opp} manual={manual} />
        <div className="rail-mid">
          {settings.infoPanel === true && (railFits && pinned ? (
            <div className="pinned">
              <header><h2>{pinned.name}</h2><button className="iconbtn" onClick={() => useInspect.getState().open(null)} aria-label="Close" data-tip="Back to the card under the pointer">✕</button></header>
              <Preview card={pinned} nav={pinNav} tokens={pinTokens} tokensOn={pinnedHead} />
              <RuleTicket key={pinned.id} card={pinned} />
            </div>
          ) : <Preview />)}
          {!settings.logHidden && <RailLog s={s} g={g} />}
        </div>
        <PlayerPanel g={g} p={seat} manual={manual} />
      </aside>

      {/* ---- overlays ---- */}
      <AnimatePresence>
        {menu && narrow && (
          <motion.div className="sheet-veil cellsheet" key="cellmenu" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMenu(null)}>
            <motion.div className="sheet" initial={{ y: 40 }} animate={{ y: 0 }} exit={{ y: 40 }} transition={spring(pace, 420, 34)} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Choose a move">
              <header><h2>{selUnit ? unitCard(s, selUnit).name : 'Choose'} → {'ABCDE'[xy(menu.c)[0]]}{4 - xy(menu.c)[1]}</h2><button className="iconbtn" onClick={() => setMenu(null)} aria-label="Close">✕</button></header>
              {menu.opts.map((o, i) => <button key={i} disabled={o.off} onClick={() => runOpt(o)}>{o.label}{o.hint && <small>{o.hint}</small>}</button>)}
            </motion.div>
          </motion.div>
        )}
        {tableMenu && (
          <motion.div className="sheet-veil" key="menu" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setTableMenu(false)}>
            <motion.div className="sheet" initial={{ y: 40 }} animate={{ y: 0 }} exit={{ y: 40 }} transition={spring(pace, 420, 34)} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Table options">
              <header><h2>Menu</h2><button className="iconbtn" onClick={() => setTableMenu(false)} aria-label="Close">✕</button></header>
              <div className="sheet-actions top">
                <button onClick={() => { setTableMenu(false); setLogOpen(true); }}>Game log</button>
                <button onClick={() => { setTableMenu(false); openSettings('feedback'); }}>Report a problem or wish</button>
                <button onClick={() => { setTableMenu(false); openSettings('table'); }}>All settings</button>
                <button className="danger" onClick={leaveGame}>Leave game</button>
              </div>
              <label className="switch big manual-switch"><input type="checkbox" checked={manual} onChange={(e) => setManual(e.target.checked)} /> <span>Manual tools <small>Move, tap and destroy cards by hand, for card text the table can't apply yet.</small></span></label>
              <TableOptions />
              <p className="fineprint">Unofficial fan project, not affiliated with Erik's Curiosa. The game is saved; Table at the top of the page brings you back to it.</p>
            </motion.div>
          </motion.div>
        )}
        {abilOpen && (
          <motion.div className="sheet-veil" key="abil" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setAbilOpen(false)}>
            <motion.div className="sheet" initial={{ y: 40 }} animate={{ y: 0 }} exit={{ y: 40 }} transition={spring(pace, 420, 34)} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Abilities">
              <header><h2>Abilities</h2><button className="iconbtn" onClick={() => setAbilOpen(false)} aria-label="Close">✕</button></header>
              <p className="note">Abilities you use when you choose. Tap abilities tap the card; the others can be used once per turn.</p>
              {me.cemetery.filter((i) => cardOf(s, i).effects.some((e) => e.op === 'castRule' && e.fromCemetery)).map((i) => { const cd = cardOf(s, i); return (
                <button key={i} className="abil-row" onClick={() => { setAbilOpen(false); if (cd.type === 'Magic') play(i); else { setSel({ k: 'hand', inst: i }); toast(`Choose one of your sites for ${cd.name}.`); } }}><b>{cd.name}</b> <span>Cast it from your cemetery (costs {cd.cost})</span></button>); })}
              {alts.map((a, i) => <button key={'alt' + i} className="abil-row" onClick={() => { setAbilOpen(false); act(a); }}><b>{altLabel(a).split(':')[0].split(' as ')[0].split(' from ')[0]}</b> <span>{altLabel(a)}</span></button>)}
              {abilities.map((x, i) => <button key={i} className="abil-row" disabled={!x.ok} onClick={() => { setAbilOpen(false); setCast({ k: 'ability', src: x.src, fx: x.fx }); }}><b>{x.name}</b> <span>{x.on === 'tap' ? 'Tap → ' : ''}{x.label}</span>{!x.ok && <small>{x.why}</small>}</button>)}
            </motion.div>
          </motion.div>
        )}
        {cast && <CastModal key={JSON.stringify(cast)} g={g} req={cast} close={(next) => { setCast(next ?? null); setFocusUnit(null); }} focus={setFocusUnit} />}
        {logOpen && (
          <motion.div className="sheet-veil" key="log" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setLogOpen(false)}>
            <motion.div className="sheet tall" initial={{ y: 40 }} animate={{ y: 0 }} exit={{ y: 40 }} transition={spring(pace, 420, 34)} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Game log">
              <header><h2>Game log</h2><button className="iconbtn" onClick={() => setLogOpen(false)} aria-label="Close">✕</button></header>
              <LogPanel s={s} g={g} id="log-sheet" />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {unitGhost && s.units[unitGhost.id] && <div className="unit-ghost" style={{ left: unitGhost.x, top: unitGhost.y }} aria-hidden><CardFace card={unitCard(s, s.units[unitGhost.id])} size="sm" /></div>}
      <AnimatePresence>
        {pend?.kind === 'allocate' && (() => {
          const atk = s.units[pend.attacker]; const total = atk ? strikeOf(s, atk) : 0; const foes = pend.foes ?? [];
          const sum = foes.reduce((n, id) => n + (split[id] ?? 0), 0);
          const set = (id: string, d: number) => setSplit({ ...split, [id]: Math.max(0, (split[id] ?? 0) + d) });
          return (
            <motion.div className="prompt" initial={{ opacity: 0, y: -12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              {(hot || decides(pend.by)) && atk ? (<>
                <h3>{PNAME(g, pend.by)}: split {unitCard(s, atk).name}'s strike</h3>
                <p>It strikes once for {total} damage, shared among the {foes.length} enemies in the fight as you choose; an enemy can get 0. Each enemy strikes back as normal.
                  {' '}<a href={codexUrl('Fight')} target="_blank" rel="noreferrer">Fight ↗</a></p>
                <div className="alloc">{foes.map((id) => { const f = s.units[id]; if (!f) return null; const left = f.avatar ? null : Math.max(0, defenseOf(s, f) - f.damage);
                  return <div key={id} className="alloc-row" {...hoverProps(unitCard(s, f))}>
                    <span>{unitCard(s, f).name}{left !== null && <small> · dies at {has(s, atk, 'Lethal') ? 1 : left}</small>}</span>
                    <span className="stepper"><button onClick={() => set(id, -1)} aria-label={`1 less to ${unitCard(s, f).name}`} disabled={!(split[id] ?? 0)}>−</button><b>{split[id] ?? 0}</b><button onClick={() => set(id, 1)} aria-label={`1 more to ${unitCard(s, f).name}`} disabled={sum >= total}>+</button></span>
                  </div>; })}</div>
                <div className="row">
                  <span className="hint">{sum === total ? 'All damage assigned.' : `${total - sum} left to assign.`}</span>
                  <button className="primary" disabled={sum !== total} onClick={() => act({ t: 'allocate', split: Object.fromEntries(foes.map((id) => [id, split[id] ?? 0])) })}>Strike</button>
                </div>
              </>) : <p>Waiting for {PNAME(g, pend.by)} to split the damage…</p>}
            </motion.div>);
        })()}
        {pend && pend.kind !== 'allocate' && !responding && (
          <motion.div className="prompt" initial={{ opacity: 0, y: -12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <p>Waiting for {PNAME(g, pend.by)} to decide whether to {pend.kind}…</p>
          </motion.div>
        )}
      </AnimatePresence>

      {s.phase === 'mulligan' && curtainFor === null && (hot || (who === g.local && !settling)) && (
        <div className="veil"><div className="dialog wide opening">
          <h2>{PNAME(g, who)}: opening hand</h2>
          <p>Keep this hand, or tap up to three cards to send them to the bottom of their decks and draw that many new ones. You get one mulligan.</p>
          <p className="mull-hint">{mouseZoom ? 'Rest the pointer on a card to see it bigger, or right-click it to open it full size.' : <>Tap ⤢&#xFE0E; on a card, or press and hold it, to see it bigger.</>}</p>
          {(['Site', 'Spell'] as const).map((kind) => {
            const row = s.players[who].hand.filter((inst) => (cardOf(s, inst).type === 'Site') === (kind === 'Site'));
            return row.length > 0 && (
              <div key={kind} className="mullgroup">
                <h3>{kind === 'Site' ? 'From your atlas' : 'From your spellbook'}</h3>
                <div className="mullrow">{row.map((inst) => (
                  <div key={inst} className="mullslot">
                    <button className={`handcard ${mull.includes(inst) ? 'out' : ''}`} aria-pressed={mull.includes(inst)} {...hoverProps(cardOf(s, inst))} onClick={() => setMull(mull.includes(inst) ? mull.filter((x) => x !== inst) : mull.length < 3 ? [...mull, inst] : mull)}><CardFace card={cardOf(s, inst)} size="xl" /></button>
                    {/* a tap on the card picks it for the mulligan, so seeing it bigger gets its own button */}
                    {!mouseZoom && <button className="mull-zoom" onClick={() => { clearZoom(); useInspect.getState().open(cardOf(s, inst)); }} aria-label={`See ${cardOf(s, inst).name} bigger`} data-tip="See it bigger">⤢&#xFE0E;</button>}
                  </div>
                ))}</div>
              </div>
            );
          })}
          <div className="row"><button className="primary" onClick={() => { clearZoom(); act({ t: 'mulligan', cards: mull }); }}>{mull.length ? `Swap ${mull.length} card${mull.length > 1 ? 's' : ''}` : 'Keep this hand'}</button></div>
        </div></div>
      )}
      {curtainFor !== null && s.phase !== 'over' && (
        <div className="veil solid"><div className="dialog">
          <h2>Pass the device to {PNAME(g, curtainFor)}</h2>
          <p>The other hand is hidden.</p>
          <div className="row"><button className="primary" onClick={() => { setSeen(curtainFor); setCurtainFor(null); }}>I'm {PNAME(g, curtainFor)} — show my hand</button></div>
        </div></div>
      )}
      {s.phase === 'over' && !g.tutorial && <GameOver g={g} s={s} hot={hot} pace={pace} />}
      <Battlefield g={g} near={bottomPlayer} viewer={viewer} />
    </div>
  );
}

/** The end of a game: the final blow plays out on the realm first, then the outcome is named from the viewer's side. */
function GameOver({ g, s, hot, pace }: { g: Game; s: GameState; hot: boolean; pace: number }) {
  const [shown, setShown] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setShown(true), 1500 * pace); return () => clearTimeout(t); }, [pace]);
  if (!shown) return null;
  const won = s.winner === g.local; const name = PNAME(g, s.winner!);
  const cause = [...s.log].reverse().find((l) => !/wins|^Turn \d+/.test(l.text))?.text;
  return (
    <div className={`veil gameover ${hot ? '' : won ? 'won' : 'lost'} p${s.winner}`}>
      <motion.div className="dialog" initial={{ scale: 0.85, opacity: 0, y: 20 }} animate={{ scale: 1, opacity: 1, y: 0 }} transition={{ duration: 0.6 * pace, ease: 'easeOut' }}>
        <motion.h2 initial={{ letterSpacing: '0.5em', opacity: 0 }} animate={{ letterSpacing: '0.12em', opacity: 1 }} transition={{ duration: 1.1 * pace, ease: 'easeOut' }}>{hot ? `${name} prevails` : won ? 'Victory' : 'Defeat'}</motion.h2>
        <p className="claim">{name} claims the realm.</p>
        {cause && <p className="cause">{names(g, cause)}</p>}
        <div className="row"><button className="primary" onClick={() => { useStore.getState().leave(); useStore.setState({ game: null }); }}>Back to setup</button></div>
      </motion.div>
    </div>
  );
}

/** The battlefield view: one square opened large, its site across the middle, the far player's units above it and the near
 *  player's below, each unit with the artifacts it carries tucked behind. Opened by a long press on a square with cards on it. */
const useField = create<{ c: number | null; focus?: string }>(() => ({ c: null }));
const openField = (c: number, focus?: string) => { clearZoom(); useField.setState({ c, focus }); };
const closeField = () => useField.setState({ c: null, focus: undefined });

function Battlefield({ g, near, viewer }: { g: Game; near: PlayerId; viewer: PlayerId }) {
  const c = useField((f) => f.c); const focus = useField((f) => f.focus);
  const s = g.state;
  useEffect(() => { if (c === null) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !useInspect.getState().card) closeField(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [c]);
  useEffect(() => closeField, []); // leaving the table puts it away
  const site = c === null ? null : s.sites[c];
  const siteCard = site?.inst ? cardOf(s, site.inst) : site ? Object.values(s.cards).find((x) => x.name.toLowerCase() === 'rubble') : undefined;
  const units = c === null ? [] : Object.values(s.units).filter((u) => occupiedCells(s, u).includes(c));
  const onSite = c === null ? [] : s.perms.filter((m) => m.c === c && !m.carrier && m.kind !== 'aura');
  const auras = c === null ? [] : s.perms.filter((m) => m.kind === 'aura' && permCells(s, m).includes(c));
  // card width: the widest row (a unit with carried cards takes more room) has to fit across, and three bands of cards down
  const slots = (p: PlayerId) => units.filter((u) => u.owner === p).reduce((n, u) => n + (u.tapped ? 88 / 63 : 1) + 0.28 * s.perms.filter((m) => m.carrier === u.id).length, 0);
  const wide = Math.max(1, slots(near), slots(other(near)), 88 / 63 + 0.75 * (onSite.length + auras.length));
  const open = (card: CardDef, stack?: CardDef[]) => useInspect.getState().open(card, stack ? { stack } : undefined);
  const row = (p: PlayerId) => {
    const mine = units.filter((u) => u.owner === p);
    return (
      <div className={`bf-row ${p === near ? 'near' : 'far'} p${p}`}>
        <div className="bf-who">{PNAME(g, p)}{p === viewer ? ' (you)' : ''}</div>
        <div className="bf-cards">
          {mine.length ? mine.map((u) => <FieldUnit key={u.id} s={s} u={u} focus={u.id === focus} open={open} />) : <span className="bf-none">No units here</span>}
        </div>
      </div>
    );
  };
  return (
    <AnimatePresence>
      {c !== null && site !== undefined && (
        <motion.div key="bf" className="bf-veil" style={{ '--slots': wide } as React.CSSProperties} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onClick={(e) => { if (e.target === e.currentTarget || (e.target as Element).classList?.contains('bf-cards') || (e.target as Element).classList?.contains('bf-row')) closeField(); }}
          role="dialog" aria-label={`Battlefield at ${sqName(c)}${siteCard ? `: ${siteCard.name}` : ''}`}>
          <header className="bf-head">
            <b>{siteCard?.name ?? 'Void'}</b><small>{sqName(c)}{site?.owner != null ? ` · ${PNAME(g, site.owner)}'s site` : ''} · tap a card to read it</small>
            <button className="bf-close" onClick={closeField} aria-label="Close the battlefield view">✕</button>
          </header>
          {row(other(near))}
          <div className="bf-site">
            {auras.map((m) => <FieldCard key={m.id} card={cardOf(s, m.inst)} cls="bf-aside" label="Aura over this square" open={open} />)}
            {siteCard ? <FieldCard card={siteCard} cls="bf-sitecard" open={open} /> : <div className="bf-void">Void</div>}
            {onSite.map((m) => <FieldCard key={m.id} card={cardOf(s, m.inst)} cls={`bf-aside p${m.owner}`} label={`${PNAME(g, m.owner)}'s ${cardOf(s, m.inst).type.toLowerCase()} on the site`} open={open} />)}
            {site?.trap && site.owner === viewer && <FieldCard card={cardOf(s, site.trap)} cls="bf-aside trap" label="Your face-down trap" open={open} />}
          </div>
          {row(near)}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function FieldCard({ card, cls, label, open, stack }: { card: CardDef; cls: string; label?: string; open: (c: CardDef, stack?: CardDef[]) => void; stack?: CardDef[] }) {
  return (
    <button className={`bf-card ${cls}`} {...hoverProps(card, undefined, undefined, stack)} onClick={(e) => { e.stopPropagation(); open(card, stack); }} aria-label={`${label ? label + ': ' : ''}${card.name}`}>
      <CardFace card={card} size="sm" />
    </button>
  );
}

/** A unit in the battlefield view: its card, what it carries fanned out behind it, its power and life, and its statuses in words. */
function FieldUnit({ s, u, focus, open }: { s: GameState; u: Unit; focus: boolean; open: (c: CardDef, stack?: CardDef[]) => void }) {
  const d = unitCard(s, u);
  const carried = s.perms.filter((m) => m.carrier === u.id).map((m) => cardOf(s, m.inst));
  const stack = carried.length ? [d, ...carried] : undefined;
  const atk = power(s, u); const def = defenseOf(s, u);
  const life = u.avatar ? s.players[u.owner].life : def - u.damage;
  const flying = !u.avatar && u.r !== 'under' && has(s, u, 'Airborne');
  const tags = [u.tapped ? 'Tapped' : '', flying ? 'Airborne' : '', ...unitTags(s, u).map((x) => (x === 'Entered this turn' ? 'New this turn' : x))].filter(Boolean);
  return (
    <div className={`bf-unit p${u.owner} ${u.tapped ? 'tapped' : ''} ${focus ? 'focus' : ''}`} style={{ '--n': carried.length } as React.CSSProperties}>
      <div className="bf-stack">
        {carried.map((card, k) => (
          <button key={k} className="bf-card bf-carried" style={{ '--k': carried.length - k } as React.CSSProperties} {...hoverProps(card, undefined, undefined, stack)}
            onClick={(e) => { e.stopPropagation(); open(card, stack); }} aria-label={`${d.name} carries ${card.name}`}><CardFace card={card} size="sm" /></button>
        )).reverse()}
        <button className="bf-card bf-main" {...hoverProps(d, undefined, undefined, stack)} onClick={(e) => { e.stopPropagation(); open(d, stack); }}
          aria-label={`${d.name}${u.avatar ? ', avatar' : ''}, power ${atk}, ${u.avatar ? 'life' : 'defense left'} ${life}${tags.length ? ', ' + tags.join(', ') : ''}`}>
          <CardFace card={d} size="sm" />
        </button>
      </div>
      <div className="bf-stats">
        <span className={`bf-pw ${atk > d.attack ? 'up' : atk < d.attack ? 'down' : ''}`} title="Power">⚔ {atk}</span>
        <span className={`bf-life ${u.damage ? 'hurt' : ''}`} title={u.avatar ? 'Life' : 'Defense left after damage'}>{u.avatar ? '♥' : '⛨'} {life}{!u.avatar && u.damage ? `/${def}` : ''}</span>
      </div>
      {tags.length > 0 && <div className="bf-tags">{tags.map((t) => <span key={t}>{t}</span>)}</div>}
    </div>
  );
}

/** A carried artifact, filed behind its bearer like a card tucked behind another: its top and right edges show. k counts back from the bearer. */
function FiledCard({ card, k, stack, onLong }: { card: CardDef; k: number; stack: CardDef[]; onLong?: () => void }) {
  const art = useArt(card.id);
  return <span className={`filed-card ${art ? '' : 'bare'}`} style={{ ['--k' as string]: k }} {...hoverProps(card, undefined, onLong, stack, false)} aria-label={`Carrying ${card.name}`}>
    {art ? <img src={art} alt="" draggable={false} /> : <b>{card.name}</b>}
  </span>;
}
/** An aura's own card, standing where the squares it affects meet. Hover or long-press it to read it. */
function AuraCard({ card, owner, away, k, x, y, lasts, abil, tip, onClick }: { card: CardDef; owner: PlayerId; away?: boolean; k: number; x: number; y: number; lasts?: string; abil: boolean; tip: string; onClick: (e: React.MouseEvent) => void }) {
  const art = useArt(card.id);
  return <span role="button" tabIndex={0} className={`aura-card p${owner} ${away ? 'away' : ''} ${art ? '' : 'bare'} ${abil ? 'has-abil' : ''}`} style={{ '--jx': x, '--jy': y, '--k': k } as React.CSSProperties}
    {...hoverProps(card)} onClick={onClick} data-tip={tip} aria-label={`Aura: ${card.name}${lasts ? `, ${lasts} turns` : ''}`}>
    {art ? <img src={art} alt="" draggable={false} /> : <b>{card.name}</b>}
    {lasts && <span className="aura-lasts">{lasts}</span>}
  </span>;
}
/**
 * The void takes on the elements of the sites in play. Each element gets a glow centred on where its
 * sites are, growing and brightening with the total threshold of that element on the board.
 */
/** Very faint washes behind the whole table that strengthen as each element's threshold builds up in the realm. */
function ElementAura({ s }: { s: GameState }) {
  const total = useMemo(() => {
    const n: Record<string, number> = {};
    for (const site of Object.values(s.sites)) { if (!site?.inst) continue; const th = cardOf(s, site.inst).thresholds; for (const e of ELEMENTS) n[e] = (n[e] ?? 0) + (th[e] ?? 0); }
    return n;
  }, [s.sites]);
  return <div className="table-aura" aria-hidden>{ELEMENTS.map((e) => <i key={e} className={e} style={{ ['--i' as string]: Math.min(1, (total[e] ?? 0) / 6) }} />)}</div>;
}
/** One player's decks beside the realm, as the rulebook's setup picture lays them out (p. 11): atlas sideways, spellbook upright
 *  below it, the cemetery nearest the player. Your own sit at your right, your opponent's at theirs (top left on your screen).
 *  The collection, when the deck has one, is a fourth pile at the far end (its place is this app's choice, not the rulebook's). */
function PileBank({ g, p, near, canDraw, onDraw }: { g: Game; p: PlayerId; near: boolean; canDraw: boolean; onDraw: (deck: 'spellbook' | 'atlas') => void }) {
  const s = g.state; const pl = s.players[p]; const name = g.names[p];
  const dead = pl.cemetery.length ? cardOf(s, pl.cemetery[pl.cemetery.length - 1]) : undefined;
  const coll = pl.collection ?? [];
  const deck = (k: 'spellbook' | 'atlas', n: number) => (
    <button key={k} className={`pile deckpile ${k} ${canDraw && n ? 'can-draw' : ''}`} disabled={!canDraw || !n} style={{ '--depth': Math.min(7, Math.ceil(n / 9)) } as React.CSSProperties}
      onClick={(e) => { e.stopPropagation(); onDraw(k); }}
      data-tip={canDraw ? (k === 'spellbook' ? `Draw a spell: minions, magic, auras, artifacts (${n} left)` : `Draw a site: sites give mana and threshold (${n} left)`) : `${name}'s ${k}: ${n} ${k === 'spellbook' ? 'spells' : 'sites'} left`}
      aria-label={canDraw ? `Draw ${k === 'spellbook' ? 'a spell' : 'a site'} (${n} left)` : `${name}'s ${k}, ${n} left`}>
      {n > 0 ? <CardBack kind={k} /> : <span className="pile-empty">empty</span>}
      <span className="pile-n">{n}</span>
    </button>);
  const grave = (
    <div key="grave" className={`pile cemetery ${dead ? '' : 'none'}`} style={{ '--depth': Math.min(5, Math.ceil(pl.cemetery.length / 6)) } as React.CSSProperties} {...hoverProps(dead)}
      data-tip={`${name}'s cemetery: ${pl.cemetery.slice(-12).reverse().map((i) => cardOf(s, i).name).join(', ') || 'empty'}`} aria-label={`${name}'s cemetery, ${pl.cemetery.length} cards`}>
      {dead ? <CardFace card={dead} size="xs" /> : <span className="pile-empty">cemetery</span>}
      {pl.cemetery.length > 0 && <span className="pile-n">{pl.cemetery.length}</span>}
    </div>);
  // the owner may look through their own collection in the hover; the other player sees how many cards it holds
  const mine = p === (g.mode === 'hotseat' ? actor(s) : g.local);
  const collection = coll.length > 0 && (
    <div key="coll" className="pile collection" style={{ '--depth': Math.min(4, Math.ceil(coll.length / 3)) } as React.CSSProperties}
      data-tip={mine ? `Your collection: ${coll.map((i) => cardOf(s, i).name).join(', ')}` : `${name}'s collection: ${coll.length} cards outside the decks`} aria-label={`${name}'s collection, ${coll.length} cards`}>
      <CardBack kind="spellbook" label="Collection" />
      <span className="pile-n">{coll.length}</span>
    </div>);
  const piles = [collection, deck('atlas', pl.atlas.length), deck('spellbook', pl.spellbook.length), grave].filter(Boolean);
  return <div className={`bank ${near ? 'near' : 'far'} p${p}`} onClick={(e) => e.stopPropagation()}>{near ? piles : piles.reverse()}</div>;
}
/** The other player's hand, face down along the far edge of the table and fanned as if held from across it.
 *  Each card shows the back of the deck it came from, so sites and spells can be told apart, as with real cards. */
function OppHand({ g, p, pace }: { g: Game; p: PlayerId; pace: number }) {
  const s = g.state; const hand = s.players[p].hand; const name = g.names[p];
  const sites = hand.filter((i) => cardOf(s, i).type === 'Site').length; const spells = hand.length - sites;
  // one pivot for the whole fan, beyond the far edge where their fingers hold it; the spread narrows per card as the hand grows
  const mid = (hand.length - 1) / 2; const step = hand.length > 1 ? Math.min(12, 72 / (hand.length - 1)) : 0;
  const tip = hand.length ? `${name}'s hand: ${hand.length} card${hand.length === 1 ? '' : 's'} (${spells} spell${spells === 1 ? '' : 's'}, ${sites} site${sites === 1 ? '' : 's'})` : `${name}'s hand is empty`;
  return (
    <div className={`opp-hand p${p}`} style={{ '--n': Math.max(1, hand.length) } as React.CSSProperties} data-tip={tip} aria-label={tip} role="img">
      <AnimatePresence initial={false}>
        {hand.map((inst, i) => (
          // seen from across the table their right-hand cards (which lie on top in their fan) are on our left
          <motion.div key={inst} className="oppcard" style={{ zIndex: hand.length - i }} initial={{ y: '-60%', rotate: 0, opacity: 0 }} animate={{ y: 0, rotate: (i - mid) * -step, opacity: 1 }}
            exit={{ y: '30%', opacity: 0 }} transition={spring(pace, 260, 28)}>
            <CardBack kind={cardOf(s, inst).type === 'Site' ? 'atlas' : 'spellbook'} upright />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
/** The back of a spellbook or atlas card: the image from Art Sync if one was found (or chosen in Settings), otherwise a drawn back.
 *  `upright` is for a card held in hand: an atlas back is stood on end like the spellbook backs beside it. */
function CardBack({ kind, label, upright }: { kind: 'spellbook' | 'atlas'; label?: string; upright?: boolean }) {
  const art = useArt(BACK_ID[kind]);
  const [tall, setTall] = useState(false); // an atlas back saved upright is turned to lie sideways like the deck
  const turn = kind === 'atlas' && (upright ? !tall : tall);
  return art ? <><img className={`back-art ${turn ? 'turn' : ''}`} src={art} alt="" draggable={false} onLoad={(e) => setTall(e.currentTarget.naturalHeight > e.currentTarget.naturalWidth)} />{label && <span className="pile-tag">{label}</span>}</>
    : <span className={`back-drawn ${kind}`} aria-hidden><span className="pile-sigil">{kind === 'spellbook' ? '✦' : '◈'}</span>{!upright && <span className="pile-name">{label ?? (kind === 'spellbook' ? 'Spellbook' : 'Atlas')}</span>}</span>;
}
/** True while a touch phone is held clearly upright. Read from the real visible size, not the orientation media query, which can be stale at launch
 *  from the Home Screen or on a folding phone's other screen; it is checked again shortly after opening, on rotate, resize and fold. A nearly square
 *  screen is never counted as upright, and this only matters on the table (the hook lives there). */
function useUprightPhone() {
  const read = () => { const v = window.visualViewport; const w = v?.width ?? innerWidth, h = v?.height ?? innerHeight;
    return matchMedia('(pointer: coarse)').matches && Math.min(w, h) <= 820 && h > w * 1.25; };
  const [up, setUp] = useState(read);
  useEffect(() => {
    const check = () => setUp(read());
    const timers = [150, 600, 1500].map((ms) => setTimeout(check, ms));
    addEventListener('resize', check); addEventListener('orientationchange', check); window.visualViewport?.addEventListener('resize', check); screen.orientation?.addEventListener?.('change', check);
    return () => { timers.forEach(clearTimeout); removeEventListener('resize', check); removeEventListener('orientationchange', check); window.visualViewport?.removeEventListener('resize', check); screen.orientation?.removeEventListener?.('change', check); };
  }, []);
  return up;
}

/** Two-finger pinch zoom and pan of the realm on touch screens. Only the realm moves; the panels around it stay.
 *  The zoom is a transform on the realm, so taps, drags and board picks still land on what is under the finger. It resets when the view changes.
 *  The zoom is written straight onto the zoom layer's style, never through React state: a re-render on every finger
 *  move made the cards' layout animations (framer-motion `layout`) read the new zoom as the cards having moved, so
 *  they chased their squares and flew off them. React only hears when zoom turns on or off.
 *  Against stutter on iPhone: the two fingers are followed by identifier (wherever the second one lands), the whole
 *  page's own pinch is held off while the table is up (otherwise Safari zoomed the page as well and the two zooms
 *  fought), at most one change is drawn per frame, and a unit or site drag the first finger began is dropped. */
const pinch = { on: false };
function usePinchZoom(ref: React.RefObject<HTMLDivElement | null>, layer: React.RefObject<HTMLDivElement | null>, resetKey: string) {
  const [zoomed, setZoomed] = useState(false);
  const cur = useRef({ z: 1, x: 0, y: 0 });
  const isZoomed = useRef(false);
  const apply = useCallback((p: { z: number; x: number; y: number }) => {
    cur.current = p; const el = layer.current;
    if (el) el.style.transform = p.z > 1.01 ? `translate3d(${p.x}px, ${p.y}px, 0) scale(${p.z})` : '';
    const on = p.z > 1.01; if (on !== isZoomed.current) { isZoomed.current = on; setZoomed(on); }
  }, [layer]);
  const reset = useCallback(() => apply({ z: 1, x: 0, y: 0 }), [apply]);
  useEffect(() => { reset(); }, [resetKey, reset]);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    let g: { a: number; b: number; d: number; mx: number; my: number; z: number; x: number; y: number } | null = null;
    let want: { z: number; x: number; y: number } | null = null; let frame = 0;
    const pair = (e: TouchEvent, a?: number, b?: number) => {
      const ts = [...e.touches]; const A = a === undefined ? ts[0] : ts.find((t) => t.identifier === a); const B = b === undefined ? ts[1] : ts.find((t) => t.identifier === b);
      if (!A || !B) return null; const r = el.getBoundingClientRect();
      return { a: A.identifier, b: B.identifier, d: Math.hypot(A.clientX - B.clientX, A.clientY - B.clientY), mx: (A.clientX + B.clientX) / 2 - r.left, my: (A.clientY + B.clientY) / 2 - r.top, w: r.width, h: r.height };
    };
    const begin = (e: TouchEvent) => { const t = pair(e); if (!t) return; g = { a: t.a, b: t.b, d: t.d, mx: t.mx, my: t.my, ...(want ?? cur.current) }; pinch.on = true; holdZoom(true); };
    const finish = () => { g = null; pinch.on = false; holdZoom(false); };
    // the gesture starts on the realm: the first finger there, the second anywhere
    const start = (e: TouchEvent) => { if (e.touches.length < 2) return; if (e.cancelable) e.preventDefault(); begin(e); };
    const startAnywhere = (e: TouchEvent) => {
      if (e.touches.length < 2 || el.contains(e.target as Node)) return; // the realm's own listener has it
      if (![...e.touches].some((t) => el.contains(t.target as Node))) return; // two fingers elsewhere: not the realm's pinch
      if (e.cancelable) e.preventDefault(); begin(e);
    };
    const move = (e: TouchEvent) => {
      if (!g) return; if (e.cancelable) e.preventDefault();
      const t = pair(e, g.a, g.b); if (!t) return;
      const z = Math.max(1, Math.min(3.5, g.z * (t.d / Math.max(1, g.d))));
      // the point of the realm that was under the fingers' midpoint stays under it, and follows it as the fingers move;
      // the zoomed realm always covers the play area, so it can't be pushed out of view
      let x = t.mx - (g.mx - g.x) * (z / g.z), y = t.my - (g.my - g.y) * (z / g.z);
      x = Math.min(0, Math.max(t.w * (1 - z), x)); y = Math.min(0, Math.max(t.h * (1 - z), y));
      want = z <= 1.01 ? { z: 1, x: 0, y: 0 } : { z, x, y };
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; if (want) apply(want); want = null; });
    };
    const end = (e: TouchEvent) => {
      if (!g) return; const ids = [...e.touches].map((t) => t.identifier);
      if (ids.includes(g.a) && ids.includes(g.b)) return;
      if (e.touches.length >= 2) begin(e); else finish(); // a finger lifted: carry on with the two still down, if any
    };
    // Safari's own page pinch would zoom the whole app as well as the realm
    const noGesture = (e: Event) => e.preventDefault();
    const opt = { passive: false, capture: true } as const;
    el.addEventListener('touchstart', start, { passive: false });
    document.addEventListener('touchstart', startAnywhere, opt); document.addEventListener('touchmove', move, opt);
    document.addEventListener('touchend', end, true); document.addEventListener('touchcancel', end, true);
    for (const k of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(k, noGesture, opt);
    return () => {
      el.removeEventListener('touchstart', start);
      document.removeEventListener('touchstart', startAnywhere, opt); document.removeEventListener('touchmove', move, opt);
      document.removeEventListener('touchend', end, true); document.removeEventListener('touchcancel', end, true);
      for (const k of ['gesturestart', 'gesturechange', 'gestureend']) document.removeEventListener(k, noGesture, opt);
      if (frame) cancelAnimationFrame(frame); if (g) finish();
    };
  }, [ref, apply]);
  return [zoomed, reset] as const;
}

/** Warped space inside the platform: a turbulent nebula and starlight bent into arcs around the realm's heart, as if space were lensed. Drawn once (fixed seed). */
const WARP = (() => {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const arcs: React.ReactNode[] = [];
  for (let i = 0; i < 140; i++) {
    const r = 18 + Math.pow(rnd(), 0.8) * 230, a0 = rnd() * Math.PI * 2, len = (0.012 + rnd() * 0.045) * (r / 150 + 0.5), tw = 0.15 + (r / 250) * 0.5; // farther out, longer streaks: space is pulled more
    const pt = (a: number) => [250 + Math.cos(a + tw * Math.sin(a)) * r * 1.55, 160 + Math.sin(a + tw * Math.sin(a)) * r * 0.62];
    const [x0, y0] = pt(a0), [x1, y1] = pt(a0 + len), [xm, ym] = pt(a0 + len / 2);
    const w = 0.35 + rnd() * 0.9, o = 0.2 + rnd() * 0.6;
    arcs.push(<path key={i} d={`M${x0.toFixed(1)} ${y0.toFixed(1)} Q${(2 * xm - (x0 + x1) / 2).toFixed(1)} ${(2 * ym - (y0 + y1) / 2).toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`} stroke={rnd() < 0.25 ? '#9fe8ff' : rnd() < 0.5 ? '#e6d8ff' : '#fff'} strokeWidth={w} strokeOpacity={o} strokeLinecap="round" fill="none" />);
  }
  return <>
    <defs>
      <filter id="warp-neb" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.006 0.014" numOctaves="4" seed="11" result="n" />
        <feColorMatrix in="n" type="matrix" values="0 0 0 0 .32  0 0 0 0 .16  0 0 0 0 .62  2.6 0 0 0 -1.15" result="violet" />
        <feTurbulence type="fractalNoise" baseFrequency="0.012 0.03" numOctaves="3" seed="4" result="m" />
        <feColorMatrix in="m" type="matrix" values="0 0 0 0 .1  0 0 0 0 .55  0 0 0 0 .7  3 0 0 0 -1.7" result="teal" />
        <feTurbulence type="turbulence" baseFrequency="0.02" numOctaves="2" seed="3" result="d" />
        <feMerge result="neb"><feMergeNode in="violet" /><feMergeNode in="teal" /></feMerge>
        <feDisplacementMap in="neb" in2="d" scale="38" xChannelSelector="R" yChannelSelector="G" />
      </filter>
      <radialGradient id="warp-core"><stop offset="0" stopColor="#c9b6ff" stopOpacity=".35" /><stop offset=".35" stopColor="#6a4fd0" stopOpacity=".18" /><stop offset="1" stopColor="#000" stopOpacity="0" /></radialGradient>
    </defs>
    <rect width="500" height="320" filter="url(#warp-neb)" opacity=".5" />
    <ellipse cx="250" cy="160" rx="210" ry="110" fill="url(#warp-core)" />
    {[0.55, 0.85, 1.2].map((k, i) => <ellipse key={'r' + i} cx="250" cy="160" rx={120 * k * 1.55} ry={120 * k * 0.62} fill="none" stroke="#b9a6ff" strokeOpacity={0.09 - i * 0.02} strokeWidth={1.2} strokeDasharray={`${18 + i * 10} ${9 + i * 6}`} />)}
    <g className="warp-stars">{arcs}</g>
  </>;
})();
/** The plane the realm stands on: warped space with faint grid lines over the squares. */
/** The living surface over a site's art, the torn rock beneath it, and what pours off its near edge: a waterfall
 *  for sea and river sites, molten rock for volcanic ones. */
/** Switched off 2026-12-29 (Jacob: remove the site effects like the waterfall for now). Set true to bring back the
 *  looping surface shimmer, waterfalls and lava, and the Land motion choice in Settings > Table. */
const LAND_FX = false;
function LandEdge({ theme: t }: { theme: LandTheme }) {
  if (!LAND_FX) return <span className={`land-under lt-${t}`} aria-hidden />;
  return <>
    <span className={`land-life lt-${t}`} aria-hidden />
    <span className={`land-under lt-${t}`} aria-hidden />
    {(t === 'sea' || t === 'river') && <span className={`land-fall lt-${t}`} aria-hidden><b><i /><i /></b><i className="mist" /><i className="lip" /></span>}
    {t === 'volcanic' && <span className="land-fall lt-volcanic" aria-hidden><i className="glow" /><b><i /></b><b className="thin"><i /></b><i className="drop" /></span>}
  </>;
}

function RealmPlatform() {
  return <div className="realm-platform" aria-hidden>
    <div className="warp"><svg viewBox="0 0 500 320" preserveAspectRatio="none">{WARP}</svg></div>
    {Array.from({ length: 20 }, (_, i) => <i key={i} />)}
  </div>;
}
function SiteArt({ id, upright }: { id: string; upright?: boolean }) {
  const art = useArt(id);
  return art ? <div className={`site-art-box ${upright ? 'upright' : ''}`}><div className="site-card"><img src={art} alt="" draggable={false} /></div></div> : null;
}

/** Moving light on a hand card under the mouse, so it reads as a glossy physical card. */
function sheen(e: React.PointerEvent<HTMLElement>) {
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
  e.currentTarget.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
}

/** The status words shown on a unit: where it is, protections, and keywords granted by other cards. */
function unitTags(s: GameState, u: Unit): string[] {
  const below = u.r === 'under' ? (isWater(s, u.c) ? 'Submerged' : 'Burrowed') : '';
  return [...new Set([below, warded(s, u) ? 'Ward' : '', hasStealth(s, u) ? 'Stealth' : '', isDisabled(s, u) ? 'Disabled' : '', u.lance ? 'Lance' : '', summoningSick(s, u) ? 'Entered this turn' : '', u.noUntap ? "Won't untap" : '', u.ctrl ? 'Controlled' : '',
    ...(u.mods ?? []).map((m) => m.kw ?? '')])].filter(Boolean);
}

function UnitToken({ s, u, away, echo, pace, selected, target, dropping, dragging, grab, abil, respond, onClick, onPointerDown, onLong }: { s: GameState; u: Unit; /** a copy of a unit that occupies this square too (Jormungand on the realm's edge): clicking it chooses the unit */ echo?: boolean; /** the opponent's card: its face is turned to face them */ away?: boolean; pace: number; selected: boolean; target: boolean; dropping?: boolean; dragging?: boolean; grab?: boolean; abil?: boolean; respond?: 'can' | 'on'; onClick: (e: React.MouseEvent) => void; onPointerDown?: (e: React.PointerEvent) => void; /** a touch long press opens this instead of the card viewer (the battlefield view of a crowded square) */ onLong?: () => void }) {
  const d = unitCard(s, u);
  const carried = s.perms.filter((m) => m.carrier === u.id);
  const filed = carried.map((m) => cardOf(s, m.inst));
  const stack = filed.length ? [d, ...filed] : undefined;
  const art = useArt(d.id);
  const atk = power(s, u); const def = defenseOf(s, u); const boosted = atk !== d.attack || !!u.mods?.length;
  const life = u.avatar ? s.players[u.owner].life : def - u.damage;
  const disabled = isDisabled(s, u);
  const below = u.r === 'under' ? (isWater(s, u.c) ? 'Submerged' : 'Burrowed') : ''; const flying = !u.avatar && u.r !== 'under' && has(s, u, 'Airborne');
  const tags = unitTags(s, u);
  const lanceCard = u.lance ? Object.values(s.cards).find((c) => c.name === 'Lance' && c.category === 'Token') : undefined;
  const hp = hoverProps(d, statusTokens(tags, lanceCard), onLong, stack, false);
  return (
    <motion.button layout layoutId={echo ? undefined : u.inst} className={`unit p${u.owner} ${echo ? 'echo' : ''} ${away ? 'away' : ''} ${d.category === 'Token' ? 'token' : ''} ${u.avatar ? 'avatar' : ''} ${stack ? 'carrying' : ''} ${!u.avatar && summoningSick(s, u) ? 'fresh' : ''} ${u.tapped ? 'tapped' : ''} ${selected ? 'sel' : ''} ${target ? 'tgt' : ''} ${dropping ? 'dropping' : ''} ${dragging ? 'dragging' : ''} ${grab ? 'grab' : ''} ${respond ? 'can-respond' + (respond === 'on' ? ' picked' : '') : ''} ${below ? 'under ' + below.toLowerCase() : ''} ${flying ? 'airborne' : ''} ${isDisabled(s, u) ? 'disabled' : ''} ${!u.avatar && atk > d.attack ? 'pw-up' : !u.avatar && atk < d.attack ? 'pw-down' : ''}`}
      animate={{ rotate: u.tapped ? 90 : 0, scale: selected ? 1.12 : 1 }} transition={spring(pace)} onClick={onClick} {...hp} onPointerDown={(e) => { hp.onPointerDown(e); onPointerDown?.(e); }}
      data-unit={u.id} aria-pressed={respond ? respond === 'on' : undefined} aria-label={`${d.name}${echo ? ', also occupying this square' : ''}${filed.length ? `, carrying ${filed.map((c) => c.name).join(', ')}` : ''}${u.tapped ? ', tapped' : ''}${respond ? (respond === 'on' ? ', chosen' : ', can be chosen') : ''}`}>
      {stack && <span className="filed" data-n={filed.length}>{carried.map((m, k) => ({ m, k })).reverse().map(({ m, k }) => <FiledCard key={m.id} card={filed[k]} k={k + 1} stack={stack} onLong={onLong} />)}</span>}
      {respond === 'on' && <span className="pick-check" aria-hidden>✓</span>}
      {abil && !respond && <span className="abil-mark" data-tip="Has an ability you can use now: click the unit">✦</span>}
      <span className={`unit-face ${art ? '' : `bare el-${mainElement(d)}`}`}>{art ? <img src={art} alt="" draggable={false} /> : <>{(() => { const el = ELEMENTS.find((e) => d.thresholds[e] > 0); return el ? <ElementSign el={el} className="ghost-sign" /> : null; })()}<span className="unit-name" style={{ '--lw': Math.max(...d.name.split(/\s+/).map((w) => w.length)) } as React.CSSProperties}>{d.name}</span></>}</span>
      {u.avatar ? <span className="aura-ring" aria-hidden /> : null}
      {!u.avatar && <motion.span key={u.damage + ':' + life + ':' + atk} className={`badge ${u.damage ? 'hurt' : ''} ${atk > d.attack ? 'up' : atk < d.attack ? 'down' : ''}`} data-tip={atk !== d.attack ? `Power ${atk}: printed ${d.attack}, ${atk > d.attack ? '+' : ''}${atk - d.attack} from cards` : `Power ${atk}`} initial={{ scale: 1.8 }} animate={{ scale: 1 }} transition={spring(pace, 500, 22)}>{atk === def && !u.damage ? atk : `${atk}/${life}`}</motion.span>}
      {boosted && <span className="mods" data-tip={[...(u.mods ?? []).map((m) => `${m.kw ? m.kw : `${m.atk >= 0 ? '+' : ''}${m.atk} power`}${m.turn !== undefined ? ' this turn' : ''} (${m.from})`), atk !== d.attack + (u.mods ?? []).reduce((n, m) => n + m.atk, 0) ? 'boosted by a card nearby' : ''].filter(Boolean).join(', ')}>✦</span>}
      {below && <span className="region-tag">{below === 'Submerged' ? '≈ Submerged' : '▼ Burrowed'}</span>}
      {flying && <span className="region-tag air">▲ Airborne</span>}
      {tags.length > 0 && <StatusTags names={tags} lanceCard={lanceCard} />}
      {art && <span className="plate">{d.name}</span>}
    </motion.button>
  );
}

/** What a status says and its letter: the table of statuses, else a keyword an effect granted. */
const statusInfo = (name: string) => STATUSES[name] ?? { tag: name.slice(0, 2), text: KEYWORD_HELP[name]?.text ?? `${name}, granted by an effect.` };
/** The status tokens lying on a card, for the enlarged card and the card viewer: Lance shows its own token card. */
function statusTokens(names: string[], lanceCard?: CardDef): ZoomToken[] {
  return names.map((name) => ({ name, tag: statusInfo(name).tag, text: statusInfo(name).text, id: name === 'Lance' && lanceCard ? lanceCard.id : 'status:' + name.toLowerCase() }));
}
/** Small coloured squares on a card on the board, one per status (a red D for Disabled); hovering one shows its token card. */
function StatusTags({ names, lanceCard, site }: { names: string[]; lanceCard?: CardDef; site?: boolean }) {
  return <span className={`tags ${site ? 'site-tags' : ''}`}>{names.map((name) => { const st = statusInfo(name); return (
    <span key={name} className={`stag ${statusClass(name)}`} aria-label={name} data-tip={site ? name : undefined}
      onMouseEnter={(e) => { clearZoom(); useStatusPop.setState({ name, text: st.text, card: name === 'Lance' ? lanceCard : undefined, rect: (e.currentTarget.closest('.unit, .cell') ?? e.currentTarget).getBoundingClientRect() }); }}
      onMouseLeave={() => useStatusPop.setState(null)}>{st.tag}</span>); })}</span>;
}

function PlayerPanel({ g, p, manual }: { g: Game; p: PlayerId; manual: boolean }) {
  const s = g.state; const pl = s.players[p]; const t = thresholdOf(s, p);
  const act = useStore((st) => st.act);
  const adj = (op: 'life' | 'mana', n: number) => act({ t: 'manual', op, p, n });
  return (
    <section className={`player p${p} ${s.active === p ? 'active' : ''}`}>
      <header><b>{g.names[p]}</b>{s.active === p && s.phase !== 'over' && <span className="tag">turn</span>}{pl.deathsDoor && <span className="tag danger" data-tip="At 0 life. The next damage after this turn is a death blow. Cannot gain life.">death's door</span>}</header>
      <div className="stats">
        <div className="stat life" data-tip="Avatar life"><i className="sym" aria-hidden>♥</i><Num n={pl.life} className="big" /><small>life</small>{manual && <span className="pm"><button onClick={() => adj('life', -1)}>−</button><button onClick={() => adj('life', 1)}>+</button></span>}</div>
        <div className="stat mana" data-tip="Mana this turn. Each site gives 1 at the start of your turn."><i className="sym" aria-hidden>✦</i><Num n={Math.max(0, pl.mana)} className="big" /><small>mana</small>{manual && <span className="pm"><button onClick={() => adj('mana', -1)}>−</button><button onClick={() => adj('mana', 1)}>+</button></span>}</div>
        <div className="thr" data-tip="Threshold: element symbols on sites you control">{ELEMENTS.map((e) => <span key={e} className={t[e] ? '' : 'zero'}><ElementSign el={e} />{t[e]}</span>)}</div>
      </div>
      <footer>
        <span className="zone" data-tip={`Hand: ${pl.hand.length} cards`} aria-label={`Hand ${pl.hand.length}`}><ZoneIcon k="hand" />{pl.hand.length}</span><span className="zone" data-tip={`Spellbook: ${pl.spellbook.length} spells left`} aria-label={`Spellbook ${pl.spellbook.length}`}><ZoneIcon k="book" />{pl.spellbook.length}</span><span className="zone" data-tip={`Atlas: ${pl.atlas.length} sites left`} aria-label={`Atlas ${pl.atlas.length}`}><ZoneIcon k="atlas" />{pl.atlas.length}</span>
        <span className="zone" data-tip={`Cemetery: ${pl.cemetery.slice(-12).map((i) => cardOf(s, i).name).join(', ') || 'empty'}`} aria-label={`Cemetery ${pl.cemetery.length}`}><ZoneIcon k="grave" />{pl.cemetery.length}</span>
      </footer>
    </section>
  );
}

/** Small line icons for a player's zones; the words are in the hover. */
function ZoneIcon({ k }: { k: 'hand' | 'book' | 'atlas' | 'grave' }) {
  const d = k === 'hand' ? 'M3 5.5 8.5 3l2.6 9.4-5.5 1.6zM9.5 3.6l4.3.4-.8 9.6-2-.2' : k === 'book' ? 'M3 3.5c2-.8 3.6-.6 5 .6 1.4-1.2 3-1.4 5-.6v9c-2-.8-3.6-.6-5 .6-1.4-1.2-3-1.4-5-.6zM8 4.1v9' : k === 'atlas' ? 'M8 2.5 13.5 8 8 13.5 2.5 8zM8 5.5 10.5 8 8 10.5 5.5 8z' : 'M4.5 14V7a3.5 3.5 0 0 1 7 0v7zM8 6.5v4M6.5 8h3M3 14h10';
  return <svg className="zicon" viewBox="0 0 16 16" aria-hidden><path d={d} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}
/** A number that flashes when it changes (life lost, mana spent), so the change is noticed. */
function Num({ n, className }: { n: number; className?: string }) {
  const prev = useRef(n); const dir = n < prev.current ? 'down' : n > prev.current ? 'up' : ''; useEffect(() => { prev.current = n; }, [n]);
  return <span key={n} className={`${className ?? ''} num ${dir}`}>{n}</span>;
}

/** Compact player plate shown above and below the board on phones and small tablets. */
function PlayerStrip({ g, p, manual, onLog, near }: { g: Game; p: PlayerId; manual: boolean; onLog: () => void; near?: boolean }) {
  const s = g.state; const pl = s.players[p]; const t = thresholdOf(s, p);
  const act = useStore((st) => st.act);
  return (
    <section className={`strip p${p} ${near ? 'near' : 'far'} ${s.active === p && s.phase !== 'over' ? 'active' : ''}`}>
      <b className="who">{g.names[p]}</b>
      {pl.deathsDoor && <span className="tag danger">death's door</span>}
      <span className="stat-l"><i className="sym" aria-hidden>♥</i><Num n={pl.life} /><small>life</small>{manual && <><button onClick={() => act({ t: 'manual', op: 'life', p, n: -1 })}>−</button><button onClick={() => act({ t: 'manual', op: 'life', p, n: 1 })}>+</button></>}</span>
      <span className="stat-m"><i className="sym" aria-hidden>✦</i><Num n={Math.max(0, pl.mana)} /><small>mana</small>{manual && <><button onClick={() => act({ t: 'manual', op: 'mana', p, n: -1 })}>−</button><button onClick={() => act({ t: 'manual', op: 'mana', p, n: 1 })}>+</button></>}</span>
      <span className="thr-s">{ELEMENTS.map((e) => t[e] ? <span key={e}><ElementSign el={e} />{t[e]}</span> : null)}</span>
      <button className="counts" onClick={onLog} aria-label="Open the game log">✋{pl.hand.length} · 📖{pl.spellbook.length} · 🗺{pl.atlas.length} · 🪦{pl.cemetery.length}</button>
    </section>
  );
}

const RAIL_MIN = 240, RAIL_STD = 280, RAIL_MAX = 600;
/** The widest the right column may go: 600px, and never more than 45% of the window so the board keeps the rest. */
const railMax = () => Math.max(RAIL_MIN, Math.min(RAIL_MAX, Math.round(window.innerWidth * 0.45)));
const clampRail = (w: number) => Math.round(Math.min(railMax(), Math.max(RAIL_MIN, w)));
/** The grip on the right column's inner edge (computer screens only): drag it left to widen the column, and the card viewer's card grows with it.
 *  While dragging, only the table's CSS width variable changes; the width is saved when the drag ends. Double-click puts it back to the standard width. */
function RailGrip({ width }: { width?: number }) {
  const [drag, setDrag] = useState(false);
  const save = (w: number | undefined) => useStore.getState().setSettings({ railWidth: w });
  const live = (el: HTMLElement, w: number) => { const t = el.closest('.table') as HTMLElement | null; if (!t) return; t.style.setProperty('--rw-user', `${w}px`); };
  const now = width ? clampRail(width) : RAIL_STD;
  return (
    <div className={`rail-grip ${drag ? 'dragging' : ''}`} role="separator" aria-orientation="vertical" aria-label="Drag to widen or narrow the right column"
      aria-valuemin={RAIL_MIN} aria-valuemax={RAIL_MAX} aria-valuenow={now} tabIndex={0}
      data-tip="Drag to widen the column (double-click for the standard width)"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        const el = e.currentTarget; el.setPointerCapture(e.pointerId); setDrag(true);
        const t = el.closest('.table') as HTMLElement; const right = t.getBoundingClientRect().right;
        let w = now;
        const move = (ev: PointerEvent) => { w = clampRail(right - ev.clientX); live(el, w); };
        const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); setDrag(false); save(w); };
        el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => { e.stopPropagation(); const t = e.currentTarget.closest('.table') as HTMLElement | null; t?.style.removeProperty('--rw-user'); save(undefined); }}
      onKeyDown={(e) => { const d = e.key === 'ArrowLeft' ? 20 : e.key === 'ArrowRight' ? -20 : 0; if (!d) return; e.preventDefault(); save(clampRail(now + d)); }} />
  );
}

/** The game log in the right rail. The LOG tab on the rail's edge is its one show/hide control (no second fold inside it). */
function RailLog({ s, g }: { s: GameState; g: Game }) {
  return (
    <div className="raillog open">
      <h2 className="raillog-head">Game log</h2>
      <LogPanel s={s} g={g} />
    </div>
  );
}

function LogPanel({ s, g, id = 'log' }: { s: GameState; g: Game; id?: string }) {
  const rows = s.log.slice(-60);
  useEffect(() => { const el = document.getElementById(id); if (el) el.scrollTop = el.scrollHeight; }, [s.log.length, id]);
  // card names in the log become links: point at one to see the card, right-click (or hold) to read it
  const finder = useMemo(() => {
    const byName = new Map<string, CardDef>(); for (const cid of new Set(Object.values(s.inst))) { const c = s.cards[cid]; if (c && c.name.length > 2) byName.set(c.name, c); }
    if (!byName.size) return null;
    const esc = [...byName.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return { re: new RegExp(`(?<![\\w'])(${esc.join('|')})(?![\\w])`, 'g'), byName };
  }, [s.cards, Object.keys(s.inst).length]);
  const linked = (text: string) => {
    if (!finder) return text;
    const out: React.ReactNode[] = []; let last = 0;
    for (const m of text.matchAll(finder.re)) { const c = finder.byName.get(m[0])!; if (m.index! > last) out.push(text.slice(last, m.index)); out.push(<span key={m.index} className="cardlink" tabIndex={0} {...hoverProps(c)}>{m[0]}</span>); last = m.index! + m[0].length; }
    if (last < text.length) out.push(text.slice(last));
    return out;
  };
  return <div id={id} className="log" aria-live="polite">{rows.map((l, i) => <p key={s.log.length - rows.length + i} className={`${l.p === null ? 'sys' : 'p' + l.p} ${l.manual ? 'man' : ''}`}>{linked(names(g, l.text))}</p>)}</div>;
}
const names = (g: Game, text: string) => text.replace(/\bP([12])\b/g, (_, n) => g.names[Number(n) - 1]);

export function TableOptions() {
  const st = useStore((x) => x.settings); const set = useStore((x) => x.setSettings);
  const pace = st.pace ?? 1;
  return (
    <div className="options">
      <h3 className="optgroup">Speed</h3>
      <div className="opt">
        <span>Animation pace</span>
        <div className="seg">{PACES.map((x) => <button key={x.v} className={pace === x.v ? 'on' : ''} onClick={() => set({ pace: x.v })}>{x.label}</button>)}</div>
        <small>Slows every move, the opponent's turn and the move callouts.</small>
      </div>
      <div className="opt">
        <span>Opponent moves</span>
        <div className="seg">{([[false, 'Play through'], [true, 'Step one at a time']] as const).map(([v, l]) => <button key={l} className={!!st.stepOpponent === v ? 'on' : ''} onClick={() => set({ stepOpponent: v })}>{l}</button>)}</div>
        <small>Step: the AI waits after each move until you tap Continue.</small>
      </div>

      <h3 className="optgroup">The board</h3>
      <div className="opt">
        <span>View</span>
        <div className="seg">{([['overhead', 'Overhead'], ['perspective', 'Perspective']] as const).map(([v, l]) => <button key={v} className={(st.view ?? 'overhead') === v ? 'on' : ''} onClick={() => set({ view: v })}>{l}</button>)}</div>
        <small>Perspective leans the realm back so your side is nearer and larger; overhead shows every square the same size. The V key switches between them.</small>
      </div>
      <div className="opt">
        <span>Board size</span>
        <div className="seg">{([['fit', 'Fit screen'], ['roomy', 'Roomy'], ['spacious', 'Spacious']] as const).map(([v, l]) => <button key={v} className={(st.boardSize ?? 'fit') === v ? 'on' : ''} onClick={() => set({ boardSize: v })}>{l}</button>)}</div>
        <small>Roomy and Spacious give each square room to lay units side by side; drag or scroll the board to pan.</small>
      </div>

      <h3 className="optgroup hover-only">Reading cards</h3>
      <div className="opt wide-only">
        <span>Card panel</span>
        <div className="seg">{([[true, 'Shown'], [false, 'Hidden']] as const).map(([v, l]) => <button key={l} className={(st.infoPanel === true) === v ? 'on' : ''} onClick={() => set({ infoPanel: v })}>{l}</button>)}</div>
        <small>The card viewer on the right of the table. Hovering or right-clicking a card shows the same card, so it can be hidden to give the board more room.</small>
      </div>
      <div className="opt hover-only">
        <span>Enlarge on hover</span>
        <div className="seg">{([[0.2, '0.2 s'], [HOVER_ZOOM, `${HOVER_ZOOM} s`], [1, '1 s'], [2, '2 s'], [0, 'Off']] as const).map(([v, l]) => <button key={l} className={(st.hoverZoom ?? HOVER_ZOOM) === v ? 'on' : ''} onClick={() => set({ hoverZoom: v })}>{l}</button>)}</div>
        <small>How long the pointer rests on a card before a large copy of it appears beside it.</small>
      </div>

      <h3 className="optgroup">Sound</h3>
      <div className="opt">
        <span>Sound effects</span>
        <div className="seg">{([[0, 'Off'], [0.3, 'Quiet'], [0.6, 'Normal'], [1, 'Loud']] as const).map(([v, l]) => <button key={l} className={(st.sound ?? 0.6) === v ? 'on' : ''} onClick={() => set({ sound: v })}>{l}</button>)}</div>
        <small>Land rising, creatures arriving, spells and blows. Made in the browser; no sound files.</small>
      </div>
      <div className="opt">
        <span>Background sound</span>
        <div className="seg">{([[true, 'On'], [false, 'Off']] as const).map(([v, l]) => <button key={l} className={(st.ambient !== false) === v ? 'on' : ''} onClick={() => set({ ambient: v })}>{l}</button>)}</div>
        <small>A low wind of the void under the game.</small>
      </div>

      <h3 className="optgroup">Motion and battery</h3>
      {LAND_FX && (
      <div className="opt">
        <span>Land motion</span>
        <div className="seg">{([['calm', 'Calm'], ['lively', 'Lively'], ['still', 'Still']] as const).map(([v, l]) => <button key={v} className={(st.landMotion ?? 'calm') === v ? 'on' : ''} onClick={() => set({ landMotion: v })}>{l}</button>)}</div>
        <small>The waterfalls, lava and shimmer on the sites. Calm: slow and faint. Lively: full strength. Still: drawn but not moving.</small>
      </div>
      )}
      <div className="opt">
        <span>Background smoothness</span>
        <div className="seg">{([[20, 'Battery saver'], [30, 'Balanced'], [0, 'Smoothest']] as const).map(([v, l]) => <button key={l} className={(st.effectFps ?? 30) === v ? 'on' : ''} onClick={() => set({ effectFps: v })}>{l}</button>)}</div>
        <small>How often the drifting nebula, stars, land shimmer and glows are redrawn: 20 times a second, 30, or every frame. Fewer redraws keep a phone cooler; moves and spells always play smoothly.</small>
      </div>
    </div>
  );
}

// ---- herald ----
/** `id` names the callout; `mid` names its board marks and trails, so a later line (such as ending the turn) can join the callout without wiping or replaying the move it follows. */
interface HeraldState { id: number; mid: number; p: PlayerId; lines: string[]; marks: Map<number, 'from' | 'to' | 'hit'>; trails: [number, number][] }
let heraldN = 0;
function useHerald(g: Game, s: GameState, hot: boolean, pace: number, waiting: boolean): HeraldState | null {
  const prevRef = useRef(s); const [h, setH] = useState<HeraldState | null>(null);
  const timer = useRef<number>(0);
  useEffect(() => {
    const prev = prevRef.current; prevRef.current = s;
    if (prev === s || hot || g.n === 0 || prev.cards !== s.cards) return;
    const by = actor(prev);
    if (decider(prev) === g.local) return; // your own moves: the opponent's last callout simply runs out
    const lastPrev = prev.log[prev.log.length - 1];
    const from = lastPrev ? s.log.lastIndexOf(lastPrev) + 1 : 0;
    const lines = s.log.slice(from).filter((l) => !/^Turn \d+/.test(l.text)).map((l) => names(g, l.text));
    const marks = new Map<number, 'from' | 'to' | 'hit'>(); const trails: [number, number][] = [];
    for (const u of Object.values(s.units)) {
      const pu = prev.units[u.id];
      if (!pu) marks.set(u.c, 'to');
      else if (pu.c !== u.c) {
        // a teleport (or any jump of more than one square) is not a walk: mark where it left and arrived, no trail
        const [x1, y1] = xy(pu.c), [x2, y2] = xy(u.c); const jumped = Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2)) > 1 || lines.some((l) => /teleports/.test(l) && l.includes(unitCard(s, u).name));
        if (!jumped) trails.push([pu.c, u.c]); if (!marks.has(pu.c)) marks.set(pu.c, 'from'); marks.set(u.c, 'to');
      }
      if (pu && u.damage > pu.damage) marks.set(u.c, 'hit');
    }
    for (const pu of Object.values(prev.units)) if (!s.units[pu.id]) marks.set(pu.c, 'hit');
    s.sites.forEach((x, c) => { const px = prev.sites[c]; if (x && !px) marks.set(c, 'to'); else if (px?.inst && x && !x.inst) marks.set(c, 'hit'); });
    if (!lines.length && !marks.size) return;
    setH((old) => {
      const same = old && old.p === by;
      // nothing new to mark (the turn ending, say): keep showing the move it follows
      if (same && !marks.size && !trails.length) return { ...old, lines: [...old.lines, ...lines].slice(-3) };
      const n = ++heraldN;
      return { id: same ? old.id : n, mid: n, p: by, lines: [...(same ? old.lines : []), ...lines].slice(-3), marks, trails };
    });
  }, [s]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    clearTimeout(timer.current);
    if (!h || waiting) return;
    timer.current = window.setTimeout(() => setH(null), (2600 + 900 * h.lines.length) * pace);
    return () => clearTimeout(timer.current);
  }, [h, pace, waiting]);
  return h;
}

function Herald({ h }: { h: HeraldState }) {
  const lines = h.lines.slice(-2);
  return (
    <div className={`herald mp${h.p}`} aria-live="polite">
      {lines.map((l, i) => <motion.p key={h.id + ':' + l} className={i === lines.length - 1 ? 'now' : 'old'} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}>{l}</motion.p>)}
    </div>
  );
}

/** Original geometric sigil under the realm: concentric rings and ticks, no game iconography. */
function RuneRing() {
  const ticks = Array.from({ length: 72 }, (_, i) => i);
  const tri = (r: number, rot: number) => [0, 1, 2].map((k) => { const a = rot + (k * 2 * Math.PI) / 3; return `${Math.cos(a) * r},${Math.sin(a) * r}`; }).join(' ');
  return (
    <g fill="none" stroke="currentColor">
      <circle r="96" strokeWidth="0.5" /><circle r="90" strokeWidth="0.3" strokeDasharray="1 2.5" />
      {ticks.map((i) => { const a = (i / 72) * Math.PI * 2; const r1 = i % 6 ? 91.5 : 88; return <line key={i} x1={Math.cos(a) * r1} y1={Math.sin(a) * r1} x2={Math.cos(a) * 95} y2={Math.sin(a) * 95} strokeWidth={i % 6 ? 0.3 : 0.6} />; })}
      <circle r="64" strokeWidth="0.4" /><polygon points={tri(64, -Math.PI / 2)} strokeWidth="0.35" /><polygon points={tri(64, Math.PI / 2)} strokeWidth="0.35" />
      <circle r="30" strokeWidth="0.3" strokeDasharray="4 3" />
    </g>
  );
}

export function Preview({ card: given, side, nav, tokens: givenTokens, tokensOn }: { card?: CardDef; side?: React.ReactNode; /** the stack strip, when the caller steps through one */ nav?: React.ReactNode;
  /** the status tokens lying on the given card (tokensOn: the card they lie on, when stepping through a stack) */ tokens?: ZoomToken[]; tokensOn?: CardDef | null }) {
  const hovered = useHover((h) => h.card); const hstack = useHover((h) => h.stack); const htokens = useHover((h) => h.tokens);
  const [shownHover, hoverNav] = useStack(given ? null : hovered, given ? undefined : hstack);
  const card = given ?? shownHover;
  const strip = given ? nav : hoverNav;
  const tokens = given ? (tokensOn === undefined || tokensOn === given ? givenTokens : undefined) : card === hovered ? htokens : undefined;
  if (!card) return <div className="preview empty" aria-hidden />;
  const kws = [...card.keywords, ...(ELEMENTS.some((e) => card.thresholds[e]) && card.type !== 'Site' ? ['Threshold'] : [])];
  return (
    <div className="preview">
      {strip}
      <div className="tokened"><CardFace card={card} size="lg" />{tokens?.length ? <TokenLayer tokens={tokens} /> : null}</div>
      <div className="pv-side">
      {card.type !== 'Site' && card.type !== 'Avatar' && <p className="meta">Cost {card.cost}{card.type === 'Minion' ? `, power ${card.attack === card.defense ? card.attack : `${card.attack} attack / ${card.defense} defense`}` : ''}</p>}
      {card.rules && <GlossaryRules key={`rules-${card.id}`} card={card} />}
      {card.source === 'custom' && <p className="meta">Custom card</p>}
      <HowItWorks key={`how-${card.id}`} card={card} />
      {side}
      </div>
    </div>
  );
}

/** Large card reader: long-press on touch, right-click with a mouse. Works on every screen; on the table, wherever the right-hand card viewer fits, the card opens there instead. */
/** a table dialog (opening hand, game over) or a spell panel is over the card viewer, so a card read now needs its own sheet */
const railCovered = () => !!document.querySelector('.table > .veil, .spell-veil:not(.picking), .bf-veil');
export function Inspector() {
  const head = useInspect((x) => x.card); const opts = useInspect((x) => x.opts); const close = () => useInspect.getState().open(null);
  const inRail = useRailHost((x) => x.on); // the table's card viewer shows it instead
  // opened from a list (the Card library): step along it with a sideways swipe, the arrow keys or Previous/Next
  const [picked, setPicked] = useState<{ from: CardDef | null; card: CardDef; dir: number } | null>(null);
  const shown = opts.browse && picked && picked.from === head ? picked.card : head;
  const bi = opts.browse && shown ? opts.browse.indexOf(shown) : -1;
  const browse = (d: number) => { const b = opts.browse; if (!b || bi < 0) return; const j = bi + d; if (j < 0 || j >= b.length) return; setPicked({ from: head, card: b[j], dir: d }); };
  useEffect(() => {
    if (!opts.browse || !shown) return;
    const k = (e: KeyboardEvent) => { if ((e.target as Element)?.closest?.('input, textarea, select')) return; if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); browse(e.key === 'ArrowLeft' ? -1 : 1); } };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  });
  // a unit with cards filed behind it: step through them with the strip, the arrow keys or a sideways swipe on the card
  const [card, nav, step] = useStack(shown, opts.stack, !inRail);
  const sheet = useRef<HTMLDivElement>(null); const swipe = useRef<{ x: number; y: number; top: boolean } | null>(null);
  const [more, setMore] = useState(false); const [artOpen, setArtOpen] = useState(false);
  const variants = useStore((s) => (card ? artCount(card, s.artVariants[card.id]) : 0));
  // a tap opens just the card; a long press opens it with its details, and its art choices where it offers them
  useEffect(() => { setMore(!!opts.details); setArtOpen(!!opts.details && !!opts.art); }, [head, opts]);
  useEffect(() => { if (!card) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [card]);
  useEffect(() => { if (more) requestAnimationFrame(() => sheet.current?.querySelector('.cv-side')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })); }, [more, artOpen]);
  if (inRail && !(card && railCovered())) return null;
  const canArt = !!opts.art && variants > 1;
  const hasText = !!card?.rules.trim();
  // swipe down from the top of what is showing closes it
  const scrolledTop = (t: EventTarget) => { const side = (t as Element).closest?.('.cv-side'); return (sheet.current?.scrollTop ?? 0) <= 0 && (!side || side.scrollTop <= 0); };
  return (
    <AnimatePresence>
      {card && (
        <motion.div className={`sheet-veil cardview ${more ? 'more' : ''}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close}>
          <motion.div ref={sheet} className="cv-sheet" initial={{ y: 40, scale: 0.98 }} animate={{ y: 0, scale: 1 }} exit={{ y: 30, opacity: 0 }} role="dialog" aria-label={card.name}
            onClick={(e) => { if (e.target === e.currentTarget) close(); }}
            onTouchStart={(e) => { swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, top: scrolledTop(e.target) }; }}
            onTouchEnd={(e) => { const s0 = swipe.current; swipe.current = null; if (!s0) return; const dx = e.changedTouches[0].clientX - s0.x, dy = e.changedTouches[0].clientY - s0.y;
              const sideways = Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5;
              if (nav && sideways && (e.target as Element).closest?.('.cv-card')) step(dx < 0 ? 1 : -1);
              else if (bi >= 0 && sideways && !(e.target as Element).closest?.('.cv-side')) browse(dx < 0 ? 1 : -1);
              else if (s0.top && dy > 90) close(); }}>
            {nav && <div className="cv-stack" onClick={(e) => e.stopPropagation()}>{nav}</div>}
            <motion.div key={bi >= 0 ? card.id : 'card'} className="cv-card tokened" onClick={(e) => e.stopPropagation()}
              initial={bi >= 0 && picked?.from === head ? { x: 48 * (picked?.dir ?? 0), opacity: 0.3 } : false} animate={{ x: 0, opacity: 1 }} transition={{ duration: 0.16 }}>
              <CardFace card={card} size="lg" />{opts.tokens?.length && card === head ? <TokenLayer tokens={opts.tokens} /> : null}</motion.div>
            {more && (
              <div className="cv-side" onClick={(e) => e.stopPropagation()}>
                <h2>{card.name}</h2>
                {card.type !== 'Site' && card.type !== 'Avatar' && <p className="meta">Cost {card.cost}{card.type === 'Minion' ? `, power ${card.attack === card.defense ? card.attack : `${card.attack} attack / ${card.defense} defense`}` : ''}</p>}
                {hasText && <GlossaryRules key={`rules-${card.id}`} card={card} />}
                {artOpen && canArt && <div className="cv-art">{opts.art === 'card' ? <ArtChooser card={card} compact /> : opts.art ? <DeckArtPick card={card} deck={opts.art.deck} onPick={opts.art.pick} compact /> : null}</div>}
                <HowItWorks key={'h' + card.id} card={card} />
                <RuleTicket key={'t' + card.id} card={card} />
              </div>
            )}
          </motion.div>
          <nav className="cv-bar" aria-label="Card viewer" onClick={(e) => e.stopPropagation()}>
            {hasText && <button className={more ? 'on' : ''} onClick={() => { setMore(!more); if (more) setArtOpen(false); }} aria-expanded={more}><span aria-hidden>ⓘ</span><small>{more ? 'Card only' : 'Details'}</small></button>}
            {canArt && <button className={artOpen ? 'on' : ''} onClick={() => { const v = !artOpen; setArtOpen(v); if (v) setMore(true); }} aria-expanded={artOpen}><span aria-hidden>⧉</span><small>Art</small></button>}
            {bi >= 0 && opts.browse!.length > 1 && <>
              <button className="step" onClick={() => browse(-1)} disabled={bi === 0} aria-label="Previous card"><span aria-hidden>‹</span><small>Previous</small></button>
              <span className="cv-pos" aria-live="polite">{(bi + 1).toLocaleString()} of {opts.browse!.length.toLocaleString()}</span>
              <button className="step" onClick={() => browse(1)} disabled={bi === opts.browse!.length - 1} aria-label="Next card"><span aria-hidden>›</span><small>Next</small></button>
            </>}
            <button className="close" onClick={close}><span aria-hidden>✕</span><small>Close</small></button>
          </nav>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
/** A rule ticket: say what a card did wrong and why, straight from the card. It lands in the problem reports (Settings → Wishlist and problems)
 *  with the card, how the app reads its text, and the last moves of the game attached. */
function RuleTicket({ card }: { card: CardDef }) {
  const [open, setOpen] = useState(false); const [what, setWhat] = useState(''); const [should, setShould] = useState(''); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true); setNote('');
    try {
      const { game: g, settings } = useStore.getState(); const email = useAuth.getState().email;
      const remote = await feedbackRemote();
      await submitFeedback({
        kind: 'problem', title: `Rule ticket: ${card.name}`,
        details: `What happened:\n${what.trim()}${should.trim() ? `\n\nWhat it should do, and why:\n${should.trim()}` : ''}`,
        submitted_by: email ?? (settings.name || null),
        context: {
          ticket: 'rule', card: { id: card.id, name: card.name, type: card.type, cost: card.cost, rules: card.rules, keywords: card.keywords },
          read_as: card.effects.map((e) => ({ on: e.on, op: e.op, who: e.who, rule: e.rule ?? null, by_hand: e.op === 'manual', text: e.text ?? null })),
          game: g ? { mode: g.mode, difficulty: g.difficulty, turn: g.state.turn, phase: g.state.phase, log: g.state.log.slice(-25).map((l) => l.text) } : null,
          errors: recentErrors(), version: __APP_VERSION__, at: new Date().toISOString(),
        },
      }, remote);
      setWhat(''); setShould(''); setNote(remote ? 'Ticket saved and sent. It is in Settings → Wishlist and problems.' : 'Ticket saved on this device. It is in Settings → Wishlist and problems.');
    } catch (e) { setNote(`Saved on this device, but not sent: ${(e as Error).message}`); }
    setBusy(false);
  };
  if (!open) return <div className="ticket"><button className="ticket-open" onClick={() => setOpen(true)} data-tip="Report that this card is not working the way it should">🎫 Rule ticket</button>{note && <small className="ticket-note">{note}</small>}</div>;
  return (
    <form className="ticket open" onSubmit={(e) => { e.preventDefault(); if (what.trim() && !busy) void send().then(() => setOpen(false)); }}>
      <strong>Rule ticket for {card.name}</strong>
      <label>What happened?<textarea value={what} onChange={(e) => setWhat(e.target.value)} rows={3} autoFocus placeholder="What the card did (or didn't do) in the app" /></label>
      <label>What should it do, and why?<textarea value={should} onChange={(e) => setShould(e.target.value)} rows={3} placeholder="How it should work, and the card text or rule that says so" /></label>
      <small className="fineprint">The card, how the app currently reads its text, and the last 25 lines of the game log go with the ticket.</small>
      <div className="row"><button type="button" onClick={() => setOpen(false)}>Cancel</button><button type="submit" className="primary" disabled={!what.trim() || busy}>{busy ? 'Sending…' : 'File ticket'}</button></div>
    </form>
  );
}
export { cell, COLS };

function useMedia(q: string) {
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => { const l = matchMedia(q); const f = () => setM(l.matches); l.addEventListener('change', f); f(); return () => l.removeEventListener('change', f); }, [q]);
  return m;
}

function evadeLabel(s: GameState, a: Extract<Action, { t: 'respond' }>): string {
  const sq = (c?: number) => (c === undefined ? '' : `${'ABCDE'[xy(c)[0]]}${4 - xy(c)[1]}`);
  if (a.evade?.how === 'bounce') return 'Back to hand';
  if (a.evade?.inst) return `${cardOf(s, a.evade.inst).name} to ${sq(a.evade.to)}`;
  return `Teleport to ${sq(a.evade?.to)}`;
}
const RULE_TIP = (s: GameState, inst: string) => cardOf(s, inst).rules;
