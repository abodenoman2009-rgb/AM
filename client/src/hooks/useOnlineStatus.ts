import { useEffect, useRef, useState } from 'react';

export function useOnlineStatus(onReconnect?: () => void) {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [justReconnected, setJustReconnected] = useState(false);
  const onReconnectRef = useRef(onReconnect);
  onReconnectRef.current = onReconnect;

  useEffect(() => {
    let timer: number | null = null;

    const handleOnline = () => {
      setIsOnline(true);
      setJustReconnected(true);
      onReconnectRef.current?.();
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => setJustReconnected(false), 3500);
    };

    const handleOffline = () => {
      setIsOnline(false);
      setJustReconnected(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      if (timer) window.clearTimeout(timer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return { isOnline, justReconnected };
}
