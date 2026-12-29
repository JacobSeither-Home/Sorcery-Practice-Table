import { useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { KEYWORD_HELP, RULE_TERMS, codexUrl } from '../engine';
import { useStore } from '../store';
import { useAuth } from '../cloud/cloud';
import { SignIn } from './Auth';
import { Inspector, Table } from './Table';
import { StatusPop, ZoomCard } from './CardFace';
import { VoidBackdrop } from './VoidBackdrop';
import { Decks, Library, Settings, Setup, openSettings } from './Screens';
import { Tracker } from './Tracker';
import { StoryLayer } from './Story';
import { reloadToNewest, useApp } from '../app/pwa';
import { useGamepad } from './gamepad';
import { setEffectFps } from './effectClock';

const NAV = [['play', 'Table'], ['decks', 'Decks'], ['library', <><span className="wide-word">Card library</span><span className="narrow-word">Library</span></>], ['tracker', 'Tracker'], ['settings', 'Settings']] as const;

declare const __BUILD_ID__: string;
/** True once a newer build than this page's has been deployed (version.json beside the app carries the newest build's id). */
function useNewerBuild(): boolean {
  const [newer, setNewer] = useState(false);
  // back from Google's sign-in page: reopen Settings, Cards
  useEffect(() => { try { if (sessionStorage.getItem('drive:return')) { sessionStorage.removeItem('drive:return'); openSettings('cards'); } } catch { /* private mode */ } }, []);
  useEffect(() => {
    if (__BUILD_ID__ === 'dev') return;
    let gone = false;
    const look = async () => { try { const r = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' }); if (!r.ok) return; const j = (await r.json()) as { build?: string }; if (!gone && j.build && j.build !== __BUILD_ID__) setNewer(true); } catch { /* offline: ask again later */ } };
    const seen = () => { if (document.visibilityState === 'visible') void look(); };
    void look(); const iv = window.setInterval(look, 10 * 60 * 1000); document.addEventListener('visibilitychange', seen);
    return () => { gone = true; clearInterval(iv); document.removeEventListener('visibilitychange', seen); };
  }, []);
  return newer;
}

export function App() {
  const newer = useNewerBuild(); const [later, setLater] = useState(false);
  const { ready, view, setView, game, toasts, init, artJob } = useStore();
  const auth = useAuth();
  useGamepad();
  const effectFpsSetting = useStore((s) => s.settings.effectFps ?? 30);
  useEffect(() => { setEffectFps(effectFpsSetting); }, [effectFpsSetting]);
  const pace = useStore((s) => s.settings.pace ?? 1);
  // first visit on a phone browser, or with no card list yet: open the setup steps (Settings, Cards) once
  const platform = useApp((a) => a.platform); const standalone = useApp((a) => a.standalone); const noCards = useStore((s) => !s.apiRaw);
  useEffect(() => {
    if (!ready || !auth.member) return;
    const key = `setup:shown:${standalone ? 'app' : 'web'}`;
    try { if (localStorage.getItem(key) || !((platform !== 'desktop' && !standalone) || noCards)) return; localStorage.setItem(key, '1'); } catch { return; }
    openSettings('cards');
  }, [ready, auth.member]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { init().then(() => useAuth.getState().init()).then(() => {
  }); }, [init, setView]);
  if (!ready || auth.status === 'loading') return <><VoidBackdrop /><div className="boot">Opening the table…</div></>;
  const bar = newer && !later ? (
    <div className="updatebar" role="status">
      <span>The table has been updated. Refresh to get the new version; a game in progress is saved.</span>
      <button className="primary" onClick={() => void reloadToNewest()}>Refresh</button>
      <button className="ghost" onClick={() => setLater(true)} aria-label="Not now">Later</button>
    </div>) : null;
  if (!auth.member) return <><VoidBackdrop />{bar}<SignIn /></>;
  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.3 * pace }}>
      <VoidBackdrop />
      <div className={`app ${view === 'play' && game ? 'ingame' : ''}`} style={{ '--pace': pace } as React.CSSProperties}>
        {bar}
        {view === 'play' && game && (
          <div className="pad-legend" aria-hidden>
            <span><i className="pb a">A</i>Choose</span><span><i className="pb b">B</i>Back</span><span><i className="pb x">X</i>Confirm / End turn</span><span><i className="pb y">Y</i>Card</span><span><i className="pb sh">LB RB</i>Hand</span><span><i className="pb sh">☰</i>Menu</span>
          </div>
        )}
        <header className="topbar">
          <span className="brand"><span className="sigil" aria-hidden>✦</span><span className="full">Sorcery Practice Table</span></span>
          <nav>{NAV.map(([v, n]) => <button key={v} className={view === v ? 'on' : ''} aria-current={view === v ? 'page' : undefined} onClick={() => setView(v)}>{n}{v === 'play' && game && game.state.phase !== 'over' ? <i className="live" /> : null}</button>)}</nav>
          {artJob && <button className="jobchip" onClick={() => openSettings('cards')} data-tip="Open Cards">Loading art. {artJob}</button>}
          <span className="unofficial">Unofficial fan project, not affiliated with Erik's Curiosa</span>
        </header>
        {view === 'play' ? (game ? <Table /> : <Setup />) : view === 'decks' ? <Decks /> : view === 'library' ? <Library /> : view === 'tracker' ? <Tracker /> : <Settings />}
        <StoryLayer />
        <Inspector />
        <ZoomCard />
        <StatusPop />
        <div className="toasts" aria-live="assertive">
          <AnimatePresence>{toasts.map((t) => (
            <motion.div key={t.id} className={`toast ${t.tone}`} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} role={t.tone === 'error' ? 'alert' : undefined}>
              {t.tone === 'error' && <b className="toast-head">Not allowed <button className="iconbtn toast-x" onClick={() => useStore.setState((st) => ({ toasts: st.toasts.filter((x) => x.id !== t.id) }))} aria-label="Close">✕</button></b>}
              <span>{t.text}</span>
              {t.keyword && (KEYWORD_HELP[t.keyword] || RULE_TERMS[t.keyword]) && <span className="toast-rule"><b>The rule — {t.keyword}:</b> {(KEYWORD_HELP[t.keyword] ?? RULE_TERMS[t.keyword]).text} <a href={codexUrl(t.keyword)} target="_blank" rel="noreferrer">Read it in the Codex ↗</a></span>}
            </motion.div>
          ))}</AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}
