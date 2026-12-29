import React, { useState } from 'react';
import {
  Flag,
  Star,
  Upload,
  Check,
  X,
  Trash2,
  RotateCcw,
  Copy,
  ClipboardPaste,
  Layers,
  ScanEye,
  SlidersHorizontal,
} from 'lucide-react';
import { CopySelectionState, FilmProfileId, FlagStatus, PhotoItem } from '../engine/types';
import { FILM_PROFILES } from '../engine/profiles';
import { summarizeCopySelection } from '../engine/toneMath';

export type LibraryFilter =
  | 'all'
  | 'raw'
  | 'picked'
  | 'rejected'
  | 'unedited'
  | 'exported'
  | 'blur'
  | 'cast';

interface LibraryGridProps {
  photos: PhotoItem[];
  allCount: number;
  activeId: string | null;
  selectedIds: Set<string>;
  filter: LibraryFilter;
  minStars: number;
  copiedSource: PhotoItem | null;
  copySelection: CopySelectionState;
  burstGroups: Map<string, string[]>;
  batchNotice: string | null;
  onSelectFilter: (f: LibraryFilter) => void;
  onSelectMinStars: (n: number) => void;
  onToggleSelect: (id: string, multi: boolean) => void;
  onOpenDevelop: (id: string) => void;
  onSetFlag: (id: string, flag: FlagStatus) => void;
  onSetRating: (id: string, rating: number) => void;
  onImportFiles: (files: FileList | File[]) => void;
  onAutoAll: () => void;
  onAutoWBAll: () => void;
  onBatchAutoSelected: () => void;
  onBatchAutoWBSelected: () => void;
  onBatchAICull: () => void;
  onOpenCullCriteria: () => void;
  onSelectBestFromBursts: () => void;
  onBatchReset: () => void;
  onBatchRemove: () => void;
  onClearAll: () => void;
  onStampProfile: (profileId: FilmProfileId) => void;
  onOpenCopyModal: () => void;
  onBatchPaste: () => void;
}

const FILTERS: Array<{ id: LibraryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'raw', label: 'RAW' },
  { id: 'picked', label: 'Picked' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'unedited', label: 'Unedited' },
  { id: 'exported', label: 'Exported' },
  { id: 'blur', label: 'Blur Flag' },
  { id: 'cast', label: 'WB Cast' },
];

const LABEL_COLORS: Record<PhotoItem['colorLabel'], string> = {
  none: 'transparent',
  red: '#ef4444',
  yellow: '#eab308',
  green: '#22c55e',
  blue: '#3b82f6',
  purple: '#a855f7',
};

export const LibraryGrid: React.FC<LibraryGridProps> = ({
  photos,
  allCount,
  activeId,
  selectedIds,
  filter,
  minStars,
  copiedSource,
  copySelection,
  burstGroups,
  batchNotice,
  onSelectFilter,
  onSelectMinStars,
  onToggleSelect,
  onOpenDevelop,
  onSetFlag,
  onSetRating,
  onImportFiles,
  onAutoAll,
  onAutoWBAll,
  onBatchAutoSelected,
  onBatchAutoWBSelected,
  onBatchAICull,
  onOpenCullCriteria,
  onSelectBestFromBursts,
  onBatchReset,
  onBatchRemove,
  onClearAll,
  onStampProfile,
  onOpenCopyModal,
  onBatchPaste,
}) => {
  const [dragging, setDragging] = useState(false);
  const [stampProfileId, setStampProfileId] = useState<FilmProfileId>('portra-400');

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onImportFiles(e.dataTransfer.files);
    }
  };

  const targetCount = selectedIds.size > 0 ? selectedIds.size : photos.length;

  return (
    <div
      className={`flex-1 flex flex-col min-h-0 bg-[#0b0b0c] ${dragging ? 'ring-2 ring-inset ring-[#e85d2a]' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      {/* Batch Studio & Pinned Auto Bar */}
      <div className="bg-[#141416] border-b border-[#242429] px-4 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onAutoAll}
            disabled={allCount === 0}
            className="px-2.5 py-1.5 text-[11px] font-medium bg-[#e85d2a] hover:bg-[#f26c3a] disabled:opacity-40 text-white rounded whitespace-nowrap shrink-0 transition-colors"
          >
            Auto all ({allCount})
          </button>
          <button
            type="button"
            onClick={onAutoWBAll}
            disabled={allCount === 0}
            className="px-2.5 py-1.5 text-[11px] font-medium bg-[#1f1f24] hover:bg-[#2a2a31] disabled:opacity-40 border border-[#32323a] text-white rounded whitespace-nowrap shrink-0 transition-colors"
          >
            Auto WB all ({allCount})
          </button>
          <span className="h-4 w-px bg-[#26262b] mx-1 hidden sm:block" />
          <button
            type="button"
            onClick={onBatchAICull}
            disabled={allCount === 0}
            className="px-2 py-1.5 text-[11px] bg-[#1a1a1e] hover:bg-[#25252b] border border-[#292930] text-[#e4e4e7] rounded flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <ScanEye className="w-3.5 h-3.5" />
            <span>AI Cull</span>
          </button>
          <button
            type="button"
            onClick={onOpenCullCriteria}
            className="px-2 py-1.5 text-[11px] bg-[#1a1a1e] hover:bg-[#25252b] border border-[#292930] text-[#d4d4d8] hover:text-white rounded flex items-center gap-1 whitespace-nowrap shrink-0"
            title="View & edit culling criteria"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Criteria</span>
          </button>
          <button
            type="button"
            onClick={onSelectBestFromBursts}
            disabled={burstGroups.size === 0}
            className="px-2 py-1.5 text-[11px] bg-[#1a1a1e] hover:bg-[#25252b] disabled:opacity-40 border border-[#292930] text-[#e4e4e7] rounded flex items-center gap-1 whitespace-nowrap shrink-0"
            title={`Select sharpest frame from ${burstGroups.size} burst group(s)`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Best in burst ({burstGroups.size})</span>
          </button>
          <button
            type="button"
            onClick={onBatchAutoSelected}
            disabled={targetCount === 0}
            className="px-2 py-1.5 text-[11px] bg-[#1a1a1e] hover:bg-[#25252b] border border-[#292930] text-[#d4d4d8] hover:text-white rounded whitespace-nowrap shrink-0"
          >
            Auto ({targetCount})
          </button>
          <button
            type="button"
            onClick={onBatchAutoWBSelected}
            disabled={targetCount === 0}
            className="px-2 py-1.5 text-[11px] bg-[#1a1a1e] hover:bg-[#25252b] border border-[#292930] text-[#d4d4d8] hover:text-white rounded whitespace-nowrap shrink-0"
          >
            Auto WB ({targetCount})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1">
            <select
              value={stampProfileId}
              onChange={(e) => setStampProfileId(e.target.value as FilmProfileId)}
              className="bg-[#1a1a1e] border border-[#2a2a31] rounded px-1.5 py-1 text-[10.5px] text-[#e4e4e7] focus:outline-none focus:border-[#e85d2a]"
            >
              {FILM_PROFILES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.shortName}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onStampProfile(stampProfileId)}
              disabled={targetCount === 0}
              className="px-2 py-1 text-[10.5px] bg-[#1f1f24] hover:bg-[#2a2a31] border border-[#2e2e36] text-[#e4e4e7] rounded whitespace-nowrap"
            >
              Stamp
            </button>
          </div>
          <button
            type="button"
            onClick={onOpenCopyModal}
            className="px-2 py-1 text-[10.5px] bg-[#1a1a1e] hover:bg-[#25252b] border border-[#292930] text-[#d4d4d8] rounded flex items-center gap-1 whitespace-nowrap"
          >
            <Copy className="w-3 h-3" />
            <span>Copy</span>
          </button>
          <button
            type="button"
            onClick={onBatchPaste}
            disabled={!copiedSource || targetCount === 0}
            className="px-2 py-1 text-[10.5px] bg-[#1a1a1e] hover:bg-[#25252b] disabled:opacity-40 border border-[#292930] text-[#d4d4d8] rounded flex items-center gap-1 whitespace-nowrap"
            title={copiedSource ? `Paste ${summarizeCopySelection(copySelection)}` : 'Copy an edit first'}
          >
            <ClipboardPaste className="w-3 h-3" />
            <span>Paste</span>
          </button>
          <button
            type="button"
            onClick={onBatchReset}
            disabled={targetCount === 0}
            className="p-1.5 text-[#a1a1aa] hover:text-white rounded hover:bg-[#1e1e23]"
            title="Reset selected edits"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onBatchRemove}
            disabled={selectedIds.size === 0}
            className="p-1.5 text-[#a1a1aa] hover:text-[#ef4444] disabled:opacity-35 rounded hover:bg-[#1e1e23]"
            title="Remove selected from catalog"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClearAll}
            disabled={allCount === 0}
            className="px-2 py-1 text-[10.5px] text-[#8e8e98] hover:text-[#ef4444] whitespace-nowrap"
          >
            Clear all
          </button>
        </div>
      </div>

      {/* Filter & Copied-Sections Summary Row */}
      <div className="bg-[#111113] border-b border-[#222227] px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
        <div className="flex flex-wrap items-center gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => onSelectFilter(f.id)}
              className={`px-2 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                filter === f.id ? 'bg-[#28282f] text-white font-medium' : 'text-[#8e8e98] hover:text-[#e4e4e7]'
              }`}
            >
              {f.label}
            </button>
          ))}
          <span className="h-3.5 w-px bg-[#26262b] mx-1" />
          <div className="flex items-center gap-0.5">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => onSelectMinStars(minStars === n ? 0 : n)}
                className="p-0.5"
                title={`Filter ${n}+ stars`}
              >
                <Star
                  className={`w-3 h-3 ${n <= minStars ? 'fill-[#e85d2a] text-[#e85d2a]' : 'text-[#484852] hover:text-[#a1a1aa]'}`}
                />
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 text-[10.5px] text-[#8e8e98] min-w-0 truncate">
          {copiedSource && (
            <span className="truncate">
              Clipboard: <span className="text-[#e4e4e7]">{summarizeCopySelection(copySelection)}</span>
            </span>
          )}
          {batchNotice && (
            <span className="text-[#e85d2a] font-medium truncate">{batchNotice}</span>
          )}
        </div>
      </div>

      {/* Photo Grid */}
      <div className="flex-1 overflow-y-auto p-4 min-h-0">
        {photos.length === 0 ? (
          <label className="h-full min-h-[280px] flex flex-col items-center justify-center gap-3 border border-dashed border-[#2b2b33] rounded-lg bg-[#111113] cursor-pointer hover:border-[#e85d2a] transition-colors">
            <Upload className="w-6 h-6 text-[#8e8e98]" />
            <div className="text-center space-y-1">
              <p className="text-sm font-medium text-[#f4f4f6]">
                {allCount === 0 ? 'Drop photos or folders here to import' : 'No photos match this filter'}
              </p>
              <p className="text-xs text-[#8e8e98]">
                JPEG, PNG, WebP, TIFF, DNG, ARW, CR2/CR3, NEF, RAF · non-destructive catalog
              </p>
            </div>
            <input
              type="file"
              multiple
              accept="image/*,.dng,.arw,.cr2,.cr3,.nef,.raf,.orf,.rw2"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) onImportFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {photos.map((photo) => {
              const isSelected = selectedIds.has(photo.id);
              const isActive = activeId === photo.id;
              return (
                <article
                  key={photo.id}
                  onClick={(e) => onToggleSelect(photo.id, e.ctrlKey || e.metaKey || e.shiftKey)}
                  onDoubleClick={() => onOpenDevelop(photo.id)}
                  className={`group flex flex-col bg-[#141416] border rounded overflow-hidden cursor-pointer transition-colors ${
                    isSelected
                      ? 'border-[#e85d2a]'
                      : isActive
                        ? 'border-[#4a4a55]'
                        : 'border-[#232328] hover:border-[#393942]'
                  }`}
                >
                  {/* Thumbnail Stage */}
                  <div className="relative aspect-[4/3] bg-[#0d0d0f] overflow-hidden">
                    <img
                      src={photo.thumbnailSrc || photo.src}
                      alt={photo.filename}
                      referrerPolicy="no-referrer"
                      className={`w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02] ${
                        photo.flag === 'reject' ? 'opacity-45 grayscale' : ''
                      }`}
                    />
                    <div
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/80 via-black/35 to-transparent"
                    />

                    {/* Subtle color label corner bar */}
                    {photo.colorLabel !== 'none' && (
                      <div
                        className="absolute top-0 inset-x-0 h-0.5"
                        style={{ backgroundColor: LABEL_COLORS[photo.colorLabel] }}
                      />
                    )}

                    {/* Flag / Open actions overlay */}
                    <div className="absolute bottom-1.5 left-2 right-2 flex items-center justify-between gap-2 text-[10.5px]">
                      <div className="flex items-center gap-0.5">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSetRating(photo.id, photo.rating === star ? 0 : star);
                            }}
                            className="p-0.5"
                            title={`Rate ${star} stars`}
                          >
                            <Star
                              className={`w-3 h-3 ${
                                star <= photo.rating
                                  ? 'fill-[#f4f4f6] text-[#f4f4f6]'
                                  : 'text-white/35 hover:text-white/80'
                              }`}
                            />
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetFlag(photo.id, photo.flag === 'pick' ? 'none' : 'pick');
                          }}
                          className={`p-1 rounded transition-colors ${
                            photo.flag === 'pick'
                              ? 'bg-[#22c55e] text-[#051a0d]'
                              : 'bg-black/55 text-white/80 hover:text-white'
                          }`}
                          title="Pick (P)"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSetFlag(photo.id, photo.flag === 'reject' ? 'none' : 'reject');
                          }}
                          className={`p-1 rounded transition-colors ${
                            photo.flag === 'reject'
                              ? 'bg-[#ef4444] text-white'
                              : 'bg-black/55 text-white/80 hover:text-white'
                          }`}
                          title="Reject (X)"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Unboxed Metadata Footer */}
                  <div className="px-2.5 py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="font-medium text-[#f4f4f6] truncate">{photo.filename}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenDevelop(photo.id);
                        }}
                        className="text-[10.5px] text-[#e85d2a] hover:text-[#f26c3a] whitespace-nowrap shrink-0"
                      >
                        Edit
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10.5px] font-mono tabular-nums text-[#8e8e98] truncate">
                      <span>{photo.exif.format}</span>
                      <span aria-hidden="true">·</span>
                      <span>{photo.exif.focalLength}</span>
                      {photo.cv && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Sharp {photo.cv.sharpness}</span>
                        </>
                      )}
                      {photo.burstGroupId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#e4e4e7]">Burst</span>
                        </>
                      )}
                      {photo.isEdited && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#e85d2a]">Edited</span>
                        </>
                      )}
                      {photo.exportedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Exported</span>
                        </>
                      )}
                    </div>
                    {photo.critique && (
                      <p className="text-[10.5px] text-[#a1a1aa] truncate flex items-center gap-1">
                        {photo.flag === 'pick' && <Flag className="w-2.5 h-2.5 text-[#22c55e] shrink-0" />}
                        <span className="truncate">{photo.critique}</span>
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
