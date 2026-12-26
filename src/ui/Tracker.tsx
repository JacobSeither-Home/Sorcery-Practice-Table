// Life and resource tracker for games played with real cards (its own menu entry). Two layouts:
// - "Two players": the screen is split in two along its long side, one half for each player. With "Across the table"
//   each half faces the person at that end, so on a folding phone laid open between two people each has the half
//   nearest to them, the right way up.
// - "Just me": one sheet filling the screen, for a player keeping their own count on their own phone.
// The sheet is kept in this browser only (src/data/tracker.ts).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { CardFace, ElementSign, hoverProps, useInspect } from './CardFace';
import { TRACK_ELEMENTS, loadTracker, saveTracker, track, type Seat, type TrackOp, type Tracker as Sheets } from '../data/tracker';

const EL_NAME = { air: 'Air', earth: 'Earth', fire: 'Fire', water: 'Water' } as const;

/** Keep the screen on while the tracker is open, where the browser allows it. */
function useAwake() {
  useEffect(() => {
    type Lock = { release: () => Promise<void> };
    const nav = navigator as Navigator & { wakeLock?: { request: (k: 'screen') => Promise<Lock> } };
    let lock: Lock | null = null; let gone = false;
    const ask = () => { if (document.visibilityState === 'visible') nav.wakeLock?.request('screen').then((l) => { if (gone) void l.release(); else lock = l; }).catch(() => { /* not allowed or low battery */ }); };
    ask(); document.addEventListener('visibilitychange', ask);
    return () => { gone = true; document.removeEventListener('visibilitychange', ask); void lock?.release().catch(() => undefined); };
  }, []);
}

/** One element's threshold: tap the sign to add one, the minus to take one away. */
function Threshold({ el, value, onStep }: { el: 'air' | 'earth' | 'fire' | 'water'; value: number; onStep: (by: number) => void }) {
  return (
    <div className={`trk-el ${el} ${value ? 'has' : ''}`}>
      <button className="trk-el-less" onClick={() => onStep(-1)} disabled={value <= 0} aria-label={`${EL_NAME[el]} threshold: one less`}>−</button>
      <button className="trk-el-add" onClick={() => onStep(1)} aria-label={`${EL_NAME[el]} threshold ${value}: tap to add one`}>
        <ElementSign el={el} className="trk-sign" /><b>{value}</b><small>{EL_NAME[el]}</small>
      </button>
    </div>
  );
}

function Stepper({ label, value, onStep }: { label: string; value: number; onStep: (by: number) => void }) {
  return (
    <div className="trk-step">
      <button onClick={() => onStep(-1)} disabled={value <= 0} aria-label={`${label}: one less`}>−</button>
      <span className="trk-val"><b>{value}</b><small>{label}</small></span>
      <button onClick={() => onStep(1)} aria-label={`${label}: one more`}>+</button>
    </div>
  );
}

function SeatSheet({ z, i, go }: { z: Seat; i: 0 | 1; go: (op: TrackOp) => void }) {
  const state = z.dead ? 'dead' : z.door ? 'door' : '';
  return (
    <section className={`trk-seat p${i} ${state}`} aria-label={z.name}>
      <input className="trk-name" value={z.name} onChange={(e) => go({ t: 'name', seat: i, name: e.target.value })} aria-label="Player name" maxLength={24} />
      <div className="trk-life">
        <button className="trk-big" onClick={() => go({ t: 'life', seat: i, by: -5 })} disabled={z.door || z.dead} aria-label="Lose 5 life">−5</button>
        <button className="trk-big" onClick={() => go({ t: 'life', seat: i, by: -1 })} disabled={z.door || z.dead} aria-label="Lose 1 life">−1</button>
        <div className="trk-num" aria-live="polite">
          <b>{z.dead ? '✝' : z.life}</b>
          <small>{z.dead ? 'Death blow' : z.door ? "Death's Door" : `Life · max ${z.maxLife}`}</small>
        </div>
        <button className="trk-big" onClick={() => go({ t: 'life', seat: i, by: 1 })} disabled={z.door || z.dead || z.life >= z.maxLife} aria-label="Gain 1 life">+1</button>
        <button className="trk-big" onClick={() => go({ t: 'life', seat: i, by: 5 })} disabled={z.door || z.dead || z.life >= z.maxLife} aria-label="Gain 5 life">+5</button>
      </div>
      {z.door && !z.dead && <button className="trk-blow danger" onClick={() => go({ t: 'deathBlow', seat: i })}>Death blow: the next damage ends the game</button>}
      <div className="trk-row">
        <Stepper label="Mana" value={z.mana} onStep={(by) => go({ t: 'mana', seat: i, by })} />
        <Stepper label="Sites" value={z.sites} onStep={(by) => go({ t: 'sites', seat: i, by })} />
        <button className="trk-turn" onClick={() => go({ t: 'newTurn', seat: i })} data-tip="Start of your turn: mana back up to your number of sites">New turn</button>
      </div>
      <div className="trk-row trk-els">
        {TRACK_ELEMENTS.map((el) => <Threshold key={el} el={el} value={z.th[el]} onStep={(by) => go({ t: 'threshold', seat: i, el, by })} />)}
      </div>
    </section>
  );
}

export function Tracker() {
  const setView = useStore((s) => s.setView);
  const [tr, setTr] = useState<Sheets>(loadTracker);
  const [menu, setMenu] = useState(false);
  const [sure, setSure] = useState(false);
  const [cards, setCards] = useState(false);
  const go = (op: TrackOp) => setTr((t) => track(t, op));
  useEffect(() => { saveTracker(tr); }, [tr]);
  useAwake();
  const { seats, mode, facing } = tr.now;
  return (
    <div className={`tracker ${mode} ${facing}`}>
      {mode === 'duo' && <div className="trk-half far"><div className="trk-turnbox"><SeatSheet z={seats[1]} i={1} go={go} /></div></div>}
      <div className="trk-bar">
        <button onClick={() => go({ t: 'undo' })} disabled={!tr.past.length} aria-label="Undo the last change">↶ Undo</button>
        <button onClick={() => setCards(true)} aria-label="Look up a card">⌕ Cards</button>
        <button onClick={() => { setMenu((m) => !m); setSure(false); }} aria-expanded={menu} aria-label="Tracker options">☰ Options</button>
        <button onClick={() => setView('play')} aria-label="Close the tracker">✕ Close</button>
      </div>
      <div className="trk-half near"><div className="trk-turnbox"><SeatSheet z={seats[0]} i={0} go={go} /></div></div>
      {cards && <CardLookup close={() => setCards(false)} />}
      {menu && (
        <div className="trk-menu" role="dialog" aria-label="Tracker options">
          <h3>Tracker</h3>
          <div className="trk-opt"><span>Layout</span>
            <button className={mode === 'duo' ? 'on' : ''} onClick={() => go({ t: 'mode', mode: 'duo' })}>Two players</button>
            <button className={mode === 'solo' ? 'on' : ''} onClick={() => go({ t: 'mode', mode: 'solo' })}>Just me</button>
          </div>
          {mode === 'duo' && <div className="trk-opt"><span>Seats</span>
            <button className={facing === 'across' ? 'on' : ''} onClick={() => go({ t: 'facing', facing: 'across' })}>Across the table</button>
            <button className={facing === 'same' ? 'on' : ''} onClick={() => go({ t: 'facing', facing: 'same' })}>Same side</button>
          </div>}
          {(mode === 'duo' ? [0, 1] as const : [0] as const).map((i) => (
            <div className="trk-opt" key={i}><span>{seats[i].name}: maximum life</span>
              <button onClick={() => go({ t: 'maxLife', seat: i, by: -1 })} aria-label="Lower maximum life">−</button><b>{seats[i].maxLife}</b><button onClick={() => go({ t: 'maxLife', seat: i, by: 1 })} aria-label="Raise maximum life">+</button>
            </div>
          ))}
          <div className="trk-opt">
            {sure ? <><span>Clear life, mana, sites and threshold?</span><button className="danger" onClick={() => { go({ t: 'newGame' }); setSure(false); setMenu(false); }}>Yes, new game</button><button onClick={() => setSure(false)}>No</button></>
              : <button onClick={() => setSure(true)}>New game</button>}
          </div>
          <p className="note">Kept on this device only. At 0 life a player is on Death's Door: no life gain after that, and the next damage is a death blow (rulebook p11, p32). Healing stops at maximum life (Codex “Healing”).</p>
          <button className="primary" onClick={() => setMenu(false)}>Done</button>
        </div>
      )}
    </div>
  );
}

/** Look a card up while playing with real cards: type part of its name, tap it to open the card viewer (its text, the Codex). The scores stay as they are. */
function CardLookup({ close }: { close: () => void }) {
  const pool = useStore((s) => s.pool);
  const [q, setQ] = useState(''); const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase(); if (!t) return [];
    const all = Object.values(pool).filter((c) => c.source !== 'practice' && c.name.toLowerCase().includes(t));
    return all.sort((a, b) => +!a.name.toLowerCase().startsWith(t) - +!b.name.toLowerCase().startsWith(t) || a.name.localeCompare(b.name)).slice(0, 30);
  }, [pool, q]);
  return (
    <div className="sheet-veil trk-lookup" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Look up a card">
        <header><button className="iconbtn" onClick={close} aria-label="Close">✕</button><h2>Look up a card</h2></header>
        <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Card name" aria-label="Card name" enterKeyHint="search" />
        <div className="lookup-hits">{hits.map((c) => (
          <button key={c.id} className="lookup-hit" onClick={() => useInspect.getState().open(c)} {...hoverProps(c, undefined, () => useInspect.getState().open(c, { details: true }))}>
            <CardFace card={c} size="xs" /><span><b>{c.name}</b><small>{c.typeline || c.type}</small></span>
          </button>
        ))}</div>
        {q.trim() && !hits.length && <p className="note">No card by that name in the card list.</p>}
        {!q.trim() && <p className="note">Tap a card to read it full size, with its current text and links to the Codex.</p>}
      </div>
    </div>
  );
}
