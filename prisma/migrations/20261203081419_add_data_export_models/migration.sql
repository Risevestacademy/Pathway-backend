CREATE TYPE "DataExportStatus" AS ENUM ('PENDING', 'BUILDING', 'SENT', 'FAILED');

CREATE TABLE "DataExportRequest" (
  "id"          TEXT NOT NULL,
  "userId"      TEXT NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "succeededAt" TIMESTAMP(3),
  CONSTRAINT "DataExportRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DataExportRequest_userId_succeededAt_idx"
  ON "DataExportRequest"("userId", "succeededAt");

CREATE TABLE "DataExport" (
  "id"        TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "status"    "DataExportStatus" NOT NULL DEFAULT 'PENDING',
  "file"      BYTEA,
  "attempts"  INTEGER NOT NULL DEFAULT 0,
  "usedAt"    TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DataExport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DataExport_requestId_key" ON "DataExport"("requestId");
CREATE UNIQUE INDEX "DataExport_tokenHash_key" ON "DataExport"("tokenHash");
CREATE INDEX "DataExport_status_idx"   ON "DataExport"("status");
CREATE INDEX "DataExport_expiresAt_idx" ON "DataExport"("expiresAt");

ALTER TABLE "DataExportRequest"
  ADD CONSTRAINT "DataExportRequest_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DataExport"
  ADD CONSTRAINT "DataExport_requestId_fkey"
  FOREIGN KEY ("requestId") REFERENCES "DataExportRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DataExport"
  ADD CONSTRAINT "DataExport_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;