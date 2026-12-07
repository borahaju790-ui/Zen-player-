import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Film,
  LogOut,
  MessageSquare,
  Play,
  Send,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import type {
  ChatMessageDoc,
  FriendshipDoc,
  UserPublicProfile,
  VideoItem,
} from '../types/video';
import {
  ensureChatRoom,
  getPairId,
  lookupUserByUidOrCode,
  removeFriendship,
  respondToFriendRequest,
  sendFriendRequest,
  sendTextMessage,
  sendVideoShareMessage,
  subscribeChatMessages,
} from '../lib/socialService';
import { ConfirmDialog } from './ConfirmDialog';

interface FriendsChatPanelProps {
  currentUser: UserPublicProfile | null;
  friendships: FriendshipDoc[];
  allLocalVideos: VideoItem[];
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onOpenSharedDriveLink: (msg: ChatMessageDoc) => void;
}

export const FriendsChatPanel: React.FC<FriendsChatPanelProps> = ({
  currentUser,
  friendships,
  allLocalVideos,
  onSignIn,
  onSignOut,
  onOpenSharedDriveLink,
}) => {
  const [uidQuery, setUidQuery] = useState('');
  const [searchResult, setSearchResult] = useState<UserPublicProfile | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'code' | 'uid' | null>(null);

  const [selectedFriendUid, setSelectedFriendUid] = useState<string | null>(null);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageDoc[]>([]);
  const [draftText, setDraftText] = useState('');
  const [showSharePicker, setShowSharePicker] = useState(false);
  const [confirmUnfriend, setConfirmUnfriend] = useState<{ id: string; name: string } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const acceptedFriends = useMemo(
    () => friendships.filter((f) => f.status === 'accepted'),
    [friendships]
  );
  const incomingRequests = useMemo(
    () => friendships.filter((f) => f.status === 'pending' && currentUser && f.requestedBy !== currentUser.uid),
    [friendships, currentUser]
  );
  const outgoingRequests = useMemo(
    () => friendships.filter((f) => f.status === 'pending' && currentUser && f.requestedBy === currentUser.uid),
    [friendships, currentUser]
  );

  const activeFriendMeta = useMemo(() => {
    if (!currentUser || !selectedFriendUid) return null;
    const f = acceptedFriends.find((item) => item.userA === selectedFriendUid || item.userB === selectedFriendUid);
    if (!f) return null;
    const isA = f.userA === currentUser.uid;
    return {
      friendshipId: f.id,
      uid: isA ? f.userB : f.userA,
      name: isA ? f.userBName : f.userAName,
      photo: isA ? f.userBPhoto : f.userAPhoto,
    };
  }, [acceptedFriends, currentUser, selectedFriendUid]);

  // Ensure chat room & subscribe to live messages
  useEffect(() => {
    if (!currentUser || !selectedFriendUid) {
      setActiveChatId(null);
      setMessages([]);
      return;
    }

    let unsub: (() => void) | undefined;
    let cancelled = false;

    void ensureChatRoom(currentUser.uid, selectedFriendUid).then((chatId) => {
      if (cancelled) return;
      setActiveChatId(chatId);
      unsub = subscribeChatMessages(chatId, currentUser.uid, (msgs) => {
        setMessages(msgs);
        window.setTimeout(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }, 60);
      });
    });

    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [currentUser, selectedFriendUid]);

  const copyText = (val: string, key: 'code' | 'uid') => {
    void navigator.clipboard.writeText(val);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleSearchUid = async (e: React.FormEvent) => {
    e.preventDefault();
    setSearchError(null);
    setSearchResult(null);
    if (!uidQuery.trim()) return;
    setSearching(true);
    try {
      const found = await lookupUserByUidOrCode(uidQuery);
      if (!found) {
        setSearchError('No user found with that Friend Code or UID.');
      } else {
        setSearchResult(found);
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Lookup failed');
    } finally {
      setSearching(false);
    }
  };

  const handleSendRequest = async () => {
    if (!currentUser || !searchResult) return;
    setSearchError(null);
    try {
      await sendFriendRequest(currentUser, searchResult);
      setSearchResult(null);
      setUidQuery('');
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Failed to send request');
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !activeChatId || !selectedFriendUid || !draftText.trim()) return;
    const pair: [string, string] =
      currentUser.uid < selectedFriendUid
        ? [currentUser.uid, selectedFriendUid]
        : [selectedFriendUid, currentUser.uid];
    const msg = draftText;
    setDraftText('');
    await sendTextMessage(activeChatId, pair, currentUser, msg);
  };

  const handleShareEpisodeInChat = async (vid: VideoItem) => {
    if (!currentUser || !activeChatId || !selectedFriendUid) return;
    const pair: [string, string] =
      currentUser.uid < selectedFriendUid
        ? [currentUser.uid, selectedFriendUid]
        : [selectedFriendUid, currentUser.uid];
    setShowSharePicker(false);
    await sendVideoShareMessage(activeChatId, pair, currentUser, {
      videoTitle: vid.title,
      seriesName: vid.seriesName,
      episodeNumber: vid.episodeNumber,
      sourceType: vid.sourceType,
      driveFileId: vid.driveFileId,
      driveWebLink: vid.driveWebLink,
    });
  };

  if (!currentUser) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-[#141418] p-8 sm:p-10 text-center max-w-xl mx-auto">
        <div className="w-14 h-14 rounded-2xl bg-rose-600/15 border border-rose-500/30 flex items-center justify-center mx-auto mb-4">
          <UserPlus className="w-7 h-7 text-rose-500" />
        </div>
        <h2 className="text-xl font-bold text-white">Sign in for Unique UID, Friends &amp; Chat</h2>
        <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
          Sign in with your Google account to get your own unique AkaiPlay UID, add anime friends, chat in real time, share videos, and sync watch history across devices.
        </p>
        <button
          onClick={() => void onSignIn()}
          className="mt-6 inline-flex items-center gap-3 rounded-xl bg-white hover:bg-zinc-100 text-zinc-900 font-semibold text-sm px-5 py-3 shadow-lg transition-colors"
        >
          <svg className="w-5 h-5" viewBox="0 0 48 48">
            <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
            <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
            <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
            <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
          </svg>
          Sign in with Google
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* User Identity & Unique UID Card */}
      <div className="rounded-2xl border border-zinc-800 bg-[#141418] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-center gap-4 min-w-0">
          {currentUser.photoURL ? (
            <img
              src={currentUser.photoURL}
              alt={currentUser.displayName}
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-2xl object-cover border border-zinc-700 shrink-0"
            />
          ) : (
            <div className="w-12 h-12 rounded-2xl bg-rose-600/20 border border-rose-500/40 text-rose-400 flex items-center justify-center text-lg font-bold shrink-0">
              {currentUser.displayName.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-base font-bold text-white truncate">{currentUser.displayName}</h2>
            <div className="flex flex-wrap items-center gap-3 mt-1">
              <button
                onClick={() => copyText(currentUser.friendCode, 'code')}
                className="inline-flex items-center gap-1.5 text-xs font-mono text-rose-400 hover:text-rose-300"
                title="Copy Short Friend UID"
              >
                <span>Friend ID: {currentUser.friendCode}</span>
                {copiedKey === 'code' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
              <span className="text-zinc-600">·</span>
              <button
                onClick={() => copyText(currentUser.uid, 'uid')}
                className="inline-flex items-center gap-1.5 text-xs font-mono text-zinc-400 hover:text-zinc-200 truncate max-w-[220px]"
                title="Copy Full UID"
              >
                <span className="truncate">UID: {currentUser.uid}</span>
                {copiedKey === 'uid' ? <Check className="w-3.5 h-3.5 text-rose-400 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
              </button>
            </div>
          </div>
        </div>

        <button
          onClick={() => void onSignOut()}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-4 py-2 text-xs font-semibold text-zinc-200 whitespace-nowrap self-start lg:self-center"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>

      {/* Main Split: Left Friends & Add UID / Right Live Chat */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Column */}
        <div className="lg:col-span-5 space-y-4">
          {/* Add Friend by UID */}
          <div className="rounded-2xl border border-zinc-800 bg-[#141418] p-4 space-y-3">
            <h3 className="text-sm font-bold text-white">Add Friend by UID</h3>
            <form onSubmit={handleSearchUid} className="flex gap-2">
              <input
                type="text"
                placeholder="Enter AKAI-XXXXXX or User UID..."
                value={uidQuery}
                onChange={(e) => setUidQuery(e.target.value)}
                className="flex-1 min-w-0 rounded-xl border border-zinc-800 bg-[#0B0B0D] px-3.5 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none font-mono"
              />
              <button
                type="submit"
                disabled={searching}
                className="rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap disabled:opacity-50"
              >
                {searching ? 'Finding...' : 'Find'}
              </button>
            </form>

            {searchError && <p className="text-xs text-rose-400">{searchError}</p>}

            {searchResult && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#0B0B0D] p-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">{searchResult.displayName}</p>
                  <p className="text-[11px] font-mono text-zinc-400">{searchResult.friendCode}</p>
                </div>
                <button
                  onClick={() => void handleSendRequest()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Add
                </button>
              </div>
            )}
          </div>

          {/* Incoming Requests */}
          {incomingRequests.length > 0 && (
            <div className="rounded-2xl border border-zinc-800 bg-[#141418] p-4 space-y-2.5">
              <h3 className="text-xs font-bold text-rose-400">Friend Requests ({incomingRequests.length})</h3>
              {incomingRequests.map((req) => {
                const isA = req.userA === currentUser.uid;
                const senderName = isA ? req.userBName : req.userAName;
                return (
                  <div key={req.id} className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-[#0B0B0D] p-3">
                    <span className="text-sm font-medium text-white truncate">{senderName}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => void respondToFriendRequest(req.id, 'accepted')}
                        className="rounded-lg bg-rose-600 hover:bg-rose-500 p-2 text-white"
                        title="Accept"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => void respondToFriendRequest(req.id, 'declined')}
                        className="rounded-lg bg-zinc-800 hover:bg-zinc-700 p-2 text-zinc-300"
                        title="Decline"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Outgoing Pending */}
          {outgoingRequests.length > 0 && (
            <div className="rounded-2xl border border-zinc-800 bg-[#141418] p-4 space-y-2">
              <h3 className="text-xs font-bold text-zinc-400">Sent Requests ({outgoingRequests.length})</h3>
              {outgoingRequests.map((req) => {
                const isA = req.userA === currentUser.uid;
                const targetName = isA ? req.userBName : req.userAName;
                return (
                  <div key={req.id} className="flex items-center justify-between gap-2 text-xs text-zinc-300 py-1">
                    <span className="truncate">{targetName} · Pending</span>
                    <button
                      onClick={() => void removeFriendship(req.id)}
                      className="text-zinc-500 hover:text-rose-400"
                    >
                      Cancel
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Friends List */}
          <div className="rounded-2xl border border-zinc-800 bg-[#141418] p-4 space-y-2.5">
            <h3 className="text-sm font-bold text-white">Friends ({acceptedFriends.length})</h3>
            {acceptedFriends.length === 0 ? (
              <p className="text-xs text-zinc-500 py-4 text-center">
                Share your Friend ID ({currentUser.friendCode}) or search a friend&apos;s UID above.
              </p>
            ) : (
              <div className="space-y-1.5">
                {acceptedFriends.map((f) => {
                  const isA = f.userA === currentUser.uid;
                  const friendUid = isA ? f.userB : f.userA;
                  const friendName = isA ? f.userBName : f.userAName;
                  const friendPhoto = isA ? f.userBPhoto : f.userAPhoto;
                  const active = selectedFriendUid === friendUid;
                  return (
                    <div
                      key={f.id}
                      onClick={() => setSelectedFriendUid(friendUid)}
                      className={`flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 cursor-pointer transition-colors ${
                        active
                          ? 'bg-rose-600/20 border border-rose-500/40'
                          : 'bg-[#0B0B0D] border border-zinc-800/80 hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {friendPhoto ? (
                          <img src={friendPhoto} alt={friendName} referrerPolicy="no-referrer" className="w-8 h-8 rounded-full object-cover shrink-0" />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-zinc-800 text-rose-400 flex items-center justify-center text-xs font-bold shrink-0">
                            {friendName.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <span className="text-sm font-medium text-white truncate">{friendName}</span>
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmUnfriend({ id: getPairId(currentUser.uid, friendUid), name: friendName });
                        }}
                        title="Remove Friend"
                        className="text-zinc-500 hover:text-rose-400 p-1.5"
                      >
                        <UserX className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Real-Time Chat */}
        <div className="lg:col-span-7 rounded-2xl border border-zinc-800 bg-[#141418] flex flex-col min-h-[460px] max-h-[650px] overflow-hidden">
          {!activeFriendMeta ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <MessageSquare className="w-8 h-8 text-zinc-600 mb-3" />
              <p className="text-sm font-semibold text-zinc-300">Select a friend to chat &amp; share anime</p>
              <p className="text-xs text-zinc-500 mt-1">Real-time messaging and instant episode sharing</p>
            </div>
          ) : (
            <>
              {/* Chat Header */}
              <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {activeFriendMeta.photo ? (
                    <img src={activeFriendMeta.photo} alt={activeFriendMeta.name} referrerPolicy="no-referrer" className="w-8 h-8 rounded-full object-cover" />
                  ) : (
                    <div className="w-8 h-8 rounded-full bg-rose-600/20 text-rose-400 flex items-center justify-center text-xs font-bold">
                      {activeFriendMeta.name.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-white truncate">{activeFriendMeta.name}</h4>
                    <p className="text-[11px] text-zinc-400">Direct Chat</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowSharePicker((s) => !s)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-600/15 hover:bg-rose-600/25 px-3 py-1.5 text-xs font-semibold text-rose-300 whitespace-nowrap"
                >
                  <Film className="w-3.5 h-3.5" />
                  Share Video
                </button>
              </div>

              {/* Quick Episode Share Picker */}
              {showSharePicker && (
                <div className="border-b border-zinc-800 bg-[#0B0B0D] p-3 max-h-48 overflow-y-auto space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-zinc-400 mb-1">
                    <span>Pick a video from your library to share:</span>
                    <button onClick={() => setShowSharePicker(false)} className="text-zinc-400 hover:text-white">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {allLocalVideos.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-2">No videos in library yet.</p>
                  ) : (
                    allLocalVideos.map((v) => (
                      <button
                        key={v.id}
                        onClick={() => void handleShareEpisodeInChat(v)}
                        className="w-full flex items-center justify-between gap-2 rounded-lg bg-[#141418] hover:bg-zinc-800 px-3 py-2 text-left text-xs text-white"
                      >
                        <span className="truncate">
                          <strong className="text-rose-400 mr-1.5">Ep {v.episodeNumber}</strong>
                          {v.seriesName} — {v.title}
                        </span>
                        <span className="text-[11px] text-zinc-400 shrink-0 capitalize">{v.sourceType}</span>
                      </button>
                    ))
                  )}
                </div>
              )}

              {/* Messages Feed */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {messages.length === 0 && (
                  <p className="text-xs text-zinc-500 text-center py-8">Say hello or share an anime episode!</p>
                )}
                {messages.map((m) => {
                  const mine = m.senderId === currentUser.uid;
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm ${
                          mine
                            ? 'bg-rose-600 text-white rounded-br-sm'
                            : 'bg-[#0B0B0D] border border-zinc-800 text-zinc-100 rounded-bl-sm'
                        }`}
                      >
                        {m.type === 'video_share' && (
                          <div className="mb-2 rounded-xl bg-black/35 border border-white/10 p-2.5 space-y-1.5">
                            <p className="text-[11px] font-semibold uppercase tracking-wider opacity-80">
                              Shared Episode · Ep {m.episodeNumber ?? 1}
                            </p>
                            <p className="text-xs font-bold">{m.videoTitle || m.seriesName}</p>
                            {m.driveWebLink && (
                              <button
                                onClick={() => onOpenSharedDriveLink(m)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 hover:bg-white/25 px-2.5 py-1 text-xs font-semibold text-white mt-1"
                              >
                                <Play className="w-3 h-3 fill-white" />
                                Open Shared Video
                              </button>
                            )}
                          </div>
                        )}
                        <p className="whitespace-pre-wrap break-words">{m.text}</p>
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {/* Message Input */}
              <form onSubmit={handleSendChat} className="p-3 border-t border-zinc-800 flex items-center gap-2 bg-[#0B0B0D]">
                <input
                  type="text"
                  placeholder={`Message ${activeFriendMeta.name}...`}
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  className="flex-1 rounded-xl border border-zinc-800 bg-[#141418] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!draftText.trim()}
                  className="min-h-[42px] px-4 flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold disabled:opacity-40"
                >
                  <Send className="w-4 h-4" />
                  Send
                </button>
              </form>
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmUnfriend)}
        title="Remove Friend?"
        description={`Are you sure you want to remove ${confirmUnfriend?.name} from your friends list?`}
        confirmLabel="Remove"
        onConfirm={() => {
          if (confirmUnfriend) {
            void removeFriendship(confirmUnfriend.id);
            setSelectedFriendUid(null);
          }
          setConfirmUnfriend(null);
        }}
        onCancel={() => setConfirmUnfriend(null)}
      />
    </div>
  );
};
