// Calling a dev hook by its dotted path, for the admin console and its "Go to" list.

type Dev = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Runs `dev.<path>(...args)` with `this` bound, or says that this game has no such dev hook. */
export function call(dev: Dev, path: string, ...args: unknown[]): unknown {
  let o: Dev | undefined = dev, parent: Dev | undefined;
  for (const k of path.split('.')) { parent = o; o = o?.[k]; }
  if (typeof o !== 'function') return `no dev.${path} here`;
  return (o as (...a: unknown[]) => unknown).apply(parent, args);
}
