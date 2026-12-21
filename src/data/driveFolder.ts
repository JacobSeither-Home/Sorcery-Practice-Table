// Art straight from a Google Drive folder of loose images, fetched one card at a time as cards appear, so a phone
// never holds the whole set. The official art folder linked from api.sorcerytcg.com is itself a flat folder of PNGs
// shared with anyone who has the link, so it works as it is; a person can also paste the link of their own copy.
//
// Access, in this order: a Google sign-in token if one is active (src/data/driveArt.ts; reaches private folders),
// otherwise a Google API key, which Google documents for "publicly available data", such as files shared with
// "Anyone with the link" (developers.google.com/workspace/guides/create-credentials). The key is not a secret: it is
// restricted to this site's address and to the Drive API in Google Cloud.
// The browser talks to Google directly. Nothing is uploaded, and nothing passes through a server of this app.
//
// Each image is shrunk on arrival and kept in this browser (IndexedDB). Images fetched from Drive are kept within a
// size cap: past it, the ones used longest ago are dropped and fetched again if they are needed again.
// Images loaded from a zip or a folder on disk are never dropped by the cap.
import type { CardDef } from '../engine/types';
import { artKey, fileKey, matcher, splitKey } from './artSync';
import { artDb, db } from './db';

export interface DriveFolderRef { id: string; resourceKey?: string }
export interface DriveAuth { key?: string; token?: string | null }
export interface DriveFile { id: string; name: string; size?: number; resourceKey?: string }
/** What a connected folder is remembered as: its link and, per art key (card | variant), the file to fetch. */
export interface DriveFolderIndex { folder: DriveFolderRef; link: string; at: string; files: number; index: Record<string, string>; keys?: Record<string, string> }
export interface DriveFolderReport { files: number; matched: number; unmatched: string[]; missing: string[] }

export const DRIVE_INDEX = 'art:driveFolder', DRIVE_LRU = 'art:driveLru';
const IMG = /\.(png|jpe?g|webp|avif)$/i;
const FOLDER_MIME = 'application/vnd.google-apps.folder';

/** The API key built into this copy of the app (GitHub repository variable GOOGLE_API_KEY), if any. */
export const BUILT_IN_KEY: string = (import.meta.env?.VITE_GOOGLE_API_KEY as string | undefined) ?? '';

/** A folder link as Drive gives it ("…/drive/folders/<id>?usp=sharing", "…/open?id=<id>", with or without a
 *  resourcekey), or a bare folder id. Null when the text is not one. */
export function parseFolderLink(text: string): DriveFolderRef | null {
  const t = text.trim(); if (!t) return null;
  if (/^[\w-]{20,}$/.test(t)) return { id: t };
  let u: URL; try { u = new URL(t); } catch { return null; }
  if (!/(^|\.)google\.com$/.test(u.hostname)) return null;
  const m = u.pathname.match(/\/folders\/([\w-]{10,})/); const id = m?.[1] ?? u.searchParams.get('id');
  if (!id || !/^[\w-]{10,}$/.test(id)) return null;
  const rk = u.searchParams.get('resourcekey') ?? undefined;
  return rk ? { id, resourceKey: rk } : { id };
}

function request(url: string, auth: DriveAuth, keys: string[] = []): [string, RequestInit] {
  const headers: Record<string, string> = {};
  if (auth.token) headers.Authorization = 'Bearer ' + auth.token;
  else if (auth.key) url += (url.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(auth.key);
  if (keys.length) headers['X-Goog-Drive-Resource-Keys'] = keys.join(',');
  return [url, { headers }];
}
async function explain(r: Response): Promise<Error> {
  let msg = '', reason = '';
  try { const j = (await r.json()) as { error?: { message?: string; errors?: { reason?: string }[] } }; msg = j.error?.message ?? ''; reason = j.error?.errors?.[0]?.reason ?? ''; } catch { /* not JSON */ }
  const e = new Error(
    r.status === 404 ? 'Google Drive says the folder does not exist or is not shared. In Drive, Share it as "Anyone with the link", or sign in with Google.'
    : /keyInvalid|API_KEY_INVALID|API key not valid/i.test(reason + msg) ? 'Google did not accept the API key.'
    : /referer|referrer/i.test(msg) ? 'The API key does not allow this site\'s address. Add it under the key\'s website restrictions in Google Cloud.'
    : /accessNotConfigured|has not been used|is disabled/i.test(reason + msg) ? 'The Google Drive API is not turned on for the API key\'s project in Google Cloud.'
    : `Google Drive answered ${r.status}${msg ? ': ' + msg : ''}.`) as Error & { status: number; reason: string };
  e.status = r.status; e.reason = reason; return e;
}

/** Every image in the folder and the folders inside it (a person's own copy may be split into several). */
export async function listFolder(folder: DriveFolderRef, auth: DriveAuth, onProgress: (n: number) => void = () => undefined): Promise<DriveFile[]> {
  if (!auth.token && !auth.key) throw new Error('A Google API key or a Google sign-in is needed to read a Drive folder.');
  const out: DriveFile[] = []; const todo: DriveFolderRef[] = [folder]; const seen = new Set<string>();
  while (todo.length) {
    const f = todo.shift()!; if (seen.has(f.id)) continue; seen.add(f.id);
    let page: string | undefined;
    do {
      const q = new URLSearchParams({ q: `'${f.id}' in parents and trashed = false`, fields: 'nextPageToken,files(id,name,mimeType,size,resourceKey)', pageSize: '1000', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' });
      if (page) q.set('pageToken', page);
      let r: Response;
      try { r = await fetch(...request('https://www.googleapis.com/drive/v3/files?' + q.toString(), auth, f.resourceKey ? [`${f.id}/${f.resourceKey}`] : [])); }
      catch { throw new Error('Google Drive could not be reached. Check the connection and try again.'); }
      if (!r.ok) throw await explain(r);
      const j = (await r.json()) as { nextPageToken?: string; files?: { id: string; name: string; mimeType?: string; size?: string; resourceKey?: string }[] };
      for (const x of j.files ?? []) {
        if (x.mimeType === FOLDER_MIME) todo.push({ id: x.id, resourceKey: x.resourceKey });
        else if (IMG.test(x.name) || x.mimeType?.startsWith('image/')) out.push({ id: x.id, name: x.name, size: x.size ? Number(x.size) : undefined, resourceKey: x.resourceKey });
      }
      onProgress(out.length);
      page = j.nextPageToken;
    } while (page);
  }
  return out;
}

/** Pure, unit-testable: the file to fetch for each card image, matched the same way as zips and folders on disk. */
export function indexFolder(files: DriveFile[], cards: CardDef[]): { index: Record<string, string>; keys: Record<string, string>; report: DriveFolderReport } {
  const m = matcher(cards); const index: Record<string, string> = {}; const keys: Record<string, string> = {}; const unmatched: string[] = []; const ids = new Set<string>();
  for (const f of files) {
    const hit = m(fileKey(f.name)); if (!hit) { if (unmatched.length < 500) unmatched.push(f.name); continue; }
    const k = artKey(hit.id, hit.variant); if (index[k]) continue;
    index[k] = f.id; if (f.resourceKey) keys[f.id] = f.resourceKey; ids.add(hit.id);
  }
  return { index, keys, report: { files: files.length, matched: ids.size, unmatched, missing: cards.filter((c) => c.source === 'api' && !ids.has(c.id)).map((c) => c.name) } };
}
/** cardId -> variant names that can be fetched from the connected folder. */
export function folderVariants(ix: DriveFolderIndex | null): Record<string, string[]> {
  const out: Record<string, string[]> = {}; if (!ix) return out;
  for (const k of Object.keys(ix.index)) { const [id, v] = splitKey(k); (out[id] ??= []).push(v); }
  return out;
}

/** One image from Drive. Retries a few times when Google asks to slow down. */
export async function fetchDriveImage(fileId: string, auth: DriveAuth, resourceKey?: string, tries = 4): Promise<Blob> {
  for (let i = 0; ; i++) {
    let r: Response | null = null;
    try { r = await fetch(...request(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, auth, resourceKey ? [`${fileId}/${resourceKey}`] : [])); } catch { r = null; }
    if (r?.ok) return r.blob();
    const e = r ? await explain(r) as Error & { status?: number; reason?: string } : Object.assign(new Error('Google Drive could not be reached.'), { status: 0, reason: 'network' });
    const slow = e.status === 0 || e.status === 429 || e.status! >= 500 || (e.status === 403 && /rateLimit|userRateLimit|backendError/i.test(e.reason ?? ''));
    if (!slow || i + 1 >= tries) throw e;
    await new Promise((ok) => setTimeout(ok, 1000 * 2 ** i + Math.random() * 500));
  }
}

/** Shrink to `longSide` pixels on the long side, as WebP. */
export async function shrinkTo(blob: Blob, longSide: number): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, longSide / Math.max(bmp.width, bmp.height));
    const cv = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
    cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height); bmp.close?.();
    return await cv.convertToBlob({ type: 'image/webp', quality: 0.85 });
  } catch { return blob; }
}

// ---- the size cap: which Drive images are kept, how big they are and when each was last shown ----
export type Lru = Record<string, { b: number; t: number }>;
/** Pure, unit-testable: the keys to drop, oldest first, until the total fits under `cap` bytes. `keep` is never dropped. */
export function overCap(lru: Lru, cap: number, keep: Set<string> = new Set()): string[] {
  let total = Object.values(lru).reduce((n, x) => n + x.b, 0); if (total <= cap) return [];
  const out: string[] = [];
  for (const [k, x] of Object.entries(lru).sort((a, b) => a[1].t - b[1].t)) { if (total <= cap) break; if (keep.has(k)) continue; out.push(k); total -= x.b; }
  return out;
}
export const lruBytes = (lru: Lru) => Object.values(lru).reduce((n, x) => n + x.b, 0);

export interface DriveCache {
  /** fetch, shrink and keep the image for one art key; resolves to the kept image */
  get: (key: string) => Promise<Blob>;
  /** note that an image is on screen, so the cap drops it last */
  touch: (key: string) => void;
  bytes: () => number; count: () => number;
  /** drop every image fetched from Drive (images from zips and folders stay) */
  clear: () => Promise<void>;
}
/** A fetch queue (a few at a time, each image once) with the size cap. */
export function driveCache(opts: { index: () => DriveFolderIndex | null; auth: () => DriveAuth; longSide: () => number; capBytes: () => number; onError: (e: Error) => void }): DriveCache {
  let lru: Lru = {}; const loaded = db.get<Lru>(DRIVE_LRU).then((v) => { lru = { ...(v ?? {}), ...lru }; });
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const save = () => { if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; db.set(DRIVE_LRU, lru); }, 1500); };
  const running = new Map<string, Promise<Blob>>(); const waiting: (() => void)[] = []; let active = 0; const LIMIT = 4;
  const slot = async () => { if (active >= LIMIT) await new Promise<void>((ok) => waiting.push(ok)); active++; };
  const free = () => { active--; waiting.shift()?.(); };
  const recent = new Set<string>(); // fetched in this visit: kept even past the cap until the page closes
  async function evict() {
    for (const k of overCap(lru, opts.capBytes(), recent)) { delete lru[k]; await artDb.del(k); }
    save();
  }
  return {
    get: (key) => {
      const had = running.get(key); if (had) return had;
      const p = (async () => {
        await loaded;
        const ix = opts.index(); const file = ix?.index[key]; if (!ix || !file) throw new Error('No image for this card in the Drive folder.');
        await slot();
        try {
          const raw = await fetchDriveImage(file, opts.auth(), ix.keys?.[file]);
          const small = await shrinkTo(raw, opts.longSide());
          await artDb.set(key, small);
          lru[key] = { b: small.size, t: Date.now() }; recent.add(key);
          await evict();
          return small;
        } finally { free(); }
      })();
      running.set(key, p); p.catch((e) => opts.onError(e as Error)).finally(() => running.delete(key));
      return p;
    },
    touch: (key) => { const x = lru[key]; if (x && Date.now() - x.t > 60_000) { x.t = Date.now(); save(); } },
    bytes: () => lruBytes(lru), count: () => Object.keys(lru).length,
    clear: async () => { await loaded; for (const k of Object.keys(lru)) await artDb.del(k); lru = {}; recent.clear(); await db.set(DRIVE_LRU, lru); },
  };
}
