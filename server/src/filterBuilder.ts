import {
  EFFECTS,
  TOOLS,
  findEffectById,
  getDefaultParamsFor,
  type FfmpegBuildCtx,
  type StudioJobPayload,
} from '../../shared/effects';

export interface FilterBuildInput {
  payload: StudioJobPayload;
  sampleRate?: number;
  inputDuration: number;
  supportsRubberband: boolean;
  isVideoOutput: boolean;
}

export interface FilterBuildResult {
  filters: string[];
  filterComplex: string | null;
  simpleAf: string | null;
  trimStart: number;
  trimEnd: number;
  trimmedInputDuration: number;
  expectedOutputDuration: number;
  hasAudioTail: boolean;
}

export function buildAtempoChain(factor: number): string[] {
  const filters: string[] = [];
  let remaining = factor;
  while (remaining > 2.0 + 1e-6) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5 - 1e-6) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1.0) > 1e-4) {
    filters.push(`atempo=${remaining.toFixed(5)}`);
  }
  return filters;
}

function mergeWithDefaults(
  id: string,
  provided: Record<string, number> | undefined
): Record<string, number> {
  const def = findEffectById(id);
  if (!def) return {};
  const defaults = getDefaultParamsFor(def);
  if (!provided) return defaults;
  const merged: Record<string, number> = { ...defaults };
  for (const p of def.params) {
    const v = provided[p.key];
    if (typeof v === 'number' && Number.isFinite(v)) {
      merged[p.key] = Math.max(p.min, Math.min(p.max, v));
    }
  }
  return merged;
}

export function buildFfmpegAudioGraph({
  payload,
  sampleRate = 44100,
  inputDuration,
  supportsRubberband,
  isVideoOutput,
}: FilterBuildInput): FilterBuildResult {
  const sr = Math.max(8000, Math.min(192000, Math.round(sampleRate || 44100)));
  const safeDuration = Math.max(0.1, Number.isFinite(inputDuration) ? inputDuration : 60);

  const trimStart = Math.max(0, Math.min(payload.trim.start, Math.max(0, safeDuration - 0.1)));
  const trimEnd = Math.max(trimStart + 0.05, Math.min(payload.trim.end, safeDuration));
  const trimmedInputDuration = Math.max(0.05, trimEnd - trimStart);
  const needsTrim = trimStart > 0.01 || trimEnd < safeDuration - 0.02;

  const filterDef = EFFECTS.find((e) => e.id === payload.activeFilterId) ?? EFFECTS[0];
  const filterParams = mergeWithDefaults(filterDef.id, payload.filterParams);

  const toolMap = new Map<string, Record<string, number>>();
  for (const t of payload.activeTools) {
    if (TOOLS.some((def) => def.id === t.id)) {
      toolMap.set(t.id, mergeWithDefaults(t.id, t.params));
    }
  }

  // Compute combined playback speed factor (from main filter + speed-pitch tool)
  let combinedSpeed = 1;
  if (filterDef.getPlaybackFactor) {
    combinedSpeed *= filterDef.getPlaybackFactor(filterParams).speed;
  }
  const speedToolParams = toolMap.get('tool-speed-pitch');
  if (speedToolParams) {
    combinedSpeed *= speedToolParams.speed ?? 1;
  }
  combinedSpeed = Math.max(0.4, Math.min(2.6, combinedSpeed));

  const ffmpegCtx: FfmpegBuildCtx = {
    sampleRate: sr,
    expectedDuration: trimmedInputDuration / combinedSpeed,
    supportsRubberband,
  };

  const effectRes = filterDef.toFfmpeg(filterParams, ffmpegCtx);
  const hasAudioTail = !isVideoOutput && Boolean(effectRes.hasTail || effectRes.pingPong);
  const tailSeconds = hasAudioTail ? 2.5 : 0;
  const expectedSpeedLen = trimmedInputDuration / combinedSpeed;
  const expectedOutputDuration = expectedSpeedLen + tailSeconds;

  const preRobotFilters: string[] = [];
  const postNoApadFilters: string[] = [];
  const postEndFilters: string[] = [];

  // Normalize audio format before DSP
  preRobotFilters.push(`aformat=sample_fmts=fltp:sample_rates=${sr}:channel_layouts=stereo`);

  // 1. Audio trim (video uses -ss / -t at demuxer level to keep A/V synced)
  if (needsTrim && !isVideoOutput) {
    preRobotFilters.push(`atrim=start=${trimStart.toFixed(3)}:end=${trimEnd.toFixed(3)}`);
    preRobotFilters.push('asetpts=PTS-STARTPTS');
  }

  // 2. Pre-effect stackable tools (Denoise -> Clean)
  for (const preToolId of ['tool-denoise', 'tool-clean']) {
    const vals = toolMap.get(preToolId);
    const def = TOOLS.find((t) => t.id === preToolId);
    if (vals && def) {
      preRobotFilters.push(...def.toFfmpeg(vals, ffmpegCtx).filters);
    }
  }

  // 3. Active main filter chain (goes before robot/pingPong split if used)
  preRobotFilters.push(...effectRes.filters);

  // 4. Post-effect tools (EQ -> Speed/Pitch -> Pan)
  for (const midToolId of ['tool-eq', 'tool-speed-pitch', 'tool-pan']) {
    const vals = toolMap.get(midToolId);
    const def = TOOLS.find((t) => t.id === midToolId);
    if (vals && def) {
      postNoApadFilters.push(...def.toFfmpeg(vals, ffmpegCtx).filters);
    }
  }

  // 5. Fades
  if (payload.fadeIn > 0) {
    const d = Math.min(payload.fadeIn, expectedSpeedLen);
    postNoApadFilters.push(`afade=t=in:st=0:d=${d.toFixed(3)}`);
  }

  if (payload.fadeOut > 0 && expectedSpeedLen > 0.1) {
    const d = Math.min(payload.fadeOut, expectedSpeedLen);
    const st = Math.max(0, expectedSpeedLen - d);
    postNoApadFilters.push(`afade=t=out:st=${st.toFixed(3)}:d=${d.toFixed(3)}`);
  }

  // 6. Output volume & normalization tools
  for (const endToolId of ['tool-volume', 'tool-normalize']) {
    const vals = toolMap.get(endToolId);
    const def = TOOLS.find((t) => t.id === endToolId);
    if (vals && def) {
      postEndFilters.push(...def.toFfmpeg(vals, ffmpegCtx).filters);
    }
  }

  const postRobotFilters: string[] = [
    ...postNoApadFilters,
    ...(hasAudioTail ? [`apad=pad_dur=${tailSeconds}`] : []),
    ...postEndFilters,
  ];

  const combined = [...preRobotFilters, ...postRobotFilters];

  if (effectRes.robot && effectRes.robot.mix > 0.005) {
    const mix = Math.max(0, Math.min(1, effectRes.robot.mix));
    const dryGain = Math.max(0.05, 1 - mix * 0.8).toFixed(3);
    const wetGain = mix.toFixed(3);
    const freq = Math.round(effectRes.robot.freq);
    const evalDur = Math.ceil(expectedSpeedLen + tailSeconds + 2);

    const preChain = preRobotFilters.join(',');
    const postChain = postRobotFilters.length > 0 ? `,${postRobotFilters.join(',')}` : '';

    const filterComplex =
      `[0:a]${preChain},asplit=2[dry][torobot];` +
      `aevalsrc=sin(2*PI*${freq}*t)|sin(2*PI*${freq}*t):s=${sr}:c=stereo:d=${evalDur}[mod];` +
      `[torobot][mod]amultiply[wet];` +
      `[dry]volume=${dryGain}[dryg];` +
      `[wet]volume=${wetGain}[wetg];` +
      `[dryg][wetg]amix=inputs=2:duration=first:normalize=0${postChain}[aout]`;

    return {
      filters: [...preRobotFilters, `robot(mix=${mix},freq=${freq})`, ...postRobotFilters],
      filterComplex,
      simpleAf: null,
      trimStart,
      trimEnd,
      trimmedInputDuration,
      expectedOutputDuration,
      hasAudioTail,
    };
  }

  if (effectRes.pingPong && effectRes.pingPong.mix > 0.01) {
    const pp = effectRes.pingPong;
    const dMs = Math.max(40, Math.min(900, Math.round(pp.delaySec * 1000)));
    const fb2 = Math.min(0.72, Math.max(0.05, pp.fb * pp.fb)).toFixed(2);
    const rightGain = Math.min(0.85, Math.max(0.1, pp.fb)).toFixed(2);
    const wetGain = Math.min(0.95, Math.max(0.05, pp.mix * 0.78)).toFixed(2);
    const toneFilter = pp.toneHz ? `,lowpass=f=${Math.round(pp.toneHz)}` : '';
    const widthFilter =
      pp.width !== undefined && pp.width < 0.95
        ? `,extrastereo=m=${Math.max(0.2, pp.width).toFixed(2)}:c=1`
        : '';

    const preChain = preRobotFilters.join(',');
    const postAll = [...postNoApadFilters, ...postEndFilters];
    const postChain = postAll.length > 0 ? `,${postAll.join(',')}` : '';
    const dryPadStep = hasAudioTail ? `[ppdry]apad=pad_dur=${tailSeconds}[ppdrypad];` : '';
    const dryLabel = hasAudioTail ? '[ppdrypad]' : '[ppdry]';

    const filterComplex =
      `[0:a]${preChain},asplit=2[ppdry][ppwet];` +
      dryPadStep +
      `[ppwet]pan=mono|c0=0.5*c0+0.5*c1${toneFilter},asplit=2[ppL][ppR];` +
      `[ppL]adelay=${dMs}:all=1,aecho=0.75:0.75:${dMs * 2}:${fb2}[ppLo];` +
      `[ppR]adelay=${dMs * 2}:all=1,aecho=0.75:0.75:${dMs * 2}:${fb2},volume=${rightGain}[ppRo];` +
      `[ppLo][ppRo]join=inputs=2:channel_layout=stereo${widthFilter},volume=${wetGain}[ppout];` +
      `${dryLabel}[ppout]amix=inputs=2:duration=first:normalize=0${postChain}[aout]`;

    return {
      filters: [
        ...preRobotFilters,
        `pingpong(mix=${pp.mix},delay=${dMs}ms,fb=${pp.fb})`,
        ...postRobotFilters,
      ],
      filterComplex,
      simpleAf: null,
      trimStart,
      trimEnd,
      trimmedInputDuration,
      expectedOutputDuration,
      hasAudioTail,
    };
  }

  return {
    filters: combined,
    filterComplex: null,
    simpleAf: combined.join(','),
    trimStart,
    trimEnd,
    trimmedInputDuration,
    expectedOutputDuration,
    hasAudioTail,
  };
}
