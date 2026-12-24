/**
 * The weapon an attack takes the shape of. Presentation only: it shows the strength of the attack at a
 * glance and changes nothing in the rules.
 */
export type WeaponKind = 'dagger' | 'sword' | 'axe' | 'mace' | 'hammer';

/** `girth` thickens the model: seen from above the table, true proportions read as a thread. */
export const WEAPONS: Record<WeaponKind, { from: number; length: number; girth: number; swing: boolean; weight: number }> = {
  dagger: { from: 0, length: 1.7, girth: 1.7, swing: false, weight: 0.35 },
  sword: { from: 8, length: 3.1, girth: 1.9, swing: false, weight: 0.55 },
  axe: { from: 14, length: 2.3, girth: 1.25, swing: true, weight: 0.75 },
  mace: { from: 21, length: 2.6, girth: 1.3, swing: true, weight: 0.9 },
  hammer: { from: 30, length: 3, girth: 1.25, swing: true, weight: 1 },
};

export function weaponFor(attack: number): WeaponKind {
  let kind: WeaponKind = 'dagger';
  for (const k of Object.keys(WEAPONS) as WeaponKind[]) if (attack >= WEAPONS[k].from) kind = k;
  return kind;
}
