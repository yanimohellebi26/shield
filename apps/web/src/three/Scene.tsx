import { useRef } from 'react';
import { Canvas } from '@react-three/fiber';
import { Environment, Lightformer, PerformanceMonitor } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, Vignette, SMAA } from '@react-three/postprocessing';
import * as THREE from 'three';
import { isPortrait, seatLayouts, slotPos } from '../game/layout';
import { LOCAL_ID, useGame } from '../game/store';
import { AnchorProjector } from './anchors';
import { Bursts, CameraRig, Flyers } from './Effects';
import { Seat } from './Seat';
import { Piles, TableSurface } from './Table';
import { AimRibbon, Arms } from './Arms';
import { Room } from './Room';
import { TurnLamp, turnLight } from './TurnMark';
import { stage } from './stage';

function Seats() {
  const shown = useGame((s) => s.shown);
  useGame((s) => s.portrait);
  if (!shown) return null;
  const localIndex = Math.max(0, shown.players.findIndex((p) => p.id === LOCAL_ID));
  const layouts = seatLayouts(shown.players.length, localIndex);
  return (
    <>
      {shown.players.map((p, i) => (layouts[i]!.tile ? null : <Seat key={p.id} player={p} seat={layouts[i]!} />))}
    </>
  );
}

/** Debug switches: ?off=bloom,bursts,shadows to isolate rendering issues. */
const OFF = new Set((new URLSearchParams(location.search).get('off') ?? '').split(','));


/** Records frame durations for performance tests (read by window.__perf). */
function PerfProbe() {
  useFrame(({ gl }, dt) => {
    const w = window as unknown as { __perf?: { frames: number[]; worst: number; calls?: number; tris?: number; programs?: number } };
    w.__perf ??= { frames: [], worst: 0 };
    w.__perf.calls = Math.max(w.__perf.calls ?? 0, gl.info.render.calls);
    w.__perf.tris = Math.max(w.__perf.tris ?? 0, gl.info.render.triangles);
    w.__perf.programs = gl.info.programs?.length ?? 0;
    const ms = dt * 1000;
    w.__perf.frames.push(ms);
    if (w.__perf.frames.length > 4000) w.__perf.frames.shift();
    w.__perf.worst = Math.max(w.__perf.worst, ms);
  });
  return null;
}



/** Slow machine: draw fewer pixels, for good, rather than let the duel stutter. */
function Quality() {
  const setDpr = useThree((s) => s.setDpr);
  const step = useRef(0);
  return (
    <PerformanceMonitor
      ms={300}
      iterations={6}
      bounds={() => [32, 1000]}
      onDecline={() => {
        const steps = [Math.min(1, devicePixelRatio), 0.75, 0.55];
        if (step.current < steps.length) setDpr(steps[step.current++]!);
      }}
    />
  );
}

/** Lamp over the table. During a duel it dims and a second one follows the blow. */
function Lights() {
  const lamp = useRef<THREE.SpotLight>(null);
  const ambient = useRef<THREE.AmbientLight>(null);
  const duel = useRef<THREE.PointLight>(null);
  const dim = useRef(0);
  useFrame((_, dt) => {
    dim.current += (stage.dim - dim.current) * (1 - Math.exp(-dt * 9));
    const d = dim.current;
    if (lamp.current) lamp.current.intensity = 250 * (1 - d * 0.42) * (1 - turnLight.on * (1 - d) * 0.38);
    if (ambient.current) ambient.current.intensity = 0.42 * (1 - d * 0.35) * (1 - turnLight.on * (1 - d) * 0.25);
    if (duel.current) {
      const g = stage.guard;
      duel.current.intensity = d * (isPortrait() ? 5 : 20);
      duel.current.position.set(g.x * 0.8 + stage.weapon.x * 0.2, 4.4, g.z * 0.8 + stage.weapon.z * 0.2 + 1.6);
    }
  });
  return (
    <>
      <ambientLight ref={ambient} intensity={0.42} />
      <spotLight
        ref={lamp}
        position={[0, 16, 4]}
        angle={0.86}
        penumbra={0.9}
        intensity={250}
        color="#ffe7c2"
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-bias={-0.0002}
        shadow-normalBias={0.02}
      />
      <pointLight ref={duel} intensity={0} color="#ffe2b8" distance={9} decay={1.6} />
      <pointLight position={[-12, 5, -6]} intensity={34} color="#4a7dff" />
      <pointLight position={[11, 5, -6]} intensity={24} color="#ff8a4a" />
    </>
  );
}

/** While choosing a target: a ribbon from your seat to the opponent under the pointer. */
function Aim() {
  const aim = useGame((s) => s.aim);
  const targeting = useGame((s) => s.targeting);
  const shown = useGame((s) => s.shown);
  useGame((s) => s.portrait);
  if (!aim || !targeting || !shown) return null;
  const local = Math.max(0, shown.players.findIndex((p) => p.id === LOCAL_ID));
  const layouts = seatLayouts(shown.players.length, local);
  const i = shown.players.findIndex((p) => p.id === aim);
  if (i < 0) return null;
  const from = slotPos(layouts[local]!, targeting === 'attack' ? 'charge' : 'shield');
  return <AimRibbon from={from} to={slotPos(layouts[i]!, 'shield')} color={targeting === 'attack' ? '#ff5a3c' : '#5aa9ff'} />;
}

export function Scene() {
  const setTargeting = useGame((s) => s.setTargeting);
  return (
    <Canvas
      shadows={!OFF.has('shadows')}
      dpr={[1, 2]}
      camera={{ fov: 38, near: 0.1, far: 100, position: [0, 14, 10] }}
      gl={{ antialias: false, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 0.92 }}
      onPointerMissed={() => setTargeting(null)}
    >
      <color attach="background" args={['#06080c']} />

      <fog attach="fog" args={['#06080c', 26, 52]} />
      <Lights />

      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={0.9} position={[0, 8, 0]} rotation-x={Math.PI / 2} scale={[12, 6, 1]} />
        <Lightformer form="rect" intensity={1.2} color="#88aaff" position={[-8, 3, 4]} rotation-y={Math.PI / 2} scale={[6, 2, 1]} />
        <Lightformer form="rect" intensity={1.2} color="#ffb070" position={[8, 3, 4]} rotation-y={-Math.PI / 2} scale={[6, 2, 1]} />
      </Environment>

      <PerfProbe />
      <CameraRig />
      <Quality />
      <Room />
      <TableSurface />
      <Piles />
      <TurnLamp />
      <Seats />
      <Aim />
      <Arms />
      <Flyers />
      {!OFF.has('bursts') && <Bursts />}
      <AnchorProjector />

      {!OFF.has('bloom') && (
      <EffectComposer multisampling={0}>
        <SMAA />
        {/* Threshold above 1: only deliberate effects (sparks, rings) glow, never the card paper. */}
        <Bloom intensity={0.7} luminanceThreshold={1.05} luminanceSmoothing={0.15} mipmapBlur />
        <Vignette offset={0.25} darkness={0.75} />
      </EffectComposer>
      )}
    </Canvas>
  );
}
