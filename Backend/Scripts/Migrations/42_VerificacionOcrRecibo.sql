-- ============================================================================
-- Migración 42: Verificación IA (Gemini) de Recibo de Finca vs Litros
-- Fecha: 2026-12-22
-- Idempotente y segura para ejecutar en todas las BDs PROD/QA/Base
-- ============================================================================
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;

IF COL_LENGTH('dbo.TB_RUTAS_RECOLECCION', 'OcrReciboEstado') IS NULL
BEGIN
    ALTER TABLE dbo.TB_RUTAS_RECOLECCION ADD OcrReciboEstado NVARCHAR(30) NULL;
END

IF COL_LENGTH('dbo.TB_RUTAS_RECOLECCION', 'OcrReciboLitrosDetectados') IS NULL
BEGIN
    ALTER TABLE dbo.TB_RUTAS_RECOLECCION ADD OcrReciboLitrosDetectados DECIMAL(10, 2) NULL;
END

IF COL_LENGTH('dbo.TB_RUTAS_RECOLECCION', 'OcrReciboMensaje') IS NULL
BEGIN
    ALTER TABLE dbo.TB_RUTAS_RECOLECCION ADD OcrReciboMensaje NVARCHAR(300) NULL;
END

IF COL_LENGTH('dbo.TB_RUTAS_RECOLECCION', 'OcrReciboVerificadoAt') IS NULL
BEGIN
    ALTER TABLE dbo.TB_RUTAS_RECOLECCION ADD OcrReciboVerificadoAt DATETIME NULL;
END

IF OBJECT_ID('dbo.TB_PARAMETROS_SISTEMA', 'U') IS NOT NULL
BEGIN
    IF NOT EXISTS (SELECT 1 FROM dbo.TB_PARAMETROS_SISTEMA WHERE Clave = 'OCR_RECIBO_IA_ACTIVO')
    BEGIN
        INSERT INTO dbo.TB_PARAMETROS_SISTEMA (Clave, Valor, Categoria, Descripcion, FechaModificacion, ModificadoPor)
        VALUES (
            'OCR_RECIBO_IA_ACTIVO',
            'true',
            'IA',
            'Habilita la verificación automática con Gemini IA de los litros en la foto del recibo de finca (online y en segundo plano al sincronizar offline).',
            DATEADD(hour, -4, GETUTCDATE()),
            'MIGRACION_42'
        );
    END
END
GO
