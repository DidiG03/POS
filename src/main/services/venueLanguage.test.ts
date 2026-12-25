import { describe, expect, it, vi } from 'vitest';
import { ensureVenueLanguage } from './venueLanguage';

const deps = (settings: any, users: number) => ({
  readSettings: async () => settings,
  updateSettings: vi.fn(async () => undefined),
  countUsers: async () => users,
});

describe('ensureVenueLanguage', () => {
  it('leaves a saved language alone', async () => {
    const d = deps({ preferences: { language: 'sq' } }, 4);
    expect(await ensureVenueLanguage(d)).toBeNull();
    expect(d.updateSettings).not.toHaveBeenCalled();
  });

  it('keeps English for a venue that never saved one', async () => {
    const d = deps({ preferences: { theme: 'dark' } }, 4);
    expect(await ensureVenueLanguage(d)).toBe('en');
    expect(d.updateSettings).toHaveBeenCalledWith({
      preferences: { language: 'en' },
    });
  });

  it('starts a new till in Albanian', async () => {
    expect(await ensureVenueLanguage(deps({}, 0))).toBe('sq');
  });
});
