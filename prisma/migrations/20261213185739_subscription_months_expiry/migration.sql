-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'SUBSCRIPTION_EXPIRING';

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "expiryNoticeAt" TIMESTAMP(3),
ADD COLUMN     "months" INTEGER;
