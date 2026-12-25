/**
 * A game's surface: the one shader every solid thing is drawn with, and the tables it reads (docs: AssetGenerator
 * packages/stage/README, "The surface"; World docs/SHADERS.md). One per game: its looks (looks.ts), the pictures
 * they read (the albedo array), every skeleton's poses (the pose atlas) and the instances' own colours (the
 * palette), and the material over them, built on first use. A thing is pieces with looks, drawn as instances
 * (`draw`); a new look is a row, never a shader.
 */
import { uniform } from 'three/tsl';
import { Vector3, type MeshPhysicalNodeMaterial } from 'three/webgpu';
import { LookTable } from './looks';
import { breeze, surfaceMaterial, type Wind } from './material';
import { SurfaceDraw, type Piece } from './mesh';
import { AlbedoArray, Palette, PoseAtlas } from './tables';

export interface SurfaceOptions {
  /** Pixels a side of an albedo layer. Default 256. */
  readonly albedoSize?: number;
  /** Most bones a skeleton may have. Default 96. */
  readonly maxBones?: number;
  /** Palette rows (instances with colours of their own). Default 4096. */
  readonly paletteRows?: number;
  /**
   * How a swaying vertex moves in the wind (material.ts `Wind`): a game with plants passes its plants' own wind
   * (World: @futuremagic/vegetation `swayed`), so everything sways alike. By default a breeze sideways, growing with
   * the height over the thing's origin.
   */
  readonly wind?: Wind;
  /** The wind's direction over the land (world xz, normalized; the vegetation's `WIND_DIR`). Default +X. */
  readonly windDir?: Vector3;
}

export class Surface {
  readonly looks = new LookTable();
  readonly albedo: AlbedoArray;
  readonly atlas: PoseAtlas;
  readonly palette: Palette;
  /**
   * The eye the instances' ranges are measured from (mesh.ts `writeRange`): the game sets it to its camera's place
   * each frame (a uniform: the shadow pass's camera is not the eye, and its casters must agree with what is drawn).
   */
  readonly eye = uniform(new Vector3());
  readonly wind: Wind;
  readonly windDir: Vector3;
  private made: MeshPhysicalNodeMaterial | null = null;

  constructor(options: SurfaceOptions = {}) {
    this.albedo = new AlbedoArray(options.albedoSize ?? 256);
    this.atlas = new PoseAtlas(options.maxBones ?? 96);
    this.palette = new Palette(options.paletteRows ?? 4096);
    this.wind = options.wind ?? breeze;
    this.windDir = options.windDir ?? new Vector3(1, 0, 0);
  }

  /** The surface material (one for every thing the surface draws). */
  get material(): MeshPhysicalNodeMaterial {
    return (this.made ??= surfaceMaterial(this));
  }

  /** Instances of a thing made of `pieces`, at most `capacity` of them. */
  draw(pieces: readonly Piece[], capacity: number): SurfaceDraw {
    return new SurfaceDraw(pieces, capacity, this.material);
  }
}
