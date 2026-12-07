import { Eye, Moon, Redo2, Search, Sun, Undo2, Waves, X } from 'lucide-react';
import type { ExportFormat, Mp3Bitrate } from '@shared/effects';
import { PWAInstallButton } from './PWAInstallButton';

interface TopBarProps {
  hasMedia: boolean;
  mediaType: 'audio' | 'video';
  format: ExportFormat;
  mp3Bitrate: Mp3Bitrate;
  canUndo: boolean;
  canRedo: boolean;
  isComparingOriginal: boolean;
  isSearchOpen: boolean;
  theme: 'dark' | 'light';
  onCloseFile: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSetComparing: (comparing: boolean) => void;
  onToggleSearch: () => void;
  onToggleTheme: () => void;
  onQualityChange: (format: ExportFormat, bitrate: Mp3Bitrate) => void;
  onOpenExport: () => void;
}

export function TopBar({
  hasMedia,
  mediaType,
  format,
  mp3Bitrate,
  canUndo,
  canRedo,
  isComparingOriginal,
  isSearchOpen,
  theme,
  onCloseFile,
  onUndo,
  onRedo,
  onSetComparing,
  onToggleSearch,
  onToggleTheme,
  onQualityChange,
  onOpenExport,
}: TopBarProps) {
  const qualityKey = format === 'mp3' ? `mp3-${mp3Bitrate}` : format;

  const handleSelectChange = (val: string) => {
    if (val === 'mp3-192') onQualityChange('mp3', 192);
    else if (val === 'mp3-320') onQualityChange('mp3', 320);
    else if (val === 'wav') onQualityChange('wav', mp3Bitrate);
    else if (val === 'mp4') onQualityChange('mp4', mp3Bitrate);
  };

  if (!hasMedia) {
    return (
      <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[var(--header-bg)] pt-[env(safe-area-inset-top,0px)] backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-xl items-center justify-between gap-2 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--acc)] text-[var(--on)]"
              aria-hidden="true"
            >
              <Waves className="h-5 w-5" />
            </span>
            <span className="truncate text-lg font-extrabold tracking-tight text-[var(--ink)]">
              ستوديو صدى
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span className="hidden text-xs font-bold text-[var(--mut)] sm:inline">
              محرر الصوت والفيديو
            </span>
            <PWAInstallButton />
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن'}
              title={theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن'}
              className="grid h-11 w-11 place-items-center rounded-full bg-[var(--pan)] text-[var(--ink)] transition-colors hover:bg-[var(--pan2)]"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-[var(--acc2)]" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4 text-[var(--acc)]" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[var(--header-bg)] pt-[env(safe-area-inset-top,0px)] backdrop-blur-md">
      <div className="mx-auto flex min-h-[52px] max-w-xl items-center justify-between gap-1 overflow-x-auto no-scrollbar px-2 py-1 sm:px-3">
        {/* Right side (RTL Start): Close + Undo/Redo + Compare Hold */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onCloseFile}
            aria-label="إغلاق واختيار ملف جديد"
            title="إغلاق"
            className="grid h-11 w-11 place-items-center rounded-full bg-[var(--pan)] text-[var(--ink)] transition-colors hover:bg-[var(--pan2)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="تراجع"
            title="تراجع"
            className="grid h-11 w-10 place-items-center rounded-full bg-[var(--pan)] text-[var(--ink)] transition-colors hover:bg-[var(--pan2)] disabled:opacity-30 sm:w-11"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="إعادة"
            title="إعادة"
            className="grid h-11 w-10 place-items-center rounded-full bg-[var(--pan)] text-[var(--ink)] transition-colors hover:bg-[var(--pan2)] disabled:opacity-30 sm:w-11"
          >
            <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-pressed={isComparingOriginal}
            aria-label="مقارنة بين الصوت الأصلي والمعالج بضغطة مستمرة"
            onPointerDown={() => onSetComparing(true)}
            onPointerUp={() => onSetComparing(false)}
            onPointerLeave={() => onSetComparing(false)}
            onPointerCancel={() => onSetComparing(false)}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') {
                e.preventDefault();
                onSetComparing(!isComparingOriginal);
              }
            }}
            className={`inline-flex h-11 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold transition-colors select-none whitespace-nowrap ${
              isComparingOriginal
                ? 'bg-[var(--acc2)] text-[#14171f]'
                : 'bg-[var(--pan)] text-[var(--ink)] hover:bg-[var(--pan2)]'
            }`}
          >
            <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{isComparingOriginal ? 'الأصلي' : 'مقارنة'}</span>
          </button>
        </div>

        {/* Center: Quality selector + Search + Theme */}
        <div className="flex items-center gap-1 shrink-0">
          <select
            aria-label="جودة وصيغة التصدير"
            value={qualityKey}
            onChange={(e) => handleSelectChange(e.target.value)}
            className="h-11 rounded-full border border-[var(--line)] bg-[var(--pan)] px-2 text-[11px] font-bold text-[var(--ink)] focus:border-[var(--acc)] focus:outline-none"
          >
            {mediaType === 'video' && <option value="mp4">MP4 فيديو</option>}
            <option value="mp3-192">MP3 192k</option>
            <option value="mp3-320">MP3 320k</option>
            <option value="wav">WAV خام</option>
          </select>

          <button
            type="button"
            onClick={onToggleSearch}
            aria-pressed={isSearchOpen}
            aria-label="بحث في المؤثرات"
            title="بحث"
            className={`grid h-11 w-11 place-items-center rounded-full transition-colors ${
              isSearchOpen
                ? 'bg-[var(--acc-soft)] text-[var(--acc)] ring-1 ring-[var(--acc)]'
                : 'bg-[var(--pan)] text-[var(--mut)] hover:text-[var(--ink)]'
            }`}
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن'}
            title={theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن'}
            className="grid h-11 w-11 place-items-center rounded-full bg-[var(--pan)] text-[var(--ink)] transition-colors hover:bg-[var(--pan2)]"
          >
            {theme === 'dark' ? (
              <Sun className="h-3.5 w-3.5 text-[var(--acc2)]" aria-hidden="true" />
            ) : (
              <Moon className="h-3.5 w-3.5 text-[var(--acc)]" aria-hidden="true" />
            )}
          </button>

          <PWAInstallButton compact />
        </div>

        {/* Left side (RTL End): Prominent Cyan Export CTA */}
        <button
          type="button"
          onClick={onOpenExport}
          aria-label="فتح نافذة التصدير والحفظ"
          className="inline-flex h-11 min-w-[64px] shrink-0 items-center justify-center rounded-full bg-[var(--acc)] px-3.5 text-xs font-extrabold text-[var(--on)] shadow-sm transition-transform hover:opacity-95 active:scale-95 whitespace-nowrap"
        >
          تصدير
        </button>
      </div>
    </header>
  );
}
