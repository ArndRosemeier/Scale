/**
 * Where people walk and stay in a shopping mall (sim/LandmarkCrowds), made from the mall's design
 * (plan/mallParts, interior/fill/mall) rather than drawn by hand, since every mall is laid out
 * differently:
 *
 *  - ways: a grid of nav points over the public floor (the concourse, the cross arcade and the
 *    arcades), kept clear of the walls and the furniture; in each shop a point either side of its
 *    door and a finer grid inside.
 *  - staff: someone behind the information desk (the first clerk spot: the night guard's) and
 *    beside the counter of every shop and café.
 *  - customers: at the counters ('client'); shoppers ('visitor') in front of the racks, cases and
 *    tables in the shops, at the shop windows, round the fountain, on the benches and on the café
 *    stools.
 *
 * Every leg is tested against the walls (except through a door), the gallery rails and the
 * furniture's footprints (and the escalators'); a spot that no clear leg reaches is left out. One
 * call per floor: the ground floor's way in is the door, the upper floor's the escalators' tops.
 */
import type { Kit } from './landmarkParts';
import type { Design, DRoom, P2 } from '../interior/design/types';
import type { Furn } from '../interior/InteriorGen';
import { pointInPoly, distSqPointSeg, type Poly } from '../core/geom2';

/** Grid steps (m) in the concourse, in the arcades and in the shops. */
const STEP_PUB = 3, STEP_ARCADE = 1.5, STEP_SHOP = 2;
/** Keep clear (m) of walls and of furniture: nav points, legs, spots. */
const WALL = 0.6, FURN = 0.5, LEG_FURN = 0.42, SPOT_FURN = 0.3;
/** Shoppers' spots per shop at most (the rest of its pieces have none). */
const PER_SHOP = 6;

const LOOK_AT = new Set(['rack', 'table', 'case', 'console', 'cashMachine', 'vaultDoor']);

interface Rect { x: number; z: number; c: number; s: number; hw: number; hd: number; f: Furn }

export function mallWays(k: Kit, D: Design, entries: { node: number; at: P2 }[], B: number, outline: Poly, blocks: Furn[] = []): void {
  const pub = D.rooms.filter((r) => r.fn === 'lobby' || r.fn === 'corridor');
  const pubPolys = pub.map((r) => r.poly.flat());
  // Solid wall pieces (the doors left open) and the outline.
  const segs: number[] = [];
  for (const w of D.walls) {
    let t = 0;
    for (const [d0, d1] of [...w.doors].sort((a, b) => a[0] - b[0])) { piece(w.a, w.b, t, d0); t = d1; }
    piece(w.a, w.b, t, 1);
  }
  function piece(a: P2, b: P2, t0: number, t1: number): void {
    if (t1 - t0 < 1e-4) return;
    segs.push(a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0, a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1);
  }
  for (let i = 0, n = outline.length / 2; i < n; i++) { const j = (i + 1) % n; segs.push(outline[i * 2], outline[i * 2 + 1], outline[j * 2], outline[j * 2 + 1]); }
  // The furniture's footprints, bucketed by 4 m cells.
  const rects: Rect[] = [];
  const bucket = new Map<number, Rect[]>();
  const key = (i: number, j: number) => (i + 512) * 1024 + (j + 512);
  for (const f of [...D.rooms.flatMap((room) => room.furniture), ...blocks]) {
    const r: Rect = { x: f.x, z: f.z, c: Math.cos(f.yaw), s: Math.sin(f.yaw), hw: f.w / 2, hd: f.d / 2, f };
    rects.push(r);
    const R = Math.hypot(r.hw, r.hd) + 1;
    for (let i = Math.floor((f.x - R) / 4); i <= Math.floor((f.x + R) / 4); i++) for (let j = Math.floor((f.z - R) / 4); j <= Math.floor((f.z + R) / 4); j++) {
      const kk = key(i, j);
      (bucket.get(kk) ?? bucket.set(kk, []).get(kk)!).push(r);
    }
  }
  const furnDist = (x: number, z: number, skip?: Furn): number => {
    let m = Infinity;
    for (const r of bucket.get(key(Math.floor(x / 4), Math.floor(z / 4))) ?? []) {
      if (r.f === skip) continue;
      const dx = x - r.x, dz = z - r.z, lx = dx * r.c - dz * r.s, lz = dx * r.s + dz * r.c;
      m = Math.min(m, Math.hypot(Math.max(Math.abs(lx) - r.hw, 0), Math.max(Math.abs(lz) - r.hd, 0)));
    }
    return m;
  };
  const wallDist = (x: number, z: number): number => {
    let m = Infinity;
    for (let i = 0; i < segs.length; i += 4) m = Math.min(m, distSqPointSeg(x, z, segs[i], segs[i + 1], segs[i + 2], segs[i + 3]));
    return Math.sqrt(m);
  };
  const clearAt = (x: number, z: number, wall: number, furn: number, skip?: Furn) => wallDist(x, z) >= wall && furnDist(x, z, skip) >= furn;
  const inAny = (polys: Poly[], x: number, z: number) => polys.some((p) => pointInPoly(p, x, z));
  /** A straight leg: clear of walls and furniture all along (and inside the given rooms, if any). */
  const legClear = (a: P2, b: P2, furn: number, polys: Poly[] | null, wall = WALL * 0.75, skip?: Furn): boolean => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 0.25));
    for (let i = 0; i <= n; i++) {
      const x = a[0] + ((b[0] - a[0]) * i) / n, z = a[1] + ((b[1] - a[1]) * i) / n;
      if (polys && !inAny(polys, x, z)) return false;
      if (!clearAt(x, z, wall, furn, skip)) return false;
    }
    return true;
  };

  // The graph is built here first and only what the ways in reach goes into the kit (the first points are the ways in).
  const P: P2[] = entries.map((e) => e.at), links: number[][] = entries.map(() => []);
  const at = (id: number): P2 => P[id];
  const node = (u: number, v: number): number => { P.push([u, v]); links.push([]); return P.length - 1; };
  const path = (a: number, b: number) => { if (a !== b && !links[a].includes(b)) { links[a].push(b); links[b].push(a); } };
  const spots: { u: number; v: number; rot: number; sit: boolean; who: 'clerk' | 'client' | 'visitor'; n: number; via: [number, number][]; look?: [number, number, number] }[] = [];

  /** A grid of nav points over some rooms, linked where the legs are clear; returns the points. */
  const grid = (polys: Poly[], step: number): number[] => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of polys) for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); }
    const cells = new Map<number, number>(), ids: number[] = [];
    for (let i = 0; x0 + (i + 0.5) * step < x1; i++) for (let j = 0; z0 + (j + 0.5) * step < z1; j++) {
      const u = x0 + (i + 0.5) * step, v = z0 + (j + 0.5) * step;
      if (!inAny(polys, u, v) || !clearAt(u, v, WALL, FURN)) continue;
      const id = node(u, v);
      cells.set(key(i, j), id);
      ids.push(id);
      for (const [di, dj] of [[-1, 0], [0, -1], [-1, -1], [1, -1]]) {
        const o = cells.get(key(i + di, j + dj));
        if (o !== undefined && legClear(at(o), at(id), LEG_FURN, polys)) path(o, id);
      }
    }
    return ids;
  };
  /** Links a point to the nearest few of some points that a clear leg reaches; false when none does. */
  const join = (id: number, to: number[], n: number, maxD: number, polys: Poly[] | null): boolean => {
    const p = at(id);
    const near = to.filter((o) => o !== id).map((o) => ({ o, d: Math.hypot(at(o)[0] - p[0], at(o)[1] - p[1]) })).filter((q) => q.d <= maxD).sort((a, b) => a.d - b.d);
    let made = 0;
    for (const { o } of near) {
      if (made >= n) break;
      if (legClear(p, at(o), LEG_FURN, polys)) { path(id, o); made++; }
    }
    return made > 0;
  };
  /** The nearest of some points a clear leg reaches from (u, v) (-1: none). */
  const reach = (u: number, v: number, to: number[]): number => {
    let best = -1, bd = Infinity;
    for (const o of to) {
      const d = Math.hypot(at(o)[0] - u, at(o)[1] - v);
      if (d < bd && d < 9 && legClear(at(o), [u, v], SPOT_FURN, null, 0.35)) { best = o; bd = d; }
    }
    return best;
  };
  /** Facing (fu, fv) as Kit.spot's turn. */
  const rotOf = (fu: number, fv: number) => Math.atan2(-fu, fv);
  const front = (f: Furn): P2 => [Math.sin(f.yaw), Math.cos(f.yaw)];
  const right = (f: Furn): P2 => [Math.cos(f.yaw), -Math.sin(f.yaw)];
  /** A standing spot at (u, v) facing (fu, fv), reached from the nearest of `to`; false if none reaches it. */
  const stand = (u: number, v: number, fu: number, fv: number, who: 'clerk' | 'client' | 'visitor', to: number[], skip?: Furn, look?: [number, number, number]): boolean => {
    if (!clearAt(u, v, 0.35, SPOT_FURN, skip)) return false;
    const n = reach(u, v, to);
    if (n < 0) return false;
    spots.push({ u, v, rot: rotOf(fu, fv), sit: false, who, n, via: [], look });
    return true;
  };
  /** A seat at (u, v) facing (fu, fv), stepped onto from (su, sv). */
  const seat = (u: number, v: number, fu: number, fv: number, su: number, sv: number, to: number[], skip: Furn, who: 'clerk' | 'visitor' = 'visitor'): boolean => {
    if (!clearAt(su, sv, 0.35, SPOT_FURN * 0.5, skip)) return false;
    const n = reach(su, sv, to);
    if (n < 0) return false;
    spots.push({ u, v, rot: rotOf(fu, fv), sit: true, who, n, via: [[su, sv]] });
    return true;
  };

  // The ways: the public floor, the way in, each shop's door and floor.
  // (The arcades are narrow: a finer grid there, joined to the concourse's where they meet.)
  const hall = grid(pub.filter((r) => r.fn === 'lobby').map((r) => r.poly.flat()), STEP_PUB);
  const arcades = grid(pub.filter((r) => r.fn === 'corridor').map((r) => r.poly.flat()), STEP_ARCADE);
  for (const a of arcades) join(a, hall, 2, STEP_PUB * 1.55, null);
  const pubAll = [...hall, ...arcades];
  entries.forEach((_, i) => join(i, pubAll, 3, 6, null));
  const shopIds = new Map<DRoom, number[]>();
  for (const room of D.rooms) if (room.fn === 'shop' || room.fn === 'cafe') { const ids = shopWays(room); if (ids) shopIds.set(room, ids); }
  // Only what can be reached from the door takes spots.
  const reached = new Set(entries.map((_, i) => i)), todo = [...reached];
  while (todo.length) { const i = todo.pop()!; for (const j of links[i]) if (!reached.has(j)) { reached.add(j); todo.push(j); } }
  const pubIds = pubAll.filter((i) => reached.has(i));
  // The information desk first (its clerk spot is the night guard's), then the rest of the concourse.
  for (const room of pub) {
    for (const f of room.furniture) {
      const [fu, fv] = front(f);
      if (f.kind === 'reception') {
        stand(f.x - fu * (f.d / 2 + 0.5), f.z - fv * (f.d / 2 + 0.5), fu, fv, 'clerk', pubIds, f);
        stand(f.x + fu * (f.d / 2 + 0.55), f.z + fv * (f.d / 2 + 0.55), -fu, -fv, 'client', pubIds, f);
      }
    }
  }
  for (const room of pub) {
    for (const f of room.furniture) {
      const [fu, fv] = front(f), [ru, rv] = right(f);
      if (f.kind === 'fountain') {
        for (let a = 0.4; a < Math.PI * 2; a += Math.PI / 2) {
          const r = f.w / 2 + 0.6, u = f.x + Math.cos(a) * r, v = f.z + Math.sin(a) * r;
          stand(u, v, -Math.cos(a), -Math.sin(a), 'visitor', pubIds, f, [f.x, f.z, B + 1.2]);
        }
      } else if (f.kind === 'seat') {
        for (const s of [-0.45, 0.45]) seat(f.x + ru * s, f.z + rv * s, fu, fv, f.x + ru * s + fu * 0.6, f.z + rv * s + fv * 0.6, pubIds, f);
      }
    }
  }
  // Shop windows: one spot outside each pane, looking in.
  for (const w of D.walls) for (const [t0, t1] of w.windows ?? []) {
    const t = (t0 + t1) / 2, u = w.a[0] + (w.b[0] - w.a[0]) * t, v = w.a[1] + (w.b[1] - w.a[1]) * t;
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), nu = -(w.b[1] - w.a[1]) / L, nv = (w.b[0] - w.a[0]) / L;
    for (const s of [1, -1]) {
      const su = u + nu * s * 0.85, sv = v + nv * s * 0.85;
      if (!inAny(pubPolys, su, sv)) continue;
      stand(su, sv, -nu * s, -nv * s, 'visitor', pubIds, undefined, [u, v, B + 1.4]);
    }
  }
  // The shops and cafés.
  for (const [room, all] of shopIds) shopSpots(room, all.filter((i) => reached.has(i)));

  // Into the kit: the reached points, their links, the spots.
  const id = new Map<number, number>(entries.map((e, i) => [i, e.node]));
  for (const i of reached) if (!id.has(i)) id.set(i, k.node(P[i][0], P[i][1], B));
  for (const i of reached) for (const j of links[i]) if (j > i && reached.has(j)) k.path(id.get(i)!, id.get(j)!);
  for (const sp of spots) k.spot(sp.u, sp.v, B, sp.rot, sp.sit, sp.who, id.get(sp.n)!, sp.via, sp.look);

  /** A shop's ways: a point outside its door, one inside, a grid over its floor (null: the door is out of reach). */
  function shopWays(room: DRoom): number[] | null {
    const poly = room.poly.flat(), [du, dv] = room.facing;
    const out = node(room.door[0] + du * 1.1, room.door[1] + dv * 1.1);
    if (!join(out, pubAll, 3, 6.5, null)) return null;
    const inn = node(room.door[0] - du * 1.1, room.door[1] - dv * 1.1);
    path(out, inn);
    const ids = [inn, ...grid([poly], STEP_SHOP)];
    for (const id of ids.slice(1)) if (Math.hypot(at(id)[0] - at(inn)[0], at(id)[1] - at(inn)[1]) < STEP_SHOP * 1.6 && legClear(at(inn), at(id), LEG_FURN, [poly])) path(inn, id);
    return ids;
  }

  function shopSpots(room: DRoom, ids: number[]): void {
    if (!ids.length) return;
    const poly = room.poly.flat();
    // The counter: staff beside it (the side with room), a customer in front.
    for (const f of room.furniture) {
      if (f.kind !== 'counter') continue;
      const [fu, fv] = front(f), [ru, rv] = right(f);
      for (const s of [1, -1]) {
        const u = f.x + ru * s * (f.w / 2 + 0.45) + fu * 0.15, v = f.z + rv * s * (f.w / 2 + 0.45) + fv * 0.15;
        if (pointInPoly(poly, u, v) && stand(u, v, fu, fv, 'clerk', ids, f)) break;
      }
      stand(f.x + fu * (f.d / 2 + 0.55), f.z + fv * (f.d / 2 + 0.55), -fu, -fv, 'client', ids, f);
      break;
    }
    // A bank: tellers on their stools behind the counter (stepping on from the side), customers in front.
    const tellers = room.furniture.find((f) => f.kind === 'tellers');
    if (tellers) {
      const [fu, fv] = front(tellers), [ru, rv] = right(tellers);
      for (const s of [-0.85, 0.85]) stand(tellers.x + ru * s + fu * (tellers.d / 2 + 0.55), tellers.z + rv * s + fv * (tellers.d / 2 + 0.55), -fu, -fv, 'client', ids, tellers);
    }
    // Shoppers at the goods, café guests on the stools.
    let n = 0;
    for (const f of room.furniture) {
      const [fu, fv] = front(f);
      if (f.kind === 'stool' && tellers && Math.hypot(f.x - tellers.x, f.z - tellers.z) < 1.6) {
        const [ru, rv] = right(f), side = Math.sign((f.x - tellers.x) * ru + (f.z - tellers.z) * rv) || 1;
        seat(f.x, f.z, fu, fv, f.x + ru * side * 0.7, f.z + rv * side * 0.7, ids, f, 'clerk');
        continue;
      }
      if (f.kind === 'stool') {
        seat(f.x, f.z, fu, fv, f.x - fu * 0.55, f.z - fv * 0.55, ids, f);
        continue;
      }
      if (!LOOK_AT.has(f.kind) || n >= PER_SHOP || room.fn === 'cafe') continue;
      const u = f.x + fu * (f.d / 2 + 0.55), v = f.z + fv * (f.d / 2 + 0.55);
      if (pointInPoly(poly, u, v) && stand(u, v, -fu, -fv, 'visitor', ids, f, [f.x, f.z, B + Math.min(1.3, f.h * 0.7)])) n++;
    }
  }
}
