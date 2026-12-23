import React, { useEffect, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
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
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label className="mb-1.5 block text-[0.68rem] font-semibold text-[#D5D1C8]">
            Playlist URL (.m3u / .m3u8)
          </label>
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/playlist.m3u"
            data-focusable="true"
            data-modal-initial="true"
            className="h-[2.6rem] w-full rounded-[0.6rem] border border-[#3A352D] bg-[#131210] px-3.5 text-[0.76rem] text-[#F4F1EA] placeholder-[#68655E]"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-[0.68rem] font-semibold text-[#D5D1C8]">
            Playlist Name (Optional)
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="My IPTV Playlist"
            data-focusable="true"
            className="h-[2.6rem] w-full rounded-[0.6rem] border border-[#3A352D] bg-[#131210] px-3.5 text-[0.76rem] text-[#F4F1EA] placeholder-[#68655E]"
          />
        </div>

        {error && (
          <div className="flex items-start gap-2.5 rounded-[0.6rem] border border-[#E05353]/40 bg-[#2D1818] px-3.5 py-2.5 text-[0.7rem] text-[#F4B4B4]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#E05353]" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            disabled={loading}
            onClick={onClose}
            className="min-w-[6rem] rounded-[0.6rem] border border-[#3A352D] bg-[#25231F] px-5 py-2.5 text-[0.76rem] font-semibold text-[#F4F1EA] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-focusable="true"
            data-focus-scale="subtle"
            disabled={loading}
            className="flex min-w-[7rem] items-center justify-center gap-2 rounded-[0.6rem] border border-[#D4AF37] bg-[#D4AF37] px-5 py-2.5 text-[0.76rem] font-bold text-[#121212] disabled:opacity-60"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {loading ? 'Loading…' : editingPlaylist ? 'Save Changes' : 'Add Playlist'}
          </button>
        </div>
      </form>
    </ZenDialog>
  );
};
