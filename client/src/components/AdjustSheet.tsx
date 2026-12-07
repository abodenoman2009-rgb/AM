import { ChevronDown, Power, RotateCcw } from 'lucide-react';
import {
  formatEffectParamValue,
  type EffectDefinition,
} from '@shared/effects';
import { EQ_BANDS, EQ_PRESETS } from '../utils/clientUtils';
import { RtlSlider } from './RtlSlider';

interface AdjustSheetProps {
  effect: EffectDefinition | null;
  values: Record<string, number>;
  onChangeParam: (key: string, value: number) => void;
  onReplaceAllParams: (nextValues: Record<string, number>, commit?: boolean) => void;
  onCommit: () => void;
  onResetEffect: () => void;
  onDisableTool?: () => void;
  onCollapse: () => void;
}

function buildEqCurvePath(values: Record<string, number>, w: number, h: number): string {
  const padX = 32;
  const usableW = w - padX * 2;
  const midY = h / 2;
  const scaleY = (h - 16) / 24;

  const pts = EQ_BANDS.map((band, idx) => {
    const x = padX + (idx / (EQ_BANDS.length - 1)) * usableW;
    const db = Math.max(-12, Math.min(12, values[band.key] ?? 0));
    const y = midY - db * scaleY;
    return { x, y };
  });

  if (pts.length === 0) return '';
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx.toFixed(1)} ${p0.y.toFixed(1)}, ${cx.toFixed(1)} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

export function AdjustSheet({
  effect,
  values,
  onChangeParam,
  onReplaceAllParams,
  onCommit,
  onResetEffect,
  onDisableTool,
  onCollapse,
}: AdjustSheetProps) {
  if (!effect) return null;

  const isEqTool = effect.id === 'tool-eq';
  const curvePath = isEqTool ? buildEqCurvePath(values, 320, 64) : '';
  const areaPath = isEqTool ? `${curvePath} L 288 64 L 32 64 Z` : '';

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-label={`ضبط ${effect.name}`}
      className="animate-sheet-up fixed inset-x-0 bottom-0 z-40 mx-auto max-w-xl rounded-t-2xl border-t border-[var(--line)] bg-[var(--sheet-bg)] px-3.5 pt-2.5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] shadow-[0_-12px_36px_rgba(0,0,0,0.45)] backdrop-blur-xl"
    >
      {/* Top Drag Handle Pill */}
      <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-[var(--line)]" aria-hidden="true" />

      {/* Header: Collapse (start) | «ضبط» Title (center) | Reset (+ Tool Off) (end) */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--line)]/70">
        <button
          type="button"
          onClick={onCollapse}
          aria-label="طيّ لوحة الضبط"
          title="طيّ اللوحة"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--pan2)] text-[var(--ink)] transition-colors hover:bg-[var(--tile-hover)]"
        >
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="min-w-0 text-center">
          <h2 className="text-sm font-extrabold text-[var(--ink)]">ضبط</h2>
          <p className="truncate text-[11px] font-bold text-[var(--acc)]">{effect.name}</p>
          <p className="truncate text-[10px] text-[var(--mut)]">{effect.description}</p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {effect.kind === 'tool' && onDisableTool && (
            <button
              type="button"
              onClick={onDisableTool}
              aria-label={`إيقاف أداة ${effect.name}`}
              title="إيقاف الأداة"
              className="inline-flex h-11 items-center gap-1 rounded-full bg-[var(--danger-soft)] px-3 text-[11px] font-bold text-[var(--danger)] transition-colors hover:opacity-90"
            >
              <Power className="h-3.5 w-3.5" aria-hidden="true" />
              <span>إيقاف</span>
            </button>
          )}

          <button
            type="button"
            onClick={onResetEffect}
            aria-label={`إعادة تعيين ${effect.name}`}
            title="إعادة تعيين"
            className="inline-flex h-11 items-center gap-1 rounded-full bg-[var(--pan2)] px-3 text-[11px] font-bold text-[var(--ink)] transition-colors hover:bg-[var(--tile-hover)]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">إعادة تعيين</span>
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="mt-2 max-h-[38vh] overflow-y-auto no-scrollbar">
        {isEqTool ? (
          <div>
            {/* Quick EQ Presets inside EQ «ضبط» sheet */}
            <div className="mb-2 flex items-center justify-center gap-1.5">
              {EQ_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onReplaceAllParams(preset.values, true)}
                  className="min-h-[44px] rounded-xl bg-[var(--pan2)] px-3.5 text-xs font-bold text-[var(--ink)] transition-colors hover:bg-[var(--acc-soft)] hover:text-[var(--acc)]"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* Live SVG Frequency Curve */}
            <div className="mb-1.5 rounded-xl border border-[var(--line)]/60 bg-[var(--stage)] px-2 py-1">
              <svg
                viewBox="0 0 320 64"
                preserveAspectRatio="none"
                className="block h-12 w-full"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="eqCurveFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--acc)" stopOpacity="0.32" />
                    <stop offset="100%" stopColor="var(--acc)" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                <line
                  x1="0"
                  y1="32"
                  x2="320"
                  y2="32"
                  stroke="var(--line)"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <path d={areaPath} fill="url(#eqCurveFill)" />
                <path
                  d={curvePath}
                  fill="none"
                  stroke="var(--acc)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
              </svg>
            </div>

            {/* 5 Vertical Faders */}
            <div dir="ltr" className="grid grid-cols-5 gap-1 pb-1">
              {EQ_BANDS.map((band) => {
                const db = values[band.key] ?? 0;
                return (
                  <div key={band.key} className="flex flex-col items-center">
                    <span className="font-mono-num text-[11px] font-bold text-[var(--acc)]">
                      {db > 0 ? '+' : ''}
                      {db.toFixed(1)}
                    </span>
                    <div className="eq-vertical-wrap">
                      <input
                        type="range"
                        min={-12}
                        max={12}
                        step={0.5}
                        value={db}
                        onChange={(e) => onChangeParam(band.key, Number(e.target.value))}
                        onPointerUp={onCommit}
                        onTouchEnd={onCommit}
                        aria-label={`الموازن ${band.freqLabel} هرتز`}
                        className="sada-range-vert"
                      />
                    </div>
                    <span className="font-mono-num text-[10px] font-bold leading-tight text-[var(--ink)]">
                      {band.freqLabel}
                    </span>
                    <span className="text-[10px] leading-tight text-[var(--mut)]">{band.name}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : effect.params.length === 0 ? (
          <p className="py-5 text-center text-xs text-[var(--mut)]">
            هذا الوضع يبقي الصوت الأصلي بدون تعديل. اختر أي بطاقة مؤثر لتخصيصها.
          </p>
        ) : (
          <div className="space-y-1">
            {effect.params.map((param) => {
              const current = values[param.key] ?? param.default;
              return (
                <RtlSlider
                  key={param.key}
                  label={param.label}
                  value={current}
                  min={param.min}
                  max={param.max}
                  step={param.step}
                  displayValue={formatEffectParamValue(param, current)}
                  onChange={(nextVal) => onChangeParam(param.key, nextVal)}
                  onCommit={onCommit}
                />
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
