/**
 * Instancing through geometry attributes instead of an InstancedMesh (WebGPU).
 *
 * three's WebGPU renderer builds the node shaders of every InstancedMesh separately (its cache key
 * contains the mesh's uuid, since the instance matrix buffer is baked into the build), so content
 * that comes and goes as many small instanced meshes (the countryside's canopy clumps, one or two
 * per terrain tile) builds shaders on the main thread whenever a new one first shows up: stutter.
 * A plain Mesh whose InstancedBufferGeometry carries the matrices (iM0..iM3, one interleaved
 * buffer) and colours (iColor) shares one build per material and attribute layout. The material
 * reads them (webgpu/fx.ts `geometryInstancing`). docs/WEBGPU_PORTING.md "Shared instancing".
 */
import * as THREE from 'three';
import { WEBGPU } from './gpuMode';

export class GeoInstances {
  readonly mesh: THREE.Mesh;
  private m: Float32Array;
  private c: Float32Array;
  private box = new THREE.Box3();
  private r0: number;

  constructor(base: THREE.BufferGeometry, material: THREE.Material, count: number) {
    const g = new THREE.InstancedBufferGeometry();
    // (Own copies of the small base mesh: disposing this geometry frees all its GPU buffers, and
    // shared ones would vanish from under every other mesh made from the same base.)
    g.index = base.index ? base.index.clone() : null;
    for (const n of Object.keys(base.attributes)) g.setAttribute(n, base.attributes[n].clone());
    this.m = new Float32Array(count * 16);
    this.c = new Float32Array(count * 3);
    const ib = new THREE.InstancedInterleavedBuffer(this.m, 16, 1);
    for (let k = 0; k < 4; k++) g.setAttribute(`iM${k}`, new THREE.InterleavedBufferAttribute(ib, 4, k * 4));
    g.setAttribute('iColor', new THREE.InstancedBufferAttribute(this.c, 3));
    g.instanceCount = count;
    if (!base.boundingSphere) base.computeBoundingSphere();
    this.r0 = base.boundingSphere!.center.length() + base.boundingSphere!.radius;
    this.mesh = new THREE.Mesh(g, material);
  }

  setMatrixAt(i: number, m: THREE.Matrix4): void {
    m.toArray(this.m, i * 16);
    // (Bounds: each instance's base sphere, scaled by its largest axis.)
    const e = m.elements;
    const s = Math.sqrt(Math.max(e[0] * e[0] + e[1] * e[1] + e[2] * e[2], e[4] * e[4] + e[5] * e[5] + e[6] * e[6], e[8] * e[8] + e[9] * e[9] + e[10] * e[10]));
    const r = this.r0 * s;
    this.box.expandByPoint(_p.set(e[12] - r, e[13] - r, e[14] - r)).expandByPoint(_p.set(e[12] + r, e[13] + r, e[14] + r));
  }

  setColorAt(i: number, c: THREE.Color): void { c.toArray(this.c, i * 3); }

  /** After the last setMatrixAt: the bounds for frustum culling. */
  finish(): void {
    const g = this.mesh.geometry;
    g.boundingSphere = this.box.getBoundingSphere(new THREE.Sphere());
    g.boundingBox = this.box.clone();
  }

  dispose(): void { this.mesh.geometry.dispose(); }
}

const _p = new THREE.Vector3();

/**
 * A permanent, refilled batch (cars, props) drawn through geometry attributes: the stand-in for an
 * `InstancedMesh` whose matrices are rewritten and whose count changes every frame. `geometry` is
 * the batch's own (its base buffers and per-instance attributes are taken over, not copied: such
 * batches live as long as the game and are never disposed). The material reads iM0..iM3
 * (webgpu/fx.ts `geometryInstancingCast`). Never frustum culled; hidden while empty.
 */
export class GeoBatch {
  readonly mesh: THREE.Mesh;
  private m: Float32Array;
  private ib: THREE.InstancedInterleavedBuffer;

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, readonly capacity: number) {
    const g = new THREE.InstancedBufferGeometry();
    g.index = geometry.index;
    // (Not another batch's matrices, when made from a batch's geometry.)
    for (const n of Object.keys(geometry.attributes)) if (!/^iM[0-3]$/.test(n)) g.setAttribute(n, geometry.attributes[n]);
    g.boundingBox = geometry.boundingBox;
    g.boundingSphere = geometry.boundingSphere;
    this.m = new Float32Array(capacity * 16);
    this.ib = new THREE.InstancedInterleavedBuffer(this.m, 16, 1);
    for (let k = 0; k < 4; k++) g.setAttribute(`iM${k}`, new THREE.InterleavedBufferAttribute(this.ib, 4, k * 4));
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  get geometry(): THREE.BufferGeometry { return this.mesh.geometry; }
  get count(): number { return (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount; }

  setMatrixAt(i: number, m: THREE.Matrix4): void { m.toArray(this.m, i * 16); }

  /** Draw the first `n` instances (their matrices are uploaded). */
  setCount(n: number): void {
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = n;
    this.mesh.visible = n > 0;
    if (n > 0) { this.ib.clearUpdateRanges(); this.ib.addUpdateRange(0, n * 16); this.ib.needsUpdate = true; }
  }
}


/**
 * A refilled instanced batch as the game uses it, whatever draws it: on WebGL an InstancedMesh,
 * on WebGPU a GeoBatch (three's WebGPU renderer builds the node shaders of every InstancedMesh
 * separately; cars, trees and street furniture were some 500 builds of a dozen shaders). The
 * material must read iM0..iM3 on WebGPU (webgpu/fx.ts geometryInstancingCast, or its own nodes).
 */
export interface InstBatch {
  object: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  setMatrixAt(i: number, m: THREE.Matrix4): void;
  /** Draw the first n instances; their matrices are uploaded. */
  setCount(n: number): void;
}

export function makeInstBatch(geometry: THREE.BufferGeometry, material: THREE.Material, cap: number): InstBatch {
  if (WEBGPU) {
    const b = new GeoBatch(geometry, material, cap);
    return { object: b.mesh, geometry: b.geometry, setMatrixAt: (i, m) => b.setMatrixAt(i, m), setCount: (n) => b.setCount(n) };
  }
  const im = new THREE.InstancedMesh(geometry, material, cap);
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  im.count = 0;
  im.frustumCulled = false;
  return {
    object: im, geometry, setMatrixAt: (i, m) => im.setMatrixAt(i, m),
    setCount: (n) => {
      im.count = n;
      if (n) { im.instanceMatrix.clearUpdateRanges(); im.instanceMatrix.addUpdateRange(0, n * 16); im.instanceMatrix.needsUpdate = true; }
    },
  };
}

/** One instance at the identity (warm-up stand-ins, a single copy of a batch's model). */
export function singleInst(geometry: THREE.BufferGeometry, material: THREE.Material, m: THREE.Matrix4 = _identity): InstBatch {
  const b = makeInstBatch(geometry, material, 1);
  b.setMatrixAt(0, m);
  b.setCount(1);
  return b;
}

const _identity = new THREE.Matrix4();
