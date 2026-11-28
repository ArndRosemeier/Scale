/**
 * Standalone preview of the slimes (preview-slimes.html, underground/slimeLook.ts): the Lumen and
 * their elders, the colonies' colours, the Murk and their brutes on a dark cave floor.
 * URL: ?at=x,y,z,tx,ty,tz (camera, target) &t=<seconds> (a fixed moment, for screenshots) &hud=0.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { G } from '../render/materials/globals';
import { SlimeBatch, type SlimeLook } from '../underground/slimeLook';
import { LUMEN_COL, MURK_COL } from '../underground/deep/mesher';

const q = new URLSearchParams(location.search);
const hud = document.getElementById('hud')!;
if (q.get('hud') === '0') hud.style.display = 'none';
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.AgXToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05070a);
const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.05, 200);
const controls = new OrbitControls(camera, renderer.domElement);
const at = (q.get('at') ?? '5.5,2.2,0,0,0.4,0').split(',').map(Number);
camera.position.set(at[0], at[1], at[2]);
controls.target.set(at[3], at[4], at[5]);
scene.add(new THREE.HemisphereLight(0x8fa6c0, 0x2a2622, 0.5));
const lamp = new THREE.DirectionalLight(0xffffff, 0.5);
lamp.position.set(3, 8, 2);
scene.add(lamp);
// A rough cave floor and a back wall, so the see-through bodies have something behind them.
const rock = new THREE.MeshStandardMaterial({ color: 0x3a3d40, roughness: 0.95 });
const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60, 60, 60), rock);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
const wall = new THREE.Mesh(new THREE.BoxGeometry(0.6, 6, 40), new THREE.MeshStandardMaterial({ color: 0x4a4640, roughness: 0.95 }));
wall.position.set(-7, 3, 0);
scene.add(wall);
for (let i = 0; i < 14; i++) {
  const s = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.5 + (i % 3) * 0.4, 0.3), new THREE.MeshStandardMaterial({ color: [0x6a5a48, 0x4d5a66, 0x5c6650][i % 3], roughness: 0.9 }));
  s.position.set(-5.5 + (i % 2), s.geometry.parameters.height / 2, -10 + i * 1.5);
  scene.add(s);
}

type Rgb = [number, number, number];
interface One { look: SlimeLook; x: number; z: number; r: number; col: Rgb; glow: number; moving: boolean; yaw: number; ph: number }
const all: One[] = [];
const COLONY: Rgb[] = [[0.3, 0.95, 0.8], [0.75, 0.55, 1.0], [1.0, 0.75, 0.35]];
// Front row: Lumen (a child, dwellers in their four colours, a carrier on the move), then their elders.
LUMEN_COL.forEach((c, i) => all.push({ look: 'soft', x: 1.2, z: -3.6 + i * 0.9, r: 0.24 + i * 0.03, col: c, glow: 0.8, moving: i === 3, yaw: 0.2 - i * 0.1, ph: i * 1.7 }));
all.push({ look: 'soft', x: 1.6, z: -4.3, r: 0.13, col: LUMEN_COL[0], glow: 0.8, moving: true, yaw: 0.5, ph: 4 });
all.push({ look: 'elder', x: 0.9, z: 0.4, r: 0.44, col: LUMEN_COL[2], glow: 0.9, moving: false, yaw: 0, ph: 2.2 });
all.push({ look: 'elder', x: 1.0, z: 1.6, r: 0.55, col: LUMEN_COL[3], glow: 0.9, moving: false, yaw: -0.2, ph: 5 });
COLONY.forEach((c, i) => all.push({ look: 'soft', x: 2.6, z: -0.9 + i * 0.75, r: 0.2 + i * 0.06, col: c, glow: i === 1 ? 0.25 : 0.8, moving: false, yaw: 0.1, ph: i * 2.3 + 1 }));
// The Murk: drones and raiders, a jailer, a brute.
MURK_COL.forEach((c, i) => all.push({ look: 'murk', x: 1.0, z: 3.2 + i * 1.15, r: 0.36 + i * 0.07, col: c, glow: i === 2 ? 1.6 : 0.8, moving: i === 2, yaw: -0.25, ph: i * 2.1 }));
all.push({ look: 'brute', x: -0.4, z: 4.2, r: 0.6, col: MURK_COL[1], glow: 0.8, moving: false, yaw: -0.2, ph: 3 });
all.push({ look: 'brute', x: -1.8, z: 6.6, r: 1.0, col: MURK_COL[0], glow: 0.8, moving: false, yaw: -0.45, ph: 1 });

const batches = new Map<SlimeLook, SlimeBatch>();
for (const look of ['soft', 'elder', 'murk', 'brute'] as SlimeLook[]) { const b = new SlimeBatch(look, 64); batches.set(look, b); scene.add(...b.meshes); }
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const fixed = q.get('t');
const t0 = performance.now();
function frame(): void {
  const t = fixed !== null ? Number(fixed) : (performance.now() - t0) / 1000;
  G.uTime.value = t;
  for (const b of batches.values()) b.begin(t);
  for (const o of all) {
    const w = o.moving ? Math.sin(t * 7 + o.ph) : Math.sin(t * 1.6 + o.ph) * 0.4;
    _m.compose(_p.set(o.x, 0, o.z), _q.setFromAxisAngle(_up, -o.yaw), _s.set(o.r * (1 - w * 0.06), o.r * (1 + w * 0.12), o.r * (1 - w * 0.06)));
    batches.get(o.look)!.put(_m, o.col, o.glow, { seed: o.ph, wobble: o.moving ? 1 : 0.4, whole: true, glare: o.glow > 1 ? 1 : 0.7 });
  }
  // A bolt in the air, splashes on the floor, a carried pebble.
  const soft = batches.get('soft')!, murk = batches.get('murk')!;
  soft.put(_m.compose(_p.set(1.8, 0.9, 0.2), _q.identity(), _s.set(0.11, 0.11, 0.11)), LUMEN_COL[0], 1.6, { seed: 1, wobble: 1, whole: false });
  soft.put(_m.compose(_p.set(2.2, 0, 1.9), _q.identity(), _s.set(0.2, 0.05, 0.2)), LUMEN_COL[1], 0.6, { seed: 2, wobble: 1, whole: false });
  murk.put(_m.compose(_p.set(2.2, 0, 3.4), _q.identity(), _s.set(0.2, 0.05, 0.2)), MURK_COL[0], 0.6, { seed: 2, wobble: 1, whole: false });
  for (const b of batches.values()) b.end();
  controls.update();
  renderer.render(scene, camera);
  hud.textContent = `slimes  t ${t.toFixed(1)}  programs ${renderer.info.programs?.length ?? 0}`;
  (window as unknown as { ready: boolean }).ready = true;
  requestAnimationFrame(frame);
}
addEventListener('resize', () => { renderer.setSize(window.innerWidth, window.innerHeight); camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); });
frame();
