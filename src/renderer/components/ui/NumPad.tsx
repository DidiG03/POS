import { useTranslation } from 'react-i18next';
import { cn } from './cn';

/**
 * Large on-screen number pad for cash, quantity and weight (kg). Edits a
 * string so "0." and trailing zeros survive while typing. PinPad is the
 * sign-in variant (digits only, submits itself).
 */
export function NumPad({
  value,
  onChange,
  decimals = 0,
  maxLength = 9,
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  /** Digits allowed after the separator; 0 hides the separator key. */
  decimals?: number;
  maxLength?: number;
  className?: string;
}) {
  const { t } = useTranslation();
  const press = (key: string) => {
    if (key === 'back') return onChange(value.slice(0, -1));
    if (key === '.') {
      if (!decimals || value.includes('.')) return;
      return onChange(value === '' ? '0.' : `${value}.`);
    }
    if (value.length >= maxLength) return;
    const dot = value.indexOf('.');
    if (dot >= 0 && value.length - dot > decimals) return;
    onChange(value === '0' ? key : value + key);
  };
  const keys = [
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
    '9',
    decimals ? '.' : '',
    '0',
    'back',
  ];
  return (
    <div
      className={cn('pos-pinpad', className)}
      role="group"
      aria-label={t('numpad.label')}
    >
      {keys.map((key, i) =>
        key === '' ? (
          <span key={`gap-${i}`} aria-hidden />
        ) : (
          <button
            key={key}
            type="button"
            className="pos-pinpad-key"
            aria-label={
              key === 'back'
                ? t('login.pinBackspace')
                : key === '.'
                  ? t('numpad.decimal')
                  : undefined
            }
            onClick={() => press(key)}
          >
            {key === 'back' ? '⌫' : key === '.' ? ',' : key}
          </button>
        ),
      )}
    </div>
  );
}
