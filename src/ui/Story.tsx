// The story tutorial on screen: the scene for each lesson, one-time asides, the goal of the lesson in hand, and the
// ending. The lessons, goals and the rival's script live in ../tutorial/dojo.
import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { decider, codexUrl } from '../engine';
import { type Game, useStore } from '../store';
import { ASIDES, CAST, EPILOGUE, LESSONS, type Line, dojoDecks } from '../tutorial/dojo';

function Crest({ who }: { who: Line['who'] }) {
  const c = CAST[who];
  return <span className={`crest el-${c.el}`} aria-hidden><span>{c.name.replace('Magister ', '')[0]}</span></span>;
}
/** Words appear as if spoken; a tap shows the whole line at once. */
function Spoken({ text, onDone }: { text: string; onDone: (done: boolean) => void }) {
  const pace = useStore((s) => s.settings.pace ?? 1); const reduce = useStore((s) => s.settings.reduceMotion);
  const [n, setN] = useState(reduce ? text.length : 0);
  useEffect(() => { setN(reduce ? text.length : 0); }, [text, reduce]);
  useEffect(() => {
    onDone(n >= text.length);
    if (n >= text.length) return;
    const id = window.setTimeout(() => setN((x) => Math.min(text.length, x + 2)), 22 * pace);
    return () => clearTimeout(id);
  }, [n, text, pace, onDone]);
  return <span className="spoken" onClick={() => setN(text.length)}>{text.slice(0, n)}<span className="unsaid">{text.slice(n)}</span></span>;
}
function Terms({ terms }: { terms: string[] }) {
  if (!terms.length) return null;
  return <span className="story-terms">{terms.map((t) => <a key={t} href={codexUrl(t)} target="_blank" rel="noreferrer">{t}</a>)}</span>;
}

/** A run of spoken lines, read one at a time; `end` runs after the last. */
function Scene({ title, lines, terms, end, endLabel, extra }: { title?: string; lines: Line[]; terms: string[]; end: () => void; endLabel: string; extra?: React.ReactNode }) {
  const [i, setI] = useState(0); const [said, setSaid] = useState(false);
  const key = useMemo(() => lines.map((l) => l.text).join('|'), [lines]);
  useEffect(() => { setI(0); }, [key]);
  const line = lines[Math.min(i, lines.length - 1)];
  const last = i >= lines.length - 1;
  const next = () => { if (!said) return; if (last) end(); else setI(i + 1); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.key === 'Enter' || e.key === ' ') && !(e.target as HTMLElement | null)?.closest('input, textarea, select, button')) { e.preventDefault(); next(); } };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  });
  return (
    <motion.div className={`story-scene who-${line.who}`} role="dialog" aria-label={title ?? CAST[line.who].name}
      initial={{ opacity: 0, y: -14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
      {title && <div className="story-title">{title}</div>}
      <div className="story-line">
        <Crest who={line.who} />
        <div className="story-words">
          <b className="story-who">{CAST[line.who].name}<small>{CAST[line.who].role}</small></b>
          <Spoken text={line.text} onDone={setSaid} />
        </div>
      </div>
      <div className="story-foot">
        <span className="story-dots" aria-hidden>{lines.map((_, k) => <i key={k} className={k <= i ? 'on' : ''} />)}</span>
        {last && <Terms terms={terms} />}
        {extra}
        <button className={last ? 'primary' : ''} disabled={!said} onClick={next}>{last ? endLabel : 'Next'}</button>
      </div>
    </motion.div>
  );
}

export function StoryLayer() {
  const g = useStore((s) => s.game); const view = useStore((s) => s.view);
  const tutorialRead = useStore((s) => s.tutorialRead); const asideRead = useStore((s) => s.asideRead); const startTutorial = useStore((s) => s.startTutorial);
  const aiThinking = useStore((s) => s.aiThinking);
  const t = g?.tutorial;
  if (!g || !t || view !== 'play') return null;
  const s = g.state; const L = LESSONS[Math.min(t.lesson, LESSONS.length - 1)];
  const mine = s.phase !== 'over' && decider(s) === g.local && !aiThinking && !s.pending; // a lesson waits until an open choice (a split strike, defenders) is made, so it never covers that choice's buttons
  let body: React.ReactNode = null;
  if (s.phase === 'over') {
    const won = s.winner === g.local;
    body = <Scene key="end" title={won ? 'Victory in the Circle' : 'The Firedancer Wins'} lines={EPILOGUE[won ? 'won' : 'lost']} terms={[]} endLabel="Leave the circle"
      end={() => { useStore.getState().leave(); useStore.setState({ game: null }); }} extra={<button onClick={startTutorial}>Duel again</button>} />;
  } else if (t.asides.length && !s.pending) {
    const a = ASIDES[t.asides[0]];
    body = <Scene key={`a-${a.id}`} lines={a.lines} terms={a.terms} endLabel="Continue" end={asideRead} />;
  } else if (t.scene && mine && t.lesson < LESSONS.length) {
    body = <Scene key={`l-${L.id}`} title={L.title} lines={L.lines} terms={L.terms} endLabel={L.goal.k === 'none' ? 'Begin' : 'To the circle'} end={tutorialRead} />;
  }
  return <div className="story-layer"><AnimatePresence mode="wait">{body}</AnimatePresence></div>;
}

/** The open lesson's goal, shown in the turn bar in place of the table's own hint. */
export const hasLessonGoal = (g: Game | null) => { const t = g?.tutorial; return !!g && !!t && !t.scene && t.lesson < LESSONS.length && g.state.phase !== 'over' && !!LESSONS[t.lesson].hint; };
export function LessonGoal() {
  const g = useStore((s) => s.game);
  if (!hasLessonGoal(g)) return null;
  const L = LESSONS[g!.tutorial!.lesson];
  const replay = () => { const now = useStore.getState().game; if (now?.tutorial) useStore.setState({ game: { ...now, tutorial: { ...now.tutorial, scene: true } } }); };
  return (
    <span className="story-goal">
      <span className="story-goal-title">{L.title}</span>
      <span className="story-goal-hint">{L.hint}</span>
      <button className="iconbtn" onClick={replay} aria-label="Hear the lesson again" data-tip="Hear the lesson again">↺</button>
    </span>
  );
}

/** The way into the story from the setup screen. */
export function StoryEntry() {
  const pool = useStore((s) => s.pool); const startTutorial = useStore((s) => s.startTutorial); const setView = useStore((s) => s.setView);
  const { missing } = useMemo(() => dojoDecks(pool), [pool]);
  return (
    <section className="panel story-entry">
      <div className="story-entry-crests" aria-hidden><Crest who="you" /><Crest who="tamsin" /></div>
      <div>
        <h2>The Sparring Circle</h2>
        <p>Two apprentices of the mage school, Air against Fire, duel in the dojo while their Magister teaches the game one rule at a time.</p>
        {missing.length ? <p className="note">Needs the Beta Sparkmage and Flamecaller cards. <button className="link" onClick={() => { try { sessionStorage.setItem('settings:tab', 'cards'); } catch { /* private mode */ } setView('settings'); }}>Get the card list in Settings</button></p> : null}
      </div>
      <button className="primary big" disabled={!!missing.length} onClick={startTutorial}>Enter the circle</button>
    </section>
  );
}
