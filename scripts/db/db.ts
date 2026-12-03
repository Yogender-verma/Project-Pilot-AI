import { config as loadDotenv } from 'dotenv';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

let envLoaded = false;

/**
 * Loads `.env.local` (preferred in Next.js) and `.env` once before resolving DB settings.
 */
export function loadScriptEnv(): void {
  if (envLoaded) return;
  loadDotenv({ path: '.env.local', quiet: true });
  loadDotenv({ quiet: true });
  envLoaded = true;
}

/**
 * Converts a Supabase transaction-pooler DATABASE_URL (port 6543, pgbouncer=true)
 * into a session-pooler URL (port 5432) suitable for CLI scripts.
 */
export function resolveSessionPoolerUrl(rawUrl?: string): string {
  loadScriptEnv();
  const value = (rawUrl ?? process.env.DATABASE_URL ?? '').trim();
  if (!value) {
    throw new Error(
      'DATABASE_URL is not set. Add DATABASE_URL to .env.local before running this script.',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('DATABASE_URL is not a valid connection URL.');
  }

  if (parsed.protocol === 'prisma+postgres:') {
    return value;
  }

  const isSupabasePooler = parsed.hostname.includes('pooler.supabase.com');
  if (isSupabasePooler || parsed.port === '6543' || parsed.searchParams.has('pgbouncer')) {
    parsed.port = '5432';
    parsed.searchParams.delete('pgbouncer');
  } else if (!parsed.port) {
    parsed.port = '5432';
  }

  return parsed.toString();
}

export interface ScriptPrismaHandle {
  prisma: PrismaClient;
  pool: Pool;
  disconnect: () => Promise<void>;
}

/**
 * Creates an isolated PrismaClient for CLI scripts using the session pooler (port 5432)
 * and a bounded PostgreSQL connection timeout.
 */
export function createScriptPrismaClient(options?: {
  connectionTimeoutMillis?: number;
}): ScriptPrismaHandle {
  loadScriptEnv();
  const connectionString = resolveSessionPoolerUrl();
  const connectionTimeoutMillis = options?.connectionTimeoutMillis ?? 10_000;

  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis,
    max: 3,
  });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  return {
    prisma,
    pool,
    async disconnect() {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}

function redactUrls(text: string): string {
  return text.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_DB_URL]');
}

function extractNestedDetails(err: unknown): { codes: string[]; messages: string[] } {
  const codes: string[] = [];
  const messages: string[] = [];
  const queue: unknown[] = [err];
  const seen = new Set<unknown>();

  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur || typeof cur !== 'object' || seen.has(cur)) continue;
    seen.add(cur);

    const rec = cur as {
      code?: unknown;
      message?: unknown;
      cause?: unknown;
      errors?: unknown;
    };
    if (typeof rec.code === 'string' && rec.code.trim()) {
      codes.push(rec.code.trim());
    }
    if (typeof rec.message === 'string' && rec.message.trim()) {
      messages.push(rec.message.trim());
    }
    if (rec.cause) queue.push(rec.cause);
    if (Array.isArray(rec.errors)) {
      for (const inner of rec.errors) queue.push(inner);
    }
  }

  return { codes, messages };
}

/**
 * Produces a concise, non-empty, secret-safe diagnostic message for script failures.
 */
export function formatScriptDbError(err: unknown): string {
  if (!(err instanceof Error)) {
    return redactUrls(String(err || 'Unknown database error'));
  }

  const anyErr = err as Error & {
    code?: string;
    meta?: Record<string, unknown>;
  };
  const { codes, messages } = extractNestedDetails(err);
  const primaryCode = anyErr.code || codes[0] || '';
  const allText = messages.join(' | ');

  const isUnreachable =
    ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'P1001'].includes(
      primaryCode,
    ) ||
    /connection terminated|timeout expired|connect ECONNREFUSED|Can't reach database server/i.test(
      allText,
    );

  if (isUnreachable) {
    const model =
      anyErr.meta && typeof anyErr.meta.modelName === 'string'
        ? ` (model=${anyErr.meta.modelName})`
        : '';
    return `Cannot reach PostgreSQL database via session pooler (port 5432)${model} [${primaryCode || anyErr.name}]. Verify DATABASE_URL in .env.local, network access, and Supabase availability.`;
  }

  const cleanLines = messages
    .map((m) => redactUrls(m.replace(/\s+/g, ' ').trim()))
    .filter((m) => m && !/^Invalid `prisma\..*` invocation:?$/i.test(m));

  const codeTag = primaryCode ? ` [${primaryCode}]` : '';
  const detail = cleanLines[0] || `${anyErr.name}: operation failed without a driver message`;
  const metaPart = anyErr.meta ? ` meta=${redactUrls(JSON.stringify(anyErr.meta))}` : '';
  return `${detail}${codeTag}${metaPart}`;
}
