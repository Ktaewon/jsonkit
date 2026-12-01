import jsonlint from 'jsonlint-mod';
import { formatJson } from './beautify';

export interface ValidationResult {
  isValid: boolean;
  error?: {
    message: string;
    line?: number;
  };
  formatted?: string;
}

export function validateJson(input: string): ValidationResult {
  if (!input.trim()) {
    return { isValid: true };
  }
  try {
    // jsonlint only decides validity (and gives line numbers on errors); its parsed value has
    // JS Numbers, so `formatted` is built from the source text to keep 9223372036854775807,
    // 1e400, -0, 1.0, é ... exactly as written.
    jsonlint.parse(input);
    const formatted = formatJson(input, 2);
    return formatted.success ? { isValid: true, formatted: formatted.result } : { isValid: true };
  } catch (e: unknown) {
    // Determine line number from error message if possible
    // jsonlint-mod usually provides a message like "Parse error on line 1: ..."
    const message = (e as Error).message || 'Unknown error';
    const lineMatch = message.match(/line (\d+)/);
    const line = lineMatch ? parseInt(lineMatch[1], 10) : undefined;

    return {
      isValid: false,
      error: {
        message: message,
        line: line,
      },
    };
  }
}
