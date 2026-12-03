import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

function walkTsFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkTsFiles(p, out);
    else if (/\.(ts|tsx)$/.test(ent.name)) out.push(p);
  }
  return out;
}

function stripCommentsAndImports(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('//') && !line.trimStart().startsWith('import '))
    .join('\n');
}

const LEGACY_PENDING_REMOVAL = new Set<string>();

describe('No-hardcoding guardrail', () => {
  it('forbids literal role/skill names and numeric score weights in lib/ and app/actions/', () => {
    const rolesDir = path.join(process.cwd(), 'data', 'roles');
    const skillsDir = path.join(process.cwd(), 'data', 'skills');

    const roleNames: string[] = [];
    for (const f of fs.readdirSync(rolesDir).filter((n) => n.endsWith('.json'))) {
      const role = JSON.parse(fs.readFileSync(path.join(rolesDir, f), 'utf8')) as { name: string };
      roleNames.push(role.name);
    }

    const skillNames: string[] = [];
    for (const f of fs.readdirSync(skillsDir).filter((n) => n.endsWith('.json'))) {
      const items = JSON.parse(fs.readFileSync(path.join(skillsDir, f), 'utf8')) as Array<{ name: string }>;
      for (const s of items) {
        // Check multi-char skill names as quoted literals to avoid matching English words like "go"
        if (s.name.length >= 3) skillNames.push(s.name);
      }
    }

    const files = [
      ...walkTsFiles(path.join(process.cwd(), 'lib')),
      ...walkTsFiles(path.join(process.cwd(), 'app', 'actions')),
    ];

    const violations: string[] = [];
    const weightLiteralPattern = /\b(skillsScoreWeight|projectsScoreWeight|consistencyScoreWeight|coreSkillMultiplier)\s*[:=]\s*\d+(\.\d+)?/i;
    const scoreWeightObjectPattern = /scoreWeights\s*[:=]\s*\{[^}]*\b(skills|projects|consistency)\s*:\s*\d+/i;

    for (const absPath of files) {
      const rel = path.normalize(path.relative(process.cwd(), absPath));
      if (LEGACY_PENDING_REMOVAL.has(rel)) continue;

      const code = stripCommentsAndImports(fs.readFileSync(absPath, 'utf8'));

      for (const rName of roleNames) {
        const quoted = new RegExp(`['"\`]${rName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`);
        if (quoted.test(code)) {
          violations.push(`${rel}: contains literal role name "${rName}"`);
        }
      }

      for (const sName of skillNames) {
        const quoted = new RegExp(`['"\`]${sName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`);
        if (quoted.test(code)) {
          violations.push(`${rel}: contains literal skill name "${sName}"`);
        }
      }

      if (weightLiteralPattern.test(code) || scoreWeightObjectPattern.test(code)) {
        violations.push(`${rel}: contains hardcoded numeric score weight`);
      }
    }

    expect(violations).toEqual([]);
  });
});
