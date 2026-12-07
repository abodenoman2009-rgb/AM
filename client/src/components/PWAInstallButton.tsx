import { useState } from 'react';
import { Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="تثبيت تطبيق ستوديو صدى على الشاشة الرئيسية"
        title="تثبيت التطبيق"
        className={
          compact
            ? 'grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--acc-soft)] text-[var(--acc)] ring-1 ring-[var(--acc)]/40 transition-colors hover:bg-[var(--acc)] hover:text-[var(--on)]'
            : 'inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-[var(--acc)] px-3.5 text-xs font-extrabold text-[var(--on)] shadow-sm transition-opacity hover:opacity-95 whitespace-nowrap'
        }
      >
        <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
        {!compact && <span>تثبيت التطبيق</span>}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="تثبيت التطبيق على شاشة iPhone أو iPad"
          title="تثبيت التطبيق"
          className={
            compact
              ? 'grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--pan)] text-[var(--acc)] ring-1 ring-[var(--line)] transition-colors hover:bg-[var(--pan2)]'
              : 'inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--pan)] px-3 text-xs font-bold text-[var(--ink)] transition-colors hover:bg-[var(--pan2)] whitespace-nowrap'
          }
        >
          <Smartphone className="h-4 w-4 text-[var(--acc)] shrink-0" aria-hidden="true" />
          {!compact && <span>تثبيت</span>}
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="تثبيت ستوديو صدى على iPhone وiPad"
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
          >
            <div className="animate-sheet-up w-full max-w-sm rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-2xl sm:pb-5">
              <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
                <h3 className="text-base font-extrabold text-[var(--ink)]">
                  تثبيت ستوديو صدى كتطبيق مستقل
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="إغلاق نافذة التثبيت"
                  className="grid h-9 w-9 place-items-center rounded-full bg-[var(--pan2)] text-[var(--ink)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <ol className="mt-4 space-y-3 text-xs leading-relaxed text-[var(--ink)]">
                <li className="flex items-start gap-2.5">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--acc-soft)] font-bold text-[var(--acc)]">
                    1
                  </span>
                  <span>
                    اضغط على زر{' '}
                    <strong className="inline-flex items-center gap-1 text-[var(--acc)]">
                      المشاركة <Share className="inline h-3.5 w-3.5" aria-hidden="true" />
                    </strong>{' '}
                    في شريط Safari.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--acc-soft)] font-bold text-[var(--acc)]">
                    2
                  </span>
                  <span>
                    اختر{' '}
                    <strong className="inline-flex items-center gap-1 text-[var(--acc)]">
                      إضافة إلى الشاشة الرئيسية{' '}
                      <PlusSquare className="inline h-3.5 w-3.5" aria-hidden="true" />
                    </strong>
                    .
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--acc-soft)] font-bold text-[var(--acc)]">
                    3
                  </span>
                  <span>اضغط «إضافة» ليفتح التطبيق مباشرة بواجهة مستقلة دون المتصفح.</span>
                </li>
              </ol>

              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 min-h-[44px] w-full rounded-xl bg-[var(--acc)] px-4 py-2.5 text-sm font-extrabold text-[var(--on)]"
              >
                حسناً
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
