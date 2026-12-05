import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box3, CanvasTexture, Group, MathUtils, Mesh, OrthographicCamera, SRGBColorSpace, RepeatWrapping, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { machineInfo, reelColor, type MachineId, type Phase } from "./machines";
import type { Named } from "./data/types";

type Triplet = [number, number, number];
const tau = Math.PI * 2;
const models = new Map<string, Promise<boolean>>();

function modelExists(url: string) {
  let check = models.get(url);
  if (!check) {
    check = fetch(url, { method: "HEAD" }).then(response =>
      response.ok && /model\/gltf-binary|application\/octet-stream/i.test(response.headers.get("content-type") ?? ""),
    ).catch(() => false);
    models.set(url, check);
  }
  return check;
}

class ModelBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function LoadedModel({ url, size }: { url: string; size: Triplet }) {
  const { scene } = useLoader(GLTFLoader, url);
  const model = useMemo(() => {
    const object = scene.clone(true);
    const box = new Box3().setFromObject(object);
    if (box.isEmpty()) throw new Error("Empty GLB model");
    const center = box.getCenter(new Vector3());
    const dims = box.getSize(new Vector3());
    const scale = Math.min(...size.map((target, axis) => target / Math.max(dims.getComponent(axis), 0.001)));
    const root = new Group();
    const offset = new Group();
    offset.position.copy(center).negate();
    offset.add(object);
    root.add(offset);
    root.scale.setScalar(scale);
    return root;
  }, [scene, size]);
  return <primitive object={model} dispose={null} />;
}

function Part({ file, position, size, children }: { file: string; position: Triplet; size: Triplet; children: ReactNode }) {
  const url = `${import.meta.env.BASE_URL}models/${file}`;
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let alive = true;
    void modelExists(url).then(found => { if (alive) setAvailable(found); });
    return () => { alive = false; };
  }, [url]);
  return <group position={position}>
    {available ? <ModelBoundary fallback={children}><Suspense fallback={children}>
      <LoadedModel url={url} size={size} />
    </Suspense></ModelBoundary> : children}
  </group>;
}

function Box({ size, color, position = [0, 0, 0], glow = false }: { size: Triplet; color: string; position?: Triplet; glow?: boolean }) {
  return <mesh position={position}><boxGeometry args={size} />
    <meshStandardMaterial color={color} roughness={0.48} metalness={0.32} emissive={glow ? color : "#000000"} emissiveIntensity={glow ? 0.55 : 0} />
  </mesh>;
}

function reelTexture(name: string | undefined, glyph: string, color: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D texture context unavailable.");
  const cells = [name ?? "—", "⋯", "◇", "⋯", "—", "⋯", "◇", "⋯"];
  cells.forEach((text, i) => {
    ctx.fillStyle = i % 2 ? "#111d28" : "#0c151e";
    ctx.fillRect(i * 256, 0, 256, 256);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.strokeRect(i * 256 + 9, 9, 238, 238);
    ctx.save();
    ctx.translate(i * 256 + 128, 128);
    ctx.rotate(Math.PI / 2);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.font = "700 72px system-ui, sans-serif";
    ctx.fillText(i === 0 ? glyph : cells[i], 0, i === 0 ? -30 : 0, 184);
    if (i === 0) {
      ctx.fillStyle = "#edf7fc";
      ctx.font = "700 33px system-ui, sans-serif";
      ctx.fillText(text, 0, 62, 208);
    }
    ctx.restore();
  });
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.offset.x = 1 / 16;
  return texture;
}

function ReelMesh({ value, color, glyph, x, width, active, settling }: {
  value: Named | null; color: string; glyph: string; x: number; width: number; active: boolean; settling: boolean;
}) {
  const mesh = useRef<Mesh>(null);
  const texture = useMemo(() => reelTexture(value?.name, glyph, color), [value?.name, glyph, color]);
  const angle = useRef(0);
  const velocity = useRef(0);
  const stopAt = useRef<number | null>(null);
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => () => texture.dispose(), [texture]);
  useFrame((_, rawDelta) => {
    if (!mesh.current) return;
    const dt = Math.min(rawDelta, 1 / 24);
    if (active && !settling) {
      stopAt.current = null;
      velocity.current = MathUtils.damp(velocity.current, 21, 13, dt);
      angle.current += velocity.current * dt;
      invalidate();
    } else if (active || stopAt.current !== null || Math.abs(angle.current) > 0.002) {
      stopAt.current ??= Math.ceil((angle.current + (active ? 0.22 : 0)) / tau) * tau;
      angle.current = MathUtils.damp(angle.current, stopAt.current, active ? 12 : 22, dt);
      velocity.current = 0;
      if (!active && Math.abs(angle.current - stopAt.current) < 0.015) {
        angle.current = 0;
        stopAt.current = null;
      } else invalidate();
    }
    mesh.current.rotation.y = angle.current;
  });
  return <group position={[x, 0, 0.61]}>
    <Box size={[width + 0.14, 1.49, 0.26]} color={color} glow position={[0, 0, -0.62]} />
    <Box size={[width + 0.08, 1.42, 0.27]} color="#111b24" position={[0, 0, -0.59]} />
    <group rotation={[0, 0, Math.PI / 2]}>
      <mesh ref={mesh}>
        <cylinderGeometry args={[0.62, 0.62, width, 48]} />
        <meshStandardMaterial attach="material-0" map={texture} emissiveMap={texture} emissive="#ffffff" emissiveIntensity={0.23} roughness={0.63} />
        <meshStandardMaterial attach="material-1" color="#253444" metalness={0.55} roughness={0.36} />
        <meshStandardMaterial attach="material-2" color="#253444" metalness={0.55} roughness={0.36} />
      </mesh>
    </group>
  </group>;
}

function LeverMesh({ x, pulling, color }: { x: number; pulling: boolean; color: string }) {
  const pivot = useRef<Group>(null);
  const invalidate = useThree(state => state.invalidate);
  useFrame((_, delta) => {
    if (!pivot.current) return;
    const target = pulling ? 1.05 : 0;
    pivot.current.rotation.x = MathUtils.damp(pivot.current.rotation.x, target, 16, Math.min(delta, 0.05));
    if (Math.abs(pivot.current.rotation.x - target) > 0.002) invalidate();
  });
  return <group position={[x, -0.26, 0.42]}>
    <Box size={[0.34, 0.46, 0.48]} color="#6c7b85" />
    <group ref={pivot}>
      <Part file="lever.glb" position={[0, 0.47, 0]} size={[0.44, 1.2, 0.44]}>
        <mesh position={[0, -0.04, 0]}><cylinderGeometry args={[0.055, 0.055, 0.9, 16]} />
          <meshStandardMaterial color="#cbd5dc" metalness={0.7} roughness={0.26} />
        </mesh>
        <mesh position={[0, 0.44, 0]}><sphereGeometry args={[0.16, 24, 16]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.42} />
        </mesh>
      </Part>
    </group>
  </group>;
}

function ContextListener({ fail }: { fail: () => void }) {
  const canvas = useThree(state => state.gl.domElement);
  useEffect(() => {
    const handler = (event: Event) => { event.preventDefault(); fail(); };
    canvas.addEventListener("webglcontextlost", handler);
    return () => canvas.removeEventListener("webglcontextlost", handler);
  }, [canvas, fail]);
  return null;
}

function FitCamera({ single }: { single: boolean }) {
  const { camera, size, invalidate } = useThree();
  useEffect(() => {
    if (!(camera instanceof OrthographicCamera)) return;
    camera.zoom = Math.min(size.width / (single ? 3.9 : 9.35), size.height / 3.12);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, size, single, invalidate]);
  return null;
}

export default function Scene({ id, values, phase, onFailure }: {
  id: MachineId; values: (Named | null)[]; phase: Phase | null; onFailure: () => void;
}) {
  const info = machineInfo[id];
  const single = id === "character";
  const body = single ? 2.62 : 7.5;
  const width = single ? 1.42 : 1.16;
  return <div className="scene" aria-hidden="true">
    <Canvas orthographic camera={{ position: [0.82, 0.68, 8.4], near: 0.1, far: 50 }}
      dpr={[1, 1.35]} frameloop="demand" gl={{ alpha: true, antialias: true, powerPreference: "low-power" }}>
      <ContextListener fail={onFailure} />
      <FitCamera single={single} />
      <ambientLight intensity={1.65} />
      <directionalLight position={[3, 5, 5]} intensity={2.1} />
      <directionalLight position={[-5, 0, -3]} color={info.color} intensity={1.5} />
      <group position={[-0.15, -0.07, 0]}>
        <Part file={single ? "body-1.glb" : "body-5.glb"} position={[0, 0, 0]} size={[body, 2.18, 0.92]}>
          <Box size={[body, 2.06, 0.86]} color="#353f4a" />
          <Box size={[body - 0.13, 1.68, 0.1]} color="#8b99a2" position={[0, 0, 0.46]} />
          <Box size={[body - 0.25, 0.12, 0.98]} color="#202e3b" position={[0, -1.01, 0]} />
          <Box size={[body - 0.38, 0.026, 0.07]} color={info.color} glow position={[0, -0.89, 0.54]} />
        </Part>
        <Part file="sign.glb" size={[body * 0.68, 0.39, 0.51]} position={[0, 1.14, 0.16]}>
          <Box size={[body * 0.68, 0.37, 0.5]} color="#243341" />
          <Box size={[body * 0.58, 0.07, 0.03]} color={info.color} glow position={[0, 0, 0.263]} />
        </Part>
        {values.map((value, i) => <ReelMesh key={i} value={value} glyph={info.glyphs[i]}
          color={reelColor(value, info.color)} x={(i - (values.length - 1) / 2) * 1.38} width={width}
          active={!!phase?.spinning[i]} settling={!!phase?.settling[i]} />)}
        <LeverMesh x={body / 2 + 0.23} pulling={!!phase?.lever} color={info.color} />
        <Part file="button.glb" size={[0.33, 0.16, 0.33]} position={[body / 2 - 0.24, -0.82, 0.54]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[0.11, 0.14, 0.08, 24]} />
            <meshStandardMaterial color={info.color} emissive={info.color} emissiveIntensity={0.68} />
          </mesh>
        </Part>
      </group>
    </Canvas>
  </div>;
}
