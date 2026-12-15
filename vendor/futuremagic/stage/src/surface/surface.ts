/**
 * A game's surface: the one shader every solid thing is drawn with, and the tables it reads (docs: AssetGenerator
 * packages/stage/README, "The surface"; World docs/SHADERS.md). One per game: its looks (looks.ts), the pictures
 * they read (the albedo array), every skeleton's poses (the pose atlas) and the instances' own colours (the
 * palette), and the material over them, built on first use. A thing is pieces with looks, drawn as instances
 * (`draw`); a new look is a row, never a shader.
 */
import type { MeshPhysicalNodeMaterial } from 'three/webgpu';
import { LookTable } from './looks';
import { surfaceMaterial } from './material';
import { SurfaceDraw, type Piece } from './mesh';
import { AlbedoArray, Palette, PoseAtlas } from './tables';

export interface SurfaceOptions {
  /** Pixels a side of an albedo layer. Default 256. */
  readonly albedoSize?: number;
  /** Most bones a skeleton may have. Default 96. */
  readonly maxBones?: number;
  /** Palette rows (instances with colours of their own). Default 4096. */
  readonly paletteRows?: number;
}

export class Surface {
  readonly looks = new LookTable();
  readonly albedo: AlbedoArray;
  readonly atlas: PoseAtlas;
  readonly palette: Palette;
  private made: MeshPhysicalNodeMaterial | null = null;

  constructor(options: SurfaceOptions = {}) {
    this.albedo = new AlbedoArray(options.albedoSize ?? 256);
    this.atlas = new PoseAtlas(options.maxBones ?? 96);
    this.palette = new Palette(options.paletteRows ?? 4096);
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
