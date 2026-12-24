import { cardLabel, isHidden, type Card, type GameView } from '@shield/engine';
import {
  deckPos,
  isPortrait,
  discardPos,
  FACE_DOWN,
  FACE_UP,
  CHARGE_SPIN,
  FLAT,
  offerPos,
  presentScale,
  PRESENT,
  hoverPos,
  lift,
  popupPos,
  seatLayouts,
  slotPos,
  attackShow,
  duelPoints,
  shieldLean,
  shieldRest,
  shieldRestScale,
  type SeatLayout,
  type Vec3,
} from './layout';
import { play, thud, whoosh, type Sound } from '../audio/sound';
import { late, move, pace, stage } from '../three/stage';
import { reducedMotion } from '../ui/prefs';
import { WEAPONS, weaponFor, type WeaponKind } from './arsenal';
import { t, tYou } from '../ui/i18n';
import { LOCAL_ID, nextId, useGame, type Clash, type FlyerSpec, type LogLine, type Overrides, type UiEvent, type Wreck } from './store';

/**
 * Turns engine events into choreography. Each function resolves when its animation ends;
 * the store then commits the authoritative view for the new state.
 */

const get = useGame.getState;
const sp = () => get().speed;
const wait = (ms: number) => new Promise<void>((r) => (late() ? r() : setTimeout(r, ms / sp())));

function seats(): Map<string, SeatLayout> {
  const players = get().shown!.players;
  const localIndex = Math.max(0, players.findIndex((p) => p.id === LOCAL_ID));
  const layouts = seatLayouts(players.length, localIndex);
  return new Map(players.map((p, i) => [p.id, layouts[i]!]));
}

function nm(id: string): string {
  return get().shown!.players.find((p) => p.id === id)?.name ?? id;
}
const you = (id: string) => id === LOCAL_ID;
/** Target name in a log line: "toi"/"you" for the local player. */
const tgtName = (id: string) => (id === LOCAL_ID ? t('log.targetYou') : nm(id));

type FlyOpts = Partial<Omit<FlyerSpec, 'key' | 'onDone'>> & { from: Vec3; to: Vec3 };

/** Resolvers of flights still in the air, by flyer id. */
const pending = new Map<string, () => void>();

/**
 * Launches (or relaunches) the flyer `id`; resolves when it lands. It stays until cleared.
 * Always resolves: on landing, when relaunched or cleared, or after a generous watchdog,
 * so a dropped frame or an unmounted card can never hold the game.
 */
function fly(id: string, o: FlyOpts): Promise<void> {
  pending.get(id)?.();
  if (late()) return Promise.resolve();
  return new Promise((resolve) => {
    const duration = (o.duration ?? 0.55) / sp();
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      if (pending.get(id) === done) pending.delete(id);
      resolve();
    };
    const watchdog = setTimeout(done, duration * 1000 * 4 + 1200);
    pending.set(id, done);
    const spec: FlyerSpec = {
      key: nextId(),
      card: o.card ?? null,
      from: o.from,
      to: o.to,
      fromFlip: o.fromFlip ?? FACE_DOWN,
      toFlip: o.toFlip ?? o.fromFlip ?? FACE_DOWN,
      fromTilt: o.fromTilt ?? FLAT,
      toTilt: o.toTilt ?? o.fromTilt ?? FLAT,
      fromScale: o.fromScale ?? 1,
      toScale: o.toScale ?? o.fromScale ?? 1,
      fromSpin: o.fromSpin ?? 0,
      toSpin: o.toSpin ?? 0,
      duration,
      arc: o.arc ?? 0.8,
      ease: o.ease ?? 'power2.inOut',
      glow: o.glow ?? null,
      onDone: done,
    };
    useGame.setState((s) => ({ flyers: { ...s.flyers, [id]: spec } }));
  });
}

function clear(...ids: string[]) {
  for (const id of ids) pending.get(id)?.();
  useGame.setState((s) => {
    const flyers = { ...s.flyers };
    for (const id of ids) delete flyers[id];
    return { flyers };
  });
}

function ov(patch: (o: Overrides) => void) {
  useGame.setState((s) => {
    const o: Overrides = structuredClone(s.ov);
    patch(o);
    return { ov: o };
  });
}

function popup(pos: Vec3, text: string, kind: 'damage' | 'blocked' | 'info' | 'heal', sub?: string) {
  const id = nextId();
  useGame.setState((s) => ({ popups: [...s.popups, { id, pos, text, kind, ...(sub ? { sub } : {}) }] }));
  setTimeout(() => useGame.setState((s) => ({ popups: s.popups.filter((p) => p.id !== id) })), 1700 / sp());
}

/** Impact sparks with a shockwave ring: the one particle effect. */
function burst(pos: Vec3, color: string, size = 1) {
  // Keep bursts on phone tiles small so they don't swamp neighbouring tiles.
  if (pos[1] >= 0.39 && isPortrait()) size *= 0.45;
  const id = nextId();
  useGame.setState((s) => ({ bursts: [...s.bursts, { id, pos, color, size }] }));
  setTimeout(() => useGame.setState((s) => ({ bursts: s.bursts.filter((b) => b.id !== id) })), 900);
}

/** Wood flying off a shield; it cleans itself up once it has settled. */
function wreck(w: Omit<Wreck, 'id'>) {
  const id = nextId();
  useGame.setState((s) => ({ wrecks: [...s.wrecks, { ...w, id }] }));
  setTimeout(() => useGame.setState((s) => ({ wrecks: s.wrecks.filter((x) => x.id !== id) })), 3200);
}

const seatIndex = (id: string) => Math.max(0, get().shown!.players.findIndex((p) => p.id === id));

/** Sound of each weapon on a shield. */
const BLOW: Record<WeaponKind, Sound> = { dagger: 'sword', sword: 'sword', axe: 'axe', mace: 'hammer', hammer: 'hammer' };

/** A resting shield jumps and turns once around: its owner has just changed it. */
async function hop(id: string) {
  const h = (stage.hop[id] = { y: 0, spin: 0 });
  await Promise.all([
    move(h, { spin: Math.PI * 2, ease: 'power2.inOut' }, 0.6 / sp()),
    (async () => {
      await move(h, { y: 1.1, ease: 'power2.out' }, 0.28 / sp());
      await move(h, { y: 0, ease: 'bounce.out' }, 0.32 / sp());
    })(),
  ]);
  delete stage.hop[id];
}

function updatePlayer(id: string, patch: (p: GameView['players'][number]) => GameView['players'][number]) {
  const shown = get().shown!;
  useGame.setState({ shown: { ...shown, players: shown.players.map((p) => (p.id === id ? patch(p) : p)) } });
}

function log(text: string, tone: LogLine['tone']) {
  useGame.setState((s) => ({ log: [...s.log.slice(-60), { id: nextId(), text, tone }] }));
}

function discardTop(): Vec3 {
  const shown = get().shown!;
  const count = get().ov.discardCount ?? shown.discard.length;
  return [discardPos()[0], 0.012 + Math.min(count, 30) * 0.004, discardPos()[2]];
}

function bumpDiscard(n: number) {
  ov((o) => {
    o.discardCount = (o.discardCount ?? get().shown!.discard.length) + n;
  });
}

function drawFromDeck() {
  play('slide', { volume: 0.7 });
  ov((o) => {
    o.deckDelta -= 1;
  });
}

/** Sends cards one after another to the discard pile, face up. */
async function toDiscard(items: { id: string; from: Vec3; card: Card; flip?: number; tilt?: number; scale?: number }[]) {
  await Promise.all(
    items.map(async (it, i) => {
      await wait(i * 70);
      await fly(it.id, {
        card: it.card,
        from: it.from,
        to: lift(discardTop(), i * 0.004),
        fromFlip: it.flip ?? FACE_UP,
        toFlip: FACE_UP,
        fromTilt: it.tilt ?? FLAT,
        toTilt: FLAT,
        fromScale: it.scale ?? 1,
        toScale: 1,
        duration: 0.5,
        arc: 1.2,
      });
      bumpDiscard(1);
      play('place', { volume: 0.45 });
      ov((o) => {
        o.discardTop = it.card;
      });
      clear(it.id);
    }),
  );
}

/** `after` is the view that will be committed once this batch has played (used to know what the local player may see). */
export async function animateEvent(e: UiEvent, after?: GameView): Promise<void> {
  const S = seats();
  switch (e.type) {
    case 'shuffle': {
      play('shuffle');
      // Two riffles: the deck splits left and right, then the halves interleave back.
      const d = deckPos();
      const n = 10;
      for (let round = 0; round < 2; round++) {
        await Promise.all(
          Array.from({ length: n }, async (_, i) => {
            const side = i % 2 ? 1 : -1;
            await wait(i * 18);
            await fly(`sh${i}`, {
              from: lift(d, 0.3 + i * 0.012),
              to: [d[0] + side * 0.85, 0.25 + i * 0.02, d[2] + 0.05],
              fromFlip: FACE_DOWN,
              toSpin: side * 0.12,
              duration: 0.22,
              arc: 0.35,
              ease: 'power2.out',
            });
          }),
        );
        await Promise.all(
          Array.from({ length: n }, async (_, i) => {
            const side = i % 2 ? 1 : -1;
            await wait(i * 30);
            await fly(`sh${i}`, {
              from: [d[0] + side * 0.85, 0.25 + i * 0.02, d[2] + 0.05],
              to: lift(d, 0.32 + i * 0.008),
              fromFlip: FACE_DOWN,
              fromSpin: side * 0.12,
              duration: 0.2,
              arc: 0.45,
              ease: 'power2.in',
            });
          }),
        );
      }
      clear(...Array.from({ length: n }, (_, i) => `sh${i}`));
      log(t('log.shuffle'), 'neutral');
      return;
    }

    case 'deal': {
      // Round-robin like a real dealer: first life card to everyone, second life card, then the secret shields.
      const players = e.view.players;
      const order: { pid: string; slot: 'life0' | 'life1' | 'shield'; card: Card | null }[] = [];
      for (const slot of ['life0', 'life1', 'shield'] as const) {
        for (const p of players) order.push({ pid: p.id, slot, card: slot === 'shield' ? null : (p.life[slot === 'life0' ? 0 : 1] ?? null) });
      }
      const gap = Math.max(55, 1600 / order.length);
      await Promise.all(
        order.map(async (o, k) => {
          await wait(k * gap);
          const seat = S.get(o.pid)!;
          drawFromDeck();
          const id = `deal${k}`;
          const faceUp = o.slot !== 'shield';
          await fly(id, {
            card: o.card,
            from: lift(deckPos(), 0.35),
            to: slotPos(seat, o.slot),
            fromFlip: FACE_DOWN,
            toFlip: faceUp ? FACE_UP : FACE_DOWN,
            fromSpin: (Math.random() - 0.5) * 0.8,
            toSpin: 0,
            toScale: seat.tile ? 0.55 : seat.scale,
            duration: 0.5,
            arc: 1.1,
            ease: 'power2.out',
            glow: faceUp ? null : '#5aa9ff',
          });
          play('place', { volume: 0.35 });
          updatePlayer(o.pid, (p) =>
            o.slot === 'shield' ? { ...p, shield: { hidden: true } } : { ...p, life: o.card ? [...p.life, o.card] : p.life },
          );
          clear(id);
        }),
      );
      await wait(250);
      useGame.setState({ focus: e.view.current });
      return;
    }

    case 'turnStart': {
      useGame.setState({ focus: e.player });
      if (e.player === LOCAL_ID) play('turn', { volume: 0.8 });
      await wait(160);
      return;
    }

    case 'reshuffle': {
      play('shuffle', { volume: 0.8 });
      log(t('log.reshuffle', { n: e.count }), 'neutral');
      ov((o) => {
        o.discardCount = 0;
      });
      const n = Math.min(8, e.count);
      await Promise.all(
        Array.from({ length: n }, async (_, i) => {
          await wait(i * 45);
          await fly(`rs${i}`, { from: lift(discardPos(), 0.1), to: lift(deckPos(), 0.3), fromFlip: FACE_DOWN, duration: 0.35, arc: 1 });
          clear(`rs${i}`);
        }),
      );
      ov((o) => {
        o.deckDelta += e.count;
      });
      return;
    }

    case 'charge': {
      const seat = S.get(e.player)!;
      drawFromDeck();
      await fly('c', {
        from: lift(deckPos(), 0.3),
        to: slotPos(seat, 'charge', e.chargeCount - 1),
        fromFlip: FACE_DOWN,
        toSpin: seat.tile ? 0 : CHARGE_SPIN,
        duration: 0.6,
        arc: 1.6,
        glow: '#ffb347',
        fromScale: 1,
        toScale: seat.scale,
      });
      burst(slotPos(seat, 'charge'), '#ffb347', 0.7);
      play('shove');
      popup(seat.tile ? popupPos(seat) : lift(slotPos(seat, 'charge'), 0.5), t('pop.charge', { n: e.chargeCount }), 'info');
      log(tYou('log.charge', you(e.player), { name: nm(e.player), n: e.chargeCount }), 'charge');
      // The committed view will show the new stack at the same spot.
      useGame.setState({ shown: { ...get().shown!, players: get().shown!.players.map((p) => (p.id === e.player ? { ...p, chargeCount: e.chargeCount } : p)) } });
      clear('c');
      return;
    }

    case 'shieldChange': {
      const target = S.get(e.target)!;
      const self = e.player === e.target;
      ov((o) => {
        o.hideShield[e.target] = true;
      });
      const oldPos = slotPos(target, 'shield');
      const discarding = e.oldShield
        ? toDiscard([{ id: 'old', from: oldPos, card: e.oldShield, flip: FACE_DOWN, scale: target.scale }])
        : Promise.resolve();
      // A shield you give yourself is yours to look at: it lands face up on your side only.
      const seen = after?.players.find((p) => p.id === e.target)?.shield;
      const seenCard = seen && !isHidden(seen) ? seen : null;
      drawFromDeck();
      await wait(120);
      await fly('ns', {
        from: lift(deckPos(), 0.3),
        to: oldPos,
        fromFlip: FACE_DOWN,
        ...(seenCard ? { card: seenCard, toFlip: FACE_UP } : {}),
        duration: 0.65,
        arc: 1.8,
        glow: '#5aa9ff',
        toScale: target.scale,
      });
      burst(oldPos, '#5aa9ff', 0.9);
      play('place');
      await Promise.all([discarding, hop(e.target)]);
      useGame.setState({
        shown: {
          ...get().shown!,
          players: get().shown!.players.map((p) =>
            p.id === e.target ? { ...p, shield: seenCard ?? { hidden: true }, shieldPrivate: !!seenCard } : p,
          ),
        },
      });
      ov((o) => {
        delete o.hideShield[e.target];
      });
      clear('ns');
      {
        const old = e.oldShield ? t('log.oldShield', { card: cardLabel(e.oldShield) }) : '';
        log(
          self
            ? tYou('log.shieldSelf', you(e.player), { name: nm(e.player), old })
            : e.target === LOCAL_ID
              ? t('log.shieldOnYou', { name: nm(e.player), old })
              : tYou('log.shieldOther', you(e.player), { name: nm(e.player), target: tgtName(e.target), old }),
          'shield',
        );
      }
      return;
    }

    case 'attack': {
      const atk = S.get(e.player)!;
      const tgt = S.get(e.target)!;
      const kind = weaponFor(e.attack);
      const W = WEAPONS[kind];
      const calm = reducedMotion();
      const q = 1 / sp();
      const all: { id: string; card: Card }[] = [
        ...e.charge.map((card, i) => ({ id: `ch${i}`, card })),
        ...(e.card ? [{ id: 'atk', card: e.card }] : []),
      ];
      const gap = Math.min(0.95, 3.4 / Math.max(1, all.length));
      const { guard, from } = duelPoints(atk, tgt);
      // The cards turn over a little towards the target, so the leaning camera keeps them in view.
      const showAt = (offset = 0): Vec3 => {
        const [x, y, z] = attackShow(atk, offset);
        return isPortrait() ? [x, y, z] : [x + (guard[0] - x + offset) * 0.25, y, z + (guard[2] - z) * 0.3];
      };
      const spread = (i: number) => (i - (all.length - 1) / 2) * gap;
      const clash = (patch: Partial<Clash>) => useGame.setState((s) => (s.clash ? { clash: { ...s.clash, ...patch } } : {}));

      pace.deadline = performance.now() + (4300 + all.length * 170) * 1.35 * q;
      // 1. Draw the attack card and lift the charge, all face down above the attacker.
      if (e.charge.length) {
        ov((o) => {
          o.hideCharge[e.player] = true;
        });
      }
      if (e.card) drawFromDeck();
      useGame.setState({ clash: { attacker: e.player, target: e.target, parts: [], attack: 0, weapon: kind, shield: null, outcome: null, damage: 0 } });
      if (!calm && !isPortrait()) {
        void move(stage.camera, { k: 1, x: guard[0] * 0.7 + from[0] * 0.3, z: guard[2] * 0.7 + from[2] * 0.3 }, 0.9 * q);
      }
      void move(stage, { dim: 1 }, 0.6 * q);
      await Promise.all(
        all.map((c, i) =>
          fly(c.id, {
            card: c.card,
            from: c.id === 'atk' ? lift(deckPos(), 0.3) : slotPos(atk, 'charge', i),
            fromSpin: c.id === 'atk' || atk.tile ? 0 : CHARGE_SPIN,
            to: showAt(spread(i)),
            fromFlip: FACE_DOWN,
            toFlip: FACE_DOWN,
            toTilt: PRESENT,
            toScale: presentScale(),
            duration: 0.5,
            arc: 0.6,
          }),
        ),
      );

      // 2. Turn them over one after the other: the sum grows card by card.
      await Promise.all(
        all.map(async (c, i) => {
          await wait(i * 170);
          play('fan', { volume: 0.5 });
          await fly(c.id, {
            card: c.card,
            from: showAt(spread(i)),
            to: lift(showAt(spread(i)), 0.25),
            fromFlip: FACE_DOWN,
            toFlip: FACE_UP,
            fromTilt: PRESENT,
            fromScale: presentScale(),
            duration: 0.34,
            arc: 0.1,
            ease: 'back.out(1.6)',
            glow: '#ff7a3d',
          });
          const parts = all.slice(0, i + 1).map((x) => x.card.rank);
          clash({ parts, attack: parts.reduce((t, n) => t + n, 0) });
        }),
      );
      await wait(300);

      // 3. The cards become a weapon as strong as their sum; the target raises their shield.
      const yaw = Math.atan2(guard[0] - from[0], guard[2] - from[2]);
      const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)];
      const forge = showAt();
      const w = stage.weapon;
      const g = stage.guard;
      const G = isPortrait() ? 1.5 : 1.75;
      const rest = shieldRest(tgt);
      const lean = shieldLean();
      // Facing the blow, but never turned so far that the arms disappear.
      const facing = Math.max(-1.25, Math.min(1.25, Math.atan2(-dx, -dz)));
      Object.assign(g, { id: e.target, x: tgt.tile ? guard[0] : rest[0], y: tgt.tile ? 0.4 : 0.5, z: tgt.tile ? guard[2] - 0.8 : rest[2], yaw: 0.16, pitch: lean * 0.7 - 0.62, roll: 0, scale: shieldRestScale(tgt) || 0.01, flash: 0 });
      // Heavy heads are flat: seen along the blow they would show only their edge.
      const tilt = W.swing ? (dx >= 0 ? -0.55 : 0.55) * Math.abs(dz) : 0;
      Object.assign(w, { kind, x: forge[0], y: forge[1], z: forge[2], yaw, pitch: W.swing ? -0.5 : 0.9, roll: tilt, scale: 0.01, heat: 2.4 });
      play('shove', { volume: 0.8 });
      await Promise.all([
        ...all.map((c, i) =>
          fly(c.id, {
            card: c.card,
            from: lift(showAt(spread(i)), 0.25),
            to: forge,
            fromFlip: FACE_UP,
            fromTilt: PRESENT,
            fromScale: presentScale(),
            toScale: 0.05,
            toSpin: (i % 2 ? 1 : -1) * 1.4,
            duration: 0.3,
            arc: 0.3,
            ease: 'power2.in',
            glow: '#ff7a3d',
          }),
        ),
        (async () => {
          await wait(190);
          play('forge', { volume: 0.55, x: forge[0], rate: 1.12 - W.weight * 0.3 });
          burst(forge, '#ffb067', 0.55 + W.weight * 0.5);
          await move(w, { scale: 1, heat: 0.12, ease: 'back.out(1.7)' }, 0.34 * q);
        })(),
        move(g, { x: guard[0], y: 0.6 * G + 0.1, z: guard[2], yaw: facing, pitch: lean - 0.12, scale: G, ease: 'back.out(1.3)' }, 0.42 * q),
      ]);
      clear(...all.map((c) => c.id));

      // 4. Wind up, then strike.
      const L = W.length;
      const reach = W.swing ? 0.8 * L : 0.92 * L;
      const hit = { x: guard[0] - dx * reach, z: guard[2] - dz * reach, y: W.swing ? 0.75 * G : 0.78 * G, pitch: W.swing ? 1.45 : 1.53 };
      const back = W.swing ? 0.5 : 1.5;
      await move(w, { x: hit.x - dx * back, y: hit.y + (W.swing ? 0.25 : 0.35), z: hit.z - dz * back, pitch: W.swing ? -0.35 : 1.42, heat: 0, ease: 'power2.out' }, (0.2 + W.weight * 0.16) * q);
      if (W.weight < 0.5) play('swing', { volume: 0.6, x: guard[0], rate: 1.1 - W.weight * 0.4 });
      else whoosh(W.weight);
      await move(w, { ...hit, ease: 'power4.in' }, (W.swing ? 0.24 : 0.17) * q);

      // 5. Contact. A hidden shield is still a secret here: metal grinds while the card turns.
      const shieldAt = slotPos(tgt, 'shield');
      const contact: Vec3 = [guard[0] - dx * 0.25, hit.y, guard[2] - dz * 0.25];
      const jolt = () => {
        useGame.setState((s) => ({ shake: s.shake + 0.22 + W.weight * 0.3 }));
        return move(g, { x: guard[0] + dx * 0.22, z: guard[2] + dz * 0.22, pitch: lean - 0.3, ease: 'power3.out' }, 0.09 * q);
      };
      burst(contact, '#ffd9a0', 0.5 + W.weight * 0.4);
      play(BLOW[kind], { volume: 0.7 + W.weight * 0.3, x: guard[0], rate: kind === 'dagger' ? 1.2 : 1 });
      thud(W.weight * 0.7);
      await jolt();
      // The owner may already see a shield they chose themselves: no flip for them.
      let revealedAt: Vec3 | null = null;
      const shownShield = get().shown?.players.find((p) => p.id === e.target)?.shield;
      if (e.shieldWasHidden && !(shownShield && !isHidden(shownShield))) {
        ov((o) => {
          o.hideShield[e.target] = true;
        });
        play('fan', { volume: 0.5 });
        if (!calm) void move(w, { roll: 0.09, ease: 'sine.inOut' }, 0.3 * q);
        // It turns over beside the raised shield, on the side nearer to the camera, not behind it.
        const sides: Vec3[] = [1, -1].map((s) => [guard[0] + dz * s * 1.75, 1.5, guard[2] - dx * s * 1.75]);
        const [near, far] = sides as [Vec3, Vec3];
        const show = near[2] - Math.abs(near[0]) * 0.3 >= far[2] - Math.abs(far[0]) * 0.3 ? near : far;
        await fly('shieldflip', {
          card: e.shield,
          from: shieldAt,
          to: show,
          fromFlip: FACE_DOWN,
          toFlip: FACE_UP,
          toTilt: PRESENT,
          fromScale: tgt.scale,
          toScale: presentScale() * 0.8,
          duration: 0.4,
          arc: 0.5,
          ease: 'power2.out',
          glow: '#5aa9ff',
        });
        revealedAt = show;
        ov((o) => {
          o.shieldCard[e.target] = e.shield;
        });
      }
      // Once attacked, the shield is public: it stops being "secret" on its owner's side.
      useGame.setState({
        shown: { ...get().shown!, players: get().shown!.players.map((p) => (p.id === e.target ? { ...p, shield: e.shield, shieldPrivate: false } : p)) },
      });
      clash({ shield: e.shield.rank, outcome: e.damage === 0 ? 'blocked' : e.hpAfter <= 0 ? 'fatal' : 'pierced', damage: e.damage });
      await wait(110);

      // 6. The shield holds and throws the weapon back, or the blow goes through to the life cards.
      let settle: Promise<unknown>;
      if (e.damage === 0) {
        burst(contact, '#8fc4ff', 1.15);
        play('guard', { volume: 0.9, x: guard[0] });
        g.flash = 1;
        settle = Promise.all([
          move(g, { x: guard[0] - dx * 0.3, z: guard[2] - dz * 0.3, pitch: lean + 0.05, flash: 0, ease: 'back.out(2.4)' }, 0.32 * q),
          move(w, { x: from[0] - dx * 0.6, z: from[2] - dz * 0.6, y: 3.4, pitch: -2.6, roll: 1.2, scale: 0.01, ease: 'power2.out' }, 0.55 * q),
        ]);
      } else {
        const power = Math.min(1, 0.35 + e.damage / 16);
        useGame.setState((s) => ({ shake: s.shake + Math.min(1, 0.35 + e.damage / 14) }));
        wreck({ pos: contact, seat: seatIndex(e.target), whole: false, power, dir: [dx, dz], scale: G });
        play('shatter', { volume: 0.5 + power * 0.45, x: guard[0], rate: 1.1 - power * 0.2 });
        thud(0.3 + power * 0.5);
        settle = Promise.all([
          move(g, { x: guard[0] + dx * 0.55, z: guard[2] + dz * 0.55, pitch: lean * 0.7 - 0.85, roll: (dx > 0 ? -1 : 1) * 0.5, ease: 'power3.out' }, 0.3 * q),
          (async () => {
            await move(w, { x: hit.x + dx * 0.95, z: hit.z + dz * 0.95, y: hit.y - 0.35, pitch: hit.pitch + 0.22, ease: 'power3.out' }, 0.16 * q);
            burst(tgt.tile ? contact : lift(slotPos(tgt, 'life1'), 0.1), '#ff4b3a', 0.7 + power * 0.8);
            await wait(120);
            await move(w, { scale: 0.01, y: 1.6, ease: 'power2.in' }, 0.26 * q);
          })(),
        ]);
      }
      ov((o) => {
        o.hp[e.target] = e.hpAfter;
      });
      popup(popupPos(tgt, 'life1'), e.damage > 0 ? `−${e.damage}` : t('pop.blocked'), e.damage > 0 ? 'damage' : 'blocked');
      log(
        (() => {
          const params = { name: nm(e.player), target: tgtName(e.target), atk: e.attack, shield: e.shield.rank, dmg: e.damage, hp: e.hpAfter };
          const ko = e.hpAfter <= 0;
          if (e.target === LOCAL_ID) return t(e.damage === 0 ? 'log.blockOnYou' : ko ? 'log.hitKoOnYou' : 'log.hitOnYou', params);
          return tYou(e.damage === 0 ? 'log.block' : ko ? 'log.hitKo' : 'log.hit', you(e.player), params);
        })(),
        e.damage > 0 ? 'hit' : 'block',
      );
      await settle;
      await wait(330);

      // 7. The shield goes back beside its owner, scarred; the spent cards go to the discard pile.
      void move(stage.camera, { k: 0 }, 0.7 * q);
      void move(stage, { dim: 0 }, 0.6 * q);
      const layDown = async () => {
        if (!revealedAt) return;
        await fly('shieldflip', { card: e.shield, from: revealedAt, to: shieldAt, fromFlip: FACE_UP, toFlip: FACE_UP, fromTilt: PRESENT, fromScale: presentScale() * 0.8, toScale: tgt.scale, duration: 0.34, arc: 0.2, glow: '#5aa9ff' });
        ov((o) => {
          delete o.hideShield[e.target];
        });
        clear('shieldflip');
      };
      await Promise.all([
        layDown(),
        move(g, { x: tgt.tile ? guard[0] : rest[0], y: tgt.tile ? 0.4 : 0.02 + 0.56 * shieldRestScale(tgt), z: tgt.tile ? guard[2] - 0.8 : rest[2], yaw: 0.16, pitch: lean * 0.7 - 0.62, roll: 0.05, scale: shieldRestScale(tgt) || 0.01 }, 0.42 * q),
        toDiscard(all.map((c) => ({ id: c.id, from: lift(shieldAt, 0.35), card: c.card, scale: tgt.scale * 0.6 }))),
      ]);
      g.id = null;
      useGame.setState({ clash: null });
      pace.deadline = Infinity;
      return;
    }

    case 'chargeLost': {
      const seat = S.get(e.player)!;
      ov((o) => {
        o.hideCharge[e.player] = true;
      });
      popup(popupPos(seat, seat.tile ? undefined : 'charge'), t('pop.chargeBroken'), 'damage', t('pop.chargeBroken.sub', { n: e.attack }));
      burst(slotPos(seat, 'charge'), '#ffb347', 1.1);
      play('break', { volume: 0.7 });
      log(tYou('log.chargeLost', you(e.player), { name: nm(e.player), cards: e.cards.map(cardLabel).join(' + ') }), 'out');
      await toDiscard(
        e.cards.map((card, i) => ({
          id: `cl${i}`,
          from: slotPos(seat, 'charge', i),
          card,
          flip: FACE_DOWN,
          scale: seat.tile ? 0.55 : seat.scale,
        })),
      );
      useGame.setState({
        shown: { ...get().shown!, players: get().shown!.players.map((p) => (p.id === e.player ? { ...p, chargeCount: 0 } : p)) },
      });
      ov((o) => {
        delete o.hideCharge[e.player];
      });
      return;
    }

    case 'chargeHeld': {
      const seat = S.get(e.player)!;
      burst(slotPos(seat, 'charge'), '#ffb347', 0.8);
      play('tap');
      popup(popupPos(seat, seat.tile ? undefined : 'charge'), t('pop.chargeHolds'), 'info', t('pop.chargeHolds.sub', { n: e.attack }));
      log(tYou('log.chargeHeld', you(e.player), { name: nm(e.player), n: e.attack }), 'charge');
      await wait(500);
      return;
    }

    case 'eliminated': {
      const seat = S.get(e.player)!;
      log(tYou('log.eliminated', you(e.player), { name: nm(e.player) }), 'out');
      popup(seat.tile ? popupPos(seat) : lift(seat.pos, 1.6), t('pop.eliminated'), 'damage');
      const at = seat.tile ? duelPoints(S.get(LOCAL_ID)!, seat).guard : shieldRest(seat);
      wreck({ pos: lift(at, 0.7), seat: seatIndex(e.player), whole: true, power: 1, dir: [0, 0], scale: seat.tile ? 1.4 : shieldRestScale(seat) * 1.25 });
      burst(at, '#ff4b3a', 1.7);
      play('fall', { x: at[0] });
      thud(0.8);
      useGame.setState((s) => ({ shake: s.shake + 0.6 }));
      ov((o) => {
        o.hideLife[e.player] = true;
        o.hideShield[e.player] = true;
        o.hideCharge[e.player] = true;
        o.shattered[e.player] = true;
      });
      await toDiscard(e.discarded.map((card, i) => ({ id: `el${i}`, from: lift(seat.pos, 0.05), card, scale: seat.scale })));
      return;
    }

    case 'lifeSwap': {
      const seat = S.get(e.player)!;
      drawFromDeck();
      ov((o) => {
        o.hideLife[e.player] = true;
      });
      const discarding = toDiscard(
        e.oldLife.map((card, i) => ({ id: `ol${i}`, from: slotPos(seat, i === 0 ? 'life0' : 'life1'), card, scale: seat.scale })),
      );
      await fly('life', { card: e.card, from: lift(deckPos(), 0.3), to: hoverPos(seat), fromFlip: FACE_DOWN, toTilt: PRESENT, toScale: 1.2, duration: 0.55 });
      await fly('life', {
        card: e.card,
        from: hoverPos(seat),
        to: lift(hoverPos(seat), 0.2),
        fromFlip: FACE_DOWN,
        toFlip: FACE_UP,
        fromTilt: PRESENT,
        fromScale: 1.2,
        duration: 0.45,
        arc: 0.1,
        ease: 'back.out(1.6)',
        glow: '#5dff9a',
      });
      await wait(450);
      await fly('life', {
        card: e.card,
        from: lift(hoverPos(seat), 0.2),
        to: slotPos(seat, 'life0'),
        fromFlip: FACE_UP,
        fromTilt: PRESENT,
        toTilt: FLAT,
        fromScale: 1.2,
        toScale: seat.scale,
        duration: 0.5,
      });
      await discarding;
      burst(slotPos(seat, 'life0'), '#5dff9a', 1);
      play('chime');
      popup(popupPos(seat), t('pop.hp', { n: e.hpAfter }), e.hpAfter >= e.hpBefore ? 'heal' : 'damage', t('pop.lifeReplaced', { n: e.hpBefore }));
      useGame.setState({
        shown: {
          ...get().shown!,
          players: get().shown!.players.map((p) => (p.id === e.player ? { ...p, life: [e.card], hp: e.hpAfter, lifeSwapUsed: true } : p)),
        },
      });
      ov((o) => {
        delete o.hideLife[e.player];
      });
      clear('life');
      log(tYou('log.lifeSwap', you(e.player), { name: nm(e.player), from: e.hpBefore, to: e.hpAfter }), 'life');
      return;
    }

    case 'lifeOffer': {
      const seat = S.get(e.player)!;
      drawFromDeck();
      const mine = e.player === LOCAL_ID;
      await fly('offer', {
        card: e.card,
        from: lift(deckPos(), 0.3),
        to: mine ? offerPos() : hoverPos(seat),
        fromFlip: FACE_DOWN,
        toFlip: mine ? FACE_UP : FACE_DOWN,
        toTilt: PRESENT,
        toScale: mine ? 2 : 1.15,
        duration: 0.7,
        arc: 0.6,
        glow: '#5dff9a',
      });
      log(tYou('log.offer', you(e.player), { name: nm(e.player) }), 'life');
      return;
    }

    case 'lifeOfferResolved': {
      const seat = S.get(e.player)!;
      const mine = e.player === LOCAL_ID;
      const at = mine ? offerPos() : hoverPos(seat);
      const scale = mine ? 2 : 1.15;
      if (e.accepted) {
        ov((o) => {
          o.hideLife[e.player] = true;
        });
        const discarding = toDiscard(
          e.oldLife.map((card, i) => ({ id: `ol${i}`, from: slotPos(seat, i === 0 ? 'life0' : 'life1'), card, scale: seat.scale })),
        );
        await fly('offer', {
          card: e.card,
          from: at,
          to: slotPos(seat, 'life0'),
          fromFlip: mine ? FACE_UP : FACE_DOWN,
          toFlip: FACE_UP,
          fromTilt: PRESENT,
          toTilt: FLAT,
          fromScale: scale,
          toScale: seat.scale,
          duration: 0.6,
          glow: '#5dff9a',
        });
        await discarding;
        burst(slotPos(seat, 'life0'), '#5dff9a', 1);
        play('chime');
        popup(popupPos(seat), t('pop.hp', { n: e.hpAfter }), 'heal', t('pop.lifeReplacedShort'));
        useGame.setState({
          shown: {
            ...get().shown!,
            players: get().shown!.players.map((p) => (p.id === e.player ? { ...p, life: [e.card], hp: e.hpAfter, lifeSwapUsed: true } : p)),
          },
        });
        ov((o) => {
          delete o.hideLife[e.player];
        });
        clear('offer');
        log(tYou('log.accept', you(e.player), { name: nm(e.player), card: cardLabel(e.card), n: e.hpAfter }), 'life');
      } else {
        clear('offer');
        await toDiscard([{ id: 'offerd', from: at, card: e.card, flip: mine ? FACE_UP : FACE_DOWN, tilt: PRESENT, scale }]);
        log(tYou('log.decline', you(e.player), { name: nm(e.player), card: cardLabel(e.card) }), 'life');
      }
      return;
    }

    case 'pass': {
      log(tYou('log.pass', you(e.player), { name: nm(e.player) }), 'neutral');
      await wait(300);
      return;
    }

    case 'gameOver': {
      log(tYou('log.win', you(e.winner), { name: nm(e.winner) }), 'life');
      const seat = S.get(e.winner)!;
      burst(seat.pos, '#f2d38f', 1.6);
      play('win');
      play('fan', { delay: 0.35, volume: 0.6 });
      useGame.setState({ focus: e.winner });
      await wait(1400);
      return;
    }
  }
}
