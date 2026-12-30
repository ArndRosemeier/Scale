/**
 * Game clock arithmetic and labels (docs/CONVENTIONS.md "Time"). The sky counts hours since the start
 * (`sky.hoursAbs` = day × 24 + hour); days are 0-based in code and shown from 1 ("Day 1").
 */

/** The hour of the day (0 … <24) of an absolute hour, also before the start (negative hours). */
export function hourOfDay(hours: number): number {
  return ((hours % 24) + 24) % 24;
}

/** The (0-based) day of an absolute hour. */
export function gameDay(hoursAbs: number): number {
  return Math.floor(hoursAbs / 24);
}

/** "14:05" for an hour of the day (minutes cut, so 13:59.9 never reads 14:00). `sep` ':' or '-' (file names). */
export function clockHM(hour: number, sep = ':'): string {
  const h = hourOfDay(hour), hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}${sep}${String(mm).padStart(2, '0')}`;
}

/** "Day 3, 14:05" for a 0-based day and an hour of that day; `sep` between them, `timeSep` inside the time. */
export function dayClock(day: number, hour: number, sep = ', ', timeSep = ':'): string {
  return `Day ${day + 1}${sep}${clockHM(hour, timeSep)}`;
}

/** dayClock of an absolute hour ("Day 3, 14:05"). */
export function dayClockAt(hoursAbs: number): string {
  return dayClock(gameDay(hoursAbs), hourOfDay(hoursAbs));
}
