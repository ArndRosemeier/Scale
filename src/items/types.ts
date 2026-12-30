/** What people wear and hold: slots and the look of each piece (`EquipmentVisuals`). */

export type EquipSlot =
  | 'head' | 'face' | 'neck' | 'shoulders' | 'chest' | 'back' | 'wrists' | 'hands' | 'waist' | 'legs' | 'feet'
  | 'ring1' | 'ring2' | 'mainhand' | 'offhand' | 'trinket';

/**
 * Visual description of an item, enough for any client to build its mesh or
 * clothing layer deterministically.
 */
export interface ItemVisual {
  /** Kind of piece: "cloth" for garments and most held things, "lantern" for a lantern. */
  shape: string;
  /** Seed for procedural detail. */
  seed: number;
  /** Primary/secondary/accent colors (sRGB 0..1). */
  primary: [number, number, number];
  secondary: [number, number, number];
  accent: [number, number, number];
  /** Material family for shading: metal, wood, leather, cloth, bone, crystal, chitin, fur, silk, stone, glass. */
  material: string;
  /** 0..1 emissive enchantment glow. */
  glow: number;
  glowColor: [number, number, number];
  /** Wear/dirt 0..1. */
  wear: number;
  /** Cultural style hint ("human", "elf", "dwarf", ...) for ornament motifs. */
  style: string;
}

/** What clients need to render someone's gear. */
export type EquipmentVisuals = Partial<Record<EquipSlot, { defId: string; visual: ItemVisual }>>;
