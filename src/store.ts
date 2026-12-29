import { create } from 'zustand';
import { type Action, type CardDef, type DeckList, type Effect, type GameState, type PlayerId, actor, decider, apply, check, createGame, normalizeApiCards } from './engine';
import { isOfficialDeck, resolveOfficial } from './data/officialDecks';
import { db } from './data/db';
import { type ArtReport, artKey, computeArtPick, defaultVariant, loadArtUrls, variantBlob } from './data/artSync';
import { BUILT_IN_KEY, DRIVE_INDEX, type DriveFolderIndex, driveCache, folderVariants } from './data/driveFolder';
import { driveToken } from './data/driveArt';
import { restoredCards } from './data/restoreCards';
import { useEffect } from 'react';
import { type Difficulty, chooseAction } from './ai/ai';
import { type Link, type Msg, deckHash, newRoomCode, openLink, stateHash } from './net/online';
import { push as logError } from './feedback/feedback';
import { LESSONS, RIVAL_NAME, asidesFor, goalMet, rivalAction, startDojo } from './tutorial/dojo';

export type Mode = 'ai' | 'hotseat' | 'online';
export interface Settings { artChoice: Record<string, string>; zoom: number; name: string; supabaseUrl: string; supabaseKey: string; reduceMotion: boolean; showLegal: boolean;
  /** animation and opponent pacing: duration multiplier (bigger = slower) */ pace: number;
  /** board cell size: fit the screen, or larger cells that scroll */ boardSize: 'fit' | 'roomy' | 'spacious';
  /** the card panel on the right of the table (closed unless set true); off gives the board that width (the same card shows on hover and right-click) */ infoPanel?: boolean;
  /** the game log in the left rail is put away entirely (a tab on the rail's edge brings it back) */ logHidden?: boolean;
  /** width in pixels the player dragged the right column to on a computer screen (unset: the standard 280px) */ railWidth?: number;
  /** seconds the pointer rests on a card before it is shown enlarged; 0 turns the enlargement off (default HOVER_ZOOM in CardFace, 0.4) */ hoverZoom?: number;
  /** pause after each opponent (AI) action until the player taps Continue */ stepOpponent: boolean;
  /** Google OAuth client ID for reading art zips from the user's own Drive (not a secret) */ driveClientId?: string;
  /** Google API key for reading a Drive folder shared with anyone who has the link (not a secret; restricted to this site) */ googleApiKey?: string;
  /** most megabytes of art fetched from a Drive folder kept on this device */ driveCapMb?: number;
  /** long side, in pixels, that art fetched from a Drive folder is shrunk to */ driveArtPx?: number;
  /** long side, in pixels, that art loaded from a zip or folder is shrunk to (unset: by device) */ zipArtPx?: number;
  /** a zip or folder load keeps only the cards in this player's decks */ zipDecksOnly?: boolean;
  /** the Google Drive folder link last used with Google sign-in */ driveFolderLink?: string;
  /** loudness of the realm's sound effects, 0 (off) to 1 */ sound?: number;
  /** the quiet wind of the void under the game (on unless set false) */ ambient?: boolean;
  /** the effects that keep moving on the land (waterfalls, lava, surface shimmer): calm (default, slow and faint), lively, or still */ landMotion?: 'calm' | 'lively' | 'still';
  /** redraws a second for the looping background effects (nebula, stars, shimmer, glows); 0 = as often as the screen refreshes; default 30 */ effectFps?: number;
  /** how the realm is seen: from straight above, or leaning back in perspective so the near side is larger */ view?: 'overhead' | 'perspective' }
export interface Toast { id: number; text: string; keyword?: string; tone: 'info' | 'error' }
/** The story tutorial's place: the lesson open now, whether its scene is showing, and the one-time asides. */
export interface Tutorial { lesson: number; scene: boolean; asides: string[]; seen: string[] }
export interface Game { state: GameState; mode: Mode; difficulty: Difficulty; local: PlayerId; names: [string, string]; n: number; tutorial?: Tutorial;
  /** each player's deck, for the pictures it shows (deck builder art picks, a precon's own printings) */ decks?: [DeckList, DeckList] }
/** A game as saved after every move: the state with only the cards it uses. */
export interface SavedGame { v: 1; savedAt: string; game: Omit<Game, 'state'> & { state: Omit<GameState, 'cards'> & { cards: Record<string, CardDef> } } }
export interface Online { role: 'host' | 'guest'; code: string; status: 'waiting' | 'connected' | 'closed'; note: string }

interface Store {
  ready: boolean;
  view: 'play' | 'decks' | 'library' | 'tracker' | 'settings';
  apiRaw: unknown;
  syncedAt: string | null;
  overlays: Record<string, Effect[]>;
  custom: CardDef[];
  pool: Record<string, CardDef>;
  decks: DeckList[];
  art: Record<string, string>;
  /** cardId -> names of the images cached for it on this device (printings / alternate art) */
  artVariants: Record<string, string[]>;
  chooseArt: (cardId: string, variant: string) => Promise<void>;
  /** decks whose art picks the cards on screen follow (the deck being built, else the game's decks with this player's first); null: none */
  artScope: DeckList[] | null | undefined;
  setArtScope: (decks: DeckList[] | null | undefined) => void;
  /** cardId -> picture the scope's decks show for it, where that differs from the card's default */
  artPick: Record<string, string>;
  /** artKey -> object URL of a picture picked by a deck (the default pictures are in art) */
  variantArt: Record<string, string>;
  wantVariant: (cardId: string, variant: string) => void;
  /** the connected Drive folder of loose images (src/data/driveFolder.ts), if any */
  driveFolder: DriveFolderIndex | null;
  setDriveFolder: (ix: DriveFolderIndex | null) => Promise<void>;
  /** a card is on screen: fetch its art from the Drive folder if this device does not have it */
  wantArt: (cardId: string) => void;
  /** one image of a card, from this device or else from the Drive folder */
  artBlob: (cardId: string, variant: string) => Promise<Blob | undefined>;
  /** Drive images kept on this device, and their size */
  driveStats: { count: number; bytes: number };
  clearDriveCache: () => Promise<void>;
  /** a running art load: visible from every screen, survives leaving Settings */
  artJob: string | null; /** share of the art load done, when known */ artDone: number | null; artReport: ArtReport | null; artSyncedAt: string | null;
  runArtJob: (work: (progress: (text: string, done?: number) => void) => Promise<ArtReport>) => Promise<void>;
  settings: Settings;
  /** step-through: the AI has moved and waits for Continue */
  aiWaiting: boolean;
  /** against the AI: the last move can be taken back while nothing new has been revealed */
  canUndo: boolean; undo: () => void;
  aiNext: () => void;
  game: Game | null;
  online: Online | null;
  aiThinking: boolean;
  /** against the AI: its last move is still playing out on screen, so your controls wait for it */
  aiSettling: boolean;
  toasts: Toast[];
  init: () => Promise<void>;
  setView: (v: Store['view']) => void;
  toast: (text: string, tone?: Toast['tone'], keyword?: string) => void;
  saveApi: (raw: unknown) => Promise<boolean>;
  setOverlay: (id: string, effects: Effect[]) => void;
  saveCustom: (c: CardDef) => void;
  deleteCustom: (id: string) => void;
  saveDeck: (d: DeckList, replace?: string) => void;
  deleteDeck: (name: string) => void;
  setSettings: (p: Partial<Settings>) => void;
  reloadArt: () => Promise<void>;
  newGame: (mode: Mode, decks: [DeckList, DeckList], difficulty: Difficulty) => void;
  /** the story tutorial: a new duel in the Sparring Circle */
  startTutorial: () => void;
  /** the scene has been read: close it (a lesson with nothing to do moves straight on to the next) */
  tutorialRead: () => void;
  /** the first aside has been read */
  asideRead: () => void;
  host: (deck: DeckList) => void;
  join: (code: string, deck: DeckList) => void;
  leave: () => void;
  act: (a: Action) => boolean;
  /** put a saved game back on the table (refresh, or a newer copy from the account) */
  restoreGame: (saved: SavedGame) => void;
  /** when the current game was last saved on this device */
  savedAt: string | null;
}

let link: Link | null = null;
let toastId = 1;
export const buildPool = (apiRaw: unknown, overlays: Record<string, Effect[]>, custom: CardDef[]) => {
  const pool: Record<string, CardDef> = {};
  if (apiRaw) for (const c of normalizeApiCards(apiRaw, overlays).cards) pool[c.id] = c;
  for (const c of custom) pool[c.id] = { ...c, effects: overlays[c.id] ?? c.effects };
  return pool;
};
export const DRIVE_CAP_MB = 150, DRIVE_ART_PX = 760;
export const driveAuth = () => ({ token: driveToken(), key: (useStore.getState().settings.googleApiKey || BUILT_IN_KEY || '').trim() || undefined });
const failedArt = new Set<string>(); let artErrorShown = '';
const drive = driveCache({
  index: () => useStore.getState().driveFolder, auth: driveAuth,
  longSide: () => useStore.getState().settings.driveArtPx ?? DRIVE_ART_PX, capBytes: () => (useStore.getState().settings.driveCapMb ?? DRIVE_CAP_MB) * 1e6,
  onError: (e) => { if (e.message !== artErrorShown) { artErrorShown = e.message; useStore.getState().toast(`Card art from Google Drive: ${e.message}`, 'error'); } },
});
const driveStatsNow = () => ({ count: drive.count(), bytes: drive.bytes() });
/** The art of a card, fetched from the connected Drive folder the first time it is shown. */
export function useArt(cardId: string | undefined): string | undefined {
  const pick = useStore((s) => (cardId ? s.artPick[cardId] : undefined));
  const picked = useStore((s) => (cardId && pick ? s.variantArt[artKey(cardId, pick)] : undefined));
  const url = useStore((s) => (cardId ? s.art[cardId] : undefined));
  const has = useStore((s) => !!s.driveFolder);
  useEffect(() => { if (cardId && pick) useStore.getState().wantVariant(cardId, pick); }, [cardId, pick]);
  useEffect(() => { if (cardId && has && !pick) useStore.getState().wantArt(cardId); }, [cardId, has, !url, pick]);
  return picked ?? url; // the default picture stands in while a deck's own pick loads
}
/** While a screen is open, cards on it show the art of these decks (the deck builder: the deck being built; the Library: none). */
export function useArtScope(decks: DeckList[] | null) {
  const setScope = useStore((s) => s.setArtScope);
  useEffect(() => { setScope(decks); }, [decks, setScope]);
  useEffect(() => () => setScope(undefined), [setScope]);
}
const variantLoading = new Set<string>();
function scopeDecks(s: { artScope: DeckList[] | null | undefined; game: Game | null }): DeckList[] {
  if (s.artScope !== undefined) return s.artScope ?? [];
  const d = s.game?.decks; if (!d) return [];
  return s.game!.local === 1 ? [d[1], d[0]] : [d[0], d[1]];
}
function refreshPick() {
  const s = useStore.getState();
  useStore.setState({ artPick: computeArtPick(scopeDecks(s), s.pool, s.artVariants, s.settings.artChoice ?? {}) });
}

const DEFAULTS: Settings = { artChoice: {}, zoom: 1, name: 'Player', supabaseUrl: '', supabaseKey: '', reduceMotion: false, showLegal: true, pace: 1, boardSize: 'fit', stepOpponent: false };
export const PACES = [{ v: 2.5, label: 'Very slow' }, { v: 1.6, label: 'Slow' }, { v: 1, label: 'Normal' }, { v: 0.6, label: 'Fast' }] as const;

export const useStore = create<Store>((set, get) => ({
  ready: false, view: 'play', apiRaw: null, syncedAt: null, overlays: {}, custom: [], pool: buildPool(null, {}, []), decks: [], art: {}, artVariants: {}, artScope: undefined, artPick: {}, variantArt: {}, driveFolder: null, driveStats: { count: 0, bytes: 0 }, artJob: null, artDone: null, artReport: null, artSyncedAt: null,
  settings: DEFAULTS, game: null, online: null, savedAt: null, aiThinking: false, aiSettling: false, aiWaiting: false, canUndo: false, toasts: [],
  aiNext: () => { const r = aiGate; aiGate = null; useStore.setState({ aiWaiting: false }); r?.(); },

  init: async () => {
    const [apiRaw, syncedAt, overlays, custom, decks, settings] = await Promise.all([
      db.get<unknown>('cards:raw'), db.get<string>('cards:syncedAt'), db.get<Record<string, Effect[]>>('overlays'), db.get<CardDef[]>('custom'), db.get<DeckList[]>('decks'), db.get<Settings>('settings'),
    ]);
    set({
      apiRaw: apiRaw ?? null, syncedAt: syncedAt ?? null, overlays: overlays ?? {}, custom: custom ?? [], decks: decks ?? [],
      settings: withLogMigrated({ ...DEFAULTS, ...(settings ?? {}) }), pool: buildPool(apiRaw, overlays ?? {}, custom ?? []),
    });
    const saved = await db.get<SavedGame>(SAVE_KEY);
    if (saved?.v === 1) { try { get().restoreGame(saved); get().toast(`Game restored where you left off (turn ${saved.game.state.turn}).`); } catch (e) { logError(`restore: ${(e as Error).message}`); } }
    // art is never loaded live from Drive during play (Jacob, 2026-12-26): pictures are downloaded once into this device's store.
    // A folder connection saved by an older version is dropped, so the on-demand path below never runs.
    if (await db.get<DriveFolderIndex>(DRIVE_INDEX)) await db.del(DRIVE_INDEX);
    set({ ready: true, driveFolder: null });
    get().reloadArt();
    db.get<string>('art:syncedAt').then((v) => set({ artSyncedAt: v ?? null }));
  },
  setView: (view) => set({ view }),
  toast: (text, tone = 'info', keyword) => {
    const id = toastId++;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone, keyword }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), (tone === 'error' ? 12000 : 3500) * Math.max(1, get().settings.pace ?? 1));
  },
  saveApi: async (raw) => {
    const syncedAt = new Date().toISOString();
    await db.set('cards:raw', raw); await db.set('cards:syncedAt', syncedAt);
    set((s) => ({ apiRaw: raw, syncedAt, pool: buildPool(raw, s.overlays, s.custom) }));
    // db.set never throws, so read back to learn whether the browser really kept it
    const kept = (await db.get<string>('cards:syncedAt')) === syncedAt && Array.isArray(await db.get('cards:raw'));
    get().reloadArt();
    return kept;
  },
  setOverlay: (id, effects) => set((s) => {
    const overlays = { ...s.overlays, [id]: effects }; // an empty list is kept: it switches off effects read from the card's text
    db.set('overlays', overlays);
    return { overlays, pool: buildPool(s.apiRaw, overlays, s.custom) };
  }),
  saveCustom: (c) => set((s) => { const custom = [...s.custom.filter((x) => x.id !== c.id), c]; db.set('custom', custom); return { custom, pool: buildPool(s.apiRaw, s.overlays, custom) }; }),
  deleteCustom: (id) => set((s) => { const custom = s.custom.filter((x) => x.id !== id); db.set('custom', custom); return { custom, pool: buildPool(s.apiRaw, s.overlays, custom) }; }),
  saveDeck: (d, replace) => set((s) => { const decks = [...s.decks.filter((x) => x.name !== d.name && x.name !== replace), d]; db.set('decks', decks); return { decks }; }),
  deleteDeck: (name) => set((s) => { const decks = s.decks.filter((x) => x.name !== name); db.set('decks', decks); return { decks }; }),
  setSettings: (p) => { set((s) => { const settings = { ...s.settings, ...p }; db.set('settings', settings); return { settings }; }); if (p.stepOpponent === false) get().aiNext(); },
  reloadArt: async () => {
    const old = get().art; const { urls, variants } = await loadArtUrls(get().pool, get().settings.artChoice ?? {});
    for (const [id, vs] of Object.entries(folderVariants(get().driveFolder))) variants[id] = [...new Set([...(variants[id] ?? []), ...vs])];
    const oldV = get().variantArt;
    set({ art: urls, artVariants: variants, variantArt: {}, driveStats: driveStatsNow() }); Object.values(old).forEach((u) => URL.revokeObjectURL(u)); Object.values(oldV).forEach((u) => URL.revokeObjectURL(u));
    refreshPick();
  },
  setDriveFolder: async (ix) => { await db.set(DRIVE_INDEX, ix); failedArt.clear(); artErrorShown = ''; set({ driveFolder: ix }); await get().reloadArt(); },
  wantArt: (id) => {
    const s = get(); const ix = s.driveFolder; if (!ix) return;
    const vs = s.artVariants[id]; if (!vs?.length) return;
    const v = defaultVariant(s.pool[id], vs, s.settings.artChoice?.[id])!;
    const key = artKey(id, v);
    if (s.art[id]) { drive.touch(key); return; }
    if (!ix.index[key] || failedArt.has(key)) return;
    drive.get(key).then((b) => {
      if (get().art[id]) return;
      set({ art: { ...get().art, [id]: URL.createObjectURL(b) }, driveStats: driveStatsNow() });
    }).catch(() => { failedArt.add(key); });
  },
  artBlob: async (id, v) => {
    const b = await variantBlob(id, v); if (b) return b;
    const key = artKey(id, v); if (!get().driveFolder?.index[key]) return undefined;
    try { const got = await drive.get(key); set({ driveStats: driveStatsNow() }); return got; } catch { return undefined; }
  },
  clearDriveCache: async () => { await drive.clear(); failedArt.clear(); await get().reloadArt(); },
  runArtJob: async (work) => {
    if (get().artJob) return;
    set({ artJob: 'Reading files…', artDone: null, artReport: null });
    let last = Date.now();
    // keep the screen on while pictures load, where the browser allows it (a locked phone pauses the page)
    type Lock = { release: () => Promise<void> };
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Lock> } }).wakeLock;
    let lock: Lock | null = null;
    const grab = () => { if (wl && document.visibilityState === 'visible') wl.request('screen').then((l) => { lock = l; }, () => undefined); };
    grab(); document.addEventListener('visibilitychange', grab);
    try {
      const report = await work((text, done) => {
        set({ artJob: text, artDone: done ?? null });
        if (Date.now() - last > 20000) { last = Date.now(); get().reloadArt(); } // let art appear while the load is still running
      });
      const artSyncedAt = new Date().toISOString(); await db.set('art:syncedAt', artSyncedAt);
      await get().reloadArt();
      set({ artReport: report, artSyncedAt });
      get().toast(`Art loaded: ${report.matched.toLocaleString()} cards matched.`);
    } catch (e) {
      await get().reloadArt();
      if ((e as Error).name !== 'AbortError') get().toast(`Art load stopped: ${(e as Error).message}`, 'error');
    } finally { document.removeEventListener('visibilitychange', grab); (lock as Lock | null)?.release().catch(() => undefined); set({ artJob: null, artDone: null }); }
  },
  setArtScope: (artScope) => { set({ artScope }); refreshPick(); },
  wantVariant: (cardId, variant) => {
    const key = artKey(cardId, variant); if (get().variantArt[key] || variantLoading.has(key)) return;
    variantLoading.add(key);
    get().artBlob(cardId, variant).then((b) => { if (b && !get().variantArt[key]) set({ variantArt: { ...get().variantArt, [key]: URL.createObjectURL(b) } }); }).finally(() => variantLoading.delete(key));
  },
  chooseArt: async (cardId, variant) => {
    const b = await get().artBlob(cardId, variant); if (!b) return;
    const old = get().art[cardId];
    get().setSettings({ artChoice: { ...(get().settings.artChoice ?? {}), [cardId]: variant } });
    set({ art: { ...get().art, [cardId]: URL.createObjectURL(b) } });
    if (old) URL.revokeObjectURL(old);
    refreshPick();
  },

  newGame: (mode, decks, difficulty) => {
    get().aiNext();
    const state = createGame(get().pool, decks, (Math.random() * 2 ** 31) | 0);
    set({ game: { state, mode, difficulty, local: 0, names: mode === 'ai' ? [get().settings.name, `AI (${difficulty})`] : ['Player 1', 'Player 2'], n: 0, decks }, view: 'play' });
    refreshPick();
    driveAi();
  },
  startTutorial: () => {
    get().aiNext();
    const state = startDojo(get().pool, (Math.random() * 2 ** 31) | 0);
    set({ game: { state, mode: 'ai', difficulty: 'easy', local: 0, names: [get().settings.name && get().settings.name !== 'Player' ? get().settings.name : 'Apprentice', RIVAL_NAME], n: 0, tutorial: { lesson: 0, scene: true, asides: [], seen: [] } }, view: 'play', canUndo: false });
    refreshPick();
  },
  tutorialRead: () => {
    const g = get().game; const t = g?.tutorial; if (!g || !t) return;
    const L = LESSONS[t.lesson];
    let next: Tutorial = { ...t, scene: false };
    // a lesson whose goal is already met (or that has none) hands over to the next one
    if (L && (L.goal.k === 'none' || goalMet(L.goal, null, g.state, null, g.local))) next = { ...next, lesson: t.lesson + 1, scene: t.lesson + 1 < LESSONS.length };
    set({ game: { ...g, tutorial: next } });
    driveAi();
  },
  asideRead: () => { const g = get().game; const t = g?.tutorial; if (!g || !t) return; set({ game: { ...g, tutorial: { ...t, asides: t.asides.slice(1) } } }); driveAi(); },
  host: (deck) => {
    get().leave();
    const code = newRoomCode();
    set({ online: { role: 'host', code, status: 'waiting', note: 'Waiting for the other player to join…' } });
    link = openLink('host', code, {
      open: () => set((s) => ({ online: s.online && { ...s.online, status: 'connected', note: 'Connected. Setting up…' } })),
      closed: (why) => closeOnline(why),
      msg: (m) => {
        if (m.t === 'hello') {
          const pool = get().pool; const decks: [DeckList, DeckList] = [deck, m.deck];
          const hash = deckHash(pool, decks);
          if (hash !== m.hash) { link?.send({ t: 'error', text: 'Card pools differ between the two players. Both players: run Card Sync (and share any custom cards), then try again.' }); closeOnline('Card pools differ between the two players. Both of you need the same Card Sync before playing online.'); return; }
          const seed = (Math.random() * 2 ** 31) | 0; const first: PlayerId = Math.random() < 0.5 ? 0 : 1;
          const names: [string, string] = [get().settings.name, m.name];
          link?.send({ t: 'start', seed, first, decks, hash, names });
          set({ game: { state: createGame(pool, decks, seed, first), mode: 'online', difficulty: 'easy', local: 0, names, n: 0, decks }, view: 'play' });
          refreshPick();
        } else onWire(m);
      },
    });
  },
  join: (code, deck) => {
    get().leave();
    code = code.trim().toUpperCase();
    set({ online: { role: 'guest', code, status: 'waiting', note: 'Connecting…' } });
    link = openLink('guest', code, {
      open: () => {
        set((s) => ({ online: s.online && { ...s.online, status: 'connected', note: 'Connected. Waiting for the host…' } }));
        // The host's deck is unknown here, so the guest sends the hash for its own deck and the host re-hashes both.
        link?.send({ t: 'hello', name: get().settings.name, deck, hash: '' });
      },
      closed: (why) => closeOnline(why),
      msg: (m) => {
        if (m.t === 'start') {
          const pool = get().pool;
          if (deckHash(pool, m.decks) !== m.hash) { closeOnline('Card pools differ between the two players. Both of you need the same Card Sync before playing online.'); return; }
          set({ game: { state: createGame(pool, m.decks, m.seed, m.first), mode: 'online', difficulty: 'easy', local: 1, names: m.names, n: 0, decks: m.decks }, view: 'play' });
          refreshPick();
        } else onWire(m);
      },
    });
  },
  leave: () => { link?.close(); link = null; set({ online: null }); get().aiNext(); },

  act: (a) => {
    const g = get().game; if (!g) return false;
    if (g.mode !== 'hotseat' && decider(g.state) !== g.local && a.t !== 'manual') { get().toast("It is the other player's decision.", 'error'); return false; }
    const c = check(g.state, a);
    if (!c.ok) { get().toast(c.reason, 'error', c.keyword); return false; }
    commit(a);
    if (g.mode === 'ai' && !g.tutorial) {
      if (revealsInfo(g.state, get().game!.state, a, g.local)) undoStack = []; else undoStack.push(g.state);
      set({ canUndo: undoStack.length > 0 });
    }
    if (g.mode === 'online') { const ng = get().game!; link?.send({ t: 'act', n: ng.n, a, hash: stateHash(ng.state) }); }
    driveAi();
    return true;
  },
  restoreGame: (saved) => {
    const pool = get().pool; const st = saved.game.state;
    const cards = restoredCards(pool, st.cards); // the whole pool, so Rubble and tokens are found by name (and show their art)
    // the Ordinary draft sites a face-down trap counts as (Codex "Trap"): bring them from the pool, and put the real card
    // (with its art) in place of a stand-in made while one was missing
    const inst = { ...st.inst };
    for (const name of ['Spire', 'Stream', 'Valley', 'Wasteland']) {
      const real = Object.values(pool).find((c) => c.type === 'Site' && c.name === name); if (!real) continue;
      cards[real.id] = real;
      for (const k of Object.keys(inst)) if (inst[k] === `draft:${name}`) inst[k] = real.id;
    }
    const state = { ...st, cards, inst } as GameState;
    get().aiNext(); undoStack = [];
    restoring = true;
    set({ game: { ...saved.game, state }, savedAt: saved.savedAt, view: 'play', canUndo: false });
    restoring = false;
    refreshPick();
    driveAi();
  },
  undo: () => {
    const g = get().game; const prev = undoStack.pop();
    if (!g || g.mode !== 'ai' || !prev || aiBusy) { set({ canUndo: false }); return; }
    set({ game: { ...g, state: prev, n: g.n - 1 }, canUndo: undoStack.length > 0 });
  },
}));

// ---- saving the game after every move ----
// Games against the AI and hot-seat games are saved to this browser after each move (and to the account
// when signed in, see cloud.ts). Online games are not: the other table cannot be reconnected to.
export const SAVE_KEY = 'game:current';
let restoring = false; let saveTimer: ReturnType<typeof setTimeout> | undefined;
export function serializeGame(g: Game): SavedGame {
  const used = new Set(Object.values(g.state.inst));
  const cards: Record<string, CardDef> = {};
  for (const id of used) if (g.state.cards[id]) cards[id] = g.state.cards[id];
  return { v: 1, savedAt: new Date().toISOString(), game: { ...g, state: { ...g.state, cards, log: g.state.log.slice(-200) } } };
}
/** The game as it should be saved right now, or null when nothing should be kept. */
export function currentSave(): SavedGame | null {
  const g = useStore.getState().game;
  return g && g.mode !== 'online' && g.state.phase !== 'over' ? serializeGame(g) : null;
}
useStore.subscribe((s, p) => {
  if (s.game === p.game || restoring) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const save = currentSave();
    if (save) { db.set(SAVE_KEY, save); useStore.setState({ savedAt: save.savedAt }); }
    else if (!useStore.getState().game || useStore.getState().game!.mode !== 'online') { db.del(SAVE_KEY); useStore.setState({ savedAt: null }); }
  }, 150);
});

// ---- undo (one-player games only) ----
// A move can be taken back only while it has revealed nothing: no card drawn, no shuffle or other
// randomness, no decision by the opponent, and the turn has not been passed. Anything that does
// reveal something empties the stack, so undo can never reach back past it.
let undoStack: GameState[] = [];
function revealsInfo(prev: GameState, next: GameState, a: Action, me: PlayerId): boolean {
  if (a.t === 'draw' || a.t === 'drawSite' || a.t === 'mulligan' || a.t === 'endTurn' || a.t === 'respond') return true;
  if (a.t === 'manual' && a.op === 'draw') return true;
  if (next.phase === 'over' || next.rng !== prev.rng || next.pending) return true; // a pending prompt means the opponent is about to decide
  const before = new Set(prev.players[me].hand);
  if (next.players[me].hand.some((i) => !before.has(i))) return true;              // an effect drew a card
  const o = me === 0 ? 1 : 0; const p0 = prev.players[o], p1 = next.players[o];
  return p0.hand.length !== p1.hand.length || p0.spellbook.length !== p1.spellbook.length || p0.atlas.length !== p1.atlas.length;
}
function commit(a: Action) {
  const g = useStore.getState().game!;
  try { const state = apply(g.state, a); useStore.setState({ game: { ...g, state, n: g.n + 1, ...(g.tutorial ? { tutorial: tutorialAfter(g.tutorial, g.state, state, a, g.local) } : {}) } }); }
  catch (e) { logError(`engine: ${(e as Error).message} on ${JSON.stringify(a)}`); throw e; }
}
function closeOnline(why: string) {
  link?.close(); link = null;
  useStore.setState((s) => ({ online: s.online && { ...s.online, status: 'closed', note: why } }));
  useStore.getState().toast(why, 'error');
}
function onWire(m: Msg) {
  const st = useStore.getState(); const g = st.game;
  if (m.t === 'error') { closeOnline(m.text); return; }
  if (m.t !== 'act' || !g) return;
  if (m.n !== g.n + 1 || !check(g.state, m.a).ok) { closeOnline('The two tables fell out of step (a move arrived that is not legal here). The game cannot continue.'); return; }
  commit(m.a);
  if (stateHash(useStore.getState().game!.state) !== m.hash) closeOnline('The two tables disagree about the game state. Both players need the same Card Sync.');
}

/** Lesson progress after a move: the goal of the open lesson, and any first-time asides the move calls for. */
function tutorialAfter(t: Tutorial, prev: GameState, next: GameState, a: Action, me: PlayerId): Tutorial {
  const fresh = asidesFor(prev, next, me, [...t.seen, ...t.asides]);
  let out: Tutorial = fresh.length ? { ...t, asides: [...t.asides, ...fresh], seen: [...t.seen, ...fresh] } : t;
  const L = LESSONS[t.lesson];
  if (L && !t.scene && goalMet(L.goal, prev, next, a, me)) out = { ...out, lesson: t.lesson + 1, scene: t.lesson + 1 < LESSONS.length };
  return out;
}
/** While a scene or an aside is on screen the rival waits for it to be read. */
const storyShowing = (g: Game) => !!g.tutorial && ((g.tutorial.scene && decider(g.state) === g.local) || g.tutorial.asides.length > 0);

let aiBusy = false;
let aiGate: (() => void) | null = null;
const pace = () => useStore.getState().settings.pace ?? 1;
/** How long one move is given on screen (unit glide, trail, callout) before the next step can start, at pace 1. */
export const STEP_MS = 1100;
/** Never hold the table longer than this for animations that keep going, at pace 1. */
const SETTLE_CAP_MS = 4000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
/** True while a finite animation (CSS or Web Animations, which Motion's springs use) is still running on the page. */
function animating(): boolean {
  if (typeof document === 'undefined' || !document.getAnimations) return false;
  return document.getAnimations().some((an) => {
    if (an.playState !== 'running') return false;
    const end = an.effect?.getComputedTiming().endTime;
    return typeof end === 'number' && Number.isFinite(end);
  });
}
/**
 * Wait until the move committed at `since` has played out on screen: at least STEP_MS × pace,
 * then until no finite animation is still running (looping ones, like a pulsing button, don't count).
 */
async function settled(since: number) {
  const p = pace();
  await sleep(STEP_MS * p - (performance.now() - since));
  const stop = since + SETTLE_CAP_MS * p;
  while (animating() && performance.now() < stop) await sleep(50);
}
async function driveAi() {
  if (aiBusy) return;
  aiBusy = true;
  let last = performance.now(); // the move just made (yours, or the AI's last one) lands from here
  let moved = false; let failed = false;
  try {
    for (;;) {
      const g = useStore.getState().game;
      if (!g || g.mode !== 'ai' || g.state.phase === 'over' || decider(g.state) === g.local || storyShowing(g)) break;
      useStore.setState({ aiThinking: true });
      const lesson = g.tutorial ? LESSONS[Math.min(g.tutorial.lesson, LESSONS.length - 1)] : null;
      const a = (lesson && rivalAction(g.state, lesson.rival)) || await chooseAction(g.state, g.difficulty);
      // pacing: the previous move finishes on screen before the next one starts
      await settled(last);
      const now = useStore.getState().game;
      if (!now || now.state !== g.state) continue; // game was replaced or changed while thinking
      commit(a);
      last = performance.now(); moved = true;
      undoStack = []; useStore.setState({ canUndo: false }); // the opponent acted: nothing before this can be taken back
      // step-through: hold after each AI move while the AI still has the next decision
      const after = useStore.getState().game;
      if (useStore.getState().settings.stepOpponent && after && after.state.phase !== 'over' && decider(after.state) !== after.local) {
        useStore.setState({ aiThinking: false, aiWaiting: true });
        await new Promise<void>((r) => { aiGate = r; });
        last = performance.now();
      }
    }
    // the decision is yours now: let the AI's last move finish on screen before your controls appear
    const g = useStore.getState().game;
    if (moved && g && g.mode === 'ai' && g.state.phase !== 'over') {
      useStore.setState({ aiThinking: false, aiSettling: true });
      await settled(last);
    }
  } catch (e) { failed = true; logError(`ai: ${(e as Error).message}`); useStore.getState().toast('The AI hit an error and stopped. Details are attached if you report a problem in Settings.', 'error'); }
  finally { aiBusy = false; aiGate = null; useStore.setState({ aiThinking: false, aiSettling: false, aiWaiting: false }); }
  // a game started or restored while the last move was settling may be waiting on the AI
  const g = useStore.getState().game;
  if (!failed && g && g.mode === 'ai' && g.state.phase !== 'over' && decider(g.state) !== g.local) driveAi();
}

/** Official precons that resolve completely against the pool, then the user's own decks. */
export const allDecks = (decks: DeckList[], pool: Record<string, CardDef>) => [...resolveOfficial(pool).filter((r) => !r.missing.length).map((r) => r.deck), ...decks];
export const isBuiltIn = isOfficialDeck;

// development only: lets the screenshot script start a game with the test fixtures
if (import.meta.env.DEV) (window as unknown as { __store: typeof useStore }).__store = useStore;

// a new or closed game starts with nothing to take back
useStore.subscribe((s, p) => { if (s.game !== p.game && (!s.game || !p.game || s.game.n === 0)) { undoStack = []; if (s.canUndo) useStore.setState({ canUndo: false }); } });

/** The rail log used to have its own fold (remembered as railLogOpen) under the LOG tab. That fold is gone: a log that was folded
 *  becomes a hidden log, so the rail keeps the slim look it had, and the LOG tab alone brings the log back. */
function withLogMigrated(st: Settings): Settings {
  if (st.logHidden !== undefined) return st;
  try { return { ...st, logHidden: localStorage.getItem('railLogOpen') !== '1' }; } catch { return st; }
}
