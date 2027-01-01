import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { type CardDef, type CardType, type Coverage, type DeckList, type Effect, ELEMENTS, KEYWORD_HELP, CODEX_INDEX, HOW_TO_PLAY, RULEBOOK, codexUrl, KEYWORDS as KW_ALL, TRIGGERS, effectsFromText, makeCard } from '../engine';
import { OP_LABEL, TRIGGER_LABEL, WHO_LABEL, whoFor } from './abilityText';
import { claudePrompt, coverage, download as downloadFile, cardsCsv, coverageMarkdown, pickCardFolder, rememberedCardFolder, reportGaps, saveToCardFolder, supportsSaveFolder } from '../data/coverage';
import type { Difficulty } from '../ai/ai';
import { type Mode, allDecks, isBuiltIn, useArtScope, useStore } from '../store';
import { resolveOfficial } from '../data/officialDecks';
import { CARDS_URL, type SyncDiff, diffCards, fetchCards } from '../data/cardSync';
import { artCount, ART_LONG_SIDE, type ArtReport, BACK_ID, setBack, OFFICIAL_ART_FOLDER, variantBlob, fromFileList, importArt, importZips, type ZipSource, pickFolder, pickZips, rememberedFolder, rememberedZips, supportsFilePicker, supportsFolderPicker, shrinkSaved, remoteEntries, type Entry } from '../data/artSync';
import { artDb } from '../data/db';
import { COLLECTION_MAX, RARITIES, RARITY_LIMIT, constructedLegal, copiesOf, copyLimit, deckChecks, parseDeckText, playable } from '../data/decks';
import { type FeedbackItem, CLOSED, STATUSES as FB_STATUSES, editItem, exportJson, loadLocal, pushPending, recentErrors, submit } from '../feedback/feedback';
import { CardFace, ElementSign, STATUS_CARDS, hoverProps, useInspect } from './CardFace';
import { type AccessRow, LOCAL_ONLY, cancelInvite, createInvite, type InviteRow, listInvites, feedbackRemote, getConfig, setConfig, listAccess, removeAccess, uploadCatalog, useAuth } from '../cloud/cloud';
import { Preview, TableOptions } from './Table';
import { DeckInsights, DeckVisual } from './DeckInsights';
import { StoryEntry } from './Story';
import { ArtChooser, DeckArtPick } from './ArtPick';
import { BUILT_IN_CLIENT_ID, clientIdOf, connectDrive, driveRedirectUri, driveToken, forgetDrive, takeDriveAnswer, validClientId } from '../data/driveArt';
import { fetchDriveImage, listFolder, parseFolderLink } from '../data/driveFolder';
import { AppPanel } from '../app/AppPanel';
import { useApp } from '../app/pwa';

declare const __APP_VERSION__: string;
const DIFF: { id: Difficulty; name: string; note: string }[] = [
  { id: 'easy', name: 'Easy', note: 'Mostly random legal moves.' },
  { id: 'medium', name: 'Medium', note: 'Picks the move that looks best right now.' },
  { id: 'hard', name: 'Hard', note: 'Looks ahead by simulating turns. Never sees your hand.' },
];

// ---------------------------------------------------------------- setup
export function Setup() {
  const { pool, decks, newGame, host, join, online, leave, syncedAt, art, setView } = useStore();
  const all = allDecks(decks, pool).filter((d) => playable(d, pool));
  const [mode, setMode] = useState<Mode>('ai');
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const [a, setA] = useState(all[0]?.name ?? ''); const [b, setB] = useState(all[1]?.name ?? all[0]?.name ?? '');
  const [code, setCode] = useState('');
  const deck = (n: string) => all.find((d) => d.name === n) ?? all[0];
  const apiCount = Object.values(pool).filter((c) => c.source === 'api').length;
  const Pick = ({ label, value, on }: { label: string; value: string; on: (v: string) => void }) => (
    <label className="field"><span>{label}</span><select value={value} onChange={(e) => on(e.target.value)}>{all.map((d) => <option key={d.name}>{d.name}</option>)}</select></label>
  );
  return (
    <div className="page setup">
      <section className="hero">
        <h1>Sorcery Practice Table</h1>
        <p className="lede">A table for learning Sorcery: Contested Realm. It enforces the core rules, shows which moves are legal, and says why a move is not.</p>
        <p className="status">
          {apiCount ? <>Card pool: {apiCount} cards, synced {new Date(syncedAt!).toLocaleDateString()}.</> : <>No Sorcery cards synced yet.</>}{' '}
          {Object.keys(art).length ? `Art cached for ${Object.keys(art).length} cards.` : 'No art loaded.'}{' '}
          <button className="link" onClick={() => openSettings('cards')}>Cards and pictures are in Settings</button>
        </p>
      </section>
      <StoryEntry />
      {!all.length ? (
        <section className="panel newgame">
          <h2>No decks to play with yet</h2>
          <p>{apiCount ? 'Your cards are synced. A game needs a deck for each side: an Avatar, at least 10 spells and 6 sites.' : 'A game needs cards and a deck for each side. Settings, Cards brings them in; decks are built or imported after that.'}</p>
          <div className="row">{!apiCount && <button className="primary big" onClick={() => openSettings('cards')}>Get the cards</button>}<button className={apiCount ? 'primary big' : 'big'} onClick={() => setView('decks')}>Open Decks</button></div>
        </section>
      ) : (
      <section className="panel newgame">
        <div className="seg" role="tablist">
          {([['ai', 'Against the AI'], ['hotseat', 'Two players, one screen'], ['online', 'Online with a friend']] as [Mode, string][]).map(([m, n]) => (
            <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => { setMode(m); if (m !== 'online') leave(); }}>{n}</button>
          ))}
        </div>
        {mode === 'ai' && (<>
          <div className="diffs">{DIFF.map((d) => <button key={d.id} className={difficulty === d.id ? 'diff on' : 'diff'} onClick={() => setDifficulty(d.id)}><b>{d.name}</b><small>{d.note}</small></button>)}</div>
          <div className="cols"><Pick label="Your deck" value={a} on={setA} /><Pick label="AI deck" value={b} on={setB} /></div>
          <button className="primary big" onClick={() => newGame('ai', [deck(a), deck(b)], difficulty)}>Start game</button>
        </>)}
        {mode === 'hotseat' && (<>
          <div className="cols"><Pick label="Player 1 deck" value={a} on={setA} /><Pick label="Player 2 deck" value={b} on={setB} /></div>
          <p className="note">Hands are hidden while the device changes hands.</p>
          <button className="primary big" onClick={() => newGame('hotseat', [deck(a), deck(b)], difficulty)}>Start game</button>
        </>)}
        {mode === 'online' && (<>
          <Pick label="Your deck" value={a} on={setA} />
          {!online || online.status === 'closed' ? (
            <div className="cols">
              <div><button className="primary big" onClick={() => host(deck(a))}>Host a game</button><p className="note">You get a room code to send to your friend.</p></div>
              <div><label className="field"><span>Room code</span><input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. K7M2Q" maxLength={8} /></label>
                <button className="big" disabled={code.trim().length < 4} onClick={() => join(code, deck(a))}>Join</button></div>
            </div>
          ) : (
            <div className="room">
              {online.role === 'host' && <p>Room code <strong className="code">{online.code}</strong></p>}
              <p>{online.note}</p><button onClick={leave}>Cancel</button>
            </div>
          )}
          {online?.status === 'closed' && <p className="note warn">{online.note}</p>}
          <p className="note">The two browsers connect directly. Only deck lists, the shuffle seed and moves are sent; art never is. Both players need the same card pool synced.</p>
        </>)}
      </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- shared card search
function useSearch(pool: Record<string, CardDef>, types?: CardType[]) {
  const [q, setQ] = useState(''); const [type, setType] = useState<string>(''); const [rarity, setRarity] = useState<string>(''); const [set, setSet] = useState<string>(''); const [auto, setAuto] = useState<'' | 'auto' | 'open'>('');
  // the sets the synced cards were printed in, in the order the card data first mentions them
  const sets = useMemo(() => [...new Set(Object.values(pool).flatMap((c) => (c.printings ?? []).map((p) => p.set).filter(Boolean)))] as string[], [pool]);
  const zoom = useStore((s) => s.settings.zoom ?? 1); const setSettings = useStore((s) => s.setSettings);
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return Object.values(pool).filter((c) => (!types || types.includes(c.type)) && (!type || c.type === type) && (!rarity || c.rarity === rarity) && (!set || (c.printings ?? []).some((p) => p.set === set)) && (!auto || (auto === 'open') === c.effects.some((e) => e.op === 'manual')) && (!k || c.name.toLowerCase().includes(k) || c.rules.toLowerCase().includes(k) || c.subtypes.join(' ').toLowerCase().includes(k)))
      .sort((x, y) => x.name.localeCompare(y.name));
  }, [pool, q, type, rarity, set, auto]);
  // Enter (the keyboard's Search key) puts the keyboard away so the results get the screen; the words stay.
  const search = <input enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} placeholder="Search name, rules text or subtype" aria-label="Search cards" />;
  const filters = (<>
      <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Card type"><option value="">All types</option>{['Avatar', 'Site', 'Minion', 'Magic', 'Aura', 'Artifact'].map((t) => <option key={t}>{t}</option>)}</select>
      <select value={rarity} onChange={(e) => setRarity(e.target.value)} aria-label="Rarity"><option value="">All rarities</option>{RARITIES.map((r) => <option key={r} value={r}>{r} (up to {RARITY_LIMIT[r]})</option>)}</select>
      {sets.length > 0 && <select value={set} onChange={(e) => setSet(e.target.value)} aria-label="Set" data-tip="Cards printed in this set"><option value="">All sets</option>{sets.map((x) => <option key={x}>{x}</option>)}</select>}
      <select value={auto} onChange={(e) => setAuto(e.target.value as '' | 'auto' | 'open')} aria-label="Rules automation" data-tip="Cards whose text the table carries out by itself, or that still have a part to do by hand"><option value="">Any rules status</option><option value="open">Not fully automated</option><option value="auto">Fully automated</option></select>
  </>);
  // The size slider's top end is one card across the whole card column (however wide the screen), so cards can be scrolled through at full size.
  const [gridEl, setGridEl] = useState<HTMLDivElement | null>(null); const [fit, setFit] = useState(0);
  useEffect(() => {
    if (!gridEl) return;
    const measure = () => { const w = gridEl.clientWidth; if (w > 0) setFit(Math.floor((w / 104) * 10) / 10); };
    measure(); const ro = new ResizeObserver(measure); ro.observe(gridEl); return () => ro.disconnect();
  }, [gridEl]);
  const maxZoom = Math.max(3, fit);
  const shown = fit ? Math.min(zoom, maxZoom) : zoom;
  const sizer = <label className="zoom" data-tip="Card size"><span aria-hidden>−</span><input type="range" min={0.6} max={maxZoom} step={0.1} value={shown} onChange={(e) => setSettings({ zoom: Number(e.target.value) })} aria-label="Card size" /><span aria-hidden>+</span></label>;
  const count = <span className="count">{list.length.toLocaleString()} cards</span>;
  const bar = <div className="searchbar">{search}{filters}{sizer}{count}</div>;
  // Phones: the search, filters and card size live in a fixed bar of icons at the bottom; each opens just above it, so the cards get the page.
  const [panel, setPanel] = useState<string | null>(null);
  const nFilters = [type, rarity, set, auto].filter(Boolean).length;
  const clear = () => { setType(''); setRarity(''); setSet(''); setAuto(''); };
  const toggle = (k: string) => setPanel((p) => (p === k ? null : k));
  // The bar's height (with any open panel) pads the bottom of the page, so the last cards can scroll up above it.
  const [dockEl, setDockEl] = useState<HTMLDivElement | null>(null);
  // While the cards scroll, the bar shrinks to a small button; a tap on it brings the bar (and any panel it had open) back.
  const [mini, setMini] = useState(false);
  useEffect(() => {
    if (!dockEl) return;
    const root = document.documentElement; const set = () => root.style.setProperty('--dock-h', `${Math.ceil(dockEl.getBoundingClientRect().height)}px`);
    set(); const ro = new ResizeObserver(set); ro.observe(dockEl);
    return () => { ro.disconnect(); root.style.removeProperty('--dock-h'); };
  }, [dockEl]);
  useEffect(() => {
    if (!dockEl) return;
    // The bar floats over the page: a drag on it never moves the page behind it (only a panel that has more to show scrolls itself).
    const hold = (e: TouchEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input[type=range]')) return;
      const pane = t.closest('.dock-panel') as HTMLElement | null;
      if (pane && pane.scrollHeight > pane.clientHeight + 1) return;
      if (e.cancelable) e.preventDefault();
    };
    dockEl.addEventListener('touchmove', hold, { passive: false });
    // Only the person's own scrolling shrinks the bar, not the list jumping as a search narrows it.
    const page = dockEl.closest('.page') as HTMLElement | null;
    if (!page) return () => dockEl.removeEventListener('touchmove', hold);
    // The cards may scroll in the page itself or in its card column, so listen for any scroll inside the page.
    let touched = 0, run = 0; const lastY = new WeakMap<EventTarget, number>();
    const user = (e: Event) => { if (!dockEl.contains(e.target as Node)) touched = performance.now(); };
    const onScroll = (e: Event) => {
      const el = e.target as HTMLElement; if (!el || dockEl.contains(el) || typeof el.scrollTop !== 'number') return;
      const y = el.scrollTop, d = y - (lastY.get(el) ?? y); lastY.set(el, y);
      if (performance.now() - touched > 600) { run = 0; return; }
      run = d > 0 ? run + d : 0;
      if (run > 24) { run = 0; setMini(true); if (dockEl.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); }
    };
    page.addEventListener('touchmove', user, { passive: true }); page.addEventListener('wheel', user, { passive: true }); page.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => { dockEl.removeEventListener('touchmove', hold); page.removeEventListener('touchmove', user); page.removeEventListener('wheel', user); page.removeEventListener('scroll', onScroll, { capture: true }); };
  }, [dockEl]);
  /** The bar itself: Search, Filters and (unless left out) Size, then the page's own items, which either open a panel or act at once. */
  const dock = ({ more, items = [], noSearch, noSize }: { more?: React.ReactNode; items?: DockItem[]; noSearch?: boolean; noSize?: boolean } = {}) => {
    const all: DockItem[] = [
      ...(noSearch ? [] : [{ k: 'search', icon: <DockIcon k="search" />, label: q ? `“${q.length > 10 ? q.slice(0, 9) + '…' : q}”` : 'Search', set: !!q,
        content: <><div className="dock-search">{search}{q && <button className="ghost" onClick={() => setQ('')} aria-label="Clear the search">✕</button>}</div>{count}</> }]),
      ...(noSearch ? [] : [{ k: 'filters', icon: <DockIcon k="filters" />, label: 'Filters', set: nFilters > 0, badge: nFilters || undefined,
        content: <><div className="dock-filters">{filters}</div>{nFilters > 0 && <button className="ghost" onClick={clear}>Clear filters</button>}{noSize && sizer}{more}{count}</> }]),
      ...(noSearch || noSize ? [] : [{ k: 'size', icon: <DockIcon k="size" />, label: 'Size', content: sizer }]),
      ...items,
    ];
    const open = all.find((x) => x.k === panel && x.content);
    // Search, Filters and Size leave the cards uncovered: they scroll and open with a tap while the panel (and the keyboard) stays up.
    const live = open && ['search', 'filters', 'size'].includes(open.k);
    if (mini) {
      const tag = [q && `“${q.length > 14 ? q.slice(0, 13) + '…' : q}”`, nFilters ? `${nFilters} filter${nFilters > 1 ? 's' : ''}` : '', (q || nFilters) && `${list.length.toLocaleString()} cards`].filter(Boolean).join(' · ');
      return (<div className="search-dock mini" ref={setDockEl}>
        <button className="dock-pill" onClick={() => setMini(false)} aria-label="Show the menu"><DockIcon k="search" />{tag ? <span>{tag}</span> : null}<DockIcon k="up" /></button>
      </div>);
    }
    return (<>
      {open && !live && <div className="dock-veil" onClick={() => setPanel(null)} />}
      <div className="search-dock" ref={setDockEl}>
        {open && <div className={`dock-panel ${open.k} ${open.tall ? 'tall' : ''}`} role="dialog" aria-label={open.label}>{open.content}</div>}
        <nav className="dock-bar">{all.map((x) => <button key={x.k} className={`${panel === x.k && x.content ? 'on' : ''} ${x.set ? 'set' : ''} ${x.cls ?? ''}`} disabled={x.disabled}
          onClick={() => { if (x.content) toggle(x.k); else { setPanel(null); x.onClick?.(); } }} aria-expanded={x.content ? panel === x.k : undefined}>
          {x.icon}{x.badge ? <b className="dock-n">{x.badge}</b> : null}<small>{x.label}</small></button>)}</nav>
      </div>
    </>);
  };
  return { list, bar, zoom: shown, dock, gridRef: setGridEl, full: fit > 0 && shown >= fit };
}

type DockItem = { k: string; icon: React.ReactNode; label: string; content?: React.ReactNode; onClick?: () => void; set?: boolean; badge?: number; disabled?: boolean; cls?: string; tall?: boolean };
/** Small line icons for the phone bar. */
const DOCK_ICONS = {
  search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.3 15.3 20 20', filters: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4', size: 'M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6',
  add: 'M12 5v14M5 12h14', cards: 'M7 4h10v14H7zM4 7v12a1 1 0 0 0 1 1h9', deck: 'M5 6h14M5 10h14M5 14h14M5 18h9', save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  up: 'M6 15l6-6 6 6', stats: 'M5 20V11M10 20V6M15 20v-9M20 20V8', back: 'M15 5l-7 7 7 7', into: 'M12 4v11M7 10l5 5 5-5M5 20h14',
} as const;
function DockIcon({ k }: { k: keyof typeof DOCK_ICONS }) {
  const d = DOCK_ICONS[k];
  return <svg className="dock-ico" viewBox="0 0 24 24" aria-hidden><path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
/** A phone-sized or touch tablet-sized screen (upright, sideways and short, or a folding phone opened), where page tools move into a bar at the bottom. */
export function useCompact() {
  const q = '(max-width: 760px), (max-height: 560px) and (orientation: landscape), (pointer: coarse) and (max-width: 1100px)';
  const [on, setOn] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q); const f = () => setOn(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return on;
}

// ---------------------------------------------------------------- decks
/** A phone or tablet with no mouse: a tap opens the card viewer instead of the side panel. */
const touchFirst = () => matchMedia('(hover: none)').matches;
/** A small mark on a card that has more than one picture on this device (a long press, or right-click, offers them). */
function AltBadge({ id }: { id: string }) {
  const n = useStore((s) => artCount(s.pool[id], s.artVariants[id]));
  return n > 1 ? <span className="altbadge" data-tip={`${n} pictures: long-press or right-click to choose`} aria-label={`${n} pictures`}>⧉{n}</span> : null;
}

export function Decks() {
  const { pool, decks, saveDeck, deleteDeck, toast } = useStore();
  const [cur, setCur] = useState<DeckList | null>(null); const [orig, setOrig] = useState<string | undefined>();
  const [paste, setPaste] = useState('');
  const { list, bar, zoom, dock, gridRef, full } = useSearch(pool);
  const compact = useCompact();
  const count = (id: string) => (cur ? copiesOf(cur, id) : 0);
  const [dest, setDest] = useState<'deck' | 'collection' | 'maybe'>('deck');
  const [mode, setMode] = useState<'add' | 'view'>('add');
  const [artFor, setArtFor] = useState<string | null>(null);
  const scope = useMemo(() => (cur ? [cur] : null), [cur]);
  useArtScope(scope); // cards here show the art this deck picks
  const variants = useStore((s) => s.artVariants);
  const artBtn = (id: string) => artCount(pool[id], variants[id]) > 1 && pool[id]
    ? <button className={artFor === id ? 'on' : ''} onClick={() => setArtFor(artFor === id ? null : id)} data-tip="Choose this card's art in this deck" aria-label={`Choose art for ${pool[id].name}`} aria-expanded={artFor === id}>Art</button> : null;
  const artRow = (id: string) => artFor === id && cur && pool[id]
    ? <DeckArtPick card={pool[id]} deck={cur} onPick={(v) => setCur({ ...cur, art: { ...(cur.art ?? {}), [id]: v } })} /> : null;
  /** a long press (right-click with a mouse) opens the card viewer on its details, with this deck's art choice */
  const inspectHere = (c: CardDef) => {
    const pick = (v: string) => { const d = curRef.current; if (!d) return; const d2 = { ...d, art: { ...(d.art ?? {}), [c.id]: v } }; curRef.current = d2; setCur(d2); useInspect.setState((x) => ({ opts: { ...x.opts, art: { deck: d2, pick } } })); };
    if (curRef.current) useInspect.getState().open(c, { details: true, art: { deck: curRef.current, pick } });
  };
  const curRef = useRef(cur); curRef.current = cur;
  /** Adding respects the copy limit for the card's rarity, counted across spellbook, atlas and collection. */
  const add = (c: CardDef) => {
    if (!cur) return;
    if (dest === 'maybe') { if (c.type === 'Avatar') toast('The maybeboard holds spells and sites.', 'error'); else setCur({ ...cur, maybe: [...(cur.maybe ?? []), c.id] }); return; } // only considered: no copy limit
    if (c.type === 'Avatar') { if (dest === 'collection') toast('An Avatar cannot go in the collection.', 'error'); else setCur({ ...cur, avatar: c.id }); return; }
    const lim = copyLimit(c);
    if (count(c.id) >= lim) { toast(`${c.name} is ${c.rarity ?? 'unrated'}: a deck may hold ${lim} cop${lim === 1 ? 'y' : 'ies'}, counting the collection.`, 'error'); return; }
    if (dest === 'collection') {
      if ((cur.collection?.length ?? 0) >= COLLECTION_MAX) { toast(`The collection holds at most ${COLLECTION_MAX} cards.`, 'error'); return; }
      setCur({ ...cur, collection: [...(cur.collection ?? []), c.id] });
    } else setCur(c.type === 'Site' ? { ...cur, atlas: [...cur.atlas, c.id] } : { ...cur, spellbook: [...cur.spellbook, c.id] });
  };
  const drop = (id: string, where: 'spellbook' | 'atlas' | 'collection' | 'maybe') => { if (!cur) return; const a = (cur[where] ?? []).slice(); a.splice(a.lastIndexOf(id), 1); setCur({ ...cur, [where]: a }); };
  const move = (id: string, from: 'spellbook' | 'atlas' | 'collection' | 'maybe') => {
    if (!cur) return; const c = pool[id]; const a = (cur[from] ?? []).slice(); a.splice(a.lastIndexOf(id), 1);
    if (from === 'maybe') { // into the deck, if the copy limit allows
      if (c && count(id) >= copyLimit(c)) { toast(`${c.name} is ${c.rarity ?? 'unrated'}: the deck already has as many copies as it may.`, 'error'); return; }
      setCur({ ...cur, maybe: a, ...(c?.type === 'Site' ? { atlas: [...cur.atlas, id] } : { spellbook: [...cur.spellbook, id] }) }); return;
    }
    if (from === 'collection') setCur({ ...cur, collection: a, ...(c?.type === 'Site' ? { atlas: [...cur.atlas, id] } : { spellbook: [...cur.spellbook, id] }) });
    else if ((cur.collection?.length ?? 0) >= COLLECTION_MAX) toast(`The collection holds at most ${COLLECTION_MAX} cards.`, 'error');
    else setCur({ ...cur, [from]: a, collection: [...(cur.collection ?? []), id] });
  };
  const group = (ids: string[]) => [...new Set(ids)].map((id) => ({ id, n: ids.filter((x) => x === id).length, c: pool[id] })).sort((x, y) => (x.c?.cost ?? 0) - (y.c?.cost ?? 0) || (x.c?.name ?? '').localeCompare(y.c?.name ?? ''));
  if (!cur) return (
    <div className="page">
      <h1>Decks</h1>
      <div className="decklist">
        {!allDecks(decks, pool).length && <p className="banner">No decks yet. Build one from your card pool or import a list below.</p>}
        {resolveOfficial(pool).filter((r) => r.missing.length).map((r) => (
          <div key={r.deck.name} className="panel deckrow"><div><b>{r.deck.name}</b><small>{r.product}, official precon. Not playable yet: {r.missing.length} card name{r.missing.length > 1 ? 's are' : ' is'} not in your card pool ({r.missing.slice(0, 4).join(', ')}{r.missing.length > 4 ? '…' : ''}). A Card Sync usually fixes this.</small></div></div>
        ))}
        {allDecks(decks, pool).map((d) => (
          <div key={d.name} className="panel deckrow">
            <div><b>{d.name}</b><small>{pool[d.avatar]?.name ?? 'No avatar'}, {d.spellbook.length} spells, {d.atlas.length} sites{d.collection?.length ? `, ${d.collection.length} in collection` : ''}{isBuiltIn(d.name) ? ', official precon' : ''}</small></div>
            <span className={`legal ${constructedLegal(d, pool) ? 'ok' : ''}`} data-tip={deckChecks(d, pool).filter((c) => !c.ok).map((c) => `${c.label}: ${c.detail}`).join('. ') || 'Meets every constructed-format check'}>{constructedLegal(d, pool) ? 'Constructed-legal' : `${deckChecks(d, pool).filter((c) => !c.ok).length} to fix for constructed`}</span>
            <span className="row">
              {isBuiltIn(d.name) ? <button onClick={() => { setCur({ ...d, name: d.name + ' (copy)' }); setOrig(undefined); }}>Copy and edit</button>
                : <><button onClick={() => { setCur(d); setOrig(d.name); }}>Edit</button><button onClick={() => confirm(`Delete "${d.name}"?`) && deleteDeck(d.name)}>Delete</button></>}
            </span>
          </div>
        ))}
      </div>
      <div className="row"><button className="primary" onClick={() => { setCur({ name: 'New deck', avatar: '', spellbook: [], atlas: [] }); setOrig(undefined); }}>New deck</button></div>
      <section className="panel">
        <h2>Import a list</h2>
        <p><a className="btnlink" href="https://curiosa.io/precons" target="_blank" rel="noreferrer">Official precon deck lists</a><a className="btnlink quiet" href="https://curiosa.io/decks" target="_blank" rel="noreferrer">Browse decks on Curiosa</a><a className="btnlink quiet" href="https://sorcerytcg.com/decks" target="_blank" rel="noreferrer">Decks on sorcerytcg.com</a> Each opens in a new tab. Search there, copy a deck's card list and paste it below.</p>
        <p className="note">Paste one card per line, like "4 Card Name", or select a deck page's whole list there, copy it, and paste it here as it comes: counts, names and costs on separate lines are read, the Collection goes to the deck's collection, and the Maybeboard and Deck History are left out. Names must match cards in your pool. This app does not fetch from those sites itself.</p>
        <textarea rows={6} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'1 Avatar Name\n4 Card Name\n3 Another Card'} />
        <div className="row"><button disabled={!paste.trim()} onClick={() => { const r = parseDeckText(paste, pool, 'Imported deck'); setCur(r.deck); setOrig(undefined); if (r.unknown.length) toast(`Not in your card pool: ${r.unknown.slice(0, 8).join(', ')}${r.unknown.length > 8 ? '…' : ''}`, 'error'); }}>Import</button></div>
      </section>
    </div>
  );
  const lists = (<>
        <h3>Avatar</h3><p className="row tight between">{pool[cur.avatar]?.name ?? <em>Click an Avatar card to choose it</em>}{cur.avatar && artBtn(cur.avatar)}</p>
        {cur.avatar && artRow(cur.avatar)}
        {([['spellbook', 'Spellbook'], ['atlas', 'Atlas'], ['collection', 'Collection'], ['maybe', 'Maybeboard']] as const).map(([w, title]) => {
          const ids = cur[w] ?? [];
          return (<div key={w}>
            <h3>{title} ({ids.length}{w === 'spellbook' ? ' of 60 or more' : w === 'atlas' ? ' of 30 or more' : w === 'maybe' ? '' : ` of up to ${COLLECTION_MAX}`})</h3>
            {w === 'maybe' && <p className="note">Cards you are considering. They stay with the deck while you build it but are not played, drawn, or counted by the checks below. ↑ moves one into the deck.</p>}
            {w === 'collection' && <p className="note">Cards outside your decks that some cards fetch ("… from your collection"). They count toward each card's copy limit here. <a href={codexUrl('Collection')} target="_blank" rel="noreferrer">Collection in the Codex ↗</a></p>}
            <ul className="decklines">{group(ids).map((x) => { const all = count(x.id), lim = copyLimit(x.c); return (<Fragment key={x.id}>
              <li {...hoverProps(x.c, undefined, x.c ? () => inspectHere(x.c!) : undefined)} className={all > lim ? 'over' : ''}>
                <span><i className={`rar rar-${x.c?.rarity ?? 'none'}`} data-tip={lim === Infinity ? 'Its text allows any number of copies' : `${x.c?.rarity ?? 'No rarity'}: up to ${lim}`}>{(x.c?.rarity ?? '?')[0]}</i> {x.n}× {x.c?.name ?? x.id}{all > lim ? ` (${all}/${lim})` : ''}</span>
                <span className="row tight">{artBtn(x.id)}<button onClick={() => move(x.id, w)} data-tip={w === 'collection' || w === 'maybe' ? 'Move one into the deck' : 'Move one to the collection'} aria-label={w === 'collection' || w === 'maybe' ? 'Move one into the deck' : 'Move one to the collection'}>{w === 'collection' || w === 'maybe' ? '↑' : '↓'}</button><button onClick={() => drop(x.id, w)} aria-label="Remove one">−</button></span>
              </li>{artRow(x.id)}</Fragment>); })}</ul>
            {!ids.length && <p className="note">{w === 'collection' ? 'Empty. Switch "adds it to" above to the collection, or use ↓ on a card in the deck.' : w === 'maybe' ? 'Empty. Switch "adds it to" above to the maybeboard.' : 'Empty.'}</p>}
          </div>);
        })}
        <div className="checks"><h3>Constructed format</h3>
          <ul>{deckChecks(cur, pool).map((c) => <li key={c.label} className={c.ok ? 'ok' : 'bad'}><b>{c.ok ? '✓' : '✗'} {c.label}</b><small>{c.detail}</small></li>)}</ul>
          <p className="note">These don't block games here. A deck needs an Avatar, 10 spells and 6 sites to be playable on this table; the collection is not used during play yet.</p>
        </div>
  </>);
  const save = () => { saveDeck(cur, orig); setCur(null); toast('Deck saved.'); };
  const canSave = !!cur.name.trim() && !isBuiltIn(cur.name);
  const DEST = [['deck', 'Deck'], ['collection', 'Collection'], ['maybe', 'Maybe']] as const;
  return (
    <div className={`page builder ${compact ? 'has-dock deckdock' : ''}`}>
      <div className="builder-main">
        {compact && <div className="row head"><button className="iconbtn" onClick={() => setCur(null)} aria-label="Close the deck without saving"><DockIcon k="back" /></button><input className="title" value={cur.name} onChange={(e) => setCur({ ...cur, name: e.target.value })} aria-label="Deck name" /></div>}
        {compact && dock({
          noSearch: mode === 'view', noSize: true,
          more: <div className="dock-dest"><span>Tapping a card adds it to</span><div className="seg small">{DEST.map(([k, l]) => <button key={k} className={dest === k ? 'on' : ''} onClick={() => setDest(k as typeof dest)}>{l}</button>)}</div></div>,
          items: [
            { k: 'mode', icon: <DockIcon k={mode === 'add' ? 'deck' : 'cards'} />, label: mode === 'add' ? 'See deck' : 'Add cards', onClick: () => setMode(mode === 'add' ? 'view' : 'add') },
            { k: 'lists', icon: <DockIcon k="stats" />, label: 'Deck list', badge: cur.spellbook.length + cur.atlas.length || undefined, tall: true, content: <div className="dock-lists"><DeckInsights deck={cur} pool={pool} />{lists}</div> },
            { k: 'save', icon: <DockIcon k="save" />, label: 'Save', cls: 'primary', disabled: !canSave, onClick: save },
          ],
        })}
        {!compact && <div className="row head"><input className="title" value={cur.name} onChange={(e) => setCur({ ...cur, name: e.target.value })} aria-label="Deck name" />
          <button onClick={() => setCur(null)}>Cancel</button>
          <button className="primary" disabled={!canSave} onClick={save}>Save deck</button></div>}
        {!compact && mode === 'add' && <div className="row addto">
          <span>Clicking a card adds it to</span>
          <div className="seg small" role="tablist"><button role="tab" aria-selected={dest === 'deck'} className={dest === 'deck' ? 'on' : ''} onClick={() => setDest('deck')}>the deck</button><button role="tab" aria-selected={dest === 'collection'} className={dest === 'collection' ? 'on' : ''} onClick={() => setDest('collection')}>the collection ({cur.collection?.length ?? 0}/{COLLECTION_MAX})</button><button role="tab" aria-selected={dest === 'maybe'} className={dest === 'maybe' ? 'on' : ''} onClick={() => setDest('maybe')} data-tip="Cards you are considering: kept with the deck while building, never used in play">the maybeboard ({cur.maybe?.length ?? 0})</button></div>
        </div>}
        {cur.meta && <p className="deck-meta">{[cur.meta.author && `By ${cur.meta.author}`, cur.meta.format, cur.meta.updated && `${cur.meta.updated} (as of ${cur.meta.importedAt ?? 'import'})`, cur.meta.views, cur.meta.likes].filter(Boolean).join(' · ')}</p>}
        {!compact && <div className="seg" role="tablist" aria-label="Deck builder view"><button role="tab" aria-selected={mode === 'add'} className={mode === 'add' ? 'on' : ''} onClick={() => setMode('add')}>Add cards</button><button role="tab" aria-selected={mode === 'view'} className={mode === 'view' ? 'on' : ''} onClick={() => setMode('view')}>Deck view</button></div>}
        {!compact && <DeckInsights deck={cur} pool={pool} />}
        {mode === 'view' ? <DeckVisual deck={cur} pool={pool} remove={drop} /> : <>
        {!compact && bar}
        <div ref={gridRef} className={`grid ${full ? 'full' : ''}`} style={{ '--zoom': zoom } as React.CSSProperties}>{list.map((c) => {
          const n = count(c.id), lim = copyLimit(c), isAvatar = c.type === 'Avatar';
          return (
            <button key={c.id} className={`gridcard ${!isAvatar && n >= lim ? 'maxed' : ''}`} onClick={() => add(c)} {...hoverProps(c, undefined, () => inspectHere(c))} aria-label={`${c.name}, ${c.rarity ?? 'no rarity'}${isAvatar ? '' : `, ${n} of ${lim === Infinity ? 'any number' : lim} in deck`}`}>
              <CardFace card={c} size="sm" />
              {!isAvatar && <span className={`rar rar-${c.rarity ?? 'none'}`} data-tip={`${c.rarity ?? 'No rarity'}: up to ${lim} cop${lim === 1 ? 'y' : 'ies'}`}>{(c.rarity ?? '?')[0]}{c.rarity === 'Elite' ? 'l' : c.rarity === 'Exceptional' ? 'x' : ''}</span>}
              {!isAvatar && n > 0 && <span className="n">{n}/{lim}</span>}{cur.avatar === c.id && <span className="n">✓</span>}<AltBadge id={c.id} />
            </button>
          );
        })}</div></>}
      </div>
      {!compact && <aside className="builder-side">
        <Preview />
{lists}      </aside>}
    </div>
  );
}

// ---------------------------------------------------------------- library
const OPS = Object.keys(OP_LABEL) as Effect['op'][];
const KEYWORDS = Object.keys(KEYWORD_HELP).filter((k) => k !== 'Threshold');
const blank = (): CardDef => makeCard({ name: '', type: 'Minion', cost: 1, attack: 1, defense: 1, source: 'custom' });

export function Library() {
  const { pool, setOverlay, saveCustom, deleteCustom, toast } = useStore();
  useArtScope(null); // the Library shows each card's own art choice, not a deck's
  const { list, bar, zoom, dock, gridRef, full } = useSearch(pool);
  const compact = useCompact();
  const [id, setId] = useState<string | null>(null);
  const [draft, setDraft] = useState<CardDef | null>(null);
  const card = id ? pool[id] : null;
  const setFx = (fx: Effect[]) => card && setOverlay(card.id, fx);
  const num = (v: string) => Math.max(0, parseInt(v || '0', 10) || 0);
  return (
    <div className={`page builder ${draft || card ? '' : 'noside'} ${compact ? 'has-dock' : ''}`}>
      <div className="builder-main">
        {!compact && <><div className="row head"><h1>Card library</h1><span className="count">{Object.values(pool).filter((c) => c.source === 'api').length.toLocaleString()} synced, {Object.values(pool).filter((c) => c.source === 'custom').length} custom</span><button className="primary" onClick={() => { setDraft(blank()); setId(null); }}>Add a card</button></div>
        {bar}</>}
        {!Object.values(pool).some((c) => c.source === 'api') && <p className="banner">No cards yet. Sorcery cards appear after getting the card list in Settings, Cards.</p>}
        {!compact && <CoveragePanel pick={(cid) => { setId(cid); setDraft(null); }} />}
        {compact && dock({ more: <CoveragePanel pick={(cid) => { setId(cid); setDraft(null); }} />, items: [{ k: 'add', icon: <DockIcon k="add" />, label: 'New card', onClick: () => { setDraft(blank()); setId(null); } }] })}
        <div ref={gridRef} className={`grid ${full ? 'full' : ''}`} style={{ '--zoom': zoom } as React.CSSProperties}>{list.map((c) => <button key={c.id} className={`gridcard ${id === c.id ? 'on' : ''}`}
          onClick={() => { if (touchFirst()) useInspect.getState().open(c, { art: 'card', browse: list }); else { setId(c.id); setDraft(null); } }} {...hoverProps(c, undefined, () => useInspect.getState().open(c, { details: true, art: 'card', browse: list }))}>
          <CardFace card={c} size="sm" />{c.effects.length > 0 && <span className="n" data-tip="Has automated effects">⚙</span>}<AltBadge id={c.id} /></button>)}</div>
      </div>
      <aside className="builder-side">
        {draft ? (
          <form className="cardform" onSubmit={(e) => { e.preventDefault(); if (!draft.name.trim()) return; const c = makeCard({ ...draft, id: draft.id && draft.id.startsWith('custom:') ? draft.id : 'custom:' + draft.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), slug: undefined, movement: undefined, ranged: undefined, source: 'custom' }); saveCustom(c); setDraft(null); setId(c.id); toast(`${c.name} saved to your library.`); }}>
            <h2>{draft.id.startsWith('custom:') ? 'Edit card' : 'New card'}</h2>
            <label className="field"><span>Name</span><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required /></label>
            <div className="cols">
              <label className="field"><span>Type</span><select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value as CardType })}>{['Minion', 'Magic', 'Aura', 'Artifact', 'Site', 'Avatar'].map((t) => <option key={t}>{t}</option>)}</select></label>
              <label className="field"><span>Rarity</span><select value={draft.rarity ?? 'Ordinary'} onChange={(e) => setDraft({ ...draft, rarity: e.target.value })}>{['Ordinary', 'Exceptional', 'Elite', 'Unique'].map((t) => <option key={t}>{t}</option>)}</select></label>
            </div>
            <div className="cols four">
              <label className="field"><span>Cost</span><input type="number" min={0} value={draft.cost} onChange={(e) => setDraft({ ...draft, cost: num(e.target.value) })} /></label>
              <label className="field"><span>Attack</span><input type="number" min={0} value={draft.attack} onChange={(e) => setDraft({ ...draft, attack: num(e.target.value) })} /></label>
              <label className="field"><span>Defense</span><input type="number" min={0} value={draft.defense} onChange={(e) => setDraft({ ...draft, defense: num(e.target.value) })} /></label>
              <label className="field"><span>Life</span><input type="number" min={0} value={draft.life} onChange={(e) => setDraft({ ...draft, life: num(e.target.value) })} /></label>
            </div>
            <div className="cols four">{ELEMENTS.map((el) => <label key={el} className="field"><span><ElementSign el={el} /> {el}</span><input type="number" min={0} max={9} value={draft.thresholds[el]} onChange={(e) => setDraft({ ...draft, thresholds: { ...draft.thresholds, [el]: num(e.target.value) } })} /></label>)}</div>
            <p className="note">For a site, the element numbers are what it provides. For anything else, they are the threshold it needs.</p>
            <fieldset><legend>Keywords</legend><div className="chips">{KEYWORDS.map((k) => <button type="button" key={k} className={draft.keywords.includes(k) ? 'chip on' : 'chip'} data-tip={KEYWORD_HELP[k].text} onClick={() => setDraft({ ...draft, keywords: draft.keywords.includes(k) ? draft.keywords.filter((x) => x !== k) : [...draft.keywords, k] })}>{k}</button>)}</div></fieldset>
            <label className="field"><span>Rules text (write "Movement +2" or "Ranged 2" here to set the number)</span><textarea rows={3} value={draft.rules} onChange={(e) => setDraft({ ...draft, rules: e.target.value })} /></label>
            <div className="row"><button type="button" onClick={() => setDraft(null)}>Cancel</button><button className="primary" type="submit">Save card</button></div>
          </form>
        ) : card ? (<>
          <div className="row"><b>{card.name}</b><button className="ghost" onClick={() => useInspect.getState().open(card)}>Read card</button><button className="ghost" onClick={() => setId(null)} aria-label="Close panel">✕</button>{card.source === 'custom' && <><button onClick={() => setDraft(card)}>Edit</button><button onClick={() => { if (confirm(`Delete ${card.name}?`)) { deleteCustom(card.id); setId(null); } }}>Delete</button></>}</div>
          <ArtChooser card={card} />
          <details className="fx-notes"><summary data-tip="How the table plays this card: the effects read from its text, which you can change">ⓘ</summary>
          <h3>Automated effects</h3>
          <p className="note">Keywords run on their own. Each sentence of the card text the reader knows becomes an effect below; sentences it does not know are marked “by hand” and the cast pop-up offers the hand tools for them. Changes here apply to every copy of this card.</p>
          {(<>
            {card.effects.map((fx, i) => {
              const up = (p: Partial<Effect>) => setFx(card.effects.map((x, j) => (j === i ? { ...x, ...p } : x)));
              return (
                <div key={i} className={`fx ${fx.op === 'manual' ? 'by-hand' : ''}`}>
                  {fx.text && <p className="fx-src">“{fx.text}”</p>}
                  <select value={fx.on} onChange={(e) => up({ on: e.target.value as Effect['on'] })} aria-label="When">{TRIGGERS.map((t) => <option key={t} value={t}>{TRIGGER_LABEL[t]}</option>)}</select>
                  <select value={fx.op} onChange={(e) => { const op = e.target.value as Effect['op']; up({ op, who: whoFor(op).includes(fx.who) ? fx.who : whoFor(op)[0], ...(op === 'grant' && !fx.keyword ? { keyword: 'Airborne' } : {}), ...(op === 'buff' && fx.atk === undefined ? { atk: 1, def: 1 } : {}) }); }} aria-label="Effect">{OPS.map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}</select>
                  {['damage', 'heal', 'loseLife', 'draw', 'mana', 'discard'].includes(fx.op) && (fx.x ? <button onClick={() => up({ x: false, n: 1 })} data-tip="The player picks the number when it resolves">X</button> : <input type="number" min={1} value={fx.n ?? 1} onChange={(e) => up({ n: Math.max(1, num(e.target.value)) })} aria-label="Amount" />)}
                  {fx.op === 'buff' && <input type="number" value={fx.atk ?? 0} onChange={(e) => up({ atk: parseInt(e.target.value || '0', 10) || 0, def: parseInt(e.target.value || '0', 10) || 0 })} aria-label="Power change" />}
                  {fx.op === 'grant' && <select value={fx.keyword ?? 'Airborne'} onChange={(e) => up({ keyword: e.target.value })} aria-label="Keyword">{KW_ALL.map((k) => <option key={k}>{k}</option>)}</select>}
                  {fx.op !== 'manual' && whoFor(fx.op).length > 1 && <select value={fx.who} onChange={(e) => up({ who: e.target.value as Effect['who'] })} aria-label="Applies to">{whoFor(fx.op).map((w) => <option key={w} value={w}>{WHO_LABEL[w]}</option>)}</select>}
                  {fx.who === 'target' && <select value={fx.range ?? 'any'} onChange={(e) => up({ range: e.target.value as Effect['range'] })} aria-label="Range"><option value="here">here</option><option value="adjacent">adjacent</option><option value="nearby">nearby</option><option value="any">anywhere</option></select>}
                  {fx.who === 'target' && <select value={fx.only ?? ''} onChange={(e) => up({ only: (e.target.value || undefined) as Effect['only'] })} aria-label="Which units"><option value="">any unit</option><option value="minion">minions</option><option value="enemy">enemies</option><option value="ally">allies</option><option value="enemyMinion">enemy minions</option><option value="allyMinion">allied minions</option><option value="avatar">Avatars</option></select>}
                  {(fx.op === 'buff' || fx.op === 'grant') && fx.on !== 'static' && <select value={fx.until ?? 'permanent'} onChange={(e) => up({ until: e.target.value as Effect['until'] })} aria-label="How long"><option value="turn">this turn</option><option value="permanent">until it leaves</option></select>}
                  {fx.op === 'draw' && <select value={fx.deck ?? ''} onChange={(e) => up({ deck: (e.target.value || undefined) as Effect['deck'] })} aria-label="Deck"><option value="spellbook">from spellbook</option><option value="atlas">from atlas</option><option value="">player chooses</option></select>}
                  {(fx.on === 'tap' || fx.on === 'activated') && <input type="number" min={0} value={fx.cost ?? 0} onChange={(e) => up({ cost: num(e.target.value) || undefined })} aria-label="Mana cost" data-tip="Mana paid to use it" />}
                  <button onClick={() => setFx(card.effects.filter((_, j) => j !== i))} aria-label="Remove effect">×</button>
                </div>
              );
            })}
            <div className="row">
              <button onClick={() => setFx([...card.effects, { on: card.type === 'Magic' ? 'cast' : 'genesis', op: 'damage', n: 1, who: 'target', range: 'nearby' }])}>Add an effect</button>
              <button className="ghost" onClick={() => setFx(effectsFromText(card.type, card.rules, card.name))} data-tip="Throw away hand-made changes and read the card text again">Read from card text</button>
            </div>
          </>)}
          </details>
        </>) : null}
      </aside>
    </div>
  );
}

const STATUS_LABEL: Record<Coverage, string> = { auto: 'Automated', plain: 'Keywords only', partial: 'Partly automated', manual: 'By hand' };
/** What the rules engine does with each card, organized by ability type. */
function CoveragePanel({ pick }: { pick: (id: string) => void }) {
  const pool = useStore((s) => s.pool);
  const rep = useMemo(() => coverage(pool), [pool]);
  const [status, setStatus] = useState<Coverage | ''>(''); const [cat, setCat] = useState('');
  if (!rep.total) return null;
  const list = rep.cards.filter((c) => (!status || c.status === status) && (!cat || c.categories.includes(cat as never)));
  return (
    <details className="panel coverage">
      <summary><b>Rules coverage</b> — {rep.counts.auto + rep.counts.plain} of {rep.total} cards fully automated, {rep.counts.partial} partly, {rep.counts.manual} by hand</summary>
      <div className="chips">{(Object.keys(STATUS_LABEL) as Coverage[]).map((k) => <button key={k} className={status === k ? 'chip on' : 'chip'} onClick={() => setStatus(status === k ? '' : k)}>{STATUS_LABEL[k]} {rep.counts[k]}</button>)}</div>
      <table className="covtable"><thead><tr><th>Ability type</th><th>Automated</th><th>By hand</th></tr></thead><tbody>
        {rep.byCategory.map((c) => <tr key={c.category} className={cat === c.category ? 'on' : ''} onClick={() => setCat(cat === c.category ? '' : c.category)}><td>{c.category}</td><td>{c.auto}</td><td>{c.manual}</td></tr>)}
      </tbody></table>
      {rep.shapes.length > 0 && <details><summary>Most common sentences not automated yet ({rep.shapes.length})</summary><ol className="shapes">{rep.shapes.slice(0, 40).map((x) => <li key={x.shape}><b>{x.count}×</b> {x.shape} <small>{x.category} · {x.examples.join(', ')}</small></li>)}</ol></details>}
      <p className="names">{list.slice(0, 300).map((c, i) => <span key={c.id}>{i > 0 && ', '}<button className="link" onClick={() => pick(c.id)} data-tip={c.manual.join(' ') || STATUS_LABEL[c.status]}>{c.name}</button></span>)}{list.length > 300 ? ` … and ${list.length - 300} more` : ''}</p>
      <div className="row"><button className="ghost" onClick={() => { navigator.clipboard?.writeText(claudePrompt(rep, [], !LOCAL_ONLY && useAuth.getState().member)); useStore.getState().toast('Claude Code prompt copied.'); }}>Copy a Claude Code prompt for the open cards</button></div>
    </details>
  );
}

// ---------------------------------------------------------------- settings
const GOOGLE_CLIENT_KEY = 'google_client_id';
const SETTINGS_TABS = [['table', 'Table', '⚙'], ['cards', 'Cards', '▣'], ['app', 'Install', '⌂'], ['account', 'Account', '☺'], ['feedback', 'Feedback', '✎'], ['about', 'About', 'ⓘ']] as const;
export type SettingsTab = typeof SETTINGS_TABS[number][0];
const TAB_KEY = 'settings:tab';
const readTab = (): SettingsTab | null => { try { const t = sessionStorage.getItem(TAB_KEY); return SETTINGS_TABS.some(([id]) => id === t) ? t as SettingsTab : null; } catch { return null; } };
const saveTab = (t: SettingsTab) => { try { sessionStorage.setItem(TAB_KEY, t); } catch { /* private mode */ } };
/** Open Settings on one of its sections. */
/** How to add the page to the Home Screen in the browser this is open in. Safari (iOS 26): ⋯, Share, Add to Home Screen
 *  (MacRumors, iOS 26 how-to); Chrome on iPhone: Share in the address bar (iOS 16.4+); Chrome on Android: ⋮ menu. */
export function homeScreenHow(platform: string) {
  const ua = navigator.userAgent;
  if (platform === 'ios') {
    if (/CriOS/.test(ua)) return <>In Chrome: tap <b>Share</b> in the address bar, then <b>Add to Home Screen</b>, <b>Add</b>.</>;
    if (/FxiOS|EdgiOS|OPiOS|GSA\//.test(ua)) return <>Open this page in <b>Safari</b>, then tap <b>Share</b>, <b>Add to Home Screen</b>, <b>Add</b>.</>;
    return <>In Safari: tap <b>Share</b> (under <b>⋯</b> if you don't see it), then <b>Add to Home Screen</b>, <b>Add</b>.</>;
  }
  return <>In Chrome: tap <b>⋮</b>, then <b>Add to Home screen</b> (or <b>Install app</b>).</>;
}
export const openSettings = (tab: SettingsTab) => { saveTab(tab); window.dispatchEvent(new Event('settings:tab')); useStore.getState().setView('settings'); };

export function Settings() {
  const st = useStore();
  const { pool, apiRaw, syncedAt, settings, setSettings, toast } = st;
  const apiCards = useMemo(() => Object.values(pool).filter((c) => c.source === 'api'), [pool]);
  // card sync
  const [busy, setBusy] = useState(''); const [diff, setDiff] = useState<{ d: SyncDiff; raw: unknown } | null>(null); const [err, setErr] = useState('');
  // Sync shows what changed and saves in the same step, so nothing is lost by leaving the page.
  const stage = async (raw: unknown) => {
    const d = diffCards(apiRaw, raw);
    if (!d.total) { setErr('That data has no cards this app can read. Nothing was changed.'); return; }
    const kept = await st.saveApi(raw);
    setDiff({ d, raw });
    if (kept) toast(`Card pool saved: ${d.total.toLocaleString()} cards.`);
    else setErr('The cards are loaded for now, but this browser did not keep them, so they will be gone after a reload. Private windows and blocked site storage cause this.');
    await afterSync(raw);
  };
  const sync = async () => {
    setBusy('cards'); setErr(''); setDiff(null);
    try { await stage(await fetchCards()); }
    catch (e) { setErr(`${(e as Error).message || 'The request did not complete.'} If the browser blocked the request, open ${CARDS_URL} in a tab, save the page as cards.json, and use "Import cards.json".`); }
    setBusy('');
  };
  // after every sync: coverage report, copy in the cards folder, card catalog on the account, wishlist entry for new gaps
  const [post, setPost] = useState<{ open: number; fresh: number; catalog: boolean; folder: string | null; wish: boolean } | null>(null);
  const [cardFolder, setCardFolder] = useState<string | null>(null);
  useEffect(() => { rememberedCardFolder().then(setCardFolder); }, []);
  const afterSync = async (raw: unknown) => {
    const pool = useStore.getState().pool; const rep = coverage(pool); const cards = Object.values(pool).filter((c) => c.source === 'api');
    const folder = await saveToCardFolder(raw, cards, rep, true).catch(() => null);
    const catalog = await uploadCatalog(cards, rep).catch(() => false);
    const gaps = await reportGaps(rep, await feedbackRemote(), auth.email ?? (settings.name || null), catalog);
    setPost({ open: rep.counts.partial + rep.counts.manual, fresh: gaps.fresh, catalog, folder, wish: !!gaps.item });
    if (gaps.item) { setItems(await loadLocal()); toast(`${gaps.fresh} card${gaps.fresh > 1 ? 's' : ''} need rules work. A wishlist entry with a Claude Code prompt was added.`); }
  };
  const saveFolderNow = async (choose: boolean) => {
    setErr('');
    try {
      if (choose || !cardFolder) setCardFolder(await pickCardFolder());
      const pool = useStore.getState().pool; const cards = Object.values(pool).filter((c) => c.source === 'api');
      if (!apiRaw) { toast('Folder chosen. Cards are written there after the next card list update.'); return; }
      const name = await saveToCardFolder(apiRaw, cards, coverage(pool), true);
      toast(name ? `Saved cards.json, cards-text.csv and coverage.md to “${name}”.` : 'The browser did not allow writing to that folder.', name ? 'info' : 'error');
    } catch (e) { if ((e as Error).name !== 'AbortError') setErr((e as Error).message); }
  };
  const downloadAll = () => {
    if (!apiRaw) return; const pool = useStore.getState().pool; const cards = Object.values(pool).filter((c) => c.source === 'api'); const rep = coverage(pool);
    downloadFile('cards.json', JSON.stringify(apiRaw, null, 1)); setTimeout(() => downloadFile('cards-text.csv', cardsCsv(cards, rep), 'text/csv'), 400); setTimeout(() => downloadFile('coverage.md', coverageMarkdown(rep, new Date().toISOString()), 'text/markdown'), 800);
  };
  const printings = useMemo(() => apiCards.reduce((n, c) => n + c.printings.length, 0), [apiCards]);
  const ago = (iso: string) => { const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
  // art sync
  const rep = st.artReport; const prog = st.artJob ?? ''; const artBusy = !!st.artJob;
  const [folder, setFolder] = useState<string | null>(null); const [zipNames, setZipNames] = useState<string[]>([]);
  useEffect(() => { rememberedFolder().then((f) => setFolder(f?.name ?? null)); rememberedZips().then((z) => setZipNames(z?.names ?? [])); }, [rep, artBusy]);
  const dirInput = useRef<HTMLInputElement>(null);
  const cardList = () => [...Object.values(useStore.getState().pool), ...STATUS_CARDS]; // status images in the zips are cached too
  const phone = useApp((a) => a.platform) !== 'desktop';
  const zipPx = settings.zipArtPx ?? (phone ? 760 : ART_LONG_SIDE);
  // what a zip or folder load keeps: every card, or only those in this player's decks (a phone's storage is smaller)
  const loadList = () => {
    if (!useStore.getState().settings.zipDecksOnly) return cardList();
    const s = useStore.getState(); const want = new Set<string>();
    for (const d of allDecks(s.decks, s.pool)) for (const id of [d.avatar, ...d.spellbook, ...d.atlas, ...(d.collection ?? [])]) if (id) want.add(id);
    return [...Object.values(s.pool).filter((c) => want.has(c.id) || c.category === 'Token'), ...STATUS_CARDS];
  };
  const [redo, setRedo] = useState(false);
  // files picked from the phone's or computer's file picker: zips, pictures, or both
  const [lastPicked, setLastPicked] = useState(0);
  const onPicked = (f: File[]) => { setLastPicked(f.length); if (!f.length) { toast('No files came back from the picker.', 'error'); return; } toast(`Received ${f.length.toLocaleString()} file${f.length > 1 ? 's' : ''}. Loading them now.`); if (f.every((x) => /\.zip$/i.test(x.name))) runZips(async () => f); else { markRead(f.filter((x) => /\.zip$/i.test(x.name)).map((x) => x.name)); runArt(async () => fromFileList(f)); } };
  useEffect(() => { // a file picker closed without choosing anything
    const on = (e: Event) => { if ((e.target as Element | null)?.closest?.('.cardsflow')) toast('Nothing was chosen.'); };
    document.addEventListener('cancel', on, true); return () => document.removeEventListener('cancel', on, true);
  }, [toast]);
  const PICK_ACCEPT = '.zip,application/zip,application/x-zip-compressed,image/png,image/jpeg,image/webp';
  const loadOpts = () => ({ longSide: useStore.getState().settings.zipArtPx ?? (phone ? 760 : ART_LONG_SIDE), replace: redo });
  // the zip parts read on this device (Drive's "Download all" splits a large folder into several zips)
  const [partsRead, setPartsRead] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('art:zipsRead') ?? '[]') as string[]; } catch { return []; } });
  const markRead = (names: string[]) => setPartsRead((had) => { const next = [...new Set([...had, ...names])].sort(); try { localStorage.setItem('art:zipsRead', JSON.stringify(next)); } catch { /* private mode */ } return next; });
  const runZips = (get: () => Promise<(File | ZipSource)[]>) => { setErr(''); get().then((zips) => { if (zips.length) st.runArtJob(async (p) => { const r = await importZips(zips, loadList(), p, loadOpts()); markRead(zips.map((z) => z.name)); return r; }); }).catch((e) => { if ((e as Error).name !== 'AbortError') setErr((e as Error).message); }); };
  const runArt = (get: () => Promise<Parameters<typeof importArt>[0]>, all = false) => { setErr(''); st.runArtJob(async (p) => importArt(await get(), loadList(), p, { ...loadOpts(), ...(all ? { replace: true } : {}) })); };
  const artStats = useMemo(() => {
    const v = st.artVariants; const ids = Object.keys(v);
    const tokens = apiCards.filter((c) => c.category === 'Token');
    return { tokens: tokens.length, tokensWithArt: tokens.filter((c) => v[c.id]).length, tokensMissing: tokens.filter((c) => !v[c.id]).map((c) => c.name), withArt: apiCards.filter((c) => v[c.id]).length, images: ids.reduce((n, id) => n + v[id].length, 0), alts: ids.filter((id) => v[id].length > 1).length };
  }, [st.artVariants, apiCards]);
  const missingBySet = useMemo(() => {
    const out = new Map<string, { name: string; n: number }>();
    for (const c of apiCards) if (!st.artVariants[c.id]) for (const pr of c.printings) { const code = pr.slug.split('-')[0]; const e = out.get(code) ?? { name: pr.set, n: 0 }; e.n++; out.set(code, e); }
    return [...out.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [apiCards, st.artVariants]);
  const [usedMb, setUsedMb] = useState<number | null>(null);
  useEffect(() => { navigator.storage?.estimate?.().then((e) => setUsedMb(e.usage != null ? e.usage / 1048576 : null)).catch(() => undefined); }, [st.artVariants, artBusy]);
  const [tidy, setTidy] = useState('');
  const shrinkAll = async () => {
    setTidy('Checking pictures…');
    const r = await shrinkSaved(zipPx, (t) => setTidy(t)); await st.reloadArt();
    setTidy(r.shrunk ? `Shrank ${r.shrunk.toLocaleString()} pictures, freeing ${r.saved < 1048576 ? "under 1" : (r.saved / 1048576).toFixed(0)} MB.` : 'No pictures were larger than the chosen size.');
  };
  const deleteAll = async () => { if (!confirm('Delete every saved picture on this device? The card list and decks stay.')) return; await artDb.clear(); await st.reloadArt(); useStore.setState({ artReport: null }); setTidy('All pictures deleted.'); };
  // feedback
  const [items, setItems] = useState<FeedbackItem[]>([]); const [showClosed, setShowClosed] = useState(false); const [editing, setEditing] = useState<{ id: string; title: string; details: string; status: FeedbackItem['status'] } | null>(null); const [kind, setKind] = useState<'wish' | 'problem'>('wish');
  const [title, setTitle] = useState(''); const [details, setDetails] = useState(''); const [diag, setDiag] = useState(true); const [fbNote, setFbNote] = useState('');
  const auth = useAuth();
  // the Google client ID comes from the server, for members only (not built into the public site)
  const [remoteClient, setRemoteClient] = useState<string | null>(null);
  useEffect(() => { if (!auth.member) return; getConfig(GOOGLE_CLIENT_KEY).then(async (v) => {
    if (!v && auth.admin && validClientId(BUILT_IN_CLIENT_ID)) { if (!(await setConfig(GOOGLE_CLIENT_KEY, BUILT_IN_CLIENT_ID))) v = BUILT_IN_CLIENT_ID; } // move a build-time ID onto the server once
    setRemoteClient(v);
  }).catch(() => undefined); }, [auth.member, auth.admin]);
  const clientIdNow = clientIdOf(settings.driveClientId || remoteClient || undefined);
  const googleOn = auth.member && validClientId(clientIdNow);
  const [access, setAccess] = useState<AccessRow[]>([]); const [accNote, setAccNote] = useState('');
  useEffect(() => { if (auth.admin) listAccess().then(setAccess); }, [auth.admin]);
  const [invites, setInvites] = useState<InviteRow[]>([]); const [inviteLink, setInviteLink] = useState('');
  useEffect(() => { if (auth.admin) listInvites().then(setInvites); }, [auth.admin]);
  const newInvite = async () => {
    const link = await createInvite(); if (!link) { setAccNote('Could not make an invite link.'); return; }
    setInviteLink(link); setInvites(await listInvites());
    try { if (navigator.share) { await navigator.share({ title: 'Sorcery Practice Table', text: 'Join my Sorcery practice table:', url: link }); return; } } catch { /* closed the share sheet */ return; }
    try { await navigator.clipboard.writeText(link); setAccNote('Invite link copied.'); } catch { /* shown below to copy by hand */ }
  };
  useEffect(() => { feedbackRemote().then((r) => r && pushPending(r).then(setItems).catch(() => undefined)); }, []);
  useEffect(() => { loadLocal().then(setItems); }, []);
  const context = () => {
    const g = st.game;
    return { version: __APP_VERSION__, userAgent: navigator.userAgent, cards: apiCards.length, syncedAt, art: Object.keys(st.art).length,
      game: g ? { mode: g.mode, difficulty: g.difficulty, turn: g.state.turn, phase: g.state.phase, log: g.state.log.slice(-25).map((l) => l.text) } : null, errors: recentErrors() };
  };
  const send = async () => {
    setFbNote('');
    const remote = await feedbackRemote();
    try { setItems(await submit({ kind, title: title.trim(), details: details.trim(), submitted_by: auth.email ?? (settings.name || null), context: diag ? context() : null }, remote)); setTitle(''); setDetails(''); setFbNote(remote ? 'Saved and sent.' : 'Saved on this device.'); }
    catch (e) { setItems(await loadLocal()); setFbNote(`Saved on this device. Sending failed: ${(e as Error).message}`); }
  };
  const download = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([exportJson(items)], { type: 'application/json' })); a.download = `sorcery-table-feedback-${new Date().toISOString().slice(0, 10)}.json`; a.click(); };
  // sections: one at a time, remembered for this visit
  const platform = useApp((a) => a.platform); const installedApp = useApp((a) => a.standalone || a.installed); const [hereSetup, setHereSetup] = useState(false);
  const [tab, setTabState] = useState<SettingsTab>(() => readTab() ?? (apiCards.length ? 'table' : 'cards'));
  useEffect(() => { const on = () => { const t = readTab(); if (t) setTabState(t); }; window.addEventListener('settings:tab', on); return () => window.removeEventListener('settings:tab', on); }, []);
  const setTab = (t: SettingsTab) => { saveTab(t); setTabState(t); setErr(''); };
  type GuideFor = 'phone' | 'computer';
  const [guideFor, setGuideForState] = useState<GuideFor>(() => { try { const m = sessionStorage.getItem('settings:guide'); if (m === 'phone' || m === 'computer') return m; } catch { /* private mode */ } return platform === 'desktop' ? 'computer' : 'phone'; });
  const setGuideFor = (m: GuideFor) => { try { sessionStorage.setItem('settings:guide', m); } catch { /* private mode */ } setGuideForState(m); };
  const pct = apiCards.length ? Math.round((artStats.withArt / apiCards.length) * 100) : 0;

  return (
    <div className="page settings">
      <div className="set-shell">
      <nav className="set-nav" role="tablist" aria-label="Settings sections">
        <h1>Settings</h1>
        {SETTINGS_TABS.map(([id, label, icon]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={`settab ${tab === id ? 'on' : ''}`} onClick={() => setTab(id)}>
            <i aria-hidden>{icon}</i>{label}
            {id === 'cards' && (apiCards.length ? <small className="tabnote">{pct}%</small> : <small className="tabnote warn">!</small>)}
          </button>))}
      </nav>
      <div className="set-body" role="tabpanel">
      {err && <p className="banner error" role="alert">{err}</p>}
      {prog && tab !== 'cards' && <button className="banner jobline" role="status" onClick={() => setTab('cards')}>Loading art. {prog}</button>}

      {tab === 'table' && <section className="panel">
        <h2>Table</h2>
        <p className="note">How games look, sound and move. The same options open from <b>Menu</b> at the top right of a game.</p>
        <TableOptions />
      </section>}
      {tab === 'app' && <AppPanel />}
      {tab === 'cards' && <section className="panel cardsflow">
        <h2>Cards</h2>
        <input ref={dirInput} type="file" multiple hidden {...({ webkitdirectory: '' } as object)} onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; if (!list.length) { toast('No files came back from the picker.', 'error'); return; } toast(`Received ${list.length.toLocaleString()} file${list.length > 1 ? "s" : ""}. Loading them now.`); runArt(async () => fromFileList(list)); }} />
        <ol className="guide">
          {phone && <GStep n={1} done={installedApp} title={installedApp ? 'Running from the Home Screen' : 'Add the table to your Home Screen'}>
            {installedApp ? <p className="note">Done.</p> : <>
              <p className="note">{homeScreenHow(platform)}</p>
              <p className="note">Then open the table from the new icon and sign in again. The next steps happen there.</p>
              <p className="note">No such option? This page may be open inside another app. <button className="link" onClick={() => navigator.clipboard?.writeText(location.origin + location.pathname).then(() => toast('Link copied.'))}>Copy the link</button> and open it in {platform === 'ios' ? 'Safari' : 'Chrome'}.</p>
            </>}
          </GStep>}
          {phone && !installedApp && !hereSetup && <GStep n={2} done={false} title="Then, from the new icon">
            <p className="note">Sign in there, then <b>Get the card list</b> and <b>Get pictures</b>.</p>
            <p className="note"><button className="link" onClick={() => setHereSetup(true)}>Set up in this browser instead</button></p>
          </GStep>}
          {(!phone || installedApp || hereSetup) && <>
          <GStep n={phone ? 2 : 1} done={apiCards.length > 0} title="The card list">
            <p className="status">{apiCards.length ? <><b>{apiCards.length.toLocaleString()}</b> cards, updated <span data-tip={syncedAt ? new Date(syncedAt).toLocaleString() : undefined}>{syncedAt ? ago(syncedAt) : 'never'}</span></> : 'Not on this device yet.'}</p>
            <div className="row">
              <button className="primary" disabled={!!busy} onClick={sync}>{busy === 'cards' ? 'Requesting…' : apiCards.length ? 'Update the card list' : 'Get the card list'}</button>
            </div>
        {post && (
          <p className={`note ${post.open ? 'warn' : ''}`}>
            {post.open ? `${post.open} cards are not fully automated yet (their unread sentences are resolved by hand in the cast pop-up). ` : 'Every card is automated. '}
            {post.wish ? `${post.fresh} of them are new since the last report: a wishlist entry with a Claude Code prompt was added below. ` : post.open ? 'None of them are new since the last report. ' : ''}
            {post.catalog ? 'Card text was saved to your account’s card catalog. ' : ''}
            {post.folder ? `Files written to “${post.folder}”.` : cardFolder ? 'The cards folder needs permission again: use “Save to folder now”.' : ''}
          </p>
        )}
        {diff && (
          <div className="report">
            <p>Saved. <b>{diff.d.total.toLocaleString()}</b> cards; compared with the previous copy, <b>{diff.d.added.length}</b> new, <b>{diff.d.changed.length}</b> changed, <b>{diff.d.removed.length}</b> removed.</p>
            {(['added', 'changed', 'removed'] as const).map((k) => diff.d[k].length > 0 && <details key={k}><summary>{k === 'added' ? 'New' : k === 'changed' ? 'Changed' : 'Removed'} ({diff.d[k].length})</summary><p className="names">{diff.d[k].slice(0, 400).join(', ')}{diff.d[k].length > 400 ? '…' : ''}</p></details>)}
            {diff.d.unknownFields.length > 0 && <p className="note warn">The API returned fields this app does not know yet: {diff.d.unknownFields.join(', ')}. They are kept in the stored copy and ignored by the rules engine.</p>}
            {diff.d.skipped.length > 0 && <p className="note warn">{diff.d.skipped.length} entries could not be read and were skipped: {diff.d.skipped.slice(0, 12).join(', ')}{diff.d.skipped.length > 12 ? '…' : ''}</p>}
          </div>
        )}
          </GStep>
          <GStep n={phone ? 3 : 2} done={apiCards.length > 0 && artStats.withArt >= apiCards.length} title="The pictures">
            {apiCards.length > 0 && <div className="artmeter" role="status" aria-label={`${artStats.withArt} of ${apiCards.length} cards have pictures`}>
              <div className="artmeter-num"><span className="big">{artStats.withArt.toLocaleString()}</span><small>of {apiCards.length.toLocaleString()} cards have pictures</small></div>
              <div className="artmeter-bar"><i style={{ width: `${pct}%` }} /></div>
            </div>}
            {googleOn ? <>
            <GoogleArt busy={artBusy} run={(get, all) => runArt(get, all)} cards={loadList} redo={redo} admin={auth.admin} clientId={clientIdNow} onClient={setRemoteClient} />
            </> : <>
            {guideFor === 'phone' ? <ol className="steps">
              <li>Install the <b>Google Drive</b> app. In Files, turn on Drive (Browse, <b>⋯</b>, Edit).</li>
              <li><button disabled={!('clipboard' in navigator)} onClick={() => navigator.clipboard.writeText(OFFICIAL_ART_FOLDER).then(() => toast('Folder link copied.'))}>Copy folder link</button> Open it in Drive, then <b>⋯</b>, Organize, <b>Add shortcut</b>.</li>
            </ol> : <ol className="steps">
              <li>Install <a href="https://www.google.com/drive/download/" target="_blank" rel="noreferrer">Google Drive for desktop</a>.</li>
              <li><a className="btnlink" href={OFFICIAL_ART_FOLDER} target="_blank" rel="noreferrer">Open the official folder ↗</a> Right-click it, then Organize, <b>Add shortcut</b>.</li>
            </ol>}
            <div className="addbtns">
              <div><label className={`filebtn primary ${artBusy ? 'disabled' : ''}`}>Add files<small>iPhone or iPad</small><input type="file" accept={PICK_ACCEPT} multiple disabled={artBusy} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; onPicked(f); }} /></label>
                <p className="note">Search for <b>Card Images (API)</b>, open it, then Select, <b>Select All</b>, Open. Keep that screen open until it returns here.</p></div>
              <div><button className="primary" disabled={artBusy} onClick={() => supportsFolderPicker() ? runArt(pickFolder) : dirInput.current?.click()}>Add folder<small>Computer</small></button>
                <p className="note">Google Drive, My Drive, <b>Card Images (API)</b>.{folder && supportsFolderPicker() && <> <button className="link" disabled={artBusy} onClick={() => runArt(async () => (await rememberedFolder())!.read())}>Load "{folder}" again</button></>}</p></div>
            </div>
            {auth.member && <GoogleArt busy={artBusy} run={(get, all) => runArt(get, all)} cards={loadList} redo={redo} admin={auth.admin} clientId={clientIdNow} onClient={setRemoteClient} />}
            </>}
            <p className="note">{googleOn ? 'New set? Tap Get pictures again.' : 'New set? Add them again; only new pictures are kept.'}</p>
            {prog && <div className="banner loadbar" role="status">
              <span>{prog}</span>
              {st.artDone != null && <div className="artmeter-bar" aria-label={`${Math.round(st.artDone * 100)}% loaded`}><i style={{ width: `${Math.round(st.artDone * 100)}%` }} /></div>}
            </div>}
            {rep && <div className="report">
              <p>{!rep.images && !rep.skipped ? 'Nothing new to add. ' : <>Added <b>{rep.images.toLocaleString()}</b> picture{rep.images === 1 ? '' : 's'}</>}{rep.skipped ? `, ${rep.skipped.toLocaleString()} already saved` : ''}{rep.images || rep.skipped ? '. ' : ''}<b>{rep.missing.length.toLocaleString()}</b> cards still have none.</p>
              {lastPicked > 0 && lastPicked % 500 === 0 && rep.missing.length > 0 && <p className="note warn">Files handed over exactly {lastPicked.toLocaleString()}, so it likely stopped at a limit. Add files again, searching for one set at a time: {missingBySet.slice(0, 6).map(([code, e]) => `${code} (${e.name})`).join(', ')}.</p>}
              {rep.missing.length > 0 && <details><summary>Cards without pictures</summary><p className="names">{rep.missing.slice(0, 400).join(', ')}</p></details>}
              {rep.unmatched.length > 0 && <details><summary>Files that matched no card ({rep.unmatched.length})</summary><p className="names">{rep.unmatched.slice(0, 200).join(', ')}</p></details>}
              {!apiCards.length && <p className="banner error">Get the card list first, then add the pictures again.</p>}
            </div>}
            {artStats.images > 0 && <div className="row tidy">
              {usedMb != null && <span className="note">This app uses <b>{usedMb < 1024 ? `${usedMb.toFixed(0)} MB` : `${(usedMb / 1024).toFixed(1)} GB`}</b> here.</span>}
              <button disabled={artBusy || tidy.endsWith('checked')} onClick={shrinkAll}>Shrink large pictures</button>
              <button disabled={artBusy} onClick={deleteAll}>Delete all pictures</button>
              {tidy && <span className="note">{tidy}</span>}
            </div>}
            <details className="quiet otherways"><summary>Other ways</summary>
              {!googleOn && <p className="note"><button className="link" onClick={() => setGuideFor(guideFor === 'phone' ? 'computer' : 'phone')}>{guideFor === 'phone' ? 'Showing iPhone steps. Computer instead' : 'Showing computer steps. iPhone instead'}</button></p>}
              {googleOn && <details className="quiet"><summary>Without Google sign-in</summary>
                <p className="note"><button className="link" onClick={() => setGuideFor(guideFor === 'phone' ? 'computer' : 'phone')}>{guideFor === 'phone' ? 'Showing iPhone steps. Computer instead' : 'Showing computer steps. iPhone instead'}</button></p>

                {guideFor === 'phone' ? <ol className="steps">
                  <li>Install the <b>Google Drive</b> app. In Files, turn on Drive (Browse, <b>⋯</b>, Edit).</li>
                  <li><button disabled={!('clipboard' in navigator)} onClick={() => navigator.clipboard.writeText(OFFICIAL_ART_FOLDER).then(() => toast('Folder link copied.'))}>Copy folder link</button> Open it in Drive, then <b>⋯</b>, Organize, <b>Add shortcut</b>.</li>
                </ol> : <ol className="steps">
                  <li>Install <a href="https://www.google.com/drive/download/" target="_blank" rel="noreferrer">Google Drive for desktop</a>.</li>
                  <li><a className="btnlink" href={OFFICIAL_ART_FOLDER} target="_blank" rel="noreferrer">Open the official folder ↗</a> Right-click it, then Organize, <b>Add shortcut</b>.</li>
                </ol>}
                <div className="addbtns">
                {guideFor === 'phone' ? <>
              <div><label className={`filebtn ${artBusy ? 'disabled' : ''}`}>Add files<small>iPhone or iPad</small><input type="file" accept={PICK_ACCEPT} multiple disabled={artBusy} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; onPicked(f); }} /></label>
                <p className="note">Search for <b>Card Images (API)</b>, open it, then Select, <b>Select All</b>, Open. Keep that screen open until it returns here.</p></div>
                </> : <>
              <div><button className="primary" disabled={artBusy} onClick={() => supportsFolderPicker() ? runArt(pickFolder) : dirInput.current?.click()}>Add folder<small>Computer</small></button>
                <p className="note">Google Drive, My Drive, <b>Card Images (API)</b>.{folder && supportsFolderPicker() && <> <button className="link" disabled={artBusy} onClick={() => runArt(async () => (await rememberedFolder())!.read())}>Load "{folder}" again</button></>}</p></div>
                </>}
                </div>
              </details>}

              <details className="quiet"><summary>Picture size and which cards</summary>
                <div className="row">
                  <label className="field inline"><span>Picture size</span><select value={zipPx} onChange={(e) => setSettings({ zipArtPx: Number(e.target.value) })}>
                    <option value={520}>Small (phone)</option><option value={760}>Medium</option><option value={ART_LONG_SIDE}>Sharp (large screens)</option></select></label>
                  <label className="field inline"><span>Cards</span><select value={settings.zipDecksOnly ? 'decks' : 'all'} onChange={(e) => setSettings({ zipDecksOnly: e.target.value === 'decks' })}>
                    <option value="all">Every card</option><option value="decks">Only cards in my decks</option></select></label>
                  {artStats.images > 0 && <label className="switch"><input type="checkbox" checked={redo} onChange={(e) => setRedo(e.target.checked)} /> Redo pictures already saved</label>}
                </div>
              </details>
              <details className="quiet"><summary>From downloaded zips</summary>
                <p className="note">From the official folder's <b>Download all</b>. Load every part.</p>
                <div className="row">
                  {supportsFilePicker()
                    ? <button disabled={artBusy} onClick={() => runZips(pickZips)}>Load zips</button>
                    : <label className={`filebtn ${artBusy ? 'disabled' : ''}`}>Load zips<input type="file" accept={PICK_ACCEPT} multiple disabled={artBusy} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; onPicked(f); }} /></label>}
                  {zipNames.length > 0 && <button disabled={artBusy} onClick={() => runZips(async () => (await rememberedZips())!.read())}>Load {zipNames.length === 1 ? `"${zipNames[0]}"` : `${zipNames.length} zips`} again</button>}
                  {!phone && <button disabled={artBusy} onClick={() => supportsFolderPicker() ? runArt(pickFolder) : dirInput.current?.click()}>Choose a folder of zips</button>}
                </div>
                {partsRead.length > 0 && <p className="note">Parts loaded on this device: {partsRead.join(', ')}. <button className="link" onClick={() => { try { localStorage.removeItem('art:zipsRead'); } catch { /* private mode */ } setPartsRead([]); }}>Clear list</button></p>}
              </details>
            </details>
          </GStep></>}
        </ol>
        <details className="quiet more"><summary>More</summary>
          <div className="row">
            <label className="filebtn">Import cards.json<input type="file" accept=".json,application/json" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setErr(''); let raw: unknown; try { raw = JSON.parse(await f.text()); } catch { setErr('That file is not valid JSON.'); return; } await stage(raw); }} /></label>
            <span className="note">{printings.toLocaleString()} printings on this device.</span>
          </div>
          <div className="row folderrow">
            <span className="note">{cardFolder ? <>Cards folder: <b>{cardFolder}</b>. Each update writes cards.json, cards-text.csv and coverage.md there.</> : 'Each update can also write cards.json, cards-text.csv and coverage.md to a folder on this computer.'}</span>
            {supportsSaveFolder() ? <>
              <button onClick={() => saveFolderNow(true)}>{cardFolder ? 'Change folder' : 'Choose cards folder'}</button>
              {cardFolder && apiRaw ? <button onClick={() => saveFolderNow(false)}>Save to folder now</button> : null}
            </> : <button disabled={!apiRaw} onClick={downloadAll}>Download card files</button>}
          </div>
          <CardBacks busy={artBusy} />
        </details>
      </section>}

      {tab === 'feedback' && <section className="panel">
        <h2>Wishlist and problem reports</h2>
        <form className="fb" onSubmit={(e) => { e.preventDefault(); if (title.trim()) send(); }}>
          <div className="seg small"><button type="button" className={kind === 'wish' ? 'on' : ''} onClick={() => setKind('wish')}>Wish</button><button type="button" className={kind === 'problem' ? 'on' : ''} onClick={() => setKind('problem')}>Problem</button></div>
          <label className="field"><span>{kind === 'wish' ? 'What would you like the table to do?' : 'What went wrong?'}</span><input value={title} onChange={(e) => setTitle(e.target.value)} required /></label>
          <label className="field"><span>{kind === 'wish' ? 'Details' : 'What you did, what you expected, what happened'}</span><textarea rows={3} value={details} onChange={(e) => setDetails(e.target.value)} /></label>
          <div className="row">
            <label className="switch" data-tip="App version, browser, card pool size, the last 25 log lines of the current game, and recent errors. No art and no card data."><input type="checkbox" checked={diag} onChange={(e) => setDiag(e.target.checked)} /> Attach diagnostics</label>
            <button className="primary" type="submit">Save {kind === 'wish' ? 'wish' : 'report'}</button>
          </div>
          {fbNote && <p className="note">{fbNote}</p>}
        </form>
        {items.some((it) => CLOSED.includes(it.status)) && <label className="switch"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed entries ({items.filter((it) => CLOSED.includes(it.status)).length})</label>}
        <ul className="fblist">{items.filter((it) => showClosed || !CLOSED.includes(it.status)).map((it) => (
          <li key={it.id} className={it.kind}>
            {editing?.id === it.id ? (
              <form className="fb" onSubmit={async (e) => { e.preventDefault(); try { setItems(await editItem(it.id, { title: editing.title, details: editing.details, ...(auth.admin ? { status: editing.status } : {}) }, await feedbackRemote())); setEditing(null); setFbNote('Saved.'); } catch (err) { setFbNote((err as Error).message); } }}>
                <label className="field"><span>Title</span><input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} required /></label>
                <label className="field"><span>Details</span><textarea rows={3} value={editing.details} onChange={(e) => setEditing({ ...editing, details: e.target.value })} /></label>
                {auth.admin && <label className="field inline"><span>Status</span><select value={editing.status} onChange={(e) => setEditing({ ...editing, status: e.target.value as FeedbackItem['status'] })}>{FB_STATUSES.map((x) => <option key={x} value={x}>{x.replace('_', ' ')}</option>)}</select></label>}
                <div className="row"><button type="button" onClick={() => setEditing(null)}>Cancel</button><button className="primary" type="submit">Save changes</button></div>
              </form>
            ) : (<>
              <span className={`st ${it.status}`}>{it.status.replace('_', ' ')}</span><b>{it.kind === 'wish' ? 'Wish' : 'Problem'}: {it.title}</b>
              <small>{it.submitted_by ?? 'anonymous'}, {new Date(it.created_at).toLocaleDateString()}{it.synced ? '' : ', on this device only'}</small>
              {it.details && <p>{it.details}</p>}{it.response && <p className="resp">Response: {it.response}</p>}
              {(!it.synced || auth.admin || LOCAL_ONLY) && <button className="ghost" onClick={() => setEditing({ id: it.id, title: it.title, details: it.details, status: it.status })}>Edit</button>}
            </>)}
          </li>
        ))}</ul>
        {!items.length && <p className="note">Nothing yet.</p>}
        <div className="row">
          <button disabled={!items.length} onClick={download}>Export as JSON</button>
          <button disabled={!items.length} onClick={() => navigator.clipboard.writeText(exportJson(items)).then(() => toast('Copied.'))}>Copy</button>
          {!LOCAL_ONLY && <button onClick={async () => { try { const r = await feedbackRemote(); if (r) { setItems(await pushPending(r)); setFbNote('Up to date.'); } } catch (e) { setFbNote((e as Error).message); } }}>Send and refresh</button>}
        </div>
      </section>}

      {tab === 'account' && <section className="panel">
        <h2>Account</h2>
        {LOCAL_ONLY ? <p>Local development mode: no sign-in, nothing is saved to an account.</p> : (<>
          <p>Signed in as <b>{auth.email}</b>{auth.admin ? ' (administrator)' : ''}. Your name, decks, custom cards and automated effects are saved to this account and load on any device you sign in on. {auth.sync === 'saving' ? 'Saving…' : auth.sync === 'saved' ? 'Saved.' : auth.sync === 'error' ? 'The last save did not go through; it will be retried on the next change.' : ''}</p>
          <p className="note">Synced cards and cached art stay on each device. If the table is open on two devices at once, the most recent change wins.</p>
          <div className="row"><label className="field inline"><span>Display name</span><input value={settings.name} onChange={(e) => setSettings({ name: e.target.value })} /></label><button onClick={auth.signOut}>Sign out</button></div>
        </>)}
        {auth.admin && (<>
          <h3>Invite a friend</h3>
          <p className="note">One link per friend. It works once, for 7 days.</p>
          <div className="row"><button className="primary" onClick={newInvite}>Create invite link</button></div>
          {inviteLink && <p className="note"><input readOnly value={inviteLink} onFocus={(e) => e.target.select()} style={{ width: '100%' }} aria-label="Invite link" /></p>}
          {invites.some((i) => !i.used_at && new Date(i.expires_at) > new Date()) && <ul className="decklines">{invites.filter((i) => !i.used_at && new Date(i.expires_at) > new Date()).map((i) => <li key={i.code_hash}><span>Unused, made {new Date(i.created_at).toLocaleDateString()}, ends {new Date(i.expires_at).toLocaleDateString()}</span><button onClick={async () => { await cancelInvite(i.code_hash); setInvites(await listInvites()); }}>Cancel</button></li>)}</ul>}
          <h3>People at this table</h3>
          <p className="note">Everyone who joined. Remove locks that person out; their saved data is kept.</p>
          <ul className="decklines">{access.map((r) => <li key={r.email}><span>{r.email}{r.note ? ` (${r.note})` : ''}</span><button onClick={async () => { await removeAccess(r.email); setAccess(await listAccess()); }} aria-label={`Remove ${r.email}`}>Remove</button></li>)}</ul>
          {!access.length && <p className="note">Only you so far.</p>}
          {accNote && <p className="note warn">{accNote}</p>}
        </>)}
      </section>}

      {tab === 'about' && <><section className="panel">
        <h2>Official rules</h2>
        <p className="note">These open Erik's Curiosa's own files and pages; nothing is copied into this app.</p>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <a className="btnlink" href={RULEBOOK.pdf} target="_blank" rel="noreferrer" data-tip="Opens the official rulebook PDF on Google Drive, where it can be read or downloaded">Rulebook PDF ({RULEBOOK.edition}) ↗</a>
          <a className="btnlink" href={RULEBOOK.annotated} target="_blank" rel="noreferrer" data-tip="The same rulebook with the designers' notes">Annotated rulebook ({RULEBOOK.edition}) ↗</a>
          <a className="btnlink" href={CODEX_INDEX} target="_blank" rel="noreferrer" data-tip="The Codex: every keyword, rule term and ruling">Codex ↗</a>
        </div>
        <p className="note">The rulebook link is the {RULEBOOK.edition} edition. If a newer one is out, "Read the Rulebook" on the <a href={HOW_TO_PLAY} target="_blank" rel="noreferrer">How to Play page</a> has it.</p>
      </section>
      <section className="panel about">
        <h2>About</h2>
        <p>Unofficial fan project, not affiliated with Erik's Curiosa. Free and non-commercial. Sorcery: Contested Realm is a trademark of Erik's Curiosa Limited. Card data comes from the official public API; card art is loaded by each player from their own disk. Version {__APP_VERSION__}.</p>
        <p><a href="https://sorcerytcg.com/community-use" target="_blank" rel="noreferrer">Community Use &amp; Copyright Policy</a> · <a href="https://sorcerytcg.com/codex" target="_blank" rel="noreferrer">Codex</a></p>
      </section></>}
      </div>
      </div>
    </div>
  );
}

/** One numbered step of a setup guide, checked once done. */
function GStep({ n, done, title, children }: { n: number; done?: boolean; title: React.ReactNode; children?: React.ReactNode }) {
  return <li className={`gstep ${done ? 'done' : ''}`}><span className="gnum" aria-hidden>{done ? '✓' : n}</span><div><h4>{title}{done && <span className="sr-only"> (done)</span>}</h4>{children}</div></li>;
}

/** The card backs shown on the decks beside the realm. Art Sync picks them up from files named like "cardback" or "atlas_back";
 *  here one can be chosen by hand. Like card art, it stays in this browser. */
function CardBacks({ busy }: { busy: boolean }) {
  const art = useStore((s) => s.art); const reload = useStore((s) => s.reloadArt);
  const pick = (kind: 'spellbook' | 'atlas') => (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setBack(kind, f).then(reload); };
  return (
    <details className="cardbacks"><summary>Card backs {art[BACK_ID.spellbook] || art[BACK_ID.atlas] ? `(${[art[BACK_ID.spellbook] && 'spellbook', art[BACK_ID.atlas] && 'atlas'].filter(Boolean).join(' and ')} loaded)` : '(drawn backs in use)'}</summary>
      <p>The spellbook and atlas beside the realm show the official card backs when your art source has them: a file whose name says "back" (for example <code>cardback.png</code>, <code>atlas_back.png</code>) is taken as a card back during an art load. You can also choose the images here. Without one, a drawn back is used.</p>
      <div className="row">
        {(['spellbook', 'atlas'] as const).map((k) => <span key={k} className="backpick">
          {art[BACK_ID[k]] ? <img src={art[BACK_ID[k]]} alt={`${k} back`} className={k} /> : <span className={`noback ${k}`}>none</span>}
          <label className={`filebtn ${busy ? 'disabled' : ''}`}>Choose the {k} back<input type="file" accept="image/*" disabled={busy} onChange={pick(k)} /></label>
          {art[BACK_ID[k]] && <button disabled={busy} onClick={() => setBack(k, null).then(reload)}>Remove</button>}
        </span>)}
      </div>
    </details>);
}

/** Pictures straight from a Google Drive folder, with each person's own Google sign-in (read-only).
 *  Downloaded once and kept on the device; nothing is loaded from Drive during play. */
function GoogleArt({ busy, run, cards, redo, admin, clientId, onClient }: { busy: boolean; run: (get: () => Promise<Entry[]>, all?: boolean) => void; cards: () => CardDef[]; redo: boolean; admin: boolean; clientId: string; onClient: (v: string | null) => void }) {
  const st = useStore(); const toast = st.toast;
  const canSignIn = validClientId(clientId);
  const [draft, setDraft] = useState('');
  const saved = st.settings.driveFolderLink ?? '';
  const [link, setLink] = useState(saved); const [editing, setEditing] = useState(!saved);
  const [, bump] = useState(0); const [err, setErr] = useState('');
  const token = driveToken();
  const start = (to: string, all = false) => {
    const ref = parseFolderLink(to); setErr('');
    if (!ref) { setErr('That is not a Google Drive folder link.'); setEditing(true); return; }
    st.setSettings({ driveFolderLink: to.trim() }); setEditing(false);
    try { localStorage.setItem('drive:running', '1'); } catch { /* private mode */ }
    if (!driveToken()) { try { sessionStorage.setItem('drive:autoget', all ? 'all' : '1'); } catch { /* private mode */ } connectDrive(clientId, 'drive'); return; }
    run(async () => {
      const say = (t: string) => useStore.setState({ artJob: t, artDone: null });
      say('Listing the Drive folder…');
      const files = await listFolder(ref, { token: driveToken() }, (n) => say(`Listing the Drive folder… ${n.toLocaleString()} pictures`));
      if (!files.length) throw new Error('No pictures in that folder.');
      say(`Comparing ${files.length.toLocaleString()} pictures with the ones saved here…`);
      return remoteEntries(files.map((f) => ({ name: f.name, size: f.size, fetch: () => fetchDriveImage(f.id, { token: driveToken() }, f.resourceKey) })), cards(), redo || all, 3);
    }, all);
  };
  // back from Google's sign-in: finish what "Get pictures" started
  useEffect(() => {
    const a = takeDriveAnswer(); let auto: string | null = null; try { auto = sessionStorage.getItem('drive:autoget'); sessionStorage.removeItem('drive:autoget'); } catch { /* private mode */ }
    if (!a) return;
    if (!a.ok) { setErr(/access_denied/.test(a.error ?? '') ? 'Google did not allow the sign-in. Press Get pictures to try again.' : `Google sign-in did not finish (${a.error}).`); return; }
    bump((x) => x + 1);
    if (auto && saved && !busy) start(saved, auto === 'all');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // a load cut short (the phone reloaded the page) shows as "Continue"; the flag clears when a load finishes
  const [cutShort, setCutShort] = useState(() => { try { return localStorage.getItem('drive:running') === '1'; } catch { return false; } });
  const wasBusy = useRef(false);
  useEffect(() => { if (wasBusy.current && !busy && st.artReport) { try { localStorage.removeItem('drive:running'); } catch { /* private mode */ } setCutShort(false); } wasBusy.current = busy; }, [busy, st.artReport]);
  const paste = async () => { try { setLink((await navigator.clipboard.readText()).trim()); } catch { toast('Press and hold in the box, then Paste.'); } };
  const saveClient = async () => { const v = draft.trim(); const e = await setConfig(GOOGLE_CLIENT_KEY, v); if (e) toast(e, 'error'); else { onClient(v || null); toast(v ? 'Google sign-in is on for members.' : 'Google sign-in is off.'); } };
  const setup = admin && <details className="quiet"><summary>Google sign-in setup (owner)</summary>
    <div className="row"><label className="field grow"><span>Google OAuth client ID</span><input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={clientId || '…apps.googleusercontent.com'} autoCapitalize="off" autoCorrect="off" spellCheck={false} /></label>
      <button disabled={!!draft.trim() && !validClientId(draft)} onClick={saveClient}>{draft.trim() ? 'Save' : 'Turn off'}</button></div>
    <p className="note">Kept on the server; only members of the table receive it. Redirect URI: <code>{driveRedirectUri()}</code></p></details>;
  if (!canSignIn) return admin ? <div className="gdrive">{setup}</div> : null;
  return (
    <div className="gdrive">
      {editing ? <ol className="steps">
        <li><button disabled={!('clipboard' in navigator)} onClick={() => navigator.clipboard.writeText(OFFICIAL_ART_FOLDER).then(() => toast('Folder link copied.'))}>Copy folder link</button></li>
        <li><div className="row pasterow">
          <input className="grow" value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste the folder link" aria-label="Google Drive folder link" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          {'clipboard' in navigator && 'readText' in navigator.clipboard && <button onClick={paste}>Paste</button>}
        </div></li>
        <li><button className="primary big" disabled={busy || !link.trim()} onClick={() => start(link)}>Get pictures</button> {token ? null : 'Signs in with Google first.'}
          {!token && <p className="note">If Google says it hasn't verified this app: tap <b>Advanced</b>, then the <b>Go to</b> link.</p>}</li>
      </ol> : <div className="row">
        <button className="primary big" disabled={busy} onClick={() => start(saved)}>{cutShort && !busy ? 'Continue' : 'Get pictures'}</button>
        <span className="note">{token ? 'Only pictures not on this device yet.' : 'Signs in with Google, then gets only pictures not on this device yet.'} <button className="link" onClick={() => setEditing(true)}>Change link</button> · <button className="link" disabled={busy} onClick={() => { if (confirm('Download every picture in the folder again? Each one replaces its saved copy as it arrives.')) start(saved, true); }}>Download all again</button>{token && <> · <button className="link" onClick={() => { forgetDrive(); bump((x) => x + 1); }}>Sign out</button></>}</span>
      </div>}
      {err && <p className="note warn">{err}</p>}
      {setup}
    </div>);
}
