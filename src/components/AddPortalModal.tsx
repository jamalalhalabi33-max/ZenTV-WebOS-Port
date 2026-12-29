import React, { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { ZenInlineDots } from './ZenLoading';
import type { StalkerPortal } from '../types';
import { connectPortal } from '../lib/api';
import { focusFirstInScope } from '../lib/dpad';
import { ZenDialog } from './ZenDialog';

interface AddPortalModalProps {
  open: boolean;
  editingPortal?: StalkerPortal | null;
  initialFocusField?: 'url' | 'mac';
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
  initialFocusField = 'url',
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
      setError('Enter a valid portal URL.');
      return;
    }
    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(cleanMac)) {
      setError('Enter a valid MAC address (e.g. 00:1A:79:11:22:33).');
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
      <form onSubmit={handleSubmit} className="space-y-[0.875rem]">
        <div>
          <label className="mb-[0.375rem] block text-[0.8125rem] font-bold text-[#9E9B93]">
            Portal URL
          </label>
          <input
            type="text"
            value={portalUrl}
            onChange={(e) => setPortalUrl(e.target.value)}
            placeholder="http://example.com:8080/c/"
            data-focusable="true"
            data-modal-initial={initialFocusField === 'url' ? 'true' : undefined}
            className="h-[2.875rem] w-full rounded-[0.625rem] border border-[#3A352D] bg-[#131210] px-[0.875rem] text-[0.875rem] text-[#F4F1EA] placeholder-[#68655E]"
          />
        </div>

        <div className="flex items-start">
          <div className="mr-[0.375rem] w-1/2 flex-1">
            <label className="mb-[0.375rem] block text-[0.8125rem] font-bold text-[#9E9B93]">
              MAC Address
            </label>
            <input
              type="text"
              value={macAddress}
              onChange={(e) => setMacAddress(formatMacInput(e.target.value))}
              placeholder="00:1A:79:XX:XX:XX"
              data-focusable="true"
              data-modal-initial={initialFocusField === 'mac' ? 'true' : undefined}
              className="h-[2.875rem] w-full rounded-[0.625rem] border border-[#3A352D] bg-[#131210] px-[0.875rem] font-mono text-[0.875rem] tracking-wide text-[#F4F1EA] placeholder-[#68655E]"
            />
          </div>
          <div className="ml-[0.375rem] w-1/2 flex-1">
            <label className="mb-[0.375rem] block text-[0.8125rem] font-bold text-[#9E9B93]">
              Portal Name (Optional)
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="My Portal"
              data-focusable="true"
              className="h-[2.875rem] w-full rounded-[0.625rem] border border-[#3A352D] bg-[#131210] px-[0.875rem] text-[0.875rem] text-[#F4F1EA] placeholder-[#68655E]"
            />
          </div>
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
            disabled={testing}
            onClick={onClose}
            className="zen-btn-secondary h-[2.75rem] min-w-[6.25rem] px-[1.25rem] text-[0.875rem] font-bold disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-focusable="true"
            data-focus-scale="subtle"
            disabled={testing}
            className="zen-btn-primary ml-[0.625rem] flex h-[2.75rem] min-w-[7.5rem] items-center justify-center px-[1.25rem] text-[0.875rem] font-bold disabled:opacity-60"
          >
            {testing && <ZenInlineDots className="mr-[0.5rem]" />}
            {testing ? 'Connecting' : editingPortal ? 'Save' : 'Add Portal'}
          </button>
        </div>
      </form>
    </ZenDialog>
  );
};
