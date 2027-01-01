import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { type CardDef, type DeckList, ELEMENTS, GLOSSARY, GLOSSARY_SOURCE, glossaryParts } from '../engine';
import { useArt, useStore } from '../store';

/** Which card the pointer is over; the right rail shows it large. */
/** stack: a unit and the cards filed behind it (the artifacts it carries), to look through one by one */
/** tokens: the status tokens lying on that card (a disabled unit, a silenced site), shown on top of it in the viewer */
export const useHover = create<{ card: CardDef | null; stack?: CardDef[]; tokens?: ZoomToken[]; set: (c: CardDef | null, stack?: CardDef[], tokens?: ZoomToken[]) => void }>((set) => ({ card: null, set: (card, stack, tokens) => set({ card, stack, tokens }) }));
/** The card shown enlarged beside whatever the mouse is resting on. */
/** A status token to lay on the enlarged card: its art (a synced status image or token card) when there is some, else a drawn marker. */
export type ZoomToken = { name: string; id: string; tag: string; text?: string };
export const useZoom = create<{ card: CardDef | null; rect: DOMRect | null; el?: Element | null; tokens?: ZoomToken[]; stack?: CardDef[] }>(() => ({ card: null, rect: null }));
/** seconds the pointer rests on a card before its large copy appears, unless changed in Settings (Table, Enlarge on hover) */
export const HOVER_ZOOM = 0.4;
let zoomTimer = 0; let lastTouch = 0;
export const clearZoom = () => { clearTimeout(zoomTimer); if (useZoom.getState().card) useZoom.setState({ card: null, rect: null, el: null, tokens: undefined, stack: undefined }); };
/** While something is being dragged across the board, passing over cards doesn't enlarge them. */
let zoomHeld = false;
export const holdZoom = (on: boolean) => { zoomHeld = on; if (on) clearZoom(); };
function startZoom(card: CardDef, el: Element, tokens?: ZoomToken[], stack?: CardDef[]) {
  clearTimeout(zoomTimer);
  if (zoomHeld) return;
  if (Date.now() - lastTouch < 900) return; // a finger, not a cursor: long-press opens the inspector instead
  const wait = useStore.getState().settings.hoverZoom ?? HOVER_ZOOM;
  if (wait <= 0) return;
  zoomTimer = window.setTimeout(() => { if (el.isConnected) useZoom.setState({ card, rect: el.getBoundingClientRect(), el, tokens, stack }); }, wait * 1000);
}
/** The card opened large in the inspector sheet (long-press on touch, right-click with a mouse). */
export interface InspectOpts { /** open on its rules, art and Codex part (a long press) rather than on the card itself (a tap) */ details?: boolean;
  /** which picture choice it offers: the card's default ('card', the Library) or a deck's own (the deck builder); none on the table */ art?: 'card' | { deck: DeckList; pick: (variant: string) => void };
  /** a unit and the cards filed behind it: the viewer can step through them */ stack?: CardDef[];
  /** the status tokens lying on the card, laid on top of it in the viewer */ tokens?: ZoomToken[];
  /** the list the card was opened from (the Card library's search results): the viewer steps through it with a sideways swipe, the arrow keys or its Previous/Next buttons */ browse?: CardDef[] }
export const useInspect = create<{ card: CardDef | null; opts: InspectOpts; open: (c: CardDef | null, opts?: InspectOpts) => void }>((set) => ({ card: null, opts: {}, open: (card, opts = {}) => set({ card, opts }) }));
/** true while the table's right-hand card viewer is on screen: the card a right-click opens is shown there instead of in a sheet */
export const useRailHost = create<{ on: boolean }>(() => ({ on: false }));

// One long-press at a time. The innermost element under the finger claims it (a unit inside a site cell).
let lp: { timer: number; x: number; y: number } | null = null;
const cancelLp = () => { if (lp) { clearTimeout(lp.timer); lp = null; } };
/** After a long-press opens the inspector, swallow the click that the same touch produces. */
function swallowNextClick() {
  const stop = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
  addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => removeEventListener('click', stop, { capture: true }), 700);
}
type Claimed = Event & { __lp?: boolean };

/** Mouse hover and touch long-press for a card. onLong replaces what a long press (and a right-click) opens: by default the card viewer.
 *  stack: the unit and the cards filed behind it, when this card is one of them; the previews then let you step through them. */
/*  mouseToo: false keeps a right-click on the card viewer, so onLong answers only a touch long press. */
export const hoverProps = (card: CardDef | undefined, tokens?: ZoomToken[], onLong?: () => void, stack?: CardDef[], mouseToo = true) => ({
  onMouseEnter: (e: React.MouseEvent) => { if (card) { useHover.getState().set(card, stack, tokens); startZoom(card, e.currentTarget, tokens, stack); } },
  onMouseLeave: clearZoom,
  onFocus: () => card && useHover.getState().set(card, stack, tokens),
  onPointerDown: (e: React.PointerEvent) => {
    clearZoom(); // pressing (to drag or click) puts the enlarged card away
    if (e.pointerType !== 'mouse') lastTouch = Date.now();
    if (!card || e.pointerType === 'mouse' || (e.nativeEvent as Claimed).__lp) return;
    (e.nativeEvent as Claimed).__lp = true;
    useHover.getState().set(card, stack, tokens); // a tap also updates the side preview on tablets
    cancelLp();
    lp = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => { lp = null; swallowNextClick(); navigator.vibrate?.(12); if (onLong) onLong(); else useInspect.getState().open(card, inspectOpts(stack, tokens)); }, 480) };
  },
  onPointerMove: (e: React.PointerEvent) => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) cancelLp(); },
  onPointerUp: cancelLp, onPointerCancel: cancelLp,
  onContextMenu: (e: React.MouseEvent) => { if (!card || e.defaultPrevented) return; e.preventDefault(); if ((e.nativeEvent as PointerEvent).pointerType !== 'touch') { if (onLong && mouseToo) onLong(); else useInspect.getState().open(card, inspectOpts(stack, tokens)); } },
});
const inspectOpts = (stack?: CardDef[], tokens?: ZoomToken[]): InspectOpts | undefined => (stack || tokens?.length ? { ...(stack ? { stack } : {}), ...(tokens?.length ? { tokens } : {}) } : undefined);

export function mainElement(c: CardDef): string {
  const e = ELEMENTS.filter((x) => c.thresholds[x] > 0);
  return e.length === 1 ? e[0] : e.length > 1 ? 'multi' : 'none';
}
/** The classical alchemical signs for the four elements, drawn as plain triangles: fire points up, water points down,
 *  air and earth are the same two with a bar across. Drawn here, not taken from the cards' artwork. */
export function ElementSign({ el, className = '' }: { el: 'air' | 'earth' | 'fire' | 'water'; className?: string }) {
  const up = el === 'fire' || el === 'air'; const bar = el === 'air' || el === 'earth';
  return (
    <svg className={`elsign ${el} ${className}`} viewBox="0 0 24 24" role="img" aria-label={el} focusable="false">
      <path d={up ? 'M12 3.5 21.5 20.5H2.5Z' : 'M12 20.5 2.5 3.5H21.5Z'} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />
      {bar && <path d={up ? 'M5.2 13.2H18.8' : 'M5.2 10.8H18.8'} stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />}
    </svg>
  );
}
export function Pips({ t }: { t: CardDef['thresholds'] }) {
  return <span className="pips">{ELEMENTS.flatMap((e) => Array.from({ length: t[e] }, (_, i) => <ElementSign key={e + i} el={e} />))}</span>;
}
const SYM: Record<string, 'air' | 'earth' | 'fire' | 'water'> = { A: 'air', E: 'earth', F: 'fire', W: 'water' };
/** Card text with its symbols drawn: (A) (E) (F) (W) as element signs, (1) / ① as a mana number. */
export function RulesText({ text }: { text: string }) {
  const parts = text.replace(/\r/g, '').split(/(\([AEFW]\)|\(\d+\)|\(X\)|[\u2460-\u2473])/g);
  return <>{parts.map((p, i) => {
    let m: RegExpMatchArray | null;
    if ((m = p.match(/^\(([AEFW])\)$/))) return <ElementSign key={i} el={SYM[m[1]]} className="inline" />;
    if ((m = p.match(/^\((\d+|X)\)$/))) return <span key={i} className="manasym">{m[1]}</span>;
    if (/^[\u2460-\u2473]$/.test(p)) return <span key={i} className="manasym">{p.charCodeAt(0) - 0x245f}</span>;
    return <span key={i}>{p}</span>;
  })}</>;
}

/** A card's rules text with its rule words (from the rulebook glossary) tappable: a tap shows a short explanation
 *  under the text, a second tap on the same word closes it, a tap on another word switches to it. */
export function GlossaryRules({ card }: { card: CardDef }) {
  const [open, setOpen] = useState<string | null>(null);
  const text = card.rules.replace(/\r/g, '');
  const g = open ? GLOSSARY[open] : null;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [open]);
  return (<>
    <p className="rules">{glossaryParts(text, [card.name]).map((p, i) => typeof p === 'string' ? <RulesText key={i} text={p} />
      : <button key={i} type="button" className={`gloss ${open === p.term ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); setOpen(open === p.term ? null : p.term); }} aria-expanded={open === p.term} aria-label={`${p.word}: what it means`}>{p.word}</button>)}</p>
    {g && open && <div ref={box} className="gloss-box" role="note" aria-live="polite">
      <b>{open}</b> {g.text}
      <small>{g.page ? `${GLOSSARY_SOURCE}, p. ${g.page}` : null}{g.page && g.codex ? ' · ' : null}{g.codex ? <a href={g.codex} target="_blank" rel="noreferrer">Codex ↗</a> : null}</small>
    </div>}
  </>);
}

/** A card. Shows the user's locally synced art when there is some; otherwise a drawn stand-in laid out like a printed card:
 *  cost and threshold at the top left, power at the top right, a picture window, then the name, type line and text.
 *  The stand-in is tinted by element, or by card type when the card has no element. */
export function CardFace({ card, size = 'md' }: { card: CardDef; size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' }) {
  const art = useArt(card.id);
  const wide = card.type === 'Site';
  if (art) return <div className={`card ${size} art ${wide ? 'wide' : ''}`}><img src={art} alt={card.name} draggable={false} /></div>;
  const el = mainElement(card); const signs = ELEMENTS.filter((e) => card.thresholds[e] > 0);
  const power = card.type === 'Minion' || card.type === 'Avatar' ? (card.attack === card.defense ? `${card.attack}` : `${card.attack}/${card.defense}`) : '';
  return (
    <div className={`card ${size} frame el-${el} t-${card.type.toLowerCase()} ${wide ? 'wide' : ''}`}>
      <div className="cf-head">
        {card.type !== 'Site' && card.type !== 'Avatar' && <span className="cost" aria-label={`Cost ${card.cost}`}>{card.cost}</span>}
        <Pips t={card.thresholds} />
        <span className="cf-gap" />
        {card.type === 'Avatar' && <span className="cf-life" aria-label={`Life ${card.life}`}>♥{card.life}</span>}
        {power && <span className="cf-power" aria-label={`Power ${power}`}>{power}</span>}
      </div>
      <div className="cf-art" aria-hidden>{signs.length === 1 ? <ElementSign el={signs[0]} /> : <span>{card.type}</span>}</div>
      <div className="cf-box">
        <div className="card-name">{card.name}</div>
        {size !== 'xs' && <div className="card-type">{card.typeline || card.type}{card.subtypes.length && !(card.typeline ?? '').includes(card.subtypes[0]) ? ` — ${card.subtypes.join(' ')}` : ''}</div>}
        {(size === 'md' || size === 'lg' || size === 'xl') && card.rules && <div className="card-rules"><RulesText text={card.rules} /></div>}
      </div>
    </div>
  );
}

/** Enlarged card that appears next to the hovered card, on the board, in hand, and in the card grids. */
export function ZoomCard() {
  const { card, rect, el, tokens, stack } = useZoom();
  // The card under the pointer can vanish without a mouseleave (a dialog closes, a card is played): put the enlarged card away then too.
  useEffect(() => {
    if (!el) return;
    const check = () => { if (!el.isConnected || !el.matches(':hover')) clearZoom(); };
    addEventListener('pointermove', check, { passive: true }); addEventListener('pointerdown', check, { passive: true });
    return () => { removeEventListener('pointermove', check); removeEventListener('pointerdown', check); };
  }, [el]);
  if (!card || !rect) return null;
  const wide = card.type === 'Site';
  // As large as the window allows (up to about printed-card size on a desktop screen), so the printed text on the art is readable.
  const behind = stack && stack.length > 1 && stack.includes(card) ? stack.filter((c, i) => i !== stack.indexOf(card)) : [];
  const room = innerHeight - 24 - (behind.length ? 40 + behind.length * 14 : 0); // the cards filed behind stick out above it, the hint sits below
  const W = Math.min(wide ? 680 : 480, innerWidth - 24 - behind.length * 22, wide ? room * 7 / 5 : room * 5 / 7), H = wide ? W * 5 / 7 : W * 7 / 5, gap = 14;
  let left = rect.right + gap;
  if (left + W > innerWidth - 8) left = rect.left - gap - W;                       // no room on the right: go left
  if (left < 8) left = Math.max(8, Math.min(innerWidth - W - 8, rect.left + rect.width / 2 - W / 2)); // neither side: centre it above or below
  let top = rect.top + rect.height / 2 - H / 2;
  if (left < rect.right && left + W > rect.left) top = rect.top - gap - H > 8 ? rect.top - gap - H : rect.bottom + gap; // overlapping column: sit above, else below
  top = Math.max(8 + behind.length * 14, Math.min(innerHeight - H - 8 - (behind.length ? 34 : 0), top));
  return (
    <div className="zoomcard" style={{ left, top, ['--zw' as string]: `${wide ? W / 1.4 : W}px` }} aria-hidden>
      {behind.slice().reverse().map((c, k) => <div key={c.id + k} className="zoomback" style={{ ['--k' as string]: behind.length - k }}><CardFace card={c} size="xl" /></div>)}
      <CardFace card={card} size="xl" />
      {behind.length > 0 && <p className="zoomstack-hint">{stack![0] === card ? `Carrying ${behind.map((c) => c.name).join(', ')}` : `Carried by ${stack![0].name}`}. {matchMedia('(any-hover: hover)').matches ? 'Right-click' : 'Long-press'} to look through the stack.</p>}
      {tokens?.length ? <TokenLayer tokens={tokens} w={wide ? 0.25 : 0.36} /> : null}
    </div>
  );
}
/** The status tokens lying on a card, laid on top of it like markers set on a real card. It covers the card's width; w: one token's share of that width. */
export function TokenLayer({ tokens, w = 0.42 }: { tokens: ZoomToken[]; w?: number }) {
  return <div className="zoomtokens" style={{ ['--tw' as string]: `${(w * 100).toFixed(1)}%` }} aria-label={`On it: ${tokens.map((t) => t.name).join(', ')}`}>{tokens.map((t, i) => <PlacedToken key={t.name} t={t} i={i} n={tokens.length} />)}</div>;
}
/** One status token lying on the card, slightly turned, fanned out from the others. */
function PlacedToken({ t, i, n }: { t: ZoomToken; i: number; n: number }) {
  const spread = n > 1 ? (i - (n - 1) / 2) : 0;
  const style = { ['--tx' as string]: spread * 0.62, ['--rot' as string]: `${((i * 37) % 17) - 8 + spread * 4}deg`, ['--ty' as string]: Math.abs(spread) * 0.08 };
  return <div className="ptoken" style={style}><StatusTokenCard t={t} /></div>;
}
/** The class that colours a status: its tag on the board and its token card. */
export const statusClass = (name: string) => 'st-' + name.split(' ')[0].toLowerCase().replace(/[^a-z]/g, '');
/** A status token card: its art (a synced status image, or a token card such as Lance) when there is some,
 *  else a drawn token card in the status's colour with its letter and what it does. Sized by its container's width. */
export function StatusTokenCard({ t }: { t: ZoomToken }) {
  const art = useStore((s) => s.art[t.id]);
  if (art) return <div className="stcard art"><img src={art} alt={t.name} /></div>;
  const text = t.text ?? STATUSES[t.name]?.text;
  return (
    <div className={`stcard drawn ${statusClass(t.name)}`} role="img" aria-label={`${t.name} token`}>
      <b className="stc-name">{t.name}</b>
      <span className="stc-mark" aria-hidden><span>{t.tag}</span></span>
      {text && <p className="stc-text">{text}</p>}
      <small className="stc-type">Status token</small>
    </div>
  );
}

// ---- status tags on units ----
/** Conditions a unit can be under. Each gets a small tag on its card on the board; hovering the tag shows the status card above the unit. */
export const STATUSES: Record<string, { tag: string; text: string }> = {
  Airborne: { tag: '▲', text: 'In the air above the site. See the Codex entry for Airborne for what can reach it.' },
  Burrowed: { tag: '▼', text: 'Underground, beneath this land site, in a different region from units on the surface.' },
  Submerged: { tag: '≈', text: 'Underwater, beneath this water site, in a different region from units on the surface.' },
  Ward: { tag: 'W', text: 'The first damage, destruction or enemy targeting breaks the Ward instead of affecting this unit.' },
  Stealth: { tag: 'S', text: 'Cannot be targeted by enemy spells, intercepted, defended against or shot. Lost once it strikes.' },
  Disabled: { tag: 'D', text: 'Loses its abilities, does not strike, and cannot act.' },
  Lance: { tag: 'L', text: "Its next strike against units deals +1 damage and strikes first, then the Lance breaks." },
  'Entered this turn': { tag: 'z', text: 'Summoning sickness: it cannot tap (move, attack, use abilities) until your next turn.' },
  "Won't untap": { tag: '⏸', text: 'It skips its next untap.' },
  Controlled: { tag: '⇄', text: 'An effect has changed who controls this unit.' },
  Silenced: { tag: 'Ø', text: 'Its printed abilities don\'t work for now.' },
  Flooded: { tag: '~', text: 'Made a water site by an effect, on top of what it already is.' },
  Frozen: { tag: '❄', text: 'Frozen: its abilities don\'t work while the unit that froze it stays in the realm.' },
};
/** Pretend cards for the statuses, so that a status image in the art zips (for example "ward.png") is cached and shown. */
export const STATUS_CARDS: CardDef[] = Object.keys(STATUSES).filter((n) => /^[A-Z][a-z]+$/.test(n)).map((name) => ({
  id: 'status:' + name.toLowerCase(), name, slug: name.toLowerCase(), type: 'Artifact', rarity: null, rules: STATUSES[name].text, cost: 0, attack: 0, defense: 0, life: 0,
  thresholds: { air: 0, earth: 0, fire: 0, water: 0 }, subtypes: [], keywords: [], movement: 0, ranged: 0, typeline: 'Status', printings: [], source: 'custom', effects: [],
} as unknown as CardDef));
export const useStatusPop = create<{ name: string; text: string; card?: CardDef; rect: DOMRect } | null>(() => null);
/** The status card, shown above the unit while one of its tags is hovered. */
export function StatusPop() {
  const pop = useStatusPop();
  const art = useArt(pop ? pop.card?.id ?? 'status:' + pop.name.toLowerCase() : undefined);
  if (!pop) return null;
  const W = 190, H = W * 1.4;
  const left = Math.max(8, Math.min(innerWidth - W - 8, pop.rect.left + pop.rect.width / 2 - W / 2));
  const top = pop.rect.top - H - 10 > 8 ? pop.rect.top - H - 10 : pop.rect.bottom + 10;
  return (
    <div className="statuspop" style={{ left, top, width: W, ['--zw' as string]: `${W}px` }} aria-hidden>
      {art ? <div className="card xl art"><img src={art} alt="" /></div> : pop.card ? <CardFace card={pop.card} size="xl" />
        : <StatusTokenCard t={{ name: pop.name, id: 'status:' + pop.name.toLowerCase(), tag: STATUSES[pop.name]?.tag ?? pop.name.slice(0, 2), text: pop.text }} />}
    </div>
  );
}

/** Step through a unit and the cards filed behind it. Returns the card to show, the strip that picks it (null without a stack), and a step function. */
export function useStack(card: CardDef | null, stack?: CardDef[], keys?: boolean): [CardDef | null, React.ReactNode, (d: number) => void] {
  const [st, setSt] = useState<{ of?: CardDef[]; at?: CardDef | null; i: number }>({ i: 0 });
  const live = !!card && !!stack && stack.length > 1 && stack.includes(card);
  const i = !live ? 0 : st.of === stack && st.at === card ? st.i : stack!.indexOf(card!);
  const go = (n: number) => { if (live) setSt({ of: stack, at: card, i: (n + stack!.length) % stack!.length }); };
  const step = (d: number) => go(i + d);
  useEffect(() => {
    if (!live || !keys) return;
    const k = (e: KeyboardEvent) => { if ((e.target as Element)?.closest?.('input, textarea, select')) return; if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); go(i + (e.key === 'ArrowLeft' ? -1 : 1)); } };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  });
  if (!live) return [card, null, step];
  return [stack![i], <StackNav key="stack" stack={stack!} i={i} go={go} />, step];
}
/** A row of small cards: the unit first, then what it carries, filed behind it. */
function StackNav({ stack, i, go }: { stack: CardDef[]; i: number; go: (n: number) => void }) {
  const n = stack.length;
  return (
    <div className="stacknav" role="group" aria-label={`${stack[0].name} and the cards it carries`}>
      <div className="sn-row">
        <button className="sn-step" onClick={() => go(i - 1)} aria-label="Previous card in the stack">‹</button>
        {stack.map((c, k) => <StackThumb key={c.id + k} card={c} on={k === i} lead={k === 0} onClick={() => go(k)} />)}
        <button className="sn-step" onClick={() => go(i + 1)} aria-label="Next card in the stack">›</button>
      </div>
      <small>{i === 0 ? `Carrying ${n - 1} ${n - 1 === 1 ? 'card' : 'cards'}` : `Carried by ${stack[0].name}`} · {i + 1} of {n}</small>
    </div>
  );
}
function StackThumb({ card, on, lead, onClick }: { card: CardDef; on: boolean; lead: boolean; onClick: () => void }) {
  const art = useArt(card.id);
  return <button className={`sn-card ${on ? 'on' : ''} ${lead ? 'lead' : ''}`} onClick={onClick} aria-pressed={on} aria-label={card.name} title={card.name}>
    {art ? <img src={art} alt="" draggable={false} /> : <span>{card.name}</span>}
  </button>;
}
