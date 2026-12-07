import { z } from 'zod';
import {
  buildPitchFilters,
  createRichWebAudio,
  makeBiquad,
  smoothSet,
  type EffectCategory,
  type EffectDefinition,
  type EffectParamDef,
  type FfmpegBuildCtx,
  type FfmpegEffectResult,
  type WebAudioChainHandle,
} from './dspEngine';
import { EFFECTS } from './effectCatalog';

export type {
  EffectCategory,
  EffectDefinition,
  EffectParamDef,
  FfmpegBuildCtx,
  FfmpegEffectResult,
  WebAudioChainHandle,
};

export { EFFECTS };

// ---------- 7 Audio Tools (Stackable in «الأدوات» Tab) ----------

export const TOOLS: EffectDefinition[] = [
  {
    id: 'tool-eq',
    name: 'الموازن',
    category: 'موسيقى',
    description: 'تحكم بـ 5 نطاقات ترددية مع منحنى حي',
    badge: 'diamond',
    kind: 'tool',
    params: [
      { key: 'b60', label: '60 هرتز (جهير)', min: -12, max: 12, step: 0.5, default: 0, unit: 'dB' },
      { key: 'b230', label: '230 هرتز (دافئ)', min: -12, max: 12, step: 0.5, default: 0, unit: 'dB' },
      { key: 'b910', label: '910 هرتز (وسط)', min: -12, max: 12, step: 0.5, default: 0, unit: 'dB' },
      { key: 'b3600', label: '3.6k هرتز (وضوح)', min: -12, max: 12, step: 0.5, default: 0, unit: 'dB' },
      { key: 'b14000', label: '14k هرتز (هواء)', min: -12, max: 12, step: 0.5, default: 0, unit: 'dB' },
    ],
    toWebAudio: (initial, ctx) => {
      const b0 = makeBiquad(ctx, 'lowshelf', 60);
      const b1 = makeBiquad(ctx, 'peaking', 230, 0, 1);
      const b2 = makeBiquad(ctx, 'peaking', 910, 0, 1);
      const b3 = makeBiquad(ctx, 'peaking', 3600, 0, 1);
      const b4 = makeBiquad(ctx, 'highshelf', 14000);
      b0.connect(b1);
      b1.connect(b2);
      b2.connect(b3);
      b3.connect(b4);
      const update = (v: Record<string, number>, c: BaseAudioContext) => {
        smoothSet(b0.gain, v.b60 ?? 0, c);
        smoothSet(b1.gain, v.b230 ?? 0, c);
        smoothSet(b2.gain, v.b910 ?? 0, c);
        smoothSet(b3.gain, v.b3600 ?? 0, c);
        smoothSet(b4.gain, v.b14000 ?? 0, c);
      };
      update(initial, ctx);
      return {
        input: b0,
        output: b4,
        update,
        dispose: () => b4.disconnect(),
      };
    },
    toFfmpeg: (v) => {
      const filters: string[] = [];
      const b0 = v.b60 ?? 0;
      const b1 = v.b230 ?? 0;
      const b2 = v.b910 ?? 0;
      const b3 = v.b3600 ?? 0;
      const b4 = v.b14000 ?? 0;
      if (Math.abs(b0) > 0.05) filters.push(`bass=g=${b0.toFixed(1)}:f=60:width_type=q:w=1`);
      if (Math.abs(b1) > 0.05) filters.push(`equalizer=f=230:width_type=q:w=1:g=${b1.toFixed(1)}`);
      if (Math.abs(b2) > 0.05) filters.push(`equalizer=f=910:width_type=q:w=1:g=${b2.toFixed(1)}`);
      if (Math.abs(b3) > 0.05) filters.push(`equalizer=f=3600:width_type=q:w=1:g=${b3.toFixed(1)}`);
      if (Math.abs(b4) > 0.05) filters.push(`treble=g=${b4.toFixed(1)}:f=14000:width_type=q:w=1`);
      return { filters };
    },
  },
  {
    id: 'tool-volume',
    name: 'مستوى الصوت',
    category: 'ميكروفون',
    description: 'رفع أو خفض قوة الصوت النهائية',
    kind: 'tool',
    params: [
      { key: 'volume', label: 'مستوى الصوت', min: 0, max: 2, step: 0.01, default: 1.0, unit: '%' },
    ],
    toWebAudio: (initial, ctx) => {
      const gain = ctx.createGain();
      const update = (v: Record<string, number>, c: BaseAudioContext) => {
        smoothSet(gain.gain, v.volume ?? 1.0, c);
      };
      update(initial, ctx);
      return { input: gain, output: gain, update, dispose: () => gain.disconnect() };
    },
    toFfmpeg: (v) => {
      const vol = v.volume ?? 1.0;
      return {
        filters: Math.abs(vol - 1) > 0.01 ? [`volume=${vol.toFixed(3)}`] : [],
      };
    },
  },
  {
    id: 'tool-speed-pitch',
    name: 'السرعة والنغمة',
    category: 'إبداعي',
    description: 'تعديل السرعة والنغمة بدقة',
    kind: 'tool',
    params: [
      { key: 'speed', label: 'السرعة', min: 0.5, max: 2, step: 0.01, default: 1.0, unit: 'x' },
      { key: 'pitch', label: 'حدة النغمة', min: -12, max: 12, step: 0.5, default: 0, unit: 'نغمة' },
    ],
    getPlaybackFactor: (v) => ({
      speed: v.speed ?? 1,
      pitchSemitones: v.pitch ?? 0,
    }),
    toWebAudio: (initial, ctx) => {
      const g = ctx.createGain();
      return {
        input: g,
        output: g,
        update: () => undefined,
        getPlaybackFactor: (v) => ({
          speed: v.speed ?? initial.speed ?? 1,
          pitchSemitones: v.pitch ?? initial.pitch ?? 0,
        }),
        dispose: () => g.disconnect(),
      };
    },
    toFfmpeg: (v, ctx) => {
      const spd = v.speed ?? 1;
      const pitch = v.pitch ?? 0;
      const filters: string[] = [];
      if (Math.abs(spd - 1) > 0.005) {
        filters.push(`asetrate=${Math.round(ctx.sampleRate * spd)}`);
        filters.push(`aresample=${ctx.sampleRate}`);
      }
      filters.push(...buildPitchFilters(pitch, ctx));
      return { filters };
    },
  },
  {
    id: 'tool-denoise',
    name: 'إزالة الضوضاء',
    category: 'ميكروفون',
    description: 'تنظيف التسجيل من الضجيج المحيط',
    kind: 'tool',
    params: [
      { key: 'amount', label: 'قوة العزل', min: 0, max: 1, step: 0.01, default: 0.45, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: (v) => 30 + (v.amount ?? 0.45) * 70,
      lp: (v) => 20000 - (v.amount ?? 0.45) * 6500,
    }),
    toFfmpeg: (v) => {
      const amt = v.amount ?? 0.45;
      return {
        filters: amt > 0.01 ? [`afftdn=nr=${(6 + amt * 38).toFixed(1)}:nf=-40`] : [],
      };
    },
  },
  {
    id: 'tool-clean',
    name: 'تحسين الصوت',
    category: 'ميكروفون',
    description: 'تصفية الهمهمة وضغط متوازن',
    kind: 'tool',
    params: [
      { key: 'strength', label: 'درجة التحسين', min: 0, max: 1, step: 0.01, default: 0.6, unit: '%' },
    ],
    toWebAudio: createRichWebAudio({
      hp: (v) => 40 + (v.strength ?? 0.6) * 55,
      comp: (v) => v.strength ?? 0.6,
    }),
    toFfmpeg: (v) => {
      const st = v.strength ?? 0.6;
      if (st < 0.02) return { filters: [] };
      return {
        filters: [
          'highpass=f=90',
          `acompressor=threshold=-22dB:ratio=${(1 + st * 4).toFixed(1)}:attack=10:release=120`,
        ],
      };
    },
  },
  {
    id: 'tool-normalize',
    name: 'التطبيع',
    category: 'ميكروفون',
    description: 'توحيد شدة الصوت وفق معيار البث',
    kind: 'tool',
    params: [
      { key: 'target', label: 'قوة الموازنة', min: 0, max: 1, step: 0.01, default: 0.75, unit: '%' },
    ],
    toWebAudio: (initial, ctx) => {
      const comp = ctx.createDynamicsCompressor();
      const makeup = ctx.createGain();
      comp.connect(makeup);
      const update = (v: Record<string, number>, c: BaseAudioContext) => {
        const tgt = v.target ?? 0.75;
        smoothSet(comp.threshold, tgt > 0 ? -12 - tgt * 14 : 0, c);
        smoothSet(comp.ratio, 1 + tgt * 3, c);
        smoothSet(makeup.gain, 1 + tgt * 0.25, c);
      };
      update(initial, ctx);
      return { input: comp, output: makeup, update, dispose: () => makeup.disconnect() };
    },
    toFfmpeg: (v) => ({
      filters: (v.target ?? 0.75) > 0.05 ? ['loudnorm=I=-16:TP=-1.5:LRA=11'] : [],
    }),
  },
  {
    id: 'tool-pan',
    name: 'التوازن يمين/يسار',
    category: 'إبداعي',
    description: 'توزيع الصوت بين السماعة اليسرى واليمنى',
    kind: 'tool',
    params: [
      { key: 'pan', label: 'التوازن يمين / يسار', min: -1, max: 1, step: 0.01, default: 0, unit: 'pan' },
    ],
    toWebAudio: (initial, ctx) => {
      const panner = ctx.createStereoPanner();
      const update = (v: Record<string, number>, c: BaseAudioContext) => {
        smoothSet(panner.pan, v.pan ?? 0, c);
      };
      update(initial, ctx);
      return { input: panner, output: panner, update, dispose: () => panner.disconnect() };
    },
    toFfmpeg: (v) => {
      const pan = v.pan ?? 0;
      return {
        filters: Math.abs(pan) > 0.01 ? [`stereotools=balance_out=${pan.toFixed(3)}`] : [],
      };
    },
  },
];

export const ALL_EFFECT_ITEMS: EffectDefinition[] = [...EFFECTS, ...TOOLS];

export function findEffectById(id: string): EffectDefinition | undefined {
  return ALL_EFFECT_ITEMS.find((item) => item.id === id);
}

export function getDefaultParamsFor(def: EffectDefinition): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of def.params) {
    out[p.key] = p.default;
  }
  return out;
}

export function formatEffectParamValue(param: EffectParamDef, value: number): string {
  if (param.unit === '%') return `${Math.round(value * 100)}%`;
  if (param.unit === 'x') return `${value.toFixed(2)}x`;
  if (param.unit === 'ث') return `${value.toFixed(2)} ث`;
  if (param.unit === 'ms') return `${value.toFixed(1)} ms`;
  if (param.unit === 'Hz') return `${Math.round(value)} Hz`;
  if (param.unit === 'dB') return `${value > 0 ? '+' : ''}${value.toFixed(1)} dB`;
  if (param.unit === 'نغمة') return `${value > 0 ? '+' : ''}${value.toFixed(1)}`;
  if (param.unit === 'بت') return `${value.toFixed(1)} بت`;
  if (param.unit === 'pan') {
    if (Math.abs(value) < 0.02) return 'وسط';
    return `${value < 0 ? 'يسار ' : 'يمين '}${Math.round(Math.abs(value) * 100)}%`;
  }
  return value.toFixed(2);
}

// ---------- Shared Zod Schema for Server Job Export ----------

export const StudioJobPayloadSchema = z
  .object({
    format: z.enum(['mp3', 'wav', 'mp4']),
    mp3Bitrate: z.union([z.literal(192), z.literal(320)]).default(192),
    trim: z
      .object({
        start: z.number().finite().min(0),
        end: z.number().finite().positive(),
      })
      .refine((t) => t.end > t.start + 0.05, {
        message: 'يجب أن يكون وقت النهاية أكبر من البداية.',
      }),
    fadeIn: z.number().finite().min(0).max(10),
    fadeOut: z.number().finite().min(0).max(10),
    activeFilterId: z.string().min(1),
    filterParams: z.record(z.string(), z.number().finite()),
    activeTools: z.array(
      z.object({
        id: z.string().min(1),
        params: z.record(z.string(), z.number().finite()),
      })
    ),
  })
  .superRefine((data, ctx) => {
    const filterDef = EFFECTS.find((e) => e.id === data.activeFilterId);
    if (!filterDef) {
      ctx.addIssue({
        code: 'custom',
        path: ['activeFilterId'],
        message: 'المؤثر المحدد غير معروف.',
      });
      return;
    }

    for (const p of filterDef.params) {
      const val = data.filterParams[p.key];
      if (val !== undefined && (val < p.min - 1e-6 || val > p.max + 1e-6)) {
        ctx.addIssue({
          code: 'custom',
          path: ['filterParams', p.key],
          message: `قيمة "${p.label}" خارج النطاق المسموح.`,
        });
      }
    }

    for (let i = 0; i < data.activeTools.length; i++) {
      const toolEntry = data.activeTools[i];
      const toolDef = TOOLS.find((t) => t.id === toolEntry.id);
      if (!toolDef) {
        ctx.addIssue({
          code: 'custom',
          path: ['activeTools', i, 'id'],
          message: 'إحدى الأدوات غير معروفة.',
        });
        continue;
      }
      for (const p of toolDef.params) {
        const val = toolEntry.params[p.key];
        if (val !== undefined && (val < p.min - 1e-6 || val > p.max + 1e-6)) {
          ctx.addIssue({
            code: 'custom',
            path: ['activeTools', i, 'params', p.key],
            message: `قيمة "${p.label}" خارج النطاق المسموح.`,
          });
        }
      }
    }
  });

export type StudioJobPayload = z.infer<typeof StudioJobPayloadSchema>;
export type ExportFormat = StudioJobPayload['format'];
export type Mp3Bitrate = StudioJobPayload['mp3Bitrate'];
export type TrimRange = StudioJobPayload['trim'];
