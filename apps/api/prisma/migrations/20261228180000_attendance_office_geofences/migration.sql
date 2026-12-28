ALTER TABLE "Branch"
  ADD COLUMN "latitude" DOUBLE PRECISION,
  ADD COLUMN "longitude" DOUBLE PRECISION,
  ADD COLUMN "allowedRadiusMeters" INTEGER;

ALTER TABLE "Branch"
  ADD CONSTRAINT "Branch_attendance_geofence_valid"
  CHECK (
    ("latitude" IS NULL AND "longitude" IS NULL AND "allowedRadiusMeters" IS NULL)
    OR (
      "latitude" BETWEEN -90 AND 90
      AND "longitude" BETWEEN -180 AND 180
      AND "allowedRadiusMeters" BETWEEN 1 AND 10000
    )
  );
