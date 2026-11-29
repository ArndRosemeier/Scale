/**
 * The street-crime layer in the game ("Street Hero", PLAYGROUND_PLAN §5 Phase 1): ties the director,
 * the crimes, the police, justice, combat, the player's health, reputation and the small deeds to
 * the living city, and draws what belongs to it (dropped loot, a caret over a fleeing criminal, map
 * marks, the crime-index map layer, health / reputation / wanted in the HUD).
 *
 * Rewards (Normal mode; karma, reputation):
 *   knocking out a criminal yourself   per kind (crime/kinds: snatch 8 · mugging 10 · robbery 14 …), +2 rep
 *   a criminal giving up to you        6 karma, +1 rep
 *   the crime stopped with your help   per kind (snatch 10 · mugging 15 · robbery 25 …; +25 % with no
 *                                      bystander hurt), its reputation, the crowd cheers
 *   returning the stolen bag / wallet  8 karma, +2 rep
 */
import { tradeOf } from '../../interior/InteriorGen';
import { menaceNear, defaultRelations, driftGroups, feud, FEUD, saveGroupRelations, restoreGroupRelations, type Menace } from '../factions/relations';
import * as THREE from 'three';
import type { Game } from '../Game';
import { aimDir } from '../aimRay';
import type { PedAgent } from '../../sim/Pedestrians';
import { PState } from '../../sim/Pedestrians';
import type { Vehicle, VKind } from '../../sim/Traffic';
import { VState } from '../../sim/Traffic';
import { Role, doorOf, type Citizen } from '../../sim/Population';
import { cityOutfit } from '../../humanoid/client/wardrobe';
import { hash32 } from '../../core/rng';
import { pointInPoly } from '../../core/geom2';
import { statusOf, dealtBy } from '../../shared/status';
import { makeActor, attach, setState, tickActor, AFTERMATH_OWNER, FAME_OWNER, STREET_OWNER, PEOPLE_OWNER, SIDEKICK_OWNER, GRANDMA_OWNER, GARGOYLE_OWNER, GHOST_OWNER, type ActorRole } from '../../sim/actors/Actor';
import { Combat } from '../Combat';
import { PlayerHealth, type HurtKind } from '../PlayerHealth';
import { Reputation } from '../Reputation';
import { CON_COLOR, conLevel, personStrength, playerStrength } from '../Consider';
import { SETTING_MAX, type CrimeSetting } from './CrimeIndex';
import { Beat } from './Beat';
import { responseFactor } from '../news/pulse';
import { CrimeDirector, kindWeights, groupWeights, pickKind, type CrimeRoll } from './CrimeDirector';
import { Crime, CRIME_DEV, GROUP_KINDS, SKELETON, type CrimeKind, type CrimeWorld, type GetawayCar, type Loot, type PlayerView } from './Crime';
import { Robbery } from './Robbery';
import { Tagging, TAGGING } from './Tagging';
import { TurfBrawl } from './TurfBrawl';
import { HideoutGuard } from './HideoutGuard';
import { SewerDen, type DenSite } from './SewerDen';
import { denLayout, roomW } from '../../underground/rooms';
import { Ritual, type RitualElement } from './Ritual';
import { BossOperation, BOSS_OP_TITLE, type BossSite } from './BossOp';
import { Lookout, type LookoutSite } from './Lookout';
import { BossEvent } from '../threats/BossEvent';
import { Channeling } from './Channeling';
import { HijackedFleet } from './HijackedFleet';
import { Sabotage } from './Sabotage';
import { Raising } from './Raising';
import { Procession } from './Procession';
import { Packs } from './Packs';
import { subdued } from '../../sim/actors/Actor';
import { KINDS } from './kinds';
import { Police, policeOutfit, POLICE } from './Police';
import { JUSTICE, Justice, lockedAway } from './Justice';
import { Firearms, GUNS, MUZZLE_Y, gunJ, type GunSpec } from './Firearms';
import { Bombs } from './Bombs';
import { VillainCasts } from './VillainCasts';
import { VILLAIN_POWERS, type VillainPower } from '../powers/Caster';
import { SmallDeeds, type SmallDeedKind } from '../deeds/SmallDeeds';
import { makeItem, makeGlint } from '../deeds/critters';
import type { MapMarker } from '../../ui/map/GameMap';
import type { Target } from '../Targeting';
import type { StreetProp } from '../../props/PropRenderer';
import { CrimeHud } from '../../ui/CrimeHud';
import { ABILITIES } from '../abilities/defs';
import type { ToastKind } from '../../ui/PowerHud';
import { planFactions, inSentence, shift, saveFactions, restoreFactions, drift, rivalsAt, hostileGroups, SHIFT, DRIFT, HOLD, type Faction, type FactionMap } from '../factions/Factions';
import { planBosses, bossLabel, bossPowers, heatOf, raise, fade, ltChance, bossChance, jail, saveBosses, restoreBosses, bossOpChance, NOTORIETY, BOSS, BOSS_OP, BOSS_KINDS, type Boss, type Heat } from '../factions/Bosses';
import { planHideouts, hideoutCell, pickDoor, saveHideouts, restoreHideouts, HIDEOUTS, type Hideout } from '../factions/Hideouts';
import { Graffiti, type Tag } from '../factions/Graffiti';
import { PoliceRadio, RADIO } from './PoliceRadio';
import { ARCHETYPES, CITY_GROUPS, type ArchetypeId } from '../factions/archetypes';
import { siteToWorld } from '../../plan/landmarks';
import { RState } from '../../future/Robots';
import { factionOutfit, lieutenantOutfit, bossOutfit, skeletonOutfit, GRAVE_GREEN } from '../factions/outfits';

/** Rewards common to every kind (the per-kind ones are in crime/kinds). */
export const CRIME_KARMA = {
  surrender: 6,
  cleanBonus: 0.25,
  returned: 8,
};

export const ACTOR_BUDGET = 40;
const SETTING_KEY = 'scale.crime.setting';

/** Names shown on the target frame for actors (the frame is the one place a role is named). */
/** A cult's element by its colours. */
const RITUAL_ELEMENT: Record<string, RitualElement> = { ember: 'fire', frost: 'frost', violet: 'storm' };
const ROLE_NAME: Record<string, string> = { police: 'Police officer', shopkeeper: 'Shopkeeper', soldier: 'Soldier' };

const _v = new THREE.Vector3();

/** Sewer dens: post the crew within postR (m), stand them down beyond leaveR; cleared / busted for game hours; E reach; share of a hideout bust's turf loss. */
export const DENS = { postR: 45, leaveR: 80, clearedFor: 24, bustedFor: 48, useR: 1.9, turf: 0.4 };

/** Dev console placement: [distance factor, turn from the view] — ahead, nearer, farther, the sides, behind. */
const DEV_TRIES: [number, number][] = [[1, 0], [0.5, 0], [2, 0], [1, Math.PI / 2], [1, -Math.PI / 2], [1, Math.PI], [2, Math.PI / 2], [2, -Math.PI / 2]];

/** A cuffed member giving the hideout away to the hero's face (an important bubble, game/story). */
const HIDEOUT_TOLD = [
  'Alright, alright! Our place is the back door {where}!',
  'Fine! The hideout is {where}. Happy now?',
  'You want the boss? Try the back room {where}.',
  'Okay! The stash is behind a door {where}. Don\'t say I told you!',
];

const pickLine = (l: readonly string[]): string => l[Math.floor(Math.random() * l.length)];

/** Seconds stolen goods may stay in the hero's pocket before they go back by themselves. */
const POCKET_LOOT_S = 600;
/** A police station this near takes stolen goods whose owner is gone (m). */
const STATION_R = 700;
const LOOT_ICON: Record<Loot['kind'], string> = { bag: '👜', wallet: '👛', cash: '💰', envelope: '✉️' };
const lootId = (l: Loot): string => `loot:${l.crime}`;
const lootName = (l: Loot): string => l.kind === 'bag' ? 'handbag' : l.kind === 'cash' ? 'cash bag' : l.kind === 'envelope' ? 'envelope of money' : 'wallet';

export class CrimeSystem {
  readonly combat: Combat;
  /** Small arms (police, SWAT, armed robbers): rules, effects (crime/Firearms). */
  readonly guns: Firearms;
  /** Villains' bombs (the mad bomber): in flight, on a lit fuse, going off (crime/Bombs). */
  readonly bombs: Bombs;
  /** Lieutenants' powers in the world: tells, beams, orbs, cracks, flashes (crime/VillainCasts). */
  readonly casts: VillainCasts;
  /** Machines turned by a techno-cult hack (crime/Hijack), until they reboot. */
  readonly fleets: HijackedFleet[] = [];
  /** The eco-radicals' Beast-masters' dog packs (crime/Packs). */
  readonly packs: Packs;
  private fleetKey = '';
  /** Dev: the next crime's group sends its lieutenant (dev.crime(kind, dist, group, 'lt')). */
  private devLieutenant = false;
  readonly health: PlayerHealth;
  readonly rep: Reputation;
  readonly director: CrimeDirector;
  readonly police: Police;
  /** The police radio a trusted hero carries (+100 reputation): their calls on the HUD, map and compass. */
  readonly radio: PoliceRadio;
  /** Officers walking the beat where the crime index is low (crime/Beat). */
  readonly beat: Beat;
  readonly justice: Justice;
  readonly deeds: SmallDeeds;
  readonly crimes: Crime[] = [];
  readonly index: Float32Array;
  /** The city's villain groups and their turf (VILLAINS_PLAN, Phase 1). */
  readonly factions: FactionMap;
  /** Gang tags on the walls (factions/Graffiti). */
  readonly graffiti: Graffiti;
  /** Villain group results (saved with the turf): operations stopped, come off, tags finished, cells lost, brawls, busts. */
  /** The hero stopped a crime (game/people: its victims remember being saved). */
  onStopped: ((c: Crime) => void) | null = null;
  /** The hero gave stolen things back to their owner (or the shopkeeper). */
  onReturned: ((who: PedAgent, c: Crime) => void) | null = null;
  factionStats: Record<string, number> = { stopped: 0, succeeded: 0, tags: 0, lost: 0, gained: 0, brawls: 0, busts: 0, drifted: 0 };
  /** Each group's hideout (factions/Hideouts; saved with the turf). */
  hideouts: Hideout[];
  /** Guards posted at a hideout, by faction id. */
  private guards = new Map<number, HideoutGuard>();
  /** Groups whose hideout has had its guards posted since the player came near (not again until they leave). */
  private posted = new Set<number>();
  /** The last game hour the turf drifted (off-screen drift, once per hour). */
  private driftHour = -1;
  /** Each group's named boss (factions/Bosses) and how much it has it in for the hero (0..100). */
  bosses: Boss[];
  notoriety: number[];
  private heatHour = -1;
  /** Crimes a boss leads, and the boss. */
  private bossOf = new Map<Crime, PedAgent>();
  /** Groups told as collapsed (not again until they are back). */
  private collapsedTold = new Set<number>();
  private devBoss = false;
  /** Boss operations under way (crime/BossOp) and their threat events. */
  private bossOps = new Map<BossOperation, BossEvent | null>();
  private bossOpT = 0;
  private hideT = 0;
  private hideKey = '';
  /** Sewer dens (underground hideout rooms) with their crew posted now, by room id. */
  private dens = new Map<number, SewerDen>();
  /** Dens cleared out (crew beaten) until a game hour, and whether the stash was busted, by room id. */
  private denCleared = new Map<number, { until: number; busted: boolean; faction: number }>();
  readonly hud: CrimeHud;
  /** Loot lying about or carried (outlives its crime for a while). */
  private loots: { loot: Loot; crime: Crime; obj: THREE.Group; glint: THREE.Sprite; endT: number; held: number }[] = [];
  readonly group = new THREE.Group();
  time = 0;
  private frustum = new THREE.Frustum();
  private m4 = new THREE.Matrix4();
  readonly view: PlayerView = { x: 0, y: 0, z: 0, vx: 0, vz: 0, height: 1.8, flying: false, strength: 1 };
  private world: CrimeWorld;
  private markT = 0;
  private markKey = '';
  private repT = 0;
  private tackleT = 0;
  private warmT = 0;
  private devDone = false;
  private wake: { x: number; y: number; z: number } | null = null;
  /** A public menace knocked out while wanted: held down for the officers' cuffs (s since; -1: not). */
  private heldT = -1;
  actorCount = 0;
  stats = { started: 0, resolved: 0, failed: 0, aborted: 0, kos: 0, msAvg: 0 };

  constructor(private g: Game) {
    const seed = g.settings.seed;
    // The live index (game/news: it moves as crimes come off or are stopped); the groups' turf is
    // planned on the seeded one.
    this.index = g.city.live.live;
    g.map.world.crimeIndex = this.index;
    this.factions = planFactions(g.macro, seed, g.city.base, CITY_GROUPS, g.relations);
    // The lawless district's ruling group holds its blocks (game/lawless).
    g.city.lawless.bindTurf(this.factions);
    this.hideouts = planHideouts(this.factions);
    this.bosses = planBosses(this.factions, seed);
    this.notoriety = this.factions.factions.map(() => 0);
    g.map.setTurf(this.factions);
    this.graffiti = new Graffiti((a) => this.factions.factions.find((f) => f.archetype === a) ?? null);
    g.renderer.scene.add(this.graffiti.group);
    g.map.tiles.invalidate();
    this.combat = new Combat({
      knockDown: (a, fx, fz, power, cause) => g.reactions.knockDown(a, fx, fz, power, cause),
      record: (power, target, effect, x, z, ref) => this.record(power, target, effect, x, z, ref),
      sound: (id, x, y, z, gain, pitch) => this.sound(id, x, y, z, gain, pitch),
    });
    g.reactions.onKnockDown = (a, fx, fz, power, cause) => {
      this.combat.knocked(a, fx, fz, power, cause);
      // Knocked down by the player without a power entry (a giant's feet, a blast): on the ledger.
      if (cause === 'player') this.record('body', 'person', 'knockdown', a.x, a.z, a);
    };
    this.guns = new Firearms(g);
    this.bombs = new Bombs(g);
    this.bombs.hurtPlayer = (d, k, fx, fz, fy) => this.hurtPlayer(d, k, fx, fz, fy);
    this.casts = new VillainCasts(g);
    this.casts.hurtPlayer = (d, k, fx, fz, fy) => this.hurtPlayer(d, k, fx, fz, fy);
    this.packs = new Packs(g, this.view, (d, k, fx, fz, fy) => this.hurtPlayer(d, k, fx, fz, fy));
    this.casts.whistle = (by, x, z) => this.packs.sic(by, x, z);
    this.casts.hasPack = (by) => (this.packs.of(by)?.active.length ?? 0) > 0;
    this.health = new PlayerHealth(g.player, g.mode === 'sandbox');
    // Nothing hurts through the pavement (the street and the sewers, metro and caves below it).
    this.health.sameSide = (x, y, z) => this.playerSide(x, y, z);
    this.rep = new Reputation(seed, g.settings.size, g.mode);
    this.world = this.makeWorld();
    const self = this;
    this.police = new Police({
      get time() { return self.time; },
      noGo: (x, z) => g.city.lawless.heldAt(x, z),
      player: this.view,
      traffic: g.traffic,
      combat: this.combat,
      spawnOfficer: (s, x, z, h) => this.spawn(s, x, z, h, 'police'),
      station: (x, z) => g.stations?.nearest(x, z, 450) ?? null,
      route: (ax, az, bx, bz) => g.peds.buildRoute(ax, az, bx, bz),
      visible: (x, y, z) => this.visible(x, y, z),
      sound: (id, x, y, z, gain, pitch) => this.sound(id, x, y, z, gain, pitch),
      sirenLoop: () => g.audio.loop('siren_loop', 14),
      emit: (k, x, y, z, i, r) => g.stimuli.emit(k, x, y, z, i, r),
      hurtPlayer: (d, k, fx, fz, fy) => this.hurtPlayer(d, k, fx, fz, fy),
      playerDown: () => g.player.downT > 0 || this.health.down,
      arrestPlayer: () => this.playerArrested(),
      wanted: () => this.justice.wanted,
      guns: this.guns,
      gunAt: (o, c, spec) => this.gunAt(o, c, spec),
      gunAtPlayer: (o, spec, car) => this.gunAtPlayer(o, spec, car),
    });
    this.beat = new Beat({
      player: g.player.pos,
      presence: (x, z) => g.city.presenceAt(x, z),
      paused: () => this.director.setting === 'off' || !!g.camRig?.underground || !!g.intro || g.player.height > 6,
      spawnOfficer: (s, x, z, h) => this.spawn(s, x, z, h, 'police'),
      route: (ax, az, bx, bz) => g.peds.buildRoute(ax, az, bx, bz),
      visible: (x, y, z) => this.visible(x, y, z),
      crimes: () => this.crimes,
      wanted: () => this.justice?.wanted ?? 0,
      police: this.police,
      room: () => this.actorCount < ACTOR_BUDGET - 12,
    });
    this.justice = new Justice({
      get time() { return self.time; },
      player: this.view,
      witnesses: (x, z, r, except) => this.witnesses(x, z, r, except),
      officersNear: (x, z, r) => this.officersNear(x, z, r),
      lawless: (x, z) => g.city.lawless.heldAt(x, z),
      karma: (n, reason) => g.progress.addKarma(n, reason),
      rep: (d, reason) => this.rep.add(d, reason),
      repValue: () => this.rep.value,
      pursue: (lvl) => this.police.pursuePlayer(lvl),
      toast: (html, kind) => g.powerHud.toast(html, kind),
      get noKarma() { return g.progress.sandbox; },
      sound: (id, gain) => g.audio.play2d(id, gain),
      hostileThing: (ref) => g.threats?.isHostile(ref) ?? false,
      monsterNear: (x, z) => g.threats?.bigMonsterNear(x, z) ?? false,
    });
    g.consequences.onRecord = (e) => {
      this.justice.record(e);
      const a = e.ref as PedAgent | undefined;
      if (e.cause === 'player' && e.target === 'person' && a && a.actor?.role !== 'criminal') for (const c of this.crimes) if (c.committed) c.collateral++;
    };
    this.director = new CrimeDirector(seed, {
      hoursAbs: () => g.sky.hoursAbs,
      playerCell: () => this.playerCell(),
      activeCount: () => this.crimes.filter((c) => c.active).length,
      start: (r) => this.startRoll(r),
    });
    this.director.setting = loadSetting();
    this.combat.onHit = (a, r, source) => {
      const act = a.actor;
      if (source === 'player' && act?.role === 'criminal') {
        const c = this.crimeOf(a);
        if (c) c.playerInvolved = true;
      }
      if (source === 'player' && r.effect !== 'none') g.audio.play('punch_impact', a.x, a.y + 1.1, a.z, r.effect === 'stagger' ? 0.55 : 0.8, r.effect === 'ko' ? 0.8 : 1, 5, g.renderer.camera.position);
    };
    this.deeds = new SmallDeeds({
      seed,
      time: () => this.time,
      hoursAbs: () => g.sky.hoursAbs,
      player: g.player,
      peds: g.peds,
      scene: this.group,
      trees: (x, z, r) => { const out: StreetProp[] = []; g.props.query(x, z, r, (p) => { if (p.tree && !p.broken && p.kind.startsWith('tree:')) out.push(p); }); return out; },
      route: (ax, az, bx, bz) => g.peds.buildRoute(ax, az, bx, bz),
      spawn: (s, x, z, h) => this.spawn(s, x, z, h, 'owner'),
      ground: (x, z) => g.world.groundHeight(x, z),
      inBuilding: (x, z) => !!g.world.buildingAt(x, z),
      visible: (x, y, z) => this.visible(x, y, z),
      sound: (id, x, y, z, gain, pitch) => this.sound(id, x, y, z, gain, pitch),
      reward: (k, r, reason) => { const b = g.city?.lawless.deed(g.player.pos.x, g.player.pos.z) ?? 1; this.reward({ karma: k * b, rep: r * b, why: reason, count: 'deeds', atone: 0.8 }); },
      markers: (m) => g.map.setMarkers('smalldeeds', m),
      busy: () => this.crimes.some((c) => c.active && c.committed),
      pocket: g.pocket,
    });
    this.deeds.enabled = this.director.setting !== 'off';
    this.radio = new PoliceRadio({
      rep: () => this.rep.value,
      saved: { get: () => this.rep.radio, set: (v) => this.rep.setRadio(v) },
      player: () => g.player.pos,
      where: (x, z) => g.story?.where(x, z) ?? '',
      toast: (html, kind, ms) => g.powerHud?.toast(html, kind, ms, RADIO.color),
      squelch: () => g.audio.chime('radio', 0.5),
      markers: (m) => g.map.setMarkers('radio', m),
      clue: (fid, text, x, z) => { const f = this.factions.factions[fid], S = g.story; if (f && S) S.note(S.group(f), text, { src: 'heard', x, z }); },
      time: () => this.time,
      random: Math.random,
    });
    g.renderer.scene.add(this.group);
    // Health: falls, cars, collapses.
    const land = g.player.events.onLand;
    g.player.events.onLand = (x, y, z, e, h) => { land?.(x, y, z, e, h); this.health.land(e, g.player.landedLeap > 0); };
    g.stimuli.on((s) => {
      if (s.kind !== 'collapse') return;
      const d = Math.hypot(s.x - g.player.pos.x, s.z - g.player.pos.z);
      const r = Math.min(40, Math.max(8, s.radius * 0.04));
      if (d < r && Math.abs(s.y - g.player.pos.y) < 30) this.health.damage(35 * (1 - d / r) + 10, 'collapse', s.x, s.z, s.y);
    });
    this.health.onHurt = (d, kind, fx, fz) => {
      g.camRig.addShake(Math.min(0.5, 0.1 + d / 60));
      if (kind !== 'fall') g.player.action = { id: d > 15 ? 'stagger' : 'flinch', t0: g.player.animClock, dur: 0.6 };
      void fx; void fz;
    };
    this.health.onKnockout = (kind) => this.knockedOut(kind);
    this.health.onWake = () => this.wakeUp();
    this.hud = new CrimeHud(g, this);
    // Karma toasts for misdeeds that Justice does not announce itself.
    g.progress.onKarma((amount, reason) => { if (amount < 0 && !/turned yourself in|arrested|bystander|car|officer|gave up/.test(reason)) g.powerHud.toast(`<b>${amount} karma</b> — ${reason}`, 'warn'); });
    // Targeting: con colours, health, actor names, hostiles first; punches lock onto a close target.
    g.targeting.describe = (t) => this.describe(t);
    // Big threats first, then swarm creatures, then hostile people.
    g.targeting.priority = (t) => (t.kind === 'threat' ? (t.obj.swarm ? -0.8 : -1) : t.kind === 'person' && t.obj.actor ? (t.obj.actor.hostile ? -0.6 : -0.08) : 0);
    g.interactions.aimYaw = () => this.punchAim();
    // P screen: reputation.
    const info = g.powers.info;
    g.powers.info = () => `${info()} <span class="pw-rep">Reputation: <b>${this.rep.label()}</b> (${this.rep.value > 0 ? '+' : ''}${Math.round(this.rep.value)}) · crimes stopped ${this.rep.stats.stopped} · deeds ${this.rep.stats.deeds}</span>`;
    g.gate?.precompile?.(SmallDeeds.warmup());
    if (this.factions.factions[0]) g.gate?.precompile?.(this.graffiti.warmup(this.factions.factions[0]));
  }

  // ================================================================== settings

  get setting(): CrimeSetting { return this.director.setting; }
  set setting(s: CrimeSetting) {
    this.director.setting = s;
    this.deeds.enabled = s !== 'off';
    try { localStorage.setItem(SETTING_KEY, s); } catch { /* storage unavailable */ }
  }

  // ================================================================== the world for crimes

  private makeWorld(): CrimeWorld {
    const g = this.g, self = this;
    return {
      get time() { return self.time; },
      get hour() { return g.sky.hour; },
      player: this.view,
      agents: () => g.peds.agents,
      neighbours: (x, z, r) => g.peds.neighbours(x, z, r, []),
      spawn: (s, x, z, h, role) => this.spawn(s, x, z, h, role),
      route: (ax, az, bx, bz) => g.peds.buildRoute(ax, az, bx, bz),
      visible: (x, y, z) => this.visible(x, y, z),
      emit: (k, x, y, z, i, r) => g.stimuli.emit(k, x, y, z, i, r),
      sound: (id, x, y, z, gain, pitch) => this.sound(id, x, y, z, gain, pitch),
      loop: (id, x, y, z, gain) => { const h = g.audio.loop(id, 12); if (!h) return null; h.set(x, g.world.groundHeight(x, z) + y, z, gain); return h; },
      combat: this.combat,
      hurtPlayer: (d, k, fx, fz, fy) => this.hurtPlayer(d, k, fx, fz, fy),
      callPolice: (c, delay) => {
        // Nobody calls from the lawless district, and nobody would come.
        if (g.city.lawless.heldAt(c.x, c.z)) return;
        this.police.call(c, delay * responseFactor(g.city.presenceAt(c.x, c.z)));
        const f = this.factionOf(c);
        this.radio?.call(c, KINDS[c.kind].stopped, f ? `${f.emblem} ${f.name}` : null, f?.id ?? -1);
      },
      menace: (c, x, y, z) => this.menace(c, x, y, z),
      random: Math.random,
      shops: (rMin, rMax) => this.shops(rMin, rMax),
      walls: (rMin, rMax) => this.shops(rMin, rMax, true),
      getaway: (x, z) => this.getaway(x, z),
      officers: (x, z, r) => this.officersAround(x, z, r),
      gunfire: (c, at) => this.crookShot(c, at),
      bomb: (c, x, z, fuse) => this.bombs.throw(c, x, z, fuse),
      cast: (c, power, stage, x, y, z) => this.casts.cast(c, power, stage, x, y, z),
      clearLine: (ax, ay, az, bx, by, bz, skip) => g.sight.clear(ax, ay, az, bx, by, bz, 0.25, skip),
      machines: (rMin, rMax) => this.machines(rMin, rMax),
      landmarks: (rMin, rMax) => this.landmarkSpots(rMin, rMax),
      banks: (rMin, rMax) => this.banks(rMin, rMax),
      bossOpDone: (c, x, z) => { if (c instanceof BossOperation) this.bossOpDone(c, x, z); },
      opFx: (look, x, z, share, workers) => this.casts.opFx(look, x, z, share, workers),
      hijack: (c, x, z, n) => { if (g.threats) this.fleets.push(new HijackedFleet(g, g.threats.rogue, c, x, z, n)); },
      ritual: (c, x, z, element) => this.casts.ritualBurst(c.criminals, x, z, element),
      trees: (rMin, rMax) => this.trees(rMin, rMax),
      cemeteries: (rMin, rMax) => this.cemeteries(rMin, rMax),
      blocked: (x, z) => !g.world.standable(x, z),
      parked: (rMin, rMax) => this.parked(rMin, rMax),
      sabotage: (_c, x, z) => this.sabotaged(x, z),
      cars: (x, z, r) => {
        const out: { x: number; z: number }[] = [];
        for (const list of [g.traffic.vehicles, g.parkedCars]) for (const v of list) if (v.state !== VState.Wreck && v.state !== VState.Crushed && Math.hypot(v.x - x, v.z - z) < r) out.push(v);
        return out;
      },
    };
  }

  /** Officers on foot near a point (armed criminals turn on them). */
  private officersAround(x: number, z: number, r: number): PedAgent[] {
    const out: PedAgent[] = [];
    for (const u of this.police.units) for (const o of u.officers) {
      if (!o.alive || !o.actor || o.state === PState.Down || Math.hypot(o.x - x, o.z - z) > r) continue;
      out.push(o);
    }
    for (const o of this.beat.officers()) if (Math.hypot(o.x - x, o.z - z) <= r) out.push(o);
    return out;
  }

  /** Where a person's chest is to a gun. */
  private chest(a: PedAgent): number { return a.y + (a.state === PState.Down ? 0.35 : 1.25); }

  /** Where the player's chest is to a gun (a giant: the shins). */
  private playerChest(): number { const P = this.g.player; return P.pos.y + Math.min(P.height * 0.7, 1.3); }

  /**
   * A criminal fires at the player or an officer (the target they chose — combat/shot.ts): a clear
   * line and nobody else in it, or the shot is not taken ('held'); fired, it hits (the player
   * through PlayerHealth — size, invulnerability — an officer through Combat).
   */
  private crookShot(c: PedAgent, at: PedAgent | 'player'): 'hit' | 'miss' | 'held' {
    const g = this.g, S = GUNS.crook, P = g.player;
    const tx = at === 'player' ? P.pos.x : at.x, tz = at === 'player' ? P.pos.z : at.z;
    const ty = at === 'player' ? this.playerChest() : this.chest(at);
    const fx = tx - c.x, fz = tz - c.z, fl = Math.hypot(fx, fz) || 1;
    const mx = c.x + (fx / fl) * 0.5, my = c.y + MUZZLE_Y.stand, mz = c.z + (fz / fl) * 0.5;
    const d = Math.hypot(tx - mx, ty - my, tz - mz);
    if (d > S.range || !this.guns.los(mx, my, mz, tx, ty, tz, 0.5)) return 'held';
    if (!this.guns.clear(c, mx, my, mz, tx, ty, tz, at === 'player' ? null : at, false, at === 'player')) return 'held';
    this.guns.fire(c, S, mx, my, mz, tx, ty, tz, 1, false, false, undefined);
    const k = dealtBy(c);
    if (at === 'player') this.hurtPlayer(S.player * (0.8 + Math.random() * 0.4) * k, 'gun', c.x, c.z, c.y);
    else this.combat.hitActor(at, (fx / fl) * gunJ(S.person) * k, 20, (fz / fl) * gunJ(S.person) * k, 'gun', 'npc', c.x, c.z);
    return 'hit';
  }

  /**
   * An officer fires at an armed criminal (Police.workCrime): as crookShot, from the officer's
   * side. 'held' when there is no clear line or someone is in it; fired, it hits.
   */
  private gunAt(o: PedAgent, c: PedAgent, S: GunSpec): 'hit' | 'miss' | 'held' {
    const tx = c.x, tz = c.z, ty = this.chest(c);
    const fx = tx - o.x, fz = tz - o.z, fl = Math.hypot(fx, fz) || 1;
    const mx = o.x + (fx / fl) * 0.5, my = o.y + MUZZLE_Y.stand, mz = o.z + (fz / fl) * 0.5;
    const d = Math.hypot(tx - mx, ty - my, tz - mz);
    if (d > S.range || !this.guns.los(mx, my, mz, tx, ty, tz, 0.5)) return 'held';
    if (!this.guns.clear(o, mx, my, mz, tx, ty, tz, c, true)) return 'held';
    this.guns.fire(o, S, mx, my, mz, tx, ty, tz, 1, false, true, 'police');
    const k = dealtBy(o);
    this.combat.hitActor(c, (fx / fl) * gunJ(S.person) * k, 20, (fz / fl) * gunJ(S.person) * k, 'gun', 'police', o.x, o.z);
    return 'hit';
  }

  /**
   * An officer fires at the wanted player (Police.workPlayer, wanted level ≥ POLICE.shootAt): the
   * same rules — a clear line (their own car is cover, not a wall), nobody else in it; every round
   * fired hits, through PlayerHealth (size, sandbox invulnerability).
   */
  private gunAtPlayer(o: PedAgent, S: GunSpec, car: object | null): 'hit' | 'held' {
    const P = this.g.player;
    const tx = P.pos.x, tz = P.pos.z, ty = this.playerChest();
    const fx = tx - o.x, fz = tz - o.z, fl = Math.hypot(fx, fz) || 1;
    const mx = o.x + (fx / fl) * 0.5, my = o.y + MUZZLE_Y.stand, mz = o.z + (fz / fl) * 0.5;
    const d = Math.hypot(tx - mx, ty - my, tz - mz);
    if (d > S.range || !this.guns.los(mx, my, mz, tx, ty, tz, 0.5, car)) return 'held';
    if (!this.guns.clear(o, mx, my, mz, tx, ty, tz, null, false, true)) return 'held';
    this.guns.fire(o, S, mx, my, mz, tx, ty, tz, S.burst, false, false, 'police');
    this.guns.stats.atPlayer += S.burst;
    this.hurtPlayer(S.player * S.burst * dealtBy(o), 'police', o.x, o.z, o.y);
    return 'hit';
  }

  /** In the player's view (camera frustum, within 220 m)? */
  visible(x: number, y: number, z: number): boolean {
    const c = this.g.renderer.camera.position;
    if (Math.hypot(x - c.x, z - c.z) > 220) return false;
    return this.frustum.containsPoint(_v.set(x, y, z));
  }

  sound(id: string, x: number, y: number, z: number, gain: number, pitch = 1): void {
    this.g.audio.play(id, x, y, z, gain, pitch, 8, this.g.renderer.camera.position);
  }

  /** A citizen for an actor: criminals are adults in casual clothes with a cap or hood up, police in uniform. */
  private citizen(seed: number, role: ActorRole): Citizen {
    const pop = this.g.population;
    let best: Citizen | null = null;
    for (let k = 0; k < 40; k++) {
      const c = pop.synthetic(hash32(seed + k * 7919) || 1);
      if (c.role !== Role.Adult) continue;
      if (role === 'criminal') {
        const eq = cityOutfit(c.seed, c.gender, c.age, 0.08, 0.3);
        if (c.age > 0.45 || (!eq.head && !eq.back)) { best = best ?? c; continue; }
        return c;
      }
      if (role === 'police' && c.age > 0.5) { best = best ?? c; continue; }
      return c;
    }
    return best ?? pop.synthetic(seed || 1);
  }

  /** A synthetic citizen standing at a point with an actor attached. */
  spawn(seed: number, x: number, z: number, heading: number, role: ActorRole): PedAgent | null {
    if (this.actorCount >= ACTOR_BUDGET) return null;
    const c = this.citizen(seed, role);
    const a = this.g.peds.spawnAt(c, x, z, heading);
    if (!a) return null;
    const act = attach(a, makeActor(role, -1));
    if (role === 'police') Object.assign(act, { outfit: policeOutfit(c.seed), hp: POLICE.officerHp, maxHp: POLICE.officerHp, strength: POLICE.officerStrength, held: null });
    this.actorCount++;
    return a;
  }

  /**
   * Shop entrances in a ring around the player; with `walls`, the doors of buildings without a shop
   * front instead (walls to tag beside them, with the facade's bay width: no shop windows).
   */
  private shops(rMin: number, rMax: number, walls = false): { x: number; z: number; nx: number; nz: number; bay: number; rich?: boolean }[] {
    const p = this.g.player.pos, W = this.g.world;
    const out: { x: number; z: number; nx: number; nz: number; bay: number; d: number; rich?: boolean }[] = [];
    for (const r of W.buildingsIn(p.x - rMax, p.z - rMax, p.x + rMax, p.z + rMax)) {
      const d = r.desc;
      const shop = !!d.shopfront || d.use === 'retail';
      if (!r.alive || shop === walls) continue;
      const door = doorOf(d);
      const dist = Math.hypot(door.x - p.x, door.z - p.z);
      if (dist < rMin || dist > rMax) continue;
      // The pavement in front must be free (not inside another building).
      const fx = door.x + door.nx * 3, fz = door.z + door.nz * 3;
      if (!W.standable(fx, fz)) continue;
      // (A bank or a jeweller: where robbers would rather go.)
      const t = shop ? tradeOf(d) : null;
      out.push({ ...door, bay: d.bay, d: dist, rich: t === 'bank' || t === 'jeweller' });
    }
    out.sort((a, b) => a.d - b.d);
    return out;
  }

  /** Walls to put a tag on near the hero (doors of buildings without a shop front, nearest first). */
  tagWalls(rMin: number, rMax: number): { x: number; z: number; nx: number; nz: number; bay: number }[] {
    return this.shops(rMin, rMax, true);
  }

  private getaway(x: number, z: number): GetawayCar | null {
    const tr = this.g.traffic;
    const kinds: VKind[] = ['sedan', 'suv', 'hatch', 'van'];
    const v = tr.spawnVehicle(kinds[(Math.random() * kinds.length) | 0], x, z, 40);
    if (!v) return null;
    v.task = { x: v.x, z: v.z, arrived: false, hold: true };
    v.speed = 0;
    v.paint = [0.08, 0.08, 0.09];
    const alive = () => v.alive && tr.vehicles.includes(v);
    return {
      get x() { return v.x; }, get z() { return v.z; }, get speed() { return v.speed; },
      get alive() { return alive(); },
      get disabled() { const st = statusOf(v); return v.state >= VState.Abandoned || v.damage > 0.45 || !!(st && (st.frozen > 0 || st.stunned > 0)); },
      drive: (fx, fz) => {
        v.task = undefined;
        v.state = VState.Fleeing;
        v.vmax = 17;
        v.speed = Math.max(v.speed, 2);
        // Away from the player: route to a point 400 m off.
        const dx = v.x - fx, dz = v.z - fz, l = Math.hypot(dx, dz) || 1;
        tr.sendTo(v, v.x + (dx / l) * 400, v.z + (dz / l) * 400);
        this.sound('tire_screech', v.x, v.y, v.z, 0.9);
      },
      hold: () => { if (v.task) v.task.hold = true; },
      release: () => { if (v.task) v.task = undefined; if (v.state === VState.Fleeing) v.state = VState.Drive; },
    };
  }

  /** Is someone on the player's side of the street (both underground or both up top)? Nobody sees through the pavement. */
  private playerSide(x: number, y: number, z: number): boolean {
    const U = this.g.underground, P = this.g.player.pos;
    return !U || U.sameSide(x, y, z, P.x, P.y, P.z);
  }

  private witnesses(x: number, z: number, r: number, except?: object): number {
    let n = 0;
    for (const a of this.g.peds.neighbours(x, z, r, [])) if (a !== except && a.alive && !a.inside && !a.actor && a.state !== PState.Down && this.playerSide(a.x, a.y, a.z)) n++;
    return n;
  }

  private officersNear(x: number, z: number, r: number): number {
    let n = 0;
    for (const u of this.police.units) {
      for (const o of u.officers) if (o.alive && o.state !== PState.Down && Math.hypot(o.x - x, o.z - z) < r && this.playerSide(o.x, o.y, o.z)) n++;
      // A patrol car on the way counts as eyes too (not down in the tunnels).
      if (u.state !== 'leaving' && u.car.alive && Math.hypot(u.car.x - x, u.car.z - z) < r && this.playerSide(u.car.x, u.car.y, u.car.z)) n++;
    }
    for (const o of this.beat.officers()) if (Math.hypot(o.x - x, o.z - z) < r && this.playerSide(o.x, o.y, o.z)) n++;
    return n;
  }

  private record(power: string, target: Parameters<Game['consequences']['record']>[1], effect: Parameters<Game['consequences']['record']>[2], x: number, z: number, ref?: object): void {
    const C = this.g.consequences;
    // Once per hit: a power that knocked someone down has already put it on the ledger.
    const L = C.log;
    for (let i = L.length - 1; i >= Math.max(0, L.length - 6); i--) if (L[i].ref === ref && C.time - L[i].t < 0.05) return;
    C.record(power, target, effect, x, z, ref);
  }

  // ================================================================== starting crimes

  /** Macro cell at a point (the containing one, else the nearest within reach; -1: outside the city). */
  cellAt(x: number, z: number): number {
    const cells = this.g.macro.cells;
    let best = -1, bd = Infinity;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const d = Math.hypot(c.centroid[0] - x, c.centroid[1] - z);
      if (d > c.radius + 50) continue;
      if (pointInPoly(c.poly, x, z)) { best = i; break; }
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** The group holding a point's cell, or null. */
  factionAt(x: number, z: number): Faction | null {
    const i = this.cellAt(x, z);
    const f = i < 0 ? -1 : this.factions.holder[i];
    return f < 0 ? null : this.factions.factions[f];
  }

  private playerCell(): { cell: number; district: import('../../plan/types').District; index: number; ops: Record<CrimeKind, number> | null } | null {
    const p = this.g.player.pos, cells = this.g.macro.cells;
    const best = this.cellAt(p.x, p.z);
    if (best < 0) return null;
    const f = this.factions.holder[best];
    if (f < 0 || this.collapsed(f)) return { cell: best, district: cells[best].district, index: this.index[best], ops: null };
    // Turf brawls only where a rival group holds the street next door (or has a hold here).
    const ops = { ...ARCHETYPES[this.factions.factions[f].archetype].kinds };
    if (!rivalsAt(this.factions, best, f).length) ops.brawl = 0;
    return { cell: best, district: cells[best].district, index: this.index[best], ops };
  }

  /** A crime in a group's turf is its operation: its members wear its colours and name (a brawl's other side: the rival's). */
  private enlist(c: Crime, f: Faction): void {
    c.faction = f.id;
    const rival = c instanceof TurfBrawl && c.rival >= 0 ? this.factions.factions[c.rival] : null;
    for (const a of c.criminals) {
      const act = a.actor;
      if (!act) continue;
      const by = rival && act.memo.side === 1 ? rival : f;
      act.faction = by.id;
      act.outfit = factionOutfit(by, a.cit.seed);
      act.title = `${by.emblem} ${by.name} · ${KINDS[c.kind].criminal}`;
    }
    // A lieutenant leads it now and then (one per side): tougher, with the group's powers.
    const sides = rival ? [f, rival] : [f];
    const roll = c.rng.fork('lieutenant');
    sides.forEach((by, side) => {
      const L = ARCHETYPES[by.archetype].lieutenant;
      const a = c.criminals.find((x) => x.actor && (!rival || (x.actor.memo.side ?? 0) === side));
      if (!a) return;
      // The boss leads it now and then (the hideout's door, when they are hunting the hero).
      const B = this.bosses[by.id], heat = this.notoriety[by.id] ?? 0;
      const bossHere = !(c instanceof SewerDen) && !(c instanceof Lookout) && (this.devBoss || c.leadBy === 'boss' || c instanceof BossOperation || (c instanceof HideoutGuard ? heatOf(heat) === 'hunted' && bossChance(B, heat, this.g.sky.hoursAbs) > 0 : roll.chance(bossChance(B, heat, this.g.sky.hoursAbs))));
      if (bossHere && B && B.jailedUntil <= this.g.sky.hoursAbs && ![...this.bossOf.values()].some((x) => x.actor?.faction === by.id && x.alive)) {
        c.promote(a, bossPowers(L.powers, by.archetype), BOSS);
        a.actor!.outfit = bossOutfit(by, a.cit.seed);
        a.actor!.title = `${by.emblem} ${bossLabel(this.factions, B)} · ${by.name}`;
        this.bossOf.set(c, a);
        if (!(c instanceof BossOperation) && Math.hypot(c.x - this.g.player.pos.x, c.z - this.g.player.pos.z) < 260) this.tellGroup(by, `<b style="color:${by.palette.map}">${by.emblem} ${bossLabel(this.factions, B)}</b> of ${inSentence(by)} is out on the street ${this.g.story?.where(c.x, c.z) ?? ''}`, 'warn', c);
        return;
      }
      if (!this.devLieutenant && !c.leadBy && !roll.chance(ltChance(L.chance[c.kind] ?? 0, heat))) return;
      c.promote(a, L.powers);
      a.actor!.outfit = lieutenantOutfit(by, a.cit.seed);
      a.actor!.title = `${by.emblem} ${by.name} · ${L.title}`;
    });
    // A procession's leader carries a lantern lit in the group's colour.
    // (The crowd renderer draws an actor's `held` item, its look taken from the outfit's mainhand.)
    const L = c instanceof Procession ? c.leader?.actor : null;
    if (L?.outfit) {
      const glow = GRAVE_GREEN;
      L.outfit = { ...L.outfit, mainhand: { defId: 'lantern', visual: { shape: 'lantern', seed: 1, primary: glow, secondary: glow, accent: glow, material: 'plain', glow: 1, glowColor: glow } } } as typeof L.outfit;
      L.held = 'lantern';
    }
    // A group hunting the hero: its members stand and fight.
    for (const a of c.criminals) if (a.actor && heatOf(this.notoriety[a.actor.faction ?? f.id] ?? 0) === 'hunted') a.actor.memo.grudge = 1;
  }

  /** The group behind a crime, or null. */
  factionOf(c: Crime): Faction | null { return c.faction < 0 ? null : this.factions.factions[c.faction] ?? null; }

  /** A threat the crime's faction (its group, or the street's crooks) is hostile to, near enough to run from. */
  private menace(c: Crime, x: number, y: number, z: number): Menace | null {
    const g = this.g;
    const a = g.threats?.actors() ?? [], b = g.slimeRealm?.actors() ?? [];
    if (!a.length && !b.length) return null;
    const from = this.factionOf(c)?.archetype ?? 'crooks';
    return menaceNear(g.relations, from, x, y, z, b.length ? [...a, ...b] : a, (m) => g.underground.sameSide(x, y + 1, z, m.x, m.y, m.z));
  }

  /** Delivery robots standing free on the pavement near the player: a point beside one (hack it there). */
  private machines(rMin: number, rMax: number): { x: number; z: number; nx: number; nz: number }[] {
    const p = this.g.player.pos, W = this.g.world, out: { x: number; z: number; nx: number; nz: number; d: number }[] = [];
    for (const r of this.g.future.robots.list) {
      if (!r.alive || r.mal || r.state >= RState.Down || r.onRoad) continue;
      const d = Math.hypot(r.x - p.x, r.z - p.z);
      if (d < rMin || d > rMax) continue;
      // The guards stand out on the side away from the buildings (square to its heading).
      let nx = Math.cos(r.yaw), nz = -Math.sin(r.yaw);
      if (!W.standable(r.x + nx * 4.5, r.z + nz * 4.5)) { nx = -nx; nz = -nz; }
      if (!W.standable(r.x + nx * 4.5, r.z + nz * 4.5)) continue;
      out.push({ x: r.x, z: r.z, nx, nz, d });
    }
    return out.sort((a, b) => a.d - b.d);
  }

  /**
   * Trees near the player (street and park trees standing), nearest first, each with a way out to
   * open ground (n: away from the buildings).
   */
  private trees(rMin: number, rMax: number): { x: number; z: number; nx: number; nz: number; height: number }[] {
    const p = this.g.player.pos, W = this.g.world, out: { x: number; z: number; nx: number; nz: number; height: number; d: number }[] = [];
    this.g.props.query(p.x, p.z, rMax, (t) => {
      if (!t.tree || t.broken) return;
      const d = Math.hypot(t.x - p.x, t.z - p.z);
      if (d < rMin || d > rMax) return;
      // The first of eight ways round it that is clear of buildings for a good stretch.
      const a0 = ((t.x * 0.37 + t.z * 0.11) % 1) * Math.PI * 2;
      for (let k = 0; k < 8; k++) {
        const a = a0 + (k / 8) * Math.PI * 2, nx = Math.sin(a), nz = Math.cos(a);
        if (W.buildingAt(t.x + nx * 4, t.z + nz * 4) || W.buildingAt(t.x + nx * 9, t.z + nz * 9)) continue;
        out.push({ x: t.x, z: t.z, nx, nz, height: t.height, d });
        return;
      }
    });
    return out.sort((a, b) => a.d - b.d);
  }

  /**
   * Cemeteries near the player, nearest first: a spot on the gravel path before each mausoleum or
   * monument (plan/cell placeCemetery), n along the path towards the gate.
   */
  private cemeteries(rMin: number, rMax: number): { x: number; z: number; nx: number; nz: number }[] {
    const p = this.g.player.pos, out: { x: number; z: number; nx: number; nz: number; d: number }[] = [];
    this.g.props.query(p.x, p.z, rMax + 10, (t) => {
      if (!t.kind.startsWith('furn:tomb:')) return;
      // The model's front (−Z) faces the gate.
      const nx = -Math.sin(t.yaw), nz = -Math.cos(t.yaw), back = t.kind.endsWith(':0') ? 6.5 : 4.5;
      const x = t.x + nx * back, z = t.z + nz * back, d = Math.hypot(x - p.x, z - p.z);
      if (d >= rMin && d <= rMax) out.push({ x, z, nx, nz, d });
    });
    return out.sort((a, b) => a.d - b.d);
  }

  /** Parked cars near the player (not wrecked): a point at the kerb side, n away from the buildings. */
  private parked(rMin: number, rMax: number): { x: number; z: number; nx: number; nz: number }[] {
    const p = this.g.player.pos, W = this.g.world, out: { x: number; z: number; nx: number; nz: number; d: number }[] = [];
    for (const v of this.g.parkedCars) {
      if (v.state === VState.Wreck || v.state === VState.Crushed) continue;
      const d = Math.hypot(v.x - p.x, v.z - p.z);
      if (d < rMin || d > rMax) continue;
      let nx = Math.cos(v.yaw), nz = -Math.sin(v.yaw);
      if (!W.standable(v.x + nx * 5, v.z + nz * 5)) { nx = -nx; nz = -nz; }
      if (!W.standable(v.x + nx * 5, v.z + nz * 5)) continue;
      out.push({ x: v.x, z: v.z, nx, nz, d });
    }
    return out.sort((a, b) => a.d - b.d);
  }

  /**
   * A sabotage went through: the machines round about are wrecked (robots knocked over, parked
   * cars smashed where they stand), the lamps put out, and the pavement grown over with moss.
   */
  private sabotaged(x: number, z: number): void {
    const g = this.g, R = 10;
    for (const r of g.future.robots.list) if (r.alive && r.state < RState.Down && Math.hypot(r.x - x, r.z - z) < R) g.future.robots.knock(r, (r.x - x) * 60, 300, (r.z - z) * 60);
    for (const v of [...g.parkedCars]) {
      if (v.state === VState.Wreck || v.state === VState.Crushed || Math.hypot(v.x - x, v.z - z) > R * 0.7) continue;
      g.traffic.wreckIt(v);
      g.vehicles.makeWreck(v, v.x, v.y + 0.5, v.z, 0, -800, 0);
      v.damage = Math.max(v.damage, 0.6);
    }
    g.props.query(x, z, R * 1.4, (p) => { if (!p.broken && p.kind.includes('lamp') && Math.hypot(p.x - x, p.z - z) < R * 1.4) g.props.darken(p); });
    this.casts.rewild(x, z, R);
  }

  /** A bank to take (the Syndicate's heist): the banks near the player, then the jewellers, then the shops of the tallest buildings. */
  private banks(rMin: number, rMax: number): { x: number; z: number; nx: number; nz: number }[] {
    const p = this.g.player.pos, W = this.g.world, out: { x: number; z: number; nx: number; nz: number; f: number }[] = [];
    for (const r of W.buildingsIn(p.x - rMax, p.z - rMax, p.x + rMax, p.z + rMax)) {
      const d = r.desc;
      if (!r.alive || !(d.shopfront || d.use === 'retail') || (d.floors < 3 && tradeOf(d) !== 'bank' && tradeOf(d) !== 'jeweller')) continue;
      const door = doorOf(d), dist = Math.hypot(door.x - p.x, door.z - p.z);
      if (dist < rMin || dist > rMax || !W.standable(door.x + door.nx * 3, door.z + door.nz * 3)) continue;
      const t = tradeOf(d);
      out.push({ ...door, f: d.floors + (d.shopfront ? 0.5 : 0) + (t === 'bank' ? 1000 : t === 'jeweller' ? 500 : 0) });
    }
    return out.sort((a, b) => b.f - a.f);
  }

  /** Open ground in front of the city's landmarks near the player: the circle's centre, the way out, which landmark. */
  private landmarkSpots(rMin: number, rMax: number): { x: number; z: number; nx: number; nz: number; kind: string }[] {
    const p = this.g.player.pos, W = this.g.world, out: { x: number; z: number; nx: number; nz: number; kind: string; d: number }[] = [];
    for (const lm of this.g.macro.landmarks ?? []) {
      if (lm.kind === 'airport' || lm.cell < 0) continue;
      const nx = Math.sin(lm.angle), nz = -Math.cos(lm.angle);
      // From the edge of the front square inwards: the first point clear of the structure.
      for (let v = -lm.hv + 4; v < -lm.hv + 16 && v < 0; v += 2) {
        const [x, z] = siteToWorld(lm, 0, v);
        const d = Math.hypot(x - p.x, z - p.z);
        if (d < rMin || d > rMax) break;
        if (W.landmarks?.onFootprint(x, z, 3.5) || W.buildingAt(x, z)) continue;
        out.push({ x, z, nx, nz, kind: lm.kind, d });
        break;
      }
    }
    return out.sort((a, b) => a.d - b.d);
  }

  /** A tagging crime's tag on the wall. */
  private tagOf(c: Tagging, f: Faction): Tag {
    const S = c.spot!;
    return { x: S.x, y: S.y, z: S.z, nx: S.nx, nz: S.nz, archetype: f.archetype, seed: c.seed };
  }

  /** Move a group's turf at a crime's site; streets changing hands are redrawn and told. */
  private turf(c: Crime, f: Faction, amount: number): void {
    const changed = shift(this.factions, this.cellAt(c.x, c.z), f.id, amount);
    if (!changed.length) return;
    for (const x of changed) if (x.to >= 0) this.g.city.turfTaken(x.cell, x.to);
    this.g.map.setTurf(this.factions);
    const lost = changed.filter((x) => x.from === f.id).length, won = changed.filter((x) => x.to === f.id).length;
    this.factionStats.lost += lost;
    this.factionStats.gained += won;
    const who = `<b style="color:${f.palette.map}">${f.emblem} ${f.name}</b>`;
    if (lost) this.tellGroup(f, `${who} lost their grip on ${lost > 1 ? `${lost} blocks` : 'a block'}`, 'info', c);
    else if (won) this.tellGroup(f, `${who} took over ${won > 1 ? `${won} more blocks` : 'another block'}`, 'warn', c);
  }

  /** Turf, tags and hideouts for a save (SaveData.factions). */
  saveFactions(): { turf: unknown; tags: Tag[]; hideouts: unknown[]; bosses: unknown[]; relations: Record<string, number> } {
    return { turf: saveFactions(this.factions, this.factionStats), tags: this.graffiti.tags.map((t) => ({ ...t })), hideouts: saveHideouts(this.factions, this.hideouts), bosses: saveBosses(this.factions, this.bosses, this.notoriety), relations: saveGroupRelations(this.g.relations, this.relBase) };
  }

  /** Put saved turf, tags and hideouts back (null: the seeded turf, no tags, hideouts not yet found). */
  restoreFactions(d: { turf: unknown; tags: unknown; hideouts?: unknown; bosses?: unknown; relations?: unknown } | null): void {
    restoreGroupRelations(this.g.relations, this.relBase, d?.relations ?? null);
    const stats = restoreFactions(this.factions, d?.turf ?? null);
    this.factionStats = { stopped: 0, succeeded: 0, tags: 0, lost: 0, gained: 0, brawls: 0, busts: 0, drifted: 0, ...stats };
    for (const gd of this.guards.values()) gd.standDown();
    this.guards.clear();
    this.posted.clear();
    this.hideouts = restoreHideouts(this.factions, d?.hideouts ?? null);
    this.bosses = planBosses(this.factions, this.g.settings.seed);
    this.notoriety = this.factions.factions.map(() => 0);
    restoreBosses(this.factions, this.bosses, this.notoriety, d?.bosses ?? null);
    this.collapsedTold.clear();
    for (const f of this.factions.factions) if (this.collapsed(f.id)) this.collapsedTold.add(f.id);
    this.heatHour = Math.floor(this.g.sky.hoursAbs);
    this.driftHour = Math.floor(this.g.sky.hoursAbs);
    this.hideKey = '';
    const tags = Array.isArray(d?.tags) ? (d!.tags as unknown[]).filter((t): t is Tag => {
      const o = t as Tag;
      return !!o && [o.x, o.y, o.z, o.nx, o.nz, o.seed].every(Number.isFinite) && typeof o.archetype === 'string';
    }) : [];
    this.graffiti.restore(tags);
    this.g.map.setTurf(this.factions);
  }

  // ================================================================== turf over time, hideouts

  /** Off-screen drift once per game hour (catching up at most DRIFT.maxCatchUp hours after a jump). */
  private driftTurf(): void {
    const h = Math.floor(this.g.sky.hoursAbs);
    if (this.driftHour < 0 || h < this.driftHour) { this.driftHour = h; return; }
    if (h === this.driftHour) return;
    const from = Math.max(this.driftHour + 1, h - DRIFT.maxCatchUp + 1);
    let changed = 0;
    const p = this.g.player.pos, here = this.cellAt(p.x, p.z);
    let hereNow: { from: number; to: number } | null = null;
    for (let k = from; k <= h; k++) {
      for (const x of drift(this.factions, this.g.settings.seed, k)) { changed++; if (x.cell === here) hereNow = x; if (x.to >= 0) this.g.city.turfTaken(x.cell, x.to); }
    }
    this.driftHour = h;
    if (!changed) return;
    this.factionStats.drifted += changed;
    this.g.map.setTurf(this.factions);
    // Told only when it is the street the player stands in.
    if (hereNow) {
      const F = this.factions.factions, to = hereNow.to >= 0 ? F[hereNow.to] : null, was = hereNow.from >= 0 ? F[hereNow.from] : null;
      const where = this.g.story?.where(p.x, p.z) ?? '';
      if (to) { this.tellGroup(to, `<b style="color:${to.palette.map}">${to.emblem} ${to.name}</b> ${was ? `pushed ${inSentence(was)} out of` : 'moved into'} this block`, 'warn', p); if (was) this.g.story?.note(this.g.story.group(was), `${to.name} pushed them out of a block ${where}`, { x: p.x, z: p.z }); }
      else if (was) this.tellGroup(was, `<b style="color:${was.palette.map}">${was.emblem} ${was.name}</b> lost their hold on this block`, 'info', p);
    }
  }

  /** The player learns where a group's hideout is (spotted, or a cuffed member told). */
  private reveal(f: number, how: 'seen' | 'told', by?: PedAgent): void {
    const h = this.hideouts[f], F = this.factions.factions[f];
    if (!h || !F || h.found || !h.door || h.bustedUntil > this.g.sky.hoursAbs) return;
    h.found = true;
    this.hideKey = '';
    const who = `<b style="color:${F.palette.map}">${F.emblem} ${F.name}</b>`;
    const S = this.g.story, D = h.door, where = S?.where(D.x, D.z) ?? '';
    S?.place(`group:${F.archetype}`, null);
    // A cuffed member says it to the hero's face (an important bubble); else a toast.
    if (how === 'told' && by && S) S.say(by, S.group(F), pickLine(HIDEOUT_TOLD).replace('{where}', where || 'round the corner'), { x: D.x, z: D.z, src: 'told' });
    else this.tellGroup(F, how === 'seen' ? `You found the hideout of ${who} ${where} — marked on your map` : `A cuffed member of ${who} gave up their hideout ${where} — marked on your map`, 'info', D);
    S?.place(`group:${F.archetype}`, { x: D.x, z: D.z, label: `Their hideout ${where}`.trim() });
  }

  /**
   * Hideouts: placed in the group's stash cell once the player is near it, spotted when passed, guards
   * posted while the player is close, moved after a bust once the group has lain low.
   */
  private updateHideouts(dt: number): void {
    this.hideT -= dt;
    if (this.hideT > 0) return;
    this.hideT = 0.5;
    const g = this.g, p = g.player.pos, now = g.sky.hoursAbs, F = this.factions, cells = g.macro.cells;
    for (const h of this.hideouts) {
      const f = F.factions[h.faction];
      if (!f) continue;
      // Lying low after a bust: then set up again in its strongest cell, behind another door.
      if (h.bustedUntil > 0 && now >= h.bustedUntil) { h.bustedUntil = -1; h.door = null; h.found = false; h.cell = hideoutCell(F, f.id); this.hideKey = ''; }
      if (h.bustedUntil > now) continue;
      if (!h.door) {
        const cell = h.cell >= 0 && F.holder[h.cell] === f.id ? h.cell : hideoutCell(F, f.id);
        if (cell < 0) continue;
        h.cell = cell;
        const c = cells[cell];
        if (Math.hypot(c.centroid[0] - p.x, c.centroid[1] - p.z) > c.radius + HIDEOUTS.placeR) continue;
        h.door = pickDoor(this.doorsIn(cell), g.settings.seed, f.id, h.moves, c.centroid[0], c.centroid[1], c.radius);
        if (!h.door) continue;
      }
      const D = h.door, d = Math.hypot(D.x - p.x, D.z - p.z);
      if (!h.found && d < HIDEOUTS.spotR && this.visible(D.x, g.world.groundHeight(D.x, D.z) + 1.5, D.z)) this.reveal(f.id, 'seen');
      // Guards at the door while the player is around.
      const gd = this.guards.get(f.id);
      if (gd && !gd.active) this.guards.delete(f.id);
      if (!this.guards.has(f.id) && d < HIDEOUTS.guardR && (d > HIDEOUTS.guardMin || !this.visible(D.x, g.world.groundHeight(D.x, D.z) + 1, D.z)) && this.actorCount < ACTOR_BUDGET - 6 && !this.posted.has(f.id)) {
        const c = new HideoutGuard(this.world, hash32(g.settings.seed ^ (f.id * 7919) ^ Math.floor(now * 4)), D);
        if (heatOf(this.notoriety[f.id]) !== 'calm') c.extra = 1;
        if (this.begin(c, f)) { this.guards.set(f.id, c); this.posted.add(f.id); }
      } else if (gd && d > HIDEOUTS.leaveR && !gd.committed) { gd.standDown(); this.guards.delete(f.id); }
      // Gone far enough: next time the guards are back at the door.
      if (d > HIDEOUTS.leaveR) this.posted.delete(f.id);
    }
    this.hideoutMarkers();
  }

  /**
   * A group's members standing guard over something at a spot (the glowing stone they found,
   * game/sidekick): two or three of them round it, defending it like a hideout door. Null: none
   * could be posted (too many actors about, nobody to spawn).
   */
  postGuards(at: { x: number; z: number; nx: number; nz: number }, faction: number, extra = 0, opts: { lead?: 'boss' | 'lt'; size?: number; gun?: number; hp?: number } = {}): HideoutGuard | null {
    const f = this.factions.factions[faction];
    if (!f || this.collapsed(f.id) || this.actorCount >= ACTOR_BUDGET - 6) return null;
    const c = new HideoutGuard(this.world, hash32(this.g.settings.seed ^ (faction * 104729) ^ Math.floor(this.g.sky.hoursAbs * 4) ^ Math.round(at.x * 31 + at.z * 17)), at);
    c.extra = extra;
    c.size = opts.size ?? 0;
    c.leadBy = opts.lead ?? null;
    if (opts.gun !== undefined) c.gunChance = opts.gun;
    if (opts.hp !== undefined) c.hpMul = opts.hp;
    return this.begin(c, f) ? c : null;
  }

  /** Doors of ordinary buildings (no shops) in a macro cell. */
  private doorsIn(cell: number): { x: number; z: number; nx: number; nz: number }[] {
    // (Only once the cell is loaded, all of it: the pick is the same whichever way the player came.)
    const c = this.g.macro.cells[cell], W = this.g.world;
    const out: { x: number; z: number; nx: number; nz: number }[] = [];
    for (const r of W.cellBuildings(cell)) {
      const d = r.desc;
      if (!r.alive || d.shopfront || d.use === 'retail' || d.floors <= 0) continue;
      const door = doorOf(d);
      if (!pointInPoly(c.poly, door.x, door.z) || !W.standable(door.x + door.nx * 3, door.z + door.nz * 3)) continue;
      out.push(door);
    }
    return out;
  }

  /**
   * Sewer dens: a crew is posted in a hideout room off the sewers when the player comes within
   * DENS.postR of it (not while it is cleared out), stood down when they go before a fight. Checked
   * with the hideouts (twice a second).
   */
  private updateDens(dt: number): void {
    this.denT -= dt;
    if (this.denT > 0) return;
    this.denT = 0.5;
    const g = this.g, U = g.underground, p = g.player.pos, now = g.sky.hoursAbs;
    if (!U) return;
    for (const [id, den] of this.dens) {
      if (den.wasSubdued && !this.denCleared.has(id)) this.denCleared.set(id, { until: now + DENS.clearedFor, busted: false, faction: den.faction });
      if (!den.active) { this.dens.delete(id); continue; }
      const S = den.site;
      if (!den.committed && Math.hypot(S.cx - p.x, S.cz - p.z) > DENS.leaveR) { den.standDown(); this.dens.delete(id); }
    }
    for (const [id, c] of this.denCleared) if (c.until <= now) this.denCleared.delete(id);
    if (this.actorCount > ACTOR_BUDGET - 8) return;
    this.denRooms ??= U.rooms.rooms.filter((r) => r.kind === 'hideout');
    for (const r of this.denRooms) {
      if (this.dens.has(r.id) || this.denCleared.has(r.id)) continue;
      if (Math.abs(r.ox - p.x) > DENS.postR || Math.abs(r.oz - p.z) > DENS.postR || Math.hypot(r.ox - p.x, r.oz - p.z) > DENS.postR || Math.abs(r.y - p.y) > 12) continue;
      const site = this.denSite(r);
      if (!site) continue;
      const den = new SewerDen(this.world, hash32(g.settings.seed ^ (r.id * 2654435761) ^ Math.floor(now)), site);
      const [mx, mz] = roomW(r, (r.main.u0 + r.main.u1) / 2, (r.main.v0 + r.main.v1) / 2);
      if (this.begin(den, this.factionAt(mx, mz))) this.dens.set(r.id, den);
      break;
    }
  }
  private denRooms: import('../../underground/rooms').Room[] | null = null;
  private denT = 0;

  /** A hideout room's crew spots, stash and middle in world terms (null: its floor is not there). */
  private denSite(r: import('../../underground/rooms').Room): DenSite | null {
    const U = this.g.underground, L = denLayout(r), m = r.main;
    const at = (u: number, v: number) => { const [x, z] = roomW(r, u, v); return { x, z, y: U.floorAt(x, r.y + 0.5, z) }; };
    const spots: DenSite['spots'] = [];
    L.crew.forEach((c, i) => {
      const q = at(c.u, c.v), [fx, fz] = roomW(r, c.fu, c.fv);
      if (q.y !== null) spots.push({ x: q.x, y: q.y, z: q.z, fx, fz, sit: i < 3 });
    });
    const st = at(L.stash.u - 0.9, L.stash.v - 0.45), mid = at((m.u0 + m.u1) / 2, (m.v0 + m.v1) / 2);
    if (spots.length < 3 || st.y === null || mid.y === null) return null;
    return { room: r.id, spots, stash: { x: st.x, y: st.y, z: st.z }, cx: mid.x, cy: mid.y, cz: mid.z };
  }

  /** A cleared den whose stash is in reach and not busted yet (crew all down), or null. */
  private denBustable(): { id: number; site: DenSite; c: { until: number; busted: boolean; faction: number } } | null {
    const p = this.g.player.pos;
    for (const [id, c] of this.denCleared) {
      if (c.busted) continue;
      const den = this.dens.get(id), r = this.g.underground.rooms.rooms[id];
      if (den && den.active && den.standing > 0) continue;
      const site = den?.site ?? (r ? this.denSite(r) : null);
      if (site && Math.hypot(site.stash.x - p.x, site.stash.z - p.z) < DENS.useR && Math.abs(site.stash.y - p.y) < 1.5) return { id, site, c };
    }
    return null;
  }

  /** E at a den's stash: busted — karma, and the group that keeps it loses some ground above. */
  private bustDen(d: { id: number; site: DenSite; c: { until: number; busted: boolean; faction: number } }): void {
    const g = this.g, f = this.factions.factions[d.c.faction] ?? null;
    d.c.busted = true;
    d.c.until = Math.max(d.c.until, g.sky.hoursAbs + DENS.bustedFor);
    this.factionStats.busts++;
    g.player.action = { id: 'kick', t0: g.player.animClock, dur: 0.7 };
    this.sound('punch_impact', d.site.stash.x, d.site.stash.y + 0.5, d.site.stash.z, 1, 0.6);
    this.reward({ karma: 12, why: f ? `busted a sewer den of ${inSentence(f)}` : 'busted a sewer den', rep: 3, news: 'den busted', stopped: true });
    if (f) {
      const changed = shift(this.factions, this.cellAt(d.site.cx, d.site.cz), f.id, SHIFT.bust * DENS.turf, 0.6);
      this.factionStats.lost += changed.filter((x) => x.from === f.id).length;
      g.map.setTurf(this.factions);
      this.heat(f.id, NOTORIETY.bust * DENS.turf);
      this.checkCollapse(f.id);
    }
    if (f) this.tellGroup(f, `You busted a sewer den of <b style="color:${f.palette.map}">${f.emblem} ${f.name}</b>`, 'info', { x: d.site.cx, z: d.site.cz });
    else g.powerHud.toast('You busted a den in the sewers', 'info');
  }

  /** The hideout at the player's feet that can be busted now (guards out of the way), or null. */
  private bustable(): Hideout | null {
    const p = this.g.player.pos, now = this.g.sky.hoursAbs;
    for (const h of this.hideouts) {
      if (!h.door || h.bustedUntil > now || Math.hypot(h.door.x - p.x, h.door.z - p.z) > HIDEOUTS.useR) continue;
      const gd = this.guards.get(h.faction);
      if (gd && gd.active && gd.guarding > 0) return null;
      return h;
    }
    return null;
  }

  /** E at a hideout's door: the stash is busted — a big loss of turf for the group; it lies low. */
  private bust(h: Hideout): void {
    const g = this.g, f = this.factions.factions[h.faction];
    h.bustedUntil = g.sky.hoursAbs + HIDEOUTS.lieLow;
    h.found = true;
    h.moves++;
    this.factionStats.busts++;
    g.player.action = { id: 'kick', t0: g.player.animClock, dur: 0.7 };
    this.sound('punch_impact', h.door!.x, g.player.pos.y + 1, h.door!.z, 1, 0.6);
    this.reward({ karma: 20, why: `busted the stash of ${inSentence(f)}`, rep: 5, news: 'hideout busted', stopped: true });
    const changed = shift(this.factions, h.cell, f.id, SHIFT.bust, 0.6);
    // Its stash block is lost outright (no longer held: the turf map shows it); its home ground comes back with drift.
    const left = this.factions.influence[f.id][h.cell] - (HOLD - SHIFT.bustBelow);
    if (left > 0) for (const x of shift(this.factions, h.cell, f.id, -left, 0)) {
      const was = changed.find((y) => y.cell === x.cell);
      if (was) was.to = x.to; else changed.push(x);
    }
    this.factionStats.lost += changed.filter((x) => x.from === f.id).length;
    g.map.setTurf(this.factions);
    this.tellGroup(f, `You busted the stash of <b style="color:${f.palette.map}">${f.emblem} ${f.name}</b>${changed.length ? ` — they lost ${changed.filter((x) => x.from === f.id).length || 'some'} ${changed.length === 1 ? 'block' : 'blocks'}` : ''}. They will lie low for a while.`, 'info', h.door!);
    // (They move house: the old door is no use any more.)
    g.story?.place(`group:${f.archetype}`, null);
    this.hideKey = '';
    this.heat(f.id, NOTORIETY.bust);
    this.checkCollapse(f.id);
    g.gm?.hurt(f, 'stash');
  }

  /** Found hideouts on the map (a diamond in the group's colour; grey while it lies low). */
  private hideoutMarkers(): void {
    const now = this.g.sky.hoursAbs, list: MapMarker[] = [];
    for (const h of this.hideouts) {
      const f = this.factions.factions[h.faction];
      if (!f || !h.door || !h.found) continue;
      const busted = h.bustedUntil > now;
      list.push({ x: h.door.x, z: h.door.z, color: busted ? '#8a8f98' : f.palette.map, kind: busted ? 'dot' : 'core', title: busted ? `${f.emblem} ${f.name}: hideout (busted)` : `${f.emblem} ${f.name}: hideout — bust the stash (E at the door)` });
    }
    const key = list.map((m) => `${m.kind}${Math.round(m.x)},${Math.round(m.z)}`).join(';');
    if (key !== this.hideKey) { this.hideKey = key; this.g.map.setMarkers('hideouts', list); }
  }

  private make(kind: CrimeKind, seed: number, near: { x: number; z: number } | null): Crime {
    return KINDS[kind].make(this.world, seed, near);
  }

  private startRoll(r: CrimeRoll): boolean {
    if (this.actorCount > ACTOR_BUDGET - 6 || this.crimes.filter((c) => c.active).length >= 3) return false;
    if (this.g.player.height > 6 || this.g.underground.feetUnder(this.g.player.pos.x, this.g.player.pos.y, this.g.player.pos.z)) return false;
    return this.begin(this.make(r.kind, r.seed, null));
  }

  /**
   * The game master brings a group's story back (game/gm): one of the group's own operations near
   * the hero, in its turf (the hero's own street when it is theirs, else its nearest block within
   * 450 m). Same budget and rules as the crime director's; null when it cannot happen now.
   */
  startFor(fid: number, u: number, seed: number, boss = false): Crime | null {
    const g = this.g, p = g.player.pos, f = this.factions.factions[fid];
    if (!f || this.collapsed(fid) || this.director.setting === 'off') return null;
    if (this.actorCount > ACTOR_BUDGET - 6 || this.crimes.filter((c) => c.active).length >= SETTING_MAX[this.director.setting]) return null;
    if (g.player.height > 6 || g.underground.feetUnder(p.x, p.y, p.z) || g.indoorsAt(p.x, p.y + 0.5, p.z) || g.intro) return null;
    const here = this.cellAt(p.x, p.z), F = this.factions, cells = g.macro.cells;
    let near: { x: number; z: number } | null = null;
    if (here < 0 || F.holder[here] !== fid) {
      let bd = 450;
      for (let i = 0; i < F.holder.length; i++) {
        if (F.holder[i] !== fid) continue;
        const [x, z] = cells[i].centroid, d = Math.hypot(x - p.x, z - p.z);
        if (d < bd) { bd = d; near = { x, z }; }
      }
      if (!near) return null;
    }
    const district = cells[here >= 0 ? here : 0].district;
    const ops = { ...ARCHETYPES[f.archetype].kinds, brawl: 0 };
    const kind = pickKind(groupWeights(kindWeights(district, g.sky.hour), ops), u);
    const c = this.make(kind, seed, near);
    // (A boss back on the street leads it: the game master's comeback.)
    const devBoss = this.devBoss;
    if (boss) this.devBoss = true;
    const ok = this.begin(c, f);
    this.devBoss = devBoss;
    if (!ok) return null;
    this.director.ended();
    return c;
  }

  private begin(c: Crime, faction?: Faction | null): boolean {
    if (!c.setup()) { c.abort(); c.dispose(); return false; }
    // The group whose turf it is (a group-only kind just outside it: the player's cell's group).
    const p = this.g.player.pos, own = GROUP_KINDS.includes(c.kind);
    let f = faction === undefined ? this.factionAt(c.x, c.z) ?? (own ? this.factionAt(p.x, p.z) : null) : faction;
    // A collapsed group runs nothing (its streets are nobody's for now).
    if (f && faction === undefined && this.collapsed(f.id)) f = null;
    if (!f && own) { c.abort(); c.dispose(); return false; }
    if (c instanceof TurfBrawl && f) {
      // The rivals who came to take the street: whoever presses here, else any hostile group.
      const F = this.factions;
      c.rival = rivalsAt(F, this.cellAt(c.x, c.z), f.id)[0] ?? F.factions.find((o) => hostileGroups(F, f.id, o.id))?.id ?? -1;
      if (c.rival < 0) { c.abort(); c.dispose(); return false; }
    }
    if (f) this.enlist(c, f);
    if (c instanceof Ritual && f) c.element = RITUAL_ELEMENT[f.palette.name] ?? c.element;
    if (c instanceof BossOperation && f) {
      c.element = RITUAL_ELEMENT[f.palette.name] ?? c.element;
      // Its lieutenants among the guards (the boss is already promoted in enlist).
      const L = ARCHETYPES[f.archetype].lieutenant;
      for (const a of c.criminals) if (a.actor?.memo.ltSlot && !c.casters.has(a)) { c.promote(a, L.powers); a.actor.outfit = lieutenantOutfit(f, a.cit.seed); a.actor.title = `${f.emblem} ${f.name} · ${L.title}`; }
    }
    // An eco-radical with the whistle (the Beast-master) brings their dogs.
    for (const [a, cs] of c.casters) if (cs.powers.includes('whistle')) this.packs.give(c, a);
    this.crimes.push(c);
    this.stats.started++;
    return true;
  }

  /**
   * Dev / test: a crime of a kind near the player (dist m away) or at a point; by a group (its id;
   * -1: nobody) or the turf's. `lt`: 'lt' — the group's lieutenant leads it; a list of powers
   * ('bolt,fireball') — the first criminal gets those (any crime, any group or none).
   */
  spawnCrime(kind: CrimeKind, near?: { x: number; z: number }, faction?: number, lt?: string): Crime | null {
    const c = this.make(kind, (Math.random() * 2 ** 32) >>> 0, near ?? null);
    const f = faction === undefined ? undefined : this.factions.factions[faction] ?? null;
    this.devLieutenant = lt === 'lt';
    this.devBoss = lt === 'boss';
    try { if (!this.begin(c, f)) return null; } finally { this.devLieutenant = false; this.devBoss = false; }
    const powers = lt && lt !== 'lt' && lt !== 'boss' ? lt.split(',').map((x) => x.trim()).filter((x): x is VillainPower => x in VILLAIN_POWERS) : [];
    const a = c.criminals.find((x) => x.actor);
    if (powers.length && a) {
      c.casters.delete(a);
      c.promote(a, powers);
      a.actor!.title = `${a.actor!.title ?? KINDS[c.kind].criminal} · ${powers.join(', ')}`;
    }
    return c;
  }

  crimeOf(a: PedAgent): Crime | null {
    const id = a.actor?.owner;
    return id === undefined ? null : this.crimes.find((c) => c.id === id) ?? null;
  }

  // ================================================================== per frame

  update(dt: number): void {
    const t0 = performance.now();
    const g = this.g, P = g.player;
    this.time += dt;
    const cam = g.renderer.camera;
    this.frustum.setFromProjectionMatrix(this.m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    // What the crimes see of the player.
    const V = this.view;
    V.x = P.pos.x; V.y = P.pos.y; V.z = P.pos.z; V.vx = P.vel.x; V.vz = P.vel.z; V.height = P.height; V.flying = P.flying;
    V.down = this.health.down || P.downT > 0;
    this.health.strengthRank = g.abilities.rank('strength');
    V.strength = this.playerStrength();
    this.health.update(dt);
    this.holdMenace(dt);
    this.upkeep(dt);
    this.director.update(dt);
    this.beat.update(dt);
    for (let i = this.crimes.length - 1; i >= 0; i--) {
      const c = this.crimes[i];
      c.update(dt);
      for (const e of c.events) this.onEvent(e.type, c, e.who);
      c.events.length = 0;
      // A tag in progress fades in on the wall; an interrupted one goes.
      if (c instanceof Tagging && c.spot && !c.done) {
        const f = this.factionOf(c);
        if (f && c.phase === 'commit') this.graffiti.paint(c.id, this.tagOf(c, f), c.progress / TAGGING.paintFor);
        else if (c.phase !== 'approach') this.graffiti.drop(c.id);
      }
      this.undead(c, dt);
      if (!c.active) {
        // The risen fall back into the ground with the crime.
        for (const a of c.criminals) if (a.alive && a.actor?.memo.skel) this.crumbleNow(a);
        this.bossGone(c);
        // The victim waits a while for the stolen things (lying in the street or with the player).
        const l = c.loot;
        const keep = !!l && !l.returned && Number.isFinite(l.x) && [...c.victims, ...c.extras].some((v) => v.alive && v.actor);
        c.dispose(keep);
        if (keep) this.lingering.push({ c, t: 0 });
        this.crimes.splice(i, 1);
        if (c.outcome === 'aborted') this.stats.aborted++;
        else if (c.outcome === 'escaped') this.stats.failed++;
        else this.stats.resolved++;
        this.director.ended();
        this.g.city.crimeEnded(c, c.paid);
      }
    }
    this.linger(dt);
    this.driftTurf();
    this.bossHours();
    this.updateBossOps(dt);
    this.updateHideouts(dt);
    this.updateDens(dt);
    this.bombs.update(dt);
    this.casts.update(dt);
    this.updateFleets(dt);
    this.packs.update(dt);
    this.police.update(dt);
    this.guns.update(dt);
    this.justice.update(dt);
    this.deeds.update(dt);
    this.tackle(dt);
    this.updateLoot(dt);
    this.crowdAttitude(dt);
    this.markers(dt);
    this.radio.update(dt);
    this.hud.update(dt);
    // Sounds load on first use: ask for the loops early (once audio runs).
    this.warmT -= dt;
    if (this.warmT <= 0) { this.warmT = 5; for (const id of ['siren_loop', 'alarm_bell']) g.audio.loop(id)?.stop(); }
    if (!this.devDone) this.installDev();
    const ms = performance.now() - t0;
    this.stats.msAvg = this.stats.msAvg * 0.95 + ms * 0.05;
  }

  private lingering: { c: Crime; t: number }[] = [];

  // ------------------------------------------------------------------ bosses and notoriety

  /** A group's notoriety rises; the hero is told when it turns wary or hunting. */
  private heat(f: number, n: number): void {
    const to: Heat | null = raise(this.notoriety, f, n);
    const F = this.factions.factions[f];
    if (!to || !F) return;
    const who = `<b style="color:${F.palette.map}">${F.emblem} ${F.name}</b>`;
    this.tellGroup(F, to === 'hunted' ? `${who} are out for you — their people will stand and fight` : `${who} have noticed you — expect their lieutenants`, 'warn');
  }

  /** Tell the hero something about a group: a toast and a clue in its tracker thread (game/story). */
  private tellGroup(f: Faction, html: string, kind: ToastKind = 'info', at?: { x: number; z: number }, ms?: number): void {
    const S = this.g.story;
    if (!S) { this.g.powerHud.toast(html, kind, ms); return; }
    S.tell(S.group(f), html, { kind, ms, ...(at ? { x: at.x, z: at.z } : {}) });
  }

  /** A boss operation's result, seen near by (bossOpDone). */
  private tellOp(f: Faction | null, html: string, x: number, z: number): void {
    if (f) this.tellGroup(f, html, 'warn', { x, z });
    else this.g.powerHud.toast(html, 'warn');
  }

  /** Busted and the boss behind bars: the group collapses until one of the two is over. */
  collapsed(f: number): boolean {
    const now = this.g.sky.hoursAbs, b = this.bosses[f], h = this.hideouts[f];
    return !!b && !!h && b.jailedUntil > now && h.bustedUntil > now;
  }

  private checkCollapse(f: number): void {
    if (!this.collapsed(f) || this.collapsedTold.has(f)) return;
    this.collapsedTold.add(f);
    const F = this.factions.factions[f];
    this.g.progress.addKarma(30, `broke ${inSentence(F)}`);
    const html = `<b style="color:${F.palette.map}">${F.emblem} ${F.name}</b> have collapsed: their boss is behind bars and their stash is gone. Their streets are quiet for now.`;
    if (this.g.story) this.g.story.close(this.g.story.group(F), 'Collapsed: their boss is behind bars and their stash is gone', html);
    else this.g.powerHud.toast(html, 'info');
  }

  /** The boss is cuffed: behind bars for a few days. */
  private jailBoss(c: Crime, who: PedAgent): void {
    this.bossOf.delete(c);
    this.jailBossOf(who.actor?.faction ?? c.faction);
  }

  /** A group's boss goes behind bars (cuffed at a crime, or taken in after the hero beat them in the lawless district's heart). */
  jailBossOf(fid: number): void {
    const f = this.factions.factions[fid], B = f ? this.bosses[f.id] : null;
    if (!f || !B || B.jailedUntil > this.g.sky.hoursAbs) return;
    this.g.city.bossJailed(f.id);
    const until = jail(B, this.g.sky.hoursAbs);
    const days = Math.max(1, Math.round((until - this.g.sky.hoursAbs) / 24));
    this.tellGroup(f, `<b style="color:${f.palette.map}">${f.emblem} ${B.name}</b> is behind bars — for ${days} days, if the walls hold`, 'info');
    this.checkCollapse(f.id);
  }

  /** A boss's crime ended without an arrest: if the hero was on to them, they got away (with a grudge). */
  private bossGone(c: Crime): void {
    const a = this.bossOf.get(c);
    if (!a) return;
    this.bossOf.delete(c);
    const f = this.factions.factions[a.actor?.faction ?? c.faction], B = f ? this.bosses[f.id] : null;
    // Not an escape: cuffed, behind bars meanwhile, or left lying (knocked out or given up; the beating already counted).
    if (!f || !B || a.actor?.state === 'arrested' || B.jailedUntil > this.g.sky.hoursAbs || a.actor?.memo.down || !(c.playerInvolved || a.actor?.hitByPlayer)) return;
    B.escapes++;
    this.heat(f.id, NOTORIETY.escaped);
    this.tellGroup(f, `<b style="color:${f.palette.map}">${f.emblem} ${B.name}</b> got away — and will remember you`, 'warn', c);
  }

  /** The seeded faction table: where the groups' feelings for each other drift back to. */
  private readonly relBase = defaultRelations();

  /**
   * Game hours for the groups' feelings for each other (factions/relations.ts driftGroups): two groups
   * both hunting the hero draw together (rivals may call a truce: no more brawls), time pulls every
   * pair back towards the seeded table.
   */
  private groupHours(hours: number): void {
    const F = this.factions.factions;
    const byArch = new Map(F.map((f) => [f.archetype, f] as const));
    const hunting = (a: ArchetypeId) => { const f = byArch.get(a); return !!f && heatOf(this.notoriety[f.id] ?? 0) === 'hunted'; };
    for (const x of driftGroups(this.g.relations, this.relBase, F.map((f) => f.archetype), hunting, hours)) {
      const A = byArch.get(x.a)!, B = byArch.get(x.b)!;
      const name = (f: Faction) => `<b style="color:${f.palette.map}">${f.emblem} ${f.name}</b>`;
      this.tellGroup(A, x.war ? `The truce is over: ${name(A)} and ${name(B)} are at war again` : `${name(A)} and ${name(B)} have called a truce — against you`, 'warn', undefined, 6000);
      this.g.story?.note(this.g.story.group(B), x.war ? `The truce with ${A.name} is over` : `Called a truce with ${A.name} — against you`);
    }
  }

  /** Once per game hour: notoriety fades; a boss whose time is up breaks out; a collapse ends. */
  private bossHours(): void {
    const now = this.g.sky.hoursAbs, h = Math.floor(now);
    if (this.heatHour < 0 || h < this.heatHour) { this.heatHour = h; return; }
    if (h === this.heatHour) return;
    const hours = Math.min(48, h - this.heatHour);
    this.groupHours(hours);
    fade(this.notoriety, hours);
    this.heatHour = h;
    for (const B of this.bosses) {
      const f = this.factions.factions[B.faction];
      if (B.jailedUntil > 0 && now >= B.jailedUntil) {
        B.jailedUntil = -1;
        // Out again, and not in a forgiving mood.
        this.notoriety[B.faction] = Math.max(this.notoriety[B.faction], NOTORIETY.wary);
        this.tellGroup(f, `<b style="color:${f.palette.map}">${f.emblem} ${B.name}</b> broke out of jail`, 'warn');
        this.g.gm?.brokeOut(f);
      }
      if (this.collapsedTold.has(B.faction) && !this.collapsed(B.faction)) { this.collapsedTold.delete(B.faction); this.g.gm?.returned(f); }
    }
  }

  // ------------------------------------------------------------------ boss operations

  /**
   * Now and then (BOSS_OP.every s) a group whose turf the hero is in or next to may send its boss
   * out with a big crew (factions/Bosses bossOpChance): room for a threat event, actors to spare,
   * the hero out in the street at human size.
   */
  private updateBossOps(dt: number): void {
    for (const [c, ev] of this.bossOps) if (!c.active && (!ev || !ev.active)) this.bossOps.delete(c);
    this.bossOpT -= dt;
    if (this.bossOpT > 0) return;
    this.bossOpT = BOSS_OP.every;
    const g = this.g, p = g.player.pos;
    if (this.director.setting === 'off' || this.bossOps.size || !g.threats?.canHost() || this.actorCount > ACTOR_BUDGET - BOSS_OP.room) return;
    if (g.player.height > 6 || g.underground.feetUnder(p.x, p.y, p.z) || g.indoorsAt(p.x, p.y + 0.5, p.z) || g.intro) return;
    const here = this.cellAt(p.x, p.z);
    if (here < 0) return;
    const F = this.factions, now = g.sky.hoursAbs;
    const near = new Set<number>();
    for (const i of [here, ...F.near[here]]) if (F.holder[i] >= 0) near.add(F.holder[i]);
    for (const f of near) {
      if ([...this.bossOf.values()].some((a) => a.alive && a.actor?.faction === f)) continue;
      const ch = bossOpChance(this.bosses[f], this.notoriety[f] ?? 0, now, this.collapsed(f));
      // (In Normal mode the game master plans it ahead and has it cased first: `planOp`.)
      if (ch > 0 && Math.random() < ch && (g.gm?.planOp(F.factions[f]) || this.startBossOp(f))) return;
    }
  }

  /** A group's boss comes out for its set piece (near a point, or in a ring round the player). */
  startBossOp(fid: number, near: { x: number; z: number } | null = null, site: BossSite | null = null): BossOperation | null {
    const f = this.factions.factions[fid], B = this.bosses[fid];
    if (!f || !B) return null;
    const c = new BossOperation(this.world, (Math.random() * 2 ** 32) >>> 0, BOSS_KINDS[f.archetype].op, near, site);
    if (!this.begin(c, f)) return null;
    // (Not with a stand-in: enlist made the boss lead it, or it is called off.)
    if (this.bossOf.get(c) !== c.boss) { c.abort(); c.dispose(); this.crimes.splice(this.crimes.indexOf(c), 1); return null; }
    B.opAt = this.g.sky.hoursAbs;
    this.bossOps.set(c, null);
    const who = `<b style="color:${f.palette.map}">${f.emblem} ${bossLabel(this.factions, B)}</b>`;
    const what = c.kind === 'heist' ? 'is taking a bank' : c.kind === 'takeover' ? 'is coming to take a street' : c.kind === 'uprising' ? 'is going to turn the city\'s robots' : c.landmark === 'cemetery' ? 'is gathering a great circle in the cemetery' : c.landmark === 'cathedral' ? 'is gathering a great circle before the cathedral' : 'is gathering a great circle';
    this.tellGroup(f, `${who} of ${inSentence(f)} ${what} ${this.g.story?.where(c.x, c.z) ?? ''} — marked on your map`, 'warn', c);
    return c;
  }

  /** Could a boss operation start now (the same checks as the roll in `updateBossOps`, without the hero's place)? */
  bossOpRoom(fid: number): boolean {
    const g = this.g, B = this.bosses[fid];
    if (!B || this.collapsed(fid) || B.jailedUntil > g.sky.hoursAbs || this.director.setting === 'off' || this.bossOps.size || !g.threats?.canHost() || this.actorCount > ACTOR_BUDGET - BOSS_OP.room) return false;
    return ![...this.bossOf.values()].some((a) => a.alive && a.actor?.faction === fid);
  }

  /** Where the group's boss operation would take place now (round the hero), its kind; null: no site. */
  bossSite(fid: number): { kind: BossOperation['kind']; site: BossSite } | null {
    const f = this.factions.factions[fid];
    if (!f) return null;
    const kind = BOSS_KINDS[f.archetype].op, site = new BossOperation(this.world, 1, kind).pickSite();
    return site ? { kind, site: { ...site } } : null;
  }

  /** A group's lookouts (crime/Lookout): casing a site, or one sent to the hero with the group's answer. */
  startLookout(fid: number, mode: 'casing' | 'taunt', site: LookoutSite | null, seed: number): Lookout | null {
    const f = this.factions.factions[fid];
    if (!f || this.collapsed(fid) || this.director.setting === 'off' || this.actorCount > ACTOR_BUDGET - 4) return null;
    const c = new Lookout(this.world, seed, mode, site);
    return this.begin(c, f) ? c : null;
  }

  /** The operation has begun: a threat event the city answers (perimeter, evacuation, SWAT). */
  private bossOpEvent(c: BossOperation): void {
    const g = this.g, f = this.factionOf(c), B = f ? this.bosses[f.id] : null;
    if (!g.threats || !f || !B) return;
    const title = `${f.emblem} ${B.name}: ${BOSS_OP_TITLE[c.kind]}`;
    const ev = new BossEvent(c, this.combat, title);
    const started = g.threats.start('boss', (Math.random() * 2 ** 32) >>> 0, { ev }, { x: c.x, z: c.z });
    this.bossOps.set(c, started ? ev : null);
  }

  /** A boss operation's work is done: what it leaves behind (the turf and the news: onEvent 'done'). */
  private bossOpDone(c: BossOperation, x: number, z: number): void {
    const g = this.g, f = this.factionOf(c), near = Math.hypot(x - g.player.pos.x, z - g.player.pos.z) < 300;
    // The site stays taped off a while (the game master's aftermath).
    if (f) g.gm?.jobDone(f, c.kind, x, z, near);
    const who = f ? `<b style="color:${f.palette.map}">${f.emblem} ${f.name}</b>` : 'The crew';
    switch (c.kind) {
      case 'heist':
        if (near) this.tellOp(f, `${who} cracked the vault — their boss is making off with the money`, x, z);
        break;
      case 'takeover': {
        // Cars round the street set alight.
        const cars = [...g.traffic.vehicles, ...g.parkedCars].filter((v) => v.state !== VState.Wreck && v.state !== VState.Crushed && Math.hypot(v.x - x, v.z - z) < 22).slice(0, 3);
        for (const v of cars) g.elements.ignite({ kind: 'car', obj: v }, 30);
        g.stimuli.emit('gunfire', x, g.world.groundHeight(x, z) + 1, z, 4, 80);
        if (near) this.tellOp(f, `${who} have taken the street — cars are burning`, x, z);
        break;
      }
      case 'uprising':
        if (g.threats) this.fleets.push(new HijackedFleet(g, g.threats.rogue, c, x, z, 12));
        if (near) this.tellOp(f, `${who} have turned the robots — machines are attacking people`, x, z);
        break;
      case 'awakening': {
        // The great burst (three rings of it) and something stirs: the city's next event comes sooner.
        this.casts.ritualBurst(c.criminals, x, z, c.element);
        g.later.after(0.6, () => this.casts.ritualBurst(c.criminals, x, z, c.element));
        if (g.threats) g.threats.clock.state.pressure += 600;
        g.camRig.addShake(0.35);
        if (near) this.tellOp(f, `${who} completed their great ritual — something stirs beneath the city`, x, z);
        break;
      }
      case 'treewake': {
        // The tree they sang to tears itself out of the ground and walks (threats/AwakenedTree).
        let tree: StreetProp | null = null, bd = 14;
        g.props.query(x, z, 14, (p) => { const d = Math.hypot(p.x - x, p.z - z); if (p.tree && !p.broken && d < bd) { bd = d; tree = p; } });
        const ev = tree && g.threats ? g.threats.start('tree', (Math.random() * 2 ** 32) >>> 0, { prop: tree }, { x, z }) : null;
        if (near) this.tellOp(f, ev ? `${who} sang a tree awake — it is tearing itself out of the ground` : `${who} finished their song — the trees round about stir`, x, z);
        if (!ev) this.casts.rewild(x, z, 14);
        break;
      }
      case 'deadrise': {
        // A last burst of bones: two more of the dead stand up, and the band roams the streets.
        this.casts.boneBurst(c.criminals, x, z);
        if (near) this.tellOp(f, `${who} raised the dead — skeletons are walking the streets`, x, z);
        break;
      }
    }
  }

  /**
   * Skeletons (VILLAINS_PLAN §3.9): knocked apart, they pull themselves together after a while —
   * as long as a necromancer of theirs is still on their feet; with none left standing they
   * crumble for good and sink into the ground. Crumbled ones are gone after the clatter.
   */
  private undead(c: Crime, dt: number): void {
    let masters = -1;
    for (const a of c.criminals) {
      const act = a.actor;
      if (!a.alive || !act?.memo.skel) continue;
      if (act.memo.crumbled) {
        act.memo.goneT = (act.memo.goneT ?? 0) + dt;
        if (act.memo.goneT > 1.2) a.alive = false;
        continue;
      }
      if (act.state !== 'ko' && a.state !== PState.Down) { act.memo.reformT = 0; continue; }
      if (masters < 0) masters = c.criminals.filter((m) => m.alive && m.actor && !m.actor.memo.skel && !subdued(m.actor) && m.state !== PState.Down).length;
      if (!masters) { this.crumbleNow(a); continue; }
      if (act.state !== 'ko') continue;
      act.memo.reformT = (act.memo.reformT ?? 0) + dt;
      if (act.memo.reformT < SKELETON.reform) continue;
      // The bones drag themselves back together.
      act.memo.reformT = 0;
      act.hp = Math.round(act.maxHp * SKELETON.reformHp);
      a.state = PState.Idle; a.vx = a.vz = a.vy = 0; a.stateT = 0;
      act.koByPlayer = false;
      setState(act, 'fight');
      act.hostile = true;
      this.casts.bonesFx(a.x, a.y, a.z, false);
    }
  }

  /** A skeleton falls apart for good: a clatter of bones, gone into the ground. */
  private crumbleNow(a: PedAgent): void {
    const act = a.actor;
    if (!act || act.memo.crumbled) return;
    act.memo.crumbled = 1;
    act.memo.goneT = 0;
    if (a.state !== PState.Down) { a.state = PState.Down; a.stateT = 0; }
    this.casts.bonesFx(a.x, a.y, a.z, true);
  }

  /** Hijacked machines: run their course; the link cut when the hackers are stopped; red dots on the map. */
  private updateFleets(dt: number): void {
    const g = this.g, p = g.player.pos, list: MapMarker[] = [];
    for (let i = this.fleets.length - 1; i >= 0; i--) {
      const F = this.fleets[i], was = F.active;
      F.update(dt);
      if (was && !F.active && F.end === 'cut' && Math.hypot(F.x - p.x, F.z - p.z) < 200) g.powerHud.toast('With the hackers stopped, the hijacked robots go dark', 'info');
      if (F.done) { this.fleets.splice(i, 1); continue; }
      for (const m of F.live()) if (Math.hypot(m.obj.x - p.x, m.obj.z - p.z) < 250) list.push({ x: m.obj.x, z: m.obj.z, color: '#ff6b5e', kind: 'dot', title: 'A hijacked machine' });
    }
    const key = list.map((m) => `${Math.round(m.x / 3)},${Math.round(m.z / 3)}`).join(';');
    if (key !== this.fleetKey) { this.fleetKey = key; g.map.setMarkers('hijack', list); }
  }

  /** After a crime: the victim (or shopkeeper) waits, upset, for their things; cheers when they come back. */
  private linger(dt: number): void {
    const p = this.g.player.pos;
    for (let i = this.lingering.length - 1; i >= 0; i--) {
      const L = this.lingering[i];
      L.t += dt;
      const l = L.c.loot!;
      let alive = 0;
      for (const v of [...L.c.victims, ...L.c.extras]) {
        const act = v.actor;
        if (!v.alive || !act || act.owner !== L.c.id || v.state === PState.Down) continue;
        alive++;
        act.goal = null;
        const d = Math.hypot(v.x - p.x, v.z - p.z);
        if (l.returned) {
          act.mood = 'happy';
          if (!act.memo.cheered) { act.memo.cheered = 1; act.action = { id: 'cheer', age: 0, dur: 2.6 }; act.memo.cheerT = L.t; }
        } else act.mood = 'sad';
        act.face = d < 20 ? { x: p.x, y: p.y + 1.5, z: p.z } : null;
      }
      const done = (l.returned && L.t - (L.c.victims[0]?.actor?.memo.cheerT ?? L.t) > 4) || L.t > 100 || alive === 0 || (!l.returned && !Number.isFinite(l.x));
      if (done) { L.c.releaseVictims(); this.lingering.splice(i, 1); }
    }
  }

  /** Actor timers, getting up after a knock-down, the budget count. */
  private upkeep(dt: number): void {
    let n = 0;
    for (const a of this.g.peds.agents) {
      const act = a.actor;
      if (!act) continue;
      // (Soldiers, the aftermath's people, the street characters, fame's people and game/people's
      // have their own budgets: response/forces, game/aftermath, game/street, game/fame, game/people, game/sidekick,
      // the grandma, the gargoyle's night tour, game/ghost.)
      if (act.role !== 'soldier' && act.owner !== AFTERMATH_OWNER && act.owner !== STREET_OWNER && act.owner !== FAME_OWNER && act.owner !== PEOPLE_OWNER && act.owner !== SIDEKICK_OWNER && act.owner !== GHOST_OWNER && act.owner !== GRANDMA_OWNER && act.owner !== GARGOYLE_OWNER) n++;
      tickActor(act, dt);
      // Knocked down: up again after a moment. Knocked out (no health left) is out of the fight for
      // good, officers and soldiers too: nobody gets back up from that.
      if (a.state === PState.Down && act.state === 'down') {
        act.upT -= dt;
        if (act.upT <= 0) {
          a.state = PState.Idle; a.vx = a.vz = a.vy = 0; a.stateT = 0;
          setState(act, act.role === 'criminal' ? 'run' : 'idle');
        }
      } else if (a.state !== PState.Down && (act.state === 'down')) setState(act, act.role === 'criminal' ? 'run' : 'idle');
      // Orphans (their owner is gone): back to ordinary life.
      if (act.owner > 0 && act.role !== 'police' && !this.crimes.some((c) => c.id === act.owner) && !this.lingering.some((l) => l.c.id === act.owner) && act.state !== 'arrested') {
        if (act.role === 'criminal' && !this.visible(a.x, a.y + 1, a.z)) a.alive = false;
        else { a.actor = undefined; if (a.state !== PState.Down) { a.state = PState.Flee; a.fear = 0; } }
      }
    }
    this.actorCount = n;
  }

  // ================================================================== events and rewards

  private onEvent(type: string, c: Crime, who?: PedAgent): void {
    const g = this.g;
    const near = (a: PedAgent) => Math.hypot(a.x - g.player.pos.x, a.z - g.player.pos.z);
    switch (type) {
      case 'ko':
        // A skeleton knocked apart counts once (it pulls itself together again).
        if (who?.actor?.memo.skel) {
          if (who.actor.koByPlayer && !who.actor.memo.koPaid) { who.actor.memo.koPaid = 1; c.playerInvolved = true; this.stats.kos++; g.progress.addKarma(3, 'knocked a skeleton apart'); }
          break;
        }
        if (who?.actor?.koByPlayer) {
          c.playerInvolved = true;
          this.stats.kos++;
          this.rep.count('kos');
          // A lieutenant counts double (and says which: the group's Brute or Enforcer).
          const fid = who.actor.faction ?? c.faction;
          const f = who.actor.memo.lt ? this.factions.factions[fid] ?? null : null;
          const lt = who.actor.memo.lt ? (f ? ARCHETYPES[f.archetype].lieutenant.title : 'Lieutenant') : null;
          const B = who.actor.memo.boss && f ? this.bosses[f.id] : null;
          if (B && f) {
            B.beaten++;
            g.progress.addKarma(KINDS[c.kind].ko * 4, `knocked out ${bossLabel(this.factions, B)} of ${inSentence(f)}`);
            this.tellGroup(f, `You knocked out <b style="color:${f.palette.map}">${f.emblem} ${B.name}</b> — the police will take them in`, 'info', who);
          } else { const name = (lt ?? KINDS[c.kind].criminal).toLowerCase(); g.progress.addKarma(KINDS[c.kind].ko * (lt ? 2 : 1), `knocked out ${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name}${f ? ` of ${inSentence(f)}` : ''}`); }
          this.rep.add(B ? 8 : lt ? 4 : 2, 'ko');
          if (fid >= 0) this.heat(fid, B ? NOTORIETY.boss : lt ? NOTORIETY.lieutenant : NOTORIETY.ko);
        }
        break;
      case 'taunt':
        if (who && c instanceof Lookout) g.gm?.taunt(c, who);
        break;
      case 'surrender':
        if (who && c instanceof Lookout && near(who) < 8) g.gm?.caught(c, who);
        if (who && near(who) < 8) {
          c.playerInvolved = true;
          g.progress.addKarma(CRIME_KARMA.surrender, `a ${KINDS[c.kind].criminal.toLowerCase()} gave up`);
          this.rep.add(1, 'surrender');
        }
        break;
      case 'arrest':
        this.rep.count('arrests');
        if (who && this.bossOf.get(c) === who) this.jailBoss(c, who);
        // A caught lookout tells when the job is (the game master's casing).
        if (who && c instanceof Lookout && g.gm?.caught(c, who)) break;
        // A cuffed group member may give the hideout away.
        if (who?.actor?.faction !== undefined && Math.random() < HIDEOUTS.tellChance) this.reveal(who.actor.faction, 'told', who);
        break;
      case 'tagged': {
        const f = this.factionOf(c);
        if (f && c instanceof Tagging) {
          this.graffiti.finish(c.id, this.tagOf(c, f));
          this.factionStats.tags++;
          this.turf(c, f, SHIFT.tag);
        }
        break;
      }
      case 'risen': {
        // One of the old dead claws out of the ground: dressed as bones, in the group's eye colour.
        const act = who?.actor;
        if (!who || !act) break;
        const f = this.factionOf(c);
        act.faction = f?.id;
        act.outfit = skeletonOutfit(f, who.cit.seed);
        act.title = `${f ? `${f.emblem} ${f.name} · ` : ''}Skeleton`;
        act.mood = 'angry';
        // Coming up: lying in the churned earth a moment, then up (upkeep).
        who.state = PState.Down; who.stateT = 0;
        setState(act, 'down');
        act.upT = 1.4;
        this.casts.riseFx(who.x, who.z);
        break;
      }
      case 'crumble':
        if (who) this.crumbleNow(who);
        break;
      case 'woken':
        // A thrall brought out of the trance by the hero.
        if (who && c instanceof Procession && near(who) < 6) {
          c.playerInvolved = true;
          g.progress.addKarma(4, 'woke someone from a trance');
          this.rep.add(1, 'woken');
        }
        break;
      case 'commit':
        // A boss operation begins: the city answers it as a threat event (perimeter, evacuation, SWAT).
        if (c instanceof BossOperation && !this.bossOps.get(c)) this.bossOpEvent(c);
        break;
      case 'broken': {
        const f = this.factionOf(c);
        if (f && Math.hypot(c.x - g.player.pos.x, c.z - g.player.pos.z) < 260) this.tellGroup(f, `With their boss down, the crew of <b style="color:${f.palette.map}">${f.emblem} ${f.name}</b> breaks and runs`, 'info', c);
        break;
      }
      case 'done': {
        // A hack went through, a ritual was completed: the group's hold on the street grows.
        const f = this.factionOf(c);
        if (!f) break;
        // (A boss operation's own result: bossOpDone.)
        if (c instanceof BossOperation) { this.factionStats.succeeded++; this.turf(c, f, SHIFT.bossOp); break; }
        this.factionStats.succeeded++;
        this.turf(c, f, SHIFT.ritual);
        g.gm?.escaped(c, f);
        if (Math.hypot(c.x - g.player.pos.x, c.z - g.player.pos.z) < 220) {
          const what = c instanceof Ritual ? 'completed a ritual' : c instanceof Sabotage ? 'wrecked the machines' : c instanceof Raising ? 'raised the dead' : c instanceof Procession ? `led ${c.taken} people away into the dark` : 'hijacked the robots';
          this.tellGroup(f, `<b style="color:${f.palette.map}">${f.emblem} ${f.name}</b> ${what} ${g.story?.where(c.x, c.z) || 'here'}`, 'warn', c);
        }
        break;
      }
      case 'failed': {
        // An operation came off: the group's hold on the street grows (a brawl's result is 'won', a
        // hack's or a ritual's is 'done').
        const f = this.factionOf(c);
        if (f && c.outcome === 'escaped' && !(c instanceof TurfBrawl) && !(c instanceof HideoutGuard) && !(c instanceof Channeling) && !(c instanceof BossOperation) && !(c instanceof Lookout)) { this.factionStats.succeeded++; this.turf(c, f, SHIFT.succeeded); }
        // Got away near the hero: someone may have seen where they went (the game master's witness).
        if (f && c.outcome === 'escaped' && !(c instanceof Lookout) && !(c instanceof BossOperation)) g.gm?.escaped(c, f);
        break;
      }
      case 'won': {
        // A turf brawl was decided: the winners take the street from the losers.
        if (!(c instanceof TurfBrawl) || c.winner < 0) break;
        const F = this.factions.factions, win = F[c.winner], lose = F[c.winner === c.faction ? c.rival : c.faction];
        this.factionStats.brawls++;
        if (Math.hypot(c.x - g.player.pos.x, c.z - g.player.pos.z) < 140) {
          this.tellGroup(win, `<b style="color:${win.palette.map}">${win.emblem} ${win.name}</b> beat ${lose ? inSentence(lose) : 'their rivals'} in a street fight ${g.story?.where(c.x, c.z) ?? ''}`, 'warn', c);
          if (lose) g.story?.note(g.story.group(lose), `Lost a street fight to ${win.name} ${g.story.where(c.x, c.z)}`.trim(), { x: c.x, z: c.z });
        }
        this.turf(c, win, SHIFT.brawlWon);
        if (lose) { this.turf(c, lose, SHIFT.brawlLost); feud(g.relations, win.archetype, lose.archetype, FEUD.brawl); }
        break;
      }
      case 'subdued':
      case 'resolved':
        // Stopped: rewarded once, as soon as they are all down or giving up (the police cuff them
        // later). Involved: a KO, a surrender in front of the player, or any blow the player landed
        // on one of them (a thief knocked down by the player and cuffed by the police counts).
        if (!c.paid && (c.playerInvolved || c.criminals.some((a) => a.actor?.hitByPlayer))) {
          c.paid = true;
          // A brawl that one side had already won: the player only cleaned up (the KOs count).
          if (c instanceof TurfBrawl && c.winner >= 0) break;
          this.stopped(c);
        }
        break;
      default:
        break;
    }
    // Loot of this crime: track it for drawing and returning.
    if (c.loot && !this.loots.some((l) => l.loot === c.loot)) {
      const obj = makeItem(c.loot.kind);
      const glint = makeGlint();
      obj.visible = glint.visible = false;
      this.group.add(obj, glint);
      this.loots.push({ loot: c.loot, crime: c, obj, glint, endT: 0, held: 0 });
    }
  }

  /** The player stopped a crime: karma, reputation, cheers; a group's operation costs it ground. */
  private stopped(c: Crime): void {
    const g = this.g;
    const clean = c.collateral === 0;
    const k = Math.round(KINDS[c.kind].resolved * (clean ? 1 + CRIME_KARMA.cleanBonus : 1));
    const by = this.factionOf(c);
    const rival = c instanceof TurfBrawl && c.rival >= 0 ? this.factions.factions[c.rival] : null;
    const who = by ? ` by ${inSentence(by)}${rival ? ` and ${inSentence(rival)}` : ''}` : '';
    this.reward({ karma: k, why: `stopped ${KINDS[c.kind].stopped}${who}${clean ? ' — nobody else hurt' : ''}`, rep: KINDS[c.kind].rep, news: 'crime stopped', stopped: true });
    this.onStopped?.(c);
    this.radio.stopped(c);
    g.gm?.met('challenge');
    if (c instanceof BossOperation && by) g.gm?.hurt(by, 'op');
    // The tracker: what the hero did to the group (quiet: the karma toast tells it).
    const S = g.story;
    if (S && by) for (const f of rival ? [by, rival] : [by]) S.note(S.group(f), `You stopped ${KINDS[c.kind].stopped} ${S.where(c.x, c.z)}`.trim(), { x: c.x, z: c.z });
    if (by) { this.factionStats.stopped++; this.turf(c, by, c instanceof BossOperation ? -SHIFT.bossOp : SHIFT.stopped); this.heat(by.id, NOTORIETY.stopped * (c instanceof BossOperation ? 2 : 1)); }
    // Breaking up a brawl: both groups lose face on that street.
    if (rival) this.turf(c, rival, SHIFT.stopped * 0.7);
  }

  /**
   * Every reward for a good deed goes through here (docs/CONVENTIONS.md "Rewards"). `why` is the karma line;
   * `news` the short reputation reason others listen to (the press waits for 'crime stopped'), default `why`.
   * `stopped`: a crime, a den, a monster or a whole event is over: it counts as stopped, the police cool off
   * (`atone`, default 1.5) and people near the hero cheer. Otherwise only karma, reputation and `count`.
   */
  /** Told of every reward (the well-known citizens: a crime stopped on the baker's street). */
  readonly onReward: ((d: { karma?: number; rep?: number; why: string; stopped?: boolean }) => void)[] = [];

  reward(d: { karma?: number; rep?: number; why: string; news?: string; stopped?: boolean; count?: keyof Reputation['stats']; atone?: number }): void {
    for (const f of this.onReward) f(d);
    if (d.karma) this.g.progress.addKarma(d.karma, d.why);
    if (d.rep) this.rep.add(d.rep, d.news ?? d.why);
    if (d.count) this.rep.count(d.count);
    if (d.stopped) {
      this.rep.count('stopped');
      this.justice.atone(d.atone ?? 1.5);
      this.cheer();
    } else if (d.atone) this.justice.atone(d.atone);
  }

  /** People nearby cheer (wave) when the player stopped a crime; a cheer goes up. */
  cheer(): void {
    const g = this.g, p = g.player.pos;
    if (this.rep.value < -20) return;
    let n = 0;
    for (const a of g.peds.neighbours(p.x, p.z, 26, [])) {
      if (a.actor || a.inside || a.state === PState.Down || a.state === PState.Flee || Math.abs(a.y - p.y) > 6) continue;
      a.state = PState.Idle; a.stateT = 0; a.helped = true; a.speed = 0;
      a.heading = Math.atan2(-(p.x - a.x), -(p.z - a.z));
      n++;
    }
    if (n > 0 || this.rep.cheers) g.audio.play('crowd_cheer', p.x, p.y + 2, p.z, Math.min(1, 0.35 + n * 0.08), 1, 10, g.renderer.camera.position);
  }

  // ================================================================== the player's side

  private playerStrength(): number {
    const g = this.g;
    let powers = 0;
    for (const d of ABILITIES) if (d.kind === 'active' && d.id !== 'punch' && d.id !== 'flight' && d.id !== 'superJump' && d.id !== 'speed' && g.abilities.rank(d.id) > 0) powers++;
    return playerStrength(g.abilities.rank('strength'), g.player.k, this.health.frac, powers);
  }

  private hurtPlayer(dmg: number, kind: HurtKind, fx: number, fz: number, fy: number): void {
    const d = this.health.damage(dmg, kind, fx, fz, fy);
    if (d > 0) this.g.audio.play2d('punch_impact', 0.5, 0.8);
  }

  /**
   * Knocked out: by the police (or while wanted) a fade and the officers cuff them; otherwise
   * defeated — the hospital's rescue drones, or game over with the city against them (game/defeat).
   */
  private knockedOut(kind: HurtKind): void {
    const p = this.g.player.pos;
    this.wake = { x: p.x, y: p.y, z: p.z };
    if (kind === 'police' || this.justice.wanted > 0) {
      // A public menace stays down until the officers have them cuffed: no waking up and walking off.
      if (lockedAway(this.rep.value) && this.g.defeat) {
        this.heldT = 0;
        this.health.koT = 1e9;
        this.g.player.downT = Math.max(this.g.player.downT, 1e3);
        this.g.defeat.ui.hurt(true);
        this.g.powerHud.toast('You are down — the officers close in with the cuffs', 'warn');
        return;
      }
      this.hud.fade(true); // the officers cuff them (arrest) or not
      return;
    }
    if (!this.g.defeat?.begin(kind)) this.hud.fade(true);
    if (kind === 'robot' || kind === 'monster' || kind === 'military') return; // a threat (or the army's stray fire) knocked them out: no karma penalty (THREATS_PLAN §5.6)
    this.g.progress.addKarma(-5, 'knocked out');
  }

  private wakeUp(): void {
    this.hud.fade(false);
    const P = this.g.player;
    P.downT = 0.8;
    // Whoever did it has gone; the criminals of an active crime may have run.
    this.g.powerHud.toast('You come round, sore but alive', 'info');
  }

  /**
   * A public menace held down: kept out cold until cuffed; if no officer gets to them (out of reach,
   * all beaten), the backup takes them in anyway.
   */
  private holdMenace(dt: number): void {
    if (this.heldT < 0) return;
    if (this.g.defeat?.phase === 'over') { this.heldT = -1; return; }
    this.heldT += dt;
    this.health.koT = 1e9;
    this.g.player.downT = Math.max(this.g.player.downT, 1e3);
    if (this.heldT > JUSTICE.heldMax) this.playerArrested();
  }

  /** An officer cuffed the player. */
  private playerArrested(): void {
    const g = this.g;
    if (g.defeat?.phase === 'over') return;
    // A public menace: taken away for good (game over), not a fine and a night in a cell.
    if ((this.heldT >= 0 || lockedAway(this.rep.value)) && g.defeat?.arrested()) {
      this.heldT = -1;
      this.justice.stats.arrests++;
      this.rep.count('busted');
      return;
    }
    this.heldT = -1;
    this.justice.arrested();
    this.rep.count('busted');
    this.health.koT = 0;
    this.health.hp = this.health.max * 0.6;
    this.hud.fade(true);
    this.g.later.after(2.2, () => this.hud.fade(false));
    this.g.player.downT = 2.2;
    for (const u of this.police.units) if (u.job.kind === 'player') u.state = 'leaving';
  }

  /** Running into a criminal at full tilt brings them down. */
  private tackle(dt: number): void {
    this.tackleT -= dt;
    const P = this.g.player;
    const sp = Math.hypot(P.vel.x, P.vel.z);
    if (this.tackleT > 0 || sp < 4.4 * Math.sqrt(P.k) || P.flying || P.downT > 0) return;
    for (const a of this.g.peds.neighbours(P.pos.x, P.pos.z, P.radius + 1.0, [])) {
      const act = a.actor;
      if (!act || !act.hostile || a.state === PState.Down || Math.abs(a.y - P.pos.y) > 1.2) continue;
      if (Math.hypot(a.x - P.pos.x, a.z - P.pos.z) > P.radius + 0.55) continue;
      const J = 75 * P.mass / 80 * sp;
      this.combat.hitActor(a, (P.vel.x / sp) * J, J * 0.2, (P.vel.z / sp) * J, 'tackle', 'player', P.pos.x, P.pos.z);
      P.vel.x *= 0.3; P.vel.z *= 0.3;
      P.action = { id: 'stagger', t0: P.animClock, dur: 0.5 };
      this.g.camRig.addShake(0.2);
      this.tackleT = 1.2;
      break;
    }
  }

  /** Soft lock for punches: the selected (or nearest hostile) person within reach. */
  private punchAim(): number | null {
    const g = this.g, p = g.player.pos;
    let tgt: PedAgent | null = null;
    const cur = g.targeting.current;
    if (cur?.kind === 'person' && Math.hypot(cur.obj.x - p.x, cur.obj.z - p.z) < 2.8) tgt = cur.obj;
    // A targeted swarm creature within reach: turn to it (the punch lands where it is).
    if (!tgt && cur?.kind === 'threat' && cur.obj.swarm && Math.hypot(cur.obj.x - p.x, cur.obj.z - p.z) < 2.8 + cur.obj.height) return Math.atan2(-(cur.obj.x - p.x), -(cur.obj.z - p.z));
    if (!tgt) {
      const d = aimDir(g.renderer.camera, new THREE.Vector3());
      const fy = Math.hypot(d.x, d.z) > 0.05 ? Math.atan2(-d.x, -d.z) : g.camRig.forwardYaw, fx = -Math.sin(fy), fz = -Math.cos(fy);
      tgt = g.peds.nearest(p.x, p.z, 2.2, (a, dd) => !!a.actor?.hostile && a.state !== PState.Down && ((a.x - p.x) * fx + (a.z - p.z) * fz) / (dd || 1) > 0.3);
    }
    return tgt ? Math.atan2(-(tgt.x - p.x), -(tgt.z - p.z)) : null;
  }

  /** Target frame: names for actors, con colour, health. */
  private describe(t: Target): { name?: string; con: string | null; health: number | null } {
    // A monster: its strength against the player's (deadly, unless the hero is a giant too).
    if (t.kind === 'threat') return { con: CON_COLOR[conLevel(t.obj.conStrength() / Math.max(0.05, this.view.strength))], health: t.obj.hp / t.obj.maxHp };
    if (t.kind !== 'person') return { con: null, health: null };
    const a = t.obj, act = a.actor;
    let name: string | undefined;
    let friends = 0;
    if (act) {
      const c = this.crimeOf(a);
      if (act.role === 'criminal' && c) {
        name = act.title ?? KINDS[c.kind].criminal;
        friends = c.criminals.filter((o) => o !== a && o.alive && o.actor && o.actor.hostile && Math.hypot(o.x - a.x, o.z - a.z) < 15).length;
      } else name = act.title ?? ROLE_NAME[act.role];
      if (name) {
        const st = act.state === 'arrested' ? ' (cuffed)' : act.state === 'surrender' ? ' (hands up)' : act.state === 'ko' ? ' (out cold)' : a.state === PState.Down ? ' (down)' : act.armed !== 'none' && act.hostile ? ` (${act.armed})` : '';
        name += st;
      }
    }
    const lvl = conLevel(personStrength(a, friends) / Math.max(0.05, this.view.strength));
    return { name, con: CON_COLOR[lvl], health: this.combat.hpOf(a) / this.combat.maxHpOf(a) };
  }

  // ================================================================== loot and E

  private updateLoot(dt: number): void {
    const g = this.g, P = g.player, p = P.pos;
    const now = this.time;
    for (let i = this.loots.length - 1; i >= 0; i--) {
      const L = this.loots[i], l = L.loot;
      if (!L.crime.active && !L.endT) L.endT = now;
      this.pocketLoot(L, dt);
      const far = Math.hypot(l.x - p.x, l.z - p.z) > 220;
      if (l.returned || (L.endT && now - L.endT > 120 && l.carrier !== 'player') || (far && l.carrier !== 'player' && !L.crime.active) || (Number.isNaN(l.x) && !L.crime.active)) {
        this.group.remove(L.obj, L.glint);
        L.glint.material.map?.dispose(); L.glint.material.dispose();
        g.pocket?.take(lootId(l));
        this.loots.splice(i, 1);
        continue;
      }
      const ground = l.carrier === null && Number.isFinite(l.x);
      L.obj.visible = ground;
      L.glint.visible = ground;
      if (ground) {
        const y = g.collision.groundAt(l.x, l.z, l.y + 1, 1.5);
        L.obj.position.set(l.x, y + 0.01, l.z);
        L.obj.rotation.set(0, 0.7, l.kind === 'bag' ? 1.5 : 0);
        const k = 0.5 + 0.5 * Math.sin(now * 3.1);
        L.glint.position.set(l.x, y + 0.3, l.z);
        L.glint.material.opacity = 0.25 + 0.75 * k * k;
        L.glint.scale.setScalar(0.24 + 0.16 * k);
      } else if (l.carrier === 'player') {
        // In the pocket (pocketLoot): not drawn; it is where the hero is.
        l.x = p.x; l.z = p.z; l.y = p.y;
      }
    }
  }

  /**
   * Stolen goods the hero took are in the pocket (docs/CITY_PLAN.md §2): put there when picked up,
   * taken out when given back or dropped. Left there too long they go back by themselves, with
   * no reward and no penalty.
   */
  private pocketLoot(L: { loot: Loot; crime: Crime; held: number }, dt: number): void {
    const K = this.g.pocket, l = L.loot;
    if (!K) return;
    const id = lootId(l), want = l.carrier === 'player' && !l.returned;
    if (!want) { L.held = 0; if (K.has(id)) K.take(id); return; }
    L.held += dt;
    if (L.held > POCKET_LOOT_S) {
      l.carrier = null; l.returned = true;
      K.take(id);
      this.g.powerHud?.toast(`The ${lootName(l)} found its way back without you`, 'info', 5000);
      return;
    }
    if (K.has(id)) return;
    K.put({
      id, icon: LOOT_ICON[l.kind], name: `Stolen ${lootName(l)}`,
      note: () => { const T = this.returnTarget(L); return `Bring it ${T.kind === 'police' ? 'to the police' : T.kind === 'station' ? 'to the police station' : T.kind === 'site' ? 'back to where it was taken' : l.kind === 'cash' || l.kind === 'envelope' ? 'back to the shop' : 'back to its owner'}: the green mark on your map and compass`; },
      drop: () => {
        const P = this.g.player, p = P.pos;
        l.carrier = null;
        l.x = p.x - Math.sin(P.yaw) * 0.6 * P.height / 1.8; l.z = p.z - Math.cos(P.yaw) * 0.6 * P.height / 1.8; l.y = p.y;
      },
    });
  }

  /** Who takes the loot back: its owner (victim), else the shopkeeper / an officer. */
  private returnTo(L: { loot: Loot; crime: Crime }): PedAgent | null {
    const cands: PedAgent[] = [];
    if (L.loot.owner?.alive) cands.push(L.loot.owner);
    for (const e of L.crime.extras) if (e.alive && e.actor?.role === 'shopkeeper') cands.push(e);
    return cands[0] ?? null;
  }

  /**
   * Where carried loot goes back: its owner / the shopkeeper; with nobody waiting any more, the
   * police (the nearest officer or police station, else a patrol car near by); else the spot of
   * the crime (the shop).
   */
  private returnTarget(L: { loot: Loot; crime: Crime }): { x: number; z: number; who: PedAgent | null; kind: 'owner' | 'police' | 'station' | 'site' } {
    const who = this.returnTo(L);
    if (who) return { x: who.x, z: who.z, who, kind: 'owner' };
    const p = this.g.player.pos;
    const o = this.police.nearestOfficer(p.x, p.z, Infinity);
    // A police station (it stays where it is), unless an officer is nearer.
    const st = this.g.stations?.nearest(p.x, p.z, STATION_R);
    if (st && (!o || Math.hypot(o.x - p.x, o.z - p.z) > Math.hypot(st.x - p.x, st.z - p.z))) return { x: st.x, z: st.z, who: null, kind: 'station' };
    if (o) return { x: o.x, z: o.z, who: o, kind: 'police' };
    const car = this.police.nearestCar(p.x, p.z, 400);
    if (car) return { x: car.x, z: car.z, who: null, kind: 'police' };
    return { x: L.crime.x, z: L.crime.z, who: null, kind: 'site' };
  }

  /** An entranced thrall within the hero's reach (E wakes them). */
  private thrallNear(): { c: Procession; a: PedAgent } | null {
    const p = this.g.player.pos;
    for (const c of this.crimes) if (c instanceof Procession) { const a = c.thrallNear(p.x, p.z); if (a) return { c, a }; }
    return null;
  }

  /** Text for E, or null. */
  hint(): string | null {
    const p = this.g.player.pos;
    for (const L of this.loots) {
      const l = L.loot;
      if (l.carrier === null && Number.isFinite(l.x) && Math.hypot(l.x - p.x, l.z - p.z) < 1.6) return `Press <b>E</b> to pick up the ${l.kind === 'cash' ? 'cash bag' : l.kind}`;
      if (l.carrier === 'player') {
        const what = l.kind === 'cash' || l.kind === 'envelope' ? 'money' : l.kind;
        const T = this.returnTarget(L);
        const d = Math.hypot(T.x - p.x, T.z - p.z);
        if (T.kind === 'owner' && d < 2.8) return `Press <b>E</b> to give the ${what} back`;
        if (T.kind !== 'owner' && (this.police.nearestOfficer(p.x, p.z, 2.6) || this.police.nearestCar(p.x, p.z, 4))) return `Press <b>E</b> to hand the ${what} to the police`;
        if (this.g.stations?.at(p.x, p.z)) return `Press <b>E</b> to hand the ${what} in at the police station`;
        if (T.kind === 'site' && d < 4) return `Press <b>E</b> to leave the ${what} ${l.kind === 'cash' || l.kind === 'envelope' ? 'at the shop' : 'here'}`;
        // On the way: its card in the pocket says where it goes (pocketLoot).
      }
    }
    if (this.justice.hot && (this.police.nearestOfficer(p.x, p.z, 2.6) || this.police.nearestCar(p.x, p.z, 4))) return 'Press <b>E</b> to turn yourself in';
    if (this.thrallNear()) return 'Press <b>E</b> to wake them from the trance';
    const h = this.bustable();
    if (h) return `Press <b>E</b> to bust the stash of ${inSentence(this.factions.factions[h.faction])}`;
    if (this.denBustable()) return 'Press <b>E</b> to bust the stash';
    return this.deeds.hint();
  }

  /** E: pick up / give back loot, turn yourself in, small deeds. True when used. */
  use(): boolean {
    const g = this.g, P = g.player, p = P.pos;
    for (const L of this.loots) {
      const l = L.loot;
      if (l.carrier === null && Number.isFinite(l.x) && Math.hypot(l.x - p.x, l.z - p.z) < 1.6) {
        l.carrier = 'player';
        P.action = { id: 'pickup', t0: P.animClock, dur: 0.9 };
        return true;
      }
      if (l.carrier === 'player') {
        const T = this.returnTarget(L);
        const who = T.kind === 'owner' ? T.who : null;
        // The police take it when the owner is gone, and a police station takes it any time.
        const officer = (T.kind !== 'owner' && (this.police.nearestOfficer(p.x, p.z, 2.6) || this.police.nearestCar(p.x, p.z, 4))) || this.g.stations?.at(p.x, p.z) ? true : null;
        if ((who && Math.hypot(who.x - p.x, who.z - p.z) < 2.8) || officer || (T.kind === 'site' && Math.hypot(T.x - p.x, T.z - p.z) < 4)) {
          l.carrier = null;
          l.returned = true;
          L.crime.playerInvolved = true;
          P.action = { id: 'pickup', t0: P.animClock, dur: 0.8 };
          const k = officer ? Math.round(CRIME_KARMA.returned / 2) : CRIME_KARMA.returned;
          this.reward({ karma: k, why: officer ? 'handed in stolen property' : `returned the stolen ${l.kind === 'cash' || l.kind === 'envelope' ? 'money' : l.kind}`, rep: officer ? 1 : 2, news: 'returned', count: 'returned' });
          if (who) this.onReturned?.(who, L.crime);
          if (who?.actor) { who.actor.held = l.kind === 'bag' ? 'bag' : null; who.actor.mood = 'happy'; }
          else if (who) { who.helped = true; who.state = PState.Idle; who.stateT = 0; }
          this.sound('crowd_cheer', p.x, p.y + 2, p.z, 0.25);
          return true;
        }
      }
    }
    if (this.justice.hot && (this.police.nearestOfficer(p.x, p.z, 2.6) || this.police.nearestCar(p.x, p.z, 4))) {
      this.justice.turnIn();
      for (const u of this.police.units) if (u.job.kind === 'player') u.state = 'leaving';
      P.action = { id: 'pickup', t0: P.animClock, dur: 0.8 };
      return true;
    }
    const th = this.thrallNear();
    if (th) { th.c.wake(th.a); P.action = { id: 'pickup', t0: P.animClock, dur: 0.6 }; return true; }
    const h = this.bustable();
    if (h) { this.bust(h); return true; }
    const dn = this.denBustable();
    if (dn) { this.bustDen(dn); return true; }
    return this.deeds.use();
  }

  // ================================================================== world reactions, map

  /** Reputation in the street: the feared make people step away, the loved get waves. */
  private crowdAttitude(dt: number): void {
    this.repT -= dt;
    if (this.repT > 0) return;
    this.repT = 1.2;
    const g = this.g, p = g.player.pos, r = this.rep;
    if (!r.feared && !r.cheers) return;
    for (const a of g.peds.neighbours(p.x, p.z, r.feared ? 7 : 9, [])) {
      if (a.actor || a.inside || a.state === PState.Down || a.state === PState.Flee) continue;
      if (r.feared) { a.fear = Math.min(2, a.fear + 0.7); a.fearX = p.x; a.fearZ = p.z; a.state = PState.Flee; a.stateT = 0; }
      else if (a.state === PState.Walk && hash32(a.id * 31 + Math.floor(this.time / 20)) % 9 === 0) { a.state = PState.Idle; a.stateT = 0; a.helped = true; a.heading = Math.atan2(-(p.x - a.x), -(p.z - a.z)); }
    }
  }

  private markers(dt: number): void {
    this.markT -= dt;
    if (this.markT > 0) return;
    this.markT = 0.4;
    const list: MapMarker[] = [];
    for (const c of this.crimes) {
      // A sewer den's crew stays off the map: finding them down there is the point.
      if (!c.committed || !c.active || c.kind === 'den') continue;
      // A group's operation: its colour and name.
      const f = this.factionOf(c), color = f ? f.palette.map : '#ff3b30', by = f ? `${f.emblem} ${f.name}: ` : '';
      for (const a of c.criminals) {
        const act = a.actor;
        if (!a.alive || !act || act.state === 'gone' || act.state === 'arrested') continue;
        const down = act.state === 'ko' || act.state === 'surrender';
        list.push({ x: a.x, z: a.z, color, kind: down ? 'dot' : 'alert', title: down ? 'A criminal, stopped — the police will take over' : by + KINDS[c.kind].title });
      }
      if (c instanceof Robbery && c.phase === 'getaway' && c.car) list.push({ x: c.car.x, z: c.car.z, color, kind: 'alert', title: `${by}Getaway car — block it or stop it` });
    }
    for (const u of this.police.units) list.push({ x: u.car.x, z: u.car.z, color: '#3b82f6', kind: 'dot', title: 'Police' });
    // Carried loot: where it goes back (also on the compass at any distance).
    for (const L of this.loots) {
      if (L.loot.carrier !== 'player') continue;
      const T = this.returnTarget(L);
      list.push({ x: T.x, z: T.z, color: '#4cd964', kind: 'alert', place: true, title: 'The stolen goods go back here (E)', always: true });
    }
    const key = list.map((m) => `${m.kind[0]}${Math.round(m.x / 2)},${Math.round(m.z / 2)}`).join(';');
    if (key !== this.markKey) { this.markKey = key; this.g.map.setMarkers('crime', list); }
  }

  /** Criminals for the HUD tags: committed, standing, within 80 m. */
  *fleeing(): Generator<PedAgent> {
    for (const c of this.crimes) {
      if (!c.committed || !c.active) continue;
      for (const a of c.criminals) {
        const act = a.actor;
        if (!a.alive || !act || !act.hostile || a.state === PState.Down || act.state === 'surrender' || act.state === 'ko' || act.state === 'arrested') continue;
        if (Math.hypot(a.x - this.view.x, a.z - this.view.z) < 80) yield a;
      }
    }
  }

  // ================================================================== dev console

  private installDev(): void {
    const dev = (window as unknown as { dev?: Record<string, unknown> }).dev;
    if (!dev) return;
    this.devDone = true;
    const g = this.g;
    Object.assign(dev, {
      crimeSystem: this,
      /** Start a crime near the player (dist: metres to the site, along the view). */
      crime: (kind: CrimeKind = 'snatch', dist = 25, faction?: number | string, lt?: string) => {
        const p = g.player.pos, fy = g.camRig.forwardYaw;
        // A group by id, or by kind ('techno': the city's techno-cult).
        const fid = typeof faction === 'string' ? this.factions.factions.find((f) => f.archetype === faction)?.id ?? -1 : faction;
        // Ahead first, then nearer, farther and to the sides (a procession needs walkers, a raising open ground).
        for (const [k, a] of DEV_TRIES) {
          const c = this.spawnCrime(kind, { x: p.x - Math.sin(fy + a) * dist * k, z: p.z - Math.cos(fy + a) * dist * k }, fid, lt);
          if (c) return c.snapshot();
        }
        return kind === 'procession' ? 'no site: nobody walking about here (try a busier street)' : 'no site';
      },
      /** Each group's boss and notoriety; with a group ('gang' or an id) and a value, set its notoriety. */
      bosses: (faction?: number | string, notoriety?: number) => {
        const F = this.factions.factions;
        const fid = typeof faction === 'string' ? F.find((f) => f.archetype === faction)?.id ?? -1 : faction ?? -1;
        if (fid >= 0 && notoriety !== undefined && Number.isFinite(notoriety)) this.notoriety[fid] = Math.max(0, Math.min(NOTORIETY.max, notoriety));
        const now = g.sky.hoursAbs;
        return this.bosses.map((B) => ({ group: F[B.faction].name, boss: bossLabel(this.factions, B), notoriety: Math.round(this.notoriety[B.faction]), heat: heatOf(this.notoriety[B.faction]), jailedFor: B.jailedUntil > now ? Math.round(B.jailedUntil - now) : 0, beaten: B.beaten, escapes: B.escapes, jailed: B.jailed, collapsed: this.collapsed(B.faction), out: [...this.bossOf.values()].some((a) => a.alive && a.actor?.faction === B.faction) }));
      },
      /** Dev: the boss of a group goes to jail now (hours; 0: out again). */
      jailBoss: (faction: number | string, hours = 72) => {
        const F = this.factions.factions, fid = typeof faction === 'string' ? F.find((f) => f.archetype === faction)?.id ?? -1 : faction;
        const B = this.bosses[fid];
        if (!B) return 'no such group';
        B.jailedUntil = hours > 0 ? g.sky.hoursAbs + hours : g.sky.hoursAbs - 0.01;
        if (hours > 0) this.checkCollapse(fid);
        return bossLabel(this.factions, B);
      },
      /** Hacks and rituals under way: nearly done (the next second finishes them). */
      rushOps: () => {
        let n = 0;
        for (const c of this.crimes) if ((c instanceof Channeling || c instanceof BossOperation) && c.phase === 'commit') { c.progress = Math.max(c.progress, c.spec.workFor - 1); n++; }
        return n;
      },
      /**
       * A group's boss operation now (VILLAINS_PLAN Phase 4): dev.bossOp('syndicate') — the heist
       * (gang: takeover, techno: uprising, cult: the great ritual, eco: a tree sung awake, necro:
       * the dead rising), `dist` m ahead along the view
       * (0: in a ring round the player, as the game picks it). Returns its snapshot or why not.
       */
      bossOp: (faction: number | string = 'syndicate', dist = 60) => {
        const F = this.factions.factions, fid = typeof faction === 'string' ? F.find((f) => f.archetype === faction)?.id ?? -1 : faction;
        if (!F[fid]) return 'no such group';
        if (this.bosses[fid].jailedUntil > g.sky.hoursAbs) return 'their boss is behind bars (dev.jailBoss(group, 0) lets them out)';
        if (!g.threats?.canHost()) return 'another threat event is running (dev.threat.stop())';
        const p = g.player.pos, fy = g.camRig.forwardYaw;
        for (const [k, a] of dist > 0 ? DEV_TRIES : [[0, 0]]) {
          const c = this.startBossOp(fid, dist > 0 ? { x: p.x - Math.sin(fy + a) * dist * k, z: p.z - Math.cos(fy + a) * dist * k } : null);
          if (c) return c.snapshot();
        }
        return 'no site or no room for the crew here';
      },
      /** The Beast-masters' dog packs: handler, dogs, bites. */
      packs: () => this.packs.snapshot(),
      /** Boss operations under way: their state and threat events. */
      bossOps: () => [...this.bossOps].map(([c, ev]) => ({ ...c.snapshot(), event: ev?.snapshot() ?? null })),
      /** Hijacked machines: per hack, how many are still at it and how it ended. */
      fleets: () => this.fleets.map((F) => ({ crime: F.crime.id, t: Math.round(F.t), active: F.active, end: F.end, units: F.units.length, live: F.live().length, byPlayer: F.byPlayer })),
      /** The city's villain groups: name, kind, home cell, cells held; the one whose turf the player stands in. */
      factions: () => {
        const F = this.factions, p = g.player.pos, here = this.factionAt(p.x, p.z);
        return {
          here: here?.name ?? null, stats: { ...this.factionStats }, tags: this.graffiti.tags.length,
          groups: F.factions.map((f) => {
            const h = this.hideouts[f.id];
            return { id: f.id, name: f.name, archetype: f.archetype, colour: f.palette.name, emblem: f.emblem, home: f.home, cells: F.holder.filter((x) => x === f.id).length, hideout: h ? { cell: h.cell, door: h.door ? { x: Math.round(h.door.x * 10) / 10, z: Math.round(h.door.z * 10) / 10 } : null, found: h.found, bustedUntil: Math.round(h.bustedUntil * 10) / 10, moves: h.moves, guards: this.guards.get(f.id)?.guarding ?? 0 } : null };
          }),
        };
      },
      /**
       * Hideouts: dev.hideout(id) places the group's hideout now (wherever the player is: its cell's
       * doors must be loaded), marks it found and returns where it is; dev.hideout(id, 'go') also
       * puts the player 75 m in front of it (far enough for the guards to be posted out of view).
       */
      hideout: (id = 0, go?: 'go') => {
        const h = this.hideouts[id];
        if (!h) return 'no such group';
        if (!h.door) {
          const cell = hideoutCell(this.factions, id);
          const c = g.macro.cells[cell];
          if (!c) return 'no turf';
          h.cell = cell;
          h.door = pickDoor(this.doorsIn(cell), g.settings.seed, id, h.moves, c.centroid[0], c.centroid[1], c.radius);
          if (!h.door) {
            // Its block is not loaded yet: go there first (then ask again).
            if (go) g.player.pos.set(c.centroid[0], g.world.groundHeight(c.centroid[0], c.centroid[1]) + 3, c.centroid[1]);
            return `cell ${cell} not loaded yet${go ? ': flown over it — call again in a moment' : ` (it is at ${Math.round(c.centroid[0])}, ${Math.round(c.centroid[1])})`}`;
          }
        }
        h.found = true;
        this.hideKey = '';
        if (go) { const D = h.door, r = 75; g.player.pos.set(D.x + D.nx * r, g.world.groundHeight(D.x + D.nx * r, D.z + D.nz * r) + 1, D.z + D.nz * r); }
        return { cell: h.cell, door: h.door };
      },
      /** Off-screen drift: run n game hours of it now (the map updates); returns the cells that changed hands. */
      drift: (hours = 24) => {
        let n = 0;
        const h0 = Math.floor(g.sky.hoursAbs);
        for (let k = 1; k <= hours; k++) n += drift(this.factions, g.settings.seed, h0 + 1000 + k).length;
        this.factionStats.drifted += n;
        g.map.setTurf(this.factions);
        return n;
      },
      crimes: () => this.crimes.map((c) => c.snapshot()),
      /** The police radio: held?, its counts and the calls on it. */
      radio: () => ({ held: this.radio.held, ...this.radio.stats, calls: this.radio.open.map((k) => ({ label: k.label, x: Math.round(k.x), z: Math.round(k.z) })) }),
      crimeStats: () => ({ ...this.stats, actors: this.actorCount, director: this.director.stats, police: this.police.summary(), wanted: this.justice.wanted, heat: +this.justice.heat.toFixed(2), rep: this.rep.value, hp: Math.round(this.health.hp), combat: this.combat.stats }),
      deed: (kind: SmallDeedKind = 'cat') => this.deeds.start(kind),
      /**
       * Small arms: dev.guns() → stats; dev.guns(true) arms every robbery / mugging leader with a gun
       * (false: back to chance).
       */
      guns: (on?: boolean) => { if (on !== undefined) CRIME_DEV.guns = on; return { force: CRIME_DEV.guns, ...this.guns.stats, police: { ...this.police.stats }, response: this.g.response ? { ...this.g.response.stats } : null }; },
      wanted: (n = 1) => { this.justice.heat = [0, 2.6, 6.1, 12.1][Math.max(0, Math.min(3, n))]; (this.justice as unknown as { levelUp(): void }).levelUp(); return this.justice.wanted; },
      setCrime: (s: CrimeSetting) => { this.setting = s; return s; },
      maxCrimes: SETTING_MAX,
    });
  }
}

function loadSetting(): CrimeSetting {
  try { const s = localStorage.getItem(SETTING_KEY); if (s === 'off' || s === 'calm' || s === 'normal' || s === 'chaos') return s; } catch { /* storage unavailable */ }
  return 'normal';
}

export type { Vehicle };
