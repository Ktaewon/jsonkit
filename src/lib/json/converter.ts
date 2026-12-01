import yaml from 'js-yaml';
import { js2xml, xml2js } from 'xml-js';
import { Parser } from 'json2csv';
import Papa from 'papaparse';
import {
  LosslessNumber,
  isLosslessNumber,
  parseLossless,
  stringifyLossless,
} from './lossless-json';

export type ConversionFormat = 'yaml' | 'xml' | 'csv';
export type ConversionDirection = 'json-to-format' | 'format-to-json';

export interface ConversionResult {
  success: boolean;
  result: string;
  error?: string;
}

/*
 * Numbers keep their source text in both directions (see lossless-json.ts):
 * - JSON -> YAML/XML/CSV: the JSON is parsed with parseLossless and each number is written as
 *   it was spelled (YAML plain scalar, XML text/attribute, CSV cell), never through a double.
 *   1e400 stays `1e400` in YAML, but a YAML reader will still load it as .inf.
 * - YAML -> JSON: js-yaml's int/float types are replaced so plain numeric scalars keep their
 *   text when it is already valid JSON (9223372036854775807, 1.0, 1E2, -0). YAML-only
 *   spellings are rewritten to JSON without going through a double: `0x1F`/`0o17`/`0b11` ->
 *   exact decimal, `1_000` -> 1000, `+5` -> 5, `007` -> 7, `.5` -> 0.5, `1.` -> 1.0.
 *   `.inf`/`.nan` have no JSON form and become null, as before.
 * - XML -> JSON and CSV -> JSON never produced numbers: xml-js (no nativeType) and Papa (no
 *   dynamicTyping) give every value as a string, so digits are already kept as written.
 */

/** Writes LosslessNumbers as plain YAML scalars with their source text (dump only). */
const losslessNumberYamlType = new yaml.Type('tag:jsonkit.local,2026:lossless-number', {
  kind: 'scalar',
  instanceOf: LosslessNumber,
  resolve: () => false, // never matches while loading
  represent: (value: object) => (value as LosslessNumber).raw,
});

const YAML_DUMP_SCHEMA = yaml.DEFAULT_SCHEMA.extend({ implicit: [losslessNumberYamlType] });

const JSON_NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?$/;

/** A js-yaml int scalar (0x.., 0o.., 0b.., 1_000, +5) as JSON integer text, exactly. */
export function yamlIntToJson(data: string): string {
  if (JSON_NUMBER_RE.test(data)) return data;
  let text = data.replace(/_/g, '');
  let sign = '';
  if (text[0] === '-' || text[0] === '+') {
    if (text[0] === '-') sign = '-';
    text = text.slice(1);
  }
  const value = /^0[box]/i.test(text) ? BigInt(text) : BigInt(text.replace(/^0+(?=\d)/, ''));
  return value === BigInt(0) ? sign + '0' : sign + value.toString();
}

/** A js-yaml float scalar as JSON number text, or null for .inf/.nan. */
export function yamlFloatToJson(data: string): string | null {
  if (JSON_NUMBER_RE.test(data)) return data;
  const m = /^([-+]?)([0-9_]*)(?:\.([0-9_]*))?(?:([eE])([-+]?[0-9]+))?$/.exec(data);
  if (!m) return null; // .inf, -.inf, .nan
  const sign = m[1] === '-' ? '-' : '';
  const int = m[2].replace(/_/g, '').replace(/^0+(?=\d)/, '') || '0';
  const frac = m[3] === undefined ? '' : '.' + (m[3].replace(/_/g, '') || '0');
  const exp = m[4] ? m[4] + m[5] : '';
  return sign + int + frac + exp;
}

// js-yaml 4 exports its built-in types as `types`; @types/js-yaml doesn't declare it
const { int: intType, float: floatType } = (
  yaml as unknown as { types: { int: yaml.Type; float: yaml.Type } }
).types;

const YAML_LOAD_SCHEMA = yaml.DEFAULT_SCHEMA.extend({
  // same tags/kinds as the built-in types, so they replace them in place
  implicit: [
    new yaml.Type('tag:yaml.org,2002:int', {
      kind: 'scalar',
      resolve: (data: string) => intType.resolve(data),
      construct: (data: string) => new LosslessNumber(yamlIntToJson(data)),
    }),
    new yaml.Type('tag:yaml.org,2002:float', {
      kind: 'scalar',
      resolve: (data: string) => floatType.resolve(data),
      construct: (data: string) => {
        const text = yamlFloatToJson(data);
        return text === null ? null : new LosslessNumber(text);
      },
    }),
  ],
});

/** Numbers as strings with their source text (xml-js writes both the same way). */
function numbersToText(value: unknown): unknown {
  if (isLosslessNumber(value)) return value.raw;
  if (Array.isArray(value)) return value.map(numbersToText);
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    Object.defineProperty(out, key, {
      value: numbersToText(item),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

/** json2csv's default string formatter: always quoted, `"` doubled. */
function csvString(value: string): string {
  return '"' + value.replace(/"/g, '""') + '"';
}

/** json2csv's default object formatter, with numbers (and nested numbers) as source text. */
function csvObject(value: unknown): string {
  if (value === null) return '';
  if (isLosslessNumber(value)) return value.raw;
  let text = stringifyLossless(value);
  if (text === undefined) return '';
  if (text[0] === '"') text = text.replace(/^"(.+)"$/, '$1');
  return csvString(text);
}

// JSON -> Format
export function jsonToYaml(jsonStr: string): ConversionResult {
  try {
    const obj = parseLossless(jsonStr);
    const result = yaml.dump(obj, { schema: YAML_DUMP_SCHEMA });
    return { success: true, result };
  } catch (e) {
    return { success: false, result: '', error: (e as Error).message };
  }
}

export function jsonToXml(jsonStr: string): ConversionResult {
  try {
    const obj = numbersToText(parseLossless(jsonStr)) as Parameters<typeof js2xml>[0];
    const result = js2xml(obj, { compact: true, spaces: 2 });
    return { success: true, result };
  } catch (e) {
    return { success: false, result: '', error: (e as Error).message };
  }
}

export function jsonToCsv(jsonStr: string): ConversionResult {
  try {
    const obj = parseLossless(jsonStr);
    // a bare number row stays a number, so it gets no columns, as before
    const data = (Array.isArray(obj) ? obj : [obj]).map((row) =>
      isLosslessNumber(row) ? row.valueOf() : row
    );

    // `formatters` is a json2csv 6 option that @types/json2csv (v5) doesn't know about
    const options = { formatters: { object: csvObject } };
    const parser = new Parser(options as ConstructorParameters<typeof Parser>[0]);
    const result = parser.parse(data);
    return { success: true, result };
  } catch (e) {
    return { success: false, result: '', error: (e as Error).message };
  }
}

// Format -> JSON
export function yamlToJson(yamlStr: string): ConversionResult {
  try {
    const obj = yaml.load(yamlStr, { schema: YAML_LOAD_SCHEMA });
    return { success: true, result: stringifyLossless(obj, 2) ?? '' };
  } catch (e) {
    return { success: false, result: '', error: (e as Error).message };
  }
}

export function xmlToJson(xmlStr: string): ConversionResult {
  try {
    const obj = xml2js(xmlStr, { compact: true });
    return { success: true, result: JSON.stringify(obj, null, 2) };
  } catch (e) {
    return { success: false, result: '', error: (e as Error).message };
  }
}

export function csvToJson(csvStr: string): ConversionResult {
  try {
    const result = Papa.parse(csvStr, { header: true, skipEmptyLines: true });
    if (result.errors && result.errors.length > 0) {
      return { success: false, result: '', error: result.errors[0].message };
    }
    return { success: true, result: JSON.stringify(result.data, null, 2) };
  } catch (e) {
    return { success: false, result: '', error: (e as Error).message };
  }
}

export function convert(
  content: string,
  format: ConversionFormat,
  direction: ConversionDirection
): ConversionResult {
  if (!content.trim()) return { success: true, result: '' };

  if (direction === 'json-to-format') {
    switch (format) {
      case 'yaml':
        return jsonToYaml(content);
      case 'xml':
        return jsonToXml(content);
      case 'csv':
        return jsonToCsv(content);
    }
  } else {
    switch (format) {
      case 'yaml':
        return yamlToJson(content);
      case 'xml':
        return xmlToJson(content);
      case 'csv':
        return csvToJson(content);
    }
  }
  return { success: false, result: '', error: 'Unsupported format or direction' };
}

export type ConversionPair =
  | 'json-to-yaml'
  | 'yaml-to-json'
  | 'json-to-xml'
  | 'xml-to-json'
  | 'json-to-csv'
  | 'csv-to-json';

export const CONVERSION_PAIRS: {
  value: ConversionPair;
  format: ConversionFormat;
  direction: ConversionDirection;
}[] = [
  { value: 'json-to-yaml', format: 'yaml', direction: 'json-to-format' },
  { value: 'yaml-to-json', format: 'yaml', direction: 'format-to-json' },
  { value: 'json-to-xml', format: 'xml', direction: 'json-to-format' },
  { value: 'xml-to-json', format: 'xml', direction: 'format-to-json' },
  { value: 'json-to-csv', format: 'csv', direction: 'json-to-format' },
  { value: 'csv-to-json', format: 'csv', direction: 'format-to-json' },
];

export function isConversionPair(value: string): value is ConversionPair {
  return CONVERSION_PAIRS.some((pair) => pair.value === value);
}

export function getConversionPair(format: ConversionFormat, direction: ConversionDirection) {
  return direction === 'json-to-format'
    ? (`json-to-${format}` as ConversionPair)
    : (`${format}-to-json` as ConversionPair);
}

export function parseConversionPair(pair: ConversionPair) {
  const { format, direction } = CONVERSION_PAIRS.find(({ value }) => value === pair)!;
  return { format, direction };
}

/** Display names for a pair's source and target, e.g. { from: 'JSON', to: 'YAML' }. */
export function getPairLabels(pair: ConversionPair) {
  const { format, direction } = parseConversionPair(pair);
  const label = format.toUpperCase();
  return direction === 'json-to-format' ? { from: 'JSON', to: label } : { from: label, to: 'JSON' };
}

/**
 * Sample input shown on each /convert/<pair> landing page. The output is produced
 * from it at build time, so the snippet always matches what the tool converts.
 */
export const CONVERSION_EXAMPLES: Record<ConversionPair, string> = {
  'json-to-yaml':
    '{\n  "service": "api",\n  "port": 8080,\n  "debug": false,\n  "allowedOrigins": ["https://example.com", "https://app.example.com"],\n  "database": { "host": "localhost", "pool": 10 }\n}',
  'yaml-to-json':
    'name: deploy\non:\n  push:\n    branches: [main]\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm test\n',
  'json-to-xml':
    '{\n  "order": {\n    "_attributes": { "id": "1042" },\n    "customer": "Ada Lovelace",\n    "item": [\n      { "sku": "BK-01", "qty": 2 },\n      { "sku": "PN-07", "qty": 1 }\n    ]\n  }\n}',
  'xml-to-json':
    '<?xml version="1.0" encoding="UTF-8"?>\n<catalog>\n  <book id="bk101">\n    <title>XML Developer\'s Guide</title>\n    <price>44.95</price>\n  </book>\n  <book id="bk102">\n    <title>Midnight Rain</title>\n    <price>5.95</price>\n  </book>\n</catalog>',
  'json-to-csv':
    '[\n  { "id": 1, "name": "Alice", "email": "alice@example.com", "active": true },\n  { "id": 2, "name": "Bob", "email": "bob@example.com", "active": false },\n  { "id": 3, "name": "Carol", "email": "carol@example.com", "active": true }\n]',
  'csv-to-json':
    'id,product,price,in_stock\n1,Keyboard,49.99,yes\n2,Mouse,19.99,no\n3,"Monitor, 27""",229.00,yes\n',
};
