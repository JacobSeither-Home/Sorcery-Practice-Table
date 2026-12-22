import { useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { type GameState, type PlayerId } from '../../engine';
import { useStore } from '../../store';
import { CardFace, mainElement } from '../CardFace';
import { reveals } from './events';

interface Shown { key: number; card: string; p: PlayerId; c: number | null; delay: number }
let revealN = 0;

/**
 * The other sorcerer's card, held up for a moment over their side of the realm and then sent to where it went,
 * the way a player shows a card across a table before it takes effect.
 * `at(c)` gives a square's centre as percentages of the realm's width and height.
 */
export function Reveal({ s, viewer, near, at }: { s: GameState; viewer: PlayerId; near: PlayerId; at: (c: number) => [number, number] }) {
  const prev = useRef(s);
  const next = useRef(0); // when the next card may be held up, so several in a row take turns
  const [shown, setShown] = useState<Shown[]>([]);
  const settings = useStore((x) => x.settings);
  const P = settings.pace ?? 1;
  const still = settings.reduceMotion || (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const dur = 2.1 * P;

  useLayoutEffect(() => {
    const p = prev.current; prev.current = s;
    const fresh = reveals(p, s, viewer); if (!fresh.length) return;
    const now = performance.now() / 1000;
    const add = fresh.map((r) => { const start = Math.max(now, next.current); next.current = start + 0.8 * P; return { key: ++revealN, ...r, delay: start - now }; });
    setShown((old) => [...old, ...add].slice(-4));
    for (const a of add) window.setTimeout(() => setShown((old) => old.filter((x) => x.key !== a.key)), (a.delay + dur) * 1000 + 100);
  }, [s]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="reveal-layer" aria-hidden>
      {shown.map((r) => {
        const d = s.cards[r.card]; if (!d) return null;
        const top = r.p === near ? 72 : 28; const left = 50;
        const [ex, ey] = r.c != null ? at(r.c) : [left, r.p === near ? 108 : -8];
        const from = r.p === near ? 112 : -12;
        return (
          <motion.div key={r.key} className={`reveal el-${mainElement(d)}`}
            initial={{ left: `${left}%`, top: `${still ? top : from}%`, scale: 0.6, opacity: 0 }}
            animate={still
              ? { opacity: [0, 1, 1, 0], scale: 1 }
              : { left: [`${left}%`, `${left}%`, `${left}%`, `${ex}%`], top: [`${from}%`, `${top}%`, `${top}%`, `${ey}%`], scale: [0.6, 1, 1, 0.18], opacity: [0, 1, 1, 0], rotate: [r.p === near ? 6 : -6, 0, 0, 0] }}
            transition={{ duration: dur, delay: r.delay, times: [0, 0.2, 0.72, 1], ease: 'easeInOut' }}>
            <div className="reveal-in"><CardFace card={d} size="lg" /></div>
          </motion.div>
        );
      })}
    </div>
  );
}
