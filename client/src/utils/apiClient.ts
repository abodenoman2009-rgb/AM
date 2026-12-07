import type { ExportFormat, StudioJobPayload } from '@shared/effects';

export interface ServerLimits {
  maxDurationSeconds: number;
  maxFileMb: number;
  maxConcurrentJobs: number;
  jobTimeoutSeconds: number;
  jobRetentionMinutes: number;
}

export interface HealthResponse {
  ok: boolean;
  rubberband: boolean;
  limits: ServerLimits;
}

export interface JobStatusResponse {
  jobId: string;
  status: 'queued' | 'processing' | 'done' | 'error';
  progress: number;
  error: string | null;
  mediaType: 'audio' | 'video';
  outputFormat: ExportFormat;
  downloadName: string;
  outputSize: number | null;
  duration: number;
}

export async function fetchServerHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  if (!res.ok) {
    throw new Error('تعذّر الاتصال بالخادم.');
  }
  return (await res.json()) as HealthResponse;
}

export function uploadJobWithProgress(
  file: File | Blob,
  fileName: string,
  payload: StudioJobPayload,
  onUploadProgress: (pct: number) => void
): Promise<{ jobId: string; status: string; progress: number }> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('file', file, fileName);
    formData.append('payload', JSON.stringify(payload));

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/jobs');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onUploadProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onerror = () => {
      reject(new Error('انقطع الاتصال بالخادم أثناء رفع الملف. تحقق من الشبكة وحاول مجدداً.'));
    };

    xhr.ontimeout = () => {
      reject(new Error('انتهت مهلة رفع الملف. جرّب ملفاً أصغر أو تحقق من سرعة الاتصال.'));
    };

    xhr.onload = () => {
      let body: { error?: string; jobId?: string; status?: string; progress?: number } = {};
      try {
        body = JSON.parse(xhr.responseText || '{}');
      } catch {
        // ignore JSON parse failure
      }
      if (xhr.status >= 200 && xhr.status < 300 && body.jobId) {
        resolve({
          jobId: body.jobId,
          status: body.status || 'queued',
          progress: body.progress ?? 0,
        });
      } else {
        reject(new Error(body.error || 'تعذّر إرسال الملف إلى الخادم للمعالجة.'));
      }
    };

    xhr.send(formData);
  });
}

export async function fetchJobStatus(jobId: string): Promise<JobStatusResponse> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
  const body = (await res.json().catch(() => ({}))) as Partial<JobStatusResponse> & {
    error?: string;
  };
  if (!res.ok || !body.jobId) {
    throw new Error(body.error || 'تعذّر متابعة حالة المعالجة.');
  }
  return body as JobStatusResponse;
}

export async function deleteJobOnServer(jobId: string): Promise<void> {
  await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
  }).catch(() => undefined);
}
