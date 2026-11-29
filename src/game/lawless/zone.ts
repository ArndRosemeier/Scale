/**
 * The lawless district (docs/LAWLESS_PLAN.md; pure: no DOM, no three.js; tested in selftest.ts).
 * One part of every city has fallen out of the law's hands: the police do not go in, nobody
 * answers a call from there, and its streets belong to the crews. It is there from the first
 * minute, the hero starts on a calm street right beside it, and it gets harder toward its middle.
 *
 *   zone     the roughest neighbourhood of the seed (game/news hoods), trimmed to at most
 *            LAWLESS.maxCells blocks round its worst one; in a tiny city a few blocks round the
 *            worst one
 *   rings    0 the edge blocks (touching free streets), 1 the blocks behind them, 2 the core (the
 *            one block deepest inside)
 *   grip     per block, 1 (theirs) .. 0 (free): every crime the hero stops there loosens it, left
 *            alone it tightens again; a block at 0 is free for good. A ring opens only when the
 *            ring outside it is free enough, and the core only when every other block is free.
 *
 * Deterministic for (seed, plan, crime index). The saved part is the grip per block.
 */
import type { MacroPlan, District } from '../../plan/types';
import { hash32 } from '../../core/rng';
import type { Hoods } from '../news/pulse';

export const LAWLESS = {
  /** Blocks in the zone: a seeded number between these (a tiny city: fewer, never more than a quarter of its land). */
  minCells: 3, size: [5, 8] as readonly number[],
  /** The crime index a block is held at, by ring. */
  floor: [0.62, 0.78, 0.92] as readonly number[],
  /** Grip a stopped crime takes off a block, by ring. */
  stop: [0.34, 0.25, 0.2] as readonly number[],
  /** Grip a crime that comes off gives back. */
  escaped: 0.08,
  /** Grip coming back by itself per game hour (a block the hero left half done). */
  regain: 0.015,
  /** A ring opens when this share of the ring outside it is free. */
  open: 0.5,
  /** A freed block's index is put down to this at most (it drifts to its seeded one from there). */
  freedIndex: 0.22,
  /** Offences in a lawless block: the heat they bring (nobody calls the police). */
  heat: 0,  /** A good deed in a held block: karma and reputation times this, and the grip loosens a little (never below `deedGrip`). */
  deedBoost: 2, deedGrip: 0.06,
  /** The crews' arms by ring: share carrying a gun, hit points over a hideout guard's. */
  gun: [0.2, 0.35, 0.5] as readonly number[], hp: [1, 1.2, 1.45] as readonly number[],
};

/**
 * Elsewhere, later (plan step 4): once the district is free, a neighbourhood whose crime index stays
 * at `index` or more for `days` game days in a row may tip over: a `chance` per game day, then
 * `rumourHours` of rumours and marks before its worst block falls to the crews. Left alone it takes
 * one more block every `growHours`, up to `maxCells`.
 */
export const TIP = { index: 0.55, days: 3, chance: 0.25, rumourHours: 24, growHours: 48, maxCells: 4 };

/**
 * The neighbourhood that tips over (pure): among those whose mean index has been high for TIP.days
 * days (`hotDays` per hood), the hottest; its worst block that is not a park and not `bad`.
 * Returns { hood, cell } or null.
 */
export function pickTip(macro: MacroPlan, hoods: Hoods, index: Float32Array, hotDays: readonly number[], bad: (i: number) => boolean): { hood: number; cell: number } | null {
  let best: { hood: number; cell: number } | null = null, bs = -Infinity;
  for (const h of hoods.list) {
    if ((hotDays[h.id] ?? 0) < TIP.days) continue;
    let cell = -1;
    for (const i of h.cells) if (macro.cells[i].district !== 'park' && !bad(i) && (cell < 0 || index[i] > index[cell])) cell = i;
    if (cell < 0) continue;
    const s = hoodIndex(macro, h.cells, index);
    if (s > bs) { bs = s; best = { hood: h.id, cell }; }
  }
  return best;
}

/** Area-weighted mean index of a neighbourhood's blocks (parks left out). */
export function hoodIndex(macro: MacroPlan, cells: readonly number[], index: Float32Array): number {
  let s = 0, a = 0;
  for (const i of cells) { const c = macro.cells[i]; if (c.district === 'park') continue; s += index[i] * c.area; a += c.area; }
  return a > 0 ? s / a : 0;
}

/** One more block for a tipped zone (pure): the worst land neighbour that is not a park and not `bad`; -1: none. */
export function growPick(macro: MacroPlan, hoods: Hoods, zone: Zone, index: Float32Array, bad: (i: number) => boolean): number {
  let pick = -1;
  for (const i of zone.cells) for (const n of hoods.near[i] ?? []) {
    if (zone.ring[n] >= 0 || hoods.of[n] < 0 || macro.cells[n].district === 'park' || macro.cells[n].district === 'water' || bad(n)) continue;
    if (pick < 0 || index[n] > index[pick] || (index[n] === index[pick] && n < pick)) pick = n;
  }
  return pick;
}

/** Districts that fall apart more readily. */
const DECAY: Partial<Record<District, number>> = { port: 0.06, industrial: 0.06, apartments: 0.05, rowhouses: 0.02 };

export interface Zone {
  /** The neighbourhood it is (most of) (its name is the zone's). */
  hood: number;
  name: string;
  /** Its blocks (macro cells). */
  cells: number[];
  /** Ring per macro cell: -1 outside, 0 edge, 1 inner, 2 core. */
  ring: Int8Array;
  core: number;
  /** Its middle (area-weighted). */
  x: number; z: number;
  /** Free blocks sharing a street with it. */
  border: number[];
}

/**
 * The seed's lawless zone, or null (a city too small to spare one: fewer than nine land blocks).
 */
export function pickZone(macro: MacroPlan, hoods: Hoods, index: Float32Array, seed: number): Zone | null {
  const cells = macro.cells;
  const land = cells.map((_, i) => i).filter((i) => hoods.of[i] >= 0);
  if (land.length < 9) return null;
  const [lo, hi] = LAWLESS.size;
  const want = Math.max(LAWLESS.minCells, Math.min(lo + ((hash32(seed ^ 0x5eed1a3) >>> 0) % (hi - lo + 1)), Math.floor(land.length / 4)));
  // The roughest neighbourhood: mean index, a little for the kind of district, a seeded nudge.
  let best = -1, bs = -Infinity;
  for (const h of hoods.list) {
    const mine = h.cells.filter((i) => cells[i].district !== 'park');
    if (mine.length < 2) continue;
    let s = 0, a = 0;
    for (const i of mine) { s += index[i] * cells[i].area; a += cells[i].area; }
    if (a <= 0) continue;
    const score = s / a + (DECAY[h.district] ?? 0) + ((hash32(seed ^ (h.id * 0x9e3779b1) ^ 0x1a31e55) >>> 0) / 4294967296 - 0.5) * 0.08;
    if (score > bs) { bs = score; best = h.id; }
  }
  if (best < 0) return null;
  const hood = hoods.list[best];
  // Its worst block, then grow over neighbours: the neighbourhood's own blocks first, by index.
  const own = new Set(hood.cells.filter((i) => cells[i].district !== 'park'));
  let seedCell = -1;
  for (const i of own) if (seedCell < 0 || index[i] > index[seedCell]) seedCell = i;
  const inZone = new Set<number>([seedCell]);
  while (inZone.size < want) {
    let pick = -1, ps = -Infinity;
    for (const i of inZone) for (const n of hoods.near[i] ?? []) {
      if (inZone.has(n) || hoods.of[n] < 0 || cells[n].district === 'park') continue;
      // Compact: blocks touching more of the zone first.
      let touch = 0;
      for (const m of hoods.near[n] ?? []) if (inZone.has(m)) touch++;
      const s = (own.has(n) ? 0.5 : 0) + index[n] + 0.12 * touch - Math.hypot(cells[n].centroid[0] - cells[seedCell].centroid[0], cells[n].centroid[1] - cells[seedCell].centroid[1]) / 900;
      if (s > ps) { ps = s; pick = n; }
    }
    if (pick < 0) break;
    inZone.add(pick);
  }
  if (inZone.size < LAWLESS.minCells) return null;
  return ringZone(macro, hoods, [...inZone], best, hood.name);
}

/** A zone made of these blocks: its rings, core, middle and border (pickZone; a district tipping over: tipZone). */
export function ringZone(macro: MacroPlan, hoods: Hoods, blocks: number[], hoodId: number, name: string): Zone {
  const cells = macro.cells;
  const inZone = new Set(blocks);
  const list = [...inZone].sort((a, b) => a - b);
  // Rings: steps in from the free streets.
  const depth = new Map<number, number>();
  const border = new Set<number>();
  let front: number[] = [];
  for (const i of list) {
    let edge = false;
    for (const n of hoods.near[i] ?? []) if (!inZone.has(n) && hoods.of[n] >= 0) { edge = true; border.add(n); }
    if (edge) { depth.set(i, 0); front.push(i); }
  }
  if (!front.length) { depth.set(list[0], 0); front = [list[0]]; }
  while (front.length) {
    const next: number[] = [];
    for (const i of front) for (const n of hoods.near[i] ?? []) if (inZone.has(n) && !depth.has(n)) { depth.set(n, depth.get(i)! + 1); next.push(n); }
    front = next;
  }
  for (const i of list) if (!depth.has(i)) depth.set(i, 0);
  let x = 0, z = 0, area = 0;
  for (const i of list) { const c = cells[i]; x += c.centroid[0] * c.area; z += c.centroid[1] * c.area; area += c.area; }
  x /= area; z /= area;
  // The core: the deepest block (ties: the one nearest the middle).
  let core = list[0], cd = -1, cm = Infinity;
  for (const i of list) {
    const d = depth.get(i)!, m = Math.hypot(cells[i].centroid[0] - x, cells[i].centroid[1] - z);
    if (d > cd || (d === cd && m < cm)) { core = i; cd = d; cm = m; }
  }
  // The inner ring: about a third of the rest, the deepest and nearest to the core first.
  const ring = new Int8Array(cells.length).fill(-1);
  const dCore = (i: number) => Math.hypot(cells[i].centroid[0] - cells[core].centroid[0], cells[i].centroid[1] - cells[core].centroid[1]);
  const rest = list.filter((i) => i !== core).sort((a, b) => depth.get(b)! - depth.get(a)! || dCore(a) - dCore(b) || a - b);
  const inner = rest.length >= 3 ? Math.round(rest.length / 3) : 0;
  rest.forEach((i, k) => { ring[i] = k < inner ? 1 : 0; });
  ring[core] = 2;
  return { hood: hoodId, name, cells: list, ring, core, x, z, border: [...border].sort((a, b) => a - b) };
}

/**
 * The block a new game starts in: the calmest free block that shares a street with the zone
 * (nobody's turf if there is one, not a park, the docks or a factory yard), so the first street
 * is quiet and the trouble a short walk away. -1: none (the caller falls back to the calmest block).
 */
export function startBeside(macro: MacroPlan, zone: Zone, index: Float32Array, held?: (i: number) => boolean): number {
  const ok = (i: number, strict: boolean) => {
    const d = macro.cells[i].district;
    if (d === 'water' || index[i] <= 0 || zone.ring[i] >= 0) return false;
    if (strict && (d === 'park' || d === 'industrial' || d === 'port')) return false;
    return true;
  };
  for (const pass of [0, 1, 2]) {
    let best = -1, bs = Infinity;
    for (const i of zone.border) {
      if (!ok(i, pass < 2)) continue;
      if (pass === 0 && held?.(i)) continue;
      // Beside the edge, not beside the core.
      let deep = 0;
      for (const c of zone.cells) if (zone.ring[c] === 2 && Math.hypot(macro.cells[c].centroid[0] - macro.cells[i].centroid[0], macro.cells[c].centroid[1] - macro.cells[i].centroid[1]) < macro.cells[c].radius + macro.cells[i].radius + 20) deep = 0.3;
      const s = index[i] + deep;
      if (s < bs) { bs = s; best = i; }
    }
    if (best >= 0) return best;
  }
  return -1;
}

export interface SavedGrip { grip: [number, number][] }

/** How firmly the crews hold each block of the zone, and what the hero has taken back. */
export class Grip {
  /** Per macro cell: 1 theirs .. 0 free (cells outside the zone: 0). */
  readonly grip: Float32Array;
  constructor(readonly zone: Zone) {
    this.grip = new Float32Array(zone.ring.length);
    for (const i of zone.cells) this.grip[i] = 1;
  }

  /** Is this block lawless now? */
  held(i: number): boolean { return i >= 0 && i < this.grip.length && this.grip[i] > 0; }

  get left(): number { let n = 0; for (const i of this.zone.cells) if (this.grip[i] > 0) n++; return n; }
  get freed(): number { return this.zone.cells.length - this.left; }
  get done(): boolean { return this.left === 0; }

  /** Share of a ring that is free (a ring with no blocks: 1). */
  freeShare(ring: number): number {
    let n = 0, f = 0;
    for (const i of this.zone.cells) if (this.zone.ring[i] === ring) { n++; if (this.grip[i] <= 0) f++; }
    return n ? f / n : 1;
  }

  /**
   * Can the hero's work loosen this block yet? The edge always; the inner ring when enough of the
   * edge is free; the core when every other block is.
   */
  open(i: number): boolean {
    if (!this.held(i)) return false;
    const r = this.zone.ring[i];
    if (r <= 0) return true;
    if (r === 1) return this.freeShare(0) >= LAWLESS.open;
    return this.left === 1;
  }

  /** The hero stopped a crime in a block. Returns 'freed' when that set it free, 'closed' when the block does not give yet. */
  stopped(i: number, weight = 1): 'none' | 'closed' | 'loosened' | 'freed' {
    if (!this.held(i)) return 'none';
    if (!this.open(i)) return 'closed';
    const g = this.grip[i] - LAWLESS.stop[this.zone.ring[i]] * weight;
    this.grip[i] = g <= 0.005 ? 0 : g;
    return this.grip[i] <= 0 ? 'freed' : 'loosened';
  }

  /** A good deed in a block the hero can work on: the grip loosens a little, never to free. */
  helped(i: number): boolean {
    if (!this.open(i) || this.grip[i] <= LAWLESS.deedGrip) return false;
    this.grip[i] = Math.max(LAWLESS.deedGrip, this.grip[i] - LAWLESS.deedGrip);
    return true;
  }

  /** A crime came off in a block: the crews' hold firms up (never a free block). */
  escaped(i: number): void {
    if (this.held(i)) this.grip[i] = Math.min(1, this.grip[i] + LAWLESS.escaped);
  }

  /** Left alone for `hours` game hours: half-done blocks tighten again. */
  drift(hours: number): void {
    if (!(hours > 0)) return;
    for (const i of this.zone.cells) if (this.grip[i] > 0) this.grip[i] = Math.min(1, this.grip[i] + LAWLESS.regain * hours);
  }

  /** The index a block is held at while lawless (0: not lawless). */
  floor(i: number): number {
    return this.held(i) ? LAWLESS.floor[this.zone.ring[i]] : 0;
  }

  save(): SavedGrip {
    return { grip: this.zone.cells.map((i) => [i, Math.round(this.grip[i] * 1000)] as [number, number]).filter((r) => r[1] !== 1000) };
  }

  /** Back from a save (null / junk: all theirs). */
  restore(d: unknown): void {
    for (const i of this.zone.cells) this.grip[i] = 1;
    const list = (d as SavedGrip | null)?.grip;
    if (!Array.isArray(list)) return;
    for (const r of list) {
      if (!Array.isArray(r) || r.length < 2) continue;
      const i = r[0], v = r[1];
      if (!Number.isInteger(i) || i < 0 || i >= this.grip.length || this.zone.ring[i] < 0 || !Number.isFinite(v)) continue;
      this.grip[i] = Math.max(0, Math.min(1, v / 1000));
    }
  }
}

// ------------------------------------------------------------------ whose streets

/** The part of the turf map the zone needs (factions/Factions FactionMap fits). */
export interface ZoneTurf {
  factions: { id: number; archetype: string }[];
  influence: Float32Array[];
  base: Float32Array[];
  holder: Int8Array;
  can: Uint8Array[];
  baseHeld: number[];
}

/** The hold the ruling group has on a lawless block, by ring (factions HOLD is 0.3). */
export const RULE = [0.6, 0.75, 0.9] as readonly number[];

/**
 * The group that rules the zone: the one already strongest there, the street gang where nobody
 * is (it is their kind of ground), else the first group. -1: a city without groups.
 */
export function rulerOf(F: ZoneTurf, zone: Zone): number {
  let best = -1, bs = 0;
  F.factions.forEach((f, k) => {
    let s = 0;
    for (const i of zone.cells) s += F.base[k][i];
    if (f.archetype === 'gang') s += 0.6;
    if (s > bs) { bs = s; best = k; }
  });
  return best >= 0 ? best : F.factions.length ? 0 : -1;
}

/**
 * Put the zone into the turf map: the ruler holds every block that is still lawless (its seeded
 * hold there is raised, so it grows back to it), and has lost the freed ones for good. `seeded`:
 * the ruler's seeded hold before the zone (kept by the caller, from `seededHold`). `fresh`: also
 * set today's influence (a new game); otherwise today's influence follows the change of the hold
 * (a save loaded over a game where other blocks were free), capped in free blocks.
 */
export function ruleZone(F: ZoneTurf, zone: Zone, ruler: number, seeded: Float32Array, held: (i: number) => boolean, fresh: boolean): void {
  if (ruler < 0 || !F.base[ruler]) return;
  for (const i of zone.cells) {
    const b = held(i) ? Math.max(seeded[i], RULE[zone.ring[i]]) : Math.min(seeded[i], 0.1);
    const was = F.base[ruler][i];
    F.base[ruler][i] = b;
    F.can[ruler][i] = 1;
    // A load: today's influence was put back against the hold as it stood (`was`); it moves with it.
    F.influence[ruler][i] = fresh ? b : held(i) ? Math.max(0, Math.min(1, F.influence[ruler][i] + (F.base[ruler][i] - was))) : Math.min(F.influence[ruler][i], b);
    let top = -1, tv = 0.3;
    for (let f = 0; f < F.factions.length; f++) if (F.influence[f][i] >= tv) { tv = F.influence[f][i]; top = f; }
    F.holder[i] = top;
  }
  if (fresh) F.baseHeld[ruler] = F.holder.reduce((n, h) => n + (h === ruler ? 1 : 0), 0);
}

/** The ruler's seeded hold per cell, before the zone raised it. */
export function seededHold(F: ZoneTurf, ruler: number): Float32Array {
  return ruler >= 0 && F.base[ruler] ? F.base[ruler].slice() : new Float32Array(F.holder.length);
}
