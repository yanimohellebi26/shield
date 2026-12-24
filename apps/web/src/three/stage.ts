import gsap from 'gsap';
import type { WeaponKind } from '../game/arsenal';

/**
 * Moving parts of an attack: the weapon, the shield that meets it, the camera and the light.
 * The director tweens these plain objects; the scene reads them every frame. Nothing here goes
 * through React, so a strike never waits for a render.
 */
export interface Pose {
  x: number;
  y: number;
  z: number;
  /** Heading, pitch, roll (radians), applied in that order. */
  yaw: number;
  pitch: number;
  roll: number;
  scale: number;
}

const pose = (): Pose => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, scale: 0 });

export const stage = {
  weapon: { ...pose(), kind: 'sword' as WeaponKind, heat: 0 },
  /** The raised shield. `id` null: every shield rests beside its player. */
  guard: { ...pose(), id: null as string | null, flash: 0 },
  /** Little hop of a resting shield, by player id (new shield, hit). */
  hop: {} as Record<string, { y: number; spin: number }>,
  camera: { k: 0, x: 0, z: 0 },
  /** 0 = table light, 1 = the duel is lit and the rest falls into shadow. */
  dim: 0,
};

/**
 * An attack has many steps and each one costs at least a frame, so a very slow device would stretch
 * it. Past this time (performance.now()), the remaining steps jump to their end.
 */
export const pace = { deadline: Infinity };
export const late = () => performance.now() > pace.deadline;

/**
 * Tween that always resolves, even if the tab sleeps or the tween is overwritten: the game waits for it.
 */
export function move(target: object, vars: gsap.TweenVars, seconds: number): Promise<void> {
  if (late()) {
    gsap.killTweensOf(target);
    const { ease: _, ...end } = vars;
    Object.assign(target, end);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      resolve();
    };
    const watchdog = setTimeout(() => {
      tween.kill();
      Object.assign(target, final);
      done();
    }, seconds * 2000 + 800);
    const { ease, ...final } = vars;
    const tween = gsap.to(target, { ...final, duration: seconds, ease: ease ?? 'power2.inOut', overwrite: 'auto', onComplete: done, onInterrupt: done });
  });
}

export function resetStage() {
  pace.deadline = Infinity;
  gsap.killTweensOf([stage.weapon, stage.guard, stage.camera, stage]);
  Object.assign(stage.weapon, pose(), { heat: 0 });
  Object.assign(stage.guard, pose(), { id: null, flash: 0 });
  Object.assign(stage.camera, { k: 0, x: 0, z: 0 });
  stage.hop = {};
  stage.dim = 0;
}
