/**
 * The giant mech's skinned body on screen: the mech skin (`mechSkin.ts`) as a small THREE.SkinnedMesh pool
 * (a live mech, a wreck lying in the street) in the creatures' ONE shared material (`CreatureMesh`),
 * so it compiles no program of its own. Bone matrices are the rig's frames × the inverse bind
 * translations; bone 0 carries the glows (the vents' heat on the `ridge` channel, the visor on `eyes`). Culled
 * against a sphere round the capsules; never ray-cast. A speck is drawn during the start-up warm-up.
 */
import { SkinnedPool, translationBindInv } from '../rig/skinnedBody';
import { buildMechSkin } from './mechSkin';
import { MechRig, MECH_BONES, MECH_BIND } from './mechRig';
import type * as THREE from 'three';

const BIND_INV = translationBindInv(MECH_BIND);

export class MechMesh extends SkinnedPool {
  constructor(material: THREE.Material, count = 2) {
    super(material, buildMechSkin(), MECH_BONES.count, count, 'mech');
  }

  /** Pose a mech (its rig placed this frame); 0 when no body is free. Glows: the vents' heat (ridge), the visor (eyes). */
  draw(rig: MechRig): number {
    return this.posed(rig.world, BIND_INV, rig.heat, 0, rig.visor, 0, rig.caps, 4 * rig.scale);
  }
}
