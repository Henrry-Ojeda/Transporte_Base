-- Migración 41: Registro de Accesos / Aperturas de Aplicación (Web, PWA y App Expo)
-- Permite auditar cuántas veces ingresa cada usuario sin necesidad de cerrar/iniciar sesión.
IF OBJECT_ID('dbo.TB_REGISTRO_ACCESOS_APP', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.TB_REGISTRO_ACCESOS_APP (
        Id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        UsuarioId INT NOT NULL,
        Username NVARCHAR(120) NOT NULL,
        NombreCompleto NVARCHAR(200) NULL,
        Rol NVARCHAR(60) NULL,
        Plataforma NVARCHAR(30) NOT NULL, -- EXPO_ANDROID | PWA_MOVIL | WEB
        AppVersion NVARCHAR(40) NULL,
        TipoEvento NVARCHAR(30) NOT NULL DEFAULT 'APERTURA_APP', -- LOGIN | APERTURA_APP | REANUDACION
        Dispositivo NVARCHAR(180) NULL,
        FechaHoraDispositivo DATETIME2 NULL,
        FechaHoraServidor DATETIME2 NOT NULL DEFAULT DATEADD(HOUR, -4, SYSUTCDATETIME())
    );

    CREATE INDEX IX_TB_REGISTRO_ACCESOS_APP_FECHA
        ON dbo.TB_REGISTRO_ACCESOS_APP (FechaHoraServidor DESC)
        INCLUDE (UsuarioId, Plataforma, AppVersion, TipoEvento);

    CREATE INDEX IX_TB_REGISTRO_ACCESOS_APP_USUARIO
        ON dbo.TB_REGISTRO_ACCESOS_APP (UsuarioId, FechaHoraServidor DESC)
        INCLUDE (Plataforma, AppVersion, TipoEvento);
END
GO
