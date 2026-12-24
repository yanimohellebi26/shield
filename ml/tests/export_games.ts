/**
 * Plays games with the TypeScript engine and writes, for each one, its seed, its commands and a hash of
 * every state on the way (all cards, HP, piles, RNG) and of the move each bot level would choose.
 * usage: npx tsx ml/tests/export_games.ts <games> <first seed> > games.jsonl
 */
import { actorOf, apply, BOT_LEVELS, chooseBotCommand, createGame, legalCommands, viewFor, type Card, type Command, type GameState } from '../../packages/engine/src/index';
import { nextRandom } from '../../packages/engine/test/random';

const [games, first] = [Number(process.argv[2] ?? 100), Number(process.argv[3] ?? 1)];
const PHASE = { action: 0, lifeOffer: 1, over: 2 };

function index(c: Card): number {
  const joker = /^joker(\d)\.(\d+)$/.exec(c.id);
  if (joker) return Number(joker[2]) * 54 + 52 + Number(joker[1]);
  const [name, copy] = c.id.split('.');
  return Number(copy ?? 0) * 54 + 'SHDC'.indexOf(name![0]!) * 13 + Number(name!.slice(1)) - 1;
}
const hash = (cards: number[]) => cards.reduce((x, c) => Math.imul(x ^ c, 16777619), 2166136261 | 0) | 0;

export function code(state: GameState, me: string, cmd: Command): number {
  if (cmd.type === 'lifeSwap') return 16;
  if (cmd.type === 'acceptLife') return 17;
  if (cmd.type === 'declineLife') return 18;
  const a = cmd.action;
  if (a.type === 'charge') return 14;
  if (a.type === 'shieldSelf') return 15;
  if (a.type === 'pass') return 19;
  const seat = (id: string) => state.players.findIndex((p) => p.id === id);
  const n = state.players.length;
  return (a.type === 'attack' ? 0 : 7) + ((seat(a.target) - seat(me) - 1 + n) % n);
}

function dump(s: GameState): number[] {
  const seat = (id: string | null) => s.players.findIndex((p) => p.id === id);
  const over = s.phase === 'over';
  const o = [PHASE[s.phase], over ? seat(s.winner) : seat(actorOf(s)), s.turn, s.seq, s.jokersRevealed ?? 0, s.rng | 0];
  o.push(s.deck.length, hash(s.deck.map(index)), s.discard.length, hash(s.discard.map(index)));
  for (const p of s.players) {
    o.push(p.hp, p.shield ? index(p.shield) : -1, p.shield ? p.shield.rank : -9, p.charge.length, hash(p.charge.map(index)));
    o.push(Number(p.shieldRevealed), Number(p.lifeSwapUsed), Number(p.eliminated));
  }
  o.push(-77);
  const id = over ? '' : actorOf(s);
  for (const l of BOT_LEVELS) o.push(over ? -1 : code(s, id, chooseBotCommand(viewFor(s, id), legalCommands(s, id), () => 0.5, l)));
  return o;
}

for (let g = 0; g < games; g++) {
  const seed = (first + g * 7919) >>> 0;
  const random = nextRandom(seed ^ 0x5bd1e995);
  const n = 2 + Math.floor(random() * 7);
  let s = createGame({ players: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: '' })), seed });
  // One game in four is played at random, to reach states that no sensible player meets.
  const wild = random() < 0.25;
  const moves: number[] = [];
  const states = [hash(dump(s))];
  while (s.phase !== 'over' && moves.length < 1600) {
    let who = actorOf(s);
    // Life may be replaced on anyone's turn.
    const swapper = s.phase === 'action' ? s.players.find((p) => legalCommands(s, p.id).some((c) => c.type === 'lifeSwap') && random() < 0.2) : undefined;
    let cmd: Command;
    if (swapper) [who, cmd] = [swapper.id, { type: 'lifeSwap' }];
    else {
      const legal = legalCommands(s, who);
      const level = BOT_LEVELS[Math.floor(random() * 3)]!;
      cmd = wild || random() < 0.1 ? legal[Math.floor(random() * legal.length)]! : chooseBotCommand(viewFor(s, who), legal, random, level);
    }
    moves.push(code(s, who, cmd), s.players.findIndex((p) => p.id === who));
    s = apply(s, who, cmd).state;
    states.push(hash(dump(s)));
  }
  console.log(JSON.stringify({ n, seed, moves, states }));
}
