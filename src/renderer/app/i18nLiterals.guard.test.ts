import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Text staff read goes through t(). These checks catch the usual ways
 * English slipped past: a quoted sentence in a ternary or setter, and
 * plain words between JSX tags. Error text from the till that is shown
 * as-is (e?.message) is not covered.
 */
const RENDERER = path.join(__dirname, '..');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return tsxFiles(full);
    // The kit gallery (#/ui) is a developer page, not shown to staff.
    return name.endsWith('.tsx') &&
      !name.endsWith('.test.tsx') &&
      name !== 'UiGalleryPage.tsx'
      ? [full]
      : [];
  });
}

const SENTENCE = /['"`][A-Z][a-z]+( [A-Za-z'’]+){2,}[.!?…]?['"`]/;
const JSX_TEXT = />\s*[A-Z][a-z]+( [a-zA-Z]+)+[.?!]?\s*</;
const SKIP =
  /^\s*(\/\/|\*|\/\*)|console\.|new Error\(|reportAppError|throw |defaultValue|className=|import /;

function offenders(re: RegExp): string[] {
  const out: string[] = [];
  for (const file of tsxFiles(RENDERER)) {
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (re.test(line) && !SKIP.test(line)) {
          out.push(`${path.relative(RENDERER, file)}:${i + 1}: ${line.trim()}`);
        }
      });
  }
  return out;
}

describe('renderer text is translated', () => {
  it('has no quoted English sentences', () => {
    expect(offenders(SENTENCE)).toEqual([]);
  });

  it('has no English words between JSX tags', () => {
    expect(offenders(JSX_TEXT)).toEqual([]);
  });
});
