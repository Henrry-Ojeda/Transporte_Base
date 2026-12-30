using System;
using System.Collections.Concurrent;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Dapper;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;

namespace TrazaLac.API.Controllers
{
    public class RegistrarEventoTraficoDto
    {
        public string? TipoEvento { get; set; }      // DESCARGA_APK, APERTURA_PWA, APERTURA_EXPO, LOGIN_WEB, NAVEGACION
        public string? AppOrigen { get; set; }       // WEB, PWA, EXPO_APK, API
        public string? VersionApp { get; set; }
        public string? RutaDestino { get; set; }
        public string? EmpresaCodigo { get; set; }
        public string? Dominio { get; set; }
        public string? UsuarioNombre { get; set; }
        public string? Rol { get; set; }
        public string? Dispositivo { get; set; }
        public string? Detalle { get; set; }
    }

    public static class SaasTraficoTracker
    {
        private static volatile bool _tableEnsured = false;
        private static readonly object _ensureLock = new();

        public static string? ResolveMasterConnection(IConfiguration config)
        {
            return config.GetConnectionString("SaasMaster")
                ?? Environment.GetEnvironmentVariable("SAAS_MASTER_CONNECTION");
        }

        public static (string os, string browser, string deviceLabel) ParseUserAgent(string? ua, string? customDevice = null)
        {
            var raw = ua ?? string.Empty;
            var lower = raw.ToLowerInvariant();

            string os = "Desconocido";
            if (lower.Contains("android")) os = "Android";
            else if (lower.Contains("iphone") || lower.Contains("ipad") || lower.Contains("ios")) os = "iOS";
            else if (lower.Contains("windows")) os = "Windows";
            else if (lower.Contains("mac os") || lower.Contains("macintosh")) os = "macOS";
            else if (lower.Contains("linux")) os = "Linux";

            string browser = "App/HTTP";
            if (!string.IsNullOrWhiteSpace(customDevice) && customDevice.Contains("Android App", StringComparison.OrdinalIgnoreCase))
                browser = "Expo APK";
            else if (lower.Contains("edg/")) browser = "Edge";
            else if (lower.Contains("opr/") || lower.Contains("opera")) browser = "Opera";
            else if (lower.Contains("chrome") && !lower.Contains("edg")) browser = "Chrome";
            else if (lower.Contains("firefox")) browser = "Firefox";
            else if (lower.Contains("safari") && !lower.Contains("chrome")) browser = "Safari";
            else if (lower.Contains("okhttp") || lower.Contains("expo") || lower.Contains("reactnative")) browser = "Expo APK";

            var label = !string.IsNullOrWhiteSpace(customDevice)
                ? customDevice.Trim()
                : $"{os} • {browser}";

            return (os, browser, label.Length > 175 ? label[..175] : label);
        }

        public static string ExtractClientIp(HttpContext ctx)
        {
            var fwd = ctx.Request.Headers["X-Forwarded-For"].FirstOrDefault();
            if (!string.IsNullOrWhiteSpace(fwd))
            {
                return fwd.Split(',')[0].Trim();
            }
            return ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        }

        public static async Task EnsureTableAsync(SqlConnection conn)
        {
            if (_tableEnsured) return;
            const string sql = @"
                IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'TB_SAAS_TRAFICO_EVENTOS')
                BEGIN
                    CREATE TABLE TB_SAAS_TRAFICO_EVENTOS (
                        Id BIGINT IDENTITY(1,1) PRIMARY KEY,
                        EmpresaCodigo NVARCHAR(80) NULL,
                        Dominio NVARCHAR(200) NULL,
                        TipoEvento NVARCHAR(50) NOT NULL,
                        AppOrigen NVARCHAR(30) NOT NULL,
                        VersionApp NVARCHAR(40) NULL,
                        UsuarioNombre NVARCHAR(120) NULL,
                        Rol NVARCHAR(40) NULL,
                        RutaDestino NVARCHAR(300) NULL,
                        MetodoHttp NVARCHAR(12) NULL,
                        StatusCode INT NULL,
                        DuracionMs INT NULL,
                        Dispositivo NVARCHAR(180) NULL,
                        SistemaOperativo NVARCHAR(80) NULL,
                        Navegador NVARCHAR(80) NULL,
                        IpCliente NVARCHAR(80) NULL,
                        UserAgent NVARCHAR(500) NULL,
                        Detalle NVARCHAR(500) NULL,
                        FechaHora DATETIME NOT NULL DEFAULT GETDATE()
                    );
                    CREATE INDEX IX_SAAS_TRAFICO_FECHA ON TB_SAAS_TRAFICO_EVENTOS (FechaHora DESC);
                    CREATE INDEX IX_SAAS_TRAFICO_TIPO ON TB_SAAS_TRAFICO_EVENTOS (TipoEvento, FechaHora DESC);
                    CREATE INDEX IX_SAAS_TRAFICO_EMPRESA ON TB_SAAS_TRAFICO_EVENTOS (EmpresaCodigo, FechaHora DESC);
                END";
            await conn.ExecuteAsync(sql);
            lock (_ensureLock) { _tableEnsured = true; }
        }

        public static async Task RegistrarAsync(
            IConfiguration config,
            string? empresaCodigo,
            string? dominio,
            string tipoEvento,
            string appOrigen,
            string? versionApp,
            string? usuarioNombre,
            string? rol,
            string? rutaDestino,
            string? metodoHttp,
            int? statusCode,
            int? duracionMs,
            string? dispositivoCustom,
            string? ipCliente,
            string? userAgent,
            string? detalle)
        {
            try
            {
                var connStr = ResolveMasterConnection(config);
                if (string.IsNullOrWhiteSpace(connStr)) return;

                var (os, browser, deviceLabel) = ParseUserAgent(userAgent, dispositivoCustom);

                using var conn = new SqlConnection(connStr);
                await conn.OpenAsync();
                await EnsureTableAsync(conn);

                const string insertSql = @"
                    INSERT INTO TB_SAAS_TRAFICO_EVENTOS (
                        EmpresaCodigo, Dominio, TipoEvento, AppOrigen, VersionApp,
                        UsuarioNombre, Rol, RutaDestino, MetodoHttp, StatusCode, DuracionMs,
                        Dispositivo, SistemaOperativo, Navegador, IpCliente, UserAgent, Detalle, FechaHora
                    ) VALUES (
                        @EmpresaCodigo, @Dominio, @TipoEvento, @AppOrigen, @VersionApp,
                        @UsuarioNombre, @Rol, @RutaDestino, @MetodoHttp, @StatusCode, @DuracionMs,
                        @Dispositivo, @SistemaOperativo, @Navegador, @IpCliente, @UserAgent, @Detalle, GETDATE()
                    );";

                static string? Trunc(string? s, int max) =>
                    string.IsNullOrWhiteSpace(s) ? null : (s.Length > max ? s[..max] : s);

                await conn.ExecuteAsync(insertSql, new
                {
                    EmpresaCodigo = Trunc(empresaCodigo?.ToUpperInvariant(), 80),
                    Dominio = Trunc(dominio, 200),
                    TipoEvento = Trunc(tipoEvento.ToUpperInvariant(), 50) ?? "EVENTO",
                    AppOrigen = Trunc(appOrigen.ToUpperInvariant(), 30) ?? "WEB",
                    VersionApp = Trunc(versionApp, 40),
                    UsuarioNombre = Trunc(usuarioNombre, 120),
                    Rol = Trunc(rol?.ToUpperInvariant(), 40),
                    RutaDestino = Trunc(rutaDestino, 300),
                    MetodoHttp = Trunc(metodoHttp, 12),
                    StatusCode = statusCode,
                    DuracionMs = duracionMs,
                    Dispositivo = Trunc(deviceLabel, 180),
                    SistemaOperativo = Trunc(os, 80),
                    Navegador = Trunc(browser, 80),
                    IpCliente = Trunc(ipCliente, 80),
                    UserAgent = Trunc(userAgent, 500),
                    Detalle = Trunc(detalle, 500)
                });
            }
            catch
            {
                // Nunca interrumpir flujo operativo por telemetría
            }
        }
    }

    [ApiController]
    [Route("api/telemetria")]
    public class TelemetriaController : ControllerBase
    {
        private readonly IConfiguration _config;

        public TelemetriaController(IConfiguration config)
        {
            _config = config;
        }

        [HttpPost("evento")]
        [AllowAnonymous]
        public IActionResult RegistrarEvento([FromBody] RegistrarEventoTraficoDto dto)
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.TipoEvento))
            {
                return Ok(new { ok = false });
            }

            var tenantHeader = Request.Headers["X-Tenant-Code"].FirstOrDefault();
            var originHeader = Request.Headers["Origin"].FirstOrDefault() ?? Request.Headers["Referer"].FirstOrDefault();
            string? dominio = dto.Dominio;
            if (string.IsNullOrWhiteSpace(dominio) && !string.IsNullOrWhiteSpace(originHeader) && Uri.TryCreate(originHeader, UriKind.Absolute, out var uri))
            {
                dominio = uri.Host;
            }

            var usuario = dto.UsuarioNombre
                ?? User?.FindFirst(ClaimTypes.Name)?.Value
                ?? User?.FindFirst("unique_name")?.Value;
            var rol = dto.Rol
                ?? User?.FindFirst(ClaimTypes.Role)?.Value
                ?? User?.FindFirst("role")?.Value;

            var ip = SaasTraficoTracker.ExtractClientIp(HttpContext);
            var ua = Request.Headers["User-Agent"].FirstOrDefault();

            _ = Task.Run(() => SaasTraficoTracker.RegistrarAsync(
                _config,
                dto.EmpresaCodigo ?? tenantHeader,
                dominio,
                dto.TipoEvento!,
                dto.AppOrigen ?? "WEB",
                dto.VersionApp,
                usuario,
                rol,
                dto.RutaDestino,
                "EVENT",
                200,
                null,
                dto.Dispositivo,
                ip,
                ua,
                dto.Detalle
            ));

            return Ok(new { ok = true });
        }
    }
}
