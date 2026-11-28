/**
 * How a slime looks: every slime in the game (the hidden colonies and the sewers' lone ones in
 * Slimes.ts, the Lumen and the Murk of the deep realm in deep/Factions.ts) is drawn through a
 * SlimeBatch of one of four looks.
 *
 *  - soft: the Lumen and the colonies. A gumdrop of jelly on a lobed foot, see-through in the middle
 *    and thick at the rim, a wet highlight, a nucleus and a few bubbles glowing inside, two dark
 *    bead eyes, and a pool of its own light on the floor.
 *  - elder: the same with a crown of stalks whose bulbs glow (council, guards, sentries).
 *  - murk: a hunched lump of tar with real spines running hot towards their tips, an ember glowing
 *    through from inside, slanted glaring eyes and a jagged grin.
 *  - brute: the Murk's heavy ones (brutes, jailers, the Maw): fewer, thicker spines, two horns, a jaw.
 *
 * One small unlit shader for all the bodies (slimeMaterial; its WebGPU twin is
 * render/webgpu/underground.ts slimeNodeMaterial): the surface ripples and the top sways in the
 * vertex stage (per instance: phase, strength), the fragment stage thins the jelly where it faces
 * the camera, lights the rim, adds the highlight and the glow from inside. Nothing is lit by scene
 * lights, so the shader stays far below the compile budget. Insides, eyes and light pools are plain
 * MeshBasicMaterial batches.
 */
import * as THREE from 'three';
import { G } from '../render/materials/globals';
import { WEBGPU, gpuKit } from '../render/gpuMode';

export type SlimeLook = 'soft' | 'elder' | 'murk' | 'brute';

/** The numbers of a look's body shader (the same shader for all; see slimeMaterial). */
export interface SlimeShade {
  /** Fresnel power, opacity facing the camera, opacity at the rim, highlight strength. */
  surf: [number, number, number, number];
  /** Body colour: base, more towards the rim, cloudiness inside. */
  body: [number, number, number];
  /** Added at the rim. */
  rim: [number, number, number];
  /** Glowing through from inside where the body faces the camera (times the instance's inner glow). */
  core: [number, number, number];
  /** Added where the geometry runs hot (vertex colours above 1: the spines' tips). */
  hot: [number, number, number];
  depthWrite: boolean;
}

const SHADE: Record<'jelly' | 'tar', SlimeShade> = {
  jelly: { surf: [2.2, 0.34, 0.95, 0.9], body: [0.62, 0.85, 0.16], rim: [0.05, 0.07, 0.07], core: [0, 0, 0], hot: [0, 0, 0], depthWrite: false },
  tar: { surf: [3.0, 0.97, 1.0, 0.22], body: [0.6, 0.9, 0.25], rim: [0.07, 0.008, 0.006], core: [0.2, 0.022, 0.004], hot: [0.85, 0.2, 0.01], depthWrite: true },
};

/**
 * The body material. Per instance `iSlime`: x phase, y how hard it wobbles (0 resting … 1 moving),
 * z glow from inside.
 */
export function slimeMaterial(shade: SlimeShade): THREE.MeshBasicMaterial {
  if (WEBGPU) return gpuKit().slimeNodeMaterial(shade) as unknown as THREE.MeshBasicMaterial;
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: shade.depthWrite });
  mat.name = 'slime';
  const u = {
    uTime: G.uTime,
    uSlimeSurf: { value: new THREE.Vector4(...shade.surf) },
    uSlimeBody: { value: new THREE.Vector3(...shade.body) },
    uSlimeRim: { value: new THREE.Vector3(...shade.rim) },
    uSlimeCore: { value: new THREE.Vector3(...shade.core) },
    uSlimeHot: { value: new THREE.Vector3(...shade.hot) },
  };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 iSlime;
uniform float uTime;
varying vec3 vSlimeN;
varying vec3 vSlimeV;
varying vec4 vSlimeP;
varying vec2 vSlimeIn;`)
      .replace('#include <begin_vertex>', `
vec3 transformed = vec3(position);
// Ripples running down the body and a sway of the top; the foot stays put.
float sT = uTime * 2.2 + iSlime.x;
float sAmp = iSlime.y;
float sRip = sin(position.y * 4.5 - sT) * 0.6 + sin(position.x * 3.7 + position.z * 2.9 + sT * 0.83) * 0.4;
transformed += normal * sRip * 0.06 * sAmp * smoothstep(0.0, 0.6, position.y);
transformed.xz += vec2(sin(sT * 0.6), cos(sT * 0.47)) * 0.07 * sAmp * position.y * position.y;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vec3 sN = normal;
#ifdef USE_INSTANCING
  mat3 sIM = mat3(instanceMatrix);
  sN /= vec3(dot(sIM[0], sIM[0]), dot(sIM[1], sIM[1]), dot(sIM[2], sIM[2]));
  sN = sIM * sN;
#endif
vSlimeN = normalMatrix * sN;
vSlimeV = -mvPosition.xyz;
vSlimeP = vec4(position, sT);
// (Glow from inside; how hot the geometry runs here: the spines' tips, the stalks' bulbs.)
vSlimeIn = vec2(iSlime.z, clamp(color.r - 1.0, 0.0, 1.0));`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec4 uSlimeSurf;
uniform vec3 uSlimeBody;
uniform vec3 uSlimeRim;
uniform vec3 uSlimeCore;
uniform vec3 uSlimeHot;
varying vec3 vSlimeN;
varying vec3 vSlimeV;
varying vec4 vSlimeP;
varying vec2 vSlimeIn;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
vec3 sN = normalize(vSlimeN);
vec3 sV = normalize(vSlimeV);
float sFace = abs(dot(sN, sV));
// Thin where it faces the camera, thick and bright at the rim.
float sRim = pow(1.0 - sFace, uSlimeSurf.x);
// Cloudy inside, drifting.
float sCloud = sin(vSlimeP.x * 6.0 + vSlimeP.w * 0.35) * sin(vSlimeP.y * 7.0 - vSlimeP.w * 0.25) * sin(vSlimeP.z * 6.0 + 1.3);
// A wet highlight from above the camera.
float sSpec = pow(max(dot(sN, normalize(vec3(0.3, 0.75, 0.55) + sV)), 0.0), 48.0) * uSlimeSurf.w;
sSpec *= 0.25 + 0.75 * min(1.0, max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)) * 1.6);
diffuseColor.rgb = diffuseColor.rgb * (uSlimeBody.x + uSlimeBody.y * sRim + uSlimeBody.z * sCloud)
  + uSlimeRim * sRim + uSlimeCore * (vSlimeIn.x * sFace * sFace * sFace * (1.0 - 0.7 * smoothstep(0.15, 0.9, vSlimeP.y))) + uSlimeHot * vSlimeIn.y + vec3(sSpec);
// (Parts that glow by themselves, the stalks' bulbs and the spines' tips, are solid.)
diffuseColor.a *= clamp(mix(uSlimeSurf.y, uSlimeSurf.z, sRim) + sSpec + vSlimeIn.y, 0.0, 1.0);`);
  };
  mat.customProgramCacheKey = () => 'slime-v1';
  return mat;
}

// ------------------------------------------------------------------ geometry

type V3 = [number, number, number];

/** Geometry pieces gathered into one indexed mesh with vertex colours. */
class Parts {
  pos: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  /**
   * A closed surface of rings (each the same number of points round, not repeated at the seam),
   * with a single point at either end.
   */
  rings(top: V3, rings: V3[][], bottom: V3, colour: (p: V3) => V3): void {
    const base = this.pos.length / 3, n = rings[0].length;
    const push = (p: V3): void => { this.pos.push(...p); this.col.push(...colour(p)); };
    push(top);
    for (const r of rings) for (const p of r) push(p);
    push(bottom);
    const at = (i: number, j: number): number => base + 1 + i * n + (j % n);
    for (let j = 0; j < n; j++) this.idx.push(base, at(0, j + 1), at(0, j));
    for (let i = 0; i + 1 < rings.length; i++) {
      for (let j = 0; j < n; j++) this.idx.push(at(i, j), at(i, j + 1), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
    }
    const last = base + 1 + rings.length * n;
    for (let j = 0; j < n; j++) this.idx.push(last, at(rings.length - 1, j), at(rings.length - 1, j + 1));
  }

  /** A round thing: a sphere of radii (rx, ry, rz) about c. */
  ball(c: V3, rx: number, ry: number, rz: number, colour: V3, seg = 8, rows = 5): void {
    const rings: V3[][] = [];
    for (let i = 1; i < rows; i++) {
      const a = (i / rows) * Math.PI, ring: V3[] = [];
      for (let j = 0; j < seg; j++) { const b = (j / seg) * Math.PI * 2; ring.push([c[0] + Math.sin(a) * Math.cos(b) * rx, c[1] + Math.cos(a) * ry, c[2] + Math.sin(a) * Math.sin(b) * rz]); }
      rings.push(ring);
    }
    this.rings([c[0], c[1] + ry, c[2]], rings, [c[0], c[1] - ry, c[2]], () => colour);
  }

  /**
   * A stalk or spine along a bent line from `from`: `len` long towards `dir`, bending towards
   * `bend`; `radius(t)` and `colour(t)` along it (t 0 at the root … 1 at the tip).
   */
  spine(from: V3, dir: V3, bend: V3, len: number, radius: (t: number) => number, colour: (t: number) => V3, sides = 6, steps = 5): void {
    const d = new THREE.Vector3(...dir).normalize(), b = new THREE.Vector3(...bend);
    const p = new THREE.Vector3(...from), rings: V3[][] = [];
    const side = new THREE.Vector3(), up = new THREE.Vector3();
    const cols: V3[] = [];
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      side.crossVectors(d, Math.abs(d.y) < 0.9 ? _Y : _X).normalize();
      up.crossVectors(d, side);
      const r = radius(t), ring: V3[] = [];
      for (let j = 0; j < sides; j++) { const a = (j / sides) * Math.PI * 2; ring.push([p.x + (side.x * Math.cos(a) + up.x * Math.sin(a)) * r, p.y + (side.y * Math.cos(a) + up.y * Math.sin(a)) * r, p.z + (side.z * Math.cos(a) + up.z * Math.sin(a)) * r]); }
      rings.push(ring);
      cols.push(colour(t));
      p.addScaledVector(d, len / steps);
      d.addScaledVector(b, 1 / steps).normalize();
    }
    const tip: V3 = [p.x, p.y, p.z], n = sides;
    // (Colours by ring: the root's, each ring's, the tip's.)
    const base = this.pos.length / 3;
    this.rings(from, rings, tip, () => [0, 0, 0]);
    const set = (k: number, c: V3): void => { this.col[(base + k) * 3] = c[0]; this.col[(base + k) * 3 + 1] = c[1]; this.col[(base + k) * 3 + 2] = c[2]; };
    set(0, cols[0]);
    for (let i = 0; i < steps; i++) for (let j = 0; j < n; j++) set(1 + i * n + j, cols[i]);
    set(1 + steps * n, colour(1));
  }

  build(normals: boolean): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    if (normals) g.computeVertexNormals();
    return g;
  }
}

const _X = new THREE.Vector3(1, 0, 0), _Y = new THREE.Vector3(0, 1, 0);

/** A point on a look's body: `t` 0 at the crown … 1 at the foot's edge, `a` the angle round (0 = the face, +x). */
type Surface = (t: number, a: number) => V3;

type Profile = (t: number) => [number, number];

function profile(pts: [number, number][]): Profile {
  const curve = new THREE.CatmullRomCurve3(pts.map(([r, h]) => new THREE.Vector3(r, h, 0)), false, 'centripetal');
  const v = new THREE.Vector3();
  return (t) => { curve.getPoint(Math.max(0, Math.min(1, t)), v); return [Math.max(0, v.x), Math.max(0, v.y)]; };
}

/** Where down an outline (t) it is `y` high. */
function tAt(prof: Profile, y: number): number {
  let lo = 0, hi = 1;
  for (let k = 0; k < 20; k++) { const m = (lo + hi) / 2; if (prof(m)[1] > y) lo = m; else hi = m; }
  return lo;
}

/** The jelly's outline: a gumdrop, a belly near the floor, a thin foot spreading in lobes. */
const SOFT_TOP = 1.22;
const softProfile = profile([[0, SOFT_TOP], [0.3, 1.18], [0.58, 1.04], [0.8, 0.82], [0.94, 0.56], [1.0, 0.34], [1.06, 0.18], [1.17, 0.08], [1.3, 0.025], [1.4, 0]]);
const softSurface: Surface = (t, a) => {
  const [r, h] = softProfile(t), k = Math.pow(1 - h / SOFT_TOP, 4);
  const rr = r * (1 + k * (0.13 * Math.sin(5 * a + 0.7) + 0.08 * Math.sin(3 * a + 2.1)));
  // The face leans a little forward.
  return [rr * Math.cos(a) + 0.07 * Math.sin((Math.PI * h) / SOFT_TOP), h, rr * Math.sin(a)];
};

/** The Murk's outline: lower and wider, hunched back, lumpy, a brow over the eyes, tar running out at the foot. */
const MURK_TOP = 1.0;
const murkProfile = profile([[0, MURK_TOP], [0.42, 0.96], [0.76, 0.8], [0.98, 0.56], [1.08, 0.32], [1.12, 0.15], [1.24, 0.05], [1.38, 0]]);
function murkSurface(brute: boolean): Surface {
  return (t, a) => {
    const [r, h] = murkProfile(t), k = Math.pow(1 - h / MURK_TOP, 3);
    const front = Math.exp(-Math.pow(Math.atan2(Math.sin(a), Math.cos(a)) / 0.75, 2));
    let rr = r * (1 + 0.06 * Math.sin(4 * a + h * 5) + 0.045 * Math.sin(7 * a + 1.3 - h * 9) + k * 0.22 * Math.abs(Math.sin(3.5 * a + 0.4)));
    // The brow, and the brutes' jaw.
    rr += 0.09 * front * Math.exp(-Math.pow((h - 0.74) / 0.07, 2)) * Math.min(1, r * 3);
    if (brute) rr += 0.13 * front * Math.exp(-Math.pow((h - 0.26) / 0.12, 2));
    return [rr * Math.cos(a) - 0.13 * h, h, rr * Math.sin(a)];
  };
}

function bodyRings(S: Surface, rings: number, seg: number): { top: V3; rings: V3[][]; bottom: V3 } {
  const out: V3[][] = [];
  for (let i = 1; i <= rings; i++) {
    const ring: V3[] = [];
    for (let j = 0; j < seg; j++) ring.push(S(i / rings, (j / seg) * Math.PI * 2));
    out.push(ring);
  }
  return { top: S(0, 0), rings: out, bottom: [0, 0, 0] };
}

/** The jelly body (radius about 1, sitting on y = 0, facing +x); elders wear a crown of glowing stalks. */
function softBody(elder: boolean): THREE.BufferGeometry {
  const P = new Parts();
  const B = bodyRings(softSurface, 20, 36);
  // Brighter towards the crown, darker where the foot meets the floor.
  P.rings(B.top, B.rings, B.bottom, (p) => { const c = 0.5 + 0.5 * Math.min(1, p[1] / SOFT_TOP) - (p[1] < 0.02 ? 0.12 : 0); return [c, c, c]; });
  if (elder) {
    const n = 5;
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * Math.PI * 2, len = 0.42 + 0.14 * ((i * 7) % 3) / 2;
      const from = softSurface(tAt(softProfile, 1.1), a);
      from[1] -= 0.06;
      P.spine(from, [Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5], [Math.cos(a) * 0.35, -0.1, Math.sin(a) * 0.35], len,
        (t) => 0.06 - 0.035 * t, (t) => { const c = 0.8 + t * t * 1.2; return [c, c, c]; });
      // The bulb at its tip.
      const tip = P.pos.slice(-3) as V3;
      P.ball(tip, 0.075, 0.075, 0.075, [3.2, 3.2, 3.2], 8, 5);
    }
  }
  return P.build(true);
}

/** Inside the jelly: a nucleus and bubbles (drawn additive under the body). */
function softCore(): THREE.BufferGeometry {
  const P = new Parts();
  // The nucleus: low and a little to the back, lumpy (not a third eye).
  P.ball([-0.14, 0.36, 0.04], 0.36, 0.25, 0.4, [0.5, 0.5, 0.5], 12, 8);
  P.ball([-0.3, 0.44, -0.16], 0.2, 0.17, 0.2, [0.45, 0.45, 0.45], 10, 6);
  P.ball([-0.02, 0.4, 0.22], 0.17, 0.15, 0.17, [0.45, 0.45, 0.45], 10, 6);
  const bubbles: [number, number, number, number][] = [
    [0.44, 0.66, 0.24, 0.07], [-0.36, 0.72, -0.2, 0.09], [0.08, 0.95, -0.28, 0.06], [-0.16, 0.3, 0.52, 0.08],
    [0.3, 0.26, -0.5, 0.06], [-0.5, 0.36, 0.1, 0.07], [-0.06, 1.02, 0.16, 0.05], [0.5, 0.3, 0.3, 0.045],
  ];
  for (const [x, y, z, r] of bubbles) P.ball([x, y, z], r, r, r, [1.25, 1.25, 1.25], 7, 4);
  return P.build(false);
}

/** Two dark bead eyes with a glint, set into the face. */
const SOFT_EYE_Y = 0.66;
function softEyes(): THREE.BufferGeometry {
  const P = new Parts();
  for (const side of [-1, 1]) {
    const s = softSurface(tAt(softProfile, SOFT_EYE_Y), side * 0.4);
    const c: V3 = [s[0] - 0.035, SOFT_EYE_Y, s[2]];
    P.ball(c, 0.075, 0.125, 0.105, [0.012, 0.012, 0.016], 10, 7);
    P.ball([c[0] + 0.06, c[1] + 0.055, c[2] - 0.035], 0.02, 0.032, 0.032, [1.1, 1.1, 1.1], 6, 4);
  }
  return P.build(false);
}

/** The pool of light a glowing slime throws on the floor (a disc fading to nothing, drawn additive). */
function lightPool(): THREE.BufferGeometry {
  const P = new Parts();
  const seg = 20, ring = (r: number): V3[] => Array.from({ length: seg }, (_, j) => [Math.cos((j / seg) * Math.PI * 2) * r, 0, -Math.sin((j / seg) * Math.PI * 2) * r] as V3);
  const base = 0;
  P.pos.push(0, 0, 0); P.col.push(1, 1, 1);
  for (const [r, c] of [[0.45, 0.55], [0.75, 0.18], [1, 0]] as [number, number][]) for (const p of ring(r)) { P.pos.push(...p); P.col.push(c, c, c); }
  const at = (i: number, j: number): number => base + 1 + i * seg + (j % seg);
  for (let j = 0; j < seg; j++) P.idx.push(base, at(0, j), at(0, j + 1));
  for (let i = 0; i < 2; i++) for (let j = 0; j < seg; j++) P.idx.push(at(i, j), at(i + 1, j), at(i, j + 1), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1));
  return P.build(false);
}

/** The Murk's body: tar with spines running hot towards their tips; brutes carry horns. */
function murkBody(brute: boolean): THREE.BufferGeometry {
  const P = new Parts(), S = murkSurface(brute);
  const B = bodyRings(S, 14, 26);
  P.rings(B.top, B.rings, B.bottom, (p) => { const c = 0.34 + 0.16 * Math.min(1, p[1] / MURK_TOP); return [c, c, c]; });
  const hot = (t: number): V3 => { const q = Math.max(0, Math.min(1, (t - 0.25) * 1.5)); return [0.4 + q * q * 2.9, 0.4 + q * q * 1.15, 0.4 + q * q * 0.5]; };
  // Spines over the back and the crown (none on the face), each a little different.
  const n = brute ? 15 : 26;
  let seed = brute ? 7 : 3;
  const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < n; i++) {
    const y = 0.22 + 0.76 * ((i + 0.5) / n), a = i * 2.39996 + 0.9;
    const dx = Math.cos(a) * Math.sqrt(1 - y * y), dz = Math.sin(a) * Math.sqrt(1 - y * y);
    if (dx > 0.45 && y < 0.8) { rnd(); rnd(); continue; }
    // Its root on the body: the surface at that height and angle, pulled in a little.
    const p = S(tAt(murkProfile, 0.3 + 0.68 * y), Math.atan2(dz, dx));
    const from: V3 = [p[0] * 0.9, p[1] * 0.93, p[2] * 0.9];
    const len = (brute ? 0.5 : 0.36) + rnd() * (brute ? 0.5 : 0.48), r0 = (brute ? 0.17 : 0.11) + rnd() * 0.05;
    P.spine(from, [dx, y * 0.9 + 0.15, dz], [-0.35, 0.1, 0], len, (q) => r0 * (1 - q * 0.92), hot, brute ? 6 : 5, 6);
  }
  if (brute) {
    // Two horns from the brow, curving forward and up.
    for (const side of [-1, 1]) {
      const p = S(tAt(murkProfile, 0.82), side * 0.85);
      P.spine([p[0] * 0.9, p[1] * 0.95, p[2] * 0.9], [0.35, 0.75, side * 0.55], [0.9, 0.25, -side * 0.25], 1.0, (q) => 0.2 * (1 - q * 0.95), hot, 7, 7);
    }
  }
  return P.build(true);
}

/** The Murk's face: two slanted, glaring slits and a jagged grin (drawn glowing). */
function murkFace(brute: boolean): THREE.BufferGeometry {
  const P = new Parts(), S = murkSurface(brute);
  for (const side of [-1, 1]) {
    const s = S(tAt(murkProfile, 0.64), side * 0.33);
    const e = new THREE.SphereGeometry(1, 10, 6);
    e.scale(0.06, 0.07, 0.17);
    // Slanted down towards the middle: an angry glare.
    e.rotateX(-side * 0.5);
    e.rotateY(-side * 0.25);
    e.translate(s[0] - 0.01, s[1], s[2]);
    const base = P.pos.length / 3, a = e.getAttribute('position'), ix = e.getIndex()!;
    for (let i = 0; i < a.count; i++) { P.pos.push(a.getX(i), a.getY(i), a.getZ(i)); P.col.push(1, 1, 1); }
    for (let i = 0; i < ix.count; i++) P.idx.push(base + ix.getX(i));
  }
  // The grin: a jagged slit glowing dimly from inside, curving down at its corners.
  const n = brute ? 12 : 10, w = brute ? 0.66 : 0.54, y0 = brute ? 0.34 : 0.4, h = brute ? 0.11 : 0.09;
  const out = (a: number, y: number): V3 => { const p = S(tAt(murkProfile, y), a); return [p[0] + 0.04 * Math.cos(a), y, p[2] + 0.04 * Math.sin(a)]; };
  const base = P.pos.length / 3;
  for (let i = 0; i <= n; i++) {
    const a = -w + (2 * w * i) / n, q = 1 - Math.pow(Math.abs(a) / w, 1.5), y = y0 - 0.12 * Math.pow(a / w, 2);
    const up = i % 2 === 0;
    P.pos.push(...out(a, y + h * q * (up ? 1 : 0.2)), ...out(a, y - h * q * (up ? 0.2 : 1)));
    for (let k = 0; k < 2; k++) P.col.push(0.6, 0.38, 0.3);
    if (i < n) { const v = base + i * 2; P.idx.push(v, v + 1, v + 2, v + 2, v + 1, v + 3, v, v + 2, v + 1, v + 2, v + 3, v + 1); }
  }
  return P.build(false);
}

// ------------------------------------------------------------------ batches

const _mEye = new THREE.Matrix4(), _mPool = new THREE.Matrix4(), _mCore = new THREE.Matrix4();
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);
const _c = new THREE.Color();
const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _qi = new THREE.Quaternion();
const POOL = 2.5;

type Rgb = readonly [number, number, number];

/** What is drawn of one slime besides its body. */
export interface SlimeDraw {
  /** Phase of its wobble and blinking (any number that stays with the slime). */
  seed: number;
  /** How hard it wobbles: about 0.4 resting … 1 moving. */
  wobble: number;
  /** A face (eyes) and, for the glowing ones, a pool of light on the floor; false for drops, bolts and pebbles. */
  whole: boolean;
  /** Murk: the glare of its eyes (0..1). */
  glare?: number;
}

/** Every slime of one look: the body, what is inside it, the eyes and the light on the floor. */
export class SlimeBatch {
  readonly meshes: THREE.InstancedMesh[] = [];
  private shell: THREE.InstancedMesh;
  private core: THREE.InstancedMesh | null = null;
  private eyes: THREE.InstancedMesh;
  private pool: THREE.InstancedMesh | null = null;
  private iSlime: THREE.InstancedBufferAttribute;
  private murk: boolean;
  private time = 0;
  count = 0;

  constructor(readonly look: SlimeLook, readonly max: number) {
    this.murk = look === 'murk' || look === 'brute';
    const body = this.murk ? murkBody(look === 'brute') : softBody(look === 'elder');
    this.iSlime = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    body.setAttribute('iSlime', this.iSlime);
    this.shell = this.mesh(body, slimeMaterial(SHADE[this.murk ? 'tar' : 'jelly']), 5);
    if (this.murk) this.eyes = this.mesh(murkFace(look === 'brute'), new THREE.MeshBasicMaterial({ vertexColors: true }), 0);
    else {
      this.pool = this.mesh(lightPool(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), 3);
      this.core = this.mesh(softCore(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }), 4);
      this.eyes = this.mesh(softEyes(), new THREE.MeshBasicMaterial({ vertexColors: true }), 0);
    }
  }

  private mesh(g: THREE.BufferGeometry, mat: THREE.Material, order: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(g, mat, this.max);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 3), 3);
    m.count = 0;
    m.frustumCulled = false;
    m.renderOrder = order;
    this.meshes.push(m);
    return m;
  }

  /** Start a frame's drawing (`time`: seconds, for the blinking). */
  begin(time: number): void {
    this.time = time;
    this.count = 0;
  }

  get full(): boolean { return this.count >= this.max; }

  /**
   * One slime: `m` places a body of radius 1 (scale = its radius and squash), `col` its colour,
   * `glow` how brightly it shines (about 0.2 dimmed … 1 … more in a flash).
   */
  put(m: THREE.Matrix4, col: Rgb, glow: number, d: SlimeDraw): void {
    const k = this.count;
    if (k >= this.max) return;
    this.count = k + 1;
    this.shell.setMatrixAt(k, m);
    // A slow blink now and then, each in its own time.
    const blink = Math.sin(this.time * 0.7 + d.seed * 3) > 0.985;
    if (this.murk) {
      // Dark blood red; the spines run hotter (vertex colours), the ember inside brighter in a fight.
      this.shell.setColorAt(k, _c.setRGB(0.075 + col[0] * 0.06 * glow, 0.01 + col[2] * 0.012, 0.016));
      // (Tar is stiffer than jelly, and the face must stay on it.)
      this.iSlime.setXYZW(k, d.seed, d.wobble * 0.4, 0.3 + glow * 0.5, 0);
      const e = d.whole ? (d.glare ?? 0.7) * (blink ? 0.15 : 1) : 0;
      this.eyes.setMatrixAt(k, d.whole ? m : _zero);
      this.eyes.setColorAt(k, _c.setRGB(1.5 * e, 0.45 * e, 0.02 * e));
      return;
    }
    this.shell.setColorAt(k, _c.setRGB(col[0] * glow, col[1] * glow, col[2] * glow));
    this.iSlime.setXYZW(k, d.seed, d.wobble, 0, 0);
    const g = glow * 1.1;
    this.core!.setMatrixAt(k, d.whole ? m : _mCore.copy(m).scale(_s.set(0.9, 0.9, 0.9)));
    this.core!.setColorAt(k, _c.setRGB(Math.min(1.6, col[0] * g + 0.08), Math.min(1.6, col[1] * g + 0.06), Math.min(1.6, col[2] * g + 0.06)));
    if (!d.whole) { this.eyes.setMatrixAt(k, _zero); this.pool!.setMatrixAt(k, _zero); return; }
    // Eyes: shut flat about their own height when blinking.
    if (blink) { _mEye.makeTranslation(0, SOFT_EYE_Y, 0).scale(_s.set(1, 0.12, 1)).multiply(_mPool.makeTranslation(0, -SOFT_EYE_Y, 0)); _mEye.premultiply(m); }
    this.eyes.setMatrixAt(k, blink ? _mEye : m);
    this.eyes.setColorAt(k, _c.setRGB(1, 1, 1));
    // The light on the floor: flat under it, as wide as it is bright.
    m.decompose(_p, _q, _s);
    const r = Math.max(_s.x, _s.z) * POOL;
    this.pool!.setMatrixAt(k, _mPool.compose(_p, _qi.identity(), _s.set(r, 1, r)));
    const pg = Math.min(1.2, glow) * 0.13;
    this.pool!.setColorAt(k, _c.setRGB(col[0] * pg, col[1] * pg, col[2] * pg));
  }

  dispose(): void {
    for (const m of this.meshes) m.dispose();
  }

  /** The frame's slimes are all in. */
  end(): void {
    for (const m of this.meshes) {
      const had = m.count;
      m.count = this.count;
      if (!this.count && !had) continue;
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor!.needsUpdate = true;
    }
    if (this.count) this.iSlime.needsUpdate = true;
  }
}

/** Geometry for the previews and tests. */
export const slimeGeometry = { softBody, softCore, softEyes, lightPool, murkBody, murkFace };
