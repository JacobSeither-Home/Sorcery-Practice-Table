// Art fetched card by card from a Google Drive folder (src/data/driveFolder.ts).
// Google itself is not reachable from the tests; fetch is replaced by a stand-in.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchDriveImage, indexFolder, listFolder, overCap, parseFolderLink } from '../src/data/driveFolder';
import type { CardDef } from '../src/engine/types';

const card = (id: string, name: string, printings: string[]): CardDef => ({ id, name, slug: id, source: 'api', printings: printings.map((slug) => ({ slug })) } as unknown as CardDef);

describe('folder links', () => {
  it('reads the folder id and resource key from the links Drive gives', () => {
    expect(parseFolderLink('https://drive.google.com/drive/folders/1RKBL-GfltORG5dPIO2d1FWi3A9Cu_90F?usp=sharing')).toEqual({ id: '1RKBL-GfltORG5dPIO2d1FWi3A9Cu_90F' });
    expect(parseFolderLink('https://drive.google.com/drive/u/0/folders/17IrJkRGmIU9fDSTU2JQEU9JlFzb5liLJ?resourcekey=0-abc')).toEqual({ id: '17IrJkRGmIU9fDSTU2JQEU9JlFzb5liLJ', resourceKey: '0-abc' });
    expect(parseFolderLink('https://drive.google.com/open?id=17IrJkRGmIU9fDSTU2JQEU9JlFzb5liLJ')).toEqual({ id: '17IrJkRGmIU9fDSTU2JQEU9JlFzb5liLJ' });
    expect(parseFolderLink('17IrJkRGmIU9fDSTU2JQEU9JlFzb5liLJ')).toEqual({ id: '17IrJkRGmIU9fDSTU2JQEU9JlFzb5liLJ' });
    expect(parseFolderLink('https://example.com/drive/folders/17IrJkRGmIU9fDSTU2JQEU9JlFzb5liLJ')).toBeNull();
    expect(parseFolderLink('hello')).toBeNull();
  });
});

describe('listing and matching', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('lists every page and subfolder with the API key, and matches files to printings', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url); const u = new URL(url); const q = u.searchParams.get('q')!; const page = u.searchParams.get('pageToken');
      const body = q.includes("'root1'") ? (page ? { files: [{ id: 'f2', name: '008-winter_river-pd-s.png', mimeType: 'image/png' }] }
        : { nextPageToken: 'p2', files: [{ id: 'f1', name: '008-trappers_rest-pd-s.png', mimeType: 'image/png' }, { id: 'sub', name: 'more', mimeType: 'application/vnd.google-apps.folder' }, { id: 'x', name: 'readme.txt', mimeType: 'text/plain' }] })
        : { files: [{ id: 'f3', name: 'not_a_card.png', mimeType: 'image/png' }] };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const files = await listFolder({ id: 'root1' }, { key: 'K' });
    expect(files.map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
    expect(urls.every((u) => u.includes('key=K'))).toBe(true);
    const cards = [card('trappers_rest', "Trapper's Rest", ['008-trappers_rest-pd-s']), card('winter_river', 'Winter River', ['008-winter_river-pd-s']), card('tundra', 'Tundra', ['008-tundra-pd-s'])];
    const { index, report } = indexFolder(files, cards);
    expect(index).toEqual({ 'trappers_rest|008_trappers_rest_pd_s': 'f1', 'winter_river|008_winter_river_pd_s': 'f2' });
    expect(report).toMatchObject({ files: 3, matched: 2, unmatched: ['not_a_card.png'], missing: ['Tundra'] });
  });
  it('uses a sign-in token instead of the key, and sends resource keys', async () => {
    let seen: { url: string; headers: Record<string, string> } | null = null;
    vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string> }) => { seen = { url, headers: init.headers }; return new Response(new Blob([new Uint8Array([1, 2, 3])]), { status: 200 }); });
    const b = await fetchDriveImage('f1', { key: 'K', token: 'T' }, 'rk');
    expect(b.size).toBe(3);
    expect(seen!.url).toBe('https://www.googleapis.com/drive/v3/files/f1?alt=media');
    expect(seen!.headers.Authorization).toBe('Bearer T');
    expect(seen!.headers['X-Goog-Drive-Resource-Keys']).toBe('f1/rk');
  });
  it('explains a folder that is not shared, and does not retry it', async () => {
    let n = 0;
    vi.stubGlobal('fetch', async () => { n++; return new Response(JSON.stringify({ error: { code: 404, message: 'File not found' } }), { status: 404 }); });
    await expect(listFolder({ id: 'nope' }, { key: 'K' })).rejects.toThrow(/Anyone with the link/);
    await expect(fetchDriveImage('f', { key: 'K' }, undefined, 3)).rejects.toThrow(/not shared/);
    expect(n).toBe(2);
  });
  it('waits and retries when Google asks to slow down', async () => {
    vi.useFakeTimers(); let n = 0;
    vi.stubGlobal('fetch', async () => (++n < 3 ? new Response(JSON.stringify({ error: { errors: [{ reason: 'userRateLimitExceeded' }], message: 'slow' } }), { status: 403 }) : new Response(new Blob([new Uint8Array([9])]), { status: 200 })));
    const p = fetchDriveImage('f', { key: 'K' }); await vi.runAllTimersAsync();
    expect((await p).size).toBe(1); expect(n).toBe(3); vi.useRealTimers();
  });
});

describe('size cap', () => {
  it('drops the images used longest ago until the rest fit, never the ones in use', () => {
    const lru = { a: { b: 40, t: 1 }, b: { b: 40, t: 2 }, c: { b: 40, t: 3 }, d: { b: 40, t: 4 } };
    expect(overCap(lru, 200)).toEqual([]);
    expect(overCap(lru, 100)).toEqual(['a', 'b']);
    expect(overCap(lru, 100, new Set(['a']))).toEqual(['b', 'c']);
  });
});
