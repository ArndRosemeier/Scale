/**
 * The shopping mall (docs/CITY_PLAN.md arc B): a long glazed block behind its car park. Through
 * the middle of the front a concourse runs to the back under a glass roof, the full height of the
 * block; either side of it a shopping arcade with shop units both sides, cafés and a store room,
 * all divided and furnished by the interior core (interior/design/storey with the mall theme,
 * fill/mall). One level for now: above the shops the block is closed.
 */
import { Rng, deriveSeed } from '../core/rng';
import type { Landmark } from './landmarks';
import {
  Kit, mat, wallRun, entranceSteps, type Opt, type PartMat, type RGB,
  WIN, CURTAIN, ROOF, GLOW, LIT, PLASTER, PANEL, METAL, GLASS, GRANITE, GRAVEL, WHITE, LIME,
} from './landmarkParts';
import { emptyDesign, type Design } from '../interior/design/types';
import { pointInPoly } from '../core/geom2';
import { setDesign } from './designs';
import { emitDesign } from '../interior/design/emit';
import { mallTheme } from '../interior/design/theme';
import { fillStorey } from '../interior/design/storey';
import { mallProgram, mallItems } from '../interior/fill/mall';

/** Outer wall thickness, the doorway, the concourse's share of the width, the shops' storey height, the cross arcade's width. */
const T = 0.6, DOOR_W = 7, DOOR_H = 4.6, HALL = 0.26, SHOP_H = 5.6, CROSS = 8;

export function mall(k: Kit, lm: Landmark, r: Rng): void {
  const P = lm.p, B = k.B, top = B + P.h;
  const hw = P.w / 2, hd = P.d / 2, vb = lm.hv - 9 - hd, fv = vb - hd, bv = vb + hd;
  const foot = k.box(0, vb, hw, hd, B, top, mat(PLASTER), { solid: false, map: 1 });
  foot.hidden = true;
  foot.footprint = true;
  const tint = ([[0.95, 0.95, 0.95], [0.86, 0.8, 0.7], [0.72, 0.76, 0.8], [0.9, 0.86, 0.8]] as RGB[])[P.tint % 4];
  const clad = mat([PANEL, LIME, METAL][lm.style % 3], tint);
  const glazed = mat(GLASS, WHITE, WIN | CURTAIN, 1.8, SHOP_H, SHOP_H);
  const roof = mat(GRAVEL, WHITE, ROOF);
  // The walls: glazed along the front, clad round the sides and the back.
  const o: Opt = { foot: true, top: roof, map: 0 };
  wallRun(k, 'u', fv + T / 2, -hw, hw, B, top, T, glazed, [{ a: 0, w: DOOR_W, y0: B, y1: B + DOOR_H }], o);
  wallRun(k, 'u', bv - T / 2, -hw, hw, B, top, T, clad, [], o);
  for (const s of [-1, 1]) wallRun(k, 'v', s * (hw - T / 2), fv + T, bv - T, B, top, T, clad, [], o);
  // A band of cladding over the glass front, the portal round the door, the glass roof's ridge.
  k.box(0, fv - 0.15, hw, 0.15, top - 2.2, top + 0.8, clad, { detail: true, solid: false });
  const pw = DOOR_W / 2 + 2.2;
  for (const s of [-1, 1]) k.box(s * pw, fv - 2.2, 0.5, 2.2, B, B + DOOR_H + 0.6, clad, { foot: true });
  k.box(0, fv - 2.2, pw + 0.5, 2.2, B + DOOR_H + 0.6, B + DOOR_H + 2.6, clad, { top: roof });
  // The mall's colour: a lit sign on the canopy, a stripe along the band.
  const sign = mat(PANEL, SIGNS[lm.seed % SIGNS.length], LIT);
  k.box(0, fv - 4.45, pw * 0.8, 0.06, B + DOOR_H + 0.95, B + DOOR_H + 2.25, sign, { detail: true, solid: false });
  k.box(0, fv - 0.33, hw, 0.04, top - 1.1, top - 0.8, sign, { detail: true, solid: false });
  const hu = HALL * (hw - T);
  // (Its kerb: the roof under the gable is open to the glass ceiling below.)
  for (const s of [-1, 1]) k.box(s * (hu + 0.3), vb, 0.3, hd - 1.5, top, top + 0.5, mat(METAL, [0.7, 0.72, 0.75]), { solid: false, map: 0 });
  // (The roof between the gable's ends and the outer walls is closed: the glass ceiling runs the whole length.)
  for (const s of [-1, 1]) k.box(0, vb + s * (hd - 1), hu, 1, top, top + 0.5, mat(METAL, [0.7, 0.72, 0.75]), { solid: false, map: 0 });
  k.gable(0, vb, hd - 2, hu, top + 0.5, top + 0.5 + hu * 0.3, mat(GLASS, [0.92, 0.97, 1], WIN | CURTAIN, 1.6, 1.6, 1.6), mat(GLASS, [0.92, 0.97, 1], WIN | CURTAIN, 1.6, 1.6, 1.6), { rot: Math.PI / 2 });
  // The podium under the portal, the steps down to the car park.
  k.box(0, fv - 2.3, pw + 0.8, 2.3, k.F, B, mat(GRANITE, [0.85, 0.85, 0.85]), { map: 2 });
  // (A threshold slab over the wall's footing in the doorway, whose top is roof gravel.)
  k.box(0, fv + T / 2, DOOR_W / 2, T / 2, B - 0.05, B + 0.015, mat(GRANITE, [0.85, 0.85, 0.85]), { map: 2 });
  const stepsFoot = entranceSteps(k, fv - 4.6, 4.2, B, mat(GRANITE, [0.85, 0.85, 0.85]));
  inside(k, lm, vb, hw, hd, top, fv - 4.6, stepsFoot);
}

function inside(k: Kit, lm: Landmark, vb: number, hw: number, hd: number, top: number, stepV: number, stepsFoot: number): void {
  const B = k.B, iu = hw - T, iv0 = vb - hd + T, iv1 = vb + hd - T, ivm = (iv0 + iv1) / 2, hv = (iv1 - iv0) / 2;
  const Th = mallTheme();
  const hu = HALL * iu;
  k.box(0, ivm, iu, hv, B - 0.3, B, Th.floor, { map: 0, foot: true });
  const ceil = mat(PLASTER, [1.02, 1, 0.97]), roof = mat(GRAVEL, WHITE, ROOF);
  // The roof: daylight panes over the concourse, plaster over the wings (solid above the shops).
  // The concourse's ceiling is glass: the sky shows through it and the gable (a hidden solid keeps the weather and fliers out).
  // (A little into the slabs either side: its edges level with their faces would flicker.)
  k.box(0, ivm, hu + 0.05, hv, top - 0.1, top - 0.02, Th.glass, { detail: true, clear: true, map: 0 });
  k.box(0, ivm, hu, hv, top - 0.6, top, mat(PLASTER), { map: 0 }).hidden = true;
  for (const s of [-1, 1]) {
    k.box(s * (hu + iu) / 2, ivm, (iu - hu) / 2, hv, top - 0.6, top, ceil, { top: roof, map: 0 });
    if (top - 0.6 > B + SHOP_H + 0.05) k.box(s * (hu + iu) / 2, ivm, (iu - hu) / 2, hv, B + SHOP_H, top - 0.6, ceil, { map: 0 });
  }
  k.room(-iu, iv0, iu, iv1, B - 0.5, top - 0.6);
  // Lining inside the outer walls: daylight behind the glass front, plaster elsewhere.
  const lin = 0.05, D: Opt = { detail: true };
  wallRun(k, 'u', iv0 + lin / 2, -iu, iu, B, top - 0.1, lin, mat(PANEL, [1, 1, 1], GLOW), [{ a: 0, w: DOOR_W, y0: B, y1: B + DOOR_H }], D);
  wallRun(k, 'u', iv1 - lin / 2, -iu, iu, B, top - 0.1, lin, Th.wall, [], D);
  for (const s of [-1, 1]) wallRun(k, 'v', s * (iu - lin / 2), iv0, iv1, B, top - 0.6, lin, Th.wall, [], D);
  const Ds = emptyDesign();
  fillStorey(Ds, {
    outline: [-iu, iv0, iu, iv0, iu, iv1, -iu, iv1], front: [0, 1], furnishFixed: true,
    // The concourse and the cross arcade through both wings: one open floor.
    fixed: [
      { type: 'lobby', poly: [-hu, iv0, hu, iv0, hu, iv1, -hu, iv1], open: true },
      { type: 'corridor', poly: [-iu, ivm - CROSS / 2, -hu, ivm - CROSS / 2, -hu, ivm + CROSS / 2, -iu, ivm + CROSS / 2], open: true },
      { type: 'corridor', poly: [hu, ivm - CROSS / 2, iu, ivm - CROSS / 2, iu, ivm + CROSS / 2, hu, ivm + CROSS / 2], open: true },
    ],
    program: mallProgram(), items: mallItems, y: B, top: B + SHOP_H,
    seed: deriveSeed(lm.seed, 'mall-rooms'), wallTh: 0.3,
    // (The way in stays clear: nothing stands on the axis behind the door.)
    keepOut: [[-2, iv0, 2, iv0, 2, iv0 + 14, -2, iv0 + 14]],
    entrances: [{ ax: -iu, az: iv0, bx: iu, bz: iv0, doors: [[0.5 - DOOR_W / 4 / iu, 0.5 + DOOR_W / 4 / iu]] }],
  });
  // The arcades open onto the concourse and the cross arcade: no wall between public floors.
  const pub = Ds.rooms.filter((r) => r.fn === 'lobby' || r.fn === 'corridor').map((r) => r.poly.flat());
  Ds.walls = Ds.walls.filter((w) => {
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), nu = (-(w.b[1] - w.a[1]) / L) * 0.5, nv = ((w.b[0] - w.a[0]) / L) * 0.5;
    const mu = (w.a[0] + w.b[0]) / 2, mv = (w.a[1] + w.b[1]) / 2;
    return !(pub.some((p) => pointInPoly(p, mu + nu, mv + nv)) && pub.some((p) => pointInPoly(p, mu - nu, mv - nv)));
  });
  // Lamps low enough to light the goods: a grid in every unit and arcade instead of one in the middle.
  Ds.lights.length = 0;
  for (const room of Ds.rooms) {
    if (room.fn === 'lobby') continue;
    const us = room.poly.map((q) => q[0]), vs = room.poly.map((q) => q[1]);
    const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
    const nu = Math.max(1, Math.round((u1 - u0) / 8)), nv = Math.max(1, Math.round((v1 - v0) / 8));
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) Ds.lights.push([u0 + ((i + 0.5) * (u1 - u0)) / nu, v0 + ((j + 0.5) * (v1 - v0)) / nv, B + 3.9]);
  }
  const fronts = shopFronts(Ds);
  k.inner(() => {
    emitDesign(k, Ds, Th);
    for (const f of fronts) k.box(f.u, f.v, f.hl, 0.05, B + 3.2, B + 3.95, mat(PANEL, f.color, LIT), { detail: true, map: 0, rot: f.rot });
  });
  setDesign(lm, Ds);
  // Beams under the glass roof, a lit cornice along the concourse over the shops.
  for (let v = iv0 + 3.5; v < iv1 - 2; v += 7) k.box(0, v, hu, 0.2, top - 1.1, top - 0.6, Th.trim, { detail: true, map: 0 });
  for (const s of [-1, 1]) k.box(s * (hu - 0.04), ivm, 0.04, hv - 0.4, B + SHOP_H + 0.1, B + SHOP_H + 0.35, Th.glow, { detail: true, map: 0 });
  for (let v = iv0 + 4; v < iv1 - 2; v += 7) for (const u of [-hu / 2, hu / 2]) k.light(u, v, B + 4.6);
  const door = k.node(0, iv0 + 1.4, B);
  k.exit(door, [[0, iv0 - 0.7, B], [0, stepV, B]], 0, stepsFoot);
}

/** Sign colours over the shop fronts. */
/** (Tints are stored in a byte each: nothing above 1.) */
const SIGNS: RGB[] = [[1, 0.16, 0.12], [0.12, 0.45, 1], [1, 0.72, 0.1], [0.15, 0.85, 0.3], [0.95, 0.2, 0.75], [1, 0.42, 0.08], [0.3, 0.3, 1], [0.1, 0.85, 0.8]];

/**
 * Shop fronts: wherever a shop's or café's wall borders the public floor it becomes a row of
 * windows between piers (the door's own stretch stays); returns the lit sign band over each front.
 */
function shopFronts(D: Design): { u: number; v: number; hl: number; rot: number; color: RGB }[] {
  const out: { u: number; v: number; hl: number; rot: number; color: RGB }[] = [];
  const open = D.rooms.filter((r) => r.fn === 'lobby' || r.fn === 'corridor').map((r) => r.poly.flat());
  const pub = (u: number, v: number) => open.some((p) => pointInPoly(p, u, v));
  for (const room of D.rooms) {
    if (room.fn !== 'shop' && room.fn !== 'cafe') continue;
    const poly = room.poly.flat();
    for (const w of D.walls) {
      if (w.kind !== 'wall') continue;
      const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      if (L < 3) continue;
      const du = (w.b[0] - w.a[0]) / L, dv = (w.b[1] - w.a[1]) / L;
      // The stretches with this shop on one side and public floor on the other (side: where the public is).
      const sideAt = (s: number) => {
        const u = w.a[0] + du * s, v = w.a[1] + dv * s;
        for (const g of [1, -1]) if (pointInPoly(poly, u + dv * 0.8 * g, v - du * 0.8 * g) && pub(u - dv * 0.8 * g, v + du * 0.8 * g)) return g;
        return 0;
      };
      let from = -1, side = 0;
      for (let s = 0.25; ; s += 0.5) {
        const sd = s < L ? sideAt(s) : 0;
        if (sd && from < 0) { from = s; side = sd; }
        if (!sd && from >= 0) {
          const a = from + 0.6, b = s - 0.5 - 0.6;
          if (b - a >= 1.6) {
            // Windows between the doors, in panes of at most 4.5 m with piers between.
            const cuts = w.doors.map(([t0, t1]) => [t0 * L - 0.6, t1 * L + 0.6]).filter(([c0, c1]) => c1 > a && c0 < b).sort((p, q) => p[0] - q[0]);
            let t = a;
            for (const [c0, c1] of [...cuts, [b, b]]) {
              const len = Math.min(c0, b) - t;
              if (len >= 1.2) {
                const n = Math.ceil(len / 4.5), pane = (len - (n - 1) * 0.4) / n;
                w.windows ??= [];
                for (let i = 0; i < n; i++) w.windows.push([(t + i * (pane + 0.4)) / L, (t + i * (pane + 0.4) + pane) / L, 0.5, 3.0]);
              }
              t = Math.max(t, c1);
            }
            const mid = (a + b) / 2, n = (w.th / 2 + 0.06) * side;
            out.push({ u: w.a[0] + du * mid - dv * n, v: w.a[1] + dv * mid + du * n, hl: (b - a) / 2, rot: Math.atan2(dv, du), color: SIGNS[(room.seed >>> 0) % SIGNS.length] });
          }
          from = -1;
        }
        if (s >= L) break;
      }
    }
  }
  return out;
}
