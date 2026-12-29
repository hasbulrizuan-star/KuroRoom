import React from 'react';
import { Check, X, Star } from 'lucide-react';
import { PhotoItem } from '../engine/types';

interface FilmstripProps {
  photos: PhotoItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
}

function shortFrameLabel(filename: string): string {
  const stem = filename.replace(/\.[^.]+$/, '');
  const match = stem.match(/(?:^|[_\-\s])(\d{3,5})(?=[_\-\s]|$)/) || stem.match(/(\d{3,5})/);
  if (match) return match[1];
  return stem.slice(-6);
}

export const Filmstrip: React.FC<FilmstripProps> = ({ photos, activeId, onSelect }) => {
  return (
    <div className="h-[88px] shrink-0 bg-[#101012] border-t border-[#222227] px-3 py-2 flex items-center gap-2 overflow-x-auto">
      {photos.map((photo) => {
        const active = photo.id === activeId;
        return (
          <button
            key={photo.id}
            type="button"
            onClick={() => onSelect(photo.id)}
            className={`relative h-[68px] w-[92px] shrink-0 rounded overflow-hidden border transition-colors bg-[#18181c] ${
              active ? 'border-[#e85d2a]' : 'border-[#27272e] hover:border-[#4b4b56]'
            }`}
            title={`${photo.filename}${photo.critique ? ` — ${photo.critique}` : ''}`}
          >
            <img
              src={photo.thumbnailSrc || photo.src}
              alt={photo.filename}
              referrerPolicy="no-referrer"
              className={`w-full h-full object-cover ${photo.flag === 'reject' ? 'opacity-40 grayscale' : ''}`}
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-black/80 to-transparent" />
            <div className="absolute bottom-0.5 left-1 right-1 flex items-center justify-between text-[9px] text-white/90 font-mono tabular-nums">
              <span className="truncate max-w-[54px]">{shortFrameLabel(photo.filename)}</span>
              <span className="flex items-center gap-0.5 shrink-0">
                {photo.rating > 0 && (
                  <>
                    <Star className="w-2.5 h-2.5 fill-white text-white" />
                    <span>{photo.rating}</span>
                  </>
                )}
                {photo.flag === 'pick' && <Check className="w-2.5 h-2.5 text-[#22c55e]" />}
                {photo.flag === 'reject' && <X className="w-2.5 h-2.5 text-[#ef4444]" />}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
};
