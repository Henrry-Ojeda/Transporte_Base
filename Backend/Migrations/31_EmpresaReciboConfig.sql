-- =============================================================================
-- Migración 31: Configuración Personalizada de Recibo Semanal en TB_EMPRESA_CONFIG
-- =============================================================================
IF NOT EXISTS (
    SELECT 1
    FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.TB_EMPRESA_CONFIG')
      AND name = 'ReciboConfigJson'
)
BEGIN
    ALTER TABLE dbo.TB_EMPRESA_CONFIG
    ADD ReciboConfigJson NVARCHAR(MAX) NULL;
END
GO
