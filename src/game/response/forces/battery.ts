// Where the army's artillery stands (docs/CONVENTIONS.md "Threats").

/** The artillery battery's spot: 3.2 km on past `at` (the route's end), in the direction the route runs. */
export function batteryPast(start: { x: number; z: number }, end: { x: number; z: number }, at: { x: number; z: number } = end): { x: number; z: number } {
  const dx = end.x - start.x, dz = end.z - start.z, l = Math.hypot(dx, dz) || 1;
  return { x: at.x + (dx / l) * 3200, z: at.z + (dz / l) * 3200 };
}
