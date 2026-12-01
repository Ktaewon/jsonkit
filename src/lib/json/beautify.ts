export interface FormatResult {
  success: boolean;
  result: string;
  error?: string;
}

/** Indentation for formatted output: a number of spaces, or 'tab'. */
export type IndentOption = 2 | 4 | 'tab';

export const INDENT_OPTIONS: readonly IndentOption[] = [2, 4, 'tab'];

export interface FormatOptions {
  /** Sort object keys alphabetically at every depth (array order is kept). */
  sortKeys?: boolean;
}

/*
 * Formatting must not change values: number text (9223372036854775807, 1e400, 1.0, -0, ...)
 * and string escapes (\u00e9) are copied through exactly as written, and duplicate object keys
 * are kept (JSON.parse would keep only the last one).
 *
 * Two paths produce that output:
 * - Fast path: when canUseNativeRoundTrip() proves that JSON.parse + JSON.stringify would give
 *   byte-for-byte the same text as the lossless path (safe integers, canonical floats, no
 *   \u or \/ escapes, no duplicate or integer-like keys), the native round trip is used.
 * - Lossless path: otherwise the source is re-emitted straight from the input text in
 *   JSON.stringify's layout, without going through JS values.
 * Both paths validate with JSON.parse first, so error messages stay the engine's own.
 */

const QUOTE = 0x22; // "
const BACKSLASH = 0x5c; // \
const COMMA = 0x2c; // ,
const COLON = 0x3a; // :
const MINUS = 0x2d; // -
const DOT = 0x2e; // .
const ZERO = 0x30;
const NINE = 0x39;
const OPEN_BRACE = 0x7b; // {
const CLOSE_BRACE = 0x7d; // }
const OPEN_BRACKET = 0x5b; // [
const CLOSE_BRACKET = 0x5d; // ]

function isWhitespace(c: number): boolean {
  return c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
}

function isDigit(c: number): boolean {
  return c >= ZERO && c <= NINE;
}

/** Index just past the closing quote of the string literal that opens at `pos`. */
function stringEnd(input: string, pos: number): number {
  let quote = input.indexOf('"', pos + 1);
  for (;;) {
    if (quote < 0) throw new SyntaxError('Unterminated string in JSON');
    // the quote closes the string unless it is preceded by an odd number of backslashes
    let b = quote - 1;
    while (input.charCodeAt(b) === BACKSLASH) b--;
    if ((quote - 1 - b) % 2 === 0) return quote + 1;
    quote = input.indexOf('"', quote + 1);
  }
}

/** Index just past the number or literal (true/false/null) that starts at `pos`. */
function scalarEnd(input: string, pos: number): number {
  const length = input.length;
  let end = pos + 1;
  for (; end < length; end++) {
    const c = input.charCodeAt(end);
    if (c === COMMA || c === CLOSE_BRACE || c === CLOSE_BRACKET || isWhitespace(c)) break;
  }
  return end;
}

/** No lone surrogates (JSON.stringify would escape them as \udXXX). */
function isWellFormedText(input: string): boolean {
  const native = (input as { isWellFormed?: () => boolean }).isWellFormed;
  if (typeof native === 'function') return native.call(input);
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(input);
}

/** Escapes that JSON.stringify writes back unchanged: \" \\ \b \f \n \r \t. */
function isCanonicalEscape(c: number): boolean {
  return (
    c === QUOTE ||
    c === BACKSLASH ||
    c === 0x62 || // b
    c === 0x66 || // f
    c === 0x6e || // n
    c === 0x72 || // r
    c === 0x74 // t
  );
}

/**
 * Whether String(Number(text)) === text for a decimal with a fraction and no exponent and no
 * trailing zero, `text` = input[start, end), digits from intStart, fraction from fracStart.
 * A decimal with at most 15 significant digits survives the trip through a double (DBL_DIG),
 * and no shorter decimal maps to the same double, so the shortest form JS prints is the same
 * digits. JS switches to exponent form below 1e-6, so small values need at most 5 leading
 * fraction zeros. Anything else is checked by actually converting.
 */
function isShortestDecimal(
  input: string,
  start: number,
  intStart: number,
  fracStart: number,
  end: number
): boolean {
  const intDigits = fracStart - 1 - intStart;
  let significant: number;
  if (intDigits === 1 && input.charCodeAt(intStart) === ZERO) {
    let firstNonZero = fracStart;
    while (input.charCodeAt(firstNonZero) === ZERO) firstNonZero++;
    if (firstNonZero - fracStart > 5) return false; // 0.0000001 prints as 1e-7
    significant = end - firstNonZero;
  } else {
    significant = intDigits + (end - fracStart);
  }
  if (significant <= 15) return true;
  const text = input.slice(start, end);
  return String(Number(text)) === text;
}

const MAX_SAFE_DIGITS = String(Number.MAX_SAFE_INTEGER); // '9007199254740991'

function grow<T extends Uint8Array | Uint32Array>(array: T): T {
  const bigger = new (array.constructor as new (length: number) => T)(array.length * 2);
  bigger.set(array);
  return bigger;
}

/** Objects with more keys than this switch from pairwise comparison to a Set. */
const LINEAR_KEY_LIMIT = 16;

/**
 * True when `JSON.stringify(JSON.parse(input))` (with any indent, and with sorted keys) is
 * byte-identical to the lossless output, so formatJson/minifyJson can take the native path.
 * Expects valid JSON (call JSON.parse first); it answers false for anything that might differ:
 * - numbers: -0, exponents, trailing fraction zeros, integers beyond MAX_SAFE_INTEGER, or any
 *   decimal whose text is not what String(Number(text)) gives (0.1000000000000000055)
 * - strings: \uXXXX or \/ escapes (only \" \\ \b \f \n \r \t survive a round trip unchanged)
 *   and lone surrogates
 * - objects: duplicate keys, and integer-like keys ("1"), which JS objects move to the front
 */
export function canUseNativeRoundTrip(input: string): boolean {
  if (!isWellFormedText(input)) return false;
  const length = input.length;
  let nextBackslash = input.indexOf('\\');
  if (nextBackslash < 0) nextBackslash = length;

  // per open container: is it an object, where its keys start in keyStarts/keyEnds, and a
  // Set of its keys once it has too many for pairwise comparison
  let isObject = new Uint8Array(64);
  let keyBase = new Uint32Array(64);
  const keySets: (Set<string> | null)[] = [];
  let keyStarts = new Uint32Array(256);
  let keyEnds = new Uint32Array(256);
  let keyCount = 0;
  let depth = 0;
  let expectKey = false;

  let pos = 0;
  while (pos < length) {
    const c = input.charCodeAt(pos);
    if (isWhitespace(c) || c === COLON) {
      pos++;
    } else if (c === OPEN_BRACE || c === OPEN_BRACKET) {
      const object = c === OPEN_BRACE;
      if (depth === isObject.length) {
        isObject = grow(isObject);
        keyBase = grow(keyBase);
      }
      isObject[depth] = object ? 1 : 0;
      keyBase[depth] = keyCount;
      keySets[depth] = null;
      depth++;
      expectKey = object;
      pos++;
    } else if (c === CLOSE_BRACE || c === CLOSE_BRACKET) {
      depth--;
      keyCount = keyBase[depth];
      expectKey = false;
      pos++;
    } else if (c === COMMA) {
      expectKey = isObject[depth - 1] === 1;
      pos++;
    } else if (c === QUOTE) {
      const end = stringEnd(input, pos);
      while (nextBackslash < end) {
        if (!isCanonicalEscape(input.charCodeAt(nextBackslash + 1))) return false;
        nextBackslash = input.indexOf('\\', nextBackslash + 2);
        if (nextBackslash < 0) nextBackslash = length;
      }
      if (expectKey) {
        expectKey = false;
        // integer-like key: JS objects list it before the other keys, so order would change
        let d = pos + 1;
        while (d < end - 1 && isDigit(input.charCodeAt(d))) d++;
        if (d === end - 1 && d > pos + 1) return false;
        // duplicate key: keys only use canonical escapes here, so equal text = equal key
        const base = keyBase[depth - 1];
        const set = keySets[depth - 1];
        if (set) {
          const key = input.slice(pos, end);
          if (set.has(key)) return false;
          set.add(key);
        } else if (keyCount - base >= LINEAR_KEY_LIMIT) {
          const keys = new Set<string>();
          for (let j = base; j < keyCount; j++) keys.add(input.slice(keyStarts[j], keyEnds[j]));
          const key = input.slice(pos, end);
          if (keys.has(key)) return false;
          keys.add(key);
          keySets[depth - 1] = keys;
        } else {
          const keyLength = end - pos;
          for (let j = base; j < keyCount; j++) {
            if (keyEnds[j] - keyStarts[j] !== keyLength) continue;
            let k = 1; // both start with a quote
            const other = keyStarts[j];
            while (k < keyLength && input.charCodeAt(other + k) === input.charCodeAt(pos + k)) k++;
            if (k === keyLength) return false;
          }
        }
        if (keyCount === keyStarts.length) {
          keyStarts = grow(keyStarts);
          keyEnds = grow(keyEnds);
        }
        keyStarts[keyCount] = pos;
        keyEnds[keyCount] = end;
        keyCount++;
      }
      pos = end;
    } else if (c === 0x74 || c === 0x6e) {
      pos += 4; // true, null
    } else if (c === 0x66) {
      pos += 5; // false
    } else {
      // number: -?int(.frac)?(e exp)?
      let p = c === MINUS ? pos + 1 : pos;
      const intStart = p;
      while (p < length && isDigit(input.charCodeAt(p))) p++;
      const intDigits = p - intStart;
      let next = input.charCodeAt(p);
      if (next === DOT) {
        const fracStart = ++p;
        while (p < length && isDigit(input.charCodeAt(p))) p++;
        if (input.charCodeAt(p - 1) === ZERO) return false; // 1.0, 1.2300
        next = input.charCodeAt(p);
        if (next === 0x65 || next === 0x45) return false; // e, E
        if (!isShortestDecimal(input, pos, intStart, fracStart, p)) return false;
      } else if (next === 0x65 || next === 0x45) {
        return false;
      } else {
        if (intDigits > MAX_SAFE_DIGITS.length - 1) {
          if (intDigits > MAX_SAFE_DIGITS.length) return false;
          if (input.slice(intStart, p) > MAX_SAFE_DIGITS) return false;
        }
        if (c === MINUS && intDigits === 1 && input.charCodeAt(intStart) === ZERO) return false; // -0
      }
      pos = p;
    }
  }
  return true;
}

/** Copy of a parsed value with object keys sorted at every depth (fast path for sortKeys). */
function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value === null || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  // null prototype: a "__proto__" key stays an ordinary property
  const sorted = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(source).sort()) sorted[key] = sortValue(source[key]);
  return sorted;
}

/** Output size (UTF-16 code units) collected before it is turned into a string. */
const CHUNK_SIZE = 16384;

let utf16Decoder: TextDecoder | null | undefined;

/** A little-endian UTF-16 decoder that keeps U+FEFF, or null where that isn't available. */
function getUtf16Decoder(): TextDecoder | null {
  if (utf16Decoder === undefined) {
    utf16Decoder = null;
    try {
      const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
      if (littleEndian && typeof TextDecoder === 'function') {
        utf16Decoder = new TextDecoder('utf-16le', { ignoreBOM: true });
      }
    } catch {
      // keep null: String.fromCharCode is used instead
    }
  }
  return utf16Decoder;
}

/**
 * Collects output code units in a fixed buffer and turns each full chunk into a string,
 * which is much cheaper than concatenating millions of small slices.
 */
class Output {
  private readonly buffer = new Uint16Array(CHUNK_SIZE);
  private used = 0;
  private readonly parts: string[] = [];
  /** TextDecoder only for well-formed input: it would replace a lone surrogate with U+FFFD. */
  private readonly decoder: TextDecoder | null;

  constructor(input: string) {
    this.decoder = isWellFormedText(input) ? getUtf16Decoder() : null;
  }

  private flush(): void {
    const { buffer, decoder } = this;
    let end = this.used;
    if (decoder) {
      // don't split a surrogate pair between two decode() calls
      const last = buffer[end - 1];
      const carry = end > 0 && last >= 0xd800 && last <= 0xdbff;
      if (carry) end--;
      this.parts.push(decoder.decode(buffer.subarray(0, end)));
      this.used = 0;
      if (carry) buffer[this.used++] = last;
    } else {
      this.parts.push(
        String.fromCharCode.apply(null, buffer.subarray(0, end) as unknown as number[])
      );
      this.used = 0;
    }
  }

  char(c: number): void {
    if (this.used === CHUNK_SIZE) this.flush();
    this.buffer[this.used++] = c;
  }

  /** Appends input[start, end). */
  copy(input: string, start: number, end: number): void {
    const { buffer } = this;
    while (start < end) {
      if (this.used === CHUNK_SIZE) this.flush();
      const stop = Math.min(end, start + CHUNK_SIZE - this.used);
      let used = this.used;
      while (start < stop) buffer[used++] = input.charCodeAt(start++);
      this.used = used;
    }
  }

  text(value: string): void {
    this.copy(value, 0, value.length);
  }

  toString(): string {
    if (this.used) this.flush();
    if (this.used) this.flush(); // a carried high surrogate with nothing after it
    return this.parts.join('');
  }
}

/** Removes whitespace outside string literals, copying everything else verbatim. */
function minifySource(input: string): string {
  const length = input.length;
  let out: Output | null = null;
  let runStart = 0;
  let pos = 0;
  while (pos < length) {
    const c = input.charCodeAt(pos);
    if (c === QUOTE) {
      pos = stringEnd(input, pos);
    } else if (isWhitespace(c)) {
      out ??= new Output(input);
      out.copy(input, runStart, pos);
      pos++;
      while (pos < length && isWhitespace(input.charCodeAt(pos))) pos++;
      runStart = pos;
    } else {
      pos++;
    }
  }
  if (!out) return input; // nothing to remove
  out.copy(input, runStart, length);
  return out.toString();
}

/** newline + indentation per depth, built on demand */
function lineBreaks(gap: string): (depth: number) => string {
  const breaks = ['\n'];
  return (depth) => (breaks[depth] ??= '\n' + gap.repeat(depth));
}

/** Re-emits the source in JSON.stringify's pretty layout, copying tokens verbatim. */
function prettySource(input: string, gap: string): string {
  const lineBreak = lineBreaks(gap);
  const length = input.length;
  const out = new Output(input);
  let depth = 0;
  let pos = 0;
  while (pos < length) {
    const c = input.charCodeAt(pos);
    if (isWhitespace(c)) {
      pos++;
    } else if (c === QUOTE) {
      const end = stringEnd(input, pos);
      out.copy(input, pos, end);
      pos = end;
    } else if (c === COMMA) {
      out.char(COMMA);
      out.text(lineBreak(depth));
      pos++;
    } else if (c === COLON) {
      out.char(COLON);
      out.char(0x20);
      pos++;
    } else if (c === OPEN_BRACE || c === OPEN_BRACKET) {
      let next = pos + 1;
      while (next < length && isWhitespace(input.charCodeAt(next))) next++;
      out.char(c);
      if (input.charCodeAt(next) === c + 2) {
        // empty: '}' and ']' are two code points after '{' and '['
        out.char(c + 2);
        pos = next + 1;
      } else {
        out.text(lineBreak(++depth));
        pos++;
      }
    } else if (c === CLOSE_BRACE || c === CLOSE_BRACKET) {
      out.text(lineBreak(--depth));
      out.char(c);
      pos++;
    } else {
      const end = scalarEnd(input, pos);
      out.copy(input, pos, end);
      pos = end;
    }
  }
  return out.toString();
}

/** Source-text tree for sortKeys: scalars and keys are their literal text. */
type SourceNode = string | { entries: [string, SourceNode][] } | { items: SourceNode[] };

function parseSource(input: string): SourceNode {
  const length = input.length;
  let pos = 0;
  const skipWhitespace = () => {
    while (pos < length && isWhitespace(input.charCodeAt(pos))) pos++;
  };
  const readNode = (): SourceNode => {
    skipWhitespace();
    const c = input.charCodeAt(pos);
    if (c === OPEN_BRACE) {
      pos++;
      const entries: [string, SourceNode][] = [];
      skipWhitespace();
      if (input.charCodeAt(pos) === CLOSE_BRACE) {
        pos++;
        return { entries };
      }
      for (;;) {
        skipWhitespace();
        const keyEnd = stringEnd(input, pos);
        const key = input.slice(pos, keyEnd);
        pos = keyEnd;
        skipWhitespace();
        pos++; // ':'
        entries.push([key, readNode()]);
        skipWhitespace();
        if (input.charCodeAt(pos++) === CLOSE_BRACE) return { entries };
      }
    }
    if (c === OPEN_BRACKET) {
      pos++;
      const items: SourceNode[] = [];
      skipWhitespace();
      if (input.charCodeAt(pos) === CLOSE_BRACKET) {
        pos++;
        return { items };
      }
      for (;;) {
        items.push(readNode());
        skipWhitespace();
        if (input.charCodeAt(pos++) === CLOSE_BRACKET) return { items };
      }
    }
    const end = c === QUOTE ? stringEnd(input, pos) : scalarEnd(input, pos);
    const text = input.slice(pos, end);
    pos = end;
    return text;
  };
  return readNode();
}

/** Sorts object keys at every depth (by decoded key, stable); arrays keep order. */
function sortNode(node: SourceNode): SourceNode {
  if (typeof node === 'string') return node;
  if ('items' in node) return { items: node.items.map(sortNode) };
  const decoded = node.entries.map(([key, value], index) => ({
    key: key.includes('\\') ? (JSON.parse(key) as string) : key.slice(1, -1),
    index,
    entry: [key, sortNode(value)] as [string, SourceNode],
  }));
  decoded.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.index - b.index));
  return { entries: decoded.map((d) => d.entry) };
}

/** Writes a source tree in JSON.stringify's layout for the given gap ('' = minified). */
function emitNode(input: string, node: SourceNode, gap: string): string {
  const lineBreak = gap ? lineBreaks(gap) : () => '';
  const colon = gap ? ': ' : ':';
  const out = new Output(input);
  const write = (n: SourceNode, depth: number) => {
    if (typeof n === 'string') {
      out.text(n);
      return;
    }
    const isArray = 'items' in n;
    const size = isArray ? n.items.length : n.entries.length;
    out.char(isArray ? OPEN_BRACKET : OPEN_BRACE);
    if (size) {
      const inner = lineBreak(depth + 1);
      for (let i = 0; i < size; i++) {
        if (i) out.char(COMMA);
        out.text(inner);
        if (isArray) {
          write(n.items[i], depth + 1);
        } else {
          const [key, value] = n.entries[i];
          out.text(key);
          out.text(colon);
          write(value, depth + 1);
        }
      }
      out.text(lineBreak(depth));
    }
    out.char(isArray ? CLOSE_BRACKET : CLOSE_BRACE);
  };
  write(node, 0);
  return out.toString();
}

/** JSON.stringify's `space` handling: up to 10 spaces, or a tab. Empty means compact. */
function toGap(indent: IndentOption | number): string {
  if (indent === 'tab') return '\t';
  return ' '.repeat(Math.min(10, Math.max(0, Math.floor(Number(indent) || 0))));
}

/** Validates with JSON.parse (engine error messages), then formats without changing values. */
function reformat(input: string, gap: string, options: FormatOptions): FormatResult {
  if (!input.trim()) {
    return { success: true, result: '' };
  }
  try {
    const value: unknown = JSON.parse(input);
    let result: string;
    if (!gap && !options.sortKeys) {
      // removing whitespace is a single cheap pass, cheaper than proving the native path safe
      result = minifySource(input);
    } else if (canUseNativeRoundTrip(input)) {
      result = JSON.stringify(options.sortKeys ? sortValue(value) : value, null, gap);
    } else if (options.sortKeys) {
      result = emitNode(input, sortNode(parseSource(input)), gap);
    } else {
      result = prettySource(input, gap);
    }
    return { success: true, result };
  } catch (e) {
    return {
      success: false,
      result: input,
      error: (e as Error).message,
    };
  }
}

export function formatJson(
  input: string,
  indent: IndentOption | number = 2,
  options: FormatOptions = {}
): FormatResult {
  return reformat(input, toGap(indent), options);
}

export function minifyJson(input: string, options: FormatOptions = {}): FormatResult {
  return reformat(input, '', options);
}

/**
 * Minifies JSON and wraps it as an escaped string literal ("压缩转义"), e.g. for pasting
 * into code, a config value or a request body field.
 */
export function minifyAndEscapeJson(input: string, options: FormatOptions = {}): FormatResult {
  const minified = minifyJson(input, options);
  if (!minified.success) return minified;
  return { success: true, result: minified.result ? JSON.stringify(minified.result) : '' };
}

export interface ErrorLocation {
  line: number;
  column: number;
}

/**
 * Finds where a JSON.parse error happened, from the engine's message: Chrome/Node
 * ("... in JSON at position 25 (line 3 column 5)"), older V8 ("... in JSON at position 25")
 * and Firefox ("... at line 3 column 5 of the JSON data"). Returns null when there's no
 * position, which current V8 omits for "Unexpected token" errors and Safari always omits.
 * The patterns are anchored to the engines' wording because V8 quotes the input in some
 * messages, and the input itself may contain "line 2 column 3".
 */
export function getJsonErrorLocation(input: string, message: string): ErrorLocation | null {
  const lineColumn =
    message.match(/in JSON at position \d+ \(line (\d+) column (\d+)\)$/) ??
    message.match(/at line (\d+) column (\d+) of the JSON data$/);
  if (lineColumn) {
    return { line: Number(lineColumn[1]), column: Number(lineColumn[2]) };
  }
  const position = message.match(/in JSON at position (\d+)$/);
  if (!position) return null;
  const offset = Math.min(Number(position[1]), input.length);
  const before = input.slice(0, offset);
  const line = before.split('\n').length;
  const column = offset - before.lastIndexOf('\n');
  return { line, column };
}
