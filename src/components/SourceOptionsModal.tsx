import React, { useEffect } from 'react';
import { KeyRound } from 'lucide-react';
import { focusFirstInScope } from '../lib/dpad';
import { ZenDialog, ZenDialogFooter, ZenDialogMenuOption } from './ZenDialog';
import { ZenChangeUrlPngIcon, ZenDeleteIcon, ZenEditIcon } from './ZenIcons';

interface SourceOptionsModalProps {
  open: boolean;
  sourceName: string;
  sourceTypeLabel: string;
  isPortal?: boolean;
  allowSubtitleWrap?: boolean;
  onRename: () => void;
  onEdit: () => void;
  onEditUrl?: () => void;
  onEditMac?: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export const SourceOptionsModal: React.FC<SourceOptionsModalProps> = ({
  open,
  sourceName,
  sourceTypeLabel,
  isPortal = true,
  allowSubtitleWrap = false,
  onRename,
  onEdit,
  onEditUrl,
  onEditMac,
  onDelete,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => focusFirstInScope('[data-modal-initial="true"]'), 40);
    return () => window.clearTimeout(id);
  }, [open]);

  return (
    <ZenDialog
      open={open}
      title={sourceName}
      subtitle={sourceTypeLabel}
      allowSubtitleWrap={allowSubtitleWrap}
      maxWidthClass="max-w-[30rem]"
      onClose={onClose}
    >
      <div className="space-y-[0.5rem]">
        <ZenDialogMenuOption
          label={isPortal ? 'Rename portal' : 'Rename playlist'}
          icon={<ZenEditIcon className="h-[1.125rem] w-[1.125rem]" />}
          onClick={onRename}
          initialFocus
        />
        <ZenDialogMenuOption
          label={isPortal ? 'Change portal URL' : 'Change playlist URL'}
          icon={<ZenChangeUrlPngIcon className="h-[1.125rem] w-[1.125rem]" />}
          onClick={isPortal && onEditUrl ? onEditUrl : onEdit}
        />
        {isPortal && (
          <ZenDialogMenuOption
            label="Change MAC address"
            icon={<KeyRound className="h-[1.125rem] w-[1.125rem]" />}
            onClick={onEditMac || onEdit}
          />
        )}
        <ZenDialogMenuOption
          label={isPortal ? 'Delete portal' : 'Delete playlist'}
          icon={<ZenDeleteIcon className="h-[1.125rem] w-[1.125rem]" />}
          onClick={onDelete}
          danger
        />
      </div>

      <ZenDialogFooter onCancel={onClose} />
    </ZenDialog>
  );
};
