import React, { useState } from 'react';
import { Check, X } from 'lucide-react';
import type { VideoItem } from '../types/video';

interface EditEpisodeModalProps {
  video: VideoItem | null;
  onClose: () => void;
  onSave: (id: string, sourceType: 'offline' | 'direct', updates: {
    seriesName: string;
    seasonNumber: number;
    episodeNumber: number;
    title: string;
  }) => Promise<void>;
}

export const EditEpisodeModal: React.FC<EditEpisodeModalProps> = ({ video, onClose, onSave }) => {
  const [seriesName, setSeriesName] = useState(video?.seriesName || '');
  const [seasonNumber, setSeasonNumber] = useState(video?.seasonNumber || 1);
  const [episodeNumber, setEpisodeNumber] = useState(video?.episodeNumber || 1);
  const [title, setTitle] = useState(video?.title || '');
  const [saving, setSaving] = useState(false);

  if (!video || video.sourceType === 'drive') return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(video.id, video.sourceType as 'offline' | 'direct', {
        seriesName: seriesName.trim() || 'Standalone Videos',
        seasonNumber: Math.max(1, Number(seasonNumber) || 1),
        episodeNumber: Math.max(0, Number(episodeNumber) || 1),
        title: title.trim() || video.originalFileName,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#141418] p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white">Edit Episode Order &amp; Info</h3>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-400 mb-1">Series / Anime Name</label>
          <input
            type="text"
            value={seriesName}
            onChange={(e) => setSeriesName(e.target.value)}
            required
            className="w-full rounded-xl border border-zinc-800 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-white focus:border-rose-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">Season #</label>
            <input
              type="number"
              min={1}
              max={99}
              value={seasonNumber}
              onChange={(e) => setSeasonNumber(Number(e.target.value))}
              className="w-full rounded-xl border border-zinc-800 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-white tabular-nums focus:border-rose-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1">Episode #</label>
            <input
              type="number"
              min={0}
              max={9999}
              value={episodeNumber}
              onChange={(e) => setEpisodeNumber(Number(e.target.value))}
              className="w-full rounded-xl border border-zinc-800 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-white tabular-nums focus:border-rose-500 focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-400 mb-1">Display Title</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            className="w-full rounded-xl border border-zinc-800 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-white focus:border-rose-500 focus:outline-none"
          />
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" />
            Save &amp; Auto-Sort
          </button>
        </div>
      </form>
    </div>
  );
};
