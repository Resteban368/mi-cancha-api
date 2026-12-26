-- Consecutivo del comprobante. Los pagos existentes se numeran por fecha de registro.
ALTER TABLE "SubscriptionPayment" ADD COLUMN "number" INTEGER;

UPDATE "SubscriptionPayment" p SET "number" = n.rn
FROM (
  SELECT "id", ROW_NUMBER() OVER (ORDER BY "createdAt", "id") AS rn
  FROM "SubscriptionPayment"
) n
WHERE p."id" = n."id";

CREATE SEQUENCE "SubscriptionPayment_number_seq" AS INTEGER OWNED BY "SubscriptionPayment"."number";
SELECT setval('"SubscriptionPayment_number_seq"', COALESCE(MAX("number"), 0) + 1, false) FROM "SubscriptionPayment";

ALTER TABLE "SubscriptionPayment"
  ALTER COLUMN "number" SET DEFAULT nextval('"SubscriptionPayment_number_seq"'),
  ALTER COLUMN "number" SET NOT NULL;

CREATE UNIQUE INDEX "SubscriptionPayment_number_key" ON "SubscriptionPayment"("number");
