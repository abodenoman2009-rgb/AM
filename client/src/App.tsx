import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EFFECTS,
  TOOLS,
  findEffectById,
  getDefaultParamsFor,
  type EffectDefinition,
  type ExportFormat,
  type Mp3Bitrate,
  type StudioJobPayload,
  type TrimRange,
} from '@shared/effects';
import {
  deleteJobOnServer,
  fetchJobStatus,
  fetchServerHealth,
  uploadJobWithProgress,
  type JobStatusResponse,
  type ServerLimits,
} from './utils/apiClient';
import {
  audioBufferToWavBlob,
  createAudioGraph,
  createDemoAudioBuffer,
  scheduleFades,
  type AudioGraphHandle,
  type PlaybackFactor,
} from './utils/audioEngine';
import {
  buildFallbackWaveformPeaks,
  computeWaveformPeaks,
  detectMediaKind,
  type EditorTabId,
  type KeyframeMarker,
} from './utils/clientUtils';
import { AdjustSheet } from './components/AdjustSheet';
import { EditorWorkspace } from './components/EditorWorkspace';
import { ExportModal } from './components/ExportModal';
import { HeroUpload } from './components/HeroUpload';
import { MediaStage } from './components/MediaStage';
import { OfflineIndicator } from './components/OfflineIndicator';
import { TopBar } from './components/TopBar';
import { useOnlineStatus } from './hooks/useOnlineStatus';

interface StudioSnapshot {
  activeFilterId: string;
  filterParams: Record<string, number>;
  activeToolIds: string[];
  toolParamsById: Record<string, Record<string, number>>;
  trim: TrimRange;
  fadeIn: number;
  fadeOut: number;
}

const DEFAULT_LIMITS: ServerLimits = {
  maxDurationSeconds: 60,
  maxFileMb: 100,
  maxConcurrentJobs: 2,
  jobTimeoutSeconds: 120,
  jobRetentionMinutes: 30,
};

function createInitialSnapshot(durationEnd = 60): StudioSnapshot {
  return {
    activeFilterId: 'original',
    filterParams: {},
    activeToolIds: [],
    toolParamsById: {},
    trim: { start: 0, end: Math.max(0.1, durationEnd) },
    fadeIn: 0,
    fadeOut: 0,
  };
}

function cloneSnapshot(s: StudioSnapshot): StudioSnapshot {
  const toolParamsCopy: Record<string, Record<string, number>> = {};
  for (const [k, v] of Object.entries(s.toolParamsById)) {
    toolParamsCopy[k] = { ...v };
  }
  return {
    activeFilterId: s.activeFilterId,
    filterParams: { ...s.filterParams },
    activeToolIds: [...s.activeToolIds],
    toolParamsById: toolParamsCopy,
    trim: { ...s.trim },
    fadeIn: s.fadeIn,
    fadeOut: s.fadeOut,
  };
}

function loadFavorites(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw =
      window.sessionStorage.getItem('sada-favorites-v1') ||
      window.localStorage.getItem('sada-favorites-v1');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function loadTheme(): 'dark' | 'light' {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = window.localStorage.getItem('sada-theme-v1');
    return saved === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function loadCachedLimits(): ServerLimits {
  if (typeof window === 'undefined') return DEFAULT_LIMITS;
  try {
    const raw = window.localStorage.getItem('sada-limits-v1');
    if (!raw) return DEFAULT_LIMITS;
    const parsed = JSON.parse(raw) as Partial<ServerLimits>;
    if (
      typeof parsed.maxDurationSeconds === 'number' &&
      typeof parsed.maxFileMb === 'number'
    ) {
      return { ...DEFAULT_LIMITS, ...parsed };
    }
    return DEFAULT_LIMITS;
  } catch {
    return DEFAULT_LIMITS;
  }
}

export default function App() {
  const [limits, setLimits] = useState<ServerLimits>(loadCachedLimits);

  // Loaded media state
  const [hasMedia, setHasMedia] = useState(false);
  const [mediaType, setMediaType] = useState<'audio' | 'video'>('audio');
  const [mediaFile, setMediaFile] = useState<File | Blob | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [duration, setDuration] = useState<number>(0);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);

  // CapCut-style Studio state + Undo/Redo history
  const [studio, setStudio] = useState<StudioSnapshot>(() => createInitialSnapshot());
  const [history, setHistory] = useState<StudioSnapshot[]>(() => [createInitialSnapshot()]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);
  const [activeTab, setActiveTab] = useState<EditorTabId>('filters');
  const [adjustTargetId, setAdjustTargetId] = useState<string | null>(null);
  const [favoriteIds, setFavoriteIds] = useState<string[]>(loadFavorites);
  const [keyframes, setKeyframes] = useState<KeyframeMarker[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(loadTheme);

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(false);
  const [isComparingOriginal, setIsComparingOriginal] = useState(false);
  const [heroError, setHeroError] = useState('');
  const [isLoadingMedia, setIsLoadingMedia] = useState(false);
  const [studioNotice, setStudioNotice] = useState('');

  // Mic recording
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  // Server export state & modal
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<ExportFormat>('mp3');
  const [mp3Bitrate, setMp3Bitrate] = useState<Mp3Bitrate>(192);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatus, setExportStatus] = useState('');
  const [exportError, setExportError] = useState('');
  const [completedJob, setCompletedJob] = useState<JobStatusResponse | null>(null);

  // Mutable audio & DOM refs
  const ctxRef = useRef<AudioContext | null>(null);
  const graphRef = useRef<AudioGraphHandle | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoSourcesRef = useRef<WeakMap<HTMLVideoElement, MediaElementAudioSourceNode>>(
    new WeakMap()
  );

  const mediaTypeRef = useRef(mediaType);
  const bufferRef = useRef(audioBuffer);
  const studioRef = useRef(studio);
  const durationRef = useRef(duration);
  const playingRef = useRef(isPlaying);
  const loopRef = useRef(isLooping);
  const comparingRef = useRef(isComparingOriginal);
  const playbackFactorRef = useRef<PlaybackFactor>({ speed: 1, pitchSemitones: 0 });
  const offsetRef = useRef(0);
  const startTimeRef = useRef(0);
  const appliedRateRef = useRef(1);

  const mediaUrlRef = useRef<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const pollCancelRef = useRef<boolean>(false);
  const activeJobIdRef = useRef<string | null>(null);
  const downloadCleanupTimerRef = useRef<number | null>(null);

  mediaTypeRef.current = mediaType;
  bufferRef.current = audioBuffer;
  studioRef.current = studio;
  durationRef.current = duration;
  loopRef.current = isLooping;
  comparingRef.current = isComparingOriginal;

  useEffect(() => {
    try {
      const json = JSON.stringify(favoriteIds);
      window.sessionStorage.setItem('sada-favorites-v1', json);
      window.localStorage.setItem('sada-favorites-v1', json);
    } catch {
      // Ignore storage access errors
    }
  }, [favoriteIds]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme);
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', theme === 'light' ? '#f3f6fb' : '#0f1115');
      }
    }
    try {
      window.localStorage.setItem('sada-theme-v1', theme);
    } catch {
      // Ignore storage access errors
    }
  }, [theme]);

  const syncWithServer = useCallback(() => {
    fetchServerHealth()
      .then((res) => {
        if (res.limits) {
          setLimits(res.limits);
          try {
            window.localStorage.setItem('sada-limits-v1', JSON.stringify(res.limits));
          } catch {
            // Ignore storage errors
          }
        }
      })
      .catch(() => undefined);
  }, []);

  const { isOnline, justReconnected } = useOnlineStatus(syncWithServer);

  useEffect(() => {
    syncWithServer();

    return () => {
      pollCancelRef.current = true;
      if (mediaUrlRef.current) URL.revokeObjectURL(mediaUrlRef.current);
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (downloadCleanupTimerRef.current) window.clearTimeout(downloadCleanupTimerRef.current);
      if (activeJobIdRef.current) void deleteJobOnServer(activeJobIdRef.current);
    };
  }, [syncWithServer]);

  const ensureAudioGraph = useCallback(() => {
    if (!ctxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const graph = createAudioGraph(ctx);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      graph.out.connect(ctx.destination);
      graph.out.connect(analyser);
      playbackFactorRef.current = graph.apply(studioRef.current, comparingRef.current);

      ctxRef.current = ctx;
      graphRef.current = graph;
      analyserRef.current = analyser;
    }
    if (ctxRef.current.state === 'suspended') {
      void ctxRef.current.resume();
    }
    return {
      ctx: ctxRef.current,
      graph: graphRef.current!,
    };
  }, []);

  const getPlaybackPosition = useCallback((): number => {
    if (mediaTypeRef.current === 'video' && videoRef.current) {
      return videoRef.current.currentTime || 0;
    }
    const trimEnd = Math.min(durationRef.current, studioRef.current.trim.end);
    if (!playingRef.current || !ctxRef.current) {
      return offsetRef.current;
    }
    const elapsed = (ctxRef.current.currentTime - startTimeRef.current) * appliedRateRef.current;
    return Math.min(trimEnd, offsetRef.current + elapsed);
  }, []);

  // Re-apply live DSP settings smoothly (without rebuilding audio graph during slider moves!)
  useEffect(() => {
    if (graphRef.current) {
      const factor = graphRef.current.apply(studio, isComparingOriginal);
      playbackFactorRef.current = factor;

      const nextRate = isComparingOriginal
        ? 1
        : Math.max(
            0.25,
            Math.min(4, factor.speed * Math.pow(2, factor.pitchSemitones / 12))
          );

      if (mediaTypeRef.current === 'video' && videoRef.current) {
        videoRef.current.playbackRate = isComparingOriginal ? 1 : factor.speed;
      } else if (playingRef.current && srcRef.current && ctxRef.current) {
        if (Math.abs(nextRate - appliedRateRef.current) > 0.002) {
          offsetRef.current = getPlaybackPosition();
          startTimeRef.current = ctxRef.current.currentTime;
          appliedRateRef.current = nextRate;
          if (typeof srcRef.current.playbackRate.setTargetAtTime === 'function') {
            srcRef.current.playbackRate.setTargetAtTime(nextRate, ctxRef.current.currentTime, 0.02);
          } else {
            srcRef.current.playbackRate.value = nextRate;
          }
        }
      }
    }
  }, [studio, isComparingOriginal, getPlaybackPosition]);

  const attachVideoElementToGraph = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const { ctx, graph } = ensureAudioGraph();
    if (!videoSourcesRef.current.has(videoEl)) {
      const source = ctx.createMediaElementSource(videoEl);
      source.connect(graph.input);
      videoSourcesRef.current.set(videoEl, source);
    }
    graph.fade.gain.cancelScheduledValues(0);
    graph.fade.gain.setValueAtTime(1, ctx.currentTime);
    videoEl.playbackRate = comparingRef.current ? 1 : playbackFactorRef.current.speed;
  }, [ensureAudioGraph]);

  const pausePlayback = useCallback(() => {
    if (mediaTypeRef.current === 'video' && videoRef.current) {
      videoRef.current.pause();
      offsetRef.current = videoRef.current.currentTime || 0;
      playingRef.current = false;
      setIsPlaying(false);
      return;
    }

    if (!playingRef.current) return;
    offsetRef.current = getPlaybackPosition();
    playingRef.current = false;
    setIsPlaying(false);
    const currentSrc = srcRef.current;
    srcRef.current = null;
    if (currentSrc) {
      try {
        currentSrc.onended = null;
        currentSrc.stop();
      } catch {
        // Ignore already-stopped source
      }
    }
  }, [getPlaybackPosition]);

  const startPlayback = useCallback(() => {
    if (mediaTypeRef.current === 'video' && videoRef.current) {
      attachVideoElementToGraph();
      const v = videoRef.current;
      const { start, end } = studioRef.current.trim;
      if (v.currentTime < start || v.currentTime >= end - 0.05) {
        v.currentTime = start;
      }
      playingRef.current = true;
      setIsPlaying(true);
      void v.play().catch(() => {
        playingRef.current = false;
        setIsPlaying(false);
      });
      return;
    }

    const buf = bufferRef.current;
    if (!buf) return;
    const { ctx, graph } = ensureAudioGraph();
    const { start, end } = studioRef.current.trim;
    const safeEnd = Math.min(buf.duration, end);
    const safeStart = Math.max(0, Math.min(start, safeEnd - 0.05));

    if (offsetRef.current < safeStart || offsetRef.current >= safeEnd - 0.05) {
      offsetRef.current = safeStart;
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const factor = playbackFactorRef.current;
    const previewRate = comparingRef.current
      ? 1
      : Math.max(0.25, Math.min(4, factor.speed * Math.pow(2, factor.pitchSemitones / 12)));
    src.playbackRate.value = previewRate;
    appliedRateRef.current = previewRate;
    src.connect(graph.input);

    scheduleFades(
      graph,
      studioRef.current.fadeIn,
      studioRef.current.fadeOut,
      previewRate,
      ctx.currentTime,
      offsetRef.current,
      safeEnd,
      Math.abs(offsetRef.current - safeStart) < 0.05
    );

    srcRef.current = src;
    startTimeRef.current = ctx.currentTime;
    playingRef.current = true;
    setIsPlaying(true);

    src.onended = () => {
      if (srcRef.current !== src || !playingRef.current) return;
      srcRef.current = null;
      playingRef.current = false;
      offsetRef.current = studioRef.current.trim.start;
      if (loopRef.current) {
        startPlayback();
      } else {
        setIsPlaying(false);
      }
    };

    src.start(0, offsetRef.current, Math.max(0.01, safeEnd - offsetRef.current));
  }, [attachVideoElementToGraph, ensureAudioGraph]);

  // Enforce trim boundaries while playing video
  useEffect(() => {
    if (!hasMedia || mediaType !== 'video' || !isPlaying) return;
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v && playingRef.current) {
        const { start, end } = studioRef.current.trim;
        if (v.currentTime >= end - 0.03) {
          if (loopRef.current) {
            v.currentTime = start;
            void v.play();
          } else {
            v.pause();
            v.currentTime = start;
            playingRef.current = false;
            setIsPlaying(false);
            return;
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [hasMedia, mediaType, isPlaying]);

  const seekTo = useCallback(
    (seconds: number) => {
      const { start, end } = studioRef.current.trim;
      const clamped = Math.max(start, Math.min(end, seconds));
      if (mediaTypeRef.current === 'video' && videoRef.current) {
        videoRef.current.currentTime = clamped;
        offsetRef.current = clamped;
        return;
      }
      const wasPlaying = playingRef.current;
      if (wasPlaying) pausePlayback();
      offsetRef.current = clamped;
      if (wasPlaying) startPlayback();
    },
    [pausePlayback, startPlayback]
  );

  // Spacebar play/pause + Arrow seek keyboard shortcuts
  useEffect(() => {
    if (!hasMedia) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || '';
      const role = (e.target as HTMLElement | null)?.getAttribute('role') || '';
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        tag === 'BUTTON' ||
        role === 'slider'
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (playingRef.current) pausePlayback();
        else startPlayback();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        seekTo(getPlaybackPosition() - 5);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        seekTo(getPlaybackPosition() + 5);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasMedia, getPlaybackPosition, pausePlayback, seekTo, startPlayback]);

  const commitSnapshot = useCallback(
    (nextSnap: StudioSnapshot) => {
      const snapshot = cloneSnapshot(nextSnap);
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        const updated = [...sliced, snapshot];
        return updated.length > 40 ? updated.slice(updated.length - 40) : updated;
      });
      setHistoryIndex((prev) => Math.min(39, prev + 1));
    },
    [historyIndex]
  );

  const handleUndo = () => {
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    const restored = cloneSnapshot(history[nextIdx]);
    setHistoryIndex(nextIdx);
    setStudio(restored);
    if (
      adjustTargetId &&
      restored.activeFilterId !== adjustTargetId &&
      !restored.activeToolIds.includes(adjustTargetId)
    ) {
      setAdjustTargetId(null);
    }
    setStudioNotice('تم التراجع خطوة.');
  };

  const handleRedo = () => {
    if (historyIndex >= history.length - 1) return;
    const nextIdx = historyIndex + 1;
    const restored = cloneSnapshot(history[nextIdx]);
    setHistoryIndex(nextIdx);
    setStudio(restored);
    setStudioNotice('تمت الإعادة.');
  };

  // CapCut Tile Interaction: 1st Tap applies immediately with defaults + white border; 2nd Tap opens «ضبط»
  const handleTapTile = (def: EffectDefinition) => {
    if (def.kind === 'filter') {
      if (studioRef.current.activeFilterId === def.id) {
        setAdjustTargetId(def.id);
        return;
      }
      const next: StudioSnapshot = {
        ...cloneSnapshot(studioRef.current),
        activeFilterId: def.id,
        filterParams: getDefaultParamsFor(def),
      };
      setStudio(next);
      commitSnapshot(next);
      setAdjustTargetId(null);
      setStudioNotice(`تم تطبيق «${def.name}». اضغط مجدداً للضبط.`);
    } else {
      if (studioRef.current.activeToolIds.includes(def.id)) {
        setAdjustTargetId(def.id);
        return;
      }
      const prev = cloneSnapshot(studioRef.current);
      const next: StudioSnapshot = {
        ...prev,
        activeToolIds: [...prev.activeToolIds, def.id],
        toolParamsById: {
          ...prev.toolParamsById,
          [def.id]: getDefaultParamsFor(def),
        },
      };
      setStudio(next);
      commitSnapshot(next);
      setAdjustTargetId(null);
      setStudioNotice(`تم تفعيل أداة «${def.name}». اضغط مجدداً للضبط.`);
    }
  };

  const handleToggleFavorite = (id: string) => {
    const def = findEffectById(id);
    setFavoriteIds((prev) => {
      const exists = prev.includes(id);
      const next = exists ? prev.filter((x) => x !== id) : [...prev, id];
      if (def) {
        setStudioNotice(
          exists ? `تمت إزالة «${def.name}» من المفضلة.` : `تمت إضافة «${def.name}» إلى المفضلة.`
        );
      }
      return next;
    });
  };

  const handleAdjustParamChange = (key: string, value: number) => {
    if (!adjustTargetId) return;
    const def = findEffectById(adjustTargetId);
    if (!def) return;

    setStudio((prev) => {
      if (def.kind === 'filter') {
        return {
          ...prev,
          filterParams: {
            ...prev.filterParams,
            [key]: value,
          },
        };
      }
      return {
        ...prev,
        toolParamsById: {
          ...prev.toolParamsById,
          [def.id]: {
            ...(prev.toolParamsById[def.id] ?? getDefaultParamsFor(def)),
            [key]: value,
          },
        },
      };
    });
  };

  const handleAdjustReplaceAll = (nextValues: Record<string, number>, commit = false) => {
    if (!adjustTargetId) return;
    const def = findEffectById(adjustTargetId);
    if (!def) return;

    setStudio((prev) => {
      const next: StudioSnapshot =
        def.kind === 'filter'
          ? { ...prev, filterParams: { ...nextValues } }
          : {
              ...prev,
              toolParamsById: { ...prev.toolParamsById, [def.id]: { ...nextValues } },
            };
      if (commit) commitSnapshot(next);
      return next;
    });
  };

  const handleResetAdjustTarget = () => {
    if (!adjustTargetId) return;
    const def = findEffectById(adjustTargetId);
    if (!def) return;
    const defaults = getDefaultParamsFor(def);
    handleAdjustReplaceAll(defaults, true);
    setStudioNotice(`تمت إعادة ضبط «${def.name}» للقيم الافتراضية.`);
  };

  const handleDisableAdjustTool = () => {
    if (!adjustTargetId) return;
    const def = findEffectById(adjustTargetId);
    if (!def || def.kind !== 'tool') return;
    const prev = cloneSnapshot(studioRef.current);
    const next: StudioSnapshot = {
      ...prev,
      activeToolIds: prev.activeToolIds.filter((id) => id !== def.id),
    };
    setStudio(next);
    commitSnapshot(next);
    setAdjustTargetId(null);
    setStudioNotice(`تم إيقاف أداة «${def.name}».`);
  };

  const handleToggleKeyframe = () => {
    const pos = getPlaybackPosition();
    setKeyframes((prev) => {
      const nearIdx = prev.findIndex((k) => Math.abs(k.time - pos) < 0.35);
      if (nearIdx >= 0) {
        const next = prev.filter((_, idx) => idx !== nearIdx);
        setStudioNotice('تمت إزالة الإطار المفتاحي.');
        return next;
      }
      const next = [
        ...prev,
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          time: pos,
          filterId: studioRef.current.activeFilterId,
        },
      ].sort((a, b) => a.time - b.time);
      setStudioNotice('تمت إضافة إطار مفتاحي عند الموضع الحالي.');
      return next;
    });
  };

  const initializeEditorState = useCallback(
    (params: {
      kind: 'audio' | 'video';
      file: File | Blob;
      name: string;
      dur: number;
      wavePeaks: number[];
      decodedBuffer: AudioBuffer | null;
      objectUrl: string | null;
      notice: string;
    }) => {
      pausePlayback();
      if (mediaUrlRef.current && mediaUrlRef.current !== params.objectUrl) {
        URL.revokeObjectURL(mediaUrlRef.current);
      }
      mediaUrlRef.current = params.objectUrl;

      const initialEnd = Math.min(params.dur, limits.maxDurationSeconds);
      const initialSnap = createInitialSnapshot(initialEnd);

      setMediaType(params.kind);
      setMediaFile(params.file);
      setMediaUrl(params.objectUrl);
      setFileName(params.name);
      setDuration(params.dur);
      setPeaks(params.wavePeaks);
      setAudioBuffer(params.decodedBuffer);
      setStudio(initialSnap);
      setHistory([cloneSnapshot(initialSnap)]);
      setHistoryIndex(0);
      setAdjustTargetId(null);
      setKeyframes([]);
      setSearchQuery('');
      setIsSearchOpen(false);
      setExportFormat(params.kind === 'video' ? 'mp4' : 'mp3');
      setCompletedJob(null);
      setExportError('');
      setExportProgress(0);
      setExportStatus('');
      setIsExportModalOpen(false);
      setStudioNotice(params.notice);
      setActiveTab('filters');
      offsetRef.current = 0;
      setHasMedia(true);
    },
    [limits.maxDurationSeconds, pausePlayback]
  );

  const handleSelectFile = async (file: File) => {
    setHeroError('');
    if (file.size > limits.maxFileMb * 1024 * 1024) {
      setHeroError(
        `حجم الملف (${(file.size / (1024 * 1024)).toFixed(1)} م.ب) يتجاوز الحد الأقصى (${limits.maxFileMb} م.ب).`
      );
      return;
    }

    const kind = detectMediaKind(file);
    if (kind === 'unknown') {
      setHeroError(
        'نوع الملف غير مدعوم. الصيغ المدعومة: MP3, WAV, M4A, AAC, OGG, FLAC, MP4, MOV, WEBM, MKV.'
      );
      return;
    }

    setIsLoadingMedia(true);
    try {
      const { ctx } = ensureAudioGraph();
      if (kind === 'audio') {
        const arrayBuf = await file.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        const wavePeaks = computeWaveformPeaks(decoded.getChannelData(0), 600);
        initializeEditorState({
          kind: 'audio',
          file,
          name: file.name,
          dur: decoded.duration,
          wavePeaks,
          decodedBuffer: decoded,
          objectUrl: null,
          notice:
            decoded.duration > limits.maxDurationSeconds
              ? `تم تحميل الصوت كاملاً للمعاينة. حدّد ${limits.maxDurationSeconds} ثانية أو أقل للتصدير.`
              : '',
        });
      } else {
        const objectUrl = URL.createObjectURL(file);
        const probeVideo = document.createElement('video');
        probeVideo.preload = 'metadata';
        probeVideo.src = objectUrl;

        const videoDur = await new Promise<number>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error('timeout')), 7000);
          probeVideo.onloadedmetadata = () => {
            window.clearTimeout(timer);
            resolve(probeVideo.duration);
          };
          probeVideo.onerror = () => {
            window.clearTimeout(timer);
            reject(new Error('decode'));
          };
        }).catch(() => 0);

        let wavePeaks = buildFallbackWaveformPeaks(600);
        let fallbackDur = videoDur;
        if (file.size <= 120 * 1024 * 1024) {
          try {
            const arr = await file.arrayBuffer();
            const decoded = await ctx.decodeAudioData(arr.slice(0));
            wavePeaks = computeWaveformPeaks(decoded.getChannelData(0), 600);
            if (!fallbackDur || !Number.isFinite(fallbackDur)) {
              fallbackDur = decoded.duration;
            }
          } catch {
            // Browser may not decode MKV/AC3 directly; server FFprobe + FFmpeg still process it cleanly
          }
        }

        if (!fallbackDur || !Number.isFinite(fallbackDur) || fallbackDur <= 0) {
          URL.revokeObjectURL(objectUrl);
          setHeroError('تعذّر قراءة الفيديو أو أنه تالف أو بصيغة غير مدعومة في المتصفح.');
          return;
        }

        initializeEditorState({
          kind: 'video',
          file,
          name: file.name,
          dur: fallbackDur,
          wavePeaks,
          decodedBuffer: null,
          objectUrl,
          notice: 'تُطبّق المؤثرات مباشرة على صوت الفيديو أثناء التشغيل.',
        });
      }
    } catch {
      setHeroError('تعذّر قراءة الملف. تأكد من أن الملف سليم وغير تالف.');
    } finally {
      setIsLoadingMedia(false);
    }
  };

  const handleToggleRecord = async () => {
    setHeroError('');
    if (!isRecording) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const recorder = new MediaRecorder(stream);
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunks.push(e.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          if (recordTimerRef.current) {
            window.clearInterval(recordTimerRef.current);
            recordTimerRef.current = null;
          }
          const rawBlob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          setIsLoadingMedia(true);
          try {
            const { ctx } = ensureAudioGraph();
            const decoded = await ctx.decodeAudioData(await rawBlob.arrayBuffer());
            const wavBlob = audioBufferToWavBlob(decoded);
            const stamp = new Date().toLocaleTimeString('ar-EG', {
              hour: '2-digit',
              minute: '2-digit',
            });
            initializeEditorState({
              kind: 'audio',
              file: wavBlob,
              name: `تسجيل ${stamp}.wav`,
              dur: decoded.duration,
              wavePeaks: computeWaveformPeaks(decoded.getChannelData(0), 600),
              decodedBuffer: decoded,
              objectUrl: null,
              notice: 'تم تسجيل الصوت بنجاح وجاهز للتعديل.',
            });
          } catch {
            setHeroError('تعذّر معالجة التسجيل الصوتي.');
          } finally {
            setIsLoadingMedia(false);
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start();
        setIsRecording(true);
        setRecordingSeconds(0);
        const startedAt = Date.now();
        recordTimerRef.current = window.setInterval(() => {
          setRecordingSeconds(Math.floor((Date.now() - startedAt) / 1000));
        }, 300);
      } catch {
        setHeroError(
          'تم رفض إذن الميكروفون أو لا يوجد ميكروفون متاح. اسمح بالوصول من إعدادات المتصفح.'
        );
      }
    } else {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
    }
  };

  const handleLoadDemo = () => {
    setHeroError('');
    const { ctx } = ensureAudioGraph();
    const demoBuf = createDemoAudioBuffer(ctx);
    const wavBlob = audioBufferToWavBlob(demoBuf);
    initializeEditorState({
      kind: 'audio',
      file: wavBlob,
      name: 'مقطع تجريبي - صدى.wav',
      dur: demoBuf.duration,
      wavePeaks: computeWaveformPeaks(demoBuf.getChannelData(0), 600),
      decodedBuffer: demoBuf,
      objectUrl: null,
      notice: 'مقطع تجريبي جاهز — اختر أي بطاقة مؤثر للمعاينة الفورية.',
    });
  };

  const handleCloseFile = () => {
    pausePlayback();
    pollCancelRef.current = true;
    if (activeJobIdRef.current) {
      void deleteJobOnServer(activeJobIdRef.current);
      activeJobIdRef.current = null;
    }
    if (mediaUrlRef.current) {
      URL.revokeObjectURL(mediaUrlRef.current);
      mediaUrlRef.current = null;
    }
    setHasMedia(false);
    setMediaFile(null);
    setMediaUrl(null);
    setAudioBuffer(null);
    setCompletedJob(null);
    setAdjustTargetId(null);
    setIsExportModalOpen(false);
    setHeroError('');
    setExportError('');
  };

  const handleExport = async () => {
    if (!mediaFile || isExporting) return;
    setExportError('');
    setCompletedJob(null);
    setIsExporting(true);
    setExportProgress(2);
    setExportStatus('جارٍ رفع الملف إلى الخادم...');
    pollCancelRef.current = false;

    if (activeJobIdRef.current) {
      void deleteJobOnServer(activeJobIdRef.current);
      activeJobIdRef.current = null;
    }

    const s = studioRef.current;
    const payload: StudioJobPayload = {
      format: exportFormat,
      mp3Bitrate,
      trim: s.trim,
      fadeIn: s.fadeIn,
      fadeOut: s.fadeOut,
      activeFilterId: s.activeFilterId,
      filterParams: s.filterParams,
      activeTools: s.activeToolIds
        .filter((id) => TOOLS.some((t) => t.id === id))
        .map((id) => ({
          id,
          params: s.toolParamsById[id] ?? {},
        })),
    };

    try {
      const uploadRes = await uploadJobWithProgress(
        mediaFile,
        fileName || 'media.bin',
        payload,
        (uploadPct) => {
          setExportProgress(Math.min(35, Math.round(uploadPct * 0.35)));
          setExportStatus(
            uploadPct < 100
              ? `جارٍ رفع الملف (${uploadPct}%)...`
              : 'جارٍ فحص الملف وبدء المعالجة...'
          );
        }
      );

      activeJobIdRef.current = uploadRes.jobId;
      setExportProgress(38);
      setExportStatus('جارٍ المعالجة عبر FFmpeg على الخادم...');

      while (!pollCancelRef.current) {
        await new Promise((r) => setTimeout(r, 750));
        if (pollCancelRef.current) break;

        const job = await fetchJobStatus(uploadRes.jobId);
        if (job.status === 'queued') {
          setExportStatus('في طابور المعالجة...');
          setExportProgress(40);
        } else if (job.status === 'processing') {
          setExportStatus('جارٍ تطبيق الفلاتر والترميز...');
          setExportProgress(Math.min(98, 40 + Math.round(job.progress * 0.58)));
        } else if (job.status === 'done') {
          setExportProgress(100);
          setExportStatus('اكتملت المعالجة بنجاح!');
          setCompletedJob(job);
          break;
        } else if (job.status === 'error') {
          throw new Error(job.error || 'فشلت معالجة الملف على الخادم.');
        }
      }
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'تعذّر إكمال التصدير. حاول مرة أخرى.'
      );
      setExportProgress(0);
      setExportStatus('');
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadedCleanup = (jobId: string) => {
    if (downloadCleanupTimerRef.current) {
      window.clearTimeout(downloadCleanupTimerRef.current);
    }
    downloadCleanupTimerRef.current = window.setTimeout(() => {
      void deleteJobOnServer(jobId);
      if (activeJobIdRef.current === jobId) {
        activeJobIdRef.current = null;
      }
      setCompletedJob((prev) => (prev?.jobId === jobId ? null : prev));
      setExportStatus('تم تنزيل الملف وحذف النسخة المؤقتة من الخادم.');
    }, 8000);
  };

  const handleDeleteServerFile = async (jobId: string) => {
    await deleteJobOnServer(jobId);
    if (activeJobIdRef.current === jobId) {
      activeJobIdRef.current = null;
    }
    setCompletedJob(null);
    setExportStatus('تم حذف الملف من الخادم.');
  };

  const activeEffectDef = useMemo(
    () => EFFECTS.find((e) => e.id === studio.activeFilterId) ?? EFFECTS[0],
    [studio.activeFilterId]
  );

  const adjustEffectDef = useMemo(
    () => (adjustTargetId ? findEffectById(adjustTargetId) ?? null : null),
    [adjustTargetId]
  );

  const adjustEffectValues = useMemo(() => {
    if (!adjustEffectDef) return {};
    if (adjustEffectDef.kind === 'filter') {
      return studio.filterParams;
    }
    return studio.toolParamsById[adjustEffectDef.id] ?? getDefaultParamsFor(adjustEffectDef);
  }, [adjustEffectDef, studio.filterParams, studio.toolParamsById]);

  const selectedSpan = Math.max(0, studio.trim.end - studio.trim.start);

  return (
    <div className="min-h-[100dvh] bg-[var(--bg)] pb-[calc(2rem+env(safe-area-inset-bottom,0px))] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] text-[var(--ink)]">
      <TopBar
        hasMedia={hasMedia}
        mediaType={mediaType}
        format={exportFormat}
        mp3Bitrate={mp3Bitrate}
        canUndo={historyIndex > 0}
        canRedo={historyIndex < history.length - 1}
        isComparingOriginal={isComparingOriginal}
        isSearchOpen={isSearchOpen}
        theme={theme}
        onCloseFile={handleCloseFile}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onSetComparing={setIsComparingOriginal}
        onToggleSearch={() => {
          setIsSearchOpen((v) => !v);
          if (activeTab === 'trim') setActiveTab('filters');
        }}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onQualityChange={(fmt, br) => {
          setExportFormat(fmt);
          setMp3Bitrate(br);
        }}
        onOpenExport={() => setIsExportModalOpen(true)}
      />

      <main className="mx-auto max-w-xl px-2.5 pt-2.5 sm:px-3">
        {!hasMedia ? (
          <HeroUpload
            isRecording={isRecording}
            recordingSeconds={recordingSeconds}
            errorMessage={heroError}
            isLoadingMedia={isLoadingMedia}
            maxDurationSeconds={limits.maxDurationSeconds}
            maxFileMb={limits.maxFileMb}
            onSelectFile={(file) => void handleSelectFile(file)}
            onToggleRecord={() => void handleToggleRecord()}
            onLoadDemo={handleLoadDemo}
          />
        ) : (
          <div className="space-y-2.5">
            <MediaStage
              mediaType={mediaType}
              mediaUrl={mediaUrl}
              videoRef={videoRef}
              fileName={fileName}
              peaks={peaks}
              duration={duration}
              maxDurationSeconds={limits.maxDurationSeconds}
              currentTime={getPlaybackPosition()}
              trim={studio.trim}
              keyframes={keyframes}
              isPlaying={isPlaying}
              isLooping={isLooping}
              isComparingOriginal={isComparingOriginal}
              activeEffectName={activeEffectDef.name}
              activeToolsCount={studio.activeToolIds.length}
              noticeMessage={studioNotice}
              analyser={analyserRef.current}
              getPlaybackPosition={getPlaybackPosition}
              onTogglePlay={() => (playingRef.current ? pausePlayback() : startPlayback())}
              onSeek={seekTo}
              onTrimChange={(nextTrim: TrimRange, commit: boolean) => {
                setStudio((prev) => {
                  const next = { ...prev, trim: nextTrim };
                  if (commit) commitSnapshot(next);
                  return next;
                });
              }}
              onSetFirstWindowTrim={() => {
                const nextTrim = {
                  start: 0,
                  end: Math.min(duration, limits.maxDurationSeconds),
                };
                setStudio((prev) => {
                  const next = { ...prev, trim: nextTrim };
                  commitSnapshot(next);
                  return next;
                });
                seekTo(0);
              }}
              onToggleLoop={() => setIsLooping((l) => !l)}
              onToggleKeyframe={handleToggleKeyframe}
              onVideoLoadedMetadata={() => {
                const v = videoRef.current;
                if (v && Number.isFinite(v.duration) && v.duration > 0) {
                  setDuration(v.duration);
                }
                attachVideoElementToGraph();
              }}
              onVideoEnded={() => {
                if (loopRef.current && videoRef.current) {
                  videoRef.current.currentTime = studioRef.current.trim.start;
                  void videoRef.current.play();
                } else {
                  playingRef.current = false;
                  setIsPlaying(false);
                }
              }}
            />

            <EditorWorkspace
              activeTab={activeTab}
              activeFilterId={studio.activeFilterId}
              activeToolIds={studio.activeToolIds}
              favoriteIds={favoriteIds}
              adjustTargetId={adjustTargetId}
              searchQuery={searchQuery}
              isSearchOpen={isSearchOpen}
              duration={duration}
              maxDurationSeconds={limits.maxDurationSeconds}
              trim={studio.trim}
              fadeIn={studio.fadeIn}
              fadeOut={studio.fadeOut}
              onSelectTab={setActiveTab}
              onConfirmAction={() => {
                if (adjustTargetId) {
                  setAdjustTargetId(null);
                  setStudioNotice('تم تأكيد الضبط.');
                } else {
                  commitSnapshot(studioRef.current);
                  setStudioNotice('تم تأكيد التعديلات الحالية.');
                }
              }}
              onTapTile={handleTapTile}
              onToggleFavorite={handleToggleFavorite}
              onSearchChange={setSearchQuery}
              onToggleSearch={() => setIsSearchOpen((v) => !v)}
              onSetFirstWindowTrim={() => {
                const nextTrim = {
                  start: 0,
                  end: Math.min(duration, limits.maxDurationSeconds),
                };
                setStudio((prev) => {
                  const next = { ...prev, trim: nextTrim };
                  commitSnapshot(next);
                  return next;
                });
                seekTo(0);
              }}
              onFadeChange={(field, val) => {
                setStudio((prev) => ({ ...prev, [field]: val }));
              }}
              onCommit={() => commitSnapshot(studioRef.current)}
            />
          </div>
        )}
      </main>

      {hasMedia && (
        <AdjustSheet
          effect={adjustEffectDef}
          values={adjustEffectValues}
          onChangeParam={handleAdjustParamChange}
          onReplaceAllParams={handleAdjustReplaceAll}
          onCommit={() => commitSnapshot(studioRef.current)}
          onResetEffect={handleResetAdjustTarget}
          onDisableTool={adjustEffectDef?.kind === 'tool' ? handleDisableAdjustTool : undefined}
          onCollapse={() => setAdjustTargetId(null)}
        />
      )}

      <ExportModal
        isOpen={isExportModalOpen}
        isOnline={isOnline}
        mediaType={mediaType}
        format={exportFormat}
        mp3Bitrate={mp3Bitrate}
        selectedDuration={selectedSpan}
        maxDurationSeconds={limits.maxDurationSeconds}
        isExporting={isExporting}
        progress={exportProgress}
        statusMessage={exportStatus}
        errorMessage={exportError}
        completedJob={completedJob}
        onClose={() => setIsExportModalOpen(false)}
        onSelectFormat={setExportFormat}
        onSelectBitrate={setMp3Bitrate}
        onExport={() => void handleExport()}
        onDownloaded={handleDownloadedCleanup}
        onDeleteServerFile={(id) => void handleDeleteServerFile(id)}
      />

      <OfflineIndicator isOnline={isOnline} justReconnected={justReconnected} />
    </div>
  );
}
