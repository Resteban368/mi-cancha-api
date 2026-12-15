-- CreateTable
CREATE TABLE "CashCut" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "expectedCash" DECIMAL(12,2) NOT NULL,
    "countedCash" DECIMAL(12,2) NOT NULL,
    "difference" DECIMAL(12,2) NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashCut_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashCut_sessionId_createdAt_idx" ON "CashCut"("sessionId", "createdAt");

-- AddForeignKey
ALTER TABLE "CashCut" ADD CONSTRAINT "CashCut_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "CashSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
