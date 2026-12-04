CREATE TYPE "LandingReviewStatus" AS ENUM ('LEGACY', 'AUTO_CREATED', 'PENDING', 'CREATED', 'MERGED', 'DISCARDED');
ALTER TABLE "landing_submissions"
  ALTER COLUMN "leadId" DROP NOT NULL,
  ADD COLUMN "phoneKey" TEXT,
  ADD COLUMN "reviewStatus" "LandingReviewStatus" NOT NULL DEFAULT 'LEGACY',
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "resolvedAt" TIMESTAMPTZ(3),
  ADD COLUMN "resolvedById" TEXT;
ALTER TABLE "landing_submissions" ADD CONSTRAINT "landing_submissions_resolvedById_fkey"
  FOREIGN KEY ("resolvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "landing_submissions" ADD CONSTRAINT "landing_review_state"
  CHECK (("reviewStatus" <> 'PENDING' OR ("leadId" IS NULL AND "phoneKey" IS NOT NULL))
    AND ("reviewStatus" NOT IN ('AUTO_CREATED', 'CREATED', 'MERGED') OR "leadId" IS NOT NULL)
    AND ("reviewStatus" <> 'DISCARDED' OR "leadId" IS NULL));
CREATE INDEX "landing_submissions_reviewStatus_receivedAt_id_idx" ON "landing_submissions"("reviewStatus", "receivedAt", "id");
CREATE INDEX "landing_submissions_phoneKey_idx" ON "landing_submissions"("phoneKey");
