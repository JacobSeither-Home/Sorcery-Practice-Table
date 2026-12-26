// Sign-in, access list and cross-device saved data, on the app's own Supabase project.
// The publishable key below is meant to ship in the page: every table is protected by row-level
// rules that require a signed-in account on the access list (see supabase/migrations).
import { createClient } from '@supabase/supabase-js';
import { create } from 'zustand';
import type { CardDef, CoverageReport, DeckList, Effect } from '../engine';
import { db } from '../data/db';
import type { Remote } from '../feedback/feedback';
import { SAVE_KEY, type SavedGame, type Settings, buildPool, currentSave, useStore } from '../store';

export const SUPABASE_URL = 'https://yhiqsucfqjassftcaytu.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_NWY7fmSHafnRX88xEQyl9g_OdBGF5OL';
export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

/** `npm run dev` with ?local in the address skips sign-in and keeps everything on the device (development only). */
export const LOCAL_ONLY = import.meta.env.DEV && new URLSearchParams(location.search).has('local');

interface Auth {
  status: 'loading' | 'out' | 'in';
  email: string | null; userId: string | null; invite: string | null;
  member: boolean; admin: boolean; unclaimed: boolean;
  note: string; sync: 'idle' | 'saving' | 'saved' | 'error';
  init: () => void;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  claim: () => Promise<void>;
  loadAccess: () => Promise<void>;
}
interface Blob { settings?: Partial<Settings>; decks?: DeckList[]; custom?: CardDef[]; overlays?: Record<string, Effect[]>; game?: SavedGame | null }

let applying = false; let timer: ReturnType<typeof setTimeout> | undefined; let started = false;

export const useAuth = create<Auth>((set, get) => ({
  status: 'loading', email: null, userId: null, invite: null, member: false, admin: false, unclaimed: false, note: '', sync: 'idle',
  init: () => {
    if (started) return; started = true;
    if (LOCAL_ONLY) { set({ status: 'in', member: true, email: null }); return; }
    supabase.auth.onAuthStateChange((_e, session) => {
      const was = get().userId; const now = session?.user.id ?? null;
      set({ status: session ? 'in' : 'out', email: session?.user.email ?? null, userId: now, invite: (session?.user.user_metadata?.invite as string | undefined) ?? null, ...(session ? {} : { member: false, admin: false }) });
      if (now && now !== was) setTimeout(() => get().loadAccess()); // not inside the auth callback
    });
    useStore.subscribe((s, p) => {
      if (applying || !get().member || !get().userId) return;
      if (s.decks === p.decks && s.custom === p.custom && s.overlays === p.overlays && s.settings === p.settings && s.game === p.game) return;
      clearTimeout(timer); set({ sync: 'saving' }); timer = setTimeout(push, 1200);
    });
  },
  signIn: async (email, password) => {
    set({ note: '' });
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) set({ note: /confirm/i.test(error.message) ? 'That email address has not been confirmed yet. Open the confirmation email, then sign in.' : /invalid/i.test(error.message) ? 'That email and password do not match an account.' : error.message });
  },
  signUp: async (email, password) => {
    set({ note: '' });
        // the invite rides along on the account, so it still works if the confirmation email opens in another browser or device
    const invite = inviteCode();
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: location.origin + location.pathname, ...(invite ? { data: { invite } } : {}) } });
    if (error) set({ note: error.message });
    else if (!data.session) set({ note: 'Account created. A confirmation email is on its way; open its link, then sign in here.' });
  },
  signOut: async () => { await supabase.auth.signOut(); },
  claim: async () => { const { error } = await supabase.rpc('claim_admin'); if (error) set({ note: error.message }); await get().loadAccess(); },
  loadAccess: async () => {
    const { data, error } = await supabase.rpc('my_access');
    // Offline (installed app away from a network): use the answer the last check gave this account on this device.
    const key = `access:${get().userId ?? ''}`;
    if (error) {
      const kept = !navigator.onLine || /fetch|network/i.test(error.message) ? (() => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') as { member: boolean; admin: boolean } | null; } catch { return null; } })() : null;
      if (kept?.member) { set({ member: true, admin: kept.admin, unclaimed: false, note: '' }); return; }
      set({ note: `The access check failed: ${error.message}` }); return;
    }
    try { localStorage.setItem(key, JSON.stringify({ member: !!data?.member, admin: !!data?.admin })); } catch { /* private mode */ }
    const code = inviteCode() ?? get().invite;
    if (!data?.member && code) {
      const r = await supabase.rpc('redeem_invite', { code });
      if (!r.error) { try { localStorage.removeItem('invite:code'); } catch { /* private mode */ } }
      if (r.data === true) return get().loadAccess();
      if (!r.error) set({ invite: null, note: 'That invite link has already been used, has expired or was cancelled. Ask for a new one.' });
    }
    set({ member: !!data?.member, admin: !!data?.admin, unclaimed: !!data?.unclaimed });
    if (data?.member) await pull();
  },
}));

function snapshot(): Blob { const s = useStore.getState(); return { settings: s.settings, decks: s.decks, custom: s.custom, overlays: s.overlays, game: s.game?.mode === 'online' ? undefined : currentSave() }; }
async function push() {
  const { userId } = useAuth.getState(); if (!userId) return;
  const { error } = await supabase.from('user_data').upsert({ user_id: userId, data: snapshot() });
  useAuth.setState({ sync: error ? 'error' : 'saved' });
}
/** On sign-in the saved copy wins. If this account has nothing saved yet, what is on this device is uploaded. */
async function pull() {
  const { data, error } = await supabase.from('user_data').select('data').maybeSingle();
  if (error) { useAuth.setState({ sync: 'error' }); return; }
  const b = data?.data as Blob | undefined;
  if (!b || !Object.keys(b).length) { await push(); return; }
  applying = true;
  try {
    const s = useStore.getState();
    const settings = { ...s.settings, ...(b.settings ?? {}) }, decks = b.decks ?? s.decks, custom = b.custom ?? s.custom, overlays = b.overlays ?? s.overlays;
    await Promise.all([db.set('settings', settings), db.set('decks', decks), db.set('custom', custom), db.set('overlays', overlays)]);
    useStore.setState({ settings, decks, custom, overlays, pool: buildPool(s.apiRaw, overlays, custom) });
    // the game in progress: whichever copy was saved last wins (this device or another one)
    const local = await db.get<SavedGame>(SAVE_KEY);
    if (b.game?.v === 1 && (!local || b.game.savedAt > local.savedAt) && useStore.getState().game?.mode !== 'online') { await db.set(SAVE_KEY, b.game); useStore.getState().restoreGame(b.game); }
    useAuth.setState({ sync: 'saved' });
    useStore.getState().reloadArt(); // art choices come from the account, images from this device
  } finally { applying = false; }
}

/** Card Sync writes the card text and its automation status to public.card_catalog, so a Claude Code
 *  session can read every card without reaching the card API itself. Members only. */
export async function uploadCatalog(cards: CardDef[], rep: CoverageReport): Promise<boolean> {
  if (LOCAL_ONLY || !useAuth.getState().member) return false;
  const by = new Map(rep.cards.map((c) => [c.id, c]));
  const at = new Date().toISOString(); const who = useAuth.getState().email;
  const rows = cards.map((c) => { const k = by.get(c.id); return {
    id: c.id, name: c.name, type: c.type, rules: c.rules, keywords: c.keywords, subtypes: c.subtypes, cost: c.cost, attack: c.attack, defense: c.defense, life: c.life,
    thresholds: c.thresholds, sets: k?.sets ?? [], status: k?.status ?? 'manual', unmatched: k?.manual ?? [], categories: k?.categories ?? [], synced_at: at, synced_by: who,
  }; });
  for (let i = 0; i < rows.length; i += 250) {
    const { error } = await supabase.from('card_catalog').upsert(rows.slice(i, i + 250));
    if (error) return false;
  }
  return true;
}

export async function feedbackRemote(): Promise<Remote | null> {
  if (LOCAL_ONLY || !useAuth.getState().member) return null;
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  return token ? { url: SUPABASE_URL, key: SUPABASE_KEY, token } : null;
}

// ---- access list (admin) ----
export interface AccessRow { email: string; note: string | null; added_at: string }
export async function listAccess(): Promise<AccessRow[]> { const { data } = await supabase.from('app_access').select('*').order('added_at'); return (data as AccessRow[]) ?? []; }
export async function addAccess(email: string, note: string): Promise<string | null> {
  const { error } = await supabase.from('app_access').insert({ email: email.trim().toLowerCase(), note: note.trim() || null });
  return error ? (error.code === '23505' ? 'That address is already on the list.' : error.message) : null;
}
/** Makes the account from an invite (supabase/functions/redeem-invite), already confirmed, then signs in. */
export async function joinWithInvite(email: string, password: string): Promise<string | null> {
  const code = inviteCode(); if (!code) return 'This invite link is missing its code. Open the link again.';
  try {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/redeem-invite`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY }, body: JSON.stringify({ code, email: email.trim(), password }) });
    const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!r.ok || !j.ok) return j.error ?? 'Could not make the account. Try again.';
  } catch { return 'Could not reach the table. Check the connection and try again.'; }
  try { localStorage.removeItem('invite:code'); } catch { /* private mode */ }
  await useAuth.getState().signIn(email, password);
  return null;
}
// ---- invite links (admin makes them; supabase/migrations/0004_invites.sql) ----
export function inviteCode(): string | null { try { return localStorage.getItem('invite:code'); } catch { return null; } }
export interface InviteRow { code_hash: string; created_at: string; expires_at: string; used_by: string | null; used_at: string | null }
export async function createInvite(): Promise<string | null> {
  const { data, error } = await supabase.rpc('create_invite');
  return error || !data ? null : `${location.origin}${location.pathname}#invite=${data as string}`;
}
export async function listInvites(): Promise<InviteRow[]> { const { data } = await supabase.from('app_invites').select('*').order('created_at', { ascending: false }); return (data as InviteRow[]) ?? []; }
export async function cancelInvite(hash: string) { await supabase.from('app_invites').delete().eq('code_hash', hash); }
export async function removeAccess(email: string) { await supabase.from('app_access').delete().eq('email', email); }

// ---- server-held settings (members read, admin writes; supabase/migrations/0003_app_config.sql) ----
export async function getConfig(key: string): Promise<string | null> {
  if (LOCAL_ONLY) return null;
  const { data } = await supabase.from('app_config').select('value').eq('key', key).maybeSingle();
  return (data as { value: string } | null)?.value ?? null;
}
export async function setConfig(key: string, value: string): Promise<string | null> {
  const { error } = value ? await supabase.from('app_config').upsert({ key, value, updated_at: new Date().toISOString() }) : await supabase.from('app_config').delete().eq('key', key);
  return error ? error.message : null;
}
