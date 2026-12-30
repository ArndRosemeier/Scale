/**
 * Rigid-bone rigs (the mech, the roc, the gargoyle): bone frames as column-major 4×4 matrices in one
 * Float32Array (`world`, 16 floats a bone), each bone its parent's frame × its joint offset × a turn.
 * The bind pose is the bones' positions (translations only).
 */
import * as THREE from 'three';

export type V3 = [number, number, number];
export interface BoneDef { parent: number; off: V3 }
export interface P3 { x: number; y: number; z: number }

const _m = new THREE.Matrix4(), _l = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _p = new THREE.Vector3(), _s = new THREE.Vector3();

/** Bone b's frame into `world`: its parent's (or `root`) × offset × turn (Euler YZX, rad) × scale. */
export function poseBone(world: Float32Array, def: readonly BoneDef[], b: number, root: THREE.Matrix4 | null, rx: number, ry: number, rz: number, sx = 1, sy = 1, sz = 1): void {
  const d = def[b];
  if (root) _m.copy(root);
  else _m.fromArray(world, d.parent * 16);
  _e.set(rx, ry, rz, 'YZX');
  _q.setFromEuler(_e);
  _l.compose(_p.set(d.off[0], d.off[1], d.off[2]), _q, _s.set(sx, sy, sz));
  _m.multiply(_l).toArray(world, b * 16);
}

/** World position of a point given in bone b's bind space (bind coordinates; `bindAt` = the bone's bind position). */
export function framePoint(world: Float32Array, b: number, bindAt: readonly number[], bx: number, by: number, bz: number, out: P3): P3 {
  _m.fromArray(world, b * 16);
  const v = _p.set(bx - bindAt[0], by - bindAt[1], bz - bindAt[2]).applyMatrix4(_m);
  out.x = v.x; out.y = v.y; out.z = v.z;
  return out;
}

/** Joint position of bone b (world). */
export function frameJoint(world: Float32Array, b: number, out: P3): P3 {
  const k = b * 16;
  out.x = world[k + 12]; out.y = world[k + 13]; out.z = world[k + 14];
  return out;
}
