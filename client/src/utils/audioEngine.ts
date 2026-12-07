import {
  EFFECTS,
  TOOLS,
  getDefaultParamsFor,
  type WebAudioChainHandle,
} from '@shared/effects';

export interface StudioDspState {
  activeFilterId: string;
  filterParams: Record<string, number>;
  activeToolIds: string[];
  toolParamsById: Record<string, Record<string, number>>;
}

export interface PlaybackFactor {
  speed: number;
  pitchSemitones: number;
}

export interface AudioGraphHandle {
  input: GainNode;
  out: GainNode;
  fade: GainNode;
  apply: (state: StudioDspState, isComparingOriginal: boolean) => PlaybackFactor;
  dispose: () => void;
}

const PRE_TOOL_ORDER = ['tool-denoise', 'tool-clean'];
const MID_TOOL_ORDER = ['tool-eq', 'tool-speed-pitch', 'tool-pan'];
const POST_TOOL_ORDER = ['tool-volume', 'tool-normalize'];
const ALL_TOOL_ORDER = [...PRE_TOOL_ORDER, ...MID_TOOL_ORDER, ...POST_TOOL_ORDER];

interface MountedSlot {
  id: string;
  kind: 'filter' | 'tool';
  handle: WebAudioChainHandle;
}

export function createAudioGraph(ctx: BaseAudioContext): AudioGraphHandle {
  const input = ctx.createGain();
  const dryBypass = ctx.createGain();
  const wetEntry = ctx.createGain();
  const wetOut = ctx.createGain();
  const fade = ctx.createGain();
  const out = ctx.createGain();

  dryBypass.gain.value = 0;
  wetOut.gain.value = 1;

  input.connect(dryBypass);
  dryBypass.connect(out);

  input.connect(wetEntry);
  wetOut.connect(out);

  let currentTopologyKey = '';
  let mountedSlots: MountedSlot[] = [];

  const teardownChain = () => {
    try {
      wetEntry.disconnect();
    } catch {
      // ignore
    }
    try {
      fade.disconnect();
    } catch {
      // ignore
    }
    for (const slot of mountedSlots) {
      try {
        slot.handle.dispose();
      } catch {
        // ignore
      }
    }
    mountedSlots = [];
  };

  const rebuildTopology = (state: StudioDspState) => {
    const activeOrderedTools = ALL_TOOL_ORDER.filter((id) =>
      state.activeToolIds.includes(id)
    );
    const nextKey = `${state.activeFilterId}|${activeOrderedTools.join(',')}`;
    if (nextKey === currentTopologyKey) {
      return;
    }

    currentTopologyKey = nextKey;
    teardownChain();

    const preIds = PRE_TOOL_ORDER.filter((id) => activeOrderedTools.includes(id));
    const midIds = MID_TOOL_ORDER.filter((id) => activeOrderedTools.includes(id));
    const postIds = POST_TOOL_ORDER.filter((id) => activeOrderedTools.includes(id));

    const newSlots: MountedSlot[] = [];
    const mountTool = (id: string) => {
      const def = TOOLS.find((t) => t.id === id);
      if (!def) return null;
      const vals = state.toolParamsById[id] ?? getDefaultParamsFor(def);
      const handle = def.toWebAudio(vals, ctx);
      const slot: MountedSlot = { id, kind: 'tool', handle };
      newSlots.push(slot);
      return handle;
    };

    const filterDef = EFFECTS.find((e) => e.id === state.activeFilterId) ?? EFFECTS[0];
    const filterVals =
      Object.keys(state.filterParams).length > 0
        ? state.filterParams
        : getDefaultParamsFor(filterDef);

    let tail: AudioNode = wetEntry;

    for (const id of preIds) {
      const h = mountTool(id);
      if (h) {
        tail.connect(h.input);
        tail = h.output;
      }
    }

    const filterHandle = filterDef.toWebAudio(filterVals, ctx);
    newSlots.push({ id: filterDef.id, kind: 'filter', handle: filterHandle });
    tail.connect(filterHandle.input);
    tail = filterHandle.output;

    for (const id of midIds) {
      const h = mountTool(id);
      if (h) {
        tail.connect(h.input);
        tail = h.output;
      }
    }

    tail.connect(fade);
    tail = fade;

    for (const id of postIds) {
      const h = mountTool(id);
      if (h) {
        tail.connect(h.input);
        tail = h.output;
      }
    }

    tail.connect(wetOut);
    mountedSlots = newSlots;
  };

  return {
    input,
    out,
    fade,
    apply(state: StudioDspState, isComparingOriginal: boolean): PlaybackFactor {
      const now = ctx.currentTime;
      const targetDry = isComparingOriginal ? 1 : 0;
      const targetWet = isComparingOriginal ? 0 : 1;
      if (typeof dryBypass.gain.setTargetAtTime === 'function') {
        dryBypass.gain.setTargetAtTime(targetDry, now, 0.015);
        wetOut.gain.setTargetAtTime(targetWet, now, 0.015);
      } else {
        dryBypass.gain.value = targetDry;
        wetOut.gain.value = targetWet;
      }

      // Only rebuild AudioNodes if active filter ID or active tool IDs changed!
      rebuildTopology(state);

      let speed = 1;
      let pitchSemitones = 0;

      for (const slot of mountedSlots) {
        const values =
          slot.kind === 'filter'
            ? state.filterParams
            : state.toolParamsById[slot.id] ?? {};
        slot.handle.update(values, ctx);
        if (slot.handle.getPlaybackFactor) {
          const factor = slot.handle.getPlaybackFactor(values);
          speed *= factor.speed;
          pitchSemitones += factor.pitchSemitones;
        }
      }

      return {
        speed: Math.max(0.4, Math.min(2.6, speed)),
        pitchSemitones: Math.max(-18, Math.min(18, pitchSemitones)),
      };
    },
    dispose() {
      teardownChain();
      input.disconnect();
      out.disconnect();
    },
  };
}

export function scheduleFades(
  graph: AudioGraphHandle,
  fadeIn: number,
  fadeOut: number,
  playbackRate: number,
  startTime: number,
  fromSec: number,
  toSec: number,
  withFadeIn: boolean
): void {
  const safeRate = Math.max(0.25, playbackRate || 1);
  const len = Math.max(0.01, (toSec - fromSec) / safeRate);
  const param = graph.fade.gain;
  param.cancelScheduledValues(0);
  param.setValueAtTime(withFadeIn && fadeIn > 0 ? 0 : 1, startTime);
  if (withFadeIn && fadeIn > 0) {
    param.linearRampToValueAtTime(1, startTime + Math.min(fadeIn, len));
  }
  if (fadeOut > 0 && len > fadeOut) {
    param.setValueAtTime(1, startTime + len - fadeOut);
    param.linearRampToValueAtTime(0, startTime + len);
  }
}

export function createDemoAudioBuffer(ctx: AudioContext): AudioBuffer {
  const durationSec = 6.4;
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const notes = [
    { start: 0.0, dur: 0.9, freq: 293.66 },
    { start: 0.85, dur: 0.75, freq: 311.13 },
    { start: 1.55, dur: 0.95, freq: 369.99 },
    { start: 2.45, dur: 0.8, freq: 392.0 },
    { start: 3.2, dur: 1.0, freq: 440.0 },
    { start: 4.15, dur: 0.75, freq: 392.0 },
    { start: 4.85, dur: 1.45, freq: 293.66 },
  ];

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    let sampleL = 0;
    let sampleR = 0;

    const droneEnv = Math.min(1, t / 0.4) * Math.min(1, (durationSec - t) / 0.6);
    sampleL +=
      0.14 *
      droneEnv *
      (Math.sin(2 * Math.PI * 146.83 * t) + 0.35 * Math.sin(2 * Math.PI * 220 * t));
    sampleR +=
      0.14 *
      droneEnv *
      (Math.sin(2 * Math.PI * 146.83 * t + 0.25) + 0.35 * Math.sin(2 * Math.PI * 220 * t + 0.15));

    for (const note of notes) {
      if (t >= note.start && t <= note.start + note.dur) {
        const localT = t - note.start;
        const attack = Math.min(1, localT / 0.04);
        const decay = Math.exp(-localT * 3.1);
        const tail = Math.min(1, (note.dur - localT) / 0.08);
        const env = attack * decay * tail;

        const vibrato = 1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * localT);
        const f = note.freq * vibrato;
        const tone =
          0.55 * Math.sin(2 * Math.PI * f * localT) +
          0.28 * Math.sin(2 * Math.PI * f * 2 * localT) +
          0.12 * Math.sin(2 * Math.PI * f * 3 * localT) +
          0.05 * Math.sin(2 * Math.PI * f * 4 * localT);

        sampleL += env * tone * 0.48;
        sampleR += env * tone * 0.46;
      }
    }

    const beatPos = t % 0.8;
    if (beatPos < 0.09) {
      const pEnv = Math.exp(-beatPos * 42);
      const thump = Math.sin(2 * Math.PI * (110 - beatPos * 450) * beatPos) * pEnv * 0.22;
      sampleL += thump;
      sampleR += thump;
    }

    left[i] = Math.max(-0.95, Math.min(0.95, sampleL));
    right[i] = Math.max(-0.95, Math.min(0.95, sampleR));
  }

  return buffer;
}

export function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataByteLength = length * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  const left = buffer.getChannelData(0);
  const right = numChannels > 1 ? buffer.getChannelData(1) : left;
  let offset = 44;
  for (let i = 0; i < length; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    offset += 2;
    if (numChannels > 1) {
      const r = Math.max(-1, Math.min(1, right[i]));
      view.setInt16(offset, r < 0 ? r * 0x8000 : r * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}
