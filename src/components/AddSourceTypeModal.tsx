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
    <ZenDialog open={open} title="Add Source" maxWidthClass="max-w-[29rem]" onClose={onClose}>
      <div className="grid grid-cols-2 gap-3.5">
        <button
          type="button"
          data-focusable="true"
          data-modal-initial="true"
          data-focus-scale="subtle"
          onClick={onChoosePortal}
          className="flex min-h-[6.5rem] flex-col items-start justify-between rounded-[0.85rem] border border-[#3A352D] bg-[#201E1A] p-4 text-left hover:border-[#D4AF37]"
        >
          <span className="zen-icon-chip flex h-[2.2rem] w-[2.2rem] items-center justify-center text-[#D4AF37]">
            <Server className="h-[1.05rem] w-[1.05rem]" strokeWidth={2} />
          </span>
          <div className="mt-3">
            <div className="text-[0.84rem] font-bold text-[#F4F1EA]">Stalker Portal</div>
            <div className="mt-0.5 text-[0.65rem] text-[#9E9B93]">Portal URL &amp; MAC</div>
          </div>
        </button>

        <button
          type="button"
          data-focusable="true"
          data-focus-scale="subtle"
          onClick={onChoosePlaylist}
          className="flex min-h-[6.5rem] flex-col items-start justify-between rounded-[0.85rem] border border-[#3A352D] bg-[#201E1A] p-4 text-left hover:border-[#D4AF37]"
        >
          <span className="zen-icon-chip flex h-[2.2rem] w-[2.2rem] items-center justify-center text-[#D4AF37]">
            <ListVideo className="h-[1.05rem] w-[1.05rem]" strokeWidth={2} />
          </span>
          <div className="mt-3">
            <div className="text-[0.84rem] font-bold text-[#F4F1EA]">M3U Playlist</div>
            <div className="mt-0.5 text-[0.65rem] text-[#9E9B93]">IPTV .m3u / .m3u8 URL</div>
          </div>
        </button>
      </div>

      <ZenDialogFooter onCancel={onClose} />
    </ZenDialog>
  );
};
