import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import {
  AlertTriangle,
  Diamond,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import type { TrimRange } from '@shared/effects';
import {
  clampTrimSeconds,
  formatTime,
  type KeyframeMarker,
} from '../utils/clientUtils';

interface MediaStageProps {
  mediaType: 'audio' | 'video';
  mediaUrl: string | null;
  videoRef: RefObject<HTMLVideoElement | null>;
  fileName: string;
  peaks: number[];
  duration: number;
  maxDurationSeconds: number;
  currentTime: number;
  trim: TrimRange;
  keyframes: KeyframeMarker[];
  isPlaying: boolean;
  isLooping: boolean;
  isComparingOriginal: boolean;
  activeEffectName: string;
  activeToolsCount: number;
  noticeMessage?: string;
  analyser: AnalyserNode | null;
  getPlaybackPosition: () => number;
  onTogglePlay: () => void;
  onSeek: (timeSeconds: number) => void;
  onTrimChange: (nextTrim: TrimRange, commit: boolean) => void;
  onSetFirstWindowTrim: () => void;
  onToggleLoop: () => void;
  onToggleKeyframe: () => void;
  onVideoLoadedMetadata: () => void;
  onVideoEnded: () => void;
}

export function MediaStage({
  mediaType,
  mediaUrl,
  videoRef,
  fileName,
  peaks,
  duration,
  maxDurationSeconds,
  currentTime,
  trim,
  keyframes,
  isPlaying,
  isLooping,
  isComparingOriginal,
  activeEffectName,
  activeToolsCount,
  noticeMessage,
  analyser,
  getPlaybackPosition,
  onTogglePlay,
  onSeek,
  onTrimChange,
  onSetFirstWindowTrim,
  onToggleLoop,
  onToggleKeyframe,
  onVideoLoadedMetadata,
  onVideoEnded,
}: MediaStageProps) {
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const specCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragModeRef = useRef<'start' | 'end' | 'playhead' | null>(null);
  const curSpanRef = useRef<HTMLSpanElement | null>(null);

  const trimRef = useRef(trim);
  const peaksRef = useRef(peaks);
  const durationRef = useRef(duration);
  const keyframesRef = useRef(keyframes);
  const isPlayingRef = useRef(isPlaying);
  const analyserRef = useRef(analyser);

  trimRef.current = trim;
  peaksRef.current = peaks;
  durationRef.current = duration;
  keyframesRef.current = keyframes;
  isPlayingRef.current = isPlaying;
  analyserRef.current = analyser;

  useEffect(() => {
    let rafId = 0;

    const prepCanvas = (canvas: HTMLCanvasElement) => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w === 0 || h === 0) return null;
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      return { ctx, w, h };
    };

    const renderFrame = () => {
      const dur = durationRef.current;
      const pos = getPlaybackPosition();
      const { start, end } = trimRef.current;
      const startFrac = dur > 0 ? start / dur : 0;
      const endFrac = dur > 0 ? end / dur : 1;

      if (curSpanRef.current) {
        curSpanRef.current.textContent = formatTime(pos);
      }

      const isLight =
        typeof document !== 'undefined' &&
        document.documentElement.getAttribute('data-theme') === 'light';
      const accColor = isLight ? '#009db0' : '#00d2e6';
      const inactiveWave = isLight ? '#94a3b8' : '#424a5e';
      const handleColor = isLight ? '#d97706' : '#ffb347';
      const playheadColor = isLight ? '#0f172a' : '#ffffff';
      const idleBarColor = isLight ? '#cbd5e1' : '#272d3c';

      const waveCanvas = waveCanvasRef.current;
      if (waveCanvas && dur > 0) {
        const res = prepCanvas(waveCanvas);
        if (res) {
          const { ctx, w, h } = res;
          const pks = peaksRef.current;
          const n = pks.length;

          // Selected trim tint
          ctx.fillStyle = accColor;
          ctx.globalAlpha = 0.09;
          ctx.fillRect(startFrac * w, 0, Math.max(0, endFrac - startFrac) * w, h);
          ctx.globalAlpha = 1;

          // Waveform bars
          for (let i = 2; i < w; i += 3) {
            const f = i / w;
            const p = pks[Math.floor(f * n)] ?? 0;
            const bh = Math.max(3, p * h * 0.78);
            ctx.fillStyle = f >= startFrac && f <= endFrac ? accColor : inactiveWave;
            ctx.fillRect(i, (h - bh) / 2, 2, bh);
          }

          // Trim handles
          ctx.fillStyle = handleColor;
          [startFrac * w, endFrac * w].forEach((px) => {
            const clampedX = Math.max(7, Math.min(w - 7, px));
            ctx.fillRect(clampedX - 1.5, 0, 3, h);
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') {
              ctx.roundRect(clampedX - 7, h / 2 - 12, 14, 24, 5);
            } else {
              ctx.rect(clampedX - 7, h / 2 - 12, 14, 24);
            }
            ctx.fill();
          });

          // Keyframe cyan diamonds
          for (const kf of keyframesRef.current) {
            const kx = Math.max(6, Math.min(w - 6, (kf.time / dur) * w));
            ctx.save();
            ctx.translate(kx, 10);
            ctx.rotate(Math.PI / 4);
            ctx.fillStyle = accColor;
            ctx.fillRect(-4, -4, 8, 8);
            ctx.strokeStyle = playheadColor;
            ctx.lineWidth = 1.2;
            ctx.strokeRect(-4, -4, 8, 8);
            ctx.restore();
          }

          // Playhead
          const pp = Math.max(0, Math.min(w, (pos / dur) * w));
          ctx.fillStyle = playheadColor;
          ctx.fillRect(pp - 1, 0, 2, h);
        }
      }

      const specCanvas = specCanvasRef.current;
      if (specCanvas) {
        const res = prepCanvas(specCanvas);
        if (res) {
          const { ctx, w, h } = res;
          const an = analyserRef.current;
          const bw = w / 32;
          if (an && isPlayingRef.current) {
            const data = new Uint8Array(an.frequencyBinCount);
            an.getByteFrequencyData(data);
            ctx.fillStyle = accColor;
            ctx.globalAlpha = 0.85;
            for (let i = 0; i < 32; i++) {
              const v = (data[i] / 255) * h;
              ctx.fillRect(i * bw + 1, h - v, Math.max(2, bw - 3), Math.max(2, v));
            }
            ctx.globalAlpha = 1;
          } else {
            ctx.fillStyle = idleBarColor;
            for (let i = 0; i < 32; i++) {
              ctx.fillRect(i * bw + 1, h - 2, Math.max(2, bw - 3), 2);
            }
          }
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [getPlaybackPosition]);

  const getFraction = (e: PointerEvent<HTMLCanvasElement>): number => {
    const canvas = waveCanvasRef.current;
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    const canvas = waveCanvasRef.current;
    if (!canvas || duration <= 0) return;
    canvas.setPointerCapture(e.pointerId);
    const f = getFraction(e);
    const pxWidth = canvas.clientWidth;
    const startFrac = trim.start / duration;
    const endFrac = trim.end / duration;

    const nearStart = Math.abs(f - startFrac) * pxWidth < 24;
    const nearEnd = Math.abs(f - endFrac) * pxWidth < 24;

    if (nearStart && Math.abs(f - startFrac) <= Math.abs(f - endFrac)) {
      dragModeRef.current = 'start';
    } else if (nearEnd) {
      dragModeRef.current = 'end';
    } else {
      dragModeRef.current = 'playhead';
      onSeek(f * duration);
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!dragModeRef.current || duration <= 0) return;
    const sec = getFraction(e) * duration;
    if (dragModeRef.current === 'start') {
      onTrimChange(clampTrimSeconds(trim, 'start', sec, duration), false);
    } else if (dragModeRef.current === 'end') {
      onTrimChange(clampTrimSeconds(trim, 'end', sec, duration), false);
    } else {
      onSeek(sec);
    }
  };

  const handlePointerUp = () => {
    if (dragModeRef.current === 'start' || dragModeRef.current === 'end') {
      onTrimChange(trim, true);
    }
    dragModeRef.current = null;
  };

  const selectedSpan = Math.max(0, trim.end - trim.start);
  const exceedsMaxExport = selectedSpan > maxDurationSeconds + 0.25;
  const fileExceedsLimit = duration > maxDurationSeconds + 0.25;

  return (
    <section
      aria-label="منطقة المعاينة والموجة"
      className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-3"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="min-w-0 flex-1 truncate font-bold text-[var(--ink)]">{fileName}</div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="rounded-md bg-[var(--pan2)] px-2 py-0.5 text-[11px] font-bold text-[var(--acc)]">
            {isComparingOriginal ? 'الأصلي (مقارنة)' : activeEffectName}
          </span>
          {activeToolsCount > 0 && (
            <span className="font-mono-num rounded-md bg-[var(--acc-soft)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--acc)]">
              +{activeToolsCount}
            </span>
          )}
        </div>
      </div>

      {noticeMessage && (
        <p role="status" aria-live="polite" className="mt-1 text-[11px] font-bold text-[var(--acc)]">
          {noticeMessage}
        </p>
      )}

      {fileExceedsLimit && (
        <div
          role="status"
          className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--acc2)]/40 bg-[var(--acc2)]/10 px-2.5 py-2 text-[11px] text-[var(--ink)]"
        >
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--acc2)]" aria-hidden="true" />
            <span>
              المدة ({formatTime(duration)}) تتجاوز {maxDurationSeconds} ثانية. حدد مقطعاً للتصدير.
            </span>
          </div>
          {exceedsMaxExport && (
            <button
              type="button"
              onClick={onSetFirstWindowTrim}
              className="min-h-[30px] shrink-0 rounded-lg bg-[var(--acc2)] px-2.5 text-[11px] font-bold text-[#14171f]"
            >
              تحديد أول {maxDurationSeconds}ث
            </button>
          )}
        </div>
      )}

      {mediaType === 'video' && mediaUrl && (
        <div className="mt-2 overflow-hidden rounded-xl border border-[var(--line)] bg-black">
          <video
            ref={videoRef}
            src={mediaUrl}
            playsInline
            preload="metadata"
            onLoadedMetadata={onVideoLoadedMetadata}
            onEnded={onVideoEnded}
            onClick={onTogglePlay}
            className="mx-auto max-h-[176px] w-full cursor-pointer object-contain sm:max-h-[200px]"
            aria-label="مشغل معاينة الفيديو بالمؤثرات"
          />
        </div>
      )}

      <canvas
        ref={waveCanvasRef}
        data-testid="waveform-canvas"
        aria-label="موجة الصوت. اسحب المقبضين للقص واضغط للانتقال"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="mt-2 block h-[82px] w-full cursor-pointer touch-none rounded-xl bg-[var(--stage)]"
      />

      <div
        dir="ltr"
        className="font-mono-num mt-1.5 flex items-center justify-between text-[11px] text-[var(--mut)]"
      >
        <span ref={curSpanRef}>{formatTime(currentTime)}</span>
        <span className="font-bold text-[var(--acc)]">
          {formatTime(trim.start)} — {formatTime(trim.end)}
        </span>
        <span>{formatTime(duration)}</span>
      </div>

      <canvas
        ref={specCanvasRef}
        data-testid="spectrum-canvas"
        aria-hidden="true"
        className="mt-1.5 block h-5 w-full"
      />

      {/* Compact transport row + Keyframe marker button */}
      <div className="mt-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onToggleLoop}
          aria-pressed={isLooping}
          aria-label={isLooping ? 'إيقاف التكرار' : 'تفعيل التكرار'}
          className={`grid h-11 w-11 place-items-center rounded-full transition-colors ${
            isLooping
              ? 'bg-[var(--acc-soft)] text-[var(--acc)] ring-1 ring-[var(--acc)]'
              : 'bg-[var(--pan2)] text-[var(--mut)] hover:text-[var(--ink)]'
          }`}
        >
          <Repeat className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onSeek(getPlaybackPosition() - 5)}
            aria-label="تأخير 5 ثوانٍ"
            className="grid h-11 w-11 place-items-center rounded-full bg-[var(--pan2)] text-[var(--ink)] transition-transform active:scale-95"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
            className="grid h-11 w-11 place-items-center rounded-full bg-[var(--acc)] text-[var(--on)] shadow-md transition-transform active:scale-95"
          >
            {isPlaying ? (
              <Pause className="h-5 w-5 fill-current" aria-hidden="true" />
            ) : (
              <Play className="h-5 w-5 fill-current translate-x-0.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSeek(getPlaybackPosition() + 5)}
            aria-label="تقديم 5 ثوانٍ"
            className="grid h-11 w-11 place-items-center rounded-full bg-[var(--pan2)] text-[var(--ink)] transition-transform active:scale-95"
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleKeyframe}
          aria-label="إضافة أو إزالة إطار مفتاحي عند الموضع الحالي"
          title="إطار مفتاحي"
          className={`inline-flex h-11 items-center gap-1 rounded-full px-3 text-[11px] font-bold transition-colors ${
            keyframes.length > 0
              ? 'bg-[var(--acc-soft)] text-[var(--acc)] ring-1 ring-[var(--acc)]/50'
              : 'bg-[var(--pan2)] text-[var(--mut)] hover:text-[var(--ink)]'
          }`}
        >
          <Diamond className="h-3.5 w-3.5" aria-hidden="true" />
          <span>إطار</span>
          {keyframes.length > 0 && (
            <span className="font-mono-num text-[10px]">({keyframes.length})</span>
          )}
        </button>
      </div>

      {keyframes.length > 0 && (
        <div className="mt-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
          {keyframes.map((kf) => (
            <button
              key={kf.id}
              type="button"
              onClick={() => onSeek(kf.time)}
              className="font-mono-num inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--pan2)] px-2 py-0.5 text-[10px] font-bold text-[var(--acc)] hover:bg-[var(--tile-hover)]"
            >
              <Diamond className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
              <span>{formatTime(kf.time)}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
