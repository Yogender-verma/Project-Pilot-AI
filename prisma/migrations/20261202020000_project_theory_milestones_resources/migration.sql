ALTER TABLE "Skill"
  ADD COLUMN IF NOT EXISTS "resources" JSONB;

ALTER TABLE "ProjectTemplate"
  ADD COLUMN IF NOT EXISTS "theory" JSONB;

ALTER TABLE "MilestoneTemplate"
  ADD COLUMN IF NOT EXISTS "commitMessage" TEXT,
  ADD COLUMN IF NOT EXISTS "expectedOutcome" TEXT;
