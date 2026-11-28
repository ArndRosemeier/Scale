/**
 * Models of the lawless district's streets (docs/LAWLESS_PLAN.md step 2, src/game/lawless/Look.ts):
 * an oil drum (plain, and one burning: flames over its rim), a stack of tyres, a pallet, and a
 * piece of barricade (pallets on end, a sheet of corrugated iron, drums and sandbags), 3 m along X.
 *
 * Built like the aftermath's models (props/aftermath.ts): low-poly pieces, every vertex tagged
 * with a `VPart`, drawn instanced with the one shared vehicle material — no new program. Colours
 * come from the per-instance paint (matte paint); flames are flame parts.
 * Origin at the foot, +Y up.
 */
import * as THREE from 'three';
import { Geo, rbox, blob, finalize } from './vehicles';

// (Plain numbers, as in aftermath.ts: vehicles.ts may not be initialised while this module loads.)
const M = 17 /* Matte */, C = 18 /* Canvas */, P = 4 /* Plastic */, X = 14 /* Cargo (off-white) */, H = 19 /* Flame */, R = 3 /* Rubber */, U = 10 /* Undercarriage */;
const part = (p: number) => () => p;

function box(g: Geo, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, p: number, r = 0.02): void {
  rbox(g, (x0 + x1) / 2, (x1 - x0) / 2, y0, y1, z0, z1, r, part(p), 1);
}

/** A drum's shell at (x, z): a squat rounded cylinder with two rolled hoops. */
function drumAt(g: Geo, x: number, z: number, h = 0.88, r = 0.29, p = M): void {
  blob(g, [x, h / 2, z], [r, h / 2, r], 12, 4, 0.3, part(p));
  for (const y of [h * 0.33, h * 0.67]) blob(g, [x, y, z], [r + 0.012, 0.022, r + 0.012], 12, 2, 0.5, part(P));
}

function tyreAt(g: Geo, x: number, y: number, z: number, r = 0.34): void {
  blob(g, [x, y, z], [r, 0.105, r], 12, 4, 0.75, part(R));
  blob(g, [x, y + 0.02, z], [r * 0.5, 0.11, r * 0.5], 8, 2, 0.6, part(U));
}

/** A 200-litre oil drum (paint). */
export function oilDrum(): THREE.BufferGeometry {
  const g = new Geo();
  drumAt(g, 0, 0);
  return finalize(g, 40);
}

/** A drum with a fire in it: a dark mouth, flames above the rim (flame parts). */
export function fireDrum(): THREE.BufferGeometry {
  const g = new Geo();
  drumAt(g, 0, 0);
  blob(g, [0, 0.87, 0], [0.25, 0.03, 0.25], 10, 2, 0.6, part(U));
  const F: [number, number, number, number][] = [[0, 1.08, 0, 0.24], [0.11, 1.0, 0.07, 0.16], [-0.12, 0.99, -0.05, 0.15], [0.03, 1.3, -0.03, 0.13], [-0.04, 0.97, 0.12, 0.13]];
  for (const [x, y, z, r] of F) blob(g, [x, y, z], [r * 0.7, r * 1.5, r * 0.7], 6, 4, 1.25, part(H));
  return finalize(g, 40);
}

/** Tyres: a stack of four and one leaning against it. */
export function tyreStack(): THREE.BufferGeometry {
  const g = new Geo();
  for (let k = 0; k < 4; k++) tyreAt(g, (k % 2) * 0.03, 0.105 + k * 0.2, (k % 3) * 0.02);
  tyreAt(g, 0.62, 0.105, 0.1);
  return finalize(g, 40);
}

/** A wooden pallet lying flat with a crate on it (paint: wood). */
export function pallet(): THREE.BufferGeometry {
  const g = new Geo();
  for (const z of [-0.38, 0, 0.38]) box(g, -0.6, 0.6, 0, 0.1, z - 0.05, z + 0.05, M, 0.008);
  for (let k = 0; k < 5; k++) { const x = -0.54 + k * 0.27; box(g, x - 0.06, x + 0.06, 0.1, 0.125, -0.43, 0.43, M, 0.005); }
  box(g, -0.3, 0.25, 0.125, 0.52, -0.28, 0.22, M, 0.01);
  return finalize(g, 30);
}

/** A piece of barricade, 3 m along X and about 1.5 m high: pallets on end, corrugated sheet, drums, sandbags, tyres. */
export function junkWall(): THREE.BufferGeometry {
  const g = new Geo();
  // Two pallets on end, leaning a little.
  for (const [x0, lean] of [[-1.45, 0.06], [0.2, -0.05]] as const) {
    for (let k = 0; k < 5; k++) { const x = x0 + 0.06 + k * 0.27; box(g, x - 0.055, x + 0.055, 0, 1.2, lean - 0.012, lean + 0.012, M, 0.005); }
    for (const y of [0.08, 0.6, 1.12]) box(g, x0, x0 + 1.2, y - 0.05, y + 0.05, lean + 0.012, lean + 0.1, M, 0.008);
  }
  // A sheet of corrugated iron across the middle, propped.
  box(g, -0.75, 0.95, 0.15, 1.5, -0.2, -0.17, X, 0.004);
  box(g, 0.0, 0.06, 0, 1.1, -0.17, -0.11, P, 0.005);
  // Drums behind, sandbags in front, a tyre on top.
  drumAt(g, -0.95, -0.42);
  drumAt(g, 1.05, -0.38, 0.88, 0.29, P);
  for (const [x, y] of [[-1.0, 0.11], [-0.35, 0.11], [0.3, 0.11], [0.95, 0.11], [-0.68, 0.32], [0.0, 0.32], [0.62, 0.32]] as const) blob(g, [x, y, 0.36], [0.34, 0.115, 0.2], 8, 4, 0.7, part(C));
  tyreAt(g, 1.05, 0.99, -0.38, 0.3);
  tyreAt(g, -0.3, 0.105, 0.72);
  return finalize(g, 35);
}

/**
 * A boarded-up shop window: a sheet of plywood 1 m wide (scaled along X to the bay) and 2.5 m
 * high with planks nailed across it, standing against a wall that faces +Z. Origin at its foot.
 */
export function boards(): THREE.BufferGeometry {
  const g = new Geo();
  box(g, -0.5, 0.5, 0, 2.5, 0, 0.03, M, 0.004);
  box(g, -0.5, 0.5, 0.55, 0.73, 0.03, 0.055, M, 0.004);
  box(g, -0.5, 0.5, 1.7, 1.88, 0.03, 0.055, M, 0.004);
  // One plank askew.
  for (let k = 0; k < 4; k++) { const x0 = -0.5 + k * 0.25; box(g, x0, x0 + 0.25, 1.05 + k * 0.07, 1.21 + k * 0.07, 0.03, 0.05, M, 0.004); }
  return finalize(g, 30);
}
