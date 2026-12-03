import 'server-only';
import { prisma } from '@/lib/prisma';
import {
  APP_CONFIG_SCHEMAS,
  CONFIG_KEYS,
  type ConfigKey,
  type ConfigValues,
} from '@/lib/config/schemas';

export type AppConfigPrismaClient = {
  appConfig: {
    findMany: typeof prisma.appConfig.findMany;
  };
};

interface ConfigCacheEntry {
  values: ConfigValues;
  expiresAt: number;
}

let cachedConfig: ConfigCacheEntry | null = null;
let inFlightLoad: Promise<ConfigValues> | null = null;

export function invalidateConfigCache(): void {
  cachedConfig = null;
  inFlightLoad = null;
}

function validateConfigRows(rows: Array<{ key: string; value: unknown }>): ConfigValues {
  const byKey = new Map<string, unknown>();
  for (const row of rows) {
    byKey.set(row.key, row.value);
  }

  const parsed = {} as Record<ConfigKey, unknown>;
  for (const key of CONFIG_KEYS) {
    if (!byKey.has(key)) {
      throw new Error(
        `Missing required AppConfig key "${key}". Run the database seed to populate AppConfig.`,
      );
    }
    const schema = APP_CONFIG_SCHEMAS[key];
    const result = schema.safeParse(byKey.get(key));
    if (!result.success) {
      const issues = result.error.issues
        .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
        .join('; ');
      throw new Error(`Invalid AppConfig value for "${key}": ${issues}`);
    }
    parsed[key] = result.data;
  }

  return parsed as ConfigValues;
}

export async function getAllConfig(prismaClient?: AppConfigPrismaClient): Promise<ConfigValues> {
  if (prismaClient && prismaClient !== prisma) {
    const rows = await prismaClient.appConfig.findMany({
      select: { key: true, value: true },
    });
    return validateConfigRows(rows);
  }

  const now = Date.now();
  if (cachedConfig && now < cachedConfig.expiresAt) {
    return cachedConfig.values;
  }

  if (!inFlightLoad) {
    inFlightLoad = (async () => {
      try {
        const rows = await prisma.appConfig.findMany({
          select: { key: true, value: true },
        });
        const values = validateConfigRows(rows);
        const ttlMs = values.cache.configTtlMs;
        cachedConfig = {
          values,
          expiresAt: Date.now() + ttlMs,
        };
        return values;
      } finally {
        inFlightLoad = null;
      }
    })();
  }

  return inFlightLoad;
}

export async function getConfig<K extends ConfigKey>(
  key: K,
  prismaClient?: AppConfigPrismaClient,
): Promise<ConfigValues[K]> {
  const all = await getAllConfig(prismaClient);
  return all[key];
}

export {
  APP_CONFIG_SCHEMAS,
  CONFIG_KEYS,
  type ConfigKey,
  type ConfigValues,
} from '@/lib/config/schemas';
