export type EffectCategory =
  | 'ميكروفون'
  | 'صدى'
  | 'قاعات'
  | 'أصوات مميزة'
  | 'موسيقى'
  | 'أصوات الشخصيات'
  | 'إبداعي'
  | 'قديم وكلاسيكي';

export interface EffectParamDef {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  unit?: string;
}

export interface WebAudioChainHandle {
  input: AudioNode;
  output: AudioNode;
  update: (values: Record<string, number>, ctx: BaseAudioContext) => void;
  dispose: () => void;
  getPlaybackFactor?: (values: Record<string, number>) => {
    speed: number;
    pitchSemitones: number;
  };
}

export interface FfmpegBuildCtx {
  sampleRate: number;
  expectedDuration: number;
  supportsRubberband: boolean;
}

export interface FfmpegEffectResult {
  filters: string[];
  robot?: { mix: number; freq: number };
  pingPong?: {
    mix: number;
    delaySec: number;
    fb: number;
    toneHz?: number;
    width?: number;
  };
  hasTail?: boolean;
}

export interface EffectDefinition {
  id: string;
  name: string;
  category: EffectCategory;
  description: string;
  badge?: 'diamond' | 'جديد';
  kind: 'filter' | 'tool';
  params: EffectParamDef[];
  getPlaybackFactor?: (values: Record<string, number>) => {
    speed: number;
    pitchSemitones: number;
  };
  toWebAudio: (
    values: Record<string, number>,
    ctx: BaseAudioContext
  ) => WebAudioChainHandle;
  toFfmpeg: (
    values: Record<string, number>,
    ctx: FfmpegBuildCtx
  ) => FfmpegEffectResult;
}

export function smoothSet(param: AudioParam, value: number, ctx: BaseAudioContext): void {
  const now = ctx.currentTime;
  if (typeof param.setTargetAtTime === 'function') {
    param.setTargetAtTime(value, now, 0.02);
  } else {
    param.value = value;
  }
}

function makeCurve(amount: number, samples = 1024): Float32Array<ArrayBuffer> {
  const k = Math.max(0, amount) * 120;
  const buf = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buf);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

function makeBitcrushCurve(bits: number, samples = 2048): Float32Array<ArrayBuffer> {
  const clampedBits = Math.max(2, Math.min(12, bits));
  const halfSteps = Math.max(2, Math.pow(2, clampedBits - 1));
  const buf = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buf);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.max(-1, Math.min(1, Math.round(x * halfSteps) / halfSteps));
  }
  return curve;
}

interface ImpulsePair {
  small: AudioBuffer;
  large: AudioBuffer;
}

const impulseCache = new WeakMap<BaseAudioContext, ImpulsePair>();

function buildImpulseBuffer(
  ctx: BaseAudioContext,
  durationSec: number,
  decayExp: number,
  predelaySec: number,
  brightness: number
): AudioBuffer {
  const length = Math.max(256, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  const preSamples = Math.max(1, Math.floor(ctx.sampleRate * predelaySec));
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const white = Math.random() * 2 - 1;
      const damp = Math.min(0.95, Math.max(0.1, brightness * (1 - t * 0.65)));
      lp = lp + damp * (white - lp);
      const preEnv = i < preSamples ? i / preSamples : 1;
      data[i] = lp * preEnv * Math.pow(1 - t, decayExp);
    }
  }
  return buffer;
}

function getImpulsePair(ctx: BaseAudioContext): ImpulsePair {
  const cached = impulseCache.get(ctx);
  if (cached) return cached;
  const pair: ImpulsePair = {
    small: buildImpulseBuffer(ctx, 0.95, 2.9, 0.008, 0.55),
    large: buildImpulseBuffer(ctx, 3.1, 2.2, 0.024, 0.36),
  };
  impulseCache.set(ctx, pair);
  return pair;
}

export function makeBiquad(
  ctx: BaseAudioContext,
  type: BiquadFilterType,
  freq: number,
  gain = 0,
  q = 1
): BiquadFilterNode {
  const node = ctx.createBiquadFilter();
  node.type = type;
  node.frequency.value = freq;
  node.gain.value = gain;
  node.Q.value = q;
  return node;
}

export function createPassthrough(ctx: BaseAudioContext): WebAudioChainHandle {
  const g = ctx.createGain();
  return {
    input: g,
    output: g,
    update: () => undefined,
    dispose: () => g.disconnect(),
  };
}

export function buildAtempoList(factor: number): string[] {
  const out: string[] = [];
  let rem = factor;
  while (rem > 2.0 + 1e-6) {
    out.push('atempo=2.0');
    rem /= 2.0;
  }
  while (rem < 0.5 - 1e-6) {
    out.push('atempo=0.5');
    rem /= 0.5;
  }
  if (Math.abs(rem - 1.0) > 1e-4) {
    out.push(`atempo=${rem.toFixed(5)}`);
  }
  return out;
}

export function buildPitchFilters(semitones: number, ctx: FfmpegBuildCtx): string[] {
  if (Math.abs(semitones) < 0.05) return [];
  const ratio = Math.pow(2, semitones / 12);
  if (ctx.supportsRubberband) {
    return [`rubberband=pitch=${ratio.toFixed(5)}`];
  }
  return [
    `asetrate=${Math.round(ctx.sampleRate * ratio)}`,
    `aresample=${ctx.sampleRate}`,
    ...buildAtempoList(1 / ratio),
  ];
}

export function reverbFilterStr(amount: number, sizeScale = 1): string {
  const r = Math.max(0, Math.min(1, amount));
  if (r < 0.01) return '';
  const sc = Math.max(0.25, Math.min(2.2, sizeScale));
  const t1 = Math.round(36 * sc);
  const t2 = Math.round(64 * sc);
  const t3 = Math.round(104 * sc);
  const t4 = Math.round(162 * sc);
  const d1 = (0.14 + r * 0.46).toFixed(2);
  const d2 = (0.11 + r * 0.40).toFixed(2);
  const d3 = (0.08 + r * 0.33).toFixed(2);
  const d4 = (0.06 + r * 0.27).toFixed(2);
  const outG = (0.48 + r * 0.36).toFixed(2);
  return `aecho=0.80:${outG}:${t1}|${t2}|${t3}|${t4}:${d1}|${d2}|${d3}|${d4}`;
}

export function echoFilterStr(mix: number, delaySec: number, fb: number): string {
  if (mix < 0.01) return '';
  const ms = Math.max(35, Math.round(delaySec * 1000));
  const decay = Math.min(0.84, Math.max(0.05, fb)).toFixed(2);
  const outG = Math.min(0.92, 0.38 + mix * 0.50).toFixed(2);
  return `aecho=0.84:${outG}:${ms}:${decay}`;
}

export interface RichConfig {
  hp?: (v: Record<string, number>) => number;
  lp?: (v: Record<string, number>) => number;
  bass?: (v: Record<string, number>) => number;
  mid?: (v: Record<string, number>) => number;
  midFreq?: (v: Record<string, number>) => number;
  presence?: (v: Record<string, number>) => number;
  air?: (v: Record<string, number>) => number;
  notch?: (v: Record<string, number>) => { freq: number; q: number } | null;
  deess?: (v: Record<string, number>) => number;
  comp?: (v: Record<string, number>) => number;
  drive?: (v: Record<string, number>) => number;
  crush?: (v: Record<string, number>) => { bits: number; mix: number; toneHz?: number };
  chorus?: (v: Record<string, number>) => { mix: number; rate: number };
  flange?: (v: Record<string, number>) => { mix: number; rate: number; depthMs: number };
  trem?: (v: Record<string, number>) => { depth: number; rate: number };
  robot?: (v: Record<string, number>) => { mix: number; freq: number };
  echo?: (v: Record<string, number>) => {
    mix: number;
    delay: number;
    fb: number;
    toneHz?: number;
    width?: number;
  };
  pingPong?: (v: Record<string, number>) => {
    mix: number;
    delay: number;
    fb: number;
    toneHz?: number;
    width?: number;
  };
  reverb?: (v: Record<string, number>) => number;
  reverbSize?: (v: Record<string, number>) => number;
  reverbTone?: (v: Record<string, number>) => number;
  stereoWidth?: (v: Record<string, number>) => number;
  gain?: (v: Record<string, number>) => number;
  playback?: (v: Record<string, number>) => { speed: number; pitchSemitones: number };
}

export function createRichWebAudio(
  cfg: RichConfig
): (values: Record<string, number>, ctx: BaseAudioContext) => WebAudioChainHandle {
  return (initialValues, ctx) => {
    const input = ctx.createGain();
    const hp = makeBiquad(ctx, 'highpass', 10);
    const bass = makeBiquad(ctx, 'lowshelf', 110, 0);
    const mid = makeBiquad(ctx, 'peaking', 900, 0, 1);
    const pres = makeBiquad(ctx, 'peaking', 3600, 0, 1);
    const air = makeBiquad(ctx, 'highshelf', 11000, 0);

    // Notch Filter (parallel bypass for smooth click-free switching)
    const notchDry = ctx.createGain();
    const notchWet = ctx.createGain();
    const notchFilter = makeBiquad(ctx, 'notch', 1200, 0, 4);
    const notchSum = ctx.createGain();
    notchDry.gain.value = 1;
    notchWet.gain.value = 0;

    // De-esser (dual sibilance reduction bands)
    const deess1 = makeBiquad(ctx, 'peaking', 6200, 0, 2.2);
    const deess2 = makeBiquad(ctx, 'peaking', 8400, 0, 2.5);

    const comp = ctx.createDynamicsCompressor();
    const ws = ctx.createWaveShaper();
    ws.oversample = '4x';

    // Bitcrusher (staircase WaveShaper + LPF + dry/wet mix)
    const crushDry = ctx.createGain();
    const crushWet = ctx.createGain();
    const crushShaper = ctx.createWaveShaper();
    const crushLp = makeBiquad(ctx, 'lowpass', 18000);
    const crushSum = ctx.createGain();
    crushDry.gain.value = 1;
    crushWet.gain.value = 0;

    const lp = makeBiquad(ctx, 'lowpass', 20000);

    // Tremolo
    const tremGain = ctx.createGain();
    const tremOsc = ctx.createOscillator();
    const tremDepth = ctx.createGain();
    tremOsc.frequency.value = 5;
    tremDepth.gain.value = 0;
    tremOsc.connect(tremDepth);
    tremDepth.connect(tremGain.gain);
    tremOsc.start();

    // Robot / Ring Modulator
    const ringDry = ctx.createGain();
    const ringWet = ctx.createGain();
    const ringScale = ctx.createGain();
    const ringOsc = ctx.createOscillator();
    ringWet.gain.value = 0;
    ringOsc.frequency.value = 60;
    ringOsc.connect(ringScale);
    ringScale.connect(ringWet.gain);
    ringOsc.start();
    const modSum = ctx.createGain();

    // Chorus
    const chorusDelay = ctx.createDelay(0.1);
    const chorusMix = ctx.createGain();
    const chorusOsc = ctx.createOscillator();
    const chorusDepth = ctx.createGain();
    chorusDelay.delayTime.value = 0.024;
    chorusOsc.frequency.value = 0.9;
    chorusDepth.gain.value = 0.004;
    chorusOsc.connect(chorusDepth);
    chorusDepth.connect(chorusDelay.delayTime);
    chorusOsc.start();

    // Flanger
    const flangeDelay = ctx.createDelay(0.1);
    const flangeMix = ctx.createGain();
    const flangeFb = ctx.createGain();
    const flangeOsc = ctx.createOscillator();
    const flangeDepth = ctx.createGain();
    flangeDelay.delayTime.value = 0.004;
    flangeOsc.frequency.value = 0.35;
    flangeDepth.gain.value = 0.002;
    flangeOsc.connect(flangeDepth);
    flangeDepth.connect(flangeDelay.delayTime);
    flangeOsc.start();

    const postMod = ctx.createGain();
    postMod.channelCount = 2;
    postMod.channelCountMode = 'explicit';

    // Echo (mono/stereo delay with warmth LPF + stereo spread)
    const delayNodeL = ctx.createDelay(2.0);
    const delayNodeR = ctx.createDelay(2.0);
    const echoLpL = makeBiquad(ctx, 'lowpass', 5200);
    const echoLpR = makeBiquad(ctx, 'lowpass', 5200);
    const fbGainL = ctx.createGain();
    const fbGainR = ctx.createGain();
    const echoMerger = ctx.createChannelMerger(2);
    const echoGain = ctx.createGain();

    // Ping-Pong Delay (cross-coupled L -> R -> L)
    const ppIn = ctx.createGain();
    ppIn.gain.value = 0.5;
    const ppDelayL = ctx.createDelay(2.0);
    const ppDelayR = ctx.createDelay(2.0);
    const ppToneL = makeBiquad(ctx, 'lowpass', 4800);
    const ppToneR = makeBiquad(ctx, 'lowpass', 4800);
    const ppFbL = ctx.createGain();
    const ppFbR = ctx.createGain();
    const ppCrossL = ctx.createGain();
    const ppCrossR = ctx.createGain();
    const ppMerger = ctx.createChannelMerger(2);
    const ppOutGain = ctx.createGain();
    ppOutGain.gain.value = 0;

    // Dual-impulse Reverb (small room + large hall crossfade + pre-delay + tone)
    const impulses = getImpulsePair(ctx);
    const revPreDelay = ctx.createDelay(0.15);
    const revTone = makeBiquad(ctx, 'lowpass', 8500);
    const revSmall = ctx.createConvolver();
    revSmall.buffer = impulses.small;
    const revLarge = ctx.createConvolver();
    revLarge.buffer = impulses.large;
    const revSmallGain = ctx.createGain();
    const revLargeGain = ctx.createGain();

    const preWidth = ctx.createGain();
    preWidth.channelCount = 2;
    preWidth.channelCountMode = 'explicit';

    // Stereo Widener (Mid/Side matrix)
    const msSplit = ctx.createChannelSplitter(2);
    const msMerge = ctx.createChannelMerger(2);
    const msMidL = ctx.createGain();
    const msMidR = ctx.createGain();
    const msSideL = ctx.createGain();
    const msSideR = ctx.createGain();
    const msWidthGain = ctx.createGain();
    const msSideInv = ctx.createGain();
    msMidL.gain.value = 0.5;
    msMidR.gain.value = 0.5;
    msSideL.gain.value = 0.5;
    msSideR.gain.value = -0.5;
    msWidthGain.gain.value = 1;
    msSideInv.gain.value = -1;

    const output = ctx.createGain();

    // Connect main serial EQ + dynamics + waveshapers
    input.connect(hp);
    hp.connect(bass);
    bass.connect(mid);
    mid.connect(pres);
    pres.connect(air);

    air.connect(notchDry);
    air.connect(notchFilter);
    notchFilter.connect(notchWet);
    notchDry.connect(notchSum);
    notchWet.connect(notchSum);

    notchSum.connect(deess1);
    deess1.connect(deess2);
    deess2.connect(comp);
    comp.connect(ws);

    ws.connect(crushDry);
    ws.connect(crushShaper);
    crushShaper.connect(crushLp);
    crushLp.connect(crushWet);
    crushDry.connect(crushSum);
    crushWet.connect(crushSum);

    crushSum.connect(lp);
    lp.connect(tremGain);

    tremGain.connect(ringDry);
    tremGain.connect(ringWet);
    ringDry.connect(modSum);
    ringWet.connect(modSum);

    modSum.connect(postMod);
    modSum.connect(chorusDelay);
    chorusDelay.connect(chorusMix);
    chorusMix.connect(postMod);

    modSum.connect(flangeDelay);
    flangeDelay.connect(flangeMix);
    flangeMix.connect(postMod);
    flangeDelay.connect(flangeFb);
    flangeFb.connect(flangeDelay);

    // Dry path to preWidth
    postMod.connect(preWidth);

    // Stereo Echo
    postMod.connect(delayNodeL);
    postMod.connect(delayNodeR);
    delayNodeL.connect(echoLpL);
    delayNodeR.connect(echoLpR);
    echoLpL.connect(fbGainL);
    fbGainL.connect(delayNodeL);
    echoLpR.connect(fbGainR);
    fbGainR.connect(delayNodeR);
    echoLpL.connect(echoMerger, 0, 0);
    echoLpR.connect(echoMerger, 0, 1);
    echoMerger.connect(echoGain);
    echoGain.connect(preWidth);

    // Ping-Pong Delay
    postMod.connect(ppIn);
    ppIn.connect(ppDelayL);
    ppDelayL.connect(ppToneL);
    ppToneL.connect(ppFbL);
    ppFbL.connect(ppDelayR);
    ppDelayR.connect(ppToneR);
    ppToneR.connect(ppFbR);
    ppFbR.connect(ppDelayL);
    ppToneL.connect(ppMerger, 0, 0);
    ppToneR.connect(ppMerger, 0, 1);
    ppToneL.connect(ppCrossL);
    ppCrossL.connect(ppMerger, 0, 1);
    ppToneR.connect(ppCrossR);
    ppCrossR.connect(ppMerger, 0, 0);
    ppMerger.connect(ppOutGain);
    ppOutGain.connect(preWidth);

    // Reverb
    postMod.connect(revPreDelay);
    revPreDelay.connect(revTone);
    revTone.connect(revSmall);
    revTone.connect(revLarge);
    revSmall.connect(revSmallGain);
    revLarge.connect(revLargeGain);
    revSmallGain.connect(preWidth);
    revLargeGain.connect(preWidth);

    // Mid/Side Stereo Widener -> Output
    preWidth.connect(msSplit);
    msSplit.connect(msMidL, 0);
    msSplit.connect(msMidR, 1);
    msMidL.connect(msMerge, 0, 0);
    msMidL.connect(msMerge, 0, 1);
    msMidR.connect(msMerge, 0, 0);
    msMidR.connect(msMerge, 0, 1);

    msSplit.connect(msSideL, 0);
    msSplit.connect(msSideR, 1);
    msSideL.connect(msWidthGain);
    msSideR.connect(msWidthGain);
    msWidthGain.connect(msMerge, 0, 0);
    msWidthGain.connect(msSideInv);
    msSideInv.connect(msMerge, 0, 1);

    msMerge.connect(output);

    let lastDrive = -1;
    let lastCrushBits = -1;

    const update = (v: Record<string, number>, c: BaseAudioContext) => {
      smoothSet(hp.frequency, cfg.hp ? cfg.hp(v) : 10, c);
      smoothSet(lp.frequency, cfg.lp ? cfg.lp(v) : 20000, c);
      smoothSet(bass.gain, cfg.bass ? cfg.bass(v) : 0, c);
      smoothSet(mid.gain, cfg.mid ? cfg.mid(v) : 0, c);
      if (cfg.midFreq) smoothSet(mid.frequency, cfg.midFreq(v), c);
      smoothSet(pres.gain, cfg.presence ? cfg.presence(v) : 0, c);
      smoothSet(air.gain, cfg.air ? cfg.air(v) : 0, c);

      const nCfg = cfg.notch ? cfg.notch(v) : null;
      if (nCfg) {
        smoothSet(notchDry.gain, 0, c);
        smoothSet(notchWet.gain, 1, c);
        smoothSet(notchFilter.frequency, nCfg.freq, c);
        smoothSet(notchFilter.Q, nCfg.q, c);
      } else {
        smoothSet(notchDry.gain, 1, c);
        smoothSet(notchWet.gain, 0, c);
      }

      const deessAmt = cfg.deess ? Math.max(0, Math.min(1, cfg.deess(v))) : 0;
      smoothSet(deess1.gain, -deessAmt * 7.5, c);
      smoothSet(deess2.gain, -deessAmt * 5.0, c);

      const compAmt = cfg.comp ? cfg.comp(v) : 0;
      smoothSet(comp.threshold, compAmt > 0 ? -10 - compAmt * 22 : 0, c);
      smoothSet(comp.ratio, compAmt > 0 ? 1 + compAmt * 4 : 1, c);

      const drv = cfg.drive ? cfg.drive(v) : 0;
      if (Math.abs(drv - lastDrive) > 0.005) {
        ws.curve = drv > 0.005 ? makeCurve(drv) : null;
        lastDrive = drv;
      }

      if (cfg.crush) {
        const cr = cfg.crush(v);
        if (Math.abs(cr.bits - lastCrushBits) > 0.1) {
          crushShaper.curve = makeBitcrushCurve(cr.bits);
          lastCrushBits = cr.bits;
        }
        const m = Math.max(0, Math.min(1, cr.mix));
        smoothSet(crushDry.gain, 1 - m * 0.85, c);
        smoothSet(crushWet.gain, m * 0.85, c);
        smoothSet(crushLp.frequency, cr.toneHz ?? 14000, c);
      } else {
        smoothSet(crushDry.gain, 1, c);
        smoothSet(crushWet.gain, 0, c);
      }

      if (cfg.trem) {
        const t = cfg.trem(v);
        smoothSet(tremGain.gain, 1 - t.depth / 2, c);
        smoothSet(tremDepth.gain, t.depth / 2, c);
        smoothSet(tremOsc.frequency, t.rate, c);
      } else {
        smoothSet(tremGain.gain, 1, c);
        smoothSet(tremDepth.gain, 0, c);
      }

      if (cfg.robot) {
        const r = cfg.robot(v);
        smoothSet(ringScale.gain, r.mix, c);
        smoothSet(ringDry.gain, 1 - r.mix * 0.72, c);
        smoothSet(ringOsc.frequency, r.freq, c);
      } else {
        smoothSet(ringScale.gain, 0, c);
        smoothSet(ringDry.gain, 1, c);
      }

      if (cfg.chorus) {
        const ch = cfg.chorus(v);
        smoothSet(chorusMix.gain, ch.mix * 0.72, c);
        smoothSet(chorusOsc.frequency, ch.rate, c);
      } else {
        smoothSet(chorusMix.gain, 0, c);
      }

      if (cfg.flange) {
        const fl = cfg.flange(v);
        smoothSet(flangeMix.gain, fl.mix * 0.72, c);
        smoothSet(flangeFb.gain, fl.mix * 0.58, c);
        smoothSet(flangeOsc.frequency, fl.rate, c);
        smoothSet(flangeDepth.gain, fl.depthMs / 1000, c);
      } else {
        smoothSet(flangeMix.gain, 0, c);
        smoothSet(flangeFb.gain, 0, c);
      }

      if (cfg.echo) {
        const e = cfg.echo(v);
        const baseD = Math.max(0.02, Math.min(1.6, e.delay));
        const width = Math.max(0, Math.min(1, e.width ?? 0.25));
        const offset = baseD * 0.08 * width;
        smoothSet(delayNodeL.delayTime, baseD, c);
        smoothSet(delayNodeR.delayTime, Math.min(1.8, baseD + offset), c);
        smoothSet(fbGainL.gain, Math.min(0.85, Math.max(0, e.fb)), c);
        smoothSet(fbGainR.gain, Math.min(0.85, Math.max(0, e.fb)), c);
        const tone = e.toneHz ?? 5200;
        smoothSet(echoLpL.frequency, tone, c);
        smoothSet(echoLpR.frequency, tone, c);
        smoothSet(echoGain.gain, e.mix * 0.78, c);
      } else {
        smoothSet(echoGain.gain, 0, c);
        smoothSet(fbGainL.gain, 0, c);
        smoothSet(fbGainR.gain, 0, c);
      }

      if (cfg.pingPong) {
        const pp = cfg.pingPong(v);
        const d = Math.max(0.04, Math.min(1.4, pp.delay));
        const fb = Math.min(0.82, Math.max(0, pp.fb));
        const tone = pp.toneHz ?? 4800;
        const width = Math.max(0, Math.min(1, pp.width ?? 1));
        smoothSet(ppDelayL.delayTime, d, c);
        smoothSet(ppDelayR.delayTime, d, c);
        smoothSet(ppFbL.gain, fb, c);
        smoothSet(ppFbR.gain, fb, c);
        smoothSet(ppToneL.frequency, tone, c);
        smoothSet(ppToneR.frequency, tone, c);
        smoothSet(ppCrossL.gain, (1 - width) * 0.45, c);
        smoothSet(ppCrossR.gain, (1 - width) * 0.45, c);
        smoothSet(ppOutGain.gain, pp.mix * 0.85, c);
      } else {
        smoothSet(ppOutGain.gain, 0, c);
        smoothSet(ppFbL.gain, 0, c);
        smoothSet(ppFbR.gain, 0, c);
      }

      const rev = cfg.reverb ? Math.max(0, Math.min(1, cfg.reverb(v))) : 0;
      const revSize = cfg.reverbSize ? Math.max(0.2, Math.min(1.8, cfg.reverbSize(v))) : 1.0;
      const largeRatio = Math.max(0, Math.min(1, (revSize - 0.35) / 1.15));
      const revTotal = rev * 1.15;
      smoothSet(revSmallGain.gain, revTotal * (1 - largeRatio), c);
      smoothSet(revLargeGain.gain, revTotal * largeRatio, c);
      smoothSet(revPreDelay.delayTime, Math.min(0.08, 0.006 + revSize * 0.025), c);
      smoothSet(revTone.frequency, cfg.reverbTone ? cfg.reverbTone(v) : 8500, c);

      const widthVal = cfg.stereoWidth ? Math.max(0, Math.min(2.6, cfg.stereoWidth(v))) : 1;
      smoothSet(msWidthGain.gain, widthVal, c);

      smoothSet(output.gain, cfg.gain ? cfg.gain(v) : 1, c);
    };

    update(initialValues, ctx);

    return {
      input,
      output,
      update,
      getPlaybackFactor: cfg.playback,
      dispose: () => {
        try {
          tremOsc.stop();
          ringOsc.stop();
          chorusOsc.stop();
          flangeOsc.stop();
        } catch {
          // ignore
        }
        input.disconnect();
        output.disconnect();
      },
    };
  };
}
