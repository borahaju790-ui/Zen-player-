import React, { useState } from 'react';
import { Send, Users, X } from 'lucide-react';
import type { FriendshipDoc, UserPublicProfile, VideoItem } from '../types/video';

interface ShareVideoModalProps {
  video: VideoItem | null;
  currentUser: UserPublicProfile | null;
  friends: FriendshipDoc[];
  onClose: () => void;
  onSendShare: (friendUid: string, friendName: string, video: VideoItem, note: string) => Promise<void>;
}

export const ShareVideoModal: React.FC<ShareVideoModalProps> = ({
  video,
  currentUser,
  friends,
  onClose,
  onSendShare,
}) => {
  const [note, setNote] = useState('');
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  if (!video) return null;

  const acceptedFriends = friends.filter((f) => f.status === 'accepted');

  const handleShare = async (friendUid: string, friendName: string) => {
    setSendingTo(friendUid);
    setStatusMsg(null);
    try {
      await onSendShare(friendUid, friendName, video, note);
      setStatusMsg(`Shared to ${friendName}`);
      window.setTimeout(() => onClose(), 900);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to share video');
    } finally {
      setSendingTo(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#141418] p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-bold text-white">Share Episode with Friend</h3>
          <button onClick={onClose} className="text-zinc-400 hover:text-white p-1">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-[#0B0B0D] p-3 mb-4">
          <p className="text-xs font-medium text-rose-400">
            {video.seriesName} · Episode {video.episodeNumber}
          </p>
          <p className="text-sm font-semibold text-white truncate mt-0.5">{video.title}</p>
          {video.sourceType !== 'drive' && (
            <p className="text-[11px] text-zinc-400 mt-1">
              Local video shares episode info &amp; watch invite. Save to Google Drive first to share a streamable link!
            </p>
          )}
        </div>

        <input
          type="text"
          placeholder="Add a message (optional)..."
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="w-full rounded-xl border border-zinc-800 bg-[#0B0B0D] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none mb-4"
        />

        {!currentUser ? (
          <p className="text-xs text-zinc-400 py-4 text-center">
            Sign in with Google from the Profile / Friends tab to share episodes with friends.
          </p>
        ) : acceptedFriends.length === 0 ? (
          <div className="text-center py-6 border border-dashed border-zinc-800 rounded-xl">
            <Users className="w-6 h-6 text-zinc-500 mx-auto mb-2" />
            <p className="text-xs text-zinc-400">No accepted friends yet. Add friends via UID in the Friends tab!</p>
          </div>
        ) : (
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {acceptedFriends.map((f) => {
              const isA = f.userA === currentUser.uid;
              const friendUid = isA ? f.userB : f.userA;
              const friendName = isA ? f.userBName : f.userAName;
              const friendPhoto = isA ? f.userBPhoto : f.userAPhoto;
              return (
                <div
                  key={f.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-[#0B0B0D] px-3 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {friendPhoto ? (
                      <img src={friendPhoto} alt={friendName} referrerPolicy="no-referrer" className="w-8 h-8 rounded-full object-cover" />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-rose-600/20 text-rose-400 flex items-center justify-center text-xs font-bold">
                        {friendName.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <span className="text-sm font-medium text-white truncate">{friendName}</span>
                  </div>
                  <button
                    onClick={() => void handleShare(friendUid, friendName)}
                    disabled={sendingTo === friendUid}
                    className="flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingTo === friendUid ? 'Sending...' : 'Send'}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {statusMsg && (
          <p className="mt-3 text-xs font-medium text-rose-400 text-center">{statusMsg}</p>
        )}
      </div>
    </div>
  );
};
