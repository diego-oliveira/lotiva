ALTER TABLE "ExternalIntegrationRequest"
ADD COLUMN "operation" TEXT NOT NULL DEFAULT 'draft.create',
ADD COLUMN "proposalId" TEXT,
ADD COLUMN "saleId" TEXT;

DROP INDEX "ExternalIntegrationRequest_draftId_key";
CREATE INDEX "ExternalIntegrationRequest_draftId_idx" ON "ExternalIntegrationRequest"("draftId");
CREATE INDEX "ExternalIntegrationRequest_proposalId_idx" ON "ExternalIntegrationRequest"("proposalId");
CREATE INDEX "ExternalIntegrationRequest_saleId_idx" ON "ExternalIntegrationRequest"("saleId");

ALTER TABLE "ExternalIntegrationRequest"
ADD CONSTRAINT "ExternalIntegrationRequest_proposalId_fkey"
FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE SET NULL ON UPDATE CASCADE,
ADD CONSTRAINT "ExternalIntegrationRequest_saleId_fkey"
FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
