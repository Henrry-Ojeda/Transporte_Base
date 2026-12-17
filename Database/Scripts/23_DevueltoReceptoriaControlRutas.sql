-- ============================================================================
-- Migración 23: Marca explícita de Ticket Devuelto por Receptoría para Corrección
-- Permite distinguir tickets devueltos (excepción válida a 1 ticket abierto/día por chofer)
-- ============================================================================

IF COL_LENGTH('dbo.TB_CONTROL_RUTAS', 'DevueltoReceptoria') IS NULL
BEGIN
    ALTER TABLE dbo.TB_CONTROL_RUTAS ADD DevueltoReceptoria BIT NOT NULL DEFAULT 0;
END;

IF COL_LENGTH('dbo.TB_CONTROL_RUTAS', 'MotivoDevolucion') IS NULL
BEGIN
    ALTER TABLE dbo.TB_CONTROL_RUTAS ADD MotivoDevolucion NVARCHAR(300) NULL;
END;
