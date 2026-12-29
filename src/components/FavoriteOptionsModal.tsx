import React, { useEffect, useState } from 'react';
import { Check, EyeOff, Lock, Unlock } from 'lucide-react';
import type { FavoriteCategory, StalkerFavorite } from '../types';
import { focusFirstInScope } from '../lib/dpad';
import {
  DEFAULT_FAVORITE_COLOR,
  FAVORITE_COLOR_PRESETS,
  makeCustomColorKey,
  normalizeCustomHex,
  resolveFavoriteColorPreset,
} from '../lib/favoritePalette';
import {
  cleanStreamCommandPrefix,
  decodeCustomStreamUrl,
  isPlayableStreamUrl,
} from '../lib/stalkerCompat';
import { ZenDialog, ZenDialogFooter, ZenDialogMenuOption } from './ZenDialog';
import {
  ZenChangeUrlPngIcon,
  ZenCopyLinkPngIcon,
  ZenDeleteIcon,
  ZenImageEditPngIcon,
  ZenMoveCategoryPngIcon,
  ZenMoveOutPngIcon,
  ZenPalettePngIcon,
  ZenRenamePngIcon,
} from './ZenIcons';

interface RenameModalProps {
  open: boolean;
  title: string;
  initialValue: string;
  placeholder?: string;
  onSave: (newName: string) => void;
  onClose: () => void;
}

export const RenameModal: React.FC<RenameModalProps> = ({
  open,
  title,
  initialValue,
  placeholder = 'Enter name',
  onSave,
  onClose,
}) => {
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    if (!open) return;
    setValue(initialValue);
    const id = window.setTimeout(() => focusFirstInScope('[data-modal-initial="true"]'), 40);
    return () => window.clearTimeout(id);
  }, [open, initialValue]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    onSave(trimmed);
  };

  return (
    <ZenDialog open={open} title={title} maxWidthClass="max-w-[28.75rem]" onClose={onClose}>
      <form onSubmit={handleSubmit}>
        <label className="mb-[0.375rem] block text-[0.8125rem] font-bold text-[#9E9B93]">Name</label>
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          data-focusable="true"
          data-modal-initial="true"
          className="h-[2.875rem] w-full rounded-[0.625rem] border border-[#3A352D] bg-[#131210] px-[0.875rem] text-[0.875rem] text-[#F4F1EA] placeholder-[#68655E]"
        />
        <ZenDialogFooter
          confirmLabel="Save"
          confirmType="submit"
          confirmDisabled={!value.trim()}
          onCancel={onClose}
        />
      </form>
    </ZenDialog>
  );
};

interface ChangeImageModalProps {
  open: boolean;
  itemName: string;
  initialUrl: string;
  onSave: (url: string | null) => void;
  onClose: () => void;
}

export const ChangeImageModal: React.FC<ChangeImageModalProps> = ({
  open,
  itemName,
  initialUrl,
  onSave,
  onClose,
}) => {
  const [url, setUrl] = useState(initialUrl);
  const [previewFailed, setPreviewFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setUrl(initialUrl);
    setPreviewFailed(false);
    const id = window.setTimeout(() => focusFirstInScope('[data-modal-initial="true"]'), 40);
    return () => window.clearTimeout(id);
  }, [open, initialUrl]);

  useEffect(() => {
    setPreviewFailed(false);
  }, [url]);

  const trimmed = url.trim();
  const validPreview = /^https?:\/\//i.test(trimmed) && !previewFailed;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(trimmed || null);
  };

  return (
    <ZenDialog
      open={open}
      title="Change Channel Image"
      subtitle={itemName}
      maxWidthClass="max-w-[30rem]"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-[0.75rem]">
        <div>
          <label className="mb-[0.375rem] block text-[0.8125rem] font-bold text-[#9E9B93]">
            Image URL
          </label>
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Paste an image URL (PNG, SVG, WebP, JPG)…"
            data-focusable="true"
            data-modal-initial="true"
            className="h-[2.875rem] w-full rounded-[0.625rem] border border-[#3A352D] bg-[#131210] px-[0.875rem] text-[0.875rem] text-[#F4F1EA] placeholder-[#68655E]"
          />
        </div>

        <div className="flex h-[6.5rem] items-center justify-center rounded-[0.6875rem] border border-[#2B2823] bg-[#131210] p-[0.75rem]">
          {validPreview ? (
            <img
              src={trimmed}
              alt="Preview"
              onError={() => setPreviewFailed(true)}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span className="flex items-center text-[0.8125rem] text-[#7A7872]">
              <ZenImageEditPngIcon className="mr-[0.5rem] h-[1.125rem] w-[1.125rem] opacity-70" />
              {trimmed && previewFailed ? "That doesn't look like a valid image link." : 'Logo preview'}
            </span>
          )}
        </div>

        <ZenDialogFooter confirmLabel="Save" confirmType="submit" onCancel={onClose} />
      </form>
    </ZenDialog>
  );
};

interface ChangeStreamUrlModalProps {
  open: boolean;
  itemName: string;
  initialUrl: string;
  onSave: (cleanedUrl: string) => void;
  onClose: () => void;
}

export const ChangeStreamUrlModal: React.FC<ChangeStreamUrlModalProps> = ({
  open,
  itemName,
  initialUrl,
  onSave,
  onClose,
}) => {
  const normalizedInitial = decodeCustomStreamUrl(initialUrl) || initialUrl || '';
  const [url, setUrl] = useState(normalizedInitial);

  useEffect(() => {
    if (!open) return;
    setUrl(decodeCustomStreamUrl(initialUrl) || initialUrl || '');
    const id = window.setTimeout(() => focusFirstInScope('[data-modal-initial="true"]'), 40);
    return () => window.clearTimeout(id);
  }, [open, initialUrl]);

  const trimmed = url.trim();
  const cleaned = cleanStreamCommandPrefix(trimmed);
  const isValid = Boolean(trimmed && isPlayableStreamUrl(trimmed));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;
    onSave(cleaned);
  };

  return (
    <ZenDialog
      open={open}
      title="Change stream URL"
      subtitle={itemName}
      maxWidthClass="max-w-[30rem]"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-[0.75rem]">
        <div>
          <label className="mb-[0.375rem] block text-[0.8125rem] font-bold text-[#9E9B93]">
            Stream URL
          </label>
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/live/stream.m3u8"
            data-focusable="true"
            data-modal-initial="true"
            className="h-[2.875rem] w-full rounded-[0.625rem] border border-[#3A352D] bg-[#131210] px-[0.875rem] font-mono text-[0.8125rem] text-[#F4F1EA] placeholder-[#68655E]"
          />
        </div>

        {trimmed && !isValid && (
          <p className="text-[0.75rem] font-medium text-[#E05353]">
            Enter a valid http://, https://, rtsp://, rtmp://, udp://, or rtp:// stream URL.
          </p>
        )}

        <ZenDialogFooter
          confirmLabel="Save"
          confirmType="submit"
          confirmDisabled={!isValid}
          onCancel={onClose}
        />
      </form>
    </ZenDialog>
  );
};

interface CategoryColorModalProps {
  open: boolean;
  categoryTitle: string;
  currentColorKey?: string | null;
  onSelect: (colorKey: string | null) => void;
  onClose: () => void;
}

export const CategoryColorModal: React.FC<CategoryColorModalProps> = ({
  open,
  categoryTitle,
  currentColorKey,
  onSelect,
  onClose,
}) => {
  const [customHex, setCustomHex] = useState('#');

  useEffect(() => {
    if (!open) return;
    if (currentColorKey && currentColorKey.startsWith('custom:')) {
      setCustomHex(currentColorKey.slice(7));
    } else {
      setCustomHex('#');
    }
    const id = window.setTimeout(() => focusFirstInScope('[data-modal-initial="true"]'), 40);
    return () => window.clearTimeout(id);
  }, [open, currentColorKey]);

  const normalizedCustom = normalizeCustomHex(customHex);
  const allPresets = [DEFAULT_FAVORITE_COLOR, ...FAVORITE_COLOR_PRESETS];

  return (
    <ZenDialog
      open={open}
      title="Choose Category Color"
      subtitle={categoryTitle}
      maxWidthClass="max-w-[33rem]"
      onClose={onClose}
    >
      <div className="grid grid-cols-3 gap-[0.5rem]">
        {allPresets.map((preset, idx) => {
          const isSelected = (currentColorKey || null) === preset.key;
          return (
            <button
              key={preset.key || 'default'}
              type="button"
              data-focusable="true"
              data-focus-scale="subtle"
              data-modal-initial={isSelected || (!currentColorKey && idx === 0) ? 'true' : undefined}
              onClick={() => onSelect(preset.key)}
              style={{
                backgroundColor: preset.cardFillColor,
                borderColor: isSelected ? preset.cardFocusBorderColor : preset.cardStrokeColor,
                color: preset.titleTextColor,
              }}
              className="flex h-[2.875rem] items-center justify-between rounded-[0.6875rem] border px-[0.75rem] text-left text-[0.8125rem] font-bold"
            >
              <span className="truncate">{preset.label}</span>
              {isSelected && <Check className="ml-[0.375rem] h-[1rem] w-[1rem] shrink-0" />}
            </button>
          );
        })}
      </div>

      <div className="mt-[1rem] rounded-[0.6875rem] border border-[#2B2823] bg-[#131210] p-[0.75rem]">
        <div className="mb-[0.5rem] text-[0.75rem] font-bold text-[#9E9B93]">Custom Hex Color</div>
        <div className="flex items-center">
          <span
            aria-hidden="true"
            className="h-[2.625rem] w-[2.625rem] shrink-0 rounded-[0.5rem] border border-[#3A352D]"
            style={{
              backgroundColor: normalizedCustom
                ? resolveFavoriteColorPreset(`custom:${normalizedCustom}`).cardFillColor
                : '#1E1E1E',
            }}
          />
          <input
            type="text"
            value={customHex}
            onChange={(e) => setCustomHex(e.target.value)}
            placeholder="#E91E63"
            maxLength={7}
            data-focusable="true"
            className="ml-[0.625rem] h-[2.625rem] flex-1 rounded-[0.625rem] border border-[#3A352D] bg-[#181715] px-[0.75rem] font-mono text-[0.875rem] uppercase text-[#F4F1EA] placeholder-[#68655E]"
          />
          <button
            type="button"
            data-focusable="true"
            data-focus-scale="subtle"
            disabled={!normalizedCustom}
            onClick={() => {
              const key = makeCustomColorKey(customHex);
              if (key) onSelect(key);
            }}
            className="zen-btn-primary ml-[0.625rem] h-[2.625rem] px-[1rem] text-[0.8125rem] font-bold disabled:opacity-45"
          >
            Apply
          </button>
        </div>
      </div>

      <ZenDialogFooter onCancel={onClose} />
    </ZenDialog>
  );
};

interface FavCategoryOptionsModalProps {
  open: boolean;
  category: FavoriteCategory | null;
  isLocked?: boolean;
  onRename: () => void;
  onChangeColor: () => void;
  onToggleHide4k8k: () => void;
  onToggleLock?: () => void;
  onRemove: () => void;
  onClose: () => void;
}

export const FavCategoryOptionsModal: React.FC<FavCategoryOptionsModalProps> = ({
  open,
  category,
  isLocked = false,
  onRename,
  onChangeColor,
  onToggleHide4k8k,
  onToggleLock,
  onRemove,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => focusFirstInScope('[data-modal-initial="true"]'), 40);
    return () => window.clearTimeout(id);
  }, [open]);

  if (!category) return null;

  return (
    <ZenDialog
      open={open}
      title={category.title}
      subtitle={`${category.portalName} · ${
        category.mediaType === 'itv' ? 'Live TV' : category.mediaType === 'vod' ? 'Movies' : 'Shows'
      }`}
      maxWidthClass="max-w-[30rem]"
      onClose={onClose}
    >
      <div className="space-y-[0.5rem]">
        <ZenDialogMenuOption
          label="Rename category"
          icon={<ZenRenamePngIcon className="h-[1.125rem] w-[1.125rem]" />}
          onClick={onRename}
          initialFocus
        />
        <ZenDialogMenuOption
          label="Change category color"
          icon={<ZenPalettePngIcon className="h-[1.125rem] w-[1.125rem]" />}
          onClick={onChangeColor}
        />
        {category.mediaType === 'itv' && !category.isCustomFolder ? (
          <ZenDialogMenuOption
            label={category.hide4k8k ? 'Show 4K & 8K channels' : 'Remove 4K & 8K channels'}
            icon={<EyeOff className="h-[1.125rem] w-[1.125rem]" />}
            active={Boolean(category.hide4k8k)}
            onClick={onToggleHide4k8k}
          />
        ) : null}
        {onToggleLock && (
          <ZenDialogMenuOption
            label={isLocked ? 'Unlock category' : 'Lock category'}
            icon={
              isLocked ? (
                <Unlock className="h-[1.125rem] w-[1.125rem]" />
              ) : (
                <Lock className="h-[1.125rem] w-[1.125rem]" />
              )
            }
            active={isLocked}
            onClick={onToggleLock}
          />
        )}
        <ZenDialogMenuOption
          label="Remove from favorites"
          icon={<ZenDeleteIcon className="h-[1.125rem] w-[1.125rem]" />}
          onClick={onRemove}
          danger
        />
      </div>

      <ZenDialogFooter onCancel={onClose} />
    </ZenDialog>
  );
};

interface FavItemOptionsModalProps {
  open: boolean;
  favorite: StalkerFavorite | null;
  availableFolders: FavoriteCategory[];
  onChangeImage: () => void;
  onChangeUrl: () => void;
  onRename: () => void;
  onCopyLink: () => void;
  onMoveToFolder: (folderId: string | null) => void;
  onRemove: () => void;
  onClose: () => void;
}

export const FavItemOptionsModal: React.FC<FavItemOptionsModalProps> = ({
  open,
  favorite,
  availableFolders,
  onChangeImage,
  onChangeUrl,
  onRename,
  onCopyLink,
  onMoveToFolder,
  onRemove,
  onClose,
}) => {
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMoving(false);
    const id = window.setTimeout(() => focusFirstInScope('[data-modal-initial="true"]'), 40);
    return () => window.clearTimeout(id);
  }, [open]);

  if (!favorite) return null;
  const displayName = favorite.customName || favorite.item.name;
  const customFolders = availableFolders.filter((f) => f.isCustomFolder);

  return (
    <ZenDialog
      open={open}
      title={displayName}
      subtitle={`${favorite.portalName} · ${
        favorite.mediaType === 'itv' ? 'Live TV' : favorite.mediaType === 'vod' ? 'Movie' : 'Show'
      }`}
      maxWidthClass="max-w-[30rem]"
      onClose={onClose}
    >
      {moving ? (
        <div className="space-y-[0.5rem]">
          <div className="mb-[0.5rem] text-[0.8125rem] font-bold text-[#D4AF37]">
            Move to Category
          </div>
          {favorite.folderId && (
            <ZenDialogMenuOption
              label="Move out to Favorites"
              icon={<ZenMoveOutPngIcon className="h-[1.125rem] w-[1.125rem]" />}
              onClick={() => onMoveToFolder(null)}
              initialFocus
            />
          )}
          {customFolders.map((folder, idx) => (
            <ZenDialogMenuOption
              key={folder.id}
              label={folder.title}
              icon={<ZenMoveCategoryPngIcon className="h-[1.125rem] w-[1.125rem]" />}
              active={favorite.folderId === folder.id}
              initialFocus={!favorite.folderId && idx === 0}
              onClick={() => onMoveToFolder(folder.id)}
            />
          ))}
          {customFolders.length === 0 && !favorite.folderId && (
            <div className="rounded-[0.6875rem] border border-[#2B2823] bg-[#131210] px-[1rem] py-[1rem] text-center text-[0.8125rem] text-[#9E9B93]">
              Add another favorite category first
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-[0.5rem]">
          <ZenDialogMenuOption
            label="Change channel image"
            icon={<ZenImageEditPngIcon className="h-[1.125rem] w-[1.125rem]" />}
            onClick={onChangeImage}
            initialFocus
          />
          <ZenDialogMenuOption
            label="Change stream URL"
            icon={<ZenChangeUrlPngIcon className="h-[1.125rem] w-[1.125rem]" />}
            onClick={onChangeUrl}
          />
          <ZenDialogMenuOption
            label="Rename channel"
            icon={<ZenRenamePngIcon className="h-[1.125rem] w-[1.125rem]" />}
            onClick={onRename}
          />
          <ZenDialogMenuOption
            label="Copy channel link"
            icon={<ZenCopyLinkPngIcon className="h-[1.125rem] w-[1.125rem]" />}
            onClick={onCopyLink}
          />
          {favorite.folderId ? (
            <ZenDialogMenuOption
              label="Move out to Favorites"
              icon={<ZenMoveOutPngIcon className="h-[1.125rem] w-[1.125rem]" />}
              onClick={() => onMoveToFolder(null)}
            />
          ) : customFolders.length > 0 ? (
            <ZenDialogMenuOption
              label="Move to another category"
              icon={<ZenMoveCategoryPngIcon className="h-[1.125rem] w-[1.125rem]" />}
              onClick={() => setMoving(true)}
            />
          ) : null}
          <ZenDialogMenuOption
            label="Remove channel from favorites"
            icon={<ZenDeleteIcon className="h-[1.125rem] w-[1.125rem]" />}
            onClick={onRemove}
            danger
          />
        </div>
      )}

      <ZenDialogFooter
        cancelLabel={moving ? 'Back' : 'Cancel'}
        onCancel={() => (moving ? setMoving(false) : onClose())}
      />
    </ZenDialog>
  );
};
