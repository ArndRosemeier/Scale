/**
 * The lawless district's look in the world (docs/LAWLESS_PLAN.md step 2): what lawless/dressing.ts
 * plans, drawn and made solid, and the streets kept empty.
 *
 *   props     one instanced mesh per model in the shared vehicle material (no new program):
 *             burnt-out cars (the car bodies themselves, charred, on their rims), barricade
 *             pieces, drums, fire drums, tyres, pallets, and the checkpoints' patrol cars and barriers
 *   fires     the nearest fire drums borrow a point light from the pool at night (render/lightPool)
 *   solid     everything but the smallest junk is an obstacle for the player (Collision providers)
 *   traffic   no cars on the streets inside (RoadNet.noCars); most walks into or out of it are
 *             not made (Pedestrians.thin)
 *   lamps     most street lamps inside are dead
 *
 * Rebuilt when the road graph changes (blocks streaming in) or a block is freed.
 */
import * as THREE from 'three';
import type { Game } from '../Game';
import type { Obstacle } from '../../world/Collision';
import { createInstancedVehicleGeometry, vehicleModel, type VehicleKind } from '../../props/vehicles';
import { oilDrum, fireDrum, tyreStack, pallet, junkWall } from '../../props/lawless';
import { barrier } from '../../props/aftermath';
import { lightPool } from '../../render/lightPool';
import { makeInstBatch, type InstBatch } from '../../render/geoInstances';
import { G } from '../../render/materials/globals';
import { hash32, hashToFloat } from '../../core/rng';
import { planDressing, type DressItem, type Dressing } from './dressing';

type BatchKind = 'wreck0' | 'wreck1' | 'wreck2' | 'junk' | 'drum' | 'fire' | 'tyres' | 'pallet' | 'policeCar' | 'wheel' | 'barrier';
const WRECKS: [VehicleKind, number][] = [['sedan', 0], ['hatch', 1], ['van', 0]];
const CAP: Record<BatchKind, number> = { wreck0: 160, wreck1: 160, wreck2: 120, junk: 260, drum: 160, fire: 200, tyres: 300, pallet: 200, policeCar: 8, wheel: 32, barrier: 16 };

/** Share of the lamps inside that are dead, and of the walks into or out of the district not made. */
export const LOOK = { deadLamps: 0.75, fewerWalks: 0.75, fireLights: 3, fireRange: 60 };

interface Batch { mesh: InstBatch; paint: THREE.InstancedBufferAttribute; state: THREE.InstancedBufferAttribute; n: number; cap: number }

const _m = new THREE.Matrix4(), _wm = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler();

/**
 * A car body burnt out: paint and trim matte (the paint colour, scorched), the windows empty
 * holes, lamps and plate dead. Only the parts change, so it stays in the shared material.
 */
function burnt(body: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = body.clone();
  const a = (g.getAttribute('aPart') as THREE.BufferAttribute).clone();
  const MAP: Record<number, number> = { 0: 17, 13: 17, 14: 17, 2: 17, 15: 17, 9: 17, 1: 10, 7: 10, 5: 4, 6: 4, 8: 4, 11: 4, 12: 4, 16: 4 };
  for (let i = 0; i < a.count; i++) { const p = Math.round(a.getX(i)); if (p in MAP) a.setX(i, MAP[p]); }
  g.setAttribute('aPart', a);
  return g;
}

export class LawlessLook {
  readonly group = new THREE.Group();
  private batches = new Map<BatchKind, Batch>();
  private plan: Dressing = { items: [], inside: new Set(), stats: { barricades: 0, wrecks: 0, fires: 0, checkpoints: 0 } };
  private solids: Obstacle[] = [];
  private grid = new Map<number, Obstacle[]>();
  private fires: { x: number; y: number; z: number; seed: number }[] = [];
  private netVer = -1;
  private dirty = true;
  private wait = 0;

  constructor(private g: Game, private held: (x: number, z: number) => boolean) {
    this.group.name = 'lawlessLook';
    const mat = g.vehicles.material;
    const add = (k: BatchKind, geo: THREE.BufferGeometry, shadow = true) => {
      const ig = createInstancedVehicleGeometry(geo, CAP[k]);
      // (WebGPU: one shader build for all kinds, like the car batches; render/geoInstances.ts.)
      const batch = makeInstBatch(ig, mat, CAP[k]);
      const mesh = batch.object;
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.name = `lawless:${k}`;
      this.group.add(mesh);
      this.batches.set(k, { mesh: batch, paint: ig.getAttribute('iPaint') as THREE.InstancedBufferAttribute, state: ig.getAttribute('iState') as THREE.InstancedBufferAttribute, n: 0, cap: CAP[k] });
    };
    WRECKS.forEach(([kind, v], i) => add(`wreck${i}` as BatchKind, burnt(vehicleModel(kind, v).body)));
    add('junk', junkWall());
    add('drum', oilDrum());
    add('fire', fireDrum());
    add('tyres', tyreStack());
    add('pallet', pallet(), false);
    add('policeCar', vehicleModel('police', 0).body);
    add('wheel', vehicleModel('police', 0).wheel);
    add('barrier', barrier());
    g.renderer.scene.add(this.group);
    g.collision.obstacleProviders.push((x0, z0, x1, z1, out) => {
      if (!this.solids.length) return;
      // (A 16 m grid: the walkers of a whole street ask every frame. No solid is longer than 5 m.)
      for (let cx = Math.floor((x0 - 3) / 16); cx <= Math.floor((x1 + 3) / 16); cx++) for (let cz = Math.floor((z0 - 3) / 16); cz <= Math.floor((z1 + 3) / 16); cz++) {
        const l = this.grid.get(cx * 65536 + cz);
        if (!l) continue;
        for (const o of l) { const r = Math.max(o.hx, o.hz, o.r) + 0.2; if (o.x + r >= x0 && o.x - r <= x1 && o.z + r >= z0 && o.z - r <= z1) out(o); }
      }
    });
    g.net.noCars = (eid) => this.plan.inside.has(eid);
    g.peds.thin = (seed, ax, az, bx, bz) => (this.held(ax, az) || this.held(bx, bz)) && hashToFloat(hash32(seed ^ 0x1a77)) < LOOK.fewerWalks;
  }

  /** A block was freed (or a save loaded): plan again. */
  invalidate(): void { this.dirty = true; }

  get stats(): Dressing['stats'] & { items: number; solids: number; insideEdges: number } {
    return { ...this.plan.stats, items: this.plan.items.length, solids: this.solids.length, insideEdges: this.plan.inside.size };
  }

  update(dt: number): void {
    const g = this.g;
    this.wait -= dt;
    if ((this.dirty || g.net.version !== this.netVer) && this.wait <= 0) {
      this.wait = 1.5;
      this.dirty = false;
      this.netVer = g.net.version;
      this.rebuild();
    }
    // Fire light: the nearest drums, flickering, after dusk.
    const night = G.uNight.value;
    if (night > 0.15 && this.fires.length) {
      const cam = g.renderer.camera.position, t = performance.now() / 1000;
      let n = 0;
      for (const f of this.fires) {
        const d = Math.hypot(f.x - cam.x, f.z - cam.z);
        if (d > LOOK.fireRange) continue;
        const fl = 0.8 + 0.2 * Math.sin(t * 9 + f.seed) + 0.12 * Math.sin(t * 23.7 + f.seed * 1.7);
        lightPool.want(f.x, f.y + 1.25, f.z, 0xff8a3a, 5.5 * fl * Math.min(1, night * 1.6), 16, 1.6, 12);
        if (++n >= LOOK.fireLights * 3) break;
      }
    }
  }

  private rebuild(): void {
    const g = this.g, net = g.net;
    this.plan = planDressing(net.edges, net.nodes, this.held, g.settings.seed);
    for (const b of this.batches.values()) b.n = 0;
    this.solids = [];
    this.fires = [];
    for (const it of this.plan.items) this.place(it);
    for (const b of this.batches.values()) {
      b.mesh.setCount(b.n);
      if (!b.n) continue;
      for (const a of [b.paint, b.state]) { a.clearUpdateRanges(); a.addUpdateRange(0, b.n * a.itemSize); a.needsUpdate = true; }
    }
    this.grid.clear();
    for (const o of this.solids) { const k = Math.floor(o.x / 16) * 65536 + Math.floor(o.z / 16); const l = this.grid.get(k); if (l) l.push(o); else this.grid.set(k, [o]); }
    g.traffic.rerouteCuts();
    this.lamps();
  }

  private place(it: DressItem): void {
    const g = this.g;
    // Not on a bridge or a quay's edge (the ground there is the water's).
    if (g.world.wet(it.x, it.z, 4) || Number.isFinite(g.world.bridgeDeck(it.x, it.z))) return;
    const y = g.terrain.height(it.x, it.z) + g.world.surfaceOffset(it.x, it.z);
    const u = (k: number) => hashToFloat(hash32(it.seed + k * 7919));
    let kind: BatchKind, paint: [number, number, number], sink = 0, pitch = 0, roll = 0, lit = 0, blink = 0, dmg = 0, s = 1;
    switch (it.kind) {
      case 'wreck': {
        kind = `wreck${Math.floor(u(1) * WRECKS.length) % WRECKS.length}` as BatchKind;
        // Burnt to rust and soot, down on its rims, a little askew.
        const rust = u(2);
        paint = rust < 0.55 ? [0.05 + 0.04 * u(3), 0.045, 0.04] : [0.22 + 0.1 * u(3), 0.1 + 0.04 * u(4), 0.05];
        sink = 0.19; roll = (u(5) - 0.5) * 0.09; pitch = (u(6) - 0.5) * 0.05; dmg = 1;
        break;
      }
      case 'junk': kind = 'junk'; paint = [0.36 + 0.1 * u(1), 0.26 + 0.06 * u(2), 0.16]; break;
      case 'drum': kind = 'drum'; paint = u(1) < 0.5 ? [0.1, 0.16, 0.3] : u(1) < 0.8 ? [0.42, 0.13, 0.08] : [0.2, 0.2, 0.19]; roll = u(2) < 0.2 ? Math.PI / 2 : 0; sink = roll ? -0.29 : 0; break;
      case 'fire': kind = 'fire'; paint = [0.09, 0.075, 0.065]; lit = 1; break;
      case 'tyres': kind = 'tyres'; paint = [0.03, 0.03, 0.03]; break;
      case 'pallet': kind = 'pallet'; paint = [0.4 + 0.1 * u(1), 0.29, 0.17]; break;
      case 'policeCar': kind = 'policeCar'; paint = [0.93, 0.93, 0.95]; blink = 3; lit = 1; break;
      default: kind = 'barrier'; paint = [0.86, 0.12, 0.1]; blink = 2; s = 1;
    }
    const b = this.batches.get(kind)!;
    if (b.n >= b.cap) return;
    // (Car bodies are modelled wheels-off: the road is at y = 0 with the wheels on.)
    _q.setFromEuler(_e.set(pitch, it.yaw, roll, 'YXZ'));
    _m.compose(_p.set(it.x, y - sink, it.z), _q, _s.setScalar(s));
    b.mesh.setMatrixAt(b.n, _m);
    b.paint.setXYZ(b.n, paint[0], paint[1], paint[2]);
    b.state.setXYZW(b.n, lit, 0, blink, dmg);
    b.n++;
    if (it.kind === 'policeCar') {
      const w = this.batches.get('wheel')!;
      for (const [wx, wy, wz] of vehicleModel('police', 0).wheels) {
        if (w.n >= w.cap) break;
        _wm.compose(_p.set(wx, wy, wz), _q.identity(), _s.set(wx < 0 ? -1 : 1, 1, 1));
        w.mesh.setMatrixAt(w.n, _wm.premultiply(_m));
        w.paint.setXYZ(w.n, 0.2, 0.2, 0.2);
        w.state.setXYZW(w.n, 0, 0, 0, 0);
        w.n++;
      }
    }
    if (it.kind === 'fire') this.fires.push({ x: it.x, y, z: it.z, seed: it.seed % 1000 });
    if (it.h >= 0.8) {
      const cyl = it.kind === 'drum' || it.kind === 'fire' || it.kind === 'tyres';
      this.solids.push({ cyl, x: it.x, z: it.z, r: cyl ? it.hx : 0, hx: it.hx, hz: it.hz, ux: Math.cos(it.yaw), uz: -Math.sin(it.yaw), y0: y - 0.2, y1: y + it.h - sink });
    }
  }

  /** Most lamps inside are dead (seeded by their place); a freed block's lamps come back. */
  private lamps(): void {
    const g = this.g, Z = g.city?.lawless.zone;
    if (!Z || !g.props) return;
    let r = 0;
    for (const i of Z.cells) r = Math.max(r, Math.hypot(g.macro.cells[i].centroid[0] - Z.x, g.macro.cells[i].centroid[1] - Z.z) + g.macro.cells[i].radius);
    g.props.query(Z.x, Z.z, r, (p) => {
      if (!p.kind.includes('lamp') || p.broken) return;
      const dead = this.held(p.x, p.z) && hashToFloat(hash32(Math.round(p.x * 3) * 73856093 ^ Math.round(p.z * 3) * 19349663)) < LOOK.deadLamps;
      if (dead) { g.props.darken(p); this.deadLamps.add(p); }
      else if (this.deadLamps.has(p)) { g.props.relight(p); this.deadLamps.delete(p); }
    });
  }
  private deadLamps = new WeakSet<object>();
}
