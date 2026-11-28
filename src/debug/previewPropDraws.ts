/**
 * Standalone check of the GPU-culled trees and street furniture (preview-propdraws.html,
 * props/PropDraws.ts): a field of props through the real PropRenderer, on WebGPU.
 * URL: ?gpu=webgpu (needed) &propcull=0 (the refilled batches instead, to compare pictures)
 *      &at=x,y,z,tx,ty,tz (camera, target) &night=1 &n=<props per side> &late=1 (half the kinds
 *      arrive later: a second generation of draws) &offscreen (headless: draw into a target).
 * `window.ready` once drawn; `window.report()` the drawn counts against the rules on the CPU.
 */
import * as THREE from 'three';
import { loadGpuKit, gpuKit, WEBGPU } from '../render/gpuMode';
import { G } from '../render/materials/globals';
import { PropType } from '../plan/cell';

const q = new URLSearchParams(location.search);
const hud = document.getElementById('hud')!;
if (q.get('hud') === '0') hud.style.display = 'none';

async function main(): Promise<void> {
  await loadGpuKit();
  if (!WEBGPU) { hud.textContent = 'add ?gpu=webgpu'; return; }
  const { PropRenderer } = await import('../props/PropRenderer');
  const { gpuPropsSupported } = await import('../props/PropDraws');
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  const renderer = await gpuKit().createPreviewRenderer(canvas, false);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  // (Headless Chrome on SwiftShader loses the device on a canvas present: `window.grabFrame()` instead.)
  if (q.has('offscreen')) gpuKit().offscreen(renderer);
  const scene = new THREE.Scene();
  const night = q.get('night') === '1';
  scene.background = new THREE.Color(night ? 0x070b18 : 0x9fc4e8);
  const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.3, 3000);
  const at = (q.get('at') ?? '0,6,0,60,2,40').split(',').map(Number);
  camera.position.set(at[0], at[1], at[2]);
  camera.lookAt(at[3], at[4], at[5]);
  const sun = new THREE.DirectionalLight(0xfff1dd, night ? 0.15 : 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -90; sc.right = 90; sc.top = 90; sc.bottom = -90; sc.near = 1; sc.far = 500;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.04;
  sun.position.set(at[0] + 90, 130, at[2] + 60);
  sun.target.position.set(at[0], 0, at[2]);
  scene.add(sun, sun.target, new THREE.HemisphereLight(0xbcd4ff, 0x4a4535, night ? 0.1 : 0.7));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshStandardMaterial({ color: 0x5a6050, roughness: 0.95 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  G.uNight.value = night ? 1 : 0;
  G.uLampOn.value = night ? 1 : 0;

  // One signalled junction at the origin, so the signals (still refilled batches) are drawn too.
  const edges = [0, 1, 2, 3].map((k) => ({ a: 0, b: k + 1, len: 60, width: 8, k }));
  const net = {
    version: 1,
    nodes: [{ signal: true, edges: [0, 1, 2, 3] }, {}, {}, {}, {}],
    edges,
    pointAt(e: { k: number }, s: number, off: number, o: { x: number; z: number; dx: number; dz: number }) {
      const a = e.k * Math.PI / 2, dx = Math.cos(a), dz = Math.sin(a);
      o.x = dx * s - dz * off; o.z = dz * s + dx * off; o.dx = dx; o.dz = dz;
    },
  };
  let green = 0;
  const props = new PropRenderer({ height: () => 0 } as never, 0.5, {} as never, net as never, (n, e) => (e + green) % 2 === 0);
  const useGpu = q.get('propcull') !== '0' && gpuPropsSupported(renderer);
  if (useGpu) props.enableGpu(renderer, sun);
  scene.add(props.group);

  // The field: a grid of props, the kind by place. Two "cells" (the second may arrive late).
  const N = Number(q.get('n') ?? 44), STEP = 14;
  const cells: number[][] = [[], []];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x = (i - N / 2) * STEP + 5, z = (j - N / 2) * STEP + 5, h = (i * 7 + j * 13) % 20, yaw = (i * 0.7 + j * 1.3) % 6.28;
    const add = (c: number, t: PropType, v: number, s = 1) => cells[c].push(t, x, z, yaw, s, v);
    if (h < 7) add(0, PropType.Tree, (i + j) % 6, 0.8 + ((i * 3 + j) % 5) * 0.1);
    else if (h < 9) add(1, PropType.Bush, i % 4, 1);
    else if (h < 11) add(0, PropType.Lamp, (i + j) % 3 === 0 ? 1 : 0);
    else if (h < 13) add(0, PropType.Bench, i);
    else if (h < 14) add(1, PropType.Bin, j);
    else if (h < 16) add(1, PropType.CafeChair, i * 2 + j);
    else if (h < 17) add(1, PropType.Parasol, i * 2 + j);
    else if (h < 18) add(1, PropType.CafeTable, i + j);
    else if (h < 19) add(1, PropType.Hydrant, i);
    else add(0, PropType.Kiosk, j);
  }
  props.addCell({ id: 1, plan: { props: cells[0], streets: [] } } as never, 'park' as never);
  const late = q.get('late') === '1';
  if (!late) props.addCell({ id: 2, plan: { props: cells[1], streets: [] } } as never, 'center' as never);

  const all = () => (props as unknown as { all: { kind: string; x: number; y: number; z: number; height: number; radius: number; broken: boolean; node?: number; light?: boolean; tree: boolean }[] }).all;
  let frames = 0;
  const tick = async (dt = 1 / 30) => {
    if (late && frames === 20) props.addCell({ id: 2, plan: { props: cells[1], streets: [] } } as never, 'center' as never);
    // Every third lamp is knocked out (state through the cull), one tree shrunk.
    if (frames === (late ? 80 : 12)) all().forEach((p, i) => { if (p.kind.includes('lamp') && i % 3 === 0) props.darken(p as never); });
    props.update(dt, camera);
    renderer.render(scene, camera);
    frames++;
    const g = props.gpu;
    hud.textContent = `${useGpu ? 'GPU culled' : 'refilled batches'}  frame ${frames}  props ${props.stats.props}  ` + (g ? `generations ${g.stats.generations} kinds ${g.stats.kinds} draws ${g.stats.shown}/${g.stats.draws}` : '');
  };

  /** What the rules say (centre in the view and in range: a lower bound; everything in range: an upper bound) against what the GPU drew. */
  const report = async () => {
    camera.updateMatrixWorld();
    const pv = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const fr = new THREE.Frustum().setFromProjectionMatrix(pv, (camera as unknown as { coordinateSystem: THREE.CoordinateSystem }).coordinateSystem);
    const v = new THREE.Vector3();
    const want = { nearIn: 0, nearAll: 0, farIn: 0, farAll: 0, furnIn: 0, furnAll: 0 };
    for (const p of all()) {
      if (p.broken || p.node !== undefined) continue;
      const d = Math.hypot(p.x - camera.position.x, p.z - camera.position.z);
      const inside = fr.containsPoint(v.set(p.x, p.y + p.height / 2, p.z));
      if (p.tree) {
        if (d < 150 - 8) { want.nearAll++; if (inside) want.nearIn++; }
        if (p.kind.startsWith('tree:') && d >= 120 + 8 && d < 1500) { want.farAll++; if (inside) want.farIn++; }
      } else {
        const r = 260 * (p.kind.includes('lamp') ? 1.6 : p.light ? 0.6 : 1);
        if (d < r - 8) { want.furnAll++; if (inside) want.furnIn++; }
      }
    }
    const info = (renderer as unknown as { info: { render: { drawCalls: number; triangles: number } } }).info.render;
    const out: Record<string, unknown> = { mode: useGpu ? 'gpu' : 'batches', frames, want, drawCalls: info.drawCalls, triangles: info.triangles, stats: props.gpu?.stats };
    if (props.gpu) {
      const c = await props.gpu.counts();
      const got = { near: 0, far: 0, furn: 0 };
      for (const [k, n] of Object.entries(c)) { if (k.startsWith('furn')) got.furn += n[0]; else { got.near += n[0]; got.far += n[1] ?? 0; } }
      out.got = got;
    }
    return out;
  };
  Object.assign(window as unknown as Record<string, unknown>, { props, camera, renderer, scene, tick, report, setGreen: (g: number) => { green = g; } });

  const fixed = q.get('frames');
  if (fixed !== null) {
    for (let i = 0; i < Number(fixed); i++) await tick();
    (window as unknown as { ready: boolean }).ready = true;
    return;
  }
  const loop = async () => { await tick(); (window as unknown as { ready: boolean }).ready = true; requestAnimationFrame(loop); };
  void loop();
}
main().catch((e) => { hud.textContent = String(e?.stack ?? e); console.error(e); });
