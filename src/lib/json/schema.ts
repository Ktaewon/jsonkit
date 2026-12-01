import Ajv, { type ErrorObject, type SchemaValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import {
  getAtPointer,
  integerText,
  isLosslessNumber,
  isUnsafeInteger,
  parseLossless,
  toPlainValue,
} from './lossless-json';
import { SCHEMA_SAMPLE_DATA, SCHEMA_SAMPLE_SCHEMA } from './samples';

export interface SchemaError {
  path: string;
  message: string;
  keyword: string;
}

export interface SchemaValidationResult {
  success: boolean;
  isValid: boolean;
  errors: SchemaError[];
  error?: string;
}

/*
 * Large integers. Ajv validates JS values, so data and schema are given to it as doubles
 * (as JSON.parse would), and integers beyond Number.MAX_SAFE_INTEGER are rounded:
 * 9223372036854775806 and 9223372036854775807 both become 9223372036854775808.
 * To keep that from deciding the result, both documents are parsed losslessly and every
 * subschema with a numeric minimum / maximum / exclusiveMinimum / exclusiveMaximum / const /
 * enum gets an extra keyword (EXACT_KEYWORD) that re-checks the instance with BigInt when the
 * instance or the limit is an integer outside the safe range. Ajv's own error for a keyword
 * that the exact check handled is dropped (it may be a false failure from rounding), and the
 * exact check reports failures Ajv missed. Error messages quote limits as written in the schema.
 *
 * Remaining limits (documented, not handled): multipleOf on unsafe integers, comparisons
 * between an unsafe integer and a non-integer limit (9.3e18), and false failures inside
 * anyOf / oneOf / not / if (dropping an error at the top cannot change a combinator's
 * verdict). Non-finite numbers (1e400) are Infinity for Ajv and fail `type: number`, as before.
 */

const EXACT_KEYWORD = 'x-jsonkit-exact-integers';
const BOUNDS = {
  minimum: { comparison: '>=', passes: (c: number) => c >= 0 },
  maximum: { comparison: '<=', passes: (c: number) => c <= 0 },
  exclusiveMinimum: { comparison: '>', passes: (c: number) => c > 0 },
  exclusiveMaximum: { comparison: '<', passes: (c: number) => c < 0 },
} as const;
type Bound = keyof typeof BOUNDS;
const EXACT_KEYWORDS = new Set<string>([...Object.keys(BOUNDS), 'const', 'enum']);
const LIMIT_KEYWORDS = new Set<string>([...Object.keys(BOUNDS), 'multipleOf']);

/** What the exact check needs for one subschema; numbers are source text. */
interface ExactSpec {
  /** Ajv's schemaPath of the subschema, e.g. "#/properties/id" */
  at: string;
  bounds: Partial<Record<Bound, string>>;
  const?: string;
  enum?: string[];
}

const SUBSCHEMA_KEYWORDS = [
  'additionalItems',
  'additionalProperties',
  'contains',
  'else',
  'if',
  'items',
  'not',
  'propertyNames',
  'then',
  'unevaluatedItems',
  'unevaluatedProperties',
];
const SUBSCHEMA_LIST_KEYWORDS = ['allOf', 'anyOf', 'items', 'oneOf', 'prefixItems'];
const SUBSCHEMA_MAP_KEYWORDS = [
  '$defs',
  'definitions',
  'dependencies',
  'dependentSchemas',
  'patternProperties',
  'properties',
];

/** One schemaPath segment the way Ajv writes it (JSON Pointer escape, then URI-encoded). */
function pathSegment(key: string | number): string {
  return encodeURIComponent(String(key).replace(/~/g, '~0').replace(/\//g, '~1'));
}

/**
 * Walks the lossless schema next to its plain (double) copy and adds EXACT_KEYWORD to every
 * subschema that has a numeric bound, const or enum.
 */
function addExactChecks(lossless: unknown, plain: unknown, at: string): void {
  if (!isRecord(lossless) || !isRecord(plain)) return;
  const spec: ExactSpec = { at, bounds: {} };
  let needed = false;
  for (const bound of Object.keys(BOUNDS) as Bound[]) {
    const limit = lossless[bound];
    if (isLosslessNumber(limit)) {
      spec.bounds[bound] = limit.raw;
      needed = true;
    }
  }
  if (isLosslessNumber(lossless.const)) {
    spec.const = lossless.const.raw;
    needed = true;
  }
  if (Array.isArray(lossless.enum) && lossless.enum.some(isLosslessNumber)) {
    spec.enum = lossless.enum.filter(isLosslessNumber).map((n) => n.raw);
    needed = true;
  }
  if (needed) plain[EXACT_KEYWORD] = spec;

  for (const keyword of SUBSCHEMA_KEYWORDS) {
    addExactChecks(lossless[keyword], plain[keyword], `${at}/${keyword}`);
  }
  for (const keyword of SUBSCHEMA_LIST_KEYWORDS) {
    const list = lossless[keyword];
    const plainList = plain[keyword];
    if (Array.isArray(list) && Array.isArray(plainList)) {
      list.forEach((item, i) => addExactChecks(item, plainList[i], `${at}/${keyword}/${i}`));
    }
  }
  for (const keyword of SUBSCHEMA_MAP_KEYWORDS) {
    const map = lossless[keyword];
    const plainMap = plain[keyword];
    if (isRecord(map) && isRecord(plainMap)) {
      for (const key of Object.keys(map)) {
        addExactChecks(map[key], plainMap[key], `${at}/${keyword}/${pathSegment(key)}`);
      }
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    value !== null && typeof value === 'object' && !Array.isArray(value) && !isLosslessNumber(value)
  );
}

function compareBigInt(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Validate JSON data against a JSON Schema
 */
export function validateJsonSchema(data: string, schema: string): SchemaValidationResult {
  if (!data.trim() || !schema.trim()) {
    return {
      success: false,
      isValid: false,
      errors: [],
      error: 'Both JSON data and schema are required',
    };
  }

  try {
    const losslessData = parseLossless(data);
    const losslessSchema = parseLossless(schema);
    const parsedData = toPlainValue(losslessData);
    const parsedSchema = toPlainValue(losslessSchema);
    addExactChecks(losslessSchema, parsedSchema, '#');

    // "<instancePath>|<subschema path>|<keyword>" decided by the exact check
    const handled = new Set<string>();

    const ajv = new Ajv({ allErrors: true });
    addFormats(ajv);
    const exact: SchemaValidateFunction = (spec: ExactSpec, value: unknown, _parent, cxt) => {
      if (typeof value !== 'number' || !cxt) return true;
      const node = getAtPointer(losslessData, cxt.instancePath).value;
      if (!isLosslessNumber(node)) return true;
      const raw = node.raw;
      const dataInt = integerText(raw);
      if (dataInt === null) return true;
      const dataUnsafe = isUnsafeInteger(raw);
      const errors: ErrorObject[] = [];
      const mark = (keyword: string) => handled.add(`${cxt.instancePath}|${spec.at}|${keyword}`);

      for (const bound of Object.keys(spec.bounds) as Bound[]) {
        const limit = spec.bounds[bound]!;
        const limitInt = integerText(limit);
        if (limitInt === null || (!dataUnsafe && !isUnsafeInteger(limit))) continue;
        mark(bound);
        const { comparison, passes } = BOUNDS[bound];
        if (!passes(compareBigInt(dataInt, limitInt))) {
          errors.push(error(bound, { comparison, limit }, `must be ${comparison} ${limit}`));
        }
      }
      if (spec.const !== undefined) {
        const expected = integerText(spec.const);
        if (expected !== null && (dataUnsafe || isUnsafeInteger(spec.const))) {
          mark('const');
          if (expected !== dataInt) {
            errors.push(error('const', { allowedValue: spec.const }, 'must be equal to constant'));
          }
        }
      }
      if (spec.enum && (dataUnsafe || spec.enum.some(isUnsafeInteger))) {
        mark('enum');
        const match = spec.enum.some((member) => {
          const memberInt = integerText(member);
          return memberInt !== null
            ? memberInt === dataInt
            : !dataUnsafe && Number(member) === value;
        });
        if (!match) {
          errors.push(
            error(
              'enum',
              { allowedValues: spec.enum },
              'must be equal to one of the allowed values'
            )
          );
        }
      }
      exact.errors = errors;
      return errors.length === 0;
    };
    ajv.addKeyword({ keyword: EXACT_KEYWORD, schemaType: 'object', errors: true, validate: exact });

    const validate = ajv.compile(parsedSchema as object);
    validate(parsedData);

    const errors: SchemaError[] = (validate.errors || [])
      .filter((err) => {
        if (!EXACT_KEYWORDS.has(err.keyword) || !err.schemaPath.endsWith('/' + err.keyword)) {
          return true;
        }
        const at = err.schemaPath.slice(0, -err.keyword.length - 1);
        return !handled.has(`${err.instancePath}|${at}|${err.keyword}`);
      })
      .map((err) => ({
        path: err.instancePath || '/',
        message: limitMessage(err, losslessSchema) ?? err.message ?? 'Unknown error',
        keyword: err.keyword,
      }));

    return { success: true, isValid: errors.length === 0, errors };
  } catch (e) {
    return {
      success: false,
      isValid: false,
      errors: [],
      error: (e as Error).message,
    };
  }
}

function error(keyword: string, params: Record<string, unknown>, message: string): ErrorObject {
  // Ajv fills in instancePath and schemaPath for errors from a custom keyword
  return { keyword, params, message } as ErrorObject;
}

/** Ajv's limit message with the limit as written in the schema instead of the double. */
function limitMessage(err: ErrorObject, losslessSchema: unknown): string | undefined {
  if (!LIMIT_KEYWORDS.has(err.keyword) || !err.schemaPath.startsWith('#')) return undefined;
  let pointer: string;
  try {
    pointer = decodeURIComponent(err.schemaPath.slice(1));
  } catch {
    return undefined;
  }
  const limit = getAtPointer(losslessSchema, pointer).value;
  if (!isLosslessNumber(limit)) return undefined;
  if (err.keyword === 'multipleOf') return `must be multiple of ${limit.raw}`;
  return `must be ${(err.params as { comparison: string }).comparison} ${limit.raw}`;
}

/**
 * Get example schema for demonstration
 */
export function getExampleSchema(): string {
  return SCHEMA_SAMPLE_SCHEMA;
}

/**
 * Get example data for demonstration
 */
export function getExampleData(): string {
  return SCHEMA_SAMPLE_DATA;
}
