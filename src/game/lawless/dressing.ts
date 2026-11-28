/**
 * What stands in the lawless district's streets (docs/LAWLESS_PLAN.md step 2; pure: no three.js,
 * tested in selftest.ts): barricades of wrecks and junk where a street runs in from the free
 * side, burnt-out cars, barrel fires, tyres and junk along the streets inside, and police
 * checkpoints on the free side of a few ways in.
 *
 * Planned from the road graph (sim/RoadNet edges and nodes) and one question, "is this point in
 * a lawless block?". Deterministic for (seed, the edges' own places): an edge is seeded by its
 * rounded midpoint, so it keeps its dressing when the graph is rebuilt as blocks stream in.
 */
import { Rng, hash32 } from '../../core/rng';

export type DressKind = 'wreck' | 'junk' | 'drum' | 'fire' | 'tyres' | 'pallet' | 'policeCar' | 'barrier';

export interface DressItem {
  kind: DressKind;
  x: number; z: number; yaw: number;
  /** Look seed (model variant, paint, tilt). */
  seed: number;
  /** Footprint half extents along its yaw (hx: across its length axis) for collision; 0: walk-through. */
  hx: number; hz: number; h: number;
}

export interface DressEdge {
  a: number; b: number;
  pts: number[];
  len: number;
  /** Carriageway width and one sidewalk's width. */
  width: number; sidewalk: number;
  cls: number;
}

export interface Dressing {
  items: DressItem[];
  /** Edges (indices) inside the district: no traffic on them. */
  inside: Set<number>;
  stats: { barricades: number; wrecks: number; fires: number; checkpoints: number };
  /** The walking gaps of the barricades, a step inside, (nx, nz) pointing into the district: where a lookout stands. */
  gates: { x: number; z: number; nx: number; nz: number }[];
}

export const DRESS = {
  /** A barricade stands this far in from the junction it guards (m). */
  setBack: 9,
  /** The gap left for people on foot at one side of a barricade (m). */
  gap: 1.5,
  /** Along a street inside: a spot every `every` m (seeded jitter), with something on it by these chances. */
  every: 34, wreck: 0.2, fire: 0.14, tyres: 0.14, junk: 0.12,
  /** Checkpoints: at most this many, on junctions at least this far apart. */
  checkpoints: 4, checkpointGap: 160,
  maxItems: 1100,
};

function at(e: DressEdge, s: number, off: number): { x: number; z: number; dx: number; dz: number } {
  let acc = 0;
  for (let k = 0; k + 3 < e.pts.length; k += 2) {
    const ax = e.pts[k], az = e.pts[k + 1], bx = e.pts[k + 2], bz = e.pts[k + 3];
    const l = Math.hypot(bx - ax, bz - az) || 1e-6;
    if (s <= acc + l || k + 5 >= e.pts.length) {
      const t = Math.max(0, Math.min(1, (s - acc) / l)), dx = (bx - ax) / l, dz = (bz - az) / l;
      return { x: ax + (bx - ax) * t - dz * off, z: az + (bz - az) * t + dx * off, dx, dz };
    }
    acc += l;
  }
  return { x: e.pts[0], z: e.pts[1], dx: 1, dz: 0 };
}

/**
 * Where a street lies: 'in' (lawless on both kerbs, all along), 'out' (free on both kerbs at its
 * middle) or 'edge' (the district's border runs along it: lawless on one side only).
 */
export function edgeSide(e: DressEdge, held: (x: number, z: number) => boolean): 'in' | 'edge' | 'out' {
  const off = e.width / 2 + e.sidewalk + 5;
  let n = 0, all = 0;
  for (const f of e.len < 12 ? [0.5] : [0.5, 0.2, 0.8]) for (const o of [off, -off]) { const p = at(e, e.len * f, o); all++; if (held(p.x, p.z)) n++; }
  return n === all ? 'in' : n === 0 ? 'out' : 'edge';
}

const yawOf = (dx: number, dz: number) => Math.atan2(dx, dz);

/**
 * Plan the district's street dressing for the loaded road graph.
 * `nodes[i].edges`: the edges at node i. `held(x, z)`: lawless now.
 */
export function planDressing(edges: readonly DressEdge[], nodes: readonly { x: number; z: number; edges: number[] }[], held: (x: number, z: number) => boolean, seed: number): Dressing {
  const inside = new Set<number>();
  const side = edges.map((e) => edgeSide(e, held));
  side.forEach((v, i) => { if (v === 'in') inside.add(i); });
  const items: DressItem[] = [];
  const stats = { barricades: 0, wrecks: 0, fires: 0, checkpoints: 0 };
  const posts: Dressing['gates'] = [];
  const put = (it: DressItem, must = false) => { if (must || items.length < DRESS.maxItems) items.push(it); };
  const edgeSeed = (e: DressEdge) => { const m = at(e, e.len / 2, 0); return hash32((seed ^ 0x1a771e55) + Math.round(m.x) * 73856093 + Math.round(m.z) * 19349663) >>> 0; };
  const gates: { x: number; z: number; out: number }[] = [];

  for (const i of inside) {
    const e = edges[i];
    const r = new Rng(edgeSeed(e));
    // ---- barricades at its ends that open to the free side
    const ends: number[] = [];
    for (const [node, s0] of [[e.a, 0], [e.b, e.len]] as const) {
      // A way in: this end meets the border street or a free one (not a street of a block that is not loaded yet).
      const outs = nodes[node]?.edges.filter((x) => x !== i && side[x] !== 'in') ?? [];
      if (!outs.length || e.len < DRESS.setBack * 2 + 6) continue;
      const s = s0 === 0 ? DRESS.setBack : e.len - DRESS.setBack;
      ends.push(s);
      const c = at(e, s, 0);
      const across = yawOf(-c.dz, c.dx); // the barricade's long axis: across the street
      const half = e.width / 2 + e.sidewalk;
      // Left to right across the street: junk walls and tyres on the pavements, wrecks in the road, one walking gap.
      const gapSide = r.chance(0.5) ? 1 : -1;
      let o = -half + 0.6 + (gapSide < 0 ? DRESS.gap : 0);
      const stop = half - 0.6 - (gapSide > 0 ? DRESS.gap : 0);
      let k = 0;
      while (o < stop - 0.8 && k++ < 14) {
        const room = stop - o;
        const inRoad = Math.abs(o + 1.2) < e.width / 2 - 0.4;
        if (inRoad && room > 4.6 && r.chance(0.7)) {
          const p = at(e, s + r.range(-0.5, 0.5), o + 2.2);
          put({ kind: 'wreck', x: p.x, z: p.z, yaw: across + r.range(-0.18, 0.18), seed: r.nextU32(), hx: 0.9, hz: 2.2, h: 1.3 });
          stats.wrecks++;
          o += 4.5;
        } else if (room > 3.1) {
          const p = at(e, s + r.range(-0.4, 0.4), o + 1.5);
          put({ kind: 'junk', x: p.x, z: p.z, yaw: across + Math.PI / 2 + r.range(-0.1, 0.1), seed: r.nextU32(), hx: 1.5, hz: 0.55, h: 1.5 });
          o += 3.05;
        } else {
          const p = at(e, s + r.range(-0.3, 0.3), o + 0.45);
          put({ kind: 'tyres', x: p.x, z: p.z, yaw: r.range(0, 6.28), seed: r.nextU32(), hx: 0.4, hz: 0.4, h: 0.9 });
          o += 0.95;
        }
      }
      // The walking gap, a step inside: the lookout's post.
      const inward = s0 === 0 ? 1 : -1, gp = at(e, s + inward * 2.5, gapSide * (half - 0.6 - DRESS.gap / 2));
      posts.push({ x: gp.x, z: gp.z, nx: gp.dx * inward, nz: gp.dz * inward });
      // A fire behind it, where the crew would stand.
      const f = at(e, s + (s0 === 0 ? 3.2 : -3.2), -gapSide * (e.width / 2 + e.sidewalk * 0.5));
      put({ kind: 'fire', x: f.x, z: f.z, yaw: r.range(0, 6.28), seed: r.nextU32(), hx: 0.3, hz: 0.3, h: 0.95 });
      stats.fires++;
      stats.barricades++;
      const n = nodes[node];
      gates.push({ x: n.x, z: n.z, out: outs.slice().sort((p, q) => edges[q].width - edges[p].width)[0] });
    }
    // ---- along the street
    const from = 14, to = e.len - 14;
    for (let s = from + r.range(0, DRESS.every); s < to; s += DRESS.every * r.range(0.7, 1.4)) {
      if (ends.some((b) => Math.abs(b - s) < 9)) continue;
      const u = r.float();
      const side = r.chance(0.5) ? 1 : -1;
      if (u < DRESS.wreck) {
        // Burnt out at the kerb, or slewed across a lane.
        const askew = r.chance(0.3);
        const p = at(e, s, side * (e.width / 2 - (askew ? 2.2 : 1.15)));
        put({ kind: 'wreck', x: p.x, z: p.z, yaw: yawOf(p.dx, p.dz) + (side > 0 ? 0 : Math.PI) + (askew ? r.range(0.5, 1.1) * (r.chance(0.5) ? 1 : -1) : r.range(-0.06, 0.06)), seed: r.nextU32(), hx: 0.9, hz: 2.2, h: 1.3 });
        stats.wrecks++;
      } else if (u < DRESS.wreck + DRESS.fire) {
        const p = at(e, s, side * (e.width / 2 + Math.min(1.1, e.sidewalk * 0.45)));
        put({ kind: 'fire', x: p.x, z: p.z, yaw: r.range(0, 6.28), seed: r.nextU32(), hx: 0.3, hz: 0.3, h: 0.95 });
        stats.fires++;
        if (r.chance(0.5)) { const q = at(e, s + r.range(1.2, 2), side * (e.width / 2 + Math.min(1.6, e.sidewalk * 0.6))); put({ kind: 'pallet', x: q.x, z: q.z, yaw: r.range(0, 6.28), seed: r.nextU32(), hx: 0.6, hz: 0.5, h: 0.45 }); }
      } else if (u < DRESS.wreck + DRESS.fire + DRESS.tyres) {
        const p = at(e, s, side * (e.width / 2 + Math.min(0.9, e.sidewalk * 0.4)));
        put({ kind: 'tyres', x: p.x, z: p.z, yaw: r.range(0, 6.28), seed: r.nextU32(), hx: 0.4, hz: 0.4, h: 0.9 });
        if (r.chance(0.6)) { const q = at(e, s + 0.9, side * (e.width / 2 + Math.min(1.0, e.sidewalk * 0.45))); put({ kind: 'drum', x: q.x, z: q.z, yaw: r.range(0, 6.28), seed: r.nextU32(), hx: 0.3, hz: 0.3, h: 0.9 }); }
      } else if (u < DRESS.wreck + DRESS.fire + DRESS.tyres + DRESS.junk) {
        const p = at(e, s, side * (e.width / 2 + Math.min(1.0, e.sidewalk * 0.45)));
        put({ kind: r.chance(0.5) ? 'pallet' : 'drum', x: p.x, z: p.z, yaw: r.range(0, 6.28), seed: r.nextU32(), hx: 0.5, hz: 0.45, h: 0.6 });
      }
    }
  }

  // ---- checkpoints: on the free side of a few gates, far apart (the widest ways in first)
  gates.sort((p, q) => edges[q.out].width - edges[p.out].width || p.x - q.x || p.z - q.z);
  const taken: { x: number; z: number }[] = [];
  for (const g of gates) {
    if (taken.length >= DRESS.checkpoints) break;
    if (taken.some((t) => Math.hypot(t.x - g.x, t.z - g.z) < DRESS.checkpointGap)) continue;
    const e = edges[g.out];
    if (e.len < 40 || side[g.out] === 'in') continue;
    const fromA = Math.hypot(e.pts[0] - g.x, e.pts[1] - g.z) < Math.hypot(e.pts[e.pts.length - 2] - g.x, e.pts[e.pts.length - 1] - g.z);
    const s = fromA ? 16 : e.len - 16;
    // The kerb on the free side: the one whose far point is not lawless.
    let kerb = 1;
    const probe = at(e, s, e.width / 2 + e.sidewalk + 6);
    if (held(probe.x, probe.z)) kerb = -1;
    const other = at(e, s, -kerb * (e.width / 2 + e.sidewalk + 6));
    if (held(other.x, other.z) && kerb === -1) continue;
    const r = new Rng(edgeSeed(e) ^ 0xc0b);
    const car = at(e, s, kerb * (e.width / 2 - 1.15));
    put({ kind: 'policeCar', x: car.x, z: car.z, yaw: yawOf(car.dx, car.dz) + (kerb > 0 ? 0 : Math.PI), seed: r.nextU32(), hx: 0.95, hz: 2.3, h: 1.45 }, true);
    for (const ds of [-4.5, 4.5]) {
      const b = at(e, s + ds, kerb * (e.width / 2 - 0.4));
      put({ kind: 'barrier', x: b.x, z: b.z, yaw: yawOf(b.dx, b.dz) + Math.PI / 2 + r.range(-0.2, 0.2), seed: r.nextU32(), hx: 1, hz: 0.3, h: 1 }, true);
    }
    taken.push({ x: g.x, z: g.z });
    stats.checkpoints++;
  }
  return { items, inside, stats, gates: posts };
}
