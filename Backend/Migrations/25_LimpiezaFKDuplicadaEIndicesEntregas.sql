-- Migración 25: Limpieza de FK duplicada en TB_ENTREGAS_COMPANIA + índices no bloqueantes
-- No crea nuevas constraints FOREIGN KEY que puedan bloquear ediciones o eliminaciones de tickets.

IF EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE name = 'FK_TB_ENTREGAS_COMPANIA_ControlRuta'
      AND parent_object_id = OBJECT_ID('dbo.TB_ENTREGAS_COMPANIA')
)
AND EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE name = 'FK_TB_ENTREGAS_COMPANIA_TB_CONTROL_RUTAS'
      AND parent_object_id = OBJECT_ID('dbo.TB_ENTREGAS_COMPANIA')
)
BEGIN
    ALTER TABLE dbo.TB_ENTREGAS_COMPANIA DROP CONSTRAINT FK_TB_ENTREGAS_COMPANIA_ControlRuta;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_TB_ENTREGAS_COMPANIA_ControlRutaId'
      AND object_id = OBJECT_ID('dbo.TB_ENTREGAS_COMPANIA')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_TB_ENTREGAS_COMPANIA_ControlRutaId
        ON dbo.TB_ENTREGAS_COMPANIA (ControlRutaId)
        WHERE ControlRutaId IS NOT NULL;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_TB_ENTREGAS_COMPANIA_ControlCompaniaId'
      AND object_id = OBJECT_ID('dbo.TB_ENTREGAS_COMPANIA')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_TB_ENTREGAS_COMPANIA_ControlCompaniaId
        ON dbo.TB_ENTREGAS_COMPANIA (ControlCompaniaId)
        WHERE ControlCompaniaId IS NOT NULL;
END
GO
