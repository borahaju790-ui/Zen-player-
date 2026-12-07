import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Captions,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  FastForward,
  Lock,
  Maximize,
  Minimize,
  Moon,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Share2,
  SlidersHorizontal,
  Unlock,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { SubtitleTrackItem, VideoItem } from '../types/video';
import { formatDuration, srtToVtt } from '../lib/episodeParser';

interface AnimePlayerModalProps {
  video: VideoItem;
  videoUrl: string;
  playlist: VideoItem[];
  onClose: () => void;
  onSelectEpisode: (episode: VideoItem) => void;
  onProgressSave: (item: VideoItem, currentTimeSec: number, durationSec: number) => void;
  onAttachSubtitle: (item: VideoItem, sub: SubtitleTrackItem) => void;
  onShareToFriend: (item: VideoItem) => void;
  onSaveToDrive?: (item: VideoItem) => void;
}

type FitMode = 'contain' | 'cover' | 'fill';

export const AnimePlayerModal: React.FC<AnimePlayerModalProps> = ({
  video,
  videoUrl,
  playlist,
  onClose,
  onSelectEpisode,
  onProgressSave,
  onAttachSubtitle,
  onShareToFriend,
  onSaveToDrive,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const extAudioRef = useRef<HTMLAudioElement>(null);
  const subInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const controlsTimerRef = useRef<number | null>(null);
  const lastSavedSecRef = useRef<number>(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(video.durationSec || 0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [brightness, setBrightness] = useState(1);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isHoldBoost, setIsHoldBoost] = useState(false);
  const [fitMode, setFitMode] = useState<FitMode>('contain');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPiP, setIsPiP] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [activePanel, setActivePanel] = useState<'none' | 'subtitles' | 'audio' | 'settings' | 'episodes'>('none');

  // Resume banner
  const [resumeToastSec, setResumeToastSec] = useState<number | null>(null);
  const hasAttemptedResumeRef = useRef(false);

  // Subtitles state
  const [subtracks, setSubtracks] = useState<SubtitleTrackItem[]>(video.subtitles || []);
  const [activeSubId, setActiveSubId] = useState<string | null>(
    video.subtitles && video.subtitles.length > 0 ? video.subtitles[0].id : null
  );
  const [subFontScale, setSubFontScale] = useState<'sm' | 'md' | 'lg'>('md');

  // Audio tracks state (native + external synced audio)
  const [nativeAudioTracks, setNativeAudioTracks] = useState<Array<{ index: number; label: string; language: string; enabled: boolean }>>([]);
  const [externalAudio, setExternalAudio] = useState<{ label: string; url: string } | null>(null);
  const [useExternalAudio, setUseExternalAudio] = useState(false);

  // Sleep timer (minutes remaining or 'episode')
  const [sleepTimerMode, setSleepTimerMode] = useState<'off' | '15' | '30' | '45' | '60' | 'episode'>('off');
  const [sleepEndAt, setSleepEndAt] = useState<number | null>(null);

  // Gesture HUD feedback
  const [skipFeedback, setSkipFeedback] = useState<{ side: 'left' | 'right'; label: string } | null>(null);
  const [gestureHud, setGestureHud] = useState<{ kind: 'brightness' | 'volume' | 'seek'; label: string; pct?: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Pointer/Touch gesture tracking refs
  const tapTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({ time: 0, side: 'center' });
  const holdTimerRef = useRef<number | null>(null);
  const pointerStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startTime: number;
    startVolume: number;
    startBrightness: number;
    mode: 'none' | 'seek' | 'volume' | 'brightness';
    targetSeekTime: number;
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    startVolume: 1,
    startBrightness: 1,
    mode: 'none',
    targetSeekTime: 0,
    moved: false,
  });

  // Auto-next episode lookup
  const currentIndex = useMemo(() => playlist.findIndex((p) => p.id === video.id), [playlist, video.id]);
  const prevEpisode = currentIndex > 0 ? playlist[currentIndex - 1] : null;
  const nextEpisode = currentIndex >= 0 && currentIndex < playlist.length - 1 ? playlist[currentIndex + 1] : null;

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 2600);
  }, []);

  // Build VTT Blob URL for active subtitle
  const activeSubtitleUrl = useMemo(() => {
    if (!activeSubId) return null;
    const found = subtracks.find((s) => s.id === activeSubId);
    if (!found) return null;
    const blob = new Blob([found.vttText], { type: 'text/vtt' });
    return URL.createObjectURL(blob);
  }, [activeSubId, subtracks]);

  useEffect(() => {
    return () => {
      if (activeSubtitleUrl) URL.revokeObjectURL(activeSubtitleUrl);
    };
  }, [activeSubtitleUrl]);

  useEffect(() => {
    setSubtracks(video.subtitles || []);
    setActiveSubId(video.subtitles && video.subtitles.length > 0 ? video.subtitles[0].id : null);
    hasAttemptedResumeRef.current = false;
    setCurrentTime(0);
    setResumeToastSec(null);
  }, [video.id, video.subtitles]);

  // Reset controls auto-hide timer
  const bumpControls = useCallback(() => {
    setShowControls(true);
    if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused && activePanel === 'none') {
        setShowControls(false);
      }
    }, 3500);
  }, [activePanel]);

  useEffect(() => {
    bumpControls();
    return () => {
      if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    };
  }, [bumpControls]);

  // Sleep timer countdown check
  useEffect(() => {
    if (!sleepEndAt) return;
    const id = window.setInterval(() => {
      if (Date.now() >= sleepEndAt) {
        videoRef.current?.pause();
        extAudioRef.current?.pause();
        setSleepTimerMode('off');
        setSleepEndAt(null);
        showToast('Sleep timer paused playback');
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepEndAt, showToast]);

  const setSleepTimer = (mode: 'off' | '15' | '30' | '45' | '60' | 'episode') => {
    setSleepTimerMode(mode);
    if (mode === 'off' || mode === 'episode') {
      setSleepEndAt(null);
      showToast(mode === 'episode' ? 'Will pause after this episode' : 'Sleep timer off');
    } else {
      const mins = parseInt(mode, 10);
      setSleepEndAt(Date.now() + mins * 60 * 1000);
      showToast(`Sleep timer set for ${mins} minutes`);
    }
  };

  // Toggle Play/Pause
  const togglePlay = useCallback(async () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      await el.play().catch(() => {});
      if (useExternalAudio && extAudioRef.current) {
        extAudioRef.current.currentTime = el.currentTime;
        await extAudioRef.current.play().catch(() => {});
      }
    } else {
      el.pause();
      extAudioRef.current?.pause();
    }
    bumpControls();
  }, [bumpControls, useExternalAudio]);

  // Seek by delta seconds
  const seekBy = useCallback(
    (deltaSec: number, side?: 'left' | 'right') => {
      const el = videoRef.current;
      if (!el) return;
      const maxDur = Number.isFinite(el.duration) ? el.duration : duration;
      const next = Math.max(0, Math.min(maxDur || 99999, el.currentTime + deltaSec));
      el.currentTime = next;
      if (useExternalAudio && extAudioRef.current) {
        extAudioRef.current.currentTime = next;
      }
      setCurrentTime(next);
      if (side) {
        setSkipFeedback({ side, label: `${deltaSec > 0 ? '+' : ''}${deltaSec}s` });
        window.setTimeout(() => setSkipFeedback(null), 650);
      }
      bumpControls();
    },
    [bumpControls, duration, useExternalAudio]
  );

  // Skip Anime Intro (+85s standard OP length)
  const handleSkipIntro = useCallback(() => {
    seekBy(85, 'right');
    showToast('Skipped Opening (+85s)');
  }, [seekBy, showToast]);

  // Fullscreen toggle
  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      await el.requestFullscreen().catch(() => {});
    } else {
      await document.exitFullscreen().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Picture in Picture toggle
  const togglePiP = useCallback(async () => {
    const el = videoRef.current;
    if (!el) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await el.requestPictureInPicture();
      } else {
        showToast('Picture-in-Picture is not supported on this browser');
      }
    } catch {
      showToast('Unable to enter Picture-in-Picture');
    }
  }, [showToast]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const onEnter = () => setIsPiP(true);
    const onLeave = () => setIsPiP(false);
    el.addEventListener('enterpictureinpicture', onEnter);
    el.addEventListener('leavepictureinpicture', onLeave);
    return () => {
      el.removeEventListener('enterpictureinpicture', onEnter);
      el.removeEventListener('leavepictureinpicture', onLeave);
    };
  }, []);

  // Sync playback rate & volume
  useEffect(() => {
    const effectiveRate = isHoldBoost ? 2 : playbackRate;
    if (videoRef.current) videoRef.current.playbackRate = effectiveRate;
    if (extAudioRef.current) extAudioRef.current.playbackRate = effectiveRate;
  }, [playbackRate, isHoldBoost]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = volume;
      videoRef.current.muted = isMuted || useExternalAudio;
    }
    if (extAudioRef.current) {
      extAudioRef.current.volume = volume;
      extAudioRef.current.muted = isMuted || !useExternalAudio;
    }
  }, [volume, isMuted, useExternalAudio]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          void togglePlay();
          break;
        case 'arrowleft':
        case 'j':
          e.preventDefault();
          seekBy(-10, 'left');
          break;
        case 'arrowright':
        case 'l':
          e.preventDefault();
          seekBy(10, 'right');
          break;
        case 's':
          e.preventDefault();
          handleSkipIntro();
          break;
        case 'f':
          e.preventDefault();
          void toggleFullscreen();
          break;
        case 'p':
          e.preventDefault();
          void togglePiP();
          break;
        case 'm':
          e.preventDefault();
          setIsMuted((v) => !v);
          break;
        case 'c':
          e.preventDefault();
          if (subtracks.length > 0) {
            setActiveSubId((prev) => (prev ? null : subtracks[0].id));
          }
          break;
        case 'escape':
          if (!document.fullscreenElement) onClose();
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSkipIntro, onClose, seekBy, subtracks, toggleFullscreen, togglePiP, togglePlay]);

  // Capture screenshot of current anime frame
  const handleScreenshot = () => {
    const el = videoRef.current;
    if (!el || el.videoWidth === 0) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = el.videoWidth;
      canvas.height = el.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `${video.seriesName}_Ep${video.episodeNumber}_${Math.floor(currentTime)}s.png`;
      a.click();
      showToast('Frame screenshot saved');
    } catch {
      showToast('Screenshot blocked by media CORS policy');
    }
  };

  // Handle subtitle upload (.srt or .vtt)
  const handleSubtitleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const raw = await file.text();
    const vttText = srtToVtt(raw);
    const sub: SubtitleTrackItem = {
      id: `sub_${Date.now()}`,
      label: file.name.replace(/\.(srt|vtt)$/i, ''),
      language: 'en',
      vttText,
      fileName: file.name,
    };
    setSubtracks((prev) => [...prev, sub]);
    setActiveSubId(sub.id);
    onAttachSubtitle(video, sub);
    showToast(`Loaded subtitle: ${sub.label}`);
    e.target.value = '';
  };

  // Handle external audio upload
  const handleExternalAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (externalAudio?.url) URL.revokeObjectURL(externalAudio.url);
    const url = URL.createObjectURL(file);
    setExternalAudio({ label: file.name.replace(/\.[^.]+$/, ''), url });
    setUseExternalAudio(true);
    if (extAudioRef.current && videoRef.current) {
      extAudioRef.current.src = url;
      extAudioRef.current.currentTime = videoRef.current.currentTime;
      if (!videoRef.current.paused) void extAudioRef.current.play().catch(() => {});
    }
    showToast(`Switched to audio: ${file.name}`);
    e.target.value = '';
  };

  // Save progress periodically & on unmount
  const flushProgress = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    const cur = el.currentTime || 0;
    const dur = Number.isFinite(el.duration) ? el.duration : duration;
    if (cur > 0 || dur > 0) {
      onProgressSave(video, cur, dur);
    }
  }, [duration, onProgressSave, video]);

  useEffect(() => {
    return () => {
      flushProgress();
    };
  }, [flushProgress]);

  // Pointer/Touch gesture handlers on video stage
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isLocked) return;
    if ((e.target as HTMLElement).closest('[data-player-ui]')) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;

    pointerStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      startTime: videoRef.current?.currentTime || 0,
      startVolume: volume,
      startBrightness: brightness,
      mode: 'none',
      targetSeekTime: videoRef.current?.currentTime || 0,
      moved: false,
    };

    // Long press for 2x speed boost
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      if (pointerStateRef.current.active && !pointerStateRef.current.moved) {
        setIsHoldBoost(true);
        setGestureHud({ kind: 'seek', label: '2.0x Speed Boost' });
      }
    }, 450);

    // Track side for potential double tap
    const side: 'left' | 'right' | 'center' = relX < 0.35 ? 'left' : relX > 0.65 ? 'right' : 'center';
    (e.currentTarget as HTMLDivElement).dataset.tapSide = side;
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = pointerStateRef.current;
    if (!st.active || isLocked) return;

    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (Math.abs(dx) > 12 || Math.abs(dy) > 12) {
      st.moved = true;
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    }

    if (!st.moved) return;

    const rect = e.currentTarget.getBoundingClientRect();
    if (st.mode === 'none') {
      if (Math.abs(dx) > Math.abs(dy)) {
        st.mode = 'seek';
      } else {
        const relX = (st.startX - rect.left) / rect.width;
        st.mode = relX < 0.5 ? 'brightness' : 'volume';
      }
    }

    if (st.mode === 'brightness') {
      const nextB = Math.max(0.35, Math.min(1.4, st.startBrightness - dy / 220));
      setBrightness(nextB);
      const pct = Math.round(((nextB - 0.35) / 1.05) * 100);
      setGestureHud({ kind: 'brightness', label: `Brightness ${pct}%`, pct });
    } else if (st.mode === 'volume') {
      const nextV = Math.max(0, Math.min(1, st.startVolume - dy / 220));
      setVolume(nextV);
      setIsMuted(nextV === 0);
      const pct = Math.round(nextV * 100);
      setGestureHud({ kind: 'volume', label: `Volume ${pct}%`, pct });
    } else if (st.mode === 'seek') {
      const maxDur = duration || videoRef.current?.duration || 600;
      const deltaSec = Math.round((dx / rect.width) * 120);
      const nextT = Math.max(0, Math.min(maxDur, st.startTime + deltaSec));
      st.targetSeekTime = nextT;
      setGestureHud({
        kind: 'seek',
        label: `${formatDuration(nextT)} (${deltaSec >= 0 ? '+' : ''}${deltaSec}s)`,
      });
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    if (isHoldBoost) {
      setIsHoldBoost(false);
      setGestureHud(null);
      pointerStateRef.current.active = false;
      return;
    }

    if (isLocked) {
      setShowControls((s) => !s);
      return;
    }

    const st = pointerStateRef.current;
    if (!st.active) return;
    st.active = false;

    if (st.mode === 'seek' && st.moved && videoRef.current) {
      videoRef.current.currentTime = st.targetSeekTime;
      if (useExternalAudio && extAudioRef.current) {
        extAudioRef.current.currentTime = st.targetSeekTime;
      }
      setCurrentTime(st.targetSeekTime);
    }

    if (st.moved) {
      window.setTimeout(() => setGestureHud(null), 500);
      return;
    }

    // Handle single vs double tap
    if ((e.target as HTMLElement).closest('[data-player-ui]')) return;
    const side = ((e.currentTarget as HTMLDivElement).dataset.tapSide || 'center') as 'left' | 'right' | 'center';
    const now = Date.now();
    const isDouble = now - lastTapRef.current.time < 280 && lastTapRef.current.side === side && side !== 'center';

    if (isDouble) {
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
      lastTapRef.current = { time: 0, side: 'center' };
      seekBy(side === 'left' ? -10 : 10, side);
    } else {
      lastTapRef.current = { time: now, side };
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = window.setTimeout(() => {
        setShowControls((prev) => !prev);
      }, 250);
    }
  };

  const showSkipIntroButton = currentTime >= 2 && currentTime <= 175 && duration > 120;

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-50 bg-black flex flex-col select-none touch-none overflow-hidden"
    >
      {/* Hidden synced audio element & file inputs */}
      <audio ref={extAudioRef} className="hidden" />
      <input
        ref={subInputRef}
        type="file"
        accept=".srt,.vtt"
        className="hidden"
        onChange={handleSubtitleUpload}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*,.mp3,.aac,.m4a,.ogg,.wav"
        className="hidden"
        onChange={handleExternalAudioUpload}
      />

      {/* Interactive Video Stage */}
      <div
        className="relative flex-1 w-full h-full flex items-center justify-center overflow-hidden bg-black"
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={() => {
          pointerStateRef.current.active = false;
          setIsHoldBoost(false);
          setGestureHud(null);
        }}
      >
        <video
          ref={videoRef}
          src={videoUrl}
          autoPlay
          playsInline
          crossOrigin="anonymous"
          style={{ filter: `brightness(${brightness})` }}
          className={`w-full h-full transition-all duration-150 ${
            fitMode === 'cover' ? 'object-cover' : fitMode === 'fill' ? 'object-fill' : 'object-contain'
          } ${
            subFontScale === 'sm' ? 'text-sm' : subFontScale === 'lg' ? 'text-2xl' : 'text-lg'
          }`}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            const dur = Number.isFinite(el.duration) ? el.duration : 0;
            setDuration(dur);

            // Detect native audio tracks if supported by browser
            const audioTrackList = (el as HTMLVideoElement & {
              audioTracks?: { length: number; [idx: number]: { label: string; language: string; enabled: boolean } };
            }).audioTracks;
            if (audioTrackList && audioTrackList.length > 0) {
              const list = [];
              for (let i = 0; i < audioTrackList.length; i++) {
                list.push({
                  index: i,
                  label: audioTrackList[i].label || `Track ${i + 1}`,
                  language: audioTrackList[i].language || 'und',
                  enabled: audioTrackList[i].enabled,
                });
              }
              setNativeAudioTracks(list);
            } else {
              setNativeAudioTracks([]);
            }

            // Resume where left off
            if (!hasAttemptedResumeRef.current && video.currentTimeSec > 5 && (dur === 0 || video.currentTimeSec < dur - 12)) {
              hasAttemptedResumeRef.current = true;
              el.currentTime = video.currentTimeSec;
              if (extAudioRef.current && useExternalAudio) {
                extAudioRef.current.currentTime = video.currentTimeSec;
              }
              setCurrentTime(video.currentTimeSec);
              setResumeToastSec(video.currentTimeSec);
              window.setTimeout(() => setResumeToastSec(null), 5000);
            }
          }}
          onPlay={() => {
            setIsPlaying(true);
            if (useExternalAudio && extAudioRef.current && videoRef.current) {
              extAudioRef.current.currentTime = videoRef.current.currentTime;
              void extAudioRef.current.play().catch(() => {});
            }
          }}
          onPause={() => {
            setIsPlaying(false);
            extAudioRef.current?.pause();
            flushProgress();
          }}
          onTimeUpdate={(e) => {
            const cur = e.currentTarget.currentTime;
            const dur = e.currentTarget.duration || duration;
            setCurrentTime(cur);
            if (Math.abs(cur - lastSavedSecRef.current) >= 4) {
              lastSavedSecRef.current = cur;
              onProgressSave(video, cur, dur);
            }
            if (useExternalAudio && extAudioRef.current && Math.abs(extAudioRef.current.currentTime - cur) > 0.35) {
              extAudioRef.current.currentTime = cur;
            }
          }}
          onEnded={() => {
            setIsPlaying(false);
            flushProgress();
            if (sleepTimerMode === 'episode') {
              setSleepTimerMode('off');
              showToast('Episode finished — Sleep timer stopped playback');
              return;
            }
            if (nextEpisode) {
              showToast(`Playing next: Ep ${nextEpisode.episodeNumber}`);
              onSelectEpisode(nextEpisode);
            }
          }}
        >
          {activeSubtitleUrl && (
            <track kind="subtitles" src={activeSubtitleUrl} srcLang="en" label="Subtitles" default />
          )}
        </video>

        {/* Double-tap -10s / +10s Visual Ripple */}
        {skipFeedback && (
          <div
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 flex flex-col items-center justify-center w-28 h-28 rounded-full bg-rose-600/30 border border-rose-500/50 backdrop-blur-md text-white animate-ping-once ${
              skipFeedback.side === 'left' ? 'left-10 md:left-24' : 'right-10 md:right-24'
            }`}
          >
            {skipFeedback.side === 'left' ? <RotateCcw className="w-7 h-7" /> : <RotateCw className="w-7 h-7" />}
            <span className="text-sm font-bold tabular-nums mt-1">{skipFeedback.label}</span>
          </div>
        )}

        {/* Gesture HUD (Brightness / Volume / Scrub / 2x Speed) */}
        {gestureHud && (
          <div className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 rounded-xl border border-zinc-700/80 bg-[#141418]/90 backdrop-blur-md px-4 py-2.5 shadow-2xl flex items-center gap-3">
            <span className="text-xs font-semibold text-white tabular-nums whitespace-nowrap">{gestureHud.label}</span>
            {typeof gestureHud.pct === 'number' && (
              <div className="w-24 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                <div className="h-full bg-rose-600" style={{ width: `${gestureHud.pct}%` }} />
              </div>
            )}
          </div>
        )}

        {/* Toast Notification */}
        {toastMsg && (
          <div className="pointer-events-none absolute top-20 right-6 rounded-xl border border-rose-500/40 bg-[#141418]/95 px-3.5 py-2 text-xs font-medium text-white shadow-lg">
            {toastMsg}
          </div>
        )}

        {/* Resumed from saved position toast */}
        {resumeToastSec !== null && (
          <div
            data-player-ui
            className="absolute bottom-28 left-6 z-30 flex items-center gap-3 rounded-xl border border-zinc-700 bg-[#141418]/95 backdrop-blur-md px-3.5 py-2 text-xs text-zinc-200 shadow-xl"
          >
            <span>Resumed from <strong className="text-rose-400 tabular-nums">{formatDuration(resumeToastSec)}</strong></span>
            <button
              onClick={() => {
                if (videoRef.current) videoRef.current.currentTime = 0;
                setCurrentTime(0);
                setResumeToastSec(null);
              }}
              className="rounded-md bg-zinc-800 hover:bg-zinc-700 px-2 py-1 text-[11px] font-semibold text-white"
            >
              Start Over
            </button>
          </div>
        )}

        {/* Skip Intro (+85s) Floating Button */}
        {!isLocked && showSkipIntroButton && (
          <button
            data-player-ui
            onClick={handleSkipIntro}
            className="absolute bottom-24 right-6 z-30 flex items-center gap-2 rounded-xl border border-rose-500/60 bg-rose-600 hover:bg-rose-500 px-4 py-2.5 text-xs font-bold text-white shadow-xl shadow-rose-950/50 transition-transform active:scale-95"
          >
            <FastForward className="w-4 h-4" />
            Skip Intro (+85s)
          </button>
        )}

        {/* Top Bar Overlay */}
        <div
          data-player-ui
          className={`absolute top-0 inset-x-0 z-20 bg-gradient-to-b from-black/90 via-black/55 to-transparent px-4 sm:px-6 pt-4 pb-10 transition-opacity duration-200 ${
            showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                onClick={() => {
                  flushProgress();
                  onClose();
                }}
                aria-label="Close player"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-zinc-900/80 hover:bg-zinc-800 text-white border border-zinc-800 transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <p className="text-xs font-medium text-rose-400 truncate">
                  {video.seriesName} · S{String(video.seasonNumber).padStart(2, '0')} · Ep {String(video.episodeNumber).padStart(2, '0')}
                </p>
                <h2 className="text-sm sm:text-base font-bold text-white truncate">{video.title}</h2>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!isLocked && (
                <>
                  {onSaveToDrive && video.sourceType !== 'drive' && (
                    <button
                      onClick={() => onSaveToDrive(video)}
                      title="Save to Google Drive"
                      className="hidden sm:flex items-center gap-1.5 rounded-xl bg-zinc-900/85 hover:bg-zinc-800 border border-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 whitespace-nowrap"
                    >
                      <CloudUpload className="w-4 h-4 text-rose-500" />
                      Save to Drive
                    </button>
                  )}
                  <button
                    onClick={() => onShareToFriend(video)}
                    title="Share to Friend"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-zinc-900/85 hover:bg-zinc-800 border border-zinc-800 text-zinc-200"
                  >
                    <Share2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={handleScreenshot}
                    title="Capture Frame Screenshot"
                    className="hidden sm:flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl bg-zinc-900/85 hover:bg-zinc-800 border border-zinc-800 text-zinc-200"
                  >
                    <Camera className="w-4 h-4" />
                  </button>
                </>
              )}
              <button
                onClick={() => setIsLocked((l) => !l)}
                title={isLocked ? 'Unlock Touch Gestures' : 'Lock Touch Gestures'}
                className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border transition-colors ${
                  isLocked
                    ? 'bg-rose-600 border-rose-500 text-white'
                    : 'bg-zinc-900/85 hover:bg-zinc-800 border-zinc-800 text-zinc-200'
                }`}
              >
                {isLocked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>

        {/* Center Play / -10s / +10s Controls (hidden when locked) */}
        {!isLocked && (
          <div
            data-player-ui
            className={`absolute inset-0 z-10 pointer-events-none flex items-center justify-center gap-8 sm:gap-14 transition-opacity duration-200 ${
              showControls ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <button
              onClick={() => seekBy(-10, 'left')}
              className="pointer-events-auto flex flex-col items-center justify-center w-14 h-14 rounded-full bg-black/65 hover:bg-zinc-900 border border-zinc-700/70 text-white transition-transform active:scale-90"
              aria-label="Rewind 10 seconds"
            >
              <RotateCcw className="w-5 h-5" />
              <span className="text-[10px] font-bold tabular-nums">-10s</span>
            </button>

            <button
              onClick={() => void togglePlay()}
              className="pointer-events-auto flex items-center justify-center w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-rose-600 hover:bg-rose-500 text-white shadow-2xl shadow-rose-950/60 transition-transform active:scale-90"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause className="w-8 h-8 fill-white" /> : <Play className="w-8 h-8 fill-white ml-1" />}
            </button>

            <button
              onClick={() => seekBy(10, 'right')}
              className="pointer-events-auto flex flex-col items-center justify-center w-14 h-14 rounded-full bg-black/65 hover:bg-zinc-900 border border-zinc-700/70 text-white transition-transform active:scale-90"
              aria-label="Forward 10 seconds"
            >
              <RotateCw className="w-5 h-5" />
              <span className="text-[10px] font-bold tabular-nums">+10s</span>
            </button>
          </div>
        )}

        {/* Bottom Control Deck */}
        {!isLocked && (
          <div
            data-player-ui
            className={`absolute bottom-0 inset-x-0 z-20 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-4 sm:px-6 pt-10 pb-4 transition-opacity duration-200 ${
              showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            {/* Timeline Scrubber */}
            <div className="flex items-center gap-3 mb-3">
              <span className="text-xs font-mono tabular-nums text-zinc-200 w-12 text-right">
                {formatDuration(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={duration || 100}
                step={0.5}
                value={Math.min(currentTime, duration || 100)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (videoRef.current) videoRef.current.currentTime = val;
                  if (extAudioRef.current && useExternalAudio) extAudioRef.current.currentTime = val;
                  setCurrentTime(val);
                  bumpControls();
                }}
                className="flex-1 h-1.5 accent-rose-600 cursor-pointer rounded-lg bg-zinc-700"
              />
              <span className="text-xs font-mono tabular-nums text-zinc-400 w-12">
                {formatDuration(duration)}
              </span>
            </div>

            {/* Control Buttons Row */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <button
                  onClick={() => void togglePlay()}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-zinc-800/80 text-white"
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                >
                  {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
                </button>

                {prevEpisode && (
                  <button
                    onClick={() => {
                      flushProgress();
                      onSelectEpisode(prevEpisode);
                    }}
                    title={`Previous: Ep ${prevEpisode.episodeNumber}`}
                    className="min-h-[40px] px-2 flex items-center gap-1 rounded-lg hover:bg-zinc-800/80 text-zinc-200 text-xs font-medium whitespace-nowrap"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span className="hidden sm:inline">Prev</span>
                  </button>
                )}

                {nextEpisode && (
                  <button
                    onClick={() => {
                      flushProgress();
                      onSelectEpisode(nextEpisode);
                    }}
                    title={`Next: Ep ${nextEpisode.episodeNumber}`}
                    className="min-h-[40px] px-2 flex items-center gap-1 rounded-lg hover:bg-zinc-800/80 text-zinc-200 text-xs font-medium whitespace-nowrap"
                  >
                    <span className="hidden sm:inline">Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                )}

                {/* Volume */}
                <div className="hidden sm:flex items-center gap-1.5 ml-1">
                  <button
                    onClick={() => setIsMuted((m) => !m)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-zinc-800/80 text-zinc-200"
                    aria-label="Toggle Mute"
                  >
                    {isMuted || volume === 0 ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={isMuted ? 0 : volume}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setVolume(v);
                      setIsMuted(v === 0);
                    }}
                    className="w-20 h-1 accent-rose-600 cursor-pointer"
                  />
                </div>

                <button
                  onClick={handleSkipIntro}
                  className="ml-1 rounded-lg border border-rose-500/40 bg-rose-600/20 hover:bg-rose-600/35 px-2.5 py-1.5 text-xs font-semibold text-rose-300 whitespace-nowrap"
                >
                  Skip Intro +85s
                </button>
              </div>

              <div className="flex items-center gap-1 sm:gap-2">
                {playlist.length > 1 && (
                  <button
                    onClick={() => setActivePanel((p) => (p === 'episodes' ? 'none' : 'episodes'))}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      activePanel === 'episodes' ? 'bg-rose-600 text-white' : 'hover:bg-zinc-800 text-zinc-200'
                    }`}
                  >
                    Episodes ({playlist.length})
                  </button>
                )}

                <button
                  onClick={() => setActivePanel((p) => (p === 'subtitles' ? 'none' : 'subtitles'))}
                  className={`min-h-[40px] px-2.5 flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    activePanel === 'subtitles' || activeSubId
                      ? 'bg-rose-600/25 text-rose-300 border border-rose-500/40'
                      : 'hover:bg-zinc-800 text-zinc-200'
                  }`}
                >
                  <Captions className="w-4 h-4" />
                  <span className="hidden md:inline">Subtitles</span>
                </button>

                <button
                  onClick={() => setActivePanel((p) => (p === 'audio' ? 'none' : 'audio'))}
                  className={`min-h-[40px] px-2.5 flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    activePanel === 'audio' ? 'bg-rose-600 text-white' : 'hover:bg-zinc-800 text-zinc-200'
                  }`}
                >
                  <Music className="w-4 h-4" />
                  <span className="hidden md:inline">Audio</span>
                </button>

                <button
                  onClick={() => setActivePanel((p) => (p === 'settings' ? 'none' : 'settings'))}
                  className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors ${
                    activePanel === 'settings' ? 'bg-rose-600 text-white' : 'hover:bg-zinc-800 text-zinc-200'
                  }`}
                  title="Playback Speed, Aspect & Sleep Timer"
                >
                  <SlidersHorizontal className="w-4 h-4" />
                </button>

                <button
                  onClick={() => void togglePiP()}
                  className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg transition-colors ${
                    isPiP ? 'bg-rose-600 text-white' : 'hover:bg-zinc-800 text-zinc-200'
                  }`}
                  title="Picture-in-Picture (P)"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>

                <button
                  onClick={() => void toggleFullscreen()}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-zinc-800 text-zinc-200"
                  title="Fullscreen (F)"
                >
                  {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Drawer Panel (Subtitles / Audio Track / Settings / Episodes) */}
        {activePanel !== 'none' && !isLocked && (
          <div
            data-player-ui
            className="absolute bottom-24 right-4 sm:right-6 z-30 w-80 max-w-[calc(100vw-2rem)] max-h-[60vh] overflow-y-auto rounded-2xl border border-zinc-800 bg-[#141418]/95 backdrop-blur-xl p-4 shadow-2xl"
          >
            <div className="flex items-center justify-between mb-3 pb-2 border-b border-zinc-800">
              <h3 className="text-sm font-bold text-white capitalize">{activePanel}</h3>
              <button onClick={() => setActivePanel('none')} className="text-zinc-400 hover:text-white p-1">
                <X className="w-4 h-4" />
              </button>
            </div>

            {activePanel === 'subtitles' && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <button
                    onClick={() => setActiveSubId(null)}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium ${
                      activeSubId === null ? 'bg-rose-600 text-white' : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    Off (No Subtitles)
                  </button>
                  {subtracks.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => setActiveSubId(s.id)}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium truncate ${
                        activeSubId === s.id ? 'bg-rose-600 text-white' : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                <div>
                  <p className="text-[11px] font-medium text-zinc-400 mb-1.5">Subtitle Size</p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['sm', 'md', 'lg'] as const).map((sz) => (
                      <button
                        key={sz}
                        onClick={() => setSubFontScale(sz)}
                        className={`py-1.5 rounded-lg text-xs font-medium uppercase ${
                          subFontScale === sz ? 'bg-rose-600 text-white' : 'bg-zinc-900 text-zinc-300'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  onClick={() => subInputRef.current?.click()}
                  className="w-full flex items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 py-2 text-xs font-semibold text-white"
                >
                  <Upload className="w-3.5 h-3.5 text-rose-500" />
                  Load .SRT / .VTT Subtitle
                </button>
              </div>
            )}

            {activePanel === 'audio' && (
              <div className="space-y-3">
                <button
                  onClick={() => {
                    setUseExternalAudio(false);
                    extAudioRef.current?.pause();
                    showToast('Using video built-in audio track');
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium ${
                    !useExternalAudio ? 'bg-rose-600 text-white' : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                  }`}
                >
                  Default Embedded Audio
                </button>

                {nativeAudioTracks.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[11px] text-zinc-400">Embedded Tracks</p>
                    {nativeAudioTracks.map((trk) => (
                      <button
                        key={trk.index}
                        onClick={() => {
                          const list = (videoRef.current as HTMLVideoElement & {
                            audioTracks?: { [idx: number]: { enabled: boolean }; length: number };
                          })?.audioTracks;
                          if (list) {
                            for (let i = 0; i < list.length; i++) {
                              list[i].enabled = i === trk.index;
                            }
                            setNativeAudioTracks((prev) =>
                              prev.map((p) => ({ ...p, enabled: p.index === trk.index }))
                            );
                            setUseExternalAudio(false);
                            showToast(`Audio: ${trk.label}`);
                          }
                        }}
                        className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium ${
                          trk.enabled && !useExternalAudio
                            ? 'bg-rose-600 text-white'
                            : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                        }`}
                      >
                        {trk.label} ({trk.language})
                      </button>
                    ))}
                  </div>
                )}

                {externalAudio && (
                  <button
                    onClick={() => {
                      setUseExternalAudio(true);
                      if (extAudioRef.current && videoRef.current) {
                        extAudioRef.current.currentTime = videoRef.current.currentTime;
                        if (!videoRef.current.paused) void extAudioRef.current.play().catch(() => {});
                      }
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium truncate ${
                      useExternalAudio ? 'bg-rose-600 text-white' : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                    }`}
                  >
                    External Dub: {externalAudio.label}
                  </button>
                )}

                <button
                  onClick={() => audioInputRef.current?.click()}
                  className="w-full flex items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 py-2 text-xs font-semibold text-white"
                >
                  <Upload className="w-3.5 h-3.5 text-rose-500" />
                  Load External Audio (.mp3/.aac)
                </button>
              </div>
            )}

            {activePanel === 'settings' && (
              <div className="space-y-4">
                <div>
                  <p className="text-[11px] font-medium text-zinc-400 mb-1.5">Playback Speed (or Hold screen for 2x)</p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
                      <button
                        key={rate}
                        onClick={() => setPlaybackRate(rate)}
                        className={`py-1.5 rounded-lg text-xs font-mono tabular-nums font-medium ${
                          playbackRate === rate ? 'bg-rose-600 text-white' : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                        }`}
                      >
                        {rate}x
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-medium text-zinc-400 mb-1.5">Aspect / Zoom</p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['contain', 'cover', 'fill'] as const).map((m) => (
                      <button
                        key={m}
                        onClick={() => setFitMode(m)}
                        className={`py-1.5 rounded-lg text-xs font-medium capitalize ${
                          fitMode === m ? 'bg-rose-600 text-white' : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-medium text-zinc-400 mb-1.5 flex items-center gap-1.5">
                    <Moon className="w-3.5 h-3.5 text-rose-500" /> Sleep Timer
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['off', '15', '30', '45', '60', 'episode'] as const).map((mode) => (
                      <button
                        key={mode}
                        onClick={() => setSleepTimer(mode)}
                        className={`py-1.5 rounded-lg text-xs font-medium ${
                          sleepTimerMode === mode ? 'bg-rose-600 text-white' : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                        }`}
                      >
                        {mode === 'off' ? 'Off' : mode === 'episode' ? 'End Ep' : `${mode}m`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-2 border-t border-zinc-800 text-[11px] text-zinc-400 space-y-1">
                  <p className="font-semibold text-zinc-300">Gestures &amp; Shortcuts</p>
                  <p>Double-tap Left/Right: -10s / +10s</p>
                  <p>Swipe Left/Right Vertical: Brightness / Volume</p>
                  <p>Swipe Horizontal: Scrub · Hold: 2x Speed</p>
                </div>
              </div>
            )}

            {activePanel === 'episodes' && (
              <div className="space-y-1.5">
                {playlist.map((ep) => {
                  const active = ep.id === video.id;
                  return (
                    <button
                      key={ep.id}
                      onClick={() => {
                        flushProgress();
                        onSelectEpisode(ep);
                        setActivePanel('none');
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left transition-colors ${
                        active ? 'bg-rose-600 text-white' : 'bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="text-xs font-bold tabular-nums mr-2">
                          EP {String(ep.episodeNumber).padStart(2, '0')}
                        </span>
                        <span className="text-xs truncate">{ep.title}</span>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums opacity-80 shrink-0">
                        {formatDuration(ep.durationSec)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
