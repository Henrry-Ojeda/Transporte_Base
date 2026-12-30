using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Interfaces;

namespace TrazaLac.Infrastructure.Repositories
{
    public class SeguimientoFincasRepository : ISeguimientoFincasRepository
    {
        private readonly string _connectionString;

        public SeguimientoFincasRepository(IConfiguration configuration, ITenantService? tenantService = null)
        {
            _connectionString = tenantService?.GetConnectionString()
                ?? configuration.GetConnectionString("DefaultConnection")
                ?? configuration.GetConnectionString("BD_TRANSPORTE")
                ?? string.Empty;
        }

        private static string NormalizarEstado(string? estado)
        {
            var e = (estado ?? "ABIERTO").Trim().ToUpperInvariant();
            return e switch
            {
                "EN_SEGUIMIENTO" => "EN_SEGUIMIENTO",
                "RESUELTO" => "RESUELTO",
                _ => "ABIERTO"
            };
        }

        private static string NormalizarSeveridad(string? severidad)
        {
            var s = (severidad ?? "MEDIA").Trim().ToUpperInvariant();
            return s switch
            {
                "BAJA" => "BAJA",
                "CRITICA" => "CRITICA",
                _ => "MEDIA"
            };
        }

        private static bool TieneFotosReales(string? fotosEvidenciaJson, string? fotoComprobante, string? fotoResolucion)
        {
            if (!string.IsNullOrWhiteSpace(fotoResolucion)) return true;
            if (!string.IsNullOrWhiteSpace(fotoComprobante) && fotoComprobante.Trim().Length > 20) return true;
            if (string.IsNullOrWhiteSpace(fotosEvidenciaJson)) return false;
            var t = fotosEvidenciaJson.Trim();
            return t.Length > 5 && t != "[]" && t != "null";
        }

        private static async Task EnsureTablesExistAsync(SqlConnection connection)
        {
            const string ddl = @"
                IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'TB_CATEGORIAS_INCIDENCIA_FINCA')
                BEGIN
                    CREATE TABLE dbo.TB_CATEGORIAS_INCIDENCIA_FINCA (
                        Id INT IDENTITY(1,1) PRIMARY KEY,
                        Nombre NVARCHAR(100) NOT NULL,
                        SeveridadDefault NVARCHAR(20) NOT NULL DEFAULT 'MEDIA',
                        ColorHex NVARCHAR(20) NOT NULL DEFAULT '#f59e0b',
                        Orden INT NOT NULL DEFAULT 0,
                        Activo BIT NOT NULL DEFAULT 1,
                        CreatedAt DATETIME NOT NULL DEFAULT DATEADD(hour, -4, GETUTCDATE())
                    );
                    INSERT INTO dbo.TB_CATEGORIAS_INCIDENCIA_FINCA (Nombre, SeveridadDefault, ColorHex, Orden, Activo) VALUES
                        (N'Tanque sucio / moscas',      'CRITICA', '#dc2626', 1, 1),
                        (N'Leche sucia / contaminada',  'CRITICA', '#b91c1c', 2, 1),
                        (N'Tanque mal graduado',        'MEDIA',   '#d97706', 3, 1),
                        (N'Leche ácida / caliente',     'CRITICA', '#ea580c', 4, 1),
                        (N'Falta de higiene / agua',    'MEDIA',   '#f59e0b', 5, 1),
                        (N'Camino o acceso dañado',     'BAJA',    '#0284c7', 6, 1),
                        (N'Diferencia de litros',       'MEDIA',   '#7c3aed', 7, 1),
                        (N'Otra observación',           'BAJA',    '#64748b', 8, 1);
                END;

                IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'TB_SEGUIMIENTO_FINCAS')
                BEGIN
                    CREATE TABLE dbo.TB_SEGUIMIENTO_FINCAS (
                        Id INT IDENTITY(1,1) PRIMARY KEY,
                        FincaId INT NOT NULL,
                        ControlRutaId BIGINT NULL,
                        RutaRecoleccionId BIGINT NULL,
                        CategoriaId INT NULL REFERENCES dbo.TB_CATEGORIAS_INCIDENCIA_FINCA(Id),
                        Severidad NVARCHAR(20) NOT NULL DEFAULT 'MEDIA',
                        Estado NVARCHAR(25) NOT NULL DEFAULT 'ABIERTO',
                        Origen NVARCHAR(20) NOT NULL DEFAULT 'RUTA',
                        Descripcion NVARCHAR(MAX) NULL,
                        FotosEvidenciaJson NVARCHAR(MAX) NULL,
                        ChoferId INT NULL,
                        CamionId INT NULL,
                        ReportadoPorUsuarioId INT NULL,
                        FechaReporte DATETIME NOT NULL DEFAULT DATEADD(hour, -4, GETUTCDATE()),
                        NotaSeguimiento NVARCHAR(MAX) NULL,
                        NotaResolucion NVARCHAR(MAX) NULL,
                        FotoResolucion NVARCHAR(MAX) NULL,
                        ResueltoPorUsuarioId INT NULL,
                        FechaResolucion DATETIME NULL,
                        UpdatedAt DATETIME NOT NULL DEFAULT DATEADD(hour, -4, GETUTCDATE())
                    );
                END;";
            await connection.ExecuteAsync(ddl);
        }

        // =====================================================================
        // CATEGORÍAS / ETIQUETAS RÁPIDAS CONFIGURABLES POR EMPRESA
        // =====================================================================

        public async Task<IEnumerable<CategoriaIncidenciaFincaDto>> ObtenerCategoriasAsync(bool soloActivas = false)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureTablesExistAsync(connection);

            var sql = @"
                SELECT Id, Nombre, SeveridadDefault, ColorHex, Orden, Activo
                FROM dbo.TB_CATEGORIAS_INCIDENCIA_FINCA
                " + (soloActivas ? "WHERE Activo = 1" : "") + @"
                ORDER BY Orden ASC, Nombre ASC";

            return await connection.QueryAsync<CategoriaIncidenciaFincaDto>(sql);
        }

        public async Task<int> CrearCategoriaAsync(GuardarCategoriaIncidenciaDto dto)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureTablesExistAsync(connection);

            const string sql = @"
                INSERT INTO dbo.TB_CATEGORIAS_INCIDENCIA_FINCA (Nombre, SeveridadDefault, ColorHex, Orden, Activo)
                VALUES (@Nombre, @SeveridadDefault, @ColorHex, @Orden, @Activo);
                SELECT CAST(SCOPE_IDENTITY() AS INT);";

            return await connection.ExecuteScalarAsync<int>(sql, new
            {
                Nombre = dto.Nombre.Trim(),
                SeveridadDefault = NormalizarSeveridad(dto.SeveridadDefault),
                ColorHex = string.IsNullOrWhiteSpace(dto.ColorHex) ? "#f59e0b" : dto.ColorHex.Trim(),
                dto.Orden,
                dto.Activo
            });
        }

        public async Task<bool> ActualizarCategoriaAsync(int id, GuardarCategoriaIncidenciaDto dto)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureTablesExistAsync(connection);

            const string sql = @"
                UPDATE dbo.TB_CATEGORIAS_INCIDENCIA_FINCA
                SET Nombre = @Nombre,
                    SeveridadDefault = @SeveridadDefault,
                    ColorHex = @ColorHex,
                    Orden = @Orden,
                    Activo = @Activo
                WHERE Id = @id";

            var rows = await connection.ExecuteAsync(sql, new
            {
                id,
                Nombre = dto.Nombre.Trim(),
                SeveridadDefault = NormalizarSeveridad(dto.SeveridadDefault),
                ColorHex = string.IsNullOrWhiteSpace(dto.ColorHex) ? "#f59e0b" : dto.ColorHex.Trim(),
                dto.Orden,
                dto.Activo
            });
            return rows > 0;
        }

        public async Task<bool> EliminarCategoriaAsync(int id)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureTablesExistAsync(connection);

            var enUso = await connection.ExecuteScalarAsync<int>(
                "SELECT COUNT(1) FROM dbo.TB_SEGUIMIENTO_FINCAS WHERE CategoriaId = @id", new { id });

            if (enUso > 0)
            {
                var rows = await connection.ExecuteAsync(
                    "UPDATE dbo.TB_CATEGORIAS_INCIDENCIA_FINCA SET Activo = 0 WHERE Id = @id", new { id });
                return rows > 0;
            }

            var del = await connection.ExecuteAsync(
                "DELETE FROM dbo.TB_CATEGORIAS_INCIDENCIA_FINCA WHERE Id = @id", new { id });
            return del > 0;
        }

        // =====================================================================
        // CONSULTA UNIFICADA (CASOS FORMALES + OBSERVACIONES DE RUTA EN VIVO)
        // =====================================================================

        private async Task<List<SeguimientoFincaItemDto>> ObtenerItemsUnificadosAsync(
            SqlConnection connection,
            int? fincaId,
            int? categoriaId,
            string? estado,
            string? severidad,
            int? choferId,
            DateTime? fechaInicio,
            DateTime? fechaFin,
            bool soloConFotos)
        {
            var categorias = (await connection.QueryAsync<CategoriaIncidenciaFincaDto>(
                "SELECT Id, Nombre, SeveridadDefault, ColorHex, Orden, Activo FROM dbo.TB_CATEGORIAS_INCIDENCIA_FINCA ORDER BY Orden ASC, Nombre ASC")).ToList();

            var inicio = fechaInicio?.Date;
            var finExclusivo = fechaFin?.Date.AddDays(1);

            const string sqlFormal = @"
                SELECT
                    sf.Id,
                    sf.FincaId,
                    ISNULL(f.Nombre, 'Finca #' + CAST(sf.FincaId AS VARCHAR(12))) AS FincaNombre,
                    COALESCE(NULLIF(LTRIM(RTRIM(p.Nombre)), ''), NULLIF(LTRIM(RTRIM(f.Propietario)), '')) AS PropietarioNombre,
                    COALESCE(NULLIF(LTRIM(RTRIM(p.Telefono)), ''), NULLIF(LTRIM(RTRIM(f.Telefono)), '')) AS PropietarioTelefono,
                    rl.Nombre AS RutaNombre,
                    COALESCE(sf.ControlRutaId, rr.ControlRutaId) AS ControlRutaId,
                    sf.RutaRecoleccionId,
                    sf.CategoriaId,
                    cat.Nombre AS CategoriaNombre,
                    cat.ColorHex AS CategoriaColor,
                    sf.Severidad,
                    sf.Estado,
                    sf.Origen,
                    COALESCE(NULLIF(LTRIM(RTRIM(sf.Descripcion)), ''), rr.Observacion) AS Descripcion,
                    COALESCE(NULLIF(LTRIM(RTRIM(sf.FotosEvidenciaJson)), ''), rr.FotosEvidenciaJson) AS FotosEvidenciaJson,
                    rr.FotoComprobante AS FotoComprobante,
                    rr.Litros AS Litros,
                    CAST(ISNULL(rr.EsAcida, 0) AS BIT) AS EsAcida,
                    rr.TipoLeche AS TipoLeche,
                    COALESCE(sf.ChoferId, rr.UsuarioId, cr.UsuarioId) AS ChoferId,
                    COALESCE(uChofer.NombreCompleto, uRep.NombreCompleto) AS ChoferNombre,
                    COALESCE(sf.CamionId, cr.CamionId) AS CamionId,
                    cam.Placa AS CamionPlaca,
                    sf.FechaReporte,
                    sf.NotaSeguimiento,
                    sf.NotaResolucion,
                    sf.FotoResolucion,
                    uRes.NombreCompleto AS ResueltoPorNombre,
                    sf.FechaResolucion,
                    sf.UpdatedAt
                FROM dbo.TB_SEGUIMIENTO_FINCAS sf
                LEFT JOIN dbo.TB_FINCAS f ON sf.FincaId = f.Id
                LEFT JOIN dbo.TB_PROPIETARIOS p ON f.PropietarioId = p.Id
                LEFT JOIN dbo.TB_RUTAS_LOGISTICA rl ON f.RutaId = rl.Id
                LEFT JOIN dbo.TB_CATEGORIAS_INCIDENCIA_FINCA cat ON sf.CategoriaId = cat.Id
                LEFT JOIN dbo.TB_RUTAS_RECOLECCION rr ON sf.RutaRecoleccionId = rr.Id
                LEFT JOIN dbo.TB_CONTROL_RUTAS cr ON COALESCE(sf.ControlRutaId, rr.ControlRutaId) = cr.Id
                LEFT JOIN dbo.TB_USUARIOS uChofer ON COALESCE(sf.ChoferId, rr.UsuarioId, cr.UsuarioId) = uChofer.Id
                LEFT JOIN dbo.TB_USUARIOS uRep ON sf.ReportadoPorUsuarioId = uRep.Id
                LEFT JOIN dbo.TB_USUARIOS uRes ON sf.ResueltoPorUsuarioId = uRes.Id
                LEFT JOIN dbo.TB_CAMIONES cam ON COALESCE(sf.CamionId, cr.CamionId) = cam.Id
                WHERE (@fincaId IS NULL OR sf.FincaId = @fincaId)
                  AND (@inicio IS NULL OR sf.FechaReporte >= @inicio)
                  AND (@finExclusivo IS NULL OR sf.FechaReporte < @finExclusivo)";

            const string sqlRutasSinCaso = @"
                SELECT
                    0 AS Id,
                    rr.FincaId,
                    ISNULL(f.Nombre, 'Finca #' + CAST(rr.FincaId AS VARCHAR(12))) AS FincaNombre,
                    COALESCE(NULLIF(LTRIM(RTRIM(p.Nombre)), ''), NULLIF(LTRIM(RTRIM(f.Propietario)), '')) AS PropietarioNombre,
                    COALESCE(NULLIF(LTRIM(RTRIM(p.Telefono)), ''), NULLIF(LTRIM(RTRIM(f.Telefono)), '')) AS PropietarioTelefono,
                    rl.Nombre AS RutaNombre,
                    rr.ControlRutaId,
                    CAST(rr.Id AS BIGINT) AS RutaRecoleccionId,
                    CAST(NULL AS INT) AS CategoriaId,
                    CAST(NULL AS NVARCHAR(100)) AS CategoriaNombre,
                    CAST(NULL AS NVARCHAR(20)) AS CategoriaColor,
                    CASE WHEN ISNULL(rr.EsAcida, 0) = 1 THEN 'CRITICA' ELSE 'MEDIA' END AS Severidad,
                    'ABIERTO' AS Estado,
                    'RUTA' AS Origen,
                    rr.Observacion AS Descripcion,
                    rr.FotosEvidenciaJson AS FotosEvidenciaJson,
                    rr.FotoComprobante AS FotoComprobante,
                    rr.Litros AS Litros,
                    CAST(ISNULL(rr.EsAcida, 0) AS BIT) AS EsAcida,
                    ISNULL(rr.TipoLeche, 'VACA') AS TipoLeche,
                    COALESCE(rr.UsuarioId, cr.UsuarioId) AS ChoferId,
                    u.NombreCompleto AS ChoferNombre,
                    cr.CamionId AS CamionId,
                    cam.Placa AS CamionPlaca,
                    COALESCE(rr.CreatedAt, rr.Fecha) AS FechaReporte,
                    CAST(NULL AS NVARCHAR(MAX)) AS NotaSeguimiento,
                    CAST(NULL AS NVARCHAR(MAX)) AS NotaResolucion,
                    CAST(NULL AS NVARCHAR(MAX)) AS FotoResolucion,
                    CAST(NULL AS NVARCHAR(120)) AS ResueltoPorNombre,
                    CAST(NULL AS DATETIME) AS FechaResolucion,
                    rr.ModifiedAt AS UpdatedAt
                FROM dbo.TB_RUTAS_RECOLECCION rr
                LEFT JOIN dbo.TB_FINCAS f ON rr.FincaId = f.Id
                LEFT JOIN dbo.TB_PROPIETARIOS p ON f.PropietarioId = p.Id
                LEFT JOIN dbo.TB_RUTAS_LOGISTICA rl ON f.RutaId = rl.Id
                LEFT JOIN dbo.TB_CONTROL_RUTAS cr ON rr.ControlRutaId = cr.Id
                LEFT JOIN dbo.TB_USUARIOS u ON COALESCE(rr.UsuarioId, cr.UsuarioId) = u.Id
                LEFT JOIN dbo.TB_CAMIONES cam ON cr.CamionId = cam.Id
                WHERE NOT EXISTS (
                    SELECT 1 FROM dbo.TB_SEGUIMIENTO_FINCAS sf WHERE sf.RutaRecoleccionId = rr.Id
                )
                  AND (
                      LEN(LTRIM(RTRIM(ISNULL(rr.Observacion, '')))) > 0
                      OR (LEN(LTRIM(RTRIM(ISNULL(rr.FotosEvidenciaJson, '')))) > 5 AND LTRIM(RTRIM(ISNULL(rr.FotosEvidenciaJson, ''))) <> '[]')
                      OR ISNULL(rr.EsAcida, 0) = 1
                  )
                  AND (@fincaId IS NULL OR rr.FincaId = @fincaId)
                  AND (@inicio IS NULL OR COALESCE(rr.CreatedAt, rr.Fecha) >= @inicio)
                  AND (@finExclusivo IS NULL OR COALESCE(rr.CreatedAt, rr.Fecha) < @finExclusivo)";

            var args = new { fincaId, inicio, finExclusivo };
            var formales = (await connection.QueryAsync<SeguimientoFincaItemDto>(sqlFormal, args)).ToList();
            var deRuta = (await connection.QueryAsync<SeguimientoFincaItemDto>(sqlRutasSinCaso, args)).ToList();

            // Auto-clasificar observaciones de ruta según etiquetas dinámicas configuradas en TB_CATEGORIAS_INCIDENCIA_FINCA
            foreach (var item in deRuta)
            {
                if (!item.CategoriaId.HasValue && categorias.Count > 0)
                {
                    var texto = (item.Descripcion ?? string.Empty).Trim();
                    CategoriaIncidenciaFincaDto? match = null;

                    if (!string.IsNullOrWhiteSpace(texto))
                    {
                        // 1. Coincidencia exacta con etiqueta rápida [NombreCategoria] o nombre directo
                        match = categorias.FirstOrDefault(c =>
                            texto.Contains($"[{c.Nombre}]", StringComparison.OrdinalIgnoreCase) ||
                            texto.Contains(c.Nombre, StringComparison.OrdinalIgnoreCase));
                    }

                    // 2. Si es leche ácida sin etiqueta explícita, asociar con la categoría de leche ácida si existe en catálogo
                    if (match == null && item.EsAcida)
                    {
                        match = categorias.FirstOrDefault(c =>
                            c.Nombre.Contains("ácida", StringComparison.OrdinalIgnoreCase) ||
                            c.Nombre.Contains("acida", StringComparison.OrdinalIgnoreCase));
                    }

                    if (match != null)
                    {
                        item.CategoriaId = match.Id;
                        item.CategoriaNombre = match.Nombre;
                        item.CategoriaColor = match.ColorHex;
                        if (!item.EsAcida)
                        {
                            item.Severidad = NormalizarSeveridad(match.SeveridadDefault);
                        }
                    }
                }
            }

            var todos = formales.Concat(deRuta).ToList();

            // Aplicar filtros en memoria sobre el conjunto unificado (ya filtrado por fecha y finca en SQL)
            if (categoriaId.HasValue && categoriaId.Value > 0)
            {
                todos = todos.Where(x => x.CategoriaId == categoriaId.Value).ToList();
            }
            if (!string.IsNullOrWhiteSpace(estado) && !estado.Equals("TODOS", StringComparison.OrdinalIgnoreCase))
            {
                var est = NormalizarEstado(estado);
                todos = todos.Where(x => string.Equals(x.Estado, est, StringComparison.OrdinalIgnoreCase)).ToList();
            }
            if (!string.IsNullOrWhiteSpace(severidad) && !severidad.Equals("TODAS", StringComparison.OrdinalIgnoreCase))
            {
                var sev = NormalizarSeveridad(severidad);
                todos = todos.Where(x => string.Equals(x.Severidad, sev, StringComparison.OrdinalIgnoreCase)).ToList();
            }
            if (choferId.HasValue && choferId.Value > 0)
            {
                todos = todos.Where(x => x.ChoferId == choferId.Value).ToList();
            }
            if (soloConFotos)
            {
                todos = todos.Where(x => TieneFotosReales(x.FotosEvidenciaJson, x.FotoComprobante, x.FotoResolucion)).ToList();
            }

            return todos.OrderByDescending(x => x.FechaReporte).ThenByDescending(x => x.Id).ToList();
        }

        public async Task<ResumenSeguimientoFincasDto> ObtenerResumenAsync(
            int? fincaId = null,
            int? categoriaId = null,
            string? estado = null,
            string? severidad = null,
            int? choferId = null,
            DateTime? fechaInicio = null,
            DateTime? fechaFin = null,
            bool soloConFotos = false)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureTablesExistAsync(connection);

            var items = await ObtenerItemsUnificadosAsync(
                connection, fincaId, categoriaId, estado, severidad, choferId, fechaInicio, fechaFin, soloConFotos);

            var ranking = items
                .GroupBy(x => x.FincaId)
                .Select(g =>
                {
                    var primero = g.First();
                    var catTop = g
                        .Where(x => !string.IsNullOrWhiteSpace(x.CategoriaNombre))
                        .GroupBy(x => x.CategoriaNombre!)
                        .OrderByDescending(cg => cg.Count())
                        .Select(cg => cg.Key)
                        .FirstOrDefault();

                    return new RankingFincaProblematicaDto
                    {
                        FincaId = g.Key,
                        FincaNombre = primero.FincaNombre,
                        PropietarioNombre = primero.PropietarioNombre,
                        PropietarioTelefono = primero.PropietarioTelefono,
                        RutaNombre = primero.RutaNombre,
                        TotalReportes = g.Count(),
                        Abiertos = g.Count(x => x.Estado == "ABIERTO"),
                        EnSeguimiento = g.Count(x => x.Estado == "EN_SEGUIMIENTO"),
                        Resueltos = g.Count(x => x.Estado == "RESUELTO"),
                        Criticos = g.Count(x => x.Severidad == "CRITICA" && x.Estado != "RESUELTO"),
                        ConFotos = g.Count(x => TieneFotosReales(x.FotosEvidenciaJson, x.FotoComprobante, x.FotoResolucion)),
                        LecheAcidaCount = g.Count(x => x.EsAcida),
                        UltimaFecha = g.Max(x => x.FechaReporte),
                        CategoriaFrecuente = catTop
                    };
                })
                .OrderByDescending(r => r.Abiertos + r.EnSeguimiento)
                .ThenByDescending(r => r.Criticos)
                .ThenByDescending(r => r.TotalReportes)
                .ToList();

            var kpis = new SeguimientoFincasKpisDto
            {
                TotalObservaciones = items.Count,
                Abiertos = items.Count(x => x.Estado == "ABIERTO"),
                EnSeguimiento = items.Count(x => x.Estado == "EN_SEGUIMIENTO"),
                Resueltos = items.Count(x => x.Estado == "RESUELTO"),
                CriticosAbiertos = items.Count(x => x.Severidad == "CRITICA" && x.Estado != "RESUELTO"),
                FincasAfectadas = ranking.Count,
                FincasReincidentes = ranking.Count(r => r.TotalReportes >= 2),
                ConFotos = items.Count(x => TieneFotosReales(x.FotosEvidenciaJson, x.FotoComprobante, x.FotoResolucion))
            };

            return new ResumenSeguimientoFincasDto
            {
                Kpis = kpis,
                RankingFincas = ranking,
                Items = items
            };
        }

        public async Task<IEnumerable<SeguimientoFincaItemDto>> ObtenerHistorialPorFincaAsync(
            int fincaId,
            DateTime? fechaInicio = null,
            DateTime? fechaFin = null)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureTablesExistAsync(connection);

            return await ObtenerItemsUnificadosAsync(
                connection, fincaId, null, null, null, null, fechaInicio, fechaFin, false);
        }

        // =====================================================================
        // CREAR / GESTIONAR / RESOLVER CASOS DE SEGUIMIENTO
        // =====================================================================

        public async Task<int> CrearOActualizarDesdeRutaAsync(GuardarSeguimientoFincaDto dto, int usuarioId)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureTablesExistAsync(connection);

            var estado = NormalizarEstado(dto.Estado);
            var severidad = NormalizarSeveridad(dto.Severidad);

            // Si viene vinculado a una parada de ruta y ya existe registro, actualizarlo
            if (dto.RutaRecoleccionId.HasValue && dto.RutaRecoleccionId.Value > 0)
            {
                var existenteId = await connection.ExecuteScalarAsync<int?>(
                    "SELECT Id FROM dbo.TB_SEGUIMIENTO_FINCAS WHERE RutaRecoleccionId = @rutaId",
                    new { rutaId = dto.RutaRecoleccionId.Value });

                if (existenteId.HasValue && existenteId.Value > 0)
                {
                    await ActualizarSeguimientoAsync(existenteId.Value, dto, usuarioId);
                    return existenteId.Value;
                }

                // Cargar datos reales de la parada si faltan en el DTO
                var parada = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                    SELECT rr.FincaId, rr.ControlRutaId, rr.UsuarioId AS ChoferId, cr.CamionId,
                           rr.Observacion, rr.FotosEvidenciaJson, COALESCE(rr.CreatedAt, rr.Fecha) AS FechaReporte
                    FROM dbo.TB_RUTAS_RECOLECCION rr
                    LEFT JOIN dbo.TB_CONTROL_RUTAS cr ON rr.ControlRutaId = cr.Id
                    WHERE rr.Id = @rutaId", new { rutaId = dto.RutaRecoleccionId.Value });

                if (parada != null)
                {
                    if (dto.FincaId <= 0) dto.FincaId = (int)parada.FincaId;
                    dto.ControlRutaId ??= parada.ControlRutaId != null ? (long?)parada.ControlRutaId : null;
                    if (string.IsNullOrWhiteSpace(dto.Descripcion)) dto.Descripcion = (string?)parada.Observacion;
                    if (string.IsNullOrWhiteSpace(dto.FotosEvidenciaJson)) dto.FotosEvidenciaJson = (string?)parada.FotosEvidenciaJson;
                    dto.FechaReporte ??= (DateTime?)parada.FechaReporte;

                    const string sqlInsertRuta = @"
                        INSERT INTO dbo.TB_SEGUIMIENTO_FINCAS (
                            FincaId, ControlRutaId, RutaRecoleccionId, CategoriaId, Severidad, Estado, Origen,
                            Descripcion, FotosEvidenciaJson, ChoferId, CamionId, ReportadoPorUsuarioId, FechaReporte,
                            NotaSeguimiento, NotaResolucion, FotoResolucion, ResueltoPorUsuarioId, FechaResolucion, UpdatedAt
                        )
                        VALUES (
                            @FincaId, @ControlRutaId, @RutaRecoleccionId, @CategoriaId, @Severidad, @Estado, 'RUTA',
                            @Descripcion, @FotosEvidenciaJson, @ChoferId, @CamionId, @UsuarioId, COALESCE(@FechaReporte, DATEADD(hour, -4, GETUTCDATE())),
                            @NotaSeguimiento, @NotaResolucion, @FotoResolucion,
                            CASE WHEN @Estado = 'RESUELTO' THEN @UsuarioId ELSE NULL END,
                            CASE WHEN @Estado = 'RESUELTO' THEN DATEADD(hour, -4, GETUTCDATE()) ELSE NULL END,
                            DATEADD(hour, -4, GETUTCDATE())
                        );
                        SELECT CAST(SCOPE_IDENTITY() AS INT);";

                    return await connection.ExecuteScalarAsync<int>(sqlInsertRuta, new
                    {
                        dto.FincaId,
                        dto.ControlRutaId,
                        dto.RutaRecoleccionId,
                        dto.CategoriaId,
                        Severidad = severidad,
                        Estado = estado,
                        Descripcion = string.IsNullOrWhiteSpace(dto.Descripcion) ? null : dto.Descripcion.Trim(),
                        FotosEvidenciaJson = string.IsNullOrWhiteSpace(dto.FotosEvidenciaJson) || dto.FotosEvidenciaJson.Trim() == "[]" ? null : dto.FotosEvidenciaJson,
                        ChoferId = parada.ChoferId != null ? (int?)parada.ChoferId : null,
                        CamionId = parada.CamionId != null ? (int?)parada.CamionId : null,
                        UsuarioId = usuarioId,
                        dto.FechaReporte,
                        NotaSeguimiento = string.IsNullOrWhiteSpace(dto.NotaSeguimiento) ? null : dto.NotaSeguimiento.Trim(),
                        NotaResolucion = string.IsNullOrWhiteSpace(dto.NotaResolucion) ? null : dto.NotaResolucion.Trim(),
                        FotoResolucion = dto.EliminarFotoResolucion || string.IsNullOrWhiteSpace(dto.FotoResolucion) ? null : dto.FotoResolucion
                    });
                }
            }

            // Caso manual registrado directamente desde Web / supervisión
            const string sqlInsertManual = @"
                INSERT INTO dbo.TB_SEGUIMIENTO_FINCAS (
                    FincaId, ControlRutaId, RutaRecoleccionId, CategoriaId, Severidad, Estado, Origen,
                    Descripcion, FotosEvidenciaJson, ReportadoPorUsuarioId, FechaReporte,
                    NotaSeguimiento, NotaResolucion, FotoResolucion, ResueltoPorUsuarioId, FechaResolucion, UpdatedAt
                )
                VALUES (
                    @FincaId, @ControlRutaId, NULL, @CategoriaId, @Severidad, @Estado, 'MANUAL',
                    @Descripcion, @FotosEvidenciaJson, @UsuarioId, COALESCE(@FechaReporte, DATEADD(hour, -4, GETUTCDATE())),
                    @NotaSeguimiento, @NotaResolucion, @FotoResolucion,
                    CASE WHEN @Estado = 'RESUELTO' THEN @UsuarioId ELSE NULL END,
                    CASE WHEN @Estado = 'RESUELTO' THEN DATEADD(hour, -4, GETUTCDATE()) ELSE NULL END,
                    DATEADD(hour, -4, GETUTCDATE())
                );
                SELECT CAST(SCOPE_IDENTITY() AS INT);";

            return await connection.ExecuteScalarAsync<int>(sqlInsertManual, new
            {
                dto.FincaId,
                dto.ControlRutaId,
                dto.CategoriaId,
                Severidad = severidad,
                Estado = estado,
                Descripcion = string.IsNullOrWhiteSpace(dto.Descripcion) ? null : dto.Descripcion.Trim(),
                FotosEvidenciaJson = string.IsNullOrWhiteSpace(dto.FotosEvidenciaJson) || dto.FotosEvidenciaJson.Trim() == "[]" ? null : dto.FotosEvidenciaJson,
                UsuarioId = usuarioId,
                dto.FechaReporte,
                NotaSeguimiento = string.IsNullOrWhiteSpace(dto.NotaSeguimiento) ? null : dto.NotaSeguimiento.Trim(),
                NotaResolucion = string.IsNullOrWhiteSpace(dto.NotaResolucion) ? null : dto.NotaResolucion.Trim(),
                FotoResolucion = dto.EliminarFotoResolucion || string.IsNullOrWhiteSpace(dto.FotoResolucion) ? null : dto.FotoResolucion
            });
        }

        public async Task<bool> ActualizarSeguimientoAsync(int id, GuardarSeguimientoFincaDto dto, int usuarioId)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureTablesExistAsync(connection);

            var estado = NormalizarEstado(dto.Estado);
            var severidad = NormalizarSeveridad(dto.Severidad);

            const string sql = @"
                UPDATE dbo.TB_SEGUIMIENTO_FINCAS
                SET CategoriaId = @CategoriaId,
                    Severidad = @Severidad,
                    Estado = @Estado,
                    Descripcion = CASE WHEN @Descripcion IS NOT NULL THEN @Descripcion ELSE Descripcion END,
                    FotosEvidenciaJson = CASE WHEN @FotosEvidenciaJson IS NOT NULL THEN NULLIF(NULLIF(LTRIM(RTRIM(@FotosEvidenciaJson)), ''), '[]') ELSE FotosEvidenciaJson END,
                    NotaSeguimiento = @NotaSeguimiento,
                    NotaResolucion = @NotaResolucion,
                    FotoResolucion = CASE
                        WHEN @EliminarFotoResolucion = 1 THEN NULL
                        WHEN @FotoResolucion IS NOT NULL AND LEN(@FotoResolucion) > 20 THEN @FotoResolucion
                        ELSE FotoResolucion
                    END,
                    ResueltoPorUsuarioId = CASE
                        WHEN @Estado = 'RESUELTO' THEN COALESCE(ResueltoPorUsuarioId, @UsuarioId)
                        ELSE NULL
                    END,
                    FechaResolucion = CASE
                        WHEN @Estado = 'RESUELTO' THEN COALESCE(FechaResolucion, DATEADD(hour, -4, GETUTCDATE()))
                        ELSE NULL
                    END,
                    UpdatedAt = DATEADD(hour, -4, GETUTCDATE())
                WHERE Id = @id";

            var rows = await connection.ExecuteAsync(sql, new
            {
                id,
                dto.CategoriaId,
                Severidad = severidad,
                Estado = estado,
                Descripcion = dto.Descripcion != null ? dto.Descripcion.Trim() : null,
                dto.FotosEvidenciaJson,
                NotaSeguimiento = string.IsNullOrWhiteSpace(dto.NotaSeguimiento) ? null : dto.NotaSeguimiento.Trim(),
                NotaResolucion = string.IsNullOrWhiteSpace(dto.NotaResolucion) ? null : dto.NotaResolucion.Trim(),
                dto.FotoResolucion,
                EliminarFotoResolucion = dto.EliminarFotoResolucion ? 1 : 0,
                UsuarioId = usuarioId
            });
            return rows > 0;
        }

        public async Task<bool> EliminarSeguimientoAsync(int id)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureTablesExistAsync(connection);

            var rows = await connection.ExecuteAsync("DELETE FROM dbo.TB_SEGUIMIENTO_FINCAS WHERE Id = @id", new { id });
            return rows > 0;
        }
    }
}
