/**
 * Trees and street furniture culled on the GPU (WebGPU with indirect draws).
 *
 * The batches of PropRenderer are refilled by distance only: every tree within 1.5 km and every
 * lamp within 400 m is drawn, also those behind the camera (some 60% of their triangles on a
 * street). Here every prop of the loaded cells is given once to @futuremagic/instances
 * (vendor/futuremagic/instances): a compute pass tests each against the view (and the reach of its
 * shadow) and its distance every frame and packs the survivors into the lists the meshes draw
 * from, indirectly. Nothing is refilled when the camera moves or turns.
 *
 * Kinds come as the city streams in (a species and variant, a bench model), and the package wants
 * them all when its draws are made. So the draws come in generations: the kinds known at the first
 * fill, then one more whenever new kinds have turned up (not more often than every GEN_EVERY s).
 *
 * Per-instance colour and state: the package carries matrices only. A prop's matrix has a free
 * fourth row (0, 0, 0, 1), and its first three entries pass through the cull untouched, so the
 * furniture material reads them there (see `packInto`, render/webgpu/furniture.ts).
 */
import * as THREE from 'three';
import { createInstanceDraws, gpuInstancesSupported, RECORD, KIND, DITHER, FRAME, type DrawKind, type InstanceDraws } from '@futuremagic/instances';

/** What is drawn of a prop. */
export interface DrawnProp {
  kind: string;
  x: number; y: number; z: number; yaw: number; scale: number;
  color: [number, number, number];
  broken: boolean;
  dark?: boolean;
  light?: boolean;
  node?: number;
  /** Its kind here (set by `set`): index into the kinds, -1 not drawn here. */
  draw?: number;
}

/** A new generation of draws at most this often (s). */
const GEN_EVERY = 1.5;
/** The lists in use are found again once the camera has moved this far (m); a list counts within twice this of its range. */
const RECHECK = 4;
/** How far a tree's shadow reaches at a low sun (m): casters this far outside the view stay drawn. */
const SHADOW_REACH = 80;

interface Gen {
  draws: InstanceDraws;
  rec: Float32Array;
  n: number;
  /** The package's meshes with the list each draws from. */
  parts: { list: number; mesh: THREE.Mesh }[];
  used: boolean[];
}

interface Kind {
  gen: Gen;
  /** Its number in its generation. */
  k: number;
  /** Its first list in the generation, and its levels' ranges. */
  list: number;
  ranges: { near: number; far: number }[];
  /** Colour and state go into the matrix (furniture). */
  packed: boolean;
  count: number;
}

/** Whether this renderer can cull on the GPU. */
export function gpuPropsSupported(renderer: unknown): boolean {
  return gpuInstancesSupported(renderer as never);
}

/**
 * A prop's colour and state in the three free entries of its matrix (elements 3, 7, 11), so that
 * zeros (a plain matrix) mean: no tint, lamp on, signal by the clock.
 *   3: the tint, 8 bits a channel (r + g * 256 + b * 65536), 0 none
 *   7: 1 = lamp dark
 *   11: signal phase + 1 (1 red, 2 amber, 3 green), 0 = by the clock
 */
export function packInto(e: ArrayLike<number> & { [i: number]: number }, o: number, color: readonly number[], dark: boolean, phase: number): void {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  e[o + 3] = c(color[0]) + c(color[1]) * 256 + c(color[2]) * 65536;
  e[o + 7] = dark ? 1 : 0;
  e[o + 11] = phase + 1;
}

/** The key of a prop's kind here: its model, and for light terrace furniture its shorter range. */
export function drawKey(p: DrawnProp): string { return p.light ? p.kind + ':l' : p.kind; }

export class PropDraws {
  readonly group = new THREE.Group();
  private kinds: Kind[] = [];
  private index = new Map<string, number>();
  private gens: Gen[] = [];
  private lastGen = -1e9;
  /** Kinds seen that no generation draws yet. */
  private waiting = false;
  private lightDir = new THREE.Vector3(0, -1, 0);
  private checkedAt = new THREE.Vector3(NaN, NaN, NaN);
  private eye = new THREE.Vector3();
  stats = { generations: 0, kinds: 0, records: 0, draws: 0, shown: 0 };

  /**
   * `kindOf`: the levels and parts of a kind key. `near`: the props around a point (the owner's grid).
   * `light`: the sun (its shadows decide which props outside the view stay drawn).
   */
  constructor(
    private renderer: unknown,
    private kindOf: (key: string) => DrawKind,
    private near: (x: number, z: number, r: number, fn: (p: DrawnProp) => void) => void,
    private light: THREE.DirectionalLight,
    private dress: (mesh: THREE.Mesh) => void = () => {},
  ) {
    this.group.name = 'prop-draws';
  }

  /** New kinds wait for the next generation: fill again then. */
  wantsSet(t: number): boolean { return this.waiting && t - this.lastGen >= GEN_EVERY; }

  /** Every prop of the loaded cells (broken ones and signals are left out). `t`: the clock (s). */
  set(props: readonly DrawnProp[], t: number): void {
    // New kinds: one more generation.
    let fresh: string[] | null = null;
    this.waiting = false;
    for (const p of props) {
      p.draw = -1;
      if (p.broken || p.node !== undefined) continue;
      const key = drawKey(p);
      const i = this.index.get(key);
      if (i !== undefined) { p.draw = i; continue; }
      if (!fresh) fresh = [];
      if (!fresh.includes(key)) fresh.push(key);
    }
    if (fresh) {
      if (t - this.lastGen >= GEN_EVERY) {
        this.lastGen = t;
        this.generation(fresh);
        for (const p of props) if (p.draw === -1 && !p.broken && p.node === undefined) p.draw = this.index.get(drawKey(p)) ?? -1;
      } else this.waiting = true;
    }
    // Records, per generation.
    for (const k of this.kinds) k.count = 0;
    for (const g of this.gens) g.n = 0;
    for (const p of props) if (p.draw! >= 0) this.kinds[p.draw!].gen.n++;
    for (const g of this.gens) { if (g.rec.length < g.n * RECORD) g.rec = new Float32Array(Math.ceil(g.n * 1.3) * RECORD); g.n = 0; }
    let total = 0;
    for (const p of props) {
      if (p.draw! < 0) continue;
      const kind = this.kinds[p.draw!], g = kind.gen, r = g.rec, o = g.n++ * RECORD;
      const c = Math.cos(p.yaw) * p.scale, s = Math.sin(p.yaw) * p.scale;
      r[o] = c; r[o + 1] = 0; r[o + 2] = -s; r[o + 3] = 0;
      r[o + 4] = 0; r[o + 5] = p.scale; r[o + 6] = 0; r[o + 7] = 0;
      r[o + 8] = s; r[o + 9] = 0; r[o + 10] = c; r[o + 11] = 0;
      r[o + 12] = p.x; r[o + 13] = p.y; r[o + 14] = p.z; r[o + 15] = 1;
      if (kind.packed) packInto(r, o, p.color, !!p.dark, 0);
      r[o + KIND] = kind.k;
      r[o + DITHER] = 0.5;
      r[o + FRAME] = 0; // the world, not a moving frame
      kind.count++;
      total++;
    }
    for (const g of this.gens) g.draws.set(g.rec, g.n);
    this.checkedAt.set(NaN, NaN, NaN);
    this.stats.records = total;
  }

  private generation(keys: string[]): void {
    const defs = keys.map((k) => this.kindOf(k));
    const draws = createInstanceDraws(this.renderer as never, defs, { horizontal: true, shadow: { dir: this.lightDir as never, reach: SHADOW_REACH }, capacity: 1024 });
    // The lists in use are found here, from the owner's grid (the package walks every record each
    // time the camera has moved 4 m: 5 ms for 30 000 props, 20 ms for 150 000).
    (draws as unknown as { skipEmpty: () => void }).skipEmpty = () => {};
    const parts = (draws as unknown as { draws: { list: number; mesh: THREE.Mesh }[] }).draws;
    const gen: Gen = { draws, rec: new Float32Array(0), n: 0, parts, used: [] };
    let list = 0;
    keys.forEach((key, k) => {
      this.index.set(key, this.kinds.length);
      this.kinds.push({ gen, k, list, ranges: defs[k].lods.map((l) => ({ near: l.near ?? 0, far: l.far })), packed: key.startsWith('furn:'), count: 0 });
      list += defs[k].lods.length;
    });
    for (const d of parts) this.dress(d.mesh);
    this.gens.push(gen);
    this.group.add(draws.group as unknown as THREE.Object3D);
    this.stats.generations = this.gens.length;
    this.stats.kinds = this.kinds.length;
    this.stats.draws += parts.length;
  }

  /** Which lists can hold an instance near the camera: the parts of the others are hidden (an empty indirect draw still costs a draw call). */
  private inUse(eye: THREE.Vector3): void {
    const c = this.checkedAt;
    if (Math.hypot(eye.x - c.x, eye.z - c.z) < RECHECK) return; // (NaN, not checked yet, is never below)
    c.copy(eye);
    const slack = RECHECK * 2;
    let reach = 0;
    for (const g of this.gens) g.used.length = 0;
    for (const k of this.kinds) {
      k.ranges.forEach((r, j) => {
        // (Far lists, the impostors out to the horizon: in use while the kind has instances at all.)
        if (r.far > 600) k.gen.used[k.list + j] = k.count > 0;
        else { k.gen.used[k.list + j] = false; if (k.count > 0) reach = Math.max(reach, r.far); }
      });
    }
    if (reach > 0) this.near(eye.x, eye.z, reach + slack, (p) => {
      if (p.broken || p.draw === undefined || p.draw < 0) return;
      const k = this.kinds[p.draw], used = k.gen.used, d = Math.hypot(p.x - eye.x, p.z - eye.z);
      for (let j = 0; j < k.ranges.length; j++) {
        const r = k.ranges[j];
        if (!used[k.list + j] && d >= r.near - slack && d < r.far + slack) used[k.list + j] = true;
      }
    });
    let shown = 0;
    for (const g of this.gens) for (const d of g.parts) { d.mesh.visible = !!g.used[d.list]; if (d.mesh.visible) shown++; }
    this.stats.shown = shown;
  }

  /** Every frame before rendering (and before a render from another camera, then again for the game's). */
  update(camera: THREE.Camera): void {
    if (!this.gens.length) return;
    const L = this.light;
    this.lightDir.copy(L.target.position).sub(L.position);
    if (this.lightDir.lengthSq() > 0) this.lightDir.normalize(); else this.lightDir.set(0, -1, 0);
    camera.updateMatrixWorld();
    this.inUse(camera.getWorldPosition(this.eye));
    for (const g of this.gens) g.draws.update(camera as never);
  }

  /** Drawn instances per kind key and level (reads the GPU's counts back: for checks, not every frame). */
  async counts(): Promise<Record<string, number[]>> {
    const out: Record<string, number[]> = {};
    const per = new Map<Gen, number[]>();
    for (const g of this.gens) per.set(g, await g.draws.counts());
    for (const [key, i] of this.index) {
      const k = this.kinds[i], c = per.get(k.gen)!;
      out[key] = k.ranges.map((_, j) => { const at = k.gen.parts.findIndex((d) => d.list === k.list + j); return at < 0 ? 0 : c[at]; });
    }
    return out;
  }
}
