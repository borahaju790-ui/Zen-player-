import type { SubtitleTrackItem, VideoItem, WatchHistoryRecord } from '../types/video';
import { parseAnimeFilename, sortEpisodesSequentially } from './episodeParser';

const DB_NAME = 'akaiplay_offline_db';
const DB_VERSION = 1;

const STORE_OFFLINE = 'offline_videos';
const STORE_DIRECT = 'direct_handles';
const STORE_HISTORY = 'watch_history';

interface StoredOfflineRecord {
  item: VideoItem;
  blob: Blob;
}

interface StoredDirectRecord {
  item: VideoItem;
  handle?: FileSystemFileHandle;
}

// Session-only fallback map when File System Access API isn't available
const sessionDirectFiles = new Map<string, File>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_OFFLINE)) {
        db.createObjectStore(STORE_OFFLINE, { keyPath: 'item.id' });
      }
      if (!db.objectStoreNames.contains(STORE_DIRECT)) {
        db.createObjectStore(STORE_DIRECT, { keyPath: 'item.id' });
      }
      if (!db.objectStoreNames.contains(STORE_HISTORY)) {
        db.createObjectStore(STORE_HISTORY, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txRequest<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

export function makeSafeId(seed: string): string {
  const clean = seed.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${clean}_${Date.now().toString(36)}_${rand}`;
}

/**
 * Extracts video duration and captures a 16:9 thumbnail frame locally in-browser.
 */
export async function extractVideoMeta(file: Blob): Promise<{
  durationSec: number;
  thumbnailDataUrl?: string;
}> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let finished = false;
    const cleanup = (res: { durationSec: number; thumbnailDataUrl?: string }) => {
      if (finished) return;
      finished = true;
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      video.load();
      resolve(res);
    };

    const timer = window.setTimeout(() => cleanup({ durationSec: 0 }), 4500);

    video.onloadedmetadata = () => {
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      const seekTarget = dur > 4 ? Math.min(dur * 0.15, 30) : Math.min(dur * 0.5, 1);
      video.currentTime = seekTarget;
    };

    video.onseeked = () => {
      window.clearTimeout(timer);
      let thumb: string | undefined;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 480;
        canvas.height = 270;
        const ctx = canvas.getContext('2d');
        if (ctx && video.videoWidth > 0) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          thumb = canvas.toDataURL('image/jpeg', 0.72);
        }
      } catch {
        thumb = undefined;
      }
      cleanup({
        durationSec: Number.isFinite(video.duration) ? video.duration : 0,
        thumbnailDataUrl: thumb,
      });
    };

    video.onerror = () => {
      window.clearTimeout(timer);
      cleanup({ durationSec: 0 });
    };

    video.src = url;
  });
}

/**
 * Saves an uploaded file/blob into IndexedDB for 100% offline playback.
 */
export async function saveOfflineVideo(
  file: File | Blob,
  fileName: string,
  options?: {
    folderHint?: string;
    driveFileId?: string;
    driveWebLink?: string;
    seriesName?: string;
    episodeNumber?: number;
    seasonNumber?: number;
  }
): Promise<VideoItem> {
  const parsed = parseAnimeFilename(fileName, options?.folderHint);
  const meta = await extractVideoMeta(file);
  const id = makeSafeId(options?.driveFileId ? `drv_${options.driveFileId}` : `off_${fileName}`);

  const item: VideoItem = {
    id,
    title: parsed.cleanTitle,
    originalFileName: fileName,
    seriesName: options?.seriesName || parsed.seriesName,
    seasonNumber: options?.seasonNumber ?? parsed.seasonNumber,
    episodeNumber: options?.episodeNumber ?? parsed.episodeNumber,
    sourceType: 'offline',
    mimeType: file.type || 'video/mp4',
    sizeBytes: file.size,
    durationSec: meta.durationSec,
    thumbnailDataUrl: meta.thumbnailDataUrl,
    driveFileId: options?.driveFileId,
    driveWebLink: options?.driveWebLink,
    subtitles: [],
    addedAt: Date.now(),
    currentTimeSec: 0,
    completed: false,
  };

  const record: StoredOfflineRecord = { item, blob: file };
  await txRequest(STORE_OFFLINE, 'readwrite', (store) => store.put(record));
  return item;
}

export async function getOfflineVideos(): Promise<VideoItem[]> {
  const records = await txRequest<StoredOfflineRecord[]>(STORE_OFFLINE, 'readonly', (store) => store.getAll());
  return sortEpisodesSequentially(records.map((r) => r.item));
}

export async function getOfflineVideoBlob(id: string): Promise<Blob | null> {
  const rec = await txRequest<StoredOfflineRecord | undefined>(STORE_OFFLINE, 'readonly', (store) => store.get(id));
  return rec?.blob || null;
}

export async function deleteOfflineVideo(id: string): Promise<void> {
  await txRequest(STORE_OFFLINE, 'readwrite', (store) => store.delete(id));
}

export async function updateOfflineVideoMetadata(
  id: string,
  patch: Partial<Pick<VideoItem, 'seriesName' | 'seasonNumber' | 'episodeNumber' | 'title' | 'subtitles' | 'introStartSec' | 'introEndSec'>>
): Promise<VideoItem | null> {
  const rec = await txRequest<StoredOfflineRecord | undefined>(STORE_OFFLINE, 'readonly', (store) => store.get(id));
  if (!rec) return null;
  const updated: StoredOfflineRecord = {
    ...rec,
    item: { ...rec.item, ...patch },
  };
  await txRequest(STORE_OFFLINE, 'readwrite', (store) => store.put(updated));
  return updated.item;
}

/**
 * Direct Play Library:
 * Stores ONLY a FileSystemFileHandle (no copy of video bytes!) or session File reference.
 * If the file is deleted from the device/SD card, verifying/opening removes it automatically.
 */
export async function addDirectPlayHandle(
  handle: FileSystemFileHandle,
  folderHint?: string
): Promise<VideoItem> {
  const file = await handle.getFile();
  const parsed = parseAnimeFilename(file.name, folderHint);
  const meta = await extractVideoMeta(file);
  const id = makeSafeId(`dir_${file.name}`);

  const item: VideoItem = {
    id,
    title: parsed.cleanTitle,
    originalFileName: file.name,
    seriesName: parsed.seriesName,
    seasonNumber: parsed.seasonNumber,
    episodeNumber: parsed.episodeNumber,
    sourceType: 'direct',
    mimeType: file.type || 'video/mp4',
    sizeBytes: file.size,
    durationSec: meta.durationSec,
    thumbnailDataUrl: meta.thumbnailDataUrl,
    subtitles: [],
    addedAt: Date.now(),
    currentTimeSec: 0,
    completed: false,
  };

  const record: StoredDirectRecord = { item, handle };
  await txRequest(STORE_DIRECT, 'readwrite', (store) => store.put(record));
  return item;
}

export async function addDirectPlaySessionFile(file: File, folderHint?: string): Promise<VideoItem> {
  const parsed = parseAnimeFilename(file.name, folderHint);
  const meta = await extractVideoMeta(file);
  const id = makeSafeId(`dir_${file.name}`);

  const item: VideoItem = {
    id,
    title: parsed.cleanTitle,
    originalFileName: file.name,
    seriesName: parsed.seriesName,
    seasonNumber: parsed.seasonNumber,
    episodeNumber: parsed.episodeNumber,
    sourceType: 'direct',
    mimeType: file.type || 'video/mp4',
    sizeBytes: file.size,
    durationSec: meta.durationSec,
    thumbnailDataUrl: meta.thumbnailDataUrl,
    subtitles: [],
    addedAt: Date.now(),
    currentTimeSec: 0,
    completed: false,
  };

  sessionDirectFiles.set(id, file);
  const record: StoredDirectRecord = { item };
  await txRequest(STORE_DIRECT, 'readwrite', (store) => store.put(record));
  return item;
}

export async function getDirectPlayVideos(): Promise<VideoItem[]> {
  const records = await txRequest<StoredDirectRecord[]>(STORE_DIRECT, 'readonly', (store) => store.getAll());
  return sortEpisodesSequentially(records.map((r) => r.item));
}

export async function resolveDirectPlayFile(id: string): Promise<{ file: File | null; deletedFromDevice: boolean }> {
  const sessionFile = sessionDirectFiles.get(id);
  if (sessionFile) {
    return { file: sessionFile, deletedFromDevice: false };
  }

  const rec = await txRequest<StoredDirectRecord | undefined>(STORE_DIRECT, 'readonly', (store) => store.get(id));
  if (!rec || !rec.handle) {
    // Session file lost across reload -> remove stale handle entry
    await txRequest(STORE_DIRECT, 'readwrite', (store) => store.delete(id));
    return { file: null, deletedFromDevice: true };
  }

  try {
    // Request read permission if needed
    const handleAny = rec.handle as FileSystemFileHandle & {
      queryPermission?: (desc: { mode: string }) => Promise<string>;
      requestPermission?: (desc: { mode: string }) => Promise<string>;
    };
    if (handleAny.queryPermission) {
      let perm = await handleAny.queryPermission({ mode: 'read' });
      if (perm !== 'granted' && handleAny.requestPermission) {
        perm = await handleAny.requestPermission({ mode: 'read' });
      }
      if (perm !== 'granted') {
        return { file: null, deletedFromDevice: false };
      }
    }
    const file = await rec.handle.getFile();
    return { file, deletedFromDevice: false };
  } catch {
    // File was deleted or moved from phone/SD card -> automatically prune from Direct Play list
    await txRequest(STORE_DIRECT, 'readwrite', (store) => store.delete(id));
    return { file: null, deletedFromDevice: true };
  }
}

export async function verifyDirectPlayFiles(): Promise<string[]> {
  const records = await txRequest<StoredDirectRecord[]>(STORE_DIRECT, 'readonly', (store) => store.getAll());
  const removedIds: string[] = [];

  for (const rec of records) {
    if (sessionDirectFiles.has(rec.item.id)) continue;
    if (!rec.handle) {
      await txRequest(STORE_DIRECT, 'readwrite', (store) => store.delete(rec.item.id));
      removedIds.push(rec.item.id);
      continue;
    }
    try {
      const handleAny = rec.handle as FileSystemFileHandle & {
        queryPermission?: (desc: { mode: string }) => Promise<string>;
      };
      if (handleAny.queryPermission) {
        const perm = await handleAny.queryPermission({ mode: 'read' });
        if (perm !== 'granted') continue;
      }
      await rec.handle.getFile();
    } catch {
      await txRequest(STORE_DIRECT, 'readwrite', (store) => store.delete(rec.item.id));
      removedIds.push(rec.item.id);
    }
  }

  return removedIds;
}

export async function deleteDirectPlayVideo(id: string): Promise<void> {
  sessionDirectFiles.delete(id);
  await txRequest(STORE_DIRECT, 'readwrite', (store) => store.delete(id));
}

export async function updateDirectVideoMetadata(
  id: string,
  patch: Partial<Pick<VideoItem, 'seriesName' | 'seasonNumber' | 'episodeNumber' | 'title' | 'subtitles' | 'introStartSec' | 'introEndSec'>>
): Promise<VideoItem | null> {
  const rec = await txRequest<StoredDirectRecord | undefined>(STORE_DIRECT, 'readonly', (store) => store.get(id));
  if (!rec) return null;
  const updated: StoredDirectRecord = {
    ...rec,
    item: { ...rec.item, ...patch },
  };
  await txRequest(STORE_DIRECT, 'readwrite', (store) => store.put(updated));
  return updated.item;
}

export async function attachSubtitleToLocalVideo(
  id: string,
  sourceType: 'offline' | 'direct',
  sub: SubtitleTrackItem
): Promise<void> {
  const storeName = sourceType === 'offline' ? STORE_OFFLINE : STORE_DIRECT;
  const rec = await txRequest<StoredOfflineRecord | StoredDirectRecord | undefined>(
    storeName,
    'readonly',
    (store) => store.get(id)
  );
  if (!rec) return;
  const existingSubs = rec.item.subtitles || [];
  rec.item.subtitles = [...existingSubs.filter((s) => s.id !== sub.id), sub];
  await txRequest(storeName, 'readwrite', (store) => store.put(rec));
}

/**
 * Watch History & Resume Tracking (works 100% offline in IndexedDB).
 */
export async function saveWatchProgress(
  item: VideoItem,
  currentTimeSec: number,
  durationSec: number
): Promise<WatchHistoryRecord> {
  const safeDur = durationSec > 0 ? durationSec : item.durationSec;
  const completed = safeDur > 0 && currentTimeSec / safeDur >= 0.92;
  const now = Date.now();

  const record: WatchHistoryRecord = {
    id: item.driveFileId ? `drv_${item.driveFileId}` : item.id,
    title: item.title,
    seriesName: item.seriesName,
    seasonNumber: item.seasonNumber,
    episodeNumber: item.episodeNumber,
    sourceType: item.sourceType,
    driveFileId: item.driveFileId,
    currentTimeSec,
    durationSec: safeDur,
    completed,
    lastWatchedAt: now,
    thumbnailDataUrl: item.thumbnailDataUrl,
  };

  await txRequest(STORE_HISTORY, 'readwrite', (store) => store.put(record));

  if (item.sourceType === 'offline') {
    const rec = await txRequest<StoredOfflineRecord | undefined>(STORE_OFFLINE, 'readonly', (s) => s.get(item.id));
    if (rec) {
      rec.item.currentTimeSec = currentTimeSec;
      rec.item.durationSec = safeDur;
      rec.item.completed = completed;
      rec.item.lastWatchedAt = now;
      await txRequest(STORE_OFFLINE, 'readwrite', (s) => s.put(rec));
    }
  } else if (item.sourceType === 'direct') {
    const rec = await txRequest<StoredDirectRecord | undefined>(STORE_DIRECT, 'readonly', (s) => s.get(item.id));
    if (rec) {
      rec.item.currentTimeSec = currentTimeSec;
      rec.item.durationSec = safeDur;
      rec.item.completed = completed;
      rec.item.lastWatchedAt = now;
      await txRequest(STORE_DIRECT, 'readwrite', (s) => s.put(rec));
    }
  }

  return record;
}

export async function getWatchHistory(): Promise<WatchHistoryRecord[]> {
  const items = await txRequest<WatchHistoryRecord[]>(STORE_HISTORY, 'readonly', (store) => store.getAll());
  return items.sort((a, b) => b.lastWatchedAt - a.lastWatchedAt);
}

export async function deleteWatchHistoryItem(id: string): Promise<void> {
  await txRequest(STORE_HISTORY, 'readwrite', (store) => store.delete(id));
}

export async function clearWatchHistory(): Promise<void> {
  await txRequest(STORE_HISTORY, 'readwrite', (store) => store.clear());
}
