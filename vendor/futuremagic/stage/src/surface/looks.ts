/**
 * Looks as data: every solid thing is drawn by one shader, the surface (material.ts), and what it looks like is a row of numbers in the look table, a data texture the shader reads by
 * the look's number. A new look is a new row, never a new shader.
 *
 * A row: colour, roughness, metal, clear coat, sheen, emissive, wind sway, an alpha cut, a layer of the albedo array,
 * translucency, flutter and up to PATTERNS pattern layers (an opcode and its numbers: what AssetGenerator's specs call
 * `pattern`), which the shader runs in a loop. Texels: 0 colour and roughness; 1 metal, clear coat, sheen, alpha cut;
 * 2 emissive and sway; 3 albedo layer, its repeat, translucency, flutter; then two per pattern layer.
 */
import { Color, DataTexture, FloatType, NearestFilter, RGBAFormat } from 'three/webgpu';

/** Pattern layers a look may have (the shader's loop runs this many times). */
export const PATTERNS = 4;
/** Texels in a row: four for the look's own numbers, two per pattern layer. */
export const ROW = 4 + 2 * PATTERNS;
/** Rows in the table: looks a game may have. */
export const LOOKS = 256;

/** What a pattern layer computes, as the shader's opcode (0: no layer). */
export const OP = { fbm: 1, moss: 2, strata: 3, cells: 4, stripes: 5 } as const;
export type Op = keyof typeof OP;

/**
 * A pattern layer: a mask from 0 to 1 over the object (`scale`: its frequency per metre), which mixes the look's
 * colour towards `color` and its roughness towards `rough` by `strength`.
 *  - fbm: cloudy patches; moss: patches on what faces the sky; strata: bands along the height;
 *  - cells: spots (a cellular noise); stripes: bands along x (woven cloth, painted planks).
 */
export interface Pattern {
  readonly op: Op;
  readonly scale: number;
  readonly strength: number;
  /** sRGB, as picked by eye. */
  readonly color: string;
  readonly rough?: number;
}

export interface Look {
  readonly name: string;
  /** sRGB, as picked by eye. */
  readonly color: string;
  readonly roughness: number;
  readonly metal?: number;
  readonly clearcoat?: number;
  /** Sheen (velvet, wool, skin's peach fuzz): 0 to 1. */
  readonly sheen?: number;
  /** sRGB emissive colour; black by default. */
  readonly emissive?: string;
  /**
   * How much the wind sways it (0: still), times each vertex's own weight (mesh.ts `sway`: 0 at a trunk's foot, 1 at a
   * twig's tip): the surface sways it in the wind (`SurfaceOptions.wind`; by default sideways, more the higher it is
   * over its thing's origin), in a breeze that differs from thing to thing.
   */
  readonly sway?: number;
  /**
   * Fragments with the albedo layer's alpha below this are cut away (leaves, hair cards); 0: never. A picture's alpha
   * is kept up in its smaller mips (thin leaves would vanish far off) and lowered where a card is seen edge-on (it
   * would read as a streak). A look with no picture and an alpha cut has a ragged rim instead: its alpha falls where
   * the surface turns edge-on, broken by noise (a crown far off, drawn as one hull, ends in a fringe of leaves).
   */
  readonly alphaCut?: number;
  /** The layer of the albedo array (tables.ts) this look reads, and how often it repeats per uv unit. */
  readonly albedo?: number;
  readonly uvScale?: number;
  /** Light through it, seen against the sun and wrapped round its back (leaves 0.85, needles 0.35); 0: none. */
  readonly translucency?: number;
  /** How much its cards flutter about their normals in the wind, on top of its sway (leaves: 1). */
  readonly flutter?: number;
  readonly patterns?: readonly Pattern[];
}

/** Linear rgb of an sRGB colour (as picked by eye). */
export function srgbToLinear(hex: string): [number, number, number] {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
}

/** The look table: looks in, their numbers out, as rows of a data texture. */
export class LookTable {
  readonly texture: DataTexture;
  private readonly data = new Float32Array(LOOKS * ROW * 4);
  private readonly byName = new Map<string, number>();
  readonly looks: Look[] = [];

  constructor() {
    this.texture = new DataTexture(this.data, ROW, LOOKS, RGBAFormat, FloatType);
    this.texture.magFilter = NearestFilter;
    this.texture.minFilter = NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
  }

  /** Adds a look (its name once) and returns its number. */
  add(look: Look): number {
    if (this.byName.has(look.name)) throw new Error(`look "${look.name}" added twice`);
    if (this.looks.length >= LOOKS) throw new Error(`the look table is full (${LOOKS} looks)`);
    if ((look.patterns?.length ?? 0) > PATTERNS) throw new Error(`look "${look.name}" has ${look.patterns!.length} pattern layers, at most ${PATTERNS}`);
    const id = this.looks.length;
    this.looks.push(look);
    this.byName.set(look.name, id);
    this.writeRow(id, look);
    return id;
  }

  /** Whether a look of that name is in the table. */
  has(name: string): boolean {
    return this.byName.has(name);
  }

  /** A look's number by its name. */
  id(name: string): number {
    const id = this.byName.get(name);
    if (id === undefined) throw new Error(`no look "${name}"`);
    return id;
  }

  private writeRow(id: number, l: Look): void {
    const put = (texel: number, v: readonly number[]): void => { this.data.set(v, (id * ROW + texel) * 4); };
    put(0, [...srgbToLinear(l.color), l.roughness]);
    put(1, [l.metal ?? 0, l.clearcoat ?? 0, l.sheen ?? 0, l.alphaCut ?? 0]);
    put(2, [...srgbToLinear(l.emissive ?? '#000000'), l.sway ?? 0]);
    put(3, [l.albedo ?? -1, l.uvScale ?? 1, l.translucency ?? 0, l.flutter ?? 0]);
    (l.patterns ?? []).forEach((p, k) => {
      put(4 + 2 * k, [OP[p.op], p.scale, p.strength, p.rough ?? -1]);
      put(5 + 2 * k, [...srgbToLinear(p.color), 0]);
    });
    this.texture.needsUpdate = true;
  }
}
