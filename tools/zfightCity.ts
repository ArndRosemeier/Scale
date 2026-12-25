/**
 * Z-fighting hunt for the city cells (buildings, ground, streets), on the real triangles the
 * worker builds: lists pairs of triangles that lie in the same plane, face the same way and
 * overlap (two surfaces fighting over the same pixels). Landmarks have their own, finer tool
 * (tools/zfight.ts).
 *
 * `npx tsx tools/zfightCity.ts [seeds, e.g. 1,2,42] [size] [cells per seed]`
 * A pair is `same look` when both triangles carry the same attributes (layer, tint, facade
 * params, seed; uv is left out, the city's textures are mapped in world space: the fight draws
 * identical pixels) and `DIFFERS` otherwise. `ONLY=differs`
 * lists only those; `N=<n>` how many places to print per seed.
 */
import { makeProfile } from '../src/world/settings';
import { Terrain } from '../src/world/terrain';
import { buildMacroPlan } from '../src/plan/macro';
import { planCell } from '../src/plan/cell';
import { buildGround } from '../src/build/ground';
import { MeshBuilder, type MeshData } from '../src/build/meshBuilder';
import { buildBuildingShell, facadeSpecs } from '../src/build/buildingShell';
import { buildingBase } from '../src/build/buildingLayout';

const [seedS = '1', sizeS = '0.8', cellsS = '40'] = process.argv.slice(2);
const onlyDiffers = process.env.ONLY === 'differs';
const N = Number(process.env.N ?? 30);
/** Planes closer than this count as one (m). The renderers use a reversed float depth buffer,
 * which keeps surfaces a millimetre or two apart; EPS=<m> to change. */
const EPS = Number(process.env.EPS ?? 0.0015);
/** Overlaps smaller than this are left out (m²). */
const MIN_AREA = Number(process.env.MIN_AREA ?? 0.01);

interface Tri { mesh: string; p: number[]; n: [number, number, number]; d: number; key: string; elem: number; area: number }

function trisOf(name: string, m: MeshData, out: Tri[]): void {
  const pos = m.attrs.position.array as Float32Array, [ox, oy, oz] = m.origin;
  const keys = Object.keys(m.attrs).filter((k) => k !== 'position' && k !== 'normal' && k !== 'aElem' && k !== 'uv');
  const elemA = m.attrs.aElem?.array;
  const vkey = (v: number) => keys.map((k) => { const a = m.attrs[k], s = a.size; return Array.from(a.array.subarray(v * s, v * s + s), (x) => +x.toFixed(3)).join(','); }).join('|');
  for (let t = 0; t < m.index.length; t += 3) {
    const ia = m.index[t], ib = m.index[t + 1], ic = m.index[t + 2];
    const p = [ia, ib, ic].flatMap((v) => [pos[v * 3] + ox, pos[v * 3 + 1] + oy, pos[v * 3 + 2] + oz]);
    const ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2], vx = p[6] - p[0], vy = p[7] - p[1], vz = p[8] - p[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-6) continue;
    nx /= l; ny /= l; nz /= l;
    out.push({ mesh: name, p, n: [nx, ny, nz], d: nx * p[0] + ny * p[1] + nz * p[2], key: `${name}:${vkey(ia)}~${vkey(ib)}~${vkey(ic)}`, elem: elemA ? Number(elemA[ia]) : -1, area: l / 2 });
  }
}

/** 2D overlap area of two triangles in the plane with normal n (convex clip). */
function overlap(a: Tri, b: Tri): [number, number, number, number] {
  const [nx, ny, nz] = a.n;
  // An in-plane basis.
  const ax = Math.abs(nx) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  let ux = ny * ax[2] - nz * ax[1], uy = nz * ax[0] - nx * ax[2], uz = nx * ax[1] - ny * ax[0];
  const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
  const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
  const to2 = (p: number[]) => [0, 1, 2].map((i) => [p[i * 3] * ux + p[i * 3 + 1] * uy + p[i * 3 + 2] * uz, p[i * 3] * vx + p[i * 3 + 1] * vy + p[i * 3 + 2] * vz] as [number, number]);
  const ccw = (q: [number, number][]) => { const s = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]); return s < 0 ? q.reverse() : q; };
  let poly = ccw(to2(a.p));
  const clip = ccw(to2(b.p));
  for (let i = 0; i < 3 && poly.length; i++) {
    const [c0, c1] = [clip[i], clip[(i + 1) % 3]];
    const side = (q: [number, number]) => (c1[0] - c0[0]) * (q[1] - c0[1]) - (c1[1] - c0[1]) * (q[0] - c0[0]);
    const next: [number, number][] = [];
    for (let j = 0; j < poly.length; j++) {
      const P = poly[j], Q = poly[(j + 1) % poly.length], sp = side(P), sq = side(Q);
      if (sp >= 0) next.push(P);
      if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); next.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
    }
    poly = next;
  }
  if (poly.length < 3) return [0, 0, 0, 0];
  let A = 0, cx = 0, cy = 0;
  for (let j = 0; j < poly.length; j++) { const P = poly[j], Q = poly[(j + 1) % poly.length], c = P[0] * Q[1] - Q[0] * P[1]; A += c; cx += (P[0] + Q[0]) * c; cy += (P[1] + Q[1]) * c; }
  A /= 2;
  if (Math.abs(A) < 1e-9) return [0, 0, 0, 0];
  cx /= 6 * A; cy /= 6 * A;
  const d = a.d;
  return [Math.abs(A), cx * ux + cy * vx + nx * d, cx * uy + cy * vy + ny * d, cx * uz + cy * vz + nz * d];
}

function bbox(t: Tri): number[] {
  const p = t.p;
  return [Math.min(p[0], p[3], p[6]), Math.min(p[1], p[4], p[7]), Math.min(p[2], p[5], p[8]), Math.max(p[0], p[3], p[6]), Math.max(p[1], p[4], p[7]), Math.max(p[2], p[5], p[8])];
}

let totalDiff = 0;
for (const seed of seedS.split(',').map(Number)) {
  const terrain = new Terrain(makeProfile({ seed, size: Number(sizeS) }));
  const macro = buildMacroPlan(terrain);
  // Cells nearest the centre first (the dense city).
  const cells = [...macro.cells].sort((a, b) => Math.hypot(a.centroid[0], a.centroid[1]) - Math.hypot(b.centroid[0], b.centroid[1])).slice(0, Number(cellsS));
  const found = new Map<string, { n: number; area: number; at: string; ex: string[] }>();
  let nd = 0, ns = 0;
  for (const cell of cells) {
    const plan = planCell(macro, cell, terrain);
    const origin: [number, number, number] = [Math.round(cell.centroid[0]), 0, Math.round(cell.centroid[1])];
    const tris: Tri[] = [];
    trisOf('ground', buildGround(plan, terrain, origin).build(), tris);
    const fb = new MeshBuilder(facadeSpecs());
    fb.setOrigin(...origin);
    let elem = 0;
    const elemOwner: number[] = [];
    const bases = plan.buildings.map((b) => buildingBase(b, terrain).base);
    plan.buildings.forEach((b, i) => { const info = buildBuildingShell(fb, b, elem, terrain, 0, 'shell'); for (let e = 0; e < info.elemCount; e++) elemOwner[elem + e] = i; elem += info.elemCount; });
    trisOf('facade', fb.build(), tris);
    // Buckets by normal direction, then a sweep over the plane offset.
    const byDir = new Map<string, Tri[]>();
    for (const t of tris) { const k = t.n.map((c) => Math.round(c * 200)).join(','); (byDir.get(k) ?? byDir.set(k, []).get(k)!).push(t); }
    for (const L of byDir.values()) {
      L.sort((a, b) => a.d - b.d);
      for (let i = 0; i < L.length; i++) {
        const A = L[i], ba = bbox(A);
        for (let j = i + 1; j < L.length && L[j].d - A.d < 0.05; j++) {
          const B = L[j], bb = bbox(B);
          if (bb[0] > ba[3] + 1e-3 || bb[3] < ba[0] - 1e-3 || bb[1] > ba[4] + 1e-3 || bb[4] < ba[1] - 1e-3 || bb[2] > ba[5] + 1e-3 || bb[5] < ba[2] - 1e-3) continue;
          // (Buckets round the normal and d is measured from the world origin: confirm the planes
          // really meet where the triangles overlap.)
          if (A.n[0] * B.n[0] + A.n[1] * B.n[1] + A.n[2] * B.n[2] < 0.99995) continue;
          const [area, x, y, z] = overlap(A, B);
          if (area < MIN_AREA) continue;
          if (Math.abs(B.n[0] * x + B.n[1] * y + B.n[2] * z - B.d) > EPS) continue;
          const same = A.key.split(':')[1] === B.key.split(':')[1] && A.mesh === B.mesh;
          if (same) { ns++; if (onlyDiffers) continue; } else nd++;
          const who = (t: Tri) => t.mesh === 'facade' ? `bldg ${elemOwner[t.elem]} (${plan.buildings[elemOwner[t.elem]]?.style ?? '?'}, roof ${plan.buildings[elemOwner[t.elem]]?.roof ?? '?'})` : 'ground';
          const dir = A.n[1] > 0.9 ? 'up' : A.n[1] < -0.9 ? 'down' : 'side';
          const sameB = A.mesh === 'facade' && B.mesh === 'facade' ? (elemOwner[A.elem] === elemOwner[B.elem] ? ' same bldg' : ' two bldgs') : '';
          const plain = (t: Tri) => (t.key.includes('|1,1,1,0|') ? 'plain' : 'win');
          const yb = A.mesh === 'facade' ? y - (bases[elemOwner[A.elem]] ?? 0) : 0;
          const band = A.mesh !== 'facade' ? '' : yb < -0.05 ? ' below base' : yb < 1 ? ' bottom' : ' up';
          const kind = `${same ? 'same look' : 'DIFFERS'} ${dir} ${A.mesh}/${B.mesh}${sameB} ${A.mesh === 'facade' ? plain(A) + '/' + plain(B) : ''}${band}`;
          const f = found.get(kind) ?? { n: 0, area: 0, at: '', ex: [] as string[] };
          f.n++; f.area += area;
          if (process.env.DUMP && f.ex.length < 1) console.log('DUMP', kind, A.p.map((q) => q.toFixed(2)).join(' '), '//', B.p.map((q) => q.toFixed(2)).join(' '));
          if (f.ex.length < 3) f.ex.push( `cell ${cell.id} at ${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)} ${who(A)} / ${who(B)}  ${A.key.split(':')[1].split('~')[0]} vs ${B.key.split(':')[1].split('~')[0]}  ${area.toFixed(2)} m²  y-base ${yb.toFixed(2)}`);
          found.set(kind, f);
        }
      }
    }
  }
  totalDiff += nd;
  console.log(`[seed ${seed}] ${cells.length} cells: ${nd} differing, ${ns} same-look overlapping triangle pairs`);
  for (const [k, f] of [...found].sort((a, b) => b[1].area - a[1].area).slice(0, N)) { console.log(`  ${f.n} × ${k}  (${f.area.toFixed(1)} m²)`); for (const e of f.ex) console.log(`      ${e}`); }
}
console.log(`total differing: ${totalDiff}`);
