import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const net = vi.hoisted(() => ({ unreachable: false }));
vi.mock('./netQuality', () => ({
  heartbeatTimeoutMs: () => 3_000,
  isHostUnreachable: () => net.unreachable,
  readRetryAttempts: () => 2,
}));

import { lanRequestAttempts, lanRequestTimeoutMs } from './lanRequestLimits';

const limit = (method: string, route: string, native = false) =>
  lanRequestTimeoutMs(route, method, native);

beforeEach(() => {
  net.unreachable = false;
});

describe('how long a request may take', () => {
  it('keeps everyday requests short, a bit longer on a phone', () => {
    expect(limit('GET', '/tables/open')).toBe(3_000);
    expect(limit('GET', '/tables/open', true)).toBe(10_000);
    expect(limit('POST', '/tickets')).toBe(4_000);
    expect(limit('POST', '/tickets', true)).toBe(15_000);
  });

  it('waits for work on the whole ledger, and asks for it once', () => {
    for (const route of [
      '/backups/create',
      '/backups/restore',
      '/admin/erase-tickets',
      '/vault/repair',
      '/vault/disable',
    ]) {
      expect(limit('POST', route)).toBeGreaterThanOrEqual(5 * 60_000);
      expect(lanRequestAttempts(route, 'POST')).toBe(1);
    }
    // The list of backups is an everyday read.
    expect(limit('GET', '/backups')).toBe(3_000);
  });

  it('outlasts the tax service wherever the till asks it', () => {
    const client = fs.readFileSync(
      path.join(__dirname, '../../main/services/fiscal/client.ts'),
      'utf8',
    );
    const perTry = Number(
      /REQUEST_TIMEOUT_MS = ([\d_]+)/.exec(client)?.[1].replaceAll('_', ''),
    );
    expect(perTry).toBeGreaterThan(0);
    for (const route of [
      '/print/ticket',
      '/fiscal/cash-declaration',
      '/settings/fiscal-test',
      '/settings/fiscal-test-minimal',
      '/settings/fiscal-reviews',
    ]) {
      expect(limit('POST', route)).toBeGreaterThan(3 * perTry);
    }
    expect(limit('GET', '/settings/fiscal-reviews')).toBe(3_000);
  });

  it('gives reports time, but not a till that stopped answering', () => {
    const reports = ['/admin/sales-trends?range=monthly', '/reports/my/voided'];
    for (const route of reports) {
      expect(limit('GET', route)).toBe(30_000);
      expect(lanRequestAttempts(route, 'GET')).toBe(1);
    }
    expect(limit('POST', '/admin/review')).toBe(30_000);
    net.unreachable = true;
    for (const route of [...reports, '/tables/open']) {
      expect(limit('GET', route)).toBe(2_500);
      expect(lanRequestAttempts(route, 'GET')).toBe(1);
    }
  });
});

it('asks again for a read that got lost', () => {
  expect(lanRequestAttempts('/tables/open', 'GET')).toBe(2);
});
