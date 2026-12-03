/**
 * Client-safe helpers for displaying stored resume file metadata.
 */

export function extractDisplayPdfFileName(
  storagePathOrName: string | null | undefined,
  fallback: string = 'resume.pdf',
): string {
  if (!storagePathOrName) return fallback;
  const baseName = storagePathOrName.split('/').pop() || fallback;
  const stripped = baseName.replace(/^\d{10,14}-/, '');
  return stripped || baseName || fallback;
}

export function parseTimestampIsoFromStoragePath(
  storagePath: string | null | undefined,
): string | null {
  if (!storagePath) return null;
  const baseName = storagePath.split('/').pop() || '';
  const match = baseName.match(/^(\d{10,14})-/);
  if (!match) return null;
  const ms = Number(match[1]);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function formatFileSizeBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return 'Size unavailable';
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
