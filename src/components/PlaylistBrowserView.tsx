import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Folder, Loader2, RefreshCw, Star, Tv } from 'lucide-react';
import type { M3uPlaylist, StalkerFavorite, StalkerMediaItem } from '../types';
import { fetchM3uPlaylistText, getProxiedImageUrl } from '../lib/api';
import { recallFocus, rememberFocus, waitAndFocus } from '../lib/dpad';
import { parseM3uPlaylist, type M3uEntry } from '../lib/m3uParser';
import { filterAndRank } from '../lib/searchMatcher';
import { useLongPress } from '../hooks/useLongPress';
import { MediaImage } from './MediaImage';
import { VirtualGrid } from './VirtualGrid';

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
    className={`flex h-[4.75rem] w-full items-center gap-3.5 rounded-[18px] border px-4 py-3 text-left ${
      isAll ? 'zen-cat-all' : 'border-[#2C2C2C] bg-[#1E1E1E]'
    }`}
  >
    <div
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
        isAll ? 'bg-[#141311]/55 text-[#FFE88A]' : 'bg-[#141311] text-[#D4AF37]'
      }`}
    >
      {isAll ? <Tv className="h-4 w-4" strokeWidth={2} /> : <Folder className="h-4 w-4" />}
    </div>
    <div className="min-w-0 flex-1">
      <div
        className={`font-arabic truncate text-sm font-bold ${
          isAll ? 'text-[#FFF7DE]' : 'text-[#F4F1EA]'
        }`}
      >
        {title}
      </div>
      <div
        className={`mt-0.5 text-[11px] tabular-nums ${
          isAll ? 'text-[#F4E3AE]' : 'text-[#9E9B93]'
        }`}
      >
        {count.toLocaleString()} channels
      </div>
    </div>
  </button>
));

const M3uChannelCard: React.FC<{
  item: StalkerMediaItem;
  imgUrl: string | null;
  isFav: boolean;
  focusKey: string;
  isDefault: boolean;
  onOpen: () => void;
  onLongPress: () => void;
}> = React.memo(({ item, imgUrl, isFav, focusKey, isDefault, onOpen, onLongPress }) => {
  const handlers = useLongPress(onOpen, onLongPress);
  return (
    <button
      type="button"
      data-focusable="true"
      data-focus-key={focusKey}
      data-focus-default={isDefault ? 'true' : undefined}
      data-card-variant={isFav ? 'gold' : undefined}
      {...handlers}
      className={`relative flex h-[12.25rem] w-full flex-col rounded-[20px] border p-3.5 text-left ${
        isFav ? 'border-[#5C4A21] bg-[#1E1E1E]' : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      <div className="mb-2.5 flex h-24 w-full shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#141311] p-3">
        <MediaImage src={imgUrl} alt={item.name} mediaType="itv" fit="contain" />
      </div>
      <div className="font-arabic line-clamp-2 min-h-[2.4rem] text-center text-sm font-bold leading-snug text-[#F4F1EA]">
        {item.name}
      </div>
      <div className="mt-auto truncate pt-1 text-center text-[11px] text-[#7A7872]">
        {item.categoryId || 'Live TV'}
      </div>
      {isFav && (
        <span
          aria-hidden="true"
          className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded-full bg-[#121212]/85"
        >
          <Star className="h-3.5 w-3.5 fill-[#D4AF37] text-[#D4AF37]" />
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

  const isFavItem = useCallback(
    (item: StalkerMediaItem) =>
      favorites.some((f) => f.portalId === playlist.id && f.item.id === item.id),
    [favorites, playlist.id]
  );

  const groupCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of entries) {
      map.set(e.groupTitle, (map.get(e.groupTitle) || 0) + 1);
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

  // Filter raw M3uEntry objects FIRST (avoids allocating 100k StalkerMediaItem wrappers on every search!)
  const visibleEntries = useMemo(() => {
    const base =
      activeGroup && activeGroup !== '*'
        ? entries.filter((e) => e.groupTitle === activeGroup)
        : entries;
    return filterAndRank(base, searchQuery, (e) => e.name);
  }, [entries, activeGroup, searchQuery]);

  const heading = activeGroup === null ? playlist.name : activeGroup === '*' ? 'All Channels' : activeGroup;

  return (
    <div className="zen-fade-in flex h-full flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#2B2823] px-8 py-5">
        <div className="flex min-w-0 items-center gap-4">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={handleHeaderBack}
            aria-label="Back"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#2C2C2C] bg-[#1C1A17] text-[#F4F1EA]"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-arabic truncate font-display text-2xl font-bold text-[#F4F1EA]">
              {heading}
            </h1>
            <div className="mt-0.5 flex items-center gap-2 text-xs text-[#9E9B93]">
              <span>M3U Playlist</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {activeGroup === null ? `${groups.length.toLocaleString()} groups` : `${visibleEntries.length.toLocaleString()} channels`}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          data-focusable="true"
          data-focus-scale="subtle"
          onClick={() => void loadPlaylist(true)}
          className="flex shrink-0 items-center gap-2 rounded-xl border border-[#2C2C2C] bg-[#1C1A17] px-4 py-2.5 text-sm font-medium text-[#F4F1EA]"
        >
          <RefreshCw className={`h-4 w-4 text-[#D4AF37] ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div ref={scrollRef} className="zen-scroll flex-1 px-8 py-6">
        {error && (
          <div className="mb-6 rounded-2xl border border-[#E05353]/40 bg-[#2D1818] px-5 py-4 text-sm text-[#F4B4B4]">
            {error}
          </div>
        )}

        {loading && entries.length === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center gap-3 text-[#9E9B93]">
            <Loader2 className="h-8 w-8 animate-spin text-[#D4AF37]" />
            <span className="text-sm">Loading playlist…</span>
          </div>
        ) : activeGroup === null ? (
          <VirtualGrid
            items={visibleGroupItems}
            rowHeightRem={4.75}
            gapRem={0.875}
            scrollContainerRef={scrollRef}
            getColumns={(w) => (w >= 1150 ? 4 : w >= 800 ? 3 : w >= 520 ? 2 : 1)}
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
          <div className="flex h-56 flex-col items-center justify-center rounded-2xl border border-[#2B2823] bg-[#1C1A17] text-center">
            <p className="text-base font-semibold text-[#F4F1EA]">No channels found</p>
          </div>
        ) : (
          <VirtualGrid
            items={visibleEntries}
            rowHeightRem={12.25}
            gapRem={1}
            scrollContainerRef={scrollRef}
            getColumns={(w) => (w >= 1200 ? 5 : w >= 900 ? 4 : w >= 640 ? 3 : 2)}
            getItemKey={(entry) => entry.id}
            renderItem={(entry, idx) => {
              const item = entryToMediaItem(playlist.id, entry);
              return (
                <M3uChannelCard
                  item={item}
                  imgUrl={getProxiedImageUrl(item.logoUrl)}
                  isFav={isFavItem(item)}
                  focusKey={`m3uitem:${item.id}`}
                  isDefault={idx === 0}
                  onOpen={() =>
                    onPlayItem(
                      item,
                      visibleEntries.slice(Math.max(0, idx - 50), idx + 150).map((e) => entryToMediaItem(playlist.id, e))
                    )
                  }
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
