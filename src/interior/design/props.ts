/**
 * The prop catalogue the themes feed rooms from: each prop is a few landmark parts built at a
 * local point, its front facing the frame's +v after turning by `rot`. Small pieces are detail
 * only; anything one would bump into or stand on is solid.
 */
import { Kit, mat, GREEN_ROOF, PLASTER, GRANITE, GLASS, GRAVEL, CONC, GLOW, type Opt } from '../../plan/landmarkParts';
import type { Rng } from '../../core/rng';
import type { PropName, Theme } from './theme';

const D: Opt = { detail: true, map: 0 };
const DS: Opt = { detail: true, solid: true, map: 0 };
const leaves = () => mat(GREEN_ROOF, [0.55, 0.85, 0.5]);
const bark = () => mat(PLASTER, [0.45, 0.35, 0.25]);

/**
 * A feather palm H tall: a slim trunk bending a little as it rises, ringed, a tuft at its head and
 * nine to twelve fronds arching out and drooping, each a stem with narrow leaflets either side
 * (thin blades, swept forward, longest at the middle of the frond).
 */
function palm(k: Kit, y: number, H: number, r: Rng): void {
  const lean = r.range(0, Math.PI * 2), bend = r.range(0.15, 0.6), lu = Math.cos(lean), lv = Math.sin(lean);
  const at = (t: number): [number, number, number] => [lu * bend * t * t, lv * bend * t * t, y + H * t];
  const trunk = mat(PLASTER, [0.55, 0.45, 0.33]), ring = mat(PLASTER, [0.4, 0.31, 0.22]);
  const N = 6;
  for (let i = 0; i < N; i++) {
    const [u0, v0, y0] = at(i / N), [u1, v1, y1] = at((i + 1) / N);
    k.strut(u0, v0, y0, u1, v1, y1, 0.2 - (0.07 * i) / N, trunk, { ...D, solid: i < 2, seg: 8 });
  }
  // Rings of old leaf bases up the trunk.
  for (let t = 0.12; t < 0.95; t += 0.11) { const [u0, v0, y0] = at(t); k.cyl(u0, v0, 0.2 - 0.07 * t + 0.02, 0.2 - 0.07 * t + 0.02, y0, y0 + 0.05, ring, { ...D, seg: 8 }); }
  const [cu, cv, cy] = at(1);
  const green = r.pick<[number, number, number]>([[0.42, 0.72, 0.32], [0.38, 0.66, 0.3], [0.48, 0.76, 0.36]]);
  const leaf = mat(GREEN_ROOF, green), stem = mat(GREEN_ROOF, [green[0] * 0.8, green[1] * 0.75, green[2] * 0.6]);
  k.dome(cu, cv, 0.3, 0.3, cy - 0.35, cy + 0.2, stem, D);
  const n = r.int(9, 12), L = Math.min(3.0, H * 0.55), S = 13;
  for (let f = 0; f < n; f++) {
    const a = (f / n) * Math.PI * 2 + r.range(-0.15, 0.15), ca = Math.cos(a), sa = Math.sin(a);
    // (The young fronds stand up, the old ones hang.)
    const e0 = f % 3 === 0 ? r.range(0.8, 1.1) : r.range(0.25, 0.6), fl = L * r.range(0.85, 1.1);
    let x = 0, yy = cy, th = e0;
    for (let i = 1; i <= S; i++) {
      const t = i / S, step = fl / S, x1 = x + Math.cos(th) * step, y1 = yy + Math.sin(th) * step;
      k.strut(cu + ca * x, cv + sa * x, yy, cu + ca * x1, cv + sa * x1, y1, 0.03 * (1 - t * 0.6), stem, { ...D, seg: 4 });
      // Leaflets either side of this stretch.
      const ll = 0.18 + 0.75 * Math.sin(Math.PI * Math.min(0.97, t * 0.9 + 0.08)), drop = ll * 0.4;
      for (const sd of [-1, 1]) {
        const ya = a + sd * (Math.PI / 2 - 0.5);
        k.prism(cu + ca * x1, cv + sa * x1, [0, y1 - 0.03, ll * 0.5, y1 - drop * 0.45 - 0.03, ll, y1 - drop, ll * 0.5, y1 - drop * 0.45 + 0.01, 0, y1], 0.05, leaf, { ...D, rot: ya });
      }
      x = x1; yy = y1; th -= (e0 + 0.7) / S;
    }
  }
}

/**
 * `h`: the piece's height where it varies (plants). Glass stands half a centimetre above what it
 * rests on: a see-through bottom level with the top beneath fights it for every pixel (flicker).
 */
export function buildProp(k: Kit, name: PropName, u: number, v: number, y: number, rot: number, T: Theme, r: Rng, h = 0): void {
  k.sub(u, v, rot, () => {
    switch (name) {
      case 'pod': // A sleep capsule: a base, a glass hood, a light strip along its foot.
        k.box(0, 0, 0.55, 1.1, y, y + 0.55, T.furniture, DS);
        k.box(0, 0.05, 0.5, 1.0, y + 0.555, y + 1.15, T.glass, { ...D, clear: true });
        k.box(0, -1.08, 0.5, 0.03, y + 0.2, y + 0.3, T.glow, D);
        break;
      case 'locker':
        k.box(0, 0, 0.9, 0.3, y, y + 2.1, T.wall, DS);
        for (const s of [-0.45, 0.45]) k.box(s, 0.31, 0.02, 0.01, y + 0.9, y + 1.3, T.glow, D);
        break;
      case 'console': // A desk with a sloped, glowing screen.
        k.box(0, 0, 0.8, 0.35, y, y + 0.85, T.furniture, DS);
        k.box(0, -0.25, 0.75, 0.04, y + 0.95, y + 1.45, T.glow, D);
        k.box(0, 0.1, 0.7, 0.2, y + 0.85, y + 0.88, T.trim, D);
        break;
      case 'holo': // A round table projecting a glowing column.
        k.cyl(0, 0, 0.75, 0.6, y, y + 0.9, T.furniture, { ...DS, seg: 16 });
        k.cyl(0, 0, 0.6, 0.6, y + 0.9, y + 0.93, T.glow, { ...D, seg: 16 });
        k.cyl(0, 0, 0.45, 0.25, y + 0.935, y + 1.9, T.glass, { ...D, clear: true, seg: 12 });
        break;
      case 'table':
        k.box(0, 0, 0.12, 0.12, y, y + 0.72, T.trim, DS);
        k.box(0, 0, 0.75, 0.45, y + 0.72, y + 0.77, T.furniture, D);
        break;
      case 'stool':
        k.cyl(0, 0, 0.2, 0.22, y, y + 0.46, T.trim, { ...D, seg: 10 });
        break;
      case 'bench':
        k.box(0, 0, 0.95, 0.28, y, y + 0.45, T.furniture, DS);
        k.box(0, 0.25, 0.95, 0.04, y + 0.45, y + 0.85, T.furniture, D);
        k.box(0, -0.29, 0.9, 0.01, y + 0.05, y + 0.1, T.glow, D);
        break;
      case 'seat': // A backless gallery bench: a padded top on two legs.
        for (const s of [-0.75, 0.75]) k.box(s, 0, 0.06, 0.2, y, y + 0.38, T.trim, D);
        k.box(0, 0, 0.9, 0.25, y + 0.3, y + 0.46, T.furniture, DS);
        break;
      case 'case': // A display case: a plinth, a glass box, something in it.
        k.box(0, 0, 0.6, 0.4, y, y + 0.9, T.furniture, DS);
        k.box(0, 0, 0.58, 0.38, y + 0.905, y + 1.5, T.glass, { ...D, clear: true });
        k.box(r.range(-0.25, 0.25), 0, r.range(0.08, 0.2), r.range(0.08, 0.15), y + 0.9, y + 0.9 + r.range(0.15, 0.45), T.trim, D);
        break;
      case 'statue': { // A figure on a plinth.
        k.box(0, 0, 0.5, 0.5, y, y + 1.0, T.wall, DS);
        const h = r.range(1.2, 1.7);
        k.cyl(0, 0, 0.26, 0.2, y + 1.0, y + 1.0 + h * 0.8, T.trim, { ...D, seg: 10 });
        k.cyl(0, 0, 0.13, 0.12, y + 1.0 + h * 0.8, y + 1.0 + h, T.trim, { ...D, seg: 8 });
        break;
      }
      case 'bigStatue': { // The great hall's centrepiece: a tall figure on a stepped pedestal.
        k.box(0, 0, 1.6, 1.6, y, y + 0.5, T.wall, DS);
        k.box(0, 0, 1.2, 1.2, y + 0.5, y + 1.6, T.wall, DS);
        k.cyl(0, 0, 0.75, 0.55, y + 1.6, y + 4.2, T.trim, { ...D, seg: 14 });
        k.cyl(0, 0, 0.35, 0.3, y + 4.2, y + 4.9, T.trim, { ...D, seg: 10 });
        for (const s of [-1, 1]) k.box(s * 0.75, 0.1, 0.12, 0.12, y + 3.0, y + 4.1, T.trim, { ...D, rot: s * 0.4 });
        break;
      }
      case 'painting': { // A framed canvas on the wall behind (at eye height).
        const w = r.range(0.45, 0.75), h = r.range(0.4, 0.7), c = r.pick<[number, number, number]>([[0.55, 0.3, 0.2], [0.25, 0.35, 0.55], [0.6, 0.55, 0.3], [0.3, 0.45, 0.3], [0.7, 0.6, 0.5]]);
        k.box(0, 0.02, w + 0.06, 0.03, y + 1.6 - h - 0.06, y + 1.6 + h + 0.06, T.trim, D);
        k.box(0, 0.05, w, 0.01, y + 1.6 - h, y + 1.6 + h, mat(PLASTER, c), D);
        break;
      }
      case 'reception':
        k.box(0, 0, 1.5, 0.45, y, y + 1.1, T.furniture, DS);
        k.box(0, -0.05, 1.55, 0.5, y + 1.1, y + 1.15, T.trim, D);
        break;
      case 'planter':
        k.box(0, 0, 0.45, 0.45, y, y + 0.6, T.trim, DS);
        k.box(0, 0, 0.38, 0.38, y + 0.6, y + 0.6 + r.range(0.35, 0.8), leaves(), D);
        break;
      case 'screen': // A glowing panel on the wall behind.
        k.box(0, 0.05, 0.9, 0.02, y + 1.2, y + 2.0, T.glow, D);
        break;
      case 'crate': {
        const s = r.range(0.35, 0.55);
        k.box(0, 0, s, s, y, y + s * 2, T.trim, DS);
        break;
      }
      case 'counter':
        k.box(0, 0, 1.4, 0.35, y, y + 1.0, T.furniture, DS);
        k.box(0, -0.36, 1.35, 0.01, y + 0.1, y + 0.16, T.glow, D);
        break;
      case 'rack':
        k.box(0, 0, 0.6, 0.25, y, y + 1.9, T.trim, DS);
        for (const t of [0.5, 1.0, 1.5]) k.box(0, -0.26, 0.55, 0.01, y + t, y + t + 0.04, T.glow, D);
        break;
      case 'palm': palm(k, y, h || 5, r); break;
      case 'tree': { // A broadleaf: a trunk and a round crown.
        const H = h || 4, cr = Math.min(1.4, H * 0.3);
        k.cyl(0, 0, 0.16, 0.12, y, y + H - cr, bark(), { ...DS, seg: 8 });
        k.dome(0, 0, cr, cr, y + H - cr * 1.6, y + H, leaves(), D);
        k.dome(0, 0, cr, cr, y + H - cr * 1.6, y + H - cr * 2.4, leaves(), D);
        break;
      }
      case 'fern':
        k.dome(0, 0, 0.6, 0.6, y, y + 0.9, mat(GREEN_ROOF, [0.4, 0.75, 0.38]), D);
        break;
      case 'flowerBed': { // A low stone border, soil, shrubs and flowers.
        const w = 1.0, dd = 0.55;
        k.box(0, 0, w + 0.1, dd + 0.05, y, y + 0.35, T.wall, DS);
        k.box(0, 0, w, dd - 0.03, y + 0.35, y + 0.37, mat(GRAVEL, [0.35, 0.25, 0.18]), D);
        for (let i = 0; i < 5; i++) {
          const fu = r.range(-w + 0.25, w - 0.25), fv = r.range(-dd + 0.2, dd - 0.2), s = r.range(0.2, 0.35);
          const c = r.pick<[number, number, number]>([[0.4, 0.75, 0.38], [1.2, 0.35, 0.4], [1.2, 1.0, 0.3], [0.9, 0.5, 1.1], [1.25, 1.2, 1.2]]);
          k.dome(fu, fv, s, s, y + 0.37, y + 0.37 + s * 1.6, mat(GREEN_ROOF, c), D);
        }
        break;
      }
      case 'cactus': { // A column with an arm or two, in a ring of gravel.
        const H = h || 2, cm = mat(GREEN_ROOF, [0.45, 0.7, 0.45]);
        k.cyl(0, 0, 0.5, 0.5, y, y + 0.03, mat(GRAVEL, [1.0, 0.9, 0.7]), { ...D, seg: 10 });
        k.cyl(0, 0, 0.2, 0.18, y, y + H, cm, { ...DS, seg: 10 });
        k.dome(0, 0, 0.18, 0.18, y + H, y + H + 0.15, cm, D);
        for (const s of r.chance(0.5) ? [-1, 1] : [1]) {
          const ay = y + H * r.range(0.4, 0.6);
          k.box(s * 0.3, 0, 0.14, 0.1, ay, ay + 0.18, cm, D);
          k.cyl(s * 0.42, 0, 0.11, 0.1, ay, ay + H * 0.35, cm, { ...D, seg: 8 });
        }
        break;
      }
      case 'rock':
        k.dome(0, 0, 0.7, 0.55, y - 0.1, y + 0.8, mat(GRANITE, [0.75, 0.68, 0.6]), { ...DS, seg: 8 });
        break;
      case 'fountain': { // A round basin, a column with a bowl, water.
        k.cyl(0, 0, 1.8, 1.8, y, y + 0.45, mat(GRANITE, [0.9, 0.88, 0.84]), { ...DS, seg: 24 });
        k.cyl(0, 0, 1.6, 1.6, y + 0.45, y + 0.47, mat(GLASS, [0.25, 0.45, 0.55]), { ...D, seg: 24 });
        k.cyl(0, 0, 0.25, 0.2, y + 0.45, y + 1.2, mat(GRANITE, [0.9, 0.88, 0.84]), { ...D, seg: 10 });
        k.dome(0, 0, 0.7, 0.7, y + 1.4, y + 1.1, mat(GRANITE, [0.9, 0.88, 0.84]), { ...D, seg: 14 });
        k.cyl(0, 0, 0.06, 0.03, y + 1.4, y + 2.3, mat(GLASS, [0.8, 0.9, 1.0]), { ...D, clear: true, seg: 6 });
        break;
      }
      case 'checkDesk': // A check-in desk: a counter with the bag belt beside it, a sign above.
        k.box(-0.45, 0, 0.75, 0.35, y, y + 1.05, T.furniture, DS);
        k.box(0.8, 0.05, 0.4, 0.3, y, y + 0.45, T.trim, DS);
        k.box(-0.45, 0.3, 0.5, 0.03, y + 1.9, y + 2.3, T.glow, D);
        k.box(-0.45, 0.3, 0.04, 0.02, y + 1.05, y + 1.9, T.trim, D);
        break;
      case 'scanner': // A walk-through scanner arch.
        for (const s of [-0.5, 0.5]) k.box(s, 0, 0.08, 0.3, y, y + 2.2, T.wall, DS);
        k.box(0, 0, 0.58, 0.3, y + 2.2, y + 2.4, T.wall, D);
        k.box(0, -0.31, 0.3, 0.01, y + 2.25, y + 2.35, T.glow, D);
        break;
      case 'belt': // A bag scanner on its belt.
        k.box(0, 0, 1.4, 0.4, y, y + 0.8, T.trim, DS);
        k.box(0, 0, 0.5, 0.45, y + 0.8, y + 1.5, T.wall, DS);
        break;
      case 'gateDesk': // The gate's desk and its sign.
        k.box(0, 0, 0.9, 0.35, y, y + 1.05, T.furniture, DS);
        k.box(0, 0.25, 0.04, 0.04, y, y + 2.6, T.trim, D);
        k.box(0, 0.25, 0.6, 0.04, y + 2.6, y + 3.1, T.glow, D);
        break;
      case 'seatRow': { // A row of linked seats.
        k.box(0, 0, 1.45, 0.25, y + 0.3, y + 0.46, T.furniture, DS);
        k.box(0, 0.24, 1.45, 0.04, y + 0.46, y + 0.9, T.furniture, D);
        for (const s of [-1.3, 0, 1.3]) k.box(s, 0, 0.04, 0.2, y, y + 0.3, T.trim, D);
        break;
      }
      case 'telescope': { // A coin telescope on its post, looking out over the glass (-v).
        k.cyl(0, 0, 0.09, 0.09, y, y + 1.15, T.trim, { ...DS, seg: 8 });
        k.cyl(0, 0, 0.22, 0.25, y, y + 0.06, T.trim, { ...D, seg: 10 });
        k.box(0, 0, 0.16, 0.12, y + 1.15, y + 1.32, T.furniture, D);
        for (const s of [-0.08, 0.08]) k.box(s, -0.1, 0.06, 0.2, y + 1.2, y + 1.36, T.furniture, { ...D, rot: 0 });
        break;
      }
      case 'liftDoor': // Lift doors on the core: a steel frame, two leaves, the call button.
        k.box(0, 0, 0.8, 0.08, y, y + 2.6, T.trim, D);
        for (const s of [-0.36, 0.36]) k.box(s, 0.05, 0.35, 0.04, y + 0.02, y + 2.35, mat(PLASTER, [0.72, 0.74, 0.77]), D);
        k.box(0.95, 0.05, 0.06, 0.03, y + 1.1, y + 1.3, T.glow, D);
        break;
      case 'spiralStair': { // A spiral stair round its newel, up through the ceiling.
        const n = 16, top = h || 3.4;
        k.cyl(0, 0, 0.16, 0.16, y, y + top, T.trim, { ...DS, seg: 8 });
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 * 1.1, yy = y + ((i + 1) * top) / (n + 1);
          k.sub(0, 0, a, () => k.box(0.7, 0, 0.55, 0.2, yy - 0.06, yy, T.furniture, D));
        }
        k.cyl(0, 0, 1.3, 1.3, y, y + 0.02, T.trim, { ...D, seg: 16 });
        break;
      }
      case 'lens': // The great lens on its pedestal, ringed in brass.
        k.cyl(0, 0, 0.7, 0.55, y, y + 1.0, T.furniture, { ...DS, seg: 12 });
        k.cyl(0, 0, 0.75, 0.75, y + 1.005, y + 2.1, mat(GLASS, [1.4, 1.3, 1.0]), { ...D, clear: true, seg: 12 });
        for (const yy of [1.0, 1.35, 1.7, 2.05]) k.cyl(0, 0, 0.78, 0.78, y + yy, y + yy + 0.05, T.trim, { ...D, seg: 12 });
        k.cyl(0, 0, 0.22, 0.22, y + 1.4, y + 1.7, T.glow, { ...D, seg: 8 });
        k.dome(0, 0, 0.6, 0.6, y + 2.1, y + 2.4, T.trim, { ...D, seg: 10 });
        break;
      case 'throne': // The throne on its dais, a tall carved back against the wall.
        k.box(0, 0.1, 1.2, 0.8, y, y + 0.25, T.wall, DS);
        k.box(0, -0.1, 0.45, 0.4, y + 0.25, y + 0.75, T.furniture, DS);
        k.box(0, -0.45, 0.5, 0.1, y + 0.25, y + 2.6, T.furniture, D);
        k.pyramid(0, -0.45, 0.5, 0.1, y + 2.6, y + 3.1, 0, T.trim, D);
        for (const s of [-0.45, 0.45]) k.box(s, -0.1, 0.06, 0.35, y + 0.75, y + 1.05, T.trim, D);
        k.box(0, 0.05, 0.35, 0.3, y + 0.75, y + 0.8, mat(PLASTER, [0.55, 0.08, 0.1]), D);
        break;
      case 'longTable': // A long trestle table.
        k.box(0, 0, 0.7, 3.0, y + 0.72, y + 0.8, T.furniture, DS);
        for (const s of [-2.4, 0, 2.4]) k.box(0, s, 0.55, 0.08, y, y + 0.72, T.furniture, DS);
        for (const s of [-1.5, 1.5]) k.cyl(0.2, s, 0.08, 0.06, y + 0.8, y + 1.1, T.trim, { ...D, seg: 6 });
        break;
      case 'banner': // A hanging banner on its pole.
        k.box(0, 0, 0.62, 0.025, y + 4.1, y + 4.18, T.trim, D);
        k.box(0, 0, 0.55, 0.012, y + 1.6, y + 4.1, mat(PLASTER, r.pick<[number, number, number]>([[0.6, 0.08, 0.1], [0.12, 0.2, 0.55], [0.15, 0.4, 0.2]])), D);
        k.box(0, 0.015, 0.18, 0.005, y + 3.0, y + 3.5, mat(PLASTER, [1.2, 1.0, 0.45]), D);
        break;
      case 'armour': // A suit of armour on its stand.
        k.box(0, 0, 0.3, 0.25, y, y + 0.1, T.furniture, DS);
        k.cyl(0, 0, 0.22, 0.2, y + 0.1, y + 1.05, mat(CONC, [0.75, 0.77, 0.8]), { ...DS, seg: 8 });
        k.cyl(0, 0, 0.28, 0.22, y + 1.05, y + 1.6, mat(CONC, [0.75, 0.77, 0.8]), { ...D, seg: 8 });
        k.dome(0, 0, 0.14, 0.14, y + 1.62, y + 1.95, mat(CONC, [0.75, 0.77, 0.8]), { ...D, seg: 8 });
        k.box(0.35, 0.1, 0.02, 0.02, y + 0.1, y + 2.0, T.trim, D);
        break;
      case 'fireplace': // A stone fireplace with a fire in it, its chimney breast up the wall.
        k.box(0, 0, 1.3, 0.45, y, y + 0.15, T.wall, DS);
        for (const s of [-1.05, 1.05]) k.box(s, 0, 0.25, 0.45, y, y + 1.5, T.wall, DS);
        k.box(0, 0, 1.3, 0.45, y + 1.5, y + 1.8, T.wall, D);
        k.box(0, -0.2, 0.9, 0.25, y + 1.8, y + 3.0, T.wall, D);
        k.box(0, -0.35, 0.8, 0.05, y + 0.15, y + 1.5, mat(CONC, [0.12, 0.1, 0.1]), D);
        k.box(0, 0, 0.5, 0.2, y + 0.15, y + 0.5, mat(PLASTER, [1.6, 0.7, 0.2], GLOW), D);
        break;
      case 'tellers': // A bank's teller counter: the desk, a glass screen along it, a lit strip on the customers' side.
        k.box(0, 0, 1.6, 0.4, y, y + 1.05, T.furniture, DS);
        k.box(0, 0, 1.65, 0.45, y + 1.05, y + 1.1, T.trim, D);
        k.box(0, -0.05, 1.6, 0.015, y + 1.105, y + 1.85, T.glass, { ...D, clear: true });
        for (const s of [-1.6, -0.55, 0.55, 1.6]) k.box(s, -0.05, 0.03, 0.03, y + 1.1, y + 1.85, T.trim, D);
        k.box(0, 0.41, 1.5, 0.01, y + 0.85, y + 0.92, T.glow, D);
        break;
      case 'vaultDoor': { // The vault's round steel door in its frame, the wheel, the bolts.
        const steel = mat(CONC, [0.62, 0.64, 0.68]), dark = mat(CONC, [0.3, 0.31, 0.34]);
        k.box(0, -0.05, 1.15, 0.1, y, y + 2.4, dark, DS);
        // (Round: thin horizontal slices.)
        for (let i = 0; i < 12; i++) { const t0 = -0.95 + (i * 1.9) / 12, t1 = t0 + 1.9 / 12, m = Math.max(Math.abs(t0), Math.abs(t1)) === Math.abs(t0) ? Math.abs(t1) : Math.abs(t0); k.box(0, 0.08, Math.sqrt(Math.max(0, 0.95 * 0.95 - m * m)), 0.05, y + 1.2 + t0, y + 1.2 + t1, steel, D); }
        k.box(0, 0.15, 0.4, 0.03, y + 1.17, y + 1.23, T.trim, D);
        k.box(0, 0.15, 0.03, 0.4, y + 0.8, y + 1.6, T.trim, D);
        for (const s of [-0.75, 0.75]) k.box(s, 0.14, 0.06, 0.02, y + 0.6, y + 1.8, dark, D);
        break;
      }
      case 'cashMachine': // A cash machine: the cabinet, its screen and keys.
        k.box(0, 0, 0.4, 0.25, y, y + 1.75, mat(CONC, [0.35, 0.37, 0.4]), DS);
        k.box(0, 0.255, 0.26, 0.01, y + 1.15, y + 1.45, T.glow, D);
        k.box(0, 0.26, 0.2, 0.06, y + 0.95, y + 1.05, T.trim, D);
        break;
      case 'board': // A departures board on a post.
        k.box(0, 0, 0.06, 0.06, y, y + 2.2, T.trim, DS);
        k.box(0, 0, 0.9, 0.05, y + 2.2, y + 2.9, mat(CONC, [0.15, 0.16, 0.2]), D);
        k.box(0, -0.06, 0.8, 0.01, y + 2.3, y + 2.8, T.glow, D);
        break;
    }
  });
}
