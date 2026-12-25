/**
 * World-space layout, shared by the static table and the animations.
 *
 * Landscape: every seat sits around a wide oval table (Figma "04 Desktop").
 * Portrait (phones): opponents become compact DOM tiles pinned to a grid of anchor points at the
 * top, the felt becomes a central arena, and the local seat is large at the bottom (Figma "05 Phone").
 * Cards still fly to and from each opponent's anchor, so animations land on the right tile.
 */
export type Vec3 = [number, number, number];

/** Poker-card proportions (2.5 × 3.5 in), matching the face artwork. */
export const CARD_W = 0.714;
export const CARD_H = 1.0;

let portrait = false;
export function setPortrait(p: boolean) {
  portrait = p;
}
export function isPortrait() {
  return portrait;
}

/** Landscape oval radii. */
export const TABLE_RADII: [number, number] = [9.4, 5.7];
/** Portrait arena: a full-screen vertical stadium table with opponents seated around the upper arch. */
export const ARENA = { w: 7.5, d: 13.8, z: -2.55, r: 1.75 };

export const deckPos = (): Vec3 => (portrait ? [-1.1, 0, -1.25] : [-0.9, 0, -0.1]);
export const discardPos = (): Vec3 => (portrait ? [1.1, 0, -1.25] : [0.9, 0, -0.1]);
/** Where a 1 HP offer is shown, large, in front of the camera. */
export const offerPos = (): Vec3 => (portrait ? [0, 3.8, -0.5] : [0, 4.2, 3.4]);

export type Slot = 'life0' | 'life1' | 'shield' | 'charge';
const SLOT_X: Record<Slot, number> = { life0: -1.42, life1: -0.64, shield: 0.38, charge: 1.5 };

export interface SeatLayout {
  pos: Vec3;
  scale: number;
  /** 0 for the local player, nearest the camera. */
  rel: number;
  /** Portrait opponents are drawn as DOM tiles, not 3D cards. */
  tile: boolean;
}

/**
 * Portrait opponent seats arranged clockwise in an amphitheatre arch inside the upper half
 * of the vertical table, indexed by number of opponents (1..7).
 */
const PORTRAIT_RING: Record<number, [number, number][]> = {
  1: [[0, -7.2]],
  2: [
    [-1.85, -6.8],
    [1.85, -6.8],
  ],
  3: [
    [-2.25, -5.4],
    [0, -7.6],
    [2.25, -5.4],
  ],
  4: [
    [-2.35, -4.6],
    [-1.25, -7.5],
    [1.25, -7.5],
    [2.35, -4.6],
  ],
  5: [
    [-2.35, -4.2],
    [-2.05, -6.9],
    [0, -7.85],
    [2.05, -6.9],
    [2.35, -4.2],
  ],
  6: [
    [-2.35, -3.4],
    [-2.45, -5.95],
    [-1.15, -8.05],
    [1.15, -8.05],
    [2.45, -5.95],
    [2.35, -3.4],
  ],
  7: [
    [-2.35, -3.2],
    [-2.45, -5.65],
    [-2.02, -7.85],
    [0, -8.35],
    [2.02, -7.85],
    [2.45, -5.65],
    [2.35, -3.2],
  ],
};

export function seatLayouts(n: number, localIndex: number): SeatLayout[] {
  return Array.from({ length: n }, (_, i) => {
    const rel = (i - localIndex + n) % n;
    const local = rel === 0;
    if (portrait) {
      if (local) return { pos: [-0.14, 0, 2.15], scale: 1.32, rel, tile: false };
      const ring = PORTRAIT_RING[n - 1] ?? PORTRAIT_RING[7]!;
      const [x, z] = ring[rel - 1] ?? [0, -7.8];
      return { pos: [x, 0, z], scale: 0.55, rel, tile: true };
    }
    const theta = Math.PI / 2 + (2 * Math.PI * rel) / n;
    // Up to four players leave free felt: larger cards, and side seats further in so they stay on the table.
    const roomy = n <= 4;
    const scale = local ? (roomy ? 1.5 : 1.22) : roomy ? 1.36 : n <= 6 ? 1.02 : 0.94;
    return { pos: [(roomy ? 6.2 : 7.0) * Math.cos(theta), 0, (local ? 4.25 : 4.0) * Math.sin(theta)], scale, rel, tile: false };
  });
}

/** Where a seat's card sits. Tiles collapse every slot onto the tile itself. */
export function slotPos(seat: SeatLayout, slot: Slot, stack = 0): Vec3 {
  const [x, , z] = seat.pos;
  if (seat.tile) return [x + SLOT_X[slot] * 0.25, 0.4 + stack * 0.014, z];
  return [x + SLOT_X[slot] * seat.scale, 0.012 + stack * 0.014, z];
}

/** A point above the table where drawn cards are presented to everyone. */
export function hoverPos(seat: SeatLayout, offsetX = 0): Vec3 {
  if (portrait) return [offsetX * 0.85, 3.0, -1.6];
  const [x, , z] = seat.pos;
  return [x * 0.55 + offsetX, 3.0, z * 0.55 + 1.2];
}

/** Where a popup about a seat appears: above a table seat, or just below a phone tile. */
export function popupPos(seat: SeatLayout, slot?: Slot): Vec3 {
  if (seat.tile) return [seat.pos[0], 0.6, seat.pos[2] + 1.15];
  const [x, , z] = slot ? slotPos(seat, slot) : seat.pos;
  return [x, slot ? 1.1 : 1.3, z];
}

/** Scale of cards presented in the air (attack reveal, life draws). */
export const presentScale = () => (portrait ? 1.9 : 1.6);

export function lift([x, y, z]: Vec3, dy: number): Vec3 {
  return [x, y + dy, z];
}

/** Charge piles lie sideways so they can never be mistaken for the (single) shield. */
export const CHARGE_SPIN = Math.PI / 2;

/** Rotations for a card group: tilt is rotation about X (flat = −π/2), flip about local Y (0 = face up). */
export const FLAT = -Math.PI / 2;
export const PRESENT = -0.55;
export const FACE_UP = 0;
export const FACE_DOWN = Math.PI;

/** Resting place of a player's wooden shield: left of their cards, or above them on a phone. */
export function shieldRest(seat: SeatLayout): Vec3 {
  if (portrait) return [seat.pos[0] - 1.75, 0.02, seat.pos[2] - 1.5];
  return [seat.pos[0] - 2.42 * seat.scale, 0.02, seat.pos[2] - 0.1];
}

/** Size of a resting shield; phones show the opponents as tiles, without one. */
export function shieldRestScale(seat: SeatLayout): number {
  if (seat.tile) return 0;
  return portrait ? 0.95 : Math.min(0.8, seat.scale * 0.92);
}

/** Phones look straight down on the table: shields lie further back to show their arms. */
export const shieldLean = (): number => (portrait ? -0.8 : 0);

/** Where the attack cards are turned over: in front of the attacker, clear of the top panel. */
export function attackShow(seat: SeatLayout, offset = 0): Vec3 {
  if (portrait) return hoverPos(seat, offset);
  return [seat.pos[0] * 0.55 + offset, 1.9, seat.pos[2] < -1 ? -1.1 : seat.pos[2] * 0.4 + 0.2];
}

/** Where a raised shield takes the blow, and where the weapon starts from. */
export function duelPoints(attacker: SeatLayout, target: SeatLayout): { guard: Vec3; from: Vec3 } {
  if (portrait) {
    // Phones: the tiles cover the edges, so the blow lands on the free felt in front of them.
    const guard: Vec3 = target.tile ? [target.pos[0] * 0.3, 0, -4.3] : [0.2, 0, 0.2];
    const from: Vec3 = attacker.tile ? [attacker.pos[0] * 0.5, 0, target.tile ? -1.4 : -4.6] : [0, 0, -0.4];
    return { guard, from };
  }
  const [x, , z] = slotPos(target, 'shield');
  const dx = attacker.pos[0] - x;
  const dz = attacker.pos[2] - z;
  const d = Math.hypot(dx, dz) || 1;
  const guard: Vec3 = [x + (dx / d) * 0.95, 0, z + (dz / d) * 0.95];
  const reach = Math.min(d - 1.2, 3.9);
  return { guard, from: [x + (dx / d) * reach, 0, z + (dz / d) * reach] };
}
