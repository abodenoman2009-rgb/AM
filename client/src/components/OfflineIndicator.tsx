import { RefreshCw, WifiOff } from 'lucide-react';

interface OfflineIndicatorProps {
  isOnline: boolean;
  justReconnected: boolean;
}

export function OfflineIndicator({ isOnline, justReconnected }: OfflineIndicatorProps) {
  if (isOnline && !justReconnected) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-[calc(0.85rem+env(safe-area-inset-bottom,0px))] left-3 z-50 flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-bold shadow-lg backdrop-blur-md transition-all ${
        !isOnline
          ? 'border-[var(--acc2)]/40 bg-[var(--pan)]/95 text-[var(--acc2)]'
          : 'border-[var(--acc)]/40 bg-[var(--pan)]/95 text-[var(--acc)]'
      }`}
    >
      {!isOnline ? (
        <>
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>وضع عدم الاتصال — المعاينة والمؤثرات تعمل محلياً</span>
        </>
      ) : (
        <>
          <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>تمت استعادة الاتصال ومزامنة الإعدادات</span>
        </>
      )}
    </div>
  );
}
