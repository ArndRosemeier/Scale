/**
 * The parts every skinned creature body shares (the segmented creatures in `CreatureMesh`, the worm and
 * leviathan, the mech, the roc, the gargoyle): its skin as a BufferGeometry, a THREE.SkinnedMesh whose
 * bone matrices are written directly (bone 0 carries the glow levels the one creature material reads),
 * posing from the rig's frames × inverse bind frames, a cull sphere round the hit capsules, the start-up
 * speck, and a small pool of bodies for creatures that can be on screen more than once.
 */
import * as THREE from 'three';
import { skinIndexAttribute } from '../../../render/skinIndex';
import type { SkinData } from './skin';
import type { Capsule } from './CreatureRig';

export interface SkinnedSlot { mesh: THREE.SkinnedMesh; skeleton: THREE.Skeleton }

const _f = new THREE.Matrix4();

/** A creature skin as geometry (the vertex inputs the shared creature material expects). */
export function skinGeometry(sk: SkinData): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(sk.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(sk.normal, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(sk.uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(sk.color, 3));
  geo.setAttribute('glow', new THREE.BufferAttribute(sk.glow, 4));
  geo.setAttribute('skinIndex', skinIndexAttribute(sk.skinIndex));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sk.skinWeight, 4));
  geo.setIndex(new THREE.BufferAttribute(sk.index, 1));
  geo.computeBoundingSphere();
  return geo;
}

/** One body: hidden, casting and receiving shadows, culled by a sphere set when posed, never ray-cast. */
export function skinnedBody(geo: THREE.BufferGeometry, material: THREE.Material, boneCount: number, name: string): SkinnedSlot {
  const bones: THREE.Bone[] = [];
  for (let b = 0; b < boneCount; b++) bones.push(new THREE.Bone());
  const skeleton = new THREE.Skeleton(bones);
  skeleton.computeBoneTexture();
  // Bone matrices are written directly (posing); the renderer's per-frame update only uploads.
  skeleton.update = () => { if (skeleton.boneTexture) skeleton.boneTexture.needsUpdate = true; };
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.bind(skeleton, new THREE.Matrix4());
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.visible = false;
  mesh.matrixAutoUpdate = false;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  mesh.raycast = () => {};
  return { mesh, skeleton };
}

/** Inverse bind matrices for a bind pose given as bone positions (translations only). */
export function translationBindInv(bind: readonly (readonly number[])[]): THREE.Matrix4[] {
  return bind.map((B) => new THREE.Matrix4().makeTranslation(-B[0], -B[1], -B[2]));
}

/** Bones 1… from the rig's world frames (16 floats each) × the inverse bind; bone 0 holds the glows. */
export function poseBones(slot: SkinnedSlot, frames: ArrayLike<number>, bindInv: readonly THREE.Matrix4[], boneCount: number, ridge: number, throat: number, eyes: number, wet: number): void {
  const M = slot.skeleton.boneMatrices!;
  for (let b = 1; b < boneCount; b++) _f.fromArray(frames, b * 16).multiply(bindInv[b]).toArray(M, b * 16);
  M.fill(0, 0, 16);
  M[0] = ridge; M[1] = throat; M[2] = eyes; M[3] = wet;
  slot.mesh.visible = true;
}

/** The cull sphere round a posed body: its hit capsules plus `pad`. */
export function capsuleBounds(slot: SkinnedSlot, caps: readonly Capsule[], pad: number): void {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const c of caps) {
    x0 = Math.min(x0, c.ax - c.r, c.bx - c.r); y0 = Math.min(y0, c.ay - c.r, c.by - c.r); z0 = Math.min(z0, c.az - c.r, c.bz - c.r);
    x1 = Math.max(x1, c.ax + c.r, c.bx + c.r); y1 = Math.max(y1, c.ay + c.r, c.by + c.r); z1 = Math.max(z1, c.az + c.r, c.bz + c.r);
  }
  const bs = slot.mesh.boundingSphere!;
  bs.center.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  bs.radius = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + pad;
}

/** During the start-up warm-up: the body shrunk to a speck at (x, y, z), so its program compiles behind the loading screen. */
export function warmBody(slot: SkinnedSlot, boneCount: number, x: number, y: number, z: number): void {
  const M = slot.skeleton.boneMatrices!;
  _f.makeScale(1e-3, 1e-3, 1e-3).setPosition(x, y, z);
  for (let b = 1; b < boneCount; b++) _f.toArray(M, b * 16);
  M.fill(0, 0, 16);
  slot.mesh.visible = true;
  slot.mesh.boundingSphere!.center.set(x, y, z);
  slot.mesh.boundingSphere!.radius = 1;
}

/** A few bodies of one creature kind in the shared material (a live one, one lying dead, …). */
export class SkinnedPool {
  readonly group = new THREE.Group();
  protected slots: SkinnedSlot[] = [];
  private used = 0;
  readonly stats: { vertices: number; triangles: number; parts: number };

  constructor(material: THREE.Material, sk: SkinData, readonly boneCount: number, count: number, name: string) {
    this.group.name = name;
    const geo = skinGeometry(sk);
    this.stats = { vertices: sk.position.length / 3, triangles: sk.index.length / 3, parts: sk.parts.length };
    for (let i = 0; i < count; i++) {
      const slot = skinnedBody(geo, material, boneCount, `${name}:${i}`);
      this.group.add(slot.mesh);
      this.slots.push(slot);
    }
  }

  begin(): void { this.used = 0; }

  /** Every body is taken this frame. */
  protected get full(): boolean { return this.used >= this.slots.length; }

  /** The next free body this frame, or null. */
  protected next(): SkinnedSlot | null { return this.used < this.slots.length ? this.slots[this.used++] : null; }

  /** Pose the next free body from world frames × `bindInv`, culled round `caps` plus `pad`; 0 when no body is free. */
  protected posed(frames: ArrayLike<number>, bindInv: readonly THREE.Matrix4[], ridge: number, throat: number, eyes: number, wet: number, caps: readonly Capsule[], pad: number): number {
    const slot = this.next();
    if (!slot) return 0;
    poseBones(slot, frames, bindInv, this.boneCount, ridge, throat, eyes, wet);
    capsuleBounds(slot, caps, pad);
    return 1;
  }

  /** During the start-up warm-up: one body shrunk to a speck. */
  warm(x: number, y: number, z: number): void {
    const slot = this.next();
    if (slot) warmBody(slot, this.boneCount, x, y, z);
  }

  end(): void { for (let i = 0; i < this.slots.length; i++) this.slots[i].mesh.visible = i < this.used; }
}
