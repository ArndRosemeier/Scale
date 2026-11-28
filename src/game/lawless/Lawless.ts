/**
 * The lawless district in the running game (rules: lawless/zone.ts; plan: docs/LAWLESS_PLAN.md).
 * `game.city.lawless`. It owns the zone and the crews' grip on its blocks, and answers the rest
 * of the game:
 *
 *   heldAt / heldCell   is this street lawless now? (CityNews.presenceAt gives 0 there: no patrol
 *                       cars spawn, nobody walks the beat; Police drops calls from there and lets
 *                       a wanted hero go; Justice counts no heat and lets the wanted level run out)
 *   floors              the crime index of a lawless block never falls below its ring's floor
 *   crimeEnded          a crime the hero stopped loosens that block; at 0 it is free for good:
 *                       the index drops, the ruling group loses the block, the city hears of it
 *   bindTurf            the ruling group holds the lawless blocks in the turf map
 *
 * Told through the tracker (thread `lawless`), toasts, the news and the map (the hatched blocks
 * of the crime layer). Saved with the neighbourhoods (`cityLife.lawless`). dev.lawless.*.
 */
import type { Game } from '../Game';
import type { Crime } from '../crime/Crime';
import type { FactionMap } from '../factions/Factions';
import type { ThreadInfo } from '../story/knowledge';
import type { LiveIndex, Hoods } from '../news/pulse';
import { LawlessLook } from './Look';
import type { HideoutGuard } from '../crime/HideoutGuard';
import type { Dressing } from './dressing';
import { bossLabel } from '../factions/Bosses';
import { Grip, LAWLESS, pickZone, rulerOf, ruleZone, seededHold, type Zone } from './zone';

const COLOR = '#f87171';

/**
 * The crews at the fires: the share of drums that have one, how many stand at once, how near the
 * hero must be for one to be posted (and not nearer than minR; nearer than unseenR only out of
 * sight), when they go home, and how many game hours a beaten crew's drum stays empty.
 */
export const CREWS = { share: 0.6, max: 2, postR: 80, minR: 22, unseenR: 45, leaveR: 130, awayHours: 10 };

/**
 * Leaders and lookouts (plan step 3): an inner block is not freed while its lieutenant stands, the
 * heart not while the boss does. The grip of such a block stops at `hold` until the leader's crew is
 * beaten (that counts `weight` crimes). A lookout stands in a barricade's gap while the hero is
 * within `lookoutR`; when it sees the hero, the crews are warned for `alarmS` seconds: one more of
 * them stands at once, all with one member more.
 */
export const LEADERS = { hold: 0.05, weight: 2, lookoutR: 70, lookoutMin: 18, alarmS: 150, alarmMax: 3 };

export class Lawless {
  readonly zone: Zone | null;
  readonly grip: Grip | null;
  /** The ruling group (an index into the factions; -1 before the turf is bound, or none). */
  ruler = -1;
  private seeded: Float32Array | null = null;
  private turf: FactionMap | null = null;
  private lastHour = -1;
  private toldIn = false;
  private closedT = -1e9;
  private devDone = false;
  /** The streets' dressing (barricades, wrecks, fires; lawless/Look), once the world is there. */
  look: LawlessLook | null = null;
  private lookT = 0;
  private lookFailed = false;
  /** Something changed that the map shows. */
  onChange: (() => void) | null = null;

  constructor(private g: Game, hoods: Hoods, base: Float32Array, private live: LiveIndex) {
    this.zone = pickZone(g.macro, hoods, base, g.settings.seed);
    this.grip = this.zone ? new Grip(this.zone) : null;
    this.floors();
    this.syncMap();
  }

  // ------------------------------------------------------------------ queries

  heldCell(i: number): boolean { return !!this.grip && this.grip.held(i); }

  /** Is this point in a block that is lawless now? */
  heldAt(x: number, z: number): boolean {
    if (!this.grip || !this.g.crime) return false;
    return this.grip.held(this.g.crime.cellAt(x, z));
  }

  /** Ring of the lawless block at a point (-1: not lawless). */
  ringAt(x: number, z: number): number {
    if (!this.grip || !this.zone || !this.g.crime) return -1;
    const i = this.g.crime.cellAt(x, z);
    return this.grip.held(i) ? this.zone.ring[i] : -1;
  }

  get info(): ThreadInfo {
    return { id: 'lawless', tab: 'villains', title: `${this.zone?.name ?? 'The city'}: no law`, color: COLOR, glyph: '⛔' };
  }

  /** The ruling group (null before the turf is bound, or where nobody rules). */
  get rulerFaction(): FactionMap['factions'][number] | null {
    return this.turf && this.ruler >= 0 ? this.turf.factions[this.ruler] ?? null : null;
  }

  private rulerName(): string {
    const f = this.turf && this.ruler >= 0 ? this.turf.factions[this.ruler] : null;
    return f ? f.name : 'the crews';
  }

  // ------------------------------------------------------------------ the rules

  /** Lawless blocks keep their index up at their ring's floor. */
  floors(): void {
    if (!this.grip) return;
    const L = this.live.live;
    for (const i of this.grip.zone.cells) { const f = this.grip.floor(i); if (f > 0 && L[i] < f) L[i] = f; }
  }

  /** The turf map is there (CrimeSystem): the ruling group takes the zone. */
  bindTurf(F: FactionMap): void {
    this.turf = F;
    if (!this.zone || !this.grip) return;
    this.ruler = rulerOf(F, this.zone);
    this.seeded = seededHold(F, this.ruler);
    ruleZone(F, this.zone, this.ruler, this.seeded, (i) => this.grip!.held(i), true);
  }

  /** A crime near the hero ended in a block (CityNews.crimeEnded). */
  crimeEnded(c: Crime, cell: number, hero: boolean, weight?: number): void {
    const G = this.grip;
    if (!G || !G.held(cell)) return;
    if (c.outcome === 'escaped') { G.escaped(cell); return; }
    if (!hero) return;
    const innerWas = G.freeShare(0) >= LAWLESS.open;
    const needLeader = this.needsLeader(cell);
    const r0 = G.stopped(cell, weight ?? (c.kind === 'heist' || c.kind === 'takeover' || c.kind === 'uprising' || c.kind === 'awakening' ? 2 : 1));
    const g = this.g, now = performance.now();
    // An inner block holds while its lieutenant stands, the heart while the boss does.
    let r = r0;
    if (r0 === 'freed' && needLeader) {
      G.grip[cell] = LEADERS.hold;
      r = 'loosened';
      if (now - this.leaderToldT > 60000) {
        this.leaderToldT = now;
        g.story?.tell(this.info, G.zone.ring[cell] === 2
          ? `<b>${this.bossName()}</b> still holds the heart of <b>${G.zone.name}</b>. It falls when they do: they wait by a fire there.`
          : `A lieutenant of ${this.rulerName()} still holds this block. Beat him and his crew: they stand at a fire here.`, { kind: 'warn', x: c.x, z: c.z });
      }
    }
    if (r === 'closed') {
      if (now - this.closedT > 90000) {
        this.closedT = now;
        g.story?.tell(this.info, G.zone.ring[cell] === 2
          ? `The heart of <b>${G.zone.name}</b> will not fall while the crews hold the blocks around it.`
          : `The crews hold firm this deep in <b>${G.zone.name}</b>. Free more of its outer blocks first.`, { kind: 'warn', x: c.x, z: c.z });
      }
      return;
    }
    if (r === 'freed') this.freed(cell, c.x, c.z, innerWas);
    else if (r === 'loosened') g.powerHud?.toast(`The crews' hold on this block is slipping: <b>${Math.round((1 - G.grip[cell]) * 100)}%</b> taken back`, 'info', 3200, COLOR);
    this.onChange?.();
  }

  /** A block is free for good. */
  private freed(cell: number, x: number, z: number, innerWas = true): void {
    const g = this.g, G = this.grip!, Z = G.zone;
    this.live.live[cell] = Math.min(this.live.live[cell], LAWLESS.freedIndex);
    if (this.turf && this.seeded) ruleZone(this.turf, Z, this.ruler, this.seeded, (i) => G.held(i), false);
    g.map?.setTurf?.(this.turf!);
    g.city?.report('freed', x, z, G.done ? 'hero' : 'none');
    g.audio?.chime?.('story', 0.6);
    if (G.done) {
      g.story?.close(this.info, 'The law is back', `<b>${Z.name} is free.</b> The last block has fallen, the police are coming back, and ${this.rulerName()} have lost their stronghold.`, { kind: 'karma', ms: 9000, x, z });
      g.story?.place(this.info.id, null);
      g.crime?.reward({ rep: 8, why: 'freed a district' });
    } else {
      const left = G.left;
      const more = left === 1 ? ': only the heart of it is left' : !innerWas && G.freeShare(0) >= LAWLESS.open && Z.cells.some((i) => Z.ring[i] === 1) ? '. The blocks deeper in can be taken now' : '';
      g.story?.tell(this.info, `<b>A block of ${Z.name} is free again.</b> ${G.freed} of ${Z.cells.length} taken back${more}.`, { kind: 'karma', ms: 6500, x, z });
      g.crime?.reward({ rep: 2, why: 'freed a block' });
    }
    this.look?.invalidate();
    this.syncMap();
  }

  readonly stats = { crewsPosted: 0, crewsBeaten: 0, leadersBeaten: 0, lookouts: 0, alarms: 0 };
  private crewT = 0;
  /** Crews standing at fire drums now, by the drum's place. */
  private posted = new Map<number, HideoutGuard>();
  /** Drums whose crew the hero has beaten: nobody stands there again until this game hour. */
  private beaten = new Map<number, number>();

  /**
   * The crews (plan step 3): members of the ruling group stand at the fire drums of the blocks
   * they hold, and go for the hero who comes near. More of them toward the heart. A crew the hero
   * beats counts as a crime stopped in that block (the crime system tells `crimeEnded`), and its
   * drum stays empty for a while.
   */
  private crews(): void {
    const g = this.g, fires = this.look?.fireSpots, crime = g.crime;
    if (!fires || !crime?.postGuards || this.ruler < 0) return;
    const p = g.player.pos, h = g.sky.hoursAbs;
    const key = (f: { x: number; z: number }) => Math.round(f.x) * 65536 + Math.round(f.z);
    for (const [k, c] of this.posted) {
      const lead = this.leadCell.get(c);
      if (c.paid) {
        // Beaten by the hero: a crime stopped in that block (the city's own count leaves guards out).
        this.beaten.set(k, h + CREWS.awayHours);
        this.posted.delete(k);
        this.stats.crewsBeaten++;
        const cell = lead ?? crime.cellAt(c.x, c.z);
        this.leadCell.delete(c);
        if (lead !== undefined) this.leaderBeaten(lead, c);
        this.crimeEnded(c, cell, true, lead !== undefined ? LEADERS.weight : undefined);
      } else if (!c.active) {
        // (Stood down because the hero left: they are back next time. Fled: gone for a while.)
        if (c.outcome !== 'aborted') this.beaten.set(k, h + CREWS.awayHours);
        this.posted.delete(k);
        this.leadCell.delete(c);
      } else if (!c.committed && Math.hypot(c.x - p.x, c.z - p.z) > CREWS.leaveR) { c.standDown(); this.posted.delete(k); this.leadCell.delete(c); }
    }
    this.lookouts(key);
    const alarmed = performance.now() < this.alarmUntil;
    // The leader of the block the hero is in, once that block gives: at the nearest fire there.
    const here = crime.cellAt(p.x, p.z), G = this.grip!;
    if (this.needsLeader(here) && G.open(here) && ![...this.leadCell.values()].includes(here)) {
      let lf: { x: number; y: number; z: number; seed: number } | null = null, ld = CREWS.postR;
      for (const f of fires) {
        const d = Math.hypot(f.x - p.x, f.z - p.z);
        if (d >= ld || d < CREWS.minR * 0.6 || crime.cellAt(f.x, f.z) !== here || this.posted.has(key(f))) continue;
        if (d < CREWS.unseenR && g.crime.visible?.(f.x, f.y + 1, f.z)) continue;
        lf = f; ld = d;
      }
      if (lf) {
        const boss = G.zone.ring[here] === 2;
        const c = this.post(lf, G.zone.ring[here] + (alarmed ? 1 : 0), { lead: boss ? 'boss' : 'lt' });
        if (c) {
          this.leadCell.set(c, here);
          this.posted.set(key(lf), c);
          if (boss) g.story?.tell(this.info, `<b>${this.bossName()}</b> is waiting for you in the heart of <b>${G.zone.name}</b>.`, { kind: 'warn', x: lf.x, z: lf.z });
        }
      }
    }
    if (this.posted.size >= (alarmed ? LEADERS.alarmMax : CREWS.max)) return;
    if (this.posted.size >= CREWS.max) return;
    let best: { x: number; z: number; seed: number } | null = null, bd = CREWS.postR;
    for (const f of fires) {
      const d = Math.hypot(f.x - p.x, f.z - p.z);
      if (d >= bd || d < CREWS.minR || (f.seed % 100) / 100 >= (alarmed ? 0.9 : CREWS.share)) continue;
      const k = key(f);
      if (this.posted.has(k) || (this.beaten.get(k) ?? -1) > h || !this.heldAt(f.x, f.z)) continue;
      // (Not where the hero is looking from close by: they do not pop up.)
      if (d < CREWS.unseenR && g.crime.visible?.(f.x, f.y + 1, f.z)) continue;
      best = f; bd = d;
    }
    if (!best) return;
    // They stand round the drum, on the side away from the kerb's wall: toward the hero will do.
    const c = this.post(best, Math.max(0, this.ringAt(best.x, best.z)) + (alarmed ? 1 : 0));
    if (!c) return;
    this.stats.crewsPosted++;
    this.posted.set(key(best), c);
  }

  /** Members of the ruling group round a fire drum, toward the hero. */
  private post(f: { x: number; z: number }, extra: number, opts: { lead?: 'boss' | 'lt'; size?: number } = {}): HideoutGuard | null {
    const p = this.g.player.pos, dx = p.x - f.x, dz = p.z - f.z, dl = Math.hypot(dx, dz) || 1;
    return this.g.crime.postGuards({ x: f.x - (dx / dl) * 1.2, z: f.z - (dz / dl) * 1.2, nx: dx / dl, nz: dz / dl }, this.ruler, extra, opts);
  }

  /** A block that still needs its leader beaten before it is freed (inner ring: a lieutenant; the heart: the boss). */
  needsLeader(i: number): boolean {
    const G = this.grip;
    if (!G || !G.held(i) || G.zone.ring[i] < 1 || this.leaders.has(i)) return false;
    // (The boss behind bars: the heart has nobody to fall with.)
    if (G.zone.ring[i] === 2 && !this.bossFree()) return false;
    return true;
  }

  private bossFree(): boolean {
    const B = this.g.crime?.bosses?.[this.ruler];
    return !B || B.jailedUntil <= this.g.sky.hoursAbs;
  }

  private bossName(): string {
    const C = this.g.crime, B = C?.bosses?.[this.ruler];
    return B && this.turf ? bossLabel(this.turf, B) : `the boss of ${this.rulerName()}`;
  }

  private leaderBeaten(cell: number, c: HideoutGuard): void {
    const G = this.grip!;
    this.leaders.add(cell);
    this.stats.leadersBeaten++;
    const boss = G.zone.ring[cell] === 2;
    this.g.powerHud?.toast(boss ? `<b>${this.bossName()}</b> is down. The heart of ${G.zone.name} is yours to take.` : `The lieutenant who held this block is down`, boss ? 'karma' : 'info', 4200, COLOR);
    void c;
    this.onChange?.();
  }

  /** A lookout in the nearest barricade gap while the hero is near; when it sees them, the crews are warned. */
  private lookouts(key: (f: { x: number; z: number }) => number): void {
    const g = this.g, p = g.player.pos, h = g.sky.hoursAbs, gates = this.look?.gates;
    const L = this.lookout;
    if (L) {
      if (L.c.committed && !L.warned) {
        L.warned = true;
        this.alarmUntil = performance.now() + LEADERS.alarmS * 1000;
        this.stats.alarms++;
        g.powerHud?.toast('A lookout whistled. <b>The crews know you are coming.</b>', 'warn', 3600, COLOR);
      }
      if (!L.c.active) { if (L.c.paid || L.c.outcome !== 'aborted') this.beaten.set(L.k, h + CREWS.awayHours); this.lookout = null; }
      else if (!L.c.committed && Math.hypot(L.c.x - p.x, L.c.z - p.z) > CREWS.leaveR) { L.c.standDown(); this.lookout = null; }
      return;
    }
    if (!gates?.length) return;
    let best: Dressing['gates'][number] | null = null, bd = LEADERS.lookoutR;
    for (const q of gates) {
      const d = Math.hypot(q.x - p.x, q.z - p.z), k = key(q);
      if (d >= bd || d < LEADERS.lookoutMin || (this.beaten.get(k) ?? -1) > h || !this.heldAt(q.x + q.nx * 3, q.z + q.nz * 3)) continue;
      if (g.crime.visible?.(q.x, g.world.groundHeight(q.x, q.z) + 1, q.z)) continue;
      best = q; bd = d;
    }
    if (!best) return;
    const c = g.crime.postGuards({ x: best.x, z: best.z, nx: best.nx, nz: best.nz }, this.ruler, 0, { size: 1 });
    if (c) { this.lookout = { c, k: key(best), warned: false }; this.stats.lookouts++; }
  }
  private lookout: { c: HideoutGuard; k: number; warned: boolean } | null = null;
  private alarmUntil = 0;
  private leaderToldT = -1e9;
  /** Blocks whose leader the hero has beaten (saved). */
  private leaders = new Set<number>();
  /** The block a leader's crew holds, by crew. */
  private leadCell = new Map<HideoutGuard, number>();

  update(): void {
    const g = this.g, G = this.grip;
    if (!G || !this.zone) return;
    if (!this.devDone) this.installDev();
    if (!this.look && !this.lookFailed && g.vehicles?.material && g.net && g.peds && g.collision && g.props && g.traffic) {
      // (The rules go on without the look if it cannot be built.)
      try { this.look = new LawlessLook(g, (x, z) => this.heldAt(x, z)); } catch (e) { console.warn('[lawless] no street dressing', e); this.lookFailed = true; }
    }
    const now = performance.now();
    this.look?.update(Math.min(0.5, (now - (this.lookT || now)) / 1000));
    this.lookT = now;
    if (now - this.crewT > 1000) { this.crewT = now; this.crews(); }
    // Half-done blocks tighten again by the game hour.
    const h = g.sky.hoursAbs;
    if (this.lastHour < 0) this.lastHour = h;
    if (h - this.lastHour >= 1) { G.drift(Math.min(48, h - this.lastHour)); this.lastHour = h; }
    this.floors();
  }

  /** The hero walked into the zone (CityNews.watchHood): the first time opens the thread. */
  entered(): void {
    const Z = this.zone, G = this.grip;
    if (!Z || !G || G.done || this.toldIn) return;
    this.toldIn = true;
    const g = this.g;
    g.story?.note(this.info, `The police do not come into ${Z.name} any more. ${G.left} of its ${Z.cells.length} blocks belong to ${this.rulerName()}. Stopping their crimes block by block takes it back: the edge first, its heart last.`, { x: Z.x, z: Z.z });
    g.story?.place(this.info.id, { x: Z.x, z: Z.z, label: `${Z.name} (lawless)` });
  }

  /** The words for a lawless point (toast, map hover line), or null. */
  line(x: number, z: number): string | null {
    const r = this.ringAt(x, z);
    if (r < 0 || !this.zone) return null;
    return `<b>${this.zone.name}</b> · <b style="color:${COLOR}">lawless</b> · the police do not come here${r === 2 ? ' · the heart of it' : r === 1 ? ' · deep in' : ''}`;
  }

  // ------------------------------------------------------------------ the map

  private syncMap(): void {
    const g = this.g, G = this.grip;
    if (!g.map) return;
    if (!G) { g.map.world.lawless = null; return; }
    const m = g.map.world.lawless ?? new Uint8Array(G.grip.length);
    for (let i = 0; i < m.length; i++) m[i] = G.held(i) ? G.zone.ring[i] + 1 : 0;
    g.map.world.lawless = m;
    g.map.lawlessLabel = G.done ? null : { x: G.zone.x, z: G.zone.z, name: 'Lawless' };
    g.map.tiles?.invalidate();
  }

  // ------------------------------------------------------------------ saves

  save(): unknown {
    return this.grip ? { ...this.grip.save(), told: this.toldIn, leaders: [...this.leaders] } : null;
  }

  restore(d: unknown): void {
    const G = this.grip;
    if (!G) return;
    G.restore(d);
    this.toldIn = !!(d as { told?: boolean } | null)?.told;
    this.leaders = new Set(((d as { leaders?: number[] } | null)?.leaders ?? []).filter((i) => Number.isInteger(i)));
    this.lastHour = -1;
    if (this.turf && this.seeded) { ruleZone(this.turf, G.zone, this.ruler, this.seeded, (i) => G.held(i), false); this.g.map?.setTurf?.(this.turf); }
    this.floors();
    this.look?.invalidate();
    this.syncMap();
  }

  // ------------------------------------------------------------------ dev

  status(): unknown {
    const G = this.grip, Z = this.zone;
    if (!G || !Z) return 'this city has no lawless district';
    const p = this.g.player.pos;
    return {
      look: this.look?.stats ?? null, crews: { ...this.stats, standing: this.posted.size, alarmed: performance.now() < this.alarmUntil, leaders: [...this.leaders], needLeader: G.zone.cells.filter((i) => this.needsLeader(i)) },
      name: Z.name, ruler: this.rulerName(), blocks: Z.cells.length, left: G.left, here: this.ringAt(p.x, p.z),
      cells: Z.cells.map((i) => ({ cell: i, ring: Z.ring[i], grip: +G.grip[i].toFixed(2), open: G.open(i), x: Math.round(this.g.macro.cells[i].centroid[0]), z: Math.round(this.g.macro.cells[i].centroid[1]) })),
    };
  }

  private installDev(): void {
    const dev = (window as unknown as { dev?: Record<string, unknown> }).dev;
    if (!dev) return;
    this.devDone = true;
    const G = this.grip!, Z = this.zone!;
    const here = () => this.g.crime.cellAt(this.g.player.pos.x, this.g.player.pos.z);
    dev.lawless = {
      lawless: this,
      status: () => this.status(),
      /** Fly to its edge (ring 0), inner ring (1) or heart (2). */
      go: (ring = 0) => {
        const i = Z.cells.find((c) => Z.ring[c] === ring && G.held(c)) ?? Z.cells.find((c) => Z.ring[c] === ring) ?? Z.core;
        const c = this.g.macro.cells[i];
        (dev as { teleport?: (x: number, z: number) => void }).teleport?.(c.centroid[0], c.centroid[1]);
        return { cell: i, ring: Z.ring[i], x: Math.round(c.centroid[0]), z: Math.round(c.centroid[1]) };
      },
      /** As if the hero stopped a crime in this block (or the one given). */
      stop: (cell?: number) => {
        const i = cell ?? here();
        const r = G.stopped(i);
        const c = this.g.macro.cells[i];
        if (r === 'freed') this.freed(i, c?.centroid[0] ?? 0, c?.centroid[1] ?? 0);
        this.onChange?.();
        return { cell: i, result: r, grip: +(G.grip[i] ?? 0).toFixed(2) };
      },
      /** Free every block but the heart (or with true: all of it). */
      free: (all = false) => {
        for (const i of Z.cells) if (G.held(i) && (all || i !== Z.core)) { G.grip[i] = 0; const c = this.g.macro.cells[i]; this.freed(i, c.centroid[0], c.centroid[1]); }
        this.onChange?.();
        return this.status();
      },
      /** All theirs again. */
      reset: () => { this.restore(null); this.toldIn = false; this.onChange?.(); return this.status(); },
    };
  }
}
