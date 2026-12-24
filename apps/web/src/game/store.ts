import { create } from 'zustand';
import { addResult, botLevel } from '../ui/profile';
import { trainedAgent } from './trained';
import {
  actorOf,
  apply,
  chooseBotCommand,
  createGame,
  eventsFor,
  legalCommands,
  newRecord,
  viewFor,
  type Opponent,
  type Card,
  type Command,
  type GameEvent,
  type GameRecord,
  type GameState,
  type GameView,
} from '@shield/engine';
import type { Vec3 } from './layout';
import type { WeaponKind } from './arsenal';
import type { ChatMessage, LobbyInfo } from '../net/online';
import { t, tYou } from '../ui/i18n';
import { recordingAllowed } from '../ui/prefs';
import { resetStage } from '../three/stage';

export const LOCAL_ID = 'you';

const BOT_NAMES = ['Aria', 'Bastion', 'Corvin', 'Dahlia', 'Eskel', 'Freya', 'Garrick', 'Hel', 'Ivo', 'Juno', 'Kael'];

export interface FlyerSpec {
  /** Changes each time the flyer is (re)launched, restarting its animation. */
  key: number;
  card: Card | null;
  from: Vec3;
  to: Vec3;
  fromFlip: number;
  toFlip: number;
  fromTilt: number;
  toTilt: number;
  fromScale: number;
  toScale: number;
  /** In-plane rotation of the card (radians); charge piles lie sideways at π/2. */
  fromSpin: number;
  toSpin: number;
  duration: number;
  arc: number;
  ease: string;
  glow: string | null;
  onDone?: () => void;
}

export interface Popup {
  id: number;
  pos: Vec3;
  text: string;
  sub?: string;
  kind: 'damage' | 'blocked' | 'info' | 'heal';
}

/** Wood thrown off a shield: splinters, and the whole shield in pieces when its owner is out. */
export interface Wreck {
  id: number;
  pos: Vec3;
  seat: number;
  whole: boolean;
  /** 0..1: how hard the blow was. */
  power: number;
  /** Direction of the blow on the table (x, z). */
  dir: [number, number];
  scale: number;
}

/** The sum shown while an attack plays: its cards one by one, then the shield it meets. */
export interface Clash {
  attacker: string;
  target: string;
  parts: number[];
  attack: number;
  weapon: WeaponKind;
  /** Null until the shield card is turned over. */
  shield: number | null;
  outcome: 'blocked' | 'pierced' | 'fatal' | null;
  damage: number;
}

export interface Burst {
  id: number;
  pos: Vec3;
  color: string;
  size: number;
}

/** Animation-only steps that are not engine events (start of game). */
export type UiEvent = GameEvent | { type: 'shuffle' } | { type: 'deal'; view: GameView };

/** Temporary changes applied over the displayed view while an animation is in progress. */
export interface Overrides {
  hideShield: Record<string, boolean>;
  hideCharge: Record<string, boolean>;
  hideLife: Record<string, boolean>;
  hp: Record<string, number>;
  shieldCard: Record<string, Card>;
  /** Wooden shields destroyed in this batch. */
  shattered: Record<string, boolean>;
  discardCount: number | null;
  /** Card shown on top of the discard pile once a flying card has landed there. */
  discardTop: Card | null;
  deckDelta: number;
}

const noOverrides = (): Overrides => ({
  hideShield: {},
  hideCharge: {},
  hideLife: {},
  hp: {},
  shieldCard: {},
  shattered: {},
  discardCount: null,
  discardTop: null,
  deckDelta: 0,
});

export type Targeting = null | 'attack' | 'shieldOther';

/** Running totals for the end-of-game summary, taken from engine events (not animations). */
export interface Stats {
  dealt: Record<string, number>;
  kills: Record<string, number>;
  biggest: { n: number; by: string } | null;
  /** Player ids in the order they were eliminated. */
  outOrder: string[];
}

const noStats = (): Stats => ({ dealt: {}, kills: {}, biggest: null, outOrder: [] });

function tally(stats: Stats, events: GameEvent[]): Stats {
  const next: Stats = { dealt: { ...stats.dealt }, kills: { ...stats.kills }, biggest: stats.biggest, outOrder: [...stats.outOrder] };
  let attacker: string | null = null;
  for (const e of events) {
    if (e.type === 'attack') {
      attacker = e.player;
      next.dealt[e.player] = (next.dealt[e.player] ?? 0) + e.damage;
      if (!next.biggest || e.damage > next.biggest.n) next.biggest = { n: e.damage, by: e.player };
    } else if (e.type === 'eliminated') {
      next.outOrder.push(e.player);
      if (attacker) next.kills[attacker] = (next.kills[attacker] ?? 0) + 1;
    }
  }
  return next;
}

export interface LogLine {
  id: number;
  text: string;
  tone: 'neutral' | 'hit' | 'block' | 'shield' | 'charge' | 'life' | 'out';
}

/** 'lost': the seat could not be recovered (server restarted, table closed). */
export type NetStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'lost' | 'error';

interface Store {
  /** 'room' = waiting room of an online table. */
  screen: 'lobby' | 'room' | 'game';
  mode: 'local' | 'online';
  /** Full game state — local games only; online, the server keeps it. */
  game: GameState | null;
  /** What the local player may do now (from the engine locally, from the server online). */
  legal: Command[];
  /** Online waiting room / table info. */
  table: LobbyInfo | null;
  netStatus: NetStatus;
  netError: string | null;
  /** The game server is starting (it sleeps when idle): about a minute. */
  serverWaking: boolean;
  /** What the table currently shows: lags behind `game` while animations play. */
  shown: GameView | null;
  queue: { events: UiEvent[]; view: GameView }[];
  busy: boolean;
  speed: number;
  targeting: Targeting;
  flyers: Record<string, FlyerSpec>;
  popups: Popup[];
  bursts: Burst[];
  wrecks: Wreck[];
  clash: Clash | null;
  /** Opponent under the pointer while choosing a target. */
  aim: string | null;
  setAim: (id: string | null) => void;
  shake: number;
  /** True while the opening shuffle and deal play. */
  dealing: boolean;
  stats: Stats;
  /** Incremented each time the local player's turn begins (drives the "your turn" banner). */
  yourTurn: number;
  /** Starting HP not coming from life cards (2-player second-seat bonus), shown during the deal. */
  hpBonus: Record<string, number>;
  ov: Overrides;
  log: LogLine[];
  focus: string | null;
  /** Mirrors layout orientation so the scene re-renders when it flips. */
  portrait: boolean;

  /** The guided first game is on (ui/Coach.tsx). */
  coach: boolean;
  /** Who has to act online, and until when (performance.now()). */
  clock: { player: string; until: number } | null;

  start: (players: number, name: string, coach?: boolean) => void;
  backToLobby: () => void;
  /** Plays a command; `actor` is the local player unless a local bot is playing. */
  send: (cmd: Command, actor?: string) => void;
  setTargeting: (t: Targeting) => void;
  pickTarget: (id: string) => void;
  setSpeed: (s: number) => void;
  onLobby: (info: LobbyInfo) => void;
  onChat: (m: ChatMessage) => void;
  /** Table chat (online): last messages, newest last. */
  chat: (ChatMessage & { id: number })[];
  /** Chat messages arrived while the chat panel was closed. */
  chatUnread: number;
  chatOpen: boolean;
  setChatOpen: (open: boolean) => void;
  onOnlineStart: (view: GameView, legal: Command[]) => void;
  onOnlineUpdate: (events: GameEvent[], view: GameView, legal: Command[]) => void;
  onOnlineResume: (view: GameView, legal: Command[]) => void;
}

let botTimer: ReturnType<typeof setTimeout> | undefined;
/** The local game being recorded for the dataset (docs/DATASET.md). */
let record: GameRecord | null = null;
/** Strength of the computer in the current local game. */
let level: Opponent = 'normal';

function choose(view: GameView, legal: Command[]): Command {
  const agent = level === 'trained' ? trainedAgent() : null;
  return agent ? agent.rank(view, legal)[0]!.command : chooseBotCommand(view, legal, Math.random, level === 'trained' ? 'hard' : level);
}

/** Dev/test switches from the URL: ?autoplay (your seat plays itself), ?speed=4. */
const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const AUTOPLAY = params.has('autoplay');
const START_SPEED = Number(params.get('speed')) || 1;
/** Bumped on every new game, so stale animation loops stop. */
let generation = 0;

/** Table opening shared by local and online games: shuffle and deal animations, first log lines. */
function openingState(view: GameView): Partial<Store> {
  const first = view.players.find((p) => p.id === view.current)!;
  const n = view.players.length;
  const second = n === 2 ? view.players[(view.players.indexOf(first) + 1) % 2]! : null;
  // The table starts empty with a full deck; the shuffle and deal fill it.
  // Everything dealt starts in the deck (52 or 104 cards depending on the table size).
  const dealt = view.players.reduce((t, p) => t + p.life.length + (p.shield ? 1 : 0) + p.chargeCount, 0);
  const empty: GameView = { ...view, deckCount: view.deckCount + dealt, players: view.players.map((p) => ({ ...p, life: [], shield: null, chargeCount: 0 })) };
  generation++;
  resetStage();
  return {
    screen: 'game',
    shown: empty,
    queue: [{ events: [{ type: 'shuffle' }, { type: 'deal', view }], view }],
    busy: false,
    targeting: null,
    flyers: {},
    popups: [],
    bursts: [],
    wrecks: [],
    clash: null,
    aim: null,
    dealing: true,
    ov: noOverrides(),
    stats: noStats(),
    hpBonus: Object.fromEntries(view.players.map((p) => [p.id, p.hp - p.life.reduce((t, c) => t + c.rank, 0)])),
    log: [
      { id: Date.now(), text: first.id === LOCAL_ID ? t('log.first.you') : t('log.first', { name: first.name }), tone: 'neutral' },
      ...(second ? [{ id: Date.now() + 1, text: tYou('log.secondBonus', second.id === LOCAL_ID, { name: second.name }), tone: 'life' as const }] : []),
    ],
    focus: null,
  };
}

export const useGame = create<Store>((set, get) => ({
  screen: 'lobby',
  mode: 'local',
  game: null,
  legal: [],
  table: null,
  netStatus: 'idle',
  netError: null,
  serverWaking: false,
  shown: null,
  queue: [],
  busy: false,
  speed: START_SPEED,
  targeting: null,
  flyers: {},
  popups: [],
  bursts: [],
  wrecks: [],
  clash: null,
  aim: null,
  shake: 0,
  dealing: false,
  stats: noStats(),
  yourTurn: 0,
  hpBonus: {},
  ov: noOverrides(),
  log: [],
  focus: null,
  coach: false,
  clock: null,
  portrait: false,
  chat: [],
  chatUnread: 0,
  chatOpen: false,

  start(count, name, coach = false) {
    clearTimeout(botTimer);
    if (get().netStatus === 'connecting') {
      // Tired of waiting for an online table: drop that attempt.
      void import('../net/online').then(({ online }) => online.leave());
      set({ netStatus: 'idle' });
    }
    const bots = [...BOT_NAMES].sort(() => Math.random() - 0.5).slice(0, count - 1);
    const players = [{ id: LOCAL_ID, name: name.trim() || t('lobby.namePlaceholder') }, ...bots.map((b, i) => ({ id: `bot${i}`, name: b }))];
    let seed = 0;
    let game: GameState;
    // The guided game opens on the player's own turn.
    do {
      seed = (Math.random() * 2 ** 32) >>> 0;
      game = createGame({ players, seed });
    } while (coach && game.players[game.current]!.id !== LOCAL_ID);
    level = coach ? 'easy' : botLevel();
    // The network could not be downloaded: play the best other level, and record it as such.
    if (level === 'trained' && !trainedAgent()) level = 'hard';
    record = AUTOPLAY || !recordingAllowed() ? null : newRecord('local', game, seed, players.map((p) => ({ ...p, kind: p.id === LOCAL_ID ? ('human' as const) : ('bot' as const) })));
    if (record && level !== 'normal') record.level = level;
    set({ ...openingState(viewFor(game, LOCAL_ID)), coach, mode: 'local', game, legal: legalCommands(game, LOCAL_ID) });
    setTimeout(() => void pump(), 350);
  },

  backToLobby() {
    record = null;
    clearTimeout(botTimer);
    generation++;
    if (get().mode === 'online') void import('../net/online').then(({ online }) => online.leave());
    set({ screen: 'lobby', coach: false, clock: null, mode: 'local', game: null, shown: null, table: null, legal: [], queue: [], busy: false, flyers: {}, popups: [], bursts: [], wrecks: [], clash: null, aim: null, dealing: false, chat: [], chatUnread: 0, chatOpen: false, netStatus: 'idle' });
  },

  send(cmd, actor = LOCAL_ID) {
    if (get().mode === 'online') {
      // The server applies it and sends the result back to everyone.
      set({ targeting: null, legal: [] });
      void import('../net/online').then(({ online }) => online.send(cmd));
      return;
    }
    const { game } = get();
    if (!game || game.phase === 'over') return;
    const { state, events } = apply(game, actor, cmd);
    if (record) {
      record.moves.push({ player: actor, cmd, by: actor === LOCAL_ID ? 'human' : 'bot', ms: Date.now() - Date.parse(record.startedAt) });
      if (state.phase === 'over') {
        const done: GameRecord = { ...record, finished: true, winner: state.winner, endedAt: new Date().toISOString() };
        record = null;
        void import('../net/server').then(({ uploadRecord }) => uploadRecord(done));
      }
    }
    set((s) => ({
      game: state,
      legal: legalCommands(state, LOCAL_ID),
      stats: tally(s.stats, events),
      targeting: null,
      queue: [...s.queue, { events: eventsFor(events, LOCAL_ID), view: viewFor(state, LOCAL_ID) }],
    }));
    void pump();
  },

  onLobby(info) {
    // Joined during a game: wait in the room until the next one starts.
    set((s) => ({ table: info, mode: 'online', screen: s.screen === 'lobby' && (!info.started || info.waiting) ? 'room' : s.screen }));
  },

  onChat(m) {
    set((s) => ({ chat: [...s.chat.slice(-49), { ...m, id: nextId() }], chatUnread: s.chatOpen || m.you ? s.chatUnread : s.chatUnread + 1 }));
  },

  setChatOpen(open) {
    set((s) => ({ chatOpen: open, chatUnread: open ? 0 : s.chatUnread }));
  },

  onOnlineStart(view, legal) {
    clearTimeout(botTimer);
    set({ ...openingState(view), coach: false, clock: null, mode: 'online', game: null, legal });
    setTimeout(() => void pump(), 350);
  },

  onOnlineUpdate(events, view, legal) {
    set((s) => ({ legal, clock: null, stats: tally(s.stats, events), queue: [...s.queue, { events, view }] }));
    void pump();
  },

  onOnlineResume(view, legal) {
    // Back after a reload or a dropped connection: show the table as it is now, no replay.
    generation++;
    set({ mode: 'online', screen: 'game', shown: view, legal, queue: [], busy: false, flyers: {}, wrecks: [], clash: null, aim: null, ov: noOverrides(), dealing: false, focus: view.current });
    resetStage();
  },

  setAim(id) {
    if (get().aim !== id) set({ aim: id });
  },

  setTargeting(t) {
    set({ targeting: t, aim: null });
  },

  pickTarget(id) {
    const { targeting } = get();
    if (!targeting || id === LOCAL_ID) return;
    get().send({ type: 'act', action: targeting === 'attack' ? { type: 'attack', target: id } : { type: 'shieldOther', target: id } });
  },

  setSpeed(speed) {
    set({ speed });
  },
}));

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | void> {
  return Promise.race([p, new Promise<void>((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms))]);
}

/** Plays queued results one at a time, then commits each new view. */
async function pump() {
  const s = useGame.getState();
  if (s.busy || s.queue.length === 0) return;
  const gen = generation;
  const [next, ...rest] = s.queue;
  useGame.setState({ busy: true, queue: rest });
  const { animateEvent } = await import('./director');
  for (const e of next!.events) {
    try {
      await withTimeout(animateEvent(e, next!.view), 15000);
    } catch (err) {
      console.error(`Animation of "${e.type}" failed; continuing`, err);
    }
    // A new game (or leaving) abandons whatever this pump was playing.
    if (gen !== generation) return;
  }
  // Nothing in flight survives the commit.
  useGame.setState({ flyers: {}, clash: null });
  resetStage();
  const wasMine = useGame.getState().shown?.current === LOCAL_ID && useGame.getState().shown?.phase === 'action' && !useGame.getState().dealing;
  useGame.setState({ shown: next!.view, ov: noOverrides(), busy: false, dealing: false });
  const v = next!.view;
  if (v.phase === 'over' && !AUTOPLAY) addResult(v.winner === LOCAL_ID);
  if (v.current === LOCAL_ID && v.phase === 'action' && !wasMine && !AUTOPLAY) useGame.setState((s) => ({ yourTurn: s.yourTurn + 1 }));
  if (useGame.getState().queue.length) void pump();
  else scheduleBot();
}

/** Bots act on their own turn after a short "thinking" pause. */
function scheduleBot() {
  clearTimeout(botTimer);
  const { game, busy, queue, speed, mode } = useGame.getState();
  if (mode === 'online') return;
  if (!game || busy || queue.length || game.phase === 'over') return;
  const who = actorOf(game);
  if (who === LOCAL_ID && !AUTOPLAY) return;
  botTimer = setTimeout(() => {
    const g = useGame.getState().game;
    if (!g || g !== game) return;
    const legal = legalCommands(g, who);
    useGame.getState().send(choose(viewFor(g, who), legal), who);
  }, 650 / speed);
}

let uid = 1;
export const nextId = () => uid++;

// Expose the store to automated tests in development builds.
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { __shield: typeof useGame }).__shield = useGame;
