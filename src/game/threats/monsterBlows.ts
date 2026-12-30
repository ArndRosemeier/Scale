/**
 * A big monster's blows on people and on the hero (docs/CONVENTIONS.md "Threats"). The tree, Strider,
 * worm, leviathan, mech and roc each used to carry their own copies of these; one drifted (the tree
 * forgot the size rule). Every big monster goes through here, so they agree on who a blow reaches and
 * how hard it lands.
 */
import type { Game } from '../Game';
import { PState, type PedAgent } from '../../sim/Pedestrians';
import { dealtBy } from '../../shared/status';
import type { Vehicle } from '../../sim/Traffic';
import type { Drone } from '../../future/Drones';
import type { AirProvider, AirTarget } from './Strider';

/** What a big monster keeps that its blows count into. */
export interface BigMonster {
  readonly height: number;
  /** People it has hurt (the threat's tally). */
  hurt: number;
  readonly stats: { knocked: number; playerHits: number };
}

/**
 * Knock one person down for a threat and book it on the ledger as the threat's (`power`: its ledger
 * name, 'strider', 'brood', a robot's kind …). `fx, fz`: where the push comes from; `atY`: the blow's
 * height (feet, ground or the limb). Nobody indoors, already down or on the other side of the street
 * (a sewer worker under a stomp) is knocked. Returns whether the person went down.
 */
export function threatKnock(g: Game, power: string, a: PedAgent, fx: number, fz: number, force: number, atY: number): boolean {
  if (a.inside || a.state === PState.Down) return false;
  if (!g.underground.sameSide(a.x, atY, a.z, a.x, a.y, a.z)) return false;
  g.reactions.knockDown(a, fx, fz, force, 'threat');
  g.consequences.record(power, 'person', 'knockdown', a.x, a.z, a, 'threat');
  return true;
}

/** threatKnock for a big monster: a shrunk monster pushes softer (dealtBy), and it counts the hurt. */
export function monsterKnock(g: Game, m: BigMonster, power: string, a: PedAgent, fx: number, fz: number, force: number, atY: number): boolean {
  if (!threatKnock(g, power, a, fx, fz, force * dealtBy(m), atY)) return false;
  m.hurt++;
  m.stats.knocked++;
  return true;
}

/** Everyone within `r` (2D) of a blow at (x, y, z), no more than `dy` above or below it, pushed away from it. */
export function monsterKnockAround(g: Game, m: BigMonster, power: string, x: number, y: number, z: number, r: number, force: number, dy = Infinity): void {
  for (const a of g.peds.neighbours(x, z, r, [])) if (Math.abs(a.y - y) < dy) monsterKnock(g, m, power, a, x, z, force, y);
}

/** How a blow on the hero feels: how long a thrown hero stays down, how hard the camera shakes. */
export interface HeroBlowFeel { down: number; shake: number }

/**
 * Hurt and throw the hero. Damage is as for a 1.8 m body (the k³ cancels PlayerHealth's size rule), then
 * scaled by how big the monster is against the hero: a giant hero shrugs off more and only staggers,
 * small heroes fly. From (fromX, fromZ, fromY): where the blow comes from (PlayerHealth refuses blows
 * from the other side of the street).
 */
export function monsterHitsHero(g: Game, m: BigMonster, dmg: number, fromX: number, fromZ: number, fromY: number, fling: number, feel: HeroBlowFeel): void {
  const p = g.player, health = g.crime.health;
  const k3 = p.k ** 3, rel = Math.min(1, Math.pow(m.height / Math.max(1, p.height), 0.8));
  const d = health.damage(dmg * k3 * Math.max(0.15, rel) * dealtBy(m), 'monster', fromX, fromZ, fromY);
  m.stats.playerHits++;
  if (d <= 0 && !health.invulnerable) return;
  const dx = p.pos.x - fromX, dz = p.pos.z - fromZ, l = Math.hypot(dx, dz) || 1, f = fling * rel;
  if (f > 2 && !p.flying) {
    p.vel.x += (dx / l) * f; p.vel.z += (dz / l) * f; p.vel.y = Math.max(p.vel.y, f * 0.45);
    p.grounded = false;
    if (rel > 0.5) p.downT = Math.max(p.downT, feel.down);
  }
  g.camRig.addShake(feel.shake);
}

/** A blow's damage at 2D distance `d` from its centre: full at the centre, about half at the rim (`r` plus the hero's radius). */
export function nearFalloff(d: number, r: number, heroRadius: number): number {
  return 1 - (d / (r + heroRadius + 1)) * 0.5;
}

/**
 * A blow centred at (x, y, z) with reach `r`: hurts the hero if within reach (2D, and vertically within
 * `r` plus the hero's height of their middle), weaker toward the rim.
 */
export function monsterHitsHeroNear(g: Game, m: BigMonster, x: number, y: number, z: number, r: number, dmg: number, fling: number, feel: HeroBlowFeel): void {
  const p = g.player;
  const d = Math.hypot(p.pos.x - x, p.pos.z - z);
  if (d > r + p.radius || Math.abs(p.pos.y + p.height * 0.4 - y) > r + p.height) return;
  monsterHitsHero(g, m, dmg * nearFalloff(d, r, p.radius), x, z, y, fling, feel);
}

/**
 * A big monster wrecks a car: off the road, flung by `jx, jy, jz` (softer from a shrunk monster),
 * booked on the ledger as the threat's (`power`) and counted in its `wrecked` tally. `lift`: how far
 * above the car's position the wreck starts (it clears the road).
 */
export function monsterWreck(g: Game, m: { readonly stats: { wrecked: number } }, power: string, v: Vehicle, lift: number, jx: number, jy: number, jz: number): void {
  const k = dealtBy(m);
  g.traffic.wreckIt(v);
  g.vehicles.makeWreck(v, v.x, v.y + lift, v.z, jx * k, jy * k, jz * k);
  g.consequences.record(power, 'car', 'wreck', v.x, v.z, v, 'threat');
  m.stats.wrecked++;
}

/** A police drone on patrol as something a monster can swat out of the air. */
export function droneTarget(g: Game, d: Drone): AirTarget {
  return { x: d.x, y: d.y, z: d.z, swat: (jx, jy, jz) => g.future.drones.knock(d, jx, jy, jz) };
}

/**
 * The nearest flying thing within `r` of a point that a big monster can swat: drones on patrol first,
 * then whatever its `providers` (the army's aircraft) offer.
 */
export function airNear(g: Game, providers: readonly AirProvider[], x: number, y: number, z: number, r: number): AirTarget | null {
  for (const d of g.future.drones.list) {
    if (!d.alive || d.state !== 0) continue;
    if (Math.hypot(d.x - x, d.y - y, d.z - z) < r) return droneTarget(g, d);
  }
  for (const prov of providers) { const a = prov(x, y, z, r); if (a.length) return a[0]; }
  return null;
}
