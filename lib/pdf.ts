import 'server-only';
import { PDFParse } from 'pdf-parse';
import { getConfig } from '@/lib/config';

export class PdfExtractionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfExtractionError';
  }
}

export interface PdfLimits {
  maxPdfBytes: number;
  maxPdfPages: number;
}

export interface ExtractedPdfResult {
  text: string;
  pageCount: number;
}

/**
 * Extracts text from a PDF buffer enforcing size and page limits from AppConfig.
 * Throws a clear error when a PDF is scanned/image-only with no selectable text.
 */
export async function extractPdfText(
  buffer: Buffer,
  overrideLimits?: PdfLimits,
): Promise<ExtractedPdfResult> {
  const limits = overrideLimits ?? (await getConfig('aiLimits'));

  if (!buffer || buffer.byteLength === 0) {
    throw new PdfExtractionError('PDF file is empty.');
  }
  if (buffer.byteLength > limits.maxPdfBytes) {
    throw new PdfExtractionError(
      `PDF exceeds maximum allowed size (${limits.maxPdfBytes} bytes).`,
    );
  }
  if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new PdfExtractionError('Invalid PDF file header.');
  }

  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText({ first: limits.maxPdfPages });
    if (result.total > limits.maxPdfPages) {
      throw new PdfExtractionError(
        `PDF has ${result.total} pages, exceeding the limit of ${limits.maxPdfPages} pages.`,
      );
    }

    const text = (result.text || '').trim();
    if (!text) {
      throw new PdfExtractionError('no text found, please paste your resume text');
    }

    return {
      text,
      pageCount: result.total,
    };
  } catch (err) {
    if (err instanceof PdfExtractionError) {
      throw err;
    }
    const name = err instanceof Error ? err.name : 'UnknownError';
    console.error(`PDF parsing failed: ${name}`);
    throw new PdfExtractionError('no text found, please paste your resume text');
  } finally {
    await parser.destroy().catch(() => {});
  }
}
