import { jsonrepair } from 'jsonrepair';
import { formatJson } from './beautify';

export interface RepairResult {
  success: boolean;
  result: string;
  wasRepaired: boolean;
  error?: string;
}

/**
 * Repair malformed JSON strings
 * Handles: trailing commas, missing quotes, single quotes, comments, etc.
 *
 * Output is pretty-printed from the (repaired) source text with formatJson, never through
 * JSON.parse + JSON.stringify, so numbers such as 9223372036854775807, 1e400, -0 or 1.0 keep
 * their digits. jsonrepair itself keeps valid number text, but it completes truncated numbers
 * (`2.` -> `2.0`, `1e` -> `1e0`) and turns invalid ones into strings (`00012`, `0x1F`, `-.5`,
 * `NaN` -> "00012", ...); that is the repairer's behavior and is passed through as is.
 */
export function repairJson(input: string): RepairResult {
  if (!input.trim()) {
    return { success: true, result: '', wasRepaired: false };
  }

  // Already valid JSON: only pretty-print it
  const formatted = formatJson(input, 2);
  if (formatted.success) {
    return { success: true, result: formatted.result, wasRepaired: false };
  }

  try {
    const repaired = formatJson(jsonrepair(input), 2);
    // jsonrepair can return text that is still not valid JSON (e.g. `[.5]`)
    if (!repaired.success) throw new SyntaxError(repaired.error);
    return { success: true, result: repaired.result, wasRepaired: true };
  } catch (e) {
    return {
      success: false,
      result: input,
      wasRepaired: false,
      error: (e as Error).message,
    };
  }
}
