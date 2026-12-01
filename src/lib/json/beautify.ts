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
 * Formatting works on the source tokens instead of JSON.parse + JSON.stringify, so number
 * text (9223372036854775807, 1e400, 1.0, -0, ...) and string escapes (\u00e9) are copied
 * through exactly as written rather than round-tripped through JS Numbers.
 * Duplicate object keys are kept as written (JSON.parse would keep only the last one).
 */

const NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/**
 * Splits JSON text into tokens (punctuation, string, number or literal, exactly as written).
 * The caller has already validated the input with JSON.parse, so this only throws on input
 * the scanner itself does not understand.
 */
function tokenize(input: string): string[] {
  const tokens: string[] = [];
  const length = input.length;
  let pos = 0;
  while (pos < length) {
    const ch = input[pos];
    if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t') {
      pos++;
    } else if ('{}[]:,'.includes(ch)) {
      tokens.push(ch);
      pos++;
    } else if (ch === '"') {
      let end = pos + 1;
      while (input[end] !== '"') {
        if (end >= length) throw new SyntaxError('Unterminated string in JSON');
        end += input[end] === '\\' ? 2 : 1;
      }
      tokens.push(input.slice(pos, end + 1));
      pos = end + 1;
    } else if (input.startsWith('true', pos) || input.startsWith('null', pos)) {
      tokens.push(input.slice(pos, pos + 4));
      pos += 4;
    } else if (input.startsWith('false', pos)) {
      tokens.push('false');
      pos += 5;
    } else {
      NUMBER_RE.lastIndex = pos;
      const match = NUMBER_RE.exec(input);
      if (!match) throw new SyntaxError(`Unexpected token in JSON at position ${pos}`);
      tokens.push(match[0]);
      pos = NUMBER_RE.lastIndex;
    }
  }
  return tokens;
}

type Node = string | { entries: [string, Node][] } | { items: Node[] };

/** Builds a tree from tokens[start]; returns the node and the index after it. */
function readNode(tokens: string[], start: number): [Node, number] {
  const token = tokens[start];
  if (token === '{') {
    const entries: [string, Node][] = [];
    let i = start + 1;
    if (tokens[i] === '}') return [{ entries }, i + 1];
    for (;;) {
      const key = tokens[i];
      const [value, next] = readNode(tokens, i + 2); // skip key and ':'
      entries.push([key, value]);
      if (tokens[next] === '}') return [{ entries }, next + 1];
      i = next + 1; // skip ','
    }
  }
  if (token === '[') {
    const items: Node[] = [];
    let i = start + 1;
    if (tokens[i] === ']') return [{ items }, i + 1];
    for (;;) {
      const [value, next] = readNode(tokens, i);
      items.push(value);
      if (tokens[next] === ']') return [{ items }, next + 1];
      i = next + 1;
    }
  }
  return [token, start + 1];
}

/** Sorts object keys at every depth (by decoded key, like the old sort); arrays keep order. */
function sortNode(node: Node): Node {
  if (typeof node === 'string') return node;
  if ('items' in node) return { items: node.items.map(sortNode) };
  const decoded = node.entries.map(([key, value], index) => ({
    key: JSON.parse(key) as string,
    index,
    entry: [key, sortNode(value)] as [string, Node],
  }));
  decoded.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.index - b.index));
  return { entries: decoded.map((d) => d.entry) };
}

function flatten(node: Node, out: string[]): string[] {
  if (typeof node === 'string') {
    out.push(node);
  } else if ('items' in node) {
    out.push('[');
    node.items.forEach((item, i) => {
      if (i) out.push(',');
      flatten(item, out);
    });
    out.push(']');
  } else {
    out.push('{');
    node.entries.forEach(([key, value], i) => {
      if (i) out.push(',');
      out.push(key, ':');
      flatten(value, out);
    });
    out.push('}');
  }
  return out;
}

/** JSON.stringify's `space` handling: up to 10 spaces, or a tab. Empty means compact. */
function toGap(indent: IndentOption | number): string {
  if (indent === 'tab') return '\t';
  return ' '.repeat(Math.min(10, Math.max(0, Math.floor(Number(indent) || 0))));
}

/** Re-emits tokens in JSON.stringify's layout for the given gap ('' = minified). */
function emit(tokens: string[], gap: string): string {
  if (!gap) return tokens.join('');
  // newline + indentation per depth, built on demand
  const breaks = ['\n'];
  const lineBreak = (depth: number) => (breaks[depth] ??= breaks[depth - 1] + gap);
  let out = '';
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    switch (token) {
      case '{':
      case '[':
        if (tokens[i + 1] === (token === '{' ? '}' : ']')) {
          out += token === '{' ? '{}' : '[]';
          i++;
        } else {
          out += token + lineBreak(++depth);
        }
        break;
      case '}':
      case ']':
        out += lineBreak(--depth) + token;
        break;
      case ',':
        out += ',' + lineBreak(depth);
        break;
      case ':':
        out += ': ';
        break;
      default:
        out += token;
    }
  }
  return out;
}

/** Validates with JSON.parse (engine error messages), then reformats the source tokens. */
function reformat(input: string, gap: string, options: FormatOptions): FormatResult {
  if (!input.trim()) {
    return { success: true, result: '' };
  }
  try {
    JSON.parse(input);
    let tokens = tokenize(input);
    if (options.sortKeys) tokens = flatten(sortNode(readNode(tokens, 0)[0]), []);
    return { success: true, result: emit(tokens, gap) };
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
