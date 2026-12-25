import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ shell: { openExternal: vi.fn() } }));

import { sanitizeExternalUrl } from './openExternalUrl';

describe('sanitizeExternalUrl', () => {
  it('keeps the CIS hash query that InvoiceCheck needs', () => {
    const url =
      'https://efiskalizimi-app.tatime.gov.al/invoice-check/#/verify?iic=A1&tin=L1&crtd=2026-09-10T19:59:05+02:00&prc=1600.00';
    expect(sanitizeExternalUrl(url)).toBe(url);
  });

  it('keeps an e-mail link as it is', () => {
    const url = 'mailto:support@example.com?subject=Till%20help';
    expect(sanitizeExternalUrl(url)).toBe(url);
  });

  it('drops a user name and password from a web link', () => {
    expect(sanitizeExternalUrl('https://user:pw@example.com/a?b=1')).toBe(
      'https://example.com/a?b=1',
    );
  });

  it('rejects non-web schemes', () => {
    expect(sanitizeExternalUrl('file:///tmp/x')).toBeNull();
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
  });
});
