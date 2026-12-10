-- ============================================================================
-- Migración 30: Catálogo Dinámico de Tanques/Silos de Receptoría + Capacidad
-- ============================================================================
IF OBJECT_ID('dbo.TB_TANQUES_RECEPTORIA', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.TB_TANQUES_RECEPTORIA (
        Id INT IDENTITY(1,1) PRIMARY KEY,
        Nombre NVARCHAR(100) NOT NULL,
        CapacidadLitros INT NOT NULL CONSTRAINT DF_TB_TANQUES_CAP DEFAULT (10000),
        TipoLeche VARCHAR(20) NOT NULL CONSTRAINT DF_TB_TANQUES_TIPO DEFAULT ('VACA'),
        Orden INT NOT NULL CONSTRAINT DF_TB_TANQUES_ORDEN DEFAULT (1),
        Activo BIT NOT NULL CONSTRAINT DF_TB_TANQUES_ACTIVO DEFAULT (1),
        Observaciones NVARCHAR(300) NULL,
        CreatedAt DATETIME NOT NULL CONSTRAINT DF_TB_TANQUES_CREATED DEFAULT (GETDATE()),
        UpdatedAt DATETIME NULL
    );

    -- Semilla inicial editable por cada empresa desde "Configurar Tanques"
    INSERT INTO dbo.TB_TANQUES_RECEPTORIA (Nombre, CapacidadLitros, TipoLeche, Orden, Activo)
    VALUES
        (N'Tanque 1', 10000, 'VACA', 1, 1),
        (N'Tanque 2', 10000, 'VACA', 2, 1),
        (N'Tanque 3', 10000, 'VACA', 3, 1),
        (N'Tanque 4', 10000, 'VACA', 4, 1),
        (N'Silo Principal', 20000, 'VACA', 5, 1);
END
GO

IF COL_LENGTH('dbo.TB_CONTROL_TANQUES_DIARIO', 'LecturasTanquesJson') IS NULL
BEGIN
    ALTER TABLE dbo.TB_CONTROL_TANQUES_DIARIO
    ADD LecturasTanquesJson NVARCHAR(MAX) NULL;
END
GO
