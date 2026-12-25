import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addModuleFolder } from './moduleFolder';

const initPaths = () =>
  (Module as unknown as { _initPaths(): void })._initPaths();
const nodePath = process.env.NODE_PATH;
let folder: string;

beforeEach(() => {
  folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'pos-modules-')),
  );
  const pkg = path.join(folder, 'only-in-this-folder');
  fs.mkdirSync(pkg);
  fs.writeFileSync(path.join(pkg, 'index.js'), '');
  delete process.env.NODE_PATH;
  initPaths();
});
afterEach(() => {
  if (nodePath === undefined) delete process.env.NODE_PATH;
  else process.env.NODE_PATH = nodePath;
  initPaths();
  fs.rmSync(folder, { recursive: true, force: true });
});

const find = () =>
  createRequire(import.meta.url).resolve('only-in-this-folder');

describe('addModuleFolder', () => {
  it('finds packages in the folder', () => {
    expect(find).toThrow(/Cannot find module/);
    addModuleFolder(folder);
    expect(find()).toBe(path.join(folder, 'only-in-this-folder', 'index.js'));
  });

  it('also when the app restarted itself and NODE_PATH already names it', () => {
    process.env.NODE_PATH = ['/elsewhere', folder].join(path.delimiter);
    expect(find).toThrow(/Cannot find module/);
    addModuleFolder(folder);
    expect(find()).toBe(path.join(folder, 'only-in-this-folder', 'index.js'));
    expect(process.env.NODE_PATH).toBe(
      ['/elsewhere', folder].join(path.delimiter),
    );
  });
});
