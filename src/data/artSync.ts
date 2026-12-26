// Art Sync: images come from a folder or zip on the user's own disk and are cached in this browser.
// Nothing is uploaded and nothing is fetched from Erik's Curiosa's CDN.
// The official image folder does not document its file naming, so matching is by normalized
// filename against printing slugs, card slugs, and card names, in that order.
import { Unzip, UnzipInflate, inflateSync } from 'fflate';
import { slugify } from '../engine/cards';
import type { CardDef, DeckList } from '../engine/types';
import { officialPrintSet } from './officialDecks';
import { artDb, db } from './db';

export interface ArtReport { /** card back images found in this run */ backs?: number; /** pictures already saved, left as they were */ skipped?: number; matched: number; missing: string[]; unmatched: string[]; files: number; images: number; alts: number; samples: string[] }
const IMG = /\.(png|jpe?g|webp|avif)$/i;
const ZIP = /\.zip$/i;
/** One file to read: an image, or (zip: true) a zip of images found in a chosen folder. */
/** size: the source file's size in bytes (uncompressed), read without reading the picture itself */
export type Entry = { name: string; blob: () => Promise<Blob>; zip?: boolean; size?: number | (() => Promise<number>); /** fetched from Google Drive: its size is compared only with an earlier Drive size */ drive?: boolean };

/** A zip that can be read a piece at a time: a file on disk, or a file in the user's own Google Drive (src/data/driveArt.ts). */
export interface ZipSource { name: string; size: number; read: (from: number, to: number) => Promise<ArrayBuffer> }
export const fileSource = (f: File): ZipSource => ({ name: f.name, size: f.size, read: (a, b) => f.slice(a, b).arrayBuffer() });

export const supportsFolderPicker = () => 'showDirectoryPicker' in window;

async function walk(dir: any, out: Entry[], prefix = '') {
  for await (const [name, h] of dir.entries()) {
    if (h.kind === 'directory') await walk(h, out, prefix + name + '/');
    else if (IMG.test(name)) out.push({ name: prefix + name, blob: () => h.getFile(), size: () => h.getFile().then((f: File) => f.size) });
    else if (ZIP.test(name)) out.push({ name: prefix + name, blob: () => h.getFile(), zip: true });
  }
}
export async function pickFolder(): Promise<Entry[]> {
  const dir = await (window as any).showDirectoryPicker({ id: 'sorcery-art', mode: 'read' });
  await db.set('art:folder', dir); // remembered where the browser allows it
  const out: Entry[] = []; await walk(dir, out); return out;
}
export async function rememberedFolder(): Promise<{ name: string; read: () => Promise<Entry[]> } | null> {
  const dir: any = await db.get('art:folder');
  if (!dir?.name) return null;
  return { name: dir.name, read: async () => {
    if ((await dir.requestPermission({ mode: 'read' })) !== 'granted') throw new Error('Permission to read the folder was not granted.');
    const out: Entry[] = []; await walk(dir, out); return out;
  } };
}
export function fromFileList(files: Iterable<File> | ArrayLike<File>): Entry[] {
  return Array.from(files).filter((f) => IMG.test(f.name) || ZIP.test(f.name)).map((f) => ({ name: (f as any).webkitRelativePath || f.name, blob: async () => f, zip: ZIP.test(f.name), size: f.size }));
}

// ---- zips, read as a stream so a multi-gigabyte download never has to fit in memory ----
export const OFFICIAL_ART_FOLDER = 'https://drive.google.com/drive/folders/17IrJkRGmIU9fDSTU2JQEU9JlFzb5liLJ'; // linked from api.sorcerytcg.com
export const supportsFilePicker = () => 'showOpenFilePicker' in window;
/** Opens the file dialog in the Downloads folder (where browsers put a Drive download) and remembers the choice. */
export async function pickZips(): Promise<File[]> {
  const handles: any[] = await (window as any).showOpenFilePicker({ id: 'sorcery-art-zip', startIn: 'downloads', multiple: true, types: [{ description: 'Zip archives', accept: { 'application/zip': ['.zip'] } }] });
  const old: any[] = (await db.get('art:zips')) ?? [];
  await db.set('art:zips', [...old.filter((o) => !handles.some((h) => h.name === o.name)), ...handles]);
  return Promise.all(handles.map((h) => h.getFile()));
}
export async function rememberedZips(): Promise<{ names: string[]; read: () => Promise<File[]> } | null> {
  const handles: any[] | undefined = await db.get('art:zips');
  if (!handles?.length) return null;
  return { names: handles.map((h) => h.name), read: async () => {
    for (const h of handles) if ((await h.requestPermission({ mode: 'read' })) !== 'granted') throw new Error('Permission to read the zip was not granted.');
    return Promise.all(handles.map((h) => h.getFile()));
  } };
}
/** Read a zip through its central directory (random access with File.slice): each image is read and inflated on its
 *  own, so a multi-gigabyte zip never has to fit in memory, and zips whose entries carry their sizes only in the
 *  central directory (Google Drive's downloads, zip64) read correctly. Returns null when there is no central directory. */
export async function zipEntriesIndexed(zip0: File | ZipSource): Promise<Entry[] | null> {
  const src = 'read' in zip0 ? zip0 : fileSource(zip0);
  const zip = { size: src.size, slice: (a: number, b: number = src.size) => ({ arrayBuffer: () => src.read(a, Math.min(b, src.size)) }) };
  const tail = new DataView(await zip.slice(Math.max(0, zip.size - 65557)).arrayBuffer());
  let eocd = -1; for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  let count = tail.getUint16(eocd + 10, true); let size = tail.getUint32(eocd + 12, true); let offset = tail.getUint32(eocd + 16, true);
  if (offset === 0xffffffff || count === 0xffff || size === 0xffffffff) { // zip64: the zip64 end-of-directory record says where things are
    const loc = eocd - 20; if (loc < 0 || tail.getUint32(loc, true) !== 0x07064b50) return null;
    const rec = Number(tail.getBigUint64(loc + 8, true));
    const z = new DataView(await zip.slice(rec, rec + 56).arrayBuffer()); if (z.getUint32(0, true) !== 0x06064b50) return null;
    count = Number(z.getBigUint64(32, true)); size = Number(z.getBigUint64(40, true)); offset = Number(z.getBigUint64(48, true));
  }
  const cd = new DataView(await zip.slice(offset, offset + size).arrayBuffer()); const dec = new TextDecoder();
  const out: Entry[] = []; let p = 0;
  for (let k = 0; k < count && p + 46 <= cd.byteLength; k++) {
    if (cd.getUint32(p, true) !== 0x02014b50) break;
    const method = cd.getUint16(p + 10, true); let csize = cd.getUint32(p + 20, true); let usize = cd.getUint32(p + 24, true);
    const nlen = cd.getUint16(p + 28, true), xlen = cd.getUint16(p + 30, true), clen = cd.getUint16(p + 32, true); let lho = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen));
    // zip64 extra field: the 64-bit sizes / offset, in this order, for the fields set to 0xffffffff
    for (let x = p + 46 + nlen; x < p + 46 + nlen + xlen - 4;) { const id = cd.getUint16(x, true), len = cd.getUint16(x + 2, true);
      if (id === 0x0001) { let q = x + 4; if (usize === 0xffffffff) { usize = Number(cd.getBigUint64(q, true)); q += 8; } if (csize === 0xffffffff) { csize = Number(cd.getBigUint64(q, true)); q += 8; } if (lho === 0xffffffff) { lho = Number(cd.getBigUint64(q, true)); } }
      x += 4 + len; }
    p += 46 + nlen + xlen + clen;
    if (!IMG.test(name) || name.includes('__MACOSX') || (method !== 0 && method !== 8)) continue;
    const at = lho, cs = csize, m = method;
    out.push({ name, size: usize, blob: async () => {
      // one read for the local header and the data (the header's own name and extra field are usually short); a second only if they are not
      const guess = 30 + nlen + 256; const buf = await zip.slice(at, at + guess + cs).arrayBuffer();
      const lh = new DataView(buf); const start = 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
      const raw = start + cs <= buf.byteLength ? new Uint8Array(buf, start, cs) : new Uint8Array(await zip.slice(at + start, at + start + cs).arrayBuffer());
      return new Blob([(m === 0 ? raw.slice() : inflateSync(raw)) as BlobPart]);
    } });
  }
  return out;
}
async function* zipEntries(zip: File | ZipSource): AsyncGenerator<Entry> {
  if ('read' in zip) { // a zip read over the network: only through its directory, never as a whole
    const idx = await zipEntriesIndexed(zip); if (!idx) throw new Error(`${zip.name} has no zip directory at its end, so it can't be read piece by piece.`);
    yield* idx; return;
  }
  try { const idx = await zipEntriesIndexed(zip); if (idx) { yield* idx; return; } } catch { /* fall back to streaming below */ }
  const queue: Entry[] = []; let failed: Error | null = null;
  const un = new Unzip((f) => {
    if (!IMG.test(f.name) || f.name.includes('__MACOSX')) return; // not started = skipped
    const chunks: Uint8Array[] = [];
    f.ondata = (err, data, final) => {
      if (err) { failed = new Error(`${zip.name}: ${err.message}`); return; }
      chunks.push(data);
      if (final) queue.push({ name: f.name, blob: async () => new Blob(chunks as BlobPart[]) });
    };
    f.start();
  });
  un.register(UnzipInflate);
  const reader = zip.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    try { un.push(value ?? new Uint8Array(0), done); } catch (e) { throw new Error(`${zip.name} could not be read as a zip (${(e as Error).message}).`); }
    if (failed) throw failed;
    while (queue.length) yield queue.shift()!;
    if (done) break;
  }
}

// ---- matching: every image is kept, filed under its card as one "variant" (printing / alternate art) ----
export const fileKey = (path: string) => slugify(path.split('/').pop()!.replace(IMG, ''));
const SEP = '|';
export const artKey = (cardId: string, variant: string) => cardId + SEP + variant;
/** For each saved picture: the file name it came from and that file's size, to notice a changed source. */
type ArtSources = Record<string, { n: string; s?: number; /** size as Google Drive reported it */ ds?: number }>;
export const SRC_KEY = 'art:sources';
export function splitKey(k: string): [string, string] { const i = k.lastIndexOf(SEP); return i < 0 ? [k, 'base'] : [k.slice(0, i), k.slice(i + 1)]; }

export interface Match { id: string; variant: string; exact: boolean }
/** Card backs are cached like card art, under these two ids. */
export const BACK_ID = { spellbook: '__back_spellbook', atlas: '__back_atlas' } as const;
export const isBackId = (id: string) => id === BACK_ID.spellbook || id === BACK_ID.atlas;
/** A file named as a card back: "cardback", "card_back_atlas", "spellbook-back", "site_back"… (no card's name has the word "back" in it).
 *  A back that names neither deck is taken as the spellbook's. Pure, unit-tested. */
export function backKind(key: string): 'spellbook' | 'atlas' | null {
  if (!/(^|_)(card_?)?backs?(_|$)|cardbacks?/.test(key)) return null;
  return /atlas|site/.test(key) ? 'atlas' : 'spellbook';
}
/** Pure, unit-testable. A filename equal to a printing slug becomes that printing; anything else that names a card becomes a variant named after the file. */
export function matcher(cards: CardDef[]): (key: string) => Match | null {
  const printing = new Map<string, string>(); const exact = new Map<string, string>(); const names: [string, string][] = [];
  for (const c of cards) {
    for (const p of c.printings) printing.set(slugify(p.slug), c.id);
    exact.set(slugify(c.slug), c.id); exact.set(slugify(c.name), c.id);
    names.push([slugify(c.name), c.id]);
  }
  names.sort((x, y) => y[0].length - x[0].length); // longest card name wins
  // Printing slugs look like "004-card_name-b-s". A file that differs only in its set prefix
  // ("bet-card_name-b-s") is that printing when exactly one printing of the card ends the same way.
  const tail = (s: string) => s.slice(s.indexOf('_') + 1);
  const byId = new Map(cards.map((c) => [c.id, c]));
  return (k) => {
    const b = backKind(k); if (b) return { id: BACK_ID[b], variant: 'base', exact: true };
    const p = printing.get(k); if (p) return { id: p, variant: k, exact: true };
    const e = exact.get(k); if (e) return { id: e, variant: 'base', exact: true };
    const hit = names.find(([n]) => n.length > 2 && (`_${k}_`).includes(`_${n}_`));
    if (!hit) return null;
    const same = byId.get(hit[1])!.printings.map((x) => slugify(x.slug)).filter((s) => tail(s) === tail(k) || tail(s) === k);
    return same.length === 1 ? { id: hit[1], variant: same[0], exact: true } : { id: hit[1], variant: k, exact: false };
  };
}

export const ART_LONG_SIDE = 1100;
/** WebP where the browser can write it; elsewhere (Safari writes PNG when asked for WebP) JPEG, which is far smaller than PNG. */
export async function encode(cv: OffscreenCanvas, quality: number): Promise<Blob> {
  const webp = await cv.convertToBlob({ type: 'image/webp', quality });
  return webp.type === 'image/webp' ? webp : cv.convertToBlob({ type: 'image/jpeg', quality: Math.min(quality, 0.86) });
}
async function shrink(blob: Blob, longSide = ART_LONG_SIDE): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(blob);
    // 1100 px on the long side keeps the enlarged hover card sharp on high-density screens (it is shown about 460 CSS px tall)
    const scale = Math.min(1, longSide / Math.max(bmp.width, bmp.height));
    const cv = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
    cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height);
    return await encode(cv, 0.88);
  } catch { return blob; }
}

/** Shrink saved pictures larger than longSide (from an earlier, larger size choice). Returns how many were redone and the bytes saved. */
export async function shrinkSaved(longSide: number, onProgress: ArtProgress): Promise<{ shrunk: number; saved: number }> {
  const keys = await artDb.keys(); let shrunk = 0, saved = 0, i = 0;
  for (const k of keys) {
    i++; if (i % 10 === 0) onProgress(`${i.toLocaleString()} of ${keys.length.toLocaleString()} pictures checked`, i / keys.length);
    const b = await artDb.get(String(k)); if (!b) continue;
    try {
      const bmp = await createImageBitmap(b); const big = Math.max(bmp.width, bmp.height) > longSide + 8; bmp.close();
      if (!big) continue;
      const small = await shrink(b, longSide); if (small.size < b.size) { await artDb.set(String(k), small); shrunk++; saved += b.size - small.size; }
    } catch { /* not a picture the browser can read: leave it */ }
  }
  return { shrunk, saved };
}

/** How an art load stores what it reads: the long side, in pixels, each picture is shrunk to. */
export interface IngestOptions { longSide?: number; /** redo pictures already saved (after a size change), instead of skipping them */ replace?: boolean }
/** Progress: a line of text and, when the number of pictures is known up front, the share done (0 to 1). */
export type ArtProgress = (text: string, done?: number) => void;
async function ingest(source: AsyncIterable<Entry>, cards: CardDef[], onProgress: ArtProgress, label: () => string, opts: IngestOptions = {}, total = 0): Promise<ArtReport> {
  const m = matcher(cards); const unmatched: string[] = []; const samples: string[] = []; const touched = new Set<string>(); let files = 0, stored = 0, skipped = 0;
  // a new set comes as the whole folder again: pictures already saved are passed over without being read or decoded
  // One saved copy per picture: each card and printing has one key, and saving a key replaces what it held.
  // What each key was made from (file name and size) is kept, so a changed source picture replaces the old copy,
  // and a picture that an older version saved under another key (or under the bare card id) is removed.
  const all = await artDb.keys(); const have = new Set(opts.replace ? [] : all); const legacy = new Set(all.filter((k) => !String(k).includes(SEP)));
  const src: ArtSources = (await db.get<ArtSources>(SRC_KEY)) ?? {}; const byName = new Map(Object.entries(src).map(([k, v]) => [v.n, k]));
  let dirty = 0; const save = () => db.set(SRC_KEY, src);
  for await (const e of source) {
    files++; if (samples.length < 6 && files % 37 === 1) samples.push(e.name);
    const n = fileKey(e.name); const hit = m(n);
    if (!hit) { if (unmatched.length < 500) unmatched.push(e.name); continue; }
    const key = artKey(hit.id, hit.variant);
    let size: number | undefined; try { size = typeof e.size === 'function' ? await e.size() : e.size; } catch { size = undefined; }
    // a file picked on a phone and the same file in Drive can differ in size, so sizes are compared only within one source
    const f = e.drive ? 'ds' : 's'; const was = src[key]; const changed = !!was && size != null && was[f] != null && was[f] !== size;
    if (have.has(key) && !changed) { skipped++; if (!was || was[f] == null) { src[key] = { ...was, n, [f]: size }; dirty++; } }
    else { await artDb.set(key, await shrink(await e.blob(), opts.longSide)); stored++; src[key] = { n, [f]: size }; dirty++; }
    touched.add(hit.id);
    const old = byName.get(n); if (old && old !== key) { await artDb.del(old); delete src[old]; dirty++; } byName.set(n, key);
    if (legacy.has(hit.id)) { await artDb.del(hit.id); legacy.delete(hit.id); }
    if (dirty >= 40) { dirty = 0; await save(); }
    if (files === 1 || files % 5 === 0) onProgress(total ? `${label()}${files.toLocaleString()} of ${total.toLocaleString()} pictures, ${touched.size} cards matched…` : `${label()}${files} images read, ${touched.size} cards matched…`, total ? Math.min(1, files / total) : undefined);
  }
  if (dirty) await save();
  const v = await listVariants(); const backs = [...touched].filter(isBackId).length; touched.forEach((id) => { if (isBackId(id)) touched.delete(id); });
  return { backs, skipped, matched: touched.size, files, images: stored, alts: Object.values(v).filter((x) => x.length > 1).length, unmatched, samples,
    missing: cards.filter((c) => c.source === 'api' && !v[c.id]).map((c) => c.name) };
}
/** Import one or more zips image by image: match, shrink, cache, move on. Each run adds to what is already cached. */
export async function importZips(zips: (File | ZipSource)[], cards: CardDef[], onProgress: ArtProgress, opts: IngestOptions = {}): Promise<ArtReport> {
  let cur = '';
  // read every zip's directory first (a few small reads each), so the number of pictures is known and a bar can fill
  onProgress(`Opening ${zips.length > 1 ? `${zips.length} zips` : zips[0]?.name ?? 'the zip'}…`);
  const idx = await Promise.all(zips.map((z) => zipEntriesIndexed(z).catch(() => null)));
  const total = idx.every(Boolean) ? idx.reduce((n, x) => n + x!.length, 0) : 0;
  async function* all() { let i = 0; for (const z of zips) { cur = `${z.name}${zips.length > 1 ? ` (part ${i + 1} of ${zips.length})` : ''}: `; const x = idx[i++]; if (x) yield* x; else yield* zipEntries(z); } }
  return ingest(all(), cards, onProgress, () => cur, opts, total);
}
/** Import the files of a folder: loose images, and the images inside any zips there (Drive's "Download all" parts). */
/** A phone pauses a page it has switched away from, and requests then fail or hang: wait until the page is
 *  showing again and retry, and give up on a request that hangs past 45 s (it is retried too). */
async function sturdy(fetch: () => Promise<Blob>, tries = 8): Promise<Blob> {
  for (let i = 0; ; i++) {
    try { return await Promise.race([fetch(), new Promise<never>((_, no) => setTimeout(() => no(new Error('The download stalled.')), 45_000))]); }
    catch (e) {
      if (i + 1 >= tries) throw e;
      if (typeof document !== 'undefined' && document.hidden) await new Promise<void>((ok) => { const on = () => { if (!document.hidden) { document.removeEventListener('visibilitychange', on); ok(); } }; document.addEventListener('visibilitychange', on); });
      else await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
    }
  }
}

/** Pictures fetched over the network (a Google Drive folder): only those not already saved with the same size are kept,
 *  and the next few are fetched while one is being shrunk. */
export async function remoteEntries(files: { name: string; size?: number; fetch: () => Promise<Blob> }[], cards: CardDef[], replace = false, ahead = 6): Promise<Entry[]> {
  const m = matcher(cards); const have = new Set(replace ? [] : await artDb.keys()); const src = (await db.get<ArtSources>(SRC_KEY)) ?? {};
  const need = files.filter((f) => { const hit = m(fileKey(f.name)); if (!hit) return false; const k = artKey(hit.id, hit.variant); return !have.has(k) || (src[k]?.ds != null && f.size != null && src[k].ds !== f.size); });
  const started = new Map<number, Promise<Blob>>();
  const get = (i: number) => { for (let j = i; j < Math.min(need.length, i + ahead); j++) if (!started.has(j)) { const p = sturdy(need[j].fetch); p.catch(() => undefined); started.set(j, p); } const p = started.get(i)!; started.delete(i); return p; };
  return need.map((f, i) => ({ name: f.name, size: f.size, drive: true, blob: () => get(i) }));
}

export async function importArt(entries: Entry[], cards: CardDef[], onProgress: ArtProgress, opts: IngestOptions = {}): Promise<ArtReport> {
  let cur = '';
  const loose = entries.filter((x) => !x.zip); const zips = entries.filter((x) => x.zip);
  onProgress('Opening the folder…');
  const files = await Promise.all(zips.map(async (e) => (await e.blob()) as File));
  const idx = await Promise.all(files.map((f) => zipEntriesIndexed(f).catch(() => null)));
  const total = idx.every(Boolean) ? loose.length + idx.reduce((n, x) => n + x!.length, 0) : 0;
  async function* all() {
    yield* loose;
    for (let i = 0; i < files.length; i++) { cur = zips[i].name.split('/').pop() + ': '; const x = idx[i]; if (x) yield* x; else yield* zipEntries(files[i]); }
  }
  return ingest(all(), cards, onProgress, () => cur, opts, total);
}

/** A card back chosen by hand (Settings > Art Sync > Card backs), for an art source that has none or names it differently. */
export async function setBack(kind: 'spellbook' | 'atlas', file: Blob | null): Promise<void> {
  if (file) await artDb.set(artKey(BACK_ID[kind], 'base'), await shrink(file)); else await artDb.del(artKey(BACK_ID[kind], 'base'));
}

// ---- reading the cache ----
/** cardId -> variant names that have an image. */
export async function listVariants(): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const k of await artDb.keys()) { const [id, v] = splitKey(String(k)); (out[id] ??= []).push(v); }
  return out;
}
type Printing = CardDef['printings'][number];
const isPromo = (p: Printing) => /promo/i.test(p.set) || /^999[-_]/.test(p.slug);
const isFoil = (p: Printing) => !!p.finish && !/^standard$/i.test(p.finish);
/** The set code a printing slug starts with ("002-grandmaster_wizard-b-s" is set 002, Beta). */
export const printingSet = (p: Printing) => p.slug.split(/[-_]/)[0];
/** Default order: standard (non-foil) printings first, booster printings ahead of other products, promos after the
 *  regular sets, each group in API order; then foils, then a plain-named file, then the rest by name. */
export function orderVariants(card: CardDef | undefined, variants: string[]): string[] {
  const rank = (v: string) => {
    const i = card ? card.printings.findIndex((p) => slugify(p.slug) === v) : -1;
    if (i >= 0) { const p = card!.printings[i]; return (isFoil(p) ? 1000 : 0) + (isPromo(p) ? 200 : p.product && p.product !== 'Booster' ? 100 : 0) + i; }
    return v === 'base' ? 2000 : 3000;
  };
  return [...variants].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
/** The picture a card shows when no deck says otherwise: the player's own pick (Library) if it is on this device, else the first in default order. */
export function defaultVariant(card: CardDef | undefined, variants: string[], choice?: string): string | undefined {
  return choice && variants.includes(choice) ? choice : orderVariants(card, variants)[0];
}
/** What a deck says about a card's picture: the art chosen for it in the deck builder, else, for a deck from a product
 *  (a precon), that product's printing (its precon printing, else its standard booster printing). Undefined: the deck
 *  says nothing, or the picture it wants is not on this device, and the card's default is used. */
export function deckVariant(card: CardDef | undefined, variants: string[], deck: { art?: Record<string, string>; printSet?: string }): string | undefined {
  const own = card && deck.art?.[card.id]; if (own && variants.includes(own)) return own;
  if (!card || !deck.printSet) return undefined;
  const rank = (p: Printing) => (isFoil(p) ? 10 : 0) + (p.product === 'PreconstructedDeck' ? 0 : p.product === 'Booster' ? 1 : 2);
  const best = card.printings.filter((p) => printingSet(p) === deck.printSet && variants.includes(slugify(p.slug))).sort((a, b) => rank(a) - rank(b))[0];
  return best && slugify(best.slug);
}
const deckCards = (d: DeckList) => [d.avatar, ...d.spellbook, ...d.atlas, ...(d.collection ?? []), ...(d.maybe ?? [])];
/** Which picture each card in these decks shows, where a deck's own pick or its precon printing differs from the card's default.
 *  A card in more than one deck follows the first deck that has it (this player's deck in a game). */
export function computeArtPick(decks: DeckList[], pool: Record<string, CardDef>, variants: Record<string, string[]>, choice: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}; const seen = new Set<string>();
  for (const d of decks) {
    const prefs = { art: d.art, printSet: d.printSet ?? officialPrintSet(d.name) };
    for (const id of deckCards(d)) {
      if (!id || seen.has(id)) continue; seen.add(id);
      const vs = variants[id]; if (!vs?.length) continue;
      const v = deckVariant(pool[id], vs, prefs);
      if (v && v !== defaultVariant(pool[id], vs, choice[id])) out[id] = v;
    }
  }
  return out;
}
/** The pictures worth offering in a picker: one per artwork. The card list names each printing's artist; printings by the
 *  same artist (Alpha and Beta, standard and foil) are taken as the same artwork, and only the first in default order is
 *  offered. Pictures not tied to a printing, and `keep` (what a deck or the player already uses), are always offered. */
export function distinctArt(card: CardDef | undefined, ordered: string[], keep: (string | undefined)[] = []): string[] {
  const seen = new Set<string>();
  return ordered.filter((v) => {
    const p = card?.printings.find((x) => slugify(x.slug) === v);
    if (!p?.artist) return true;
    if (seen.has(p.artist) && !keep.includes(v)) return false;
    seen.add(p.artist); return true;
  });
}
/** How many different artworks a card has on this device (for the Art buttons and the mark on cards). */
export const artCount = (card: CardDef | undefined, variants: string[] | undefined) => (variants?.length ? distinctArt(card, orderVariants(card, variants)).length : 0);
export function variantLabel(card: CardDef | undefined, v: string): string {
  const p = card?.printings.find((x) => slugify(x.slug) === v);
  if (p) return [p.set, p.finish, p.product].filter(Boolean).join(', ') || p.slug;
  return v === 'base' ? 'Unlabeled image' : v.replace(/_/g, ' ');
}
export async function variantBlob(cardId: string, variant: string): Promise<Blob | undefined> {
  return (await artDb.get(artKey(cardId, variant))) ?? (variant === 'base' ? await artDb.get(cardId) : undefined); // older caches had no variant part
}
/** One object URL per card: the chosen variant if it exists on this device, otherwise the default. */
export async function loadArtUrls(pool: Record<string, CardDef>, choice: Record<string, string>): Promise<{ urls: Record<string, string>; variants: Record<string, string[]> }> {
  const variants = await listVariants(); const urls: Record<string, string> = {};
  for (const [id, vs] of Object.entries(variants)) {
    const v = defaultVariant(pool[id], vs, choice[id])!;
    const b = await variantBlob(id, v); if (b) urls[id] = URL.createObjectURL(b);
  }
  return { urls, variants };
}
