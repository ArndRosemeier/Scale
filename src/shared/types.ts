/** Shared animation types: what a person is doing, for the animator. */
import type { Vec3 } from '../core/math';
export type { Vec3 };

/** Locomotion state, drives animation on clients. */
export type MoveState =
  | 'idle' | 'walk' | 'run' | 'sprint' | 'crouch' | 'swim' | 'fly' | 'fall' | 'jump' | 'climb' | 'glide'
  | 'sit' | 'sit_floor' | 'sleep' | 'dead' | 'stunned' | 'knockdown';

/** A one-shot action currently playing (attack, cast, gesture, work...). */
export interface ActionAnim {
  /** Animation id, e.g. "swing_1h", "cast_forward", "gesture_wave", "work_hammer", "eat", "roar". */
  id: string;
  /** Server time (s) the action started. */
  t0: number;
  /** Duration (s). */
  dur: number;
  /** Optional aim direction for casts/shots. */
  aim?: Vec3;
}

export interface AnimState {
  move: MoveState;
  action?: ActionAnim;
  /** Facial expression hint for humanoids (dialog, combat). */
  mood?: 'neutral' | 'happy' | 'angry' | 'sad' | 'afraid' | 'surprised' | 'disgusted' | 'focused' | 'pain';
  /** True while speaking (lip flap). */
  talking?: boolean;
  /** Look-at target position. */
  lookAt?: Vec3;
  /** Seat height (world m) for move 'sit'; default 0.47, a chair. A tiny sitter's chair is smaller (game/citizens/florist). */
  seat?: number;
  /** Superpower body layer (the player): jump charge, leap, dash. */
  power?: PowerAnim;
  /**
   * `sit_floor`: how far down onto the floor (0 standing … 1 sitting … 2 lying on the back). The owner
   * moves it (up and down, slowly); the animator plays getting down and up from motion capture.
   */
  floor?: number;
}

/** Superpower poses layered over locomotion (see Animator.powerLayer). */
export interface PowerAnim {
  /** Super jump charge 0..1 while held, < 0 when not charging. */
  charge: number;
  /** Strength 0..1 of the super jump in progress (0: none); cleared on landing. */
  leap: number;
  /** Animation-clock seconds since the super jump's take-off. */
  leapT: number;
  /** 1 while dashing (fades out after). */
  dash: number;
  /** Flight (the body is pitched and banked by the player, see Player.updateRig): body tilt 0 (upright
   *  hover) .. 1 (horizontal), bank (rad, the roll into a turn), boost 0/1 while boosting. */
  fly?: { tilt: number; bank: number; boost: number };
}
