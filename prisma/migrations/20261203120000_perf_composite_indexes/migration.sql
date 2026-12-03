-- Additive performance composite indexes (create-only, idempotent).
-- Safe to run concurrently/online in PostgreSQL; covers hot read paths in readiness,
-- learning paths, notifications, roadmaps, and webhook cleanup.

CREATE INDEX IF NOT EXISTS "YoutubeLink_skillId_qualityScore_idx"
  ON "YoutubeLink"("skillId", "qualityScore");

CREATE INDEX IF NOT EXISTS "YoutubeLink_projectTemplateId_qualityScore_idx"
  ON "YoutubeLink"("projectTemplateId", "qualityScore");

CREATE INDEX IF NOT EXISTS "UserRoadmap_userId_updatedAt_idx"
  ON "UserRoadmap"("userId", "updatedAt");

CREATE INDEX IF NOT EXISTS "UserRoadmap_userId_status_idx"
  ON "UserRoadmap"("userId", "status");

CREATE INDEX IF NOT EXISTS "WebhookEvent_processedAt_receivedAt_idx"
  ON "WebhookEvent"("processedAt", "receivedAt");

CREATE INDEX IF NOT EXISTS "Notification_userId_isRead_createdAt_idx"
  ON "Notification"("userId", "isRead", "createdAt");
