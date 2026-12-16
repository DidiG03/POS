import { describe, expect, it, vi } from 'vitest';
import {
  LICENCE_BAD_TTL_MS,
  LICENCE_GRACE_MS,
  LICENCE_OK_TTL_MS,
  askBilling,
  licenceDecision,
} from './billingLicense';

const respond = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe('askBilling', () => {
  it('reads the billing server verdict', async () => {
    const f = respond(200, { valid: true });
    expect(await askBilling('https://b.test/', 'POS1.k', f as any)).toBe('valid');
    expect(f).toHaveBeenCalledWith(
      'https://b.test/license/validate',
      expect.objectContaining({ method: 'POST', body: '{"key":"POS1.k"}' }),
    );
    expect(await askBilling('https://b.test', 'k', respond(200, { valid: false }) as any)).toBe('invalid');
    expect(await askBilling('https://b.test', 'k', respond(400, {}) as any)).toBe('invalid');
    expect(await askBilling('https://b.test', 'k', respond(404, {}) as any)).toBe('invalid');
  });

  it('treats outages as unavailable, not invalid', async () => {
    expect(await askBilling('https://b.test', 'k', respond(500, {}) as any)).toBe('unavailable');
    expect(await askBilling('https://b.test', 'k', respond(429, {}) as any)).toBe('unavailable');
    const boom = vi.fn(async () => {
      throw new Error('down');
    });
    expect(await askBilling('https://b.test', 'k', boom as any)).toBe('unavailable');
    expect(await askBilling('', 'k')).toBe('unavailable');
  });
});

describe('licenceDecision', () => {
  const now = 1_000_000_000;

  it('reuses a recent good answer without asking', async () => {
    const ask = vi.fn();
    const d = await licenceDecision({
      stored: { okAt: now - LICENCE_OK_TTL_MS + 1 },
      badUntil: 0,
      now,
      ask,
    });
    expect(d.ok).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks again when the answer is old, and stores a fresh one', async () => {
    const d = await licenceDecision({
      stored: { okAt: now - LICENCE_OK_TTL_MS },
      badUntil: 0,
      now,
      ask: async () => 'valid',
    });
    expect(d).toEqual({ ok: true, store: { okAt: now } });
  });

  it('refuses and forgets a key billing calls invalid', async () => {
    const d = await licenceDecision({
      stored: { okAt: now - LICENCE_OK_TTL_MS },
      badUntil: 0,
      now,
      ask: async () => 'invalid',
    });
    expect(d).toEqual({ ok: false, store: null, badUntil: now + LICENCE_BAD_TTL_MS });
  });

  it('does not ask again about a recently refused key', async () => {
    const ask = vi.fn();
    const d = await licenceDecision({ stored: null, badUntil: now + 1, now, ask });
    expect(d.ok).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });

  it('keeps a recently valid venue going while billing is down, not a new one', async () => {
    const down = async () => 'unavailable' as const;
    expect(
      (await licenceDecision({ stored: { okAt: now - LICENCE_GRACE_MS + 1 }, badUntil: 0, now, ask: down })).ok,
    ).toBe(true);
    expect(
      (await licenceDecision({ stored: { okAt: now - LICENCE_GRACE_MS }, badUntil: 0, now, ask: down })).ok,
    ).toBe(false);
    expect((await licenceDecision({ stored: null, badUntil: 0, now, ask: down })).ok).toBe(false);
  });
});
