import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeFileDurably } from './durableFile';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-durable-'));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('writeFileDurably', () => {
  it('replaces the file and leaves nothing beside it', () => {
    const file = path.join(dir, 'nested', 'a.json');
    writeFileDurably(file, 'one');
    writeFileDurably(file, 'two');
    expect(fs.readFileSync(file, 'utf8')).toBe('two');
    expect(fs.readdirSync(path.dirname(file))).toEqual(['a.json']);
  });

  it('keeps the old copy when the new one cannot be written', () => {
    const file = path.join(dir, 'a.json');
    writeFileDurably(file, 'one');
    vi.spyOn(fs, 'writeSync').mockImplementation(() => {
      throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
    });
    expect(() => writeFileDurably(file, 'two')).toThrow('no space left');
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
  });

  it('is on the disk before it takes the final name', () => {
    const file = path.join(dir, 'a.json');
    const calls: string[] = [];
    const fsync = fs.fsyncSync;
    const rename = fs.renameSync;
    vi.spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
      calls.push('fsync');
      fsync(fd);
    });
    vi.spyOn(fs, 'renameSync').mockImplementation((a, b) => {
      calls.push('rename');
      rename(a, b);
    });
    writeFileDurably(file, 'one');
    expect(calls).toEqual(['fsync', 'rename']);
  });
});
