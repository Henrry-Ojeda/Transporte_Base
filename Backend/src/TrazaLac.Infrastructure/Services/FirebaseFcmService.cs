using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace TrazaLac.Infrastructure.Services
{
    public interface IFirebaseFcmService
    {
        bool EstaConfigurado { get; }
        Task<(bool Ok, bool TokenInvalido, string? Error)> EnviarPushAsync(
            string deviceToken,
            string titulo,
            string cuerpo,
            Dictionary<string, string>? data = null,
            string channelId = "trazalac-actualizaciones");
    }

    /// <summary>
    /// Cliente nativo .NET 8 para Firebase Cloud Messaging HTTP v1 (RS256 OAuth2 sin dependencias NuGet externas).
    /// Lee la cuenta de servicio desde FIREBASE_SERVICE_ACCOUNT_PATH (/app/firebase-service-account.json).
    /// </summary>
    public class FirebaseFcmService : IFirebaseFcmService
    {
        private static readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(15) };
        private readonly SemaphoreSlim _tokenLock = new(1, 1);

        private readonly string? _projectId;
        private readonly string? _clientEmail;
        private readonly string? _privateKey;

        private string? _cachedAccessToken;
        private DateTimeOffset _tokenExpiresAt = DateTimeOffset.MinValue;

        public bool EstaConfigurado =>
            !string.IsNullOrWhiteSpace(_projectId) &&
            !string.IsNullOrWhiteSpace(_clientEmail) &&
            !string.IsNullOrWhiteSpace(_privateKey);

        public FirebaseFcmService()
        {
            var path = Environment.GetEnvironmentVariable("FIREBASE_SERVICE_ACCOUNT_PATH");
            if (string.IsNullOrWhiteSpace(path))
            {
                path = "/app/firebase-service-account.json";
            }

            try
            {
                if (File.Exists(path))
                {
                    var json = File.ReadAllText(path);
                    using var doc = JsonDocument.Parse(json);
                    var root = doc.RootElement;
                    _projectId = root.TryGetProperty("project_id", out var pid) ? pid.GetString() : null;
                    _clientEmail = root.TryGetProperty("client_email", out var em) ? em.GetString() : null;
                    _privateKey = root.TryGetProperty("private_key", out var pk) ? pk.GetString() : null;
                }
            }
            catch
            {
                // Si el archivo no existe o es inválido, EstaConfigurado = false
            }
        }

        private static string Base64UrlEncode(byte[] bytes) =>
            Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

        private async Task<string?> ObtenerAccessTokenAsync()
        {
            if (!EstaConfigurado) return null;
            if (!string.IsNullOrEmpty(_cachedAccessToken) && DateTimeOffset.UtcNow < _tokenExpiresAt)
            {
                return _cachedAccessToken;
            }

            await _tokenLock.WaitAsync();
            try
            {
                if (!string.IsNullOrEmpty(_cachedAccessToken) && DateTimeOffset.UtcNow < _tokenExpiresAt)
                {
                    return _cachedAccessToken;
                }

                var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                var headerJson = JsonSerializer.Serialize(new { alg = "RS256", typ = "JWT" });
                var payloadJson = JsonSerializer.Serialize(new
                {
                    iss = _clientEmail,
                    scope = "https://www.googleapis.com/auth/firebase.messaging",
                    aud = "https://oauth2.googleapis.com/token",
                    iat = now,
                    exp = now + 3600
                });

                var signingInput = $"{Base64UrlEncode(Encoding.UTF8.GetBytes(headerJson))}.{Base64UrlEncode(Encoding.UTF8.GetBytes(payloadJson))}";
                byte[] signature;
                using (var rsa = RSA.Create())
                {
                    rsa.ImportFromPem(_privateKey!.AsSpan());
                    signature = rsa.SignData(Encoding.UTF8.GetBytes(signingInput), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
                }

                var assertion = $"{signingInput}.{Base64UrlEncode(signature)}";
                using var content = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["grant_type"] = "urn:ietf:params:oauth:grant-type:jwt-bearer",
                    ["assertion"] = assertion
                });

                using var res = await _http.PostAsync("https://oauth2.googleapis.com/token", content);
                var body = await res.Content.ReadAsStringAsync();
                if (!res.IsSuccessStatusCode) return null;

                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.TryGetProperty("access_token", out var at))
                {
                    _cachedAccessToken = at.GetString();
                    _tokenExpiresAt = DateTimeOffset.UtcNow.AddMinutes(50);
                    return _cachedAccessToken;
                }
                return null;
            }
            catch
            {
                return null;
            }
            finally
            {
                _tokenLock.Release();
            }
        }

        private static readonly object _dedupLock = new();
        private static readonly Dictionary<string, DateTimeOffset> _recentPushes = new();
        private static readonly TimeSpan _dedupWindow = TimeSpan.FromMinutes(15);

        private static string ComputeShortHash(string input)
        {
            var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(input));
            return Convert.ToHexString(bytes)[..24].ToLowerInvariant();
        }

        private static bool TryAcquirePushSlot(string dedupKey)
        {
            var now = DateTimeOffset.UtcNow;
            lock (_dedupLock)
            {
                if (_recentPushes.Count > 5000)
                {
                    var expirados = _recentPushes
                        .Where(kv => now - kv.Value > _dedupWindow)
                        .Select(kv => kv.Key)
                        .ToList();
                    foreach (var k in expirados) _recentPushes.Remove(k);
                }

                if (_recentPushes.TryGetValue(dedupKey, out var lastSent) && (now - lastSent) < _dedupWindow)
                {
                    return false;
                }

                _recentPushes[dedupKey] = now;
                return true;
            }
        }

        public async Task<(bool Ok, bool TokenInvalido, string? Error)> EnviarPushAsync(
            string deviceToken,
            string titulo,
            string cuerpo,
            Dictionary<string, string>? data = null,
            string channelId = "trazalac-actualizaciones")
        {
            if (!EstaConfigurado)
                return (false, false, "Firebase FCM no está configurado en el servidor.");

            if (string.IsNullOrWhiteSpace(deviceToken))
                return (false, true, "Token vacío.");

            var tokenLimpio = deviceToken.Trim();
            var tipo = data != null && data.TryGetValue("tipo", out var tVal) ? tVal : "";
            var refId = data != null && (data.TryGetValue("ticketId", out var rVal) || data.TryGetValue("referenciaId", out rVal)) ? rVal : "";

            // Escudo global anti-spam en memoria: jamás enviar el mismo push al mismo dispositivo más de 1 vez cada 15 min
            var dedupKey = ComputeShortHash($"{tokenLimpio}|{titulo?.Trim()}|{cuerpo?.Trim()}");
            if (!TryAcquirePushSlot(dedupKey))
            {
                return (true, false, null);
            }

            // Tag determinista para Android OS: si llega un duplicado, Android lo reemplaza en lugar de apilarlo
            var androidTag = $"tzl_{ComputeShortHash($"{channelId}|{tipo}|{refId}|{titulo?.Trim()}|{cuerpo?.Trim()}")}";

            var accessToken = await ObtenerAccessTokenAsync();
            if (string.IsNullOrWhiteSpace(accessToken))
                return (false, false, "No se pudo autenticar contra Google OAuth2 para FCM.");

            var url = $"https://fcm.googleapis.com/v1/projects/{_projectId}/messages:send";
            var payload = new
            {
                message = new
                {
                    token = tokenLimpio,
                    notification = new
                    {
                        title = titulo,
                        body = cuerpo
                    },
                    data = data ?? new Dictionary<string, string>(),
                    android = new
                    {
                        priority = "HIGH",
                        collapse_key = androidTag,
                        notification = new
                        {
                            channel_id = channelId,
                            sound = "default",
                            tag = androidTag
                        }
                    }
                }
            };

            using var req = new HttpRequestMessage(HttpMethod.Post, url);
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            req.Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json");

            try
            {
                using var res = await _http.SendAsync(req);
                var body = await res.Content.ReadAsStringAsync();
                if (res.IsSuccessStatusCode)
                    return (true, false, null);

                var esInvalido =
                    (int)res.StatusCode == 404 ||
                    body.Contains("UNREGISTERED", StringComparison.OrdinalIgnoreCase) ||
                    body.Contains("registration-token-not-registered", StringComparison.OrdinalIgnoreCase) ||
                    body.Contains("INVALID_ARGUMENT", StringComparison.OrdinalIgnoreCase);

                return (false, esInvalido, $"HTTP {(int)res.StatusCode}: {body[..Math.Min(220, body.Length)]}");
            }
            catch (Exception ex)
            {
                return (false, false, ex.Message);
            }
        }
    }
}
