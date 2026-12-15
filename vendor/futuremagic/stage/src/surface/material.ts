// @ts-nocheck -- three's TSL typings infer vector widths poorly; checked by rendering (as @futuremagic/instances).
/**
 * The surface: the one shader every solid thing is drawn with. What a thing looks like is data, a row of the look
 * table (looks.ts) named by each vertex's look; how it is posed, placed and coloured is data too: its instance's
 * frames in the pose atlas, its matrix, tint and palette row (tables.ts, mesh.ts). Every mesh carries the same
 * attributes, so three builds this material's code once, plus once for the shadow pass.
 *
 * Clear coat and sheen are always on (their amounts come from the table, 0 for most looks), so they never fork it.
 */
import { attribute, Break, cos, dot, exp2, float, floor, Fn, fract, If, int, ivec2, Loop, mat3, mat4, max, mix, mod, normalLocal, normalWorld, positionLocal, round, screenCoordinate, select, sin, texture, textureLoad, time, transformNormal, varyingProperty, vec2, vec3, vec4 } from 'three/tsl';
import { MeshPhysicalNodeMaterial } from 'three/webgpu';
import { OP, PATTERNS, type Op } from './looks';
import { patternMask } from './patterns';
import { ATLAS_ROWS, PALETTE_TEXELS } from './tables';
import type { Surface } from './surface';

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
    // The wind (the look's sway times the vertex's weight: 0 at a trunk's foot, 1 at a twig's tip): sideways, growing
    // with the height over the thing's origin, its phase from where the thing stands so no two sway together.
    const sway = lookAt(int(2)).w.mul(look.y);
    const at = attribute('iM3', 'vec4'), phase = at.x.mul(0.37).add(at.z.mul(0.23)), bend = max(local.y, 0).mul(sway).mul(0.04);
    local.addAssign(vec3(sin(time.mul(1.3).add(phase)), 0, cos(time.mul(0.9).add(phase.mul(1.3))).mul(0.7)).mul(bend));
    const I = mat4(attribute('iM0', 'vec4'), attribute('iM1', 'vec4'), attribute('iM2', 'vec4'), at).toVar();
    normalLocal.assign(transformNormal(vec3(dot(r0, n), dot(r1, n), dot(r2, n)), mat3(I)));
    return I.mul(vec4(local, 1)).xyz;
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
  // Cuts: where the picture's alpha is below the look's cut (0: nothing is cut), where the vertex's keep is below 0
  // (a hem), and the share the instance's opacity hides, by a steady screen-space dither (interleaved gradient noise:
  // a half-faded thing is every other pixel, not a flicker), so nothing is sorted.
  const opacity = attribute('iPoseB', 'vec4').w;
  const dither = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189));
  m.maskNode = mix(float(1), pic.a, fromPic).greaterThanEqual(t1.w).and(own.a.greaterThanEqual(0)).and(dither.lessThan(opacity));
  return m;
}
