ALTER TABLE "Sale"
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN "cancelledAt" TIMESTAMP(3),
  ADD COLUMN "cancellationReason" TEXT;

DROP INDEX IF EXISTS "Sale_lotId_key";
CREATE UNIQUE INDEX "Sale_one_active_per_lot" ON "Sale"("lotId") WHERE "status" = 'active';
CREATE INDEX "Sale_lotId_status_idx" ON "Sale"("lotId", "status");
CREATE INDEX "Sale_status_createdAt_idx" ON "Sale"("status", "createdAt");

DROP INDEX IF EXISTS "Reservation_lotId_key";
CREATE INDEX "Reservation_lotId_status_idx" ON "Reservation"("lotId", "status");
