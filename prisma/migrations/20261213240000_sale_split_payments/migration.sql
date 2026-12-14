-- DropIndex
DROP INDEX "Payment_saleId_key";

-- CreateIndex
CREATE INDEX "Payment_saleId_idx" ON "Payment"("saleId");
