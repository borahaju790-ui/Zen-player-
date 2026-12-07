import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cloud,
  CloudUpload,
  Download,
  HardDrive,
  Play,
  RefreshCw,
  Search,
  Share2,
  Trash2,
} from 'lucide-react';
import type { DriveFileEntry, DriveQuota, VideoItem } from '../types/video';
import { formatBytes } from '../lib/episodeParser';
import {
  deleteDriveFile,
  fetchDriveVideoBlob,
  getDriveStorageQuota,
  listDriveVideos,
  makeDriveFileShareable,
  uploadVideoToDrive,
} from '../lib/driveService';
import { getOfflineVideoBlob, resolveDirectPlayFile, saveOfflineVideo } from '../lib/offlineDb';
import { ConfirmDialog } from './ConfirmDialog';

interface DrivePanelProps {
  driveToken: string | null;
  localVideos: VideoItem[];
  onConnectDrive: () => Promise<void>;
  onDisconnectDrive: () => Promise<void>;
  onPlayDriveVideo: (entry: DriveFileEntry) => Promise<void>;
  onSavedOffline: (item: VideoItem) => void;
  onShareDriveVideo: (item: VideoItem) => void;
}

export const DrivePanel: React.FC<DrivePanelProps> = ({
  driveToken,
  localVideos,
  onConnectDrive,
  onDisconnectDrive,
  onPlayDriveVideo,
  onSavedOffline,
  onShareDriveVideo,
}) => {
  const [quota, setQuota] = useState<DriveQuota | null>(null);
  const [files, setFiles] = useState<DriveFileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{ name: string; pct: number } | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<{ id: string; pct: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<DriveFileEntry | null>(null);
  const [confirmShare, setConfirmShare] = useState<DriveFileEntry | null>(null);
  const [selectedLocalId, setSelectedLocalId] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadDriveData = useCallback(async () => {
    if (!driveToken) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [q, list] = await Promise.all([
        getDriveStorageQuota(driveToken),
        listDriveVideos(driveToken, search),
      ]);
      setQuota(q);
      setFiles(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load Google Drive');
    } finally {
      setLoading(false);
    }
  }, [driveToken, search]);

  useEffect(() => {
    void loadDriveData();
  }, [loadDriveData]);

  const handleUploadLocalFile = async (file: Blob, fileName: string) => {
    if (!driveToken) return;
    setErrorMsg(null);
    setUploadProgress({ name: fileName, pct: 0 });
    try {
      await uploadVideoToDrive(driveToken, file, fileName, (pct) => {
        setUploadProgress({ name: fileName, pct });
      });
      setUploadProgress(null);
      await loadDriveData();
    } catch (err) {
      setUploadProgress(null);
      setErrorMsg(err instanceof Error ? err.message : 'Drive upload failed');
    }
  };

  const handleUploadSelectedLibraryItem = async () => {
    const target = localVideos.find((v) => v.id === selectedLocalId);
    if (!target) return;
    if (target.sourceType === 'offline') {
      const blob = await getOfflineVideoBlob(target.id);
      if (!blob) {
        setErrorMsg('Offline video blob not found.');
        return;
      }
      await handleUploadLocalFile(blob, target.originalFileName);
    } else if (target.sourceType === 'direct') {
      const res = await resolveDirectPlayFile(target.id);
      if (!res.file) {
        setErrorMsg('Direct Play file is unavailable or deleted from device.');
        return;
      }
      await handleUploadLocalFile(res.file, res.file.name);
    }
  };

  const handleSaveToOffline = async (entry: DriveFileEntry) => {
    if (!driveToken) return;
    setDownloadProgress({ id: entry.id, pct: 0 });
    setErrorMsg(null);
    try {
      const blob = await fetchDriveVideoBlob(driveToken, entry.id, (pct) => {
        setDownloadProgress({ id: entry.id, pct });
      });
      const saved = await saveOfflineVideo(blob, entry.name, {
        driveFileId: entry.id,
        driveWebLink: entry.webViewLink,
        seriesName: entry.seriesName,
        episodeNumber: entry.episodeNumber,
        seasonNumber: entry.seasonNumber,
      });
      setDownloadProgress(null);
      onSavedOffline(saved);
    } catch (err) {
      setDownloadProgress(null);
      setErrorMsg(err instanceof Error ? err.message : 'Download failed');
    }
  };

  const executeShare = async (entry: DriveFileEntry) => {
    if (!driveToken) return;
    setConfirmShare(null);
    try {
      const link = await makeDriveFileShareable(driveToken, entry.id);
      onShareDriveVideo({
        id: `drv_${entry.id}`,
        title: entry.cleanTitle,
        originalFileName: entry.name,
        seriesName: entry.seriesName,
        seasonNumber: entry.seasonNumber,
        episodeNumber: entry.episodeNumber,
        sourceType: 'drive',
        mimeType: entry.mimeType,
        sizeBytes: entry.sizeBytes,
        durationSec: 0,
        driveFileId: entry.id,
        driveWebLink: link,
        addedAt: Date.now(),
        currentTimeSec: 0,
        completed: false,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not enable Drive sharing');
    }
  };

  const executeDelete = async (entry: DriveFileEntry) => {
    if (!driveToken) return;
    setConfirmDelete(null);
    try {
      await deleteDriveFile(driveToken, entry.id);
      await loadDriveData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete from Drive');
    }
  };

  if (!driveToken) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-[#141418] p-8 sm:p-10 text-center max-w-2xl mx-auto">
        <div className="w-14 h-14 rounded-2xl bg-rose-600/15 border border-rose-500/30 flex items-center justify-center mx-auto mb-4">
          <Cloud className="w-7 h-7 text-rose-500" />
        </div>
        <h2 className="text-xl font-bold text-white">Connect Your Google Drive (15 GB Free Storage)</h2>
        <p className="mt-2 text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">
          Stream anime stored in your Google Drive, download episodes for offline viewing, or back up local videos directly into your own Google Drive folder.
        </p>
        <button
          onClick={() => void onConnectDrive()}
          className="mt-6 inline-flex items-center gap-3 rounded-xl bg-white hover:bg-zinc-100 text-zinc-900 font-semibold text-sm px-5 py-3 shadow-lg transition-colors"
        >
          <svg className="w-5 h-5" viewBox="0 0 48 48">
            <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
            <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
            <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
            <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
          </svg>
          Connect Google Drive
        </button>
      </div>
    );
  }

  const usedPct = quota && quota.limitBytes > 0 ? Math.min(100, Math.round((quota.usageBytes / quota.limitBytes) * 100)) : 0;

  return (
    <div className="space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mkv,.mp4,.webm,.mov"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleUploadLocalFile(f, f.name);
          e.target.value = '';
        }}
      />

      {/* Storage Quota & Save to Drive Card */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-zinc-800 bg-[#141418] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <HardDrive className="w-5 h-5 text-rose-500 shrink-0" />
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white truncate">Google Drive 15 GB Storage</h3>
                <p className="text-xs text-zinc-400 truncate">{quota?.userEmail || 'Connected Account'}</p>
              </div>
            </div>
            <button
              onClick={() => void onDisconnectDrive()}
              className="rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-300 whitespace-nowrap"
            >
              Disconnect
            </button>
          </div>
          {quota && (
            <div className="mt-4">
              <div className="flex justify-between text-xs text-zinc-300 mb-1.5 tabular-nums">
                <span>{formatBytes(quota.usageBytes)} used</span>
                <span className="text-zinc-400">{formatBytes(quota.limitBytes)} total ({usedPct}%)</span>
              </div>
              <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
                <div className="h-full bg-rose-600 transition-all" style={{ width: `${usedPct}%` }} />
              </div>
            </div>
          )}
        </div>

        {/* Save Local Video to Google Drive */}
        <div className="rounded-2xl border border-zinc-800 bg-[#141418] p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <CloudUpload className="w-4 h-4 text-rose-500" />
              Save to Drive (AkaiPlay Anime Folder)
            </h3>
            <button
              onClick={() => fileInputRef.current?.click()}
              className="rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap"
            >
              Upload from Device
            </button>
          </div>

          {localVideos.length > 0 && (
            <div className="flex items-center gap-2">
              <select
                value={selectedLocalId}
                onChange={(e) => setSelectedLocalId(e.target.value)}
                className="flex-1 min-w-0 rounded-xl border border-zinc-800 bg-[#0B0B0D] px-3 py-2 text-xs text-white focus:border-rose-500 focus:outline-none"
              >
                <option value="">Select video from library to back up...</option>
                {localVideos.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.seriesName} — Ep {v.episodeNumber} ({v.originalFileName})
                  </option>
                ))}
              </select>
              <button
                onClick={() => void handleUploadSelectedLibraryItem()}
                disabled={!selectedLocalId || Boolean(uploadProgress)}
                className="rounded-xl border border-rose-500/40 bg-rose-600/20 hover:bg-rose-600/35 px-3.5 py-2 text-xs font-semibold text-rose-300 disabled:opacity-40 whitespace-nowrap"
              >
                Backup
              </button>
            </div>
          )}

          {uploadProgress && (
            <div>
              <div className="flex justify-between text-xs text-zinc-300 mb-1 tabular-nums">
                <span className="truncate max-w-[70%]">Uploading: {uploadProgress.name}</span>
                <span>{uploadProgress.pct}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                <div className="h-full bg-rose-600 transition-all" style={{ width: `${uploadProgress.pct}%` }} />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Search & Refresh */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search videos in your Google Drive..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border border-zinc-800 bg-[#141418] pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
          />
        </div>
        <button
          onClick={() => void loadDriveData()}
          disabled={loading}
          className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-[#141418] hover:bg-zinc-800 px-4 py-2.5 text-xs font-semibold text-zinc-200 whitespace-nowrap"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-rose-500' : ''}`} />
          Refresh
        </button>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Drive Video Grid */}
      {loading && files.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-36 rounded-2xl border border-zinc-800 bg-[#141418] animate-pulse" />
          ))}
        </div>
      ) : files.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 p-10 text-center">
          <p className="text-sm text-zinc-400">No video files found in your Google Drive.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {files.map((entry) => {
            const isDownloading = downloadProgress?.id === entry.id;
            return (
              <div
                key={entry.id}
                className="rounded-2xl border border-zinc-800 bg-[#141418] p-4 flex flex-col justify-between gap-3 hover:border-zinc-700 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between text-xs text-zinc-400 mb-1">
                    <span className="text-rose-400 font-semibold truncate">
                      {entry.seriesName} · Ep {String(entry.episodeNumber).padStart(2, '0')}
                    </span>
                    <span className="font-mono tabular-nums shrink-0">{formatBytes(entry.sizeBytes)}</span>
                  </div>
                  <h4 className="text-sm font-bold text-white line-clamp-2">{entry.cleanTitle}</h4>
                  <p className="text-[11px] text-zinc-500 truncate mt-0.5">{entry.name}</p>
                </div>

                {isDownloading && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px] text-zinc-300 tabular-nums">
                      <span>Saving offline...</span>
                      <span>{downloadProgress.pct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                      <div className="h-full bg-rose-600" style={{ width: `${downloadProgress.pct}%` }} />
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    onClick={() => void onPlayDriveVideo(entry)}
                    className="flex-1 flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 py-2 text-xs font-semibold text-white"
                  >
                    <Play className="w-3.5 h-3.5 fill-white" />
                    Play
                  </button>
                  <button
                    onClick={() => void handleSaveToOffline(entry)}
                    disabled={isDownloading}
                    title="Download to Offline Library"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 disabled:opacity-50"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => setConfirmShare(entry)}
                    title="Share with Friend"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-200"
                  >
                    <Share2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => setConfirmDelete(entry)}
                    title="Delete from Google Drive"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-rose-950/60 hover:text-rose-400 text-zinc-400"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete video from Google Drive?"
        description={`Are you sure you want to permanently move "${confirmDelete?.name}" to trash in your Google Drive?`}
        confirmLabel="Delete File"
        onConfirm={() => confirmDelete && void executeDelete(confirmDelete)}
        onCancel={() => setConfirmDelete(null)}
      />

      <ConfirmDialog
        open={Boolean(confirmShare)}
        title="Enable shareable link on Google Drive?"
        description={`Sharing "${confirmShare?.name}" with a friend will set its Google Drive link permission to "Anyone with the link can view" so your friend can stream or import it.`}
        confirmLabel="Enable Link & Share"
        danger={false}
        onConfirm={() => confirmShare && void executeShare(confirmShare)}
        onCancel={() => setConfirmShare(null)}
      />
    </div>
  );
};
