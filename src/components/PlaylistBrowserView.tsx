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
    className={`flex h-[4.6rem] w-full items-center gap-3 rounded-[0.9rem] border px-3.5 py-3 text-left ${
      isAll ? 'zen-cat-all' : 'border-[#2C2C2C] bg-[#1E1E1E]'
    }`}
  >
    <div
      className={`flex h-[2.25rem] w-[2.25rem] shrink-0 items-center justify-center rounded-[0.55rem] ${
        isAll ? 'bg-[#141311]/55 text-[#FFE88A]' : 'bg-[#141311] text-[#D4AF37]'
      }`}
    >
      {isAll ? <Tv className="h-[1rem] w-[1rem]" strokeWidth={2} /> : <Folder className="h-[1rem] w-[1rem]" />}
    </div>
    <div className="min-w-0 flex-1">
      <div
        className={`font-arabic truncate text-[0.78rem] font-bold ${
          isAll ? 'text-[#FFF7DE]' : 'text-[#F4F1EA]'
        }`}
      >
        {title}
      </div>
      <div
        className={`mt-0.5 text-[0.62rem] tabular-nums ${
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
      className={`relative flex h-[11.75rem] w-full flex-col rounded-[0.95rem] border p-3 text-left ${
        isFav ? 'border-[#5C4A21] bg-[#1E1E1E]' : 'border-[#2C2C2C] bg-[#1E1E1E]'
      }`}
    >
      <div className="mb-2.5 flex h-[5.75rem] w-full shrink-0 items-center justify-center overflow-hidden rounded-[0.75rem] bg-[#141311] p-2.5">
        <MediaImage src={imgUrl} alt={item.name} mediaType="itv" fit="contain" />
      </div>
      <div className="font-arabic line-clamp-2 min-h-[2.15rem] text-center text-[0.76rem] font-bold leading-snug text-[#F4F1EA]">
        {item.name}
      </div>
      <div className="mt-auto truncate pt-1 text-center text-[0.62rem] text-[#7A7872]">
        {item.categoryId || 'Live TV'}
      </div>
      {isFav && (
        <span
          aria-hidden="true"
          className="absolute right-2.5 top-2.5 flex h-[1.45rem] w-[1.45rem] items-center justify-center rounded-full bg-[#121212]/85"
        >
          <Star className="h-[0.8rem] w-[0.8rem] fill-[#D4AF37] text-[#D4AF37]" />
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
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[#2B2823] px-8 py-4">
        <div className="flex min-w-0 items-center gap-3.5">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            onClick={handleHeaderBack}
            aria-label="Back"
            className="flex h-[2.6rem] w-[2.6rem] shrink-0 items-center justify-center rounded-[0.75rem] border border-[#2C2C2C] bg-[#1C1A17] text-[#F4F1EA]"
          >
            <ArrowLeft className="h-[1.15rem] w-[1.15rem]" />
          </button>
          <div className="min-w-0">
            <h1 className="font-arabic truncate font-display text-[1.35rem] font-bold text-[#F4F1EA]">
              {heading}
            </h1>
            <div className="mt-0.5 flex items-center gap-2 text-[0.68rem] text-[#9E9B93]">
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
          className="flex h-[2.55rem] shrink-0 items-center gap-2 rounded-[0.75rem] border border-[#2C2C2C] bg-[#1C1A17] px-4 text-[0.78rem] font-semibold text-[#F4F1EA]"
        >
          <RefreshCw className={`h-[0.95rem] w-[0.95rem] text-[#D4AF37] ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div ref={scrollRef} className="zen-scroll min-h-0 flex-1 px-8 py-5">
        {error && (
          <div className="mb-5 rounded-[0.9rem] border border-[#E05353]/40 bg-[#2D1818] px-5 py-4 text-[0.78rem] text-[#F4B4B4]">
            {error}
          </div>
        )}

        {loading && entries.length === 0 ? (
          <div className="flex h-[15rem] flex-col items-center justify-center gap-3 text-[#9E9B93]">
            <Loader2 className="h-[2rem] w-[2rem] animate-spin text-[#D4AF37]" />
            <span className="text-[0.82rem]">Loading playlist…</span>
          </div>
        ) : activeGroup === null ? (
          <VirtualGrid
            items={visibleGroupItems}
            rowHeightRem={4.6}
            gapRem={0.85}
            scrollContainerRef={scrollRef}
            getColumns={(w) => (w >= 980 ? 3 : w >= 620 ? 2 : 1)}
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
          <div className="flex h-[14rem] flex-col items-center justify-center rounded-[1rem] border border-[#2B2823] bg-[#1C1A17] text-center">
            <p className="text-[0.95rem] font-semibold text-[#F4F1EA]">No channels found</p>
          </div>
        ) : (
          <VirtualGrid
            items={visibleEntries}
            rowHeightRem={11.75}
            gapRem={0.95}
            scrollContainerRef={scrollRef}
            getColumns={(w) => (w >= 980 ? 4 : w >= 700 ? 3 : 2)}
            getItemKey={(entry) => entry.id}
            getFocusKey={(entry) => `m3uitem:${entry.id}`}
            initialFocusKey={recallFocus(`m3u:${playlist.id}:items:${activeGroup}`)}
            renderItem={(entry, idx) => {
              const item = entryToMediaItem(playlist.id, entry);
              return (
                <M3uChannelCard
                  item={item}
                  imgUrl={getProxiedImageUrl(item.logoUrl)}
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
