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

/** Can anything of the surface show from a camera underground? */
export function surfaceSeen(v: ZoneView): boolean {
  if (!v.camBelow) return true;
  const H = v.holes;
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
    const ux = H[i + 2], uz = H[i + 3], L = H[i + 5];
    for (const u of [0, -0.7 * L, 0.7 * L]) if (lineToHole(v, hx + ux * u, gy, hz + uz * u, i)) return true;
  }
  return false;
}

/** A line from the camera to a point in a hole's opening: every step in the underground's air or under the opening itself. */
function lineToHole(v: ZoneView, tx: number, ty: number, tz: number, hole: number): boolean {
  const dx = tx - v.x, dy = ty - v.y, dz = tz - v.z, d = Math.hypot(dx, dy, dz);
  const n = Math.ceil(d / 0.5);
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
  private frame = 0;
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
    // (The lines up the stairs are a few thousand point tests: every third frame, and on a change of side.)
    const side = v.camBelow !== this.lastBelow;
    this.lastBelow = v.camBelow;
    if (cut || side || this.frame++ % 3 === 0) { this.seenS = surfaceSeen(v); this.seenU = undergroundSeen(v); }
    this.surfaceOut = this.seenS ? 0 : this.surfaceOut + dt;
    this.underOut = this.seenU ? 0 : this.underOut + dt;
    this.surface.visible = this.seenS || (!cut && this.surfaceOut < HIDE_AFTER);
    if (this.under) this.under.visible = this.seenU || (!cut && this.underOut < HIDE_AFTER);
  }
  private lastBelow = false;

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
