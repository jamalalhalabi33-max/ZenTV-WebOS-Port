import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ZenProgressBar, ZenSkeletonCards } from './ZenLoading';
import type { M3uPlaylist, StalkerFavorite, StalkerMediaItem } from '../types';
import { fetchM3uPlaylistText } from '../lib/api';
import { recallFocus, rememberFocus, waitAndFocus } from '../lib/dpad';
import { parseM3uPlaylist, type M3uEntry } from '../lib/m3uParser';
import { filterAndRank } from '../lib/searchMatcher';
import { useLongPress } from '../hooks/useLongPress';
import { VirtualGrid } from './VirtualGrid';
import {
  ZenBackIcon,
  ZenPlaylistsPngIcon,
  ZenRefreshIcon,
  ZenStarFilledIcon,
} from './ZenIcons';

interface PlaylistBrowserViewProps {
  playlist: M3uPlaylist;
  searchQuery: string;
  favorites: StalkerFavorite[];
  onUpdatePlaylistCount: (playlistId: string, count: number) => void;
  onPlayItem: (item: StalkerMediaItem, listContext: StalkerMediaItem[]) => void;
  onToggleFavorite: (item: StalkerMediaItem) => void;
  onBackToHome: () => void;
}

const m3uCache = new Map<string, { entries: M3uEntry[]; groups: string[] }>();

function entryToMediaItem(playlistId: string, entry: M3uEntry): StalkerMediaItem {
  return {
    id: entry.id,
    portalId: playlistId,
    mediaType: 'itv',
    kind: 'channel',
    name: entry.name,
    cmd: entry.url,
    logoUrl: entry.logoUrl,
    categoryId: entry.groupTitle,
    isDirectStream: true,
  };
}

const GroupCard: React.FC<{
  title: string;
  count: number;
  isAll: boolean;
  focusKey: string;
  isDefault: boolean;
  onOpen: () => void;
}> = React.memo(({ title, count, isAll, focusKey, isDefault, onOpen }) => (
  <button
    type="button"
    data-focusable="true"
    data-focus-key={focusKey}
    data-focus-default={isDefault ? 'true' : undefined}
    data-card-variant={isAll ? 'gold' : undefined}
    onClick={onOpen}
    className={`flex h-[3.75rem] w-full items-center rounded-[1.25rem] border px-[0.875rem] py-[0.75rem] text-left ${
      isAll ? 'zen-cat-all' : 'border-[#2C2C2C] bg-[#1E1E1E]'
    }`}
  >
    <ZenPlaylistsPngIcon className="h-[1.375rem] w-[1.375rem] shrink-0" />
    <div className="ml-[0.75rem] mr-[0.5rem] min-w-0 flex-1">
      <div
        className={`font-arabic truncate text-[0.875rem] font-bold ${
          isAll ? 'text-[#FFF7DE]' : 'text-[#F4F1EA]'
        }`}
      >
        {title}
      </div>
    </div>
    <span
      className={`flex h-[1.375rem] shrink-0 items-center rounded-[0.375rem] border px-[0.5625rem] text-[0.6875rem] font-bold tabular-nums ${
        isAll
          ? 'border-[#FFE88A]/60 bg-[#141311]/55 text-[#FFF7DE]'
          : 'border-[#D4AF37] bg-[#262215] text-[#D4AF37]'
      }`}
    >
      {count.toLocaleString()}
    </span>
  </button>
));

const M3uChannelCard: React.FC<{
  item: StalkerMediaItem;
  isFav: boolean;
  focusKey: string;
  isDefault: boolean;
  onOpen: () => void;
  onLongPress: () => void;
}> = React.memo(({ item, isFav, focusKey, isDefault, onOpen, onLongPress }) => {
  const handlers = useLongPress(onOpen, onLongPress);
  return (
    <button
      type="button"
      data-focusable="true"
      data-focus-key={focusKey}
      data-focus-default={isDefault ? 'true' : undefined}
      data-card-variant={isFav ? 'gold' : undefined}
      {...handlers}
      onContextMenu={(e) => {
        e.preventDefault();
        onLongPress();
      }}
      className={`relative flex h-[4.25rem] w-full items-center justify-center rounded-[1.25rem] border px-[0.875rem] py-[0.75rem] text-center ${
        isFav ? 'border-[#5C4A21] bg-[#1E1E1E]' : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      <div className="font-arabic line-clamp-2 w-full px-[0.5rem] text-center text-[0.84375rem] font-bold leading-[1.15] text-[#F4F1EA]">
        {item.name}
      </div>
      {isFav && (
        <span aria-hidden="true" className="absolute right-[0.625rem] top-[0.5rem]">
          <ZenStarFilledIcon className="h-[0.875rem] w-[0.875rem] text-[#D4AF37]" />
        </span>
      )}
    </button>
  );
});

export const PlaylistBrowserView: React.FC<PlaylistBrowserViewProps> = ({
  playlist,
  searchQuery,
  favorites,
  onUpdatePlaylistCount,
  onPlayItem,
  onToggleFavorite,
  onBackToHome,
}) => {
  const [entries, setEntries] = useState<M3uEntry[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const loadPlaylist = useCallback(
    async (force = false) => {
      if (!force) {
        const cached = m3uCache.get(playlist.id);
        if (cached) {
          setEntries(cached.entries);
          setGroups(cached.groups);
          waitAndFocus({
            focusKey: recallFocus(`m3u:${playlist.id}:groups`),
            selector: 'main [data-focus-default="true"]',
          });
          return;
        }
      }
      setLoading(true);
      setError(null);
      try {
        const text = await fetchM3uPlaylistText(playlist.url);
        const parsed = parseM3uPlaylist(text);
        m3uCache.set(playlist.id, parsed);
        setEntries(parsed.entries);
        setGroups(parsed.groups);
        if (parsed.entries.length !== playlist.channelCount) {
          onUpdatePlaylistCount(playlist.id, parsed.entries.length);
        }
        waitAndFocus({ selector: 'main [data-focus-default="true"]' });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load playlist.');
      } finally {
        setLoading(false);
      }
    },
    [playlist.id, playlist.url, playlist.channelCount, onUpdatePlaylistCount]
  );

  useEffect(() => {
    setActiveGroup(null);
    void loadPlaylist(false);
  }, [playlist.id, loadPlaylist]);

  const handleHeaderBack = useCallback(() => {
    if (activeGroup !== null) {
      const prev = recallFocus(`m3u:${playlist.id}:groups`) || `m3ugrp:${activeGroup}`;
      setActiveGroup(null);
      waitAndFocus({ focusKey: prev, selector: 'main [data-focus-default="true"]' });
      return;
    }
    onBackToHome();
  }, [activeGroup, playlist.id, onBackToHome]);

  useEffect(() => {
    const onStepBack = (e: Event) => {
      if (activeGroup !== null) {
        e.preventDefault();
        handleHeaderBack();
      }
    };
    window.addEventListener('zentv:step-back', onStepBack);
    return () => window.removeEventListener('zentv:step-back', onStepBack);
  }, [activeGroup, handleHeaderBack]);

  const favItemIds = useMemo(() => {
    const set = new Set<string>();
    for (let i = 0; i < favorites.length; i++) {
      const f = favorites[i];
      if (f.portalId === playlist.id) {
        set.add(f.item.id);
      }
    }
    return set;
  }, [favorites, playlist.id]);

  const groupCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < entries.length; i++) {
      const g = entries[i].groupTitle;
      map.set(g, (map.get(g) || 0) + 1);
    }
    return map;
  }, [entries]);

  const visibleGroupItems = useMemo(() => {
    const filtered = filterAndRank(groups, searchQuery, (g) => g);
    const out: Array<{ key: string; title: string; count: number; isAll: boolean }> = [];
    if (entries.length > 0 && !searchQuery.trim()) {
      out.push({ key: '*', title: 'All Channels', count: entries.length, isAll: true });
    }
    for (let i = 0; i < filtered.length; i++) {
      const grp = filtered[i];
      out.push({ key: grp, title: grp, count: groupCounts.get(grp) || 0, isAll: false });
    }
    return out;
  }, [groups, groupCounts, entries.length, searchQuery]);

  const visibleEntries = useMemo(() => {
    const base =
      activeGroup && activeGroup !== '*'
        ? entries.filter((e) => e.groupTitle === activeGroup)
        : entries;
    return filterAndRank(base, searchQuery, (e) => e.name);
  }, [entries, activeGroup, searchQuery]);

  const heading = activeGroup === null ? playlist.name : activeGroup === '*' ? 'All Channels' : activeGroup;
  const badgeCount =
    activeGroup === null ? groups.length : visibleEntries.length;

  return (
    <div
      key={`pl-${playlist.id}-${activeGroup === null ? 'groups' : activeGroup}`}
      className="zen-drill-in flex h-full flex-col overflow-hidden px-[1.125rem] pt-[0.875rem]"
    >
      <div className="mb-[0.625rem] flex min-h-[2.875rem] shrink-0 items-center justify-between">
        <div className="flex min-w-0 flex-1 items-center">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={handleHeaderBack}
            aria-label="Back"
            className="zen-btn-secondary zen-back-pop-in mr-[0.75rem] flex h-[2.375rem] shrink-0 items-center px-[0.875rem]"
          >
            <ZenBackIcon className="h-[1rem] w-[1rem]" />
            <span className="ml-[0.375rem] text-[0.75rem] font-bold text-[#9E9B93]">
              {activeGroup === null ? 'Home' : playlist.name}
            </span>
          </button>
          <h1 className="font-arabic min-w-0 flex-1 truncate font-display text-[1.125rem] font-bold text-[#F4F1EA]">
            {heading}
          </h1>
          {badgeCount > 0 && (
            <span className="ml-[0.625rem] flex h-[1.375rem] shrink-0 items-center rounded-[0.375rem] border border-[#D4AF37] bg-[#262215] px-[0.5625rem] text-[0.6875rem] font-bold tabular-nums text-[#D4AF37]">
              {badgeCount.toLocaleString()}
            </span>
          )}
        </div>

        <button
          type="button"
          data-focusable="true"
          data-focus-scale="subtle"
          aria-label="Refresh"
          onClick={() => void loadPlaylist(true)}
          className="zen-add-square ml-[0.75rem] flex h-[2.875rem] w-[2.875rem] shrink-0 items-center justify-center text-[#D4AF37]"
        >
          <ZenRefreshIcon className={`h-[1.375rem] w-[1.375rem] ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <ZenProgressBar active={loading} className="mb-[0.375rem]" />

      <div ref={scrollRef} className="zen-scroll min-h-0 flex-1 px-[0.375rem] pb-[1.5rem] pt-[0.375rem]">
        {error && (
          <div className="mb-[0.875rem] rounded-[0.75rem] border border-[#E05353]/40 bg-[#2D1818] px-[1rem] py-[0.75rem] text-[0.8125rem] text-[#F4B4B4]">
            {error}
          </div>
        )}

        {loading && entries.length === 0 ? (
          <ZenSkeletonCards
            count={activeGroup === null ? 8 : 12}
            columnsClass={activeGroup === null ? 'grid-cols-2' : 'grid-cols-3'}
            heightClass={activeGroup === null ? 'h-[3.75rem]' : 'h-[4.25rem]'}
            gapClass={activeGroup === null ? 'gap-[0.625rem]' : 'gap-[0.5rem]'}
            label="Loading playlist"
          />
        ) : activeGroup === null ? (
          <VirtualGrid
            items={visibleGroupItems}
            rowHeightRem={3.75}
            gapRem={0.625}
            scrollContainerRef={scrollRef}
            getColumns={(_px, dp) => ((dp ?? 738) >= 520 ? 2 : 1)}
            getItemKey={(g) => g.key}
            getFocusKey={(g) => `m3ugrp:${g.key}`}
            initialFocusKey={recallFocus(`m3u:${playlist.id}:groups`)}
            renderItem={(g, idx) => (
              <GroupCard
                title={g.title}
                count={g.count}
                isAll={g.isAll}
                focusKey={`m3ugrp:${g.key}`}
                isDefault={idx === 0}
                onOpen={() => {
                  rememberFocus(`m3u:${playlist.id}:groups`, `m3ugrp:${g.key}`);
                  setActiveGroup(g.key);
                  waitAndFocus({ selector: 'main [data-focus-default="true"]' });
                }}
              />
            )}
          />
        ) : visibleEntries.length === 0 ? (
          <div className="flex h-[14rem] flex-col items-center justify-center text-center">
            <p className="font-display text-[1rem] font-bold text-[#F4F1EA]">No channels here</p>
          </div>
        ) : (
          <VirtualGrid
            items={visibleEntries}
            rowHeightRem={4.25}
            gapRem={0.5}
            scrollContainerRef={scrollRef}
            getColumns={(_px, dp) => ((dp ?? 738) >= 680 ? 3 : (dp ?? 738) >= 400 ? 2 : 1)}
            getItemKey={(entry) => entry.id}
            getFocusKey={(entry) => `m3uitem:${entry.id}`}
            initialFocusKey={recallFocus(`m3u:${playlist.id}:items:${activeGroup}`)}
            renderItem={(entry, idx) => {
              const item = entryToMediaItem(playlist.id, entry);
              return (
                <M3uChannelCard
                  item={item}
                  isFav={favItemIds.has(item.id)}
                  focusKey={`m3uitem:${item.id}`}
                  isDefault={idx === 0}
                  onOpen={() => {
                    rememberFocus(`m3u:${playlist.id}:items:${activeGroup}`, `m3uitem:${item.id}`);
                    onPlayItem(
                      item,
                      visibleEntries.slice(Math.max(0, idx - 50), idx + 150).map((e) => entryToMediaItem(playlist.id, e))
                    );
                  }}
                  onLongPress={() => onToggleFavorite(item)}
                />
              );
            }}
          />
        )}
      </div>
    </div>
  );
};
