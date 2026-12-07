import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { StudioJobPayloadSchema } from '../../shared/effects';
import { serverConfig } from './config';
import { isValidUuid, jobQueue } from './jobQueue';
import { MediaProbeError, probeMediaFile } from './probe';

interface MulterRequestWithJob extends Request {
  allocatedJob?: { jobId: string; jobDir: string };
}

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const r = req as MulterRequestWithJob;
    jobQueue
      .allocateJobDir()
      .then((allocated) => {
        r.allocatedJob = allocated;
        cb(null, allocated.jobDir);
      })
      .catch((err) => cb(err as Error, ''));
  },
  filename: (_req, _file, cb) => {
    // Strictly avoid using user-supplied filename on disk
    cb(null, 'input.bin');
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: serverConfig.maxFileMb * 1024 * 1024,
    files: 1,
  },
});

const uploadRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: serverConfig.rateLimitMaxUploadsPerHour,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'تجاوزت الحد المسموح به من عمليات المعالجة في الساعة. حاول لاحقاً.',
  },
});

export function createApiRouter(): express.Router {
  const router = express.Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'sada-studio',
      rubberband: serverConfig.supportsRubberband,
      limits: {
        maxDurationSeconds: serverConfig.maxDurationSeconds,
        maxFileMb: serverConfig.maxFileMb,
        maxConcurrentJobs: serverConfig.maxConcurrentJobs,
        jobTimeoutSeconds: serverConfig.jobTimeoutSeconds,
        jobRetentionMinutes: serverConfig.jobRetentionMinutes,
      },
    });
  });

  router.post(
    '/jobs',
    uploadRateLimiter,
    (req: Request, res: Response, next: NextFunction) => {
      upload.single('file')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({
              error: `حجم الملف يتجاوز الحد الأقصى المسموح (${serverConfig.maxFileMb} ميجابايت).`,
            });
            return;
          }
          res.status(400).json({ error: 'تعذّر استقبال الملف المرفوع.' });
          return;
        }
        if (err) {
          next(err);
          return;
        }
        next();
      });
    },
    async (req: Request, res: Response) => {
      const r = req as MulterRequestWithJob;
      const uploadedFile = r.file;
      const jobDir = r.allocatedJob?.jobDir;
      const jobId = r.allocatedJob?.jobId;

      const cleanupUpload = async () => {
        if (jobDir) {
          await fsPromises.rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
        }
      };

      if (!uploadedFile || !jobDir || !jobId) {
        await cleanupUpload();
        res.status(400).json({ error: 'لم يتم إرفاق أي ملف للمعالجة.' });
        return;
      }

      try {
        const rawPayload = req.body?.payload;
        if (typeof rawPayload !== 'string' || !rawPayload.trim()) {
          await cleanupUpload();
          res.status(400).json({ error: 'بيانات إعدادات المعالجة مفقودة.' });
          return;
        }

        let jsonBody: unknown;
        try {
          jsonBody = JSON.parse(rawPayload);
        } catch {
          await cleanupUpload();
          res.status(400).json({ error: 'تنسيق إعدادات JSON غير صالح.' });
          return;
        }

        const parsed = StudioJobPayloadSchema.safeParse(jsonBody);
        if (!parsed.success) {
          await cleanupUpload();
          const firstIssue = parsed.error.issues[0];
          res.status(400).json({
            error: `بعض قيم الإعدادات خارج النطاق المسموح (${firstIssue?.path.join('.') || 'payload'}).`,
          });
          return;
        }

        const probe = await probeMediaFile(uploadedFile.path);
        const payload = parsed.data;

        // Enforce MAX_DURATION_SECONDS cleanly on selected trim span
        const clampedStart = Math.max(0, Math.min(payload.trim.start, Math.max(0, probe.duration - 0.1)));
        const clampedEnd = Math.max(
          clampedStart + 0.05,
          Math.min(payload.trim.end, probe.duration)
        );
        const selectedSpan = clampedEnd - clampedStart;

        if (selectedSpan > serverConfig.maxDurationSeconds + 0.25) {
          await cleanupUpload();
          res.status(400).json({
            error: `المدة المحددة (${Math.round(selectedSpan)} ثانية) تتجاوز الحد الأقصى (${serverConfig.maxDurationSeconds} ثانية). حرّك مقبضي القص لتحديد ${serverConfig.maxDurationSeconds} ثانية أو أقل.`,
          });
          return;
        }

        const normalizedPayload = {
          ...payload,
          trim: { start: clampedStart, end: clampedEnd },
        };

        const job = jobQueue.enqueueJob({
          jobId,
          jobDir,
          inputPath: uploadedFile.path,
          originalName: uploadedFile.originalname,
          probe,
          payload: normalizedPayload,
        });

        res.status(202).json({
          jobId: job.id,
          status: job.status,
          progress: job.progress,
          mediaType: job.mediaType,
          outputFormat: job.outputFormat,
          duration: probe.duration,
        });
      } catch (err) {
        await cleanupUpload();
        if (err instanceof MediaProbeError) {
          res.status(err.statusCode).json({ error: err.message });
          return;
        }
        console.error('[POST /api/jobs error]:', err);
        res.status(500).json({
          error: 'حدث خطأ أثناء فحص الملف أو إضافته إلى قائمة المعالجة.',
        });
      }
    }
  );

  router.get('/jobs/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'معرّف المهمة غير صالح.' });
      return;
    }

    const job = jobQueue.getJob(id);
    if (!job) {
      res.status(404).json({ error: 'المهمة غير موجودة أو انتهت صلاحيتها.' });
      return;
    }

    let outputSize: number | null = null;
    if (job.status === 'done') {
      try {
        const st = await fsPromises.stat(job.outputPath);
        outputSize = st.size;
      } catch {
        outputSize = null;
      }
    }

    res.json({
      jobId: job.id,
      status: job.status,
      progress: job.progress,
      error: job.error,
      mediaType: job.mediaType,
      outputFormat: job.outputFormat,
      downloadName: job.downloadName,
      outputSize,
      duration: job.probe.duration,
    });
  });

  router.get('/jobs/:id/download', async (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'معرّف المهمة غير صالح.' });
      return;
    }

    const job = jobQueue.getJob(id);
    if (!job) {
      res.status(404).json({ error: 'الملف غير موجود أو تم حذفه.' });
      return;
    }
    if (job.status !== 'done') {
      res.status(409).json({ error: 'الملف لا يزال قيد المعالجة.' });
      return;
    }

    const resolvedOutput = path.resolve(job.outputPath);
    if (!resolvedOutput.startsWith(path.resolve(job.jobDir) + path.sep)) {
      res.status(403).json({ error: 'مسار غير مسموح به.' });
      return;
    }

    if (!fs.existsSync(resolvedOutput)) {
      res.status(404).json({ error: 'تعذّر العثور على الملف النهائي.' });
      return;
    }

    const contentType =
      job.outputFormat === 'mp3'
        ? 'audio/mpeg'
        : job.outputFormat === 'wav'
          ? 'audio/wav'
          : 'video/mp4';

    const isPreview = req.query.preview === '1';
    const encodedName = encodeURIComponent(job.downloadName);

    res.setHeader('Content-Type', contentType);
    res.setHeader(
      'Content-Disposition',
      `${isPreview ? 'inline' : 'attachment'}; filename="sada-output.${job.outputFormat}"; filename*=UTF-8''${encodedName}`
    );

    const stat = await fsPromises.stat(resolvedOutput);
    const range = req.headers.range;

    if (range && isPreview) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      if (match) {
        const start = Number.parseInt(match[1], 10);
        const end = match[2] ? Math.min(stat.size - 1, Number.parseInt(match[2], 10)) : stat.size - 1;
        if (start <= end && start < stat.size) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Length', String(end - start + 1));
          fs.createReadStream(resolvedOutput, { start, end }).pipe(res);
          return;
        }
      }
    }

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(stat.size));
    const stream = fs.createReadStream(resolvedOutput);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'تعذّر إرسال الملف.' });
      }
    });
    stream.pipe(res);
  });

  router.delete('/jobs/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'معرّف المهمة غير صالح.' });
      return;
    }
    const deleted = await jobQueue.deleteJob(id);
    res.json({ deleted });
  });

  return router;
}
