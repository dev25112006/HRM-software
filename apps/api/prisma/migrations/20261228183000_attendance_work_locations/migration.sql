CREATE TYPE "AttendanceWorkLocation" AS ENUM ('OFFICE', 'WFH', 'REMOTE');

ALTER TABLE "AttendanceRecord"
ADD COLUMN "workLocation" "AttendanceWorkLocation" NOT NULL DEFAULT 'OFFICE';
