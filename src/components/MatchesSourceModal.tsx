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
    <ZenDialog open={open} title="Match source" maxWidthClass="max-w-[540px]" onClose={onClose}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2.5">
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
            className={`flex min-h-[96px] flex-col items-start justify-between rounded-xl border p-4 text-left transition-colors ${
              selectedMode === 'default'
                ? 'border-[#D4AF37] bg-[#262215] text-[#D4AF37]'
                : 'border-[#332E26] bg-[#201E1A] text-[#F4F1EA] hover:border-[#5C4A21]'
            }`}
          >
            <span className="zen-icon-chip flex h-8 w-8 items-center justify-center text-[#D4AF37]">
              <Globe className="h-4 w-4" />
            </span>
            <div className="mt-2.5">
              <div className="text-sm font-bold">Default</div>
              <div className="text-[11px] text-[#9E9B93]">Built-in match streams</div>
            </div>
          </button>

          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            data-source-opt="bein_ar"
            data-card-variant={selectedMode === 'bein_ar' ? 'gold' : undefined}
            onClick={() => setSelectedMode('bein_ar')}
            className={`flex min-h-[96px] flex-col items-start justify-between rounded-xl border p-4 text-left transition-colors ${
              selectedMode === 'bein_ar'
                ? 'border-[#D4AF37] bg-[#262215] text-[#D4AF37]'
                : 'border-[#332E26] bg-[#201E1A] text-[#F4F1EA] hover:border-[#5C4A21]'
            }`}
          >
            <span className="zen-icon-chip flex h-8 w-8 items-center justify-center text-[#D4AF37]">
              <Tv className="h-4 w-4" />
            </span>
            <div className="mt-2.5">
              <div className="text-sm font-bold">beIN SPORTS</div>
              <div className="text-[11px] text-[#9E9B93]">Play via Favorites category</div>
            </div>
          </button>
        </div>

        {selectedMode === 'bein_ar' && (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9E9B93]">
              Favorites category (beIN 1–9)
            </div>
            {liveFavCategories.length === 0 ? (
              <div className="rounded-xl border border-[#2B2823] bg-[#131210] px-4 py-5 text-center text-xs font-medium text-[#9E9B93]">
                Favorite a Live TV category first to match beIN 1–9 channels
              </div>
            ) : (
              <div className="zen-scroll max-h-56 space-y-2 pr-1">
                {liveFavCategories.map((cat) => {
                  const active = cat.id === currentCategoryId;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      data-focusable="true"
                      data-focus-scale="subtle"
                      onClick={() => onSave('bein_ar', cat)}
                      className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                        active
                          ? 'border-[#D4AF37] bg-[#262215]'
                          : 'border-[#332E26] bg-[#201E1A] hover:border-[#5C4A21]'
                      }`}
                    >
                      <span className="zen-icon-chip flex h-7 w-7 shrink-0 items-center justify-center text-[#D4AF37]">
                        <Folder className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div
                          className={`font-arabic truncate text-sm font-bold ${
                            active ? 'text-[#D4AF37]' : 'text-[#F4F1EA]'
                          }`}
                        >
                          {cat.title}
                        </div>
                        <div className="truncate text-[11px] text-[#9E9B93]">{cat.portalName}</div>
                      </div>
                      {active && <Check className="h-4 w-4 shrink-0 text-[#D4AF37]" />}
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
