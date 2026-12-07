import type { VideoItem } from '../types/video';

export interface ParsedEpisodeInfo {
  seriesName: string;
  seasonNumber: number;
  episodeNumber: number;
  cleanTitle: string;
}

const VIDEO_EXTENSIONS = /\.(mp4|mkv|webm|mov|m4v|avi|ogv|3gp)$/i;

export function isVideoFilename(name: string): boolean {
  return VIDEO_EXTENSIONS.test(name);
}

/**
 * Extracts anime/series name, season number, and episode number from messy filenames.
 * Handles patterns like:
 * - [SubsPlease] Solo Leveling - 04 (1080p) [ABC123].mkv
 * - Jujutsu.Kaisen.S02E11.1080p.mp4
 * - Attack on Titan Ep 14.mp4
 * - 02.mp4 / Episode_6.mkv
 */
export function parseAnimeFilename(fileName: string, folderHint?: string): ParsedEpisodeInfo {
  const withoutExt = fileName.replace(VIDEO_EXTENSIONS, '');

  // Strip bracketed release tags and CRC hashes
  let cleaned = withoutExt
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:1080p|720p|480p|2160p|4k|x264|x265|hevc|10bit|aac|flac|web-dl|bluray|bd|sub|dub|dual[- ]?audio)[^)]*\)/gi, ' ')
    .replace(/\b(?:1080p|720p|480p|2160p|4k|x264|x265|hevc|h\.?264|h\.?265|10bit|web-dl|webrip|bdrip|bluray|dual[- ]?audio)\b/gi, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let seasonNumber = 1;
  let episodeNumber = 1;
  let seriesPart = '';

  // 1. S02E11 or S2 E11
  const sXeY = cleaned.match(/^(.*?)\bS(\d{1,2})\s*[-_ ]?E(\d{1,4})\b(.*)$/i);
  if (sXeY) {
    seriesPart = sXeY[1].trim();
    seasonNumber = parseInt(sXeY[2], 10) || 1;
    episodeNumber = parseInt(sXeY[3], 10) || 1;
  } else {
    // 2. Episode 12 / Ep 04 / E08
    const epWord = cleaned.match(/^(.*?)\b(?:episode|ep|e)\s*[-:.#]?\s*(\d{1,4})\b(.*)$/i);
    if (epWord) {
      seriesPart = epWord[1].trim();
      episodeNumber = parseInt(epWord[2], 10) || 1;
    } else {
      // 3. "Series Name - 04" or "Series Name 04"
      const dashNum = cleaned.match(/^(.*?)\s*[-–—]\s*(\d{1,4})(?:\s+.*)?$/);
      if (dashNum && dashNum[1].trim().length > 0) {
        seriesPart = dashNum[1].trim();
        episodeNumber = parseInt(dashNum[2], 10) || 1;
      } else {
        // 4. Trailing number "Naruto 007" or pure number "2"
        const trailingNum = cleaned.match(/^(.*?)(\d{1,4})$/);
        if (trailingNum) {
          seriesPart = trailingNum[1].replace(/[-–—\s]+$/, '').trim();
          episodeNumber = parseInt(trailingNum[2], 10) || 1;
        }
      }
    }
  }

  // Fallback to folder hint if filename only had a number (e.g. "2.mp4" inside "Solo Leveling")
  let seriesName = seriesPart || (folderHint ? folderHint.replace(/[._]+/g, ' ').trim() : '') || 'Standalone Videos';
  seriesName = seriesName.replace(/^[-–—:\s]+|[-–—:\s]+$/g, '').trim() || 'Standalone Videos';

  const epLabel = `Episode ${String(episodeNumber).padStart(2, '0')}`;
  const cleanTitle = seriesName === 'Standalone Videos'
    ? (cleaned || withoutExt)
    : `${seriesName} — ${epLabel}`;

  return {
    seriesName,
    seasonNumber,
    episodeNumber,
    cleanTitle,
  };
}

/**
 * Automatically arranges episodes in strict sequential order (1, 2, 3, 4, 5, 6...)
 * regardless of upload order (e.g., 2, 1, 3, 6, 4, 5 -> 1, 2, 3, 4, 5, 6).
 */
export function sortEpisodesSequentially<
  T extends { seriesName: string; seasonNumber: number; episodeNumber: number; title: string }
>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const sDiff = a.seasonNumber - b.seasonNumber;
    if (sDiff !== 0) return sDiff;
    const eDiff = a.episodeNumber - b.episodeNumber;
    if (eDiff !== 0) return eDiff;
    return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
  });
}

/**
 * Groups library items by series, sorting each series' episodes sequentially (1, 2, 3...).
 */
export function groupBySeriesSequential(items: VideoItem[]): Array<{
  seriesName: string;
  episodes: VideoItem[];
  lastWatchedAt: number;
  completedCount: number;
}> {
  const map = new Map<string, VideoItem[]>();
  for (const item of items) {
    const key = item.seriesName || 'Standalone Videos';
    const arr = map.get(key);
    if (arr) {
      arr.push(item);
    } else {
      map.set(key, [item]);
    }
  }

  const groups = Array.from(map.entries()).map(([seriesName, eps]) => {
    const sorted = sortEpisodesSequentially(eps);
    const lastWatchedAt = sorted.reduce((max, e) => Math.max(max, e.lastWatchedAt || 0), 0);
    const completedCount = sorted.filter((e) => e.completed).length;
    return {
      seriesName,
      episodes: sorted,
      lastWatchedAt,
      completedCount,
    };
  });

  // Put series with currently watching / recent activity first, then alphabetical
  return groups.sort((a, b) => {
    if (a.lastWatchedAt !== b.lastWatchedAt) return b.lastWatchedAt - a.lastWatchedAt;
    return a.seriesName.localeCompare(b.seriesName, undefined, { sensitivity: 'base' });
  });
}

/**
 * Converts SubRip (.srt) text into HTML5-compatible WebVTT (.vtt).
 */
export function srtToVtt(rawText: string): string {
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();
  if (trimmed.startsWith('WEBVTT')) {
    return trimmed;
  }
  const normalized = trimmed
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${normalized}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value.toFixed(idx >= 2 ? 1 : 0)} ${units[idx]}`;
}
