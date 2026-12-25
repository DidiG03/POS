import type { TicketLine } from '../stores/ticket';

/** A ticket row: one line, or the same dish sent more than once. */
export type TicketLineEntry =
  | { kind: 'line'; line: TicketLine }
  | { kind: 'group'; key: string; lines: TicketLine[] };

/**
 * Same dish ordered in separate rounds shows as one "3× Fokace" row
 * instead of three. Display only: each line keeps its own id, state and
 * void, and the group opens to show them.
 *
 * Only sent lines that nothing sets apart are grouped: an unsent line has
 * its own quantity stepper, and a note, a different price, seat or course,
 * a void, a payment or a queued Send all make a line worth seeing alone.
 * The group sits where its first line was.
 */
export function groupTicketLines(lines: TicketLine[]): TicketLineEntry[] {
  const keyOf = (l: TicketLine): string | null => {
    if (l.staged || l.voided || l.paid || l.pending) return null;
    if (String(l.note || '').trim()) return null;
    if (!l.sku) return null;
    return [
      l.sku,
      l.name,
      Number(l.unitPrice),
      l.seatId ?? '',
      l.courseId ?? '',
    ].join('\u0001');
  };
  const byKey = new Map<string, TicketLine[]>();
  for (const l of lines) {
    const k = keyOf(l);
    if (k == null) continue;
    const list = byKey.get(k);
    if (list) list.push(l);
    else byKey.set(k, [l]);
  }
  const out: TicketLineEntry[] = [];
  const placed = new Set<string>();
  for (const l of lines) {
    const k = keyOf(l);
    const group = k == null ? undefined : byKey.get(k);
    if (!group || group.length < 2) {
      out.push({ kind: 'line', line: l });
      continue;
    }
    if (placed.has(k!)) continue;
    placed.add(k!);
    out.push({ kind: 'group', key: k!, lines: group });
  }
  return out;
}
