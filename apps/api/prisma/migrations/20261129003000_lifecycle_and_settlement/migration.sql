-- Add settlement terminal states without rewriting existing balance rows.
ALTER TYPE "TimeDebtStatus" ADD VALUE IF NOT EXISTS 'SETTLED';
ALTER TYPE "TimeCreditStatus" ADD VALUE IF NOT EXISTS 'SETTLED';

-- Personal journal deletion is now recoverable and structured fields are additive.
ALTER TABLE "PersonalJournalEntry"
  ADD COLUMN "workStartAt" TIMESTAMP(3),
  ADD COLUMN "workEndAt" TIMESTAMP(3),
  ADD COLUMN "tasks" JSONB,
  ADD COLUMN "goals" JSONB,
  ADD COLUMN "progress" TEXT,
  ADD COLUMN "notes" TEXT,
  ADD COLUMN "results" TEXT,
  ADD COLUMN "deletedAt" TIMESTAMP(3);

DROP INDEX IF EXISTS "PersonalJournalEntry_authorId_visibility_idx";
CREATE INDEX "PersonalJournalEntry_authorId_visibility_deletedAt_idx"
  ON "PersonalJournalEntry" ("authorId", "visibility", "deletedAt");

-- Announcements retain their identity while supporting edit/archive/restore.
ALTER TABLE "Announcement"
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "archivedAt" TIMESTAMP(3);

DROP INDEX IF EXISTS "Announcement_createdAt_idx";
CREATE INDEX "Announcement_archivedAt_createdAt_idx"
  ON "Announcement" ("archivedAt", "createdAt");
