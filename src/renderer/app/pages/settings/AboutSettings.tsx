import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SettingsCard,
  SettingsHeader,
  SettingsStatus,
} from '../../components/SettingsChrome';
import { Button } from '../../../components/ui/Button';
import { Field, Input, Textarea } from '../../../components/ui/Field';
import { useStatusToast } from './statusToast';
import { errorMessage } from '../../../utils/errorMessage';

export function AboutSettings() {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [businessName, setBusinessName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const setStatus = useStatusToast();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s: any = await window.api.settings.get().catch(() => null);
        if (cancelled) return;
        setBusinessName(String(s?.restaurantName || '').trim());
        setAddress(String(s?.businessInfo?.address || ''));
        setPhone(String(s?.businessInfo?.phone || ''));
        setEmail(String(s?.businessInfo?.email || ''));
        setWebsite(String(s?.businessInfo?.website || ''));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function save() {
    setSaving(true);
    try {
      const nm = String(businessName || '').trim();
      if (nm.length < 2) {
        setStatus(t('settingsAbout.nameRequired'), 'warn');
        return;
      }
      const em = String(email || '').trim();
      if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
        setStatus(t('settingsAbout.emailInvalid'), 'warn');
        return;
      }
      await window.api.settings.update({
        // Keep backward compatibility: this is the name used across the app today.
        restaurantName: nm,
        businessInfo: {
          address: String(address || ''),
          phone: String(phone || ''),
          email: em,
          website: String(website || ''),
        },
      } as any);
      setStatus(t('settingsAbout.saved'));
    } catch (e: any) {
      setStatus(errorMessage(e, t('settingsAbout.saveFailed')), 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <SettingsHeader
        title={t('settingsAbout.title')}
        description={t('settingsAbout.receiptHint')}
      />
      {loading ? (
        <SettingsStatus>{t('common.loading')}</SettingsStatus>
      ) : (
        <SettingsCard>
          <div className="space-y-3">
            <Field label={t('settingsAbout.name')}>
              <Input
                placeholder={t('settingsAbout.namePlaceholder')}
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
              />
            </Field>
            <Field label={t('settingsAbout.address')}>
              <Textarea
                placeholder={t('settingsAbout.addressPlaceholder')}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </Field>
            <Field label={t('settingsAbout.phone')}>
              <Input
                placeholder="+355 …"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </Field>
            <Field label={t('settingsAbout.email')}>
              <Input
                placeholder="info@restaurant.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                inputMode="email"
              />
            </Field>
            <Field label={t('settingsAbout.website')}>
              <Input
                placeholder="https://restaurant.com"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                inputMode="url"
              />
            </Field>
            <Button
              variant="primary"
              block
              onClick={() => void save()}
              disabled={saving}
              loading={saving}
            >
              {saving ? t('common.saving') : t('settingsAbout.save')}
            </Button>
          </div>
        </SettingsCard>
      )}
    </div>
  );
}
