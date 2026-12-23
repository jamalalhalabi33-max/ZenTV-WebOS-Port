import React, { useEffect } from 'react';
import { ListVideo, Server } from 'lucide-react';
import { focusFirstInScope } from '../lib/dpad';
import { ZenDialog, ZenDialogFooter } from './ZenDialog';

interface AddSourceTypeModalProps {
  open: boolean;
  onChoosePortal: () => void;
  onChoosePlaylist: () => void;
  onClose: () => void;
}

export const AddSourceTypeModal: React.FC<AddSourceTypeModalProps> = ({
  open,
  onChoosePortal,
  onChoosePlaylist,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => focusFirstInScope('[data-modal-initial="true"]'), 40);
    return () => window.clearTimeout(id);
  }, [open]);

  return (
    <ZenDialog open={open} title="Add Source" maxWidthClass="max-w-[500px]" onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          data-focusable="true"
          data-modal-initial="true"
          data-focus-scale="subtle"
          onClick={onChoosePortal}
          className="flex min-h-[108px] flex-col items-start justify-between rounded-xl border border-[#3A352D] bg-[#201E1A] p-4 text-left hover:border-[#D4AF37]"
        >
          <span className="zen-icon-chip flex h-9 w-9 items-center justify-center text-[#D4AF37]">
            <Server className="h-4.5 w-4.5 h-[18px] w-[18px]" strokeWidth={2} />
          </span>
          <div className="mt-3">
            <div className="text-[15px] font-bold text-[#F4F1EA]">Stalker Portal</div>
            <div className="mt-0.5 text-[11.5px] text-[#9E9B93]">Portal URL &amp; MAC</div>
          </div>
        </button>

        <button
          type="button"
          data-focusable="true"
          data-focus-scale="subtle"
          onClick={onChoosePlaylist}
          className="flex min-h-[108px] flex-col items-start justify-between rounded-xl border border-[#3A352D] bg-[#201E1A] p-4 text-left hover:border-[#D4AF37]"
        >
          <span className="zen-icon-chip flex h-9 w-9 items-center justify-center text-[#D4AF37]">
            <ListVideo className="h-[18px] w-[18px]" strokeWidth={2} />
          </span>
          <div className="mt-3">
            <div className="text-[15px] font-bold text-[#F4F1EA]">M3U Playlist</div>
            <div className="mt-0.5 text-[11.5px] text-[#9E9B93]">IPTV .m3u / .m3u8 URL</div>
          </div>
        </button>
      </div>

      <ZenDialogFooter onCancel={onClose} />
    </ZenDialog>
  );
};
