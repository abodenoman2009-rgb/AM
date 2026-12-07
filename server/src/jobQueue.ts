import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import ffmpeg from 'fluent-ffmpeg';
import type { ExportFormat, Mp3Bitrate, StudioJobPayload } from '../../shared/effects';
import { serverConfig } from './config';
import { buildFfmpegAudioGraph } from './filterBuilder';
import type { MediaProbeResult } from './probe';

ffmpeg.setFfmpegPath(serverConfig.ffmpegPath);
ffmpeg.setFfprobePath(serverConfig.ffprobePath);

export type JobStatus = 'queued' | 'processing' | 'done' | 'error';

export interface JobRecord {
  id: string;
  status: JobStatus;
  progress: number;
  error: string | null;
  mediaType: 'audio' | 'video';
  outputFormat: ExportFormat;
  mp3Bitrate: Mp3Bitrate;
  downloadName: string;
  jobDir: string;
  inputPath: string;
  outputPath: string;
  payload: StudioJobPayload;
  probe: MediaProbeResult;
  createdAt: number;
  finishedAt: number | null;
  command?: ffmpeg.FfmpegCommand;
  timeoutHandle?: ReturnType<typeof setTimeout>;
  cancelled?: boolean;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(id: string): boolean {
  return UUID_REGEX.test(id);
}

export function resolveSafeJobDir(jobId: string): string {
  if (!isValidUuid(jobId)) {
    throw new Error('معرّف المهمة غير صالح.');
  }
  const base = path.resolve(serverConfig.tempBaseDir);
  const target = path.resolve(base, jobId);
  if (!target.startsWith(base + path.sep)) {
    throw new Error('مسار غير مسموح به.');
  }
  return target;
}

function parseTimemarkSeconds(timemark: string | undefined): number {
  if (!timemark) return 0;
  const parts = timemark.split(':').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 0;
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

function decodeMulterOriginalName(raw: string): string {
  if (!raw) return '';
  if (/^[\u0000-\u00ff]+$/.test(raw)) {
    const decoded = Buffer.from(raw, 'latin1').toString('utf8');
    if (!decoded.includes('\ufffd')) {
      return decoded;
    }
  }
  return raw;
}

function sanitizeDisplayBase(originalName: string): string {
  const decoded = decodeMulterOriginalName(originalName || '');
  const withoutExt = (decoded || 'sada-output').replace(/\.[^.]+$/, '');
  const clean = withoutExt.replace(/[\r\n"\\/:*?<>|]/g, '').trim();
  return clean || 'sada-output';
}

export class JobQueueManager {
  private jobs = new Map<string, JobRecord>();
  private pendingQueue: string[] = [];
  private activeCount = 0;
  private cleanupTimer: ReturnType<typeof setInterval>;

  constructor() {
    this.cleanupTimer = setInterval(() => {
      void this.cleanupExpiredJobs();
    }, 60 * 1000);
    this.cleanupTimer.unref?.();
  }

  async ensureBaseDir(): Promise<void> {
    await fs.mkdir(serverConfig.tempBaseDir, { recursive: true });
  }

  async allocateJobDir(): Promise<{ jobId: string; jobDir: string }> {
    await this.ensureBaseDir();
    const jobId = crypto.randomUUID();
    const jobDir = resolveSafeJobDir(jobId);
    await fs.mkdir(jobDir, { recursive: true });
    return { jobId, jobDir };
  }

  enqueueJob(params: {
    jobId: string;
    jobDir: string;
    inputPath: string;
    originalName: string;
    probe: MediaProbeResult;
    payload: StudioJobPayload;
  }): JobRecord {
    const effectiveFormat: ExportFormat =
      params.probe.mediaType === 'video' && params.payload.format === 'mp4'
        ? 'mp4'
        : params.payload.format === 'mp4'
          ? 'mp3'
          : params.payload.format;

    const outputPath = path.join(params.jobDir, `output.${effectiveFormat}`);
    const baseName = sanitizeDisplayBase(params.originalName);

    const record: JobRecord = {
      id: params.jobId,
      status: 'queued',
      progress: 0,
      error: null,
      mediaType: params.probe.mediaType,
      outputFormat: effectiveFormat,
      mp3Bitrate: params.payload.mp3Bitrate,
      downloadName: `${baseName}-صدى.${effectiveFormat}`,
      jobDir: params.jobDir,
      inputPath: params.inputPath,
      outputPath,
      payload: params.payload,
      probe: params.probe,
      createdAt: Date.now(),
      finishedAt: null,
    };

    this.jobs.set(record.id, record);
    this.pendingQueue.push(record.id);
    this.pumpQueue();
    return record;
  }

  getJob(jobId: string): JobRecord | undefined {
    if (!isValidUuid(jobId)) return undefined;
    return this.jobs.get(jobId);
  }

  async deleteJob(jobId: string): Promise<boolean> {
    if (!isValidUuid(jobId)) return false;
    const job = this.jobs.get(jobId);
    if (!job) return false;

    job.cancelled = true;
    if (job.timeoutHandle) {
      clearTimeout(job.timeoutHandle);
    }
    if (job.command) {
      try {
        job.command.kill('SIGKILL');
      } catch {
        // Ignore kill failures on already-exited processes
      }
    }

    this.pendingQueue = this.pendingQueue.filter((id) => id !== jobId);
    this.jobs.delete(jobId);

    await fs.rm(job.jobDir, { recursive: true, force: true }).catch(() => undefined);
    return true;
  }

  private pumpQueue(): void {
    while (
      this.activeCount < serverConfig.maxConcurrentJobs &&
      this.pendingQueue.length > 0
    ) {
      const nextId = this.pendingQueue.shift();
      if (!nextId) break;
      const job = this.jobs.get(nextId);
      if (!job || job.cancelled) continue;
      void this.runJob(job);
    }
  }

  private async runJob(job: JobRecord): Promise<void> {
    this.activeCount++;
    job.status = 'processing';
    job.progress = 3;

    const isVideoOutput = job.mediaType === 'video' && job.outputFormat === 'mp4';
    const graph = buildFfmpegAudioGraph({
      payload: job.payload,
      sampleRate: job.probe.sampleRate,
      inputDuration: job.probe.duration,
      supportsRubberband: serverConfig.supportsRubberband,
      isVideoOutput,
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const command = ffmpeg(job.inputPath);
        job.command = command;

        if (isVideoOutput) {
          const needsVideoTrim =
            graph.trimStart > 0.01 || graph.trimEnd < job.probe.duration - 0.02;
          if (needsVideoTrim) {
            command.inputOptions([`-ss`, graph.trimStart.toFixed(3)]);
            command.outputOptions([`-t`, graph.trimmedInputDuration.toFixed(3)]);
          }

          if (graph.filterComplex) {
            command.complexFilter(graph.filterComplex);
            command.outputOptions([
              '-map',
              '0:v:0',
              '-map',
              '[aout]',
              '-c:v',
              'copy',
              '-c:a',
              'aac',
              '-b:a',
              '192k',
              '-movflags',
              '+faststart',
              '-shortest',
            ]);
          } else {
            command.outputOptions([
              '-map',
              '0:v:0',
              '-map',
              '0:a:0',
              '-c:v',
              'copy',
              '-af',
              graph.simpleAf || 'anull',
              '-c:a',
              'aac',
              '-b:a',
              '192k',
              '-movflags',
              '+faststart',
              '-shortest',
            ]);
          }
        } else {
          command.noVideo();
          if (graph.filterComplex) {
            command.complexFilter(graph.filterComplex);
            command.outputOptions(['-map', '[aout]']);
          } else if (graph.simpleAf) {
            command.audioFilters(graph.simpleAf);
          }

          if (job.outputFormat === 'mp3') {
            command.audioCodec('libmp3lame').audioBitrate(`${job.mp3Bitrate}k`);
          } else {
            command.audioCodec('pcm_s16le');
          }
        }

        const timeoutMs = serverConfig.jobTimeoutSeconds * 1000;
        job.timeoutHandle = setTimeout(() => {
          job.cancelled = true;
          try {
            command.kill('SIGKILL');
          } catch {
            // ignore
          }
          reject(
            new Error('انتهت مهلة المعالجة على الخادم. جرّب تقصير المدة أو تقليل المؤثرات.')
          );
        }, timeoutMs);

        command
          .on('progress', (progressInfo) => {
            if (job.cancelled) return;
            const secDone = parseTimemarkSeconds(progressInfo.timemark);
            const estTotal = Math.max(0.2, graph.expectedOutputDuration);
            const pctFromTime = (secDone / estTotal) * 100;
            const pctRaw =
              pctFromTime > 0
                ? pctFromTime
                : typeof progressInfo.percent === 'number'
                  ? progressInfo.percent
                  : 0;
            const clamped = Math.max(job.progress, Math.min(97, Math.round(pctRaw)));
            job.progress = clamped;
          })
          .on('error', (err) => {
            if (job.timeoutHandle) clearTimeout(job.timeoutHandle);
            if (job.cancelled) {
              reject(new Error('تم إلغاء المهمة أو انتهت مهلتها.'));
              return;
            }
            console.error(`[FFmpeg Error][Job ${job.id}]:`, err?.message || err);
            reject(
              new Error(
                'حدث خطأ أثناء معالجة الملف بالصيغة المطلوبة. تأكد من سلامة الملف وجرّب مرة أخرى.'
              )
            );
          })
          .on('end', () => {
            if (job.timeoutHandle) clearTimeout(job.timeoutHandle);
            resolve();
          })
          .save(job.outputPath);
      });

      if (!job.cancelled) {
        job.status = 'done';
        job.progress = 100;
        job.finishedAt = Date.now();
        await fs.rm(job.inputPath, { force: true }).catch(() => undefined);
      }
    } catch (err) {
      job.status = 'error';
      job.error =
        err instanceof Error
          ? err.message
          : 'تعذّر إكمال معالجة الملف على الخادم.';
      job.finishedAt = Date.now();
      await fs.rm(job.outputPath, { force: true }).catch(() => undefined);
      await fs.rm(job.inputPath, { force: true }).catch(() => undefined);
    } finally {
      if (job.timeoutHandle) clearTimeout(job.timeoutHandle);
      job.command = undefined;
      this.activeCount = Math.max(0, this.activeCount - 1);
      this.pumpQueue();
    }
  }

  async cleanupExpiredJobs(): Promise<void> {
    const maxAgeMs = serverConfig.jobRetentionMinutes * 60 * 1000;
    const now = Date.now();
    for (const [id, job] of this.jobs.entries()) {
      const refTime = job.finishedAt ?? job.createdAt;
      if (job.status !== 'processing' && now - refTime > maxAgeMs) {
        await this.deleteJob(id);
      }
    }
  }
}

export const jobQueue = new JobQueueManager();
