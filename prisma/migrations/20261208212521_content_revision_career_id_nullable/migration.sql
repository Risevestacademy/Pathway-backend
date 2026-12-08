-- DropForeignKey
ALTER TABLE "ContentRevision" DROP CONSTRAINT "ContentRevision_careerId_fkey";

-- AlterTable
ALTER TABLE "ContentRevision" ALTER COLUMN "careerId" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "ContentRevision" ADD CONSTRAINT "ContentRevision_careerId_fkey" FOREIGN KEY ("careerId") REFERENCES "Career"("id") ON DELETE SET NULL ON UPDATE CASCADE;
