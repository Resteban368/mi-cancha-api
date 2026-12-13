-- Unidades de presentación (catálogo), código de producto y existencias decimales.

-- CreateTable
CREATE TABLE "PresentationUnit" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "abbreviation" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PresentationUnit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PresentationUnit_code_key" ON "PresentationUnit"("code");

-- Unidades iniciales (el super admin puede agregar más desde Catálogos).
INSERT INTO "PresentationUnit" ("id", "code", "name", "abbreviation", "sortOrder", "updatedAt") VALUES
  (gen_random_uuid()::text, 'UNIDAD',     'Unidad',     'und',  1,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'LITRO',      'Litro',      'L',    2,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'MILILITRO',  'Mililitro',  'mL',   3,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GALON',      'Galón',      'gal',  4,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'GRAMO',      'Gramo',      'g',    5,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'KILOGRAMO',  'Kilogramo',  'kg',   6,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'LIBRA',      'Libra',      'lb',   7,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'METRO',      'Metro',      'm',    8,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'PAQUETE',    'Paquete',    'paq',  9,  CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'CAJA',       'Caja',       'caja', 10, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'BOTELLA',    'Botella',    'bot',  11, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'LATA',       'Lata',       'lata', 12, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'BOLSA',      'Bolsa',      'bolsa',13, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'DOCENA',     'Docena',     'doc',  14, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'PAR',        'Par',        'par',  15, CURRENT_TIMESTAMP);

-- Producto: código, unidad y existencias decimales.
ALTER TABLE "Product"
  ADD COLUMN "code" TEXT,
  ADD COLUMN "unitId" TEXT,
  ALTER COLUMN "stock" DROP DEFAULT,
  ALTER COLUMN "stock" SET DATA TYPE DECIMAL(12,3),
  ALTER COLUMN "stock" SET DEFAULT 0,
  ALTER COLUMN "minStock" SET DATA TYPE DECIMAL(12,3);

-- Los productos que ya existen quedan en "Unidad" y con código P-0001, P-0002… por negocio.
UPDATE "Product" SET "unitId" = (SELECT "id" FROM "PresentationUnit" WHERE "code" = 'UNIDAD');
UPDATE "Product" p SET "code" = 'P-' || lpad(n.rn::text, 4, '0')
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "businessId" ORDER BY "createdAt", "id") AS rn
  FROM "Product"
) n
WHERE p."id" = n."id";

ALTER TABLE "Product" ALTER COLUMN "unitId" SET NOT NULL;

-- Ventas y movimientos de stock con cantidades decimales.
ALTER TABLE "SaleItem" ALTER COLUMN "quantity" SET DATA TYPE DECIMAL(12,3);
ALTER TABLE "StockMovement"
  ALTER COLUMN "quantity" SET DATA TYPE DECIMAL(12,3),
  ALTER COLUMN "stockAfter" SET DATA TYPE DECIMAL(12,3);

-- CreateIndex
CREATE INDEX "Product_unitId_idx" ON "Product"("unitId");
CREATE UNIQUE INDEX "Product_businessId_code_key" ON "Product"("businessId", "code");

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "PresentationUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
