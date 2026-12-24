import { useMemo, useRef } from 'react';
import { useFrame, useLoader } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { ARENA, TABLE_RADII } from '../game/layout';
import { useGame } from '../game/store';
import { meshesOf, Optional } from './Arms';
import { stage } from './stage';

const base = import.meta.env.BASE_URL;
const FLOOR = -4.4;

// The floor fills the screen around the table: a cheap material, its relief is painted in the picture.
function Floor() {
  const map = useLoader(THREE.TextureLoader, `${base}art/floor.webp`);
  useMemo(() => {
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(7, 7);
    map.anisotropy = 4;
    map.colorSpace = THREE.SRGBColorSpace;
  }, [map]);
  return (
    <mesh rotation-x={-Math.PI / 2} position-y={FLOOR} receiveShadow>
      <planeGeometry args={[64, 64]} />
      <meshLambertMaterial map={map} color="#8f877c" />
    </mesh>
  );
}

/** Moonlight through a barred window, lying across the flagstones. */
function Moonlight() {
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 512;
    const k = c.getContext('2d')!;
    k.filter = 'blur(5px)';
    k.fillStyle = '#fff';
    for (let i = 0; i < 2; i++) for (let j = 0; j < 4; j++) k.fillRect(44 + i * 90, 90 + j * 92, 78, 80);
    k.beginPath();
    k.ellipse(128, 92, 84, 60, 0, Math.PI, 0);
    k.fill();
    return new THREE.CanvasTexture(c);
  }, []);
  return (
    <mesh rotation-x={-Math.PI / 2} rotation-z={0.7} position={[-13.4, FLOOR + 0.02, -5.5]}>
      <planeGeometry args={[6, 13]} />
      <meshBasicMaterial map={tex} color="#1c2f4d" transparent blending={THREE.AdditiveBlending} depthWrite={false} />
    </mesh>
  );
}

function Prop({ name, at, size, turn = 0, far = false }: { far?: boolean; name: string; at: [number, number, number]; size: number; turn?: number }) {
  const { scene } = useGLTF(`${base}models/props.glb`, false, false);
  const parts = useMemo(() => {
    const found = meshesOf(scene, name);
    // Pure metal only shows what it reflects, and this room reflects little: let the lamp reach the brass.
    for (const m of found) {
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.metalness = Math.min(mat.metalness, 0.55);
      if (mat.metalnessMap) mat.envMapIntensity = 2;
    }
    return found.map((m) => ({
      geometry: m.geometry,
      // On the floor, in half-light, a plain material looks the same.
      material: far ? new THREE.MeshLambertMaterial({ map: (m.material as THREE.MeshStandardMaterial).map }) : m.material,
    }));
  }, [scene, name, far]);
  return (
    <group position={at} rotation-y={turn} scale={size}>
      {parts.map((m) => (
        <mesh key={m.geometry.uuid} geometry={m.geometry} material={m.material} castShadow={!far} />
      ))}
    </group>
  );
}

let glow: THREE.CanvasTexture | null = null;
function glowTexture() {
  if (glow) return glow;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const k = c.getContext('2d')!;
  const g = k.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,196,128,0.3)');
  g.addColorStop(0.35, 'rgba(255,160,90,0.09)');
  g.addColorStop(1, 'rgba(255,120,40,0)');
  k.fillStyle = g;
  k.fillRect(0, 0, 128, 128);
  return (glow = new THREE.CanvasTexture(c));
}

/** Candle flames and the pool of light each one throws on the rail (painted: real lights cost every pixel). */
function Flames({ at }: { at: [number, number, number][] }) {
  const flames = useRef<THREE.InstancedMesh>(null);
  const pools = useRef<THREE.InstancedMesh>(null);
  const d = useMemo(() => new THREE.Object3D(), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (!flames.current || !pools.current) return;
    at.forEach((p, i) => {
      const f = 1 + Math.sin(t * 11 + i * 4) * 0.07 + Math.sin(t * 23 + i * 9) * 0.05;
      d.rotation.set(0, 0, 0);
      d.position.set(p[0] + Math.sin(t * 3 + i) * 0.012, p[1] + 0.13 * f, p[2]);
      d.scale.set(0.05, 0.15 * f, 0.05);
      d.updateMatrix();
      flames.current!.setMatrixAt(i, d.matrix);
      d.position.set(p[0], 0.24, p[2]);
      d.rotation.set(-Math.PI / 2, 0, 0);
      d.scale.setScalar(3.6 * (0.94 + f * 0.06) * (1 - stage.dim * 0.3));
      d.updateMatrix();
      pools.current!.setMatrixAt(i, d.matrix);
    });
    flames.current.instanceMatrix.needsUpdate = true;
    pools.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <>
      <instancedMesh ref={flames} args={[undefined, undefined, at.length]} frustumCulled={false}>
        <sphereGeometry args={[1, 10, 8]} />
        <meshBasicMaterial color={[4.2, 2.1, 0.7]} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={pools} args={[undefined, undefined, at.length]} frustumCulled={false}>
        <planeGeometry />
        <meshBasicMaterial map={glowTexture()} transparent blending={THREE.AdditiveBlending} depthWrite={false} />
      </instancedMesh>
    </>
  );
}

/** What stands on the table rail and around it. Everything sits between the seats, never over a card. */
function Furniture() {
  const n = useGame((s) => s.shown?.players.length ?? 0);
  const portrait = useGame((s) => s.portrait);
  const { rail, stools } = useMemo(() => {
    const at = (theta: number, k: number): [number, number] => [TABLE_RADII[0] * k * Math.cos(theta), TABLE_RADII[1] * k * Math.sin(theta)];
    const seat = (i: number) => Math.PI / 2 + (2 * Math.PI * i) / n;
    // Gaps between two opponents; the two next to the local player stay clear for the interface.
    const gaps = Array.from({ length: Math.max(0, n - 2) }, (_, i) => seat(i + 1.5));
    const angles = n === 2 ? [Math.PI * 1.18, Math.PI * 1.82] : n === 3 ? [Math.PI * 1.5, Math.PI * 0.99, Math.PI * 0.01] : gaps;
    return { rail: angles.map((a) => at(a, 1.075)), stools: Array.from({ length: n }, (_, i) => at(seat(i), 1.33)) };
  }, [n]);
  if (portrait || n === 0) return null;
  // Candles and goblets alternate.
  const candles = rail.filter((_, i) => i % 2 === 0 || rail.length < 3);
  const cups = rail.filter((_, i) => i % 2 === 1 && rail.length >= 3);
  return (
    <>
      {candles.map(([x, z], i) => (
        <Prop key={`c${i}`} name="candlestick" at={[x, 0.16, z]} size={0.95} turn={i} />
      ))}
      <Flames key={candles.length} at={candles.map(([x, z]) => [x, 1.08, z])} />
      {cups.map(([x, z], i) => (
        <Prop key={`g${i}`} name="goblet" at={[x, 0.16, z]} size={0.8} turn={i * 2} />
      ))}
      {stools.slice(1).map(([x, z], i) => (
        <Prop key={`s${i}`} far name="stool" at={[x, FLOOR, z]} size={2.9} turn={i * 1.3} />
      ))}
      <Prop far name="barrel" at={[13.6, FLOOR, -8.2]} size={3.6} />
      <Prop far name="barrel" at={[16.4, FLOOR, -5.6]} size={3.4} turn={2} />
      <Prop far name="barrel" at={[-16.8, FLOOR, 1.2]} size={3.5} turn={1} />
    </>
  );
}

/** Heavy oak pedestal: only its shadowed edge shows, but without it the table floats. */
function Pedestal() {
  const portrait = useGame((s) => s.portrait);
  return (
    <mesh position={[0, FLOOR / 2 - 0.3, portrait ? ARENA.z : 0]} scale={portrait ? [2.4, 1, 4.5] : [6.4, 1, 3.4]}>
      <cylinderGeometry args={[0.8, 1.05, -FLOOR - 0.4, 40]} />
      <meshStandardMaterial color="#1d120b" roughness={0.9} />
    </mesh>
  );
}

export function Room() {
  return (
    <>
      <Optional>
        <Floor />
      </Optional>
      <Moonlight />
      <Pedestal />
      <Optional>
        <Furniture />
      </Optional>
    </>
  );
}
