import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

export const RESUMES_BUCKET = process.env.SUPABASE_RESUMES_BUCKET || 'resumes';

export interface UploadFileLike {
  name: string;
  size: number;
  type: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

export function isUploadFileLike(value: unknown): value is UploadFileLike {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'arrayBuffer' in value &&
      typeof (value as UploadFileLike).size === 'number' &&
      typeof (value as UploadFileLike).name === 'string',
  );
}

export function sanitizePdfFileName(name: string, fallbackName: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || fallbackName;
}

export async function validatePdfUpload(
  file: unknown,
  maxPdfBytes: number,
  options?: { allowOctetStream?: boolean },
): Promise<
  | { ok: true; file: UploadFileLike; buffer: Buffer }
  | { ok: false; status: 400; error: string }
> {
  if (!isUploadFileLike(file)) {
    return { ok: false, status: 400, error: 'A PDF file is required.' };
  }

  if (file.size === 0 || file.size > maxPdfBytes) {
    return {
      ok: false,
      status: 400,
      error: `File must be non-empty and under ${maxPdfBytes} bytes.`,
    };
  }

  const isPdfExtension = file.name.toLowerCase().endsWith('.pdf');
  const mime = (file.type || '').toLowerCase();
  const isPdfMime =
    mime === '' ||
    mime === 'application/pdf' ||
    (Boolean(options?.allowOctetStream) && mime === 'application/octet-stream');

  if (!isPdfExtension || !isPdfMime) {
    return { ok: false, status: 400, error: 'Only PDF files are supported.' };
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  // Verify actual %PDF- magic header rather than trusting file extension alone.
  if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    return { ok: false, status: 400, error: 'Invalid PDF file header.' };
  }

  return { ok: true, file, buffer };
}

export async function uploadPdfToPrivateBucket(params: {
  admin: SupabaseClient;
  objectPath: string;
  buffer: Buffer;
  maxPdfBytes: number;
  bucketName?: string;
}): Promise<{ ok: true } | { ok: false; stage: 'bucket' | 'upload'; error: string }> {
  const bucketName = params.bucketName ?? RESUMES_BUCKET;

  const { data: buckets } = await params.admin.storage.listBuckets();
  if (!buckets?.some((b) => b.name === bucketName)) {
    const { error: bucketError } = await params.admin.storage.createBucket(bucketName, {
      public: false,
      fileSizeLimit: params.maxPdfBytes,
      allowedMimeTypes: ['application/pdf'],
    });
    if (bucketError && !bucketError.message.toLowerCase().includes('already exists')) {
      return {
        ok: false,
        stage: 'bucket',
        error: bucketError.message || 'Storage initialization failed.',
      };
    }
  }

  const { error: uploadError } = await params.admin.storage
    .from(bucketName)
    .upload(params.objectPath, params.buffer, {
      contentType: 'application/pdf',
      upsert: false,
    });

  if (uploadError) {
    return {
      ok: false,
      stage: 'upload',
      error: uploadError.message || 'Failed to upload PDF to storage.',
    };
  }

  return { ok: true };
}
