#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const SECRET_FILENAME_RE =
  /(?:^|\/)(?:\.env(?!\.example$)(?:\.[^/]+)?|.*\.pem|.*\.key|.*\.p12|.*\.pfx|.*\.token|credentials\.json|secrets\.[^/]+|.*service[-_]?account.*\.json)$/i;

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts',
  '.json', '.md', '.yml', '.yaml', '.sql', '.prisma', '.txt',
  '.sh', '.ps1', '.css', '.html', '.svg', '.env', '.example',
]);

const SECRET_PATTERNS = [
  { name: 'PRIVATE_KEY', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { name: 'AWS_ACCESS_KEY', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GOOGLE_API_KEY', re: /\bAIza[0-9A-Za-z\-_]{35}\b/ },
  { name: 'GITHUB_PAT', re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { name: 'STRIPE_OR_OPENAI_SK', re: /\bsk[-_](?:live|test|proj)[-_0-9a-zA-Z]{16,}\b/ },
  { name: 'CLERK_KEY', re: /\b(?:pk|sk)_(?:live|test)_[A-Za-z0-9]{20,}\b/ },
  { name: 'INNGEST_KEY', re: /\b(?:signkey|evtkey)-(?:prod|dev|test)-[a-f0-9]{16,}\b/i },
  { name: 'JWT_TOKEN', re: /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/ },
  { name: 'POSTGRES_URL_WITH_CREDS', re: /\bpostgres(?:ql)?:\/\/[^:\s'"`]+:[^@\s'"`]+@[^\s'"`]+/ },
  {
    name: 'SECRET_ASSIGNMENT',
    re: /(?:SUPABASE_SERVICE_ROLE_KEY|TOKEN_ENCRYPTION_KEY|TOKEN_ENCRYPTION_KEYS_PREVIOUS|GITHUB_CLIENT_SECRET|GITHUB_WEBHOOK_SECRET|CRON_SECRET|INNGEST_SIGNING_KEY|INNGEST_EVENT_KEY|DATABASE_URL|DIRECT_URL|GOOGLE_GENERATIVE_AI_API_KEY|YOUTUBE_API_KEY)\s*=\s*["']?([^\s"'#]{12,})["']?/,
  },
];

function isPlaceholder(raw) {
  const low = raw.toLowerCase();
  return (
    low.includes('your-') ||
    low.includes('your_') ||
    low.includes('placeholder') ||
    low.includes('example') ||
    low.includes('redacted') ||
    low.includes('changeme') ||
    low.includes('test-') ||
    low.includes('-test') ||
    low.includes('_test') ||
    low.includes('fake') ||
    low.includes('dummy') ||
    low.includes('user:pass@') ||
    low.includes('localhost') ||
    low.includes('127.0.0.1') ||
    low.includes('process.env') ||
    low.includes('${') ||
    low.includes('<')
  );
}

function collectFilesFromDir(dir, rootDir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', '.next', 'playwright-report', 'test-results', 'coverage', 'scratch'].includes(entry.name)) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFilesFromDir(full, rootDir, out);
    } else {
      out.push(path.relative(rootDir, full).replace(/\\/g, '/'));
    }
  }
  return out;
}

function getCandidateFiles(rootDir, useGit) {
  if (!useGit) {
    return collectFilesFromDir(rootDir, rootDir);
  }
  try {
    const tracked = execSync('git ls-files', { cwd: rootDir, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const untracked = execSync('git ls-files --others --exclude-standard', {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    return Array.from(new Set([...tracked, ...untracked]));
  } catch {
    return collectFilesFromDir(rootDir, rootDir);
  }
}

export function scanDirectoryForSecrets(rootDir, options = {}) {
  const useGit = options.useGit ?? true;
  const files = getCandidateFiles(rootDir, useGit);
  const findings = [];

  for (const rel of files) {
    if (rel === 'package-lock.json' || rel === 'scripts/checks/check-secrets.mjs') continue;
    if (rel === 'tests/unit/checkSecrets.test.ts') continue;

    if (SECRET_FILENAME_RE.test(rel)) {
      findings.push({ file: rel, line: 0, rule: 'FORBIDDEN_SECRET_FILE' });
      continue;
    }

    const fullPath = path.join(rootDir, rel);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) continue;

    const ext = path.extname(rel).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext) && path.basename(rel) !== '.env.example') continue;

    let content;
    try {
      content = fs.readFileSync(fullPath, 'utf8');
    } catch {
      continue;
    }

    const lines = content.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      for (const pat of SECRET_PATTERNS) {
        const match = line.match(pat.re);
        if (!match) continue;
        if (rel === '.env.example' && pat.name === 'SECRET_ASSIGNMENT') continue;
        if (pat.name === 'SECRET_ASSIGNMENT') {
          if (rel.startsWith('tests/')) continue;
          const isCodeFile = /\.[cm]?[jt]sx?$/.test(rel);
          const rhsRaw = match[0].split('=')[1]?.trim() || '';
          if (isCodeFile && !/^["'`]/.test(rhsRaw)) continue;
        }
        if (isPlaceholder(match[0])) continue;
        if (pat.name === 'SECRET_ASSIGNMENT' && match[1] && isPlaceholder(match[1])) continue;
        if (pat.name === 'POSTGRES_URL_WITH_CREDS' && /\b(?:postgres|test):(?:postgres|test)@/i.test(match[0])) {
          continue;
        }
        findings.push({ file: rel, line: idx + 1, rule: pat.name });
      }
    }
  }

  return findings;
}

const isCli =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

if (isCli) {
  const dirArgIdx = process.argv.indexOf('--dir');
  const targetDir = dirArgIdx !== -1 && process.argv[dirArgIdx + 1]
    ? path.resolve(process.argv[dirArgIdx + 1])
    : process.cwd();
  const useGit = dirArgIdx === -1;

  const findings = scanDirectoryForSecrets(targetDir, { useGit });
  if (findings.length > 0) {
    console.error(`Secret scan failed with ${findings.length} finding(s):`);
    for (const f of findings) {
      console.error(`- ${f.file}${f.line > 0 ? `:${f.line}` : ''} [${f.rule}]`);
    }
    process.exit(1);
  }
  console.log('Secret scan passed: 0 potential secrets found.');
}
