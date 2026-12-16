import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Sales held because fiskalizimi was off for a waiter, or refused by
 * easyPos, are certainly not filed: Settings › Fiskalizimi must offer
 * "Send again" for them, not ask the admin to look them up in easyPos.
 */
describe('Settings › Fiskalizimi review panel', () => {
  const src = readFileSync(join(__dirname, 'AdminSettingsPage.tsx'), 'utf8');
  const panel = src.slice(
    src.indexOf('function FiscalReviewPanel'),
    src.indexOf('function DiskProtectionSettings'),
  );

  it('gives never-sent and refused sales their own Send button', () => {
    const branch = panel.indexOf(
      "row.kind === 'not-sent' || row.kind === 'rejected'",
    );
    const lookup = panel.indexOf("t('fiscal.reviewFound')");
    expect(branch).toBeGreaterThan(0);
    // Checked before the "Found in easyPos / Not in easyPos" fallback.
    expect(branch).toBeLessThan(lookup);
    expect(panel).toContain("t('fiscal.reviewSendAgain')");
    expect(panel).toContain("t('fiscal.reviewNotSentHelp')");
  });

  it('has the texts in English and Albanian', () => {
    for (const lang of ['en', 'sq']) {
      const t = JSON.parse(
        readFileSync(
          join(__dirname, `../../locales/${lang}/translation.json`),
          'utf8',
        ),
      );
      for (const k of [
        'reviewNotSentHelp',
        'reviewRejectedHelp',
        'reviewSendAgain',
      ]) {
        expect(String(t.fiscal[k] || '')).not.toBe('');
      }
    }
  });
});
