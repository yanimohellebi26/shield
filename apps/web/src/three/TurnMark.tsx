import { useMemo, useEffect, useRef } from 'react';
import { useFrame, useLoader } from '@react-three/fiber';
import * as THREE from 'three';
import { isPortrait, seatLayouts, type SeatLayout } from '../game/layout';
import { LOCAL_ID, useGame } from '../game/store';
import { reducedMotion } from '../ui/prefs';
import { Optional } from './Arms';
import { stage } from './stage';

/**
 * Whose turn it is, told by light: a lamp above the table swings to the player, the room
 * falls back a little (Lights in Scene.tsx reads `turnLight.on`), their cards rise (Seat.tsx)
 * and a frame of molten gold runs around them (SeatMark).
 */
export const turnLight = { on: 0 };

export function TurnLamp() {
  const lamp = useRef<THREE.SpotLight>(null);
  const target = useMemo(() => new THREE.Object3D(), []);
  const at = useRef<{ x: number; z: number } | null>(null);
  useFrame((_, dt) => {
    if (!lamp.current) return;
    const { focus, shown, dealing, targeting } = useGame.getState();
    const i = shown ? shown.players.findIndex((p) => p.id === focus && !p.eliminated) : -1;
    const seat = i < 0 ? null : seatLayouts(shown!.players.length, Math.max(0, shown!.players.findIndex((p) => p.id === LOCAL_ID)))[i];
    // On a phone, opponents are drawn as tiles over the table: only the local seat has cards to light.
    const lit = !!seat && !seat.tile && !dealing && !targeting;
    turnLight.on += ((lit ? 1 : 0) - turnLight.on) * (1 - Math.exp(-dt * 5));
    if (seat && lit) {
      const ease = reducedMotion() || !at.current ? 1 : 1 - Math.exp(-dt * 6);
      at.current ??= { x: seat.pos[0], z: seat.pos[2] };
      at.current.x += (seat.pos[0] - at.current.x) * ease;
      at.current.z += (seat.pos[2] - at.current.z) * ease;
    }
    if (at.current) {
      target.position.set(at.current.x, 0, at.current.z);
      lamp.current.position.set(at.current.x * 0.55, 8, at.current.z * 0.55 + 0.6);
    }
    lamp.current.intensity = turnLight.on * (1 - stage.dim) * (isPortrait() ? 58 : 52);
  });
  return (
    <>
      <primitive object={target} />
      <spotLight ref={lamp} target={target} intensity={0} angle={0.4} penumbra={1} decay={1.6} color="#ffe3b3" />
    </>
  );
}

export type MarkKind = 'turn' | 'attack' | 'shield';
const TINT: Record<Exclude<MarkKind, 'turn'>, string> = { attack: '#ff3a24', shield: '#3f8dff' };

/** A possible target: coloured light soaking into the cloth under the cards. Drawn under their frame. */
export function TargetGlow({ seat, kind, aimed }: { seat: SeatLayout; kind: 'attack' | 'shield'; aimed: boolean }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color(TINT[kind]) }, uPower: { value: 0 } },
        vertexShader: 'varying vec2 vP; void main(){ vP = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `
          varying vec2 vP; uniform vec3 uColor; uniform float uPower;
          void main() {
            float d = length(max(abs(vP) - vec2(0.42, 0.2), 0.0) / vec2(0.58, 0.8));
            float a = pow(clamp(1.0 - d, 0.0, 1.0), 2.2);
            gl_FragColor = vec4(uColor, a * uPower);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [kind],
  );
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame(({ clock }, dt) => {
    const breathe = reducedMotion() ? 0 : Math.sin(clock.elapsedTime * 5) * 0.06;
    const goal = aimed ? 0.62 + breathe : 0.2;
    mat.uniforms.uPower!.value += (goal - mat.uniforms.uPower!.value) * (1 - Math.exp(-dt * 12));
  });
  return (
    <mesh position={[seat.pos[0], 0.003, seat.pos[2]]} rotation-x={-Math.PI / 2} scale={seat.scale} material={mat}>
      <planeGeometry args={[5.4, 2.9]} />
    </mesh>
  );
}

/** Molten-gold noise, baked with FastNoise Lite (tools/noise/bake.mjs). */
function useNoise() {
  const t = useLoader(THREE.TextureLoader, `${import.meta.env.BASE_URL}art/molten.webp`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

const vertex = 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

/**
 * Heraldic frame cut into the cloth around a seat's cards. Molten metal runs from the shield, at the
 * left end, and closes at the other end; then it cools to a steady glow.
 */
const frameFragment = `
  varying vec2 vP;
  uniform vec2 uHalf;
  uniform float uTime, uReveal, uPower;
  uniform vec3 uCold, uHot;
  uniform sampler2D uNoise;
  // Box with cut corners.
  float box(vec2 p, vec2 b, float cut) {
    vec2 q = abs(p) - b;
    float d = max(q.x, q.y);
    return max(d, (q.x + q.y + cut) * 0.7071);
  }
  float line(float d, float w) { return smoothstep(w + 0.012, w - 0.004, abs(d)); }
  void main() {
    vec2 p = vP;
    vec2 a = abs(p);
    float n = texture2D(uNoise, p * vec2(0.3, 0.42) + vec2(uTime * 0.035, -uTime * 0.02)).r;
    float outer = box(p, uHalf, 0.26);
    float inner = box(p, uHalf - 0.085, 0.24);
    // The outer line opens in the middle of each long side, for the tag and the name plate.
    float gap = smoothstep(0.62, 0.72, a.x);
    float ink = line(outer, 0.021) * gap + line(inner, 0.007) * 0.7 * gap;
    // Lozenges at the two ends, small ones where the line opens.
    float end = a.x - uHalf.x;
    ink = max(ink, smoothstep(0.012, -0.012, abs(end) + a.y * 0.62 - 0.1));
    ink = max(ink, smoothstep(0.012, -0.012, abs(a.x - 0.66) + abs(a.y - uHalf.y) - 0.052));
    // Metal flows from left to right.
    float s = (p.x + uHalf.x) / (2.0 * uHalf.x);
    float front = uReveal * 1.25 - s + (n - 0.5) * 0.16;
    float shown = smoothstep(0.0, 0.05, front);
    float fresh = shown * smoothstep(0.34, 0.0, front) * step(uReveal, 0.999);
    float vein = smoothstep(0.5, 0.86, n);
    vec3 metal = mix(uCold, uHot, clamp(vein * 0.75 + fresh, 0.0, 1.0)) * (1.0 + fresh * 2.2 + vein * 0.55 * uPower);
    // Heat spread in the cloth: inside the frame, stronger near the lines.
    float glow = exp(-abs(outer) * 7.5) * 0.2 * (0.7 + n * 0.6);
    float bed = smoothstep(0.0, -0.5, outer) * 0.06;
    float alpha = ink * (0.86 + 0.14 * vein) + (1.0 - ink) * (glow + bed) * uPower;
    gl_FragColor = vec4(mix(uCold, metal, ink), alpha * shown);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const EMBERS = 16;
const emberVertex = `
  attribute vec4 aSeed;
  uniform float uTime, uPower, uSize;
  varying float vA;
  void main() {
    float life = fract(uTime * (0.16 + aSeed.w * 0.16) + aSeed.z);
    vec3 q = position + vec3(sin(uTime * 1.3 + aSeed.x * 9.0) * 0.07, life * (0.5 + aSeed.y * 0.6), life * -0.12);
    vA = sin(life * 3.1416) * uPower * (0.35 + aSeed.x * 0.65);
    vec4 mv = modelViewMatrix * vec4(q, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * (0.5 + aSeed.y) / -mv.z;
  }`;
const emberFragment = `
  varying float vA; uniform vec3 uHot;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    gl_FragColor = vec4(uHot * 1.6, smoothstep(0.5, 0.05, d) * vA);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const METAL: Record<MarkKind, [string, string]> = {
  turn: ['#b98a3c', '#ffd98c'],
  attack: ['#a8281c', '#ff7a4a'],
  shield: ['#2f62a8', '#9fd0ff'],
};

function Frame({ seat, kind, aimed }: { seat: SeatLayout; kind: MarkKind; aimed: boolean }) {
  const noise = useNoise();
  const portrait = isPortrait();
  const half = useMemo(() => new THREE.Vector2(portrait ? 2.0 : 2.16, 0.8), [portrait]);
  const u = useMemo(
    () => ({
      uHalf: { value: half },
      uTime: { value: 0 },
      uReveal: { value: 0 },
      uPower: { value: 1 },
      uCold: { value: new THREE.Color(METAL[kind][0]) },
      uHot: { value: new THREE.Color(METAL[kind][1]) },
      uNoise: { value: noise },
      uSize: { value: 0 },
    }),
    [half, kind, noise],
  );
  // Built by hand: the uniforms object must stay shared, and JSX materials would copy it.
  const metal = useMemo(() => new THREE.ShaderMaterial({ uniforms: u, vertexShader: vertex, fragmentShader: frameFragment, transparent: true, depthWrite: false }), [u]);
  const fire = useMemo(
    () => new THREE.ShaderMaterial({ uniforms: u, vertexShader: emberVertex, fragmentShader: emberFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    [u],
  );
  const embers = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos: number[] = [];
    const seed: number[] = [];
    for (let i = 0; i < EMBERS; i++) {
      const side = i % 2 ? 1 : -1;
      const x = (0.7 + Math.random() * (half.x - 0.8)) * (Math.random() < 0.5 ? -1 : 1);
      pos.push(x, 0.02, side * half.y);
      seed.push(Math.random(), Math.random(), Math.random(), Math.random());
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 4));
    return g;
  }, [half]);
  useEffect(
    () => () => {
      embers.dispose();
      metal.dispose();
      fire.dispose();
    },
    [embers, metal, fire],
  );
  useFrame(({ size, viewport }, dt) => {
    const still = reducedMotion();
    u.uReveal.value = still ? 1 : Math.min(1, u.uReveal.value + Math.min(dt, 0.1) / (kind === 'turn' ? 0.75 : 0.3));
    if (!still) u.uTime.value += dt;
    // The duel has the stage: the frame fades back while it plays.
    const power = (aimed ? 1.7 : 1) * (1 - stage.dim * 0.65);
    u.uPower.value += (power - u.uPower.value) * (1 - Math.exp(-dt * 10));
    u.uSize.value = size.height * viewport.dpr * 0.1;
  });
  return (
    <group position={[seat.pos[0] + (portrait ? 0.14 : 0.04) * seat.scale, 0.006, seat.pos[2]]} scale={seat.scale}>
      <mesh rotation-x={-Math.PI / 2} material={metal}>
        <planeGeometry args={[half.x * 2 + 0.7, half.y * 2 + 0.7]} />
      </mesh>
      {!reducedMotion() && (kind === 'turn' || aimed) && (
        <points geometry={embers} material={fire} frustumCulled={false} />
      )}
    </group>
  );
}

/** Frame around a seat: whose turn it is, or a possible target. */
export function SeatMark(props: { seat: SeatLayout; kind: MarkKind; aimed: boolean }) {
  return (
    <Optional>
      <Frame key={props.kind} {...props} />
    </Optional>
  );
}
