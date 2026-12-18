-- ============================================================================
-- Migración 38: Piernas Explícitas de Viajes (TipoMovimiento, TipoServicioId, LitrosCampoAsignados)
-- Propósito: Eliminar heurísticas de texto y cruces de servicios en tickets mixtos
-- (RECEPTORIA_Y_COMPANIA / Servicio Propio + Transporte de Terceros).
-- 100% idempotente y compatible hacia atrás con todas las bases de datos TrazaLac.
-- ============================================================================
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;

-- 1. Asegurar columnas explícitas en TB_CONTROL_COMPANIAS
IF COL_LENGTH('TB_CONTROL_COMPANIAS', 'TipoMovimiento') IS NULL
    ALTER TABLE TB_CONTROL_COMPANIAS ADD TipoMovimiento VARCHAR(30) NULL;

IF COL_LENGTH('TB_CONTROL_COMPANIAS', 'TipoServicioId') IS NULL
    ALTER TABLE TB_CONTROL_COMPANIAS ADD TipoServicioId INT NULL;

IF COL_LENGTH('TB_CONTROL_COMPANIAS', 'LitrosCampoAsignados') IS NULL
    ALTER TABLE TB_CONTROL_COMPANIAS ADD LitrosCampoAsignados INT NULL;

-- 2. Asegurar columnas explícitas en TB_ENTREGAS_COMPANIA
IF COL_LENGTH('TB_ENTREGAS_COMPANIA', 'TipoMovimiento') IS NULL
    ALTER TABLE TB_ENTREGAS_COMPANIA ADD TipoMovimiento VARCHAR(30) NULL;

IF COL_LENGTH('TB_ENTREGAS_COMPANIA', 'TipoServicioId') IS NULL
    ALTER TABLE TB_ENTREGAS_COMPANIA ADD TipoServicioId INT NULL;

IF COL_LENGTH('TB_ENTREGAS_COMPANIA', 'LitrosCampoAsignados') IS NULL
    ALTER TABLE TB_ENTREGAS_COMPANIA ADD LitrosCampoAsignados INT NULL;

GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
-- 3. Backfill determinista de TB_CONTROL_COMPANIAS
UPDATE cc
SET
    TipoMovimiento = CASE
        WHEN ISNULL(c.EsPrincipal, 0) = 1
             OR UPPER(ISNULL(c.Nombre, '')) LIKE '%RECEPTOR%'
             OR UPPER(ISNULL(c.Nombre, '')) LIKE '%PLANTA PRINCIPAL%'
            THEN 'ENTRADA_SILO'
        WHEN cc.ControlRutaId IS NULL
            THEN 'SALIDA_PLANTA'
        WHEN UPPER(ISNULL(cc.Observacion, '')) LIKE '%RECARGA Y DESPACHO%'
             OR UPPER(ISNULL(cc.Observacion, '')) LIKE '%DESDE RECEPTOR%'
             OR UPPER(ISNULL(cc.Observacion, '')) LIKE '%DESPACHO DESDE SILO%'
             OR UPPER(ISNULL(cc.Observacion, '')) LIKE '%SALIDA DE TANQUE%'
             OR (ISNULL(silos.LtsSilos, 0) > 0 AND ISNULL(cr.TotalLitrosFinca, 0) > 0 AND ISNULL(silos.LtsSilos, 0) >= cr.TotalLitrosFinca * 0.95)
            THEN 'SALIDA_PLANTA'
        ELSE 'ENTREGA_DIRECTA'
    END,
    TipoServicioId = CASE
        WHEN ISNULL(c.EsPrincipal, 0) = 1
             OR UPPER(ISNULL(c.Nombre, '')) LIKE '%RECEPTOR%'
             OR UPPER(ISNULL(c.Nombre, '')) LIKE '%PLANTA PRINCIPAL%'
            THEN CASE WHEN ISNULL(fincas.LtsTransp, 0) > 0 AND ISNULL(fincas.LtsRuta, 0) = 0 THEN 2 ELSE 1 END
        WHEN ISNULL(c.TipoServicioId, 1) = 2
            THEN 2
        WHEN cc.ControlRutaId IS NOT NULL AND ISNULL(fincas.LtsTransp, 0) > 0 AND ISNULL(fincas.LtsRuta, 0) = 0
            THEN 2
        ELSE 1
    END,
    LitrosCampoAsignados = CASE
        WHEN cc.LitrosCampoAsignados IS NOT NULL THEN cc.LitrosCampoAsignados
        WHEN cc.ControlRutaId IS NOT NULL
             AND ISNULL(c.EsPrincipal, 0) = 0
             AND UPPER(ISNULL(c.Nombre, '')) NOT LIKE '%RECEPTOR%'
             AND UPPER(ISNULL(c.Nombre, '')) NOT LIKE '%PLANTA PRINCIPAL%'
             AND UPPER(ISNULL(cc.Observacion, '')) NOT LIKE '%RECARGA Y DESPACHO%'
             AND UPPER(ISNULL(cc.Observacion, '')) NOT LIKE '%DESDE RECEPTOR%'
             AND UPPER(ISNULL(cc.Observacion, '')) NOT LIKE '%DESPACHO DESDE SILO%'
             AND UPPER(ISNULL(cc.Observacion, '')) NOT LIKE '%SALIDA DE TANQUE%'
             AND NOT (ISNULL(silos.LtsSilos, 0) > 0 AND ISNULL(cr.TotalLitrosFinca, 0) > 0 AND ISNULL(silos.LtsSilos, 0) >= cr.TotalLitrosFinca * 0.95)
            THEN cc.LitrosDespachados
        WHEN cc.ControlRutaId IS NOT NULL AND ISNULL(c.EsPrincipal, 0) = 1
            THEN cc.LitrosDespachados
        ELSE NULL
    END
FROM TB_CONTROL_COMPANIAS cc
INNER JOIN TB_COMPANIAS c ON c.Id = cc.CompaniaId
LEFT JOIN TB_CONTROL_RUTAS cr ON cr.Id = cc.ControlRutaId
OUTER APPLY (
    SELECT ISNULL(SUM(e.Litros), 0) AS LtsSilos
    FROM TB_ENTREGAS_COMPANIA e
    INNER JOIN TB_COMPANIAS c2 ON c2.Id = e.CompaniaId
    WHERE e.ControlRutaId = cc.ControlRutaId
      AND (ISNULL(c2.EsPrincipal, 0) = 1 OR UPPER(ISNULL(c2.Nombre, '')) LIKE '%RECEPTOR%' OR UPPER(ISNULL(c2.Nombre, '')) LIKE '%PLANTA PRINCIPAL%')
) silos
OUTER APPLY (
    SELECT
        ISNULL(SUM(CASE WHEN ISNULL(f.TipoServicioId, 1) = 2 THEN r.Litros ELSE 0 END), 0) AS LtsTransp,
        ISNULL(SUM(CASE WHEN ISNULL(f.TipoServicioId, 1) <> 2 THEN r.Litros ELSE 0 END), 0) AS LtsRuta
    FROM TB_RUTAS_RECOLECCION r
    LEFT JOIN TB_FINCAS f ON f.Id = r.FincaId
    WHERE r.ControlRutaId = cc.ControlRutaId
) fincas
WHERE cc.TipoMovimiento IS NULL OR cc.TipoServicioId IS NULL;

-- 4. Backfill determinista de TB_ENTREGAS_COMPANIA
UPDATE e
SET
    TipoMovimiento = CASE
        WHEN ISNULL(c.EsPrincipal, 0) = 1
             OR UPPER(ISNULL(c.Nombre, '')) LIKE '%RECEPTOR%'
             OR UPPER(ISNULL(c.Nombre, '')) LIKE '%PLANTA PRINCIPAL%'
            THEN 'ENTRADA_SILO'
        WHEN cc.TipoMovimiento IS NOT NULL
            THEN cc.TipoMovimiento
        WHEN e.ControlRutaId IS NULL
            THEN 'SALIDA_PLANTA'
        WHEN UPPER(ISNULL(e.Observacion, '')) LIKE '%RECARGA Y DESPACHO%'
             OR UPPER(ISNULL(e.Observacion, '')) LIKE '%DESDE RECEPTOR%'
             OR UPPER(ISNULL(e.Observacion, '')) LIKE '%DESPACHO DESDE SILO%'
             OR UPPER(ISNULL(e.Observacion, '')) LIKE '%SALIDA DE TANQUE%'
             OR (ISNULL(silos.LtsSilos, 0) > 0 AND ISNULL(cr.TotalLitrosFinca, 0) > 0 AND ISNULL(silos.LtsSilos, 0) >= cr.TotalLitrosFinca * 0.95)
            THEN 'SALIDA_PLANTA'
        ELSE 'ENTREGA_DIRECTA'
    END,
    TipoServicioId = CASE
        WHEN ISNULL(c.EsPrincipal, 0) = 1
             OR UPPER(ISNULL(c.Nombre, '')) LIKE '%RECEPTOR%'
             OR UPPER(ISNULL(c.Nombre, '')) LIKE '%PLANTA PRINCIPAL%'
            THEN CASE
                WHEN UPPER(ISNULL(e.Observacion, '')) LIKE '%[[]TRANSPORTE %' THEN 2
                WHEN e.ControlRutaId IS NOT NULL AND ISNULL(fincas.LtsTransp, 0) > 0 AND ISNULL(fincas.LtsRuta, 0) = 0 THEN 2
                ELSE 1
            END
        WHEN cc.TipoServicioId IS NOT NULL
            THEN cc.TipoServicioId
        WHEN ISNULL(c.TipoServicioId, 1) = 2
            THEN 2
        WHEN e.ControlRutaId IS NOT NULL AND ISNULL(fincas.LtsTransp, 0) > 0 AND ISNULL(fincas.LtsRuta, 0) = 0
            THEN 2
        ELSE 1
    END,
    LitrosCampoAsignados = CASE
        WHEN e.LitrosCampoAsignados IS NOT NULL THEN e.LitrosCampoAsignados
        WHEN cc.LitrosCampoAsignados IS NOT NULL THEN cc.LitrosCampoAsignados
        WHEN ISNULL(c.EsPrincipal, 0) = 1 AND UPPER(ISNULL(e.Observacion, '')) LIKE '%[[]TRANSPORTE %'
             AND CHARINDEX('Campo: ', e.Observacion) > 0
             AND CHARINDEX(' L', e.Observacion, CHARINDEX('Campo: ', e.Observacion)) > CHARINDEX('Campo: ', e.Observacion)
            THEN TRY_CAST(
                LTRIM(RTRIM(SUBSTRING(
                    e.Observacion,
                    CHARINDEX('Campo: ', e.Observacion) + 7,
                    CHARINDEX(' L', e.Observacion, CHARINDEX('Campo: ', e.Observacion)) - (CHARINDEX('Campo: ', e.Observacion) + 7)
                ))) AS INT
            )
        ELSE NULL
    END
FROM TB_ENTREGAS_COMPANIA e
INNER JOIN TB_COMPANIAS c ON c.Id = e.CompaniaId
LEFT JOIN TB_CONTROL_COMPANIAS cc ON cc.Id = e.ControlCompaniaId
LEFT JOIN TB_CONTROL_RUTAS cr ON cr.Id = e.ControlRutaId
OUTER APPLY (
    SELECT ISNULL(SUM(e2.Litros), 0) AS LtsSilos
    FROM TB_ENTREGAS_COMPANIA e2
    INNER JOIN TB_COMPANIAS c2 ON c2.Id = e2.CompaniaId
    WHERE e2.ControlRutaId = e.ControlRutaId
      AND (ISNULL(c2.EsPrincipal, 0) = 1 OR UPPER(ISNULL(c2.Nombre, '')) LIKE '%RECEPTOR%' OR UPPER(ISNULL(c2.Nombre, '')) LIKE '%PLANTA PRINCIPAL%')
) silos
OUTER APPLY (
    SELECT
        ISNULL(SUM(CASE WHEN ISNULL(f.TipoServicioId, 1) = 2 THEN r.Litros ELSE 0 END), 0) AS LtsTransp,
        ISNULL(SUM(CASE WHEN ISNULL(f.TipoServicioId, 1) <> 2 THEN r.Litros ELSE 0 END), 0) AS LtsRuta
    FROM TB_RUTAS_RECOLECCION r
    LEFT JOIN TB_FINCAS f ON f.Id = r.FincaId
    WHERE r.ControlRutaId = e.ControlRutaId
) fincas
WHERE e.TipoMovimiento IS NULL OR e.TipoServicioId IS NULL OR e.LitrosCampoAsignados IS NULL;

-- 5. Índices de apoyo para consultas rápidas de Balance y Dashboard
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ENTREGAS_CICLO_MOV_SERV' AND object_id = OBJECT_ID('TB_ENTREGAS_COMPANIA'))
    CREATE INDEX IX_ENTREGAS_CICLO_MOV_SERV ON TB_ENTREGAS_COMPANIA (CicloId, TipoMovimiento, TipoServicioId) INCLUDE (Litros, ControlRutaId, ControlCompaniaId, LitrosCampoAsignados);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CONTROL_COMP_CICLO_MOV_SERV' AND object_id = OBJECT_ID('TB_CONTROL_COMPANIAS'))
    CREATE INDEX IX_CONTROL_COMP_CICLO_MOV_SERV ON TB_CONTROL_COMPANIAS (CicloId, Estado, TipoMovimiento, TipoServicioId) INCLUDE (LitrosDespachados, LitrosRecibidosCompania, ControlRutaId, LitrosCampoAsignados);

PRINT 'Migracion 38_PiernasExplicitasViajes completada exitosamente.';
