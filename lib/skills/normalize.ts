import 'server-only';

/**
 * Normalizes text for deterministic O(n) token matching while preserving
 * programming-language tokens such as c++, c#, .net, node.js, and ci/cd.
 */
export function normalizeText(input: string): string {
  if (!input) return '';
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts word-boundary-safe tokens from normalized text, preserving symbols
 * inside technical identifiers (+, #, ., /, -) while stripping sentence
 * punctuation like commas, parens, and trailing periods.
 */
export function tokenizeNormalized(input: string): string[] {
  const norm = normalizeText(input);
  if (!norm) return [];

  // Match tokens such as ".net", "c++", "c#", "node.js", "ci/cd", "rest-api"
  // while breaking on whitespace and non-token punctuation.
  const rawTokens = norm.match(/(?:\.[a-z0-9+#_-]+|[a-z0-9][a-z0-9+#._/-]*)/g);
  if (!rawTokens) return [];

  const tokens: string[] = [];
  for (let tok of rawTokens) {
    // Strip trailing sentence-ending dots or trailing dashes/slashes, keeping "c++" and "c#"
    tok = tok.replace(/[./-]+$/g, '');
    if (tok.length > 0) {
      tokens.push(tok);
    }
  }
  return tokens;
}

/**
 * Normalizes an alias string so lookup keys match tokenized n-grams exactly.
 */
export function normalizeAlias(alias: string): string {
  return tokenizeNormalized(alias).join(' ');
}
