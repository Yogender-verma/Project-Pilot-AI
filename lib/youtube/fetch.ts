import 'server-only';
import { prisma } from '@/lib/prisma';
import { getAllConfig, type AppConfigPrismaClient } from '@/lib/config';
import type { ConfigValues } from '@/lib/config/schemas';

export type YoutubeFetchPrismaClient = AppConfigPrismaClient & {
  skill: { findMany: typeof prisma.skill.findMany };
  projectTemplate: { findMany: typeof prisma.projectTemplate.findMany };
  youtubeLink: {
    createMany: typeof prisma.youtubeLink.createMany;
    deleteMany?: typeof prisma.youtubeLink.deleteMany;
    update?: typeof prisma.youtubeLink.update;
  };
};

export interface YoutubeVideoDetailsItem {
  id: string;
  snippet?: {
    title?: string;
    channelTitle?: string;
    defaultAudioLanguage?: string;
    defaultLanguage?: string;
  };
  contentDetails?: {
    duration?: string;
  };
  statistics?: {
    viewCount?: string;
    likeCount?: string;
  };
}

export interface ScoredYoutubeCandidate {
  videoId: string;
  url: string;
  title: string;
  channel: string;
  qualityScore: number;
}

export function parseIsoDurationSeconds(iso: string | undefined): number {
  if (!iso) return 0;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 0;
  const hours = Number(match[1] || 0);
  const mins = Number(match[2] || 0);
  const secs = Number(match[3] || 0);
  return hours * 3600 + mins * 60 + secs;
}

export function filterAndScoreYoutubeVideos(
  items: YoutubeVideoDetailsItem[],
  cfg: Pick<
    ConfigValues['youtube'],
    'language' | 'minDurationSeconds' | 'maxDurationSeconds' | 'minLikeViewRatio'
  >,
): ScoredYoutubeCandidate[] {
  const scored: ScoredYoutubeCandidate[] = [];
  const targetLang = cfg.language.toLowerCase();

  for (const item of items) {
    if (!item.id || !item.snippet?.title) continue;

    const durationSec = parseIsoDurationSeconds(item.contentDetails?.duration);
    if (durationSec < cfg.minDurationSeconds || durationSec > cfg.maxDurationSeconds) {
      continue;
    }

    const audioLang = (
      item.snippet.defaultAudioLanguage ||
      item.snippet.defaultLanguage ||
      cfg.language
    ).toLowerCase();
    if (!audioLang.startsWith(targetLang)) {
      continue;
    }

    const views = Number(item.statistics?.viewCount || 0);
    const likes = Number(item.statistics?.likeCount || 0);
    const ratio = views > 0 ? likes / views : 0;
    if (views <= 0 || ratio < cfg.minLikeViewRatio) {
      continue;
    }

    const qualityScore = Number((ratio * 100 + Math.log10(views)).toFixed(3));
    scored.push({
      videoId: item.id,
      url: `https://www.youtube.com/watch?v=${encodeURIComponent(item.id)}`,
      title: item.snippet.title.trim(),
      channel: (item.snippet.channelTitle || 'YouTube').trim(),
      qualityScore,
    });
  }

  scored.sort((a, b) => b.qualityScore - a.qualityScore);
  return scored;
}

export interface YoutubeFetchSummary {
  inserted: number;
  unitsUsed: number;
  stoppedByQuota: boolean;
  skillsProcessed: number;
  projectsProcessed: number;
}

export async function fetchYoutubeLinksForUnlinkedTargets(params?: {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  prismaClient?: YoutubeFetchPrismaClient;
}): Promise<YoutubeFetchSummary> {
  const apiKey = (params?.apiKey ?? process.env.YOUTUBE_API_KEY)?.trim();
  if (!apiKey) {
    throw new Error(
      'YOUTUBE_API_KEY is not configured. Add YOUTUBE_API_KEY to .env.local before running youtube:fetch.',
    );
  }

  const db = params?.prismaClient ?? prisma;
  const doFetch = params?.fetchImpl ?? fetch;
  const config = await getAllConfig(params?.prismaClient);
  const ytCfg = config.youtube;
  const lpCfg = config.learningPath;

  let unitsUsed = 0;
  let inserted = 0;
  let stoppedByQuota = false;
  let skillsProcessed = 0;
  let projectsProcessed = 0;

  const queryAndVerifyVideos = async (
    queryText: string,
    limit: number,
  ): Promise<ScoredYoutubeCandidate[] | null> => {
    const costNeeded = ytCfg.searchCostUnits + ytCfg.videoDetailsCostUnits;
    if (unitsUsed + costNeeded > ytCfg.dailyQuotaUnits) {
      stoppedByQuota = true;
      return null;
    }

    const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
    searchUrl.searchParams.set('part', 'snippet');
    searchUrl.searchParams.set('type', 'video');
    searchUrl.searchParams.set('q', queryText);
    searchUrl.searchParams.set('maxResults', String(ytCfg.maxResultsPerQuery));
    searchUrl.searchParams.set('relevanceLanguage', ytCfg.language);
    searchUrl.searchParams.set('key', apiKey);

    unitsUsed += ytCfg.searchCostUnits;
    const searchRes = await doFetch(searchUrl.toString());
    if (!searchRes.ok) {
      let reason = '';
      try {
        const errBody = (await searchRes.json()) as {
          error?: { message?: string; errors?: Array<{ reason?: string }> };
        };
        const r = errBody?.error?.errors?.[0]?.reason;
        const m = errBody?.error?.message;
        reason = [r, m].filter(Boolean).join(': ');
      } catch {
        // ignore JSON parse failure
      }
      throw new Error(
        `YouTube search API returned HTTP ${searchRes.status}${reason ? ` (${reason})` : ''}`,
      );
    }
    const searchJson = (await searchRes.json()) as {
      items?: Array<{ id?: { videoId?: string } }>;
    };

    const candidateIds = Array.from(
      new Set(
        (searchJson.items || [])
          .map((it) => it.id?.videoId)
          .filter((id): id is string => Boolean(id && /^[a-zA-Z0-9_-]{6,20}$/.test(id))),
      ),
    );
    if (candidateIds.length === 0) return [];

    const videosUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
    videosUrl.searchParams.set('part', 'snippet,contentDetails,statistics');
    videosUrl.searchParams.set('id', candidateIds.join(','));
    videosUrl.searchParams.set('key', apiKey);

    unitsUsed += ytCfg.videoDetailsCostUnits;
    const detailsRes = await doFetch(videosUrl.toString());
    if (!detailsRes.ok) {
      let reason = '';
      try {
        const errBody = (await detailsRes.json()) as {
          error?: { message?: string; errors?: Array<{ reason?: string }> };
        };
        const r = errBody?.error?.errors?.[0]?.reason;
        const m = errBody?.error?.message;
        reason = [r, m].filter(Boolean).join(': ');
      } catch {
        // ignore JSON parse failure
      }
      throw new Error(
        `YouTube videos API returned HTTP ${detailsRes.status}${reason ? ` (${reason})` : ''}`,
      );
    }
    const detailsJson = (await detailsRes.json()) as {
      items?: YoutubeVideoDetailsItem[];
    };

    const verifiedIds = new Set(candidateIds);
    const verifiedItems = (detailsJson.items || []).filter((item) => verifiedIds.has(item.id));
    return filterAndScoreYoutubeVideos(verifiedItems, ytCfg).slice(0, limit);
  };

  // 1. Skills without links
  const skillsWithoutLinks = await db.skill.findMany({
    where: { isActive: true, links: { none: {} } },
    select: { id: true, name: true },
    orderBy: { slug: 'asc' },
  });

  for (const skill of skillsWithoutLinks) {
    const picked = await queryAndVerifyVideos(`${skill.name} tutorial`, lpCfg.videosPerSkill);
    if (picked === null) break;
    skillsProcessed += 1;

    if (picked.length > 0) {
      await db.youtubeLink.createMany({
        data: picked.map((v) => ({
          kind: 'SKILL',
          skillId: skill.id,
          url: v.url,
          title: v.title,
          channel: v.channel,
          qualityScore: v.qualityScore,
        })),
        skipDuplicates: true,
      });
      inserted += picked.length;
    }
  }

  // 2. ProjectTemplates without links
  if (!stoppedByQuota) {
    const projectsWithoutLinks = await db.projectTemplate.findMany({
      where: { links: { none: {} } },
      select: { id: true, title: true },
      orderBy: [{ roleId: 'asc' }, { orderIndex: 'asc' }],
    });

    for (const proj of projectsWithoutLinks) {
      const picked = await queryAndVerifyVideos(
        `${proj.title} build tutorial`,
        lpCfg.videosPerProject,
      );
      if (picked === null) break;
      projectsProcessed += 1;

      if (picked.length > 0) {
        await db.youtubeLink.createMany({
          data: picked.map((v) => ({
            kind: 'PROJECT',
            projectTemplateId: proj.id,
            url: v.url,
            title: v.title,
            channel: v.channel,
            qualityScore: v.qualityScore,
          })),
          skipDuplicates: true,
        });
        inserted += picked.length;
      }
    }
  }

  return {
    inserted,
    unitsUsed,
    stoppedByQuota,
    skillsProcessed,
    projectsProcessed,
  };
}

const STOP_WORDS = new Set([
  'with',
  'and',
  'for',
  'the',
  'from',
  'using',
  'into',
  'build',
  'app',
  'application',
  'web',
  'system',
  'platform',
  'end',
]);

function extractMatchTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9.+/\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

export function extractYoutubeVideoId(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.includes('youtu.be')) {
      const id = parsed.pathname.replace(/^\//, '').split('/')[0];
      return id && /^[a-zA-Z0-9_-]{6,20}$/.test(id) ? id : null;
    }
    const v = parsed.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) return v;
  } catch {
    // ignore malformed URL
  }
  return null;
}

export function scoreProjectVideoRelevance(params: {
  videoTitle: string;
  projectTitle: string;
  techStackNames: string[];
  skillNames: string[];
}): { relevanceScore: number; matchedKeywords: string[] } {
  const titleLower = params.videoTitle.toLowerCase();
  const keywords = Array.from(
    new Set([
      ...extractMatchTokens(params.projectTitle),
      ...params.techStackNames.flatMap(extractMatchTokens),
      ...params.skillNames.flatMap(extractMatchTokens),
    ]),
  );

  const matchedKeywords: string[] = [];
  for (const kw of keywords) {
    // Strip punctuation variants like next.js -> nextjs as well
    const cleanKw = kw.replace(/\./g, '');
    if (titleLower.includes(kw) || (cleanKw.length >= 3 && titleLower.includes(cleanKw))) {
      matchedKeywords.push(kw);
    }
  }

  let score = matchedKeywords.length * 1.5;
  if (/(tutorial|project|build|course|crash course|from scratch|full stack)/i.test(titleLower)) {
    score += 1.0;
  }
  if (/(#shorts|\bshorts\b|unboxing|music video|podcast)/i.test(titleLower)) {
    score -= 3.0;
  }
  return {
    relevanceScore: Number(score.toFixed(2)),
    matchedKeywords,
  };
}

export interface ProjectVideoAuditEntry {
  templateId: string;
  roleSlug: string;
  level: string;
  title: string;
  status: 'verified' | 'replaced' | 'no_video' | 'needs_review';
  videoUrl: string | null;
  videoTitle: string | null;
  relevanceScore: number;
  qualityScore: number;
  compositeScore: number;
  note: string;
}

export interface ProjectVideoAuditReport {
  totalTemplates: number;
  verifiedCount: number;
  replacedCount: number;
  noVideoCount: number;
  needsReviewCount: number;
  unitsUsed: number;
  stoppedByQuota: boolean;
  entries: ProjectVideoAuditEntry[];
}

async function fetchYoutubeDetailsBatch(params: {
  videoIds: string[];
  apiKey: string;
  doFetch: typeof fetch;
}): Promise<YoutubeVideoDetailsItem[]> {
  const items: YoutubeVideoDetailsItem[] = [];
  for (let i = 0; i < params.videoIds.length; i += 50) {
    const chunk = params.videoIds.slice(i, i + 50);
    if (chunk.length === 0) continue;
    const url = new URL('https://www.googleapis.com/youtube/v3/videos');
    url.searchParams.set('part', 'snippet,contentDetails,statistics');
    url.searchParams.set('id', chunk.join(','));
    url.searchParams.set('key', params.apiKey);
    const res = await params.doFetch(url.toString());
    if (!res.ok) {
      throw new Error(`YouTube videos.list returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as { items?: YoutubeVideoDetailsItem[] };
    if (Array.isArray(json.items)) {
      items.push(...json.items);
    }
  }
  return items;
}

/**
 * Verifies every ProjectTemplate's YouTube link against duration, language,
 * likes/views, and title/tech relevance, searches replacements for missing or
 * irrelevant templates within daily quota, keeps at most 1 best video per
 * template, and outputs a "needs review" report.
 */
export async function auditAndVerifyProjectVideos(params?: {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  prismaClient?: YoutubeFetchPrismaClient;
}): Promise<ProjectVideoAuditReport> {
  const apiKey = (params?.apiKey ?? process.env.YOUTUBE_API_KEY)?.trim();
  if (!apiKey) {
    throw new Error('YOUTUBE_API_KEY is not configured in environment.');
  }

  const db = params?.prismaClient ?? prisma;
  const doFetch = params?.fetchImpl ?? fetch;
  const config = await getAllConfig(params?.prismaClient);
  const ytCfg = config.youtube;

  const templates = await db.projectTemplate.findMany({
    select: {
      id: true,
      title: true,
      level: true,
      orderIndex: true,
      theory: true,
      role: { select: { slug: true } },
      skills: { include: { skill: { select: { name: true } } } },
      links: { where: { kind: 'PROJECT' }, orderBy: { qualityScore: 'desc' } },
    },
    orderBy: [{ roleId: 'asc' }, { level: 'asc' }, { orderIndex: 'asc' }],
  });

  // Collect all existing video IDs in 1-2 batched videos.list calls (~1 unit per 50 IDs)
  const existingIds = Array.from(
    new Set(
      templates
        .flatMap((t) => t.links.map((l) => extractYoutubeVideoId(l.url)))
        .filter((id): id is string => Boolean(id)),
    ),
  );

  let unitsUsed = Math.ceil(existingIds.length / 50) * ytCfg.videoDetailsCostUnits;
  let stoppedByQuota = false;

  const existingDetails =
    existingIds.length > 0
      ? await fetchYoutubeDetailsBatch({ videoIds: existingIds, apiKey, doFetch })
      : [];
  const detailsById = new Map(existingDetails.map((d) => [d.id, d]));

  const entries: ProjectVideoAuditEntry[] = [];
  let verifiedCount = 0;
  let replacedCount = 0;
  let noVideoCount = 0;
  let needsReviewCount = 0;

  for (const tpl of templates) {
    const theoryObj = tpl.theory as { techStack?: Array<{ name?: string }> } | null;
    const techStackNames = Array.isArray(theoryObj?.techStack)
      ? theoryObj.techStack.map((t) => t.name || '').filter(Boolean)
      : [];
    const skillNames = tpl.skills.map((s) => s.skill.name);

    const evaluateCandidateItems = (items: YoutubeVideoDetailsItem[]) => {
      const qualityPassed = filterAndScoreYoutubeVideos(items, ytCfg);
      return qualityPassed
        .map((cand) => {
          const rel = scoreProjectVideoRelevance({
            videoTitle: cand.title,
            projectTitle: tpl.title,
            techStackNames,
            skillNames,
          });
          const compositeScore = Number((cand.qualityScore + rel.relevanceScore).toFixed(3));
          return { ...cand, ...rel, compositeScore };
        })
        .filter((c) => c.relevanceScore >= ytCfg.projectMinRelevanceScore)
        .sort((a, b) => b.compositeScore - a.compositeScore);
    };

    const existingItemsForTpl = tpl.links
      .map((l) => extractYoutubeVideoId(l.url))
      .filter((id): id is string => Boolean(id))
      .map((id) => detailsById.get(id))
      .filter((d): d is YoutubeVideoDetailsItem => Boolean(d));

    const existingCandidates = evaluateCandidateItems(existingItemsForTpl);
    if (existingCandidates.length > 0) {
      const best = existingCandidates[0];
      const existingMatch = tpl.links.find((l) => extractYoutubeVideoId(l.url) === best.videoId);
      if (existingMatch && db.youtubeLink.deleteMany && tpl.links.length > 1) {
        await db.youtubeLink.deleteMany({
          where: {
            kind: 'PROJECT',
            projectTemplateId: tpl.id,
            id: { not: existingMatch.id },
          },
        });
      }
      if (existingMatch && db.youtubeLink.update) {
        await db.youtubeLink.update({
          where: { id: existingMatch.id },
          data: {
            title: best.title,
            channel: best.channel,
            qualityScore: best.compositeScore,
          },
        });
      }

      const isNeedsReview = best.compositeScore < ytCfg.projectNeedsReviewScore;
      if (isNeedsReview) needsReviewCount += 1;
      verifiedCount += 1;
      entries.push({
        templateId: tpl.id,
        roleSlug: tpl.role.slug,
        level: tpl.level,
        title: tpl.title,
        status: isNeedsReview ? 'needs_review' : 'verified',
        videoUrl: best.url,
        videoTitle: best.title,
        relevanceScore: best.relevanceScore,
        qualityScore: best.qualityScore,
        compositeScore: best.compositeScore,
        note: isNeedsReview
          ? `Low composite score (${best.compositeScore} < ${ytCfg.projectNeedsReviewScore})`
          : `Matched [${best.matchedKeywords.slice(0, 4).join(', ')}]`,
      });
      continue;
    }

    // No passing existing video -> clean stale project links & search YouTube
    if (db.youtubeLink.deleteMany && tpl.links.length > 0) {
      await db.youtubeLink.deleteMany({
        where: { kind: 'PROJECT', projectTemplateId: tpl.id },
      });
    }

    const costNeeded = ytCfg.searchCostUnits + ytCfg.videoDetailsCostUnits;
    if (unitsUsed + costNeeded > ytCfg.dailyQuotaUnits) {
      stoppedByQuota = true;
      noVideoCount += 1;
      needsReviewCount += 1;
      entries.push({
        templateId: tpl.id,
        roleSlug: tpl.role.slug,
        level: tpl.level,
        title: tpl.title,
        status: 'no_video',
        videoUrl: null,
        videoTitle: null,
        relevanceScore: 0,
        qualityScore: 0,
        compositeScore: 0,
        note: 'Quota cap reached before searching replacement video',
      });
      continue;
    }

    const primaryTech = techStackNames[0] || skillNames[0] || '';
    const queryText = `${tpl.title} ${primaryTech} project tutorial`.trim();
    const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
    searchUrl.searchParams.set('part', 'snippet');
    searchUrl.searchParams.set('type', 'video');
    searchUrl.searchParams.set('q', queryText);
    searchUrl.searchParams.set('maxResults', String(ytCfg.maxResultsPerQuery));
    searchUrl.searchParams.set('relevanceLanguage', ytCfg.language);
    searchUrl.searchParams.set('key', apiKey);

    unitsUsed += ytCfg.searchCostUnits;
    const searchRes = await doFetch(searchUrl.toString());
    if (!searchRes.ok) {
      throw new Error(`YouTube search API returned HTTP ${searchRes.status}`);
    }
    const searchJson = (await searchRes.json()) as {
      items?: Array<{ id?: { videoId?: string } }>;
    };
    const candidateIds = Array.from(
      new Set(
        (searchJson.items || [])
          .map((it) => it.id?.videoId)
          .filter((id): id is string => Boolean(id && /^[a-zA-Z0-9_-]{6,20}$/.test(id))),
      ),
    );

    let bestNew: ReturnType<typeof evaluateCandidateItems>[number] | null = null;
    if (candidateIds.length > 0) {
      unitsUsed += ytCfg.videoDetailsCostUnits;
      const detailsItems = await fetchYoutubeDetailsBatch({
        videoIds: candidateIds,
        apiKey,
        doFetch,
      });
      const ranked = evaluateCandidateItems(detailsItems);
      bestNew = ranked[0] ?? null;
    }

    if (!bestNew) {
      noVideoCount += 1;
      needsReviewCount += 1;
      entries.push({
        templateId: tpl.id,
        roleSlug: tpl.role.slug,
        level: tpl.level,
        title: tpl.title,
        status: 'no_video',
        videoUrl: null,
        videoTitle: null,
        relevanceScore: 0,
        qualityScore: 0,
        compositeScore: 0,
        note: `No candidate passed relevance >= ${ytCfg.projectMinRelevanceScore} for "${queryText}"`,
      });
      continue;
    }

    await db.youtubeLink.createMany({
      data: [
        {
          kind: 'PROJECT',
          projectTemplateId: tpl.id,
          url: bestNew.url,
          title: bestNew.title,
          channel: bestNew.channel,
          qualityScore: bestNew.compositeScore,
        },
      ],
      skipDuplicates: true,
    });

    const isNeedsReview = bestNew.compositeScore < ytCfg.projectNeedsReviewScore;
    if (isNeedsReview) needsReviewCount += 1;
    replacedCount += 1;
    entries.push({
      templateId: tpl.id,
      roleSlug: tpl.role.slug,
      level: tpl.level,
      title: tpl.title,
      status: isNeedsReview ? 'needs_review' : 'replaced',
      videoUrl: bestNew.url,
      videoTitle: bestNew.title,
      relevanceScore: bestNew.relevanceScore,
      qualityScore: bestNew.qualityScore,
      compositeScore: bestNew.compositeScore,
      note: isNeedsReview
        ? `Low composite score (${bestNew.compositeScore} < ${ytCfg.projectNeedsReviewScore})`
        : `Replaced via search [${bestNew.matchedKeywords.slice(0, 4).join(', ')}]`,
    });
  }

  return {
    totalTemplates: templates.length,
    verifiedCount,
    replacedCount,
    noVideoCount,
    needsReviewCount,
    unitsUsed,
    stoppedByQuota,
    entries,
  };
}
