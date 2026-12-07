import type { DriveFileEntry, DriveQuota } from '../types/video';
import { parseAnimeFilename, sortEpisodesSequentially } from './episodeParser';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const APP_FOLDER_NAME = 'AkaiPlay Anime';

async function driveJsonFetch<T>(url: string, token: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Google Drive error (${res.status}): ${errText}`);
  }
  return res.json() as Promise<T>;
}

export async function getDriveStorageQuota(token: string): Promise<DriveQuota> {
  const data = await driveJsonFetch<{
    storageQuota?: { limit?: string; usage?: string; usageInDrive?: string };
    user?: { emailAddress?: string; displayName?: string };
  }>(`${DRIVE_API_BASE}/about?fields=storageQuota,user`, token);

  return {
    limitBytes: Number(data.storageQuota?.limit || 15 * 1024 * 1024 * 1024),
    usageBytes: Number(data.storageQuota?.usage || 0),
    usageInDriveBytes: Number(data.storageQuota?.usageInDrive || 0),
    userEmail: data.user?.emailAddress,
    userName: data.user?.displayName,
  };
}

export async function listDriveVideos(token: string, searchText = ''): Promise<DriveFileEntry[]> {
  const escaped = searchText.trim().replace(/'/g, "\\'");
  const qParts = ["mimeType contains 'video/'", 'trashed = false'];
  if (escaped) {
    qParts.push(`name contains '${escaped}'`);
  }
  const params = new URLSearchParams({
    q: qParts.join(' and '),
    pageSize: '100',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,size,webViewLink,thumbnailLink,modifiedTime)',
  });

  const data = await driveJsonFetch<{
    files?: Array<{
      id: string;
      name: string;
      mimeType: string;
      size?: string;
      webViewLink?: string;
      thumbnailLink?: string;
      modifiedTime?: string;
    }>;
  }>(`${DRIVE_API_BASE}/files?${params.toString()}`, token);

  const mapped: DriveFileEntry[] = (data.files || []).map((f) => {
    const parsed = parseAnimeFilename(f.name);
    return {
      id: f.id,
      name: f.name,
      mimeType: f.mimeType || 'video/mp4',
      sizeBytes: Number(f.size || 0),
      webViewLink: f.webViewLink,
      thumbnailLink: f.thumbnailLink,
      modifiedTime: f.modifiedTime,
      seriesName: parsed.seriesName,
      seasonNumber: parsed.seasonNumber,
      episodeNumber: parsed.episodeNumber,
      cleanTitle: parsed.cleanTitle,
    };
  });

  return sortEpisodesSequentially(
    mapped.map((m) => ({ ...m, title: m.cleanTitle }))
  ) as unknown as DriveFileEntry[];
}

export async function ensureAkaiPlayFolder(token: string): Promise<string> {
  const params = new URLSearchParams({
    q: `name = '${APP_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
    fields: 'files(id,name)',
    pageSize: '1',
  });

  const existing = await driveJsonFetch<{ files?: Array<{ id: string }> }>(
    `${DRIVE_API_BASE}/files?${params.toString()}`,
    token
  );
  if (existing.files && existing.files.length > 0) {
    return existing.files[0].id;
  }

  const created = await driveJsonFetch<{ id: string }>(`${DRIVE_API_BASE}/files`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: APP_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  return created.id;
}

/**
 * Uploads a video file into the user's 15 GB Google Drive ("AkaiPlay Anime" folder)
 * using Drive's Resumable Upload API with live progress callbacks.
 */
export async function uploadVideoToDrive(
  token: string,
  file: Blob,
  fileName: string,
  onProgress?: (percent: number) => void
): Promise<DriveFileEntry> {
  const folderId = await ensureAkaiPlayFolder(token);
  const mimeType = file.type || 'video/mp4';

  const initRes = await fetch(`${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size,webViewLink,modifiedTime`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mimeType,
      'X-Upload-Content-Length': String(file.size),
    },
    body: JSON.stringify({
      name: fileName,
      parents: [folderId],
    }),
  });

  if (!initRes.ok) {
    const text = await initRes.text().catch(() => initRes.statusText);
    throw new Error(`Failed to initiate Google Drive upload: ${text}`);
  }

  const uploadUrl = initRes.headers.get('Location');
  if (!uploadUrl) {
    throw new Error('Missing resumable upload URL from Google Drive.');
  }

  const uploaded = await new Promise<{
    id: string;
    name: string;
    mimeType: string;
    size?: string;
    webViewLink?: string;
    modifiedTime?: string;
  }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', mimeType);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error('Invalid response from Google Drive after upload.'));
        }
      } else {
        reject(new Error(`Google Drive upload failed (${xhr.status}): ${xhr.responseText}`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error during Google Drive upload.'));
    xhr.send(file);
  });

  const parsed = parseAnimeFilename(uploaded.name || fileName);
  return {
    id: uploaded.id,
    name: uploaded.name || fileName,
    mimeType: uploaded.mimeType || mimeType,
    sizeBytes: Number(uploaded.size || file.size),
    webViewLink: uploaded.webViewLink,
    modifiedTime: uploaded.modifiedTime,
    seriesName: parsed.seriesName,
    seasonNumber: parsed.seasonNumber,
    episodeNumber: parsed.episodeNumber,
    cleanTitle: parsed.cleanTitle,
  };
}

/**
 * Fetches authenticated video bytes from Google Drive for playback or offline saving.
 */
export async function fetchDriveVideoBlob(
  token: string,
  fileId: string,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Could not stream file from Google Drive (${res.status}).`);
  }

  const contentLength = Number(res.headers.get('Content-Length') || 0);
  if (!res.body || !contentLength || !onProgress) {
    return await res.blob();
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.length;
      onProgress(Math.min(100, Math.round((received / contentLength) * 100)));
    }
  }
  const mime = res.headers.get('Content-Type') || 'video/mp4';
  return new Blob(chunks as BlobPart[], { type: mime });
}

export async function makeDriveFileShareable(token: string, fileId: string): Promise<string> {
  await driveJsonFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'reader', type: 'anyone' }),
  });

  const meta = await driveJsonFetch<{ webViewLink?: string }>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=webViewLink`,
    token
  );
  return meta.webViewLink || `https://drive.google.com/file/d/${fileId}/view`;
}

export async function deleteDriveFile(token: string, fileId: string): Promise<void> {
  const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok && res.status !== 204) {
    throw new Error(`Failed to delete Drive file (${res.status}).`);
  }
}
