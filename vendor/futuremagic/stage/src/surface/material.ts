// @ts-nocheck -- three's TSL typings infer vector widths poorly; checked by rendering (as @futuremagic/instances).
/**
 * The surface: the one shader every solid thing is drawn with. What a thing looks like is data, a row of the look
 * table (looks.ts) named by each vertex's look; how it is posed, placed and coloured is data too: its instance's
 * frames in the pose atlas, its matrix, tint and palette row (tables.ts, mesh.ts). Every mesh carries the same
 * attributes, so three builds this material's code once, plus once for the shadow pass.
 *
 * Clear coat, sheen and translucency are always on (their amounts come from the table, 0 for most looks), so they
 * never fork it.
 */
import {
  abs, attribute, Break, clamp, cos, cross, dFdx, dFdy, diffuseColor, dot, exp2, float, floor, Fn, fract, If, int, ivec2, length, log2, Loop, mat3, mat4, max, mix, mod,
  mx_noise_float, normalize, normalLocal, normalView, normalWorld, positionLocal, positionView, positionViewDirection, pow, round, screenCoordinate, select, sin, smoothstep,
  step, texture, textureLoad, time, transformNormal, varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import { MeshPhysicalNodeMaterial, type Node } from 'three/webgpu';
import { OP, PATTERNS, type Op } from './looks';
import { patternMask } from './patterns';
import { ATLAS_ROWS, PALETTE_TEXELS } from './tables';
import type { Surface } from './surface';

/**
 * How a swaying vertex moves in the wind (TSL): `where` is the thing's foot in the world (its phase: neighbours sway
 * apart), `dir` the wind turned into the thing's own space, `p` the point and `n` its normal times the look's flutter
 * (both in the thing's space), `w` its weight (the look's sway times the vertex's: 0 at a trunk's foot, 1 at a twig's
 * tip). Returns the swayed point; a weight of 0 must leave it where it is.
 */
export type Wind = (where: Node, dir: Node, p: Node, n: Node, w: Node) => Node;

/** The default wind: a breeze sideways, growing with the height over the thing's origin. */
export const breeze: Wind = (where, _dir, p, _n, w) => {
  const phase = where.x.mul(0.37).add(where.z.mul(0.23)), bend = max(p.y, 0).mul(w).mul(0.04);
  return p.add(vec3(sin(time.mul(1.3).add(phase)), 0, cos(time.mul(0.9).add(phase.mul(1.3))).mul(0.7)).mul(bend));
};

/**
 * Where two ranges meet (iRange, mesh.ts `writeRange`), the nearer level gives way to the farther over the last
 * RANGE_FADE share of the distance to the edge: nearer than DITHER_REACH pixel by pixel (a dithered crossfade, the
 * two levels of one thing exactly complementary), farther whole things one by one (thinned, each by its own hash), as
 * a wood far off thins out.
 */
export const RANGE_FADE = { dithered: 0.08, thinned: 0.3 } as const;
export const DITHER_REACH = 150;

/** How far into its crossover an instance `d` metres from the eye is at a range's `edge`: 0 before it, 1 past it. */
function crossed(edge, d) {
  const band = mix(float(RANGE_FADE.thinned), float(RANGE_FADE.dithered), step(edge, float(DITHER_REACH - 1e-3))).mul(edge);
  return clamp(d.sub(edge).add(band).div(max(band, 1e-3)), 0, 1);
}

/**
 * Whether the range (near, far) hides a thing `d` metres off, by `hash` (0..1): at its near edge it shows where the
 * hash is under how far it has crossed, at its far edge where it is not (two ranges that meet are complementary).
 * Only the edges `within` picks (1: nearer than DITHER_REACH, 0: farther); 1 hides.
 */
function hidden(range, d, hash, within: 0 | 1) {
  const pick = (edge) => (within ? step(1e-3, edge).mul(step(edge, float(DITHER_REACH - 1e-3))) : step(float(DITHER_REACH), edge));
  const nearHides = pick(range.x).mul(step(crossed(range.x, d), hash));
  const farHides = pick(range.y).mul(float(1).sub(step(crossed(range.y, d), hash)));
  return max(nearHides, farHides);
}

/** A hash of a point's x and z, 0..1 (an instance's own, from where it stands). */
function hash2(p) {
  const q = fract(p.mul(vec2(0.1031, 0.103))).toVar();
  q.addAssign(dot(q, q.yx.add(33.33)));
  return fract(q.x.add(q.y).mul(q.x));
}

/** Builds the surface material over a surface's tables. */
export function surfaceMaterial(s: Surface): MeshPhysicalNodeMaterial {
  const m = new MeshPhysicalNodeMaterial({ roughness: 1, metalness: 0 });
  m.name = 'surface';
  const looks = s.looks.texture, palette = s.palette.texture;
  const atlas = texture(s.atlas.texture);
  s.atlas.follow(atlas);
  const look = attribute('look', 'vec4'); // the look's number, the wind's weight, the colour slot, the optional part
  const inst = attribute('iColor', 'vec4'); // tint, palette row
  const paletteAt = (texel: number) => textureLoad(palette, ivec2(int(texel), int(round(inst.w))));
  const lookAt = (texel) => textureLoad(looks, ivec2(texel, int(round(look.x))));

  // The object point every pattern reads: skinned but not yet placed, so a pattern stays on its thing as it moves.
  const point = varyingProperty('vec3', 'surfacePoint');
  // The instance's distance from the eye, and its hash.
  const far = varyingProperty('vec2', 'surfaceFar');
  /** Row r (0..2) of bone j's matrix in atlas frame f. */
  const boneRow = (f, j, r: number) => atlas.load(ivec2(j.mul(3).add(r), mod(f, ATLAS_ROWS))).depth(f.div(ATLAS_ROWS));

  // The vertex: skinned (each bone's matrix blended over the instance's frames, weighted, plus the identity for the
  // weight not given), hidden when its part is not shown (collapsed to a point: its triangles draw nothing), swayed by
  // the wind, then placed. As the position node, so the shadow pass (which draws with a material of its own and
  // borrows this node) poses and places the casters the same.
  m.positionNode = Fn(() => {
    const part = look.w, shows = paletteAt(0).w;
    const shown = part.lessThan(0.5).or(mod(floor(shows.div(exp2(part.sub(1)))), 2).greaterThan(0.5));
    const pa = attribute('iPoseA', 'vec4').toVar(), pb = attribute('iPoseB', 'vec4').toVar();
    const fa0 = int(pa.x.add(0.5)).toVar(), fa1 = int(pa.y.add(0.5)).toVar(), fb0 = int(pb.x.add(0.5)).toVar(), fb1 = int(pb.y.add(0.5)).toVar();
    const wB = pa.w.toVar();
    const wA0 = float(1).sub(pa.z).mul(float(1).sub(wB)).toVar(), wA1 = pa.z.mul(float(1).sub(wB)).toVar();
    const wB0 = float(1).sub(pb.z).mul(wB).toVar(), wB1 = pb.z.mul(wB).toVar();
    const joints = attribute('skinIndex', 'vec4'), weights = attribute('skinWeight', 'vec4');
    const rest = float(1).sub(weights.x.add(weights.y).add(weights.z).add(weights.w));
    const r0 = vec4(1, 0, 0, 0).mul(rest).toVar(), r1 = vec4(0, 1, 0, 0).mul(rest).toVar(), r2 = vec4(0, 0, 1, 0).mul(rest).toVar();
    for (const k of ['x', 'y', 'z', 'w']) {
      const w = weights[k];
      If(w.greaterThan(0), () => {
        const j = int(joints[k].add(0.5)).toVar();
        const rows = [r0, r1, r2];
        for (let r = 0; r < 3; r++) {
          const row = boneRow(fa0, j, r).mul(wA0).add(boneRow(fa1, j, r).mul(wA1)).toVar();
          If(wB.greaterThan(0), () => { row.addAssign(boneRow(fb0, j, r).mul(wB0).add(boneRow(fb1, j, r).mul(wB1))); });
          rows[r].addAssign(row.mul(w));
        }
      });
    }
    const p = vec4(positionLocal, 1), n = vec4(normalLocal, 0);
    const local = vec3(dot(r0, p), dot(r1, p), dot(r2, p)).mul(select(shown, float(1), float(0))).toVar();
    point.assign(local);
    // The wind (Surface `wind`): the look's sway times the vertex's weight (0 at a trunk's foot, 1 at a twig's tip),
    // along the wind turned into the thing's own space, its phase from where it stands; cards flutter about their
    // normals as much as the look says. A look that does not sway stays put.
    const c0 = attribute('iM0', 'vec4'), c1 = attribute('iM1', 'vec4'), c2 = attribute('iM2', 'vec4'), at = attribute('iM3', 'vec4');
    const sway = lookAt(int(2)).w.mul(look.y), flutter = lookAt(int(3)).w;
    const toward = vec3(s.windDir.x, s.windDir.y, s.windDir.z), scale = max(length(c0.xyz), 1e-3);
    const dir = vec3(dot(c0.xyz, toward), dot(c1.xyz, toward), dot(c2.xyz, toward)).div(scale);
    local.assign(s.wind(at.xyz, dir, local, normalLocal.mul(flutter), sway));
    const I = mat4(c0, c1, c2, at).toVar();
    normalLocal.assign(transformNormal(vec3(dot(r0, n), dot(r1, n), dot(r2, n)), mat3(I)));
    // Its range: hidden whole where a far edge thins it out (collapsed: its triangles draw nothing; the dithered
    // edges are the fragment's).
    const d = length(at.xyz.sub(s.eye)), hash = hash2(at.xz);
    far.assign(vec2(d, hash));
    const gone = hidden(attribute('iRange', 'vec2'), d, hash, 0);
    return I.mul(vec4(mix(local, vec3(0), gone), 1)).xyz;
  })();

  // The fragment: the colour (the vertex's own, or its instance's palette colour by its slot), the look's row, then
  // its pattern layers in a loop (colour in rgb, roughness in a).
  const t0 = lookAt(int(0)), t1 = lookAt(int(1)), t2 = lookAt(int(2)), t3 = lookAt(int(3));
  const pic = texture(s.albedo.texture, attribute('uv', 'vec2').mul(t3.y));
  s.albedo.follow(pic);
  pic.depthNode = int(max(t3.x, 0));
  const fromPic = float(t3.x.greaterThanEqual(0));
  const own = attribute('color', 'vec4');
  const slot = look.z;
  const base = Fn(() => {
    const c = own.rgb.toVar();
    for (let k = 1; k <= PALETTE_TEXELS; k++) If(slot.greaterThan(k - 0.5).and(slot.lessThan(k + 0.5)), () => { c.assign(paletteAt(k - 1).rgb); });
    return c;
  })();
  const surface = Fn(() => {
    const color = t0.rgb.mul(mix(vec3(1), pic.rgb, fromPic)).mul(base).mul(inst.rgb).toVar();
    const rough = t0.a.toVar();
    // Read before the loop: a node first read inside a branch is declared there, and every later read outside it
    // (the lighting's normal) would see it unset where the branch did not run.
    const n = normalWorld.toVar();
    Loop(PATTERNS, ({ i }) => {
      const a = lookAt(int(4).add(i.mul(2))).toVar(), b = lookAt(int(5).add(i.mul(2)));
      // Layers are packed from the first: the first empty one ends the look's list.
      If(a.x.equal(0), () => { Break(); });
      const mask = float(0).toVar();
      for (const [name, op] of Object.entries(OP) as [Op, number][]) If(a.x.equal(op), () => { mask.assign(patternMask(name, point, n, a.y)); });
      const k = mask.mul(a.z).toVar();
      color.assign(mix(color, b.rgb, k));
      If(a.w.greaterThanEqual(0), () => { rough.assign(mix(rough, a.w, k)); });
    });
    return vec4(color, rough);
  })().toVar();
  m.colorNode = vec4(surface.rgb, 1);
  m.roughnessNode = surface.a;
  m.metalnessNode = t1.x;
  m.clearcoatNode = t1.y;
  m.clearcoatRoughnessNode = float(0.08);
  m.sheenNode = vec3(t1.z);
  m.sheenRoughnessNode = float(0.6);
  m.emissiveNode = t2.rgb;
  // Cuts: where the alpha is below the look's cut (0: nothing is cut), where the vertex's keep is below 0 (a hem),
  // the share the instance's opacity hides and its range's dithered edges, by a steady screen-space dither
  // (interleaved gradient noise: a half-faded thing is every other pixel, not a flicker), so nothing is sorted.
  const opacity = attribute('iPoseB', 'vec4').w;
  const dither = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189));
  m.maskNode = Fn(() => {
    // Derivatives first, outside every branch (WGSL allows them only in uniform control flow).
    const texels = attribute('uv', 'vec2').mul(t3.y).mul(s.albedo.size), gx = dFdx(texels), gy = dFdy(texels);
    const lod = max(log2(max(max(dot(gx, gx), dot(gy, gy)), 1e-8)).mul(0.5), 0);
    // A card's picture: its alpha kept up in the smaller mips (thin leaves would vanish far off), lowered where the
    // card is seen edge-on (it would read as a streak).
    const card = clamp(pic.a.mul(lod.mul(0.32).add(1)), 0, 1).toVar();
    const flat = normalize(cross(dFdx(positionView), dFdy(positionView)));
    const edgeOn = smoothstep(0.04, 0.32, abs(dot(flat, normalize(positionView)))).mul(0.55).add(0.45).toVar();
    // Read before the branch: a node first read inside one is declared there, and the lighting reads these after.
    const facing = abs(dot(normalView, positionViewDirection)).toVar(), seed = point.add(attribute('iM3', 'vec4').xyz.mul(0.37)).toVar();
    const alpha = float(1).toVar();
    If(t1.w.greaterThan(0), () => {
      If(fromPic.greaterThan(0.5), () => { alpha.assign(card.mul(edgeOn)); }).Else(() => {
        // No picture: a ragged rim where the surface turns edge-on, broken by noise (each thing's own).
        const edge = float(1).sub(facing);
        alpha.assign(clamp(mx_noise_float(seed.mul(2.2)).mul(0.5).add(1.12).sub(edge.mul(edge).mul(1.25)), 0, 1));
      });
    });
    const gone = hidden(attribute('iRange', 'vec2'), far.x, dither, 1);
    return alpha.greaterThanEqual(t1.w).and(own.a.greaterThanEqual(0)).and(dither.lessThan(opacity)).and(gone.lessThan(0.5));
  })();

  // Light through it (the look's translucency): seen against the sun, and wrapped round its back, as
  // @futuremagic/vegetation lights its leaves.
  const physical = m.setupLightingModel;
  m.setupLightingModel = function (builder) {
    const model = physical.call(this, builder), direct = model.direct.bind(model);
    model.direct = (data, b) => {
      direct(data, b);
      const { lightDirection, lightColor, reflectedLight } = data;
      const against = pow(clamp(dot(positionViewDirection, lightDirection.negate()), 0, 1), 6);
      const wrap = clamp(float(0.5).sub(dot(normalView, lightDirection).mul(0.5)), 0, 1);
      reflectedLight.directDiffuse.addAssign(lightColor.mul(diffuseColor.rgb).mul(against.mul(0.8).add(wrap.mul(0.18))).mul(t3.z));
    };
    return model;
  };
  return m;
}
