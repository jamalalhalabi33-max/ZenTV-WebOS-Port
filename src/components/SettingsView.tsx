import React, { useEffect, useState } from 'react';
import {
  ChevronRight,
  Cpu,
  Globe,
  LayoutTemplate,
  Radio,
  ShieldCheck,
  Tv,
} from 'lucide-react';
import type { AppSettings, FavoriteCategory, StarterTab } from '../types';
import { waitAndFocus } from '../lib/dpad';
import { MatchesSourceModal } from './MatchesSourceModal';
import { StarterTabModal } from './StarterTabModal';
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

  const matchSourceLabel = settings.matchSourceMode === 'bein_ar' ? 'beIN SPORTS' : 'Default';
  const matchSourceSub =
    settings.matchSourceMode === 'bein_ar' && settings.beinFavoriteCategoryName
      ? settings.beinFavoriteCategoryName
      : 'Source used to play live matches';

  return (
    <div className="zen-fade-in mx-auto w-full max-w-[46rem] px-8 py-6">
      <div className="mb-5">
        <h1 className="font-display text-[1.55rem] font-bold tracking-tight text-[#F4F1EA]">Settings</h1>
      </div>

      {/* Section 1: General (1:1 ZenTV Screenshot_20261219_000835_ZenTV) */}
      <div className="mb-5">
        <h2 className="mb-2 px-1 text-[0.65rem] font-semibold uppercase tracking-wider text-[#9E9B93]">
          General
        </h2>
        <div className="divide-y divide-[#2B2823] rounded-[0.95rem] border border-[#2B2823] bg-[#1A1916]">
          {/* Start screen */}
          <button
            type="button"
            data-focusable="true"
            data-focus-key="settings:starter-tab"
            data-focus-default="true"
            data-focus-scale="subtle"
            onClick={() => setStarterModalOpen(true)}
            className="relative flex w-full items-center justify-between gap-4 rounded-t-[0.95rem] px-5 py-3.5 text-left transition-colors hover:bg-[#22201C]"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="zen-icon-chip flex h-[2.3rem] w-[2.3rem] shrink-0 items-center justify-center text-[#D4AF37]">
                <LayoutTemplate className="h-[1.05rem] w-[1.05rem]" />
              </div>
              <div className="min-w-0">
                <div className="text-[0.82rem] font-semibold text-[#F4F1EA]">Start screen</div>
                <div className="truncate text-[0.65rem] text-[#9E9B93]">Tab shown when opening ZenTV</div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5 text-[0.76rem] font-semibold text-[#D4AF37]">
              <span>{starterTabLabel(settings.starterTab)}</span>
              <ChevronRight className="h-[1rem] w-[1rem] text-[#9E9B93]" />
            </div>
          </button>

          {/* Match source */}
          <button
            type="button"
            data-focusable="true"
            data-focus-key="settings:match-source"
            data-focus-scale="subtle"
            onClick={() => setSourceModalOpen(true)}
            className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-[#22201C]"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="zen-icon-chip flex h-[2.3rem] w-[2.3rem] shrink-0 items-center justify-center text-[#D4AF37]">
                <Tv className="h-[1.05rem] w-[1.05rem]" />
              </div>
              <div className="min-w-0">
                <div className="text-[0.82rem] font-semibold text-[#F4F1EA]">Match source</div>
                <div className="font-arabic truncate text-[0.65rem] text-[#9E9B93]">{matchSourceSub}</div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5 text-[0.76rem] font-semibold text-[#D4AF37]">
              <span>{matchSourceLabel}</span>
              <ChevronRight className="h-[1rem] w-[1rem] text-[#9E9B93]" />
            </div>
          </button>

          {/* HLS Mode */}
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={() => update({ hlsModeEnabled: !settings.hlsModeEnabled })}
            className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-[#22201C]"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="zen-icon-chip flex h-[2.3rem] w-[2.3rem] shrink-0 items-center justify-center text-[#D4AF37]">
                <Radio className="h-[1.05rem] w-[1.05rem]" />
              </div>
              <div className="min-w-0">
                <div className="text-[0.82rem] font-semibold text-[#F4F1EA]">HLS mode</div>
                <div className="truncate text-[0.65rem] text-[#9E9B93]">
                  Convert live MPEG-TS streams to smoother HLS playlists
                </div>
              </div>
            </div>
            <ZenSwitch checked={settings.hlsModeEnabled} />
          </button>

          {/* Stalkerhek */}
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={() => update({ stalkerhekEnabled: !settings.stalkerhekEnabled })}
            className="relative flex w-full items-center justify-between gap-4 rounded-b-[0.95rem] px-5 py-3.5 text-left transition-colors hover:bg-[#22201C]"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="zen-icon-chip flex h-[2.3rem] w-[2.3rem] shrink-0 items-center justify-center text-[#D4AF37]">
                <ShieldCheck className="h-[1.05rem] w-[1.05rem]" />
              </div>
              <div className="min-w-0">
                <div className="text-[0.82rem] font-semibold text-[#F4F1EA]">Stalkerhek</div>
                <div className="truncate text-[0.65rem] text-[#9E9B93]">
                  Local header-signing proxy for strict Stalker portals
                </div>
              </div>
            </div>
            <ZenSwitch checked={settings.stalkerhekEnabled} />
          </button>
        </div>
      </div>

      {/* Section 2: Playback (LG webOS Dual Player Engine) */}
      <div>
        <h2 className="mb-2 px-1 text-[0.65rem] font-semibold uppercase tracking-wider text-[#9E9B93]">
          Playback
        </h2>
        <div className="rounded-[0.95rem] border border-[#2B2823] bg-[#1A1916] px-5 py-3.5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 flex-1 items-center gap-3.5">
              <div className="zen-icon-chip flex h-[2.3rem] w-[2.3rem] shrink-0 items-center justify-center text-[#D4AF37]">
                {settings.playerEngine === 'lg-hardware' ? (
                  <Cpu className="h-[1.05rem] w-[1.05rem]" />
                ) : (
                  <Globe className="h-[1.05rem] w-[1.05rem]" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-[0.82rem] font-semibold text-[#F4F1EA]">Playback engine</div>
                <div className="truncate text-[0.65rem] text-[#9E9B93]">
                  Native LG TV decoder or HLS.js web player
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 rounded-[0.75rem] border border-[#2C2C2C] bg-[#131210] p-1">
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={() => update({ playerEngine: 'web' })}
                className={`flex items-center gap-2 whitespace-nowrap rounded-[0.55rem] px-3.5 py-2 text-[0.74rem] font-semibold ${
                  settings.playerEngine === 'web'
                    ? 'border border-[#D4AF37] bg-[#262215] text-[#D4AF37]'
                    : 'border border-transparent text-[#9E9B93] hover:text-[#F4F1EA]'
                }`}
              >
                <Globe className="h-[0.95rem] w-[0.95rem]" />
                Web Player
              </button>
              <button
                type="button"
                data-focusable="true"
                data-focus-scale="subtle"
                onClick={() => update({ playerEngine: 'lg-hardware' })}
                className={`flex items-center gap-2 whitespace-nowrap rounded-[0.55rem] px-3.5 py-2 text-[0.74rem] font-semibold ${
                  settings.playerEngine === 'lg-hardware'
                    ? 'border border-[#D4AF37] bg-[#262215] text-[#D4AF37]'
                    : 'border border-transparent text-[#9E9B93] hover:text-[#F4F1EA]'
                }`}
              >
                <Cpu className="h-[0.95rem] w-[0.95rem]" />
                LG Hardware
              </button>
            </div>
          </div>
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
