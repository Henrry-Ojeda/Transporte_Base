-- =============================================================================
-- Migración 32: Tabulador Salarial y Tarifas por Viaje en TB_USUARIOS
-- =============================================================================
IF NOT EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.TB_USUARIOS') AND name = 'EsquemaPago'
)
BEGIN
    ALTER TABLE dbo.TB_USUARIOS
    ADD EsquemaPago NVARCHAR(30) NOT NULL CONSTRAINT DF_TB_USUARIOS_EsquemaPago DEFAULT 'SUELDO_FIJO';
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.TB_USUARIOS') AND name = 'ValorDiaUSD'
)
BEGIN
    ALTER TABLE dbo.TB_USUARIOS
    ADD ValorDiaUSD DECIMAL(18, 2) NOT NULL CONSTRAINT DF_TB_USUARIOS_ValorDiaUSD DEFAULT 0;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.TB_USUARIOS') AND name = 'TarifaViajeRutaUSD'
)
BEGIN
    ALTER TABLE dbo.TB_USUARIOS
    ADD TarifaViajeRutaUSD DECIMAL(18, 2) NOT NULL CONSTRAINT DF_TB_USUARIOS_TarifaViajeRutaUSD DEFAULT 0;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.TB_USUARIOS') AND name = 'TarifaViajeCompaniaUSD'
)
BEGIN
    ALTER TABLE dbo.TB_USUARIOS
    ADD TarifaViajeCompaniaUSD DECIMAL(18, 2) NOT NULL CONSTRAINT DF_TB_USUARIOS_TarifaViajeCompaniaUSD DEFAULT 0;
END
GO
