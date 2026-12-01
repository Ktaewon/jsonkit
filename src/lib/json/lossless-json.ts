/*
 * Lossless JSON values for the tools that need a value tree (query, convert, schema, viewer,
 * graph). JSON.parse turns every number into a double, so 9223372036854775807 becomes
 * 9223372036854775808, 1e400 becomes Infinity, and -0 / 1.0 / 1E2 lose their spelling.
 * parseLossless() keeps each number as a LosslessNumber holding the source text; everything
 * else is the same plain JS value JSON.parse would give (duplicate keys: the last one wins).
 *
 * The tokenizing here overlaps with src/lib/json/beautify.ts, which formats from the source
 * text without building values. They are kept separate for now so the two changes can be
 * reviewed independently; dedupe the scanner helpers once both are merged.
 */

/** A JSON number kept as its exact source text. */
export class LosslessNumber {
  constructor(readonly raw: string) {}

  /** The nearest double, for arithmetic and comparisons (may round or be ±Infinity). */
  valueOf(): number {
    return Number(this.raw);
  }

  toString(): string {
    return this.raw;
  }

  /** Plain JSON.stringify falls back to the (rounded) double rather than `{"raw":...}`. */
  toJSON(): number {
    return Number(this.raw);
  }

  /** Lets libraries that check Object.prototype.toString (js-yaml keys) see it as non-plain. */
  get [Symbol.toStringTag](): string {
    return 'LosslessNumber';
  }
}

export function isLosslessNumber(value: unknown): value is LosslessNumber {
  return value instanceof LosslessNumber;
}

export type LosslessValue =
  | null
  | boolean
  | string
  | LosslessNumber
  | LosslessValue[]
  | { [key: string]: LosslessValue };

const INTEGER_RE = /^-?(?:0|[1-9]\d*)$/;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

/** Integer text (no fraction or exponent), as a BigInt; null for anything else. */
export function integerText(raw: string): bigint | null {
  return INTEGER_RE.test(raw) ? BigInt(raw) : null;
}

/** An integer literal that a double cannot hold exactly (beyond ±MAX_SAFE_INTEGER). */
export function isUnsafeInteger(raw: string): boolean {
  const value = integerText(raw);
  return value !== null && (value > MAX_SAFE || value < -MAX_SAFE);
}

function isWhitespace(c: number): boolean {
  return c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
}

/** Sets a property like JSON.parse does, so "__proto__" stays an ordinary own key. */
function setMember(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    target[key] = value;
  }
}

/**
 * Parses JSON text, keeping every number as a LosslessNumber. Throws JSON.parse's own
 * SyntaxError for invalid input, so error messages are the engine's, as before.
 */
export function parseLossless(text: string): LosslessValue {
  JSON.parse(text); // validation and engine error messages
  const length = text.length;
  let pos = 0;

  const skipWhitespace = () => {
    while (pos < length && isWhitespace(text.charCodeAt(pos))) pos++;
  };
  const readString = (): string => {
    // the closing quote is the first one not preceded by an odd number of backslashes
    let end = text.indexOf('"', pos + 1);
    for (;;) {
      let b = end - 1;
      while (text.charCodeAt(b) === 0x5c) b--;
      if ((end - 1 - b) % 2 === 0) break;
      end = text.indexOf('"', end + 1);
    }
    const literal = text.slice(pos, end + 1);
    pos = end + 1;
    return literal.includes('\\') ? (JSON.parse(literal) as string) : literal.slice(1, -1);
  };
  const readValue = (): LosslessValue => {
    skipWhitespace();
    const c = text.charCodeAt(pos);
    if (c === 0x7b) {
      // {
      pos++;
      const object: Record<string, LosslessValue> = {};
      skipWhitespace();
      if (text.charCodeAt(pos) === 0x7d) {
        pos++;
        return object;
      }
      for (;;) {
        skipWhitespace();
        const key = readString();
        skipWhitespace();
        pos++; // :
        setMember(object, key, readValue());
        skipWhitespace();
        if (text.charCodeAt(pos++) === 0x7d) return object;
      }
    }
    if (c === 0x5b) {
      // [
      pos++;
      const array: LosslessValue[] = [];
      skipWhitespace();
      if (text.charCodeAt(pos) === 0x5d) {
        pos++;
        return array;
      }
      for (;;) {
        array.push(readValue());
        skipWhitespace();
        if (text.charCodeAt(pos++) === 0x5d) return array;
      }
    }
    if (c === 0x22) return readString();
    if (c === 0x74) {
      pos += 4;
      return true;
    }
    if (c === 0x66) {
      pos += 5;
      return false;
    }
    if (c === 0x6e) {
      pos += 4;
      return null;
    }
    const start = pos;
    while (pos < length) {
      const d = text.charCodeAt(pos);
      if (d === 0x2c || d === 0x7d || d === 0x5d || isWhitespace(d)) break;
      pos++;
    }
    return new LosslessNumber(text.slice(start, pos));
  };
  return readValue();
}

/** Replaces every LosslessNumber with its (possibly rounded) double, like JSON.parse. */
export function toPlainValue(value: unknown): unknown {
  if (isLosslessNumber(value)) return value.valueOf();
  if (Array.isArray(value)) return value.map(toPlainValue);
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    setMember(out, key, toPlainValue((value as Record<string, unknown>)[key]));
  }
  return out;
}

/** JSON.stringify's `space` handling: up to 10 spaces or the first 10 chars of a string. */
function toGap(space: number | string | undefined): string {
  if (typeof space === 'number') return ' '.repeat(Math.min(10, Math.max(0, Math.floor(space))));
  return typeof space === 'string' ? space.slice(0, 10) : '';
}

/**
 * JSON.stringify for values that may contain LosslessNumbers, which are written as their
 * source text. Everything else follows JSON.stringify (toJSON, undefined/functions skipped in
 * objects and written as null in arrays, non-finite numbers as null), including the layout.
 */
export function stringifyLossless(value: unknown, space?: number | string): string | undefined {
  const gap = toGap(space);
  const colon = gap ? ': ' : ':';
  const write = (key: string, input: unknown, indent: string): string | undefined => {
    let v = input;
    if (
      v !== null &&
      typeof v === 'object' &&
      !isLosslessNumber(v) &&
      typeof (v as { toJSON?: unknown }).toJSON === 'function'
    ) {
      v = (v as { toJSON: (key: string) => unknown }).toJSON.call(v, key);
    }
    if (v === null) return 'null';
    if (isLosslessNumber(v)) return v.raw;
    switch (typeof v) {
      case 'string':
        return JSON.stringify(v);
      case 'number':
        return Number.isFinite(v) ? String(v) : 'null';
      case 'boolean':
        return v ? 'true' : 'false';
      case 'bigint':
        return v.toString();
      case 'object':
        break;
      default:
        return undefined; // undefined, function, symbol
    }
    const inner = indent + gap;
    const open = gap ? '\n' + inner : '';
    const close = gap ? '\n' + indent : '';
    const separator = ',' + open;
    if (Array.isArray(v)) {
      if (!v.length) return '[]';
      const items = v.map((item, i) => write(String(i), item, inner) ?? 'null');
      return '[' + open + items.join(separator) + close + ']';
    }
    const members: string[] = [];
    for (const k of Object.keys(v as object)) {
      const text = write(k, (v as Record<string, unknown>)[k], inner);
      if (text !== undefined) members.push(JSON.stringify(k) + colon + text);
    }
    if (!members.length) return '{}';
    return '{' + open + members.join(separator) + close + '}';
  };
  return write('', value, '');
}

/** Decodes an RFC 6901 JSON Pointer ("/a/0/b~1c") into reference tokens. */
export function parsePointer(pointer: string): string[] {
  if (!pointer) return [];
  return pointer
    .slice(1)
    .split('/')
    .map((token) => token.replace(/~1/g, '/').replace(/~0/g, '~'));
}

/** Looks a JSON Pointer up in a value tree; `found` is false when a step is missing. */
export function getAtPointer(root: unknown, pointer: string): { found: boolean; value: unknown } {
  let current = root;
  for (const token of parsePointer(pointer)) {
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9]\d*)$/.test(token) || Number(token) >= current.length) {
        return { found: false, value: undefined };
      }
      current = current[Number(token)];
    } else if (
      current !== null &&
      typeof current === 'object' &&
      !isLosslessNumber(current) &&
      Object.prototype.hasOwnProperty.call(current, token)
    ) {
      current = (current as Record<string, unknown>)[token];
    } else {
      return { found: false, value: undefined };
    }
  }
  return { found: true, value: current };
}

/**
 * Parses the Viewer input for JsonTreeView: numbers stay LosslessNumbers so the tree shows
 * their source text. Empty input is no data and no error.
 */
export function parseJsonForView(input: string): {
  data: LosslessValue | null;
  error: string | null;
} {
  if (!input.trim()) return { data: null, error: null };
  try {
    return { data: parseLossless(input), error: null };
  } catch {
    return { data: null, error: 'Invalid JSON' };
  }
}
