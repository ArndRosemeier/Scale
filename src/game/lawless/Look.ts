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
import { oilDrum, fireDrum, tyreStack, pallet, junkWall, boards } from '../../props/lawless';
import { buildingBase, doorBayOf } from '../../build/buildingLayout';
import type { BuildingDesc } from '../../plan/building';
import { barrier } from '../../props/aftermath';
import { lightPool } from '../../render/lightPool';
import { makeInstBatch, type InstBatch } from '../../render/geoInstances';
import { G } from '../../render/materials/globals';
import { hash32, hashToFloat } from '../../core/rng';
import { pointInPoly } from '../../core/geom2';
import { planDressing, type DressItem, type Dressing } from './dressing';

type BatchKind = 'wreck0' | 'wreck1' | 'wreck2' | 'junk' | 'drum' | 'fire' | 'tyres' | 'pallet' | 'policeCar' | 'wheel' | 'barrier' | 'board';
/** How far a tag stands off the footprint's edge (the wall's face is a little outside it). */
const TAG_LIFT = 0.1;

interface Front { ax: number; az: number; ux: number; uz: number; nx: number; nz: number; bays: number; bayW: number; door: number; dx: number; dz: number; y0: number }
const WRECKS: [VehicleKind, number][] = [['sedan', 0], ['hatch', 1], ['van', 0]];
const CAP: Record<BatchKind, number> = { wreck0: 300, wreck1: 300, wreck2: 240, junk: 260, drum: 160, fire: 200, tyres: 300, pallet: 200, policeCar: 8, wheel: 32, barrier: 16, board: 3000 };

/** Share of the lamps inside that are dead, and of the walks into or out of the district not made. */
export const LOOK = {
  deadLamps: 0.75, fewerWalks: 0.75, fireLights: 3, fireRange: 60,
  /** Parked cars inside: this share is gone, and of those this share stands there burnt out. */
  parkedGone: 0.8, parkedBurnt: 0.12,
  /** Shops boarded up, and of a boarded shop's windows the share that is covered. */
  shopsBoarded: 0.85, windowsBoarded: 0.8,
  /** Tags per door of a house without a shop (either side), and the most tags drawn. */
  tagChance: 0.7, maxTags: 4000,
  /** Houses measured for the first time per planning pass (each costs a terrain and a ground query). */
  frontsPerPass: 50,
};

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
  private plan: Dressing = { items: [], inside: new Set(), stats: { barricades: 0, wrecks: 0, fires: 0, checkpoints: 0 }, gates: [] };
  private solids: Obstacle[] = [];
  private grid = new Map<number, Obstacle[]>();
  private fires: { x: number; y: number; z: number; seed: number }[] = [];
  /** The barricades' walking gaps (lookouts stand there: Lawless.crews). */
  get gates(): Dressing['gates'] { return this.plan.gates; }
  /** The checkpoints' patrol cars (officers stand by them: lawless/Extras). */
  get checkpoints(): { x: number; z: number; yaw: number }[] { return this.plan.items.filter((t) => t.kind === 'policeCar'); }
  /** The fire drums standing now (the crews gather at them: Lawless.crews). */
  get fireSpots(): readonly { x: number; y: number; z: number; seed: number }[] { return this.fires; }
  private netVer = -1;
  private sig = '';
  private more = false;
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
    add('board', boards(), false);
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
    // (The services' own cars at their stations stay.)
    g.parkedHide = (v) => {
      // (Asked for every parked car whenever a block comes or goes: answered once per car and plan.)
      let h = this.hid.get(v);
      if (h === undefined) { h = v.kind !== 'police' && v.kind !== 'firetruck' && v.kind !== 'ambulance' && this.held(v.x, v.z) && hashToFloat(hash32(v.id ^ 0x51ed)) < LOOK.parkedGone; this.hid.set(v, h); }
      return h;
    };
    this.group.add(this.tagGroup);
    g.peds.thin = (seed, ax, az, bx, bz) => (this.held(ax, az) || this.held(bx, bz)) && hashToFloat(hash32(seed ^ 0x1a77)) < LOOK.fewerWalks;
  }

  /** What the plan is made from: the loaded blocks in and round the district (a far block coming or going is nothing to it). */
  private inputs(): string {
    const g = this.g, Z = g.city?.lawless.zone;
    if (!Z) return '';
    if (!this.watched) {
      // The district's blocks and the ones that touch them (their streets end at its barricades).
      const W = this.watched = new Set<number>(), C = g.macro.cells;
      for (const i of Z.cells) {
        W.add(i);
        for (let k = 0; k < C.length; k++) if (Math.hypot(C[k].centroid[0] - C[i].centroid[0], C[k].centroid[1] - C[i].centroid[1]) < C[k].radius + C[i].radius + 20) W.add(k);
      }
    }
    // (Order-free: the same blocks give the same answer however they came.)
    let n = 0, sum = 0;
    for (const c of g.streamer.cells.values()) if (c.status === 'ready' && this.watched.has(c.id)) { n++; sum += (c.id + 1) * (c.id + 7); }
    return `${n}:${sum}`;
  }
  private watched: Set<number> | null = null;

  /** A block was freed (or a save loaded): plan again. */
  invalidate(zone = false): void { this.dirty = true; this.hid = new WeakMap(); if (zone) this.watched = null; }
  private hid = new WeakMap<object, boolean>();

  get stats(): Dressing['stats'] & { items: number; solids: number; insideEdges: number; boards: number; tags: number } {
    return { ...this.plan.stats, items: this.plan.items.length, solids: this.solids.length, insideEdges: this.plan.inside.size, boards: this.boardCount, tags: this.tagCount };
  }

  update(dt: number): void {
    const g = this.g;
    this.wait -= dt;
    // (More houses to measure: only the houses again, not the whole plan.)
    if (this.more && this.wait <= 0 && !this.dirty) { this.wait = 0.4; this.more = false; this.houses(); }
    if ((this.dirty || g.net.version !== this.netVer) && this.wait <= 0) {
      this.wait = 1.5;
      this.netVer = g.net.version;
      // (The road graph's version moves for many reasons: plan again only when what the plan is
      // made from has changed: the blocks loaded in and round the district, or a block freed.)
      const sig = this.inputs();
      if (this.dirty || sig !== this.sig) {
        this.dirty = false;
        this.sig = sig;
        this.rebuild();
      }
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
    this.kerbs();
    this.houses();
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

  /** The kerbs: most parked cars inside are gone, and some of those stand there burnt out. */
  private kerbs(): void {
    const g = this.g;
    g.relistParked();
    for (const list of g.parkedPlanned) for (const v of list) {
      if (!g.parkedHide?.(v) || hashToFloat(hash32(v.id ^ 0x7b1)) >= LOOK.parkedBurnt) continue;
      // (Traffic.settle put the car's yaw in the vehicle convention; the dressing's is the same.)
      this.place({ kind: 'wreck', x: v.x, z: v.z, yaw: v.yaw, seed: hash32(v.id), hx: 0.9, hz: 2.2, h: 1.3 });
    }
  }

  private fronts = new WeakMap<object, Front | null>();

  /** A house's street front: its door, its bays and which way is out (null: no front to dress). */
  private frontOf(d: BuildingDesc): Front | null {
    if (d.floors <= 0) return null;
    const g = this.g, p = d.poly, n = p.length >> 1, i = d.front % n, j = (i + 1) % n;
    const ax = p[i * 2], az = p[i * 2 + 1], ex = p[j * 2] - ax, ez = p[j * 2 + 1] - az;
    const len = Math.hypot(ex, ez);
    if (len < 3) return null;
    const ux = ex / len, uz = ez / len;
    // (Footprints wind either way: out is the side of the front edge that is not the house.)
    const flip = pointInPoly(p, ax + ex * 0.5 + uz * 0.4, az + ez * 0.5 - ux * 0.4) ? -1 : 1;
    const nx = uz * flip, nz = -ux * flip;
    const bays = Math.max(1, Math.round(len / d.bay)), bayW = len / bays, door = doorBayOf(d.seed, bays);
    const dx = ax + ux * (door + 0.5) * bayW, dz = az + uz * (door + 0.5) * bayW;
    if (!g.world.standable(dx + nx * 3, dz + nz * 3)) return null;
    return { ax, az, ux, uz, nx, nz, bays, bayW, door, dx, dz, y0: buildingBase(d, g.terrain).base };
  }

  private tagGroup = new THREE.Group();
  private tagCount = 0;
  private boardCount = 0;

  /**
   * The houses: shop windows boarded up, and the ruling group's tags beside the doors of the rest
   * (the tags' own shared material, factions/Graffiti: three merged meshes, no new shader).
   */
  private houses(): void {
    const g = this.g, L = g.city?.lawless, Z = L?.zone;
    for (const m of this.tagMeshes) if (m) m.visible = false;
    this.tagCount = this.boardCount = 0;
    const B = this.batches.get('board')!;
    B.n = 0;
    B.mesh.setCount(0);
    if (!Z || !L) return;
    let R = 0;
    for (const i of Z.cells) R = Math.max(R, Math.hypot(g.macro.cells[i].centroid[0] - Z.x, g.macro.cells[i].centroid[1] - Z.z) + g.macro.cells[i].radius);
    const f = L.rulerFaction, graffiti = g.crime?.graffiti;
    const quads: number[][] = [[], [], []];
    let budget = LOOK.frontsPerPass;
    for (const b of g.world.buildingsIn(Z.x - R, Z.z - R, Z.x + R, Z.z + R)) {
      const d = b.desc;
      if (!b.alive) continue;
      // (Measured once per house: the look is planned again whenever a block streams in.)
      let F = this.fronts.get(b);
      if (F === undefined) {
        // (A few hundred at a time: a district that loads at once fills in over some seconds.)
        if (budget-- <= 0) { this.more = true; continue; }
        F = this.frontOf(d); this.fronts.set(b, F);
      }
      if (!F || !this.held(F.dx + F.nx * 2, F.dz + F.nz * 2)) continue;
      const { ax, az, ux, uz, nx, nz, bays, bayW, door, dx, dz, y0 } = F;
      const u = (k: number) => hashToFloat(hash32(d.seed + k * 7919));
      if (d.shopfront || d.use === 'retail') {
        // (Places to eat keep their windows: their terraces are still out.)
        if (d.eatery || u(1) >= LOOK.shopsBoarded) continue;
        const yaw = Math.atan2(nx, nz);
        for (let k = 0; k < bays && B.n < B.cap; k++) {
          if (k === door || u(10 + k) >= LOOK.windowsBoarded) continue;
          const cx = ax + ux * (k + 0.5) * bayW + nx * 0.1, cz = az + uz * (k + 0.5) * bayW + nz * 0.1;
          _q.setFromEuler(_e.set(0, yaw, (u(40 + k) - 0.5) * 0.02, 'YXZ'));
          _m.compose(_p.set(cx, y0 + 0.2, cz), _q, _s.set(bayW - 0.12, Math.max(0.8, (d.groundH - 0.75) / 2.5), 1));
          B.mesh.setMatrixAt(B.n, _m);
          const w = 0.74 + 0.14 * u(70 + k);
          B.paint.setXYZ(B.n, w, w * 0.8, w * 0.52);
          B.state.setXYZW(B.n, 0, 0, 0, u(90 + k) * 0.5);
          B.n++; this.boardCount++;
        }
      } else if (f && graffiti && bays >= 2) {
        // On the piers either side of the door's bay, big and overlapping: nobody paints them over.
        for (const side of [-1, 1]) {
          if (u(side + 3) >= LOOK.tagChance || this.tagCount >= LOOK.maxTags) continue;
          const off = side * bayW * 0.5, s = 1 + 0.7 * u(side + 6);
          const cx = dx + ux * off + nx * TAG_LIFT, cz = dz + uz * off + nz * TAG_LIFT, cy = y0 + 1.1 + 0.5 * u(side + 8);
          const hw = 0.72 * s, hh = 0.45 * s, tx = nz * hw, tz = -nx * hw;
          quads[Math.floor(u(side + 12) * 3) % 3].push(cx - tx, cy - hh, cz - tz, cx + tx, cy - hh, cz + tz, cx + tx, cy + hh, cz + tz, cx - tx, cy + hh, cz - tz, nx, nz);
          this.tagCount++;
        }
      }
    }
    B.mesh.setCount(B.n);
    if (B.n) for (const A of [B.paint, B.state]) { A.clearUpdateRanges(); A.addUpdateRange(0, B.n * A.itemSize); A.needsUpdate = true; }
    if (!f || !graffiti) return;
    quads.forEach((Q, v) => {
      // (The three meshes are made once and refilled: a new mesh would be a new shader build on WebGPU.)
      let m = this.tagMeshes[v];
      if (!m) {
        const cap = LOOK.maxTags, geo = new THREE.BufferGeometry(), uv = new Float32Array(cap * 8), idx = new Uint32Array(cap * 6);
        for (let q = 0; q < cap; q++) { uv.set([0, 0, 1, 0, 1, 1, 0, 1], q * 8); idx.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6); }
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(cap * 12), 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(cap * 12), 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
        m = this.tagMeshes[v] = new THREE.Mesh(geo, graffiti.tagMaterial(f, v));
        m.renderOrder = 2;
        m.frustumCulled = false;
        m.name = 'lawless:tags';
        this.tagGroup.add(m);
      }
      const k = Math.min(LOOK.maxTags, Q.length / 14), P = m.geometry.getAttribute('position') as THREE.BufferAttribute, N = m.geometry.getAttribute('normal') as THREE.BufferAttribute;
      const pos = P.array as Float32Array, nor = N.array as Float32Array;
      for (let q = 0; q < k; q++) for (let c = 0; c < 4; c++) {
        const o = q * 12 + c * 3, i = q * 14 + c * 3;
        pos[o] = Q[i]; pos[o + 1] = Q[i + 1]; pos[o + 2] = Q[i + 2];
        nor[o] = Q[q * 14 + 12]; nor[o + 1] = 0; nor[o + 2] = Q[q * 14 + 13];
      }
      for (const A of [P, N]) { A.clearUpdateRanges(); A.addUpdateRange(0, k * 12); A.needsUpdate = true; }
      m.geometry.setDrawRange(0, k * 6);
      m.visible = k > 0;
    });
  }
  private tagMeshes: THREE.Mesh[] = [];
}
