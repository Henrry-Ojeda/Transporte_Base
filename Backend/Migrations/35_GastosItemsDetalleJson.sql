-- =============================================================================
-- Migración 35: Desglose opcional de ítems de factura en TB_GASTOS_OPERATIVOS
-- Guarda ItemsJson cuando una factura/recibo o mensaje contiene múltiples ítems.
-- =============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_NAME = 'TB_GASTOS_OPERATIVOS' AND COLUMN_NAME = 'ItemsJson'
)
BEGIN
    ALTER TABLE dbo.TB_GASTOS_OPERATIVOS ADD ItemsJson NVARCHAR(MAX) NULL;
END
GO
