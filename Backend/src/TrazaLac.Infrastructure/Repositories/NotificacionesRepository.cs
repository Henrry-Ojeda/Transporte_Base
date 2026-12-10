using System.Data;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Dapper;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Entities;
using TrazaLac.Infrastructure.Services;

namespace TrazaLac.Infrastructure.Repositories
{
    public interface INotificacionesRepository
    {
        Task<IEnumerable<NotificacionMovilDto>> ObtenerMisNotificacionesAsync(int usuarioId, int limite = 30);
        Task<long> CrearNotificacionAsync(CrearNotificacionMovilDto dto);
        Task<bool> MarcarComoLeidaAsync(long id, int usuarioId);
        Task<bool> MarcarTodasComoLeidasAsync(int usuarioId);
        Task<bool> GuardarSuscripcionPushAsync(int usuarioId, SuscripcionPushDto dto);
        Task EnviarWebPushAsync(int usuarioId, string titulo, string mensaje, string? url = "/movil");
        Task<bool> GuardarTokenFcmAsync(int usuarioId, string token, string plataforma = "android", string? appVersion = null);
        Task<IEnumerable<(int UsuarioId, string Token, string? AppVersion)>> ObtenerTokensFcmActivosAsync(int? usuarioId = null);
        Task DesactivarTokenFcmAsync(string token);
    }

    public class NotificacionesRepository : INotificacionesRepository
    {
        private readonly string _connectionString;
        private readonly TrazaLac.Core.Interfaces.ITenantService? _tenantService;
        private readonly IFirebaseFcmService? _fcmService;

        public NotificacionesRepository(
            IConfiguration configuration,
            TrazaLac.Core.Interfaces.ITenantService? tenantService = null,
            IFirebaseFcmService? fcmService = null)
        {
            _tenantService = tenantService;
            _fcmService = fcmService;
            _connectionString = tenantService?.GetConnectionString() 
                ?? configuration.GetConnectionString("DefaultConnection") 
                ?? configuration.GetConnectionString("BD_TRANSPORTE")!;
        }

        private IDbConnection CreateConnection()
        {
            var connStr = _tenantService?.GetConnectionString() ?? _connectionString;
            return new SqlConnection(connStr);
        }

        private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, bool> _ensuredNotifTables = new();

        private async Task EnsureTableAsync(IDbConnection connection)
        {
            var dbKey = connection.Database ?? "default";
            if (_ensuredNotifTables.ContainsKey(dbKey)) return;
            try
            {
                var sql = @"
                    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'TB_NOTIFICACIONES_MOVIL')
                    BEGIN
                        CREATE TABLE TB_NOTIFICACIONES_MOVIL (
                            Id BIGINT IDENTITY(1,1) PRIMARY KEY,
                            UsuarioId INT NOT NULL,
                            Tipo NVARCHAR(50) NOT NULL,
                            Titulo NVARCHAR(150) NOT NULL,
                            Mensaje NVARCHAR(500) NOT NULL,
                            FechaOperativa DATE NULL,
                            ReferenciaId BIGINT NULL,
                            Leido BIT NOT NULL DEFAULT 0,
                            CreatedAt DATETIME NOT NULL DEFAULT GETDATE()
                        );
                        CREATE INDEX IX_TB_NOTIFICACIONES_MOVIL_UsuarioId ON TB_NOTIFICACIONES_MOVIL(UsuarioId, Leido, CreatedAt DESC);
                    END
                    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'TB_PUSH_SUBSCRIPTIONS')
                    BEGIN
                        CREATE TABLE TB_PUSH_SUBSCRIPTIONS (
                            Id INT IDENTITY(1,1) PRIMARY KEY,
                            UsuarioId INT NOT NULL,
                            Endpoint NVARCHAR(MAX) NOT NULL,
                            P256dh NVARCHAR(500) NOT NULL,
                            Auth NVARCHAR(500) NOT NULL,
                            UserAgent NVARCHAR(500) NULL,
                            Activo BIT NOT NULL DEFAULT 1,
                            CreatedAt DATETIME NOT NULL DEFAULT GETDATE(),
                            UpdatedAt DATETIME NOT NULL DEFAULT GETDATE()
                        );
                        CREATE INDEX IX_TB_PUSH_SUBSCRIPTIONS_UsuarioId ON TB_PUSH_SUBSCRIPTIONS(UsuarioId, Activo);
                    END
                    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'TB_PUSH_TOKENS')
                    BEGIN
                        CREATE TABLE TB_PUSH_TOKENS (
                            Id INT IDENTITY(1,1) PRIMARY KEY,
                            UsuarioId INT NOT NULL,
                            Token NVARCHAR(500) NOT NULL,
                            Plataforma NVARCHAR(30) NOT NULL DEFAULT 'android',
                            AppVersion NVARCHAR(30) NULL,
                            Activo BIT NOT NULL DEFAULT 1,
                            CreatedAt DATETIME NOT NULL DEFAULT GETDATE(),
                            UpdatedAt DATETIME NOT NULL DEFAULT GETDATE()
                        );
                        CREATE INDEX IX_TB_PUSH_TOKENS_UsuarioId ON TB_PUSH_TOKENS(UsuarioId, Activo);
                    END";
                await connection.ExecuteAsync(sql);
                _ensuredNotifTables[dbKey] = true;
            }
            catch { /* Tolerante */ }
        }

        private static string RepararMojibake(string? texto)
        {
            if (string.IsNullOrEmpty(texto)) return string.Empty;
            var res = texto
                .Replace("ðŸ¥› ", "").Replace("ðŸ¥›", "")
                .Replace("ðŸš› ", "").Replace("ðŸš›", "")
                .Replace("ðŸŽ« ", "").Replace("ðŸŽ«", "")
                .Replace("ðŸ”„ ", "").Replace("ðŸ”„", "")
                .Replace("ðŸ ­ ", "").Replace("ðŸ ­", "")
                .Replace("Â¡", "¡")
                .Replace("agregÃ³", "agregó")
                .Replace("recolecciÃ³n", "recolección")
                .Replace("informaciÃ³n", "información")
                .Replace("CompaÃ±Ã­a", "Compañía")
                .Replace("compaÃ±Ã­a", "compañía")
                .Replace("Ã¡", "á").Replace("Ã©", "é").Replace("Ã­", "í").Replace("Ã³", "ó").Replace("Ãº", "ú")
                .Replace("Ã±", "ñ").Replace("Ã\u0081", "Á").Replace("Ã‰", "É").Replace("Ã\u008d", "Í")
                .Replace("Ã“", "Ó").Replace("Ãš", "Ú").Replace("Ã‘", "Ñ")
                .Trim();
            return res;
        }

        public async Task<IEnumerable<NotificacionMovilDto>> ObtenerMisNotificacionesAsync(int usuarioId, int limite = 30)
        {
            using var connection = CreateConnection();
            await EnsureTableAsync(connection);
            var sql = @"
                SELECT TOP (@limiteFetch)
                    Id, UsuarioId, Tipo, Titulo, Mensaje, FechaOperativa, ReferenciaId, Leido, CreatedAt
                FROM TB_NOTIFICACIONES_MOVIL
                WHERE UsuarioId = @usuarioId
                ORDER BY CreatedAt DESC, Id DESC";

            var raw = (await connection.QueryAsync<NotificacionMovilDto>(sql, new { usuarioId, limiteFetch = Math.Max(limite * 3, 60) })).ToList();
            var dedup = new Dictionary<string, NotificacionMovilDto>(StringComparer.OrdinalIgnoreCase);

            foreach (var item in raw)
            {
                item.Titulo = RepararMojibake(item.Titulo);
                item.Mensaje = RepararMojibake(item.Mensaje);
                var key = $"{item.Tipo?.Trim()}|{item.ReferenciaId ?? 0}|{item.Titulo?.Trim()}|{item.Mensaje?.Trim()}";
                if (!dedup.TryGetValue(key, out var existing))
                {
                    dedup[key] = item;
                }
                else
                {
                    // Si alguna copia ya fue marcada como leída en Web o App, conservar estado leído
                    if (item.Leido) existing.Leido = true;
                }
            }

            return dedup.Values
                .OrderByDescending(x => x.CreatedAt)
                .ThenByDescending(x => x.Id)
                .Take(limite)
                .ToList();
        }

        public async Task<long> CrearNotificacionAsync(CrearNotificacionMovilDto dto)
        {
            using var connection = CreateConnection();
            await EnsureTableAsync(connection);

            // Anti-duplicación estricta: evitar insertar la misma notificación repetida si ya existe no leída
            // o fue enviada en los últimos 10 minutos para el mismo usuario/evento.
            var existenteId = await connection.ExecuteScalarAsync<long?>(@"
                SELECT TOP 1 Id
                FROM TB_NOTIFICACIONES_MOVIL
                WHERE UsuarioId = @UsuarioId
                  AND Tipo = @Tipo
                  AND Titulo = @Titulo
                  AND Mensaje = @Mensaje
                  AND ISNULL(ReferenciaId, 0) = ISNULL(@ReferenciaId, 0)
                  AND (Leido = 0 OR CreatedAt >= DATEADD(MINUTE, -10, GETDATE()))
                ORDER BY Id DESC;", dto);

            if (existenteId.HasValue && existenteId.Value > 0)
            {
                return existenteId.Value;
            }

            var sql = @"
                INSERT INTO TB_NOTIFICACIONES_MOVIL (UsuarioId, Tipo, Titulo, Mensaje, FechaOperativa, ReferenciaId, Leido, CreatedAt)
                VALUES (@UsuarioId, @Tipo, @Titulo, @Mensaje, @FechaOperativa, @ReferenciaId, 0, GETDATE());
                SELECT CAST(SCOPE_IDENTITY() AS BIGINT);";

            var id = await connection.ExecuteScalarAsync<long>(sql, dto);

            // Disparar WebPush + Firebase FCM real a nivel de SO (llega incluso con app cerrada)
            var connStrSnap = _tenantService?.GetConnectionString() ?? _connectionString;
            _ = Task.Run(async () =>
            {
                await EnviarWebPushAsync(dto.UsuarioId, dto.Titulo, dto.Mensaje);
                if (_fcmService != null && _fcmService.EstaConfigurado)
                {
                    try
                    {
                        using var fcmConn = new SqlConnection(connStrSnap);
                        var tokens = (await fcmConn.QueryAsync<string>(
                            "SELECT Token FROM TB_PUSH_TOKENS WHERE Activo = 1 AND UsuarioId = @uid",
                            new { uid = dto.UsuarioId })).ToList();
                        foreach (var tk in tokens)
                        {
                            var (_, invalido, _) = await _fcmService.EnviarPushAsync(
                                tk, dto.Titulo, dto.Mensaje,
                                new Dictionary<string, string>
                                {
                                    ["tipo"] = dto.Tipo ?? "NOTIFICACION",
                                    ["referenciaId"] = (dto.ReferenciaId ?? 0).ToString()
                                });
                            if (invalido)
                            {
                                await fcmConn.ExecuteAsync("UPDATE TB_PUSH_TOKENS SET Activo = 0, UpdatedAt = GETDATE() WHERE Token = @tk", new { tk });
                            }
                        }
                    }
                    catch { /* Tolerante */ }
                }
            });

            return id;
        }

        public async Task<bool> MarcarComoLeidaAsync(long id, int usuarioId)
        {
            using var connection = CreateConnection();
            await EnsureTableAsync(connection);
            // Marcar como leída la notificación y cualquier duplicado previo del mismo evento para sincronía 100% Web <-> App
            var sql = @"
                UPDATE TB_NOTIFICACIONES_MOVIL
                SET Leido = 1
                WHERE UsuarioId = @usuarioId
                  AND (
                    Id = @id
                    OR EXISTS (
                        SELECT 1 FROM TB_NOTIFICACIONES_MOVIL ref
                        WHERE ref.Id = @id
                          AND ref.UsuarioId = @usuarioId
                          AND TB_NOTIFICACIONES_MOVIL.Tipo = ref.Tipo
                          AND TB_NOTIFICACIONES_MOVIL.Titulo = ref.Titulo
                          AND TB_NOTIFICACIONES_MOVIL.Mensaje = ref.Mensaje
                          AND ISNULL(TB_NOTIFICACIONES_MOVIL.ReferenciaId, 0) = ISNULL(ref.ReferenciaId, 0)
                    )
                  );";
            var rows = await connection.ExecuteAsync(sql, new { id, usuarioId });
            return rows > 0;
        }

        public async Task<bool> MarcarTodasComoLeidasAsync(int usuarioId)
        {
            using var connection = CreateConnection();
            await EnsureTableAsync(connection);
            var sql = "UPDATE TB_NOTIFICACIONES_MOVIL SET Leido = 1 WHERE UsuarioId = @usuarioId AND Leido = 0";
            var rows = await connection.ExecuteAsync(sql, new { usuarioId });
            return rows > 0;
        }

        public async Task<bool> GuardarSuscripcionPushAsync(int usuarioId, SuscripcionPushDto dto)
        {
            using var connection = CreateConnection();
            await EnsureTableAsync(connection);
            var sql = @"
                IF EXISTS (SELECT 1 FROM TB_PUSH_SUBSCRIPTIONS WHERE Endpoint = @Endpoint)
                BEGIN
                    UPDATE TB_PUSH_SUBSCRIPTIONS 
                    SET UsuarioId = @usuarioId, P256dh = @P256dh, Auth = @Auth, UserAgent = @UserAgent, Activo = 1, UpdatedAt = GETDATE()
                    WHERE Endpoint = @Endpoint;
                END
                ELSE
                BEGIN
                    INSERT INTO TB_PUSH_SUBSCRIPTIONS (UsuarioId, Endpoint, P256dh, Auth, UserAgent, Activo, CreatedAt, UpdatedAt)
                    VALUES (@usuarioId, @Endpoint, @P256dh, @Auth, @UserAgent, 1, GETDATE(), GETDATE());
                END";

            var rows = await connection.ExecuteAsync(sql, new
            {
                usuarioId,
                dto.Endpoint,
                dto.P256dh,
                dto.Auth,
                dto.UserAgent
            });
            return rows > 0;
        }

        public async Task EnviarWebPushAsync(int usuarioId, string titulo, string mensaje, string? url = "/movil")
        {
            try
            {
                using var connection = CreateConnection();
                await EnsureTableAsync(connection);
                var sql = "SELECT Endpoint, P256dh, Auth FROM TB_PUSH_SUBSCRIPTIONS WHERE UsuarioId = @usuarioId AND Activo = 1";
                var subs = (await connection.QueryAsync<dynamic>(sql, new { usuarioId })).ToList();
                if (subs.Count == 0) return;

                var vapidSubject = "mailto:admin@transporte-app.com";
                var vapidPublicKey = "BLaD6DOWHSNTZ2TVY91CnRLuOCb8p9NpUv4AGslQ_Cp1vg3oiHA7MIR-qF74ZxzkHKp1ucbg2kVMU61S4IpxRHo";
                var vapidPrivateKey = "ZDe2FHrKmgH8Gk6ijr0FsWmWdQrAqC2LqaQ3K7gSI98";
                var vapidDetails = new WebPush.VapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
                var client = new WebPush.WebPushClient();

                var payload = System.Text.Json.JsonSerializer.Serialize(new
                {
                    titulo,
                    mensaje,
                    url = url ?? "/movil",
                    id = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                });

                foreach (var s in subs)
                {
                    try
                    {
                        var sub = new WebPush.PushSubscription((string)s.Endpoint, (string)s.P256dh, (string)s.Auth);
                        await client.SendNotificationAsync(sub, payload, vapidDetails);
                    }
                    catch (WebPush.WebPushException ex)
                    {
                        if (ex.StatusCode == System.Net.HttpStatusCode.Gone || ex.StatusCode == System.Net.HttpStatusCode.NotFound)
                        {
                            await connection.ExecuteAsync("UPDATE TB_PUSH_SUBSCRIPTIONS SET Activo = 0, UpdatedAt = GETDATE() WHERE Endpoint = @endpoint", new { endpoint = (string)s.Endpoint });
                        }
                    }
                    catch { /* No interrumpir ciclo de notificaciones */ }
                }
            }
            catch { /* Tolerante */ }
        }

        public async Task<bool> GuardarTokenFcmAsync(int usuarioId, string token, string plataforma = "android", string? appVersion = null)
        {
            if (usuarioId <= 0 || string.IsNullOrWhiteSpace(token)) return false;
            using var connection = CreateConnection();
            await EnsureTableAsync(connection);
            var cleanToken = token.Trim();
            var existe = await connection.QueryFirstOrDefaultAsync<int?>(
                "SELECT TOP 1 Id FROM TB_PUSH_TOKENS WHERE Token = @cleanToken",
                new { cleanToken });

            if (existe.HasValue)
            {
                await connection.ExecuteAsync(@"
                    UPDATE TB_PUSH_TOKENS
                    SET UsuarioId = @usuarioId, Plataforma = @plataforma, AppVersion = @appVersion, Activo = 1, UpdatedAt = GETDATE()
                    WHERE Id = @id",
                    new { id = existe.Value, usuarioId, plataforma, appVersion });
            }
            else
            {
                await connection.ExecuteAsync(@"
                    INSERT INTO TB_PUSH_TOKENS (UsuarioId, Token, Plataforma, AppVersion, Activo, CreatedAt, UpdatedAt)
                    VALUES (@usuarioId, @cleanToken, @plataforma, @appVersion, 1, GETDATE(), GETDATE())",
                    new { usuarioId, cleanToken, plataforma, appVersion });
            }
            return true;
        }

        public async Task<IEnumerable<(int UsuarioId, string Token, string? AppVersion)>> ObtenerTokensFcmActivosAsync(int? usuarioId = null)
        {
            using var connection = CreateConnection();
            await EnsureTableAsync(connection);
            var sql = usuarioId.HasValue && usuarioId.Value > 0
                ? "SELECT UsuarioId, Token, AppVersion FROM TB_PUSH_TOKENS WHERE Activo = 1 AND UsuarioId = @usuarioId"
                : "SELECT UsuarioId, Token, AppVersion FROM TB_PUSH_TOKENS WHERE Activo = 1";
            var rows = await connection.QueryAsync<dynamic>(sql, new { usuarioId });
            return rows.Select(r => ((int)r.UsuarioId, (string)r.Token, (string?)r.AppVersion)).ToList();
        }

        public async Task DesactivarTokenFcmAsync(string token)
        {
            if (string.IsNullOrWhiteSpace(token)) return;
            using var connection = CreateConnection();
            await EnsureTableAsync(connection);
            await connection.ExecuteAsync(
                "UPDATE TB_PUSH_TOKENS SET Activo = 0, UpdatedAt = GETDATE() WHERE Token = @token",
                new { token = token.Trim() });
        }
    }
}
