import React, { useEffect } from 'react';
import { isBackEvent } from '../lib/dpad';

interface ZenDialogProps {
  open: boolean;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  onClose: () => void;
  disableBackdropClose?: boolean;
  children: React.ReactNode;
}

export const ZenDialog: React.FC<ZenDialogProps> = ({
  open,
  title,
  subtitle,
  maxWidthClass = 'max-w-[540px]',
  onClose,
  disableBackdropClose = false,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isBackEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        if (!disableBackdropClose) onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose, disableBackdropClose]);

  if (!open) return null;

  return (
    <div
      data-focus-scope="modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget && !disableBackdropClose) {
          onClose();
        }
      }}
    >
      <div className={`zen-dialog-shell w-full ${maxWidthClass} max-h-[90vh] overflow-y-auto p-5`}>
        <div className="mb-4">
          <h2 className="font-display text-lg font-bold tracking-tight text-[#D4AF37]">
            {title}
          </h2>
          {subtitle && (
            <p className="font-arabic mt-1 truncate text-xs text-[#9E9B93]">{subtitle}</p>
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
      className={`flex min-h-[46px] items-center gap-3 rounded-xl border px-2.5 py-2 text-left transition-colors ${
        fullWidth ? 'col-span-2 w-full' : 'w-full'
      } ${
        danger
          ? 'border-[#572626] bg-[#241616] text-[#F4B4B4] hover:border-[#E05353]'
          : active
            ? 'border-[#D4AF37] bg-[#262215] text-[#F4F1EA]'
            : 'border-[#332E26] bg-[#201E1A] text-[#F4F1EA] hover:border-[#5C4A21]'
      }`}
    >
      <span
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
          danger
            ? 'border-[#E05353]/35 bg-[#341A1A] text-[#E05353]'
            : 'border-[#D4AF37]/30 bg-[#2B261D] text-[#D4AF37]'
        }`}
      >
        {icon}
      </span>
      <span className="font-arabic min-w-0 flex-1 truncate text-[13.5px] font-semibold">
        {label}
      </span>
      {rightText && (
        <span className="shrink-0 text-[11px] font-semibold text-[#D4AF37]">{rightText}</span>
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
    <div className="mt-5 flex items-center justify-end gap-2.5">
      <button
        type="button"
        data-focusable="true"
        data-focus-scale="subtle"
        onClick={onCancel}
        className="min-w-[108px] rounded-[10px] border border-[#3A352D] bg-[#25231F] px-5 py-2.5 text-[13px] font-semibold text-[#F4F1EA] hover:border-[#5A5448]"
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
          className={`flex min-w-[116px] items-center justify-center gap-2 rounded-[10px] border px-5 py-2.5 text-[13px] font-bold disabled:opacity-55 ${
            confirmDanger
              ? 'border-[#E05353] bg-[#E05353] text-white'
              : 'border-[#D4AF37] bg-[#D4AF37] text-[#121212]'
          }`}
        >
          {confirmLabel}
        </button>
      )}
    </div>
  );
};
