/**
 * Police stations and hospitals in the game (docs/CITY_PLAN.md arc A): the buildings
 * plan/services.ts picked, as places (hospitals: on the map, the injured can be carried to the door,
 * Rescues; the revival ward's building, Defeat; fire stations: on the map, engines leave from them). Known for the loaded part of the city only (like the arcades): the ones around the
 * hero are on the map, stolen goods can be handed in at the door (CrimeSystem), and patrol cars
 * answering a call leave from the nearest one (Police). The board over the door is future/Signs;
 * the patrol cars at the kerb are Game.addParked. A station inside the lawless district (game/lawless)
 * is shut while its block is held: not on the map, no hand-in, no cars from it.
 */
import type { Game } from '../Game';
import type { BuildingRef } from '../../world/WorldIndex';
import type { MapMarker } from '../../ui/map/GameMap';
import { doorOf } from '../../build/buildingLayout';
import { frontOf, hospitalName } from '../../plan/services';

export interface Station {
  ref: BuildingRef;
  /** On the pavement in front of the door, and the way the front faces. */
  x: number; z: number;
  nx: number; nz: number;
}

/** How far around the hero stations are known, and how near the door counts as "at the station". */
export const STATIONS = { r: 1500, reach: 6, every: 1.5 };

/** The spot in front of a station building's door. */
export function stationDoor(ref: Pick<BuildingRef, 'desc'>): { x: number; z: number; nx: number; nz: number } {
  const f = frontOf(ref.desc), d = doorOf(ref.desc);
  return { x: d.x + f.nx * 1.8, z: d.z + f.nz * 1.8, nx: f.nx, nz: f.nz };
}

export class Stations {
  /** Police stations (open ones). */
  list: Station[] = [];
  /** Hospitals standing in the loaded part of the city. */
  hospitals: Station[] = [];
  /** Fire stations standing in the loaded part of the city. */
  fire: Station[] = [];
  private t = 0;
  private markKey = '';
  private hospKey = '';
  private fireKey = '';

  constructor(private g: Game) {}

  update(dt: number): void {
    this.t -= dt;
    if (this.t > 0) return;
    this.t = STATIONS.every;
    const p = this.g.player.pos, R = STATIONS.r;
    // (One look-up for all three kinds: it returns every loaded house within 1.5 km.)
    const around = this.g.world.buildingsIn(p.x - R, p.z - R, p.x + R, p.z + R);
    this.list = around
      .filter((b) => b.alive && b.desc.service === 'police')
      .map((ref) => ({ ref, ...stationDoor(ref) }))
      // A station in a block the lawless district holds stands empty until the block is free.
      .filter((s) => !this.g.city?.lawless.heldAt(s.x, s.z));
    this.hospitals = around
      .filter((b) => b.alive && b.desc.service === 'hospital')
      .map((ref) => ({ ref, ...stationDoor(ref) }));
    const hk = this.hospitals.map((s) => `${s.x.toFixed(0)},${s.z.toFixed(0)}`).join(';');
    if (hk !== this.hospKey) {
      this.hospKey = hk;
      const name = hospitalName(this.g.settings.seed);
      this.g.map.setMarkers('hospital', this.hospitals.map((s): MapMarker => ({ x: s.x, z: s.z, color: '#ff5a5f', kind: 'badge', glyph: 'H', place: true, title: `${name} — the injured can be carried to the door (E)` })));
    }
    this.fire = around
      .filter((b) => b.alive && b.desc.service === 'fire')
      .map((ref) => ({ ref, ...stationDoor(ref) }));
    const fk = this.fire.map((s) => `${s.x.toFixed(0)},${s.z.toFixed(0)}`).join(';');
    if (fk !== this.fireKey) {
      this.fireKey = fk;
      this.g.map.setMarkers('fire', this.fire.map((s): MapMarker => ({ x: s.x, z: s.z, color: '#ff8a3d', kind: 'badge', glyph: 'F', place: true, title: 'Fire station — the engines leave from here' })));
    }
    const key = this.list.map((s) => `${s.x.toFixed(0)},${s.z.toFixed(0)}`).join(';');
    if (key === this.markKey) return;
    this.markKey = key;
    this.g.map.setMarkers('police', this.list.map((s): MapMarker => ({ x: s.x, z: s.z, color: '#4f8dff', kind: 'badge', glyph: 'P', place: true, title: 'Police station — stolen goods can be handed in at the door (E)' })));
  }

  /** The nearest standing station within r of (x, z), or null. */
  nearest(x: number, z: number, r = Infinity): Station | null {
    let best: Station | null = null, bd = r;
    for (const s of this.list) {
      if (!s.ref.alive) continue;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  /** The nearest standing hospital within r of (x, z), or null. */
  hospital(x: number, z: number, r = Infinity): Station | null {
    let best: Station | null = null, bd = r;
    for (const s of this.hospitals) {
      if (!s.ref.alive) continue;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  /**
   * Where an engine or ambulance called to (tx, tz) starts: the door of the nearest fire station /
   * hospital within r that is not right there and not in the hero's view; null: from anywhere.
   */
  depart(kind: 'fire' | 'hospital', tx: number, tz: number, r = 700): { x: number; z: number } | null {
    const P = this.g.player.pos;
    let best: Station | null = null, bd = r;
    for (const s of kind === 'fire' ? this.fire : this.hospitals) {
      if (!s.ref.alive) continue;
      const d = Math.hypot(s.x - tx, s.z - tz);
      if (d < 60 || d >= bd) continue;
      if (Math.hypot(s.x - P.x, s.z - P.z) < 200 && this.g.crime?.visible(s.x, 1, s.z)) continue;
      bd = d; best = s;
    }
    return best;
  }

  /** Is (x, z) at a station's door? */
  at(x: number, z: number): Station | null { return this.nearest(x, z, STATIONS.reach); }
}
