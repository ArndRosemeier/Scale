/**
 * Parked cars vs. other streets: `npx tsx tools/parksweep.ts <seed> <size>` counts kerbside parked
 * cars whose body reaches into another street's carriageway (a side street's mouth, a junction).
 */
import { makeProfile } from '../src/world/settings';
import { Terrain } from '../src/world/terrain';
import { buildMacroPlan } from '../src/plan/macro';
import { planCell, parkedCarsInStreetMouths } from '../src/plan/cell';

const seed = Number(process.argv[2] ?? 1), size = Number(process.argv[3] ?? 0.35);
const terrain = new Terrain(makeProfile({ seed, size }));
const macro = buildMacroPlan(terrain);
let cars = 0, bad = 0;
for (const c of macro.cells) {
  const r = parkedCarsInStreetMouths(planCell(macro, c, terrain));
  cars += r.cars; bad += r.bad.length;
  for (const b of r.bad.slice(0, 2)) if (bad < 12) console.log(`  cell ${c.id} (${c.district}): car at ${b[0].toFixed(0)}, ${b[1].toFixed(0)}`);
}
console.log(`seed ${seed} size ${size}: ${cars} kerbside parked cars, ${bad} in a street mouth or junction`);
