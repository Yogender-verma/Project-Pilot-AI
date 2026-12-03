CREATE INDEX IF NOT EXISTS "UserProject_userId_rank_idx" ON "UserProject"("userId", "rank");
CREATE INDEX IF NOT EXISTS "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "Notification_userId_isRead_idx" ON "Notification"("userId", "isRead");
