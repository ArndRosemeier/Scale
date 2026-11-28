/**
 * Theme: a shopping mall (plan/mallParts). The concourse runs through the middle from the entrance
 * to the back and a cross arcade through both wings (the caller's fixed spaces); each of the four
 * blocks left gets an arcade off the concourse with shop units either side, a café or two and a
 * store room.
 *
 *  - concourse: a fountain in the middle, palms and planters, benches, the information desk facing
 *    the door, advertising screens on the walls.
 *  - shop units, one of five sorts by the room's own dice: fashion (racks round the walls, display
 *    tables), jeweller (glass cases, the counter), electronics (consoles and screens), books and
 *    gifts (racks, tables), general store (racks, crates).
 *  - café: the counter against a wall, tables with stools, planters.
 *  - one bigger unit is a bank: the teller counter at the back facing the door with the tellers'
 *    stools behind it, the vault door, two cash machines by the door, advisers' desks.
 *  - arcade: benches, planters, screens.
 *
 * The pieces are landmark parts (design/props builds each kind); sizes here are their footprints.
 */
import type { Rng } from '../../core/rng';
import type { Item, Kid, Cand, Filler } from './place';
import type { Area } from './area';
import type { RoomType } from '../InteriorGen';
import type { Program } from './split';
import { polyArea, polyBounds } from '../../core/geom2';
import type { C3 } from './palette';

/**
 * What fills the blocks between the concourse and the cross arcade (both the caller's): an arcade
 * down each block's middle with shop units either side.
 */
export function mallProgram(): Program {
  return {
    reserve: [],
    rooms: [
      { type: 'shop', len: [9, 13] }, { type: 'shop', len: [10, 15] }, { type: 'cafe', len: [9, 12], max: 2 },
      { type: 'shop', len: [8, 12] }, { type: 'shop', len: [11, 16] }, { type: 'storage', len: [5, 7], max: 1 }, { type: 'shop', len: [9, 13] },
    ],
    corridor: 4.5, corridorType: 'corridor',
    leaf: ['storage', 'shop', 'cafe'], doorW: 3.2, doorsMid: true,
  };
}

const C: C3 = [0.8, 0.8, 0.8];
const many = (n: number, it: Item): Item[] => Array.from({ length: Math.max(0, Math.floor(n)) }, () => it);
const fromMiddle = (A: Area) => {
  const [x0, z0, x1, z1] = polyBounds(A.poly), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  return (c: Cand) => Math.hypot(c.x - cx, c.z - cz);
};
const corner = (c: Cand, f: Filler) => -f.cornerGap(c) * 0.3;
const rack: Item = { kind: 'rack', at: 'wall', w: 1.2, d: 0.5, h: 1.9, color: C, front: 0.8, score: corner };
const planter: Item = { kind: 'planter', at: 'wall', w: 0.9, d: 0.9, h: 1.4, color: C, score: (c, f) => -f.cornerGap(c) * 1.5 };
const screen: Item = { kind: 'screen', at: 'wall', hung: true, w: 2.0, d: 0.06, h: 1.4, color: C, score: (c, f) => f.cornerGap(c) * 0.2 };
const crate: Item = { kind: 'crate', at: 'free', sym: true, w: 1.0, d: 1.0, h: 1.0, color: C, score: (c, f) => Math.min(f.doorDist(c.x, c.z), 5) };
const stool = (dv: number, dyaw: number, need = false): Kid => ({ kind: 'stool', du: 0, dv, dyaw, w: 0.44, d: 0.44, h: 0.46, color: C, use: 'sit', need });
const cafeTable: Item = { kind: 'table', at: 'free', sym: true, w: 1.5, d: 0.9, h: 0.77, color: C, kids: [stool(0.75, Math.PI, true), stool(-0.75, 0)] };
const display: Item = { kind: 'table', at: 'free', sym: true, w: 1.5, d: 0.9, h: 0.77, color: C, front: 0.7, score: (c, f) => Math.min(f.doorDist(c.x, c.z), 4) * 0.3 };
const till: Item = { kind: 'counter', at: 'wall', w: 2.8, d: 0.7, h: 1.0, color: C, use: 'stand', front: 1.0, score: (c, f) => -Math.abs(f.doorDist(c.x, c.z) - 3) };
const glassCase = (A: Area): Item => { const m = fromMiddle(A); return { kind: 'case', at: 'free', sym: true, w: 1.2, d: 0.8, h: 1.5, color: C, front: 0.8, score: (c, f) => Math.min(f.doorDist(c.x, c.z), 4) * 0.3 - m(c) * 0.05 }; };
const bench = (A: Area, at: number): Item => { const m = fromMiddle(A); return { kind: 'seat', at: 'free', sym: true, w: 1.8, d: 0.5, h: 0.46, color: C, use: 'sit', front: 0.6, score: (c) => -Math.abs(m(c) - at) }; };

/** Turned to face the door: a little better the more its front points that way. */
const facingDoor = (c: Cand, f: Filler) => f.doorDist(c.x, c.z) - f.doorDist(c.x + Math.sin(c.yaw), c.z + Math.cos(c.yaw));
const tellerStool = (du: number): Kid => ({ kind: 'stool', du, dv: -0.95, dyaw: 0, w: 0.44, d: 0.44, h: 0.6, color: C, use: 'sit', need: true });

/** A bank among the shops: the teller counter at the back facing the door, the vault door, cash machines by the door, advisers' desks. */
function bankItems(A: Area): Item[] {
  return [
    { kind: 'tellers', at: 'free', w: 3.3, d: 0.9, h: 1.85, color: C, use: 'stand', front: 1.4, kids: [tellerStool(-0.85), tellerStool(0.85)], score: (c, f) => Math.min(f.doorDist(c.x, c.z), 9) + facingDoor(c, f) * 4 },
    { kind: 'vaultDoor', at: 'wall', hung: true, w: 2.4, d: 0.3, h: 2.4, color: C, front: 1.2, score: (c, f) => f.doorDist(c.x, c.z) },
    ...many(2, { kind: 'cashMachine', at: 'wall', w: 0.8, d: 0.5, h: 1.8, color: C, use: 'stand', front: 0.9, score: (c, f) => -f.doorDist(c.x, c.z) + corner(c, f) }),
    ...many(2, { kind: 'table', at: 'free', w: 1.5, d: 0.9, h: 0.77, color: C, kids: [stool(0.75, Math.PI, true), stool(-0.75, 0)] }),
    bench(A, 0), planter, planter,
  ];
}

/**
 * The items for the rooms of one mall (empty for anything but its rooms): one of its bigger shop
 * units is a bank.
 */
export function mallItems(o: MallItemOpts = {}): (type: RoomType, A: Area, r: Rng) => Item[] {
  let bank = o.bank === false;
  return (type, A, r) => {
    if (type === 'shop' && !bank && Math.abs(polyArea(A.poly)) >= 110) { bank = true; return bankItems(A); }
    return roomItems(type, A, r, o);
  };
}

export interface MallItemOpts {
  /** false: no bank among these rooms (the upper floor; the bank is downstairs). */
  bank?: boolean;
  /** The open wells over the concourse (u0, v0, u1, v1): tall palms keep under them, clear of the galleries and the bridge. */
  wells?: [number, number, number, number][];
  /** Where the fountain goes (else the concourse's middle). */
  fountain?: [number, number];
}

/** How far (m) a spot is from standing under an open well with a metre to spare (0: under one, or no wells given). */
function underWell(o: MallItemOpts, c: Cand): number {
  if (!o.wells) return 0;
  let best = Infinity;
  for (const [u0, v0, u1, v1] of o.wells) best = Math.min(best, Math.hypot(Math.max(u0 + 1.2 - c.x, 0, c.x - u1 + 1.2), Math.max(v0 + 1.2 - c.z, 0, c.z - v1 + 1.2)));
  return best;
}

function roomItems(type: RoomType, A: Area, r: Rng, o: MallItemOpts): Item[] {
  const area = Math.abs(polyArea(A.poly));
  switch (type) {
    case 'lobby': {
      const m = fromMiddle(A), [x0, z0, x1] = polyBounds(A.poly), cx = (x0 + x1) / 2;
      return [
        { kind: 'fountain', at: 'free', sym: true, w: 4.4, d: 4.4, h: 2.4, color: C, front: 1.5, score: (c) => o.fountain ? -Math.hypot(c.x - o.fountain[0], c.z - o.fountain[1]) : -m(c) },
        // The information desk about 7 m in from the entrance, beside the way in, facing the door.
        { kind: 'reception', at: 'free', w: 3.0, d: 0.9, h: 1.15, color: C, use: 'stand', front: 1.0, kids: [], score: (c) => -Math.abs(c.z - z0 - 7) - Math.abs(Math.abs(c.x - cx) - 5) * 0.3 - Math.cos(c.yaw) },
        ...many(Math.min(8, area / 110), { kind: 'palm', at: 'free', sym: true, w: 1.4, d: 1.4, h: 6, color: C, front: 0.6, score: (c) => -Math.abs(Math.abs(c.x - cx) - (x1 - x0) * 0.3) - Math.abs((m(c) % 12) - 6) * 0.2 - underWell(o, c) * 20 }),
        ...many(Math.min(10, area / 90), bench(A, 5)),
        planter, planter, planter, planter,
      ];
    }
    case 'shop': {
      const sort = r.int(0, 4);
      if (sort === 0) return [till, ...many(Math.min(14, area / 7), rack), ...many(Math.min(4, area / 28), display), planter];
      if (sort === 1) return [till, ...many(Math.min(10, area / 9), glassCase(A)), planter, planter];
      if (sort === 2) return [till, ...many(Math.min(8, area / 12), { kind: 'console', at: 'free', w: 1.6, d: 0.8, h: 1.1, color: C, front: 0.8, score: (c, f) => Math.min(f.doorDist(c.x, c.z), 4) * 0.3 }), ...many(Math.min(6, area / 16), screen), ...many(Math.min(4, area / 20), rack)];
      if (sort === 3) return [till, ...many(Math.min(12, area / 8), rack), ...many(Math.min(5, area / 22), display), bench(A, 0)];
      return [till, ...many(Math.min(12, area / 8), rack), ...many(r.int(2, 5), crate)];
    }
    case 'cafe': return [
      { kind: 'counter', at: 'wall', w: 2.8, d: 0.7, h: 1.0, color: C, use: 'stand', front: 1.1, score: (c, f) => Math.min(f.doorDist(c.x, c.z), 6) * 0.4 },
      ...many(Math.min(12, area / 8), cafeTable), planter, planter,
    ];
    // (Benches only in the wide cross arcade, and away from the shop doors: the narrow arcades stay clear.)
    case 'corridor': return [...many(area > 220 ? Math.min(4, area / 60) : 0, { ...bench(A, 0), score: (c, f) => Math.min(f.doorDist(c.x, c.z), 5) }), planter, planter];
    case 'storage': return [rack, rack, rack, rack, ...many(r.int(2, 5), crate)];
    default: return [];
  }
}
