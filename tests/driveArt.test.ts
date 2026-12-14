// Art zips read a piece at a time: from a file, or from the user's own Google Drive (src/data/driveArt.ts).
// Google itself is not reachable from the tests; fetch is replaced by a stand-in that serves byte ranges.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { zipSync } from 'fflate';
import { zipEntriesIndexed, type ZipSource } from '../src/data/artSync';
import { driveSource, listDriveZips } from '../src/data/driveArt';

const bytes = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) % 251);
const zip = zipSync({ 'art/alpha.png': bytes(4000, 1), 'art/beta.webp': [bytes(900, 2), { level: 0 }], 'notes.txt': bytes(50, 3) });

describe('zips read in pieces', () => {
  it('reads each image through the zip directory with one read per image', async () => {
    const reads: [number, number][] = [];
    const src: ZipSource = { name: 'a.zip', size: zip.length, read: async (a, b) => { reads.push([a, b]); return zip.slice(a, b).buffer; } };
    const entries = (await zipEntriesIndexed(src))!;
    expect(entries.map((e) => e.name)).toEqual(['art/alpha.png', 'art/beta.webp']);   // the text file is not an image
    const before = reads.length;
    expect(new Uint8Array(await (await entries[0].blob()).arrayBuffer())).toEqual(bytes(4000, 1));
    expect(new Uint8Array(await (await entries[1].blob()).arrayBuffer())).toEqual(bytes(900, 2));
    expect(reads.length - before).toBe(2);
    expect(Math.max(...reads.map(([a, b]) => b - a))).toBeLessThan(zip.length + 1);
  });
});

describe('Google Drive as the source', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('asks Drive for byte ranges of the chosen file with the read-only token', async () => {
    const seen: { url: string; range?: string; auth?: string }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: { headers: Record<string, string> }) => {
      seen.push({ url, range: init.headers.Range, auth: init.headers.Authorization });
      const m = init.headers.Range.match(/^bytes=(\d+)-(\d+)$/)!;
      return new Response(zip.slice(+m[1], +m[2] + 1), { status: 206 });
    });
    const src = driveSource('tok', { id: 'file/1', name: 'cards.zip', size: zip.length, modifiedTime: '2026-12-01T00:00:00Z' });
    const entries = (await zipEntriesIndexed(src))!;
    expect(new Uint8Array(await (await entries[0].blob()).arrayBuffer())).toEqual(bytes(4000, 1));
    expect(seen.every((x) => x.url === 'https://www.googleapis.com/drive/v3/files/file%2F1?alt=media' && x.auth === 'Bearer tok' && /^bytes=\d+-\d+$/.test(x.range!))).toBe(true);
  });
  it('lists zip files and reports an expired sign-in', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ files: [{ id: 'a', name: 'Card Images.zip', size: '3300000000', modifiedTime: '2026-11-13T00:00:00Z' }, { id: 'b', name: 'notes.txt', size: '10', modifiedTime: '2026-11-13T00:00:00Z' }] }), { status: 200 }));
    expect(await listDriveZips('tok')).toEqual([{ id: 'a', name: 'Card Images.zip', size: 3300000000, modifiedTime: '2026-11-13T00:00:00Z' }]);
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 401 }));
    await expect(listDriveZips('tok')).rejects.toThrow(/run out/);
  });
});
