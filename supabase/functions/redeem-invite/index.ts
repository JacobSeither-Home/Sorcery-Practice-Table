// Makes a friend's account from a one-time invite link, already confirmed, so no email is needed
// (the built-in email service only sends to the project's own team). Deployed with verify_jwt off: it checks the invite itself.
// The service key comes from the function's own environment and never leaves it.
import { createClient } from 'npm:@supabase/supabase-js@2';

const SITE = 'https://jacobseither-home.github.io';
const cors = (origin: string | null) => ({
  'Access-Control-Allow-Origin': origin === SITE ? SITE : 'null',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info',
  'Vary': 'Origin',
});
// One answer for every refusal, so it never tells anyone whether an email already has an account.
const NO = "That invite link can't be used with this email. It may have been used, cancelled or expired. Ask for a new link.";

Deno.serve(async (req) => {
  const origin = req.headers.get('origin');
  const h = { ...cors(origin), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response(null, { status: origin === SITE ? 204 : 403, headers: h });
  if (req.method !== 'POST' || origin !== SITE) return new Response(JSON.stringify({ error: 'Not allowed.' }), { status: 403, headers: h });
  let body: { code?: unknown; email?: unknown; password?: unknown };
  try { body = await req.json(); } catch { return new Response(JSON.stringify({ error: NO }), { status: 400, headers: h }); }
  const code = typeof body.code === 'string' ? body.code : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 8 || password.length > 72) return new Response(JSON.stringify({ error: 'Passwords need 8 to 72 characters.' }), { status: 400, headers: h });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
  const { data: hash, error: e1 } = await admin.rpc('invite_claim', { p_code: code, p_email: email, p_ip: ip });
  if (e1 || !hash) return new Response(JSON.stringify({ error: NO }), { status: 400, headers: h });

  const { error: e2 } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (e2) {
    await admin.rpc('invite_release', { p_hash: hash }); // the invite stays usable
    return new Response(JSON.stringify({ error: /password/i.test(e2.message) ? 'That password was not accepted. Try a longer one.' : NO }), { status: 400, headers: h });
  }
  await admin.rpc('invite_grant', { p_hash: hash, p_email: email });
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: h });
});
