import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { FavoriteCategory, MatchSourceMode } from '../types';
import { waitAndFocus } from '../lib/dpad';
import { ZenDialog, ZenDialogFooter } from './ZenDialog';

interface MatchesSourceModalProps {
  open: boolean;
  currentMode: MatchSourceMode;
  selectedCategoryIds: string[];
  favoriteCategories: FavoriteCategory[];
  onSave: (mode: MatchSourceMode, categories: FavoriteCategory[]) => void;
  onClose: () => void;
}

/**
 * 1:1 port of upstream Android MatchesSourceDialog.kt.
 * Default match source was removed upstream — this dialog lets users select
 * one or more Favorite Live categories containing beIN SPORTS 1–9 channels.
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

  const toggleCategory = (catId: string) => {
    setPickedIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
  };

  const handleSave = () => {
    const pickedCats = liveFavCategories.filter((c) => pickedIds.includes(c.id));
    onSave('bein_ar', pickedCats);
  };

  return (
    <ZenDialog open={open} title="Match source" maxWidthClass="max-w-[31rem]" onClose={onClose}>
      <div className="space-y-[0.625rem]">
        <div className="flex items-center justify-between">
          <span className="text-[0.8125rem] font-bold text-[#D4AF37]">
            Select Favorites categories with beIN SPORTS 1–9
          </span>
          <span className="rounded-[0.375rem] border border-[#D4AF37]/50 bg-[#262215] px-[0.5rem] py-[0.125rem] text-[0.6875rem] font-bold tabular-nums text-[#D4AF37]">
            {pickedIds.length} selected
          </span>
        </div>

        {liveFavCategories.length === 0 ? (
          <div className="rounded-[0.6875rem] border border-[#2B2823] bg-[#131210] px-[1rem] py-[1.25rem] text-center text-[0.8125rem] text-[#9E9B93]">
            No favorite live categories yet. Save your beIN category from Home first.
          </div>
        ) : (
          <div className="zen-scroll max-h-[16rem] space-y-[0.5rem] px-[0.25rem] py-[0.25rem]">
            {liveFavCategories.map((cat) => {
              const checked = pickedIds.includes(cat.id);
              return (
                <button
                  key={cat.id}
                  type="button"
                  data-focusable="true"
                  data-focus-scale="subtle"
                  data-source-cat="true"
                  onClick={() => toggleCategory(cat.id)}
                  className={`flex w-full items-center rounded-[0.6875rem] border px-[0.875rem] py-[0.625rem] text-left transition-colors ${
                    checked
                      ? 'border-[#D4AF37] bg-[#2E291C]'
                      : 'border-[#3A352C] bg-[#22201C] hover:border-[#5C4A21]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`flex h-[1.375rem] w-[1.375rem] shrink-0 items-center justify-center rounded-[0.375rem] border transition-colors ${
                      checked
                        ? 'border-[#FFE074] bg-[#D4AF37] text-[#14120E]'
                        : 'border-[#564F43] bg-[#131210]'
                    }`}
                  >
                    {checked && <Check className="h-[0.9375rem] w-[0.9375rem]" strokeWidth={3} />}
                  </span>
                  <div className="ml-[0.75rem] min-w-0 flex-1">
                    <div
                      className={`font-arabic truncate text-[0.875rem] font-bold ${
                        checked ? 'text-[#D4AF37]' : 'text-[#F4F1EA]'
                      }`}
                    >
                      {cat.title}
                    </div>
                    <div className="truncate text-[0.75rem] text-[#9E9B93]">{cat.portalName}</div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <ZenDialogFooter
        confirmLabel="Save"
        onConfirm={handleSave}
        confirmDisabled={liveFavCategories.length > 0 && pickedIds.length === 0}
        onCancel={onClose}
      />
    </ZenDialog>
  );
};
