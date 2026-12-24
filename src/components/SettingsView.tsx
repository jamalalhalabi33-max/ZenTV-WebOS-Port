import React, { useEffect, useState } from 'react';
import { Cpu, Globe } from 'lucide-react';
import type { AppSettings, FavoriteCategory, StarterTab } from '../types';
import { waitAndFocus } from '../lib/dpad';
import { MatchesSourceModal } from './MatchesSourceModal';
import { StarterTabModal } from './StarterTabModal';
import {
  ZenChevronRightIcon,
  ZenHlsIcon,
  ZenLanIcon,
  ZenStalkerLiveIcon,
  ZenTuneIcon,
  ZenVideoCameraIcon,
} from './ZenIcons';
import { ZenSwitch } from './ZenSwitch';

interface SettingsViewProps {
  settings: AppSettings;
  favoriteCategories: FavoriteCategory[];
  onChange: (next: AppSettings) => void;
  onModalActiveChange?: (active: boolean) => void;
}

function starterTabLabel(tab: StarterTab): string {
  if (tab === 'favorites') return 'Favorites';
  if (tab === 'matches') return 'Matches';
  return 'Home';
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  favoriteCategories,
  onChange,
  onModalActiveChange,
}) => {
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [starterModalOpen, setStarterModalOpen] = useState(false);

  useEffect(() => {
    onModalActiveChange?.(sourceModalOpen || starterModalOpen);
  }, [sourceModalOpen, starterModalOpen, onModalActiveChange]);

  const update = (patch: Partial<AppSettings>) => {
    onChange({ ...settings, ...patch });
  };

  const matchSourceLabel =
    settings.matchSourceMode === 'bein_ar'
      ? settings.beinFavoriteCategoryName || 'beIN SPORTS'
      : 'Default';

  return (
    <div className="flex h-full flex-col overflow-hidden px-[1.125rem] pt-[0.875rem]">
      {/* 1:1 Android Top Bar (minHeight 44dp = 2.75rem, 18sp Unbounded title) */}
      <div className="mb-[0.5rem] flex min-h-[2.75rem] shrink-0 items-center">
        <h1 className="font-display text-[1.125rem] font-bold tracking-tight text-[#F4F1EA]">
          Settings
        </h1>
      </div>

      <div className="zen-scroll min-h-0 flex-1 pb-[0.75rem]">
        <div className="mx-auto w-full max-w-[44rem]">
          {/* Section 1: General (1:1 item_settings_header + bg_settings_group_*) */}
          <h2 className="px-[1.125rem] pb-[0.375rem] pt-[0.25rem] text-[0.8125rem] font-bold tracking-[0.01em] text-[#D4AF37]">
            General
          </h2>

          <div className="overflow-hidden rounded-[1rem] border border-[#2B2823] bg-[#1A1916]">
            {/* Start screen */}
            <button
              type="button"
              data-focusable="true"
              data-settings-row="true"
              data-focus-key="settings:starter-tab"
              data-focus-default="true"
              onClick={() => setStarterModalOpen(true)}
              className="relative flex min-h-[3.25rem] w-full items-center rounded-t-[0.9375rem] border-b border-[#2B2823] px-[0.875rem] py-[0.5rem] text-left transition-colors hover:bg-[#22201C]"
            >
              <span className="zen-icon-chip flex h-[2.25rem] w-[2.25rem] shrink-0 items-center justify-center p-[0.5rem] text-[#D4AF37]">
                <ZenTuneIcon className="h-full w-full" />
              </span>
              <span className="ml-[0.875rem] mr-[0.75rem] flex-1 truncate text-[0.90625rem] font-bold text-[#F4F1EA]">
                Start screen
              </span>
              <span className="flex shrink-0 items-center text-[0.8125rem] font-bold text-[#D4AF37]">
                <span>{starterTabLabel(settings.starterTab)}</span>
                <ZenChevronRightIcon className="ml-[0.375rem] h-[1.25rem] w-[1.25rem] text-[#9E9B93]" />
              </span>
            </button>

            {/* Match source */}
            <button
              type="button"
              data-focusable="true"
              data-settings-row="true"
              data-focus-key="settings:match-source"
              onClick={() => setSourceModalOpen(true)}
              className="relative flex min-h-[3.25rem] w-full items-center border-b border-[#2B2823] px-[0.875rem] py-[0.5rem] text-left transition-colors hover:bg-[#22201C]"
            >
              <span className="zen-icon-chip flex h-[2.25rem] w-[2.25rem] shrink-0 items-center justify-center p-[0.5rem] text-[#D4AF37]">
                <ZenStalkerLiveIcon className="h-full w-full" />
              </span>
              <span className="ml-[0.875rem] mr-[0.75rem] flex-1 truncate text-[0.90625rem] font-bold text-[#F4F1EA]">
                Match source
              </span>
              <span className="flex shrink-0 items-center text-[0.8125rem] font-bold text-[#D4AF37]">
                <span className="font-arabic max-w-[14rem] truncate">{matchSourceLabel}</span>
                <ZenChevronRightIcon className="ml-[0.375rem] h-[1.25rem] w-[1.25rem] text-[#9E9B93]" />
              </span>
            </button>

            {/* HLS mode */}
            <button
              type="button"
              data-focusable="true"
              data-settings-row="true"
              onClick={() => update({ hlsModeEnabled: !settings.hlsModeEnabled })}
              className="relative flex min-h-[3.25rem] w-full items-center border-b border-[#2B2823] px-[0.875rem] py-[0.5rem] text-left transition-colors hover:bg-[#22201C]"
            >
              <span className="zen-icon-chip flex h-[2.25rem] w-[2.25rem] shrink-0 items-center justify-center p-[0.5rem] text-[#D4AF37]">
                <ZenHlsIcon className="h-full w-full" />
              </span>
              <span className="ml-[0.875rem] mr-[0.75rem] flex-1 truncate text-[0.90625rem] font-bold text-[#F4F1EA]">
                HLS mode
              </span>
              <ZenSwitch checked={settings.hlsModeEnabled} />
            </button>

            {/* Stalkerhek */}
            <button
              type="button"
              data-focusable="true"
              data-settings-row="true"
              onClick={() => update({ stalkerhekEnabled: !settings.stalkerhekEnabled })}
              className="relative flex min-h-[3.25rem] w-full items-center rounded-b-[0.9375rem] px-[0.875rem] py-[0.5rem] text-left transition-colors hover:bg-[#22201C]"
            >
              <span className="zen-icon-chip flex h-[2.25rem] w-[2.25rem] shrink-0 items-center justify-center p-[0.5rem] text-[#D4AF37]">
                <ZenLanIcon className="h-full w-full" />
              </span>
              <span className="ml-[0.875rem] mr-[0.75rem] flex-1 truncate text-[0.90625rem] font-bold text-[#F4F1EA]">
                Stalkerhek
              </span>
              <ZenSwitch checked={settings.stalkerhekEnabled} />
            </button>
          </div>

          <p className="px-[1.125rem] pb-[0.375rem] pt-[0.375rem] text-[0.75rem] leading-[1.2] text-[#7A7872]">
            Choose your start screen, match source, and stream options.
          </p>

          {/* Section 2: Player (1:1 settings_section_playback + Built-in Player / LG Hardware) */}
          <h2 className="px-[1.125rem] pb-[0.375rem] pt-[0.625rem] text-[0.8125rem] font-bold tracking-[0.01em] text-[#D4AF37]">
            Player
          </h2>

          <div className="overflow-hidden rounded-[1rem] border border-[#2B2823] bg-[#1A1916]">
            {/* Built-in Player (Web / HLS.js) */}
            <button
              type="button"
              data-focusable="true"
              data-settings-row="true"
              onClick={() => update({ playerEngine: 'web' })}
              className="relative flex min-h-[3.25rem] w-full items-center rounded-t-[0.9375rem] border-b border-[#2B2823] px-[0.875rem] py-[0.5rem] text-left transition-colors hover:bg-[#22201C]"
            >
              <span className="zen-icon-chip flex h-[2.25rem] w-[2.25rem] shrink-0 items-center justify-center p-[0.5rem] text-[#D4AF37]">
                <Globe className="h-full w-full" />
              </span>
              <span className="ml-[0.875rem] mr-[0.75rem] flex-1 truncate text-[0.90625rem] font-bold text-[#F4F1EA]">
                Built-in Player (Web)
              </span>
              {settings.playerEngine === 'web' && (
                <span className="text-[0.8125rem] font-bold text-[#D4AF37]">Selected</span>
              )}
            </button>

            {/* System Default (LG Hardware Decoder) */}
            <button
              type="button"
              data-focusable="true"
              data-settings-row="true"
              onClick={() => update({ playerEngine: 'lg-hardware' })}
              className="relative flex min-h-[3.25rem] w-full items-center rounded-b-[0.9375rem] px-[0.875rem] py-[0.5rem] text-left transition-colors hover:bg-[#22201C]"
            >
              <span className="zen-icon-chip flex h-[2.25rem] w-[2.25rem] shrink-0 items-center justify-center p-[0.5rem] text-[#D4AF37]">
                {settings.playerEngine === 'lg-hardware' ? (
                  <ZenVideoCameraIcon className="h-full w-full" />
                ) : (
                  <Cpu className="h-full w-full" />
                )}
              </span>
              <span className="ml-[0.875rem] mr-[0.75rem] flex-1 truncate text-[0.90625rem] font-bold text-[#F4F1EA]">
                System Default (LG Hardware)
              </span>
              {settings.playerEngine === 'lg-hardware' && (
                <span className="text-[0.8125rem] font-bold text-[#D4AF37]">Selected</span>
              )}
            </button>
          </div>

          <p className="px-[1.125rem] pb-[0.375rem] pt-[0.375rem] text-[0.75rem] leading-[1.2] text-[#7A7872]">
            Use the built-in player or open streams in another app.
          </p>
        </div>
      </div>

      <StarterTabModal
        open={starterModalOpen}
        currentTab={settings.starterTab}
        onSelect={(tab) => {
          setStarterModalOpen(false);
          update({ starterTab: tab });
          waitAndFocus({ focusKey: 'settings:starter-tab', selector: 'main [data-focus-default="true"]' });
        }}
        onClose={() => {
          setStarterModalOpen(false);
          waitAndFocus({ focusKey: 'settings:starter-tab', selector: 'main [data-focus-default="true"]' });
        }}
      />

      <MatchesSourceModal
        open={sourceModalOpen}
        currentMode={settings.matchSourceMode || 'default'}
        currentCategoryId={settings.beinFavoriteCategoryId || ''}
        favoriteCategories={favoriteCategories}
        onSave={(mode, category) => {
          setSourceModalOpen(false);
          update({
            matchSourceMode: mode,
            beinFavoriteCategoryId: category ? category.id : settings.beinFavoriteCategoryId,
            beinFavoriteCategoryName: category ? category.title : settings.beinFavoriteCategoryName,
          });
          waitAndFocus({ focusKey: 'settings:match-source', selector: 'main [data-focus-default="true"]' });
        }}
        onClose={() => {
          setSourceModalOpen(false);
          waitAndFocus({ focusKey: 'settings:match-source', selector: 'main [data-focus-default="true"]' });
        }}
      />
    </div>
  );
};
