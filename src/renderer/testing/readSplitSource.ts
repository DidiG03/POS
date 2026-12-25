import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Pages split into a folder of parts (L1 of the UI review). Guard tests
 * that check a page's source read the page and its parts together, so a
 * rule still holds wherever the code moved to.
 */
const PART_FOLDERS: Record<string, string> = {
  'pages/OrderPage.tsx': 'pages/order',
  'pages/KdsPage.tsx': 'pages/kds',
  'pages/AdminSettingsPage.tsx': 'pages/settings',
  'pages/AdminMenuPage.tsx': 'pages/menu',
  'pages/AdminReviewPage.tsx': 'pages/review',
  'pages/AdminPage.tsx': 'pages/overview',
  'components/FloorCanvas.tsx': 'components/floor',
};

function filesUnder(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return filesUnder(full);
      return /\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name)
        ? [full]
        : [];
    });
}

/** The file's text, followed by its parts folder when it has one. */
export function readSplitSource(file: string): string {
  const text = readFileSync(file, 'utf8');
  const norm = file.split(path.sep).join('/');
  for (const [page, folder] of Object.entries(PART_FOLDERS)) {
    if (!norm.endsWith(`/app/${page}`)) continue;
    const dir = path.join(norm.slice(0, -page.length), folder);
    if (!existsSync(dir)) return text;
    return [text, ...filesUnder(dir).map((f) => readFileSync(f, 'utf8'))].join(
      '\n',
    );
  }
  return text;
}
