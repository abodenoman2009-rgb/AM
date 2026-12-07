import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { serverConfig } from './config';

const execFileAsync = promisify(execFile);

export interface MediaProbeResult {
  mediaType: 'audio' | 'video';
  formatNames: string[];
  duration: number;
  sampleRate: number;
  hasAudio: boolean;
  hasVideo: boolean;
  audioCodec: string | null;
  videoCodec: string | null;
}

const ALLOWED_AUDIO_FORMATS = new Set([
  'mp3',
  'wav',
  'mov',
  'mp4',
  'm4a',
  'aac',
  'ogg',
  'oga',
  'opus',
  'flac',
  'webm',
  'matroska',
]);

const ALLOWED_VIDEO_FORMATS = new Set([
  'mov',
  'mp4',
  'm4v',
  'webm',
  'matroska',
  'avi',
  '3gp',
]);

const ALLOWED_AUDIO_CODECS = new Set([
  'mp3',
  'pcm_s16le',
  'pcm_s24le',
  'pcm_s32le',
  'pcm_f32le',
  'pcm_u8',
  'aac',
  'alac',
  'vorbis',
  'opus',
  'flac',
  'mp2',
]);

export class MediaProbeError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'MediaProbeError';
    this.statusCode = statusCode;
  }
}

export async function probeMediaFile(filePath: string): Promise<MediaProbeResult> {
  let stdout = '';
  try {
    const res = await execFileAsync(
      serverConfig.ffprobePath,
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { timeout: 15000, maxBuffer: 2 * 1024 * 1024 }
    );
    stdout = res.stdout;
  } catch {
    throw new MediaProbeError(
      'تعذّر قراءة الملف أو أنه تالف أو بصيغة غير صالحة.',
      400
    );
  }

  let parsed: {
    format?: { format_name?: string; duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      sample_rate?: string;
      duration?: string;
    }>;
  };

  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new MediaProbeError('تعذّر تحليل بيانات الملف الصوتي.', 400);
  }

  const formatNames = (parsed.format?.format_name || '')
    .toLowerCase()
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const streams = parsed.streams || [];
  const audioStream = streams.find((s) => s.codec_type === 'audio');
  const videoStream = streams.find(
    (s) => s.codec_type === 'video' && s.codec_name !== 'mjpeg' && s.codec_name !== 'png'
  );

  const hasAudio = Boolean(audioStream);
  const hasVideo = Boolean(videoStream);

  if (!hasAudio && hasVideo) {
    throw new MediaProbeError(
      'هذا الفيديو لا يحتوي على مسار صوتي قابل للتعديل.',
      400
    );
  }

  if (!hasAudio) {
    throw new MediaProbeError(
      'لم يتم العثور على مسار صوتي صالح داخل الملف.',
      400
    );
  }

  const isAllowedFormat = formatNames.some((f) =>
    hasVideo ? ALLOWED_VIDEO_FORMATS.has(f) : ALLOWED_AUDIO_FORMATS.has(f)
  );
  const audioCodec = (audioStream?.codec_name || '').toLowerCase() || null;

  if (!isAllowedFormat && (!audioCodec || !ALLOWED_AUDIO_CODECS.has(audioCodec))) {
    throw new MediaProbeError(
      'نوع الملف غير مدعوم. الصيغ المدعومة: MP3, WAV, M4A, AAC, OGG, FLAC, MP4, MOV, WEBM, MKV.',
      400
    );
  }

  const rawDuration = Number.parseFloat(
    parsed.format?.duration || audioStream?.duration || '0'
  );
  const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
  if (duration <= 0) {
    throw new MediaProbeError('تعذّر تحديد مدة الملف أو أنه فارغ.', 400);
  }

  const rawSampleRate = Number.parseInt(audioStream?.sample_rate || '44100', 10);
  const sampleRate =
    Number.isFinite(rawSampleRate) && rawSampleRate >= 8000 ? rawSampleRate : 44100;

  return {
    mediaType: hasVideo ? 'video' : 'audio',
    formatNames,
    duration,
    sampleRate,
    hasAudio,
    hasVideo,
    audioCodec,
    videoCodec: videoStream?.codec_name || null,
  };
}
