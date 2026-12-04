-- AlterTable
ALTER TABLE "RevisionSession" ADD COLUMN     "approvedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "RevisionSession_status_approvedAt_id_idx" ON "RevisionSession"("status", "approvedAt", "id");

UPDATE "RevisionSession" s
SET "approvedAt" = r."createdAt"
FROM (
  SELECT "sessionId", MAX("createdAt") AS "createdAt"
  FROM "Review"
  WHERE "decision" = 'APPROVED' AND "sessionId" IS NOT NULL
  GROUP BY "sessionId"
) r
WHERE s."id" = r."sessionId" AND s."status" IN ('APPROVED', 'PUBLISHED');

UPDATE "RevisionSession"
SET "approvedAt" = "updatedAt"
WHERE "status" = 'APPROVED' AND "approvedAt" IS NULL;
