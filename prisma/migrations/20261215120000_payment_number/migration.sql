-- Consecutivo de pagos por negocio (Pago #1, #2…): lo asigna la base al insertar,
-- así no depende de qué versión de la API cree el pago y dos cobros a la vez no repiten número.
ALTER TABLE "Business" ADD COLUMN "paymentSeq" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Payment" ADD COLUMN "number" INTEGER NOT NULL DEFAULT 0;

-- Los pagos que ya existen se numeran por fecha dentro de cada negocio.
UPDATE "Payment" p
SET "number" = n.rn
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY "businessId" ORDER BY "receivedAt", id) AS rn
  FROM "Payment"
) n
WHERE p.id = n.id;

UPDATE "Business" b
SET "paymentSeq" = COALESCE(
  (SELECT MAX(p."number") FROM "Payment" p WHERE p."businessId" = b.id), 0
);

CREATE UNIQUE INDEX "Payment_businessId_number_key" ON "Payment"("businessId", "number");

-- Al insertar un pago sin número (0), toma el siguiente del negocio. El UPDATE bloquea la fila
-- del negocio hasta el final de la transacción, y un rollback no deja huecos.
CREATE FUNCTION payment_assign_number() RETURNS trigger AS $$
BEGIN
  IF NEW."number" IS NULL OR NEW."number" = 0 THEN
    UPDATE "Business" SET "paymentSeq" = "paymentSeq" + 1
    WHERE id = NEW."businessId"
    RETURNING "paymentSeq" INTO NEW."number";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER payment_assign_number
BEFORE INSERT ON "Payment"
FOR EACH ROW EXECUTE FUNCTION payment_assign_number();
