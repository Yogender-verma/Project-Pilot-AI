import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT_DIR = process.cwd();

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const rel = specifier.slice(2);
    const candidates = [
      path.join(ROOT_DIR, rel + '.ts'),
      path.join(ROOT_DIR, rel + '.tsx'),
      path.join(ROOT_DIR, rel, 'index.ts'),
      path.join(ROOT_DIR, rel),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
  }

  if ((specifier.startsWith('./') || specifier.startsWith('../')) && !path.extname(specifier)) {
    const parentPath = context.parentURL
      ? path.dirname(new URL(context.parentURL).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
      : ROOT_DIR;
    const candidates = [
      path.resolve(parentPath, specifier + '.ts'),
      path.resolve(parentPath, specifier + '.tsx'),
      path.resolve(parentPath, specifier, 'index.ts'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
  }

  return nextResolve(specifier, context);
}
