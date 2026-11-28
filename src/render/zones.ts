/**
 * Zones: what is not drawn because the ground is in the way.
 *
 * The frustum test of the renderer only drops what lies outside the view. The city above a sewer
 * and the tunnels below a street lie inside it, behind the ground, so all of it was drawn (and
 * its sun shadows rendered) to no effect: down in the sewers the whole city, the cars, the people
 * on the street, the sky; up on the street every tunnel, station and room built within reach.
 *
 * Two zones, each one switch:
 * - `surface` (a group in the scene): everything that only exists above the ground. The systems
 *   that are surface-only add their groups to it instead of to the scene. Hidden while the camera
 *   is underground and no opening to the street can show it.
 * - the underground's group: hidden while the camera is above the ground and no opening is near.
 *
 * The openings are the street's holes (metro entrances, open manholes, sinkholes: the same list
 * the terrain shader cuts out of the ground, six numbers each, see Underground.holes).
 *
 * Hidden is not unloaded: cells keep streaming, their shaders keep compiling (after those of the
 * shown zone, see `shownInScene`), so climbing out finds the street complete. A zone is shown at
 * once and hidden with a delay, so nothing flickers at the edge of a rule.
 */
import * as THREE from 'three';

/** Open manholes and sinkholes (round holes of radius r): seen from below within r * 6 + this (m). */
const ROUND_NEAR = 12;
/** Metro entrances: always shown from this near (m), and up to SEE_FAR with a free line up the stairs. */
const STAIRS_NEAR = 25, SEE_FAR = 160;
/** From above: the tunnels show through an opening within this distance (m). */
const DOWN_FAR = 250;
/** A zone is hidden only after this long out of sight (s). */
const HIDE_AFTER = 0.5;

export interface ZoneView {
  /** The camera. */
  x: number; y: number; z: number;
  /** The camera is inside the underground (a tunnel, room, station or cave below the street). */
  camBelow: boolean;
  /** The hero's feet are underground (the camera may still be up in a stairwell). */
  bodyBelow: boolean;
  /** The street's holes, six numbers each: x, z, ux, uz, half width (or radius), half length (< 0: round). */
  holes: number[];
  /** Street height. */
  ground(x: number, z: number): number;
  /** Is this point inside the underground's air (any tunnel, room or cave)? */
  inside(x: number, y: number, z: number): boolean;
}

/**
 * The lines up the stairs, remembered between frames: each is some hundred point tests, and a
 * station between its entrances has a dozen or two of them (PC: 3 ms of every frame on a platform
 * with all of them tested each time). One line is tested per frame, in turn; the others keep
 * their last answer. A change of side or a cut tests them all at once.
 */
export class StairLines {
  /** Line (hole index * 4 + which of its three) → was it free when last tested? */
  readonly free = new Map<number, boolean>();
  cursor = 0;
  private keys: number[] = [];
  private live = new Set<number>();
  begin(): void { this.keys.length = 0; this.live.clear(); }
  add(key: number): void { this.keys.push(key); this.live.add(key); }
  /** Forget lines no longer in reach; the next one to test, or -1. */
  next(): number {
    for (const k of this.free.keys()) if (!this.live.has(k)) this.free.delete(k);
    return this.keys.length ? this.keys[this.cursor++ % this.keys.length] : -1;
  }
  any(): boolean { for (const f of this.free.values()) if (f) return true; return false; }
}

/**
 * Can anything of the surface show from a camera underground? With `lines`, only one of the lines
 * up the stairs is tested (see StairLines); without, all of them.
 */
export function surfaceSeen(v: ZoneView, lines?: StairLines): boolean {
  if (!v.camBelow) return true;
  const H = v.holes;
  lines?.begin();
  for (let i = 0; i < H.length; i += 6) {
    const hx = H[i], hz = H[i + 1];
    const d2 = Math.hypot(hx - v.x, hz - v.z);
    if (d2 > SEE_FAR + Math.abs(H[i + 4])) continue;
    const gy = v.ground(hx, hz), d = Math.hypot(d2, gy - v.y);
    if (H[i + 5] < 0) {
      // A round hole: a shaft or a pit. Only from near (the sky shows from almost below it).
      if (d < H[i + 4] * 6 + ROUND_NEAR) return true;
      continue;
    }
    if (d < STAIRS_NEAR) return true;
    if (d > SEE_FAR) continue;
    // An entrance: up the stair passage, as far as a line to the opening stays in the open.
    if (lines) { for (let k = 0; k < 3; k++) lines.add(i / 6 * 4 + k); continue; }
    for (let k = 0; k < 3; k++) if (stairLine(v, i, k)) return true;
  }
  if (!lines) return false;
  const key = lines.next();
  if (key >= 0) lines.free.set(key, stairLine(v, Math.floor(key / 4) * 6, key % 4));
  return lines.any();
}

/** Line k (0..2: to the middle and toward both ends of the opening) from the camera to an entrance. */
function stairLine(v: ZoneView, i: number, k: number): boolean {
  const H = v.holes, hx = H[i], hz = H[i + 1], u = [0, -0.7, 0.7][k] * H[i + 5];
  return lineToHole(v, hx + H[i + 2] * u, v.ground(hx, hz), hz + H[i + 3] * u, i);
}

/** A line from the camera to a point in a hole's opening: every step in the underground's air or under the opening itself. */
function lineToHole(v: ZoneView, tx: number, ty: number, tz: number, hole: number): boolean {
  const dx = tx - v.x, dy = ty - v.y, dz = tz - v.z, d = Math.hypot(dx, dy, dz);
  // (1 m steps: a wall thinner than that may be missed, which only shows the street once too often.)
  const n = Math.ceil(d);
  const H = v.holes, hx = H[hole], hz = H[hole + 1], ux = H[hole + 2], uz = H[hole + 3], hw = H[hole + 4] + 0.5, hl = H[hole + 5] + 0.5;
  for (let k = 1; k < n; k++) {
    const t = k / n, x = v.x + dx * t, y = v.y + dy * t, z = v.z + dz * t;
    if (v.inside(x, y, z)) continue;
    // (Under the opening the stairs come up through the street: no volume to ask there.)
    const ax = x - hx, az = z - hz;
    if (Math.abs(ax * ux + az * uz) < hl && Math.abs(-ax * uz + az * ux) < hw) continue;
    return false;
  }
  return true;
}

/** Can anything of the underground show from a camera above the ground? */
export function undergroundSeen(v: ZoneView): boolean {
  if (v.camBelow || v.bodyBelow) return true;
  // (The free camera below the street, or the camera low in a stairwell.)
  if (v.y < v.ground(v.x, v.z) - 0.5) return true;
  const H = v.holes;
  for (let i = 0; i < H.length; i += 6) {
    const far = DOWN_FAR + Math.abs(H[i + 4]);
    const d2 = Math.hypot(H[i] - v.x, H[i + 1] - v.z);
    if (d2 < far && Math.hypot(d2, v.ground(H[i], H[i + 1]) - v.y) < far) return true;
  }
  return false;
}

export class Zones {
  /** Everything that only exists above the ground. */
  readonly surface = new THREE.Group();
  /** The underground's group (set by the game). */
  under: THREE.Object3D | null = null;
  /** Off: both zones always drawn (console: `game.zones.enabled = false`). */
  enabled = true;
  private surfaceOut = 0;
  private underOut = 0;
  private seenS = true;
  private seenU = true;

  constructor(scene: THREE.Scene) {
    this.surface.name = 'surface';
    scene.add(this.surface);
  }

  get surfaceShown(): boolean { return this.surface.visible; }
  get underShown(): boolean { return this.under?.visible ?? true; }

  /** Per frame. `cut`: the camera jumped (a cutscene's cut, a teleport): decide at once. */
  update(dt: number, v: ZoneView, cut = false): void {
    if (!this.enabled) { this.surface.visible = true; if (this.under) this.under.visible = true; return; }
    const side = v.camBelow !== this.lastBelow;
    this.lastBelow = v.camBelow;
    if (cut || side) {
      // At once, every line; they are tested again in turn from here on.
      this.lines.free.clear();
      this.seenS = surfaceSeen(v);
      if (this.seenS && v.camBelow) this.hold = HIDE_AFTER * 2;
    } else {
      this.hold = Math.max(0, this.hold - dt);
      this.seenS = surfaceSeen(v, this.lines) || this.hold > 0;
    }
    this.seenU = undergroundSeen(v);
    this.surfaceOut = this.seenS ? 0 : this.surfaceOut + dt;
    this.underOut = this.seenU ? 0 : this.underOut + dt;
    this.surface.visible = this.seenS || (!cut && this.surfaceOut < HIDE_AFTER);
    if (this.under) this.under.visible = this.seenU || (!cut && this.underOut < HIDE_AFTER);
  }
  private lastBelow = false;
  private lines = new StairLines();
  /** After a full test found the street in view: it stays that long while the lines are tested in turn again (s). */
  private hold = 0;

  state(): { surface: boolean; underground: boolean } { return { surface: this.surfaceShown, underground: this.underShown }; }
}

/** Where objects compiled before they join the scene will be added (see `willLiveIn`). */
const homes = new WeakMap<THREE.Object3D, THREE.Object3D>();

/** An object prepared ahead (compiled before it is added): the group it will be added to. */
export function willLiveIn(o: THREE.Object3D, parent: THREE.Object3D): void { homes.set(o, parent); }

/**
 * Is nothing above an object hidden? (Meshes waiting in a hidden zone are not urgent: their
 * shaders are built after those of what is in view.)
 */
export function shownInScene(o: THREE.Object3D | null | undefined): boolean {
  for (let p = o; p; p = p.parent ?? homes.get(p) ?? null) if (!p.visible) return false;
  return true;
}
