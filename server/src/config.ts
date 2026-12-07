import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

function parsePositiveInt(val: string | undefined, fallback: number): number {
  const n = Number.parseInt(val || '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function resolveBinary(envPath: string | undefined, pkgPath: string | null | undefined, systemFallback: string): string {
  if (envPath && fs.existsSync(envPath)) return envPath;
  if (pkgPath && fs.existsSync(pkgPath)) return pkgPath;
  if (fs.existsSync(systemFallback)) return systemFallback;
  return path.basename(systemFallback);
}

function checkRubberbandSupport(ffmpegBin: string): boolean {
  try {
    const out = execFileSync(ffmpegBin, ['-hide_banner', '-filters'], {
      encoding: 'utf8',
      timeout: 5000,
    });
    return /\brubberband\b/.test(out);
  } catch {
    return false;
  }
}

const ffmpegPath = resolveBinary(
  process.env.FFMPEG_PATH,
  typeof ffmpegStatic === 'string' ? ffmpegStatic : null,
  '/usr/bin/ffmpeg'
);

const ffprobePath = resolveBinary(
  process.env.FFPROBE_PATH,
  ffprobeStatic?.path,
  '/usr/bin/ffprobe'
);

const corsOrigins = (
  process.env.CORS_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export const serverConfig = {
  port: parsePositiveInt(process.env.PORT, 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  separateVite: process.env.SEPARATE_VITE === 'true',
  maxDurationSeconds: parsePositiveInt(process.env.MAX_DURATION_SECONDS, 60),
  maxFileMb: parsePositiveInt(process.env.MAX_FILE_MB, 100),
  maxConcurrentJobs: parsePositiveInt(process.env.MAX_CONCURRENT_JOBS, 2),
  jobTimeoutSeconds: parsePositiveInt(process.env.JOB_TIMEOUT_SECONDS, 120),
  jobRetentionMinutes: parsePositiveInt(process.env.JOB_RETENTION_MINUTES, 30),
  rateLimitMaxUploadsPerHour: parsePositiveInt(process.env.RATE_LIMIT_MAX_UPLOADS_PER_HOUR, 10),
  corsOrigins,
  ffmpegPath,
  ffprobePath,
  supportsRubberband: checkRubberbandSupport(ffmpegPath),
  tempBaseDir: path.resolve(os.tmpdir(), 'sada-studio-jobs'),
};
