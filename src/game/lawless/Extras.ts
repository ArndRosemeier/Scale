/**
 * The people round the lawless district who are not the crews (docs/LAWLESS_PLAN.md step 3):
 *
 *   officers   two at each checkpoint's patrol car near the hero, on the free side, watching the
 *              district. They do not go in (that is the point of the district); they are from the
 *              front-line station (Lawless.frontLine).
 *   repairs    a freed block gets a repair crew for a game day: three people in high-vis hammering
 *              and sawing where the barricades and fires stood (the spots are kept when the block
 *              is freed, Lawless.freed).
 *
 * Posted out of sight near the hero, gone when the hero is far. Uses the crime layer's actor
 * budget (CrimeSystem.spawn). Not saved except the repair list (Lawless.save).
 */
import type { Game } from '../Game';
import type { PedAgent } from '../../sim/Pedestrians';
import { PState } from '../../sim/Pedestrians';
import { LAWLESS_OWNER, lookAt, play, setState, stand } from '../../sim/actors/Actor';
import { workerOutfit } from '../aftermath/Cleanup';
import { hash32 } from '../../core/rng';

export const EXTRAS = {
  /** Posted within this of the hero (and not nearer than `unseen` where the hero can see the spot); gone beyond `leave`. */
  near: 110, unseen: 45, leave: 170,
  /** People at a checkpoint / in a repair crew. */
  officers: 2, crew: 3,
  /** Game hours a freed block keeps its repair crew. */
  repairHours: 24,
};

export interface Repair { cell: number; until: number; spots: { x: number; z: number }[] }

interface Post { people: PedAgent[]; x: number; z: number; spent: boolean }

export class LawlessExtras {
  /** Freed blocks with a repair crew coming (saved by Lawless). */
  repairs: Repair[] = [];
  private posts = new Map<string, Post>();
  readonly stats = { officers: 0, crews: 0 };

  constructor(private g: Game, private heart: () => { x: number; z: number } | null) {}

  update(): void {
    const g = this.g, p = g.player.pos, h = g.sky.hoursAbs;
    const off = !g.crime || !!g.camRig?.underground || !!g.intro || g.crime.director?.setting === 'off';
    // Gone: far, the spot no longer there, or everyone of it down.
    const checkpoints = off ? [] : g.city?.lawless.look?.checkpoints ?? [];
    this.repairs = this.repairs.filter((r) => r.until > h);
    const live = new Set<string>();
    for (const c of checkpoints) live.add(`c${Math.round(c.x)},${Math.round(c.z)}`);
    for (const r of this.repairs) if (r.spots.length) live.add(`r${r.cell}`);
    for (const [k, P] of this.posts) {
      P.people = P.people.filter((a) => a.alive && a.actor && a.actor.owner === LAWLESS_OWNER);
      if (P.people.some((a) => a.state === PState.Down || a.actor?.state === 'down')) P.spent = true;
      const far = Math.hypot(P.x - p.x, P.z - p.z) > EXTRAS.leave;
      if (far || !live.has(k) || off) {
        for (const a of P.people) if (a.state !== PState.Down) a.alive = false;
        this.posts.delete(k);
      }
    }
    if (off) return;
    for (const c of checkpoints) {
      const k = `c${Math.round(c.x)},${Math.round(c.z)}`;
      if (this.posts.has(k) || !this.free(c.x, c.z)) continue;
      this.officersAt(k, c);
    }
    for (const r of this.repairs) {
      const k = `r${r.cell}`;
      if (this.posts.has(k)) continue;
      let best: { x: number; z: number } | null = null, bd = EXTRAS.near;
      for (const s of r.spots) { const d = Math.hypot(s.x - p.x, s.z - p.z); if (d < bd && this.free(s.x, s.z)) { best = s; bd = d; } }
      if (best) this.crewAt(k, best);
    }
    // At work: officers watch the district; the crews hammer and saw.
    for (const [k, P] of this.posts) {
      if (P.spent) continue;
      const H = k[0] === 'c' ? this.heart() : null;
      P.people.forEach((a, i) => {
        const act = a.actor!;
        if (act.hostile || act.state === 'fight' || act.state === 'down') return;
        stand(act);
        setState(act, 'idle');
        if (H) lookAt(act, H.x, g.world.groundHeight(a.x, a.z) + 1.5, H.z);
        else {
          lookAt(act, P.x, g.world.groundHeight(P.x, P.z) + 0.6, P.z);
          if (!act.action) play(act, i === 1 ? 'work_saw' : 'work_hammer', 2);
        }
      });
    }
  }

  /** Near enough, and out of the hero's sight while close (nobody pops up). */
  private free(x: number, z: number): boolean {
    const g = this.g, p = g.player.pos, d = Math.hypot(x - p.x, z - p.z);
    if (d > EXTRAS.near) return false;
    return d >= EXTRAS.unseen || !g.crime.visible?.(x, g.world.groundHeight(x, z) + 1, z);
  }

  private officersAt(k: string, c: { x: number; z: number; yaw: number }): void {
    const g = this.g, fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    const P: Post = { people: [], x: c.x, z: c.z, spent: false };
    for (let i = 0; i < EXTRAS.officers; i++) {
      // At either end of the car, a step to the side.
      const s = i ? 3.4 : -3.4, x = c.x + fx * s + fz * 0.9, z = c.z + fz * s - fx * 0.9;
      if (!g.world.standable(x, z)) continue;
      const a = g.crime.spawn(hash32(Math.round(c.x * 13 + c.z * 7) + i * 977) || 1, x, z, c.yaw, 'police');
      if (!a?.actor) break;
      a.actor.owner = LAWLESS_OWNER;
      a.actor.mood = 'focused';
      P.people.push(a);
      this.stats.officers++;
    }
    this.posts.set(k, P);
  }

  private crewAt(k: string, s: { x: number; z: number }): void {
    const g = this.g;
    const P: Post = { people: [], x: s.x, z: s.z, spent: false };
    for (let i = 0; i < EXTRAS.crew; i++) {
      const ang = i * 2.1 + 0.4, x = s.x + Math.cos(ang) * 1.8, z = s.z + Math.sin(ang) * 1.8;
      if (!g.world.standable(x, z)) continue;
      const a = g.crime.spawn(hash32(Math.round(s.x * 11 + s.z * 5) + i * 131 + 7) || 1, x, z, -ang, 'worker');
      if (!a?.actor) break;
      Object.assign(a.actor, { owner: LAWLESS_OWNER, outfit: workerOutfit(hash32(i + Math.round(s.x))), mood: 'focused', held: null, title: 'Repair crew' });
      P.people.push(a);
    }
    if (P.people.length) this.stats.crews++;
    this.posts.set(k, P);
  }

  /** Everyone away (a save loaded, the district gone). */
  clear(): void {
    for (const P of this.posts.values()) for (const a of P.people) a.alive = false;
    this.posts.clear();
  }

  status(): unknown {
    return { ...this.stats, posts: [...this.posts.entries()].map(([k, P]) => ({ k, people: P.people.length, spent: P.spent })), repairs: this.repairs.map((r) => ({ cell: r.cell, until: +r.until.toFixed(1), spots: r.spots.length })) };
  }
}
