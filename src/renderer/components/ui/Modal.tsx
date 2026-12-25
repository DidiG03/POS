import {
  useEffect,
  useId,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { cn } from './cn';
import { Button } from './Button';
import { IconClose } from '../icons';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.tabIndex !== -1 && !el.closest('[aria-hidden="true"]'),
  );
}

/** Open dialogs, oldest first. Only the last one gets the keyboard. */
const openDialogs: symbol[] = [];

/**
 * Keyboard for an open dialog. With one dialog over another, only the top
 * one hears Escape and Tab; the ones below stay as they are.
 */
export function useDialogKeys(
  open: boolean,
  onKey: (e: KeyboardEvent) => void,
) {
  const latest = useRef(onKey);
  useEffect(() => {
    latest.current = onKey;
  });
  useEffect(() => {
    if (!open) return;
    const id = Symbol('dialog');
    openDialogs.push(id);
    const listener = (e: KeyboardEvent) => {
      // One key press closes one dialog, even if React has already taken
      // the top one away by the time the next listener runs.
      if (e.defaultPrevented) return;
      if (openDialogs[openDialogs.length - 1] === id) latest.current(e);
    };
    window.addEventListener('keydown', listener);
    return () => {
      window.removeEventListener('keydown', listener);
      const at = openDialogs.indexOf(id);
      if (at >= 0) openDialogs.splice(at, 1);
    };
  }, [open]);
}

export function useDialogFocus(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement ? active : null;
    const root = ref.current;
    if (!root) return;
    const field = root.querySelector<HTMLElement>(
      'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])',
    );
    const primary = root.querySelector<HTMLElement>('[data-dialog-primary]');
    (field || primary || focusableIn(root)[0] || root).focus({
      preventScroll: true,
    });
    return () => {
      const back = opener.current;
      if (back && document.contains(back)) back.focus({ preventScroll: true });
    };
  }, [open]);
  return ref;
}

export function trapDialogTab(e: KeyboardEvent, root: HTMLElement | null) {
  if (e.key !== 'Tab' || !root) return;
  const list = focusableIn(root);
  if (!list.length) {
    e.preventDefault();
    root.focus();
    return;
  }
  const first = list[0];
  const last = list[list.length - 1];
  const cur = document.activeElement;
  if (e.shiftKey && (cur === first || !root.contains(cur))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (cur === last || !root.contains(cur))) {
    e.preventDefault();
    first.focus();
  }
}

const WIDTH = {
  xs: 'max-w-xs',
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-2xl',
  '2xl': 'max-w-4xl',
  full: 'max-w-[min(1100px,96vw)]',
} as const;

export type ModalProps = {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  /** Rendered in the footer, right aligned. */
  footer?: ReactNode;
  /** Extra classes for the footer row (e.g. split equal buttons). */
  footerClassName?: string;
  size?: keyof typeof WIDTH;
  /** Clicking the backdrop closes by default. */
  dismissable?: boolean;
  /** Body owns its padding (for tables / scroll regions). */
  flush?: boolean;
  className?: string;
  children?: ReactNode;
};

/** Ignore the ghost click iOS/Android retargets onto a freshly opened overlay. */
export const OVERLAY_BACKDROP_GUARD_MS = 400;

export function shouldIgnoreOverlayBackdrop(
  openedAtMs: number,
  now = Date.now(),
): boolean {
  return openedAtMs > 0 && now - openedAtMs < OVERLAY_BACKDROP_GUARD_MS;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  footer,
  footerClassName,
  size = 'md',
  dismissable = true,
  flush,
  className,
  children,
}: ModalProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useDialogFocus(open);
  const openedAtMs = useRef(0);
  useEffect(() => {
    if (!open) return;
    openedAtMs.current = Date.now();
  }, [open]);
  useDialogKeys(open, (e) => {
    if (e.key === 'Escape' && dismissable) {
      e.preventDefault();
      onClose();
      return;
    }
    trapDialogTab(e, dialogRef.current);
  });

  if (!open) return null;

  const closeFromBackdrop = () => {
    if (shouldIgnoreOverlayBackdrop(openedAtMs.current)) return;
    onClose();
  };

  return createPortal(
    <div className="pos-overlay">
      {dismissable ? (
        <button
          type="button"
          aria-hidden
          tabIndex={-1}
          className="absolute inset-0 cursor-default"
          style={{ minHeight: 0 }}
          onClick={closeFromBackdrop}
        />
      ) : null}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={cn(
          'pos-dialog relative flex max-h-[92dvh] flex-col outline-none',
          WIDTH[size],
          className,
        )}
      >
        {title ? (
          <div className="pos-dialog-header">
            <div className="min-w-0">
              <div id={titleId} className="pos-dialog-title truncate">
                {title}
              </div>
              {description ? (
                <div className="mt-0.5 text-xs text-gray-400">
                  {description}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="pos-icon-btn -mr-1 shrink-0"
            >
              <IconClose />
            </button>
          </div>
        ) : null}
        <div
          className={cn('min-h-0 flex-1 overflow-auto', !flush && 'px-4 py-4')}
        >
          {children}
        </div>
        {footer ? (
          <div className={cn('pos-dialog-footer', footerClassName)}>
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/** Bottom sheet — the mobile counterpart of Modal. */
/** How far a sheet is pulled down before letting go closes it. */
const SWIPE_CLOSE_PX = 90;

export function Sheet({
  open,
  onClose,
  title,
  actions,
  className,
  bodyClassName,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  actions?: ReactNode;
  className?: string;
  /** Extra classes for the scrolling body (height, padding). */
  bodyClassName?: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useDialogFocus(open);
  const openedAtMs = useRef(0);
  useEffect(() => {
    if (!open) return;
    openedAtMs.current = Date.now();
  }, [open]);
  useDialogKeys(open, (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    trapDialogTab(e, dialogRef.current);
  });

  // Pull the sheet down by its handle (or header) to close it. The sheet
  // follows the finger; let go past SWIPE_CLOSE_PX and it closes,
  // otherwise it springs back.
  const drag = useRef<{ y: number; id: number } | null>(null);
  const onGrabDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('button, a, input')) return;
    drag.current = { y: e.clientY, id: e.pointerId };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Still works without capture.
    }
    const el = dialogRef.current;
    if (el) el.style.transition = 'none';
  };
  const onGrabMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dy = Math.max(0, e.clientY - d.y);
    const el = dialogRef.current;
    if (el) el.style.transform = dy ? `translateY(${dy}px)` : '';
  };
  const onGrabEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const dy = Math.max(0, e.clientY - d.y);
    const el = dialogRef.current;
    if (el) {
      el.style.transition = 'transform 160ms ease-out';
      el.style.transform = '';
    }
    if (e.type === 'pointerup' && dy > SWIPE_CLOSE_PX) onClose();
  };

  if (!open) return null;

  const closeFromBackdrop = () => {
    if (shouldIgnoreOverlayBackdrop(openedAtMs.current)) return;
    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex flex-col justify-end">
      <button
        type="button"
        aria-hidden
        tabIndex={-1}
        className="absolute inset-0 cursor-default bg-[rgba(4,7,12,0.7)]"
        style={{ minHeight: 0 }}
        onClick={closeFromBackdrop}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={cn('pos-sheet relative safe-pb outline-none', className)}
      >
        <div
          className="pos-sheet-grab"
          onPointerDown={onGrabDown}
          onPointerMove={onGrabMove}
          onPointerUp={onGrabEnd}
          onPointerCancel={onGrabEnd}
        >
          <span className="pos-sheet-handle" aria-hidden />
          {title ? (
            <div className="pos-dialog-header">
              <div id={titleId} className="pos-dialog-title min-w-0 truncate">
                {title}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {actions}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t('common.close')}
                  className="pos-icon-btn -mr-1"
                >
                  <IconClose />
                </button>
              </div>
            </div>
          ) : null}
        </div>
        <div
          className={cn('max-h-[70vh] overflow-auto px-4 py-4', bodyClassName)}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Yes/no prompt. Replaces window.confirm and one-off modal markup. */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  destructive,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: ReactNode;
  body?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footerClassName="pos-dialog-footer--split"
      footer={
        <>
          <Button
            variant="secondary"
            size="lg"
            onClick={onCancel}
            disabled={busy}
            className="min-w-0"
          >
            {cancelLabel ?? t('common.cancel')}
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            size="lg"
            data-dialog-primary=""
            onClick={onConfirm}
            loading={busy}
            className="min-w-0"
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {body ? (
        <div className="text-ui leading-relaxed text-gray-300">{body}</div>
      ) : null}
    </Modal>
  );
}
