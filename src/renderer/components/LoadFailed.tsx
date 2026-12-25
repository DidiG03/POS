import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { POS_HOST_BACK } from '../utils/hostBackEvent';
import { IconAlert } from './icons';
import { Button } from './ui/Button';
import { EmptyState } from './ui/Surface';

/**
 * In place of figures or a list the till could not give. An empty list
 * would say that nothing was voided, a zero that nothing was sold, and both
 * would be wrong. Tries again by itself once the till answers.
 */
export function LoadFailed({
  message,
  onRetry,
  compact,
}: {
  message: string;
  onRetry: () => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const retry = useRef(onRetry);
  useEffect(() => {
    retry.current = onRetry;
  });
  useEffect(() => {
    const again = () => retry.current();
    window.addEventListener(POS_HOST_BACK, again);
    return () => window.removeEventListener(POS_HOST_BACK, again);
  }, []);
  return (
    <div role="alert">
      <EmptyState
        compact={compact}
        icon={<IconAlert />}
        title={t('common.notLoaded')}
        description={message}
        action={
          <Button size="sm" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        }
      />
    </div>
  );
}
