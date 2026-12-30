/**
 * The Roc's skinned body on screen: the roc skin (`rocSkin.ts`) as a small THREE.SkinnedMesh pool
 * (a live roc, one lying dead, an omen's fly-over) in the creatures' ONE shared material
 * (`CreatureMesh`), so it compiles no program of its own. Bone matrices are the rig's frames × the
 * inverse bind translations; bone 0 carries the glows (the eyes on the `eyes` channel). Culled
 * against a sphere round the capsules; never ray-cast. A speck is drawn during the start-up warm-up.
 */
import { SkinnedPool, translationBindInv } from '../rig/skinnedBody';
import { buildRocSkin } from './rocSkin';
import { RocRig, ROC_BONES, ROC_BIND } from './rocRig';
import type * as THREE from 'three';

const BIND_INV = translationBindInv(ROC_BIND);

export class RocMesh extends SkinnedPool {
  constructor(material: THREE.Material, count = 2) {
    super(material, buildRocSkin(), ROC_BONES.count, count, 'roc');
  }

  /** Pose a roc (its rig placed this frame); 0 when no body is free. Glows: the eyes. */
  draw(rig: RocRig): number {
    return this.posed(rig.world, BIND_INV, 0, 0, rig.eyes, 0, rig.caps, 4 * rig.scale);
  }
}
