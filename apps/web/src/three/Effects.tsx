import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import gsap from 'gsap';
import * as THREE from 'three';
import { useGame, type Burst, type FlyerSpec } from '../game/store';
import { reducedMotion } from '../ui/prefs';
import { stage } from './stage';
import { Card3D } from './Card3D';

/** One card in flight: position on a quadratic arc, plus tilt, flip, spin and scale tweens. */
function Flyer({ spec }: { spec: FlyerSpec }) {
  const outer = useRef<THREE.Group>(null);
  const inner = useRef<THREE.Group>(null);

  useLayoutEffect(() => {
    const g = outer.current!;
    const f = inner.current!;
    const a = new THREE.Vector3(...spec.from);
    const b = new THREE.Vector3(...spec.to);
    const c = a.clone().lerp(b, 0.5);
    c.y += spec.arc;
    const p = new THREE.Vector3();
    const proxy = { t: 0 };
    const set = (t: number) => {
      const u = 1 - t;
      p.set(0, 0, 0).addScaledVector(a, u * u).addScaledVector(c, 2 * u * t).addScaledVector(b, t * t);
      g.position.copy(p);
      g.rotation.x = THREE.MathUtils.lerp(spec.fromTilt, spec.toTilt, t);
      f.rotation.y = THREE.MathUtils.lerp(spec.fromFlip, spec.toFlip, t);
      // A little roll while flipping makes the turn feel physical.
      f.rotation.z =
        THREE.MathUtils.lerp(spec.fromSpin, spec.toSpin, t) + Math.sin(t * Math.PI) * (spec.fromFlip !== spec.toFlip ? 0.25 : 0.08);
      g.scale.setScalar(THREE.MathUtils.lerp(spec.fromScale, spec.toScale, t));
    };
    set(0);
    const tween = gsap.to(proxy, {
      t: 1,
      duration: spec.duration,
      ease: spec.ease,
      onUpdate: () => set(proxy.t),
      onComplete: () => spec.onDone?.(),
    });
    return () => {
      tween.kill();
    };
  }, [spec.key]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <group ref={outer}>
      <group ref={inner}>
        <Card3D card={spec.card} glow={spec.glow} glowStrength={0.9} />
      </group>
    </group>
  );
}

export function Flyers() {
  const flyers = useGame((s) => s.flyers);
  return (
    <>
      {Object.entries(flyers).map(([id, spec]) => (
        <Flyer key={id} spec={spec} />
      ))}
    </>
  );
}

const SPARKS = 46;

/** A thin wavefront that races outwards, breaks into streaks and burns out within half a second. */
const WAVE = `
  varying vec2 vUv;
  uniform float uT, uTurn;
  uniform vec3 uColor;
  float streaks(float a) {
    return 0.5 + 0.22 * sin(a * 7.0 + uTurn) + 0.17 * sin(a * 17.0 - uTurn * 2.0) + 0.11 * sin(a * 41.0 + uTurn * 5.0);
  }
  void main() {
    float r = length(vUv);
    float front = 0.12 + 0.8 * (1.0 - exp(-uT * 6.5));
    float n = streaks(atan(vUv.y, vUv.x));
    float d = front - r;
    float edge = smoothstep(-0.012, 0.0, d) * exp(-max(d, 0.0) * mix(60.0, 16.0, n));
    float burnt = smoothstep(uT * 1.9 - 0.25, uT * 1.9, n);
    float flash = exp(-r * 5.0) * exp(-uT * 14.0) * 0.8;
    float a = (edge * burnt * (1.0 - smoothstep(0.3, 0.65, uT)) + flash) * step(r, 1.0);
    gl_FragColor = vec4(mix(uColor, vec3(1.0, 0.95, 0.85), edge * 0.5) * 1.5, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** Shockwave plus a spray of sparks. */
function BurstFx({ burst }: { burst: Burst }) {
  const ring = useRef<THREE.Mesh>(null);
  const points = useRef<THREE.Points>(null);
  const start = useRef<number | null>(null);
  const { geo, vel } = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(SPARKS * 3);
    const v: THREE.Vector3[] = [];
    for (let i = 0; i < SPARKS; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = (1.5 + Math.random() * 3.5) * burst.size;
      v.push(new THREE.Vector3(Math.cos(a) * s, 2 + Math.random() * 4 * burst.size, Math.sin(a) * s));
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return { geo: g, vel: v };
  }, [burst.size]);
  const color = useMemo(() => new THREE.Color(burst.color).multiplyScalar(3), [burst.color]);
  const wave = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uT: { value: 0 }, uColor: { value: new THREE.Color(burst.color) }, uTurn: { value: Math.random() * 6.28 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: WAVE,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [burst.color],
  );
  useEffect(() => () => wave.dispose(), [wave]);

  useFrame(({ clock }) => {
    start.current ??= clock.elapsedTime;
    const t = clock.elapsedTime - start.current;
    if (ring.current) {
      // Fast at first, then easing out to a bounded radius.
      wave.uniforms.uT!.value = t;
    }
    if (points.current) {
      const arr = geo.attributes.position!.array as Float32Array;
      for (let i = 0; i < SPARKS; i++) {
        const v = vel[i]!;
        arr[i * 3] = v.x * t;
        arr[i * 3 + 1] = Math.max(0, v.y * t - 6 * t * t);
        arr[i * 3 + 2] = v.z * t;
      }
      geo.attributes.position!.needsUpdate = true;
      (points.current.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - t * 1.4);
    }
  });

  return (
    <group position={[burst.pos[0], burst.pos[1] + 0.05, burst.pos[2]]}>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position-y={0.06} material={wave}>
        <planeGeometry args={[5.2 * burst.size, 5.2 * burst.size]} />
      </mesh>
      <points ref={points} geometry={geo}>
        <pointsMaterial color={color} size={0.09} transparent depthWrite={false} toneMapped={false} blending={THREE.AdditiveBlending} />
      </points>
    </group>
  );
}

export function Bursts() {
  const bursts = useGame((s) => s.bursts);
  return (
    <>
      {bursts.map((b) => (
        <BurstFx key={b.id} burst={b} />
      ))}
    </>
  );
}

/** Fits the table to the viewport and applies decaying screen shake on impacts. */
export function CameraRig() {
  const { camera, size } = useThree();
  const shake = useGame((s) => s.shake);
  const trauma = useRef(0);
  const last = useRef(shake);
  // Smoothed duel framing: k = how close, x and z = where the blow lands.
  const near = useRef({ k: 0, x: 0, z: 0 });

  useFrame((_, dt) => {
    if (shake !== last.current) {
      trauma.current = Math.min(1, trauma.current + (shake - last.current));
      last.current = shake;
    }
    const aspect = size.width / size.height;
    let base: THREE.Vector3;
    let look: number;
    if (aspect < 1) {
      // Phones (portrait): steep overhead view so the vertical table edges stay nearly parallel to the screen.
      const fit = Math.max(1, 0.462 / aspect);
      base = new THREE.Vector3(0, 28.2 * fit, 2.6 * fit);
      look = -2.45;
    } else {
      // Keep the whole oval in frame: wider screens sit lower and closer.
      const fit = aspect >= 1.6 ? 1 : 1.6 / aspect;
      base = new THREE.Vector3(0, 15.2 * fit, 11.4 * Math.min(fit, 1.35));
      look = 1.9;
    }
    const n = near.current;
    const ease = 1 - Math.exp(-dt * 7);
    n.k += (stage.camera.k - n.k) * ease;
    if (stage.camera.k > 0) {
      n.x += (stage.camera.x - n.x) * ease;
      n.z += (stage.camera.z - n.z) * ease;
    }
    // Lean in towards the duel, lower than the usual view so that weapon and shield stand up.
    const lean = n.k * 0.5;
    base.x += n.x * lean * 1.5;
    base.y -= base.y * lean * 0.85;
    base.z += (n.z * 0.6 - base.z * 0.12) * lean * 1.6;
    const lookX = n.x * lean * 1.75;
    look += (n.z - look) * lean * 1.5;
    const t = trauma.current;
    const k = reducedMotion() ? 0 : t * t * 0.22;
    const time = performance.now() / 1000;
    camera.position.set(base.x + Math.sin(time * 47) * k, base.y + Math.sin(time * 39) * k, base.z + Math.cos(time * 43) * k);
    camera.lookAt(lookX, lean * 1.3, look);
    trauma.current = Math.max(0, t - dt * 1.8);
  });
  return null;
}
