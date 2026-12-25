/**
 * The last data each bottom-tab page showed, kept in memory for this app
 * session. Switching tabs unmounts the page; without this every switch
 * painted a skeleton for a moment while it fetched what it had just shown.
 * A page starts from its snapshot and refreshes quietly in the background.
 *
 * Keys carry the signed-in user's id, and everything is dropped when
 * someone signs out, so one waiter never sees another's list.
 */
const snapshots = new Map<string, unknown>();

export function peekTabSnapshot<T>(key: string): T | undefined {
  return snapshots.get(key) as T | undefined;
}

export function putTabSnapshot<T>(key: string, value: T): void {
  snapshots.set(key, value);
}

export function clearTabSnapshots(): void {
  snapshots.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('pos:forceLogout', clearTabSnapshots);
}
