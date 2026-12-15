using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Threading.Tasks;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Interfaces;

namespace TrazaLac.Infrastructure.Repositories
{
    public record WhatsAppInstanciaInterna(
        int Id,
        string InstanceName,
        string? NumeroTelefono,
        string EstadoConexion,
        string WebhookSecret,
        bool Activo,
        DateTime? UltimaConexion
    );

    public record DuplicadoCheckResult(
        string Tipo, // NINGUNO | DUPLICADO_TECNICO | FOTO_DUPLICADA | TEXTO_O_MONTO_DUPLICADO | FACTURA_DUPLICADA
        long? GastoExistenteId,
        decimal? MontoExistenteUSD,
        DateTime? FechaExistente
    );

    public interface IGastosOperativosRepository
    {
        // Instancia WhatsApp
        Task<WhatsAppInstanciaInterna?> ObtenerInstanciaAsync();
        Task<WhatsAppInstanciaInterna> UpsertInstanciaAsync(string instanceName, string? numeroTelefono, string estadoConexion, string webhookSecret);
        Task ActualizarEstadoConexionAsync(string estadoConexion, string? numeroTelefono = null);

        // Grupos de Gastos
        Task<List<GrupoGastoDto>> ObtenerGruposAsync(DateTime fechaReferencia, int? cicloId = null);
        Task<GrupoGastoDto?> ObtenerGrupoPorIdAsync(int id);
        Task<GrupoGastoDto?> ObtenerGrupoPorJidAsync(string whatsAppGroupJid);
        Task<int> CrearGrupoAsync(GuardarGrupoGastoDto dto);
        Task<bool> ActualizarGrupoAsync(int id, GuardarGrupoGastoDto dto);
        Task<bool> SincronizarNombreWhatsAppPorJidAsync(string whatsAppGroupJid, string nuevoNombreWhatsApp);
        Task<bool> EliminarGrupoAsync(int id);

        // Categorías
        Task<List<CategoriaGastoDto>> ObtenerCategoriasAsync();
        Task<int?> ResolverCategoriaIdPorNombreAsync(string? categoriaSugerida);
        Task<int> CrearCategoriaAsync(GuardarCategoriaGastoDto dto);
        Task<bool> ActualizarCategoriaAsync(int id, GuardarCategoriaGastoDto dto);
        Task<bool> EliminarCategoriaAsync(int id);

        // Gastos Operativos
        Task<List<GastoOperativoDto>> ObtenerGastosAsync(
            DateTime? fechaDesde = null,
            DateTime? fechaHasta = null,
            int? grupoGastoId = null,
            int? categoriaId = null,
            string? estado = null,
            int? cicloId = null,
            string? busqueda = null);
        Task<GastoOperativoDto?> ObtenerGastoPorIdAsync(long id);
        Task<DuplicadoCheckResult> VerificarDuplicadoPrevioIaAsync(int grupoGastoId, string? whatsAppMessageId, string? fotoHashSha256);
        Task<DuplicadoCheckResult> VerificarDuplicadoPostIaAsync(int grupoGastoId, DateTime fecha, string? textoHash, string? reportadoPorTelefono, decimal montoUsd, string? numeroFactura);
        Task<long> CrearGastoAsync(
            int grupoGastoId,
            int? categoriaId,
            int? cicloId,
            DateTime fecha,
            string descripcion,
            string? proveedor,
            string? numeroFactura,
            decimal montoOriginal,
            string monedaOriginal,
            decimal tasaBcvAplicada,
            decimal montoUsd,
            decimal montoBs,
            string? fotoComprobante,
            string? fotoHashSha256,
            string? textoHash,
            string? reportadoPorNombre,
            string? reportadoPorTelefono,
            int? usuarioId,
            string origen,
            string estado,
            string? whatsAppMessageId,
            decimal? confianzaIa,
            int? aprobadoPor,
            string? observacionAdmin,
            string? rawJsonIa,
            string? itemsJson = null);
        Task<bool> EditarGastoAsync(long id, EditarGastoDto dto, decimal tasaBcv, decimal montoUsd, decimal montoBs, int? modificadoPor);
        Task<bool> CambiarEstadoGastoAsync(long id, string nuevoEstado, string? observacionAdmin, int aprobadoPor);
        Task<bool> EliminarGastoAsync(long id);

        // Utilidades operativas & Análisis
        Task<decimal> ObtenerAcumuladoGrupoFechaAsync(int grupoGastoId, DateTime fecha);
        Task<decimal> ObtenerTasaBcvActualAsync();
        Task<int?> ObtenerCicloActivoIdAsync();
        Task<ResumenGastosDto> ObtenerResumenAnaliticoAsync(DateTime? fechaDesde, DateTime? fechaHasta, int? cicloId, int? grupoGastoId);
        Task<List<int>> ObtenerUsuariosNotificablesAsync();
    }

    public class GastosOperativosRepository : IGastosOperativosRepository
    {
        private readonly string _fallbackConnectionString;
        private readonly ITenantService? _tenantService;

        public GastosOperativosRepository(IConfiguration configuration, ITenantService? tenantService = null)
        {
            _tenantService = tenantService;
            _fallbackConnectionString = configuration.GetConnectionString("DefaultConnection")
                ?? configuration.GetConnectionString("BD_TRANSPORTE")
                ?? string.Empty;
        }

        private IDbConnection CreateConnection()
        {
            var connStr = _tenantService?.GetConnectionString();
            if (string.IsNullOrWhiteSpace(connStr)) connStr = _fallbackConnectionString;
            return new SqlConnection(connStr);
        }

        private static DateTime AhoraVenezuela() => DateTime.UtcNow.AddHours(-4);

        // =====================================================================
        // INSTANCIA WHATSAPP
        // =====================================================================
        public async Task<WhatsAppInstanciaInterna?> ObtenerInstanciaAsync()
        {
            using var conn = CreateConnection();
            return await conn.QueryFirstOrDefaultAsync<WhatsAppInstanciaInterna>(@"
                SELECT TOP 1 Id, InstanceName, NumeroTelefono, EstadoConexion, WebhookSecret, Activo, UltimaConexion
                FROM TB_WHATSAPP_INSTANCIA
                ORDER BY Id ASC");
        }

        public async Task<WhatsAppInstanciaInterna> UpsertInstanciaAsync(
            string instanceName,
            string? numeroTelefono,
            string estadoConexion,
            string webhookSecret)
        {
            using var conn = CreateConnection();
            var existente = await ObtenerInstanciaAsync();
            var ahora = AhoraVenezuela();

            if (existente == null)
            {
                var id = await conn.ExecuteScalarAsync<int>(@"
                    INSERT INTO TB_WHATSAPP_INSTANCIA
                        (InstanceName, NumeroTelefono, EstadoConexion, WebhookSecret, Activo, UltimaConexion, CreatedAt)
                    VALUES
                        (@instanceName, @numeroTelefono, @estadoConexion, @webhookSecret, 1,
                         CASE WHEN @estadoConexion = 'CONECTADO' THEN @ahora ELSE NULL END, @ahora);
                    SELECT CAST(SCOPE_IDENTITY() AS INT);",
                    new { instanceName, numeroTelefono, estadoConexion, webhookSecret, ahora });

                return new WhatsAppInstanciaInterna(
                    id, instanceName, numeroTelefono, estadoConexion, webhookSecret, true,
                    estadoConexion == "CONECTADO" ? ahora : null);
            }

            await conn.ExecuteAsync(@"
                UPDATE TB_WHATSAPP_INSTANCIA
                SET InstanceName = @instanceName,
                    NumeroTelefono = COALESCE(@numeroTelefono, NumeroTelefono),
                    EstadoConexion = @estadoConexion,
                    WebhookSecret = COALESCE(NULLIF(@webhookSecret, ''), WebhookSecret),
                    UltimaConexion = CASE WHEN @estadoConexion = 'CONECTADO' THEN @ahora ELSE UltimaConexion END,
                    ModifiedAt = @ahora
                WHERE Id = @id",
                new { instanceName, numeroTelefono, estadoConexion, webhookSecret, ahora, id = existente.Id });

            return (await ObtenerInstanciaAsync())!;
        }

        public async Task ActualizarEstadoConexionAsync(string estadoConexion, string? numeroTelefono = null)
        {
            using var conn = CreateConnection();
            var ahora = AhoraVenezuela();
            await conn.ExecuteAsync(@"
                UPDATE TB_WHATSAPP_INSTANCIA
                SET EstadoConexion = @estadoConexion,
                    NumeroTelefono = COALESCE(NULLIF(@numeroTelefono, ''), NumeroTelefono),
                    UltimaConexion = CASE WHEN @estadoConexion = 'CONECTADO' THEN @ahora ELSE UltimaConexion END,
                    ModifiedAt = @ahora",
                new { estadoConexion, numeroTelefono, ahora });
        }

        // =====================================================================
        // GRUPOS DE GASTOS
        // =====================================================================
        public async Task<List<GrupoGastoDto>> ObtenerGruposAsync(DateTime fechaReferencia, int? cicloId = null)
        {
            using var conn = CreateConnection();
            var fechaSolo = fechaReferencia.Date;
            var cicloEfectivo = cicloId ?? await ObtenerCicloActivoIdAsync();

            var rows = await conn.QueryAsync<GrupoGastoDto>(@"
                SELECT
                    g.Id,
                    g.Nombre,
                    g.WhatsAppGroupJid,
                    g.WhatsAppGroupNombre,
                    g.LimiteDiarioUSD,
                    g.LimiteSemanalUSD,
                    g.AlertaPorcentaje,
                    g.AccionExceso,
                    g.ExigirFoto,
                    g.ResponderEnGrupo,
                    g.IncluirEnPyL,
                    g.Activo,
                    g.CreatedAt,
                    g.ModifiedAt,
                    ISNULL(hoy.TotalUSD, 0) AS GastoHoyUSD,
                    ISNULL(hoy.Cant, 0) AS CantidadGastosHoy,
                    CASE
                        WHEN g.LimiteDiarioUSD > 0 THEN ROUND((ISNULL(hoy.TotalUSD, 0) / g.LimiteDiarioUSD) * 100.0, 1)
                        ELSE 0
                    END AS PorcentajeHoy,
                    ISNULL(sem.TotalUSD, 0) AS GastoSemanaUSD
                FROM TB_GRUPOS_GASTOS g
                OUTER APPLY (
                    SELECT SUM(o.MontoUSD) AS TotalUSD, COUNT(1) AS Cant
                    FROM TB_GASTOS_OPERATIVOS o
                    WHERE o.GrupoGastoId = g.Id
                      AND o.Fecha = @fechaSolo
                      AND o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO')
                ) hoy
                OUTER APPLY (
                    SELECT SUM(o.MontoUSD) AS TotalUSD
                    FROM TB_GASTOS_OPERATIVOS o
                    WHERE o.GrupoGastoId = g.Id
                      AND (@cicloEfectivo IS NOT NULL AND o.CicloId = @cicloEfectivo)
                      AND o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO')
                ) sem
                ORDER BY g.Activo DESC, g.Nombre ASC",
                new { fechaSolo, cicloEfectivo });

            return rows.ToList();
        }

        public async Task<GrupoGastoDto?> ObtenerGrupoPorIdAsync(int id)
        {
            using var conn = CreateConnection();
            return await conn.QueryFirstOrDefaultAsync<GrupoGastoDto>(@"
                SELECT TOP 1 Id, Nombre, WhatsAppGroupJid, WhatsAppGroupNombre, LimiteDiarioUSD,
                       LimiteSemanalUSD, AlertaPorcentaje, AccionExceso, ExigirFoto, ResponderEnGrupo,
                       IncluirEnPyL, Activo, CreatedAt, ModifiedAt
                FROM TB_GRUPOS_GASTOS
                WHERE Id = @id", new { id });
        }

        public async Task<GrupoGastoDto?> ObtenerGrupoPorJidAsync(string whatsAppGroupJid)
        {
            if (string.IsNullOrWhiteSpace(whatsAppGroupJid)) return null;
            using var conn = CreateConnection();
            return await conn.QueryFirstOrDefaultAsync<GrupoGastoDto>(@"
                SELECT TOP 1 Id, Nombre, WhatsAppGroupJid, WhatsAppGroupNombre, LimiteDiarioUSD,
                       LimiteSemanalUSD, AlertaPorcentaje, AccionExceso, ExigirFoto, ResponderEnGrupo,
                       IncluirEnPyL, Activo, CreatedAt, ModifiedAt
                FROM TB_GRUPOS_GASTOS
                WHERE Activo = 1 AND LOWER(WhatsAppGroupJid) = LOWER(@jid)",
                new { jid = whatsAppGroupJid.Trim() });
        }

        public async Task<int> CrearGrupoAsync(GuardarGrupoGastoDto dto)
        {
            using var conn = CreateConnection();
            var ahora = AhoraVenezuela();
            return await conn.ExecuteScalarAsync<int>(@"
                INSERT INTO TB_GRUPOS_GASTOS
                    (Nombre, WhatsAppGroupJid, WhatsAppGroupNombre, LimiteDiarioUSD, LimiteSemanalUSD,
                     AlertaPorcentaje, AccionExceso, ExigirFoto, ResponderEnGrupo, IncluirEnPyL, Activo, CreatedAt)
                VALUES
                    (@Nombre, @WhatsAppGroupJid, @WhatsAppGroupNombre, @LimiteDiarioUSD, @LimiteSemanalUSD,
                     @AlertaPorcentaje, @AccionExceso, @ExigirFoto, @ResponderEnGrupo, @IncluirEnPyL, @Activo, @ahora);
                SELECT CAST(SCOPE_IDENTITY() AS INT);",
                new
                {
                    Nombre = dto.Nombre.Trim(),
                    WhatsAppGroupJid = string.IsNullOrWhiteSpace(dto.WhatsAppGroupJid) ? null : dto.WhatsAppGroupJid.Trim(),
                    WhatsAppGroupNombre = string.IsNullOrWhiteSpace(dto.WhatsAppGroupNombre) ? null : dto.WhatsAppGroupNombre.Trim(),
                    dto.LimiteDiarioUSD,
                    dto.LimiteSemanalUSD,
                    AlertaPorcentaje = dto.AlertaPorcentaje > 0 ? dto.AlertaPorcentaje : 80,
                    AccionExceso = string.IsNullOrWhiteSpace(dto.AccionExceso) ? "ALERTA_ADMIN" : dto.AccionExceso.Trim().ToUpperInvariant(),
                    dto.ExigirFoto,
                    dto.ResponderEnGrupo,
                    dto.IncluirEnPyL,
                    dto.Activo,
                    ahora
                });
        }

        public async Task<bool> ActualizarGrupoAsync(int id, GuardarGrupoGastoDto dto)
        {
            using var conn = CreateConnection();
            var ahora = AhoraVenezuela();
            var rows = await conn.ExecuteAsync(@"
                UPDATE TB_GRUPOS_GASTOS
                SET Nombre = @Nombre,
                    WhatsAppGroupJid = @WhatsAppGroupJid,
                    WhatsAppGroupNombre = @WhatsAppGroupNombre,
                    LimiteDiarioUSD = @LimiteDiarioUSD,
                    LimiteSemanalUSD = @LimiteSemanalUSD,
                    AlertaPorcentaje = @AlertaPorcentaje,
                    AccionExceso = @AccionExceso,
                    ExigirFoto = @ExigirFoto,
                    ResponderEnGrupo = @ResponderEnGrupo,
                    IncluirEnPyL = @IncluirEnPyL,
                    Activo = @Activo,
                    ModifiedAt = @ahora
                WHERE Id = @id",
                new
                {
                    id,
                    Nombre = dto.Nombre.Trim(),
                    WhatsAppGroupJid = string.IsNullOrWhiteSpace(dto.WhatsAppGroupJid) ? null : dto.WhatsAppGroupJid.Trim(),
                    WhatsAppGroupNombre = string.IsNullOrWhiteSpace(dto.WhatsAppGroupNombre) ? null : dto.WhatsAppGroupNombre.Trim(),
                    dto.LimiteDiarioUSD,
                    dto.LimiteSemanalUSD,
                    AlertaPorcentaje = dto.AlertaPorcentaje > 0 ? dto.AlertaPorcentaje : 80,
                    AccionExceso = string.IsNullOrWhiteSpace(dto.AccionExceso) ? "ALERTA_ADMIN" : dto.AccionExceso.Trim().ToUpperInvariant(),
                    dto.ExigirFoto,
                    dto.ResponderEnGrupo,
                    dto.IncluirEnPyL,
                    dto.Activo,
                    ahora
                });
            return rows > 0;
        }

        public async Task<bool> SincronizarNombreWhatsAppPorJidAsync(string whatsAppGroupJid, string nuevoNombreWhatsApp)
        {
            if (string.IsNullOrWhiteSpace(whatsAppGroupJid) || string.IsNullOrWhiteSpace(nuevoNombreWhatsApp))
                return false;

            using var conn = CreateConnection();
            var ahora = AhoraVenezuela();
            var nuevoLimpio = nuevoNombreWhatsApp.Trim();
            if (nuevoLimpio.Length > 150) nuevoLimpio = nuevoLimpio[..150];

            var rows = await conn.ExecuteAsync(@"
                UPDATE TB_GRUPOS_GASTOS
                SET Nombre = CASE
                                 WHEN LTRIM(RTRIM(ISNULL(Nombre, ''))) = LTRIM(RTRIM(ISNULL(WhatsAppGroupNombre, '')))
                                   OR LTRIM(RTRIM(ISNULL(WhatsAppGroupNombre, ''))) = ''
                                 THEN @nuevoLimpio
                                 ELSE Nombre
                             END,
                    WhatsAppGroupNombre = @nuevoLimpio,
                    ModifiedAt = @ahora
                WHERE LOWER(WhatsAppGroupJid) = LOWER(@jid)
                  AND ISNULL(WhatsAppGroupNombre, '') <> @nuevoLimpio",
                new { jid = whatsAppGroupJid.Trim(), nuevoLimpio, ahora });

            return rows > 0;
        }

        public async Task<bool> EliminarGrupoAsync(int id)
        {
            using var conn = CreateConnection();
            var tieneGastos = await conn.ExecuteScalarAsync<int>(
                "SELECT COUNT(1) FROM TB_GASTOS_OPERATIVOS WHERE GrupoGastoId = @id", new { id });
            if (tieneGastos > 0)
            {
                // Soft-delete para preservar el historial contable
                var upd = await conn.ExecuteAsync(
                    "UPDATE TB_GRUPOS_GASTOS SET Activo = 0, WhatsAppGroupJid = NULL, ModifiedAt = @ahora WHERE Id = @id",
                    new { id, ahora = AhoraVenezuela() });
                return upd > 0;
            }
            var del = await conn.ExecuteAsync("DELETE FROM TB_GRUPOS_GASTOS WHERE Id = @id", new { id });
            return del > 0;
        }

        // =====================================================================
        // CATEGORÍAS
        // =====================================================================
        public async Task<List<CategoriaGastoDto>> ObtenerCategoriasAsync()
        {
            using var conn = CreateConnection();
            var list = await conn.QueryAsync<CategoriaGastoDto>(@"
                SELECT Id, Nombre, Color, Activo
                FROM TB_CATEGORIAS_GASTOS
                WHERE Activo = 1
                ORDER BY Nombre ASC");
            return list.ToList();
        }

        public async Task<int?> ResolverCategoriaIdPorNombreAsync(string? categoriaSugerida)
        {
            var cats = await ObtenerCategoriasAsync();
            if (cats.Count == 0) return null;

            if (!string.IsNullOrWhiteSpace(categoriaSugerida))
            {
                var sug = categoriaSugerida.Trim().ToLowerInvariant();
                var exacta = cats.FirstOrDefault(c => c.Nombre.Trim().ToLowerInvariant() == sug);
                if (exacta != null) return exacta.Id;

                var parcial = cats.FirstOrDefault(c =>
                    c.Nombre.ToLowerInvariant().Contains(sug) || sug.Contains(c.Nombre.ToLowerInvariant()));
                if (parcial != null) return parcial.Id;
            }

            var otros = cats.FirstOrDefault(c => c.Nombre.ToLowerInvariant().Contains("otro"));
            return otros?.Id ?? cats.First().Id;
        }

        public async Task<int> CrearCategoriaAsync(GuardarCategoriaGastoDto dto)
        {
            using var conn = CreateConnection();
            return await conn.ExecuteScalarAsync<int>(@"
                INSERT INTO TB_CATEGORIAS_GASTOS (Nombre, Color, Activo, CreatedAt)
                VALUES (@Nombre, @Color, @Activo, @ahora);
                SELECT CAST(SCOPE_IDENTITY() AS INT);",
                new
                {
                    Nombre = dto.Nombre.Trim(),
                    Color = string.IsNullOrWhiteSpace(dto.Color) ? "#64748b" : dto.Color.Trim(),
                    dto.Activo,
                    ahora = AhoraVenezuela()
                });
        }

        public async Task<bool> ActualizarCategoriaAsync(int id, GuardarCategoriaGastoDto dto)
        {
            using var conn = CreateConnection();
            var rows = await conn.ExecuteAsync(@"
                UPDATE TB_CATEGORIAS_GASTOS
                SET Nombre = @Nombre, Color = @Color, Activo = @Activo
                WHERE Id = @id",
                new { id, Nombre = dto.Nombre.Trim(), Color = dto.Color.Trim(), dto.Activo });
            return rows > 0;
        }

        public async Task<bool> EliminarCategoriaAsync(int id)
        {
            using var conn = CreateConnection();
            var rows = await conn.ExecuteAsync("UPDATE TB_CATEGORIAS_GASTOS SET Activo = 0 WHERE Id = @id", new { id });
            return rows > 0;
        }

        // =====================================================================
        // LIBRO DE GASTOS + 4 CAPAS ANTI-DUPLICADOS
        // =====================================================================
        public async Task<List<GastoOperativoDto>> ObtenerGastosAsync(
            DateTime? fechaDesde = null,
            DateTime? fechaHasta = null,
            int? grupoGastoId = null,
            int? categoriaId = null,
            string? estado = null,
            int? cicloId = null,
            string? busqueda = null)
        {
            using var conn = CreateConnection();
            var sql = @"
                SELECT
                    o.Id, o.GrupoGastoId, g.Nombre AS GrupoNombre,
                    o.CategoriaId, c.Nombre AS CategoriaNombre, c.Color AS CategoriaColor,
                    o.CicloId, o.Fecha, o.Descripcion, o.Proveedor, o.NumeroFactura,
                    o.MontoOriginal, o.MonedaOriginal, o.TasaBcvAplicada, o.MontoUSD, o.MontoBs,
                    o.FotoComprobante, o.FotoHashSha256, o.TextoHash,
                    o.ReportadoPorNombre, o.ReportadoPorTelefono, o.UsuarioId,
                    o.Origen, o.Estado, o.WhatsAppMessageId, o.ConfianzaIA,
                    o.AprobadoPor, o.FechaAprobacion, o.ObservacionAdmin, o.ItemsJson, o.CreatedAt
                FROM TB_GASTOS_OPERATIVOS o
                INNER JOIN TB_GRUPOS_GASTOS g ON g.Id = o.GrupoGastoId
                LEFT JOIN TB_CATEGORIAS_GASTOS c ON c.Id = o.CategoriaId
                WHERE 1 = 1
                  AND (@fechaDesde IS NULL OR o.Fecha >= @fechaDesde)
                  AND (@fechaHasta IS NULL OR o.Fecha <= @fechaHasta)
                  AND (@grupoGastoId IS NULL OR o.GrupoGastoId = @grupoGastoId)
                  AND (@categoriaId IS NULL OR o.CategoriaId = @categoriaId)
                  AND (@estado IS NULL OR @estado = '' OR UPPER(o.Estado) = UPPER(@estado))
                  AND (@cicloId IS NULL OR o.CicloId = @cicloId)
                  AND (@busqueda IS NULL OR @busqueda = '' OR
                       o.Descripcion LIKE '%' + @busqueda + '%' OR
                       ISNULL(o.Proveedor, '') LIKE '%' + @busqueda + '%' OR
                       ISNULL(o.ReportadoPorNombre, '') LIKE '%' + @busqueda + '%' OR
                       ISNULL(o.NumeroFactura, '') LIKE '%' + @busqueda + '%' OR
                       g.Nombre LIKE '%' + @busqueda + '%')
                ORDER BY o.Fecha DESC, o.Id DESC";

            var rows = await conn.QueryAsync<GastoOperativoDto>(sql, new
            {
                fechaDesde = fechaDesde?.Date,
                fechaHasta = fechaHasta?.Date,
                grupoGastoId,
                categoriaId,
                estado = string.IsNullOrWhiteSpace(estado) ? null : estado.Trim(),
                cicloId,
                busqueda = string.IsNullOrWhiteSpace(busqueda) ? null : busqueda.Trim()
            });
            return rows.ToList();
        }

        public async Task<GastoOperativoDto?> ObtenerGastoPorIdAsync(long id)
        {
            using var conn = CreateConnection();
            return await conn.QueryFirstOrDefaultAsync<GastoOperativoDto>(@"
                SELECT TOP 1
                    o.Id, o.GrupoGastoId, g.Nombre AS GrupoNombre,
                    o.CategoriaId, c.Nombre AS CategoriaNombre, c.Color AS CategoriaColor,
                    o.CicloId, o.Fecha, o.Descripcion, o.Proveedor, o.NumeroFactura,
                    o.MontoOriginal, o.MonedaOriginal, o.TasaBcvAplicada, o.MontoUSD, o.MontoBs,
                    o.FotoComprobante, o.FotoHashSha256, o.TextoHash,
                    o.ReportadoPorNombre, o.ReportadoPorTelefono, o.UsuarioId,
                    o.Origen, o.Estado, o.WhatsAppMessageId, o.ConfianzaIA,
                    o.AprobadoPor, o.FechaAprobacion, o.ObservacionAdmin, o.ItemsJson, o.CreatedAt
                FROM TB_GASTOS_OPERATIVOS o
                INNER JOIN TB_GRUPOS_GASTOS g ON g.Id = o.GrupoGastoId
                LEFT JOIN TB_CATEGORIAS_GASTOS c ON c.Id = o.CategoriaId
                WHERE o.Id = @id", new { id });
        }

        public async Task<DuplicadoCheckResult> VerificarDuplicadoPrevioIaAsync(
            int grupoGastoId,
            string? whatsAppMessageId,
            string? fotoHashSha256)
        {
            using var conn = CreateConnection();

            // Capa 1: Reintento técnico de webhook (WhatsAppMessageId único)
            if (!string.IsNullOrWhiteSpace(whatsAppMessageId))
            {
                var dupMsg = await conn.QueryFirstOrDefaultAsync<dynamic>(@"
                    SELECT TOP 1 Id, MontoUSD, Fecha
                    FROM TB_GASTOS_OPERATIVOS
                    WHERE WhatsAppMessageId = @msgId",
                    new { msgId = whatsAppMessageId.Trim() });

                if (dupMsg != null)
                {
                    return new DuplicadoCheckResult("DUPLICADO_TECNICO", (long)dupMsg.Id, (decimal)dupMsg.MontoUSD, (DateTime)dupMsg.Fecha);
                }
            }

            // Capa 2: Misma foto subida 2+ veces (SHA-256) en el mismo grupo en los últimos 7 días
            if (!string.IsNullOrWhiteSpace(fotoHashSha256))
            {
                var desde = AhoraVenezuela().Date.AddDays(-7);
                var dupFoto = await conn.QueryFirstOrDefaultAsync<dynamic>(@"
                    SELECT TOP 1 Id, MontoUSD, Fecha
                    FROM TB_GASTOS_OPERATIVOS
                    WHERE GrupoGastoId = @grupoGastoId
                      AND FotoHashSha256 = @fotoHash
                      AND Fecha >= @desde
                      AND Estado <> 'RECHAZADO'
                    ORDER BY Id DESC",
                    new { grupoGastoId, fotoHash = fotoHashSha256, desde });

                if (dupFoto != null)
                {
                    return new DuplicadoCheckResult("FOTO_DUPLICADA", (long)dupFoto.Id, (decimal)dupFoto.MontoUSD, (DateTime)dupFoto.Fecha);
                }
            }

            return new DuplicadoCheckResult("NINGUNO", null, null, null);
        }

        public async Task<DuplicadoCheckResult> VerificarDuplicadoPostIaAsync(
            int grupoGastoId,
            DateTime fecha,
            string? textoHash,
            string? reportadoPorTelefono,
            decimal montoUsd,
            string? numeroFactura)
        {
            using var conn = CreateConnection();
            var hace10Min = AhoraVenezuela().AddMinutes(-10);

            // Capa 3a: Mismo texto normalizado en los últimos 10 minutos en el mismo grupo
            if (!string.IsNullOrWhiteSpace(textoHash))
            {
                var dupTexto = await conn.QueryFirstOrDefaultAsync<dynamic>(@"
                    SELECT TOP 1 Id, MontoUSD, Fecha
                    FROM TB_GASTOS_OPERATIVOS
                    WHERE GrupoGastoId = @grupoGastoId
                      AND TextoHash = @textoHash
                      AND CreatedAt >= @hace10Min
                      AND Estado <> 'RECHAZADO'
                    ORDER BY Id DESC",
                    new { grupoGastoId, textoHash, hace10Min });

                if (dupTexto != null)
                {
                    return new DuplicadoCheckResult("TEXTO_O_MONTO_DUPLICADO", (long)dupTexto.Id, (decimal)dupTexto.MontoUSD, (DateTime)dupTexto.Fecha);
                }
            }

            // Capa 3b: Mismo participante + mismo monto exacto en menos de 10 minutos
            if (!string.IsNullOrWhiteSpace(reportadoPorTelefono) && montoUsd > 0)
            {
                var dupMonto = await conn.QueryFirstOrDefaultAsync<dynamic>(@"
                    SELECT TOP 1 Id, MontoUSD, Fecha
                    FROM TB_GASTOS_OPERATIVOS
                    WHERE GrupoGastoId = @grupoGastoId
                      AND ReportadoPorTelefono = @tel
                      AND ABS(MontoUSD - @montoUsd) < 0.01
                      AND CreatedAt >= @hace10Min
                      AND Estado <> 'RECHAZADO'
                    ORDER BY Id DESC",
                    new { grupoGastoId, tel = reportadoPorTelefono, montoUsd, hace10Min });

                if (dupMonto != null)
                {
                    return new DuplicadoCheckResult("TEXTO_O_MONTO_DUPLICADO", (long)dupMonto.Id, (decimal)dupMonto.MontoUSD, (DateTime)dupMonto.Fecha);
                }
            }

            // Capa 4: Misma factura (Nº factura + mismo monto) en el mismo día y grupo (foto desde otro ángulo)
            if (!string.IsNullOrWhiteSpace(numeroFactura) && montoUsd > 0)
            {
                var facNorm = numeroFactura.Trim();
                if (facNorm.Length >= 3)
                {
                    var dupFac = await conn.QueryFirstOrDefaultAsync<dynamic>(@"
                        SELECT TOP 1 Id, MontoUSD, Fecha
                        FROM TB_GASTOS_OPERATIVOS
                        WHERE GrupoGastoId = @grupoGastoId
                          AND Fecha = @fechaSolo
                          AND UPPER(LTRIM(RTRIM(ISNULL(NumeroFactura, '')))) = UPPER(@facNorm)
                          AND ABS(MontoUSD - @montoUsd) < 0.01
                          AND Estado <> 'RECHAZADO'
                        ORDER BY Id DESC",
                        new { grupoGastoId, fechaSolo = fecha.Date, facNorm, montoUsd });

                    if (dupFac != null)
                    {
                        return new DuplicadoCheckResult("FACTURA_DUPLICADA", (long)dupFac.Id, (decimal)dupFac.MontoUSD, (DateTime)dupFac.Fecha);
                    }
                }
            }

            return new DuplicadoCheckResult("NINGUNO", null, null, null);
        }

        public async Task<long> CrearGastoAsync(
            int grupoGastoId,
            int? categoriaId,
            int? cicloId,
            DateTime fecha,
            string descripcion,
            string? proveedor,
            string? numeroFactura,
            decimal montoOriginal,
            string monedaOriginal,
            decimal tasaBcvAplicada,
            decimal montoUsd,
            decimal montoBs,
            string? fotoComprobante,
            string? fotoHashSha256,
            string? textoHash,
            string? reportadoPorNombre,
            string? reportadoPorTelefono,
            int? usuarioId,
            string origen,
            string estado,
            string? whatsAppMessageId,
            decimal? confianzaIa,
            int? aprobadoPor,
            string? observacionAdmin,
            string? rawJsonIa,
            string? itemsJson = null)
        {
            using var conn = CreateConnection();
            var ahora = AhoraVenezuela();
            return await conn.ExecuteScalarAsync<long>(@"
                INSERT INTO TB_GASTOS_OPERATIVOS
                    (GrupoGastoId, CategoriaId, CicloId, Fecha, Descripcion, Proveedor, NumeroFactura,
                     MontoOriginal, MonedaOriginal, TasaBcvAplicada, MontoUSD, MontoBs,
                     FotoComprobante, FotoHashSha256, TextoHash,
                     ReportadoPorNombre, ReportadoPorTelefono, UsuarioId,
                     Origen, Estado, WhatsAppMessageId, ConfianzaIA,
                     AprobadoPor, FechaAprobacion, ObservacionAdmin, RawJsonIA, ItemsJson, CreatedAt)
                VALUES
                    (@grupoGastoId, @categoriaId, @cicloId, @fechaSolo, @descripcion, @proveedor, @numeroFactura,
                     @montoOriginal, @monedaOriginal, @tasaBcvAplicada, @montoUsd, @montoBs,
                     @fotoComprobante, @fotoHashSha256, @textoHash,
                     @reportadoPorNombre, @reportadoPorTelefono, @usuarioId,
                     @origen, @estado, @whatsAppMessageId, @confianzaIa,
                     @aprobadoPor, CASE WHEN @aprobadoPor IS NOT NULL THEN @ahora ELSE NULL END,
                     @observacionAdmin, @rawJsonIa, @itemsJson, @ahora);
                SELECT CAST(SCOPE_IDENTITY() AS BIGINT);",
                new
                {
                    grupoGastoId,
                    categoriaId,
                    cicloId,
                    fechaSolo = fecha.Date,
                    descripcion = descripcion.Length > 500 ? descripcion[..500] : descripcion,
                    proveedor = string.IsNullOrWhiteSpace(proveedor) ? null : (proveedor.Length > 150 ? proveedor[..150] : proveedor.Trim()),
                    numeroFactura = string.IsNullOrWhiteSpace(numeroFactura) ? null : (numeroFactura.Length > 80 ? numeroFactura[..80] : numeroFactura.Trim()),
                    montoOriginal,
                    monedaOriginal,
                    tasaBcvAplicada,
                    montoUsd,
                    montoBs,
                    fotoComprobante,
                    fotoHashSha256 = string.IsNullOrWhiteSpace(fotoHashSha256) ? null : fotoHashSha256,
                    textoHash = string.IsNullOrWhiteSpace(textoHash) ? null : textoHash,
                    reportadoPorNombre = string.IsNullOrWhiteSpace(reportadoPorNombre) ? null : reportadoPorNombre.Trim(),
                    reportadoPorTelefono = string.IsNullOrWhiteSpace(reportadoPorTelefono) ? null : reportadoPorTelefono.Trim(),
                    usuarioId,
                    origen,
                    estado,
                    whatsAppMessageId = string.IsNullOrWhiteSpace(whatsAppMessageId) ? null : whatsAppMessageId.Trim(),
                    confianzaIa,
                    aprobadoPor,
                    observacionAdmin = string.IsNullOrWhiteSpace(observacionAdmin) ? null : observacionAdmin.Trim(),
                    rawJsonIa,
                    itemsJson = string.IsNullOrWhiteSpace(itemsJson) ? null : itemsJson,
                    ahora
                });
        }

        public async Task<bool> EditarGastoAsync(long id, EditarGastoDto dto, decimal tasaBcv, decimal montoUsd, decimal montoBs, int? modificadoPor)
        {
            using var conn = CreateConnection();
            var ahora = AhoraVenezuela();
            var rows = await conn.ExecuteAsync(@"
                UPDATE TB_GASTOS_OPERATIVOS
                SET GrupoGastoId = @GrupoGastoId,
                    CategoriaId = @CategoriaId,
                    Fecha = COALESCE(@Fecha, Fecha),
                    Descripcion = @Descripcion,
                    Proveedor = @Proveedor,
                    NumeroFactura = @NumeroFactura,
                    MontoOriginal = @MontoOriginal,
                    MonedaOriginal = @MonedaOriginal,
                    TasaBcvAplicada = @tasaBcv,
                    MontoUSD = @montoUsd,
                    MontoBs = @montoBs,
                    Estado = COALESCE(NULLIF(@Estado, ''), Estado),
                    ObservacionAdmin = @ObservacionAdmin,
                    AprobadoPor = CASE WHEN UPPER(ISNULL(@Estado, '')) = 'APROBADO' THEN COALESCE(@modificadoPor, AprobadoPor) ELSE AprobadoPor END,
                    FechaAprobacion = CASE WHEN UPPER(ISNULL(@Estado, '')) = 'APROBADO' THEN @ahora ELSE FechaAprobacion END,
                    ModifiedAt = @ahora
                WHERE Id = @id",
                new
                {
                    id,
                    dto.GrupoGastoId,
                    dto.CategoriaId,
                    Fecha = dto.Fecha?.Date,
                    Descripcion = dto.Descripcion.Trim(),
                    Proveedor = string.IsNullOrWhiteSpace(dto.Proveedor) ? null : dto.Proveedor.Trim(),
                    NumeroFactura = string.IsNullOrWhiteSpace(dto.NumeroFactura) ? null : dto.NumeroFactura.Trim(),
                    dto.MontoOriginal,
                    MonedaOriginal = string.IsNullOrWhiteSpace(dto.MonedaOriginal) ? "USD" : dto.MonedaOriginal.Trim().ToUpperInvariant(),
                    tasaBcv,
                    montoUsd,
                    montoBs,
                    Estado = string.IsNullOrWhiteSpace(dto.Estado) ? null : dto.Estado.Trim().ToUpperInvariant(),
                    ObservacionAdmin = string.IsNullOrWhiteSpace(dto.ObservacionAdmin) ? null : dto.ObservacionAdmin.Trim(),
                    modificadoPor,
                    ahora
                });
            return rows > 0;
        }

        public async Task<bool> CambiarEstadoGastoAsync(long id, string nuevoEstado, string? observacionAdmin, int aprobadoPor)
        {
            using var conn = CreateConnection();
            var ahora = AhoraVenezuela();
            var rows = await conn.ExecuteAsync(@"
                UPDATE TB_GASTOS_OPERATIVOS
                SET Estado = @estado,
                    ObservacionAdmin = COALESCE(NULLIF(@obs, ''), ObservacionAdmin),
                    AprobadoPor = @aprobadoPor,
                    FechaAprobacion = @ahora,
                    ModifiedAt = @ahora
                WHERE Id = @id",
                new { id, estado = nuevoEstado.Trim().ToUpperInvariant(), obs = observacionAdmin, aprobadoPor, ahora });
            return rows > 0;
        }

        public async Task<bool> EliminarGastoAsync(long id)
        {
            using var conn = CreateConnection();
            var rows = await conn.ExecuteAsync("DELETE FROM TB_GASTOS_OPERATIVOS WHERE Id = @id", new { id });
            return rows > 0;
        }

        // =====================================================================
        // UTILIDADES OPERATIVAS & ANÁLISIS
        // =====================================================================
        public async Task<decimal> ObtenerAcumuladoGrupoFechaAsync(int grupoGastoId, DateTime fecha)
        {
            using var conn = CreateConnection();
            return await conn.ExecuteScalarAsync<decimal>(@"
                SELECT ISNULL(SUM(MontoUSD), 0)
                FROM TB_GASTOS_OPERATIVOS
                WHERE GrupoGastoId = @grupoGastoId
                  AND Fecha = @fechaSolo
                  AND Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO')",
                new { grupoGastoId, fechaSolo = fecha.Date });
        }

        public async Task<decimal> ObtenerTasaBcvActualAsync()
        {
            using var conn = CreateConnection();
            try
            {
                var tasa = await conn.ExecuteScalarAsync<decimal?>(@"
                    SELECT TOP 1 TasaDolarBs
                    FROM TB_HISTORIAL_BCV
                    ORDER BY Fecha DESC, Id DESC");
                if (tasa.HasValue && tasa.Value > 0) return tasa.Value;
            }
            catch { }
            return 1m;
        }

        public async Task<int?> ObtenerCicloActivoIdAsync()
        {
            using var conn = CreateConnection();
            try
            {
                var id = await conn.ExecuteScalarAsync<int?>(@"
                    SELECT TOP 1 Id
                    FROM TB_CICLOS_OPERATIVOS
                    WHERE UPPER(Estado) IN ('ACTIVO', 'ABIERTO')
                    ORDER BY CASE WHEN UPPER(Estado) = 'ACTIVO' THEN 0 ELSE 1 END, Id DESC");
                return id;
            }
            catch { return null; }
        }

        public async Task<ResumenGastosDto> ObtenerResumenAnaliticoAsync(
            DateTime? fechaDesde,
            DateTime? fechaHasta,
            int? cicloId,
            int? grupoGastoId)
        {
            using var conn = CreateConnection();
            var hoy = AhoraVenezuela().Date;
            var p = new
            {
                fechaDesde = fechaDesde?.Date,
                fechaHasta = fechaHasta?.Date,
                cicloId,
                grupoGastoId,
                hoy
            };

            const string whereFiltro = @"
                WHERE (@fechaDesde IS NULL OR o.Fecha >= @fechaDesde)
                  AND (@fechaHasta IS NULL OR o.Fecha <= @fechaHasta)
                  AND (@cicloId IS NULL OR o.CicloId = @cicloId)
                  AND (@grupoGastoId IS NULL OR o.GrupoGastoId = @grupoGastoId)";

            var totales = await conn.QueryFirstOrDefaultAsync<dynamic>($@"
                SELECT
                    ISNULL(SUM(CASE WHEN o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO') THEN o.MontoUSD ELSE 0 END), 0) AS TotalPeriodoUSD,
                    ISNULL(SUM(CASE WHEN o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO') THEN o.MontoBs ELSE 0 END), 0) AS TotalPeriodoBs,
                    ISNULL(SUM(CASE WHEN o.Fecha = @hoy AND o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO') THEN o.MontoUSD ELSE 0 END), 0) AS TotalHoyUSD,
                    SUM(CASE WHEN o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO') THEN 1 ELSE 0 END) AS CantidadGastos,
                    SUM(CASE WHEN o.Estado = 'PENDIENTE_REVISION' THEN 1 ELSE 0 END) AS CantidadPendientes,
                    SUM(CASE WHEN o.Estado = 'EXCEDE_LIMITE' THEN 1 ELSE 0 END) AS CantidadExcedidos,
                    SUM(CASE WHEN o.Estado = 'POSIBLE_DUPLICADO' THEN 1 ELSE 0 END) AS CantidadDuplicados
                FROM TB_GASTOS_OPERATIVOS o
                {whereFiltro}", p);

            var porGrupo = (await conn.QueryAsync<ResumenGastoGrupoItemDto>($@"
                SELECT
                    g.Id AS GrupoGastoId,
                    g.Nombre AS GrupoNombre,
                    g.LimiteDiarioUSD,
                    g.LimiteSemanalUSD,
                    ISNULL(SUM(CASE WHEN o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO') THEN o.MontoUSD ELSE 0 END), 0) AS TotalUSD,
                    ISNULL(SUM(CASE WHEN o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO') THEN o.MontoBs ELSE 0 END), 0) AS TotalBs,
                    ISNULL(SUM(CASE WHEN o.Fecha = @hoy AND o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO') THEN o.MontoUSD ELSE 0 END), 0) AS GastoHoyUSD,
                    SUM(CASE WHEN o.Id IS NOT NULL AND o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO') THEN 1 ELSE 0 END) AS Cantidad
                FROM TB_GRUPOS_GASTOS g
                LEFT JOIN TB_GASTOS_OPERATIVOS o
                    ON o.GrupoGastoId = g.Id
                   AND (@fechaDesde IS NULL OR o.Fecha >= @fechaDesde)
                   AND (@fechaHasta IS NULL OR o.Fecha <= @fechaHasta)
                   AND (@cicloId IS NULL OR o.CicloId = @cicloId)
                WHERE g.Activo = 1
                  AND (@grupoGastoId IS NULL OR g.Id = @grupoGastoId)
                GROUP BY g.Id, g.Nombre, g.LimiteDiarioUSD, g.LimiteSemanalUSD
                ORDER BY TotalUSD DESC, g.Nombre ASC", p)).ToList();

            var porCategoria = (await conn.QueryAsync<ResumenGastoCategoriaItemDto>($@"
                SELECT
                    o.CategoriaId,
                    ISNULL(c.Nombre, N'Sin categoría') AS CategoriaNombre,
                    ISNULL(c.Color, '#64748b') AS Color,
                    ISNULL(SUM(o.MontoUSD), 0) AS TotalUSD,
                    COUNT(1) AS Cantidad
                FROM TB_GASTOS_OPERATIVOS o
                LEFT JOIN TB_CATEGORIAS_GASTOS c ON c.Id = o.CategoriaId
                {whereFiltro}
                  AND o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO')
                GROUP BY o.CategoriaId, c.Nombre, c.Color
                ORDER BY TotalUSD DESC", p)).ToList();

            var porPersona = (await conn.QueryAsync<ResumenGastoPersonaItemDto>($@"
                SELECT TOP 20
                    ISNULL(NULLIF(o.ReportadoPorNombre, ''), N'Usuario Web / Sin nombre') AS Nombre,
                    MAX(o.ReportadoPorTelefono) AS Telefono,
                    ISNULL(SUM(o.MontoUSD), 0) AS TotalUSD,
                    COUNT(1) AS Cantidad
                FROM TB_GASTOS_OPERATIVOS o
                {whereFiltro}
                  AND o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO')
                GROUP BY ISNULL(NULLIF(o.ReportadoPorNombre, ''), N'Usuario Web / Sin nombre')
                ORDER BY TotalUSD DESC", p)).ToList();

            var serieDiaria = (await conn.QueryAsync<ResumenGastoDiaItemDto>($@"
                SELECT
                    CONVERT(VARCHAR(10), o.Fecha, 23) AS Fecha,
                    ISNULL(SUM(o.MontoUSD), 0) AS TotalUSD,
                    COUNT(1) AS Cantidad
                FROM TB_GASTOS_OPERATIVOS o
                {whereFiltro}
                  AND o.Estado NOT IN ('RECHAZADO', 'POSIBLE_DUPLICADO')
                GROUP BY CONVERT(VARCHAR(10), o.Fecha, 23)
                ORDER BY Fecha DESC", p)).ToList();

            return new ResumenGastosDto
            {
                TotalPeriodoUSD = totales?.TotalPeriodoUSD != null ? (decimal)totales.TotalPeriodoUSD : 0m,
                TotalPeriodoBs = totales?.TotalPeriodoBs != null ? (decimal)totales.TotalPeriodoBs : 0m,
                TotalHoyUSD = totales?.TotalHoyUSD != null ? (decimal)totales.TotalHoyUSD : 0m,
                CantidadGastos = totales?.CantidadGastos != null ? (int)totales.CantidadGastos : 0,
                CantidadPendientes = totales?.CantidadPendientes != null ? (int)totales.CantidadPendientes : 0,
                CantidadExcedidos = totales?.CantidadExcedidos != null ? (int)totales.CantidadExcedidos : 0,
                CantidadDuplicados = totales?.CantidadDuplicados != null ? (int)totales.CantidadDuplicados : 0,
                PorGrupo = porGrupo,
                PorCategoria = porCategoria,
                PorPersona = porPersona,
                SerieDiaria = serieDiaria
            };
        }

        /// <summary>
        /// Obtiene dinámicamente los usuarios activos cuyo rol tiene permiso GASTOS_EDITAR o GASTOS_CONFIGURAR (CERO hardcodeo de roles).
        /// </summary>
        public async Task<List<int>> ObtenerUsuariosNotificablesAsync()
        {
            using var conn = CreateConnection();
            try
            {
                var ids = await conn.QueryAsync<int>(@"
                    SELECT DISTINCT u.Id
                    FROM TB_USUARIOS u
                    INNER JOIN TB_ROL_PERMISOS rp ON rp.RolId = u.RolId AND rp.Concedido = 1
                    INNER JOIN TB_PERMISOS p ON p.Id = rp.PermisoId
                    WHERE u.Activo = 1
                      AND UPPER(p.Codigo) IN ('GASTOS_EDITAR', 'GASTOS_CONFIGURAR')");
                return ids.ToList();
            }
            catch
            {
                return new List<int>();
            }
        }
    }
}
