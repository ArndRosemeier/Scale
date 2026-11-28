/**
 * Start-up warm-up behind the loading screen: everything that would otherwise stall the first
 * seconds of play is done here.
 *
 * Shader compiles are only part of it. The first time a mesh is *drawn* the GPU process still
 * does work three's compile() never triggers: geometry and instance buffers are uploaded, textures
 * that were never bound are uploaded, and ANGLE (D3D11) builds the input-layout / render-target
 * variants of a linked program (with a cold shader cache that is the actual HLSL compile, about
 * 0.1 s per program). Those stalls happen in the GPU process — a frame that comes 200–500 ms late —
 * whenever the camera first looks at something new: measured as the big hitches when the player
 * turned round in the first seconds.
 *
 * So the warm-up
 *  1. stages one small mesh of every material that appears later (interiors, tree species, street
 *     furniture, stand-ins, cutscene content) in front of the camera,
 *  2. uploads every texture the scene references (initTexture),
 *  3. compiles the whole scene in parallel (compileAsync) before the first frame — started earlier,
 *     that frame compiled every program one after the other,
 *  4. starts the frame loop with the shader gate on (meshes appearing now — rigs that finished
 *     loading, the first crowd — compile in parallel instead of blocking a frame),
 *  5. renders real frames from several views — all round the start, plus a cutscene's shots —
 *     with every empty instanced batch (cars, crowds, FX with nothing to show yet) drawn once,
 *  6. draws the hidden stand-in people once into the shadow map (ShaderGate.primeShadows),
 *  7. waits for calm frames.
 *
 * `?warm=0` runs the previous warm-up instead (for A/B measurements).
 */
import * as THREE from 'three';
import type { Renderer } from './Renderer';

export interface WarmView {
  pos: THREE.Vector3;
  look: THREE.Vector3;
}

export interface WarmHost {
  renderer: Renderer;
  /** Resolves after the game's next frame. */
  nextFrame(): Promise<void>;
  /** Starts the game's frame loop. */
  startLoop(): void;
  gate: { enabled: boolean; readonly busy: number; waiting(): string[]; primeShadows?(o: THREE.Object3D): void };
}

export interface WarmOpts {
  /** Small meshes of content that appears later; the old warm-up compiled only these (out of view). */
  staging?: THREE.Object3D[];
  /** More of it, staged in view (the old warm-up compiled these in the background after the start). */
  later?: THREE.Object3D[];
  /** Extra views to render from (a cutscene's shots). */
  views?: WarmView[];
  /**
   * Content built over the first frames that must be compiled before play starts (the hero,
   * dressed piece by piece): waited for (at most WAIT_FOR_MS) before the calm frames.
   */
  waitFor?: Promise<unknown>[];
}

/** Longest wait for `waitFor` and, after it, for the shader gate's compiles (ms). */
const WAIT_FOR_MS = 20000;

export interface WarmReport {
  legacy: boolean;
  textures: number;
  texMs: number;
  compileMs: number;
  views: number;
  viewsMs: number;
  calmMs: number;
  totalMs: number;
  programs: number;
  /** Programs that existed when the parallel compile had finished (the rest were compiled while rendering). */
  programsCompiled: number;
  /** What the shader gate was still waiting for when the warm-up ended. */
  gateWaiting: string[];
  /** WebGPU only: node shader builds after compile, after the views, at the end. */
  nodeBuilds?: number[];
  /** WebGPU only: shadow-pass shaders built by drawing the stand-in people's shadows (castWarmShadows). */
  shadowBuilds?: number;
}

export const LEGACY_WARMUP = new URLSearchParams(location.search).get('warm') === '0';

export async function warmUp(host: WarmHost, progress: (f: number) => void, opts: WarmOpts = {}): Promise<WarmReport> {
  return LEGACY_WARMUP ? legacy(host, progress, opts) : current(host, progress, opts);
}

async function current(host: WarmHost, progress: (f: number) => void, opts: WarmOpts): Promise<WarmReport> {
  const R = host.renderer, gl = R.gl, scene = R.scene, cam = R.camera;
  const t0 = performance.now();
  const rep: WarmReport = { legacy: false, textures: 0, texMs: 0, compileMs: 0, views: 0, viewsMs: 0, calmMs: 0, totalMs: 0, programs: 0, programsCompiled: 0, gateWaiting: [] };
  // 1. Staging, in front of the camera (moved along into every view below).
  const stage = new THREE.Group();
  stage.name = 'warm-stage';
  for (const o of [...(opts.staging ?? []), ...(opts.later ?? [])]) stage.add(o);
  const placeStage = () => {
    stage.position.copy(cam.position).addScaledVector(cam.getWorldDirection(_v), 3);
    stage.updateMatrixWorld(true);
  };
  placeStage();
  scene.add(stage);
  // 2. Textures.
  const tt = performance.now();
  const seen = new Set<THREE.Texture>();
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (m) for (const x of Array.isArray(m) ? m : [m]) texturesOf(x, seen);
    const dm = (o as THREE.Mesh).customDepthMaterial;
    if (dm) texturesOf(dm, seen);
  });
  for (const t of seen) {
    // (Render targets' textures and videos are set up by their owners.)
    if ((t as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture || (t as THREE.VideoTexture).isVideoTexture) continue;
    if (!t.image && !(t as THREE.DataTexture).isDataTexture && !(t as THREE.DataArrayTexture).isDataArrayTexture) continue;
    try { gl.initTexture(t); rep.textures++; } catch { /* not uploadable yet */ }
  }
  rep.texMs = performance.now() - tt;
  progress(0.1);
  // 3. Compile, then 4. the frame loop with the gate on.
  const tc = performance.now();
  // (WebGPU: in parts, a few compiling at once, so their pipelines compile in parallel.)
  await (R.webgpu ? Promise.all(compileParts(scene, 32).map((o) => R.compileAsync(o))) : R.compileAsync(scene));
  rep.compileMs = performance.now() - tc;
  rep.programsCompiled = (gl.info.programs ?? []).length;
  const builds = (window as unknown as { nodeBuilds?: { count: number } }).nodeBuilds;
  if (builds) rep.nodeBuilds = [builds.count];
  // (Gate first: startLoop runs the first frame at once, and what that frame adds — vehicle and
  // FX batches, the first crowd — would otherwise compile one program after the other in it.)
  host.gate.enabled = true;
  host.startLoop();
  progress(0.4);
  // 5. Views: real frames from all round and from the given shots, empty batches drawn once.
  const tv = performance.now();
  const views: WarmView[] = [];
  const p = cam.position.clone();
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    views.push({ pos: p, look: p.clone().add(new THREE.Vector3(Math.sin(a), -0.12, Math.cos(a))) });
  }
  views.push({ pos: p, look: p.clone().add(new THREE.Vector3(0.2, 1, 0)) });
  views.push(...(opts.views ?? []));
  const forced: { m: THREE.InstancedMesh; culled: boolean }[] = [];
  scene.traverseVisible((o) => {
    const im = o as THREE.InstancedMesh;
    if (im.isInstancedMesh && im.count === 0 && im.instanceMatrix.count > 0) forced.push({ m: im, culled: im.frustumCulled });
  });
  const saved = { pos: cam.position.clone(), q: cam.quaternion.clone() };
  for (let i = 0; i < views.length; i++) {
    const v = views[i];
    cam.position.copy(v.pos);
    cam.lookAt(v.look);
    cam.updateMatrixWorld();
    placeStage();
    const first = i === 0;
    if (first) for (const f of forced) { f.m.count = 1; f.m.frustumCulled = false; }
    try { R.render(); } finally {
      if (first) for (const f of forced) { f.m.count = 0; f.m.frustumCulled = f.culled; }
    }
    rep.views++;
    cam.position.copy(saved.pos);
    cam.quaternion.copy(saved.q);
    await host.nextFrame();
    progress(0.4 + 0.4 * ((i + 1) / views.length));
  }
  rep.viewsMs = performance.now() - tv;
  if (builds) rep.nodeBuilds!.push(builds.count);
  scene.remove(stage);
  // Content that is still being built (the hero is dressed piece by piece over frames).
  if (opts.waitFor?.length) {
    let waiting = true;
    void Promise.all(opts.waitFor).catch(() => undefined).then(() => { waiting = false; });
    const t = performance.now();
    while (waiting && performance.now() - t < WAIT_FOR_MS) await host.nextFrame();
  }
  // The hidden stand-in people (humanoid/client/warmRigs) are never drawn: each draws once into
  // the shadow map (nothing written), so the GPU builds those shadow shader variants now and not
  // when the first such person casts a shadow in play. (The calm frames wait for it: gate.busy.)
  if (host.gate.primeShadows) scene.traverse((o) => { if (o.name === 'warm-rig') host.gate.primeShadows!(o); });
  // 7. Calm frames; meanwhile the gate's parallel compiles finish (not waiting forever on one).
  // Waited for on WebGL too: a program still compiling when play starts is drawn after the gate
  // gives up, and the driver then finishes it in that frame (a skinned garment once took 9 s
  // on Arnd's PC right after the start). A longer loading screen is the better deal.
  const tw = performance.now();
  let calm = 0;
  const busyMs = WAIT_FOR_MS;
  while ((calm < 20 || (host.gate.busy > 0 && performance.now() - tw < busyMs)) && performance.now() - tw < Math.max(8000, busyMs)) {
    const f0 = performance.now();
    await host.nextFrame();
    calm = performance.now() - f0 < 45 ? calm + 1 : 0;
    progress(0.8 + 0.2 * Math.min(1, calm / 20));
  }
  rep.calmMs = performance.now() - tw;
  // 8. WebGPU: the stand-in people cast a shadow for a few frames (after the gate's compiles: it
  // moves new meshes between layers until then).
  if (R.webgpu) {
    const before = builds?.count ?? 0;
    await castWarmShadows(host, scene);
    if (builds) rep.shadowBuilds = builds.count - before;
  }
  rep.totalMs = performance.now() - t0;
  rep.programs = (gl.info.programs ?? []).length;
  rep.gateWaiting = host.gate.waiting().slice(0, 20);
  if (builds) rep.nodeBuilds!.push(builds.count);
  return rep;
}

/** A layer only the sun's shadow camera sees during castWarmShadows. */
const WARM_LAYER = 7;
/** Frames the stand-ins cast for (async pipelines finish over a few). */
const WARM_SHADOW_FRAMES = 8;

/**
 * WebGPU: the shadow pass draws each caster with a shader of its own, which compileAsync does not
 * build; it is built when the caster first casts a shadow. The hidden stand-in people
 * (humanoid/client/warmRigs: every outfit kind at every detail level) are never drawn, so the
 * first passer-by of each kind built its shadow shader in play. Here they cast a shadow for a few
 * frames behind the loading screen: shown on a layer only the sun's shadow camera sees, so nothing
 * of them is in the picture. Casters alike share a shader (shareShadowNodes), so the people met
 * later find theirs built. After AssetGenerator's Stage.warmShadows; WebGL's way is
 * ShaderGate.primeShadows.
 */
export async function castWarmShadows(host: Pick<WarmHost, 'renderer' | 'nextFrame'>, scene: THREE.Scene): Promise<void> {
  if (!host.renderer.gl.shadowMap.enabled) return;
  let sun: THREE.DirectionalLight | null = null;
  const rigs: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if ((o as THREE.DirectionalLight).isDirectionalLight && o.castShadow) sun = o as THREE.DirectionalLight;
    if (o.name === 'warm-rig') rigs.push(o);
  });
  const light = sun as THREE.DirectionalLight | null;
  if (!light || !rigs.length) return;
  const camLayers = light.shadow.camera.layers.mask, auto = light.shadow.autoUpdate;
  const undo: (() => void)[] = [];
  for (const rig of rigs) {
    const shown = rig.visible;
    rig.visible = true;
    undo.push(() => { rig.visible = shown; });
    rig.traverse((c) => {
      const mask = c.layers.mask, culled = c.frustumCulled;
      c.layers.set(WARM_LAYER);
      c.frustumCulled = false;
      undo.push(() => { c.layers.mask = mask; c.frustumCulled = culled; });
    });
  }
  // (With a layer of its own besides 0 the shadow camera keeps its mask; three gives it the view's otherwise.)
  light.shadow.camera.layers.enable(0);
  light.shadow.camera.layers.enable(WARM_LAYER);
  try {
    for (let k = 0; k < WARM_SHADOW_FRAMES; k++) {
      light.shadow.needsUpdate = true;
      await host.nextFrame();
    }
  } finally {
    for (const u of undo) u();
    light.shadow.camera.layers.mask = camLayers;
    light.shadow.autoUpdate = auto;
    light.shadow.needsUpdate = true; // without the stand-ins again
  }
}

/**
 * The visible subtrees of `scene` as about `n` parts of similar size (by object count): groups
 * without a material of their own are opened up, largest first. Compiling the parts compiles what
 * compiling the scene does.
 */
function compileParts(scene: THREE.Scene, n: number): THREE.Object3D[] {
  const size = new Map<THREE.Object3D, number>();
  const count = (o: THREE.Object3D): number => {
    let c = 1;
    for (const ch of o.children) if (ch.visible) c += count(ch);
    size.set(o, c);
    return c;
  };
  count(scene);
  let parts = scene.children.filter((o) => o.visible);
  for (;;) {
    if (parts.length >= n) break;
    const open = parts
      .filter((o) => !(o as THREE.Mesh).material && o.children.some((c) => c.visible))
      .sort((a, b) => size.get(b)! - size.get(a)!)[0];
    if (!open) break;
    parts = parts.filter((o) => o !== open).concat(open.children.filter((c) => c.visible));
  }
  return parts;
}

/** The previous warm-up: frame loop first, compile the scene (staging out of view), calm frames. */
async function legacy(host: WarmHost, progress: (f: number) => void, opts: WarmOpts): Promise<WarmReport> {
  const R = host.renderer, scene = R.scene, cam = R.camera;
  const t0 = performance.now();
  const rep: WarmReport = { legacy: true, textures: 0, texMs: 0, compileMs: 0, views: 0, viewsMs: 0, calmMs: 0, totalMs: 0, programs: 0, programsCompiled: 0, gateWaiting: [] };
  host.startLoop();
  const warm = new THREE.Group();
  for (const o of opts.staging ?? []) warm.add(o);
  warm.position.copy(cam.position).y -= 50;
  scene.add(warm);
  const tc = performance.now();
  await R.compileAsync(scene);
  scene.remove(warm);
  rep.compileMs = performance.now() - tc;
  const tw = performance.now();
  let calm = 0;
  while (calm < 20 && performance.now() - tw < 8000) {
    const f0 = performance.now();
    await host.nextFrame();
    calm = performance.now() - f0 < 45 ? calm + 1 : 0;
    progress(Math.min(1, calm / 20));
  }
  rep.calmMs = performance.now() - tw;
  rep.totalMs = performance.now() - t0;
  rep.programs = (R.gl.info.programs ?? []).length;
  return rep;
}

const _v = new THREE.Vector3();

function texturesOf(m: THREE.Material, out: Set<THREE.Texture>): void {
  for (const v of Object.values(m)) if (v && (v as THREE.Texture).isTexture) out.add(v as THREE.Texture);
  const u = (m as THREE.ShaderMaterial).uniforms;
  if (u) for (const k in u) {
    const v = u[k]?.value;
    if (v && (v as THREE.Texture).isTexture) out.add(v as THREE.Texture);
    else if (Array.isArray(v)) for (const x of v) if (x && (x as THREE.Texture).isTexture) out.add(x as THREE.Texture);
  }
}
