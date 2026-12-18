-- ============================================================================
-- Migración 39: Tabla de Control de Versiones de Esquema (__SchemaVersions)
--               + Columnas Opt-In de 2FA (Google Authenticator) en TB_USUARIOS
-- 100% idempotente y segura (TwoFactorEnabled = 0 por defecto para no afectar ningún login existente).
-- ============================================================================
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;

-- 1. Tabla de control de migraciones versionadas multi-tenant
IF OBJECT_ID('dbo.__SchemaVersions', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.__SchemaVersions (
        Version      NVARCHAR(100) NOT NULL PRIMARY KEY,
        FileName     NVARCHAR(255) NOT NULL,
        Checksum     VARCHAR(64)   NULL,
        AppliedAt    DATETIME2     NOT NULL DEFAULT SYSUTCDATETIME(),
        AppliedBy    NVARCHAR(120) NULL
    );
END

-- 2. Columnas opt-in de Doble Factor (TOTP Google Authenticator) en TB_USUARIOS
IF COL_LENGTH('TB_USUARIOS', 'TwoFactorEnabled') IS NULL
    ALTER TABLE TB_USUARIOS ADD TwoFactorEnabled BIT NOT NULL CONSTRAINT DF_TB_USUARIOS_TwoFactorEnabled DEFAULT 0;

IF COL_LENGTH('TB_USUARIOS', 'TwoFactorSecret') IS NULL
    ALTER TABLE TB_USUARIOS ADD TwoFactorSecret NVARCHAR(128) NULL;

GO
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;

-- 3. Registrar baseline de migraciones previas + esta migración en __SchemaVersions
IF NOT EXISTS (SELECT 1 FROM dbo.__SchemaVersions WHERE Version = '38_PiernasExplicitasViajes')
    INSERT INTO dbo.__SchemaVersions (Version, FileName, AppliedBy) VALUES ('38_PiernasExplicitasViajes', '38_PiernasExplicitasViajes.sql', 'Baseline-Auto');

IF NOT EXISTS (SELECT 1 FROM dbo.__SchemaVersions WHERE Version = '39_SchemaVersionsY2FA')
    INSERT INTO dbo.__SchemaVersions (Version, FileName, AppliedBy) VALUES ('39_SchemaVersionsY2FA', '39_SchemaVersionsY2FA.sql', 'MigrationRunner');

PRINT 'Migracion 39_SchemaVersionsY2FA completada exitosamente.';
