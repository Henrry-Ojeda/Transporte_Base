-- =============================================================================
-- Migración 33: Módulo SaaS Control de Gastos por Grupos de WhatsApp
-- Código SaaS: MOD_CONTROL_GASTOS | Módulo RBAC: CONTROL_GASTOS
-- 100% Idempotente y Multi-Tenant (PADRE -> HIJOS)
-- =============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Instancia de WhatsApp del Tenant (1 teléfono conectado por cada empresa/Hijo)
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'TB_WHATSAPP_INSTANCIA')
BEGIN
    CREATE TABLE dbo.TB_WHATSAPP_INSTANCIA (
        Id INT IDENTITY(1,1) PRIMARY KEY,
        InstanceName NVARCHAR(100) NOT NULL,
        NumeroTelefono NVARCHAR(30) NULL,
        EstadoConexion NVARCHAR(30) NOT NULL CONSTRAINT DF_TB_WA_Estado DEFAULT 'DESCONECTADO',
        WebhookSecret NVARCHAR(128) NOT NULL,
        Activo BIT NOT NULL CONSTRAINT DF_TB_WA_Activo DEFAULT 1,
        UltimaConexion DATETIME NULL,
        CreatedAt DATETIME NOT NULL CONSTRAINT DF_TB_WA_CreatedAt DEFAULT DATEADD(hour, -4, GETUTCDATE()),
        ModifiedAt DATETIME NULL
    );
END
GO

-- 2. Grupos de Gastos y Límites Diarios / Semanales vinculados a Grupos de WhatsApp
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'TB_GRUPOS_GASTOS')
BEGIN
    CREATE TABLE dbo.TB_GRUPOS_GASTOS (
        Id INT IDENTITY(1,1) PRIMARY KEY,
        Nombre NVARCHAR(120) NOT NULL,
        WhatsAppGroupJid NVARCHAR(120) NULL,
        WhatsAppGroupNombre NVARCHAR(180) NULL,
        LimiteDiarioUSD DECIMAL(18, 2) NOT NULL CONSTRAINT DF_TB_GG_LimDiario DEFAULT 0,
        LimiteSemanalUSD DECIMAL(18, 2) NULL,
        AlertaPorcentaje INT NOT NULL CONSTRAINT DF_TB_GG_AlertaPct DEFAULT 80,
        AccionExceso NVARCHAR(40) NOT NULL CONSTRAINT DF_TB_GG_AccionExceso DEFAULT 'ALERTA_ADMIN', -- ALERTA_ADMIN | PENDIENTE_APROBACION
        ExigirFoto BIT NOT NULL CONSTRAINT DF_TB_GG_ExigirFoto DEFAULT 0, -- Foto opcional por defecto
        ResponderEnGrupo BIT NOT NULL CONSTRAINT DF_TB_GG_Responder DEFAULT 1,
        IncluirEnPyL BIT NOT NULL CONSTRAINT DF_TB_GG_IncluirPyL DEFAULT 0,
        Activo BIT NOT NULL CONSTRAINT DF_TB_GG_Activo DEFAULT 1,
        CreatedAt DATETIME NOT NULL CONSTRAINT DF_TB_GG_CreatedAt DEFAULT DATEADD(hour, -4, GETUTCDATE()),
        ModifiedAt DATETIME NULL
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_TB_GRUPOS_GASTOS_JID' AND object_id = OBJECT_ID('dbo.TB_GRUPOS_GASTOS'))
BEGIN
    CREATE INDEX IX_TB_GRUPOS_GASTOS_JID ON dbo.TB_GRUPOS_GASTOS (WhatsAppGroupJid) WHERE WhatsAppGroupJid IS NOT NULL;
END
GO

-- 3. Catálogo de Categorías de Gastos Operativos (100% dinámico por empresa)
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'TB_CATEGORIAS_GASTOS')
BEGIN
    CREATE TABLE dbo.TB_CATEGORIAS_GASTOS (
        Id INT IDENTITY(1,1) PRIMARY KEY,
        Nombre NVARCHAR(80) NOT NULL,
        Color NVARCHAR(20) NOT NULL CONSTRAINT DF_TB_CG_Color DEFAULT '#64748b',
        Activo BIT NOT NULL CONSTRAINT DF_TB_CG_Activo DEFAULT 1,
        CreatedAt DATETIME NOT NULL CONSTRAINT DF_TB_CG_CreatedAt DEFAULT DATEADD(hour, -4, GETUTCDATE())
    );
END
GO

-- Seed inicial idempotente de categorías estándar
IF NOT EXISTS (SELECT 1 FROM dbo.TB_CATEGORIAS_GASTOS WHERE Nombre = N'Papelería y Oficina')
    INSERT INTO dbo.TB_CATEGORIAS_GASTOS (Nombre, Color, Activo) VALUES (N'Papelería y Oficina', '#2563eb', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.TB_CATEGORIAS_GASTOS WHERE Nombre = N'Servicios Básicos')
    INSERT INTO dbo.TB_CATEGORIAS_GASTOS (Nombre, Color, Activo) VALUES (N'Servicios Básicos', '#0891b2', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.TB_CATEGORIAS_GASTOS WHERE Nombre = N'Alimentación y Café')
    INSERT INTO dbo.TB_CATEGORIAS_GASTOS (Nombre, Color, Activo) VALUES (N'Alimentación y Café', '#d97706', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.TB_CATEGORIAS_GASTOS WHERE Nombre = N'Viáticos y Peajes')
    INSERT INTO dbo.TB_CATEGORIAS_GASTOS (Nombre, Color, Activo) VALUES (N'Viáticos y Peajes', '#7c3aed', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.TB_CATEGORIAS_GASTOS WHERE Nombre = N'Mantenimiento y Repuestos')
    INSERT INTO dbo.TB_CATEGORIAS_GASTOS (Nombre, Color, Activo) VALUES (N'Mantenimiento y Repuestos', '#dc2626', 1);
IF NOT EXISTS (SELECT 1 FROM dbo.TB_CATEGORIAS_GASTOS WHERE Nombre = N'Otros Gastos')
    INSERT INTO dbo.TB_CATEGORIAS_GASTOS (Nombre, Color, Activo) VALUES (N'Otros Gastos', '#64748b', 1);
GO

-- 4. Libro de Gastos Operativos (Texto + Foto OCR + 4 Capas Anti-Duplicados)
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'TB_GASTOS_OPERATIVOS')
BEGIN
    CREATE TABLE dbo.TB_GASTOS_OPERATIVOS (
        Id BIGINT IDENTITY(1,1) PRIMARY KEY,
        GrupoGastoId INT NOT NULL CONSTRAINT FK_TB_GASTOS_GRUPO REFERENCES dbo.TB_GRUPOS_GASTOS(Id),
        CategoriaId INT NULL CONSTRAINT FK_TB_GASTOS_CATEGORIA REFERENCES dbo.TB_CATEGORIAS_GASTOS(Id),
        CicloId INT NULL,
        Fecha DATE NOT NULL,
        Descripcion NVARCHAR(500) NOT NULL,
        Proveedor NVARCHAR(150) NULL,
        NumeroFactura NVARCHAR(80) NULL,
        MontoOriginal DECIMAL(18, 2) NOT NULL,
        MonedaOriginal NVARCHAR(10) NOT NULL CONSTRAINT DF_TB_GO_Moneda DEFAULT 'USD', -- USD | BS
        TasaBcvAplicada DECIMAL(18, 4) NOT NULL CONSTRAINT DF_TB_GO_Tasa DEFAULT 1,
        MontoUSD DECIMAL(18, 2) NOT NULL,
        MontoBs DECIMAL(18, 2) NOT NULL CONSTRAINT DF_TB_GO_MontoBs DEFAULT 0,
        FotoComprobante NVARCHAR(MAX) NULL,
        FotoHashSha256 NVARCHAR(64) NULL,
        TextoHash NVARCHAR(64) NULL,
        ReportadoPorNombre NVARCHAR(120) NULL,
        ReportadoPorTelefono NVARCHAR(35) NULL,
        UsuarioId INT NULL,
        Origen NVARCHAR(30) NOT NULL CONSTRAINT DF_TB_GO_Origen DEFAULT 'WEB', -- WHATSAPP_TEXTO | WHATSAPP_FOTO | WEB | APP
        Estado NVARCHAR(30) NOT NULL CONSTRAINT DF_TB_GO_Estado DEFAULT 'APROBADO', -- APROBADO | PENDIENTE_REVISION | EXCEDE_LIMITE | POSIBLE_DUPLICADO | RECHAZADO
        WhatsAppMessageId NVARCHAR(120) NULL,
        ConfianzaIA DECIMAL(5, 2) NULL,
        AprobadoPor INT NULL,
        FechaAprobacion DATETIME NULL,
        ObservacionAdmin NVARCHAR(500) NULL,
        RawJsonIA NVARCHAR(MAX) NULL,
        CreatedAt DATETIME NOT NULL CONSTRAINT DF_TB_GO_CreatedAt DEFAULT DATEADD(hour, -4, GETUTCDATE()),
        ModifiedAt DATETIME NULL
    );
END
GO

-- Índice único filtrado (Capa 1 anti-duplicados: mismo WhatsAppMessageId jamás entra 2 veces)
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_GASTOS_WHATSAPP_MSG_ID' AND object_id = OBJECT_ID('dbo.TB_GASTOS_OPERATIVOS'))
BEGIN
    CREATE UNIQUE INDEX UX_GASTOS_WHATSAPP_MSG_ID
    ON dbo.TB_GASTOS_OPERATIVOS (WhatsAppMessageId)
    WHERE WhatsAppMessageId IS NOT NULL;
END
GO

-- Índice operativo por Grupo + Fecha (cálculo ultrarrápido de límite diario y reportes)
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_GASTOS_GRUPO_FECHA_ESTADO' AND object_id = OBJECT_ID('dbo.TB_GASTOS_OPERATIVOS'))
BEGIN
    CREATE INDEX IX_GASTOS_GRUPO_FECHA_ESTADO
    ON dbo.TB_GASTOS_OPERATIVOS (GrupoGastoId, Fecha, Estado)
    INCLUDE (MontoUSD, MontoBs, CategoriaId);
END
GO

-- Índice por FotoHashSha256 (Capa 2 anti-duplicados: foto subida 2+ veces)
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_GASTOS_FOTO_HASH' AND object_id = OBJECT_ID('dbo.TB_GASTOS_OPERATIVOS'))
BEGIN
    CREATE INDEX IX_GASTOS_FOTO_HASH
    ON dbo.TB_GASTOS_OPERATIVOS (GrupoGastoId, FotoHashSha256)
    WHERE FotoHashSha256 IS NOT NULL;
END
GO

-- 5. Sembrado idempotente de Módulo y Permisos RBAC en el Tenant (Cero Hardcodeo)
DECLARE @ModId INT;
SELECT @ModId = Id FROM dbo.TB_MODULOS WHERE UPPER(Codigo) = 'CONTROL_GASTOS';
IF @ModId IS NULL
BEGIN
    INSERT INTO dbo.TB_MODULOS (Codigo, Nombre, Icono, Orden, Activo, RutaVista, PermisoRequerido, EsMenuLateral, BadgeTexto)
    VALUES ('CONTROL_GASTOS', N'Control de Gastos WhatsApp', 'fa-receipt', 19, 1, '/gastos-operativos', 'GASTOS_VER', 1, 'WA');
    SET @ModId = SCOPE_IDENTITY();
END

DECLARE @Perms TABLE (Codigo NVARCHAR(60), Nombre NVARCHAR(120), Accion NVARCHAR(30));
INSERT INTO @Perms (Codigo, Nombre, Accion) VALUES
    ('GASTOS_VER', N'Ver Control de Gastos', 'VER'),
    ('GASTOS_CREAR', N'Registrar Gastos Operativos', 'CREAR'),
    ('GASTOS_EDITAR', N'Aprobar y Editar Gastos', 'EDITAR'),
    ('GASTOS_ELIMINAR', N'Anular y Eliminar Gastos', 'ELIMINAR'),
    ('GASTOS_CONFIGURAR', N'Configurar WhatsApp y Grupos de Gasto', 'EDITAR');

INSERT INTO dbo.TB_PERMISOS (ModuloId, Codigo, Nombre, Accion, Activo)
SELECT @ModId, p.Codigo, p.Nombre, p.Accion, 1
FROM @Perms p
WHERE NOT EXISTS (SELECT 1 FROM dbo.TB_PERMISOS ep WHERE UPPER(ep.Codigo) = UPPER(p.Codigo));

-- Otorgar permisos automáticamente a los roles Administradores del Tenant
INSERT INTO dbo.TB_ROL_PERMISOS (RolId, PermisoId, Concedido, CreatedAt)
SELECT r.Id, perm.Id, 1, DATEADD(hour, -4, GETUTCDATE())
FROM dbo.TB_ROLES r
CROSS JOIN dbo.TB_PERMISOS perm
WHERE perm.ModuloId = @ModId
  AND (UPPER(r.Nombre) LIKE '%ADMIN%' OR UPPER(r.Nombre) LIKE '%SUPER%')
  AND NOT EXISTS (
      SELECT 1 FROM dbo.TB_ROL_PERMISOS rp
      WHERE rp.RolId = r.Id AND rp.PermisoId = perm.Id
  );
GO
