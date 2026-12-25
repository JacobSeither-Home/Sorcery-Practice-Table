// Reading an art zip straight from the user's own Google Drive, a piece at a time, so a phone never has to download
// the whole multi-gigabyte file first. The browser talks to Google directly with the user's own sign-in; nothing
// passes through this app's server (there is none) and nothing is uploaded. Read-only.
//
// It needs a Google OAuth client ID (type "Web application") whose authorised redirect URI is this page's address;
// the ID is not a secret and is kept in Settings. Sign-in is a full-page redirect to Google and back: index.html
// takes Google's answer out of the address before the rest of the app starts, because the account sign-in (Supabase)
// also reads the address and would mistake it for its own.
//
// NOT VERIFIED AGAINST GOOGLE from the build workspace (no Google account there): the endpoints and parameters are
// the documented ones (OAuth 2.0 implicit flow; Drive v3 files.list and files.get?alt=media with a Range header).
import type { ZipSource } from './artSync';

export interface DriveZip { id: string; name: string; size: number; modifiedTime: string }
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const TOKEN = 'drive:token', HASH = 'drive:hash';
const store = { get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } }, del: (k: string) => { try { sessionStorage.removeItem(k); } catch { /* private mode */ } } };

/** The address Google sends the browser back to: this page, without query or fragment. It must be listed on the OAuth client. */
export const driveRedirectUri = () => location.origin + location.pathname;

/** The OAuth client ID built into this copy of the app (GitHub repository variable GOOGLE_CLIENT_ID), if any. */
export const BUILT_IN_CLIENT_ID: string = (import.meta.env?.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '';
/** The client ID in use: the one saved in Settings, else the built-in one. */
export const clientIdOf = (saved?: string) => (saved?.trim() || BUILT_IN_CLIENT_ID).trim();
export const validClientId = (id: string) => /\.apps\.googleusercontent\.com$/.test(id.trim());
/** When the sign-in token runs out (ms since epoch), or null when there is none. */
export function driveTokenExpiry(): number | null {
  try { const v = JSON.parse(store.get(TOKEN) ?? 'null') as { exp: number } | null; return v && v.exp > Date.now() ? v.exp : null; } catch { return null; }
}

/** Leave for Google's sign-in page. The page comes back to `driveRedirectUri()` with a short-lived, read-only token.
 *  `from` says which art source asked, so Settings reopens on it. */
export function connectDrive(clientId: string, from: 'drive' | 'zip' = 'zip') {
  store.set('drive:from', from);
  const q = new URLSearchParams({ client_id: clientId.trim(), redirect_uri: driveRedirectUri(), response_type: 'token', scope: SCOPE, state: 'drive-art', include_granted_scopes: 'true' });
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + q.toString());
}
/** Google's answer as index.html saved it: a token, or the reason there is none. Read once. */
export function takeDriveAnswer(): { ok: boolean; error?: string } | null {
  const h = store.get(HASH); if (!h) return null; store.del(HASH);
  const q = new URLSearchParams(h); const token = q.get('access_token');
  if (!token) return { ok: false, error: q.get('error') ?? 'Google did not return a token.' };
  store.set(TOKEN, JSON.stringify({ token, exp: Date.now() + (Number(q.get('expires_in')) || 3600) * 1000 - 60_000 }));
  return { ok: true };
}
export function driveToken(): string | null {
  try { const v = JSON.parse(store.get(TOKEN) ?? 'null') as { token: string; exp: number } | null; return v && v.exp > Date.now() ? v.token : null; } catch { return null; }
}
export const forgetDrive = () => store.del(TOKEN);

async function call(url: string, token: string, headers: Record<string, string> = {}): Promise<Response> {
  let r: Response;
  try { r = await fetch(url, { headers: { Authorization: 'Bearer ' + token, ...headers } }); } catch { throw new Error('Google Drive could not be reached. Check the connection and try again.'); }
  if (r.status === 401) { forgetDrive(); throw new Error('The Google Drive sign-in has run out. Connect again.'); }
  if (!r.ok) { let why = ''; try { why = ((await r.json()) as { error?: { message?: string } }).error?.message ?? ''; } catch { /* not JSON */ } throw new Error(`Google Drive answered ${r.status}${why ? ': ' + why : ''}.`); }
  return r;
}
/** The zip files in the signed-in person's Drive, newest first. */
export async function listDriveZips(token: string): Promise<DriveZip[]> {
  const q = new URLSearchParams({ q: "(mimeType = 'application/zip' or mimeType = 'application/x-zip-compressed' or name contains '.zip') and trashed = false", fields: 'files(id,name,size,modifiedTime)', orderBy: 'modifiedTime desc', pageSize: '50', spaces: 'drive' });
  const j = (await (await call('https://www.googleapis.com/drive/v3/files?' + q.toString(), token)).json()) as { files?: { id: string; name: string; size?: string; modifiedTime: string }[] };
  return (j.files ?? []).filter((f) => /\.zip$/i.test(f.name) && Number(f.size) > 0).map((f) => ({ id: f.id, name: f.name, size: Number(f.size), modifiedTime: f.modifiedTime }));
}
/** A Drive file as a zip that is read in pieces (HTTP Range). */
export function driveSource(token: string, z: DriveZip): ZipSource {
  return { name: z.name, size: z.size, read: async (from, to) => {
    const r = await call(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(z.id)}?alt=media`, token, { Range: `bytes=${from}-${to - 1}` });
    const buf = await r.arrayBuffer();
    if (r.status !== 206 && buf.byteLength !== to - from) throw new Error('Google Drive sent the whole file instead of the piece asked for; this zip can\'t be read from Drive.');
    return buf;
  } };
}
