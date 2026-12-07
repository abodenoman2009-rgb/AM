import { Component, type ErrorInfo, type ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onOfflineReady() {
      // App shell cached for offline standalone usage
    },
  });
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Sada Studio UI Error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main
          dir="rtl"
          lang="ar"
          className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center"
        >
          <div className="w-full rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-6">
            <h1 className="text-xl font-extrabold text-[var(--ink)]">ستوديو صدى</h1>
            <p className="mt-2 text-sm text-[var(--mut)]">
              حدث خلل غير متوقع في واجهة المحرر. يمكنك إعادة تحميل الصفحة للمتابعة.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 min-h-[44px] w-full rounded-xl bg-[var(--acc)] px-5 py-2.5 text-sm font-bold text-[var(--on)]"
            >
              إعادة تحميل الصفحة
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
