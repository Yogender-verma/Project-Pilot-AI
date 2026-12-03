const CONTROL_CHAR_EXCEPT_WS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const ANY_CONTROL_OR_NEWLINE_RE = /[\r\n\u0000-\u001f\u007f]/;
const SAFE_LANGUAGE_RE = /^[\p{L}-]{2,20}(?:\s[\p{L}-]{2,20})?$/u;

/**
 * Strips control characters and breaks triple-quote delimiters so untrusted user text
 * cannot escape delimited prompt data blocks.
 */
export function sanitizePromptData(raw: string, maxLength?: number): string {
  const cleaned = raw
    .replace(CONTROL_CHAR_EXCEPT_WS_RE, '')
    .replace(/"""/g, '\'\'\'');
  if (typeof maxLength === 'number' && maxLength > 0 && cleaned.length > maxLength) {
    return cleaned.slice(0, maxLength);
  }
  return cleaned;
}

/**
 * Validates mentor translateLanguage against a strict language-name character whitelist
 * so attackers cannot inject arbitrary prompt directives via the language field.
 */
export function sanitizeTranslateLanguage(raw: string | null | undefined): string | null {
  if (!raw || ANY_CONTROL_OR_NEWLINE_RE.test(raw)) return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed || !SAFE_LANGUAGE_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}
