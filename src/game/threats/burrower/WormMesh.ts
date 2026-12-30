/**
 * The Burrower's skinned body on screen: the worm skin (`wormSkin.ts`) as THREE.SkinnedMesh pool
 * (a live worm and one lying dead), in the creatures' ONE shared material (`CreatureMesh`: dark
 * hide, the scale texture, emissive from the glow mask), so it compiles no program of its own. Bone
 * matrices are written straight from the rig (frames × the inverse bind frames); bone 0 carries the
 * glows as the material reads them: the flank pits on the `ridge` channel (blue-white, a wave from
 * the tail to the head), the gullet on the `eyes` channel (amber). Culled against a sphere round the
 * body's capsules; never ray-cast. A speck is drawn during the start-up warm-up.
 */
import * as THREE from 'three';
import { SkinnedPool } from '../rig/skinnedBody';
import { buildWormSkin } from './wormSkin';
import { WormRig, WORM_BONES } from './wormRig';

export class WormMesh extends SkinnedPool {
  private bindInv: THREE.Matrix4[] = [];
  private frames = new Float32Array(WORM_BONES.count * 16);

  /** `tint`: the hide's vertex colours scaled per channel (the Leviathan's sea-green; same program). */
  constructor(material: THREE.Material, count = 2, tint?: [number, number, number], name = 'burrower') {
    const sk = buildWormSkin();
    if (tint) for (let i = 0; i < sk.color.length; i++) sk.color[i] *= tint[i % 3];
    super(material, sk, WORM_BONES.count, count, name);
    const bind = WormRig.bindFrames();
    for (let b = 0; b < WORM_BONES.count; b++) this.bindInv.push(b === 0 ? new THREE.Matrix4() : new THREE.Matrix4().fromArray(bind, b * 16).invert());
  }

  /** Pose a worm (its rig placed this frame); 0 when no body is free. Glows: the flank pits (ridge), the gullet (eyes), wet. */
  draw(rig: WormRig, wet = 0): number {
    if (this.full) return 0;
    rig.frames(this.frames);
    return this.posed(this.frames, this.bindInv, rig.pits, 0, rig.maw, wet, rig.caps, 8 * rig.scale);
  }
}
