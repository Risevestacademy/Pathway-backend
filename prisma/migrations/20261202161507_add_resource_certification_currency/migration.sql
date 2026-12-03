-- AlterTable
ALTER TABLE "Resource" ADD COLUMN     "certificationCurrency" TEXT;

-- Backfill: every existing certification cost is a USD price
UPDATE "Resource" SET "certificationCurrency" = 'USD' WHERE "certificationCost" IS NOT NULL;
