import React, { useEffect, useState } from 'react';
import { Check, Folder, Globe, Tv } from 'lucide-react';
import type { FavoriteCategory, MatchSourceMode } from '../types';
import { waitAndFocus } from '../lib/dpad';
import { ZenDialog, ZenDialogFooter } from './ZenDialog';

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
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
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
            className={`flex min-h-[6rem] flex-col items-start justify-between rounded-[0.85rem] border p-4 text-left transition-colors ${
              selectedMode === 'default'
                ? 'border-[#D4AF37] bg-[#262215] text-[#D4AF37]'
                : 'border-[#332E26] bg-[#201E1A] text-[#F4F1EA] hover:border-[#5C4A21]'
            }`}
          >
            <span className="zen-icon-chip flex h-[2.1rem] w-[2.1rem] items-center justify-center text-[#D4AF37]">
              <Globe className="h-[1rem] w-[1rem]" />
            </span>
            <div className="mt-2.5">
              <div className="text-[0.84rem] font-bold">Default</div>
              <div className="mt-0.5 text-[0.65rem] text-[#9E9B93]">Built-in match streams</div>
            </div>
          </button>

          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            data-source-opt="bein_ar"
            data-card-variant={selectedMode === 'bein_ar' ? 'gold' : undefined}
            onClick={() => setSelectedMode('bein_ar')}
            className={`flex min-h-[6rem] flex-col items-start justify-between rounded-[0.85rem] border p-4 text-left transition-colors ${
              selectedMode === 'bein_ar'
                ? 'border-[#D4AF37] bg-[#262215] text-[#D4AF37]'
                : 'border-[#332E26] bg-[#201E1A] text-[#F4F1EA] hover:border-[#5C4A21]'
            }`}
          >
            <span className="zen-icon-chip flex h-[2.1rem] w-[2.1rem] items-center justify-center text-[#D4AF37]">
              <Tv className="h-[1rem] w-[1rem]" />
            </span>
            <div className="mt-2.5">
              <div className="text-[0.84rem] font-bold">beIN SPORTS</div>
              <div className="mt-0.5 text-[0.65rem] text-[#9E9B93]">Play via Favorites category</div>
            </div>
          </button>
        </div>

        {selectedMode === 'bein_ar' && (
          <div className="space-y-2">
            <div className="text-[0.65rem] font-semibold uppercase tracking-wider text-[#9E9B93]">
              Favorites category (beIN 1–9)
            </div>
            {liveFavCategories.length === 0 ? (
              <div className="rounded-[0.75rem] border border-[#2B2823] bg-[#131210] px-4 py-5 text-center text-[0.74rem] font-medium text-[#9E9B93]">
                Favorite a Live TV category first to match beIN 1–9 channels
              </div>
            ) : (
              <div className="zen-scroll max-h-[13rem] space-y-2 pr-1">
                {liveFavCategories.map((cat) => {
                  const active = cat.id === currentCategoryId;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      data-focusable="true"
                      data-focus-scale="subtle"
                      onClick={() => onSave('bein_ar', cat)}
                      className={`flex w-full items-center gap-3 rounded-[0.75rem] border px-3.5 py-2.5 text-left transition-colors ${
                        active
                          ? 'border-[#D4AF37] bg-[#262215]'
                          : 'border-[#332E26] bg-[#201E1A] hover:border-[#5C4A21]'
                      }`}
                    >
                      <span className="zen-icon-chip flex h-[1.85rem] w-[1.85rem] shrink-0 items-center justify-center text-[#D4AF37]">
                        <Folder className="h-[0.9rem] w-[0.9rem]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div
                          className={`font-arabic truncate text-[0.78rem] font-bold ${
                            active ? 'text-[#D4AF37]' : 'text-[#F4F1EA]'
                          }`}
                        >
                          {cat.title}
                        </div>
                        <div className="truncate text-[0.65rem] text-[#9E9B93]">{cat.portalName}</div>
                      </div>
                      {active && <Check className="h-[1rem] w-[1rem] shrink-0 text-[#D4AF37]" />}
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
