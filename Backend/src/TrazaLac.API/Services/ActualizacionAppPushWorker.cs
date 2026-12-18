using System.Text.Json;
using Dapper;
using Microsoft.Data.SqlClient;
using TrazaLac.API.Multitenancy;
using TrazaLac.Infrastructure.Services;

namespace TrazaLac.API.Services
{
    /// <summary>
    /// Servicio en segundo plano que vigila el manifiesto público de versiones de la App Móvil
    /// (app-version.json) y dispara automáticamente notificaciones Push reales vía Firebase FCM
    /// a todos los dispositivos Android registrados en cada empresa activa cuando detecta una nueva versión.
    /// Así los usuarios reciben la alerta en la barra de Android incluso con la app cerrada.
    /// </summary>
    public class ActualizacionAppPushWorker : BackgroundService
    {
        private const string ParametroClave = "ULTIMA_VERSION_APK_NOTIFICADA";
        private const string DefaultManifestUrl = "https://transporte-base.vercel.app/downloads/app-version.json";
        private const string DefaultApkUrl = "https://transporte-base.vercel.app/downloads/trazalac-app-movil.apk";

        private readonly IConfiguration _configuration;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly IFirebaseFcmService _fcmService;
        private readonly ILogger<ActualizacionAppPushWorker> _logger;

        public ActualizacionAppPushWorker(
            IConfiguration configuration,
            IHttpClientFactory httpClientFactory,
            IFirebaseFcmService fcmService,
            ILogger<ActualizacionAppPushWorker> logger)
        {
            _configuration = configuration;
            _httpClientFactory = httpClientFactory;
            _fcmService = fcmService;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            if (!_fcmService.EstaConfigurado)
            {
                _logger.LogWarning("[AutoUpdatePush] Firebase FCM no está configurado; worker desactivado.");
                return;
            }

            var pollMinutes = _configuration.GetValue<int?>("AppMovil:PollMinutes")
                ?? (int.TryParse(Environment.GetEnvironmentVariable("APP_VERSION_POLL_MINUTES"), out var envMin) ? envMin : 5);
            if (pollMinutes < 1) pollMinutes = 5;

            _logger.LogInformation("[AutoUpdatePush] Iniciado. Intervalo de revisión: cada {Min} min.", pollMinutes);

            // Esperar breve arranque de Kestrel y SQL
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(10), stoppingToken);
            }
            catch (OperationCanceledException)
            {
                return;
            }

            await RevisarYNotificarAsync(stoppingToken);

            using var timer = new PeriodicTimer(TimeSpan.FromMinutes(pollMinutes));
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    if (!await timer.WaitForNextTickAsync(stoppingToken))
                        break;
                }
                catch (OperationCanceledException)
                {
                    break;
                }

                await RevisarYNotificarAsync(stoppingToken);
            }
        }

        private async Task RevisarYNotificarAsync(CancellationToken ct)
        {
            try
            {
                var manifest = await ObtenerManifestAsync(ct);
                if (manifest == null || string.IsNullOrWhiteSpace(manifest.Version))
                    return;

                var tenants = await ObtenerTenantsActivosAsync(ct);
                if (tenants.Count == 0)
                    return;

                foreach (var tenant in tenants)
                {
                    if (ct.IsCancellationRequested) break;
                    await ProcesarTenantAsync(tenant, manifest, ct);
                }
            }
            catch (OperationCanceledException)
            {
                // Shutdown normal
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "[AutoUpdatePush] Error general durante revisión de versión APK.");
            }
        }

        private async Task<AppVersionManifest?> ObtenerManifestAsync(CancellationToken ct)
        {
            var manifestUrl = Environment.GetEnvironmentVariable("APP_VERSION_MANIFEST_URL")
                ?? _configuration["AppMovil:ManifestUrl"]
                ?? DefaultManifestUrl;

            var sep = manifestUrl.Contains('?') ? "&" : "?";
            var urlWithBust = $"{manifestUrl}{sep}t={DateTimeOffset.UtcNow.ToUnixTimeSeconds()}";

            var http = _httpClientFactory.CreateClient();
            http.Timeout = TimeSpan.FromSeconds(15);

            using var res = await http.GetAsync(urlWithBust, ct);
            if (!res.IsSuccessStatusCode)
            {
                _logger.LogWarning("[AutoUpdatePush] No se pudo leer {Url} (HTTP {Status}).", manifestUrl, (int)res.StatusCode);
                return null;
            }

            var json = await res.Content.ReadAsStringAsync(ct);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;

            var version = root.TryGetProperty("version", out var vProp) ? vProp.GetString()?.Trim() : null;
            var apkUrl = root.TryGetProperty("apkUrl", out var aProp) ? aProp.GetString()?.Trim() : null;
            var notas = root.TryGetProperty("notas", out var nProp) ? nProp.GetString()?.Trim() : null;

            if (string.IsNullOrWhiteSpace(version))
                return null;

            return new AppVersionManifest(
                version,
                string.IsNullOrWhiteSpace(apkUrl) ? DefaultApkUrl : apkUrl,
                notas);
        }

        private async Task<List<TenantTarget>> ObtenerTenantsActivosAsync(CancellationToken ct)
        {
            var lista = new List<TenantTarget>();

            var masterConn = _configuration.GetConnectionString("SaasMaster")
                ?? Environment.GetEnvironmentVariable("SAAS_MASTER_CONNECTION");

            if (!string.IsNullOrWhiteSpace(masterConn))
            {
                await using var db = new SqlConnection(TenantService.AdjustConnectionStringForEnvironment(masterConn));
                await db.OpenAsync(ct);

                var rows = await db.QueryAsync<TenantTarget>(@"
                    SELECT Codigo, CadenaConexion
                    FROM TB_EMPRESAS
                    WHERE UPPER(LTRIM(RTRIM(ISNULL(Estado, '')))) = 'ACTIVA'
                      AND UPPER(LTRIM(RTRIM(ISNULL(ProductoCodigo, 'PROD_TRANSPORTE')))) = 'PROD_TRANSPORTE'
                      AND CadenaConexion IS NOT NULL
                      AND LTRIM(RTRIM(CadenaConexion)) <> ''");

                foreach (var r in rows)
                {
                    if (!string.IsNullOrWhiteSpace(r.CadenaConexion))
                        lista.Add(new TenantTarget(r.Codigo, TenantService.AdjustConnectionStringForEnvironment(r.CadenaConexion)));
                }
                return lista;
            }

            var defaultConn = _configuration.GetConnectionString("DefaultConnection")
                ?? Environment.GetEnvironmentVariable("DEFAULT_CONNECTION");
            if (!string.IsNullOrWhiteSpace(defaultConn))
            {
                lista.Add(new TenantTarget(
                    _configuration["LocalDev:TenantCode"] ?? "DEFAULT",
                    TenantService.AdjustConnectionStringForEnvironment(defaultConn)));
            }

            return lista;
        }

        private async Task ProcesarTenantAsync(TenantTarget tenant, AppVersionManifest manifest, CancellationToken ct)
        {
            try
            {
                await using var db = new SqlConnection(tenant.CadenaConexion);
                await db.OpenAsync(ct);

                var tieneTablaTokens = await db.ExecuteScalarAsync<int?>(
                    "SELECT CASE WHEN OBJECT_ID('TB_PUSH_TOKENS', 'U') IS NOT NULL THEN 1 ELSE 0 END");
                if (tieneTablaTokens != 1)
                    return;

                var tieneTablaParams = await db.ExecuteScalarAsync<int?>(
                    "SELECT CASE WHEN OBJECT_ID('TB_PARAMETROS_SISTEMA', 'U') IS NOT NULL THEN 1 ELSE 0 END") == 1;

                string? ultimaNotificada = null;
                if (tieneTablaParams)
                {
                    ultimaNotificada = await db.ExecuteScalarAsync<string?>(
                        "SELECT TOP 1 Valor FROM TB_PARAMETROS_SISTEMA WHERE Clave = @Clave",
                        new { Clave = ParametroClave });
                }

                if (!string.IsNullOrWhiteSpace(ultimaNotificada) &&
                    !EsVersionMasNueva(manifest.Version, ultimaNotificada))
                {
                    return;
                }

                var tokensActivos = (await db.QueryAsync<PushTokenRow>(@"
                    SELECT Token, AppVersion
                    FROM TB_PUSH_TOKENS
                    WHERE Activo = 1
                      AND Token IS NOT NULL
                      AND LTRIM(RTRIM(Token)) <> ''")).ToList();

                var tokensElegibles = tokensActivos
                    .Where(t => string.IsNullOrWhiteSpace(t.AppVersion) || EsVersionMasNueva(manifest.Version, t.AppVersion))
                    .ToList();

                var titulo = $"🚀 Nueva actualización TrazaLac v{manifest.Version}";
                var cuerpo = string.IsNullOrWhiteSpace(manifest.Notas)
                    ? "Hay una nueva versión disponible. Toca aquí para descargar e instalar sin perder tus datos."
                    : (manifest.Notas.Length > 180 ? manifest.Notas[..177] + "..." : manifest.Notas);

                var data = new Dictionary<string, string>
                {
                    ["tipo"] = "ACTUALIZACION_APP",
                    ["version"] = manifest.Version,
                    ["apkUrl"] = manifest.ApkUrl
                };

                int enviados = 0;
                int fallidos = 0;
                int desactivados = 0;

                foreach (var item in tokensElegibles)
                {
                    if (ct.IsCancellationRequested) break;

                    var (ok, invalido, error) = await _fcmService.EnviarPushAsync(
                        item.Token,
                        titulo,
                        cuerpo,
                        data,
                        "trazalac-actualizaciones");

                    if (ok)
                    {
                        enviados++;
                    }
                    else
                    {
                        fallidos++;
                        if (invalido)
                        {
                            await db.ExecuteAsync(
                                "UPDATE TB_PUSH_TOKENS SET Activo = 0, UpdatedAt = GETDATE() WHERE Token = @Token",
                                new { item.Token });
                            desactivados++;
                        }
                        else
                        {
                            _logger.LogWarning("[AutoUpdatePush] Fallo FCM transitorio en Tenant={Tenant}: {Err}", tenant.Codigo, error);
                        }
                    }
                }

                int fallidosTransitorios = fallidos - desactivados;
                if (tieneTablaParams && (tokensElegibles.Count == 0 || enviados > 0 || fallidosTransitorios == 0))
                {
                    await db.ExecuteAsync(@"
                        IF EXISTS (SELECT 1 FROM TB_PARAMETROS_SISTEMA WHERE Clave = @Clave)
                            UPDATE TB_PARAMETROS_SISTEMA
                            SET Valor = @Valor, FechaModificacion = GETDATE(), ModificadoPor = 'SYSTEM_AUTO_UPDATE'
                            WHERE Clave = @Clave
                        ELSE
                            INSERT INTO TB_PARAMETROS_SISTEMA (Clave, Valor, TipoDato, Descripcion, Categoria, FechaModificacion, ModificadoPor)
                            VALUES (@Clave, @Valor, 'STRING', 'Última versión de App Móvil notificada automáticamente por FCM', 'SISTEMA', GETDATE(), 'SYSTEM_AUTO_UPDATE')",
                        new { Clave = ParametroClave, Valor = manifest.Version });
                }

                _logger.LogInformation(
                    "[AutoUpdatePush] Tenant={Tenant} v{Version}: activos={Activos}, elegibles={Elegibles}, enviados={Enviados}, fallidos={Fallidos}, desactivados={Desactivados}",
                    tenant.Codigo, manifest.Version, tokensActivos.Count, tokensElegibles.Count, enviados, fallidos, desactivados);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "[AutoUpdatePush] Error procesando tenant {Tenant}.", tenant.Codigo);
            }
        }

        public static bool EsVersionMasNueva(string remota, string actual)
        {
            static int[] Parse(string v) => (v ?? string.Empty)
                .Trim()
                .TrimStart('v', 'V')
                .Split('.', StringSplitOptions.RemoveEmptyEntries)
                .Select(s => int.TryParse(s, out var n) ? n : 0)
                .ToArray();

            var r = Parse(remota);
            var a = Parse(actual);
            var maxLen = Math.Max(r.Length, a.Length);
            for (int i = 0; i < maxLen; i++)
            {
                var rv = i < r.Length ? r[i] : 0;
                var av = i < a.Length ? a[i] : 0;
                if (rv > av) return true;
                if (rv < av) return false;
            }
            return false;
        }

        private sealed record AppVersionManifest(string Version, string ApkUrl, string? Notas);
        private sealed record TenantTarget(string Codigo, string CadenaConexion);
        private sealed class PushTokenRow
        {
            public string Token { get; set; } = string.Empty;
            public string? AppVersion { get; set; }
        }
    }
}
