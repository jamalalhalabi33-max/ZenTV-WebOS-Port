import React, { useCallback, useEffect, useState } from 'react';
import { Delete, Lock, Unlock } from 'lucide-react';
import {
  getDirectionFromEvent,
  handleGlobalOkKey,
  isBackEvent,
  moveSpatialFocus,
  waitAndFocus,
} from '../lib/dpad';
import { PIN_LENGTH, setCategoryPin, verifyCategoryPin } from '../lib/categoryLock';
import { ZenBackIcon } from './ZenIcons';

export type CategoryPinMode = 'verify-open' | 'set-new' | 'verify-unlock';

interface CategoryPinModalProps {
  open: boolean;
  mode: CategoryPinMode;
  categoryId: string;
  categoryTitle: string;
  onSuccess: () => void;
  onClose: () => void;
}

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'CLEAR', '0', 'BACK'];

/**
 * 1:1 LG webOS port of Android ZenTV's CategoryPinDialog.kt (Obsidian Gold side-by-side TV layout).
 */
export const CategoryPinModal: React.FC<CategoryPinModalProps> = ({
  open,
  mode,
  categoryId,
  categoryTitle,
  onSuccess,
  onClose,
}) => {
  const [pin, setPin] = useState('');
  const [firstPin, setFirstPin] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shakeSeq, setShakeSeq] = useState(0);

  useEffect(() => {
    if (!open) return;
    setPin('');
    setFirstPin(null);
    setErrorMsg(null);
    waitAndFocus({
      selector: '[data-pin-key="1"]',
      timeoutMs: 350,
    });
  }, [open, mode, categoryId]);

  const triggerError = useCallback((msg: string) => {
    setErrorMsg(msg);
    setPin('');
    setShakeSeq((n) => n + 1);
  }, []);

  const submitPin = useCallback(
    (entered: string) => {
      if (mode === 'set-new') {
        if (firstPin === null) {
          setFirstPin(entered);
          setPin('');
          setErrorMsg(null);
          return;
        }
        if (entered !== firstPin) {
          setFirstPin(null);
          triggerError("PINs didn't match. Try again.");
          return;
        }
        if (setCategoryPin(categoryId, entered)) {
          onSuccess();
        } else {
          triggerError('Could not save PIN. Try again.');
        }
        return;
      }

      if (verifyCategoryPin(categoryId, entered)) {
        onSuccess();
      } else {
        triggerError('Wrong PIN. Try again.');
      }
    },
    [mode, firstPin, categoryId, onSuccess, triggerError]
  );

  const handleDigit = useCallback(
    (digit: string) => {
      setErrorMsg(null);
      setPin((prev) => {
        if (prev.length >= PIN_LENGTH) return prev;
        const next = prev + digit;
        if (next.length === PIN_LENGTH) {
          window.setTimeout(() => submitPin(next), 90);
        }
        return next;
      });
    },
    [submitPin]
  );

  const handleBackspace = useCallback(() => {
    setErrorMsg(null);
    setPin((prev) => prev.slice(0, -1));
  }, []);

  const handleClear = useCallback(() => {
    setErrorMsg(null);
    setPin('');
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isBackEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        handleDigit(e.key);
        return;
      }
      if (e.key === 'Backspace' || e.keyCode === 8) {
        e.preventDefault();
        e.stopPropagation();
        handleBackspace();
        return;
      }
      const dir = getDirectionFromEvent(e);
      if (dir) {
        e.preventDefault();
        e.stopPropagation();
        moveSpatialFocus(dir);
        return;
      }
      if (handleGlobalOkKey(e)) {
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose, handleDigit, handleBackspace]);

  if (!open) return null;

  const isUnlocking = mode === 'verify-unlock';
  const title =
    mode === 'set-new'
      ? firstPin === null
        ? 'Set category PIN'
        : 'Confirm category PIN'
      : isUnlocking
        ? 'Unlock category'
        : 'Enter category PIN';

  const subtitle =
    mode === 'set-new'
      ? firstPin === null
        ? `Choose a 4-digit PIN for ${categoryTitle}`
        : 'Enter the same 4 digits again to confirm'
      : isUnlocking
        ? `Enter the current PIN to unlock ${categoryTitle}`
        : categoryTitle;

  const Icon = isUnlocking ? Unlock : Lock;

  return (
    <div
      data-focus-scope="modal"
      className="fixed bottom-0 left-0 right-0 top-0 z-50 flex items-center justify-center p-[1.5rem]"
      style={{ backgroundColor: 'rgba(10, 9, 8, 0.9)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="zen-dialog-shell flex w-full max-w-[44rem] flex-col overflow-hidden p-[1.5rem] sm:flex-row sm:items-stretch">
        {/* Left info & PIN dots pane */}
        <div className="flex flex-1 flex-col justify-between pb-[1.25rem] sm:pb-0 sm:pr-[1.75rem]">
          <div>
            <button
              type="button"
              data-focusable="true"
              data-focus-scale="subtle"
              onClick={onClose}
              aria-label="Back"
              className="zen-btn-secondary flex h-[2.25rem] items-center px-[0.875rem] text-[0.75rem] font-bold text-[#9E9B93]"
            >
              <ZenBackIcon className="h-[0.9375rem] w-[0.9375rem]" />
              <span className="ml-[0.375rem]">Back</span>
            </button>

            <div className="mt-[1.25rem] flex items-center">
              <span className="zen-icon-chip flex h-[2.75rem] w-[2.75rem] shrink-0 items-center justify-center text-[#D4AF37]">
                <Icon className="h-[1.375rem] w-[1.375rem]" />
              </span>
              <h2 className="font-display ml-[0.875rem] text-[1.1875rem] font-bold text-[#F4F1EA]">
                {title}
              </h2>
            </div>

            <p className="font-arabic mt-[0.625rem] text-[0.875rem] leading-relaxed text-[#9E9B93]">
              {subtitle}
            </p>
          </div>

          <div className="mt-[1.5rem]">
            <div
              key={shakeSeq}
              className={`flex items-center ${shakeSeq > 0 ? 'zen-pin-shake' : ''}`}
            >
              {Array.from({ length: PIN_LENGTH }).map((_, idx) => {
                const filled = idx < pin.length;
                return (
                  <span
                    key={idx}
                    className={`mr-[0.875rem] inline-block h-[1.125rem] w-[1.125rem] rounded-full border-2 transition-colors duration-150 ${
                      filled
                        ? 'border-[#FFE074] bg-[#D4AF37]'
                        : errorMsg
                          ? 'border-[#E05353]/80 bg-transparent'
                          : 'border-[#564F43] bg-[#131210]'
                    }`}
                  />
                );
              })}
            </div>
            <div className="mt-[0.75rem] min-h-[1.25rem] text-[0.8125rem] font-semibold text-[#E05353]">
              {errorMsg || ''}
            </div>
          </div>
        </div>

        {/* Right 3x4 keypad grid */}
        <div className="w-full shrink-0 border-t border-[#2B2823] pt-[1.25rem] sm:w-[17rem] sm:border-l sm:border-t-0 sm:pl-[1.75rem] sm:pt-0">
          <div className="grid grid-cols-3 gap-[0.625rem]">
            {KEYPAD_KEYS.map((k) => {
              if (k === 'CLEAR') {
                return (
                  <button
                    key={k}
                    type="button"
                    data-focusable="true"
                    data-focus-scale="subtle"
                    onClick={handleClear}
                    className="zen-btn-secondary flex h-[3.25rem] items-center justify-center rounded-[0.75rem] text-[0.75rem] font-bold text-[#9E9B93]"
                  >
                    Clear
                  </button>
                );
              }
              if (k === 'BACK') {
                return (
                  <button
                    key={k}
                    type="button"
                    data-focusable="true"
                    data-focus-scale="subtle"
                    aria-label="Backspace"
                    onClick={handleBackspace}
                    className="zen-btn-secondary flex h-[3.25rem] items-center justify-center rounded-[0.75rem] text-[#F4F1EA]"
                  >
                    <Delete className="h-[1.25rem] w-[1.25rem]" />
                  </button>
                );
              }
              return (
                <button
                  key={k}
                  type="button"
                  data-focusable="true"
                  data-focus-scale="subtle"
                  data-pin-key={k}
                  onClick={() => handleDigit(k)}
                  className="zen-dialog-row flex h-[3.25rem] items-center justify-center rounded-[0.75rem] font-display text-[1.1875rem] font-bold tabular-nums text-[#F4F1EA]"
                >
                  {k}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
