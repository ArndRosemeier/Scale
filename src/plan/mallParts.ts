/**
 * The shopping mall (docs/CITY_PLAN.md arc B): a long glazed block behind its car park. Through
 * the middle of the front a concourse runs to the back under a glass roof, the full height of the
 * block; either side of it a shopping arcade with shop units both sides, cafés and a store room,
 * all divided and furnished by the interior core (interior/design/storey with the mall theme,
 * fill/mall). Upstairs a second floor of shops round the open well over the concourse: galleries
 * along it with glass rails, a bridge across its middle (over the cross arcade), and a pair of
 * escalators from the concourse up onto the bridge.
 */
import { Rng, deriveSeed } from '../core/rng';
import type { Landmark } from './landmarks';
import {
  Kit, mat, wallRun, entranceSteps, type Opt, type PartMat, type RGB,
  WIN, CURTAIN, ROOF, GLOW, LIT, PLASTER, PANEL, METAL, GLASS, GRANITE, GRAVEL, WHITE, LIME,
} from './landmarkParts';
import { emptyDesign, type Design, type P2 } from '../interior/design/types';
import { pointInPoly } from '../core/geom2';
import { setDesign } from './designs';
import { emitDesign } from '../interior/design/emit';
import { mallTheme, type Theme } from '../interior/design/theme';
import { fillStorey } from '../interior/design/storey';
import { mallProgram, mallItems } from '../interior/fill/mall';
import type { Furn } from '../interior/InteriorGen';
import { mallWays } from './mallWays';

/** Outer wall thickness, the doorway, the concourse's share of the width, the shops' storey height, the cross arcade's width. */
const T = 0.6, DOOR_W = 7, DOOR_H = 4.6, HALL = 0.26, SHOP_H = 5.6, CROSS = 8;
/** The upper floor's slab, the galleries' width (over the concourse's sides), the escalators' steps (count, tread). */
const SLAB = 0.3, GAL = 3.5, ESC_N = 30, ESC_TREAD = 0.34;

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
  for (const s of [-1, 1]) k.box(s * (hu + iu) / 2, ivm, (iu - hu) / 2, hv, top - 0.6, top, ceil, { top: roof, map: 0 });
  // The upper floor: over the wings and the galleries, round two wells either side of the bridge.
  const yU = B + SHOP_H + SLAB, ou = hu - GAL, bv0 = ivm - CROSS / 2, bv1 = ivm + CROSS / 2;
  // The escalators: from the front half up onto the bridge when the front has room (the way in
  // stays clear), else from the back half.
  const escL = ESC_N * ESC_TREAD, dir = bv0 - escL - 3 - iv0 >= 16 ? 1 : -1;
  const vT = dir > 0 ? bv0 : bv1, vF = vT - dir * escL;
  const wells: [number, number, number, number][] = [[-ou, iv0 + GAL, ou, bv0], [-ou, bv1, ou, iv1 - GAL]];
  for (const s of [-1, 1]) k.box(s * (ou + iu) / 2, ivm, (iu - ou) / 2, hv, B + SHOP_H, yU, ceil, { top: Th.floor, map: 0, deck: true });
  for (const [v0, v1] of [[iv0, iv0 + GAL], [bv0, bv1], [iv1 - GAL, iv1]]) k.box(0, (v0 + v1) / 2, ou, (v1 - v0) / 2, B + SHOP_H, yU, ceil, { top: Th.floor, map: 0, deck: true });
  // (A lit fascia round each well, just proud of the slab's edge.)
  for (const [u0, v0, u1, v1] of wells) {
    for (const v of [v0, v1]) k.box(0, v + (v === v0 ? 0.02 : -0.02), ou, 0.02, B + SHOP_H + 0.04, yU - 0.04, Th.glow, { detail: true, map: 0 });
    for (const u of [u0, u1]) k.box(u + (u === u0 ? 0.02 : -0.02), (v0 + v1) / 2, 0.02, (v1 - v0) / 2 - 0.04, B + SHOP_H + 0.04, yU - 0.04, Th.glow, { detail: true, map: 0 });
  }
  const esc = [-0.6, 0.6].map((u) => escalator(k, u, vF, dir, B, yU, Th));
  // The middle panel the two share.
  escPanel(k, 0, vF, dir, B, yU, Th);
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
    program: mallProgram(), y: B, top: B + SHOP_H, seed: deriveSeed(lm.seed, 'mall-rooms'), wallTh: 0.3,
    // (The fountain in the well the escalators leave free, the palms clear of the galleries.)
    items: mallItems({ wells, fountain: [0, dir > 0 ? (bv1 + iv1 - GAL) / 2 : (iv0 + GAL + bv0) / 2] }),
    // (The way in stays clear: nothing stands on the axis behind the door, nor round the escalators.)
    keepOut: [[-2, iv0, 2, iv0, 2, iv0 + 14, -2, iv0 + 14], rect(-1.6, Math.min(vF - dir * 3.5, vT), 1.6, Math.max(vF - dir * 3.5, vT))],
    entrances: [{ ax: -iu, az: iv0, bx: iu, bz: iv0, doors: [[0.5 - DOOR_W / 4 / iu, 0.5 + DOOR_W / 4 / iu]] }],
  });
  openPublic(Ds);
  lamps(Ds, B);
  const fronts = shopFronts(Ds);

  // Upstairs: shops in the wings again, the galleries and the bridge public floor round the wells.
  const Du = emptyDesign(), yTop = top - 0.6;
  fillStorey(Du, {
    outline: [-iu, iv0, iu, iv0, iu, iv1, -iu, iv1], front: null, furnishFixed: true,
    holes: wells.map(([u0, v0, u1, v1]) => rect(u0, v0, u1, v1)),
    fixed: [
      { type: 'corridor', poly: rect(-hu, iv0, -ou, iv1), open: true },
      { type: 'corridor', poly: rect(ou, iv0, hu, iv1), open: true },
      { type: 'corridor', poly: rect(-ou, iv0, ou, iv0 + GAL), open: true },
      { type: 'corridor', poly: rect(-ou, iv1 - GAL, ou, iv1), open: true },
      { type: 'corridor', poly: rect(-ou, bv0, ou, bv1), open: true },
      { type: 'corridor', poly: rect(-iu, bv0, -hu, bv1), open: true },
      { type: 'corridor', poly: rect(hu, bv0, iu, bv1), open: true },
    ],
    program: mallProgram(), items: mallItems({ bank: false }), y: yU, top: yTop,
    seed: deriveSeed(lm.seed, 'mall-upstairs'), wallTh: 0.3,
    // (The escalators' landings stay clear.)
    keepOut: [rect(-1.6, Math.min(vT, vT + dir * 3.5), 1.6, Math.max(vT, vT + dir * 3.5))],
  });
  openPublic(Du);
  // Glass rails round the wells, open where the escalators come up.
  for (const [u0, v0, u1, v1] of wells) {
    const edges: [P2, P2][] = [[[u0, v0], [u1, v0]], [[u1, v0], [u1, v1]], [[u1, v1], [u0, v1]], [[u0, v1], [u0, v0]]];
    for (const [a, b] of edges) {
      if (Math.abs(a[1] - vT) < 0.01 && Math.abs(b[1] - vT) < 0.01) {
        const lo = Math.min(a[0], b[0]), hi = Math.max(a[0], b[0]);
        for (const [x0, x1] of [[lo, -1.2], [1.2, hi]]) if (x1 - x0 > 0.1) Du.walls.push({ a: [x0, vT], b: [x1, vT], y0: yU, y1: yU + 1.1, th: 0.1, kind: 'rail', doors: [] });
      } else Du.walls.push({ a, b, y0: yU, y1: yU + 1.1, th: 0.1, kind: 'rail', doors: [] });
    }
  }
  lamps(Du, yU);
  const frontsU = shopFronts(Du);
  k.inner(() => {
    emitDesign(k, Ds, Th);
    emitDesign(k, Du, Th);
    for (const [f, y] of [...fronts.map((f) => [f, B] as const), ...frontsU.map((f) => [f, yU] as const)]) k.box(f.u, f.v, f.hl, 0.05, y + 3.2, y + 3.95, mat(PANEL, f.color, LIT), { detail: true, map: 0, rot: f.rot });
  });
  // Beams under the glass roof, lamps over the concourse.
  for (let v = iv0 + 3.5; v < iv1 - 2; v += 7) k.box(0, v, hu - 0.16, 0.2, top - 1.1, top - 0.6, Th.trim, { detail: true, map: 0 });
  for (let v = iv0 + 4; v < iv1 - 2; v += 7) for (const u of [-hu / 2, hu / 2]) k.light(u, v, B + 4.6);
  // The ways: downstairs from the door and the escalators' feet, upstairs from their tops.
  const door = k.node(0, iv0 + 1.4, B);
  const blocks = [-0.6, 0.6].map((u): Furn => ({ kind: 'escalator', x: u, z: vF + dir * escL / 2, yaw: 0, w: 1.2, d: escL + 0.4, h: 1 } as unknown as Furn));
  mallWays(k, Ds, [{ node: door, at: [0, iv0 + 1.4] }, ...esc.map((e) => ({ node: e.foot, at: e.footAt }))], B, [-iu, iv0, iu, iv0, iu, iv1, -iu, iv1], blocks);
  mallWays(k, Du, esc.map((e) => ({ node: e.top, at: e.topAt })), yU, [-iu, iv0, iu, iv0, iu, iv1, -iu, iv1]);
  Ds.rooms.push(...Du.rooms); Ds.walls.push(...Du.walls); Ds.lights.push(...Du.lights);
  setDesign(lm, Ds);
  k.exit(door, [[0, iv0 - 0.7, B], [0, stepV, B]], 0, stepsFoot);
}

const rect = (u0: number, v0: number, u1: number, v1: number): number[] => [u0, v0, u1, v0, u1, v1, u0, v1];

/**
 * An escalator of the pair (centre u, its foot at vF on the floor y0, climbing along dir (±1 in v)
 * up to y1): steps, a side panel on its outer side with the handrail, the comb plates, a panel
 * closing its underside at the top; returns its nav points (beyond the foot, on the landing).
 */
function escalator(k: Kit, u: number, vF: number, dir: number, y0: number, y1: number, T: Theme): { foot: number; footAt: P2; top: number; topAt: P2 } {
  const rise = (y1 - y0) / ESC_N, vT = vF + dir * ESC_N * ESC_TREAD, metal = mat(METAL, [0.62, 0.64, 0.68]);
  for (let i = 0; i < ESC_N; i++) {
    const t = y0 + (i + 1) * rise;
    k.box(u, vF + dir * (i + 0.5) * ESC_TREAD, 0.5, ESC_TREAD / 2, Math.max(y0, t - 0.3), t, metal, { solid: true, deck: true, detail: true, map: 0, top: T.walk });
  }
  escPanel(k, u + Math.sign(u) * 0.6, vF, dir, y0, y1, T);
  // Comb plates at either end, the panel under the top end (nothing gets in under the steps).
  k.box(u, vF - dir * 0.6, 0.55, 0.6, y0, y0 + 0.02, metal, { detail: true, solid: false, map: 0 });
  k.box(u, vT + dir * 0.6, 0.55, 0.6, y1, y1 + 0.02, metal, { detail: true, solid: false, map: 0 });
  k.box(u, vT - dir * 0.03, 0.56, 0.03, y0, y1 - SLAB - 0.01, metal, { detail: true, map: 0 });
  // Its nav: from beyond the foot onto the first step, up the flight, off onto the landing.
  const footAt: P2 = [u, vF - dir * 1.0], topAt: P2 = [u, vT + dir * 1.0];
  const foot = k.node(footAt[0], footAt[1], y0), a = k.node(u, vF - dir * 0.1, y0), b = k.node(u, vT, y1), top = k.node(topAt[0], topAt[1], y1);
  k.path(foot, a); k.path(a, b); k.path(b, top);
  return { foot, footAt, top, topAt };
}

/** An escalator's side panel at u: from the floor to a metre over the steps, its black handrail, short newels on the landings. */
function escPanel(k: Kit, u: number, vF: number, dir: number, y0: number, y1: number, T: Theme): void {
  const L = ESC_N * ESC_TREAD, vT = vF + dir * L, side = mat(PANEL, [0.9, 0.92, 0.94]), rail = mat(METAL, [0.08, 0.08, 0.09]);
  k.ramp(u, (vF + vT) / 2, 0.04, 0.04, L / 2, y0, y0 + 1.0, y1 + 1.0, 0, side, { detail: true, map: 0, rot: dir > 0 ? 0 : Math.PI });
  k.box(u, vF - dir * 0.4, 0.04, 0.4, y0, y0 + 1.0, side, { detail: true, map: 0 });
  k.box(u, vT + dir * 0.4, 0.04, 0.4, y1, y1 + 1.0, side, { detail: true, map: 0 });
  k.strut(u, vF - dir * 0.8, y0 + 1.03, u, vF, y0 + 1.03, 0.045, rail, { detail: true, map: 0 });
  k.strut(u, vF, y0 + 1.03, u, vT, y1 + 1.03, 0.045, rail, { detail: true, map: 0 });
  k.strut(u, vT, y1 + 1.03, u, vT + dir * 0.8, y1 + 1.03, 0.045, rail, { detail: true, map: 0 });
  void T;
}

/** The arcades open onto the concourse, the galleries and the cross arcade: no wall between public floors. */
function openPublic(D: Design): void {
  const pub = D.rooms.filter((r) => r.fn === 'lobby' || r.fn === 'corridor').map((r) => r.poly.flat());
  // (A wall can run past both: only the stretches with public floor either side go.)
  D.walls = D.walls.flatMap((w) => {
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), nu = (-(w.b[1] - w.a[1]) / L) * 0.5, nv = ((w.b[0] - w.a[0]) / L) * 0.5;
    const open = (t: number) => {
      const u = w.a[0] + (w.b[0] - w.a[0]) * t, v = w.a[1] + (w.b[1] - w.a[1]) * t;
      return pub.some((p) => pointInPoly(p, u + nu, v + nv)) && pub.some((p) => pointInPoly(p, u - nu, v - nv));
    };
    // Spans [t0, t1] that stay wall.
    const keep: [number, number][] = [];
    const n = Math.max(2, Math.ceil(L / 0.25));
    let from = -1;
    for (let i = 0; i <= n; i++) {
      const t = (i + 0.5) / (n + 1), o = i < n ? open(t) : true;
      if (!o && from < 0) from = i === 0 ? 0 : i / (n + 1);
      if (o && from >= 0) { keep.push([from, i === n ? 1 : i / (n + 1)]); from = -1; }
    }
    if (keep.length === 1 && keep[0][0] === 0 && keep[0][1] === 1) return [w];
    return keep.filter(([t0, t1]) => (t1 - t0) * L > 0.1).map(([t0, t1]) => {
      const a: P2 = [w.a[0] + (w.b[0] - w.a[0]) * t0, w.a[1] + (w.b[1] - w.a[1]) * t0], b: P2 = [w.a[0] + (w.b[0] - w.a[0]) * t1, w.a[1] + (w.b[1] - w.a[1]) * t1];
      const doors = w.doors.filter(([d0, d1]) => d0 >= t0 - 1e-6 && d1 <= t1 + 1e-6).map(([d0, d1]): [number, number] => [(d0 - t0) / (t1 - t0), (d1 - t0) / (t1 - t0)]);
      return { ...w, a, b, doors };
    });
  });
}

/** Lamps low enough to light the goods: a grid in every unit, arcade and gallery instead of one in the middle. */
function lamps(D: Design, y: number): void {
  D.lights.length = 0;
  for (const room of D.rooms) {
    if (room.fn === 'lobby') continue;
    const us = room.poly.map((q) => q[0]), vs = room.poly.map((q) => q[1]);
    const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
    const nu = Math.max(1, Math.round((u1 - u0) / 8)), nv = Math.max(1, Math.round((v1 - v0) / 8));
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) D.lights.push([u0 + ((i + 0.5) * (u1 - u0)) / nu, v0 + ((j + 0.5) * (v1 - v0)) / nv, y + 3.9]);
  }
}

/** Sign colours over the shop fronts. */
/** A bank's sign: gold. */
const BANK_SIGN: RGB = [1, 0.75, 0.15];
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
            out.push({ u: w.a[0] + du * mid - dv * n, v: w.a[1] + dv * mid + du * n, hl: (b - a) / 2, rot: Math.atan2(dv, du), color: room.furniture.some((f) => f.kind === 'tellers') ? BANK_SIGN : SIGNS[(room.seed >>> 0) % SIGNS.length] });
          }
          from = -1;
        }
        if (s >= L) break;
      }
    }
  }
  return out;
}
