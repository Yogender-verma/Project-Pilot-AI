import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { z } from 'zod';

vi.mock('server-only', () => ({}));

const generateTextMock = vi.fn();
const streamTextMock = vi.fn();

vi.mock('ai', () => ({
  generateText: (...args: unknown[]) => generateTextMock(...args),
  streamText: (...args: unknown[]) => streamTextMock(...args),
}));

vi.mock('@ai-sdk/google', () => ({
  createGoogleGenerativeAI: vi.fn(() => (modelName: string) => ({ modelName })),
}));

import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL,
  RATE_LIMIT_FRIENDLY_MESSAGE,
  generateStructuredJson,
} from '@/lib/ai/client';

describe('lib/ai/client', () => {
  const originalKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test-key';
  });

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    } else {
      process.env.GOOGLE_GENERATIVE_AI_API_KEY = originalKey;
    }
  });

  it('defaults to current Gemini Flash model', () => {
    expect(DEFAULT_GEMINI_MODEL).toBe('gemini-2.5-flash');
    expect(GEMINI_MODEL).toBe('gemini-2.5-flash');
  });

  it('retries once with validation error on invalid Zod output, then succeeds', async () => {
    const schema = z.object({ skills: z.array(z.string()).min(1) });
    generateTextMock
      .mockResolvedValueOnce({ text: JSON.stringify({ skills: [] }) })
      .mockResolvedValueOnce({ text: JSON.stringify({ skills: ['TypeScript'] }) });

    const result = await generateStructuredJson({
      prompt: 'Extract skills',
      schema,
      fallback: () => ({ skills: ['Fallback'] }),
    });

    expect(generateTextMock).toHaveBeenCalledTimes(2);
    expect(generateTextMock.mock.calls[1][0].prompt).toContain('failed JSON/Zod validation');
    expect(result.isFallback).toBe(false);
    expect(result.data).toEqual({ skills: ['TypeScript'] });
  });

  it('uses safe fallback after retry fails Zod validation', async () => {
    const schema = z.object({ skills: z.array(z.string()).min(1) });
    generateTextMock
      .mockResolvedValueOnce({ text: 'not json' })
      .mockResolvedValueOnce({ text: '{"wrong": true}' });

    const result = await generateStructuredJson({
      prompt: 'Extract skills',
      schema,
      fallback: () => ({ skills: ['SafeFallback'] }),
    });

    expect(generateTextMock).toHaveBeenCalledTimes(2);
    expect(result.isFallback).toBe(true);
    expect(result.data).toEqual({ skills: ['SafeFallback'] });
  });

  it('handles 429 rate-limit errors with friendly message and fallback', async () => {
    const schema = z.object({ skills: z.array(z.string()) });
    generateTextMock.mockRejectedValueOnce(
      Object.assign(new Error('429 Too Many Requests: RESOURCE_EXHAUSTED'), { statusCode: 429 }),
    );

    const result = await generateStructuredJson({
      prompt: 'Extract skills',
      schema,
      fallback: () => ({ skills: ['Cached'] }),
    });

    expect(result.isFallback).toBe(true);
    expect(result.rateLimited).toBe(true);
    expect(result.error).toBe(RATE_LIMIT_FRIENDLY_MESSAGE);
    expect(result.data).toEqual({ skills: ['Cached'] });
  });
});
