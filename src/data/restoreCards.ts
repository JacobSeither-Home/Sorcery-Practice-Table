import type { CardDef } from '../engine/types';

/** The card pool a restored game plays with. A save keeps only the cards that have an instance in the game, so cards
 *  the game finds by name (Rubble on the board, Foot Soldier, Skeleton and Lance tokens, cards named by a spell) are
 *  not in it: the whole current pool is put back, as a new game has it. Saved definitions stay for cards the pool
 *  no longer has, so the game stays playable; current definitions win so rule fixes apply. */
export function restoredCards(pool: Record<string, CardDef>, saved: Record<string, CardDef>): Record<string, CardDef> {
  const cards: Record<string, CardDef> = { ...pool };
  for (const id of Object.keys(saved)) if (!cards[id]) cards[id] = saved[id];
  return cards;
}
