// @ts-nocheck -- three's TSL typings infer swizzles and vector widths poorly; checked by rendering (docs/WEBGPU_PLAN.md).
/**
 * Garment layering (humanoid/client/Character.ts) for node materials: an Actors clothing layer is
 * drawn with its view-space position moved toward the camera instead of a polygon offset, so it
 * keeps its screen position and sits a fixed distance (`pull` metres) nearer (on the reversed
 * float depth buffer the offset's slope term lost fragments of thin seam triangles).
 *
 * The GLSL version rewrites `project_vertex`; here the material's clip-space output is replaced.
 * Skinning still runs first (it moves `positionLocal`, which `positionView` reads).
 */
import { cameraProjectionMatrix, float, length, materialReference, max, positionView, vec4 } from 'three/tsl';

/** One node for every garment: the pull comes in per material (`material.layerPull`, a uniform).
 * three keys shader builds by node identity, and a pull written into the shader as a number gave
 * every layer rank a shader of its own (and every person's garments their own, before they shared). */
let node: unknown = null;

export function viewSpaceLayerNode(material, pull: number): void {
  material.polygonOffset = false;
  material.layerPull = pull;
  if (!node) {
    const k = max(float(1).sub(materialReference('layerPull', 'float').div(max(length(positionView), 1e-3))), 0.5);
    node = cameraProjectionMatrix.mul(vec4(positionView.mul(k), 1));
  }
  material.vertexNode = node;
  material.needsUpdate = true;
}
