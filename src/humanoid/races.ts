/**
 * The city people's look: parameter distributions used by `randomAppearance`.
 *
 * All colours are sRGB 0..1.
 */
import type { HumanoidAppearance, RaceId } from './types';

export type RGB = [number, number, number];
type Range = [number, number];
type Weighted<T> = [T, number][];

export interface RaceStyle {
  // ---- distributions (randomAppearance)
  height: Range;
  weight: Range;
  muscle: Range;
  proportions: Range;
  scale: Range;
  /** Ethnic base-shape presets [african, asian, caucasian] with weights. */
  ethnic: Weighted<RGB>;
  /** Skin palette; tones are jittered around the picked entry. */
  skin: Weighted<RGB>;
  /** Accent (pattern) colour derivation: 'darker' | 'lighter' | explicit palette. */
  accent: Weighted<RGB> | 'darker' | 'lighter';
  pattern: Weighted<HumanoidAppearance['skinPattern']>;
  patternStrength: Range;
  hair: Weighted<RGB>;
  /** Probability that hair greys with age (0 = never, e.g. sylvan leaves). */
  greying: number;
  eyes: Weighted<RGB>;
  eyeGlow: Range;
  pupil: Weighted<HumanoidAppearance['pupil']>;
  hairStylesMale: Weighted<string>;
  hairStylesFemale: Weighted<string>;
  beardStyles: Weighted<string>;
  /** Probability of a beard for males / females. */
  beardChance: [number, number];
  browStyles: Weighted<string>;
  tusks: Range;
  /** Chance of tusks at all (orcs always, mixed blood sometimes). */
  tuskChance: number;
  horns: Weighted<HumanoidAppearance['horns']['style']>;
  hornSize: Range;
  hornColors: Weighted<RGB>;
  tail: Weighted<HumanoidAppearance['tail']['style']>;
  tailLength: Range;
  /** Typical face modifier biases (added to random variation). */
  face: Partial<HumanoidAppearance['face']>;
  body: Partial<HumanoidAppearance['body']>;
  /** Chance of scars / warpaint / tattoos marks. */
  marks: Weighted<string>;
  markChance: number;

}

const HUMAN_HAIR: Weighted<RGB> = [
  [[0.035, 0.03, 0.028], 3], [[0.09, 0.06, 0.04], 4], [[0.2, 0.13, 0.075], 4], [[0.36, 0.25, 0.15], 3], [[0.52, 0.4, 0.25], 2],
  [[0.74, 0.62, 0.42], 1.5], [[0.86, 0.8, 0.66], 0.4], [[0.42, 0.14, 0.06], 0.8], [[0.62, 0.3, 0.12], 0.8], [[0.3, 0.11, 0.06], 0.8],
];
const HUMAN_EYES: Weighted<RGB> = [
  [[0.25, 0.14, 0.06], 5], [[0.12, 0.07, 0.04], 4], [[0.42, 0.32, 0.14], 2], [[0.28, 0.42, 0.24], 1.5], [[0.28, 0.44, 0.66], 2],
  [[0.46, 0.52, 0.56], 1], [[0.58, 0.4, 0.14], 0.5],
];
const MALE_HAIR: Weighted<string> = [
  ['short', 6], ['crop', 4], ['tousled', 3], ['buzz', 3], ['slick', 2], ['shoulder', 1.5], ['long', 1.2], ['ponytail', 1.5], ['bald', 2],
  ['shaved', 1.5], ['undercut', 1.2], ['braids', 0.6], ['topknot', 0.6], ['dreadlocks', 0.6], ['mohawk', 0.3], ['tonsure', 0.3], ['wild', 0.6], ['bun', 0.4],
];
const FEMALE_HAIR: Weighted<string> = [
  ['long', 5], ['shoulder', 4], ['ponytail', 4], ['braid', 3], ['bun', 3], ['braids', 2], ['short', 1.5], ['crop', 1], ['tousled', 1.5],
  ['topknot', 0.8], ['dreadlocks', 0.6], ['wild', 0.8], ['undercut', 0.4], ['shaved', 0.15], ['mohawk', 0.15],
];
const BEARDS: Weighted<string> = [
  ['stubble', 5], ['short', 4], ['full', 3], ['goatee', 2], ['mustache', 1.5], ['long', 1], ['mutton', 0.7], ['chinstrap', 0.7], ['braided', 0.4], ['forked', 0.3],
];
const BROWS: Weighted<string> = [['normal', 6], ['thin', 2], ['thick', 3], ['arched', 2], ['bushy', 1], ['unibrow', 0.3]];
const NO: Weighted<'none'> = [['none', 1]];
const MARKS: Weighted<string> = [['scar_cheek', 2], ['scar_brow', 2], ['scar_lip', 1], ['scar_eye', 1], ['scar_chin', 1], ['tattoo_face', 0.5], ['warpaint_stripes', 0.3], ['freckle_patch', 1]];

const BASE: Omit<RaceStyle, 'skin' | 'hair' | 'eyes'> = {
  height: [0.25, 0.75], weight: [0.2, 0.8], muscle: [0.25, 0.75], proportions: [0.35, 0.75], scale: [1, 1],
  ethnic: [[[0.1, 0.1, 0.8], 3], [[0.8, 0.05, 0.15], 2], [[0.05, 0.85, 0.1], 2], [[0.34, 0.33, 0.33], 2]],
  accent: 'darker',
  pattern: [['none', 8], ['freckles', 2]],
  patternStrength: [0.2, 0.7],
  greying: 1,
  eyeGlow: [0, 0],
  pupil: [['round', 1]],
  hairStylesMale: MALE_HAIR,
  hairStylesFemale: FEMALE_HAIR,
  beardStyles: BEARDS,
  beardChance: [0.55, 0],
  browStyles: BROWS,
  tusks: [0, 0],
  tuskChance: 0,
  horns: NO,
  hornSize: [0, 0],
  hornColors: [[[0.78, 0.74, 0.64], 1]],
  tail: NO,
  tailLength: [0, 0],
  face: {},
  body: {},
  marks: MARKS,
  markChance: 0.25,
};

export const RACE_STYLES: Record<RaceId, RaceStyle> = {
  human: {
    ...BASE,
    skin: [
      [[0.95, 0.8, 0.7], 2], [[0.91, 0.73, 0.61], 3], [[0.86, 0.66, 0.52], 3], [[0.77, 0.57, 0.42], 3], [[0.7, 0.53, 0.37], 2],
      [[0.6, 0.43, 0.3], 2], [[0.48, 0.33, 0.23], 2], [[0.36, 0.24, 0.16], 2], [[0.26, 0.17, 0.12], 1.5],
    ],
    hair: HUMAN_HAIR,
    eyes: HUMAN_EYES,
  },
};
