/**
 * Equipment on a Character: turns `EquipmentVisuals` into what the person wears and holds.
 *
 *  - Soft clothes become Actors garments, fitted to the body by the Actors runtime (see
 *    actors/outfit.ts and Character.dress).
 *  - Rigid parts (caps, masks, costume heads, a sandwich board, the raised dead's bones) are
 *    built by the items module in socket space and parented to the character's sockets
 *    (BodyFit from the body's measurements).
 *  - Held items (main/off hand) come from `buildItemObject`, gripped at the fist (right hand for
 *    the main hand, left for the off hand).
 *
 * Rebuilt only when the equipment set changes (keyed by def ids + visuals).
 */
import * as THREE from 'three';
import type { EquipmentVisuals, EquipSlot, ItemVisual } from '../../items/types';
import type { BodyRegion, RigidPart, WearableSpec, BodyFit } from '../../items/wearable';
import { resolveWearable, buildItemObject, animateItem, setItemSkyVis, disposeItemObject } from './wardrobe';
import type { Character } from './Character';
import type { GripClass } from './anim/actions';
import { dressPlan } from '../actors/outfit';

/** Regions whose loss means the whole body is replaced (the raised dead's bones). */
const WHOLE_BODY: BodyRegion[] = ['chest', 'belly', 'pelvis', 'thigh.L', 'thigh.R'];

/**
 * How a held item is carried, for the animator: up on a raised arm (a lantern, an umbrella, a protest
 * placard) or simply in the hand.
 */
export function gripClassOf(defId: string): GripClass {
  return defId === 'lantern' || defId === 'umbrella' || defId.startsWith('placard_') ? 'torch' : 'item';
}

export class EquipmentRig {
  /** Bumped by every set(): staged jobs of an outdated outfit skip themselves. */
  private gen = 0;
  private key = '#unset';
  private rigids: THREE.Object3D[] = [];
  private held: { slot: 'mainhand' | 'offhand'; obj: THREE.Object3D; grip: GripClass }[] = [];
  private skyVis = 1;
  main: GripClass = 'none';
  off: GripClass = 'none';

  constructor(private ch: Character) {}

  /**
   * Dress the character. With `schedule`, every held item and rigid part is built as its own job
   * and `done` runs after the last one and the garments are on; without, pieces are built
   * immediately. A newer `set` makes jobs still pending from an older one skip themselves.
   */
  set(eq: EquipmentVisuals | undefined, schedule?: (job: () => void, label: string) => void, done?: () => void) {
    // Everything visible counts (colours, pattern, cut), not only item and seed.
    const key = eq ? Object.entries(eq).filter(([, v]) => v).map(([k, v]) => `${k}:${v!.defId}:${JSON.stringify(v!.visual)}`).sort().join('|') : '';
    if (key === this.key) {
      done?.();
      return;
    }
    this.key = key;
    const gen = ++this.gen;
    const run = (job: () => void, label = 'equipment') => {
      const guarded = () => {
        if (gen === this.gen) job();
      };
      if (schedule) schedule(guarded, label);
      else guarded();
    };
    this.clear();
    eq ??= {};
    const ch = this.ch;
    const plan = dressPlan(eq, ch.traits.gender < 0.5, new Set(ch.actor.catalog.garments.map((g) => g.id)));
    let hideHair = false, hideBeard = false;
    const hidden = new Set<BodyRegion>();
    const fit = ch.body.fit;
    for (const [slot, item] of Object.entries(plan.rest) as [EquipSlot, NonNullable<EquipmentVisuals[EquipSlot]>][]) {
      if (!item || item.defId === 'no-underwear') continue;
      if (slot === 'mainhand' || slot === 'offhand') {
        run(() => this.addHeld(slot, item.defId, item.visual), `held ${item.defId}`);
        continue;
      }
      let spec: WearableSpec | null = null;
      try {
        spec = resolveWearable(item.defId, item.visual);
      } catch (e) {
        console.warn('[humanoid] resolveWearable failed', item.defId, e);
      }
      if (!spec) continue;
      hideHair ||= !!spec.hideHair;
      hideBeard ||= !!spec.hideBeard;
      for (const r of spec.hideRegions ?? []) hidden.add(r);
      for (const l of spec.layers) if (l.kind === 'rigid') run(() => this.addRigid(l, slot, fit), `rigid ${item.defId}`);
    }
    ch.setBodyHidden(WHOLE_BODY.every((r) => hidden.has(r)));
    // (A skull mask over the face and scalp: no hair through it.)
    if (hidden.has('scalp')) hideHair = true;
    void ch.dress(plan, hideHair, hideBeard).catch((e) => console.warn('[humanoid] dressing failed', e)).finally(() => {
      if (gen === this.gen) run(() => done?.(), 'dressed');
    });
  }

  private addRigid(part: RigidPart, slot: EquipSlot, fit: BodyFit) {
    let socket: string = part.socket;
    // Rings: ring1 goes on the left hand (resolver builds for hand.R).
    if (slot === 'ring1' && socket === 'hand.R') socket = 'hand.L';
    const s = this.ch.sockets.get(socket);
    if (!s) return;
    let obj: THREE.Object3D;
    try {
      obj = part.build(fit);
    } catch (e) {
      console.warn('[humanoid] rigid part build failed', slot, e);
      return;
    }
    obj.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
    s.add(obj);
    setItemSkyVis(obj, this.skyVis);
    this.rigids.push(obj);
  }

  private addHeld(slot: 'mainhand' | 'offhand', defId: string, visual: ItemVisual) {
    const grip = gripClassOf(defId);
    let obj: THREE.Object3D;
    try {
      obj = buildItemObject(defId, visual);
    } catch (e) {
      console.warn('[humanoid] held item build failed', defId, e);
      return;
    }
    obj.traverse((o) => { o.castShadow = true; });
    setItemSkyVis(obj, this.skyVis);
    const holder = new THREE.Group();
    holder.add(obj);
    this.held.push({ slot, obj: holder, grip });
    if (slot === 'mainhand') this.main = grip;
    else this.off = grip;
    this.ch.sockets.get(slot === 'offhand' ? 'grip.L' : 'grip.R')?.add(holder);
  }

  update(time: number) {
    for (const h of this.held) if (h.grip === 'torch') animateItem(h.obj.children[0], time);
  }

  setSkyVis(v: number) {
    this.skyVis = v;
    for (const r of this.rigids) setItemSkyVis(r, v);
    for (const h of this.held) setItemSkyVis(h.obj, v);
  }

  /** Object to anchor effects/lights to for a held slot. */
  heldObject(slot: 'mainhand' | 'offhand'): THREE.Object3D | null {
    return this.held.find((h) => h.slot === slot)?.obj ?? null;
  }

  private clear() {
    for (const r of this.rigids) { r.removeFromParent(); disposeItemObject(r); }
    this.rigids = [];
    for (const h of this.held) { h.obj.removeFromParent(); disposeItemObject(h.obj); }
    this.held = [];
    this.main = this.off = 'none';
  }

  dispose() {
    this.clear();
  }
}
