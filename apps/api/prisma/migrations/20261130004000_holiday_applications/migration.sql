CREATE TABLE "HolidayApplication" (
  "id" UUID NOT NULL,
  "holidayId" UUID NOT NULL,
  "attendanceId" UUID NOT NULL,
  "previousStatus" "AttendanceStatus",
  "previousStatuses" "AttendanceStatus"[] NOT NULL DEFAULT ARRAY[]::"AttendanceStatus"[],
  "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "appliedUpdatedAt" TIMESTAMP(3) NOT NULL,
  "cancelledAt" TIMESTAMP(3),
  CONSTRAINT "HolidayApplication_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "HolidayApplication_holidayId_fkey" FOREIGN KEY ("holidayId") REFERENCES "Holiday"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "HolidayApplication_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "AttendanceRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "HolidayApplication_holidayId_attendanceId_key" ON "HolidayApplication"("holidayId", "attendanceId");
CREATE INDEX "HolidayApplication_attendanceId_cancelledAt_idx" ON "HolidayApplication"("attendanceId", "cancelledAt");
CREATE UNIQUE INDEX "HolidayApplication_one_active_per_attendance" ON "HolidayApplication"("attendanceId") WHERE "cancelledAt" IS NULL;
