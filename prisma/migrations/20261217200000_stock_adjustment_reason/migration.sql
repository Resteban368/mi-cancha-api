-- Motivo de los ajustes de stock (rotura, vencido, robo…). Columna opcional: los
-- ajustes anteriores quedan en null y los informes los siguen sumando como ajustes.
CREATE TYPE "StockAdjustmentReason" AS ENUM ('CONTEO', 'ROTURA', 'VENCIDO', 'ROBO', 'CONSUMO_INTERNO', 'CORTESIA', 'OTRO');

ALTER TABLE "StockMovement" ADD COLUMN "reason" "StockAdjustmentReason";
