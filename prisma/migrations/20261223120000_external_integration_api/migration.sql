-- AlterTable
ALTER TABLE "SaleImportDraft" ADD COLUMN     "integrationKeyId" TEXT;

-- CreateTable
CREATE TABLE "ExternalIntegrationKey" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "hint" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "scopes" TEXT[],
    "createdById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalIntegrationKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalIntegrationGrant" (
    "apiKeyId" TEXT NOT NULL,
    "developmentId" TEXT NOT NULL,

    CONSTRAINT "ExternalIntegrationGrant_pkey" PRIMARY KEY ("apiKeyId","developmentId")
);

-- CreateTable
CREATE TABLE "ExternalIntegrationRequest" (
    "id" TEXT NOT NULL,
    "apiKeyId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "draftId" TEXT,
    "response" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalIntegrationRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalIntegrationAudit" (
    "id" TEXT NOT NULL,
    "apiKeyId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "developmentId" TEXT,
    "requester" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalIntegrationAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalIntegrationRateBucket" (
    "apiKeyId" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ExternalIntegrationRateBucket_pkey" PRIMARY KEY ("apiKeyId","windowStart")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExternalIntegrationKey_tokenHash_key" ON "ExternalIntegrationKey"("tokenHash");

-- CreateIndex
CREATE INDEX "ExternalIntegrationKey_createdById_createdAt_idx" ON "ExternalIntegrationKey"("createdById", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalIntegrationRequest_draftId_key" ON "ExternalIntegrationRequest"("draftId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalIntegrationRequest_apiKeyId_idempotencyKey_key" ON "ExternalIntegrationRequest"("apiKeyId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ExternalIntegrationAudit_apiKeyId_createdAt_idx" ON "ExternalIntegrationAudit"("apiKeyId", "createdAt");

-- AddForeignKey
ALTER TABLE "SaleImportDraft" ADD CONSTRAINT "SaleImportDraft_integrationKeyId_fkey" FOREIGN KEY ("integrationKeyId") REFERENCES "ExternalIntegrationKey"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalIntegrationKey" ADD CONSTRAINT "ExternalIntegrationKey_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalIntegrationGrant" ADD CONSTRAINT "ExternalIntegrationGrant_apiKeyId_fkey" FOREIGN KEY ("apiKeyId") REFERENCES "ExternalIntegrationKey"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalIntegrationGrant" ADD CONSTRAINT "ExternalIntegrationGrant_developmentId_fkey" FOREIGN KEY ("developmentId") REFERENCES "Development"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalIntegrationRequest" ADD CONSTRAINT "ExternalIntegrationRequest_apiKeyId_fkey" FOREIGN KEY ("apiKeyId") REFERENCES "ExternalIntegrationKey"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalIntegrationRequest" ADD CONSTRAINT "ExternalIntegrationRequest_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "SaleImportDraft"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalIntegrationAudit" ADD CONSTRAINT "ExternalIntegrationAudit_apiKeyId_fkey" FOREIGN KEY ("apiKeyId") REFERENCES "ExternalIntegrationKey"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalIntegrationRateBucket" ADD CONSTRAINT "ExternalIntegrationRateBucket_apiKeyId_fkey" FOREIGN KEY ("apiKeyId") REFERENCES "ExternalIntegrationKey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
