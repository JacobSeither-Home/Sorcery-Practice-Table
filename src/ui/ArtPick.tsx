// Choosing a card's picture: its default (Library) or the one a deck shows (deck builder). The images stay on each device.
import { useEffect, useMemo, useState } from 'react';
import type { CardDef, DeckList } from '../engine';
import { useStore } from '../store';
import { officialPrintSet } from '../data/officialDecks';
import { deckVariant, defaultVariant, distinctArt, orderVariants, variantLabel } from '../data/artSync';

/** Every picture of a card on this device, in default order, with a thumbnail URL for each. */
export function useVariantThumbs(card: CardDef) {
  const variants = useStore((s) => s.artVariants[card.id]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const ordered = useMemo(() => orderVariants(card, variants ?? []), [card, variants]);
  useEffect(() => {
    let live = true; const made: string[] = [];
    (async () => { const out: Record<string, string> = {}; for (const v of ordered) { const b = await useStore.getState().artBlob(card.id, v); if (b) { out[v] = URL.createObjectURL(b); made.push(out[v]); } } if (live) setUrls(out); })();
    return () => { live = false; made.forEach((u) => URL.revokeObjectURL(u)); };
  }, [card.id, ordered]);
  return { variants, ordered, urls };
}

/** The deck builder's art choice for one card: which of its pictures on this device this deck shows. */
export function DeckArtPick({ card, deck, onPick, compact }: { card: CardDef; deck: DeckList; onPick: (variant: string) => void; compact?: boolean }) {
  const { ordered, urls } = useVariantThumbs(card); const choice = useStore((s) => s.settings.artChoice?.[card.id]);
  const printSet = deck.printSet ?? officialPrintSet(deck.name);
  const fallback = defaultVariant(card, ordered, choice);
  const precon = printSet ? deckVariant(card, ordered, { printSet }) : undefined;
  const current = deckVariant(card, ordered, { art: deck.art, printSet }) ?? fallback;
  const shown = distinctArt(card, ordered, [current, precon, fallback]);
  const note = (v: string) => (v === precon ? ' (this precon\'s printing)' : v === fallback ? ' (default)' : '');
  return (
    <div className="deckart">
      <div className="artpick">{shown.map((v) => (
        <button key={v} className={`${v === current ? 'on' : ''} ${card.type === 'Site' ? 'wide' : ''}`} onClick={() => onPick(v)} data-tip={variantLabel(card, v) + note(v)} aria-pressed={v === current} aria-label={variantLabel(card, v) + note(v)}>
          {urls[v] ? <img src={urls[v]} alt="" /> : <span>…</span>}
        </button>
      ))}</div>
      {compact ? <p className="note">{current ? `${variantLabel(card, current)}${note(current)}` : ''}</p> : <p className="note">{current ? `${variantLabel(card, current)}${note(current)}. ` : ""}Used for this card in this deck, in the builder and in games. Only the choice is saved with the deck; the pictures stay on each device.</p>}
    </div>
  );
}

export function ArtChooser({ card, compact }: { card: CardDef; compact?: boolean }) {
  const choice = useStore((s) => s.settings.artChoice?.[card.id]); const chooseArt = useStore((s) => s.chooseArt);
  const { variants, ordered, urls } = useVariantThumbs(card);
  if (!variants?.length) return <p className="note">No art cached for this card on this device.</p>;
  if (variants.length === 1) return null;
  const current = ordered.includes(choice ?? '') ? choice : ordered[0];
  const shown = distinctArt(card, ordered, [current]);
  if (shown.length < 2) return null;
  return (<>
    <h3>{compact ? 'Art' : `Art (${shown.length} pictures)`}</h3>
    <div className="artpick">{shown.map((v) => (
      <button key={v} className={`${v === current ? 'on' : ''} ${card.type === 'Site' ? 'wide' : ''}`} onClick={() => chooseArt(card.id, v)} data-tip={variantLabel(card, v) + (v === ordered[0] ? ' (default)' : '')} aria-pressed={v === current}>
        {urls[v] ? <img src={urls[v]} alt={variantLabel(card, v)} /> : <span>…</span>}
      </button>
    ))}</div>
    {!compact && <p className="note">The chosen image is this card's default on the table. A deck can pick its own in the deck builder (Art beside the card), and a precon shows its own printing. The choice is saved to your account; the images themselves stay on each device.</p>}
  </>);
}

