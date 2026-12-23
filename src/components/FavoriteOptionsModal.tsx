import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  EyeOff,
  FolderInput,
  FolderMinus,
  Image as ImageIcon,
  Palette,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { FavoriteCategory, StalkerFavorite } from '../types';
import { focusFirstInScope } from '../lib/dpad';
import {
  DEFAULT_FAVORITE_COLOR,
  FAVORITE_COLOR_PRESETS,
  makeCustomColorKey,
  normalizeCustomHex,
  resolveFavoriteColorPreset,
} from '../lib/favoritePalette';
import { ZenDialog, ZenDialogFooter, ZenDialogMenuOption } from './ZenDialog';

// 1:1 Rename Modal (for sources, favorite categories, or favorite channels)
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
    <ZenDialog open={open} title={title} maxWidthClass="max-w-[27rem]" onClose={onClose}>
      <form onSubmit={handleSubmit}>
        <label className="mb-1.5 block text-[0.68rem] font-semibold text-[#D5D1C8]">Name</label>
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          data-focusable="true"
          data-modal-initial="true"
          className="h-[2.6rem] w-full rounded-[0.6rem] border border-[#3A352D] bg-[#131210] px-3.5 text-[0.78rem] text-[#F4F1EA] placeholder-[#68655E]"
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

// 1:1 Change Channel Image Modal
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
      title="Change channel image"
      subtitle={itemName}
      maxWidthClass="max-w-[29rem]"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className="mb-1.5 block text-[0.68rem] font-semibold text-[#D5D1C8]">
            Image URL (leave empty to reset)
          </label>
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/logo.png"
            data-focusable="true"
            data-modal-initial="true"
            className="h-[2.6rem] w-full rounded-[0.6rem] border border-[#3A352D] bg-[#131210] px-3.5 text-[0.76rem] text-[#F4F1EA] placeholder-[#68655E]"
          />
        </div>

        <div className="flex h-[6.5rem] items-center justify-center rounded-[0.75rem] border border-[#2B2823] bg-[#131210] p-3">
          {validPreview ? (
            <img
              src={trimmed}
              alt="Preview"
              onError={() => setPreviewFailed(true)}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span className="flex items-center gap-2 text-[0.72rem] text-[#7A7872]">
              <ImageIcon className="h-[1rem] w-[1rem]" />
              {trimmed && previewFailed ? 'Image could not be loaded' : 'Logo preview'}
            </span>
          )}
        </div>

        <ZenDialogFooter confirmLabel="Save" confirmType="submit" onCancel={onClose} />
      </form>
    </ZenDialog>
  );
};

// 1:1 FavoriteCategoryPalette 16-color + Custom Hex Picker Modal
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
      title="Change category color"
      subtitle={categoryTitle}
      maxWidthClass="max-w-[33rem]"
      onClose={onClose}
    >
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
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
              className="flex h-[2.75rem] items-center justify-between gap-2 rounded-[0.7rem] border px-3 text-left text-[0.72rem] font-bold"
            >
              <span className="truncate">{preset.label}</span>
              {isSelected && <Check className="h-[0.9rem] w-[0.9rem] shrink-0" />}
            </button>
          );
        })}
      </div>

      <div className="mt-4 rounded-[0.75rem] border border-[#2B2823] bg-[#131210] p-3">
        <div className="mb-2 text-[0.65rem] font-semibold text-[#9E9B93]">Custom hex color</div>
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="h-[2.4rem] w-[2.4rem] shrink-0 rounded-[0.55rem] border border-[#3A352D]"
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
            placeholder="#D4AF37"
            maxLength={7}
            data-focusable="true"
            className="h-[2.4rem] flex-1 rounded-[0.55rem] border border-[#3A352D] bg-[#181715] px-3 font-mono text-[0.78rem] uppercase text-[#F4F1EA] placeholder-[#68655E]"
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
            className="h-[2.4rem] rounded-[0.55rem] border border-[#D4AF37] bg-[#D4AF37] px-4 text-[0.72rem] font-bold text-[#121212] disabled:opacity-45"
          >
            Apply
          </button>
        </div>
      </div>

      <ZenDialogFooter onCancel={onClose} />
    </ZenDialog>
  );
};

// 1:1 Favorite Category Options Dialog
interface FavCategoryOptionsModalProps {
  open: boolean;
  category: FavoriteCategory | null;
  onRename: () => void;
  onChangeColor: () => void;
  onToggleHide4k8k: () => void;
  onRemove: () => void;
  onClose: () => void;
}

export const FavCategoryOptionsModal: React.FC<FavCategoryOptionsModalProps> = ({
  open,
  category,
  onRename,
  onChangeColor,
  onToggleHide4k8k,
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
      maxWidthClass="max-w-[31rem]"
      onClose={onClose}
    >
      <div className="grid grid-cols-2 gap-2.5">
        <ZenDialogMenuOption
          label="Rename category"
          icon={<Pencil className="h-[0.95rem] w-[0.95rem]" />}
          onClick={onRename}
          initialFocus
        />
        <ZenDialogMenuOption
          label="Change category color"
          icon={<Palette className="h-[0.95rem] w-[0.95rem]" />}
          onClick={onChangeColor}
        />
        {category.mediaType === 'itv' && !category.isCustomFolder ? (
          <ZenDialogMenuOption
            label={category.hide4k8k ? 'Show 4K & 8K channels' : 'Remove 4K & 8K channels'}
            icon={<EyeOff className="h-[0.95rem] w-[0.95rem]" />}
            active={Boolean(category.hide4k8k)}
            onClick={onToggleHide4k8k}
          />
        ) : null}
        <ZenDialogMenuOption
          label="Remove from favorites"
          icon={<Trash2 className="h-[0.95rem] w-[0.95rem]" />}
          onClick={onRemove}
          danger
          fullWidth={!(category.mediaType === 'itv' && !category.isCustomFolder)}
        />
      </div>

      <ZenDialogFooter onCancel={onClose} />
    </ZenDialog>
  );
};

// 1:1 Favorite Channel / Item Options Dialog
interface FavItemOptionsModalProps {
  open: boolean;
  favorite: StalkerFavorite | null;
  availableFolders: FavoriteCategory[];
  onChangeImage: () => void;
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
      maxWidthClass="max-w-[31rem]"
      onClose={onClose}
    >
      {moving ? (
        <div className="space-y-2">
          <div className="mb-2 text-[0.65rem] font-semibold uppercase tracking-wider text-[#9E9B93]">
            Move to folder
          </div>
          {favorite.folderId && (
            <ZenDialogMenuOption
              label="Move out to Favorites"
              icon={<FolderMinus className="h-[0.95rem] w-[0.95rem]" />}
              onClick={() => onMoveToFolder(null)}
              initialFocus
            />
          )}
          {customFolders.map((folder, idx) => (
            <ZenDialogMenuOption
              key={folder.id}
              label={folder.title}
              icon={<FolderInput className="h-[0.95rem] w-[0.95rem]" />}
              active={favorite.folderId === folder.id}
              initialFocus={!favorite.folderId && idx === 0}
              onClick={() => onMoveToFolder(folder.id)}
            />
          ))}
          {customFolders.length === 0 && !favorite.folderId && (
            <div className="rounded-[0.75rem] border border-[#2B2823] bg-[#131210] px-4 py-4 text-center text-[0.74rem] text-[#9E9B93]">
              No custom folders yet
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          <ZenDialogMenuOption
            label="Change channel image"
            icon={<ImageIcon className="h-[0.95rem] w-[0.95rem]" />}
            onClick={onChangeImage}
            initialFocus
          />
          <ZenDialogMenuOption
            label="Rename channel"
            icon={<Pencil className="h-[0.95rem] w-[0.95rem]" />}
            onClick={onRename}
          />
          <ZenDialogMenuOption
            label="Copy channel link"
            icon={<Copy className="h-[0.95rem] w-[0.95rem]" />}
            onClick={onCopyLink}
          />
          {favorite.folderId ? (
            <ZenDialogMenuOption
              label="Move out to Favorites"
              icon={<FolderMinus className="h-[0.95rem] w-[0.95rem]" />}
              onClick={() => onMoveToFolder(null)}
            />
          ) : customFolders.length > 0 ? (
            <ZenDialogMenuOption
              label="Move to folder"
              icon={<FolderInput className="h-[0.95rem] w-[0.95rem]" />}
              onClick={() => setMoving(true)}
            />
          ) : null}
          <ZenDialogMenuOption
            label="Remove from favorites"
            icon={<Trash2 className="h-[0.95rem] w-[0.95rem]" />}
            onClick={onRemove}
            danger
            fullWidth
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
