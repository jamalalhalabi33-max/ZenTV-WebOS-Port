import React, { useEffect } from 'react';
import {
  getDirectionFromEvent,
  handleGlobalOkKey,
  isBackEvent,
  isGlobalLongPressSuppressed,
  moveSpatialFocus,
} from '../lib/dpad';

interface ZenDialogProps {
  open: boolean;
  title: string;
  subtitle?: string;
  allowSubtitleWrap?: boolean;
  maxWidthClass?: string;
  onClose: () => void;
  disableBackdropClose?: boolean;
  children: React.ReactNode;
}

export const ZenDialog: React.FC<ZenDialogProps> = ({
  open,
  title,
  subtitle,
  allowSubtitleWrap = false,
  maxWidthClass = 'max-w-[29rem]',
  onClose,
  disableBackdropClose = false,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

      if (isBackEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        if (isTextInput && document.activeElement === target && target) {
          try {
            target.blur();
          } catch {
            // Ignore blur errors on older WebKit/Chromium
          }
          target.setAttribute('data-focused', 'true');
          return;
        }
        if (!disableBackdropClose) onClose();
        return;
      }

      if (handleGlobalOkKey(e)) {
        e.stopPropagation();
        return;
      }

      const dir = getDirectionFromEvent(e);
      if (dir) {
        if (isTextInput && document.activeElement === target && (dir === 'left' || dir === 'right')) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        moveSpatialFocus(dir);
      }
    };
    const onClickCapture = (e: MouseEvent) => {
      // Prevent pointer/mouse release or trailing synthetic clicks from a long-press
      // from immediately activating a menu button or closing the dialog.
      if (isGlobalLongPressSuppressed()) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('click', onClickCapture, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('click', onClickCapture, true);
    };
  }, [open, onClose, disableBackdropClose]);

  if (!open) return null;

  return (
    <div
      data-focus-scope="modal"
      className="fixed bottom-0 left-0 right-0 top-0 z-50 flex items-center justify-center p-[1.25rem]"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.75)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !disableBackdropClose) {
          onClose();
        }
      }}
    >
      <div className={`zen-dialog-shell zen-scroll w-full ${maxWidthClass} max-h-[90vh] p-[1.125rem]`}>
        <div className="mb-[0.875rem]">
          <h2 className="font-display text-[1.125rem] font-bold tracking-tight text-[#D4AF37]">
            {title}
          </h2>
          {subtitle && (
            <p
              className={`font-arabic mt-[0.25rem] text-[0.75rem] text-[#9E9B93] ${
                allowSubtitleWrap ? 'line-clamp-3 leading-snug' : 'truncate'
              }`}
            >
              {subtitle}
            </p>
          )}
        </div>
        {children}
      </div>
    </div>
  );
};

interface ZenDialogMenuOptionProps {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
  active?: boolean;
  initialFocus?: boolean;
  fullWidth?: boolean;
  rightText?: string;
}

export const ZenDialogMenuOption: React.FC<ZenDialogMenuOptionProps> = ({
  label,
  icon,
  onClick,
  danger = false,
  active = false,
  initialFocus = false,
  fullWidth = false,
  rightText,
}) => {
  return (
    <button
      type="button"
      data-focusable="true"
      data-focus-scale="subtle"
      data-focus-default={initialFocus ? 'true' : undefined}
      data-modal-initial={initialFocus ? 'true' : undefined}
      data-card-variant={danger ? 'danger' : active ? 'gold' : undefined}
      onClick={onClick}
      className={`flex min-h-[3.375rem] items-center rounded-[0.6875rem] border px-[0.75rem] py-[0.625rem] text-left transition-colors ${
        fullWidth ? 'col-span-2 w-full' : 'w-full'
      } ${
        danger
          ? 'border-[#572626] bg-[#241616] text-[#F4B4B4] hover:border-[#E05353]'
          : active
            ? 'border-[#D4AF37] bg-[#2E291C] text-[#F4F1EA]'
            : 'border-[#3A352C] bg-[#22201C] text-[#F4F1EA] hover:border-[#5C4A21]'
      }`}
    >
      <span
        className={`flex h-[2rem] w-[2rem] shrink-0 items-center justify-center rounded-[0.4375rem] border ${
          danger
            ? 'border-[#E05353]/35 bg-[#341A1A] text-[#E05353]'
            : 'border-[#D4AF37]/30 bg-[#2B261D] text-[#D4AF37]'
        }`}
      >
        {icon}
      </span>
      <span className="font-arabic ml-[0.6875rem] min-w-0 flex-1 truncate text-[0.90625rem] font-bold">
        {label}
      </span>
      {rightText && (
        <span className="ml-[0.5rem] shrink-0 text-[0.75rem] font-semibold text-[#D4AF37]">
          {rightText}
        </span>
      )}
    </button>
  );
};

interface ZenDialogFooterProps {
  cancelLabel?: string;
  confirmLabel?: string;
  confirmDisabled?: boolean;
  confirmLoading?: boolean;
  confirmType?: 'button' | 'submit';
  confirmDanger?: boolean;
  onCancel: () => void;
  onConfirm?: () => void;
}

export const ZenDialogFooter: React.FC<ZenDialogFooterProps> = ({
  cancelLabel = 'Cancel',
  confirmLabel,
  confirmDisabled = false,
  confirmLoading = false,
  confirmType = 'button',
  confirmDanger = false,
  onCancel,
  onConfirm,
}) => {
  return (
    <div className="mt-[1rem] flex items-center justify-end">
      <button
        type="button"
        data-focusable="true"
        data-focus-scale="subtle"
        onClick={onCancel}
        className="zen-btn-secondary h-[2.75rem] min-w-[6.25rem] px-[1.25rem] text-[0.875rem] font-bold"
      >
        {cancelLabel}
      </button>
      {confirmLabel && (
        <button
          type={confirmType}
          data-focusable="true"
          data-focus-scale="subtle"
          disabled={confirmDisabled || confirmLoading}
          onClick={confirmType === 'button' ? onConfirm : undefined}
          className={`ml-[0.625rem] flex h-[2.75rem] min-w-[6.5rem] items-center justify-center rounded-[0.625rem] px-[1.25rem] text-[0.875rem] font-bold disabled:opacity-55 ${
            confirmDanger
              ? 'border border-[#E05353] bg-[#E05353] text-white'
              : 'zen-btn-primary'
          }`}
        >
          {confirmLabel}
        </button>
      )}
    </div>
  );
};
