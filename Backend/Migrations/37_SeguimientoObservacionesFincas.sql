-- =============================================================================
-- Migración 37: Historial de Observaciones, Evidencias y Seguimiento de Fincas
-- Sistema Base (disponible en todas las empresas) — 100% Idempotente y Dinámico
-- =============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Catálogo de Categorías / Etiquetas Rápidas de Incidencias en Fincas (100% configurable por empresa)
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'TB_CATEGORIAS_INCIDENCIA_FINCA')
BEGIN
    CREATE TABLE dbo.TB_CATEGORIAS_INCIDENCIA_FINCA (
        Id INT IDENTITY(1,1) PRIMARY KEY,
        Nombre NVARCHAR(100) NOT NULL,
        SeveridadDefault NVARCHAR(20) NOT NULL CONSTRAINT DF_TB_CIF_Sev DEFAULT 'MEDIA', -- BAJA | MEDIA | CRITICA
        ColorHex NVARCHAR(20) NOT NULL CONSTRAINT DF_TB_CIF_Color DEFAULT '#f59e0b',
        Orden INT NOT NULL CONSTRAINT DF_TB_CIF_Orden DEFAULT 0,
        Activo BIT NOT NULL CONSTRAINT DF_TB_CIF_Activo DEFAULT 1,
        CreatedAt DATETIME NOT NULL CONSTRAINT DF_TB_CIF_Created DEFAULT DATEADD(hour, -4, GETUTCDATE())
    );
END
GO

-- Seed inicial idempotente (solo cuando la tabla está vacía, permitiendo renombrar o desactivar libremente)
IF NOT EXISTS (SELECT 1 FROM dbo.TB_CATEGORIAS_INCIDENCIA_FINCA)
BEGIN
    INSERT INTO dbo.TB_CATEGORIAS_INCIDENCIA_FINCA (Nombre, SeveridadDefault, ColorHex, Orden, Activo) VALUES
        (N'Tanque sucio / moscas',      'CRITICA', '#dc2626', 1, 1),
        (N'Leche sucia / contaminada',  'CRITICA', '#b91c1c', 2, 1),
        (N'Tanque mal graduado',        'MEDIA',   '#d97706', 3, 1),
        (N'Leche ácida / caliente',     'CRITICA', '#ea580c', 4, 1),
        (N'Falta de higiene / agua',    'MEDIA',   '#f59e0b', 5, 1),
        (N'Camino o acceso dañado',     'BAJA',    '#0284c7', 6, 1),
        (N'Diferencia de litros',       'MEDIA',   '#7c3aed', 7, 1),
        (N'Otra observación',           'BAJA',    '#64748b', 8, 1);
END
GO

-- 2. Libro de Seguimiento de Observaciones e Incidencias de Fincas
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'TB_SEGUIMIENTO_FINCAS')
BEGIN
    CREATE TABLE dbo.TB_SEGUIMIENTO_FINCAS (
        Id INT IDENTITY(1,1) PRIMARY KEY,
        FincaId INT NOT NULL,
        ControlRutaId BIGINT NULL,
        RutaRecoleccionId BIGINT NULL,
        CategoriaId INT NULL CONSTRAINT FK_TB_SF_Categoria REFERENCES dbo.TB_CATEGORIAS_INCIDENCIA_FINCA(Id),
        Severidad NVARCHAR(20) NOT NULL CONSTRAINT DF_TB_SF_Sev DEFAULT 'MEDIA', -- BAJA | MEDIA | CRITICA
        Estado NVARCHAR(25) NOT NULL CONSTRAINT DF_TB_SF_Estado DEFAULT 'ABIERTO', -- ABIERTO | EN_SEGUIMIENTO | RESUELTO
        Origen NVARCHAR(20) NOT NULL CONSTRAINT DF_TB_SF_Origen DEFAULT 'RUTA', -- RUTA | MANUAL
        Descripcion NVARCHAR(MAX) NULL,
        FotosEvidenciaJson NVARCHAR(MAX) NULL,
        ChoferId INT NULL,
        CamionId INT NULL,
        ReportadoPorUsuarioId INT NULL,
        FechaReporte DATETIME NOT NULL CONSTRAINT DF_TB_SF_Fecha DEFAULT DATEADD(hour, -4, GETUTCDATE()),
        NotaSeguimiento NVARCHAR(MAX) NULL,
        NotaResolucion NVARCHAR(MAX) NULL,
        FotoResolucion NVARCHAR(MAX) NULL,
        ResueltoPorUsuarioId INT NULL,
        FechaResolucion DATETIME NULL,
        UpdatedAt DATETIME NOT NULL CONSTRAINT DF_TB_SF_Updated DEFAULT DATEADD(hour, -4, GETUTCDATE())
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_SEGUIMIENTO_FINCAS_RUTA_ID' AND object_id = OBJECT_ID('dbo.TB_SEGUIMIENTO_FINCAS'))
BEGIN
    CREATE UNIQUE INDEX UX_SEGUIMIENTO_FINCAS_RUTA_ID
    ON dbo.TB_SEGUIMIENTO_FINCAS (RutaRecoleccionId)
    WHERE RutaRecoleccionId IS NOT NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SEGUIMIENTO_FINCAS_FINCA_FECHA' AND object_id = OBJECT_ID('dbo.TB_SEGUIMIENTO_FINCAS'))
BEGIN
    CREATE INDEX IX_SEGUIMIENTO_FINCAS_FINCA_FECHA
    ON dbo.TB_SEGUIMIENTO_FINCAS (FincaId, FechaReporte DESC);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SEGUIMIENTO_FINCAS_ESTADO' AND object_id = OBJECT_ID('dbo.TB_SEGUIMIENTO_FINCAS'))
BEGIN
    CREATE INDEX IX_SEGUIMIENTO_FINCAS_ESTADO
    ON dbo.TB_SEGUIMIENTO_FINCAS (Estado, Severidad);
END
GO

-- 3. Sembrado idempotente de Módulo y Permisos RBAC en el Tenant (Sistema Base — Cero Hardcodeo)
DECLARE @ModId INT;
SELECT @ModId = Id FROM dbo.TB_MODULOS WHERE UPPER(Codigo) = 'SEGUIMIENTO_FINCAS';
IF @ModId IS NULL
BEGIN
    INSERT INTO dbo.TB_MODULOS (Codigo, Nombre, Icono, Orden, Activo, RutaVista, PermisoRequerido, EsMenuLateral, BadgeTexto)
    VALUES ('SEGUIMIENTO_FINCAS', N'Observaciones y Seguimiento Fincas', 'fa-clipboard-list', 20, 1, '/seguimiento-fincas', 'SEGUIMIENTO_FINCAS_VER', 1, NULL);
    SET @ModId = SCOPE_IDENTITY();
END

DECLARE @Perms TABLE (Codigo NVARCHAR(60), Nombre NVARCHAR(120), Accion NVARCHAR(30));
INSERT INTO @Perms (Codigo, Nombre, Accion) VALUES
    ('SEGUIMIENTO_FINCAS_VER',      N'Ver Observaciones y Seguimiento de Fincas',       'VER'),
    ('SEGUIMIENTO_FINCAS_CREAR',    N'Registrar Casos y Categorías de Fincas',          'CREAR'),
    ('SEGUIMIENTO_FINCAS_EDITAR',   N'Dar Seguimiento y Resolver Casos de Fincas',      'EDITAR'),
    ('SEGUIMIENTO_FINCAS_ELIMINAR', N'Eliminar Casos y Categorías de Fincas',           'ELIMINAR');

INSERT INTO dbo.TB_PERMISOS (ModuloId, Codigo, Nombre, Accion, Activo)
SELECT @ModId, p.Codigo, p.Nombre, p.Accion, 1
FROM @Perms p
WHERE NOT EXISTS (SELECT 1 FROM dbo.TB_PERMISOS ep WHERE UPPER(ep.Codigo) = UPPER(p.Codigo));

-- Otorgar automáticamente a roles Administradores y a cualquier rol que ya tenga FINCAS_VER (sin tocar roles CHOFER operativos)
INSERT INTO dbo.TB_ROL_PERMISOS (RolId, PermisoId, Concedido, CreatedAt)
SELECT r.Id, perm.Id, 1, DATEADD(hour, -4, GETUTCDATE())
FROM dbo.TB_ROLES r
CROSS JOIN dbo.TB_PERMISOS perm
WHERE perm.ModuloId = @ModId
  AND (
      UPPER(r.Nombre) LIKE '%ADMIN%'
      OR UPPER(r.Nombre) LIKE '%SUPER%'
      OR EXISTS (
          SELECT 1
          FROM dbo.TB_ROL_PERMISOS rpF
          INNER JOIN dbo.TB_PERMISOS pF ON rpF.PermisoId = pF.Id
          WHERE rpF.RolId = r.Id AND rpF.Concedido = 1 AND UPPER(pF.Codigo) = 'FINCAS_VER'
      )
  )
  AND NOT EXISTS (
      SELECT 1 FROM dbo.TB_ROL_PERMISOS rp
      WHERE rp.RolId = r.Id AND rp.PermisoId = perm.Id
  );
GO
