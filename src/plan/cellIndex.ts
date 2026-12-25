/**
 * Which macro cell (city block) holds a point: a grid over the cells, built once per city.
 * Many systems ask this every frame (lawless blocks, police presence, the map, crews); a walk over
 * all cells with a polygon test each cost up to 35 ms a frame in a size-1 city.
 */
import { pointInPoly } from '../core/geom2';
import type { MacroPlan } from './types';

/** Grid square size (m). Cells are 150-600 m across, so a square sees only a handful. */
const SQ = 64;
/** The nearest-cell fallback of `macroCellAt` reaches this far past a cell's bounding radius (m). */
const REACH = 50;

interface Index { x0: number; z0: number; nx: number; nz: number; lists: Int32Array[] }

const indexes = new WeakMap<MacroPlan, Index>();
const EMPTY = new Int32Array(0);

function indexOf(macro: MacroPlan): Index {
  let I = indexes.get(macro);
  if (I) return I;
  const cells = macro.cells;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const c of cells) {
    const r = c.radius + REACH;
    x0 = Math.min(x0, c.centroid[0] - r); z0 = Math.min(z0, c.centroid[1] - r);
    x1 = Math.max(x1, c.centroid[0] + r); z1 = Math.max(z1, c.centroid[1] + r);
  }
  if (!cells.length) { x0 = z0 = 0; x1 = z1 = SQ; }
  const nx = Math.max(1, Math.ceil((x1 - x0) / SQ)), nz = Math.max(1, Math.ceil((z1 - z0) / SQ));
  const tmp: number[][] = Array.from({ length: nx * nz }, () => []);
  // (Cells in index order in every square: callers that take the first hit get the same one as a full walk.)
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i], r = c.radius + REACH;
    const ax = Math.max(0, Math.floor((c.centroid[0] - r - x0) / SQ)), bx = Math.min(nx - 1, Math.floor((c.centroid[0] + r - x0) / SQ));
    const az = Math.max(0, Math.floor((c.centroid[1] - r - z0) / SQ)), bz = Math.min(nz - 1, Math.floor((c.centroid[1] + r - z0) / SQ));
    for (let gz = az; gz <= bz; gz++) for (let gx = ax; gx <= bx; gx++) tmp[gz * nx + gx].push(i);
  }
  I = { x0, z0, nx, nz, lists: tmp.map((l) => (l.length ? Int32Array.from(l) : EMPTY)) };
  indexes.set(macro, I);
  return I;
}

function near(I: Index, x: number, z: number): Int32Array {
  const gx = Math.floor((x - I.x0) / SQ), gz = Math.floor((z - I.z0) / SQ);
  return gx < 0 || gz < 0 || gx >= I.nx || gz >= I.nz ? EMPTY : I.lists[gz * I.nx + gx];
}

/** Index of the cell whose polygon contains the point, -1 if none. */
export function macroCellContaining(macro: MacroPlan, x: number, z: number): number {
  const cells = macro.cells;
  for (const i of near(indexOf(macro), x, z)) {
    const c = cells[i];
    if (Math.abs(c.centroid[0] - x) <= c.radius && Math.abs(c.centroid[1] - z) <= c.radius && pointInPoly(c.poly, x, z)) return i;
  }
  return -1;
}

/**
 * Cell at a point: the containing one, else the one with the nearest centroid within its bounding
 * radius + 50 m (a street between blocks still belongs to one); -1 outside the city.
 */
export function macroCellAt(macro: MacroPlan, x: number, z: number): number {
  const cells = macro.cells;
  let best = -1, bd = Infinity;
  for (const i of near(indexOf(macro), x, z)) {
    const c = cells[i];
    const d = Math.hypot(c.centroid[0] - x, c.centroid[1] - z);
    if (d > c.radius + REACH) continue;
    if (pointInPoly(c.poly, x, z)) return i;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
