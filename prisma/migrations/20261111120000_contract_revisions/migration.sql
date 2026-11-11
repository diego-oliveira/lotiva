CREATE TABLE "ContractRevision" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "reason" TEXT,
    "snapshot" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractRevision_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ContractRevision_contractId_version_key" ON "ContractRevision"("contractId", "version");
CREATE INDEX "ContractRevision_createdAt_idx" ON "ContractRevision"("createdAt");

ALTER TABLE "ContractRevision" ADD CONSTRAINT "ContractRevision_contractId_fkey"
FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ContractRevision" ADD CONSTRAINT "ContractRevision_createdById_fkey"
FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
