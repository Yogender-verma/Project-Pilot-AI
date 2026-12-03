import 'server-only';
import { Octokit } from '@octokit/rest';
import { prisma } from '@/lib/prisma';
import { decryptToken, encryptToken } from '@/lib/crypto/tokens';
import { rebuildUserSkills } from '@/lib/skills/rebuild';
import { computeAndSaveReadiness } from '@/lib/readiness';
import { isNoValidDreamRoleError } from '@/lib/readiness/pure';

export async function getGithubOctokitForUser(userId: string): Promise<{
  octokit: Octokit;
  providerAccountId: string;
  username: string | null;
} | null> {
  const account = await prisma.connectedAccount.findUnique({
    where: {
      userId_provider: {
        userId,
        provider: 'GITHUB',
      },
    },
    select: {
      providerAccountId: true,
      username: true,
      accessTokenEnc: true,
    },
  });

  if (!account) return null;

  const accessToken = decryptToken(account.accessTokenEnc);
  const octokit = new Octokit({ auth: accessToken });

  return {
    octokit,
    providerAccountId: account.providerAccountId,
    username: account.username,
  };
}

export async function saveGithubConnection(params: {
  userId: string;
  providerAccountId: string;
  username?: string | null;
  accessToken: string;
  scopes?: string | null;
}) {
  const encrypted = encryptToken(params.accessToken);
  const account = await prisma.connectedAccount.upsert({
    where: {
      userId_provider: {
        userId: params.userId,
        provider: 'GITHUB',
      },
    },
    update: {
      providerAccountId: params.providerAccountId,
      username: params.username ?? null,
      accessTokenEnc: encrypted,
      scopes: params.scopes ?? null,
      connectedAt: new Date(),
    },
    create: {
      userId: params.userId,
      provider: 'GITHUB',
      providerAccountId: params.providerAccountId,
      username: params.username ?? null,
      accessTokenEnc: encrypted,
      scopes: params.scopes ?? null,
    },
    select: {
      id: true,
      provider: true,
      username: true,
      connectedAt: true,
    },
  });

  if (params.username) {
    await prisma.user.update({
      where: { id: params.userId },
      data: { githubUrl: `https://github.com/${params.username}` },
    });
  }

  return account;
}

export async function disconnectGithubConnection(userId: string) {
  await prisma.$transaction(async (tx) => {
    await tx.connectedAccount.deleteMany({
      where: { userId, provider: 'GITHUB' },
    });
    await tx.githubRepoCache.deleteMany({
      where: { userId },
    });
    await tx.user.update({
      where: { id: userId },
      data: { githubUrl: null },
    });
  });

  await rebuildUserSkills(userId, { useAi: false });
  try {
    await computeAndSaveReadiness(userId);
  } catch (err) {
    if (!isNoValidDreamRoleError(err)) throw err;
  }
}
