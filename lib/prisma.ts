import 'server-only';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import appConfigEntries from '@/data/config/app-config.json';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  pgPool: Pool | undefined;
};

function readPoolConfigDefaults() {
  const cacheEntry = appConfigEntries.find((entry) => entry.key === 'cache')?.value as
    | {
        prismaPoolMax?: number;
        prismaPoolIdleTimeoutMs?: number;
        prismaPoolConnectTimeoutMs?: number;
        prismaStatementTimeoutMs?: number;
      }
    | undefined;

  return {
    max: Number(process.env.DB_POOL_MAX ?? cacheEntry?.prismaPoolMax ?? 5),
    idleTimeoutMillis: Number(
      process.env.DB_POOL_IDLE_TIMEOUT_MS ?? cacheEntry?.prismaPoolIdleTimeoutMs ?? 10_000,
    ),
    connectionTimeoutMillis: Number(
      process.env.DB_POOL_CONNECT_TIMEOUT_MS ?? cacheEntry?.prismaPoolConnectTimeoutMs ?? 15_000,
    ),
    statementTimeoutMs: Number(
      process.env.DB_STATEMENT_TIMEOUT_MS ?? cacheEntry?.prismaStatementTimeoutMs ?? 15_000,
    ),
  };
}

const connectionString = process.env.DATABASE_URL;
const poolDefaults = readPoolConfigDefaults();

const prismaOptions: any = {
  log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
  transactionOptions: {
    maxWait: poolDefaults.connectionTimeoutMillis,
    timeout: poolDefaults.statementTimeoutMs,
  },
};

if (connectionString && connectionString.startsWith('prisma+postgres://')) {
  prismaOptions.accelerateUrl = connectionString;
} else {
  const pool =
    globalForPrisma.pgPool ??
    new Pool({
      connectionString,
      max: poolDefaults.max,
      idleTimeoutMillis: poolDefaults.idleTimeoutMillis,
      connectionTimeoutMillis: poolDefaults.connectionTimeoutMillis,
      statement_timeout: poolDefaults.statementTimeoutMs,
      allowExitOnIdle: true,
    });
  globalForPrisma.pgPool = pool;
  prismaOptions.adapter = new PrismaPg(pool);
}

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient(prismaOptions);

// Persist Prisma + Pool in all environments (including production serverless) so warm instances reuse connections.
globalForPrisma.prisma = prisma;
