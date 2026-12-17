-- CreateEnum
CREATE TYPE "UserOrigin" AS ENUM ('SELF', 'BUSINESS');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "createdByBusinessId" TEXT,
ADD COLUMN     "origin" "UserOrigin";

-- Relleno de los jugadores que ya existen. No había dato guardado, así que se deduce (aproximado):
--  · Con Google o Apple: se registró solo.
--  · Con clave inicial pendiente (mustChangePassword): la creó un negocio.
--  · Sin proveedor social, sin celular verificado (el registro propio siempre lo verifica) y con
--    una ficha de cliente anterior a la cuenta: la creó el negocio de esa ficha.
--  · Cualquier otro caso: se registró solo.
UPDATE "User" u
SET "origin" = 'SELF'
WHERE u."role" = 'JUGADOR';

UPDATE "User" u
SET "origin" = 'BUSINESS',
    "createdByBusinessId" = (
      SELECT c."businessId" FROM "Customer" c
      WHERE c."userId" = u."id"
      ORDER BY c."createdAt" LIMIT 1
    )
WHERE u."role" = 'JUGADOR'
  AND u."googleSub" IS NULL
  AND u."appleSub" IS NULL
  AND (
    u."mustChangePassword"
    OR (
      u."phoneVerifiedAt" IS NULL
      AND EXISTS (
        SELECT 1 FROM "Customer" c
        WHERE c."userId" = u."id" AND c."createdAt" <= u."createdAt"
      )
    )
  );
