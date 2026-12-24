import React, { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { ZenInlineDots } from './ZenLoading';
import type { M3uPlaylist } from '../types';
import { fetchM3uPlaylistText } from '../lib/api';
import { focusFirstInScope } from '../lib/dpad';
import { parseM3uPlaylist } from '../lib/m3uParser';
import { ZenDialog } from './ZenDialog';

interface AddPlaylistModalProps {
  open: boolean;
  editingPlaylist?: M3uPlaylist | null;
  onClose: () => void;
  onSave: (playlist: M3uPlaylist) => void;
}

function makePlaylistId(): string {
  return `m3u_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export const AddPlaylistModal: React.FC<AddPlaylistModalProps> = ({
  open,
  editingPlaylist,
  onClose,
  onSave,
}) => {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingPlaylist) {
      setUrl(editingPlaylist.url);
      setName(editingPlaylist.name);
    } else {
      setUrl('');
      setName('');
    }
    setLoading(false);
    setError(null);
    const id = window.setTimeout(() => focusFirstInScope('[data-modal-initial="true"]'), 40);
    return () => window.clearTimeout(id);
  }, [open, editingPlaylist]);

  const deriveNameFromUrl = (raw: string) => {
    try {
      const u = new URL(raw);
      return u.hostname.replace(/^www\./i, '');
    } catch {
      return 'M3U Playlist';
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    const cleanUrl = url.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      setError('Enter a valid http:// or https:// M3U URL.');
      return;
    }

    setLoading(true);
    try {
      const text = await fetchM3uPlaylistText(cleanUrl);
      const parsed = parseM3uPlaylist(text);
      if (parsed.entries.length === 0) {
        setError('No playable streams found in this playlist.');
        setLoading(false);
        return;
      }
      onSave({
        id: editingPlaylist?.id || makePlaylistId(),
        name: name.trim() || deriveNameFromUrl(cleanUrl),
        url: cleanUrl,
        channelCount: parsed.entries.length,
        createdAt: editingPlaylist?.createdAt || Date.now(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch playlist.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ZenDialog
      open={open}
      title={editingPlaylist ? 'Edit M3U Playlist' : 'Add M3U Playlist'}
      maxWidthClass="max-w-[31rem]"
      disableBackdropClose={loading}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-[0.875rem]">
        <div>
          <label className="mb-[0.375rem] block text-[0.8125rem] font-bold text-[#9E9B93]">
            Playlist URL (.m3u / .m3u8)
          </label>
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/playlist.m3u"
            data-focusable="true"
            data-modal-initial="true"
            className="h-[2.875rem] w-full rounded-[0.625rem] border border-[#3A352D] bg-[#131210] px-[0.875rem] text-[0.875rem] text-[#F4F1EA] placeholder-[#68655E]"
          />
        </div>

        <div>
          <label className="mb-[0.375rem] block text-[0.8125rem] font-bold text-[#9E9B93]">
            Playlist Name (Optional)
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="My IPTV Playlist"
            data-focusable="true"
            className="h-[2.875rem] w-full rounded-[0.625rem] border border-[#3A352D] bg-[#131210] px-[0.875rem] text-[0.875rem] text-[#F4F1EA] placeholder-[#68655E]"
          />
        </div>

        {error && (
          <div className="flex items-start rounded-[0.625rem] border border-[#E05353]/40 bg-[#2D1818] px-[0.875rem] py-[0.625rem] text-[0.8125rem] text-[#F4B4B4]">
            <AlertCircle className="mr-[0.625rem] mt-[0.125rem] h-[1rem] w-[1rem] shrink-0 text-[#E05353]" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-end pt-[0.5rem]">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            disabled={loading}
            onClick={onClose}
            className="zen-btn-secondary h-[2.75rem] min-w-[6.25rem] px-[1.25rem] text-[0.875rem] font-bold disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-focusable="true"
            data-focus-scale="subtle"
            disabled={loading}
            className="zen-btn-primary ml-[0.625rem] flex h-[2.75rem] min-w-[7.5rem] items-center justify-center px-[1.25rem] text-[0.875rem] font-bold disabled:opacity-60"
          >
            {loading && <ZenInlineDots className="mr-[0.5rem]" />}
            {loading ? 'Loading' : editingPlaylist ? 'Save' : 'Add Playlist'}
          </button>
        </div>
      </form>
    </ZenDialog>
  );
};
