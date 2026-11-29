ALTER TABLE "User"
  ADD COLUMN "deletedAt" TIMESTAMP(3),
  ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "EmailChangeOtp" (
  "id"          TEXT NOT NULL,
  "userId"      TEXT NOT NULL,
  "targetEmail" TEXT NOT NULL,
  "codeHash"    TEXT NOT NULL,
  "expiresAt"   TIMESTAMP(3) NOT NULL,
  "attempts"    INTEGER NOT NULL DEFAULT 0,
  "consumedAt"  TIMESTAMP(3),
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmailChangeOtp_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmailChangeOtp_userId_idx" ON "EmailChangeOtp"("userId");

ALTER TABLE "EmailChangeOtp"
  ADD CONSTRAINT "EmailChangeOtp_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;