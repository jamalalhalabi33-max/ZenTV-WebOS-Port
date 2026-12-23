import React, { useEffect, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import type { StalkerPortal } from '../types';
import { connectPortal } from '../lib/api';
import { focusFirstInScope } from '../lib/dpad';
import { ZenDialog } from './ZenDialog';

interface AddPortalModalProps {
  open: boolean;
  editingPortal?: StalkerPortal | null;
  onClose: () => void;
  onSave: (portal: StalkerPortal) => void;
}

function formatMacInput(raw: string): string {
  const hex = raw.replace(/[^0-9a-fA-F]/g, '').toUpperCase().slice(0, 12);
  const groups = hex.match(/.{1,2}/g) || [];
  return groups.join(':');
}

function makePortalId(): string {
  return `portal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export const AddPortalModal: React.FC<AddPortalModalProps> = ({
  open,
  editingPortal,
  onClose,
  onSave,
}) => {
  const [portalUrl, setPortalUrl] = useState('');
  const [macAddress, setMacAddress] = useState('00:1A:79:');
  const [name, setName] = useState('');
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingPortal) {
      setPortalUrl(editingPortal.portalUrl);
      setMacAddress(editingPortal.macAddress);
      setName(editingPortal.name);
    } else {
      setPortalUrl('');
      setMacAddress('00:1A:79:');
      setName('');
    }
    setError(null);
    setTesting(false);
    const id = window.setTimeout(() => focusFirstInScope('[data-modal-initial="true"]'), 40);
    return () => window.clearTimeout(id);
  }, [open, editingPortal]);

  const deriveNameFromUrl = (url: string) => {
    try {
      const normalized = /^https?:\/\//i.test(url) ? url : `http://${url}`;
      const u = new URL(normalized);
      return u.hostname.replace(/^www\./i, '');
    } catch {
      return 'Stalker Portal';
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);

    const cleanUrl = portalUrl.trim();
    const cleanMac = macAddress.trim().toUpperCase();
    if (!cleanUrl) {
      setError('Portal URL required.');
      return;
    }
    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(cleanMac)) {
      setError('Invalid MAC address.');
      return;
    }

    const normalizedUrl = /^https?:\/\//i.test(cleanUrl) ? cleanUrl : `http://${cleanUrl}`;
    const basePortal: StalkerPortal = {
      id: editingPortal?.id || makePortalId(),
      name: name.trim() || deriveNameFromUrl(normalizedUrl),
      portalUrl: normalizedUrl,
      endpointUrl: editingPortal?.portalUrl === normalizedUrl ? editingPortal.endpointUrl : null,
      macAddress: cleanMac,
      serialNumber: editingPortal?.macAddress === cleanMac ? editingPortal.serialNumber : '',
      deviceId: editingPortal?.macAddress === cleanMac ? editingPortal.deviceId : '',
      lastToken: editingPortal?.macAddress === cleanMac ? editingPortal.lastToken : null,
      stbModel: editingPortal?.portalUrl === normalizedUrl ? editingPortal.stbModel : undefined,
      createdAt: editingPortal?.createdAt || Date.now(),
    };

    setTesting(true);
    try {
      const auth = await connectPortal(basePortal);
      onSave(auth.portal);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <ZenDialog
      open={open}
      title={editingPortal ? 'Edit Stalker Portal' : 'Add Stalker Portal'}
      maxWidthClass="max-w-[31rem]"
      disableBackdropClose={testing}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        {/* Row 1: Full-width Portal URL (1:1 Screenshot_20261221_172042_ZenTV) */}
        <div>
          <label className="mb-1.5 block text-[0.68rem] font-semibold text-[#D5D1C8]">
            Portal URL
          </label>
          <input
            type="text"
            value={portalUrl}
            onChange={(e) => setPortalUrl(e.target.value)}
            placeholder="http://portal.example.com/c/"
            data-focusable="true"
            data-modal-initial="true"
            className="h-[2.6rem] w-full rounded-[0.6rem] border border-[#3A352D] bg-[#131210] px-3.5 text-[0.76rem] text-[#F4F1EA] placeholder-[#68655E]"
          />
        </div>

        {/* Row 2: 2-column MAC Address (left) + Portal Name Optional (right) */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1.5 block text-[0.68rem] font-semibold text-[#D5D1C8]">
              MAC Address
            </label>
            <input
              type="text"
              value={macAddress}
              onChange={(e) => setMacAddress(formatMacInput(e.target.value))}
              placeholder="00:1A:79:XX:XX:XX"
              data-focusable="true"
              className="h-[2.6rem] w-full rounded-[0.6rem] border border-[#3A352D] bg-[#131210] px-3.5 font-mono text-[0.76rem] tracking-wide text-[#F4F1EA] placeholder-[#68655E]"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[0.68rem] font-semibold text-[#D5D1C8]">
              Portal Name (Optional)
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="My Portal"
              data-focusable="true"
              className="h-[2.6rem] w-full rounded-[0.6rem] border border-[#3A352D] bg-[#131210] px-3.5 text-[0.76rem] text-[#F4F1EA] placeholder-[#68655E]"
            />
          </div>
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
            disabled={testing}
            onClick={onClose}
            className="min-w-[6rem] rounded-[0.6rem] border border-[#3A352D] bg-[#25231F] px-5 py-2.5 text-[0.76rem] font-semibold text-[#F4F1EA] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-focusable="true"
            data-focus-scale="subtle"
            disabled={testing}
            className="flex min-w-[7rem] items-center justify-center gap-2 rounded-[0.6rem] border border-[#D4AF37] bg-[#D4AF37] px-5 py-2.5 text-[0.76rem] font-bold text-[#121212] disabled:opacity-60"
          >
            {testing && <Loader2 className="h-4 w-4 animate-spin" />}
            {testing ? 'Connecting…' : editingPortal ? 'Save Changes' : 'Add Portal'}
          </button>
        </div>
      </form>
    </ZenDialog>
  );
};
