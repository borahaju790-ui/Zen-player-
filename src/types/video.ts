export type VideoSourceType = 'offline' | 'direct' | 'drive';

export interface SubtitleTrackItem {
  id: string;
  label: string;
  language: string;
  vttText: string;
  fileName: string;
}

export interface ExternalAudioTrack {
  id: string;
  label: string;
  fileName: string;
  blob: Blob;
}

export interface VideoItem {
  id: string;
  title: string;
  originalFileName: string;
  seriesName: string;
  seasonNumber: number;
  episodeNumber: number;
  sourceType: VideoSourceType;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  thumbnailDataUrl?: string;
  driveFileId?: string;
  driveWebLink?: string;
  subtitles?: SubtitleTrackItem[];
  addedAt: number;
  lastWatchedAt?: number;
  currentTimeSec: number;
  completed: boolean;
  introStartSec?: number;
  introEndSec?: number;
  missingOnDevice?: boolean;
}

export interface WatchHistoryRecord {
  id: string;
  title: string;
  seriesName: string;
  seasonNumber: number;
  episodeNumber: number;
  sourceType: VideoSourceType;
  driveFileId?: string;
  currentTimeSec: number;
  durationSec: number;
  completed: boolean;
  lastWatchedAt: number;
  thumbnailDataUrl?: string;
}

export interface UserPublicProfile {
  uid: string;
  friendCode: string;
  displayName: string;
  photoURL?: string;
}

export interface FriendshipDoc {
  id: string;
  users: [string, string];
  userA: string;
  userB: string;
  userAName: string;
  userBName: string;
  userAPhoto?: string;
  userBPhoto?: string;
  requestedBy: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatRoomDoc {
  id: string;
  users: [string, string];
  lastMessage?: string;
  lastSenderId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatMessageDoc {
  id: string;
  participants: [string, string];
  senderId: string;
  senderName: string;
  type: 'text' | 'video_share';
  text: string;
  videoTitle?: string;
  seriesName?: string;
  episodeNumber?: number;
  driveFileId?: string;
  driveWebLink?: string;
  sourceType?: VideoSourceType;
  createdAt?: { toMillis?: () => number } | unknown;
}

export interface DriveQuota {
  limitBytes: number;
  usageBytes: number;
  usageInDriveBytes: number;
  userEmail?: string;
  userName?: string;
}

export interface DriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  webViewLink?: string;
  thumbnailLink?: string;
  modifiedTime?: string;
  seriesName: string;
  seasonNumber: number;
  episodeNumber: number;
  cleanTitle: string;
}
