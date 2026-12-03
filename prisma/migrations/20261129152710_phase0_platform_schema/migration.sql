-- CreateEnum
CREATE TYPE "RoadmapStatus" AS ENUM ('PENDING', 'GENERATING', 'READY', 'FAILED');

-- AlterTable
ALTER TABLE "ResumeProfile" ADD COLUMN     "error" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'PENDING';

-- AlterTable
ALTER TABLE "Skill" ADD COLUMN     "aliases" TEXT[],
ADD COLUMN     "contextHints" TEXT[],
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "linkedinText" TEXT,
ADD COLUMN     "timezone" TEXT NOT NULL DEFAULT 'UTC';

-- AlterTable
ALTER TABLE "UserMilestone" ADD COLUMN     "confidence" DOUBLE PRECISION,
ADD COLUMN     "evidence" JSONB,
ADD COLUMN     "suggested" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "UserProject" ADD COLUMN     "rank" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "roadmapId" TEXT,
ADD COLUMN     "whyForYou" TEXT;

-- AlterTable
ALTER TABLE "UserSkill" ADD COLUMN     "confidence" DOUBLE PRECISION NOT NULL DEFAULT 1,
ADD COLUMN     "evidence" JSONB;

-- AlterTable
ALTER TABLE "YoutubeLink" ADD COLUMN     "qualityScore" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "AppConfig" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "description" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppConfig_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "UserRoadmap" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "roleId" TEXT NOT NULL,
    "status" "RoadmapStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "skillsHash" TEXT,
    "generatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserRoadmap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateLimit" (
    "key" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "RateLimit_pkey" PRIMARY KEY ("key","windowStart")
);

-- CreateTable
CREATE TABLE "GithubRepoCache" (
    "userId" TEXT NOT NULL,
    "repoFullName" TEXT NOT NULL,
    "languages" JSONB NOT NULL,
    "topics" TEXT[],
    "etag" TEXT,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GithubRepoCache_pkey" PRIMARY KEY ("userId","repoFullName")
);

-- CreateIndex
CREATE INDEX "UserRoadmap_userId_idx" ON "UserRoadmap"("userId");

-- CreateIndex
CREATE INDEX "UserRoadmap_roleId_idx" ON "UserRoadmap"("roleId");

-- CreateIndex
CREATE INDEX "UserRoadmap_status_idx" ON "UserRoadmap"("status");

-- CreateIndex
CREATE UNIQUE INDEX "UserRoadmap_userId_roleId_key" ON "UserRoadmap"("userId", "roleId");

-- CreateIndex
CREATE INDEX "RateLimit_windowStart_idx" ON "RateLimit"("windowStart");

-- CreateIndex
CREATE INDEX "GithubRepoCache_userId_fetchedAt_idx" ON "GithubRepoCache"("userId", "fetchedAt");

-- CreateIndex
CREATE INDEX "ActivityDay_userId_date_idx" ON "ActivityDay"("userId", "date");

-- CreateIndex
CREATE INDEX "MilestoneTemplate_projectTemplateId_idx" ON "MilestoneTemplate"("projectTemplateId");

-- CreateIndex
CREATE INDEX "ProjectTemplate_roleId_level_idx" ON "ProjectTemplate"("roleId", "level");

-- CreateIndex
CREATE INDEX "ReadinessSnapshot_userId_roleId_createdAt_idx" ON "ReadinessSnapshot"("userId", "roleId", "createdAt");

-- CreateIndex
CREATE INDEX "Role_isActive_idx" ON "Role"("isActive");

-- CreateIndex
CREATE INDEX "Skill_isActive_idx" ON "Skill"("isActive");

-- CreateIndex
CREATE INDEX "User_targetRoleId_idx" ON "User"("targetRoleId");

-- CreateIndex
CREATE INDEX "User_deletedAt_idx" ON "User"("deletedAt");

-- CreateIndex
CREATE INDEX "UserMilestone_userProjectId_status_idx" ON "UserMilestone"("userProjectId", "status");

-- CreateIndex
CREATE INDEX "UserProject_roadmapId_idx" ON "UserProject"("roadmapId");

-- CreateIndex
CREATE INDEX "UserProject_userId_status_idx" ON "UserProject"("userId", "status");

-- CreateIndex
CREATE INDEX "UserProject_userId_repoFullName_idx" ON "UserProject"("userId", "repoFullName");

-- CreateIndex
CREATE INDEX "UserSkill_userId_source_idx" ON "UserSkill"("userId", "source");

-- CreateIndex
CREATE INDEX "WebhookEvent_receivedAt_idx" ON "WebhookEvent"("receivedAt");

-- CreateIndex
CREATE INDEX "YoutubeLink_kind_idx" ON "YoutubeLink"("kind");

-- AddForeignKey
ALTER TABLE "UserRoadmap" ADD CONSTRAINT "UserRoadmap_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRoadmap" ADD CONSTRAINT "UserRoadmap_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserProject" ADD CONSTRAINT "UserProject_roadmapId_fkey" FOREIGN KEY ("roadmapId") REFERENCES "UserRoadmap"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GithubRepoCache" ADD CONSTRAINT "GithubRepoCache_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
