/**
 * The hero as a MetaHuman (Arnd, 2026-12-15: "go all in on metahumans"; docs/METAHUMAN_PLAN.md).
 *
 * The hero is made with Actors' `MetaHuman.create` from MetaHuman Creator's own parameters (face
 * sliders, body controls, a skin of its skin library, grooms, irises) and wears garments of the
 * Actors human pack, the same wardrobe city people wear. The files are Epic MetaHuman content,
 * fetched into public/metahuman at install (tools/metahuman-data.mjs) and shipped inside the built
 * game only.
 *
 * `MetaActor` puts a MetaHuman behind the part of an `@actors/generator` character that
 * `Character` uses, so the hero keeps Scale's animator, ragdolls, IK, equipment sockets and
 * powers: the proxy skeleton and `RigBridge` (actors/rig.ts) know MetaHuman's five spine and two
 * neck bones, and the clips are retargeted onto its fitted skeleton.
 */
import * as THREE from 'three';
import type { Character as ActorCharacter, CharacterCatalog, CharacterPatch } from '@actors/generator';
import type { ActorRuntime } from '@actors/core';
import { MetaHuman, MetaHumanSet, hairFromColour, type MetaHumanHair, type MetaHumanHairKind, type MetaHumanSpec } from '@actors/three';
import { WEBGPU } from '../../render/gpuMode';
import { skinIndexAttribute } from '../../render/skinIndex';
import { actors } from '../actors/service';
import type { MetaLook } from '../actors/config';

export { isMetaLook, type MetaLook } from '../actors/config';

/** URL of the MetaHuman files (served from public/metahuman). */
export function metaHumanUrl(): string {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  return `${base}metahuman/`;
}

let setP: Promise<MetaHumanSet> | null = null;

/** The MetaHuman set (controls, face sliders, libraries), loaded once; node materials on WebGPU. */
export function metaHumanSet(): Promise<MetaHumanSet> {
  return (setP ??= (async () => {
    const set = await MetaHumanSet.load(metaHumanUrl());
    if (WEBGPU) set.materials = (await import('@actors/three/webgpu')).metaHumanNodeMaterials;
    return set;
  })().catch((e) => {
    setP = null;
    throw e;
  }));
}

/** The Actors human pack's runtime (garments for `wear`, the same one city people use). */
export async function wardrobeRuntime(): Promise<ActorRuntime> {
  return (await actors.ready())[0].human.runtime;
}

// ------------------------------------------------------------------ looks

/** Masculine/Feminine body control (−2 masculine … 2 feminine) → Scale's gender (0 female … 1 male). */
export function genderOf(spec: MetaHumanSpec): number {
  const mf = spec.body?.['Masculine/Feminine'] ?? 0;
  return Math.min(1, Math.max(0, 0.5 - mf / 3));
}

/** Fat (about −2.75 … 2.75) → Scale's weight 0..1. */
export function weightOf(spec: MetaHumanSpec): number {
  return Math.min(1, Math.max(0, 0.5 + (spec.body?.Fat ?? 0) / 5.5));
}

/** Height in metres. */
export function heightOf(spec: MetaHumanSpec): number {
  return (spec.body?.Height ?? 172) / 100;
}

/**
 * Masculine/Feminine for the face helpers (attractiveFace): MetaHuman's face population has few men,
 * and its trend overshoots past about ±0.8 (at −1.6 some twenty face sliders hit their ±4 limit:
 * an elongated skull, a jutting jaw). The body keeps its own value.
 */
export function faceMasculine(mf: number): number {
  return Math.max(-0.8, Math.min(0.8, mf));
}

/** A small seeded random (mulberry32), so a seed always gives the same hero. */
function random(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length) % list.length];

const SHORT_HAIR_M = ['Hair_S_BrushCut', 'Hair_S_Casual', 'Hair_S_Clean', 'Hair_S_Messy', 'Hair_S_SideSweptFringe', 'Hair_S_SlickBack', 'Hair_S_CurlyFade', 'Hair_S_AfroFade'];
const HAIR_F = ['Hair_M_BobStraight', 'Hair_M_Layered', 'Hair_L_Straight', 'Hair_S_LowPonytail', 'Hair_M_BobMessy', 'Hair_S_Pixie', 'Hair_L_StraightBangs', 'Hair_S_Updo'];
const BROWS = ['Eyebrows_M_Natural', 'Eyebrows_M_SlightArch', 'Eyebrows_M_Full', 'Eyebrows_M_Fine', 'Eyebrows_M_Shaded'];
const HAIR_COLOURS = ['#1c1410', '#2e1f16', '#4a3122', '#6b4a2f', '#8c6a43', '#b89466', '#a0522d', '#d8c39a'];
const EYE_COLOURS = ['#4b3420', '#6a4a2a', '#3d6fa8', '#5a7a4e', '#7a8a96', '#2e1d12'];

/** A groom with a colour: melanin and redness from a sRGB colour (MetaHuman's hair model). */
export function groom(name: string, colour: string, white = 0): MetaHumanHair {
  const c = hairFromColour(colour);
  return { groom: name, melanin: c.melanin, redness: c.redness, white, roughness: 0.4, ...(c.dye ? { dye: c.dye } : {}) };
}

/** A random hero (a plausible, good-looking face; `seed` decides everything). */
export async function randomMetaSpec(seed: number, gender?: number): Promise<MetaHumanSpec> {
  const set = await metaHumanSet();
  const r = random(seed);
  const male = (gender ?? (r() < 0.5 ? 1 : 0)) >= 0.5;
  const mf = male ? -0.9 - r() * 0.5 : 0.9 + r() * 0.5;
  const young = set.skinLibrary.filter((s) => (s.wrinkles ?? 0) < 0.35);
  const hairColour = pick(r, HAIR_COLOURS);
  const hair: Partial<Record<MetaHumanHairKind, MetaHumanHair>> = {
    hair: groom(pick(r, male ? SHORT_HAIR_M : HAIR_F), hairColour),
    eyebrows: groom(pick(r, BROWS), hairColour),
  };
  if (male && r() < 0.3) hair.beard = groom(pick(r, ['Beard_S_Full', 'Beard_S_Uneven', 'Beard_M_Curly']), hairColour);
  return {
    face: set.attractiveFace(r, faceMasculine(mf)),
    body: { [WANT_HEIGHT]: male ? 172 + r() * 16 : 160 + r() * 14, 'Masculine/Feminine': mf, Fat: (r() - 0.6) * 1.2, Muscularity: r() * 1.2 },
    hair,
    eyes: { iris: pick(r, set.eyeLibrary.map((e) => e.id)), colour: pick(r, EYE_COLOURS) },
    skin: { texture: pick(r, young.length ? young : set.skinLibrary).id, tone: Math.min(1, Math.max(0, r() * r() * 1.1)), undertone: 0.3 + r() * 0.4 },
    outfit: false,
  };
}

/** Generator hairstyles (Actors pack ids) that read as long → a long groom, else a short one. */
const LONG = /long|bob|pony|braid|bun|updo|curly|afro|wavy/i;

/**
 * A look from the Actors character generator (heroes saved before 0.337) as a MetaHuman: body
 * build, skin tone, hair and eye colours, beard and the outfit carry over; the face is a new,
 * good-looking one (the generator's face sliders have no MetaHuman counterpart).
 */
export async function metaFromActor(c: CharacterPatch): Promise<MetaHumanSpec> {
  const set = await metaHumanSet();
  const seed = Math.floor((c.seed ?? 0.5) * 0x7fffffff);
  const r = random(seed);
  const b = c.body ?? {};
  const male = (b.gender ?? 0.5) >= 0.5;
  const mf = Math.max(-1.8, Math.min(1.8, (0.5 - (b.gender ?? 0.5)) * 3.6));
  const height = 100 * 1.72 * (0.88 + (b.height ?? 0.5) * 0.24) * (male ? 1.02 : 0.97);
  const hairColour = c.hairColor ?? '#3a2a1e';
  const longHair = c.hair ? LONG.test(c.hair) : !male;
  const hair: Partial<Record<MetaHumanHairKind, MetaHumanHair>> = {
    eyebrows: groom(pick(r, BROWS), hairColour),
  };
  if (c.hair !== null) hair.hair = groom(longHair ? pick(r, HAIR_F) : pick(r, SHORT_HAIR_M), hairColour);
  if (c.beard && c.beard !== 'none') hair.beard = groom(/full|long/i.test(c.beard) ? 'Beard_M_Curly' : 'Beard_S_Full', hairColour);
  const eth = b as { african?: number; asian?: number; caucasian?: number };
  const tone = c.skin === 'procedural' && c.skinTone !== undefined ? c.skinTone : Math.min(1, 0.12 + (eth.african ?? 0) * 0.75 + (eth.asian ?? 0) * 0.2);
  const young = set.skinLibrary.filter((s) => (s.wrinkles ?? 0) < ((b.ageYears ?? 30) > 45 ? 1 : 0.35));
  return {
    face: set.attractiveFace(r, faceMasculine(mf)),
    body: { [WANT_HEIGHT]: height, 'Masculine/Feminine': mf, Fat: ((b.weight ?? 0.5) - 0.5) * 3, Muscularity: ((b.muscle ?? 0.5) - 0.5) * 3 },
    hair,
    eyes: { iris: pick(r, set.eyeLibrary.map((e) => e.id)), colour: c.eyeColor ?? pick(r, EYE_COLOURS) },
    skin: { texture: pick(r, young.length ? young : set.skinLibrary).id, tone, undertone: 0.45 },
    outfit: false,
  };
}

/**
 * A MetaHuman for a spec. A spec that asks for a height (`_height` in its body, from randomMetaSpec
 * or metaFromActor) gets it (fitHeight), and the spec is updated to the body controls that give it.
 */
/** Extra depth (m) the hero's clothes win over its skin by (MetaHuman.garmentDepth). */
const META_GARMENT_DEPTH = 0.04;

export async function createMeta(set: MetaHumanSet, spec: MetaHumanSpec): Promise<MetaHuman> {
  const want = spec.body?.[WANT_HEIGHT];
  const body = { ...spec.body };
  delete body[WANT_HEIGHT];
  const mh = await MetaHuman.create(set, { ...spec, body, outfit: false });
  // The MetaHuman's neck stands about 1.5 cm outside the pack body the clothes' shells follow, so
  // its skin came through a crew collar in steps (GPU check of 0.340). Cloud close-ups: 1.6 cm still
  // left a notch, 3 cm none; on WebGPU 3 cm still left a small one (GPU check of 0.344), so 4 cm.
  // Clothes win over skin by that much more.
  mh.garmentDepth = META_GARMENT_DEPTH;
  if (want) {
    fitHeight(mh, want / 100);
    spec.body = { ...mh.body };
  }
  return mh;
}

/** Gives a look its MetaHuman parameters if it has none yet (see MetaLook.meta.spec); returns them. */
export async function resolveMetaLook(look: MetaLook): Promise<MetaHumanSpec> {
  const m = look.meta;
  m.spec ??= m.actor ? await metaFromActor(m.actor) : await randomMetaSpec(m.seed ?? 1, m.gender);
  return m.spec;
}

// ------------------------------------------------------------------ height

const _v = new THREE.Vector3();

/** Top of the head above the feet (m), as the character stands now. */
export function measuredHeight(mh: MetaHuman): number {
  const head = mh.meshes.find((m) => matName(m) === 'head');
  if (!head) return (mh.body.Height ?? 172) / 100;
  mh.object.updateMatrixWorld(true);
  const inv = _m.copy(mh.object.matrixWorld).invert();
  const m = new THREE.Matrix4().multiplyMatrices(inv, head.matrixWorld);
  const n = head.geometry.getAttribute('position').count;
  let top = 0;
  for (let i = 0; i < n; i++) top = Math.max(top, head.getVertexPosition(i, _v).applyMatrix4(m).y);
  return top;
}

/**
 * Gives the character this height (m). MetaHuman's body controls add up: Masculine/Feminine,
 * muscles and fat bring height of their own (a masculine −1.3 adds some 17 cm), so the Height
 * control is not the height once others are set. It is corrected until the head's top is there.
 */
export function fitHeight(mh: MetaHuman, metres: number): void {
  for (let k = 0; k < 3; k++) {
    const d = (metres - measuredHeight(mh)) * 100;
    if (Math.abs(d) < 0.3) return;
    mh.setBody({ Height: (mh.body.Height ?? 172) + d });
  }
}

/** Looks made at random or converted carry their intended height here until first built (see MetaActor.create). */
const WANT_HEIGHT = '_height';

// ------------------------------------------------------------------ the character

const _m = new THREE.Matrix4();

/**
 * One skinned mesh of several, in the MetaHuman's model space, for measuring (actors/body.ts reads
 * positions, skin indices and weights and bone names): never drawn.
 */
function mergedForMeasure(meshes: THREE.SkinnedMesh[], root: THREE.Object3D): THREE.SkinnedMesh | undefined {
  if (!meshes.length) return undefined;
  const bones: THREE.Bone[] = [];
  const index = new Map<THREE.Bone, number>();
  let n = 0;
  for (const m of meshes) n += m.geometry.getAttribute('position').count;
  const pos = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const v = new THREE.Vector3();
  let o = 0;
  for (const m of meshes) {
    const g = m.geometry;
    const p = g.getAttribute('position'), a = g.getAttribute('skinIndex'), w = g.getAttribute('skinWeight');
    // Skinned at rest (the face is bound with its own bind matrix: its raw positions are not where it draws).
    _m.multiplyMatrices(inv, m.matrixWorld);
    const local = m.skeleton.bones.map((b) => {
      let k = index.get(b);
      if (k === undefined) { k = bones.length; bones.push(b); index.set(b, k); }
      return k;
    });
    for (let i = 0; i < p.count; i++, o++) {
      m.getVertexPosition(i, v).applyMatrix4(_m).toArray(pos, o * 3);
      for (let k = 0; k < 4; k++) {
        si[o * 4 + k] = local[a ? a.getComponent(i, k) : 0] ?? 0;
        sw[o * 4 + k] = w ? w.getComponent(i, k) : k === 0 ? 1 : 0;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('skinIndex', skinIndexAttribute(si));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  const mesh = new THREE.SkinnedMesh(geo);
  mesh.skeleton = new THREE.Skeleton(bones);
  return mesh;
}

/** Where a garment sits from the skin out, by what it covers (shells and draw order follow the outfit's order). */
// Shoes go on before the trousers, so a trouser leg falls over the shoe: worn after, the leg's hem
// stuck out of the boot shaft in flaps (GPU check of 0.344).
const WEAR_RANK: Record<string, number> = { briefs: 0, bra: 0, underwear: 0, legwear: 1, socks: 1, shoes: 1.5, bottom: 2, top: 3, gloves: 4 };

/**
 * An outfit in the order it is worn, from the skin out. A MetaHuman's garment shells put each
 * garment outside the ones listed before it (when Actors gives them the same layer), and city
 * outfits list the top first, so trousers were held over the sweater's hem (GPU check of 0.340).
 * Tucked tops go inside the trousers; a garment covering top and bottom counts as a top.
 */
export function wearingOrder(outfit: string[], catalog: CharacterCatalog): string[] {
  const rank = (id: string): number => {
    const g = catalog.garments.find((x) => x.id === id);
    if (!g) return 5;
    if (/tucked/.test(id) && g.occupies.includes('top')) return 1.5;
    const r = g.occupies.map((o) => WEAR_RANK[o] ?? 5);
    return r.length ? Math.max(...r) : 5;
  };
  return outfit.map((id, i) => ({ id, i, r: rank(id) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.id);
}

const matName = (m: THREE.Mesh) => (Array.isArray(m.material) ? m.material[0] : m.material)?.name ?? '';

/**
 * A MetaHuman behind the part of an `@actors/generator` character that `Character` uses (see the
 * file comment). Build with `MetaActor.create`.
 */
export class MetaActor {
  readonly object: THREE.Object3D;
  /** The `ThreeActor`-like part: skeleton, meshes (measuring: 'body', 'eyes'), clips, per-frame work. */
  readonly actor: {
    skeleton: THREE.Skeleton;
    meshes: Map<string, THREE.SkinnedMesh>;
    readonly fittedSkeleton: MetaHuman['fittedSkeleton'];
    garmentShells: boolean;
    update(dt: number): void;
    crowdMesh(): null;
    setMorphWeight(channel: string, weight: number): void;
    /** The skinned meshes drawn (the MetaHuman's are nested in its glTF scenes). */
    drawn(): THREE.SkinnedMesh[];
  };
  /** What `Character.dress` compares (hair hidden under a helmet, a beard under a mask). */
  readonly config: { horns: 'none'; hornSize: number; hair: string | null; beard: string; outfit: string[] };
  readonly lods = [{ distance: 0 }];
  private dressing: Promise<void> = Promise.resolve();

  private constructor(readonly mh: MetaHuman, readonly catalog: CharacterCatalog, private runtime: ActorRuntime, readonly look: MetaLook) {
    this.object = mh.object;
    const drawn = () => mh.meshes;
    const named = (re: RegExp) => drawn().filter((m) => re.test(matName(m)));
    const meshes = new Map<string, THREE.SkinnedMesh>();
    const body = mergedForMeasure(drawn().filter((m) => m.skeleton === mh.skeleton || matName(m) === 'head'), mh.object);
    const eyes = mergedForMeasure(named(/^eye[LR]$/), mh.object);
    if (body) meshes.set('body', body);
    if (eyes) meshes.set('eyes', eyes);
    this.actor = {
      skeleton: mh.skeleton,
      meshes,
      get fittedSkeleton() { return mh.fittedSkeleton; },
      get garmentShells() { return mh.garmentShells; },
      set garmentShells(on: boolean) { mh.garmentShells = on; },
      update: () => mh.posed(),
      crowdMesh: () => null,
      // (The MetaHuman data has no facial expressions yet: blinks and moods wait for expressions.json.)
      setMorphWeight: (channel, weight) => { if (channel === 'blink' && mh.set.expressions.length) mh.setExpression({ ...mh.expression, blink: weight }); },
      drawn,
    };
    this.config = { horns: 'none', hornSize: 0, hair: look.meta.spec?.hair?.hair?.groom ?? null, beard: look.meta.spec?.hair?.beard?.groom ?? 'none', outfit: [...look.meta.outfit] };
  }

  /** Builds the hero: shaped, skinned, groomed and dressed. */
  static async create(look: MetaLook): Promise<MetaActor> {
    const [set, runtime, catalog] = await Promise.all([metaHumanSet(), wardrobeRuntime(), actors.catalog()]);
    const spec = await resolveMetaLook(look);
    const mh = await createMeta(set, spec);
    const a = new MetaActor(mh, catalog, runtime, look);
    await a.wear(look.meta.outfit, look.meta.garmentColors);
    return a;
  }

  private async wear(outfit: string[], colors: Record<string, string>): Promise<void> {
    const have = new Set(this.runtime.manifest.meshes.map((m) => m.name));
    const list = wearingOrder(outfit.filter((g) => have.has(g)), this.catalog);
    for (const [g, c] of Object.entries(colors)) this.mh.setGarmentColor(g, c);
    await this.mh.wear(this.runtime, list);
    this.config.outfit = list;
  }

  /**
   * The parts of a generator patch the game changes on a built character: the outfit and its
   * colours, hair and beard hidden (helmets, masks) or back; expressions are ignored.
   */
  set(patch: CharacterPatch): Promise<void> {
    this.dressing = this.dressing.then(async () => {
      const spec = this.look.meta.spec ?? {};
      if ('hair' in patch) {
        const own = spec.hair?.hair ?? null;
        await this.mh.setHair('hair', patch.hair === null ? null : own);
        this.config.hair = patch.hair === null ? null : own?.groom ?? null;
      }
      if (patch.beard !== undefined) {
        const own = spec.hair?.beard ?? null;
        await this.mh.setHair('beard', patch.beard === 'none' ? null : own);
        this.config.beard = patch.beard === 'none' || !own ? 'none' : own.groom;
      }
      if (patch.outfit) await this.wear(patch.outfit, patch.garmentColors ?? {});
      else if (patch.garmentColors) for (const [g, c] of Object.entries(patch.garmentColors)) this.mh.setGarmentColor(g, c);
    });
    return this.dressing;
  }

  setLod(_l: number): void {}

  dispose(): void {
    this.mh.dispose();
    for (const m of this.actor.meshes.values()) m.geometry.dispose();
  }

  /** This adapter where an `@actors/generator` character is expected (only the parts above are used). */
  asActorCharacter(): ActorCharacter {
    return this as unknown as ActorCharacter;
  }
}
