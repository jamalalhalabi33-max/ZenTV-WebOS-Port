import React, { useEffect } from 'react';
import type { StarterTab } from '../types';
import { waitAndFocus } from '../lib/dpad';
import { ZenDialog } from './ZenDialog';
import { ZenFavoritesIcon, ZenHomeIcon, ZenMatchesIcon } from './ZenIcons';

interface StarterTabModalProps {
  open: boolean;
  currentTab: StarterTab;
  onSelect: (tab: StarterTab) => void;
  onClose: () => void;
}

const OPTIONS: Array<{ id: StarterTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Home', icon: ZenHomeIcon },
  { id: 'favorites', label: 'Favorites', icon: ZenFavoritesIcon },
  { id: 'matches', label: 'Matches', icon: ZenMatchesIcon },
];

export const StarterTabModal: React.FC<StarterTabModalProps> = ({
  open,
  currentTab,
  onSelect,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    waitAndFocus({ selector: `[data-starter-opt="${currentTab}"]`, timeoutMs: 350 });
  }, [open, currentTab]);

  return (
    <ZenDialog
      open={open}
      title="Start screen"
      maxWidthClass="max-w-[30rem]"
      onClose={onClose}
    >
      <div className="space-y-[0.5rem]">
        {OPTIONS.map((opt) => {
          const Icon = opt.icon;
          const active = opt.id === currentTab;
          return (
            <button
              key={opt.id}
              type="button"
              data-focusable="true"
              data-focus-scale="subtle"
              data-starter-opt={opt.id}
              data-card-variant={active ? 'gold' : undefined}
              onClick={() => onSelect(opt.id)}
              className={`flex h-[3.625rem] w-full items-center rounded-[0.6875rem] border px-[0.875rem] text-left transition-colors ${
                active
                  ? 'border-[#D4AF37] bg-[#2E291C] text-[#D4AF37]'
                  : 'border-[#3A352C] bg-[#22201C] text-[#F4F1EA] hover:border-[#5C4A21]'
              }`}
            >
              <span
                className={`flex h-[2.25rem] w-[2.25rem] shrink-0 items-center justify-center rounded-[0.4375rem] border ${
                  active
                    ? 'border-[#D4AF37]/50 bg-[#322B16] text-[#D4AF37]'
                    : 'border-[#D4AF37]/30 bg-[#2B261D] text-[#D4AF37]'
                }`}
              >
                <Icon className="h-[1.25rem] w-[1.25rem]" />
              </span>
              <span className="ml-[0.875rem] flex-1 text-[0.90625rem] font-bold">{opt.label}</span>
              {active && (
                <span className="text-[0.8125rem] font-bold text-[#D4AF37]">Selected</span>
              )}
            </button>
          );
        })}
      </div>
    </ZenDialog>
  );
};
