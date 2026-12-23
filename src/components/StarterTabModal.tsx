import React, { useEffect } from 'react';
import { Heart, Home } from 'lucide-react';
import type { StarterTab } from '../types';
import { waitAndFocus } from '../lib/dpad';
import { MatchesIcon } from './MatchesIcon';
import { ZenDialog, ZenDialogFooter } from './ZenDialog';

interface StarterTabModalProps {
  open: boolean;
  currentTab: StarterTab;
  onSelect: (tab: StarterTab) => void;
  onClose: () => void;
}

const OPTIONS: Array<{ id: StarterTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'favorites', label: 'Favorites', icon: Heart },
  { id: 'matches', label: 'Matches', icon: MatchesIcon },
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
      subtitle="Choose which tab opens when ZenTV launches"
      maxWidthClass="max-w-[540px]"
      onClose={onClose}
    >
      <div className="grid grid-cols-3 gap-2.5">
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
              className={`flex min-h-[104px] flex-col items-center justify-center gap-2.5 rounded-xl border p-4 text-center transition-colors ${
                active
                  ? 'border-[#D4AF37] bg-[#262215] text-[#D4AF37]'
                  : 'border-[#332E26] bg-[#201E1A] text-[#F4F1EA] hover:border-[#5C4A21]'
              }`}
            >
              <span
                className={`flex h-9 w-9 items-center justify-center rounded-lg border ${
                  active
                    ? 'border-[#D4AF37]/50 bg-[#322B16] text-[#D4AF37]'
                    : 'border-[#D4AF37]/25 bg-[#2B261D] text-[#9E9B93]'
                }`}
              >
                <Icon className="h-[18px] w-[18px]" />
              </span>
              <span className="text-[13.5px] font-bold">{opt.label}</span>
            </button>
          );
        })}
      </div>

      <ZenDialogFooter onCancel={onClose} />
    </ZenDialog>
  );
};
