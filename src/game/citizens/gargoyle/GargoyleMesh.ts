/**
 * The gargoyle's skinned body on screen: the skin (`gargoyleSkin.ts`) as one THREE.SkinnedMesh in
 * the creatures' ONE shared material (`threats/rig/CreatureMesh`), so it compiles no program of its
 * own (the same vertex inputs as the Roc's). Bone matrices are the rig's frames × the inverse bind
 * translations; bone 0 carries the glows (the eyes). Never ray-cast.
 */
import type * as THREE from 'three';
import { skinGeometry, skinnedBody, translationBindInv, poseBones, warmBody, type SkinnedSlot } from '../../threats/rig/skinnedBody';
import { buildGargoyleSkin } from './gargoyleSkin';
import { GargoyleRig, GARGOYLE_BONES, GARGOYLE_BIND } from './gargoyleRig';

const BIND_INV = translationBindInv(GARGOYLE_BIND);

export class GargoyleMesh {
  readonly mesh: THREE.SkinnedMesh;
  private body: SkinnedSlot;
  readonly stats: { vertices: number; triangles: number; parts: number };

  constructor(material: THREE.Material) {
    const sk = buildGargoyleSkin();
    this.stats = { vertices: sk.position.length / 3, triangles: sk.index.length / 3, parts: sk.parts.length };
    this.body = skinnedBody(skinGeometry(sk), material, GARGOYLE_BONES.count, 'gargoyle');
    this.mesh = this.body.mesh;
  }

  /** Pose it (its rig placed this frame); the eyes glow. */
  draw(rig: GargoyleRig): void {
    poseBones(this.body, rig.world, BIND_INV, GARGOYLE_BONES.count, 0, 0, rig.eyes, 0);
    const bs = rig.bounds();
    this.mesh.boundingSphere!.center.set(bs.x, bs.y, bs.z);
    this.mesh.boundingSphere!.radius = bs.r;
  }

  /** During the start-up warm-up: shrunk to a speck. */
  warm(x: number, y: number, z: number): void { warmBody(this.body, GARGOYLE_BONES.count, x, y, z); }

  hide(): void { this.mesh.visible = false; }
}
