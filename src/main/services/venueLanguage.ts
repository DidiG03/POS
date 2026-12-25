/**
 * Every venue has a saved language, so the screens, Preferences and the
 * printed slips agree. Venues from before it was saved ran in English and
 * keep it; a new till (no staff yet) starts in Albanian, like its screens.
 */
export async function ensureVenueLanguage(deps: {
  readSettings: () => Promise<any>;
  updateSettings: (patch: any) => Promise<unknown>;
  countUsers: () => Promise<number>;
}): Promise<'en' | 'sq' | null> {
  const settings = await deps.readSettings();
  if (String(settings?.preferences?.language || '').trim()) return null;
  const language = (await deps.countUsers()) > 0 ? 'en' : 'sq';
  await deps.updateSettings({ preferences: { language } });
  return language;
}
