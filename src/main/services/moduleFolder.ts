import Module from 'node:module';
import path from 'node:path';

/** `@types/node` omits this internal resolver hook. */
type ModuleWithInitPaths = typeof Module & { _initPaths(): void };

/**
 * Let `require` find packages in `folder` too, through NODE_PATH.
 *
 * Electron does not search NODE_PATH by itself, so the search paths are set
 * up on every start. A till that restarts itself (after a restore, or after
 * switching Disk protection) inherits a NODE_PATH that already names the
 * folder; taking that for done left it without its database engine.
 */
export function addModuleFolder(folder: string): void {
  const folders = String(process.env.NODE_PATH || '')
    .split(path.delimiter)
    .filter(Boolean);
  if (!folders.includes(folder)) folders.unshift(folder);
  process.env.NODE_PATH = folders.join(path.delimiter);
  (Module as ModuleWithInitPaths)._initPaths();
}
