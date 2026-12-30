using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Services;

namespace TrazaLac.Infrastructure.Services
{
    public record EvolutionMediaResult(byte[] Bytes, string MimeType, string Base64);

    public interface IEvolutionWhatsAppService
    {
        bool EstaConfigurado { get; }
        Task<string> ObtenerEstadoInstanciaAsync(string instanceName);
        Task<WhatsAppQrResponseDto> CrearOConectarInstanciaAsync(string instanceName, string empresaCodigo, string webhookSecret, string? numeroTelefono);
        Task<WhatsAppQrResponseDto> ObtenerQrAsync(string instanceName, string? numeroTelefono = null);
        Task<bool> ConfigurarWebhookAsync(string instanceName, string empresaCodigo, string webhookSecret);
        Task<bool> DesconectarInstanciaAsync(string instanceName);
        Task<List<WhatsAppGrupoDisponibleDto>> ObtenerGruposAsync(string instanceName);
        Task<EvolutionMediaResult?> DescargarMediaAsync(string instanceName, string messageId, string remoteJid, bool fromMe = false);
        Task<bool> EnviarMensajeGrupoAsync(string instanceName, string groupJid, string texto, string? quotedMessageId = null);
    }

    public class EvolutionWhatsAppService : IEvolutionWhatsAppService
    {
        private readonly HttpClient _httpClient;
        private readonly string _baseUrl;
        private readonly string _apiKey;
        private readonly string _webhookBaseUrl;

        public EvolutionWhatsAppService(
            HttpClient httpClient,
            IConfiguration configuration)
        {
            _httpClient = httpClient;

            _baseUrl = (configuration["EvolutionApi:Url"]
                ?? Environment.GetEnvironmentVariable("EVOLUTION_API_URL")
                ?? string.Empty).Trim().TrimEnd('/');

            _apiKey = (configuration["EvolutionApi:ApiKey"]
                ?? Environment.GetEnvironmentVariable("EVOLUTION_API_KEY")
                ?? string.Empty).Trim();

            _webhookBaseUrl = (configuration["EvolutionApi:WebhookBaseUrl"]
                ?? Environment.GetEnvironmentVariable("TRAZALAC_WEBHOOK_BASE_URL")
                ?? "http://api_trazalac:8080").Trim().TrimEnd('/');
        }

        public bool EstaConfigurado => !string.IsNullOrWhiteSpace(_baseUrl) && !string.IsNullOrWhiteSpace(_apiKey);

        private HttpRequestMessage BuildRequest(HttpMethod method, string relativePath, object? payload = null)
        {
            var req = new HttpRequestMessage(method, $"{_baseUrl}{relativePath}");
            req.Headers.Add("apikey", _apiKey);
            if (payload != null)
            {
                req.Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json");
            }
            return req;
        }

        private string BuildWebhookUrl(string empresaCodigo)
        {
            var codeEnc = Uri.EscapeDataString(empresaCodigo.Trim());
            return $"{_webhookBaseUrl}/api/webhooks/whatsapp-gastos/{codeEnc}?tenant={codeEnc}";
        }

        public async Task<string> ObtenerEstadoInstanciaAsync(string instanceName)
        {
            if (!EstaConfigurado) return "NO_CONFIGURADO";
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                using var req = BuildRequest(HttpMethod.Get, $"/instance/connectionState/{Uri.EscapeDataString(instanceName)}");
                using var resp = await _httpClient.SendAsync(req, cts.Token);
                if (!resp.IsSuccessStatusCode) return "DESCONECTADO";

                var body = await resp.Content.ReadAsStringAsync(cts.Token);
                using var doc = JsonDocument.Parse(body);
                string? state = null;
                if (doc.RootElement.TryGetProperty("instance", out var inst) && inst.TryGetProperty("state", out var st))
                    state = st.GetString();
                else if (doc.RootElement.TryGetProperty("state", out var st2))
                    state = st2.GetString();

                return NormalizarEstadoEvolution(state);
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[EvolutionWhatsApp] Error connectionState ({instanceName}): {ex.Message}");
                return "DESCONECTADO";
            }
        }

        public static string NormalizarEstadoEvolution(string? state)
        {
            var s = (state ?? string.Empty).Trim().ToLowerInvariant();
            return s switch
            {
                "open" => "CONECTADO",
                "connecting" => "CONECTANDO",
                _ => "DESCONECTADO"
            };
        }

        public async Task<WhatsAppQrResponseDto> CrearOConectarInstanciaAsync(
            string instanceName,
            string empresaCodigo,
            string webhookSecret,
            string? numeroTelefono)
        {
            if (!EstaConfigurado)
            {
                return new WhatsAppQrResponseDto
                {
                    InstanceName = instanceName,
                    EstadoConexion = "NO_CONFIGURADO",
                    Mensaje = "Evolution API no está configurado en el servidor (EVOLUTION_API_URL / EVOLUTION_API_KEY)."
                };
            }

            var estadoActual = await ObtenerEstadoInstanciaAsync(instanceName);
            var cleanDigits = GastosOperativosCalculador.LimpiarTelefonoDigitos(numeroTelefono);
            var webhookUrl = BuildWebhookUrl(empresaCodigo);

            if (estadoActual == "CONECTADO")
            {
                await ConfigurarWebhookAsync(instanceName, empresaCodigo, webhookSecret);
                return new WhatsAppQrResponseDto
                {
                    InstanceName = instanceName,
                    NumeroTelefono = numeroTelefono,
                    EstadoConexion = "CONECTADO",
                    Mensaje = "La instancia ya está conectada y escuchando grupos."
                };
            }

            // Intentar crear instancia (si ya existe en Evolution API devolverá 403/409 y pasamos directo a connect + webhook)
            try
            {
                var createPayload = new
                {
                    instanceName,
                    integration = "WHATSAPP-BAILEYS",
                    qrcode = true,
                    number = string.IsNullOrWhiteSpace(cleanDigits) ? null : cleanDigits,
                    rejectCall = false,
                    groupsIgnore = false,
                    alwaysOnline = false,
                    readMessages = false,
                    readStatus = false,
                    syncFullHistory = false,
                    webhook = new
                    {
                        url = webhookUrl,
                        byEvents = false,
                        base64 = false,
                        headers = new Dictionary<string, string>
                        {
                            ["X-Webhook-Secret"] = webhookSecret,
                            ["X-Tenant-Code"] = empresaCodigo
                        },
                        events = new[] { "MESSAGES_UPSERT", "CONNECTION_UPDATE", "GROUP_UPDATE" }
                    }
                };

                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(25));
                using var req = BuildRequest(HttpMethod.Post, "/instance/create", createPayload);
                using var resp = await _httpClient.SendAsync(req, cts.Token);
                var body = await resp.Content.ReadAsStringAsync(cts.Token);

                if (resp.IsSuccessStatusCode)
                {
                    var parsed = ParseQrFromJson(body, instanceName, numeroTelefono);
                    if (!string.IsNullOrWhiteSpace(parsed.QrBase64) || !string.IsNullOrWhiteSpace(parsed.PairingCode))
                        return parsed;
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[EvolutionWhatsApp] Instancia {instanceName} ya existente o error create: {ex.Message}");
            }

            // Asegurar webhook actualizado y solicitar QR fresco
            await ConfigurarWebhookAsync(instanceName, empresaCodigo, webhookSecret);
            return await ObtenerQrAsync(instanceName, numeroTelefono);
        }

        public async Task<WhatsAppQrResponseDto> ObtenerQrAsync(string instanceName, string? numeroTelefono = null)
        {
            if (!EstaConfigurado)
            {
                return new WhatsAppQrResponseDto
                {
                    InstanceName = instanceName,
                    EstadoConexion = "NO_CONFIGURADO",
                    Mensaje = "Evolution API no está configurado."
                };
            }

            var estado = await ObtenerEstadoInstanciaAsync(instanceName);
            if (estado == "CONECTADO")
            {
                return new WhatsAppQrResponseDto
                {
                    InstanceName = instanceName,
                    NumeroTelefono = numeroTelefono,
                    EstadoConexion = "CONECTADO",
                    Mensaje = "WhatsApp conectado correctamente."
                };
            }

            try
            {
                var digits = GastosOperativosCalculador.LimpiarTelefonoDigitos(numeroTelefono);
                var path = string.IsNullOrWhiteSpace(digits)
                    ? $"/instance/connect/{Uri.EscapeDataString(instanceName)}"
                    : $"/instance/connect/{Uri.EscapeDataString(instanceName)}?number={Uri.EscapeDataString(digits)}";

                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(20));
                using var req = BuildRequest(HttpMethod.Get, path);
                using var resp = await _httpClient.SendAsync(req, cts.Token);
                var body = await resp.Content.ReadAsStringAsync(cts.Token);

                if (!resp.IsSuccessStatusCode)
                {
                    return new WhatsAppQrResponseDto
                    {
                        InstanceName = instanceName,
                        NumeroTelefono = numeroTelefono,
                        EstadoConexion = "DESCONECTADO",
                        Mensaje = $"Evolution API respondió {(int)resp.StatusCode}. Intenta nuevamente."
                    };
                }

                return ParseQrFromJson(body, instanceName, numeroTelefono);
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[EvolutionWhatsApp] Error obteniendo QR ({instanceName}): {ex.Message}");
                return new WhatsAppQrResponseDto
                {
                    InstanceName = instanceName,
                    NumeroTelefono = numeroTelefono,
                    EstadoConexion = "DESCONECTADO",
                    Mensaje = "No se pudo obtener el código QR en este momento."
                };
            }
        }

        private static WhatsAppQrResponseDto ParseQrFromJson(string json, string instanceName, string? numeroTelefono)
        {
            string? qrBase64 = null;
            string? pairingCode = null;
            try
            {
                using var doc = JsonDocument.Parse(json);
                var root = doc.RootElement;
                if (root.TryGetProperty("qrcode", out var qrObj) && qrObj.ValueKind == JsonValueKind.Object)
                {
                    if (qrObj.TryGetProperty("base64", out var b64)) qrBase64 = b64.GetString();
                    if (qrObj.TryGetProperty("pairingCode", out var pc)) pairingCode = pc.GetString();
                }
                if (string.IsNullOrWhiteSpace(qrBase64) && root.TryGetProperty("base64", out var b64Top))
                    qrBase64 = b64Top.GetString();
                if (string.IsNullOrWhiteSpace(pairingCode) && root.TryGetProperty("pairingCode", out var pcTop))
                    pairingCode = pcTop.GetString();
            }
            catch { }

            return new WhatsAppQrResponseDto
            {
                InstanceName = instanceName,
                NumeroTelefono = numeroTelefono,
                EstadoConexion = !string.IsNullOrWhiteSpace(qrBase64) ? "CONECTANDO" : "DESCONECTADO",
                QrBase64 = qrBase64,
                PairingCode = pairingCode,
                Mensaje = !string.IsNullOrWhiteSpace(qrBase64)
                    ? "Escanea el código QR desde WhatsApp → Dispositivos vinculados → Vincular dispositivo."
                    : "Esperando generación de QR. Pulsa refrescar en unos segundos."
            };
        }

        public async Task<bool> ConfigurarWebhookAsync(string instanceName, string empresaCodigo, string webhookSecret)
        {
            if (!EstaConfigurado) return false;
            try
            {
                var webhookPayload = new
                {
                    webhook = new
                    {
                        enabled = true,
                        url = BuildWebhookUrl(empresaCodigo),
                        webhookByEvents = false,
                        webhookBase64 = false,
                        headers = new Dictionary<string, string>
                        {
                            ["X-Webhook-Secret"] = webhookSecret,
                            ["X-Tenant-Code"] = empresaCodigo
                        },
                        events = new[] { "MESSAGES_UPSERT", "CONNECTION_UPDATE", "GROUP_UPDATE" }
                    }
                };

                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(12));
                using var req = BuildRequest(HttpMethod.Post, $"/webhook/set/{Uri.EscapeDataString(instanceName)}", webhookPayload);
                using var resp = await _httpClient.SendAsync(req, cts.Token);
                if (!resp.IsSuccessStatusCode)
                {
                    var err = await resp.Content.ReadAsStringAsync(cts.Token);
                    Console.WriteLine($"[EvolutionWhatsApp] webhook/set devolvió {(int)resp.StatusCode}: {err}");
                }

                // También asegurar groupsIgnore = false vía settings
                try
                {
                    var settingsPayload = new
                    {
                        rejectCall = false,
                        groupsIgnore = false,
                        alwaysOnline = false,
                        readMessages = false,
                        readStatus = false,
                        syncFullHistory = false
                    };
                    using var reqSet = BuildRequest(HttpMethod.Post, $"/settings/set/{Uri.EscapeDataString(instanceName)}", settingsPayload);
                    await _httpClient.SendAsync(reqSet, cts.Token);
                }
                catch { }

                return resp.IsSuccessStatusCode;
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[EvolutionWhatsApp] Error configurando webhook ({instanceName}): {ex.Message}");
                return false;
            }
        }

        public async Task<bool> DesconectarInstanciaAsync(string instanceName)
        {
            if (!EstaConfigurado) return false;
            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(15));
                using var req = BuildRequest(HttpMethod.Delete, $"/instance/logout/{Uri.EscapeDataString(instanceName)}");
                using var resp = await _httpClient.SendAsync(req, cts.Token);
                return resp.IsSuccessStatusCode || (int)resp.StatusCode == 404;
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[EvolutionWhatsApp] Error desconectando ({instanceName}): {ex.Message}");
                return false;
            }
        }

        public async Task<List<WhatsAppGrupoDisponibleDto>> ObtenerGruposAsync(string instanceName)
        {
            var resultado = new List<WhatsAppGrupoDisponibleDto>();
            if (!EstaConfigurado) return resultado;

            try
            {
                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(25));
                using var req = BuildRequest(HttpMethod.Get, $"/group/fetchAllGroups/{Uri.EscapeDataString(instanceName)}?getParticipants=false");
                using var resp = await _httpClient.SendAsync(req, cts.Token);
                if (!resp.IsSuccessStatusCode) return resultado;

                var body = await resp.Content.ReadAsStringAsync(cts.Token);
                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.ValueKind != JsonValueKind.Array) return resultado;

                foreach (var item in doc.RootElement.EnumerateArray())
                {
                    var jid = item.TryGetProperty("id", out var idProp) ? idProp.GetString() : null;
                    var nombre = item.TryGetProperty("subject", out var subProp) ? subProp.GetString() : null;
                    int size = 0;
                    if (item.TryGetProperty("size", out var szProp) && szProp.ValueKind == JsonValueKind.Number)
                        size = szProp.GetInt32();
                    else if (item.TryGetProperty("participants", out var partProp) && partProp.ValueKind == JsonValueKind.Array)
                        size = partProp.GetArrayLength();

                    if (!string.IsNullOrWhiteSpace(jid) && jid.EndsWith("@g.us", StringComparison.OrdinalIgnoreCase))
                    {
                        resultado.Add(new WhatsAppGrupoDisponibleDto
                        {
                            Jid = jid.Trim(),
                            Nombre = string.IsNullOrWhiteSpace(nombre) ? jid : nombre.Trim(),
                            ParticipantesCount = size
                        });
                    }
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[EvolutionWhatsApp] Error listando grupos ({instanceName}): {ex.Message}");
            }

            return resultado.OrderBy(g => g.Nombre).ToList();
        }

        public async Task<EvolutionMediaResult?> DescargarMediaAsync(string instanceName, string messageId, string remoteJid, bool fromMe = false)
        {
            if (!EstaConfigurado || string.IsNullOrWhiteSpace(messageId)) return null;
            try
            {
                var payload = new
                {
                    message = new
                    {
                        key = new
                        {
                            id = messageId,
                            remoteJid,
                            fromMe
                        }
                    },
                    convertToMp4 = false
                };

                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(25));
                using var req = BuildRequest(HttpMethod.Post, $"/chat/getBase64FromMediaMessage/{Uri.EscapeDataString(instanceName)}", payload);
                using var resp = await _httpClient.SendAsync(req, cts.Token);
                if (!resp.IsSuccessStatusCode) return null;

                var body = await resp.Content.ReadAsStringAsync(cts.Token);
                using var doc = JsonDocument.Parse(body);

                var base64 = doc.RootElement.TryGetProperty("base64", out var b64Prop) ? b64Prop.GetString() : null;
                var mime = doc.RootElement.TryGetProperty("mimetype", out var mProp) ? mProp.GetString() : "image/jpeg";
                if (string.IsNullOrWhiteSpace(base64)) return null;

                var cleanB64 = base64.Contains(',') ? base64.Split(',')[1] : base64;
                var bytes = Convert.FromBase64String(cleanB64);
                return new EvolutionMediaResult(bytes, string.IsNullOrWhiteSpace(mime) ? "image/jpeg" : mime, cleanB64);
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[EvolutionWhatsApp] Error descargando media {messageId} ({instanceName}): {ex.Message}");
                return null;
            }
        }

        public async Task<bool> EnviarMensajeGrupoAsync(string instanceName, string groupJid, string texto, string? quotedMessageId = null)
        {
            if (!EstaConfigurado || string.IsNullOrWhiteSpace(groupJid) || string.IsNullOrWhiteSpace(texto))
                return false;

            try
            {
                object payload = string.IsNullOrWhiteSpace(quotedMessageId)
                    ? new { number = groupJid, text = texto }
                    : new
                    {
                        number = groupJid,
                        text = texto,
                        quoted = new
                        {
                            key = new
                            {
                                id = quotedMessageId
                            }
                        }
                    };

                using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(15));
                using var req = BuildRequest(HttpMethod.Post, $"/message/sendText/{Uri.EscapeDataString(instanceName)}", payload);
                using var resp = await _httpClient.SendAsync(req, cts.Token);
                return resp.IsSuccessStatusCode;
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[EvolutionWhatsApp] Error enviando mensaje a {groupJid} ({instanceName}): {ex.Message}");
                return false;
            }
        }
    }
}
