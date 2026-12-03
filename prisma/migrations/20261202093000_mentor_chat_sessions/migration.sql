-- Add AiSession table and optional AiMessage.sessionId link with RLS and backfill

CREATE TABLE IF NOT EXISTS "AiSession" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AiSession_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "AiSession"
  DROP CONSTRAINT IF EXISTS "AiSession_userId_fkey";
ALTER TABLE "AiSession"
  ADD CONSTRAINT "AiSession_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "AiSession_userId_updatedAt_idx" ON "AiSession"("userId", "updatedAt");
CREATE INDEX IF NOT EXISTS "AiSession_userId_createdAt_idx" ON "AiSession"("userId", "createdAt");

ALTER TABLE "AiMessage" ADD COLUMN IF NOT EXISTS "sessionId" TEXT;

ALTER TABLE "AiMessage"
  DROP CONSTRAINT IF EXISTS "AiMessage_sessionId_fkey";
ALTER TABLE "AiMessage"
  ADD CONSTRAINT "AiMessage_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "AiSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "AiMessage_sessionId_createdAt_idx" ON "AiMessage"("sessionId", "createdAt");

-- Backfill any pre-existing AiMessage rows with null sessionId into one AiSession per user
DO $$
DECLARE
  rec RECORD;
  new_session_id TEXT;
  first_q TEXT;
  clean_title TEXT;
BEGIN
  FOR rec IN
    SELECT "userId", MIN("createdAt") AS min_at, MAX("createdAt") AS max_at
    FROM "AiMessage"
    WHERE "sessionId" IS NULL
    GROUP BY "userId"
  LOOP
    new_session_id := 'mig_' || replace(gen_random_uuid()::text, '-', '');

    SELECT "content" INTO first_q
    FROM "AiMessage"
    WHERE "userId" = rec."userId" AND "sessionId" IS NULL AND "role" = 'user'
    ORDER BY "createdAt" ASC
    LIMIT 1;

    clean_title := trim(regexp_replace(coalesce(first_q, 'Previous mentor chat'), '\s+', ' ', 'g'));
    IF length(clean_title) > 50 THEN
      clean_title := rtrim(substring(clean_title from 1 for 47)) || '...';
    END IF;
    IF length(clean_title) = 0 THEN
      clean_title := 'Previous mentor chat';
    END IF;

    INSERT INTO "AiSession" ("id", "userId", "title", "createdAt", "updatedAt")
    VALUES (new_session_id, rec."userId", clean_title, rec.min_at, rec.max_at);

    UPDATE "AiMessage"
    SET "sessionId" = new_session_id
    WHERE "userId" = rec."userId" AND "sessionId" IS NULL;
  END LOOP;
END $$;

ALTER TABLE "AiSession" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "ai_sessions_all_own" ON "AiSession";
CREATE POLICY "ai_sessions_all_own" ON "AiSession"
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "AiSession"."userId" AND u."authId" = auth.uid()::text
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "AiSession"."userId" AND u."authId" = auth.uid()::text
    )
  );
