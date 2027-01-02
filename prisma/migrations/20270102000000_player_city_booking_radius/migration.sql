-- Restricción de reservas web por distancia: ciudad del jugador, radio por negocio y
-- coordenadas de cada municipio (se cargan en la migración siguiente).
ALTER TABLE "City" ADD COLUMN "latitude" DOUBLE PRECISION, ADD COLUMN "longitude" DOUBLE PRECISION;
ALTER TABLE "User" ADD COLUMN "cityId" TEXT, ADD COLUMN "cityChangedAt" TIMESTAMP(3);
ALTER TABLE "Business" ADD COLUMN "webBookingRadiusKm" INTEGER DEFAULT 30;
ALTER TABLE "User" ADD CONSTRAINT "User_cityId_fkey" FOREIGN KEY ("cityId") REFERENCES "City"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Las cuentas que creó un negocio quedan en la ciudad de ese negocio.
UPDATE "User" u SET "cityId" = b."cityId"
FROM "Business" b
WHERE u."createdByBusinessId" = b."id" AND u."role" = 'JUGADOR' AND b."cityId" IS NOT NULL;
