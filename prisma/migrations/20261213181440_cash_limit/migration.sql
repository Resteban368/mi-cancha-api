-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'CASH_LIMIT';

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "cashLimit" DECIMAL(12,2),
ADD COLUMN     "cashLimitWarnPercent" INTEGER NOT NULL DEFAULT 90;
