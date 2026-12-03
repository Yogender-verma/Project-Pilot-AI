ALTER TYPE "SkillSource" ADD VALUE IF NOT EXISTS 'PORTFOLIO';

ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "portfolioUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "portfolioPdfPath" TEXT;

CREATE TABLE IF NOT EXISTS "PortfolioProfile" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "error" TEXT,
  "parsedJson" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PortfolioProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PortfolioProfile_userId_key" ON "PortfolioProfile"("userId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'PortfolioProfile_userId_fkey'
  ) THEN
    ALTER TABLE "PortfolioProfile"
      ADD CONSTRAINT "PortfolioProfile_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "PortfolioProfile" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "portfolio_profiles_select_own" ON "PortfolioProfile";
CREATE POLICY "portfolio_profiles_select_own" ON "PortfolioProfile"
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "PortfolioProfile"."userId" AND u."authId" = auth.uid()::text
    )
  );
