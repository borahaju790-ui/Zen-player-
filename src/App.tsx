import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Cloud,
  CloudUpload,
  Edit3,
  Film,
  FolderOpen,
  HardDrive,
  History,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Smartphone,
  Trash2,
  Upload,
  Users,
  Zap,
} from 'lucide-react';
import type {
  ChatMessageDoc,
  DriveFileEntry,
  FriendshipDoc,
  SubtitleTrackItem,
  UserPublicProfile,
  VideoItem,
  WatchHistoryRecord,
} from './types/video';
import {
  formatBytes,
  formatDuration,
  groupBySeriesSequential,
  isVideoFilename,
  sortEpisodesSequentially,
} from './lib/episodeParser';
import {
  addDirectPlayHandle,
  addDirectPlaySessionFile,
  attachSubtitleToLocalVideo,
  clearWatchHistory,
  deleteDirectPlayVideo,
  deleteOfflineVideo,
  deleteWatchHistoryItem,
  getDirectPlayVideos,
  getOfflineVideoBlob,
  getOfflineVideos,
  getWatchHistory,
  resolveDirectPlayFile,
  saveOfflineVideo,
  saveWatchProgress,
  updateDirectVideoMetadata,
  updateOfflineVideoMetadata,
  verifyDirectPlayFiles,
} from './lib/offlineDb';
import {
  connectGoogleDrive,
  disconnectGoogleDrive,
  getCachedDriveToken,
  signInWithGoogleAccount,
  signOutAccount,
  subscribeAuth,
} from './lib/firebase';
import { fetchDriveVideoBlob, uploadVideoToDrive } from './lib/driveService';
import {
  ensureChatRoom,
  ensureUserProfile,
  fetchCloudWatchHistory,
  sendVideoShareMessage,
  subscribeFriendships,
  syncWatchHistoryToCloud,
} from './lib/socialService';
import { AnimePlayerModal } from './components/AnimePlayerModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { DrivePanel } from './components/DrivePanel';
import { EditEpisodeModal } from './components/EditEpisodeModal';
import { FriendsChatPanel } from './components/FriendsChatPanel';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ShareVideoModal } from './components/ShareVideoModal';

type AppTab = 'library' | 'direct' | 'drive' | 'friends' | 'history';

const BASE_URL = import.meta.env.BASE_URL;
const HERO_BACKDROP = `${BASE_URL}src/assets/images/hero_anime_cinema_1796022856526.jpg`;
const POSTER_CRIMSON = `${BASE_URL}src/assets/images/anime_poster_crimson_1796022856638.jpg`;
const POSTER_MECHA = `${BASE_URL}src/assets/images/anime_poster_mecha_1796022857411.jpg`;
const POSTER_SHRINE = `${BASE_URL}src/assets/images/anime_poster_shrine_1796022858418.jpg`;

const SERIES_POSTERS = [POSTER_CRIMSON, POSTER_MECHA, POSTER_SHRINE];

function getPosterForSeries(name: string): string {
  let sum = 0;
  for (let i = 0; i < name.length; i++) sum += name.charCodeAt(i);
  return SERIES_POSTERS[sum % SERIES_POSTERS.length];
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('library');
  const [offlineVideos, setOfflineVideos] = useState<VideoItem[]>([]);
  const [directVideos, setDirectVideos] = useState<VideoItem[]>([]);
  const [watchHistory, setWatchHistory] = useState<WatchHistoryRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Auth & Social State
  const [currentUser, setCurrentUser] = useState<UserPublicProfile | null>(null);
  const [friendships, setFriendships] = useState<FriendshipDoc[]>([]);
  const [driveToken, setDriveToken] = useState<string | null>(() => getCachedDriveToken());

  // Player State
  const [playingVideo, setPlayingVideo] = useState<VideoItem | null>(null);
  const [playingUrl, setPlayingUrl] = useState<string | null>(null);
  const [playingPlaylist, setPlayingPlaylist] = useState<VideoItem[]>([]);
  const [loadingPlayerMsg, setLoadingPlayerMsg] = useState<string | null>(null);

  // Modals
  const [editingVideo, setEditingVideo] = useState<VideoItem | null>(null);
  const [sharingVideo, setSharingVideo] = useState<VideoItem | null>(null);
  const [confirmRemoveVideo, setConfirmRemoveVideo] = useState<VideoItem | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [driveBackupStatus, setDriveBackupStatus] = useState<string | null>(null);

  // Hidden File & Folder Inputs
  const offlineFileInputRef = useRef<HTMLInputElement>(null);
  const offlineFolderInputRef = useRef<HTMLInputElement>(null);
  const directFileInputRef = useRef<HTMLInputElement>(null);
  const instantPlayInputRef = useRef<HTMLInputElement>(null);

  const notify = useCallback((msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => setStatusNotice((prev) => (prev === msg ? null : prev)), 3600);
  }, []);

  // Load Offline DB data on startup + verify Direct Play files
  const refreshLocalStores = useCallback(async () => {
    const [off, dir, hist] = await Promise.all([
      getOfflineVideos(),
      getDirectPlayVideos(),
      getWatchHistory(),
    ]);
    setOfflineVideos(off);
    setDirectVideos(dir);
    setWatchHistory(hist);
  }, []);

  useEffect(() => {
    void (async () => {
      const removed = await verifyDirectPlayFiles();
      await refreshLocalStores();
      if (removed.length > 0) {
        notify(`Removed ${removed.length} deleted device video(s) from Direct Play.`);
      }
    })();
  }, [notify, refreshLocalStores]);

  // Firebase Auth & Real-time Friendships subscription
  useEffect(() => {
    let unsubFriends: (() => void) | undefined;
    const unsubAuth = subscribeAuth((user) => {
      if (unsubFriends) {
        unsubFriends();
        unsubFriends = undefined;
      }
      if (!user) {
        setCurrentUser(null);
        setFriendships([]);
        return;
      }
      void ensureUserProfile(user).then((profile) => {
        setCurrentUser(profile);
        unsubFriends = subscribeFriendships(profile.uid, setFriendships);
        void fetchCloudWatchHistory(profile.uid).then((cloudHist) => {
          if (cloudHist.length > 0) {
            setWatchHistory((prev) => {
              const map = new Map<string, WatchHistoryRecord>();
              for (const item of [...prev, ...cloudHist]) {
                const existing = map.get(item.id);
                if (!existing || item.lastWatchedAt > existing.lastWatchedAt) {
                  map.set(item.id, item);
                }
              }
              return Array.from(map.values()).sort((a, b) => b.lastWatchedAt - a.lastWatchedAt);
            });
          }
        });
      });
    });

    return () => {
      unsubAuth();
      if (unsubFriends) unsubFriends();
    };
  }, []);

  // Clean up object URL when player closes
  const closePlayer = useCallback(() => {
    if (playingUrl && playingUrl.startsWith('blob:')) {
      URL.revokeObjectURL(playingUrl);
    }
    setPlayingVideo(null);
    setPlayingUrl(null);
    setPlayingPlaylist([]);
  }, [playingUrl]);

  // Combined local videos sorted sequentially
  const allLocalVideos = useMemo(
    () => sortEpisodesSequentially([...offlineVideos, ...directVideos]),
    [offlineVideos, directVideos]
  );

  // Unfinished / Currently watching videos pinned at the TOP!
  const continueWatchingList = useMemo(() => {
    const active = allLocalVideos.filter((v) => v.currentTimeSec > 3 && !v.completed);
    return [...active].sort((a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0));
  }, [allLocalVideos]);

  // Filtered Offline & Direct groups
  const filteredOffline = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? offlineVideos.filter(
          (v) =>
            v.title.toLowerCase().includes(q) ||
            v.seriesName.toLowerCase().includes(q) ||
            v.originalFileName.toLowerCase().includes(q)
        )
      : offlineVideos;
    return groupBySeriesSequential(list);
  }, [offlineVideos, searchQuery]);

  const filteredDirect = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? directVideos.filter(
          (v) =>
            v.title.toLowerCase().includes(q) ||
            v.seriesName.toLowerCase().includes(q) ||
            v.originalFileName.toLowerCase().includes(q)
        )
      : directVideos;
    return groupBySeriesSequential(list);
  }, [directVideos, searchQuery]);

  // Upload files or folder to Offline IndexedDB
  const handleImportOfflineFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setIsImporting(true);
    let count = 0;
    try {
      const videoFiles = Array.from(fileList).filter((f) => isVideoFilename(f.name) || f.type.startsWith('video/'));
      for (const file of videoFiles) {
        const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
        const folderHint = relPath.includes('/') ? relPath.split('/')[0] : undefined;
        await saveOfflineVideo(file, file.name, { folderHint });
        count++;
      }
      await refreshLocalStores();
      notify(
        count > 0
          ? `Saved ${count} video(s) offline and auto-sorted episodes sequentially.`
          : 'No supported video files found in selection.'
      );
    } finally {
      setIsImporting(false);
    }
  };

  // Pick Direct Play files (File System Access API -> zero app storage copy!)
  const handlePickDirectPlayFiles = async () => {
    const win = window as Window & {
      showOpenFilePicker?: (opts?: {
        multiple?: boolean;
        types?: Array<{ description: string; accept: Record<string, string[]> }>;
      }) => Promise<FileSystemFileHandle[]>;
    };

    if (win.showOpenFilePicker) {
      try {
        const handles = await win.showOpenFilePicker({
          multiple: true,
          types: [
            {
              description: 'Video Files',
              accept: { 'video/*': ['.mp4', '.mkv', '.webm', '.mov', '.m4v', '.avi'] },
            },
          ],
        });
        setIsImporting(true);
        for (const h of handles) {
          await addDirectPlayHandle(h);
        }
        await refreshLocalStores();
        setActiveTab('direct');
        notify(`Added ${handles.length} file(s) to Direct Play (zero app storage used).`);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          directFileInputRef.current?.click();
        }
      } finally {
        setIsImporting(false);
      }
    } else {
      directFileInputRef.current?.click();
    }
  };

  // Pick entire folder for Direct Play
  const handlePickDirectPlayFolder = async () => {
    const win = window as Window & {
      showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
    };
    if (!win.showDirectoryPicker) {
      notify('Folder handle picker requires Chrome/Edge; use multi-file Direct Play instead.');
      directFileInputRef.current?.click();
      return;
    }

    try {
      const dirHandle = await win.showDirectoryPicker();
      setIsImporting(true);
      let count = 0;
      const entries = (dirHandle as FileSystemDirectoryHandle & {
        values: () => AsyncIterable<FileSystemHandle>;
      }).values();
      for await (const entry of entries) {
        if (entry.kind === 'file' && isVideoFilename(entry.name)) {
          await addDirectPlayHandle(entry as FileSystemFileHandle, dirHandle.name);
          count++;
        }
      }
      await refreshLocalStores();
      setActiveTab('direct');
      notify(
        count > 0
          ? `Linked ${count} video(s) from "${dirHandle.name}" in Direct Play.`
          : 'No video files found in that folder.'
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        notify('Could not open folder for Direct Play.');
      }
    } finally {
      setIsImporting(false);
    }
  };

  const handleDirectFallbackInput = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIsImporting(true);
    let count = 0;
    try {
      for (const f of Array.from(files)) {
        if (isVideoFilename(f.name) || f.type.startsWith('video/')) {
          await addDirectPlaySessionFile(f);
          count++;
        }
      }
      await refreshLocalStores();
      setActiveTab('direct');
      notify(`Added ${count} video(s) to Direct Play.`);
    } finally {
      setIsImporting(false);
    }
  };

  // Play single video immediately without saving to library
  const handleInstantPlayFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const tempItem = await addDirectPlaySessionFile(file);
    await deleteDirectPlayVideo(tempItem.id); // Do not persist in library!
    const url = URL.createObjectURL(file);
    setPlayingVideo(tempItem);
    setPlayingUrl(url);
    setPlayingPlaylist([tempItem]);
  };

  // Launch player for any local/direct/drive VideoItem
  const handlePlayVideo = async (item: VideoItem, seriesPlaylist?: VideoItem[]) => {
    const playlist = sortEpisodesSequentially(
      seriesPlaylist || allLocalVideos.filter((v) => v.seriesName === item.seriesName)
    );
    const activePlaylist = playlist.length > 0 ? playlist : [item];

    if (item.sourceType === 'offline') {
      const blob = await getOfflineVideoBlob(item.id);
      if (!blob) {
        notify('Offline video data could not be found.');
        return;
      }
      if (playingUrl?.startsWith('blob:')) URL.revokeObjectURL(playingUrl);
      setPlayingVideo(item);
      setPlayingUrl(URL.createObjectURL(blob));
      setPlayingPlaylist(activePlaylist);
      return;
    }

    if (item.sourceType === 'direct') {
      const res = await resolveDirectPlayFile(item.id);
      if (res.deletedFromDevice || !res.file) {
        await refreshLocalStores();
        notify('This video was deleted from your device/SD card and was removed from Direct Play.');
        return;
      }
      if (playingUrl?.startsWith('blob:')) URL.revokeObjectURL(playingUrl);
      setPlayingVideo(item);
      setPlayingUrl(URL.createObjectURL(res.file));
      setPlayingPlaylist(activePlaylist);
      return;
    }

    if (item.sourceType === 'drive' && item.driveFileId) {
      if (!driveToken) {
        setActiveTab('drive');
        notify('Connect Google Drive to stream Drive videos.');
        return;
      }
      setLoadingPlayerMsg(`Buffering ${item.title} from Google Drive...`);
      try {
        const blob = await fetchDriveVideoBlob(driveToken, item.driveFileId);
        if (playingUrl?.startsWith('blob:')) URL.revokeObjectURL(playingUrl);
        setPlayingVideo(item);
        setPlayingUrl(URL.createObjectURL(blob));
        setPlayingPlaylist(activePlaylist);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Drive stream failed');
      } finally {
        setLoadingPlayerMsg(null);
      }
    }
  };

  const handlePlayDriveEntry = async (entry: DriveFileEntry) => {
    if (!driveToken) return;
    setLoadingPlayerMsg(`Streaming ${entry.cleanTitle} from Google Drive...`);
    try {
      const blob = await fetchDriveVideoBlob(driveToken, entry.id);
      const historyMatch = watchHistory.find((h) => h.driveFileId === entry.id);
      const item: VideoItem = {
        id: `drv_${entry.id}`,
        title: entry.cleanTitle,
        originalFileName: entry.name,
        seriesName: entry.seriesName,
        seasonNumber: entry.seasonNumber,
        episodeNumber: entry.episodeNumber,
        sourceType: 'drive',
        mimeType: entry.mimeType,
        sizeBytes: entry.sizeBytes,
        durationSec: historyMatch?.durationSec || 0,
        driveFileId: entry.id,
        driveWebLink: entry.webViewLink,
        addedAt: Date.now(),
        currentTimeSec: historyMatch?.currentTimeSec || 0,
        completed: historyMatch?.completed || false,
      };
      if (playingUrl?.startsWith('blob:')) URL.revokeObjectURL(playingUrl);
      setPlayingVideo(item);
      setPlayingUrl(URL.createObjectURL(blob));
      setPlayingPlaylist([item]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to stream Drive video');
    } finally {
      setLoadingPlayerMsg(null);
    }
  };

  const handleProgressSave = useCallback(
    async (item: VideoItem, currentTimeSec: number, durationSec: number) => {
      await saveWatchProgress(item, currentTimeSec, durationSec);
      await refreshLocalStores();
      if (currentUser) {
        void syncWatchHistoryToCloud(currentUser.uid, item, currentTimeSec, durationSec);
      }
    },
    [currentUser, refreshLocalStores]
  );

  const handleAttachSubtitle = useCallback(
    async (item: VideoItem, sub: SubtitleTrackItem) => {
      if (item.sourceType === 'offline' || item.sourceType === 'direct') {
        await attachSubtitleToLocalVideo(item.id, item.sourceType, sub);
        await refreshLocalStores();
      }
    },
    [refreshLocalStores]
  );

  const handleSaveToDriveFromCard = async (item: VideoItem) => {
    let token = driveToken;
    if (!token) {
      try {
        const res = await connectGoogleDrive();
        token = res.accessToken;
        setDriveToken(token);
      } catch {
        notify('Google Drive connection cancelled.');
        return;
      }
    }

    let blob: Blob | null = null;
    if (item.sourceType === 'offline') {
      blob = await getOfflineVideoBlob(item.id);
    } else if (item.sourceType === 'direct') {
      const res = await resolveDirectPlayFile(item.id);
      blob = res.file;
    }

    if (!blob) {
      notify('Could not read local video file for Drive upload.');
      return;
    }

    setDriveBackupStatus(`Uploading ${item.title} to Google Drive: 0%`);
    try {
      await uploadVideoToDrive(token, blob, item.originalFileName, (pct) => {
        setDriveBackupStatus(`Uploading ${item.title} to Google Drive: ${pct}%`);
      });
      setDriveBackupStatus(null);
      notify(`Saved "${item.title}" to your 15 GB Google Drive!`);
    } catch (err) {
      setDriveBackupStatus(null);
      notify(err instanceof Error ? err.message : 'Upload to Drive failed');
    }
  };

  const handleOpenSharedDriveMessage = (msg: ChatMessageDoc) => {
    if (msg.driveFileId && driveToken) {
      void handlePlayDriveEntry({
        id: msg.driveFileId,
        name: msg.videoTitle || 'Shared Episode',
        mimeType: 'video/mp4',
        sizeBytes: 0,
        webViewLink: msg.driveWebLink,
        seriesName: msg.seriesName || 'Shared Anime',
        seasonNumber: 1,
        episodeNumber: msg.episodeNumber || 1,
        cleanTitle: msg.videoTitle || 'Shared Episode',
      });
    } else if (msg.driveWebLink) {
      const anchor = document.createElement('a');
      anchor.href = msg.driveWebLink;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.click();
    }
  };

  const handleSendShareToFriend = async (
    friendUid: string,
    _friendName: string,
    video: VideoItem,
    note: string
  ) => {
    if (!currentUser) return;
    const chatId = await ensureChatRoom(currentUser.uid, friendUid);
    const pair: [string, string] =
      currentUser.uid < friendUid ? [currentUser.uid, friendUid] : [friendUid, currentUser.uid];
    await sendVideoShareMessage(chatId, pair, currentUser, {
      videoTitle: video.title,
      seriesName: video.seriesName,
      episodeNumber: video.episodeNumber,
      sourceType: video.sourceType,
      driveFileId: video.driveFileId,
      driveWebLink: video.driveWebLink,
      note,
    });
    notify('Episode shared in chat!');
  };

  const handleDeleteLocalVideo = async (item: VideoItem) => {
    if (item.sourceType === 'offline') {
      await deleteOfflineVideo(item.id);
    } else if (item.sourceType === 'direct') {
      await deleteDirectPlayVideo(item.id);
    }
    setConfirmRemoveVideo(null);
    await refreshLocalStores();
    notify(`Removed "${item.title}" from ${item.sourceType === 'offline' ? 'Offline Library' : 'Direct Play'}.`);
  };

  const pendingFriendCount = useMemo(
    () =>
      friendships.filter((f) => f.status === 'pending' && currentUser && f.requestedBy !== currentUser.uid).length,
    [friendships, currentUser]
  );

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-zinc-100 pb-24 lg:pb-12">
      {/* Hidden File & Folder Inputs */}
      <input
        ref={offlineFileInputRef}
        type="file"
        multiple
        accept="video/*,.mkv,.mp4,.webm,.mov,.m4v"
        className="hidden"
        onChange={(e) => {
          void handleImportOfflineFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={offlineFolderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          void handleImportOfflineFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={directFileInputRef}
        type="file"
        multiple
        accept="video/*,.mkv,.mp4,.webm,.mov,.m4v"
        className="hidden"
        onChange={(e) => {
          void handleDirectFallbackInput(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={instantPlayInputRef}
        type="file"
        accept="video/*,.mkv,.mp4,.webm,.mov,.m4v"
        className="hidden"
        onChange={(e) => {
          void handleInstantPlayFile(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Top Navigation Bar (Strict 3-Zone Top Bar Contract) */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#0B0B0D]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            onClick={() => setActiveTab('library')}
            className="font-display text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <span className="text-rose-600">Akai</span>
            <span>Play</span>
          </button>

          {/* Zone 2: 5 Single-Line Navigation Links */}
          <nav className="hidden lg:flex items-center gap-7 text-sm font-medium">
            {([
              { id: 'library', label: 'Library' },
              { id: 'direct', label: 'Direct Play' },
              { id: 'drive', label: 'Google Drive' },
              { id: 'friends', label: pendingFriendCount > 0 ? `Friends (${pendingFriendCount})` : 'Friends' },
              { id: 'history', label: 'History' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                  activeTab === tab.id
                    ? 'border-rose-600 text-white font-semibold'
                    : 'border-transparent text-zinc-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton />
            <button
              onClick={() => offlineFileInputRef.current?.click()}
              className="flex items-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              Upload Video
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 space-y-8">
        {/* Global Status / Drive Upload Progress Toast */}
        {(statusNotice || driveBackupStatus || loadingPlayerMsg) && (
          <div className="rounded-xl border border-rose-500/40 bg-[#141418] px-4 py-3 text-xs font-medium text-zinc-100 flex items-center justify-between gap-4">
            <span>{loadingPlayerMsg || driveBackupStatus || statusNotice}</span>
            {isImporting && <RefreshCw className="w-4 h-4 text-rose-500 animate-spin shrink-0" />}
          </div>
        )}

        {/* TAB 1: OFFLINE LIBRARY */}
        {activeTab === 'library' && (
          <div className="space-y-8">
            {/* CONTINUE WATCHING PINNED AT VERY TOP */}
            {continueWatchingList.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold text-white">Continue Watching</h2>
                    <p className="text-xs text-zinc-400">Pick up unfinished episodes right where you left off</p>
                  </div>
                </div>

                {/* Primary Currently Watching Spotlight + Queue */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                  {(() => {
                    const top = continueWatchingList[0];
                    const pct = top.durationSec > 0 ? Math.min(100, Math.round((top.currentTimeSec / top.durationSec) * 100)) : 0;
                    return (
                      <div className="lg:col-span-7 relative rounded-2xl overflow-hidden border border-zinc-800 bg-[#141418] min-h-[240px] flex flex-col justify-end">
                        <img
                          src={top.thumbnailDataUrl || HERO_BACKDROP}
                          alt={top.title}
                          referrerPolicy="no-referrer"
                          className="absolute inset-0 w-full h-full object-cover opacity-55"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/75 to-black/25" />
                        <div className="relative z-10 p-5 sm:p-6 space-y-3">
                          <div className="flex items-center gap-2 text-xs font-medium text-rose-400">
                            <span>{top.seriesName}</span>
                            <span aria-hidden="true">·</span>
                            <span>Season {top.seasonNumber} Episode {top.episodeNumber}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{formatDuration(top.currentTimeSec)} / {formatDuration(top.durationSec)}</span>
                          </div>
                          <h3 className="text-xl sm:text-2xl font-bold text-white line-clamp-1">{top.title}</h3>
                          <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                            <div className="h-full bg-rose-600" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="flex flex-wrap items-center gap-3 pt-1">
                            <button
                              onClick={() => void handlePlayVideo(top)}
                              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-5 py-2.5 text-xs font-bold text-white transition-colors"
                            >
                              <Play className="w-4 h-4 fill-white" />
                              Resume ({pct}%)
                            </button>
                            <button
                              onClick={() => setSharingVideo(top)}
                              className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900/90 hover:bg-zinc-800 px-4 py-2.5 text-xs font-semibold text-zinc-200"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                              Share
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="lg:col-span-5 rounded-2xl border border-zinc-800 bg-[#141418] p-4 space-y-2.5 flex flex-col justify-between">
                    <h3 className="text-xs font-bold text-zinc-400">In Progress Queue</h3>
                    <div className="space-y-2 flex-1 overflow-y-auto max-h-[210px]">
                      {continueWatchingList.slice(0, 4).map((item) => {
                        const pct = item.durationSec > 0 ? Math.min(100, Math.round((item.currentTimeSec / item.durationSec) * 100)) : 0;
                        return (
                          <button
                            key={item.id}
                            onClick={() => void handlePlayVideo(item)}
                            className="w-full flex items-center justify-between gap-3 rounded-xl bg-[#0B0B0D] hover:bg-zinc-900 border border-zinc-800/80 p-2.5 text-left transition-colors"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-white truncate">
                                Ep {String(item.episodeNumber).padStart(2, '0')} · {item.seriesName}
                              </p>
                              <p className="text-[11px] text-zinc-400 tabular-nums mt-0.5">
                                {formatDuration(item.currentTimeSec)} left · {pct}%
                              </p>
                            </div>
                            <Play className="w-4 h-4 text-rose-500 shrink-0" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Cinematic Hero when Library is Empty (or compact Upload Toolbar when populated) */}
            {offlineVideos.length === 0 ? (
              <section className="relative rounded-3xl overflow-hidden border border-zinc-800 bg-[#141418]">
                <img
                  src={HERO_BACKDROP}
                  alt="AkaiPlay anime rooftop skyline"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover opacity-50"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-[#0B0B0D] via-[#0B0B0D]/85 to-transparent" />
                <div className="relative z-10 p-6 sm:p-10 lg:p-14 max-w-2xl space-y-5">
                  <p className="text-xs font-semibold text-rose-500 tracking-wide">
                    Offline Anime Cinema · Smart Episode Ordering
                  </p>
                  <h1 className="text-3xl sm:text-5xl font-bold text-white leading-tight [text-wrap:balance]">
                    Your Offline Anime Theater, Built for Binge Speed.
                  </h1>
                  <p className="text-sm sm:text-base text-zinc-300 leading-relaxed">
                    Import videos or entire folders from your Gallery, SD Card, or Google Drive. Episodes uploaded in any order automatically arrange 1, 2, 3, 4, 5, 6 with Skip Intro, Subtitles, Gestures, and Friend Chat.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      onClick={() => offlineFileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-rose-950/50 transition-colors"
                    >
                      <Upload className="w-4 h-4" />
                      Upload Videos (Offline)
                    </button>
                    <button
                      onClick={() => offlineFolderInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900/90 hover:bg-zinc-800 px-5 py-3 text-sm font-semibold text-white transition-colors"
                    >
                      <FolderOpen className="w-4 h-4 text-rose-500" />
                      Import Folder
                    </button>
                    <button
                      onClick={() => instantPlayInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-[#0B0B0D]/80 hover:bg-zinc-900 px-4 py-3 text-sm font-medium text-zinc-200 transition-colors"
                    >
                      <Zap className="w-4 h-4 text-rose-500" />
                      Direct Play One Video
                    </button>
                  </div>
                </div>
              </section>
            ) : (
              /* Library Action Toolbar */
              <section className="flex flex-col md:flex-row md:items-center justify-between gap-4 rounded-2xl border border-zinc-800 bg-[#141418] p-4">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search anime series or episodes..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full rounded-xl border border-zinc-800 bg-[#0B0B0D] pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    onClick={() => offlineFileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Add Files
                  </button>
                  <button
                    onClick={() => offlineFolderInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-4 py-2.5 text-xs font-semibold text-zinc-200 whitespace-nowrap"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-rose-500" />
                    Add Folder
                  </button>
                  <button
                    onClick={() => instantPlayInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-4 py-2.5 text-xs font-semibold text-zinc-200 whitespace-nowrap"
                  >
                    <Zap className="w-3.5 h-3.5 text-rose-500" />
                    Play Without Saving
                  </button>
                </div>
              </section>
            )}

            {/* Series Shelves (Sequential Episode Order 1, 2, 3, 4...) */}
            {filteredOffline.length > 0 ? (
              <section className="space-y-8">
                {filteredOffline.map((group) => (
                  <div key={group.seriesName} className="space-y-4">
                    <div className="flex items-center justify-between border-b border-zinc-800/80 pb-2.5">
                      <div className="flex items-center gap-3 min-w-0">
                        <img
                          src={getPosterForSeries(group.seriesName)}
                          alt={group.seriesName}
                          referrerPolicy="no-referrer"
                          className="w-9 h-12 rounded-lg object-cover border border-zinc-800 shrink-0"
                        />
                        <div className="min-w-0">
                          <h2 className="text-lg font-bold text-white truncate">{group.seriesName}</h2>
                          <p className="text-xs text-zinc-400 tabular-nums">
                            {group.episodes.length} Episodes · Auto-sorted 1–{group.episodes[group.episodes.length - 1]?.episodeNumber} · {group.completedCount} Watched
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {group.episodes.map((ep) => {
                        const pct = ep.durationSec > 0 ? Math.min(100, Math.round((ep.currentTimeSec / ep.durationSec) * 100)) : 0;
                        return (
                          <div
                            key={ep.id}
                            className="rounded-2xl border border-zinc-800 bg-[#141418] overflow-hidden flex flex-col justify-between hover:border-zinc-700 transition-colors"
                          >
                            <div
                              onClick={() => void handlePlayVideo(ep, group.episodes)}
                              className="relative aspect-video bg-zinc-950 cursor-pointer group overflow-hidden"
                            >
                              {ep.thumbnailDataUrl ? (
                                <img
                                  src={ep.thumbnailDataUrl}
                                  alt={ep.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                />
                              ) : (
                                <img
                                  src={getPosterForSeries(ep.seriesName)}
                                  alt={ep.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover opacity-50"
                                />
                              )}
                              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                              <div className="absolute inset-0 flex items-center justify-center opacity-85 group-hover:opacity-100 transition-opacity">
                                <div className="w-12 h-12 rounded-full bg-rose-600/90 flex items-center justify-center shadow-xl">
                                  <Play className="w-5 h-5 fill-white text-white ml-0.5" />
                                </div>
                              </div>
                              <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-xs text-white">
                                <span className="font-bold tabular-nums">
                                  EP {String(ep.episodeNumber).padStart(2, '0')}
                                </span>
                                <span className="font-mono tabular-nums text-zinc-200">
                                  {formatDuration(ep.durationSec)}
                                </span>
                              </div>
                              {pct > 0 && (
                                <div className="absolute bottom-0 inset-x-0 h-1 bg-zinc-800">
                                  <div className="h-full bg-rose-600" style={{ width: `${pct}%` }} />
                                </div>
                              )}
                            </div>

                            <div className="p-4 space-y-3">
                              <div>
                                <h3 className="text-sm font-bold text-white line-clamp-1">{ep.title}</h3>
                                <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                                  Season {ep.seasonNumber} · {formatBytes(ep.sizeBytes)} · {ep.completed ? 'Completed' : pct > 0 ? `${pct}% watched` : 'Ready offline'}
                                </p>
                              </div>
                              <div className="flex items-center justify-between gap-2 pt-1 border-t border-zinc-800/70">
                                <button
                                  onClick={() => void handlePlayVideo(ep, group.episodes)}
                                  className="text-xs font-semibold text-rose-400 hover:text-rose-300 whitespace-nowrap"
                                >
                                  {pct > 0 && !ep.completed ? 'Resume' : 'Watch Now'}
                                </button>
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => setEditingVideo(ep)}
                                    title="Edit Episode Number"
                                    className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    onClick={() => void handleSaveToDriveFromCard(ep)}
                                    title="Save to Google Drive (15 GB)"
                                    className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
                                  >
                                    <CloudUpload className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    onClick={() => setSharingVideo(ep)}
                                    title="Share with Friend"
                                    className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
                                  >
                                    <Share2 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    onClick={() => setConfirmRemoveVideo(ep)}
                                    title="Delete from Offline Library"
                                    className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-950/40"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </section>
            ) : (
              /* Showcase Cards when Offline Library is Empty */
              <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {[
                  {
                    img: POSTER_CRIMSON,
                    title: 'Auto Episode Sorting',
                    desc: 'Upload episodes in any order (2, 1, 3, 6, 4, 5) — AkaiPlay parses series & episode numbers and arranges them 1, 2, 3, 4, 5, 6 automatically.',
                  },
                  {
                    img: POSTER_MECHA,
                    title: 'Direct Play (Zero Storage Copy)',
                    desc: 'Link multiple videos straight from your phone or SD card. If you delete a video on your phone, it disappears from Direct Play automatically.',
                  },
                  {
                    img: POSTER_SHRINE,
                    title: 'Drive 15 GB & Friend Chat',
                    desc: 'Back up episodes to your own 15 GB Google Drive, connect with friends via your unique UID, chat live, and share episodes.',
                  },
                ].map((card) => (
                  <div key={card.title} className="rounded-2xl border border-zinc-800 bg-[#141418] overflow-hidden">
                    <div className="h-44 overflow-hidden bg-zinc-950">
                      <img
                        src={card.img}
                        alt={card.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover opacity-85"
                      />
                    </div>
                    <div className="p-5">
                      <h3 className="text-base font-bold text-white">{card.title}</h3>
                      <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed">{card.desc}</p>
                    </div>
                  </div>
                ))}
              </section>
            )}
          </div>
        )}

        {/* TAB 2: DIRECT PLAY LIBRARY (ZERO STORAGE COPY) */}
        {activeTab === 'direct' && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-zinc-800 bg-[#141418] p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-xl font-bold text-white flex items-center gap-2">
                  <Smartphone className="w-5 h-5 text-rose-500" />
                  Direct Play Library (Phone / SD Card)
                </h2>
                <p className="text-xs sm:text-sm text-zinc-400 max-w-2xl">
                  Selected videos are NOT copied into app storage—they stream straight from your device or SD card. If you delete a video from your phone, AkaiPlay detects it and removes it from this list automatically.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  onClick={() => void handlePickDirectPlayFiles()}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Select Multiple Videos
                </button>
                <button
                  onClick={() => void handlePickDirectPlayFolder()}
                  className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-4 py-2.5 text-xs font-semibold text-zinc-200 whitespace-nowrap"
                >
                  <FolderOpen className="w-4 h-4 text-rose-500" />
                  Link Folder
                </button>
                <button
                  onClick={() => instantPlayInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-4 py-2.5 text-xs font-semibold text-zinc-200 whitespace-nowrap"
                >
                  <Zap className="w-4 h-4 text-rose-500" />
                  Instant Play (No List)
                </button>
                <button
                  onClick={async () => {
                    const removed = await verifyDirectPlayFiles();
                    await refreshLocalStores();
                    notify(
                      removed.length > 0
                        ? `Removed ${removed.length} file(s) deleted from device.`
                        : 'All Direct Play files verified present on device.'
                    );
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-[#0B0B0D] hover:bg-zinc-900 px-3.5 py-2.5 text-xs font-medium text-zinc-300 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Sync Device
                </button>
              </div>
            </div>

            {filteredDirect.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-800 p-12 text-center space-y-3">
                <HardDrive className="w-8 h-8 text-zinc-600 mx-auto" />
                <p className="text-sm font-semibold text-zinc-300">No Direct Play videos linked yet</p>
                <p className="text-xs text-zinc-500 max-w-md mx-auto">
                  Select multiple episodes or a folder from your device storage. They stay on your device without taking extra app space.
                </p>
              </div>
            ) : (
              <div className="space-y-8">
                {filteredDirect.map((group) => (
                  <div key={group.seriesName} className="space-y-3">
                    <h3 className="text-base font-bold text-white border-b border-zinc-800 pb-2">
                      {group.seriesName} ({group.episodes.length} Episodes)
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {group.episodes.map((ep) => {
                        const pct = ep.durationSec > 0 ? Math.min(100, Math.round((ep.currentTimeSec / ep.durationSec) * 100)) : 0;
                        return (
                          <div
                            key={ep.id}
                            className="rounded-2xl border border-zinc-800 bg-[#141418] p-4 flex flex-col justify-between gap-3 hover:border-zinc-700 transition-colors"
                          >
                            <div className="flex items-start gap-3">
                              <button
                                onClick={() => void handlePlayVideo(ep, group.episodes)}
                                className="w-14 h-14 rounded-xl bg-rose-600/15 border border-rose-500/30 flex items-center justify-center shrink-0 hover:bg-rose-600/30 transition-colors"
                              >
                                <Play className="w-5 h-5 text-rose-500 fill-rose-500" />
                              </button>
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-bold text-rose-400 tabular-nums">
                                  S{String(ep.seasonNumber).padStart(2, '0')} · EP {String(ep.episodeNumber).padStart(2, '0')}
                                </p>
                                <h4 className="text-sm font-bold text-white truncate">{ep.title}</h4>
                                <p className="text-[11px] text-zinc-400 tabular-nums mt-0.5">
                                  Device File · {formatBytes(ep.sizeBytes)} · {formatDuration(ep.durationSec)}
                                </p>
                              </div>
                            </div>

                            {pct > 0 && (
                              <div className="h-1 rounded-full bg-zinc-800 overflow-hidden">
                                <div className="h-full bg-rose-600" style={{ width: `${pct}%` }} />
                              </div>
                            )}

                            <div className="flex items-center justify-between pt-1 border-t border-zinc-800/70">
                              <button
                                onClick={() => void handlePlayVideo(ep, group.episodes)}
                                className="text-xs font-semibold text-rose-400 hover:text-rose-300"
                              >
                                {pct > 0 ? `Resume (${pct}%)` : 'Play from Device'}
                              </button>
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => setEditingVideo(ep)}
                                  title="Edit Episode Number"
                                  className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => void handleSaveToDriveFromCard(ep)}
                                  title="Save to Google Drive"
                                  className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
                                >
                                  <CloudUpload className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => setConfirmRemoveVideo(ep)}
                                  title="Remove from Direct Play list"
                                  className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-rose-950/40"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: GOOGLE DRIVE (15 GB STORAGE & STREAMING) */}
        {activeTab === 'drive' && (
          <DrivePanel
            driveToken={driveToken}
            localVideos={allLocalVideos}
            onConnectDrive={async () => {
              try {
                const res = await connectGoogleDrive();
                setDriveToken(res.accessToken);
                notify(`Google Drive connected (${res.email || 'Active'}).`);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Google Drive connection failed');
              }
            }}
            onDisconnectDrive={async () => {
              await disconnectGoogleDrive();
              setDriveToken(null);
              notify('Google Drive disconnected.');
            }}
            onPlayDriveVideo={handlePlayDriveEntry}
            onSavedOffline={(saved) => {
              void refreshLocalStores();
              notify(`Saved "${saved.title}" to Offline Library!`);
            }}
            onShareDriveVideo={(item) => setSharingVideo(item)}
          />
        )}

        {/* TAB 4: FRIENDS, UID & REAL-TIME CHAT */}
        {activeTab === 'friends' && (
          <FriendsChatPanel
            currentUser={currentUser}
            friendships={friendships}
            allLocalVideos={allLocalVideos}
            onSignIn={async () => {
              try {
                await signInWithGoogleAccount();
                notify('Signed in with Google!');
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Google sign-in failed');
              }
            }}
            onSignOut={async () => {
              await signOutAccount();
              setDriveToken(null);
              notify('Signed out.');
            }}
            onOpenSharedDriveLink={handleOpenSharedDriveMessage}
          />
        )}

        {/* TAB 5: WATCH HISTORY */}
        {activeTab === 'history' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-white flex items-center gap-2">
                  <History className="w-5 h-5 text-rose-500" />
                  Watch History
                </h2>
                <p className="text-xs text-zinc-400">
                  Saved offline locally {currentUser ? 'and synced to your Google account' : ''}
                </p>
              </div>
              {watchHistory.length > 0 && (
                <button
                  onClick={() => setConfirmClearHistory(true)}
                  className="rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-rose-950/50 hover:text-rose-400 px-3.5 py-2 text-xs font-semibold text-zinc-300 whitespace-nowrap"
                >
                  Clear All History
                </button>
              )}
            </div>

            {watchHistory.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-800 p-12 text-center">
                <Clock className="w-8 h-8 text-zinc-600 mx-auto mb-2" />
                <p className="text-sm text-zinc-400">No watch history yet. Play any episode to start tracking!</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {watchHistory.map((h) => {
                  const pct = h.durationSec > 0 ? Math.min(100, Math.round((h.currentTimeSec / h.durationSec) * 100)) : 0;
                  const matchingLocal = allLocalVideos.find((v) => v.id === h.id || (h.driveFileId && v.driveFileId === h.driveFileId));
                  return (
                    <div
                      key={h.id}
                      className="rounded-2xl border border-zinc-800 bg-[#141418] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-12 h-12 rounded-xl bg-[#0B0B0D] border border-zinc-800 flex items-center justify-center shrink-0">
                          {h.completed ? (
                            <CheckCircle2 className="w-5 h-5 text-rose-500" />
                          ) : (
                            <Film className="w-5 h-5 text-zinc-400" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-rose-400 truncate">
                            {h.seriesName} · S{String(h.seasonNumber).padStart(2, '0')} · Ep {String(h.episodeNumber).padStart(2, '0')}
                          </p>
                          <h3 className="text-sm font-bold text-white truncate">{h.title}</h3>
                          <p className="text-xs text-zinc-400 tabular-nums mt-0.5">
                            {formatDuration(h.currentTimeSec)} / {formatDuration(h.durationSec)} ({pct}%) · {h.sourceType}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {matchingLocal ? (
                          <button
                            onClick={() => void handlePlayVideo(matchingLocal)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white"
                          >
                            <Play className="w-3.5 h-3.5 fill-white" />
                            {h.completed ? 'Rewatch' : 'Resume'}
                          </button>
                        ) : h.driveFileId && driveToken ? (
                          <button
                            onClick={() =>
                              void handlePlayDriveEntry({
                                id: h.driveFileId!,
                                name: h.title,
                                mimeType: 'video/mp4',
                                sizeBytes: 0,
                                seriesName: h.seriesName,
                                seasonNumber: h.seasonNumber,
                                episodeNumber: h.episodeNumber,
                                cleanTitle: h.title,
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white"
                          >
                            <Play className="w-3.5 h-3.5 fill-white" />
                            Stream Drive
                          </button>
                        ) : null}

                        <button
                          onClick={async () => {
                            await deleteWatchHistoryItem(h.id);
                            await refreshLocalStores();
                          }}
                          className="p-2 rounded-xl border border-zinc-800 bg-[#0B0B0D] text-zinc-400 hover:text-rose-400"
                          title="Remove entry"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation Bar (Thumb Zone <= 15% height) */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-zinc-800 bg-[#0B0B0D]/95 backdrop-blur-md">
        <div className="grid grid-cols-5 h-16 items-center">
          {([
            { id: 'library', label: 'Library', icon: Layers },
            { id: 'direct', label: 'Direct', icon: Smartphone },
            { id: 'drive', label: 'Drive', icon: Cloud },
            { id: 'friends', label: 'Friends', icon: Users },
            { id: 'history', label: 'History', icon: History },
          ] as const).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center h-full transition-colors ${
                  active ? 'text-rose-500' : 'text-zinc-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-medium mt-1">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator />

      {/* Fullscreen Gesture Anime Video Player */}
      {playingVideo && playingUrl && (
        <AnimePlayerModal
          video={playingVideo}
          videoUrl={playingUrl}
          playlist={playingPlaylist}
          onClose={closePlayer}
          onSelectEpisode={(nextEp) => void handlePlayVideo(nextEp, playingPlaylist)}
          onProgressSave={(item, cur, dur) => void handleProgressSave(item, cur, dur)}
          onAttachSubtitle={(item, sub) => void handleAttachSubtitle(item, sub)}
          onShareToFriend={(item) => setSharingVideo(item)}
          onSaveToDrive={
            playingVideo.sourceType !== 'drive'
              ? (item) => void handleSaveToDriveFromCard(item)
              : undefined
          }
        />
      )}

      {/* Modals */}
      <EditEpisodeModal
        key={editingVideo?.id || 'edit-none'}
        video={editingVideo}
        onClose={() => setEditingVideo(null)}
        onSave={async (id, sourceType, updates) => {
          if (sourceType === 'offline') {
            await updateOfflineVideoMetadata(id, updates);
          } else {
            await updateDirectVideoMetadata(id, updates);
          }
          await refreshLocalStores();
          notify('Episode metadata updated and auto-sorted sequentially.');
        }}
      />

      <ShareVideoModal
        video={sharingVideo}
        currentUser={currentUser}
        friends={friendships}
        onClose={() => setSharingVideo(null)}
        onSendShare={handleSendShareToFriend}
      />

      <ConfirmDialog
        open={Boolean(confirmRemoveVideo)}
        title="Remove video from library?"
        description={`Remove "${confirmRemoveVideo?.title}" from your ${
          confirmRemoveVideo?.sourceType === 'offline' ? 'Offline Library' : 'Direct Play list'
        }?`}
        confirmLabel="Remove"
        onConfirm={() => confirmRemoveVideo && void handleDeleteLocalVideo(confirmRemoveVideo)}
        onCancel={() => setConfirmRemoveVideo(null)}
      />

      <ConfirmDialog
        open={confirmClearHistory}
        title="Clear all local watch history?"
        description="This removes all saved resume timestamps from your offline watch history."
        confirmLabel="Clear History"
        onConfirm={async () => {
          await clearWatchHistory();
          await refreshLocalStores();
          setConfirmClearHistory(false);
          notify('Watch history cleared.');
        }}
        onCancel={() => setConfirmClearHistory(false)}
      />
    </div>
  );
}
