import type { Card, Suit } from './types';

export const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C'];
export const LIFE_SWAP_THRESHOLD = 5;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;

export function value(card: Card): number {
  return card.rank;
}

export function rankLabel(rank: number): string {
  switch (rank) {
    case 1:
      return 'A';
    case 11:
      return 'J';
    case 12:
      return 'Q';
    case 13:
      return 'K';
    default:
      return String(rank);
  }
}

export function cardLabel(card: Card): string {
  if (card.joker) return `Joker ${card.rank < 0 ? '?' : card.rank}`;
  const suit = { S: '♠', H: '♥', D: '♦', C: '♣' }[card.suit];
  return `${rankLabel(card.rank)}${suit}`;
}

/**
 * `copies` standard decks plus two jokers each (unless disabled), unshuffled. Card ids stay unique across copies
 * ("S12" in the first deck, "S12.1" in the second…).
 */
export function fullDeck(copies = 1, jokers = true): Card[] {
  const cards: Card[] = [];
  for (let k = 0; k < copies; k++) {
    for (const suit of SUITS) {
      for (let rank = 1; rank <= 13; rank++) cards.push({ id: k ? `${suit}${rank}.${k}` : `${suit}${rank}`, suit, rank });
    }
    if (jokers) for (let j = 0; j < 2; j++) cards.push({ id: `joker${j}.${k}`, suit: j ? 'H' : 'S', rank: -1, joker: true });
  }
  return cards;
}

/** Decks in play for a table size: one up to 4 players, two from 5 (keeps cards from repeating). */
export function decksFor(players: number): number {
  return players <= 4 ? 1 : 2;
}

export function sum(cards: readonly Card[]): number {
  return cards.reduce((total, c) => total + value(c), 0);
}
