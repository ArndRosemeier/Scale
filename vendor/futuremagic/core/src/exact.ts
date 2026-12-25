/**
 * Powers and logarithms that give the same bits in every JavaScript engine.
 *
 * Math.pow, Math.exp and Math.log are not pinned by the spec, so anything a seeded simulation keeps (a fading
 * memory, a need, a utility curve) uses these instead: additions, multiplications and divisions only. Moved here
 * from `@futuremagic/mind` (fading) when `@futuremagic/aims` (curves) needed the same.
 */

const C = [
  1, -0.693147180424239, 0.24022650394768688, -0.05550408032565433, 0.009617989602805172,
  -0.0013329601084498088, 0.0001533631221486128, -1.4573244820177244e-5, 9.374334403616321e-7,
];
const POW2: number[] = [1];
for (let i = 1; i < 64; i++) POW2.push(POW2[i - 1] * 0.5);

/** 2^-x for x >= 0 (x < 0 counts as 0), to about 4e-12 relative, exact at whole numbers, the same bits everywhere. */
export function halving(x: number): number {
  if (!(x > 0)) return 1;
  const n = Math.floor(x);
  if (n >= 64) return 0;
  const f = x - n;
  let p = C[8];
  for (let i = 7; i >= 0; i--) p = p * f + C[i];
  return p * POW2[n];
}

/** 2^x for any x (2^-x for negative x through `halving`), the same bits everywhere; overflows to Infinity past 2^1023. */
export function exactExp2(x: number): number {
  if (!(x > 0)) return halving(-x);
  const h = halving(x);
  return h > 0 ? 1 / h : Infinity;
}

/** e^x through `exactExp2`. */
export function exactExp(x: number): number {
  return exactExp2(x * Math.LOG2E);
}

/**
 * log2(x) for x > 0 (-Infinity at 0, NaN below), to about 1e-13, the same bits everywhere: x split into 2^n m with
 * m in [1, 2) by exact halvings and doublings, then log(m) = 2 atanh((m - 1) / (m + 1)) by its series.
 */
export function exactLog2(x: number): number {
  if (x === 0) return -Infinity;
  if (!(x > 0)) return NaN;
  if (x === Infinity) return Infinity;
  let n = 0;
  let m = x;
  while (m >= 2) (m *= 0.5), n++;
  while (m < 1) (m *= 2), n--;
  const z = (m - 1) / (m + 1);
  const z2 = z * z;
  let term = z;
  let sum = 0;
  for (let k = 1; k < 40; k += 2) {
    sum += term / k;
    term *= z2;
  }
  return n + 2 * sum * Math.LOG2E;
}

/** b^k for b >= 0 and any k, through `exactLog2` and `exactExp2` (0^k is 0 for k > 0, 1 for k = 0). */
export function exactPow(b: number, k: number): number {
  if (k === 0) return 1;
  if (b === 0) return k > 0 ? 0 : Infinity;
  if (b === 1) return 1;
  return exactExp2(k * exactLog2(b));
}
