-- Migración 27: Soporte Dual Ruta + Transporte en TB_FINCAS y TipoServicioId por parada (100% idempotente)
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;

IF COL_LENGTH('dbo.TB_FINCAS', 'TrabajaAmbosServicios') IS NULL
BEGIN
    ALTER TABLE dbo.TB_FINCAS
        ADD TrabajaAmbosServicios BIT NOT NULL CONSTRAINT DF_TB_FINCAS_TrabajaAmbosServicios DEFAULT (0);
END

IF COL_LENGTH('dbo.TB_FINCAS', 'PrecioTransporteLitroUSD') IS NULL
BEGIN
    ALTER TABLE dbo.TB_FINCAS
        ADD PrecioTransporteLitroUSD DECIMAL(18, 4) NULL;
END

IF COL_LENGTH('dbo.TB_RUTAS_RECOLECCION', 'TipoServicioId') IS NULL
BEGIN
    ALTER TABLE dbo.TB_RUTAS_RECOLECCION
        ADD TipoServicioId INT NULL;
END
