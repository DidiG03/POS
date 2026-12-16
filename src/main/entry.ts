import { app } from 'electron';
import path from 'node:path';
import Module from 'node:module';
import fs from 'node:fs';
import {
  copySqliteGroup,
  resolvePackagedSqliteSource,
} from './services/packagedSqlite';
import { effectiveVaultFlag } from './services/devSwitches';
import { isDiskProtectionOff } from './services/vault/protectionOff';
import { startAppLog } from './services/appLog';

app.setName('OneTap POS');
process.title = 'OneTap POS';
// Before anything else logs, so the start-up is in the file too.
startAppLog('pos');
if (process.platform === 'win32') {
  app.setAppUserModelId('com.codeorbit.pos');
}

/** `@types/node` omits this internal resolver hook used after mutating `NODE_PATH`. */
type ModuleConstructorWithInitPaths = typeof Module & {
  _initPaths(): void;
};

/**
 * Electron + Prisma + pnpm packaging fix.
 *
 * Prisma's `@prisma/client` expects to be able to `require(".prisma/client/default")`.
 * With pnpm + Electron packaging, `.prisma` is frequently not present inside `app.asar`,
 * so we ship it via `extraResources` and add that unpacked node_modules folder to
 * Node's module resolution paths before loading the rest of the app.
 */
function ensurePrismaModulePath() {
  try {
    if (!app.isPackaged) return;
    const unpackedNodeModules = path.join(
      process.resourcesPath,
      'app.asar.unpacked',
      'node_modules',
    );
    const current = String(process.env.NODE_PATH || '').trim();
    const parts = current ? current.split(path.delimiter).filter(Boolean) : [];
    if (!parts.includes(unpackedNodeModules)) {
      process.env.NODE_PATH = [unpackedNodeModules, ...parts].join(
        path.delimiter,
      );
      // Recompute Node's global search paths.
      (Module as ModuleConstructorWithInitPaths)._initPaths();
    }
  } catch {
    // ignore (best-effort)
  }
}

/**
 * Ensure the packaged app always has a writable SQLite database.
 *
 * In dev, `.env` provides DATABASE_URL (usually `file:./dev.db`).
 * In packaged builds, `.env` is not shipped, and relative `file:./...` paths are unreliable.
 *
 * Strategy:
 * - Set DATABASE_URL to `<userData>/db/pos.db` when packaged
 * - On first run, copy a pre-migrated `seed.db` from `resources/seed.db`
 */
function ensureSqliteDbFile() {
  try {
    if (!app.isPackaged) return;

    const current = String(process.env.DATABASE_URL || '').trim();
    const looksRelative =
      current.startsWith('file:./') ||
      current.startsWith('file:../') ||
      current === 'file:./dev.db';

    if (current && !looksRelative) return;

    const userData = app.getPath('userData');
    const dbDir = path.join(userData, 'db');
    fs.mkdirSync(dbDir, { recursive: true });
    const targetFile = path.join(dbDir, 'pos.db');
    const appData = app.getPath('appData');
    const legacyFiles = ['one-tap-pos', 'OneTap POS', 'one-tap-pos'].map(
      (folder) => path.join(appData, folder, 'db', 'pos.db'),
    );
    const seedFile = path.join(process.resourcesPath, 'seed.db');
    const source = resolvePackagedSqliteSource(targetFile, legacyFiles, {
      seedFile,
    });

    if (source.adopted) {
      try {
        copySqliteGroup(source.file, targetFile);
        console.log(`[db] Adopted leftover SQLite from ${source.file}`);
      } catch (e) {
        console.warn('[db] Failed to adopt leftover SQLite:', e);
      }
    }

    if (!fs.existsSync(targetFile)) {
      if (fs.existsSync(seedFile)) {
        try {
          fs.copyFileSync(seedFile, targetFile);
        } catch {
          // fallback: create an empty file
          fs.writeFileSync(targetFile, '');
        }
      } else {
        fs.writeFileSync(targetFile, '');
      }
    }

    // Prisma prefers forward slashes in file URLs (esp. on Windows).
    process.env.DATABASE_URL = `file:${targetFile.split(path.sep).join('/')}`;
    console.log(`[db] ${process.env.DATABASE_URL}`);
  } catch {
    // ignore (best-effort)
  }
}

function ensurePackagedDefaults() {
  try {
    if (!app.isPackaged) return;
    // Packaged builds do not ship `.env`, so default important toggles here.
    if (!String(process.env.ENABLE_ADMIN || '').trim()) {
      process.env.ENABLE_ADMIN = 'true';
    }
    // Kitchen displays and tablets need the LAN HTTP API. Fresh installs
    // otherwise advertise via mDNS but refuse connections on the LAN IP.
    if (!String(process.env.POS_ALLOW_LAN || '').trim()) {
      process.env.POS_ALLOW_LAN = 'true';
    }
    // Stripe billing API (licence keys): billing-worker/ on Cloudflare
    // Workers. It replaced the Vercel server (pos-billing-theta.vercel.app).
    if (!String(process.env.POS_BILLING_URL || '').trim()) {
      process.env.POS_BILLING_URL =
        'https://onetap-billing.sefridkapllani.workers.dev';
    }
    // Remote view relay (cloud-relay/, Cloudflare Worker, `npm run deploy`).
    const REMOTE_RELAY_URL =
      'https://onetap-remote-relay.sefridkapllani.workers.dev';
    if (REMOTE_RELAY_URL && !String(process.env.POS_REMOTE_URL || '').trim()) {
      process.env.POS_REMOTE_URL = REMOTE_RELAY_URL;
    }
    // Auto-updates: GitHub Releases source.
    if (!String(process.env.GITHUB_OWNER || '').trim()) {
      process.env.GITHUB_OWNER = 'DidiG03';
    }
    if (!String(process.env.GITHUB_REPO || '').trim()) {
      process.env.GITHUB_REPO = 'POS';
    }
  } catch {
    // ignore
  }
}

ensurePackagedDefaults();
ensureSqliteDbFile();
ensurePrismaModulePath();
// Packaged: encryption is on unless the owner turned Disk protection off in
// Admin (see vault/protectionOff); a POS_VAULT=0 in the environment is
// ignored (`devSwitches.ts`). Development keeps whatever POS_VAULT says.
{
  let protectionOff = false;
  try {
    protectionOff =
      app.isPackaged && isDiskProtectionOff(app.getPath('userData'));
  } catch {
    // ignore — protection stays on
  }
  const flag = effectiveVaultFlag({
    packaged: app.isPackaged,
    envValue: process.env.POS_VAULT,
    protectionOff,
  });
  if (flag === undefined) delete process.env.POS_VAULT;
  else process.env.POS_VAULT = flag;
  if (app.isPackaged && flag !== '0') process.env.POS_VAULT_LOCK = '1';
}
try {
  process.env.POS_USER_DATA = app.getPath('userData');
  process.env.POS_APP_DATA = app.getPath('appData');
} catch {
  // ignore
}

// Load the actual app after path fix.
await import('./index');
