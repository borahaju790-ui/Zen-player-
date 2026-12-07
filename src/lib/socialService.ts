import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type {
  ChatMessageDoc,
  FriendshipDoc,
  UserPublicProfile,
  VideoItem,
  VideoSourceType,
  WatchHistoryRecord,
} from '../types/video';
import { db, handleFirestoreError, OperationType } from './firebase';

function deriveFriendCode(uid: string): string {
  // Deterministic 6-char alphanumeric code derived from uid hash so each user gets a clean short UID
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let hash = 2166136261;
  for (let i = 0; i < uid.length; i++) {
    hash ^= uid.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let code = '';
  let val = hash >>> 0;
  for (let i = 0; i < 6; i++) {
    code += alphabet[val % alphabet.length];
    val = Math.floor(val / alphabet.length) + (uid.charCodeAt(i % uid.length) || 7);
  }
  return `AKAI-${code}`;
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export function getPairId(uid1: string, uid2: string): string {
  return uid1 < uid2 ? `${uid1}_${uid2}` : `${uid2}_${uid1}`;
}

export async function ensureUserProfile(user: User): Promise<UserPublicProfile> {
  const uid = user.uid;
  const displayName = (user.displayName || user.email?.split('@')[0] || 'Anime Viewer').slice(0, 80);
  const photoURL = (user.photoURL || '').slice(0, 500);

  const publicRef = doc(db, 'users_public', uid);
  const privateRef = doc(db, 'users_private', uid);

  try {
    const existingPrivate = await getDoc(privateRef);
    let friendCode = deriveFriendCode(uid);

    if (existingPrivate.exists()) {
      friendCode = (existingPrivate.data().friendCode as string) || friendCode;
      await updateDoc(privateRef, {
        email: (user.email || '').slice(0, 254),
        updatedAt: serverTimestamp(),
      });
    } else {
      // Ensure friendCode is unique in friend_codes
      const codeRef = doc(db, 'friend_codes', friendCode);
      const codeSnap = await getDoc(codeRef);
      if (codeSnap.exists() && codeSnap.data().uid !== uid) {
        const suffix = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 6).padEnd(6, 'X');
        friendCode = `AKAI-${suffix}`;
      }

      await setDoc(doc(db, 'friend_codes', friendCode), {
        uid,
        friendCode,
        displayName,
        photoURL,
        createdAt: serverTimestamp(),
      });

      await setDoc(privateRef, {
        uid,
        email: (user.email || '').slice(0, 254),
        friendCode,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const existingPublic = await getDoc(publicRef);
    if (existingPublic.exists()) {
      await updateDoc(publicRef, {
        displayName,
        photoURL,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(publicRef, {
        uid,
        friendCode,
        displayName,
        photoURL,
        updatedAt: serverTimestamp(),
      });
    }

    return { uid, friendCode, displayName, photoURL };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users_public/${uid}`);
  }
}

export async function lookupUserByUidOrCode(input: string): Promise<UserPublicProfile | null> {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase();
  if (/^AKAI-[A-Z0-9]{6}$/.test(upper)) {
    const path = `friend_codes/${upper}`;
    try {
      const snap = await getDoc(doc(db, 'friend_codes', upper));
      if (!snap.exists()) return null;
      const data = snap.data();
      return {
        uid: data.uid as string,
        friendCode: data.friendCode as string,
        displayName: data.displayName as string,
        photoURL: data.photoURL as string | undefined,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }

  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(trimmed)) {
    return null;
  }

  const path = `users_public/${trimmed}`;
  try {
    const snap = await getDoc(doc(db, 'users_public', trimmed));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: data.uid as string,
      friendCode: data.friendCode as string,
      displayName: data.displayName as string,
      photoURL: data.photoURL as string | undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function sendFriendRequest(
  me: UserPublicProfile,
  target: UserPublicProfile
): Promise<void> {
  if (me.uid === target.uid) {
    throw new Error('You cannot add yourself as a friend.');
  }
  const [userA, userB] = me.uid < target.uid ? [me, target] : [target, me];
  const friendshipId = getPairId(userA.uid, userB.uid);
  const path = `friendships/${friendshipId}`;

  try {
    const existing = await getDoc(doc(db, 'friendships', friendshipId));
    if (existing.exists()) {
      const status = existing.data().status;
      if (status === 'accepted') throw new Error('Already friends with this user.');
      if (status === 'pending') throw new Error('A friend request is already pending.');
      // If previously declined, delete and recreate cleanly
      await deleteDoc(doc(db, 'friendships', friendshipId));
    }

    await setDoc(doc(db, 'friendships', friendshipId), {
      id: friendshipId,
      users: [userA.uid, userB.uid],
      userA: userA.uid,
      userB: userB.uid,
      userAName: userA.displayName.slice(0, 80),
      userBName: userB.displayName.slice(0, 80),
      userAPhoto: (userA.photoURL || '').slice(0, 500),
      userBPhoto: (userB.photoURL || '').slice(0, 500),
      requestedBy: me.uid,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('Already friends') || error.message.includes('already pending'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function respondToFriendRequest(
  friendshipId: string,
  status: 'accepted' | 'declined'
): Promise<void> {
  const path = `friendships/${friendshipId}`;
  try {
    await updateDoc(doc(db, 'friendships', friendshipId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeFriendship(friendshipId: string): Promise<void> {
  const path = `friendships/${friendshipId}`;
  try {
    await deleteDoc(doc(db, 'friendships', friendshipId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeFriendships(
  uid: string,
  onUpdate: (items: FriendshipDoc[]) => void
): () => void {
  const q = query(collection(db, 'friendships'), where('users', 'array-contains', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: FriendshipDoc[] = snapshot.docs.map((d) => d.data() as FriendshipDoc);
      onUpdate(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'friendships');
    }
  );
}

export async function ensureChatRoom(uidA: string, uidB: string): Promise<string> {
  const [first, second] = uidA < uidB ? [uidA, uidB] : [uidB, uidA];
  const chatId = `${first}_${second}`;
  const path = `chats/${chatId}`;

  try {
    const snap = await getDoc(doc(db, 'chats', chatId));
    if (!snap.exists()) {
      await setDoc(doc(db, 'chats', chatId), {
        id: chatId,
        users: [first, second],
        lastMessage: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return chatId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeChatMessages(
  chatId: string,
  uid: string,
  onUpdate: (messages: ChatMessageDoc[]) => void
): () => void {
  const path = `chats/${chatId}/messages`;
  const q = query(
    collection(db, 'chats', chatId, 'messages'),
    where('participants', 'array-contains', uid),
    orderBy('createdAt', 'asc')
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const msgs: ChatMessageDoc[] = snapshot.docs.map((d) => d.data() as ChatMessageDoc);
      onUpdate(msgs);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function sendTextMessage(
  chatId: string,
  participants: [string, string],
  sender: UserPublicProfile,
  text: string
): Promise<void> {
  const trimmed = text.trim().slice(0, 1500);
  if (!trimmed) return;
  const msgId = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `chats/${chatId}/messages/${msgId}`;

  try {
    await setDoc(doc(db, 'chats', chatId, 'messages', msgId), {
      id: msgId,
      participants,
      senderId: sender.uid,
      senderName: sender.displayName.slice(0, 80),
      type: 'text',
      text: trimmed,
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'chats', chatId), {
      lastMessage: trimmed.slice(0, 500),
      lastSenderId: sender.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function sendVideoShareMessage(
  chatId: string,
  participants: [string, string],
  sender: UserPublicProfile,
  payload: {
    videoTitle: string;
    seriesName: string;
    episodeNumber: number;
    sourceType: VideoSourceType;
    driveFileId?: string;
    driveWebLink?: string;
    note?: string;
  }
): Promise<void> {
  const msgId = `vid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `chats/${chatId}/messages/${msgId}`;
  const noteText = (payload.note || `Shared ${payload.seriesName} — Episode ${payload.episodeNumber}`).slice(0, 1500);

  try {
    await setDoc(doc(db, 'chats', chatId, 'messages', msgId), {
      id: msgId,
      participants,
      senderId: sender.uid,
      senderName: sender.displayName.slice(0, 80),
      type: 'video_share',
      text: noteText,
      videoTitle: payload.videoTitle.slice(0, 200),
      seriesName: payload.seriesName.slice(0, 140),
      episodeNumber: payload.episodeNumber,
      sourceType: payload.sourceType,
      driveFileId: (payload.driveFileId || '').slice(0, 200),
      driveWebLink: (payload.driveWebLink || '').slice(0, 600),
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'chats', chatId), {
      lastMessage: `Shared episode: ${payload.videoTitle}`.slice(0, 500),
      lastSenderId: sender.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function syncWatchHistoryToCloud(uid: string, item: VideoItem, currentTimeSec: number, durationSec: number): Promise<void> {
  const historyId = sanitizeId(item.driveFileId ? `drv_${item.driveFileId}` : item.id);
  const path = `users_private/${uid}/watch_history/${historyId}`;
  const safeDur = durationSec > 0 ? durationSec : item.durationSec;
  const completed = safeDur > 0 && currentTimeSec / safeDur >= 0.92;

  try {
    await setDoc(doc(db, 'users_private', uid, 'watch_history', historyId), {
      id: historyId,
      userId: uid,
      title: item.title.slice(0, 200),
      seriesName: item.seriesName.slice(0, 140),
      seasonNumber: Math.max(0, Math.min(999, Math.round(item.seasonNumber))),
      episodeNumber: Math.max(0, Math.min(99999, Math.round(item.episodeNumber))),
      sourceType: item.sourceType,
      driveFileId: (item.driveFileId || '').slice(0, 200),
      currentTimeSec: Math.max(0, Math.round(currentTimeSec)),
      durationSec: Math.max(0, Math.round(safeDur)),
      completed,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchCloudWatchHistory(uid: string): Promise<WatchHistoryRecord[]> {
  const path = `users_private/${uid}/watch_history`;
  try {
    const snap = await getDocs(collection(db, 'users_private', uid, 'watch_history'));
    return snap.docs.map((d) => {
      const data = d.data();
      const updated = data.updatedAt?.toMillis ? data.updatedAt.toMillis() : Date.now();
      return {
        id: data.id as string,
        title: data.title as string,
        seriesName: data.seriesName as string,
        seasonNumber: Number(data.seasonNumber || 1),
        episodeNumber: Number(data.episodeNumber || 1),
        sourceType: data.sourceType as VideoSourceType,
        driveFileId: (data.driveFileId as string) || undefined,
        currentTimeSec: Number(data.currentTimeSec || 0),
        durationSec: Number(data.durationSec || 0),
        completed: Boolean(data.completed),
        lastWatchedAt: updated,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
