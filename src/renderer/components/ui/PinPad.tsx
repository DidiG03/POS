import { useTranslation } from 'react-i18next';
import { SpinnerGlyph } from '../SpinnerGlyph';

const KEYS = [
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  'back',
  '0',
  'ok',
] as const;

/** Large 3×4 pad for the waiter PIN. OK submits a short PIN; a 6th digit submits itself. */
export function PinPad({
  disabled,
  loading,
  submitDisabled,
  onDigit,
  onBackspace,
  onSubmit,
}: {
  disabled?: boolean;
  /** Spinner on the sign-in key while the PIN is checked. */
  loading?: boolean;
  /** Sign-in key only, e.g. while nothing is typed. */
  submitDisabled?: boolean;
  onDigit: (digit: string) => void;
  onBackspace: () => void;
  onSubmit: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="pos-pinpad" role="group" aria-label={t('login.pinPad')}>
      {KEYS.map((key) => {
        if (key === 'back') {
          return (
            <button
              key={key}
              type="button"
              className="pos-pinpad-key"
              data-haptic="light"
              disabled={disabled}
              aria-label={t('login.pinBackspace')}
              onClick={onBackspace}
            >
              ⌫
            </button>
          );
        }
        if (key === 'ok') {
          return (
            <button
              key={key}
              type="button"
              className="pos-pinpad-key pos-pinpad-key--ok"
              data-haptic="medium"
              disabled={disabled || submitDisabled}
              aria-busy={loading || undefined}
              onClick={onSubmit}
            >
              {loading ? (
                <SpinnerGlyph className="pos-icon" />
              ) : (
                t('login.loginSubmit')
              )}
            </button>
          );
        }
        return (
          <button
            key={key}
            type="button"
            className="pos-pinpad-key"
            data-haptic="light"
            disabled={disabled}
            onClick={() => onDigit(key)}
          >
            {key}
          </button>
        );
      })}
    </div>
  );
}
