-- ============================================================================
-- Migración 22: Coordenadas GPS (Latitud, Longitud) para Compañías y Receptoría Principal
-- Idempotente y seguro para todos los tenants (Base, Campo Verde, Vergel & Carrillo, futuros hijos)
-- ============================================================================

IF COL_LENGTH('dbo.TB_COMPANIAS', 'EsPrincipal') IS NULL
BEGIN
    ALTER TABLE dbo.TB_COMPANIAS ADD EsPrincipal BIT NOT NULL DEFAULT 0;
END;

IF COL_LENGTH('dbo.TB_COMPANIAS', 'Latitud') IS NULL
BEGIN
    ALTER TABLE dbo.TB_COMPANIAS ADD Latitud DECIMAL(10, 6) NULL;
END;

IF COL_LENGTH('dbo.TB_COMPANIAS', 'Longitud') IS NULL
BEGIN
    ALTER TABLE dbo.TB_COMPANIAS ADD Longitud DECIMAL(10, 6) NULL;
END;

-- Garantizar que exista al menos una Receptoría / Planta Principal marcada si hay compañías activas
EXEC sp_executesql N'
    IF NOT EXISTS (SELECT 1 FROM dbo.TB_COMPANIAS WHERE EsPrincipal = 1 AND IsDeleted = 0)
    BEGIN
        UPDATE dbo.TB_COMPANIAS
        SET EsPrincipal = 1
        WHERE Id = (
            SELECT TOP 1 Id FROM dbo.TB_COMPANIAS
            WHERE IsDeleted = 0
            ORDER BY CASE
                WHEN UPPER(Nombre) LIKE ''%RECEPTOR%'' THEN 1
                WHEN UPPER(Nombre) LIKE ''%PLANTA%'' THEN 2
                WHEN UPPER(Nombre) LIKE ''%MATRIZ%'' THEN 3
                ELSE 4 END, Id ASC
        );
    END
';
