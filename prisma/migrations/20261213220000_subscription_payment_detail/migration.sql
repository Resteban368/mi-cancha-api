-- AlterTable
ALTER TABLE "SubscriptionPayment" ADD COLUMN     "courts" INTEGER,
ADD COLUMN     "discountLabel" TEXT,
ADD COLUMN     "discountMonthly" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "planMonthly" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "salesModuleMonthly" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "totalDue" INTEGER NOT NULL DEFAULT 0;
