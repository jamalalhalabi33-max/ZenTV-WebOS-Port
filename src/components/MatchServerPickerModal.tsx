import React, { useEffect } from 'react';
import type { ResolvedBeinServer } from '../types';
import { focusFirstInScope } from '../lib/dpad';
import { ZenDialog, ZenDialogFooter, ZenDialogMenuOption } from './ZenDialog';
import { ZenStalkerLiveIcon } from './ZenIcons';

interface MatchServerPickerModalProps {
  open: boolean;
  channelNumber: number | null;
  servers: ResolvedBeinServer[];
  onSelect: (server: ResolvedBeinServer) => void;
  onClose: () => void;
}

/**
 * 1:1 LG webOS port of Android ZenTV's MatchServerPickerDialog.kt.
 * Shown when multiple favorite beIN SPORTS categories match the same channel number.
 */
export const MatchServerPickerModal: React.FC<MatchServerPickerModalProps> = ({
  open,
  channelNumber,
  servers,
  onSelect,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => focusFirstInScope('[data-modal-initial="true"]'), 40);
    return () => window.clearTimeout(id);
  }, [open]);

  const title = channelNumber ? `beIN SPORTS ${channelNumber}` : 'beIN SPORTS';
  const subtitle = `Choose a server (${servers.length} available)`;

  return (
    <ZenDialog
      open={open}
      title={title}
      subtitle={subtitle}
      maxWidthClass="max-w-[30rem]"
      onClose={onClose}
    >
      <div className="zen-scroll max-h-[18rem] space-y-[0.5rem] px-[0.125rem] py-[0.125rem]">
        {servers.map((server, idx) => (
          <ZenDialogMenuOption
            key={server.id}
            label={server.label}
            icon={<ZenStalkerLiveIcon className="h-[1.125rem] w-[1.125rem]" />}
            onClick={() => onSelect(server)}
            initialFocus={idx === 0}
          />
        ))}
      </div>

      <ZenDialogFooter onCancel={onClose} />
    </ZenDialog>
  );
};
