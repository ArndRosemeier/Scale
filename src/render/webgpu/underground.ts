// @ts-nocheck -- three's TSL typings infer swizzles and vector widths poorly; checked by rendering (docs/WEBGPU_PLAN.md).
/**
 * The underground's own materials as node materials: the metro carriages (underground/Underground.ts)
 * and the deep realm's cave rock, falls, spores / lift motes and the Heart's crystal
 * (underground/deep/DeepMeshes.ts), and the slimes' bodies (underground/slimeLook.ts).
 *
 * Kept line by line close to the GLSL so the two can be compared.
 */
import * as THREE from 'three/webgpu';
import {
  float, vec3, vec4, mix, abs, fract, floor, sin, cos, mod, pow, dot, length, normalize, smoothstep, sub, add, mul,
  attribute, varying, uv, diffuseColor, positionGeometry, positionLocal, positionView, normalGeometry, normalView, normalViewGeometry, modelViewMatrix,
  instancedBufferAttribute, screenDPR, uniform, max, min, clamp, vec2,
} from 'three/tsl';
import { shared, GN } from './common';
import { setDiffuse } from './ground';

/**
 * Metro carriages: vertex colours, the line's colour (per instance `iLine`) on the stripe pieces
 * (`aStripe`). Was `vColor.rgb = mix(vColor.rgb, iLine, aStripe)` in color_vertex.
 */
export function undergroundTrainNodeMaterial(): THREE.MeshStandardNodeMaterial {
  // (vertex colours applied here, not through vertexColors)
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.35, metalness: 0.5, side: THREE.DoubleSide });
  const vColor = mix(attribute('color', 'vec3'), attribute('iLine', 'vec3'), attribute('aStripe', 'float'));
  setDiffuse(mat, () => diffuseColor.rgb.mul(vColor));
  return mat;
}

/** Deep cave rock: vertex colours, plus the light baked into every vertex (`aGlow`) as emission. */
export function deepCaveNodeMaterial(): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 });
  const vGlow = attribute('aGlow', 'vec3');
  // totalEmissiveRadiance += vGlow * (diffuseColor.rgb * 0.9 + 0.04);
  mat.emissiveNode = vGlow.mul(diffuseColor.rgb.mul(0.9).add(0.04));
  return mat;
}

/** The falls: additive streaks running down a plane. `u.uT` is the game's `{ value }` object. */
export function deepFallsNodeMaterial(u: { uT: { value: number } }): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
  });
  mat.uniforms = u;
  const uT = shared(u.uT);
  const vUv = uv();
  const h = (n) => fract(sin(n).mul(43758.5453));
  const col = floor(vUv.x.mul(40.0));
  const s = fract(vUv.y.mul(3.0).add(uT.mul(add(1.2, h(col).mul(0.8)))).add(h(col.mul(7.0))));
  const streak = smoothstep(0.0, 0.3, s).mul(sub(1.0, smoothstep(0.5, 1.0, s))).toVar();
  const edge = smoothstep(0.0, 0.15, vUv.x).mul(sub(1.0, smoothstep(0.85, 1.0, vUv.x)));
  const a = add(0.12, mul(0.35, streak)).mul(edge).mul(add(0.6, mul(0.4, vUv.y)));
  mat.colorNode = vec4(vec3(0.55, 0.8, 0.95).mul(add(0.8, streak)), a);
  return mat;
}

/**
 * Spores (and, with `liftHeight`, the Lumen lift's rising motes): WebGPU draws points one pixel
 * wide, so the motes are an instanced Sprite (one quad per mote) with a PointsNodeMaterial.
 * `u` holds the `{ value }` objects the game updates (`uT`, `uColor`, `uScale`); the material
 * exposes them as `.uniforms` like the ShaderMaterial did.
 */
export function deepMotesNode(
  P: Float32Array, S: Float32Array,
  u: { uT: { value: number }; uColor: { value: THREE.Color }; uScale: { value: number } },
  liftHeight: number | null,
): THREE.Sprite {
  const mat = new THREE.PointsNodeMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, sizeAttenuation: false,
  });
  mat.alphaToCoverage = false;
  mat.uniforms = u;
  const uT = shared(u.uT), uColor = shared(u.uColor), uScale = shared(u.uScale);
  const n = S.length;
  const position = instancedBufferAttribute(new THREE.InstancedBufferAttribute(P, 3), 'vec3');
  const aSeed = instancedBufferAttribute(new THREE.InstancedBufferAttribute(S, 1), 'float');

  // (plain expressions: assignments outside an Fn have no stack to land on)
  const p0 = vec3(position);
  const py = liftHeight === null
    ? p0.y.add(mod(uT.mul(add(0.15, aSeed.mul(0.25))).add(aSeed.mul(40.0)), 40.0).sub(20.0))
    : mod(p0.y.add(uT.mul(add(3.0, aSeed.mul(3.0)))), liftHeight);
  const p = vec3(p0.x.add(sin(uT.mul(0.3).add(aSeed.mul(30.0))).mul(0.8)), py, p0.z.add(cos(uT.mul(0.27).add(aSeed.mul(17.0))).mul(0.8)));
  mat.positionNode = p;
  const mvz = modelViewMatrix.mul(vec4(p, 1.0)).z.negate();
  const far = liftHeight === null ? 60.0 : 90.0;
  // (smoothstep(far, 10.0, -mv.z) written with its edges in order)
  const vA = varying(add(0.4, mul(0.6, abs(sin(uT.mul(add(0.5, aSeed)).add(aSeed.mul(9.0)))))).mul(sub(1.0, smoothstep(10.0, far, mvz))), 'vA');
  // gl_PointSize is in device pixels; the node material multiplies its size by the pixel ratio.
  mat.sizeNode = uScale.mul(add(0.035, aSeed.mul(0.04))).div(mvz).div(screenDPR);

  const d = length(uv().sub(0.5)).mul(2.0);
  mat.colorNode = uColor;
  mat.opacityNode = sub(1.0, smoothstep(0.2, 1.0, d)).mul(vA);

  const sprite = new THREE.Sprite(mat);
  sprite.count = n;
  return sprite;
}

/** The Heart's crystal (StarFx SHARD_VS / SHARD_FS): `u` holds the game's `uI` and `uT` objects. */
export function deepShardNodeMaterial(u: { uI: { value: number }; uT: { value: number } }): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({ toneMapped: false, fog: false });
  mat.uniforms = u;
  const uI = shared(u.uI), uT = shared(u.uT);
  const N = normalize(normalViewGeometry), V = normalize(positionView.negate());
  const vH = varying(positionGeometry.y, 'vH');
  const fres = pow(sub(1.0, abs(dot(N, V))), 2.0);
  const facet = add(0.5, mul(0.5, dot(N, normalize(vec3(0.4, 0.8, 0.3)))));
  const vein = add(0.5, mul(0.5, sin(vH.mul(14.0).sub(uT.mul(4.0)))));
  const deep = vec3(0.18, 0.08, 0.55), mid = vec3(0.25, 0.75, 1.2), hot = vec3(1.6, 1.5, 1.9);
  const c = mix(deep, mid, facet.mul(0.8).add(vein.mul(0.2))).add(hot.mul(fres));
  mat.colorNode = vec4(c.mul(uI), 1.0);
  return mat;
}

/**
 * The slimes' bodies (underground/slimeLook.ts slimeMaterial): ripples and a sway in the vertex
 * stage, jelly thin where it faces the camera, a lit rim, a wet highlight and a glow from inside.
 * Per instance `iSlime`: x phase, y how hard it wobbles, z glow from inside.
 */
export function slimeNodeMaterial(shade: {
  surf: [number, number, number, number]; body: [number, number, number]; rim: [number, number, number]; core: [number, number, number]; hot: [number, number, number]; depthWrite: boolean;
}): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({ vertexColors: true, transparent: true, depthWrite: shade.depthWrite });
  mat.name = 'slime';
  // (The matrix is not read by these nodes: the instanced batches share their shaders.)
  mat.userData.instanceReads = 0;
  const uTime = GN.uTime;
  const uSlimeSurf = uniform(new THREE.Vector4(...shade.surf)), uSlimeBody = uniform(new THREE.Vector3(...shade.body));
  const uSlimeRim = uniform(new THREE.Vector3(...shade.rim)), uSlimeCore = uniform(new THREE.Vector3(...shade.core));
  const uSlimeHot = uniform(new THREE.Vector3(...shade.hot));
  const iSlime = attribute('iSlime', 'vec4');
  const position = positionGeometry, normal = normalGeometry;
  // Ripples running down the body and a sway of the top; the foot stays put.
  const sT = uTime.mul(2.2).add(iSlime.x);
  const sAmp = iSlime.y;
  const sRip = sin(position.y.mul(4.5).sub(sT)).mul(0.6).add(sin(position.x.mul(3.7).add(position.z.mul(2.9)).add(sT.mul(0.83))).mul(0.4));
  const base = mat.setupPosition;
  mat.setupPosition = function (builder) {
    const rippled = position.add(normal.mul(sRip).mul(0.06).mul(sAmp).mul(smoothstep(0.0, 0.6, position.y)));
    const sway = vec2(sin(sT.mul(0.6)), cos(sT.mul(0.47))).mul(0.07).mul(sAmp).mul(position.y).mul(position.y);
    positionLocal.assign(vec3(rippled.x.add(sway.x), rippled.y, rippled.z.add(sway.y)));
    return base.call(this, builder);
  };
  const vSlimeP = varying(vec4(position, sT), 'vSlimeP');
  // (Glow from inside; how hot the geometry runs here: the spines' tips, the stalks' bulbs.)
  const vSlimeIn = varying(vec2(iSlime.z, clamp(attribute('color', 'vec3').r.sub(1.0), 0.0, 1.0)), 'vSlimeIn');
  const dif = mat.setupDiffuseColor;
  mat.setupDiffuseColor = function (builder) {
    dif.call(this, builder);
    const sN = normalize(normalView).toVar(), sV = normalize(positionView.negate()).toVar();
    const sFace = abs(dot(sN, sV)).toVar();
    // Thin where it faces the camera, thick and bright at the rim.
    const sRim = pow(sub(1.0, sFace), uSlimeSurf.x).toVar();
    // Cloudy inside, drifting.
    const sCloud = sin(vSlimeP.x.mul(6.0).add(vSlimeP.w.mul(0.35))).mul(sin(vSlimeP.y.mul(7.0).sub(vSlimeP.w.mul(0.25)))).mul(sin(vSlimeP.z.mul(6.0).add(1.3)));
    // A wet highlight from above the camera.
    const sSpec0 = pow(max(dot(sN, normalize(vec3(0.3, 0.75, 0.55).add(sV))), 0.0), 48.0).mul(uSlimeSurf.w);
    const sSpec = sSpec0.mul(add(0.25, mul(0.75, min(1.0, max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)).mul(1.6))))).toVar();
    const rgb = diffuseColor.rgb.mul(uSlimeBody.x.add(uSlimeBody.y.mul(sRim)).add(uSlimeBody.z.mul(sCloud)))
      .add(uSlimeRim.mul(sRim)).add(uSlimeCore.mul(vSlimeIn.x.mul(sFace).mul(sFace).mul(sFace).mul(sub(1.0, mul(0.7, smoothstep(0.15, 0.9, vSlimeP.y)))))).add(uSlimeHot.mul(vSlimeIn.y)).add(vec3(sSpec));
    // (Parts that glow by themselves, the stalks' bulbs and the spines' tips, are solid.)
    diffuseColor.assign(vec4(rgb, diffuseColor.a.mul(clamp(mix(uSlimeSurf.y, uSlimeSurf.z, sRim).add(sSpec).add(vSlimeIn.y), 0.0, 1.0))));
  };
  return mat;
}
