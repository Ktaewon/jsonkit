import { JSONPath } from 'jsonpath-plus';
import { getAtPointer, parseLossless, stringifyLossless } from './lossless-json';

export interface QueryResult {
  success: boolean;
  result: string;
  count: number;
  error?: string;
}

export interface ExampleQuery {
  label: string;
  query: string;
}

/**
 * Query JSON data using JSONPath expressions.
 *
 * JSONPath selects on the JSON.parse value (so filters such as `@.n > 5` compare JS numbers:
 * a filter on an integer beyond Number.MAX_SAFE_INTEGER compares the rounded double and can be
 * imprecise). Each hit is then looked up by its JSON Pointer in a lossless parse of the same
 * text and written from there, so selected numbers keep their source digits
 * (9223372036854775807, 1e400, 1.0, -0). Hits that are not values in the document (property
 * names from `~`) are written as JSONPath returns them.
 */
export function queryJson(json: string, path: string): QueryResult {
  if (!json.trim()) {
    return { success: true, result: '', count: 0 };
  }
  try {
    const lossless = parseLossless(json);
    const parsed = JSON.parse(json);
    const results: JsonPathHit[] = JSONPath({ path, json: parsed, wrap: true, resultType: 'all' });
    const values = results.map((hit) => losslessHit(hit, parsed, lossless));

    return {
      success: true,
      result: stringifyLossless(values, 2) ?? '',
      count: results.length,
    };
  } catch (e) {
    return {
      success: false,
      result: '',
      count: 0,
      error: (e as Error).message,
    };
  }
}

interface JsonPathHit {
  value: unknown;
  pointer: string;
  parentProperty: string | number | null;
}

/** The lossless value at the hit's pointer, if the hit really is the value stored there. */
function losslessHit(hit: JsonPathHit, parsed: unknown, lossless: unknown): unknown {
  const isObject = hit.value !== null && typeof hit.value === 'object';
  // `~` hits are property names: parentProperty is null but the pointer names the member
  if (!isObject && hit.parentProperty === null && hit.pointer !== '') return hit.value;
  const plain = getAtPointer(parsed, hit.pointer);
  if (!plain.found || !Object.is(plain.value, hit.value)) return hit.value;
  const exact = getAtPointer(lossless, hit.pointer);
  return exact.found ? exact.value : hit.value;
}

/**
 * Get example JSONPath queries for common use cases
 */
export function getExampleQueries(): ExampleQuery[] {
  return [
    { label: '$..*', query: '$..*' },
    { label: '$[*]', query: '$[*]' },
    { label: '$.store.book[*]', query: '$.store.book[*]' },
    { label: '$..name', query: '$..name' },
    { label: '$[0]', query: '$[0]' },
    { label: '$[-1:]', query: '$[-1:]' },
  ];
}
