// Strict untrusted-JSON pre-validation: rejects duplicate object member names at any nesting level,
// including names that become equal only after JSON escape decoding (for example "a" and "\u0061").
// Pure TypeScript and iterative-bounded so Web, Node and RN Hermes share identical behavior.

import { StorageError } from './project.js';

export const BACKUP_DUPLICATE_JSON_KEY = 'BACKUP_DUPLICATE_JSON_KEY' as const;

export interface StrictJsonOptions {
  maxDepth?: number;
  duplicateCode?: string;
  duplicateMessage?: string;
}

/**
 * Validate complete JSON syntax while tracking decoded member names for every object.
 * Returns false for malformed JSON; throws StorageError for any duplicate member name.
 * Callers may JSON.parse only after this returns true.
 */
export function validateStrictJson(text: string, options: StrictJsonOptions = {}): boolean {
  if (typeof text !== 'string') return false;
  const maxDepth = options.maxDepth ?? 128;
  let i = 0;
  const length = text.length;

  const duplicate = (): never => {
    throw new StorageError(
      options.duplicateCode ?? BACKUP_DUPLICATE_JSON_KEY,
      options.duplicateMessage ?? 'JSON 包含重复成员名',
    );
  };
  const skipWhitespace = (): void => {
    while (i < length) {
      const c = text.charCodeAt(i);
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) i += 1;
      else break;
    }
  };
  const skipString = (): boolean => {
    i += 1; // opening quote
    while (i < length) {
      const c = text.charCodeAt(i);
      i += 1;
      if (c === 0x22) return true;
      if (c === 0x5c) {
        if (i >= length) return false;
        const esc = text.charCodeAt(i);
        i += 1;
        if (esc === 0x75) {
          if (i + 4 > length) return false;
          for (let k = 0; k < 4; k += 1) {
            const h = text.charCodeAt(i);
            i += 1;
            if (!((h >= 0x30 && h <= 0x39) || (h >= 0x41 && h <= 0x46) || (h >= 0x61 && h <= 0x66))) {
              return false;
            }
          }
        } else if (
          esc !== 0x22 && esc !== 0x5c && esc !== 0x2f && esc !== 0x62
          && esc !== 0x66 && esc !== 0x6e && esc !== 0x72 && esc !== 0x74
        ) {
          return false;
        }
      } else if (c < 0x20) {
        return false;
      }
    }
    return false;
  };
  const skipDigits = (): number => {
    const start = i;
    while (i < length) {
      const c = text.charCodeAt(i);
      if (c < 0x30 || c > 0x39) break;
      i += 1;
    }
    return i - start;
  };
  const parseNumber = (): boolean => {
    if (text.charCodeAt(i) === 0x2d) i += 1; // -
    if (i >= length) return false;
    if (text.charCodeAt(i) === 0x30) {
      i += 1;
    } else if (text.charCodeAt(i) >= 0x31 && text.charCodeAt(i) <= 0x39) {
      i += 1;
      skipDigits();
    } else {
      return false;
    }
    if (i < length && text.charCodeAt(i) === 0x2e) {
      i += 1;
      if (skipDigits() === 0) return false;
    }
    if (i < length && (text.charCodeAt(i) === 0x65 || text.charCodeAt(i) === 0x45)) {
      i += 1;
      if (i < length && (text.charCodeAt(i) === 0x2b || text.charCodeAt(i) === 0x2d)) i += 1;
      if (skipDigits() === 0) return false;
    }
    return true;
  };
  const parseArray = (depth: number): boolean => {
    if (depth > maxDepth) return false;
    i += 1; // [
    skipWhitespace();
    if (i < length && text.charCodeAt(i) === 0x5d) {
      i += 1;
      return true;
    }
    while (true) {
      if (!parseValue(depth)) return false;
      skipWhitespace();
      if (i >= length) return false;
      const c = text.charCodeAt(i);
      i += 1;
      if (c === 0x5d) return true;
      if (c !== 0x2c) return false;
    }
  };
  const parseObject = (depth: number): boolean => {
    if (depth > maxDepth) return false;
    i += 1; // {
    skipWhitespace();
    if (i < length && text.charCodeAt(i) === 0x7d) {
      i += 1;
      return true;
    }
    const seen = new Set<string>();
    while (true) {
      skipWhitespace();
      if (i >= length || text.charCodeAt(i) !== 0x22) return false;
      const keyStart = i;
      if (!skipString()) return false;
      const keyEnd = i;
      let key: string;
      try {
        key = JSON.parse(text.slice(keyStart, keyEnd)) as string;
      } catch {
        return false;
      }
      if (seen.has(key)) duplicate();
      seen.add(key);
      skipWhitespace();
      if (i >= length || text.charCodeAt(i) !== 0x3a) return false;
      i += 1; // :
      if (!parseValue(depth)) return false;
      skipWhitespace();
      if (i >= length) return false;
      const c = text.charCodeAt(i);
      i += 1;
      if (c === 0x7d) return true;
      if (c !== 0x2c) return false;
    }
  };
  const parseValue = (depth: number): boolean => {
    if (depth > maxDepth) return false;
    skipWhitespace();
    if (i >= length) return false;
    const c = text.charCodeAt(i);
    if (c === 0x22) return skipString();
    if (c === 0x7b) return parseObject(depth + 1);
    if (c === 0x5b) return parseArray(depth + 1);
    if (c === 0x74) {
      if (text.startsWith('true', i)) { i += 4; return true; }
      return false;
    }
    if (c === 0x66) {
      if (text.startsWith('false', i)) { i += 5; return true; }
      return false;
    }
    if (c === 0x6e) {
      if (text.startsWith('null', i)) { i += 4; return true; }
      return false;
    }
    if (c === 0x2d || (c >= 0x30 && c <= 0x39)) return parseNumber();
    return false;
  };

  skipWhitespace();
  if (i >= length || !parseValue(0)) return false;
  skipWhitespace();
  return i === length;
}
