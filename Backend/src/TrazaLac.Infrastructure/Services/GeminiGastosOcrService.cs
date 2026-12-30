using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Interfaces;

namespace TrazaLac.Infrastructure.Services
{
    public interface IGeminiGastosOcrService
    {
        Task<ResultadoAnalisisGastoIaDto> AnalizarMensajeGastoAsync(
            string? textoOCaption,
            string? imagenBase64,
            string? mimeType,
            string nombreGrupo,
            IEnumerable<string> categoriasDisponibles);
    }

    public class GeminiGastosOcrService : IGeminiGastosOcrService
    {
        private readonly HttpClient _httpClient;
        private readonly string _fallbackApiKey;
        private readonly string _connectionString;
        private readonly ITenantService? _tenantService;

        public GeminiGastosOcrService(
            IConfiguration configuration,
            HttpClient httpClient,
            ITenantService? tenantService = null)
        {
            _httpClient = httpClient;
            _tenantService = tenantService;
            _connectionString = tenantService?.GetConnectionString()
                ?? configuration.GetConnectionString("DefaultConnection")
                ?? configuration.GetConnectionString("BD_TRANSPORTE")
                ?? string.Empty;
            _fallbackApiKey = configuration["Gemini:ApiKey"]
                ?? Environment.GetEnvironmentVariable("GEMINI_API_KEY")
                ?? string.Empty;
        }

        private async Task<string> ObtenerApiKeyEfectivaAsync()
        {
            var connStr = _tenantService?.GetConnectionString();
            if (string.IsNullOrWhiteSpace(connStr)) connStr = _connectionString;

            if (!string.IsNullOrWhiteSpace(connStr))
            {
                try
                {
                    using var conn = new SqlConnection(connStr);
                    var keyDb = await conn.ExecuteScalarAsync<string?>(
                        "SELECT TOP 1 Valor FROM TB_PARAMETROS_SISTEMA WHERE Clave = 'GEMINI_API_KEY'");
                    if (!string.IsNullOrWhiteSpace(keyDb))
                        return keyDb.Trim();
                }
                catch { }
            }
            return _fallbackApiKey;
        }

        public async Task<ResultadoAnalisisGastoIaDto> AnalizarMensajeGastoAsync(
            string? textoOCaption,
            string? imagenBase64,
            string? mimeType,
            string nombreGrupo,
            IEnumerable<string> categoriasDisponibles)
        {
            var apiKey = await ObtenerApiKeyEfectivaAsync();
            if (string.IsNullOrWhiteSpace(apiKey))
            {
                return new ResultadoAnalisisGastoIaDto
                {
                    EsGasto = !string.IsNullOrWhiteSpace(imagenBase64),
                    Confianza = 0.20m,
                    Descripcion = string.IsNullOrWhiteSpace(textoOCaption) ? "Comprobante recibido (sin API Key IA)" : textoOCaption.Trim(),
                    RazonNoGasto = "GEMINI_API_KEY no configurada"
                };
            }

            var cats = (categoriasDisponibles ?? Enumerable.Empty<string>()).Where(c => !string.IsNullOrWhiteSpace(c)).ToList();
            var catsLista = cats.Count > 0 ? string.Join(", ", cats) : "Papelería y Oficina, Servicios Básicos, Alimentación y Café, Viáticos y Peajes, Mantenimiento y Repuestos, Otros Gastos";

            var prompt = $@"Eres un auditor contable estricto para Venezuela. Analiza el mensaje y/o imagen de comprobante enviado al grupo de WhatsApp ""{nombreGrupo}"".

REGLAS ESTRICTAS (CERO INVENCIÓN DE DATOS):
1. Determina primero si es realmente un GASTO o COMPRA (""esGasto"": true/false).
   - Saludos (""buenos días"", ""ok"", ""listo"", ""gracias""), preguntas, conversaciones normales o fotos que NO son facturas/recibos/compras deben devolver ""esGasto"": false.
   - NO exijas formato fijo: acepta texto natural (""Compré 2 resmas en 14$""), texto estructurado (""Compra de: X / Monto: Y""), solo foto de factura/recibo, o foto + pie de foto.
2. REGLA DE MONEDAS (MUY IMPORTANTE EN VENEZUELA):
   - Las facturas suelen estar en Bolívares (Bs / VES), pero el usuario a veces escribe el equivalente en Dólares (USD / $) en el texto o pie de foto (caption).
   - Si el usuario escribió explícitamente un monto en USD en el texto/caption (ej: ""15$"", ""15 usd"", ""$14.50"", ""14 dolares""), colócalo en ""montoUsdUsuario"" (número decimal).
   - Si además hay una factura en Bs (o el monto principal viene en Bs), coloca el monto en Bs en ""montoOriginal"" y ""monedaOriginal"": ""BS"".
   - Si solo viene en USD (sin Bs), coloca ese monto en ""montoOriginal"", ""monedaOriginal"": ""USD"" y ""montoUsdUsuario"": null.
   - Si solo viene en Bs (sin USD escrito por el usuario), coloca ese monto en ""montoOriginal"", ""monedaOriginal"": ""BS"" y ""montoUsdUsuario"": null.
3. Si una imagen está borrosa, cortada o NO se puede leer el monto total con seguridad, NO inventes ningún número: devuelve ""esGasto"": true, ""montoOriginal"": 0, ""confianza"": 0.30 y explica en ""descripcion"" que la foto requiere revisión manual.
4. Selecciona ""categoriaSugerida"" EXCLUSIVAMENTE de esta lista: [{catsLista}].
5. Extrae ""proveedor"" y ""numeroFactura"" solo si son visibles/explícitos (si no aparecen, devuelve null).
6. DESGLOSE DE ÍTEMS (""items""):
   - Si la factura, recibo o mensaje detalla varios artículos/productos o líneas de compra, extrae CADA renglón fielmente en el arreglo ""items"" con ""cantidad"", ""descripcion"", ""precioUnitario"", ""subtotal"" y ""moneda"" (""BS"" o ""USD"").
   - NUNCA inventes ítems ni precios que no estén visibles o escritos. Si es un mensaje simple de un solo concepto (ej: ""Compré café en 8$""), devuelve ""items"": [] y resume normalmente en ""descripcion"".

MENSAJE / PIE DE FOTO DEL USUARIO:
{(string.IsNullOrWhiteSpace(textoOCaption) ? "(Sin texto, solo imagen adjunta)" : textoOCaption.Trim())}

Devuelve ÚNICAMENTE un JSON válido con esta estructura exacta:
{{
  ""esGasto"": true,
  ""montoOriginal"": 14.50,
  ""monedaOriginal"": ""USD"",
  ""montoUsdUsuario"": null,
  ""descripcion"": ""2 resmas de papel carta y bolígrafos"",
  ""proveedor"": ""Papelería Central"",
  ""numeroFactura"": ""001425"",
  ""categoriaSugerida"": ""Papelería y Oficina"",
  ""confianza"": 0.95,
  ""razonNoGasto"": null,
  ""items"": [
    {{
      ""cantidad"": 2,
      ""descripcion"": ""Resma papel carta"",
      ""precioUnitario"": 6.00,
      ""subtotal"": 12.00,
      ""moneda"": ""USD""
    }}
  ]
}}";

            var parts = new List<object> { new { text = prompt } };
            if (!string.IsNullOrWhiteSpace(imagenBase64))
            {
                var cleanB64 = imagenBase64.Contains(',') ? imagenBase64.Split(',')[1] : imagenBase64;
                parts.Add(new
                {
                    inline_data = new
                    {
                        mime_type = string.IsNullOrWhiteSpace(mimeType) ? "image/jpeg" : mimeType,
                        data = cleanB64
                    }
                });
            }

            var requestPayload = new
            {
                contents = new[] { new { parts = parts.ToArray() } },
                generationConfig = new
                {
                    temperature = 0.0,
                    responseMimeType = "application/json"
                }
            };

            var endpoints = new[]
            {
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key={apiKey}",
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key={apiKey}",
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key={apiKey}",
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key={apiKey}"
            };

            foreach (var endpoint in endpoints)
            {
                try
                {
                    using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(30));
                    var content = new StringContent(JsonSerializer.Serialize(requestPayload), Encoding.UTF8, "application/json");
                    using var response = await _httpClient.PostAsync(endpoint, content, cts.Token);
                    if (!response.IsSuccessStatusCode) continue;

                    var body = await response.Content.ReadAsStringAsync(cts.Token);
                    using var doc = JsonDocument.Parse(body);
                    var partsEl = doc.RootElement
                        .GetProperty("candidates")[0]
                        .GetProperty("content")
                        .GetProperty("parts");

                    string? rawText = null;
                    foreach (var p in partsEl.EnumerateArray())
                    {
                        var isThought = p.TryGetProperty("thought", out var thProp) && thProp.ValueKind == JsonValueKind.True;
                        if (!isThought && p.TryGetProperty("text", out var txtProp) && txtProp.ValueKind == JsonValueKind.String)
                        {
                            rawText = txtProp.GetString();
                        }
                    }

                    if (string.IsNullOrWhiteSpace(rawText)) continue;

                    var cleanJson = LimpiarBloqueJson(rawText);
                    return ParsearRespuestaIa(cleanJson, textoOCaption);
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[GeminiGastosOCR] Fallo en {endpoint.Split('?')[0]}: {ex.Message}");
                }
            }

            return new ResultadoAnalisisGastoIaDto
            {
                EsGasto = !string.IsNullOrWhiteSpace(imagenBase64),
                Confianza = 0.25m,
                Descripcion = string.IsNullOrWhiteSpace(textoOCaption) ? "Comprobante recibido (error temporal de IA, revisar)" : textoOCaption.Trim(),
                RazonNoGasto = "No fue posible consultar Gemini IA"
            };
        }

        private static string LimpiarBloqueJson(string raw)
        {
            var s = raw.Trim();
            if (s.StartsWith("```json", StringComparison.OrdinalIgnoreCase)) s = s[7..];
            else if (s.StartsWith("```", StringComparison.Ordinal)) s = s[3..];
            if (s.EndsWith("```", StringComparison.Ordinal)) s = s[..^3];
            return s.Trim();
        }

        private static ResultadoAnalisisGastoIaDto ParsearRespuestaIa(string json, string? textoFallback)
        {
            using var parsed = JsonDocument.Parse(json);
            var root = parsed.RootElement;

            static decimal GetDecimal(JsonElement el, string prop)
            {
                if (!el.TryGetProperty(prop, out var p)) return 0m;
                if (p.ValueKind == JsonValueKind.Number && p.TryGetDecimal(out var d)) return d;
                if (p.ValueKind == JsonValueKind.String && decimal.TryParse(p.GetString()?.Replace(",", "."), System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var ds))
                    return ds;
                return 0m;
            }

            static decimal? GetNullableDecimal(JsonElement el, string prop)
            {
                if (!el.TryGetProperty(prop, out var p) || p.ValueKind == JsonValueKind.Null) return null;
                var val = GetDecimal(el, prop);
                return val > 0 ? val : null;
            }

            static string? GetString(JsonElement el, string prop)
            {
                if (!el.TryGetProperty(prop, out var p) || p.ValueKind == JsonValueKind.Null) return null;
                return p.GetString();
            }

            var esGasto = root.TryGetProperty("esGasto", out var egProp) && egProp.ValueKind == JsonValueKind.True;
            var montoOriginal = GetDecimal(root, "montoOriginal");
            var monedaOriginal = GetString(root, "monedaOriginal") ?? "USD";
            var montoUsdUsuario = GetNullableDecimal(root, "montoUsdUsuario");
            var descripcion = GetString(root, "descripcion");
            if (string.IsNullOrWhiteSpace(descripcion))
                descripcion = string.IsNullOrWhiteSpace(textoFallback) ? "Gasto reportado por WhatsApp" : textoFallback.Trim();

            var confianza = GetDecimal(root, "confianza");
            if (confianza > 1m && confianza <= 100m) confianza = Math.Round(confianza / 100m, 2);

            var items = new List<GastoItemDetalleDto>();
            if (root.TryGetProperty("items", out var itemsProp) && itemsProp.ValueKind == JsonValueKind.Array)
            {
                foreach (var it in itemsProp.EnumerateArray())
                {
                    if (it.ValueKind != JsonValueKind.Object) continue;
                    var descIt = GetString(it, "descripcion");
                    if (string.IsNullOrWhiteSpace(descIt)) continue;
                    var cantIt = GetDecimal(it, "cantidad");
                    if (cantIt <= 0m) cantIt = 1m;
                    var puIt = GetNullableDecimal(it, "precioUnitario");
                    var subIt = GetDecimal(it, "subtotal");
                    if (subIt <= 0m && puIt.HasValue) subIt = Math.Round(cantIt * puIt.Value, 2);
                    items.Add(new GastoItemDetalleDto
                    {
                        Cantidad = cantIt,
                        Descripcion = descIt.Trim(),
                        PrecioUnitario = puIt,
                        Subtotal = subIt,
                        Moneda = GetString(it, "moneda") ?? monedaOriginal
                    });
                }
            }

            return new ResultadoAnalisisGastoIaDto
            {
                EsGasto = esGasto,
                MontoOriginal = montoOriginal,
                MonedaOriginal = monedaOriginal,
                MontoUsdUsuario = montoUsdUsuario,
                Descripcion = descripcion.Trim(),
                Proveedor = GetString(root, "proveedor"),
                NumeroFactura = GetString(root, "numeroFactura"),
                CategoriaSugerida = GetString(root, "categoriaSugerida"),
                Confianza = confianza,
                RazonNoGasto = GetString(root, "razonNoGasto"),
                Items = items,
                RawJson = json
            };
        }
    }
}
