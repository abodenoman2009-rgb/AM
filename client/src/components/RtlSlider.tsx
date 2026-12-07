import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

interface RtlSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue: string;
  onChange: (nextValue: number) => void;
  onCommit?: () => void;
}

export function RtlSlider({
  label,
  value,
  min,
  max,
  step,
  displayValue,
  onChange,
  onCommit,
}: RtlSliderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const span = Math.max(1e-6, max - min);
  const clampedVal = Math.max(min, Math.min(max, value));
  const pct = Math.max(0, Math.min(100, ((clampedVal - min) / span) * 100));

  const snapValue = (raw: number): number => {
    const stepped = Math.round((raw - min) / step) * step + min;
    const decimals = step.toString().includes('.') ? step.toString().split('.')[1].length : 0;
    return Number(Math.max(min, Math.min(max, stepped)).toFixed(Math.min(4, decimals)));
  };

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    // RTL fill starts from the right edge (inset-inline-start) toward the left
    const frac = Math.max(0, Math.min(1, (rect.right - clientX) / rect.width));
    onChange(snapValue(min + frac * span));
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    updateFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    if (!isDragging) return;
    setIsDragging(false);
    onCommit?.();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    let delta = 0;
    if (e.key === 'ArrowLeft') delta = step;
    else if (e.key === 'ArrowRight') delta = -step;
    else if (e.key === 'ArrowUp') delta = step * 2;
    else if (e.key === 'ArrowDown') delta = -step * 2;
    if (delta !== 0) {
      e.preventDefault();
      onChange(snapValue(clampedVal + delta));
      onCommit?.();
    }
  };

  return (
    <div className="flex items-center gap-3 py-1">
      <span className="w-24 shrink-0 text-right text-xs font-bold text-[var(--ink)] sm:w-28 sm:text-sm">
        {label}
      </span>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={clampedVal}
        aria-valuetext={displayValue}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
        className="relative flex h-11 flex-1 cursor-pointer touch-none items-center select-none focus-visible:outline-2 focus-visible:outline-[var(--acc)] rounded-full"
      >
        {/* Track Background */}
        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--pan2)]">
          {/* Cyan Fill starting from RTL start (right side) */}
          <div
            className="absolute inset-y-0 right-0 rounded-full bg-[var(--acc)]"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* >=44px touch target with crisp CapCut circular thumb */}
        <div
          className="pointer-events-none absolute top-1/2 flex h-11 w-11 -translate-y-1/2 translate-x-1/2 items-center justify-center"
          style={{ right: `${pct}%` }}
        >
          {isDragging && (
            <div className="font-mono-num absolute -top-7 rounded-md border border-[var(--acc)] bg-[var(--stage)] px-2 py-0.5 text-[11px] font-bold text-[var(--acc)] shadow-lg whitespace-nowrap">
              {displayValue}
            </div>
          )}
          <div
            className={`h-7 w-7 rounded-full border-2 bg-white shadow-md transition-transform ${
              isDragging
                ? 'scale-110 border-[var(--acc)] ring-4 ring-[var(--acc)]/25'
                : 'border-[var(--acc)]'
            }`}
          />
        </div>
      </div>

      <span className="font-mono-num w-14 shrink-0 text-left text-xs font-bold text-[var(--mut)]">
        {displayValue}
      </span>
    </div>
  );
}
