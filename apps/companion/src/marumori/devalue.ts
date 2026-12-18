// SvelteKit sends a page's data packed by devalue: one flat array in which every
// object, array and value sits at an index, and a structure refers to its parts by
// index (`{"id": 6}` means the value at index 6). It keeps repeated values and
// cycles small, and lets a reader take only the parts it wants.
//
// This reads that packing, and it is built to take only a part. `children` lists the
// references of one structure without following them; `unflatten` rebuilds one
// subtree. The word page's reader (wordPage.ts) uses them to reach the entry's id and
// its spellings and never touches a definition (ADR 0002: the Companion decodes ids
// and spellings from MaruMori's data, never its content).

/** The packed array a SvelteKit data node carries in `data`. */
export type Packed = readonly unknown[];

// devalue's markers: a negative number where an index would be stands for a value
// JSON cannot carry.
const UNDEFINED = -1;
const HOLE = -2;
const NAN = -3;
const POSITIVE_INFINITY = -4;
const NEGATIVE_INFINITY = -5;
const NEGATIVE_ZERO = -6;

/** A packed structure refers to its parts by index, and past the end of the array there is nothing. */
function inRange(packed: Packed, index: unknown): index is number {
  return typeof index === "number" && Number.isInteger(index) && index >= 0 && index < packed.length;
}

/**
 * The parts of the structure at `index`, by name for an object and by position for
 * an array, as indices still to be read. `null` for anything that is not a plain
 * object or array (a string, a number, a typed value such as a Date).
 */
export function children(packed: Packed, index: number): Record<string, number> | null {
  if (!inRange(packed, index)) return null;
  const value = packed[index];
  if (Array.isArray(value)) {
    // A leading string tags a typed value ("Date", "Set", ...), which has no plain parts.
    if (typeof value[0] === "string") return null;
    const out: Record<string, number> = {};
    value.forEach((part, position) => {
      if (typeof part === "number") out[String(position)] = part;
    });
    return out;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, number> = {};
    for (const [key, part] of Object.entries(value)) {
      if (key !== "__proto__" && typeof part === "number") out[key] = part;
    }
    return out;
  }
  return null;
}

/** The indices of an array's elements in order, or `null` when `index` is not a plain array. */
export function elements(packed: Packed, index: number): number[] | null {
  if (!inRange(packed, index)) return null;
  const value = packed[index];
  if (!Array.isArray(value) || typeof value[0] === "string") return null;
  return value.filter((part): part is number => typeof part === "number");
}

/**
 * Rebuilds the value at `index`, following every reference below it. A reference to
 * something already being built (a cycle) gets the same object back. Typed values
 * (Date, Set, Map, BigInt, ...) that the Companion has no use for become
 * `undefined` rather than failing the read.
 */
export function unflatten(packed: Packed, index: number): unknown {
  const built = new Map<number, unknown>();

  const read = (at: number): unknown => {
    switch (at) {
      case UNDEFINED:
      case HOLE:
        return undefined;
      case NAN:
        return Number.NaN;
      case POSITIVE_INFINITY:
        return Number.POSITIVE_INFINITY;
      case NEGATIVE_INFINITY:
        return Number.NEGATIVE_INFINITY;
      case NEGATIVE_ZERO:
        return -0;
    }
    if (!inRange(packed, at)) return undefined;
    if (built.has(at)) return built.get(at);

    const value = packed[at];
    if (value === null || typeof value !== "object") {
      built.set(at, value);
      return value;
    }
    if (Array.isArray(value)) {
      if (typeof value[0] === "string") {
        built.set(at, undefined);
        return undefined;
      }
      const list: unknown[] = [];
      built.set(at, list);
      for (const part of value) list.push(typeof part === "number" ? read(part) : undefined);
      return list;
    }
    const record: Record<string, unknown> = {};
    built.set(at, record);
    for (const [key, part] of Object.entries(value)) {
      // Never let a packed key rewrite the prototype of what is built.
      if (key === "__proto__") continue;
      record[key] = typeof part === "number" ? read(part) : undefined;
    }
    return record;
  };

  return read(index);
}
