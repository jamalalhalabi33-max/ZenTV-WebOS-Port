import React, { useEffect, useState } from 'react';
import { Check, Globe } from 'lucide-react';
import type { FavoriteCategory, MatchSourceMode } from '../types';
import { waitAndFocus } from '../lib/dpad';
import { ZenDialog, ZenDialogFooter } from './ZenDialog';
import { ZenFolderIcon, ZenStalkerLiveIcon } from './ZenIcons';

interface MatchesSourceModalProps {
  open: boolean;
  currentMode: MatchSourceMode;
  currentCategoryId: string;
  favoriteCategories: FavoriteCategory[];
  onSave: (mode: MatchSourceMode, category: FavoriteCategory | null) => void;
  onClose: () => void;
}

export const MatchesSourceModal: React.FC<MatchesSourceModalProps> = ({
  open,
  currentMode,
  currentCategoryId,
  favoriteCategories,
  onSave,
  onClose,
}) => {
  const [selectedMode, setSelectedMode] = useState<MatchSourceMode>(currentMode);

  const liveFavCategories = favoriteCategories.filter(
    (c) => c.mediaType === 'itv' && !c.isCustomFolder
  );

  useEffect(() => {
    if (!open) return;
    setSelectedMode(currentMode);
    waitAndFocus({
      selector:
        currentMode === 'bein_ar'
          ? '[data-source-opt="bein_ar"]'
          : '[data-source-opt="default"]',
      timeoutMs: 350,
    });
  }, [open, currentMode]);

  return (
    <ZenDialog open={open} title="Match source" maxWidthClass="max-w-[31rem]" onClose={onClose}>
      <div className="space-y-[0.875rem]">
        <div className="flex items-stretch">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            data-source-opt="default"
            data-card-variant={selectedMode === 'default' ? 'gold' : undefined}
            onClick={() => {
              setSelectedMode('default');
              onSave('default', null);
            }}
            className={`mr-[0.3125rem] flex min-h-[6rem] w-1/2 flex-1 flex-col items-start justify-between rounded-[0.6875rem] border p-[0.875rem] text-left transition-colors ${
              selectedMode === 'default'
                ? 'border-[#D4AF37] bg-[#2E291C] text-[#D4AF37]'
                : 'border-[#3A352C] bg-[#22201C] text-[#F4F1EA] hover:border-[#5C4A21]'
            }`}
          >
            <span className="zen-icon-chip flex h-[2.25rem] w-[2.25rem] items-center justify-center text-[#D4AF37]">
              <Globe className="h-[1.125rem] w-[1.125rem]" />
            </span>
            <div className="mt-[0.625rem]">
              <div className="text-[0.90625rem] font-bold">Default</div>
              <div className="mt-[0.125rem] text-[0.75rem] text-[#9E9B93]">Standard match schedule</div>
            </div>
          </button>

          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            data-source-opt="bein_ar"
            data-card-variant={selectedMode === 'bein_ar' ? 'gold' : undefined}
            onClick={() => setSelectedMode('bein_ar')}
            className={`ml-[0.3125rem] flex min-h-[6rem] w-1/2 flex-1 flex-col items-start justify-between rounded-[0.6875rem] border p-[0.875rem] text-left transition-colors ${
              selectedMode === 'bein_ar'
                ? 'border-[#D4AF37] bg-[#2E291C] text-[#D4AF37]'
                : 'border-[#3A352C] bg-[#22201C] text-[#F4F1EA] hover:border-[#5C4A21]'
            }`}
          >
            <span className="zen-icon-chip flex h-[2.25rem] w-[2.25rem] items-center justify-center text-[#D4AF37]">
              <ZenStalkerLiveIcon className="h-[1.125rem] w-[1.125rem]" />
            </span>
            <div className="mt-[0.625rem]">
              <div className="text-[0.90625rem] font-bold">beIN SPORTS</div>
              <div className="mt-[0.125rem] text-[0.75rem] text-[#9E9B93]">beIN SPORTS 1–9 schedule</div>
            </div>
          </button>
        </div>

        {selectedMode === 'bein_ar' && (
          <div className="space-y-[0.5rem]">
            <div className="text-[0.8125rem] font-bold text-[#D4AF37]">
              Pick the Favorites category with beIN 1–9
            </div>
            {liveFavCategories.length === 0 ? (
              <div className="rounded-[0.6875rem] border border-[#2B2823] bg-[#131210] px-[1rem] py-[1.25rem] text-center text-[0.8125rem] text-[#9E9B93]">
                No favorite categories yet. Save your beIN category from Home first.
              </div>
            ) : (
              <div className="zen-scroll max-h-[13rem] space-y-[0.5rem] px-[0.25rem] py-[0.25rem]">
                {liveFavCategories.map((cat) => {
                  const active = cat.id === currentCategoryId;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      data-focusable="true"
                      data-focus-scale="subtle"
                      onClick={() => onSave('bein_ar', cat)}
                      className={`flex w-full items-center rounded-[0.6875rem] border px-[0.875rem] py-[0.625rem] text-left transition-colors ${
                        active
                          ? 'border-[#D4AF37] bg-[#2E291C]'
                          : 'border-[#3A352C] bg-[#22201C] hover:border-[#5C4A21]'
                      }`}
                    >
                      <span className="zen-icon-chip flex h-[2rem] w-[2rem] shrink-0 items-center justify-center text-[#D4AF37]">
                        <ZenFolderIcon className="h-[1rem] w-[1rem]" />
                      </span>
                      <div className="ml-[0.75rem] min-w-0 flex-1">
                        <div
                          className={`font-arabic truncate text-[0.875rem] font-bold ${
                            active ? 'text-[#D4AF37]' : 'text-[#F4F1EA]'
                          }`}
                        >
                          {cat.title}
                        </div>
                        <div className="truncate text-[0.75rem] text-[#9E9B93]">{cat.portalName}</div>
                      </div>
                      {active && <Check className="ml-[0.5rem] h-[1.125rem] w-[1.125rem] shrink-0 text-[#D4AF37]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <ZenDialogFooter onCancel={onClose} />
    </ZenDialog>
  );
};
