import React, { useEffect } from 'react';
import { Pencil, Settings2, Trash2 } from 'lucide-react';
import { focusFirstInScope } from '../lib/dpad';
import { ZenDialog, ZenDialogFooter, ZenDialogMenuOption } from './ZenDialog';

interface SourceOptionsModalProps {
  open: boolean;
  sourceName: string;
  sourceTypeLabel: string;
  onRename: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export const SourceOptionsModal: React.FC<SourceOptionsModalProps> = ({
  open,
  sourceName,
  sourceTypeLabel,
  onRename,
  onEdit,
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
      maxWidthClass="max-w-[29rem]"
      onClose={onClose}
    >
      <div className="grid grid-cols-2 gap-2.5">
        <ZenDialogMenuOption
          label="Rename"
          icon={<Pencil className="h-[0.95rem] w-[0.95rem]" />}
          onClick={onRename}
          initialFocus
        />
        <ZenDialogMenuOption
          label="Edit URL & details"
          icon={<Settings2 className="h-[0.95rem] w-[0.95rem]" />}
          onClick={onEdit}
        />
        <ZenDialogMenuOption
          label="Remove source"
          icon={<Trash2 className="h-[0.95rem] w-[0.95rem]" />}
          onClick={onDelete}
          danger
          fullWidth
        />
      </div>

      <ZenDialogFooter onCancel={onClose} />
    </ZenDialog>
  );
};
