import 'server-only';
import { normalizeAlias, tokenizeNormalized } from './normalize';

export interface SkillCatalogEntry {
  id: string;
  slug: string;
  name: string;
  category: string | null;
  aliases: string[];
  contextHints: string[];
}

export interface SkillAliasCatalog {
  aliasMap: Map<string, string[]>;
  skillsById: Map<string, SkillCatalogEntry>;
  skillsBySlug: Map<string, SkillCatalogEntry>;
  normalizedContextHintsBySkillId: Map<string, string[]>;
}

export interface SkillMatchResult {
  skillId: string;
  count: number;
  snippets: string[];
  contextMatched: boolean;
}

const MAX_NGRAM = 3;
const MAX_SNIPPETS = 3;

export function buildSkillAliasCatalog(skills: SkillCatalogEntry[]): SkillAliasCatalog {
  const aliasMap = new Map<string, string[]>();
  const skillsById = new Map<string, SkillCatalogEntry>();
  const skillsBySlug = new Map<string, SkillCatalogEntry>();
  const normalizedContextHintsBySkillId = new Map<string, string[]>();

  const addAlias = (term: string, skillId: string) => {
    const key = normalizeAlias(term);
    if (!key) return;
    const existing = aliasMap.get(key);
    if (!existing) {
      aliasMap.set(key, [skillId]);
    } else if (!existing.includes(skillId)) {
      existing.push(skillId);
    }
  };

  for (const skill of skills) {
    skillsById.set(skill.id, skill);
    skillsBySlug.set(skill.slug, skill);

    addAlias(skill.name, skill.id);
    addAlias(skill.slug.replace(/-/g, ' '), skill.id);
    addAlias(skill.slug, skill.id);
    for (const alias of skill.aliases) {
      addAlias(alias, skill.id);
    }

    const hints = skill.contextHints.map(normalizeAlias).filter(Boolean);
    normalizedContextHintsBySkillId.set(skill.id, hints);
  }

  return {
    aliasMap,
    skillsById,
    skillsBySlug,
    normalizedContextHintsBySkillId,
  };
}

/**
 * Single-pass O(n) n-gram matcher (1 to 3 tokens) over tokenized text.
 * Never iterates over skills x text. Enforces contextHints when configured
 * on a skill for ambiguous aliases.
 */
export function matchSkills(
  text: string,
  catalog: SkillAliasCatalog,
): Map<string, SkillMatchResult> {
  const tokens = tokenizeNormalized(text);
  const rawCounts = new Map<string, { count: number; snippets: string[] }>();
  const observedNgrams = new Set<string>();

  if (tokens.length === 0) {
    return new Map();
  }

  for (let i = 0; i < tokens.length; i++) {
    const t1 = tokens[i];
    const t2 = i + 1 < tokens.length ? `${t1} ${tokens[i + 1]}` : null;
    const t3 = i + 2 < tokens.length ? `${t2} ${tokens[i + 2]}` : null;

    observedNgrams.add(t1);
    if (t2) observedNgrams.add(t2);
    if (t3) observedNgrams.add(t3);

    // Check longest n-gram first (3 -> 2 -> 1) at position i
    const candidates: Array<{ gram: string; len: number }> = [];
    if (t3 && MAX_NGRAM >= 3) candidates.push({ gram: t3, len: 3 });
    if (t2 && MAX_NGRAM >= 2) candidates.push({ gram: t2, len: 2 });
    candidates.push({ gram: t1, len: 1 });

    let matchedAtPos = false;
    for (const { gram, len } of candidates) {
      const skillIds = catalog.aliasMap.get(gram);
      if (!skillIds || skillIds.length === 0) continue;

      const ctxStart = Math.max(0, i - 3);
      const ctxEnd = Math.min(tokens.length, i + len + 3);
      const snippet = tokens.slice(ctxStart, ctxEnd).join(' ');

      for (const skillId of skillIds) {
        let entry = rawCounts.get(skillId);
        if (!entry) {
          entry = { count: 0, snippets: [] };
          rawCounts.set(skillId, entry);
        }
        entry.count += 1;
        if (entry.snippets.length < MAX_SNIPPETS && !entry.snippets.includes(snippet)) {
          entry.snippets.push(snippet);
        }
      }

      if (len > 1) {
        // Record remaining constituent grams for context-hint lookup
        if (len === 3 && t2) observedNgrams.add(t2);
        matchedAtPos = true;
      }
      if (matchedAtPos) break;
    }
  }

  const results = new Map<string, SkillMatchResult>();
  for (const [skillId, data] of rawCounts.entries()) {
    const hints = catalog.normalizedContextHintsBySkillId.get(skillId) ?? [];
    if (hints.length === 0) {
      results.set(skillId, {
        skillId,
        count: data.count,
        snippets: data.snippets,
        contextMatched: true,
      });
      continue;
    }

    let hintMatched = false;
    for (const hint of hints) {
      if (observedNgrams.has(hint)) {
        hintMatched = true;
        break;
      }
    }

    if (hintMatched) {
      results.set(skillId, {
        skillId,
        count: data.count,
        snippets: data.snippets,
        contextMatched: true,
      });
    }
  }

  return results;
}
