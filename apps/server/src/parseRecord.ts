import { OPPONENT_LEVELS, MAX_PLAYERS, MIN_PLAYERS, withoutNames, type Opponent, type Command, type GameRecord, type RuleOptions } from '@shield/engine';

/** Far above any real game (8 players: about 50 turns); bounds the replay of an untrusted record. */
export const MAX_MOVES = 2000;

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
export const isId = (x: unknown): x is string => typeof x === 'string' && /^[\w-]{1,60}$/.test(x);

/** Exactly what `Date.toISOString()` writes: the day becomes part of the file path. */
export function isIsoDate(x: unknown): x is string {
  if (typeof x !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(x)) return false;
  const d = new Date(x);
  return !Number.isNaN(d.getTime()) && d.toISOString() === x;
}

const isCount = (v: unknown, max: number) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;
const isBool = (v: unknown) => typeof v === 'boolean';
const RULE_CHECKS: { [K in keyof RuleOptions]: (v: unknown) => boolean } = {
  maxCharge: (v) => isCount(v, 108),
  chargeLoss: (v) => v === 'beats' || v === 'anyDamage' || v === 'never',
  noAttackFirstTurn: isBool,
  secondPlayerCharge: isBool,
  secondPlayerHp: (v) => isCount(v, 26),
  // Bounded: every deck is allocated when the record is replayed.
  decks: (v) => v === 'auto' || v === 1 || v === 2,
  jokers: isBool,
};

/** A game command from an untrusted source, rebuilt from its known fields; null when it is not one. */
export function parseCommand(x: unknown): Command | null {
  if (!isObject(x)) return null;
  if (x.type === 'lifeSwap' || x.type === 'acceptLife' || x.type === 'declineLife') return { type: x.type };
  if (x.type !== 'act' || !isObject(x.action)) return null;
  const { type, target } = x.action;
  if (type === 'charge' || type === 'shieldSelf' || type === 'pass') return { type: 'act', action: { type } };
  if ((type === 'attack' || type === 'shieldOther') && isId(target)) return { type: 'act', action: { type, target } };
  return null;
}

/**
 * Checks an untrusted record of a browser game, field by field, and rebuilds it from the known
 * fields only: nothing else a client sends (names included) can reach the dataset.
 */
export function parseLocalRecord(x: unknown): { ok: true; rec: GameRecord } | { ok: false; error: string } {
  const bad = (what: string) => ({ ok: false as const, error: `bad ${what}` });
  if (!isObject(x) || x.v !== 1) return bad('format');
  const { id, startedAt, endedAt, seed, finished, winner } = x;
  if (x.source !== 'local') return bad('source');
  if (!isId(id)) return bad('id');
  if (!isIsoDate(startedAt)) return bad('startedAt');
  if (!isIsoDate(endedAt)) return bad('endedAt');
  if (typeof seed !== 'number' || !isCount(seed, 2 ** 32 - 1)) return bad('seed');
  if (typeof finished !== 'boolean') return bad('finished');

  if (!Array.isArray(x.players) || x.players.length < MIN_PLAYERS || x.players.length > MAX_PLAYERS) return bad('players');
  const kinds = new Map<string, 'human' | 'bot'>();
  for (const p of x.players as unknown[]) {
    if (!isObject(p) || !isId(p.id) || kinds.has(p.id) || (p.kind !== 'human' && p.kind !== 'bot')) return bad('players');
    kinds.set(p.id, p.kind);
  }
  if ([...kinds.values()].filter((k) => k === 'human').length !== 1) return bad('players: exactly one human expected');
  if (winner !== null && !(typeof winner === 'string' && kinds.has(winner))) return bad('winner');

  if (x.level !== undefined && !OPPONENT_LEVELS.includes(x.level as Opponent)) return bad('level');
  const level = x.level as Opponent | undefined;

  const rules: Record<string, unknown> = {};
  if (x.rules !== undefined) {
    if (!isObject(x.rules)) return bad('rules');
    for (const [k, v] of Object.entries(x.rules)) {
      if (!Object.hasOwn(RULE_CHECKS, k) || !RULE_CHECKS[k as keyof RuleOptions](v)) return bad('rules');
      rules[k] = v;
    }
  }

  if (!Array.isArray(x.moves) || x.moves.length > MAX_MOVES) return bad('moves');
  const moves: GameRecord['moves'] = [];
  for (const m of x.moves as unknown[]) {
    if (!isObject(m) || typeof m.player !== 'string') return bad('moves');
    const cmd = parseCommand(m.cmd);
    // In a browser game the person plays their own seat and the computer plays the others.
    const by = kinds.get(m.player);
    if (!cmd || !by || m.by !== by || typeof m.ms !== 'number' || !Number.isFinite(m.ms)) return bad('moves');
    moves.push({ player: m.player, cmd, by, ms: m.ms });
  }
  if (!moves.some((m) => m.by === 'human')) return bad('moves: no human move');

  const players = withoutNames([...kinds].map(([pid, kind]) => ({ id: pid, name: '', kind })));
  return { ok: true, rec: { v: 1, id, source: 'local', startedAt, endedAt, seed, rules, ...(level ? { level } : {}), players, moves, winner, finished } };
}
