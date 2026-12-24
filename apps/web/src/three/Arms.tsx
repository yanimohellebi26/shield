import { Component, Suspense, useMemo, useRef, type ReactNode } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { isHidden } from '@shield/engine';
import { LOCAL_ID, useGame, type Wreck } from '../game/store';
import { WEAPONS, type WeaponKind } from '../game/arsenal';
import { shieldFace } from '../game/heraldry';
import { seatLayouts, shieldLean, shieldRest, shieldRestScale, type SeatLayout, type Vec3 } from '../game/layout';
import { reducedMotion } from '../ui/prefs';
import { stage } from './stage';

const url = (name: string) => `${import.meta.env.BASE_URL}models/${name}.glb`;
export const preloadArms = () => ['weapons', 'shield', 'props'].forEach((n) => useGLTF.preload(url(n), false, false));

/** The game stays playable if a model cannot be loaded: the cards alone tell the fight. */
export class Optional extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : <Suspense fallback={null}>{this.props.children}</Suspense>;
  }
}

/** Meshes of a named node, whether glTF kept it as one mesh or split it by material. */
export function meshesOf(scene: THREE.Object3D, name: string): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  scene.getObjectByName(name)?.traverse((o) => (o as THREE.Mesh).isMesh && out.push(o as THREE.Mesh));
  return out;
}

const faces = new Map<string, THREE.MeshStandardMaterial>();
function faceMaterial(seat: number, scarred: boolean) {
  const key = `${seat}${scarred}`;
  let m = faces.get(key);
  if (!m) {
    const t = new THREE.CanvasTexture(shieldFace(seat, scarred));
    t.colorSpace = THREE.SRGBColorSpace;
    // glTF texture coordinates start at the top.
    t.flipY = false;
    t.anisotropy = 4;
    m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.72, metalness: 0.02, envMapIntensity: 0.6 });
    faces.set(key, m);
  }
  return m;
}

function ShieldBody({ seat, scarred }: { seat: number; scarred: boolean }) {
  const { scene } = useGLTF(url('shield'), false, false);
  const parts = useMemo(() => [...meshesOf(scene, 'shield'), ...meshesOf(scene, 'shield_rim')], [scene]);
  return (
    <>
      {parts.map((m) => (
        <mesh key={m.uuid} geometry={m.geometry} material={(m.material as THREE.Material).name === 'Face' ? faceMaterial(seat, scarred) : m.material} castShadow />
      ))}
    </>
  );
}

const REST_TILT = -0.62;

/** One player's shield: leaning at rest, or wherever the duel puts it. */
function PlayerShield({ id, index, seat, scarred }: { id: string; index: number; seat: SeatLayout; scarred: boolean }) {
  const ref = useRef<THREE.Group>(null);
  const rest = shieldRest(seat);
  // 0 = at rest on the cloth, 1 = lifted towards the camera: it is this player's turn.
  const up = useRef(0);
  useFrame(({ clock }, dt) => {
    const g = ref.current;
    if (!g) return;
    if (stage.guard.id === id) {
      const p = stage.guard;
      g.position.set(p.x, p.y, p.z);
      g.rotation.set(p.pitch, p.yaw, p.roll, 'YXZ');
      g.scale.setScalar(Math.max(0.001, p.scale));
      return;
    }
    // On phones the opponents are tiles: only the local player's shield lies on the table.
    const playing = useGame.getState().focus === id && !useGame.getState().dealing;
    up.current += ((playing ? 1 : 0) - up.current) * (1 - Math.exp(-dt * 7));
    const k = up.current;
    const s = shieldRestScale(seat) * (1 + k * 0.3);
    const hop = stage.hop[id];
    g.position.set(rest[0], rest[1] + (0.52 + k * 0.3) * s + (hop?.y ?? 0) + (reducedMotion() ? 0 : k * Math.sin(clock.elapsedTime * 2.2) * 0.03), rest[2]);
    g.rotation.set(REST_TILT + shieldLean() * 0.7 - k * 0.1, 0.16 + (hop?.spin ?? 0), 0.05, 'YXZ');
    g.scale.setScalar(Math.max(0.001, s));
  });
  return (
    <group ref={ref} scale={0.001}>
      <ShieldBody seat={index} scarred={scarred} />
    </group>
  );
}

function PlayerShields() {
  const shown = useGame((s) => s.shown);
  const ov = useGame((s) => s.ov);
  useGame((s) => s.portrait);
  if (!shown) return null;
  const local = Math.max(0, shown.players.findIndex((p) => p.id === LOCAL_ID));
  const layouts = seatLayouts(shown.players.length, local);
  return (
    <>
      {shown.players.map((p, i) => {
        const card = ov.shieldCard[p.id] ?? p.shield;
        if (p.eliminated || !card || ov.shattered[p.id]) return null;
        return <PlayerShield key={p.id} id={p.id} index={i} seat={layouts[i]!} scarred={!isHidden(card) && !p.shieldPrivate} />;
      })}
    </>
  );
}

const KINDS = Object.keys(WEAPONS) as WeaponKind[];

/** The striking weapon. All five are mounted once; only the one in use is visible. */
function Weapon() {
  const { scene } = useGLTF(url('weapons'), false, false);
  const ref = useRef<THREE.Group>(null);
  const kinds = useRef<(THREE.Group | null)[]>([]);
  const models = useMemo(
    () =>
      KINDS.map((k) =>
        meshesOf(scene, k).map((m) => {
          const mat = (m.material as THREE.MeshStandardMaterial).clone();
          mat.emissive = new THREE.Color('#ff6a26');
          mat.emissiveIntensity = 0;
          mat.envMapIntensity = 2.2;
          return { geometry: m.geometry, mat };
        }),
      ),
    [scene],
  );
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const w = stage.weapon;
    g.visible = w.scale > 0.01;
    if (!g.visible) return;
    g.position.set(w.x, w.y, w.z);
    g.rotation.set(w.pitch, w.yaw, w.roll, 'YXZ');
    g.scale.setScalar(w.scale);
    KINDS.forEach((k, i) => {
      kinds.current[i]!.visible = k === w.kind;
      if (k === w.kind) for (const m of models[i]!) m.mat.emissiveIntensity = w.heat;
    });
  });
  return (
    <group ref={ref} visible={false}>
      {KINDS.map((k, i) => (
        // The group's origin is the hand, a little above the pommel.
        <group key={k} ref={(el) => void (kinds.current[i] = el)} scale={[WEAPONS[k].length * WEAPONS[k].girth, WEAPONS[k].length, WEAPONS[k].length * WEAPONS[k].girth]} position-y={WEAPONS[k].length * 0.36} rotation-y={WEAPONS[k].swing ? -Math.PI / 2 : 0}>
          {models[i]!.map((m, j) => (
            <mesh key={j} geometry={m.geometry} material={m.mat} castShadow />
          ))}
        </group>
      ))}
    </group>
  );
}

const SPLINTERS = 34;
const dummy = new THREE.Object3D();

/** Splinters thrown by a blow that goes through, and the seven pieces of a shield that is destroyed. */
function WreckFx({ wreck }: { wreck: Wreck }) {
  const { scene } = useGLTF(url('shield'), false, false);
  const chips = useRef<THREE.InstancedMesh>(null);
  const shards = useRef<(THREE.Group | null)[]>([]);
  const start = useRef<number | null>(null);
  const [ox, oy, oz] = wreck.pos;
  const pieces = useMemo(
    () =>
      wreck.whole
        ? Array.from({ length: 7 }, (_, i) => {
            const node = scene.getObjectByName(`shard_${i}`);
            const at = node ? node.position.clone() : new THREE.Vector3();
            return {
              meshes: meshesOf(scene, `shard_${i}`),
              at,
              v: new THREE.Vector3(at.x * 4 + (Math.random() - 0.5) * 1.6, 2.2 + Math.random() * 2.4, (Math.random() - 0.3) * 2.6),
              w: new THREE.Vector3((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 9),
            };
          })
        : [],
    [scene, wreck],
  );
  const bits = useMemo(
    () =>
      Array.from({ length: SPLINTERS }, () => {
        const a = Math.random() * Math.PI * 2;
        const s = 0.8 + Math.random() * 3.4 * wreck.power;
        return {
          v: new THREE.Vector3(Math.cos(a) * s + wreck.dir[0] * 2.2, 1.5 + Math.random() * 3.8 * wreck.power, Math.sin(a) * s + wreck.dir[1] * 2.2),
          w: new THREE.Vector3(Math.random() * 14, Math.random() * 14, Math.random() * 14),
          size: [0.02 + Math.random() * 0.05, 0.1 + Math.random() * 0.26, 0.012 + Math.random() * 0.03] as const,
        };
      }),
    [wreck],
  );
  useFrame(({ clock }) => {
    start.current ??= clock.elapsedTime;
    const t = clock.elapsedTime - start.current;
    // Everything falls on the cloth, rests a moment, then sinks out of sight.
    const fade = Math.max(0, Math.min(1, (wreck.whole ? 2.6 : 1.7) - t) / 0.5);
    const fall = (y: number, vy: number) => {
      const ground = 0.05;
      const land = (vy + Math.sqrt(vy * vy + 4 * 5.5 * Math.max(0, y - ground))) / 11;
      return { k: Math.min(t, land), y: Math.max(ground, y + vy * t - 5.5 * t * t) };
    };
    const m = chips.current;
    if (m) {
      bits.forEach((b, i) => {
        const f = fall(oy, b.v.y);
        dummy.position.set(ox + b.v.x * f.k, f.y, oz + b.v.z * f.k);
        dummy.rotation.set(b.w.x * f.k, b.w.y * f.k, b.w.z * f.k);
        dummy.scale.set(b.size[0] * fade, b.size[1] * fade, b.size[2] * fade);
        dummy.updateMatrix();
        m.setMatrixAt(i, dummy.matrix);
      });
      m.instanceMatrix.needsUpdate = true;
    }
    pieces.forEach((p, i) => {
      const g = shards.current[i];
      if (!g) return;
      const f = fall(oy + p.at.y * wreck.scale, p.v.y);
      const down = f.y <= 0.06;
      g.position.set(ox + p.at.x * wreck.scale + p.v.x * f.k, f.y, oz + p.v.z * f.k);
      if (down) g.rotation.set(-Math.PI / 2, 0, p.w.z * f.k);
      else g.rotation.set(p.w.x * f.k, p.w.y * f.k, p.w.z * f.k);
      g.scale.setScalar(Math.max(0.001, wreck.scale * fade));
    });
  });
  return (
    <>
      <instancedMesh ref={chips} args={[undefined, undefined, SPLINTERS]} frustumCulled={false}>
        <boxGeometry />
        <meshStandardMaterial color="#a77f52" roughness={0.9} />
      </instancedMesh>
      {pieces.map((p, i) => (
        <group key={i} ref={(el) => void (shards.current[i] = el)}>
          {p.meshes.map((m) => (
            <mesh key={m.uuid} geometry={m.geometry} material={(m.material as THREE.Material).name === 'Face' ? faceMaterial(wreck.seat, true) : m.material} castShadow />
          ))}
        </group>
      ))}
    </>
  );
}

function Wrecks() {
  const wrecks = useGame((s) => s.wrecks);
  return (
    <>
      {wrecks.map((w) => (
        <WreckFx key={w.id} wreck={w} />
      ))}
    </>
  );
}

/** Ribbon from the local seat to the opponent being aimed at. */
export function AimRibbon({ from, to, color }: { from: Vec3; to: Vec3; color: string }) {
  const mat = useRef<THREE.ShaderMaterial>(null);
  const geo = useMemo(() => {
    const a = new THREE.Vector3(from[0], 0.25, from[2]);
    const b = new THREE.Vector3(to[0], 0.25, to[2]);
    const c = a.clone().lerp(b, 0.5).setY(1.7);
    const curve = new THREE.QuadraticBezierCurve3(a, c, b);
    const N = 40;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= N; i++) {
      const p = curve.getPoint(i / N);
      const d = curve.getTangent(i / N);
      const side = new THREE.Vector3(-d.z, 0, d.x).normalize().multiplyScalar(0.19);
      pos.push(p.x + side.x, p.y, p.z + side.z, p.x - side.x, p.y, p.z - side.z);
      uv.push(0, i / N, 1, i / N);
      if (i < N) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return { g, length: curve.getLength() };
  }, [from[0], from[2], to[0], to[2]]); // eslint-disable-line react-hooks/exhaustive-deps
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uLen: { value: geo.length } }), [color, geo]);
  useFrame(({ clock }) => {
    if (mat.current) mat.current.uniforms.uTime!.value = clock.elapsedTime;
  });
  return (
    <mesh geometry={geo.g}>
      <shaderMaterial
        ref={mat}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        side={THREE.DoubleSide}
        vertexShader="varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }"
        fragmentShader={`varying vec2 vUv; uniform float uTime, uLen; uniform vec3 uColor;
          void main(){
            float s = abs(vUv.x - 0.5) * 2.0;
            float chevron = fract(vUv.y * uLen * 1.5 - uTime * 1.6 + s * 0.45);
            float a = smoothstep(0.0, 0.08, chevron) * smoothstep(0.62, 0.5, chevron) * smoothstep(1.0, 0.86, s);
            a *= smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.94, vUv.y);
            gl_FragColor = vec4(uColor, a * 0.92);
          }`}
      />
    </mesh>
  );
}

export function Arms() {
  return (
    <Optional>
      <PlayerShields />
      <Weapon />
      <Wrecks />
    </Optional>
  );
}
