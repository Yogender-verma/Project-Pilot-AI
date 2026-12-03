/**
 * Restricts rendered markdown links to safe http/https URLs only.
 * Rejects javascript:, data:, vbscript:, relative/empty, or malformed URLs.
 */
export function sanitizeExternalUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Reject non-absolute or invalid URLs cleanly
  }
  return null;
}

/**
 * Normalizes partial streamed markdown so unclosed syntax markers (**, *, `, ``` fences)
 * never flash raw literal symbols while tokens are still arriving.
 */
export function sanitizeStreamingMarkdown(raw: string): string {
  if (!raw) return '';

  // Count triple-backtick fence delimiters outside inline code.
  const fenceMatches = raw.match(/(^|\n)[ \t]*```/g);
  const insideUnclosedFence = Boolean(fenceMatches && fenceMatches.length % 2 === 1);

  if (insideUnclosedFence) {
    // Temporarily close the open fence so CodeBlock renders cleanly while streaming.
    return `${raw}\n\`\`\``;
  }

  // Only examine text after the last completed fenced code block.
  const lastFenceEnd = raw.lastIndexOf('```');
  const prefix = lastFenceEnd >= 0 ? raw.slice(0, lastFenceEnd + 3) : '';
  let tail = lastFenceEnd >= 0 ? raw.slice(lastFenceEnd + 3) : raw;

  // Strip trailing standalone backticks at the end, or close an unclosed inline backtick.
  if (tail.endsWith('`') && !tail.endsWith('``')) {
    const before = tail.slice(0, -1);
    const backtickCountBefore = (before.match(/`/g) || []).length;
    if (backtickCountBefore % 2 === 0) {
      tail = before;
    }
  }
  const inlineBackticks = (tail.match(/`/g) || []).length;
  if (inlineBackticks % 2 === 1) {
    tail = `${tail}\``;
  }

  // Handle unclosed bold (**text) cleanly without leaving dangling literal **.
  // Ignore backtick-wrapped content when counting markdown ** markers.
  const nonCodeTail = tail.replace(/`[^`]*`/g, '');
  const boldMarkers = (nonCodeTail.match(/\*\*/g) || []).length;
  if (boldMarkers % 2 === 1) {
    if (/\*\*$/.test(tail)) {
      tail = tail.replace(/\*\*$/, '');
    } else if (/\*\*[^*]+$/.test(tail)) {
      tail = `${tail}**`;
    } else {
      tail = tail.replace(/\*\*(?!.*\*\*)/, '');
    }
  }

  // Handle unclosed single * italic (excluding ** bold pairs and list bullets like "\n* ").
  const cleanedForSingleStar = tail
    .replace(/`[^`]*`/g, '')
    .replace(/\*\*/g, '')
    .replace(/(^|\n)[ \t]*\*\s+/g, '$1  ');
  const singleStars = (cleanedForSingleStar.match(/\*/g) || []).length;
  if (singleStars % 2 === 1) {
    if (/\*$/.test(tail)) {
      tail = tail.replace(/\*$/, '');
    } else if (/\*[^*\n]+$/.test(tail)) {
      tail = `${tail}*`;
    }
  }

  return prefix + tail;
}
