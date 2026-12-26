import { useState } from 'react';
import { inviteCode, joinWithInvite, useAuth } from '../cloud/cloud';

/** Shown in place of the app until someone on the access list is signed in. */
export function SignIn() {
  const a = useAuth();
  const [email, setEmail] = useState(''); const [pw, setPw] = useState(''); const [busy, setBusy] = useState(false);
  const [invited, setInvited] = useState(() => !!inviteCode()); const [joinNote, setJoinNote] = useState('');
  const join = async () => { setBusy(true); setJoinNote((await joinWithInvite(email, pw)) ?? ''); setBusy(false); };
  const run = async (f: () => Promise<void>) => { setBusy(true); await f(); setBusy(false); };
  return (
    <div className="gate">
      <div className="gatebox">
        <h1>Sorcery Practice Table</h1>
        <p className="lede">A private table for learning Sorcery: Contested Realm with friends.</p>
        {a.status !== 'in' && invited && <p className="banner invited"><b>You're invited.</b> Enter your email and choose a password (8+ characters), then <b>Join</b>.</p>}
        {a.status === 'in' ? (<>
          <p>Signed in as <b>{a.email}</b>.</p>
          {a.unclaimed
            ? <><p>Nobody administers this table yet. The first account to claim it manages who else gets in.</p><div className="row"><button className="primary" disabled={busy} onClick={() => run(a.claim)}>Make me the administrator</button></div></>
            : <p>This address is not on the access list. The person who runs this table can add it in Settings.</p>}
          <div className="row"><button onClick={() => run(a.loadAccess)} disabled={busy}>Check again</button><button onClick={a.signOut}>Sign out</button></div>
        </>) : (
          invited ? (
          <form onSubmit={(e) => { e.preventDefault(); void join(); }}>
            <label className="field"><span>Email</span><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
            <label className="field"><span>Choose a password</span><input type="password" autoComplete="new-password" minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
            <div className="row"><button className="primary" type="submit" disabled={busy}>{busy ? 'Joining…' : 'Join'}</button></div>
            {joinNote && <p className="banner" role="status">{joinNote}</p>}
            <p className="note">Already have an account? <button type="button" className="link" onClick={() => setInvited(false)}>Sign in</button></p>
          </form>) : (
          <form onSubmit={(e) => { e.preventDefault(); run(() => a.signIn(email, pw)); }}>
            <label className="field"><span>Email</span><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
            <label className="field"><span>Password</span><input type="password" autoComplete="current-password" minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
            <div className="row"><button className="primary" type="submit" disabled={busy}>Sign in</button>
              <button type="button" disabled={busy || !email || pw.length < 8} onClick={() => run(() => a.signUp(email, pw))} data-tip="Uses the email and password above. Passwords need 8 characters.">Create account</button></div>
          </form>)
        )}
        {a.note && <p className="banner" role="status">{a.note}</p>}
        <p className="note">Unofficial fan project, not affiliated with Erik's Curiosa. Free and non-commercial. <a href="privacy.html">Privacy</a> · <a href="terms.html">Terms</a></p>
      </div>
    </div>
  );
}
