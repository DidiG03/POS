/**
 * What became of a slip: it went to the printer, it prints `later` by itself
 * (the printer is away, or the phone has not reached the till), or `never`
 * unless someone prints it again. For `never` the till has already told every
 * screen why (`printJobNotify.ts`), so the caller only drops its "printed".
 */
export type PrintOutcome = 'sent' | 'later' | 'never';

/** Reads the till's answer to `tickets.print`. */
export function printOutcome(answer: unknown): PrintOutcome {
  const a = answer as { printed?: unknown; queued?: unknown } | null;
  // No news yet (a slow printer, or a till that prints in the background)
  // counts as sent: the till reports a failure when it has one.
  if (!a || typeof a !== 'object' || a.printed !== false) return 'sent';
  // An older till leaves `queued` out of its answer; it does retry the slip.
  return a.queued === false ? 'never' : 'later';
}
