import { config } from "dotenv";
import { defineConfig } from "prisma/config";

config({ path: ".env.local" });
config();

function resolveMigrationUrl(): string | undefined {
  const raw = (process.env["DATABASE_URL"] || process.env["DIRECT_URL"] || "").trim();
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (
      parsed.hostname.includes("pooler.supabase.com") ||
      parsed.port === "6543" ||
      parsed.searchParams.has("pgbouncer")
    ) {
      parsed.port = "5432";
      parsed.searchParams.delete("pgbouncer");
      return parsed.toString();
    }
  } catch {
    // Fall back to raw URL when non-standard or empty during build-time generate
  }
  return raw;
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "node --experimental-strip-types --conditions=react-server --import ./scripts/register-ts.mjs prisma/seed.ts",
  },
  datasource: {
    url: resolveMigrationUrl(),
  },
});
