// A game restored after a refresh plays with the whole card pool, not only the cards its save kept.
import { describe, expect, it } from 'vitest';
import { restoredCards } from '../src/data/restoreCards';
import type { CardDef } from '../src/engine/types';

const card = (id: string, name: string, rules = ''): CardDef => ({ id, name, rules } as unknown as CardDef);

describe('restoring a saved game', () => {
  const pool = { r: card('r', 'Rubble'), fs: card('fs', 'Foot Soldier'), a: card('a', 'Apprentice Wizard', 'new text') };
  const saved = { a: card('a', 'Apprentice Wizard', 'old text'), gone: card('gone', 'Retired Card') };
  const cards = restoredCards(pool, saved);
  it('brings back cards found by name that the save left out (Rubble, tokens)', () => {
    expect(Object.values(cards).find((c) => c.name === 'Rubble')?.id).toBe('r');
    expect(cards.fs?.name).toBe('Foot Soldier');
  });
  it('uses current definitions, and keeps saved ones the pool no longer has', () => {
    expect(cards.a.rules).toBe('new text');
    expect(cards.gone?.name).toBe('Retired Card');
  });
});
