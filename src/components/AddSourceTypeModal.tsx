import React, { useEffect } from 'react';
import { focusFirstInScope } from '../lib/dpad';
import { ZenDialog } from './ZenDialog';
import { ZenPlaylistsPngIcon, ZenStalkerIcon } from './ZenIcons';

interface AddSourceTypeModalProps {
  open: boolean;
  onChoosePortal: () => void;
  onChoosePlaylist: () => void;
  onClose: () => void;
}

/**
 * 1:1 dialog_add_source_type.xml:
 * Title: "Add Source" (19sp Unbounded gold),
 * Two horizontal cards side-by-side (56dp = 3.5rem tall, 11dp = 0.6875rem radius, 32dp = 2rem icon box),
 * No bottom Cancel button — tap outside or press Back to dismiss.
 */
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
    <ZenDialog open={open} title="Add Source" maxWidthClass="max-w-[31.25rem]" onClose={onClose}>
      <div className="flex items-stretch">
        <button
          type="button"
          data-focusable="true"
          data-modal-initial="true"
          data-focus-default="true"
          data-focus-scale="subtle"
          onClick={onChoosePlaylist}
          className="zen-dialog-row mr-[0.25rem] flex h-[3.5rem] w-1/2 flex-1 items-center px-[0.75rem] text-left"
        >
          <span className="zen-icon-chip flex h-[2rem] w-[2rem] shrink-0 items-center justify-center p-[0.4375rem] text-[#D4AF37]">
            <ZenPlaylistsPngIcon className="h-full w-full" />
          </span>
          <span className="ml-[0.6875rem] min-w-0 flex-1 truncate text-[0.90625rem] font-bold text-[#F4F1EA]">
            M3U Playlist
          </span>
        </button>

        <button
          type="button"
          data-focusable="true"
          data-focus-scale="subtle"
          onClick={onChoosePortal}
          className="zen-dialog-row ml-[0.25rem] flex h-[3.5rem] w-1/2 flex-1 items-center px-[0.75rem] text-left"
        >
          <span className="zen-icon-chip flex h-[2rem] w-[2rem] shrink-0 items-center justify-center p-[0.4375rem] text-[#D4AF37]">
            <ZenStalkerIcon className="h-full w-full" />
          </span>
          <span className="ml-[0.6875rem] min-w-0 flex-1 truncate text-[0.90625rem] font-bold text-[#F4F1EA]">
            Stalker Portal
          </span>
        </button>
      </div>
    </ZenDialog>
  );
};
