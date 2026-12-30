-- =============================================================================
-- Migración 34: Campo NombreCorto en TB_EMPRESA_CONFIG (100% Dinámico por Hijo)
-- Usado para etiquetas operativas (ej. "Entradas {NombreCorto}") con fallback
-- automático al Nombre Comercial del tenant cuando está vacío.
-- =============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_NAME = 'TB_EMPRESA_CONFIG' AND COLUMN_NAME = 'NombreCorto'
)
BEGIN
    ALTER TABLE dbo.TB_EMPRESA_CONFIG ADD NombreCorto NVARCHAR(80) NULL;
END
GO
