ALTER TABLE "CargoOperationalEntry" ADD COLUMN "supersededAt" TIMESTAMP(3);
DROP INDEX "CargoOperationalEntry_attendanceSegmentId_kind_key";
CREATE INDEX "CargoOperationalEntry_attendanceSegmentId_kind_idx"
  ON "CargoOperationalEntry" ("attendanceSegmentId", "kind");
CREATE UNIQUE INDEX "CargoOperationalEntry_active_segment_kind"
  ON "CargoOperationalEntry" ("attendanceSegmentId", "kind") WHERE "supersededAt" IS NULL;
