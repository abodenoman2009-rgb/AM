import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Mic, Music2, Square, Upload } from 'lucide-react';
import { formatTime } from '../utils/clientUtils';

interface HeroUploadProps {
  isRecording: boolean;
  recordingSeconds: number;
  errorMessage: string;
  isLoadingMedia: boolean;
  maxDurationSeconds: number;
  maxFileMb: number;
  onSelectFile: (file: File) => void;
  onToggleRecord: () => void;
  onLoadDemo: () => void;
}

export function HeroUpload({
  isRecording,
  recordingSeconds,
  errorMessage,
  isLoadingMedia,
  maxDurationSeconds,
  maxFileMb,
  onSelectFile,
  onToggleRecord,
  onLoadDemo,
}: HeroUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleDragOver = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onSelectFile(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onSelectFile(file);
    e.target.value = '';
  };

  return (
    <section
      aria-label="رفع أو تسجيل ملف"
      onDragOver={handleDragOver}
      onDragEnter={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`mx-auto mt-4 max-w-xl rounded-2xl border bg-[var(--pan)] px-4 py-8 text-center transition-colors sm:px-7 sm:py-10 ${
        isDragging ? 'border-[var(--acc)] bg-[var(--acc-soft)]' : 'border-[var(--line)]'
      }`}
    >
      <div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-[var(--pan2)] sm:h-20 sm:w-20">
        <Upload className="h-8 w-8 text-[var(--acc)] sm:h-9 sm:w-9" aria-hidden="true" />
      </div>

      <h1 className="mt-4 text-xl font-extrabold text-[var(--ink)] sm:text-2xl">
        أضف مؤثراتك على الصوت والفيديو
      </h1>
      <p className="mx-auto mt-2 max-w-sm text-sm text-[var(--mut)]">
        اسحب ملفاً صوتياً أو فيديو هنا أو اختره من جهازك للمعاينة الفورية، ثم صدّره بجودة عالية.
      </p>

      <div className="mt-6 flex flex-col gap-2.5">
        <button
          type="button"
          disabled={isLoadingMedia || isRecording}
          onClick={() => inputRef.current?.click()}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--acc)] px-5 py-3 text-sm font-extrabold text-[var(--on)] transition-opacity hover:opacity-95 disabled:opacity-50 whitespace-nowrap"
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
          <span>{isLoadingMedia ? 'جارٍ القراءة...' : 'اختيار صوت أو فيديو'}</span>
        </button>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={isLoadingMedia}
            onClick={onToggleRecord}
            className={`inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-bold transition-colors disabled:opacity-50 whitespace-nowrap sm:text-sm ${
              isRecording
                ? 'bg-[var(--acc2)] text-[#14171f]'
                : 'bg-[var(--pan2)] text-[var(--ink)] hover:bg-[var(--tile-hover)]'
            }`}
          >
            {isRecording ? (
              <>
                <Square className="h-4 w-4 fill-current shrink-0" aria-hidden="true" />
                <span>إنهاء ({formatTime(recordingSeconds)})</span>
              </>
            ) : (
              <>
                <Mic className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>تسجيل صوتي</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={isLoadingMedia || isRecording}
            onClick={onLoadDemo}
            className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-[var(--line)] bg-transparent px-3 py-2.5 text-xs font-bold text-[var(--ink)] transition-colors hover:bg-[var(--pan2)] disabled:opacity-50 whitespace-nowrap sm:text-sm"
          >
            <Music2 className="h-4 w-4 text-[var(--acc)] shrink-0" aria-hidden="true" />
            <span>مقطع تجريبي</span>
          </button>
        </div>
      </div>

      <p className="mt-5 text-xs text-[var(--mut)]">
        MP3 · WAV · M4A · MP4 · MOV · WEBM · الحد للتصدير: {maxDurationSeconds} ثانية و{maxFileMb} م.ب
      </p>

      {errorMessage && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-4 py-3 text-sm font-bold text-[var(--danger)]"
        >
          {errorMessage}
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="audio/*,video/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.mp4,.mov,.webm,.mkv"
        onChange={handleFileChange}
        className="hidden"
        aria-label="اختيار ملف صوتي أو فيديو من الجهاز"
      />
    </section>
  );
}
