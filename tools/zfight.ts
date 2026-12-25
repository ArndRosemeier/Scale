/**
 * Z-fighting hunt for walk-in landmarks: lists pairs of box faces that lie in the same plane, face
 * the same way and overlap where neither is buried in another box (two surfaces fighting over the
 * same pixels). `npx tsx tools/zfight.ts <kind|all> [seeds, e.g. 1,2,42] [size]`.
 * Each pair says `same look` when both faces use the very same material (layer, tint, flags, bays:
 * the fight draws identical pixels, so nothing shows) and `DIFFERS` when they don't (visible flicker).
 * `ONLY=differs` lists only those.
 */
import { makeProfile } from '../src/world/settings';
import { Terrain } from '../src/world/terrain';
import { buildMacroPlan } from '../src/plan/macro';
import { landmarkParts, PK, type LmPart, type PartMat } from '../src/plan/landmarkParts';
import { worldToSite } from '../src/plan/landmarks';

const [kind = 'mall', seedS = '1', sizeS = '0.8'] = process.argv.slice(2);
const EPS = 0.004;
const onlyDiffers = process.env.ONLY === 'differs';
const matKey = (m: PartMat | undefined) => (m ? `${m.layer}|${m.tint.map((t) => t.toFixed(3))}|${m.flags}|${m.bay}|${m.fh}|${m.gh}` : '-');
const seen = new Set<string>();
for (const seed of seedS.split(',').map(Number)) {
const terrain = new Terrain(makeProfile({ seed, size: Number(sizeS) }));
const macro = buildMacroPlan(terrain);

interface Face { p: LmPart; i: number; n: [number, number, number]; d: number; t0: number; t1: number; s0: number; s1: number; ta: number }
for (const lm of macro.landmarks.filter((l) => (kind === 'all' || l.kind === kind) && !seen.has(l.name + l.kind))) {
  seen.add(lm.name + lm.kind);
  const boxes = landmarkParts(lm, terrain).filter((p) => p.k === PK.Box && !p.hidden);
  const y0 = (p: LmPart) => p.foot ?? p.y0;
  // Side faces by direction (angle of the normal), tops and bottoms.
  const faces: Face[] = [];
  boxes.forEach((p, i) => {
    const c = Math.cos(p.a), s = Math.sin(p.a);
    for (const [nu, nv, h, w] of [[1, 0, p.hx, p.hz], [-1, 0, p.hx, p.hz], [0, 1, p.hz, p.hx], [0, -1, p.hz, p.hx]] as const) {
      const nx = nu * c - nv * s, nz = nu * s + nv * c, tx = -nz, tz = nx;
      const tc = p.x * tx + p.z * tz;
      faces.push({ p, i, n: [nx, 0, nz], d: p.x * nx + p.z * nz + h, t0: tc - w, t1: tc + w, s0: y0(p), s1: p.y1, ta: Math.atan2(nz, nx) });
    }
    faces.push({ p, i, n: [0, 1, 0], d: p.y1, t0: 0, t1: 0, s0: 0, s1: 0, ta: 9 });
  });
  const insideAny = (x: number, y: number, z: number, skip: number[]) => boxes.some((b, j) => {
    if (skip.includes(j) || b.clear) return false;
    const dx = x - b.x, dz = z - b.z, c = Math.cos(b.a), s = Math.sin(b.a);
    return Math.abs(dx * c + dz * s) < b.hx - 1e-4 && Math.abs(-dx * s + dz * c) < b.hz - 1e-4 && y > y0(b) + 1e-4 && y < b.y1 - 1e-4;
  });
  const corners = (p: LmPart): [number, number][] => { const c = Math.cos(p.a), s = Math.sin(p.a); return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => [p.x + a * p.hx * c - b * p.hz * s, p.z + a * p.hx * s + b * p.hz * c]); };
  const inBox = (p: LmPart, x: number, z: number) => { const dx = x - p.x, dz = z - p.z, c = Math.cos(p.a), s = Math.sin(p.a); return Math.abs(dx * c + dz * s) < p.hx - 0.01 && Math.abs(-dx * s + dz * c) < p.hz - 0.01; };
  const found: string[] = [];
  const say = (a: Face, b: Face, x: number, y: number, z: number, area: number, what: string) => {
    const [u, v] = worldToSite(lm, x, z);
    const isTop = what === 'top';
    const same = isTop ? matKey(a.p.top ?? a.p.m) === matKey(b.p.top ?? b.p.m) : matKey(a.p.m) === matKey(b.p.m);
    if (same && onlyDiffers) return;
    found.push(`${same ? 'same look' : 'DIFFERS'} ${what} at u ${u.toFixed(2)} v ${v.toFixed(2)} y ${(y - lm.base).toFixed(2)}  area ${area.toFixed(2)} m²  layers ${a.p.m.layer}/${b.p.m.layer}${a.p.detail ? ' d' : ''}${b.p.detail ? ' d' : ''}${a.p.clear || b.p.clear ? ' glass' : ''}${same || !process.env.WHY ? '' : `  [${isTop ? matKey(a.p.top ?? a.p.m) : matKey(a.p.m)}] vs [${isTop ? matKey(b.p.top ?? b.p.m) : matKey(b.p.m)}]${process.env.WHY === "2" ? `  A(${[a.p.hx, a.p.hz, a.p.y0 - lm.base, a.p.y1 - lm.base].map((n) => n.toFixed(2))}) B(${[b.p.hx, b.p.hz, b.p.y0 - lm.base, b.p.y1 - lm.base].map((n) => n.toFixed(2))})` : ""}`}`);
  };
  const sides = faces.filter((f) => f.ta !== 9).sort((a, b) => a.d - b.d), tops = faces.filter((f) => f.ta === 9).sort((a, b) => a.d - b.d);
  // (Buckets by normal direction, then a sweep over the plane offset.)
  const byDir = new Map<number, Face[]>();
  for (const f of sides) { const k = Math.round(((f.ta + Math.PI * 2) % (Math.PI * 2)) / 0.002); (byDir.get(k) ?? byDir.set(k, []).get(k)!).push(f); }
  for (const L of byDir.values()) for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length && L[j].d - L[i].d < EPS; j++) {
    const a = L[i], b = L[j];
    if (a.i === b.i) continue;
    const t0 = Math.max(a.t0, b.t0), t1 = Math.min(a.t1, b.t1), s0 = Math.max(a.s0, b.s0), s1 = Math.min(a.s1, b.s1);
    if (t1 - t0 < 0.03 || s1 - s0 < 0.03) continue;
    const tm = (t0 + t1) / 2, x = a.n[0] * a.d - a.n[2] * tm, z = a.n[2] * a.d + a.n[0] * tm, y = (s0 + s1) / 2;
    if (insideAny(x + a.n[0] * 0.01, y, z + a.n[2] * 0.01, [a.i, b.i])) continue;
    say(a, b, x, y, z, (t1 - t0) * (s1 - s0), `wall ${(s0 - lm.base).toFixed(2)}..${(s1 - lm.base).toFixed(2)}`);
  }
  for (let i = 0; i < tops.length; i++) for (let j = i + 1; j < tops.length && tops[j].d - tops[i].d < EPS; j++) {
    const a = tops[i], b = tops[j];
    // (Overlap by sampling the smaller box.)
    const sm = a.p.hx * a.p.hz < b.p.hx * b.p.hz ? a.p : b.p, big = sm === a.p ? b.p : a.p, cs = corners(sm);
    let hit = 0, N = 0, hx = 0, hz = 0;
    for (let q = 0.05; q < 1; q += 0.1) for (let r = 0.05; r < 1; r += 0.1) {
      const x = cs[0][0] + (cs[1][0] - cs[0][0]) * q + (cs[3][0] - cs[0][0]) * r, z = cs[0][1] + (cs[1][1] - cs[0][1]) * q + (cs[3][1] - cs[0][1]) * r;
      N++;
      if (inBox(big, x, z) && !insideAny(x, a.d + 0.01, z, [a.i, b.i])) { hit++; hx = x; hz = z; }
    }
    const area = (hit / N) * 4 * sm.hx * sm.hz;
    if (area > 0.02) say(a, b, hx, a.d, hz, area, 'top');
  }
  console.log(`[seed ${seed}] ${lm.kind} ${lm.name}: ${boxes.length} boxes, ${found.length} fighting pairs`);
  const group = new Map<string, number>();
  for (const f of found) { const k = f.replace(/u -?[\d.]+ v -?[\d.]+ /, '').replace(/area [\d.]+ m²/, ''); group.set(k, (group.get(k) ?? 0) + 1); }
  for (const f of found.slice(0, Number(process.env.N ?? 40))) console.log('  ' + f);
  console.log('  by kind:'); for (const [k, n] of [...group].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(`   ${n} × ${k}`);
}
}
