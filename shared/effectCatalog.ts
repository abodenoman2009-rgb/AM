import {
  buildPitchFilters,
  createPassthrough,
  createRichWebAudio,
  echoFilterStr,
  reverbFilterStr,
  type EffectCategory,
  type EffectDefinition,
  type EffectParamDef,
  type FfmpegBuildCtx,
  type FfmpegEffectResult,
} from './dspEngine';

function p(
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  def: number,
  unit?: string
): EffectParamDef {
  return { key, label, min, max, step, default: def, unit };
}

// ---------- 1) Microphone Preset Builder ----------
interface MicDefaults {
  id: string;
  name: string;
  description: string;
  badge?: 'diamond' | 'جديد';
  denoise: number;
  clarity: number;
  warmth: number;
  comp: number;
  proximity: number;
  hpHz?: number;
  lpHz?: number;
  deess?: number;
  drive?: number;
  reverb?: number;
  gain?: number;
  loudnorm?: boolean;
}

function makeMicPreset(cfg: MicDefaults): EffectDefinition {
  const params: EffectParamDef[] = [
    p('denoise', 'إزالة الضوضاء', 0, 1, 0.01, cfg.denoise, '%'),
    p('clarity', 'وضوح الكلام', -2, 10, 0.5, cfg.clarity, 'dB'),
    p('warmth', 'دفء الصوت', -6, 10, 0.5, cfg.warmth, 'dB'),
    p('comp', 'ضغط المستوى', 0, 1, 0.01, cfg.comp, '%'),
    p('proximity', 'قرب الميكروفون', 0, 1, 0.01, cfg.proximity, '%'),
  ];
  const hpBase = cfg.hpHz ?? 85;
  const lpBase = cfg.lpHz ?? 19000;
  return {
    id: cfg.id,
    name: cfg.name,
    category: 'ميكروفون',
    description: cfg.description,
    badge: cfg.badge,
    kind: 'filter',
    params,
    toWebAudio: createRichWebAudio({
      hp: (v) => hpBase - (v.proximity ?? cfg.proximity) * 20,
      lp: (v) => Math.max(4500, lpBase - (v.denoise ?? cfg.denoise) * 3800),
      bass: (v) => (v.warmth ?? cfg.warmth) + (v.proximity ?? cfg.proximity) * 3.5,
      presence: (v) => (v.clarity ?? cfg.clarity) + (v.proximity ?? cfg.proximity) * 1.5,
      air: (v) => Math.max(-4, (v.clarity ?? cfg.clarity) * 0.55),
      deess: () => cfg.deess ?? 0.25,
      comp: (v) => v.comp ?? cfg.comp,
      drive: () => cfg.drive ?? 0,
      reverb: (v) =>
        Math.max(0, (cfg.reverb ?? 0.08) * (1 - (v.proximity ?? cfg.proximity) * 0.55)),
      reverbSize: () => 0.45,
      gain: (v) => (cfg.gain ?? 1) + (v.proximity ?? cfg.proximity) * 0.14,
    }),
    toFfmpeg: (v) => {
      const dn = v.denoise ?? cfg.denoise;
      const cl = v.clarity ?? cfg.clarity;
      const wm = v.warmth ?? cfg.warmth;
      const cm = v.comp ?? cfg.comp;
      const pr = v.proximity ?? cfg.proximity;
      const hp = Math.max(40, Math.round(hpBase - pr * 20));
      const lp = Math.max(4500, Math.round(lpBase - dn * 3800));
      const totalBass = wm + pr * 3.5;
      const totalPres = cl + pr * 1.5;
      const airVal = Math.max(-4, cl * 0.55);
      const revAmt = Math.max(0, (cfg.reverb ?? 0.08) * (1 - pr * 0.55));

      const filters: string[] = [`highpass=f=${hp}`];
      if (lp < 18500) filters.push(`lowpass=f=${lp}`);
      if (dn > 0.02) filters.push(`afftdn=nr=${(5 + dn * 28).toFixed(1)}:nf=-40`);
      if ((cfg.deess ?? 0.25) > 0.05) {
        filters.push(`deesser=i=${(cfg.deess ?? 0.25).toFixed(2)}:m=0.5:f=0.55:s=o`);
      }
      if (Math.abs(totalBass) > 0.1) filters.push(`bass=g=${totalBass.toFixed(1)}:f=105`);
      if (Math.abs(totalPres) > 0.1) {
        filters.push(`equalizer=f=3600:width_type=q:w=1:g=${totalPres.toFixed(1)}`);
      }
      if (Math.abs(airVal) > 0.1) filters.push(`treble=g=${airVal.toFixed(1)}:f=11000`);
      if (cm > 0.02) {
        filters.push(`acompressor=threshold=-21dB:ratio=${(1 + cm * 4.5).toFixed(1)}`);
      }
      if ((cfg.drive ?? 0) > 0.02) {
        filters.push(
          `asoftclip=type=tanh:threshold=${Math.max(0.25, 1 - (cfg.drive ?? 0) * 0.7).toFixed(2)}`
        );
      }
      if (revAmt > 0.03) filters.push(reverbFilterStr(revAmt, 0.5));
      const g = (cfg.gain ?? 1) + pr * 0.14;
      if (Math.abs(g - 1) > 0.03) filters.push(`volume=${g.toFixed(2)}`);
      if (cfg.loudnorm) filters.push('loudnorm=I=-16:TP=-1.5:LRA=11');
      return { filters, hasTail: revAmt > 0.03 };
    },
  };
}

// ---------- 2) Echo Preset Builder ----------
interface EchoDefaults {
  id: string;
  name: string;
  description: string;
  badge?: 'diamond' | 'جديد';
  mix: number;
  delay: number;
  repeat: number;
  warmth: number;
  width: number;
  pingPong?: boolean;
  reverbBoost?: number;
  chorusMix?: number;
}

function makeEchoPreset(cfg: EchoDefaults): EffectDefinition {
  const params: EffectParamDef[] = [
    p('mix', 'قوة الصدى', 0, 1, 0.01, cfg.mix, '%'),
    p('delay', 'مدة الصدى', 0.05, 1.2, 0.01, cfg.delay, 'ث'),
    p('repeat', 'تكرار الصدى', 0, 0.85, 0.01, cfg.repeat, '%'),
    p('warmth', 'دفء التكرار', 1500, 12000, 100, cfg.warmth, 'Hz'),
    p('width', 'اتساع ستيريو', 0, 1, 0.01, cfg.width, '%'),
  ];

  return {
    id: cfg.id,
    name: cfg.name,
    category: 'صدى',
    description: cfg.description,
    badge: cfg.badge,
    kind: 'filter',
    params,
    toWebAudio: createRichWebAudio({
      echo: cfg.pingPong
        ? undefined
        : (v) => ({
            mix: v.mix ?? cfg.mix,
            delay: v.delay ?? cfg.delay,
            fb: v.repeat ?? cfg.repeat,
            toneHz: v.warmth ?? cfg.warmth,
            width: v.width ?? cfg.width,
          }),
      pingPong: cfg.pingPong
        ? (v) => ({
            mix: v.mix ?? cfg.mix,
            delay: v.delay ?? cfg.delay,
            fb: v.repeat ?? cfg.repeat,
            toneHz: v.warmth ?? cfg.warmth,
            width: v.width ?? cfg.width,
          })
        : undefined,
      reverb: cfg.reverbBoost ? (v) => (v.mix ?? cfg.mix) * cfg.reverbBoost! : undefined,
      chorus: cfg.chorusMix ? () => ({ mix: cfg.chorusMix!, rate: 0.7 }) : undefined,
      stereoWidth: (v) => 1 + (v.width ?? cfg.width) * 0.55,
    }),
    toFfmpeg: (v) => {
      const mx = v.mix ?? cfg.mix;
      const dl = v.delay ?? cfg.delay;
      const rp = v.repeat ?? cfg.repeat;
      const wm = v.warmth ?? cfg.warmth;
      const wd = v.width ?? cfg.width;

      if (cfg.pingPong) {
        const filters: string[] = [];
        if (cfg.chorusMix) filters.push('chorus=0.55:0.42:35|52:0.4|0.3:0.25|0.35:0.7|1.0');
        return {
          filters,
          pingPong: mx > 0.01 ? { mix: mx, delaySec: dl, fb: rp, toneHz: wm, width: wd } : undefined,
          hasTail: mx > 0.01,
        };
      }

      const filters: string[] = [];
      if (cfg.chorusMix) filters.push('chorus=0.55:0.42:35|52:0.4|0.3:0.25|0.35:0.7|1.0');
      const ec = echoFilterStr(mx, dl, rp);
      if (ec) filters.push(ec);
      if (cfg.reverbBoost) {
        const rv = reverbFilterStr(mx * cfg.reverbBoost, 1.0);
        if (rv) filters.push(rv);
      }
      if (wd > 0.05) filters.push(`extrastereo=m=${(1 + wd * 0.55).toFixed(2)}:c=1`);
      return { filters, hasTail: mx > 0.01 };
    },
  };
}

// ---------- 3) Halls / Spaces Preset Builder ----------
interface HallDefaults {
  id: string;
  name: string;
  description: string;
  badge?: 'diamond' | 'جديد';
  size: number;
  clarity: number;
  wet: number;
  bass: number;
  lpHz?: number;
  hpHz?: number;
  echoMix?: number;
  echoDelay?: number;
  echoFb?: number;
  stereoWidth?: number;
}

function makeHallPreset(cfg: HallDefaults): EffectDefinition {
  const params: EffectParamDef[] = [
    p('size', 'حجم المكان', 0.25, 1.8, 0.05, cfg.size, 'x'),
    p('clarity', 'الوضوح', -6, 8, 0.5, cfg.clarity, 'dB'),
    p('wet', 'قوة الصدى', 0, 1, 0.01, cfg.wet, '%'),
    p('bass', 'ثقل الجهير', -8, 10, 0.5, cfg.bass, 'dB'),
  ];

  return {
    id: cfg.id,
    name: cfg.name,
    category: 'قاعات',
    description: cfg.description,
    badge: cfg.badge,
    kind: 'filter',
    params,
    toWebAudio: createRichWebAudio({
      hp: () => cfg.hpHz ?? 40,
      lp: () => cfg.lpHz ?? 18500,
      bass: (v) => v.bass ?? cfg.bass,
      presence: (v) => v.clarity ?? cfg.clarity,
      reverb: (v) => v.wet ?? cfg.wet,
      reverbSize: (v) => v.size ?? cfg.size,
      reverbTone: () => Math.min(14000, cfg.lpHz ?? 8500),
      echo:
        cfg.echoMix && cfg.echoDelay
          ? (v) => ({
              mix: (v.wet ?? cfg.wet) * cfg.echoMix!,
              delay: cfg.echoDelay! * ((v.size ?? cfg.size) * 0.8),
              fb: cfg.echoFb ?? 0.3,
              toneHz: Math.min(9000, cfg.lpHz ?? 6000),
            })
          : undefined,
      stereoWidth: () => cfg.stereoWidth ?? 1.15,
    }),
    toFfmpeg: (v) => {
      const sz = v.size ?? cfg.size;
      const cl = v.clarity ?? cfg.clarity;
      const wt = v.wet ?? cfg.wet;
      const bs = v.bass ?? cfg.bass;
      const filters: string[] = [];
      if ((cfg.hpHz ?? 40) > 50) filters.push(`highpass=f=${cfg.hpHz}`);
      if ((cfg.lpHz ?? 18500) < 17500) filters.push(`lowpass=f=${cfg.lpHz}`);
      if (Math.abs(bs) > 0.1) filters.push(`bass=g=${bs.toFixed(1)}:f=100`);
      if (Math.abs(cl) > 0.1) filters.push(`equalizer=f=3400:width_type=q:w=1:g=${cl.toFixed(1)}`);
      if (cfg.echoMix && cfg.echoDelay) {
        const ec = echoFilterStr(wt * cfg.echoMix, cfg.echoDelay * sz * 0.8, cfg.echoFb ?? 0.3);
        if (ec) filters.push(ec);
      }
      const rv = reverbFilterStr(wt, sz);
      if (rv) filters.push(rv);
      if ((cfg.stereoWidth ?? 1.15) > 1.03) {
        filters.push(`extrastereo=m=${(cfg.stereoWidth ?? 1.15).toFixed(2)}:c=1`);
      }
      return { filters, hasTail: wt > 0.02 };
    },
  };
}

// ---------- 4) Special Voices Preset Builder ----------
interface VoiceDefaults {
  id: string;
  name: string;
  category?: EffectCategory;
  description: string;
  badge?: 'diamond' | 'جديد';
  pitch: number;
  timbre: number;
  band: number;
  drive: number;
  hpHz?: number;
  midFreq?: number;
  midGain?: number;
  comp?: number;
  reverb?: number;
  speed?: number;
}

function makeSpecialVoicePreset(cfg: VoiceDefaults): EffectDefinition {
  const params: EffectParamDef[] = [
    p('pitch', 'حدة النغمة', -10, 10, 0.5, cfg.pitch, 'نغمة'),
    p('timbre', 'جرس الصوت', -8, 10, 0.5, cfg.timbre, 'dB'),
    p('band', 'عرض النطاق', 1600, 18000, 100, cfg.band, 'Hz'),
    p('drive', 'تشويه', 0, 0.75, 0.01, cfg.drive, '%'),
  ];

  const pb = (v: Record<string, number>) => ({
    speed: cfg.speed ?? 1,
    pitchSemitones: v.pitch ?? cfg.pitch,
  });

  return {
    id: cfg.id,
    name: cfg.name,
    category: cfg.category ?? 'أصوات مميزة',
    description: cfg.description,
    badge: cfg.badge,
    kind: 'filter',
    params,
    getPlaybackFactor: pb,
    toWebAudio: createRichWebAudio({
      playback: pb,
      hp: () => cfg.hpHz ?? 75,
      lp: (v) => v.band ?? cfg.band,
      bass: (v) => ((v.timbre ?? cfg.timbre) < 0 ? v.timbre ?? cfg.timbre : (v.timbre ?? cfg.timbre) * 0.4),
      mid: (v) => (cfg.midGain ?? 0) + (v.timbre ?? cfg.timbre) * 0.45,
      midFreq: () => cfg.midFreq ?? 1100,
      presence: (v) => (v.timbre ?? cfg.timbre) * 0.8,
      air: (v) => Math.max(-8, (v.timbre ?? cfg.timbre) * 0.65),
      drive: (v) => v.drive ?? cfg.drive,
      comp: () => cfg.comp ?? 0.55,
      reverb: () => cfg.reverb ?? 0,
    }),
    toFfmpeg: (v, ctx) => {
      const pitch = v.pitch ?? cfg.pitch;
      const timbre = v.timbre ?? cfg.timbre;
      const band = Math.round(v.band ?? cfg.band);
      const drv = v.drive ?? cfg.drive;
      const filters: string[] = [];
      if ((cfg.hpHz ?? 75) > 25) filters.push(`highpass=f=${cfg.hpHz ?? 75}`);
      if (band < 17500) filters.push(`lowpass=f=${band}`);
      const bassG = timbre < 0 ? timbre : timbre * 0.4;
      if (Math.abs(bassG) > 0.1) filters.push(`bass=g=${bassG.toFixed(1)}:f=100`);
      const midG = (cfg.midGain ?? 0) + timbre * 0.45;
      if (Math.abs(midG) > 0.1) {
        filters.push(`equalizer=f=${cfg.midFreq ?? 1100}:width_type=q:w=1:g=${midG.toFixed(1)}`);
      }
      if (Math.abs(timbre) > 0.1) {
        filters.push(`equalizer=f=3600:width_type=q:w=1:g=${(timbre * 0.8).toFixed(1)}`);
        filters.push(`treble=g=${Math.max(-8, timbre * 0.65).toFixed(1)}:f=10500`);
      }
      if ((cfg.comp ?? 0.55) > 0.05) {
        filters.push(`acompressor=threshold=-20dB:ratio=${(1 + (cfg.comp ?? 0.55) * 4).toFixed(1)}`);
      }
      if (drv > 0.02) {
        filters.push(`asoftclip=type=tanh:threshold=${Math.max(0.15, 1 - drv * 0.78).toFixed(2)}`);
      }
      if (cfg.speed && Math.abs(cfg.speed - 1) > 0.01) {
        filters.push(`asetrate=${Math.round(ctx.sampleRate * cfg.speed)}`, `aresample=${ctx.sampleRate}`);
      }
      filters.push(...buildPitchFilters(pitch, ctx));
      if (cfg.reverb) filters.push(reverbFilterStr(cfg.reverb, 0.9));
      return { filters, hasTail: Boolean(cfg.reverb) };
    },
  };
}

// ---------- 5) Full 105+ Effects Catalog ----------

export const EFFECTS: EffectDefinition[] = [
  // ==================== ميكروفون (15) ====================
  {
    id: 'original',
    name: 'أصلي',
    category: 'ميكروفون',
    description: 'الصوت الخام بدون أي تعديل',
    kind: 'filter',
    params: [],
    toWebAudio: (_v, ctx) => createPassthrough(ctx),
    toFfmpeg: () => ({ filters: [] }),
  },
  makeMicPreset({
    id: 'studio-mic',
    name: 'ميكروفون استوديو',
    description: 'جودة تسجيل احترافية صافية ودافئة',
    badge: 'diamond',
    denoise: 0.35,
    clarity: 3.5,
    warmth: 2.5,
    comp: 0.6,
    proximity: 0.45,
    reverb: 0.12,
  }),
  makeMicPreset({
    id: 'bass-mic',
    name: 'ميكروفون جهير',
    description: 'امتلاء وعمق جهير قوي للحوار والبودكاست',
    denoise: 0.3,
    clarity: 2.0,
    warmth: 6.5,
    comp: 0.65,
    proximity: 0.7,
    hpHz: 65,
    reverb: 0.06,
  }),
  makeMicPreset({
    id: 'radio-mic',
    name: 'ميكروفون إذاعي',
    description: 'ضغط متماسك وحضور إذاعي كلاسيكي',
    denoise: 0.4,
    clarity: 4.5,
    warmth: 4.0,
    comp: 0.8,
    proximity: 0.6,
    drive: 0.06,
    loudnorm: true,
    reverb: 0.04,
  }),
  makeMicPreset({
    id: 'pro-podcast',
    name: 'بودكاست احترافي',
    description: 'عزل ضجيج وتوازن صوتي متكامل للمقابلات',
    badge: 'diamond',
    denoise: 0.5,
    clarity: 3.5,
    warmth: 3.0,
    comp: 0.72,
    proximity: 0.55,
    deess: 0.45,
    loudnorm: true,
    reverb: 0.05,
  }),
  makeMicPreset({
    id: 'news-anchor',
    name: 'مذيع أخبار',
    description: 'حضور صوتي حازم ونطق واضح ومباشر',
    denoise: 0.45,
    clarity: 5.0,
    warmth: 2.5,
    comp: 0.78,
    proximity: 0.4,
    hpHz: 95,
    gain: 1.08,
    loudnorm: true,
    reverb: 0.04,
  }),
  makeMicPreset({
    id: 'voiceover-pro',
    name: 'تعليق صوتي',
    description: 'عمق سينمائي ناعم للإعلانات والأفلام',
    badge: 'جديد',
    denoise: 0.4,
    clarity: 4.0,
    warmth: 4.5,
    comp: 0.68,
    proximity: 0.65,
    deess: 0.4,
    reverb: 0.1,
  }),
  makeMicPreset({
    id: 'clear-voice',
    name: 'صوت واضح',
    description: 'نقاء تام للكلام والشرح التعليمي',
    denoise: 0.45,
    clarity: 5.5,
    warmth: -1.5,
    comp: 0.58,
    proximity: 0.35,
    hpHz: 105,
    reverb: 0.02,
  }),
  makeMicPreset({
    id: 'warm-mic',
    name: 'ميكروفون دافئ',
    description: 'نعومة مريحة للأذن بدون حدة مزعجة',
    denoise: 0.3,
    clarity: 1.5,
    warmth: 5.5,
    comp: 0.5,
    proximity: 0.55,
    lpHz: 14500,
    reverb: 0.08,
  }),
  makeMicPreset({
    id: 'asmr-whisper',
    name: 'همس ASMR',
    description: 'التقاط أدق تفاصيل الهمس والقرب الحميم',
    badge: 'جديد',
    denoise: 0.25,
    clarity: 6.5,
    warmth: -3.5,
    comp: 0.75,
    proximity: 0.85,
    hpHz: 130,
    deess: 0.5,
    gain: 1.25,
    reverb: 0.04,
  }),
  makeMicPreset({
    id: 'lavalier-mic',
    name: 'ميكروفون ياقة',
    description: 'معادلة مخصصة لتعويض صوت ميكروفون الصدر',
    denoise: 0.5,
    clarity: 4.5,
    warmth: -2.0,
    comp: 0.62,
    proximity: 0.3,
    hpHz: 110,
    reverb: 0.03,
  }),
  makeMicPreset({
    id: 'condenser-mic',
    name: 'ميكروفون مكثّف',
    description: 'تفاصيل عالية وإشراق هوائي كاستوديوهات الغناء',
    badge: 'diamond',
    denoise: 0.25,
    clarity: 5.5,
    warmth: 2.0,
    comp: 0.55,
    proximity: 0.5,
    deess: 0.35,
    reverb: 0.14,
  }),
  makeMicPreset({
    id: 'promo-announcer',
    name: 'صوت الإعلان الضخم',
    description: 'ضخامة قوية وضغط عالٍ للإعلانات الحماسية',
    denoise: 0.35,
    clarity: 5.0,
    warmth: 7.5,
    comp: 0.9,
    proximity: 0.8,
    drive: 0.1,
    gain: 1.15,
    loudnorm: true,
    reverb: 0.12,
  }),
  makeMicPreset({
    id: 'reverent-recitation',
    name: 'تلاوة خاشعة',
    description: 'نقاء روحاني مع قاعة ناعمة ودفء هادئ',
    badge: 'diamond',
    denoise: 0.35,
    clarity: 3.5,
    warmth: 2.5,
    comp: 0.48,
    proximity: 0.4,
    reverb: 0.55,
  }),
  makeMicPreset({
    id: 'night-story',
    name: 'سرد ليلي',
    description: 'قريب وهادئ ومريح للاستماع الطويل',
    denoise: 0.5,
    clarity: 2.0,
    warmth: 4.5,
    comp: 0.55,
    proximity: 0.6,
    lpHz: 12500,
    reverb: 0.15,
  }),

  // ==================== صدى (17) ====================
  makeEchoPreset({
    id: 'mic-echo',
    name: 'صدى الميكروفون',
    description: 'صدى واضح وموزون للغناء والكلام',
    badge: 'diamond',
    mix: 0.48,
    delay: 0.32,
    repeat: 0.42,
    warmth: 6500,
    width: 0.3,
  }),
  makeEchoPreset({
    id: 'studio-echo',
    name: 'صدى الاستوديو',
    description: 'تكرارات نظيفة ومتوازنة لتسجيلات الاستوديو',
    mix: 0.38,
    delay: 0.25,
    repeat: 0.34,
    warmth: 7800,
    width: 0.45,
    reverbBoost: 0.25,
  }),
  makeEchoPreset({
    id: 'slapback',
    name: 'صدى سريع (سلاب باك)',
    description: 'ارتداد فوري متقارب للمقاطع السريعة',
    mix: 0.45,
    delay: 0.11,
    repeat: 0.14,
    warmth: 6000,
    width: 0.25,
  }),
  makeEchoPreset({
    id: 'triple-echo',
    name: 'صدى ثلاثي',
    description: 'ثلاثة ارتدادات واضحة ومتدرجة الشدة',
    mix: 0.55,
    delay: 0.28,
    repeat: 0.58,
    warmth: 6200,
    width: 0.5,
  }),
  makeEchoPreset({
    id: 'long-echo',
    name: 'صدى ممتد',
    description: 'صدى طويل الأمد يتلاشى ببطء',
    mix: 0.58,
    delay: 0.58,
    repeat: 0.68,
    warmth: 5000,
    width: 0.55,
    reverbBoost: 0.3,
  }),
  makeEchoPreset({
    id: 'canyon-echo',
    name: 'صدى الوادي',
    description: 'ارتداد جبلي بعيد بين المنحدرات',
    badge: 'diamond',
    mix: 0.65,
    delay: 0.68,
    repeat: 0.72,
    warmth: 4200,
    width: 0.75,
    reverbBoost: 0.45,
  }),
  makeEchoPreset({
    id: 'super-echo',
    name: 'صدى فائق',
    description: 'كثافة عالية وحضور غامر من الصدى',
    mix: 0.76,
    delay: 0.38,
    repeat: 0.74,
    warmth: 7000,
    width: 0.7,
    reverbBoost: 0.35,
  }),
  makeEchoPreset({
    id: 'extra-echo',
    name: 'صدى إضافي',
    description: 'طبقة صدى متكررة تعطي امتلاءً إضافياً',
    mix: 0.6,
    delay: 0.42,
    repeat: 0.55,
    warmth: 5800,
    width: 0.45,
  }),
  makeEchoPreset({
    id: 'echo-voice-1',
    name: 'صدى صوت I',
    description: 'توقيت متقارب ناعم يبرز نبرة الصوت',
    mix: 0.42,
    delay: 0.19,
    repeat: 0.36,
    warmth: 6800,
    width: 0.35,
  }),
  makeEchoPreset({
    id: 'echo-voice-2',
    name: 'صدى صوت II',
    description: 'توقيت أوسع وأعمق مع دفء واضح',
    mix: 0.52,
    delay: 0.36,
    repeat: 0.5,
    warmth: 5200,
    width: 0.6,
    reverbBoost: 0.25,
  }),
  makeEchoPreset({
    id: 'digital-echo',
    name: 'صدى رقمي',
    description: 'تكرارات حادة ودقيقة بنقاء رقمي كامل',
    mix: 0.5,
    delay: 0.3,
    repeat: 0.48,
    warmth: 11500,
    width: 0.55,
  }),
  makeEchoPreset({
    id: 'tape-echo',
    name: 'صدى شريط قديم',
    description: 'تكرارات دافئة متدرجة الخفوت بطابع الشريط',
    badge: 'جديد',
    mix: 0.54,
    delay: 0.34,
    repeat: 0.54,
    warmth: 3100,
    width: 0.4,
    chorusMix: 0.16,
  }),
  makeEchoPreset({
    id: 'distant-echo',
    name: 'صدى بعيد',
    description: 'ارتداد خافت قادم من مسافة بعيدة',
    mix: 0.46,
    delay: 0.74,
    repeat: 0.46,
    warmth: 2900,
    width: 0.65,
    reverbBoost: 0.4,
  }),
  makeEchoPreset({
    id: 'pingpong-echo',
    name: 'صدى بينغ بونغ',
    description: 'ارتداد متبادل يتنقل بين السماعة اليمنى واليسرى',
    badge: 'جديد',
    mix: 0.58,
    delay: 0.28,
    repeat: 0.58,
    warmth: 5800,
    width: 1.0,
    pingPong: true,
  }),
  makeEchoPreset({
    id: 'disco-echo',
    name: 'صدى ديسكو',
    description: 'إيقاع رنين سريع وحيوي لحفلات السبعينات',
    mix: 0.56,
    delay: 0.22,
    repeat: 0.56,
    warmth: 8800,
    width: 0.85,
    pingPong: true,
    chorusMix: 0.22,
  }),
  makeEchoPreset({
    id: 'dark-echo',
    name: 'صدى مظلم',
    description: 'تكرارات عميقة مكتومة بأجواء درامية',
    mix: 0.6,
    delay: 0.46,
    repeat: 0.62,
    warmth: 1900,
    width: 0.5,
    reverbBoost: 0.35,
  }),
  makeEchoPreset({
    id: 'deep-dub',
    name: 'ديب دَب',
    description: 'صدى متكرر وعميق بإيقاع ممدود',
    mix: 0.52,
    delay: 0.48,
    repeat: 0.64,
    warmth: 3400,
    width: 0.6,
    reverbBoost: 0.4,
  }),

  // ==================== قاعات (16) ====================
  makeHallPreset({
    id: 'big-house',
    name: 'المنزل الكبير',
    description: 'صدى غرفة واسعة دافئة بأثاث ناعم',
    size: 0.95,
    clarity: 1.5,
    wet: 0.42,
    bass: 1.5,
    echoMix: 0.24,
    echoDelay: 0.22,
    echoFb: 0.25,
  }),
  makeHallPreset({
    id: 'music-hall',
    name: 'قاعة الموسيقى',
    description: 'رحابة موسيقية فاخرة مع ثقل متوازن',
    badge: 'diamond',
    size: 1.15,
    clarity: 2.0,
    wet: 0.62,
    bass: 3.0,
    stereoWidth: 1.35,
  }),
  makeHallPreset({
    id: 'small-hall',
    name: 'قاعة صغيرة',
    description: 'تجاوب قريب وملموم للجلسات الصغيرة',
    size: 0.55,
    clarity: 2.5,
    wet: 0.34,
    bass: 0.5,
    stereoWidth: 1.1,
  }),
  makeHallPreset({
    id: 'church-hall',
    name: 'كنيسة',
    description: 'قبة حجرية عالية وصدى مهيب ممتد',
    size: 1.35,
    clarity: 2.0,
    wet: 0.76,
    bass: 2.0,
    echoMix: 0.32,
    echoDelay: 0.34,
    echoFb: 0.38,
    stereoWidth: 1.4,
  }),
  makeHallPreset({
    id: 'cathedral',
    name: 'كاتدرائية',
    description: 'امتداد سماوي ضخم وصدى مهيب طويل جداً',
    badge: 'diamond',
    size: 1.7,
    clarity: 1.5,
    wet: 0.88,
    bass: 3.5,
    lpHz: 9500,
    echoMix: 0.38,
    echoDelay: 0.42,
    echoFb: 0.48,
    stereoWidth: 1.5,
  }),
  makeHallPreset({
    id: 'bathroom',
    name: 'حمّام',
    description: 'انعكاسات بلاط حادة وسريعة ومتقاربة',
    size: 0.4,
    clarity: 4.5,
    wet: 0.58,
    bass: -1.5,
    hpHz: 140,
    lpHz: 14500,
    echoMix: 0.42,
    echoDelay: 0.08,
    echoFb: 0.42,
  }),
  makeHallPreset({
    id: 'tunnel',
    name: 'نفق',
    description: 'رنين معدني إسمنتي طويل ومجوف',
    size: 1.25,
    clarity: 1.0,
    wet: 0.74,
    bass: 4.0,
    lpHz: 7500,
    echoMix: 0.45,
    echoDelay: 0.24,
    echoFb: 0.52,
  }),
  makeHallPreset({
    id: 'stadium',
    name: 'ملعب',
    description: 'صدى مدرّج مفتوح واسع المسافات',
    size: 1.65,
    clarity: 2.5,
    wet: 0.68,
    bass: 3.0,
    echoMix: 0.5,
    echoDelay: 0.52,
    echoFb: 0.4,
    stereoWidth: 1.55,
  }),
  makeHallPreset({
    id: 'cave-deep',
    name: 'مغارة',
    description: 'صدى صخري بعيد ومظلم في الأعماق',
    size: 1.5,
    clarity: -1.5,
    wet: 0.84,
    bass: 4.5,
    lpHz: 5000,
    echoMix: 0.36,
    echoDelay: 0.48,
    echoFb: 0.5,
  }),
  makeHallPreset({
    id: 'forest',
    name: 'غابة',
    description: 'تشتت ناعم في الهواء الطلق بين الأشجار',
    badge: 'جديد',
    size: 1.1,
    clarity: 1.0,
    wet: 0.44,
    bass: -1.0,
    lpHz: 9000,
    echoMix: 0.34,
    echoDelay: 0.35,
    echoFb: 0.24,
    stereoWidth: 1.45,
  }),
  makeHallPreset({
    id: 'stage-live',
    name: 'مسرح',
    description: 'مسرح مفتوح وحيوية عالية أمام الجمهور',
    size: 1.0,
    clarity: 2.5,
    wet: 0.45,
    bass: 2.0,
    echoMix: 0.2,
    echoDelay: 0.16,
    echoFb: 0.22,
    stereoWidth: 1.25,
  }),
  makeHallPreset({
    id: 'cinema-hall',
    name: 'قاعة سينما',
    description: 'عمق سينمائي مبطّن وتوازن محيطي',
    size: 1.2,
    clarity: 2.0,
    wet: 0.52,
    bass: 5.5,
    lpHz: 11000,
    stereoWidth: 1.4,
  }),
  makeHallPreset({
    id: 'next-room',
    name: 'غرفة مجاورة',
    description: 'صوت خافت مسموع من خلف الجدار والباب',
    size: 0.65,
    clarity: -4.5,
    wet: 0.45,
    bass: 3.5,
    lpHz: 1250,
    stereoWidth: 0.7,
  }),
  makeHallPreset({
    id: 'elevator',
    name: 'مصعد',
    description: 'حيز معدني ضيق ورنين قريب محصور',
    size: 0.3,
    clarity: 3.0,
    wet: 0.48,
    bass: -2.0,
    hpHz: 160,
    lpHz: 6500,
    echoMix: 0.35,
    echoDelay: 0.055,
    echoFb: 0.38,
    stereoWidth: 0.85,
  }),
  makeHallPreset({
    id: 'mosque-echo',
    name: 'صدى المسجد',
    description: 'انعكاس معماري مهيب وواسع',
    badge: 'diamond',
    size: 1.35,
    clarity: 2.5,
    wet: 0.78,
    bass: 2.0,
    echoMix: 0.3,
    echoDelay: 0.44,
    echoFb: 0.42,
    stereoWidth: 1.35,
  }),
  makeHallPreset({
    id: 'chatterbox',
    name: 'ثرثار',
    description: 'تجاوب مكاني حيوي وسريع',
    size: 0.75,
    clarity: 3.0,
    wet: 0.4,
    bass: 0.0,
    echoMix: 0.45,
    echoDelay: 0.16,
    echoFb: 0.35,
  }),

  // ==================== أصوات مميزة (13) ====================
  makeSpecialVoicePreset({
    id: 'deep-clear-female',
    name: 'صوت أنثوي عميق وواضح',
    description: 'نعومة عميقة مع إشراق واضح بدون تغيّر السرعة',
    badge: 'جديد',
    pitch: -2.0,
    timbre: 3.5,
    band: 17000,
    drive: 0,
    hpHz: 85,
    comp: 0.55,
  }),
  makeSpecialVoicePreset({
    id: 'strong-male',
    name: 'صوت رجولي قوي',
    description: 'نبرة عميقة جازمة وحضور ضخم',
    pitch: -3.5,
    timbre: 5.0,
    band: 16000,
    drive: 0.08,
    hpHz: 65,
    midFreq: 260,
    midGain: 2.5,
    comp: 0.7,
  }),
  makeSpecialVoicePreset({
    id: 'elderly-voice',
    name: 'صوت عجوز',
    description: 'نبرة دافئة متزنة بطابع حكيم وهادئ',
    pitch: -1.5,
    timbre: -2.5,
    band: 5500,
    drive: 0.12,
    hpHz: 140,
    midFreq: 950,
    midGain: 3.0,
    comp: 0.65,
  }),
  makeSpecialVoicePreset({
    id: 'kid-playful',
    name: 'صوت طفل',
    description: 'نغمة عالية ومرحة وسريعة',
    pitch: 6.5,
    timbre: 4.0,
    band: 16500,
    drive: 0,
    hpHz: 130,
    speed: 1.08,
    comp: 0.45,
  }),
  makeSpecialVoicePreset({
    id: 'megaphone',
    name: 'مكبّر صوت',
    description: 'مكبّر صوت ميداني بحدة واضحة',
    pitch: 0,
    timbre: 6.5,
    band: 3800,
    drive: 0.32,
    hpHz: 390,
    midFreq: 1450,
    midGain: 5.5,
    comp: 0.8,
  }),
  makeSpecialVoicePreset({
    id: 'walkie-talkie',
    name: 'جهاز اتصال لاسلكي',
    description: 'صوت لاسلكي حاد مضغوط النطاق',
    pitch: 0,
    timbre: 5.0,
    band: 2900,
    drive: 0.28,
    hpHz: 480,
    midFreq: 1550,
    midGain: 6.0,
    comp: 0.85,
  }),
  makeSpecialVoicePreset({
    id: 'old-phone',
    name: 'هاتف قديم',
    description: 'سماعة هاتف أرضي كلاسيكية ضيقة التردد',
    pitch: 0,
    timbre: 3.0,
    band: 2800,
    drive: 0.18,
    hpHz: 380,
    midFreq: 1150,
    midGain: 5.0,
    comp: 0.72,
  }),
  makeSpecialVoicePreset({
    id: 'car-radio',
    name: 'راديو سيارة',
    description: 'صوت مذياع السيارة بدفء متوسط وانسيابية',
    pitch: 0,
    timbre: 2.0,
    band: 6200,
    drive: 0.1,
    hpHz: 150,
    midFreq: 900,
    midGain: 3.5,
    comp: 0.68,
    reverb: 0.12,
  }),
  makeSpecialVoicePreset({
    id: 'old-radio',
    name: 'راديو قديم',
    description: 'بث إذاعي عتيق بدفء خشبي وتشبع خفيف',
    pitch: 0,
    timbre: -1.5,
    band: 3900,
    drive: 0.22,
    hpHz: 260,
    midFreq: 1000,
    midGain: 6.5,
    comp: 0.75,
  }),
  makeSpecialVoicePreset({
    id: 'fm-broadcast',
    name: 'إذاعة FM',
    description: 'لمعة وضغط البث الإذاعي المحترف',
    pitch: 0,
    timbre: 4.0,
    band: 15000,
    drive: 0.06,
    hpHz: 90,
    comp: 0.85,
  }),
  makeSpecialVoicePreset({
    id: 'documentary',
    name: 'تعليق وثائقي',
    description: 'عمق سينمائي رصين للسرد الوثائقي',
    pitch: -1.5,
    timbre: 4.5,
    band: 16500,
    drive: 0.04,
    hpHz: 75,
    comp: 0.65,
    reverb: 0.14,
  }),
  makeSpecialVoicePreset({
    id: 'whisper',
    name: 'همس قريب',
    description: 'قريب ناعم وخفيف الهمس',
    pitch: 0.5,
    timbre: 6.0,
    band: 16500,
    drive: 0,
    hpHz: 150,
    comp: 0.65,
  }),
  makeSpecialVoicePreset({
    id: 'high-bright',
    name: 'صوت حاد',
    description: 'رفع الطبقة الصوتية بخفّة وإشراق',
    pitch: 5.0,
    timbre: 4.5,
    band: 17500,
    drive: 0,
    hpHz: 110,
    comp: 0.45,
  }),

  // ==================== موسيقى (14) ====================
  {
    id: 'studio-singer',
    name: 'مغني الاستوديو',
    category: 'موسيقى',
    description: 'إشراق غنائي مصقول مع صدى قاعة ناعم وتنعيم الصفير',
    badge: 'diamond',
    kind: 'filter',
    params: [
      p('shine', 'لمعة الغناء', 0, 8, 0.5, 4.5, 'dB'),
      p('deess', 'إزالة الصفير', 0, 1, 0.01, 0.45, '%'),
      p('hall', 'صدى الاستوديو', 0, 0.8, 0.01, 0.34, '%'),
      p('width', 'اتساع ستيريو', 0.8, 1.8, 0.05, 1.25, 'x'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 85,
      bass: () => 2.5,
      presence: (v) => v.shine ?? 4.5,
      air: (v) => (v.shine ?? 4.5) * 0.85,
      deess: (v) => v.deess ?? 0.45,
      comp: () => 0.68,
      reverb: (v) => v.hall ?? 0.34,
      reverbSize: () => 0.85,
      echo: () => ({ mix: 0.18, delay: 0.24, fb: 0.25, toneHz: 6000 }),
      stereoWidth: (v) => v.width ?? 1.25,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=85',
        'bass=g=2.5:f=100',
        `equalizer=f=3600:width_type=q:w=1:g=${(v.shine ?? 4.5).toFixed(1)}`,
        `treble=g=${((v.shine ?? 4.5) * 0.85).toFixed(1)}:f=12000`,
        `deesser=i=${(v.deess ?? 0.45).toFixed(2)}:m=0.55:f=0.55:s=o`,
        'acompressor=threshold=-20dB:ratio=4',
        echoFilterStr(0.18, 0.24, 0.25),
        reverbFilterStr(v.hall ?? 0.34, 0.85),
        `extrastereo=m=${(v.width ?? 1.25).toFixed(2)}:c=1`,
      ].filter(Boolean),
      hasTail: true,
    }),
  },
  {
    id: 'tape-warmth',
    name: 'دفء الشريط',
    category: 'موسيقى',
    description: 'تشبع شريطي دافئ يلطّف الحدة الرقمية',
    kind: 'filter',
    params: [
      p('warmth', 'دفء الشريط', 0, 10, 0.5, 4.5, 'dB'),
      p('drive', 'تشبع ناعم', 0, 0.5, 0.01, 0.18, '%'),
      p('tone', 'نعومة الأعلى', 5500, 15000, 250, 9500, 'Hz'),
    ],
    toWebAudio: createRichWebAudio({
      lp: (v) => v.tone ?? 9500,
      bass: (v) => v.warmth ?? 4.5,
      air: () => -3.5,
      drive: (v) => v.drive ?? 0.18,
      comp: () => 0.45,
      chorus: () => ({ mix: 0.12, rate: 0.45 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        `bass=g=${(v.warmth ?? 4.5).toFixed(1)}:f=105`,
        'treble=g=-3.5:f=10000',
        `lowpass=f=${Math.round(v.tone ?? 9500)}`,
        `asoftclip=type=tanh:threshold=${Math.max(0.3, 1 - (v.drive ?? 0.18) * 0.75).toFixed(2)}`,
        'acompressor=threshold=-22dB:ratio=2.8',
      ],
    }),
  },
  {
    id: 'vinyl-old',
    name: 'فينيل قديم',
    category: 'موسيقى',
    description: 'نغمة أسطوانات الفينيل الدافئة الكلاسيكية',
    kind: 'filter',
    params: [
      p('band', 'عرض النطاق', 3000, 11000, 200, 5800, 'Hz'),
      p('drive', 'تشويه', 0, 0.6, 0.01, 0.24, '%'),
      p('warmth', 'دفء', 0, 8, 0.5, 3.5, 'dB'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 75,
      lp: (v) => v.band ?? 5800,
      bass: (v) => v.warmth ?? 3.5,
      air: () => -6,
      drive: (v) => v.drive ?? 0.24,
      reverb: () => 0.14,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=75',
        `lowpass=f=${Math.round(v.band ?? 5800)}`,
        `bass=g=${(v.warmth ?? 3.5).toFixed(1)}:f=105`,
        'treble=g=-6:f=10000',
        `asoftclip=type=tanh:threshold=${Math.max(0.25, 1 - (v.drive ?? 0.24) * 0.75).toFixed(2)}`,
        reverbFilterStr(0.14, 0.7),
      ],
      hasTail: true,
    }),
  },
  {
    id: 'nightclub',
    name: 'نادي ليلي',
    category: 'موسيقى',
    description: 'جهير راقص قوي وضغط حاد بنبض الحفلات',
    badge: 'جديد',
    kind: 'filter',
    params: [
      p('bass', 'ضرب الجهير', 0, 12, 0.5, 8.0, 'dB'),
      p('punch', 'قوة الإيقاع', 0, 1, 0.01, 0.78, '%'),
      p('club', 'صدى النادي', 0, 0.8, 0.01, 0.36, '%'),
    ],
    toWebAudio: createRichWebAudio({
      bass: (v) => v.bass ?? 8.0,
      mid: () => -2.5,
      presence: () => 3.5,
      air: () => 3.5,
      comp: (v) => v.punch ?? 0.78,
      reverb: (v) => v.club ?? 0.36,
      reverbSize: () => 0.75,
      stereoWidth: () => 1.45,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `bass=g=${(v.bass ?? 8.0).toFixed(1)}:f=80`,
        'equalizer=f=900:width_type=q:w=1:g=-2.5',
        'equalizer=f=3600:width_type=q:w=1:g=3.5',
        'treble=g=3.5:f=12000',
        `acompressor=threshold=-18dB:ratio=${(1 + (v.punch ?? 0.78) * 5).toFixed(1)}`,
        reverbFilterStr(v.club ?? 0.36, 0.75),
        'extrastereo=m=1.45:c=1',
      ],
      hasTail: true,
    }),
  },
  {
    id: 'power-amp',
    name: 'مضخّم قوي',
    category: 'موسيقى',
    description: 'رفع طاقة الصوت بالكامل مع تشبع وضغط قوي',
    kind: 'filter',
    params: [
      p('power', 'قوة التضخيم', 0.8, 1.8, 0.05, 1.3, 'x'),
      p('drive', 'حرارة المضخم', 0, 0.6, 0.01, 0.22, '%'),
      p('bass', 'عمق', 0, 10, 0.5, 4.5, 'dB'),
    ],
    toWebAudio: createRichWebAudio({
      bass: (v) => v.bass ?? 4.5,
      presence: () => 3.0,
      comp: () => 0.8,
      drive: (v) => v.drive ?? 0.22,
      gain: (v) => v.power ?? 1.3,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `bass=g=${(v.bass ?? 4.5).toFixed(1)}:f=95`,
        'equalizer=f=3400:width_type=q:w=1:g=3.0',
        'acompressor=threshold=-18dB:ratio=5',
        `asoftclip=type=tanh:threshold=${Math.max(0.25, 1 - (v.drive ?? 0.22) * 0.75).toFixed(2)}`,
        `volume=${(v.power ?? 1.3).toFixed(2)}`,
      ],
    }),
  },
  {
    id: 'bass-boost',
    name: 'جهير عميق',
    category: 'موسيقى',
    description: 'تضخيم نقي للترددات المنخفضة',
    kind: 'filter',
    params: [
      p('power', 'قوة الجهير', 0, 12, 0.5, 8, 'dB'),
      p('body', 'امتلاء', 0, 8, 0.5, 4, 'dB'),
      p('tight', 'تماسك', 0, 1, 0.01, 0.5, '%'),
    ],
    toWebAudio: createRichWebAudio({
      bass: (v) => v.power ?? 8,
      mid: (v) => (v.body ?? 4) * 0.5,
      comp: (v) => v.tight ?? 0.5,
      gain: () => 0.92,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `bass=g=${(v.power ?? 8).toFixed(1)}:f=75`,
        `equalizer=f=200:width_type=q:w=1:g=${((v.body ?? 4) * 0.5).toFixed(1)}`,
        (v.tight ?? 0.5) > 0.05
          ? `acompressor=threshold=-20dB:ratio=${(1 + (v.tight ?? 0.5) * 4).toFixed(1)}`
          : '',
        'volume=0.92',
      ].filter(Boolean),
    }),
  },
  {
    id: 'wide-stereo',
    name: 'عرض ستيريو واسع',
    category: 'موسيقى',
    description: 'توسيع حقيقي للمجال الصوتي بين السماعتين',
    badge: 'جديد',
    kind: 'filter',
    params: [
      p('width', 'اتساع ستيريو', 0.5, 2.4, 0.05, 1.85, 'x'),
      p('air', 'إشراق الجانبين', 0, 8, 0.5, 3.0, 'dB'),
      p('space', 'عمق خفيف', 0, 0.6, 0.01, 0.2, '%'),
    ],
    toWebAudio: createRichWebAudio({
      stereoWidth: (v) => v.width ?? 1.85,
      air: (v) => v.air ?? 3.0,
      reverb: (v) => v.space ?? 0.2,
      reverbSize: () => 0.9,
    }),
    toFfmpeg: (v) => ({
      filters: [
        `treble=g=${(v.air ?? 3.0).toFixed(1)}:f=11000`,
        reverbFilterStr(v.space ?? 0.2, 0.9),
        `extrastereo=m=${(v.width ?? 1.85).toFixed(2)}:c=1`,
      ].filter(Boolean),
      hasTail: (v.space ?? 0.2) > 0.03,
    }),
  },
  {
    id: 'electric-guitar',
    name: 'غيتار كهربائي',
    category: 'موسيقى',
    description: 'تشويه قوي وحضور روك حاد',
    kind: 'filter',
    params: [
      p('drive', 'تشويه', 0.1, 1, 0.01, 0.58, '%'),
      p('tone', 'نغمة', 2500, 16000, 200, 7500, 'Hz'),
      p('level', 'مستوى', 0.3, 1.4, 0.05, 0.85, '%'),
    ],
    toWebAudio: createRichWebAudio({
      drive: (v) => v.drive ?? 0.58,
      lp: (v) => v.tone ?? 7500,
      bass: () => 3,
      mid: () => 2.5,
      gain: (v) => v.level ?? 0.85,
    }),
    toFfmpeg: (v) => {
      const drv = v.drive ?? 0.58;
      return {
        filters: [
          'bass=g=3:f=100',
          'equalizer=f=950:width_type=q:w=1:g=2.5',
          `asoftclip=type=tanh:threshold=${Math.max(0.1, 1 - drv * 0.82).toFixed(2)}:output=${(1 + drv * 0.4).toFixed(2)}`,
          `lowpass=f=${Math.round(v.tone ?? 7500)}`,
          `volume=${(v.level ?? 0.85).toFixed(2)}`,
        ],
      };
    },
  },
  {
    id: 'dreamy',
    name: 'حالِم',
    category: 'موسيقى',
    description: 'غيمة صوتية ناعمة مع كورس وصدى متلألئ',
    kind: 'filter',
    params: [
      p('dream', 'تأثير الحلم', 0, 1, 0.01, 0.72, '%'),
      p('shimmer', 'بريق ناعم', 0, 1, 0.01, 0.45, '%'),
      p('warmth', 'دفء', 3000, 14000, 250, 7500, 'Hz'),
    ],
    toWebAudio: createRichWebAudio({
      lp: (v) => v.warmth ?? 7500,
      chorus: (v) => ({ mix: (v.shimmer ?? 0.45) * 0.85, rate: 0.75 }),
      reverb: (v) => v.dream ?? 0.72,
      reverbSize: () => 1.4,
      echo: (v) => ({ mix: (v.dream ?? 0.72) * 0.38, delay: 0.38, fb: 0.44, toneHz: 4800 }),
      stereoWidth: () => 1.5,
    }),
    toFfmpeg: (v) => {
      const dr = v.dream ?? 0.72;
      const sh = v.shimmer ?? 0.45;
      return {
        filters: [
          `lowpass=f=${Math.round(v.warmth ?? 7500)}`,
          `chorus=0.55:${(0.35 + sh * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:0.75|1.1`,
          echoFilterStr(dr * 0.38, 0.38, 0.44),
          reverbFilterStr(dr, 1.4),
          'extrastereo=m=1.50:c=1',
        ].filter(Boolean),
        hasTail: true,
      };
    },
  },
  {
    id: 'nostalgia',
    name: 'ذكريات الماضي',
    category: 'موسيقى',
    description: 'حنين شاعري بنعومة قديمة وصدى خافت',
    kind: 'filter',
    params: [
      p('fade', 'نعومة الذكرى', 2500, 11000, 250, 5200, 'Hz'),
      p('warmth', 'دفء الشريط', 0, 0.45, 0.01, 0.16, '%'),
      p('space', 'صدى خافت', 0, 0.85, 0.01, 0.48, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 120,
      lp: (v) => v.fade ?? 5200,
      bass: () => 2.5,
      air: () => -5,
      drive: (v) => v.warmth ?? 0.16,
      chorus: () => ({ mix: 0.2, rate: 0.5 }),
      reverb: (v) => v.space ?? 0.48,
      reverbSize: () => 1.15,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=120',
        `lowpass=f=${Math.round(v.fade ?? 5200)}`,
        'bass=g=2.5:f=105',
        'treble=g=-5:f=10000',
        `asoftclip=type=tanh:threshold=${Math.max(0.3, 1 - (v.warmth ?? 0.16) * 0.7).toFixed(2)}`,
        'chorus=0.55:0.42:35|52:0.4|0.3:0.25|0.35:0.5|0.7',
        reverbFilterStr(v.space ?? 0.48, 1.15),
      ],
      hasTail: true,
    }),
  },
  {
    id: 'shilat-epic',
    name: 'شيلات وحماس',
    category: 'موسيقى',
    description: 'حضور قوي واتساع مع صدى متوازن',
    badge: 'جديد',
    kind: 'filter',
    params: [
      p('bass', 'قوة الجهير', 0, 10, 0.5, 5, 'dB'),
      p('wide', 'اتساع الصوت', 0, 1, 0.01, 0.25, '%'),
      p('echo', 'صدى الحفل', 0, 1, 0.01, 0.45, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 80,
      bass: (v) => v.bass ?? 5,
      presence: () => 4,
      air: () => 3,
      comp: () => 0.65,
      chorus: (v) => ({ mix: v.wide ?? 0.25, rate: 1.0 }),
      echo: (v) => ({ mix: (v.echo ?? 0.45) * 0.6, delay: 0.28, fb: 0.36 }),
      reverb: (v) => (v.echo ?? 0.45) * 0.9,
      stereoWidth: (v) => 1 + (v.wide ?? 0.25) * 0.6,
    }),
    toFfmpeg: (v) => {
      const wide = v.wide ?? 0.25;
      const ec = v.echo ?? 0.45;
      return {
        filters: [
          'highpass=f=80',
          `bass=g=${(v.bass ?? 5).toFixed(1)}:f=90`,
          'equalizer=f=3600:width_type=q:w=1:g=4',
          'treble=g=3:f=12000',
          'acompressor=threshold=-20dB:ratio=4',
          wide > 0.02 ? `chorus=0.55:${(0.35 + wide * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:1|1.4` : '',
          echoFilterStr(ec * 0.6, 0.28, 0.36),
          reverbFilterStr(ec * 0.9, 1.05),
          `extrastereo=m=${(1 + wide * 0.6).toFixed(2)}:c=1`,
        ].filter(Boolean),
        hasTail: ec > 0,
      };
    },
  },
  {
    id: 'spiritual-nasheed',
    name: 'نشيد روحاني',
    category: 'موسيقى',
    description: 'طبقات ناعمة وعمق صوتي متسع',
    kind: 'filter',
    params: [
      p('layers', 'طبقات الصوت', 0, 1, 0.01, 0.32, '%'),
      p('hall', 'حجم القاعة', 0, 1, 0.01, 0.6, '%'),
      p('shine', 'إشراق', 0, 8, 0.5, 3.5, 'dB'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 85,
      bass: () => 2.5,
      presence: () => 3,
      air: (v) => v.shine ?? 3.5,
      comp: () => 0.5,
      chorus: (v) => ({ mix: v.layers ?? 0.32, rate: 0.9 }),
      reverb: (v) => v.hall ?? 0.6,
      echo: () => ({ mix: 0.2, delay: 0.38, fb: 0.32 }),
    }),
    toFfmpeg: (v) => {
      const ly = v.layers ?? 0.32;
      const hl = v.hall ?? 0.6;
      return {
        filters: [
          'highpass=f=85',
          'bass=g=2.5:f=100',
          'equalizer=f=3400:width_type=q:w=1:g=3',
          `treble=g=${(v.shine ?? 3.5).toFixed(1)}:f=11000`,
          'acompressor=threshold=-22dB:ratio=3.5',
          ly > 0.02 ? `chorus=0.55:${(0.35 + ly * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:0.9|1.3` : '',
          echoFilterStr(0.2, 0.38, 0.32),
          reverbFilterStr(hl, 1.1),
        ].filter(Boolean),
        hasTail: true,
      };
    },
  },
  {
    id: 'live-concert',
    name: 'حفلة جماهيرية',
    category: 'موسيقى',
    description: 'طاقة مدرّج كبير وإشراق حي',
    kind: 'filter',
    params: [
      p('bass', 'طاقة الجهير', 0, 10, 0.5, 5.5, 'dB'),
      p('stadium', 'اتساع المدرّج', 0, 1, 0.01, 0.62, '%'),
      p('shine', 'لمعة', 0, 8, 0.5, 4, 'dB'),
    ],
    toWebAudio: createRichWebAudio({
      bass: (v) => v.bass ?? 5.5,
      presence: (v) => v.shine ?? 4,
      air: (v) => v.shine ?? 4,
      chorus: () => ({ mix: 0.24, rate: 1.0 }),
      reverb: (v) => v.stadium ?? 0.62,
      echo: () => ({ mix: 0.22, delay: 0.26, fb: 0.28 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        `bass=g=${(v.bass ?? 5.5).toFixed(1)}:f=90`,
        `equalizer=f=3600:width_type=q:w=1:g=${(v.shine ?? 4).toFixed(1)}`,
        `treble=g=${(v.shine ?? 4).toFixed(1)}:f=12000`,
        'chorus=0.55:0.48:35|52:0.4|0.3:0.25|0.35:1|1.3',
        echoFilterStr(0.22, 0.26, 0.28),
        reverbFilterStr(v.stadium ?? 0.62, 1.25),
      ].filter(Boolean),
      hasTail: true,
    }),
  },
  {
    id: 'pop-vocal',
    name: 'غناء بوب',
    category: 'موسيقى',
    description: 'لمعة عصرية واضحة للأغاني',
    badge: 'جديد',
    kind: 'filter',
    params: [
      p('shine', 'لمعة الصوت', 0, 8, 0.5, 4.5, 'dB'),
      p('wide', 'اتساع', 0, 0.7, 0.01, 0.24, '%'),
      p('echo', 'صدى خفيف', 0, 0.6, 0.01, 0.24, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 90,
      bass: () => 3,
      mid: () => -1.5,
      presence: (v) => v.shine ?? 4.5,
      air: (v) => v.shine ?? 4.5,
      comp: () => 0.65,
      chorus: (v) => ({ mix: v.wide ?? 0.24, rate: 1.0 }),
      reverb: () => 0.3,
      echo: (v) => ({ mix: v.echo ?? 0.24, delay: 0.22, fb: 0.24 }),
    }),
    toFfmpeg: (v) => {
      const sh = v.shine ?? 4.5;
      const wd = v.wide ?? 0.24;
      const ec = v.echo ?? 0.24;
      return {
        filters: [
          'highpass=f=90',
          'bass=g=3:f=100',
          'equalizer=f=910:width_type=q:w=1:g=-1.5',
          `equalizer=f=3600:width_type=q:w=1:g=${sh.toFixed(1)}`,
          `treble=g=${sh.toFixed(1)}:f=12000`,
          'acompressor=threshold=-20dB:ratio=4',
          wd > 0.02 ? `chorus=0.55:${(0.35 + wd * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:1|1.4` : '',
          echoFilterStr(ec, 0.22, 0.24),
          reverbFilterStr(0.3, 0.95),
        ].filter(Boolean),
        hasTail: true,
      };
    },
  },

  // ==================== أصوات الشخصيات (9) ====================
  {
    id: 'robot',
    name: 'روبوت',
    category: 'أصوات الشخصيات',
    description: 'صوت آلي معدني مستقبلي',
    kind: 'filter',
    params: [
      p('freq', 'نغمة الروبوت', 25, 300, 1, 70, 'Hz'),
      p('edge', 'حدّة', 0, 1, 0.01, 0.35, '%'),
      p('mix', 'قوة التأثير', 0, 1, 0.01, 0.75, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 110,
      comp: () => 0.6,
      drive: (v) => (v.edge ?? 0.35) * 0.55,
      robot: (v) => ({ mix: v.mix ?? 0.75, freq: v.freq ?? 70 }),
    }),
    toFfmpeg: (v) => {
      const filters: string[] = ['highpass=f=110', 'acompressor=threshold=-22dB:ratio=4'];
      const edge = v.edge ?? 0.35;
      if (edge > 0.05) filters.push(`asoftclip=type=tanh:threshold=${Math.max(0.2, 1 - edge * 0.7).toFixed(2)}`);
      return {
        filters,
        robot: { mix: v.mix ?? 0.75, freq: v.freq ?? 70 },
      };
    },
  },
  {
    id: 'metal-robot',
    name: 'روبوت معدني',
    category: 'أصوات الشخصيات',
    description: 'رنين معدني مزدوج مع فلانجر آلي قاسٍ',
    badge: 'جديد',
    kind: 'filter',
    params: [
      p('freq', 'نغمة المعدن', 60, 420, 5, 145, 'Hz'),
      p('metal', 'رنين معدني', 0, 1, 0.01, 0.72, '%'),
      p('mix', 'قوة التأثير', 0, 1, 0.01, 0.85, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 140,
      mid: () => 6,
      midFreq: () => 1700,
      flange: (v) => ({ mix: v.metal ?? 0.72, rate: 1.8, depthMs: 2.2 }),
      robot: (v) => ({ mix: v.mix ?? 0.85, freq: v.freq ?? 145 }),
      drive: () => 0.25,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=140',
        'equalizer=f=1700:width_type=q:w=1.2:g=6',
        `flanger=delay=1.5:depth=2.2:regen=${Math.round((v.metal ?? 0.72) * 70)}:width=60:speed=1.8`,
        'asoftclip=type=tanh:threshold=0.75',
      ],
      robot: { mix: v.mix ?? 0.85, freq: v.freq ?? 145 },
    }),
  },
  {
    id: 'alien-space',
    name: 'فضائي',
    category: 'أصوات الشخصيات',
    description: 'رنين فضائي وتموّج غريب من مجرة بعيدة',
    badge: 'جديد',
    kind: 'filter',
    params: [
      p('wave', 'تموّج فضائي', 0, 1, 0.01, 0.75, '%'),
      p('freq', 'رنين آلي', 80, 380, 5, 220, 'Hz'),
      p('space', 'صدى الفضاء', 0, 1, 0.01, 0.45, '%'),
    ],
    toWebAudio: createRichWebAudio({
      flange: (v) => ({ mix: v.wave ?? 0.75, rate: 0.9, depthMs: 5 }),
      robot: (v) => ({ mix: 0.38, freq: v.freq ?? 220 }),
      reverb: (v) => v.space ?? 0.45,
    }),
    toFfmpeg: (v) => {
      const wv = v.wave ?? 0.75;
      const sp = v.space ?? 0.45;
      return {
        filters: [
          `flanger=delay=2:depth=5:regen=${Math.round(wv * 65)}:width=75:speed=0.9`,
          reverbFilterStr(sp, 1.2),
        ].filter(Boolean),
        robot: { mix: 0.38, freq: v.freq ?? 220 },
        hasTail: sp > 0.05,
      };
    },
  },
  {
    id: 'ghost',
    name: 'شبح',
    category: 'أصوات الشخصيات',
    description: 'همس مخيف بصدى بارد واهتزاز غامض',
    kind: 'filter',
    params: [
      p('haunt', 'رهبة الشبح', 0, 1, 0.01, 0.78, '%'),
      p('pitch', 'برودة النغمة', -6, 6, 0.5, -2.5, 'نغمة'),
      p('shiver', 'ارتجاف', 0, 1, 0.01, 0.45, '%'),
    ],
    getPlaybackFactor: (v) => ({ speed: 0.95, pitchSemitones: v.pitch ?? -2.5 }),
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: 0.95, pitchSemitones: v.pitch ?? -2.5 }),
      hp: () => 220,
      lp: () => 4600,
      trem: (v) => ({ depth: (v.shiver ?? 0.45) * 0.7, rate: 4.8 }),
      chorus: () => ({ mix: 0.4, rate: 0.6 }),
      reverb: (v) => v.haunt ?? 0.78,
      reverbSize: () => 1.6,
      echo: (v) => ({ mix: (v.haunt ?? 0.78) * 0.45, delay: 0.42, fb: 0.5, toneHz: 2600 }),
    }),
    toFfmpeg: (v, ctx) => {
      const hn = v.haunt ?? 0.78;
      const sh = v.shiver ?? 0.45;
      return {
        filters: [
          'highpass=f=220',
          'lowpass=f=4600',
          `asetrate=${Math.round(ctx.sampleRate * 0.95)},aresample=${ctx.sampleRate}`,
          ...buildPitchFilters(v.pitch ?? -2.5, ctx),
          `tremolo=f=4.80:d=${(sh * 0.7).toFixed(2)}`,
          'chorus=0.55:0.48:35|52:0.4|0.3:0.25|0.35:0.6|0.9',
          echoFilterStr(hn * 0.45, 0.42, 0.5),
          reverbFilterStr(hn, 1.6),
        ],
        hasTail: true,
      };
    },
  },
  {
    id: 'giant',
    name: 'عملاق',
    category: 'أصوات الشخصيات',
    description: 'ضخامة أسطورية بطيئة وبعمق أرضي هائل',
    kind: 'filter',
    params: [
      p('pitch', 'ضخامة النغمة', -12, -3, 0.5, -8.5, 'نغمة'),
      p('bass', 'ثقل جسدي', 0, 12, 0.5, 9, 'dB'),
      p('slow', 'بطء الحركة', 0.75, 1, 0.01, 0.9, 'x'),
    ],
    getPlaybackFactor: (v) => ({ speed: v.slow ?? 0.9, pitchSemitones: v.pitch ?? -8.5 }),
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: v.slow ?? 0.9, pitchSemitones: v.pitch ?? -8.5 }),
      bass: (v) => v.bass ?? 9,
      lp: () => 5200,
      comp: () => 0.7,
      reverb: () => 0.42,
      reverbSize: () => 1.4,
    }),
    toFfmpeg: (v, ctx) => {
      const sl = v.slow ?? 0.9;
      return {
        filters: [
          `bass=g=${(v.bass ?? 9).toFixed(1)}:f=85`,
          'lowpass=f=5200',
          'acompressor=threshold=-20dB:ratio=4',
          Math.abs(sl - 1) > 0.01 ? `asetrate=${Math.round(ctx.sampleRate * sl)},aresample=${ctx.sampleRate}` : '',
          ...buildPitchFilters(v.pitch ?? -8.5, ctx),
          reverbFilterStr(0.42, 1.4),
        ].filter(Boolean),
        hasTail: true,
      };
    },
  },
  {
    id: 'chipmunk',
    name: 'سنجاب',
    category: 'أصوات الشخصيات',
    description: 'نبرة سريعة وحادة ومضحكة جداً',
    kind: 'filter',
    params: [
      p('pitch', 'ارتفاع النغمة', 4, 14, 0.5, 9.5, 'نغمة'),
      p('speed', 'سرعة الكلام', 1, 1.45, 0.02, 1.18, 'x'),
      p('bright', 'إشراق', 0, 8, 0.5, 4, 'dB'),
    ],
    getPlaybackFactor: (v) => ({ speed: v.speed ?? 1.18, pitchSemitones: v.pitch ?? 9.5 }),
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: v.speed ?? 1.18, pitchSemitones: v.pitch ?? 9.5 }),
      hp: () => 180,
      bass: () => -7,
      presence: (v) => v.bright ?? 4,
    }),
    toFfmpeg: (v, ctx) => {
      const spd = v.speed ?? 1.18;
      return {
        filters: [
          'highpass=f=180',
          'bass=g=-7:f=100',
          `equalizer=f=3600:width_type=q:w=1:g=${(v.bright ?? 4).toFixed(1)}`,
          Math.abs(spd - 1) > 0.01 ? `asetrate=${Math.round(ctx.sampleRate * spd)},aresample=${ctx.sampleRate}` : '',
          ...buildPitchFilters(v.pitch ?? 9.5, ctx),
        ].filter(Boolean),
      };
    },
  },
  {
    id: 'demon-monster',
    name: 'شيطان',
    category: 'أصوات الشخصيات',
    description: 'صوت خشن وثقيل ومهيب من الأعماق',
    kind: 'filter',
    params: [
      p('pitch', 'عمق مخيف', -12, -2, 0.5, -7, 'نغمة'),
      p('grit', 'خشونة', 0, 0.8, 0.01, 0.42, '%'),
      p('dark', 'صدى مظلم', 0, 1, 0.01, 0.45, '%'),
    ],
    getPlaybackFactor: (v) => ({ speed: 1, pitchSemitones: v.pitch ?? -7 }),
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: 1, pitchSemitones: v.pitch ?? -7 }),
      bass: () => 9,
      drive: (v) => v.grit ?? 0.42,
      reverb: (v) => v.dark ?? 0.45,
      reverbTone: () => 3400,
    }),
    toFfmpeg: (v, ctx) => {
      const grit = v.grit ?? 0.42;
      const dark = v.dark ?? 0.45;
      return {
        filters: [
          'bass=g=9:f=95',
          ...buildPitchFilters(v.pitch ?? -7, ctx),
          grit > 0.02 ? `asoftclip=type=tanh:threshold=${Math.max(0.15, 1 - grit * 0.8).toFixed(2)}` : '',
          reverbFilterStr(dark, 1.15),
        ].filter(Boolean),
        hasTail: dark > 0.05,
      };
    },
  },
  {
    id: 'deep-male',
    name: 'صوت رخيم',
    category: 'أصوات الشخصيات',
    description: 'ثقل وعمق درامي فخم',
    kind: 'filter',
    params: [
      p('pitch', 'ثقل النغمة', -10, 0, 0.5, -4, 'نغمة'),
      p('bass', 'عمق الجهير', 0, 12, 0.5, 7, 'dB'),
      p('warmth', 'دفء', -4, 6, 0.5, 2, 'dB'),
    ],
    getPlaybackFactor: (v) => ({ speed: 1, pitchSemitones: v.pitch ?? -4 }),
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: 1, pitchSemitones: v.pitch ?? -4 }),
      bass: (v) => v.bass ?? 7,
      mid: (v) => v.warmth ?? 2,
      air: () => -3,
    }),
    toFfmpeg: (v, ctx) => ({
      filters: [
        `bass=g=${(v.bass ?? 7).toFixed(1)}:f=95`,
        `equalizer=f=350:width_type=q:w=1:g=${(v.warmth ?? 2).toFixed(1)}`,
        'treble=g=-3:f=11000',
        ...buildPitchFilters(v.pitch ?? -4, ctx),
      ],
    }),
  },
  {
    id: 'cyborg',
    name: 'سايبورغ آلي',
    category: 'أصوات الشخصيات',
    description: 'هجين بشري وآلي بلمسة رقمية مجزأة',
    badge: 'جديد',
    kind: 'filter',
    params: [
      p('bits', 'تقطيع رقمي', 3, 10, 0.5, 5, 'بت'),
      p('freq', 'رنين آلي', 35, 220, 5, 85, 'Hz'),
      p('mix', 'قوة التأثير', 0, 1, 0.01, 0.65, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 120,
      crush: (v) => ({ bits: v.bits ?? 5, mix: (v.mix ?? 0.65) * 0.75, toneHz: 6800 }),
      robot: (v) => ({ mix: (v.mix ?? 0.65) * 0.7, freq: v.freq ?? 85 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=120',
        `acrusher=bits=${(v.bits ?? 5).toFixed(1)}:samples=3:mix=${((v.mix ?? 0.65) * 0.75).toFixed(2)}:mode=lin`,
      ],
      robot: { mix: (v.mix ?? 0.65) * 0.7, freq: v.freq ?? 85 },
    }),
  },

  // ==================== إبداعي (11) ====================
  {
    id: 'underwater',
    name: 'تحت الماء',
    category: 'إبداعي',
    description: 'مكتوم ومتموّج كالأعماق البحرية',
    kind: 'filter',
    params: [
      p('depth', 'عمق الماء', 0, 1, 0.01, 0.55, '%'),
      p('wave', 'تموّج', 0, 1, 0.01, 0.7, '%'),
      p('muffle', 'كتامة', 300, 3000, 50, 850, 'Hz'),
    ],
    toWebAudio: createRichWebAudio({
      lp: (v) => v.muffle ?? 850,
      chorus: (v) => ({ mix: v.wave ?? 0.7, rate: 0.8 + (v.wave ?? 0.7) * 1.2 }),
      reverb: (v) => (v.depth ?? 0.55) * 0.65,
      bass: (v) => (v.depth ?? 0.55) * 6,
    }),
    toFfmpeg: (v) => {
      const depth = v.depth ?? 0.55;
      const wave = v.wave ?? 0.7;
      const filters: string[] = [
        `bass=g=${(depth * 5).toFixed(1)}:f=110`,
        `lowpass=f=${Math.round(v.muffle ?? 850)}`,
        `chorus=0.55:${(0.4 + wave * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:1.5|2.0`,
      ];
      const rv = reverbFilterStr(depth * 0.65, 0.9);
      if (rv) filters.push(rv);
      return { filters, hasTail: depth > 0.05 };
    },
  },
  {
    id: 'time-machine',
    name: 'آلة زمن',
    category: 'إبداعي',
    description: 'التواء زمني متسارع مع نبض وصدى بينغ بونغ',
    badge: 'جديد',
    kind: 'filter',
    params: [
      p('warp', 'التواء الموجة', 0, 1, 0.01, 0.75, '%'),
      p('speed', 'السرعة الزمنية', 0.75, 1.35, 0.02, 0.92, 'x'),
      p('echo', 'صدى الزمن', 0, 1, 0.01, 0.55, '%'),
    ],
    getPlaybackFactor: (v) => ({ speed: v.speed ?? 0.92, pitchSemitones: -1 }),
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: v.speed ?? 0.92, pitchSemitones: -1 }),
      flange: (v) => ({ mix: v.warp ?? 0.75, rate: 1.4, depthMs: 6 }),
      trem: (v) => ({ depth: (v.warp ?? 0.75) * 0.45, rate: 7.5 }),
      pingPong: (v) => ({
        mix: v.echo ?? 0.55,
        delay: 0.24,
        fb: 0.55,
        toneHz: 5200,
        width: 1,
      }),
    }),
    toFfmpeg: (v, ctx) => {
      const wp = v.warp ?? 0.75;
      const spd = v.speed ?? 0.92;
      const ec = v.echo ?? 0.55;
      return {
        filters: [
          `flanger=delay=2:depth=6:regen=${Math.round(wp * 65)}:width=80:speed=1.4`,
          `tremolo=f=7.50:d=${(wp * 0.45).toFixed(2)}`,
          Math.abs(spd - 1) > 0.01 ? `asetrate=${Math.round(ctx.sampleRate * spd)},aresample=${ctx.sampleRate}` : '',
          ...buildPitchFilters(-1, ctx),
        ].filter(Boolean),
        pingPong: ec > 0.01 ? { mix: ec, delaySec: 0.24, fb: 0.55, toneHz: 5200, width: 1 } : undefined,
        hasTail: ec > 0.01,
      };
    },
  },
  {
    id: 'deep-space',
    name: 'فضاء عميق',
    category: 'إبداعي',
    description: 'انعدام وزن وصدى كوني شاسع لا نهائي',
    kind: 'filter',
    params: [
      p('cosmos', 'اتساع الكون', 0.2, 1, 0.01, 0.85, '%'),
      p('drift', 'انسياب كوني', 0, 1, 0.01, 0.5, '%'),
      p('pitch', 'عمق', -6, 4, 0.5, -2, 'نغمة'),
    ],
    getPlaybackFactor: (v) => ({ speed: 0.94, pitchSemitones: v.pitch ?? -2 }),
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: 0.94, pitchSemitones: v.pitch ?? -2 }),
      lp: () => 6800,
      chorus: (v) => ({ mix: (v.drift ?? 0.5) * 0.8, rate: 0.45 }),
      reverb: (v) => v.cosmos ?? 0.85,
      reverbSize: () => 1.75,
      pingPong: (v) => ({
        mix: (v.cosmos ?? 0.85) * 0.48,
        delay: 0.52,
        fb: 0.62,
        toneHz: 3600,
        width: 1,
      }),
    }),
    toFfmpeg: (v, ctx) => {
      const cs = v.cosmos ?? 0.85;
      const dr = v.drift ?? 0.5;
      return {
        filters: [
          'lowpass=f=6800',
          `asetrate=${Math.round(ctx.sampleRate * 0.94)},aresample=${ctx.sampleRate}`,
          ...buildPitchFilters(v.pitch ?? -2, ctx),
          `chorus=0.55:${(0.35 + dr * 0.45).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:0.45|0.7`,
          reverbFilterStr(cs, 1.7),
        ],
        pingPong: { mix: cs * 0.48, delaySec: 0.52, fb: 0.62, toneHz: 3600, width: 1 },
        hasTail: true,
      };
    },
  },
  {
    id: 'chorus',
    name: 'كورس',
    category: 'إبداعي',
    description: 'تعدد أصوات وعرض مجسم دافئ',
    kind: 'filter',
    params: [
      p('speed', 'سرعة', 0.3, 4, 0.1, 1.2, 'Hz'),
      p('depth', 'عمق', 0, 1, 0.01, 0.65, '%'),
      p('mix', 'مزج', 0, 1, 0.01, 0.78, '%'),
    ],
    toWebAudio: createRichWebAudio({
      chorus: (v) => ({ mix: (v.mix ?? 0.78) * (0.4 + (v.depth ?? 0.65) * 0.6), rate: v.speed ?? 1.2 }),
      reverb: () => 0.18,
    }),
    toFfmpeg: (v) => {
      const mix = v.mix ?? 0.78;
      const spd = v.speed ?? 1.2;
      return {
        filters: [
          `chorus=0.55:${(0.35 + mix * 0.55).toFixed(2)}:35|52:0.42|0.32:0.25|0.35:${spd.toFixed(2)}|${(spd * 1.35).toFixed(2)}`,
          reverbFilterStr(0.18, 0.8),
        ],
        hasTail: true,
      };
    },
  },
  {
    id: 'jet-flanger',
    name: 'فلانجر نفّاث',
    category: 'إبداعي',
    description: 'تموّج طائرة نفاثة عميق وحاد',
    badge: 'جديد',
    kind: 'filter',
    params: [
      p('speed', 'سرعة الدوران', 0.1, 2.5, 0.05, 0.38, 'Hz'),
      p('depth', 'عمق النفاث', 1, 9, 0.2, 6.5, 'ms'),
      p('mix', 'قوة التأثير', 0, 1, 0.01, 0.9, '%'),
    ],
    toWebAudio: createRichWebAudio({
      flange: (v) => ({ mix: v.mix ?? 0.9, rate: v.speed ?? 0.38, depthMs: v.depth ?? 6.5 }),
      stereoWidth: () => 1.45,
    }),
    toFfmpeg: (v) => {
      const mix = v.mix ?? 0.9;
      return {
        filters: [
          `flanger=delay=2.5:depth=${(v.depth ?? 6.5).toFixed(2)}:regen=${Math.round(mix * 78)}:width=90:speed=${(v.speed ?? 0.38).toFixed(2)}`,
          'extrastereo=m=1.45:c=1',
        ],
      };
    },
  },
  {
    id: 'tremolo',
    name: 'ترمولو',
    category: 'إبداعي',
    description: 'نبض واهتزاز إيقاعي في الشدة',
    kind: 'filter',
    params: [
      p('speed', 'سرعة', 0.5, 15, 0.1, 6, 'Hz'),
      p('depth', 'عمق', 0, 1, 0.01, 0.65, '%'),
      p('mix', 'مزج', 0, 1, 0.01, 0.9, '%'),
    ],
    toWebAudio: createRichWebAudio({
      trem: (v) => ({ depth: (v.depth ?? 0.65) * (v.mix ?? 0.9), rate: v.speed ?? 6 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        `tremolo=f=${(v.speed ?? 6).toFixed(2)}:d=${Math.min(1, (v.depth ?? 0.65) * (v.mix ?? 0.9)).toFixed(2)}`,
      ],
    }),
  },
  {
    id: 'magic',
    name: 'سحر',
    category: 'إبداعي',
    description: 'توهج خيالي لامع مع صدى متلألئ',
    badge: 'diamond',
    kind: 'filter',
    params: [
      p('sparkle', 'بريق السحر', 0, 1, 0.01, 0.72, '%'),
      p('pitch', 'ارتفاع سحري', -2, 8, 0.5, 2.5, 'نغمة'),
      p('echo', 'امتداد', 0, 1, 0.01, 0.6, '%'),
    ],
    getPlaybackFactor: (v) => ({ speed: 1, pitchSemitones: v.pitch ?? 2.5 }),
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: 1, pitchSemitones: v.pitch ?? 2.5 }),
      air: (v) => (v.sparkle ?? 0.72) * 8,
      chorus: (v) => ({ mix: (v.sparkle ?? 0.72) * 0.75, rate: 1.4 }),
      reverb: (v) => v.echo ?? 0.6,
      reverbSize: () => 1.3,
      pingPong: (v) => ({
        mix: (v.echo ?? 0.6) * 0.52,
        delay: 0.22,
        fb: 0.5,
        toneHz: 9500,
        width: 1,
      }),
    }),
    toFfmpeg: (v, ctx) => {
      const sp = v.sparkle ?? 0.72;
      const ec = v.echo ?? 0.6;
      return {
        filters: [
          `treble=g=${(sp * 8).toFixed(1)}:f=11000`,
          ...buildPitchFilters(v.pitch ?? 2.5, ctx),
          `chorus=0.55:${(0.35 + sp * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:1.4|1.9`,
          reverbFilterStr(ec, 1.3),
        ],
        pingPong: ec > 0.01 ? { mix: ec * 0.52, delaySec: 0.22, fb: 0.5, toneHz: 9500, width: 1 } : undefined,
        hasTail: true,
      };
    },
  },
  {
    id: 'flanger',
    name: 'فلانجر',
    category: 'إبداعي',
    description: 'تموّج نفاث متحرك',
    kind: 'filter',
    params: [
      p('speed', 'سرعة', 0.1, 3, 0.05, 0.6, 'Hz'),
      p('depth', 'عمق', 0.5, 8, 0.1, 4, 'ms'),
      p('mix', 'مزج', 0, 1, 0.01, 0.8, '%'),
    ],
    toWebAudio: createRichWebAudio({
      flange: (v) => ({ mix: v.mix ?? 0.8, rate: v.speed ?? 0.6, depthMs: v.depth ?? 4 }),
    }),
    toFfmpeg: (v) => {
      const mix = v.mix ?? 0.8;
      return {
        filters: [
          `flanger=delay=2:depth=${(v.depth ?? 4).toFixed(2)}:regen=${Math.round(mix * 65)}:width=${Math.round(40 + mix * 55)}:speed=${(v.speed ?? 0.6).toFixed(2)}`,
        ],
      };
    },
  },
  {
    id: 'spatial-8d',
    name: 'طواف 8D',
    category: 'إبداعي',
    description: 'إحساس محيطي غامر بعمق ثلاثي الأبعاد',
    badge: 'جديد',
    kind: 'filter',
    params: [
      p('speed', 'سرعة الطواف', 0.2, 2.5, 0.05, 0.6, 'Hz'),
      p('wide', 'اتساع', 0, 0.8, 0.01, 0.35, '%'),
      p('hall', 'عمق القاعة', 0, 1, 0.01, 0.5, '%'),
    ],
    toWebAudio: createRichWebAudio({
      trem: (v) => ({ depth: 0.26, rate: v.speed ?? 0.6 }),
      chorus: (v) => ({ mix: v.wide ?? 0.35, rate: 0.8 }),
      reverb: (v) => v.hall ?? 0.5,
      bass: () => 3.5,
      air: () => 2.5,
      stereoWidth: (v) => 1 + (v.wide ?? 0.35) * 1.1,
    }),
    toFfmpeg: (v) => {
      const wd = v.wide ?? 0.35;
      const hl = v.hall ?? 0.5;
      return {
        filters: [
          'bass=g=3.5:f=100',
          'treble=g=2.5:f=11000',
          `tremolo=f=${(v.speed ?? 0.6).toFixed(2)}:d=0.26`,
          wd > 0.02 ? `chorus=0.55:${(0.35 + wd * 0.5).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:0.8|1.2` : '',
          reverbFilterStr(hl, 1.15),
          `extrastereo=m=${(1 + wd * 1.1).toFixed(2)}:c=1`,
        ].filter(Boolean),
        hasTail: hl > 0.05,
      };
    },
  },
  {
    id: 'bitcrusher-8bit',
    name: 'بت كراشر 8-بت',
    category: 'إبداعي',
    description: 'تقطيع رقمي بطابع ألعاب الفيديو الكلاسيكية',
    badge: 'جديد',
    kind: 'filter',
    params: [
      p('bits', 'عمق البت', 2, 10, 0.5, 4.5, 'بت'),
      p('mix', 'قوة التقطيع', 0, 1, 0.01, 0.82, '%'),
      p('tone', 'نطاق الفلتر', 1800, 14000, 200, 6200, 'Hz'),
    ],
    toWebAudio: createRichWebAudio({
      crush: (v) => ({ bits: v.bits ?? 4.5, mix: v.mix ?? 0.82, toneHz: v.tone ?? 6200 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        `acrusher=bits=${(v.bits ?? 4.5).toFixed(1)}:samples=4:mix=${(v.mix ?? 0.82).toFixed(2)}:mode=lin`,
        `lowpass=f=${Math.round(v.tone ?? 6200)}`,
      ],
    }),
  },
  {
    id: 'cinematic',
    name: 'سينمائي',
    category: 'إبداعي',
    description: 'ضخامة ملحمية وصوت سينمائي',
    badge: 'diamond',
    kind: 'filter',
    params: [
      p('scale', 'ضخامة', 0, 1, 0.01, 0.72, '%'),
      p('bass', 'عمق درامي', 0, 12, 0.5, 7.5, 'dB'),
      p('slow', 'بطء طفيف', 0.85, 1, 0.01, 0.96, 'x'),
    ],
    getPlaybackFactor: (v) => ({ speed: v.slow ?? 0.96, pitchSemitones: -1 }),
    toWebAudio: createRichWebAudio({
      playback: (v) => ({ speed: v.slow ?? 0.96, pitchSemitones: -1 }),
      bass: (v) => v.bass ?? 7.5,
      air: () => 2,
      reverb: (v) => v.scale ?? 0.72,
      reverbSize: () => 1.35,
    }),
    toFfmpeg: (v, ctx) => {
      const slow = v.slow ?? 0.96;
      return {
        filters: [
          `bass=g=${(v.bass ?? 7.5).toFixed(1)}:f=90`,
          'treble=g=2:f=11000',
          Math.abs(slow - 1) > 0.005 ? `asetrate=${Math.round(ctx.sampleRate * slow)},aresample=${ctx.sampleRate}` : '',
          ...buildPitchFilters(-1, ctx),
          reverbFilterStr(v.scale ?? 0.72, 1.35),
        ].filter(Boolean),
        hasTail: true,
      };
    },
  },

  // ==================== قديم وكلاسيكي (10) ====================
  {
    id: 'phone',
    name: 'هاتف',
    category: 'قديم وكلاسيكي',
    description: 'مكالمة هاتفية تقليدية',
    kind: 'filter',
    params: [
      p('band', 'عرض النطاق', 1800, 5000, 100, 3200, 'Hz'),
      p('drive', 'تشويه', 0, 0.6, 0.01, 0.14, '%'),
      p('hiss', 'ضجيج خفيف', 0, 1, 0.01, 0.2, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 360,
      lp: (v) => v.band ?? 3200,
      bass: () => -10,
      mid: () => 6,
      air: () => -10,
      drive: (v) => (v.drive ?? 0.14) + (v.hiss ?? 0.2) * 0.08,
      comp: () => 0.65,
    }),
    toFfmpeg: (v) => {
      const filters = [
        'highpass=f=360',
        `lowpass=f=${Math.round(v.band ?? 3200)}`,
        'bass=g=-10:f=110',
        'equalizer=f=1100:width_type=q:w=1:g=6',
        'treble=g=-10:f=9000',
        'acompressor=threshold=-22dB:ratio=4',
      ];
      const drv = (v.drive ?? 0.14) + (v.hiss ?? 0.2) * 0.08;
      if (drv > 0.02) filters.push(`asoftclip=type=tanh:threshold=${Math.max(0.25, 1 - drv * 0.7).toFixed(2)}`);
      return { filters };
    },
  },
  {
    id: 'radio',
    name: 'راديو',
    category: 'قديم وكلاسيكي',
    description: 'بث إذاعي كلاسيكي دافئ',
    kind: 'filter',
    params: [
      p('band', 'عرض النطاق', 2200, 7000, 100, 4200, 'Hz'),
      p('drive', 'تشويه', 0, 0.6, 0.01, 0.12, '%'),
      p('hiss', 'ضجيج خفيف', 0, 1, 0.01, 0.25, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 220,
      lp: (v) => v.band ?? 4200,
      bass: () => -8,
      mid: () => 7,
      air: () => -8,
      drive: (v) => (v.drive ?? 0.12) + (v.hiss ?? 0.25) * 0.08,
      comp: () => 0.7,
    }),
    toFfmpeg: (v) => {
      const filters = [
        'highpass=f=220',
        `lowpass=f=${Math.round(v.band ?? 4200)}`,
        'bass=g=-8:f=110',
        'equalizer=f=1000:width_type=q:w=1:g=7',
        'treble=g=-8:f=10000',
        'acompressor=threshold=-22dB:ratio=4',
      ];
      const drv = (v.drive ?? 0.12) + (v.hiss ?? 0.25) * 0.08;
      if (drv > 0.02) filters.push(`asoftclip=type=tanh:threshold=${Math.max(0.25, 1 - drv * 0.7).toFixed(2)}`);
      return { filters };
    },
  },
  {
    id: 'vinyl',
    name: 'فينيل',
    category: 'قديم وكلاسيكي',
    description: 'طابع أسطوانات الفينيل الدافئة',
    kind: 'filter',
    params: [
      p('band', 'عرض النطاق', 3500, 12000, 200, 6500, 'Hz'),
      p('drive', 'تشويه', 0, 0.6, 0.01, 0.22, '%'),
      p('hiss', 'ضجيج خفيف', 0, 1, 0.01, 0.3, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 60,
      lp: (v) => v.band ?? 6500,
      bass: () => 3,
      air: () => -6,
      drive: (v) => (v.drive ?? 0.22) + (v.hiss ?? 0.3) * 0.06,
      reverb: () => 0.15,
    }),
    toFfmpeg: (v) => {
      const filters = [
        'highpass=f=60',
        `lowpass=f=${Math.round(v.band ?? 6500)}`,
        'bass=g=3:f=100',
        'treble=g=-6:f=10000',
      ];
      const drv = (v.drive ?? 0.22) + (v.hiss ?? 0.3) * 0.06;
      if (drv > 0.02) filters.push(`asoftclip=type=tanh:threshold=${Math.max(0.2, 1 - drv * 0.75).toFixed(2)}`);
      filters.push(reverbFilterStr(0.15, 0.7));
      return { filters, hasTail: true };
    },
  },
  {
    id: 'lofi-warm',
    name: 'لو فاي دافئ',
    category: 'قديم وكلاسيكي',
    description: 'نغمة دافئة مريحة للموسيقى الهادئة',
    kind: 'filter',
    params: [
      p('warmth', 'دفء قديم', 3500, 14000, 250, 8000, 'Hz'),
      p('soft', 'نعومة', 0, 0.4, 0.01, 0.12, '%'),
      p('echo', 'صدى خفيف', 0, 0.7, 0.01, 0.32, '%'),
    ],
    toWebAudio: createRichWebAudio({
      lp: (v) => v.warmth ?? 8000,
      bass: () => 4,
      air: () => -4,
      drive: (v) => v.soft ?? 0.12,
      chorus: () => ({ mix: 0.18, rate: 0.6 }),
      reverb: (v) => v.echo ?? 0.32,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'bass=g=4:f=100',
        'treble=g=-4:f=10000',
        `lowpass=f=${Math.round(v.warmth ?? 8000)}`,
        `asoftclip=type=tanh:threshold=${Math.max(0.3, 1 - (v.soft ?? 0.12) * 0.7).toFixed(2)}`,
        'chorus=0.55:0.42:35|52:0.4|0.3:0.25|0.35:0.6|0.9',
        reverbFilterStr(v.echo ?? 0.32, 0.9),
      ],
      hasTail: true,
    }),
  },
  {
    id: 'cassette-80s',
    name: 'كاسيت قديم',
    category: 'قديم وكلاسيكي',
    description: 'طابع أشرطة الكاسيت مع تمايل خفيف ودافئ',
    kind: 'filter',
    params: [
      p('band', 'نطاق الشريط', 3500, 12000, 250, 6200, 'Hz'),
      p('wobble', 'تمايل الشريط', 0, 0.6, 0.01, 0.22, '%'),
      p('drive', 'تشبع قديم', 0, 0.5, 0.01, 0.18, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 95,
      lp: (v) => v.band ?? 6200,
      bass: () => 3,
      air: () => -5,
      drive: (v) => v.drive ?? 0.18,
      chorus: (v) => ({ mix: v.wobble ?? 0.22, rate: 0.45 }),
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=95',
        `lowpass=f=${Math.round(v.band ?? 6200)}`,
        'bass=g=3:f=105',
        'treble=g=-5:f=10000',
        `asoftclip=type=tanh:threshold=${Math.max(0.25, 1 - (v.drive ?? 0.18) * 0.75).toFixed(2)}`,
        `chorus=0.55:${(0.35 + (v.wobble ?? 0.22) * 0.45).toFixed(2)}:35|52:0.4|0.3:0.25|0.35:0.45|0.7`,
      ],
    }),
  },
  {
    id: 'gramophone',
    name: 'غراموفون',
    category: 'قديم وكلاسيكي',
    description: 'بوق فونوغراف أثري من مطلع القرن الماضي',
    kind: 'filter',
    params: [
      p('horn', 'رنين البوق', 0, 10, 0.5, 7, 'dB'),
      p('band', 'عرض النطاق', 1600, 4200, 100, 2400, 'Hz'),
      p('drive', 'خشونة قديمة', 0, 0.7, 0.01, 0.28, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 460,
      lp: (v) => v.band ?? 2400,
      bass: () => -12,
      mid: (v) => v.horn ?? 7,
      midFreq: () => 1300,
      air: () => -10,
      drive: (v) => v.drive ?? 0.28,
      stereoWidth: () => 0.1,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=460',
        `lowpass=f=${Math.round(v.band ?? 2400)}`,
        'bass=g=-12:f=120',
        `equalizer=f=1300:width_type=q:w=1.2:g=${(v.horn ?? 7).toFixed(1)}`,
        'treble=g=-10:f=9000',
        `asoftclip=type=tanh:threshold=${Math.max(0.2, 1 - (v.drive ?? 0.28) * 0.8).toFixed(2)}`,
        'extrastereo=m=0.10:c=1',
      ],
    }),
  },
  {
    id: 'old-tv',
    name: 'تلفاز قديم',
    category: 'قديم وكلاسيكي',
    description: 'سماعة تلفاز صغير بصوت مونو محصور',
    kind: 'filter',
    params: [
      p('band', 'نطاق السماعة', 2200, 7500, 150, 4600, 'Hz'),
      p('notch', 'قطع الطنين', 400, 2500, 50, 1100, 'Hz'),
      p('drive', 'تشويه', 0, 0.5, 0.01, 0.14, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 280,
      lp: (v) => v.band ?? 4600,
      notch: (v) => ({ freq: v.notch ?? 1100, q: 3.5 }),
      bass: () => -8,
      drive: (v) => v.drive ?? 0.14,
      stereoWidth: () => 0.2,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=280',
        `lowpass=f=${Math.round(v.band ?? 4600)}`,
        `bandreject=f=${Math.round(v.notch ?? 1100)}:width_type=q:w=3.5`,
        'bass=g=-8:f=120',
        `asoftclip=type=tanh:threshold=${Math.max(0.3, 1 - (v.drive ?? 0.14) * 0.75).toFixed(2)}`,
        'extrastereo=m=0.20:c=1',
      ],
    }),
  },
  {
    id: 'am-broadcast',
    name: 'بث AM',
    category: 'قديم وكلاسيكي',
    description: 'موجة AM المتوسطة بوضوح متوسط وضغط شديد',
    kind: 'filter',
    params: [
      p('band', 'عرض النطاق', 1800, 5000, 100, 3100, 'Hz'),
      p('comp', 'ضغط البث', 0, 1, 0.01, 0.85, '%'),
      p('drive', 'تداخل', 0, 0.6, 0.01, 0.16, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 300,
      lp: (v) => v.band ?? 3100,
      bass: () => -9,
      mid: () => 5,
      comp: (v) => v.comp ?? 0.85,
      drive: (v) => v.drive ?? 0.16,
      stereoWidth: () => 0.05,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=300',
        `lowpass=f=${Math.round(v.band ?? 3100)}`,
        'bass=g=-9:f=120',
        'equalizer=f=1200:width_type=q:w=1:g=5',
        `acompressor=threshold=-20dB:ratio=${(1 + (v.comp ?? 0.85) * 5).toFixed(1)}`,
        `asoftclip=type=tanh:threshold=${Math.max(0.25, 1 - (v.drive ?? 0.16) * 0.75).toFixed(2)}`,
        'extrastereo=m=0.05:c=1',
      ],
    }),
  },
  {
    id: 'reel-to-reel',
    name: 'شريط ريل',
    category: 'قديم وكلاسيكي',
    description: 'مسجلات البكرات الفاخرة بدفء أنالوج صريح',
    kind: 'filter',
    params: [
      p('warmth', 'دفء البكرة', 0, 10, 0.5, 5.0, 'dB'),
      p('drive', 'تشبع أنالوج', 0, 0.5, 0.01, 0.15, '%'),
      p('tone', 'سلاسة', 6000, 16000, 250, 11500, 'Hz'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 55,
      lp: (v) => v.tone ?? 11500,
      bass: (v) => v.warmth ?? 5.0,
      presence: () => 2,
      drive: (v) => v.drive ?? 0.15,
      comp: () => 0.5,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=55',
        `lowpass=f=${Math.round(v.tone ?? 11500)}`,
        `bass=g=${(v.warmth ?? 5.0).toFixed(1)}:f=100`,
        'equalizer=f=3200:width_type=q:w=1:g=2',
        `asoftclip=type=tanh:threshold=${Math.max(0.3, 1 - (v.drive ?? 0.15) * 0.75).toFixed(2)}`,
        'acompressor=threshold=-22dB:ratio=3',
      ],
    }),
  },
  {
    id: 'vintage-cinema',
    name: 'سينما كلاسيكية',
    category: 'قديم وكلاسيكي',
    description: 'أفلام الأبيض والأسود بدفء بصري عتيق',
    kind: 'filter',
    params: [
      p('band', 'نطاق العرض', 2600, 8000, 200, 4800, 'Hz'),
      p('hall', 'صدى القاعة', 0, 0.8, 0.01, 0.34, '%'),
      p('drive', 'دفء عتيق', 0, 0.5, 0.01, 0.16, '%'),
    ],
    toWebAudio: createRichWebAudio({
      hp: () => 170,
      lp: (v) => v.band ?? 4800,
      bass: () => -3,
      mid: () => 4,
      drive: (v) => v.drive ?? 0.16,
      reverb: (v) => v.hall ?? 0.34,
      reverbSize: () => 0.9,
      stereoWidth: () => 0.35,
    }),
    toFfmpeg: (v) => ({
      filters: [
        'highpass=f=170',
        `lowpass=f=${Math.round(v.band ?? 4800)}`,
        'bass=g=-3:f=110',
        'equalizer=f=1100:width_type=q:w=1:g=4',
        `asoftclip=type=tanh:threshold=${Math.max(0.3, 1 - (v.drive ?? 0.16) * 0.75).toFixed(2)}`,
        reverbFilterStr(v.hall ?? 0.34, 0.9),
        'extrastereo=m=0.35:c=1',
      ],
      hasTail: true,
    }),
  },
];

// Explicit unused import guard if FfmpegBuildCtx/FfmpegEffectResult referenced via types
export type { FfmpegBuildCtx, FfmpegEffectResult };
