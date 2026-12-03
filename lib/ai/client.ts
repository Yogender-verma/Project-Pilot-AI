import 'server-only';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText, streamText } from 'ai';
import { z } from 'zod';

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

const DEFAULT_JSON_TIMEOUT_MS = 15_000;
const DEFAULT_STREAM_TIMEOUT_MS = 25_000;

export const RATE_LIMIT_FRIENDLY_MESSAGE =
  'AI service is temporarily busy due to rate limits. Please try again in a minute.';

function getGeminiProvider() {
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  if (!apiKey) return null;
  return createGoogleGenerativeAI({ apiKey });
}

export function isRateLimitOrQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { statusCode?: number; status?: number; message?: string; cause?: unknown };
  if (err.statusCode === 429 || err.status === 429) return true;
  const msg = (err.message || '').toLowerCase();
  if (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests')
  ) {
    return true;
  }
  if (err.cause && err.cause !== error) {
    return isRateLimitOrQuotaError(err.cause);
  }
  return false;
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

export interface StructuredAiResult<T> {
  data: T;
  isFallback: boolean;
  rateLimited?: boolean;
  error?: string;
}

/**
 * Runs a Gemini text call expecting JSON, validates with Zod, retries once on
 * transient error or once with the Zod validation error on malformed output,
 * and falls back safely without logging personal data.
 */
export async function generateStructuredJson<T>(params: {
  prompt: string;
  schema: z.ZodType<T>;
  fallback: () => T;
  timeoutMs?: number;
}): Promise<StructuredAiResult<T>> {
  const { prompt, schema, fallback, timeoutMs = DEFAULT_JSON_TIMEOUT_MS } = params;
  const provider = getGeminiProvider();

  if (!provider) {
    return { data: fallback(), isFallback: true };
  }

  const currentPrompt = prompt;
  let lastValidationError: string | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const promptToSend = lastValidationError
        ? `${currentPrompt}\n\nYour previous response failed JSON/Zod validation with this error:\n${lastValidationError}\nReturn ONLY valid JSON matching the requested schema.`
        : currentPrompt;

      const result = await generateText({
        model: provider(GEMINI_MODEL),
        prompt: promptToSend,
        abortSignal: AbortSignal.timeout(timeoutMs),
      });

      const cleaned = stripJsonCodeFences(result.text);
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(cleaned);
      } catch (parseErr) {
        lastValidationError =
          parseErr instanceof Error ? `Invalid JSON: ${parseErr.message}` : 'Invalid JSON output.';
        continue;
      }

      const validated = schema.safeParse(parsedJson);
      if (validated.success) {
        return { data: validated.data, isFallback: false };
      }

      lastValidationError = validated.error.issues
        .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
        .join('; ');
    } catch (error) {
      if (isRateLimitOrQuotaError(error)) {
        console.error('Gemini API rate limit/quota hit.');
        return {
          data: fallback(),
          isFallback: true,
          rateLimited: true,
          error: RATE_LIMIT_FRIENDLY_MESSAGE,
        };
      }

      const errName = error instanceof Error ? error.name : 'UnknownError';
      console.error(`Gemini structured call failed (attempt ${attempt + 1}): ${errName}`);
      // Retry once on transient/timeout errors
    }
  }

  return { data: fallback(), isFallback: true };
}

export async function streamMentorChat(params: {
  systemPrompt: string;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  onFinish?: (text: string) => Promise<void>;
  timeoutMs?: number;
}): Promise<
  | { ok: true; response: Response }
  | { ok: false; status: number; message: string }
> {
  const { systemPrompt, messages, onFinish, timeoutMs = DEFAULT_STREAM_TIMEOUT_MS } = params;
  const provider = getGeminiProvider();

  if (!provider) {
    return {
      ok: false,
      status: 503,
      message: 'AI key is not configured yet. Please add GOOGLE_GENERATIVE_AI_API_KEY to .env.local.',
    };
  }

  // Gemini requires the conversation to begin with a user message.
  const validMessages = [...messages];
  while (validMessages.length > 0 && validMessages[0].role === 'assistant') {
    validMessages.shift();
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await streamText({
        model: provider(GEMINI_MODEL),
        system: systemPrompt,
        messages: validMessages,
        abortSignal: AbortSignal.timeout(timeoutMs),
        onFinish: async ({ text }) => {
          if (onFinish && text) {
            await onFinish(text);
          }
        },
      });

      return { ok: true, response: result.toTextStreamResponse() };
    } catch (error) {
      if (isRateLimitOrQuotaError(error)) {
        console.error('Gemini chat stream rate limit/quota hit.');
        return {
          ok: false,
          status: 429,
          message: RATE_LIMIT_FRIENDLY_MESSAGE,
        };
      }

      const errName = error instanceof Error ? error.name : 'UnknownError';
      console.error(`Gemini chat stream failed (attempt ${attempt + 1}): ${errName}`);
      if (attempt === 1) {
        return {
          ok: false,
          status: 502,
          message: 'AI mentor is temporarily unavailable. Please try again in a minute.',
        };
      }
    }
  }

  return {
    ok: false,
    status: 502,
    message: 'AI mentor is temporarily unavailable. Please try again in a minute.',
  };
}
