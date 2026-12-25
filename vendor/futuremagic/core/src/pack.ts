/**
 * Plain data (anything JSON can hold) as compact bytes and back, exactly: the same value comes out that went in,
 * every number to the last bit. For saves of large, repetitive state (a town's minds: thousands of records of the
 * same shape, the same names over and over), before a general-purpose compressor (deflate) squeezes it further.
 *
 * Each string is written once and named by number after that; each object's set of keys (its shape) likewise, so a
 * record is only its values. Whole numbers are variable-length integers, other numbers eight bytes. As in JSON, a
 * key whose value is `undefined` is left out, and `undefined` in an array reads back as `null`. Unlike JSON, a
 * Uint8Array goes in as its bytes and comes back as one (something packed on its own can be kept inside).
 */

const enum Tag {
  Null = 0,
  False = 1,
  True = 2,
  /** A whole number, zigzag varint. */
  Int = 3,
  Float = 4,
  /** A string not met before (varint byte length, UTF-8), then numbered. */
  Str = 5,
  /** A string met before, by number. */
  StrRef = 6,
  Arr = 7,
  /** An object of a shape not met before: varint key count, each key as a string value, then the values. */
  Shape = 8,
  /** An object of a shape met before, by number, then the values. */
  ShapeRef = 9,
  /**
   * An array of objects all of one shape, written by column: the shape (as Shape or ShapeRef, without values), the
   * count, then each key's values as one array (itself maybe a table). Like values lie together, for the compressor.
   */
  Table = 10,
  /** Bytes (a Uint8Array), as they are: varint length, then the bytes. Read back as a Uint8Array. */
  Bytes = 11,
}

/** Whole numbers this size or less go as varints (beyond, float64 holds them exactly anyway). */
const INT_MAX = 2 ** 48;

class Writer {
  private buf = new Uint8Array(1 << 16);
  private view = new DataView(this.buf.buffer);
  n = 0;
  private readonly enc = new TextEncoder();

  private room(k: number): void {
    if (this.n + k <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.n + k) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.n));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  byte(b: number): void {
    this.room(1);
    this.buf[this.n++] = b;
  }

  /** An unsigned whole number up to 2^53, seven bits a byte. */
  uint(v: number): void {
    this.room(8);
    while (v >= 0x80) {
      this.buf[this.n++] = (v % 0x80) | 0x80;
      v = Math.floor(v / 0x80);
    }
    this.buf[this.n++] = v;
  }

  float(v: number): void {
    this.room(8);
    this.view.setFloat64(this.n, v, true);
    this.n += 8;
  }

  text(s: string): void {
    this.raw(this.enc.encode(s));
  }

  /** Bytes, after their length. */
  raw(b: Uint8Array): void {
    this.uint(b.length);
    this.room(b.length);
    this.buf.set(b, this.n);
    this.n += b.length;
  }

  bytes(): Uint8Array {
    return this.buf.slice(0, this.n);
  }
}

const plain = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && typeof (v as { toJSON?: unknown }).toJSON !== 'function';

/** The keys JSON would write. */
const keysOf = (o: Record<string, unknown>): string[] => Object.keys(o).filter((k) => o[k] !== undefined && typeof o[k] !== 'function');

/** The keys every element of `a` has (the same, in the same order), if all are plain objects; else null. */
function tableKeys(a: readonly unknown[]): string[] | null {
  if (!plain(a[0])) return null;
  const keys = keysOf(a[0]);
  for (let i = 1; i < a.length; i++) {
    const o = a[i];
    if (!plain(o)) return null;
    let n = 0;
    for (const k in o) {
      const x = o[k];
      if (x === undefined || typeof x === 'function') continue;
      if (keys[n++] !== k) return null;
    }
    if (n !== keys.length) return null;
  }
  return keys;
}

/** `value` as bytes (`unpack` gives it back). */
export function pack(value: unknown): Uint8Array {
  const w = new Writer();
  const strings = new Map<string, number>();
  const shapes = new Map<string, number>();
  /** Writes `name` by number if met before (`ref`), else as new (`tag`, then `first`) and numbers it. */
  const named = (table: Map<string, number>, name: string, ref: Tag, tag: Tag, first: () => void) => {
    const i = table.get(name);
    w.byte(i === undefined ? tag : ref);
    if (i !== undefined) return w.uint(i);
    table.set(name, table.size);
    first();
  };
  const str = (s: string) => named(strings, s, Tag.StrRef, Tag.Str, () => w.text(s));
  const shape = (keys: readonly string[]) => named(shapes, keys.join('\u0000'), Tag.ShapeRef, Tag.Shape, () => {
    w.uint(keys.length);
    for (const k of keys) str(k);
  });
  const write = (v: unknown): void => {
    if (v === null || v === undefined) return w.byte(Tag.Null);
    switch (typeof v) {
      case 'boolean':
        return w.byte(v ? Tag.True : Tag.False);
      case 'number':
        if (!Number.isFinite(v)) return w.byte(Tag.Null);
        if (Number.isInteger(v) && Math.abs(v) <= INT_MAX && !Object.is(v, -0)) {
          w.byte(Tag.Int);
          return w.uint(v < 0 ? -2 * v - 1 : 2 * v);
        }
        w.byte(Tag.Float);
        return w.float(v);
      case 'string':
        return str(v);
      case 'object': {
        if (v instanceof Uint8Array) {
          w.byte(Tag.Bytes);
          return w.raw(v);
        }
        if (Array.isArray(v)) {
          const keys = v.length > 1 ? tableKeys(v) : null;
          if (keys) {
            w.byte(Tag.Table);
            shape(keys);
            w.uint(v.length);
            for (const k of keys) write(v.map((o: Record<string, unknown>) => o[k]));
            return;
          }
          w.byte(Tag.Arr);
          w.uint(v.length);
          for (const x of v) write(x);
          return;
        }
        const o = v as Record<string, unknown>;
        if (typeof (o as { toJSON?: unknown }).toJSON === 'function') return write((o as { toJSON(): unknown }).toJSON());
        const keys = keysOf(o);
        shape(keys);
        for (const k of keys) write(o[k]);
        return;
      }
      default:
        return w.byte(Tag.Null);
    }
  };
  write(value);
  return w.bytes();
}

/** The value `pack` made these bytes of. */
export function unpack(bytes: Uint8Array): unknown {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  const strings: string[] = [];
  const shapes: string[][] = [];
  let n = 0;
  const uint = (): number => {
    let v = 0, scale = 1, b: number;
    do {
      if (n >= bytes.length) throw new Error('unpack: the bytes end too soon');
      b = bytes[n++];
      v += (b & 0x7f) * scale;
      scale *= 0x80;
    } while (b & 0x80);
    return v;
  };
  const str = (): string => {
    const tag = bytes[n++];
    if (tag === Tag.StrRef) return strings[uint()];
    if (tag !== Tag.Str) throw new Error(`unpack: a key is not a string (tag ${tag})`);
    const len = uint();
    const s = dec.decode(bytes.subarray(n, n + len));
    n += len;
    strings.push(s);
    return s;
  };
  const shape = (): string[] => {
    const tag = bytes[n++];
    if (tag === Tag.ShapeRef) {
      const keys = shapes[uint()];
      if (!keys) throw new Error('unpack: a shape not met before');
      return keys;
    }
    if (tag !== Tag.Shape) throw new Error(`unpack: not a shape (tag ${tag})`);
    const count = uint();
    const keys: string[] = [];
    for (let i = 0; i < count; i++) keys.push(str());
    shapes.push(keys);
    return keys;
  };
  const object = (keys: string[]): Record<string, unknown> => {
    const o: Record<string, unknown> = {};
    for (const k of keys) o[k] = get();
    return o;
  };
  const get = (): unknown => {
    if (n >= bytes.length) throw new Error('unpack: the bytes end too soon');
    const tag = bytes[n];
    switch (tag) {
      case Tag.Null: n++; return null;
      case Tag.False: n++; return false;
      case Tag.True: n++; return true;
      case Tag.Int: {
        n++;
        const z = uint();
        return z % 2 ? -(z + 1) / 2 : z / 2;
      }
      case Tag.Float: {
        n++;
        const v = view.getFloat64(n, true);
        n += 8;
        return v;
      }
      case Tag.Str:
      case Tag.StrRef:
        return str();
      case Tag.Arr: {
        n++;
        const len = uint();
        const a = new Array<unknown>(len);
        for (let i = 0; i < len; i++) a[i] = get();
        return a;
      }
      case Tag.Shape:
      case Tag.ShapeRef:
        return object(shape());
      case Tag.Bytes: {
        n++;
        const len = uint();
        if (n + len > bytes.length) throw new Error('unpack: the bytes end too soon');
        return bytes.slice(n, (n += len));
      }
      case Tag.Table: {
        n++;
        const keys = shape(), len = uint();
        const rows: Record<string, unknown>[] = [];
        for (let i = 0; i < len; i++) rows.push({});
        for (const k of keys) {
          const col = get();
          if (!Array.isArray(col) || col.length !== len) throw new Error('unpack: a table column of the wrong length');
          for (let i = 0; i < len; i++) rows[i][k] = col[i];
        }
        return rows;
      }
      default:
        throw new Error(`unpack: unknown tag ${tag} at ${n}`);
    }
  };
  const v = get();
  if (n !== bytes.length) throw new Error(`unpack: ${bytes.length - n} bytes left over`);
  return v;
}
