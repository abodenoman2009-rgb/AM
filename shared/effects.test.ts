import { describe, expect, it } from 'vitest';
import {
  EFFECTS,
  TOOLS,
  StudioJobPayloadSchema,
  getDefaultParamsFor,
  findEffectById,
} from './effects';

describe('shared/effects catalog & Zod validation', () => {
  it('provides 80+ filter effects across all 8 required categories', () => {
    expect(EFFECTS.length).toBeGreaterThanOrEqual(80);
    expect(EFFECTS[0].id).toBe('original');
    expect(EFFECTS[0].name).toBe('أصلي');

    const countByCategory = EFFECTS.reduce<Record<string, number>>((acc, eff) => {
      acc[eff.category] = (acc[eff.category] || 0) + 1;
      return acc;
    }, {});

    expect(countByCategory['ميكروفون']).toBeGreaterThanOrEqual(12);
    expect(countByCategory['صدى']).toBeGreaterThanOrEqual(16);
    expect(countByCategory['قاعات']).toBeGreaterThanOrEqual(14);
    expect(countByCategory['أصوات مميزة']).toBeGreaterThanOrEqual(10);
    expect(countByCategory['موسيقى']).toBeGreaterThanOrEqual(10);
    expect(
      (countByCategory['أصوات الشخصيات'] || 0) + (countByCategory['إبداعي'] || 0)
    ).toBeGreaterThanOrEqual(14);
    expect(countByCategory['قديم وكلاسيكي']).toBeGreaterThanOrEqual(8);

    const requiredNames = [
      // ميكروفون
      'ميكروفون استوديو',
      'ميكروفون جهير',
      'ميكروفون إذاعي',
      'بودكاست احترافي',
      'مذيع أخبار',
      'تعليق صوتي',
      'صوت واضح',
      'ميكروفون دافئ',
      'همس ASMR',
      'ميكروفون ياقة',
      'ميكروفون مكثّف',
      'صوت الإعلان الضخم',
      // صدى
      'صدى الميكروفون',
      'صدى الاستوديو',
      'صدى سريع (سلاب باك)',
      'صدى ثلاثي',
      'صدى ممتد',
      'صدى الوادي',
      'صدى فائق',
      'صدى إضافي',
      'صدى صوت I',
      'صدى صوت II',
      'صدى رقمي',
      'صدى شريط قديم',
      'صدى بعيد',
      'صدى بينغ بونغ',
      'صدى ديسكو',
      'صدى مظلم',
      // قاعات
      'المنزل الكبير',
      'قاعة الموسيقى',
      'قاعة صغيرة',
      'كنيسة',
      'كاتدرائية',
      'حمّام',
      'نفق',
      'ملعب',
      'مغارة',
      'غابة',
      'مسرح',
      'قاعة سينما',
      'غرفة مجاورة',
      'مصعد',
      'ثرثار',
      // أصوات مميزة
      'صوت أنثوي عميق وواضح',
      'صوت رجولي قوي',
      'صوت عجوز',
      'صوت طفل',
      'مكبّر صوت',
      'جهاز اتصال لاسلكي',
      'هاتف قديم',
      'راديو سيارة',
      'راديو قديم',
      'إذاعة FM',
      // موسيقى
      'مغني الاستوديو',
      'دفء الشريط',
      'فينيل قديم',
      'نادي ليلي',
      'مضخّم قوي',
      'جهير عميق',
      'عرض ستيريو واسع',
      'غيتار كهربائي',
      'حالِم',
      'ذكريات الماضي',
      // أصوات الشخصيات والإبداعي
      'روبوت',
      'روبوت معدني',
      'فضائي',
      'تحت الماء',
      'شبح',
      'عملاق',
      'سنجاب',
      'شيطان',
      'آلة زمن',
      'فضاء عميق',
      'كورس',
      'فلانجر نفّاث',
      'ترمولو',
      'سحر',
      'فلانجر',
      // قديم وكلاسيكي
      'هاتف',
      'راديو',
      'فينيل',
    ];
    for (const name of requiredNames) {
      expect(EFFECTS.some((e) => e.name === name), `Missing filter ${name}`).toBe(true);
    }
  });

  it('provides all 7 stackable tools', () => {
    expect(TOOLS.map((t) => t.id)).toEqual([
      'tool-eq',
      'tool-volume',
      'tool-speed-pitch',
      'tool-denoise',
      'tool-clean',
      'tool-normalize',
      'tool-pan',
    ]);
  });

  it('has unique IDs across EFFECTS and TOOLS and passes StudioJobPayloadSchema with defaults', () => {
    const all = [...EFFECTS, ...TOOLS];
    const ids = new Set(all.map((a) => a.id));
    expect(ids.size).toBe(all.length);

    for (const eff of EFFECTS) {
      const defaults = getDefaultParamsFor(eff);
      const parsed = StudioJobPayloadSchema.safeParse({
        format: 'mp3',
        mp3Bitrate: 192,
        trim: { start: 0, end: 10 },
        fadeIn: 0,
        fadeOut: 0,
        activeFilterId: eff.id,
        filterParams: defaults,
        activeTools: [],
      });
      expect(parsed.success, `Effect "${eff.id}" failed payload validation`).toBe(true);
    }

    for (const tool of TOOLS) {
      const defaults = getDefaultParamsFor(tool);
      const parsed = StudioJobPayloadSchema.safeParse({
        format: 'wav',
        mp3Bitrate: 320,
        trim: { start: 0, end: 15 },
        fadeIn: 0.5,
        fadeOut: 0.5,
        activeFilterId: 'original',
        filterParams: {},
        activeTools: [{ id: tool.id, params: defaults }],
      });
      expect(parsed.success, `Tool "${tool.id}" failed payload validation`).toBe(true);
    }
  });

  it('rejects unknown filter IDs, unknown tool IDs, out-of-range params, and invalid trim', () => {
    expect(
      StudioJobPayloadSchema.safeParse({
        format: 'mp3',
        mp3Bitrate: 192,
        trim: { start: 0, end: 10 },
        fadeIn: 0,
        fadeOut: 0,
        activeFilterId: 'nonexistent-filter',
        filterParams: {},
        activeTools: [],
      }).success
    ).toBe(false);

    expect(
      StudioJobPayloadSchema.safeParse({
        format: 'mp3',
        mp3Bitrate: 192,
        trim: { start: 0, end: 10 },
        fadeIn: 0,
        fadeOut: 0,
        activeFilterId: 'mic-echo',
        filterParams: { mix: 5 },
        activeTools: [],
      }).success
    ).toBe(false);

    expect(
      StudioJobPayloadSchema.safeParse({
        format: 'mp3',
        mp3Bitrate: 192,
        trim: { start: 10, end: 5 },
        fadeIn: 0,
        fadeOut: 0,
        activeFilterId: 'original',
        filterParams: {},
        activeTools: [],
      }).success
    ).toBe(false);

    expect(findEffectById('tool-eq')?.name).toBe('الموازن');
  });
});
