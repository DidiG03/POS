import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import config from './electron.vite.config';

/** Packages whose job is to find a native file beside the package using them. */
const NATIVE_LOADERS = new Set([
  'node-gyp-build',
  'bindings',
  'prebuild-install',
  '@neon-rs/load',
]);

const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

/** The folder `name` resolves to for a package living in `from`. */
function packageDir(name: string, from: string): string | null {
  for (let at = from; ; at = dirname(at)) {
    try {
      return dirname(
        realpathSync(join(at, 'node_modules', name, 'package.json')),
      );
    } catch {
      if (dirname(at) === at) return null;
    }
  }
}

/** Whether anything `dir` depends on loads a native part. */
function loadsNative(dir: string, seen = new Set<string>()): boolean {
  if (seen.has(dir)) return false;
  seen.add(dir);
  const { dependencies = {} } = json(join(dir, 'package.json'));
  return Object.keys(dependencies).some((name) => {
    if (NATIVE_LOADERS.has(name)) return true;
    const dep = packageDir(name, dir);
    return dep !== null && loadsNative(dep, seen);
  });
}

describe("the till's main bundle", () => {
  it('leaves packages with a native part outside', () => {
    // Bundled into `dist/main` such a package looks for its native file
    // there and never finds it. Serial printers failed that way in every
    // installed till, and worked in none of the tests.
    const external = (config as any).main.build.rollupOptions.external as Array<
      string | RegExp
    >;
    const outside = (name: string) =>
      external.some((x) => (typeof x === 'string' ? x === name : x.test(name)));
    const native = Object.keys(
      json(join(__dirname, 'package.json')).dependencies,
    ).filter((name) => {
      const dir = packageDir(name, __dirname);
      return dir !== null && loadsNative(dir);
    });
    expect(native).toContain('serialport');
    expect(native.filter((name) => !outside(name))).toEqual([]);
  });
});
