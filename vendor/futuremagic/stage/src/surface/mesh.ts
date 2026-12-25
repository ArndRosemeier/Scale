/**
 * The surface's one vertex layout (material.ts): every mesh it draws carries the same attributes and is drawn as
 * instances, one or many. Three keys a shader by the attributes a mesh has, so one layout for all is what keeps the
 * surface one shader. Vertices are interleaved in one buffer and instances in another (WebGPU allows a draw 8
 * vertex buffers and 16 attributes: this layout uses 15).
 *
 * A vertex: position, normal, uv, colour and keep (rgb, and `keep`: the fragment is cut where it is below 0, a hem),
 * its look (the look's number, the wind's weight `sway`, its colour `slot` in its instance's palette row, and the
 * optional `part` it belongs to), and its skin (four bones and weights; weights 0: rigid).
 *
 * An instance: its matrix, its tint and palette row (tables.ts `Palette`), its two poses (frames of the pose atlas
 * and the share between them; the second fading out), its opacity (dithered: nothing is sorted), and the range of
 * eye distances it is drawn at (near, far).
 */
import { BufferGeometry, Float32BufferAttribute, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBuffer, InterleavedBufferAttribute, Mesh, type Material, type Matrix4 } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * A piece of a thing. Its geometry has a position and may have a normal, uv, colour (rgb, or rgba whose a is
 * `keep`), skinIndex and skinWeight, and per vertex `look`, `sway`, `slot`, `part` and `keep`; what it lacks is
 * filled: white, uv 0, rigid, the piece's `look`, sway 1, slot 0 (its own colour), part 0 (always shown), keep 1.
 *
 * `twoSided`: its back faces are drawn too, as triangles of their own (a double-sided material is another shader):
 * `true` turns their normals round; `{ inside }` also gives them that colour (linear rgb: a sleeve's dark inside);
 * `'same normals'` keeps their normals (a leaf card lit as its crown).
 */
export interface Piece {
  readonly geometry: BufferGeometry;
  readonly look?: number;
  readonly twoSided?: boolean | 'same normals' | { readonly inside: readonly [number, number, number] };
}

/** The vertex attributes and their widths, in their order in the interleaved buffer. */
const VERTEX: readonly (readonly [string, number])[] = [['position', 3], ['normal', 3], ['uv', 2], ['color', 4], ['look', 4], ['skinIndex', 4], ['skinWeight', 4]];
/** The instance attributes and their widths. */
const INSTANCE: readonly (readonly [string, number])[] = [['iM0', 4], ['iM1', 4], ['iM2', 4], ['iM3', 4], ['iColor', 4], ['iPoseA', 4], ['iPoseB', 4], ['iRange', 2]];
export const SURFACE_ATTRIBUTES = VERTEX.map(([name]) => name);
export const INSTANCE_ATTRIBUTES = INSTANCE.map(([name]) => name);
const stride = (list: readonly (readonly [string, number])[]): number => list.reduce((n, [, w]) => n + w, 0);
const VERTEX_STRIDE = stride(VERTEX);
/** Floats an instance takes in `SurfaceDraw.data`. */
export const INSTANCE_STRIDE = stride(INSTANCE);
/**
 * Where an instance's fields are in its floats: the matrix (column-major), the tint (linear rgb) and palette row,
 * pose A (frame, next frame, share of the next, weight of pose B), pose B (frame, next frame, share) and the opacity,
 * the range (near, far metres from the eye).
 */
export const AT = { matrix: 0, tint: 16, row: 19, poseA: 20, poseB: 24, opacity: 27, range: 28 } as const;
/** A range that draws an instance at every distance. */
const EVERYWHERE = [0, 1e30] as const;

/** A per-vertex attribute of `g` as floats, `width` a vertex, or `fill` where it has none. */
function floats(g: BufferGeometry, name: string, width: number, fill: number): Float32Array {
  const a = g.getAttribute(name), n = g.getAttribute('position').count, out = new Float32Array(n * width);
  if (!a) return out.fill(fill);
  if (a.itemSize !== width) throw new Error(`surface: attribute ${name} has ${a.itemSize} numbers a vertex, ${width} wanted`);
  for (let v = 0; v < n; v++) for (let c = 0; c < width; c++) out[v * width + c] = a.getComponent(v, c);
  return out;
}

/** A geometry in the surface's layout: what a piece lacks is filled, its per-vertex numbers packed. */
function complete({ geometry, look, twoSided }: Piece): BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const n = g.getAttribute('position').count;
  const out = new BufferGeometry();
  out.setAttribute('position', new Float32BufferAttribute(floats(g, 'position', 3, 0), 3));
  out.setAttribute('normal', new Float32BufferAttribute(floats(g, 'normal', 3, 0), 3));
  out.setAttribute('uv', new Float32BufferAttribute(floats(g, 'uv', 2, 0), 2));
  const c = g.getAttribute('color'), keep = floats(g, 'keep', 1, 1), color = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) {
    for (let k = 0; k < 3; k++) color[v * 4 + k] = c ? c.getComponent(v, k) : 1;
    color[v * 4 + 3] = c && c.itemSize === 4 ? c.getComponent(v, 3) : keep[v]!;
  }
  out.setAttribute('color', new Float32BufferAttribute(color, 4));
  if (look === undefined && !g.getAttribute('look')) throw new Error('surface: a piece has neither a look nor looks of its own');
  const looks = look === undefined ? floats(g, 'look', 1, 0) : new Float32Array(n).fill(look);
  const sway = floats(g, 'sway', 1, 1), slot = floats(g, 'slot', 1, 0), part = floats(g, 'part', 1, 0), packed = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) packed.set([looks[v]!, sway[v]!, slot[v]!, part[v]!], v * 4);
  out.setAttribute('look', new Float32BufferAttribute(packed, 4));
  out.setAttribute('skinIndex', new Float32BufferAttribute(floats(g, 'skinIndex', 4, 0), 4));
  out.setAttribute('skinWeight', new Float32BufferAttribute(floats(g, 'skinWeight', 4, 0), 4));
  return twoSided ? withBackFaces(out, twoSided) : out;
}

/** A non-indexed geometry with each triangle again, wound the other way (see `Piece.twoSided`). */
function withBackFaces(g: BufferGeometry, how: NonNullable<Piece['twoSided']>): BufferGeometry {
  const out = new BufferGeometry(), inside = typeof how === 'object' ? how.inside : null;
  for (const name of Object.keys(g.attributes)) {
    const a = g.getAttribute(name), w = a.itemSize, src = a.array as Float32Array, n = a.count, data = new Float32Array(n * 2 * w);
    data.set(src.subarray(0, n * w));
    for (let t = 0; t < n; t += 3) for (let k = 0; k < 3; k++) {
      // Corners 0, 2, 1: the back face winds the other way.
      const from = (t + [0, 2, 1][k]!) * w, to = (n + t + k) * w;
      for (let c = 0; c < w; c++) data[to + c] = src[from + c]!;
      if (name === 'normal' && how !== 'same normals') for (let c = 0; c < 3; c++) data[to + c] = -data[to + c]!;
      if (name === 'color' && inside) data.set(inside, to);
      if (name === 'look' && inside) data[to + 2] = 0; // the inside's colour is its own, not the palette's
    }
    out.setAttribute(name, new Float32BufferAttribute(data, w));
  }
  return out;
}

/**
 * Instances of one thing made of pieces, drawn by the surface (one shader for every SurfaceDraw of a game: they
 * share its material). Write instances with `set`, or many at once into `data` (the writers below, `AT`) and then
 * `send`; `count` says how many are drawn.
 */
export class SurfaceDraw {
  readonly mesh: Mesh;
  /** The instances' floats, INSTANCE_STRIDE each. */
  readonly data: Float32Array;
  private readonly geometry: InstancedBufferGeometry;
  private readonly instances: InstancedInterleavedBuffer;

  constructor(pieces: readonly Piece[], readonly capacity: number, material: Material) {
    const merged = mergeGeometries(pieces.map(complete));
    if (!merged) throw new Error('surface: the pieces could not be merged');
    const n = merged.getAttribute('position').count, vertices = new Float32Array(n * VERTEX_STRIDE);
    const g = new InstancedBufferGeometry(), vb = new InterleavedBuffer(vertices, VERTEX_STRIDE);
    let offset = 0;
    for (const [name, width] of VERTEX) {
      const src = merged.getAttribute(name).array;
      for (let v = 0; v < n; v++) for (let c = 0; c < width; c++) vertices[v * VERTEX_STRIDE + offset + c] = src[v * width + c]!;
      g.setAttribute(name, new InterleavedBufferAttribute(vb, width, offset));
      offset += width;
    }
    this.data = new Float32Array(Math.max(1, capacity) * INSTANCE_STRIDE);
    for (let i = 0; i < capacity; i++) resetInstance(this.data, i);
    this.instances = new InstancedInterleavedBuffer(this.data, INSTANCE_STRIDE);
    offset = 0;
    for (const [name, width] of INSTANCE) {
      g.setAttribute(name, new InterleavedBufferAttribute(this.instances, width, offset));
      offset += width;
    }
    g.instanceCount = 0;
    this.geometry = g;
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
  }

  /** Instances drawn (the first `count`). */
  get count(): number { return this.geometry.instanceCount; }
  set count(n: number) {
    if (n > this.capacity) throw new Error(`surface draw: ${n} instances past its capacity ${this.capacity}`);
    this.geometry.instanceCount = n;
  }

  /** Sends `data` to the GPU again after it was written. */
  send(): void { this.instances.needsUpdate = true; }

  /** Sets instance `i` (drawn from then on): where it stands, and its tint (linear rgb). */
  set(i: number, matrix: Matrix4, tint: readonly [number, number, number] = [1, 1, 1]): void {
    if (i >= this.capacity) throw new Error(`surface draw: instance ${i} past its capacity ${this.capacity}`);
    this.data.set(matrix.elements, i * INSTANCE_STRIDE);
    this.data.set(tint, i * INSTANCE_STRIDE + AT.tint);
    this.geometry.instanceCount = Math.max(this.geometry.instanceCount, i + 1);
    this.send();
  }
}

/** Instance `i` as new: no place yet, white, palette row 0, at rest, wholly shown at every distance. */
function resetInstance(d: Float32Array, i: number): void {
  const o = i * INSTANCE_STRIDE;
  d.fill(0, o, o + INSTANCE_STRIDE);
  d.fill(1, o + AT.tint, o + AT.tint + 3);
  d[o + AT.opacity] = 1;
  d.set(EVERYWHERE, o + AT.range);
}

/** Instance `i`'s tint (linear rgb). */
export function writeTint(d: Float32Array, i: number, r: number, g: number, b: number): void {
  const o = i * INSTANCE_STRIDE + AT.tint;
  d[o] = r; d[o + 1] = g; d[o + 2] = b;
}

/**
 * Instance `i`'s place: a block `w` wide, `h` high and `l` long (x, y, z before the turn), turned by `yaw` about +Y
 * (from +Z towards +X) and moved to (x, y, z).
 */
export function writeBlock(d: Float32Array, i: number, x: number, z: number, w: number, h: number, l: number, y: number, yaw: number): void {
  const o = i * INSTANCE_STRIDE, c = Math.cos(yaw), n = Math.sin(yaw);
  d[o] = c * w; d[o + 1] = 0; d[o + 2] = -n * w; d[o + 3] = 0;
  d[o + 4] = 0; d[o + 5] = h; d[o + 6] = 0; d[o + 7] = 0;
  d[o + 8] = n * l; d[o + 9] = 0; d[o + 10] = c * l; d[o + 11] = 0;
  d[o + 12] = x; d[o + 13] = y; d[o + 14] = z; d[o + 15] = 1;
}

/** Instance `i`'s place: scaled by `s` alike, turned by `yaw` about +Y and moved to (x, y, z). */
export function writeScaled(d: Float32Array, i: number, x: number, z: number, s: number, y = 0, yaw = 0): void {
  writeBlock(d, i, x, z, s, s, s, y, yaw);
}

/**
 * Instance `i`'s range: drawn from `near` to `far` metres from the eye (`Surface.eye`). A thing drawn in levels (a
 * tree in full near the eye, as a hull beyond) gives its levels ranges that meet: they cross over there (material.ts
 * `RANGE_FADE`).
 */
export function writeRange(d: Float32Array, i: number, near: number, far: number): void {
  const o = i * INSTANCE_STRIDE + AT.range;
  d[o] = near; d[o + 1] = far;
}

/**
 * Instance `i`'s poses: pose A is frames `a0` and `a1` of the pose atlas with `aShare` of the second, pose B (fading
 * out, weight `bWeight`) frames `b0` and `b1` with `bShare`.
 */
export function writePose(d: Float32Array, i: number, a0: number, a1: number, aShare: number, bWeight: number, b0: number, b1: number, bShare: number): void {
  const o = i * INSTANCE_STRIDE;
  d[o + AT.poseA] = a0; d[o + AT.poseA + 1] = a1; d[o + AT.poseA + 2] = aShare; d[o + AT.poseA + 3] = bWeight;
  d[o + AT.poseB] = b0; d[o + AT.poseB + 1] = b1; d[o + AT.poseB + 2] = bShare;
}
