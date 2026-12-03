-- Drop legacy Project, Milestone, and Activity tables while keeping Notification and AiMessage.

-- DropForeignKey
ALTER TABLE "Activity" DROP CONSTRAINT IF EXISTS "Activity_projectId_fkey";
ALTER TABLE "Activity" DROP CONSTRAINT IF EXISTS "Activity_userId_fkey";
ALTER TABLE "Milestone" DROP CONSTRAINT IF EXISTS "Milestone_projectId_fkey";
ALTER TABLE "Notification" DROP CONSTRAINT IF EXISTS "Notification_projectId_fkey";
ALTER TABLE "Project" DROP CONSTRAINT IF EXISTS "Project_userId_fkey";

-- AlterTable
ALTER TABLE "Notification" DROP COLUMN IF EXISTS "projectId";

-- DropTable
DROP TABLE IF EXISTS "Activity";
DROP TABLE IF EXISTS "Milestone";
DROP TABLE IF EXISTS "Project";
