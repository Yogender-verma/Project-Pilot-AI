import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

function extractPrismaTableNames(schemaText: string): string[] {
  const models: string[] = [];
  const modelBlockRegex = /^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm;
  let match: RegExpExecArray | null;
  while ((match = modelBlockRegex.exec(schemaText)) !== null) {
    const modelName = match[1];
    const body = match[2];
    const mapMatch = body.match(/@@map\(\s*["']([^"']+)["']\s*\)/);
    models.push(mapMatch ? mapMatch[1] : modelName);
  }
  return models;
}

function extractRlsEnabledTables(sqlText: string): Set<string> {
  const withoutComments = sqlText
    .replace(/--.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');

  const enabled = new Set<string>();
  const rlsRegex = /ALTER\s+TABLE\s+"([^"]+)"\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY\s*;/gi;
  let match: RegExpExecArray | null;
  while ((match = rlsRegex.exec(withoutComments)) !== null) {
    enabled.add(match[1]);
  }
  return enabled;
}

describe('Part 1: RLS policy coverage against Prisma schema', () => {
  it('enables ROW LEVEL SECURITY for every Prisma model in prisma/rls/policies.sql', () => {
    const schemaPath = path.join(process.cwd(), 'prisma', 'schema.prisma');
    const policiesPath = path.join(process.cwd(), 'prisma', 'rls', 'policies.sql');

    const schemaText = fs.readFileSync(schemaPath, 'utf8');
    const policiesText = fs.readFileSync(policiesPath, 'utf8');

    const tableNames = extractPrismaTableNames(schemaText);
    expect(tableNames.length).toBeGreaterThan(0);

    const rlsEnabledTables = extractRlsEnabledTables(policiesText);
    const missing = tableNames.filter((name) => !rlsEnabledTables.has(name));

    expect(missing).toEqual([]);
  });
});
