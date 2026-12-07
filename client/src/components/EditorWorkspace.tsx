import { useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Gem,
  Scissors,
  Search,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import {
  EFFECTS,
  TOOLS,
  type EffectCategory,
  type EffectDefinition,
  type TrimRange,
} from '@shared/effects';
import { formatTime, type EditorTabId } from '../utils/clientUtils';
import { RtlSlider } from './RtlSlider';

const CATEGORIES: EffectCategory[] = [
  'ميكروفون',
  'صدى',
  'قاعات',
  'أصوات مميزة',
  'موسيقى',
  'أصوات الشخصيات',
  'إبداعي',
  'قديم وكلاسيكي',
];

interface EditorWorkspaceProps {
  activeTab: EditorTabId;
  activeFilterId: string;
  activeToolIds: string[];
  favoriteIds: string[];
  adjustTargetId: string | null;
  searchQuery: string;
  isSearchOpen: boolean;
  duration: number;
  maxDurationSeconds: number;
  trim: TrimRange;
  fadeIn: number;
  fadeOut: number;
  onSelectTab: (tab: EditorTabId) => void;
  onConfirmAction: () => void;
  onTapTile: (def: EffectDefinition) => void;
  onToggleFavorite: (id: string) => void;
  onSearchChange: (q: string) => void;
  onToggleSearch: () => void;
  onSetFirstWindowTrim: () => void;
  onFadeChange: (field: 'fadeIn' | 'fadeOut', val: number) => void;
  onCommit: () => void;
}

export function EditorWorkspace({
  activeTab,
  activeFilterId,
  activeToolIds,
  favoriteIds,
  adjustTargetId,
  searchQuery,
  isSearchOpen,
  duration,
  maxDurationSeconds,
  trim,
  fadeIn,
  fadeOut,
  onSelectTab,
  onConfirmAction,
  onTapTile,
  onToggleFavorite,
  onSearchChange,
  onToggleSearch,
  onSetFirstWindowTrim,
  onFadeChange,
  onCommit,
}: EditorWorkspaceProps) {
  const [selectedCategory, setSelectedCategory] = useState<'all' | 'favorites' | EffectCategory>('all');
  const [flashedId, setFlashedId] = useState<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const ignoreNextClickRef = useRef(false);

  const rawItems = activeTab === 'tools' ? TOOLS : EFFECTS;
  const trimmedQuery = searchQuery.trim().toLowerCase();

  const visibleItems = rawItems.filter((item) => {
    if (trimmedQuery) {
      return (
        item.name.toLowerCase().includes(trimmedQuery) ||
        item.description.toLowerCase().includes(trimmedQuery) ||
        item.category.toLowerCase().includes(trimmedQuery)
      );
    }
    if (activeTab === 'tools') {
      if (selectedCategory === 'favorites') {
        return favoriteIds.includes(item.id);
      }
      return true;
    }
    if (selectedCategory === 'favorites') {
      return favoriteIds.includes(item.id);
    }
    if (selectedCategory !== 'all') {
      return item.category === selectedCategory;
    }
    return true;
  });

  const handleTilePointerDown = (
    id: string,
    clientX: number,
    clientY: number
  ) => {
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressOriginRef.current = { x: clientX, y: clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      ignoreNextClickRef.current = true;
      onToggleFavorite(id);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(15);
      }
    }, 480);
  };

  const handleTilePointerMove = (clientX: number, clientY: number) => {
    if (!longPressTimerRef.current || !longPressOriginRef.current) return;
    const dx = clientX - longPressOriginRef.current.x;
    const dy = clientY - longPressOriginRef.current.y;
    if (Math.hypot(dx, dy) > 8) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTileClick = (item: EffectDefinition) => {
    if (ignoreNextClickRef.current) {
      ignoreNextClickRef.current = false;
      return;
    }
    setFlashedId(item.id);
    window.setTimeout(() => {
      setFlashedId((cur) => (cur === item.id ? null : cur));
    }, 340);
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(10);
    }
    onTapTile(item);
  };

  const selectedSpan = Math.max(0, trim.end - trim.start);
  const fileExceedsLimit = duration > maxDurationSeconds + 0.25;

  return (
    <section
      aria-label="أدوات وفلاتر المونتاج"
      className={`rounded-2xl border border-[var(--line)] bg-[var(--pan)] overflow-hidden ${
        adjustTargetId ? 'pb-60' : 'pb-3'
      }`}
    >
      {/* Horizontal Scrollable Tabs + Confirm ✓ Button */}
      <div className="flex items-center justify-between gap-1.5 border-b border-[var(--line)] px-2 pt-1">
        <div
          role="tablist"
          aria-label="أقسام المحرر"
          className="flex flex-1 items-center gap-0.5 overflow-x-auto no-scrollbar"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'filters'}
            onClick={() => onSelectTab('filters')}
            className={`relative inline-flex min-h-[44px] shrink-0 items-center gap-1 px-2 text-xs font-extrabold transition-colors whitespace-nowrap sm:px-3 sm:text-sm ${
              activeTab === 'filters'
                ? 'text-[var(--ink)]'
                : 'text-[var(--mut)] hover:text-[var(--ink)]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--acc)]" aria-hidden="true" />
            <span>فلاتر الصوت</span>
            <span className="font-mono-num rounded-full bg-[var(--acc-soft)] px-1.5 py-0.2 text-[10px] font-bold text-[var(--acc)]">
              {EFFECTS.length}
            </span>
            {activeTab === 'filters' && (
              <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-[var(--acc)]" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'tools'}
            onClick={() => onSelectTab('tools')}
            className={`relative inline-flex min-h-[44px] shrink-0 items-center gap-1 px-2 text-xs font-extrabold transition-colors whitespace-nowrap sm:px-3 sm:text-sm ${
              activeTab === 'tools'
                ? 'text-[var(--ink)]'
                : 'text-[var(--mut)] hover:text-[var(--ink)]'
            }`}
          >
            <Wrench className="h-3.5 w-3.5 text-[var(--acc)]" aria-hidden="true" />
            <span>الأدوات</span>
            {activeToolIds.length > 0 && (
              <span className="font-mono-num rounded-full bg-[var(--acc)] px-1.5 py-0.2 text-[10px] font-extrabold text-[var(--on)]">
                {activeToolIds.length}
              </span>
            )}
            {activeTab === 'tools' && (
              <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-[var(--acc)]" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'trim'}
            onClick={() => onSelectTab('trim')}
            className={`relative inline-flex min-h-[44px] shrink-0 items-center gap-1 px-2 text-xs font-extrabold transition-colors whitespace-nowrap sm:px-3 sm:text-sm ${
              activeTab === 'trim'
                ? 'text-[var(--ink)]'
                : 'text-[var(--mut)] hover:text-[var(--ink)]'
            }`}
          >
            <Scissors className="h-3.5 w-3.5 text-[var(--acc)]" aria-hidden="true" />
            <span>القص والتلاشي</span>
            {activeTab === 'trim' && (
              <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-[var(--acc)]" />
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={onConfirmAction}
          aria-label="تأكيد التعديلات"
          title="تأكيد"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--acc-soft)] text-[var(--acc)] transition-transform hover:bg-[var(--acc)] hover:text-[var(--on)] active:scale-95"
        >
          <Check className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
        </button>
      </div>

      {/* Filters & Tools Grid View */}
      {(activeTab === 'filters' || activeTab === 'tools') && (
        <div className="px-2.5 pt-2.5">
          {/* Categories + Favorites + Circular Search */}
          <div
            role="navigation"
            aria-label="تصنيفات المؤثرات"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-2"
          >
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              aria-pressed={selectedCategory === 'all'}
              aria-label="عرض كل المؤثرات"
              className={`min-h-[44px] shrink-0 rounded-xl px-3 text-xs font-bold transition-colors whitespace-nowrap ${
                selectedCategory === 'all'
                  ? 'bg-[var(--chip-active-bg)] text-[var(--chip-active-ink)]'
                  : 'bg-[var(--tile)] text-[var(--mut)] hover:text-[var(--ink)]'
              }`}
            >
              الكل
            </button>

            <button
              type="button"
              onClick={() => setSelectedCategory('favorites')}
              aria-label="عرض المفضلة"
              aria-pressed={selectedCategory === 'favorites'}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl px-3 text-xs font-bold transition-colors whitespace-nowrap ${
                selectedCategory === 'favorites'
                  ? 'bg-[var(--chip-active-bg)] text-[var(--chip-active-ink)]'
                  : 'bg-[var(--tile)] text-[var(--mut)] hover:text-[var(--ink)]'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
              <span>المفضلة</span>
              {favoriteIds.length > 0 && (
                <span className="font-mono-num text-[10px]">({favoriteIds.length})</span>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleSearch}
              aria-label="فتح أو إغلاق البحث"
              aria-pressed={isSearchOpen}
              className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors ${
                isSearchOpen
                  ? 'bg-[var(--acc)] text-[var(--on)]'
                  : 'bg-[var(--tile)] text-[var(--mut)] hover:text-[var(--ink)]'
              }`}
            >
              <Search className="h-4 w-4" aria-hidden="true" />
            </button>

            {activeTab === 'filters' &&
              CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  aria-pressed={selectedCategory === cat}
                  aria-label={`تصنيف ${cat}`}
                  className={`min-h-[44px] shrink-0 rounded-xl px-3 text-xs font-bold transition-colors whitespace-nowrap ${
                    selectedCategory === cat
                      ? 'bg-[var(--chip-active-bg)] text-[var(--chip-active-ink)]'
                      : 'bg-[var(--tile)] text-[var(--mut)] hover:text-[var(--ink)]'
                  }`}
                >
                  {cat}
                </button>
              ))}
          </div>

          {isSearchOpen && (
            <div className="mb-2.5 flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--stage)] px-3 py-1">
              <Search className="h-4 w-4 shrink-0 text-[var(--acc)]" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="ابحث عن مؤثر بالاسم (مثلاً: صدى، روبوت، قاعة، ميكروفون)..."
                aria-label="البحث عن مؤثر بالاسم"
                autoFocus
                className="min-h-[38px] w-full bg-transparent text-xs font-medium text-[var(--ink)] placeholder:text-[var(--mut)] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="مسح البحث"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[var(--mut)] hover:text-[var(--ink)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {/* 5-Column Rounded Tile Grid */}
          {visibleItems.length === 0 ? (
            <div className="rounded-xl bg-[var(--stage)] px-4 py-8 text-center text-xs text-[var(--mut)]">
              {selectedCategory === 'favorites'
                ? 'لا توجد مؤثرات في المفضلة بعد. اضغط مطولاً على أي بطاقة لإضافتها هنا.'
                : 'لا توجد نتائج مطابقة لبحثك.'}
            </div>
          ) : (
            <div
              role="grid"
              aria-label={activeTab === 'tools' ? 'شبكة الأدوات' : 'شبكة فلاتر الصوت'}
              className="grid grid-cols-5 gap-1.5"
            >
              {visibleItems.map((item) => {
                const isSelected =
                  item.kind === 'filter'
                    ? activeFilterId === item.id
                    : activeToolIds.includes(item.id);
                const isFav = favoriteIds.includes(item.id);
                const isAdjusting = adjustTargetId === item.id;

                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`${item.name} — ${item.description}`}
                    title={item.description}
                    onPointerDown={(e) =>
                      handleTilePointerDown(item.id, e.clientX, e.clientY)
                    }
                    onPointerMove={(e) => handleTilePointerMove(e.clientX, e.clientY)}
                    onPointerUp={cancelLongPress}
                    onPointerCancel={cancelLongPress}
                    onClick={() => handleTileClick(item)}
                    className={`relative flex min-h-[72px] flex-col items-center justify-center rounded-xl px-1 pt-3.5 pb-1.5 text-center transition-all select-none ${
                      isSelected
                        ? 'border-2 border-[var(--tile-sel-border)] bg-[var(--tile-sel)] text-[var(--ink)] shadow-sm'
                        : 'border border-transparent bg-[var(--tile)] text-[var(--ink)] hover:bg-[var(--tile-hover)]'
                    } ${flashedId === item.id ? 'animate-tile-flash' : ''} ${
                      isAdjusting ? 'ring-2 ring-[var(--acc)]/60' : ''
                    }`}
                  >
                    {/* Tiny top-start badge (diamond or جديد) */}
                    {item.badge === 'diamond' && (
                      <Gem
                        className="absolute top-1.5 right-1.5 h-2.5 w-2.5 text-[var(--acc)]"
                        aria-hidden="true"
                      />
                    )}
                    {item.badge === 'جديد' && (
                      <span className="absolute top-1 right-1 rounded px-1 py-[1px] text-[8px] font-extrabold leading-none bg-[var(--acc)] text-[var(--on)]">
                        جديد
                      </span>
                    )}

                    {/* Favorite indicator dot */}
                    {isFav && (
                      <Bookmark
                        className="absolute top-1.5 left-1.5 h-2.5 w-2.5 fill-[var(--acc2)] text-[var(--acc2)]"
                        aria-hidden="true"
                      />
                    )}

                    {/* Selected tile displays sliders icon */}
                    {isSelected && item.params.length > 0 && (
                      <SlidersHorizontal
                        className="mb-1 h-4 w-4 text-[var(--acc)] shrink-0"
                        aria-hidden="true"
                      />
                    )}

                    <span className="line-clamp-2 text-[10.5px] font-bold leading-tight sm:text-[11px]">
                      {item.name}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <p className="mt-2.5 text-center text-[11px] text-[var(--mut)]">
            {activeTab === 'filters'
              ? 'اضغط لتطبيق الفلتر، واضغط ثانية لفتح «ضبط»، أو اضغط مطولاً للحفظ بالمفضلة.'
              : 'الأدوات قابلة للتكديس معاً! اضغط لتفعيل الأداة، ثم ثانية لفتح «ضبط».'}
          </p>
        </div>
      )}

      {/* Trim & Fade Tab */}
      {activeTab === 'trim' && (
        <div className="space-y-3 px-3 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--stage)] px-3 py-2.5 text-xs">
            <div>
              <div className="font-bold text-[var(--ink)]">الجزء المحدد من الموجة</div>
              <div className="font-mono-num mt-0.5 text-[var(--mut)]">
                من {formatTime(trim.start)} إلى {formatTime(trim.end)} · المدة:{' '}
                <strong className="text-[var(--acc)]">{formatTime(selectedSpan)}</strong>
              </div>
            </div>
            {fileExceedsLimit && (
              <button
                type="button"
                onClick={onSetFirstWindowTrim}
                className="min-h-[44px] rounded-lg bg-[var(--acc2)] px-3 text-xs font-bold text-[#14171f]"
              >
                قص أول {maxDurationSeconds} ثانية
              </button>
            )}
          </div>

          <div className="rounded-xl bg-[var(--stage)] px-3 py-2">
            <RtlSlider
              label="تلاشي الدخول"
              value={fadeIn}
              min={0}
              max={10}
              step={0.1}
              displayValue={`${fadeIn.toFixed(1)} ث`}
              onChange={(v) => onFadeChange('fadeIn', v)}
              onCommit={onCommit}
            />
            <RtlSlider
              label="تلاشي الخروج"
              value={fadeOut}
              min={0}
              max={10}
              step={0.1}
              displayValue={`${fadeOut.toFixed(1)} ث`}
              onChange={(v) => onFadeChange('fadeOut', v)}
              onCommit={onCommit}
            />
          </div>
        </div>
      )}
    </section>
  );
}
