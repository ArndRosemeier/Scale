/**
 * What a person looks like, as an Actors character configuration.
 *
 * City people are made by the Actors character generator (`randomConfig`) from their seed, sex
 * and age (`PersonLook`, turned into a configuration by `personConfig`): the same person on every
 * run. The hero's look is a MetaHuman (`MetaLook`); older heroes and the gentle giant's kind of
 * fixed look are a whole generator configuration (`ActorLook`).
 */
import { defaultConfig, randomConfig, seededRandom, type CharacterCatalog, type CharacterPatch } from '@actors/generator';
import type { MetaHumanSpec } from '@actors/three';
import { hash32 } from '../../core/rng';

/**
 * A city person: the Actors generator makes the look from the seed (see `personConfig`), with the
 * citizen's sex and age. Plain JSON.
 */
export interface PersonLook {
  person: {
    seed: number;
    /** 0 female … 1 male (only the sex is used: the generator picks the build). */
    gender: number;
    /** Age as the simulation keeps it (0 = 1 y, 0.5 = 25 y, 1 = 90 y; see `ageYears`). */
    age: number;
    /** Changes over the generated look: a living statue's paint, the ghost's pallor, a fixed outfit. */
    patch?: CharacterPatch;
  };
}

/** A city person's look (no changes: those go in `person.patch`). */
export const personLook = (seed: number, gender: number, age: number): PersonLook => ({ person: { seed: seed >>> 0, gender, age } });

/** A look made in the Actors character generator (the hero's): its whole configuration, outfit included. */
export interface ActorLook {
  actor: CharacterPatch;
}

/** A hero made as a MetaHuman (metahuman/hero.ts): its parameters and its Actors wardrobe outfit. Plain JSON (saves). */
export interface MetaLook {
  meta: {
    /**
     * Face sliders, body controls, grooms, eyes and skin (MetaHumanSpec without race or Epic's own
     * outfit). Absent until the hero is first built: then made from `actor` (a hero saved by the
     * Actors character generator before 0.337) or at random from `seed` and `gender`.
     */
    spec?: MetaHumanSpec;
    /** A generator hero this look was converted from (see metaFromActor). */
    actor?: CharacterPatch;
    seed?: number;
    /** 0 female … 1 male (random heroes). */
    gender?: number;
    /** Actors human-pack garments, inner first. */
    outfit: string[];
    /** Garment colours (sRGB hex) by garment id. */
    garmentColors: Record<string, string>;
  };
}

/** Any kind of look a rig can show. */
export type Look = PersonLook | ActorLook | MetaLook;

export const isActorLook = (l: Look): l is ActorLook => 'actor' in l;
export const isPersonLook = (l: Look): l is PersonLook => 'person' in l;
export const isMetaLook = (l: unknown): l is MetaLook => !!l && typeof l === 'object' && 'meta' in l;

/** What the animator and the rig need to know about a look, whatever its kind. */
export interface LookTraits {
  seed: number;
  gender: number;
  /** 0..1 */
  weight: number;
  /** Resting expression −1 (stern) … 1 (friendly). */
  smile: number;
  /** Overall size factor (giantkin, halflings): placeholders and LOD distances. */
  scale: number;
}

export function lookTraits(l: Look): LookTraits {
  if (isMetaLook(l)) {
    if (!l.meta.spec) {
      const a = l.meta.actor;
      return { seed: (l.meta.seed ?? 1) >>> 0, gender: a?.body?.gender ?? l.meta.gender ?? 0.5, weight: a?.body?.weight ?? 0.5, smile: 0, scale: 1 };
    }
    const b = l.meta.spec.body ?? {};
    const seed = Math.floor(Math.abs((b.Height ?? 172) * 7919 + (b.Fat ?? 0) * 104729 + (b['Masculine/Feminine'] ?? 0) * 1299709)) >>> 0;
    return {
      seed, gender: Math.min(1, Math.max(0, 0.5 - (b['Masculine/Feminine'] ?? 0) / 3)),
      weight: Math.min(1, Math.max(0, 0.5 + (b.Fat ?? 0) / 5.5)), smile: 0, scale: 1,
    };
  }
  if (isActorLook(l)) {
    const c = l.actor;
    return { seed: Math.floor((c.seed ?? 0.5) * 0x7fffffff), gender: c.body?.gender ?? 0.5, weight: c.body?.weight ?? 0.5, smile: 0, scale: 1 };
  }
  const p = l.person;
  // Resting expression: most people neutral to friendly, a few stern (from the seed).
  const smile = (hash32((p.seed >>> 0) ^ 0x5eed) / 0x100000000) * 1.1 - 0.35;
  return { seed: p.seed >>> 0, gender: p.gender, weight: p.patch?.body?.weight ?? 0.5, smile, scale: 1 };
}

/** MakeHuman age value (0 = 1 y, 0.1875 = 11 y, 0.5 = 25 y, 1 = 90 y) → years. */
export function ageYears(age: number): number {
  if (age < 0.1875) return 1 + (age / 0.1875) * 10;
  if (age < 0.5) return 11 + ((age - 0.1875) / 0.3125) * 14;
  return 25 + ((age - 0.5) / 0.5) * 65;
}

/** How far a passer-by's build and face stray from the middle (Actors' 1 also makes very short or very broad people). */
const CROWD_SPREAD = 0.6;

/** Configurations made for city people, by look (the crowd and the rig ask for the same person). */
const made = new WeakMap<PersonLook['person'], { catalog: CharacterCatalog; config: CharacterPatch }>();

/**
 * A city person as an Actors configuration (no outfit): the generator's random adult for the
 * seed, of the person's sex and age, on the procedural skin, with the look's own changes on top.
 * `catalog`: what city people may use (`cc0Catalog`).
 */
export function personConfig(catalog: CharacterCatalog, p: PersonLook['person']): CharacterPatch {
  const hit = made.get(p);
  if (hit && hit.catalog === catalog) return hit.config;
  const c = randomConfig(catalog, defaultConfig(catalog), {
    random: seededRandom(p.seed >>> 0), gender: p.gender < 0.5 ? 'female' : 'male', ageYears: ageYears(p.age),
    outfit: false, race: 'human', robot: false, skeletal: false, spread: CROWD_SPREAD,
  });
  const x = p.patch ?? {};
  const config: CharacterPatch = { ...c, skin: 'procedural', ...x, body: { ...c.body, ...x.body } };
  made.set(p, { catalog, config });
  return config;
}

/** Settings every in-game character shares (the game animates them; no clip, no own blinking). */
export const GAME_PATCH: CharacterPatch = { animation: null, blink: false, anatomy: false, expression: 'neutral', expressionIntensity: 0, detail: 'high' };
