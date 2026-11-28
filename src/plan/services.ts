/**
 * Public services in ordinary buildings (docs/CITY_PLAN.md arc A): which building of a cell is
 * the neighbourhood's police station, which is a hospital, and which is a fire station. Pure: a function of the seed, the cell and its planned
 * buildings, so every worker and the game agree; `planCell` stores the result in `CellPlan.police`
 * and marks the building (`BuildingDesc.service`).
 *
 * A station is not a landmark with a site of its own: it takes a fitting block that is there
 * anyway (an office, civic or mixed block without a shop front), which gets its board over the
 * door (future/Signs), patrol cars at the kerb and a place in the game (game/services).
 */
import { hash32 } from '../core/rng';
import { polyArea, polyCentroid } from '../core/geom2';
import type { BuildingDesc } from './building';
import type { CellInfo, District, MacroPlan } from './types';

export type Service = 'police' | 'hospital' | 'fire';

/** Districts that have stations, and one cell in how many of them gets one. */
const POLICE_DISTRICTS: Partial<Record<District, number>> = { downtown: 5, commercial: 5, oldtown: 6, apartments: 8, rowhouses: 10, suburban: 12, industrial: 12, port: 8 };

/**
 * Could this building be a police station (a solid block of two to nine floors without a café)?
 * A shop on its ground floor makes way: `takeOver` turns the block into a civic building.
 */
export function policeFit(b: BuildingDesc): boolean {
  if (b.landmark || b.eatery) return false;
  if (b.use !== 'office' && b.use !== 'civic' && b.use !== 'mixed') return false;
  if (b.style === 'house' || b.style === 'church' || b.style === 'garage' || b.style === 'warehouse' || b.style === 'shop') return false;
  return b.floors >= 2 && b.floors <= 9 && Math.abs(polyArea(b.poly)) >= 220;
}

/**
 * Does this cell have a station at all (by the seed: the same cells every time)? `central`: one
 * of the cells round the main centre, which always try (so a small town has one too).
 */
export function policeCell(seed: number, cell: Pick<CellInfo, 'id' | 'district'>, central = false): boolean {
  const n = POLICE_DISTRICTS[cell.district];
  return !!n && (central || hash32(seed ^ Math.imul(cell.id + 1, 0x51ed270b)) % n === 0);
}

const centralCache = new WeakMap<MacroPlan, Set<number>>();
/** The three built-up cells nearest the main centre. */
export function centralCells(macro: MacroPlan): Set<number> {
  let s = centralCache.get(macro);
  if (!s) {
    const c0 = macro.centres[0] ?? { x: 0, z: 0 };
    const d = (c: CellInfo) => Math.hypot(c.centroid[0] - c0.x, c.centroid[1] - c0.z);
    s = new Set(macro.cells.filter((c) => POLICE_DISTRICTS[c.district]).sort((a, b) => d(a) - d(b)).slice(0, 3).map((c) => c.id));
    centralCache.set(macro, s);
  }
  return s;
}

/** The cell's police station: the fitting building nearest the middle of the cell, or -1. */
export function pickStation(macro: MacroPlan, cell: Pick<CellInfo, 'id' | 'district' | 'centroid'>, buildings: BuildingDesc[]): number {
  if (!policeCell(macro.seed, cell, centralCells(macro).has(cell.id))) return -1;
  let best = -1, bd = Infinity;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (!policeFit(b)) continue;
    const c = polyCentroid(b.poly);
    const d = Math.hypot(c[0] - cell.centroid[0], c[1] - cell.centroid[1]);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/** Districts that have hospitals, and one cell in how many of them gets one (rarer than stations). */
const HOSPITAL_DISTRICTS: Partial<Record<District, number>> = { downtown: 9, commercial: 9, apartments: 11, oldtown: 14, rowhouses: 16, suburban: 20 };

/** Could this building be a hospital (a big flat-roofed block of four floors or more: the drones' pad is on the roof)? */
export function hospitalFit(b: BuildingDesc): boolean {
  if (b.landmark || b.eatery || b.service) return false;
  if (b.use !== 'office' && b.use !== 'civic' && b.use !== 'mixed') return false;
  if (b.style === 'house' || b.style === 'church' || b.style === 'garage' || b.style === 'warehouse' || b.style === 'shop') return false;
  return b.roof === 'flat' && b.floors >= 4 && b.floors <= 30 && Math.abs(polyArea(b.poly)) >= 380;
}

/** Does this cell have a hospital (by the seed)? `central`: the two cells nearest the main centre always try. */
export function hospitalCell(seed: number, cell: Pick<CellInfo, 'id' | 'district'>, central = false): boolean {
  const n = HOSPITAL_DISTRICTS[cell.district];
  return !!n && (central || hash32(seed ^ Math.imul(cell.id + 1, 0x2c1b3c6d)) % n === 0);
}

/** The cell's hospital: its biggest fitting building (after the station took its own), or -1. */
export function pickHospitalBuilding(macro: MacroPlan, cell: Pick<CellInfo, 'id' | 'district'>, buildings: BuildingDesc[]): number {
  const central = [...centralCells(macro)].slice(0, 2).includes(cell.id);
  if (!hospitalCell(macro.seed, cell, central)) return -1;
  let best = -1, ba = 0;
  for (let i = 0; i < buildings.length; i++) {
    if (!hospitalFit(buildings[i])) continue;
    const a = Math.abs(polyArea(buildings[i].poly));
    if (a > ba) { ba = a; best = i; }
  }
  // A small town's centre: its biggest solid block will do (a clinic rather than a tower).
  if (best < 0 && central) for (let i = 0; i < buildings.length; i++) {
    const q = buildings[i];
    if (q.service || !policeFit(q)) continue;
    const a = Math.abs(polyArea(q.poly));
    if (a > ba) { ba = a; best = i; }
  }
  return best;
}

/** Districts that have fire stations, and one cell in how many of them gets one. */
const FIRE_DISTRICTS: Partial<Record<District, number>> = { industrial: 7, port: 8, commercial: 10, downtown: 12, apartments: 12, oldtown: 14, rowhouses: 14, suburban: 16 };

/** Could this building be a fire station (a low, solid block of two to five floors, or a warehouse hall)? */
export function fireFit(b: BuildingDesc): boolean {
  if (b.service || b.landmark || Math.abs(polyArea(b.poly)) < 260) return false;
  return b.style === 'warehouse' || (policeFit(b) && b.floors <= 5);
}

/** Does this cell have a fire station (by the seed)? `central`: the third cell from the main centre always tries. */
export function fireCell(seed: number, cell: Pick<CellInfo, 'id' | 'district'>, central = false): boolean {
  const n = FIRE_DISTRICTS[cell.district];
  return !!n && (central || hash32(seed ^ Math.imul(cell.id + 1, 0x7f4a7c15)) % n === 0);
}

/** The cell's fire station: the fitting building with the widest front (room for the engine outside), or -1. */
export function pickFireStation(macro: MacroPlan, cell: Pick<CellInfo, 'id' | 'district'>, buildings: BuildingDesc[]): number {
  const cc = [...centralCells(macro)];
  if (!fireCell(macro.seed, cell, cc[cc.length - 1] === cell.id)) return -1;
  let best = -1, bl = 0;
  for (let i = 0; i < buildings.length; i++) {
    if (!fireFit(buildings[i])) continue;
    const l = frontOf(buildings[i]).len;
    if (l > bl) { bl = l; best = i; }
  }
  return best;
}

const HOSPITAL_NAMES = ['Helix Medical Center', 'Asclepion Regeneration Clinic', 'Meridian MedTech Hospital', 'Vitalis Medical Center', 'Aurora Life Hospital', 'Lazarus Institute'];
/** The city's hospital brand (one per city). */
export function hospitalName(seed: number): string {
  return HOSPITAL_NAMES[hash32(seed * 31 + 7) % HOSPITAL_NAMES.length];
}

/** The building becomes the station or the hospital: a civic block, no shop front (so nothing treats it as a shop). */
export function takeOver(b: BuildingDesc, service: Service): void {
  b.service = service;
  // (A fire station in a warehouse hall stays the hall it is.)
  if (b.style === 'warehouse') return;
  b.use = 'civic';
  b.shopfront = false;
  b.units = 0;
}

/** The middle of a building's front edge, its outward normal and the edge's length. */
export function frontOf(b: Pick<BuildingDesc, 'poly' | 'front'>): { x: number; z: number; nx: number; nz: number; len: number } {
  const n = b.poly.length / 2, i = b.front % n, j = (i + 1) % n;
  const ax = b.poly[i * 2], az = b.poly[i * 2 + 1], bx = b.poly[j * 2], bz = b.poly[j * 2 + 1];
  const x = (ax + bx) / 2, z = (az + bz) / 2, len = Math.hypot(bx - ax, bz - az) || 1;
  let nx = (bz - az) / len, nz = -(bx - ax) / len;
  const c = polyCentroid(b.poly);
  if (nx * (x - c[0]) + nz * (z - c[1]) < 0) { nx = -nx; nz = -nz; }
  return { x, z, nx, nz, len };
}
