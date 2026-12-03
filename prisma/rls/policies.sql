-- Defense-in-depth Row Level Security (RLS) policies for Supabase PostgreSQL + Storage.
-- Note: Prisma connects with a privileged server role that bypasses RLS, so all
-- application queries MUST also filter by the authenticated user's ID.

-- 1. Enable RLS on all user-owned, catalog, and webhook tables
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AiMessage" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "ConnectedAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ResumeProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PortfolioProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserSkill" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserRoadmap" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserProject" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserMilestone" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivityDay" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReadinessSnapshot" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "AppConfig" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Role" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Skill" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RoleSkill" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProjectTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProjectTemplateSkill" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MilestoneTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "YoutubeLink" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "WebhookEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RateLimit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "GithubRepoCache" ENABLE ROW LEVEL SECURITY;

-- 2. User policies (User."authId" stores auth.uid()::text)
DROP POLICY IF EXISTS "users_select_own" ON "User";
CREATE POLICY "users_select_own" ON "User"
  FOR SELECT TO authenticated
  USING ("authId" = auth.uid()::text);

DROP POLICY IF EXISTS "users_update_own" ON "User";
CREATE POLICY "users_update_own" ON "User"
  FOR UPDATE TO authenticated
  USING ("authId" = auth.uid()::text)
  WITH CHECK ("authId" = auth.uid()::text);

-- 3. Notification policies
DROP POLICY IF EXISTS "notifications_all_own" ON "Notification";
CREATE POLICY "notifications_all_own" ON "Notification"
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "Notification"."userId" AND u."authId" = auth.uid()::text
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "Notification"."userId" AND u."authId" = auth.uid()::text
    )
  );

-- 7. AiSession & AiMessage policies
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

DROP POLICY IF EXISTS "ai_messages_all_own" ON "AiMessage";
CREATE POLICY "ai_messages_all_own" ON "AiMessage"
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "AiMessage"."userId" AND u."authId" = auth.uid()::text
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "AiMessage"."userId" AND u."authId" = auth.uid()::text
    )
  );

-- 8. New user-owned tables: read own rows only from authenticated browser sessions
-- ConnectedAccount holds encrypted OAuth tokens and has NO policies for anon/authenticated.
DROP POLICY IF EXISTS "connected_accounts_select_own" ON "ConnectedAccount";

DROP POLICY IF EXISTS "resume_profiles_select_own" ON "ResumeProfile";
CREATE POLICY "resume_profiles_select_own" ON "ResumeProfile"
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "ResumeProfile"."userId" AND u."authId" = auth.uid()::text
    )
  );

DROP POLICY IF EXISTS "portfolio_profiles_select_own" ON "PortfolioProfile";
CREATE POLICY "portfolio_profiles_select_own" ON "PortfolioProfile"
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "PortfolioProfile"."userId" AND u."authId" = auth.uid()::text
    )
  );

DROP POLICY IF EXISTS "user_skills_select_own" ON "UserSkill";
CREATE POLICY "user_skills_select_own" ON "UserSkill"
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "UserSkill"."userId" AND u."authId" = auth.uid()::text
    )
  );

DROP POLICY IF EXISTS "user_projects_select_own" ON "UserProject";
CREATE POLICY "user_projects_select_own" ON "UserProject"
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "UserProject"."userId" AND u."authId" = auth.uid()::text
    )
  );

DROP POLICY IF EXISTS "user_milestones_select_own" ON "UserMilestone";
CREATE POLICY "user_milestones_select_own" ON "UserMilestone"
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "UserProject" up
      JOIN "User" u ON u."id" = up."userId"
      WHERE up."id" = "UserMilestone"."userProjectId" AND u."authId" = auth.uid()::text
    )
  );

DROP POLICY IF EXISTS "activity_days_select_own" ON "ActivityDay";
CREATE POLICY "activity_days_select_own" ON "ActivityDay"
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "ActivityDay"."userId" AND u."authId" = auth.uid()::text
    )
  );

DROP POLICY IF EXISTS "user_roadmaps_select_own" ON "UserRoadmap";
CREATE POLICY "user_roadmaps_select_own" ON "UserRoadmap"
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "UserRoadmap"."userId" AND u."authId" = auth.uid()::text
    )
  );

DROP POLICY IF EXISTS "readiness_snapshots_select_own" ON "ReadinessSnapshot";
CREATE POLICY "readiness_snapshots_select_own" ON "ReadinessSnapshot"
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM "User" u
      WHERE u."id" = "ReadinessSnapshot"."userId" AND u."authId" = auth.uid()::text
    )
  );

-- 9. Catalog & config tables: read-only for authenticated users, no writes
DROP POLICY IF EXISTS "app_config_select_authenticated" ON "AppConfig";
CREATE POLICY "app_config_select_authenticated" ON "AppConfig"
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "roles_select_authenticated" ON "Role";
CREATE POLICY "roles_select_authenticated" ON "Role"
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "skills_select_authenticated" ON "Skill";
CREATE POLICY "skills_select_authenticated" ON "Skill"
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "role_skills_select_authenticated" ON "RoleSkill";
CREATE POLICY "role_skills_select_authenticated" ON "RoleSkill"
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "project_templates_select_authenticated" ON "ProjectTemplate";
CREATE POLICY "project_templates_select_authenticated" ON "ProjectTemplate"
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "project_template_skills_select_authenticated" ON "ProjectTemplateSkill";
CREATE POLICY "project_template_skills_select_authenticated" ON "ProjectTemplateSkill"
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "milestone_templates_select_authenticated" ON "MilestoneTemplate";
CREATE POLICY "milestone_templates_select_authenticated" ON "MilestoneTemplate"
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "youtube_links_select_authenticated" ON "YoutubeLink";
CREATE POLICY "youtube_links_select_authenticated" ON "YoutubeLink"
  FOR SELECT TO authenticated
  USING (true);

-- 10. Server-only tables: WebhookEvent, RateLimit, GithubRepoCache have RLS enabled with no anon/authenticated policies.

-- 11. Supabase Storage RLS for private 'resumes' bucket (per-user folders: <uid>/...)
INSERT INTO storage.buckets (id, name, public)
VALUES ('resumes', 'resumes', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "resumes_select_own" ON storage.objects;
CREATE POLICY "resumes_select_own" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'resumes' AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "resumes_insert_own" ON storage.objects;
CREATE POLICY "resumes_insert_own" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'resumes' AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "resumes_update_own" ON storage.objects;
CREATE POLICY "resumes_update_own" ON storage.objects
  FOR UPDATE USING (
    bucket_id = 'resumes' AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "resumes_delete_own" ON storage.objects;
CREATE POLICY "resumes_delete_own" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'resumes' AND (storage.foldername(name))[1] = auth.uid()::text
  );
