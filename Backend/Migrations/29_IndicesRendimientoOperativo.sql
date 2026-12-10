-- Migración 29: Índices compuestos de rendimiento operativo (100% idempotente, no bloqueante)
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TB_RUTAS_RECOLECCION_Ciclo_Finca' AND object_id = OBJECT_ID('dbo.TB_RUTAS_RECOLECCION'))
BEGIN
    CREATE NONCLUSTERED INDEX IX_TB_RUTAS_RECOLECCION_Ciclo_Finca
        ON dbo.TB_RUTAS_RECOLECCION (CicloId, FincaId)
        INCLUDE (Litros, EsAcida, TipoLeche, PrecioLitroUSDAplicado, CicloLiquidacionId, EsDiferido);
END

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TB_RUTAS_RECOLECCION_CicloLiq_Finca' AND object_id = OBJECT_ID('dbo.TB_RUTAS_RECOLECCION'))
BEGIN
    CREATE NONCLUSTERED INDEX IX_TB_RUTAS_RECOLECCION_CicloLiq_Finca
        ON dbo.TB_RUTAS_RECOLECCION (CicloLiquidacionId, FincaId)
        INCLUDE (Litros, EsAcida, TipoLeche, PrecioLitroUSDAplicado)
        WHERE CicloLiquidacionId IS NOT NULL;
END

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TB_PAGOS_LIQUIDACION_Ciclo_Finca_Estado' AND object_id = OBJECT_ID('dbo.TB_PAGOS_LIQUIDACION'))
BEGIN
    CREATE NONCLUSTERED INDEX IX_TB_PAGOS_LIQUIDACION_Ciclo_Finca_Estado
        ON dbo.TB_PAGOS_LIQUIDACION (CicloId, FincaId, EstadoPago)
        INCLUDE (TipoLeche, TotalUSD, TotalNetoBs, FechaPago);
END

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TB_CONTROL_COMPANIAS_Ciclo_Compania_Estado' AND object_id = OBJECT_ID('dbo.TB_CONTROL_COMPANIAS'))
BEGIN
    CREATE NONCLUSTERED INDEX IX_TB_CONTROL_COMPANIAS_Ciclo_Compania_Estado
        ON dbo.TB_CONTROL_COMPANIAS (CicloId, CompaniaId, Estado)
        INCLUDE (LitrosDespachados, LitrosRecibidosCompania, TipoLeche, Fecha);
END

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TB_CONTROL_RUTAS_Ciclo_Estado' AND object_id = OBJECT_ID('dbo.TB_CONTROL_RUTAS'))
BEGIN
    CREATE NONCLUSTERED INDEX IX_TB_CONTROL_RUTAS_Ciclo_Estado
        ON dbo.TB_CONTROL_RUTAS (CicloId, Estado)
        INCLUDE (Fecha, UsuarioId);
END
