import { attackOdds } from './odds';
import { isHidden, type GameView, type PlayerView } from './view';
import type { Command } from './types';

/** Average card value (1..13). Hidden shields and future draws are estimated with it. */
const EXPECTED = 7;

function estimatedShield(p: PlayerView): number {
  return p.shield && !isHidden(p.shield) ? (p.shield.rank < 0 ? 10 : p.shield.rank) : EXPECTED;
}

/**
 * How well the computer plays. Every level sees the same public view; none of them cheats.
 * 'easy' often picks a second-best move; 'hard' uses the exact odds of each attack (odds.ts).
 */
export type BotLevel = 'easy' | 'normal' | 'hard';
export const BOT_LEVELS: readonly BotLevel[] = ['easy', 'normal', 'hard'];
/** Every opponent a recorded local game may name: the three levels above, and the trained agent (ai/agent.ts). */
export type Opponent = BotLevel | 'trained';
export const OPPONENT_LEVELS: readonly Opponent[] = [...BOT_LEVELS, 'trained'];
/** What the player can choose. The hardest is the trained agent; 'hard' replaces it when it cannot be downloaded. */
export type PlayableLevel = Exclude<Opponent, 'hard'>;
export const PLAYABLE_LEVELS: readonly PlayableLevel[] = ['easy', 'normal', 'trained'];
const NOISE: Record<BotLevel, number> = { easy: 9, normal: 1.5, hard: 0.4 };

/** Weights of the 'hard' level, found by simulated games (docs/EQUILIBRAGE.md). */
const HARD = { strike: -14, kill: 3.9, breaks: 6.1, health: 0.38, charge: 1.35, pile: 0.62, exposed: 0.79, crowd: 0.24, shield: 0.64, guard: 1.47, blind: -0.19, spoil: 1.41, swap: 2 };

/** Scores each move with the exact odds of the attacks and the danger its own shield leaves open. */
function hardMove(view: GameView, legal: Command[], random: () => number): Command | null {
  const me = view.players.find((p) => p.id === view.viewer)!;
  const others = view.players.filter((p) => !p.eliminated && p.id !== me.id);
  const mine = estimatedShield(me);
  const threat = others.reduce((n, p) => n + p.chargeCount, 0);
  let best: Command | null = null;
  let bestScore = -Infinity;
  for (const cmd of legal) {
    if (cmd.type !== 'act') continue;
    const a = cmd.action;
    let score = -5;
    if (a.type === 'attack') {
      const t = others.find((p) => p.id === a.target)!;
      const odds = attackOdds(view, a.target);
      if (!odds) continue;
      score = HARD.strike + odds.damage + odds.kill * HARD.kill + odds.pierce * t.chargeCount * HARD.breaks + t.hp * HARD.health;
    } else if (a.type === 'charge') {
      score = HARD.charge - me.chargeCount * HARD.pile - Math.max(0, EXPECTED - mine) * HARD.exposed - others.length * HARD.crowd;
    } else if (a.type === 'shieldSelf') {
      score = (EXPECTED - mine) * HARD.shield + (mine < EXPECTED ? (me.chargeCount + threat * 0.5) * HARD.guard : 0) + HARD.blind;
    } else if (a.type === 'shieldOther') {
      const t = others.find((p) => p.id === a.target)!;
      score = t.shield && !isHidden(t.shield) ? (estimatedShield(t) - EXPECTED) * HARD.spoil : -1;
    }
    score += random() * NOISE.hard;
    if (score > bestScore) {
      bestScore = score;
      best = cmd;
    }
  }
  return best;
}

/**
 * A simple computer opponent. It sees only the public view, exactly like a human:
 * no hidden shields, no charge contents, no upcoming card.
 */
export function chooseBotCommand(view: GameView, legal: Command[], random: () => number = Math.random, level: BotLevel = 'normal'): Command {
  if (legal.length === 0) throw new Error('Bot has no legal command');
  const me = view.players.find((p) => p.id === view.viewer)!;

  // At exactly 1 HP the offer is visible: keep anything better than 1.
  if (view.phase === 'lifeOffer') {
    const accept = (view.lifeOffer?.rank ?? 0) > me.hp;
    return { type: accept ? 'acceptLife' : 'declineLife' };
  }

  // Below 5 HP a blind draw averages 7, so replacing life is worth it.
  const swap = legal.find((c) => c.type === 'lifeSwap');
  if (swap && (me.hp <= (level === 'hard' ? HARD.swap : 3) || random() < (level === 'easy' ? 0.35 : 0.7))) return swap;

  const byId = new Map(view.players.map((p) => [p.id, p]));
  const expectedAttack = EXPECTED * (me.chargeCount + 1);

  if (level === 'hard') return hardMove(view, legal, random) ?? legal[0]!;

  let best: Command = legal[0]!;
  let bestScore = -Infinity;
  for (const cmd of legal) {
    if (cmd.type !== 'act') continue;
    const a = cmd.action;
    let score = 0;
    switch (a.type) {
      case 'attack': {
        const t = byId.get(a.target)!;
        const dmg = Math.max(0, expectedAttack - estimatedShield(t));
        score = dmg + (dmg >= t.hp ? 8 : 0) + (26 - t.hp) * 0.08;
        break;
      }
      case 'charge': {
        // Any hit that gets through loses the whole charge, so a bigger pile is a bigger bet.
        // Charge less when already holding cards, when our shield is weak or known, and at busy tables.
        const mine = estimatedShield(me);
        const opponents = view.players.filter((p) => !p.eliminated && p.id !== me.id).length;
        score = 3.4 - me.chargeCount * 1.5 - (mine < EXPECTED ? 1.2 : 0) - (opponents >= 3 ? 0.6 : 0);
        break;
      }
      case 'shieldSelf': {
        // A weak revealed shield exposes us; it matters more when it protects a charge.
        const mine = estimatedShield(me);
        score = (EXPECTED - mine) * 0.9 + (me.hp < 8 ? 1 : 0) + (mine < EXPECTED ? me.chargeCount * 0.8 : 0);
        break;
      }
      case 'shieldOther': {
        const t = byId.get(a.target)!;
        score = t.shield && !isHidden(t.shield) ? (estimatedShield(t) - EXPECTED) * 0.8 : -1;
        break;
      }
      case 'pass':
        score = -5;
        break;
    }
    score += random() * NOISE[level];
    if (score > bestScore) {
      bestScore = score;
      best = cmd;
    }
  }
  return best;
}
