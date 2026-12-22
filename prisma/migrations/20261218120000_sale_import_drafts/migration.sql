CREATE TABLE "SaleImportDraft" (
    "id" TEXT NOT NULL,
    "developmentId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "version" INTEGER NOT NULL DEFAULT 0,
    "analysisAttempts" INTEGER NOT NULL DEFAULT 0,
    "sourceText" TEXT NOT NULL,
    "attachments" JSONB NOT NULL,
    "extraction" JSONB,
    "review" JSONB NOT NULL,
    "applied" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SaleImportDraft_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SaleImportDraft_createdById_developmentId_updatedAt_idx" ON "SaleImportDraft"("createdById", "developmentId", "updatedAt");
ALTER TABLE "SaleImportDraft" ADD CONSTRAINT "SaleImportDraft_developmentId_fkey" FOREIGN KEY ("developmentId") REFERENCES "Development"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SaleImportDraft" ADD CONSTRAINT "SaleImportDraft_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
