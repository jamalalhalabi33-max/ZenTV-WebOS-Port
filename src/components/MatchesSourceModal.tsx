import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { FavoriteCategory, MatchSourceMode } from '../types';
import { formatDisplayNameForUi } from '../lib/beinResolver';
import {
  getDirectionFromEvent,
  handleGlobalOkKey,
  isBackEvent,
  isGlobalLongPressSuppressed,
  moveSpatialFocus,
  waitAndFocus,
} from '../lib/dpad';

interface MatchesSourceModalProps {
  open: boolean;
  currentMode: MatchSourceMode;
  selectedCategoryIds: string[];
  favoriteCategories: FavoriteCategory[];
  onSave: (mode: MatchSourceMode, categories: FavoriteCategory[]) => void;
  onClose: () => void;
}

/**
 * 1:1 port of upstream Android dialog_matches_source.xml & item_bein_category_option.xml.
 */
export const MatchesSourceModal: React.FC<MatchesSourceModalProps> = ({
  open,
  selectedCategoryIds,
  favoriteCategories,
  onSave,
  onClose,
}) => {
  const [pickedIds, setPickedIds] = useState<string[]>(selectedCategoryIds);

  const liveFavCategories = favoriteCategories.filter(
    (c) => c.mediaType === 'itv' && !c.isCustomFolder
  );

  useEffect(() => {
    if (!open) return;
    setPickedIds(selectedCategoryIds.filter((id) => liveFavCategories.some((c) => c.id === id)));
    waitAndFocus({
      selector: '[data-source-cat="true"]',
      timeoutMs: 350,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isBackEvent(e)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (handleGlobalOkKey(e)) {
        e.stopPropagation();
        return;
      }
      const dir = getDirectionFromEvent(e);
      if (dir) {
        e.preventDefault();
        e.stopPropagation();
        moveSpatialFocus(dir);
      }
    };
    const onClickCapture = (e: MouseEvent) => {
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
  }, [open, onClose]);

  const toggleCategory = (catId: string) => {
    setPickedIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
  };

  const handleSave = () => {
    const pickedCats = liveFavCategories.filter((c) => pickedIds.includes(c.id));
    onSave('bein_ar', pickedCats);
  };

  if (!open) return null;

  return (
    <div
      data-focus-scope="modal"
      className="fixed bottom-0 left-0 right-0 top-0 z-50 flex items-center justify-center p-[1.25rem]"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.76)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="zen-match-source-dialog zen-scroll w-full max-w-[30rem] max-h-[90vh] p-[1.375rem]">
        <h2
          className="font-display text-[1.125rem] font-bold text-[#F4F1EA]"
          style={{ letterSpacing: '-0.025em' }}
        >
          Match source
        </h2>

        <div className="mb-[0.75rem] mt-[0.5rem] flex items-center justify-between">
          <span className="text-[0.75rem] font-bold text-[#7A7872]">
            Pick Favorites categories
          </span>
          <span className="text-[0.75rem] font-bold tabular-nums text-[#D4AF37]">
            {pickedIds.length} selected
          </span>
        </div>

        {liveFavCategories.length === 0 ? (
          <div className="rounded-[0.875rem] border border-[#2A2722] bg-[#1E1D1A] px-[1rem] py-[1.25rem] text-center text-[0.8125rem] text-[#9E9B93]">
            No favorite live categories yet. Save your beIN category from Home first.
          </div>
        ) : (
          <div className="zen-scroll max-h-[17rem] pr-[0.125rem]">
            {liveFavCategories.map((cat, idx) => {
              const checked = pickedIds.includes(cat.id);
              const displayLabel = formatDisplayNameForUi(cat.title) || cat.title;
              return (
                <button
                  key={cat.id}
                  type="button"
                  data-focusable="true"
                  data-focus-scale="subtle"
                  data-source-cat="true"
                  data-selected={checked ? 'true' : 'false'}
                  onClick={() => toggleCategory(cat.id)}
                  className={`zen-match-source-row flex min-h-[3.5rem] w-full items-center rounded-[0.875rem] px-[1rem] py-[0.75rem] text-left ${
                    idx === liveFavCategories.length - 1 ? '' : 'mb-[0.5rem]'
                  }`}
                >
                  <span className="font-arabic min-w-0 flex-1 truncate text-[1rem] font-bold text-[#F4F1EA]">
                    {displayLabel}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`ml-[0.75rem] flex h-[1.375rem] w-[1.375rem] shrink-0 items-center justify-center rounded-full border ${
                      checked
                        ? 'border-[#D4AF37] bg-[#D4AF37] text-[#14120E]'
                        : 'border-[#524E47] bg-transparent'
                    }`}
                  >
                    {checked && <Check className="h-[0.875rem] w-[0.875rem]" strokeWidth={3} />}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="mt-[1.125rem] flex items-center justify-end">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={onClose}
            className="zen-btn-secondary h-[2.75rem] min-w-[6rem] px-[1.25rem] text-[0.875rem] font-bold"
          >
            Cancel
          </button>
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            disabled={liveFavCategories.length > 0 && pickedIds.length === 0}
            onClick={handleSave}
            className="zen-btn-primary ml-[0.625rem] flex h-[2.75rem] min-w-[6.5rem] items-center justify-center rounded-[0.625rem] px-[1.25rem] text-[0.875rem] font-bold disabled:opacity-55"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
};

