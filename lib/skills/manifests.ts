import 'server-only';

/**
 * Extracts raw dependency/package tokens from common ecosystem manifest files
 * so matchSkills() can resolve them against the Skill alias catalog in O(n).
 */
export function extractManifestTokens(filename: string, content: string): string[] {
  const lowerName = filename.toLowerCase();
  const baseName = lowerName.split('/').pop() || lowerName;
  const tokens: string[] = [];

  if (!content.trim()) return tokens;

  if (baseName === 'package.json') {
    try {
      const pkg = JSON.parse(content) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
      };
      tokens.push('node.js');
      for (const section of [pkg.dependencies, pkg.devDependencies, pkg.peerDependencies]) {
        if (!section || typeof section !== 'object') continue;
        for (const dep of Object.keys(section)) {
          tokens.push(dep);
          if (dep.startsWith('@')) {
            const parts = dep.slice(1).split('/');
            tokens.push(...parts);
          }
        }
      }
      return tokens;
    } catch {
      return tokens;
    }
  }

  if (baseName === 'requirements.txt') {
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.split('#')[0].trim();
      if (!line || line.startsWith('-')) continue;
      const pkgName = line.split(/[<>=!~;\[\s]/)[0].trim();
      if (pkgName) tokens.push(pkgName);
    }
    return tokens;
  }

  if (baseName === 'go.mod') {
    tokens.push('go.mod');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('//') || line.startsWith('module ') || line.startsWith('go ')) {
        continue;
      }
      const modMatch = line.match(/^(?:require\s+)?([^\s)]+)/);
      if (modMatch?.[1]) {
        const modPath = modMatch[1];
        const segs = modPath.split('/');
        tokens.push(segs[segs.length - 1]);
      }
    }
    return tokens;
  }

  if (baseName === 'cargo.toml') {
    let inDeps = false;
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.startsWith('[')) {
        inDeps = /dependencies/i.test(line);
        continue;
      }
      if (inDeps && line && !line.startsWith('#')) {
        const key = line.split('=')[0].trim();
        if (key) tokens.push(key);
      }
    }
    return tokens;
  }

  if (baseName === 'composer.json') {
    try {
      const comp = JSON.parse(content) as {
        require?: Record<string, string>;
        'require-dev'?: Record<string, string>;
      };
      for (const section of [comp.require, comp['require-dev']]) {
        if (!section || typeof section !== 'object') continue;
        for (const dep of Object.keys(section)) {
          const parts = dep.split('/');
          tokens.push(dep, ...parts);
        }
      }
      return tokens;
    } catch {
      return tokens;
    }
  }

  if (baseName === 'gemfile') {
    for (const match of content.matchAll(/gem\s+['"]([^'"]+)['"]/g)) {
      if (match[1]) tokens.push(match[1]);
    }
    return tokens;
  }

  if (baseName === 'pom.xml') {
    tokens.push('maven');
    for (const match of content.matchAll(/<artifactId>([^<]+)<\/artifactId>/gi)) {
      if (match[1]) tokens.push(match[1].trim());
    }
    return tokens;
  }

  if (baseName === 'build.gradle' || baseName === 'build.gradle.kts') {
    tokens.push('gradle');
    for (const match of content.matchAll(/['"]([a-zA-Z0-9_.-]+):([a-zA-Z0-9_.-]+)(?::[^'"]+)?['"]/g)) {
      if (match[2]) tokens.push(match[2]);
    }
    return tokens;
  }

  if (baseName.endsWith('.csproj')) {
    tokens.push('.net');
    for (const match of content.matchAll(/Include="([^"]+)"/gi)) {
      if (match[1]) tokens.push(match[1].trim());
    }
    return tokens;
  }

  if (baseName === 'pubspec.yaml') {
    let inDeps = false;
    for (const rawLine of content.split(/\r?\n/)) {
      if (/^(dependencies|dev_dependencies):/.test(rawLine)) {
        inDeps = true;
        continue;
      }
      if (/^\S/.test(rawLine)) {
        inDeps = false;
        continue;
      }
      if (inDeps) {
        const match = rawLine.match(/^\s{2}([a-zA-Z0-9_-]+)\s*:/);
        if (match?.[1]) tokens.push(match[1]);
      }
    }
    return tokens;
  }

  return tokens;
}
