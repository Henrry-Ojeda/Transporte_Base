using System;
using System.Collections.Generic;
using System.IO;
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
    public interface IGeminiOcrService
    {
        Task<ResultadoOcrRutaDto> ProcesarPlanillaImagenAsync(string base64Imagen, IEnumerable<FincaDto> fincasSistema);
        Task<OcrLactoscanResponseDto> ProcesarTicketLactoscanAsync(string base64Imagen);
        Task<OcrReciboResponseDto> LeerLitrosReciboFincaAsync(
            string base64Imagen,
            int? fincaId = null,
            decimal? litrosIngresados = null,
            string? fincaNombre = null,
            string? connectionStringOverride = null);
        Task<OcrReciboResponseDto> LeerLitrosReciboCompaniaAsync(
            string base64Imagen,
            int? companiaId = null,
            decimal? litrosIngresados = null,
            string? companiaNombre = null,
            string? connectionStringOverride = null);
    }

    public class GeminiOcrService : IGeminiOcrService
    {
        private readonly HttpClient _httpClient;
        private readonly string _apiKey;
        private readonly string _connectionString;
        private readonly ITenantService? _tenantService;

        public GeminiOcrService(IConfiguration configuration, HttpClient httpClient, ITenantService? tenantService = null)
        {
            _httpClient = httpClient;
            _tenantService = tenantService;
            _connectionString = tenantService?.GetConnectionString()
                ?? configuration.GetConnectionString("DefaultConnection")
                ?? configuration.GetConnectionString("BD_TRANSPORTE")
                ?? string.Empty;
            _apiKey = configuration["Gemini:ApiKey"] 
                ?? Environment.GetEnvironmentVariable("GEMINI_API_KEY") 
                ?? string.Empty;
        }

        private static readonly HttpClient _bgHttpClient = new HttpClient { Timeout = TimeSpan.FromSeconds(35) };

        private async Task<string> ObtenerApiKeyEfectivaAsync(string? connStrOverride = null)
        {
            var connUse = !string.IsNullOrWhiteSpace(connStrOverride) ? connStrOverride : _connectionString;
            if (!string.IsNullOrWhiteSpace(connUse))
            {
                try
                {
                    using var conn = new SqlConnection(connUse);
                    var keyDb = await conn.ExecuteScalarAsync<string?>(
                        "SELECT TOP 1 Valor FROM TB_PARAMETROS_SISTEMA WHERE Clave = 'GEMINI_API_KEY'");
                    if (!string.IsNullOrWhiteSpace(keyDb))
                        return keyDb.Trim();
                }
                catch { }
            }
            return _apiKey;
        }

        private static string LimpiarBase64Imagen(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
            var s = raw.Trim();
            var idx = s.IndexOf(',');
            return idx >= 0 ? s.Substring(idx + 1).Trim() : s;
        }

        private static string DetectarMimeImagen(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return "image/jpeg";
            if (raw.StartsWith("data:image/png", StringComparison.OrdinalIgnoreCase)) return "image/png";
            if (raw.StartsWith("data:image/webp", StringComparison.OrdinalIgnoreCase)) return "image/webp";
            return "image/jpeg";
        }

        public async Task<OcrReciboResponseDto> LeerLitrosReciboFincaAsync(
            string base64Imagen,
            int? fincaId = null,
            decimal? litrosIngresados = null,
            string? fincaNombre = null,
            string? connectionStringOverride = null)
        {
            var connUse = !string.IsNullOrWhiteSpace(connectionStringOverride) ? connectionStringOverride : _connectionString;
            var result = new OcrReciboResponseDto { Activo = true, Exito = false, Legible = false };

            // 1. Verificar si la política IA de lectura de recibos está habilitada para la empresa
            if (!string.IsNullOrWhiteSpace(connUse))
            {
                try
                {
                    using var connPol = new SqlConnection(connUse);
                    var valPol = await connPol.ExecuteScalarAsync<string?>(
                        "IF OBJECT_ID('TB_PARAMETROS_SISTEMA') IS NOT NULL SELECT TOP 1 Valor FROM TB_PARAMETROS_SISTEMA WHERE Clave = 'OCR_RECIBO_IA_ACTIVO'");
                    if (!string.IsNullOrWhiteSpace(valPol))
                    {
                        var v = valPol.Trim().ToLowerInvariant();
                        if (v == "false" || v == "0" || v == "no" || v == "off")
                        {
                            return new OcrReciboResponseDto
                            {
                                Activo = false,
                                Exito = true,
                                Legible = true,
                                Estado = null,
                                Mensaje = "Verificación IA de recibos desactivada en configuración."
                            };
                        }
                    }
                }
                catch { /* Por defecto activo */ }
            }

            var cleanBase64 = LimpiarBase64Imagen(base64Imagen);
            if (string.IsNullOrWhiteSpace(cleanBase64) || cleanBase64.Length < 100)
            {
                result.Estado = "ILEGIBLE";
                result.Mensaje = "La imagen del recibo no es válida o está vacía.";
                return result;
            }

            var apiKeyEfectiva = await ObtenerApiKeyEfectivaAsync(connUse);
            if (string.IsNullOrWhiteSpace(apiKeyEfectiva))
            {
                result.Activo = false;
                result.Exito = true;
                result.Mensaje = "Gemini API Key no configurada.";
                return result;
            }

            // 2. Opción A (Few-Shot dinámico): buscar hasta 2 recibos reales recientes en BD (prioridad misma finca)
            var ejemplos = new List<(string Finca, decimal Litros, string Foto)>();
            if (!string.IsNullOrWhiteSpace(connUse))
            {
                try
                {
                    using var connEx = new SqlConnection(connUse);
                    var rows = await connEx.QueryAsync<dynamic>(@"
                        SELECT TOP 2
                            ISNULL(f.Nombre, 'Finca') AS FincaNombre,
                            r.Litros,
                            r.FotoComprobante
                        FROM TB_RUTAS_RECOLECCION r
                        LEFT JOIN TB_FINCAS f ON f.Id = r.FincaId
                        LEFT JOIN TB_CONTROL_RUTAS cr ON cr.Id = r.ControlRutaId
                        WHERE r.FotoComprobante IS NOT NULL
                          AND DATALENGTH(r.FotoComprobante) > 500
                          AND DATALENGTH(r.FotoComprobante) < 420000
                          AND ISNULL(r.Litros, 0) > 0
                          AND (COL_LENGTH('TB_RUTAS_RECOLECCION', 'OcrReciboEstado') IS NULL OR ISNULL(r.OcrReciboEstado, 'COINCIDE') = 'COINCIDE')
                        ORDER BY
                            CASE WHEN @fincaId IS NOT NULL AND r.FincaId = @fincaId THEN 0 ELSE 1 END,
                            CASE WHEN ISNULL(cr.ProcesoActualId, 1) >= 4 THEN 0 ELSE 1 END,
                            r.Id DESC",
                        new { fincaId });

                    foreach (var row in rows)
                    {
                        string fotoEx = (string?)row.FotoComprobante ?? string.Empty;
                        var cleanEx = LimpiarBase64Imagen(fotoEx);
                        if (!string.IsNullOrWhiteSpace(cleanEx) && cleanEx.Length > 200 && !string.Equals(cleanEx, cleanBase64, StringComparison.Ordinal))
                        {
                            ejemplos.Add(((string?)row.FincaNombre ?? "Finca", Convert.ToDecimal(row.Litros), fotoEx));
                        }
                    }
                }
                catch { /* Continuar sin ejemplos si falla la consulta */ }
            }

            result.EjemplosUsados = ejemplos.Count;

            var parts = new List<object>
            {
                new
                {
                    text = @"Eres un auditor experto leyendo recibos / vales / comprobantes de recolección de leche en fincas ganaderas de Venezuela.
Tu ÚNICA misión es leer el TOTAL DE LITROS DE LECHE registrado en el recibo NUEVO que aparece al final.
REGLAS ESTRICTAS:
1. La foto puede estar rotada 90°/180° o inclinada; léela siempre en la orientación correcta.
2. Puede ser manuscrita, en talonario, papel carbón, ticket térmico o cuaderno.
3. Si el recibo tiene varias cantidades parciales (ej. pichingas/cántaras o vaca+búfala) y un TOTAL, devuelve el TOTAL DE LITROS de leche.
4. NO confundas los litros con: la fecha (ej. 22/12/2026), el número de serie/talonario (ej. N° 00452), la temperatura (ej. 4.5°C), el código de finca o el precio en dólares/bolívares.
5. Si la imagen está muy borrosa, cortada, oscura, NO es un recibo de leche, o no puedes leer con seguridad el número de litros, devuelve ""legible"": false y ""litrosDetectados"": null.
6. Devuelve ÚNICAMENTE un JSON estricto sin markdown ni texto adicional:
{
  ""legible"": true,
  ""litrosDetectados"": 480,
  ""confianza"": ""ALTA"",
  ""observacion"": ""Se lee Total: 480 Lts en la línea inferior""
}"
                }
            };

            for (int i = 0; i < ejemplos.Count; i++)
            {
                var ex = ejemplos[i];
                parts.Add(new
                {
                    text = $"EJEMPLO REAL DE REFERENCIA #{i + 1} (Finca: {ex.Finca}): en este recibo real de la empresa los litros confirmados fueron {ex.Litros:0.##} L. Úsalo solo para entender el formato y estilo del recibo."
                });
                parts.Add(new
                {
                    inline_data = new
                    {
                        mime_type = DetectarMimeImagen(ex.Foto),
                        data = LimpiarBase64Imagen(ex.Foto)
                    }
                });
            }

            parts.Add(new
            {
                text = $"NUEVO RECIBO A ANALIZAR{(string.IsNullOrWhiteSpace(fincaNombre) ? "" : $" (Finca: {fincaNombre})")}: lee los litros de esta imagen y responde solo el JSON."
            });
            parts.Add(new
            {
                inline_data = new
                {
                    mime_type = DetectarMimeImagen(base64Imagen),
                    data = cleanBase64
                }
            });

            var requestPayload = new
            {
                contents = new[] { new { parts } },
                generationConfig = new { temperature = 0.1 }
            };

            var modelEndpoints = new[]
            {
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={apiKeyEfectiva}",
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key={apiKeyEfectiva}",
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key={apiKeyEfectiva}"
            };

            var httpToUse = !string.IsNullOrWhiteSpace(connectionStringOverride) ? _bgHttpClient : _httpClient;

            foreach (var endpoint in modelEndpoints)
            {
                try
                {
                    using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(28));
                    var jsonContent = new StringContent(JsonSerializer.Serialize(requestPayload), Encoding.UTF8, "application/json");
                    var response = await httpToUse.PostAsync(endpoint, jsonContent, cts.Token);
                    if (!response.IsSuccessStatusCode) continue;

                    var body = await response.Content.ReadAsStringAsync();
                    using var doc = JsonDocument.Parse(body);
                    var text = doc.RootElement
                        .GetProperty("candidates")[0]
                        .GetProperty("content")
                        .GetProperty("parts")[0]
                        .GetProperty("text")
                        .GetString();

                    if (string.IsNullOrWhiteSpace(text)) continue;

                    var cleanJson = text.Trim();
                    var firstBrace = cleanJson.IndexOf('{');
                    var lastBrace = cleanJson.LastIndexOf('}');
                    if (firstBrace >= 0 && lastBrace > firstBrace)
                        cleanJson = cleanJson.Substring(firstBrace, lastBrace - firstBrace + 1);

                    using var parsedDoc = JsonDocument.Parse(cleanJson);
                    var root = parsedDoc.RootElement;

                    bool legible = root.TryGetProperty("legible", out var legEl) && legEl.ValueKind == JsonValueKind.True;
                    decimal? litrosLeidos = null;
                    if (root.TryGetProperty("litrosDetectados", out var ltsEl))
                    {
                        if (ltsEl.ValueKind == JsonValueKind.Number && ltsEl.TryGetDecimal(out var decVal) && decVal > 0)
                            litrosLeidos = Math.Round(decVal, 2);
                        else if (ltsEl.ValueKind == JsonValueKind.String &&
                                 decimal.TryParse(ltsEl.GetString()?.Replace(",", "."), System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var decStr) &&
                                 decStr > 0)
                            litrosLeidos = Math.Round(decStr, 2);
                    }
                    string confianza = root.TryGetProperty("confianza", out var confEl) ? (confEl.GetString() ?? "MEDIA").ToUpperInvariant() : "MEDIA";
                    string obs = root.TryGetProperty("observacion", out var obsEl) ? (obsEl.GetString() ?? string.Empty).Trim() : string.Empty;

                    result.Exito = true;
                    result.Confianza = confianza;

                    if (!legible || !litrosLeidos.HasValue || litrosLeidos.Value <= 0 || confianza == "BAJA")
                    {
                        result.Legible = false;
                        result.LitrosDetectados = litrosLeidos;
                        result.Coincide = null;
                        result.Estado = "ILEGIBLE";
                        result.Mensaje = string.IsNullOrWhiteSpace(obs)
                            ? "No se pudo leer con claridad el total de litros en la imagen del recibo. Por favor confirma los litros."
                            : $"Imagen poco legible ({obs}). Por favor confirma los litros ingresados.";
                        return result;
                    }

                    result.Legible = true;
                    result.LitrosDetectados = litrosLeidos;

                    if (litrosIngresados.HasValue && litrosIngresados.Value > 0)
                    {
                        var diff = Math.Abs(litrosLeidos.Value - litrosIngresados.Value);
                        result.Coincide = diff <= 0.5m;
                        result.Estado = result.Coincide.Value ? "COINCIDE" : "DISCREPANCIA";
                        result.Mensaje = result.Coincide.Value
                            ? $"Recibo verificado con IA: coincide con {litrosLeidos.Value:0.##} L."
                            : $"Litros ({litrosIngresados.Value:0.##} L) y recibo ({litrosLeidos.Value:0.##} L) no coinciden.{(string.IsNullOrWhiteSpace(obs) ? "" : " " + obs)}";
                    }
                    else
                    {
                        result.Coincide = null;
                        result.Estado = "COINCIDE";
                        result.Mensaje = $"Litros detectados en el recibo: {litrosLeidos.Value:0.##} L.";
                    }

                    return result;
                }
                catch
                {
                    // Intentar siguiente modelo fallback
                }
            }

            result.Exito = true;
            result.Legible = false;
            result.Estado = "ILEGIBLE";
            result.Mensaje = "No se pudo leer el recibo en este momento. Por favor confirma manualmente los litros ingresados.";
            return result;
        }

        public async Task<OcrReciboResponseDto> LeerLitrosReciboCompaniaAsync(
            string base64Imagen,
            int? companiaId = null,
            decimal? litrosIngresados = null,
            string? companiaNombre = null,
            string? connectionStringOverride = null)
        {
            var connUse = !string.IsNullOrWhiteSpace(connectionStringOverride) ? connectionStringOverride : _connectionString;
            var result = new OcrReciboResponseDto { Activo = true, Exito = false, Legible = false };

            // 1. Verificar política IA ON/OFF de la empresa
            if (!string.IsNullOrWhiteSpace(connUse))
            {
                try
                {
                    using var connPol = new SqlConnection(connUse);
                    var valPol = await connPol.ExecuteScalarAsync<string?>(
                        "IF OBJECT_ID('TB_PARAMETROS_SISTEMA') IS NOT NULL SELECT TOP 1 Valor FROM TB_PARAMETROS_SISTEMA WHERE Clave = 'OCR_RECIBO_IA_ACTIVO'");
                    if (!string.IsNullOrWhiteSpace(valPol))
                    {
                        var v = valPol.Trim().ToLowerInvariant();
                        if (v == "false" || v == "0" || v == "no" || v == "off")
                        {
                            return new OcrReciboResponseDto
                            {
                                Activo = false,
                                Exito = true,
                                Legible = true,
                                Estado = null,
                                Mensaje = "Verificación IA de recibos desactivada en configuración."
                            };
                        }
                    }
                }
                catch { /* Por defecto activo */ }
            }

            var cleanBase64 = LimpiarBase64Imagen(base64Imagen);
            if (string.IsNullOrWhiteSpace(cleanBase64) || cleanBase64.Length < 100)
            {
                result.Estado = "ILEGIBLE";
                result.Mensaje = "La imagen del recibo de compañía no es válida o está vacía.";
                return result;
            }

            var apiKeyEfectiva = await ObtenerApiKeyEfectivaAsync(connUse);
            if (string.IsNullOrWhiteSpace(apiKeyEfectiva))
            {
                result.Activo = false;
                result.Exito = true;
                result.Mensaje = "Gemini API Key no configurada.";
                return result;
            }

            // 2. Few-Shot dinámico: buscar hasta 2 recibos reales recientes en TB_CONTROL_COMPANIAS (prioridad misma compañía)
            var ejemplos = new List<(string Compania, decimal Litros, string Foto)>();
            if (!string.IsNullOrWhiteSpace(connUse))
            {
                try
                {
                    using var connEx = new SqlConnection(connUse);
                    var rows = await connEx.QueryAsync<dynamic>(@"
                        SELECT TOP 2
                            ISNULL(c.Nombre, 'Compañía') AS CompaniaNombre,
                            cc.LitrosRecibidosCompania AS Litros,
                            COALESCE(NULLIF(LTRIM(RTRIM(cc.FotoReciboCompania)), ''), cc.FotoReciboUrl) AS FotoRecibo
                        FROM TB_CONTROL_COMPANIAS cc
                        LEFT JOIN TB_COMPANIAS c ON c.Id = cc.CompaniaId
                        WHERE COALESCE(NULLIF(LTRIM(RTRIM(cc.FotoReciboCompania)), ''), cc.FotoReciboUrl) IS NOT NULL
                          AND DATALENGTH(COALESCE(NULLIF(LTRIM(RTRIM(cc.FotoReciboCompania)), ''), cc.FotoReciboUrl)) > 500
                          AND DATALENGTH(COALESCE(NULLIF(LTRIM(RTRIM(cc.FotoReciboCompania)), ''), cc.FotoReciboUrl)) < 420000
                          AND ISNULL(cc.LitrosRecibidosCompania, 0) > 0
                          AND cc.Estado = 'FINALIZADO'
                          AND (COL_LENGTH('TB_CONTROL_COMPANIAS', 'OcrReciboEstado') IS NULL OR ISNULL(cc.OcrReciboEstado, 'COINCIDE') = 'COINCIDE')
                        ORDER BY
                            CASE WHEN @companiaId IS NOT NULL AND cc.CompaniaId = @companiaId THEN 0 ELSE 1 END,
                            cc.Id DESC",
                        new { companiaId });

                    foreach (var row in rows)
                    {
                        string fotoEx = (string?)row.FotoRecibo ?? string.Empty;
                        var cleanEx = LimpiarBase64Imagen(fotoEx);
                        if (!string.IsNullOrWhiteSpace(cleanEx) && cleanEx.Length > 200 && !string.Equals(cleanEx, cleanBase64, StringComparison.Ordinal))
                        {
                            ejemplos.Add(((string?)row.CompaniaNombre ?? "Compañía", Convert.ToDecimal(row.Litros), fotoEx));
                        }
                    }
                }
                catch { /* Continuar sin ejemplos */ }
            }

            result.EjemplosUsados = ejemplos.Count;

            var parts = new List<object>
            {
                new
                {
                    text = @"Eres un auditor experto leyendo recibos / notas de recepción / tickets de báscula de entrega de leche en plantas lácteas y queseras (compañías compradoras) de Venezuela.
Tu ÚNICA misión es leer el TOTAL DE LITROS REALMENTE RECIBIDOS POR LA PLANTA/COMPAÑÍA en el recibo NUEVO que aparece al final.
REGLAS ESTRICTAS:
1. La foto puede estar rotada 90°/180° o inclinada; léela siempre en la orientación correcta.
2. Puede ser ticket de recepción industrial, nota de entrega, ticket térmico, formato impreso o manuscrito.
3. Si aparecen varios campos (ej. litros despachados/guía vs litros recibidos/medidos en planta, peso bruto, tara, neto), devuelve SIEMPRE los LITROS NETOS RECIBIDOS/ACEPTADOS por la compañía (los que realmente recibió la planta tras medir/pesar).
4. Si el recibo expresa la cantidad en litros por compartimientos (ej. Tanque 1 + Tanque 2) y un Total de Litros Recibidos, devuelve el TOTAL DE LITROS RECIBIDOS.
5. NO confundas los litros con: fecha, número de guía SADA, número de ticket/factura, temperatura, acidez/grasa/proteína, placa del camión o monto en Bs/USD.
6. Si la imagen está muy borrosa, cortada, oscura, NO es un recibo de entrega de leche o no puedes leer con seguridad los litros recibidos, devuelve ""legible"": false y ""litrosDetectados"": null.
7. Devuelve ÚNICAMENTE un JSON estricto sin markdown ni texto adicional:
{
  ""legible"": true,
  ""litrosDetectados"": 2830,
  ""confianza"": ""ALTA"",
  ""observacion"": ""Se lee Total Recibido: 2.830 Lts en recibo de planta""
}"
                }
            };

            for (int i = 0; i < ejemplos.Count; i++)
            {
                var ex = ejemplos[i];
                parts.Add(new
                {
                    text = $"EJEMPLO REAL DE REFERENCIA #{i + 1} (Compañía: {ex.Compania}): en este recibo real los litros recibidos confirmados fueron {ex.Litros:0.##} L. Úsalo solo como guía de formato de esta compañía."
                });
                parts.Add(new
                {
                    inline_data = new
                    {
                        mime_type = DetectarMimeImagen(ex.Foto),
                        data = LimpiarBase64Imagen(ex.Foto)
                    }
                });
            }

            parts.Add(new
            {
                text = $"NUEVO RECIBO DE ENTREGA A COMPAÑÍA{(string.IsNullOrWhiteSpace(companiaNombre) ? "" : $" ({companiaNombre})")}: lee los litros netos recibidos por la compañía y responde solo el JSON."
            });
            parts.Add(new
            {
                inline_data = new
                {
                    mime_type = DetectarMimeImagen(base64Imagen),
                    data = cleanBase64
                }
            });

            var requestPayload = new
            {
                contents = new[] { new { parts } },
                generationConfig = new { temperature = 0.1 }
            };

            var modelEndpoints = new[]
            {
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={apiKeyEfectiva}",
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key={apiKeyEfectiva}",
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key={apiKeyEfectiva}"
            };

            var httpToUse = !string.IsNullOrWhiteSpace(connectionStringOverride) ? _bgHttpClient : _httpClient;

            foreach (var endpoint in modelEndpoints)
            {
                try
                {
                    using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(28));
                    var jsonContent = new StringContent(JsonSerializer.Serialize(requestPayload), Encoding.UTF8, "application/json");
                    var response = await httpToUse.PostAsync(endpoint, jsonContent, cts.Token);
                    if (!response.IsSuccessStatusCode) continue;

                    var body = await response.Content.ReadAsStringAsync();
                    using var doc = JsonDocument.Parse(body);
                    var text = doc.RootElement
                        .GetProperty("candidates")[0]
                        .GetProperty("content")
                        .GetProperty("parts")[0]
                        .GetProperty("text")
                        .GetString();

                    if (string.IsNullOrWhiteSpace(text)) continue;

                    var cleanJson = text.Trim();
                    var firstBrace = cleanJson.IndexOf('{');
                    var lastBrace = cleanJson.LastIndexOf('}');
                    if (firstBrace >= 0 && lastBrace > firstBrace)
                        cleanJson = cleanJson.Substring(firstBrace, lastBrace - firstBrace + 1);

                    using var parsedDoc = JsonDocument.Parse(cleanJson);
                    var root = parsedDoc.RootElement;

                    bool legible = root.TryGetProperty("legible", out var legEl) && legEl.ValueKind == JsonValueKind.True;
                    decimal? litrosLeidos = null;
                    if (root.TryGetProperty("litrosDetectados", out var ltsEl))
                    {
                        if (ltsEl.ValueKind == JsonValueKind.Number && ltsEl.TryGetDecimal(out var decVal) && decVal > 0)
                            litrosLeidos = Math.Round(decVal, 2);
                        else if (ltsEl.ValueKind == JsonValueKind.String &&
                                 decimal.TryParse(ltsEl.GetString()?.Replace(",", "."), System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var decStr) &&
                                 decStr > 0)
                            litrosLeidos = Math.Round(decStr, 2);
                    }
                    string confianza = root.TryGetProperty("confianza", out var confEl) ? (confEl.GetString() ?? "MEDIA").ToUpperInvariant() : "MEDIA";
                    string obs = root.TryGetProperty("observacion", out var obsEl) ? (obsEl.GetString() ?? string.Empty).Trim() : string.Empty;

                    result.Exito = true;
                    result.Confianza = confianza;

                    if (!legible || !litrosLeidos.HasValue || litrosLeidos.Value <= 0 || confianza == "BAJA")
                    {
                        result.Legible = false;
                        result.LitrosDetectados = litrosLeidos;
                        result.Coincide = null;
                        result.Estado = "ILEGIBLE";
                        result.Mensaje = string.IsNullOrWhiteSpace(obs)
                            ? "No se pudo leer con claridad los litros recibidos en el recibo de la compañía. Por favor confirma los litros."
                            : $"Imagen poco legible ({obs}). Por favor confirma los litros recibidos.";
                        return result;
                    }

                    result.Legible = true;
                    result.LitrosDetectados = litrosLeidos;

                    if (litrosIngresados.HasValue && litrosIngresados.Value > 0)
                    {
                        var diff = Math.Abs(litrosLeidos.Value - litrosIngresados.Value);
                        result.Coincide = diff <= 0.5m;
                        result.Estado = result.Coincide.Value ? "COINCIDE" : "DISCREPANCIA";
                        result.Mensaje = result.Coincide.Value
                            ? $"Recibo de compañía verificado con IA: coincide con {litrosLeidos.Value:0.##} L."
                            : $"Litros registrados ({litrosIngresados.Value:0.##} L) y recibo de compañía ({litrosLeidos.Value:0.##} L) no coinciden.{(string.IsNullOrWhiteSpace(obs) ? "" : " " + obs)}";
                    }
                    else
                    {
                        result.Coincide = null;
                        result.Estado = "COINCIDE";
                        result.Mensaje = $"Litros recibidos detectados en el recibo: {litrosLeidos.Value:0.##} L.";
                    }

                    return result;
                }
                catch
                {
                    // Intentar siguiente modelo fallback
                }
            }

            result.Exito = true;
            result.Legible = false;
            result.Estado = "ILEGIBLE";
            result.Mensaje = "No se pudo leer el recibo de compañía en este momento. Por favor confirma manualmente los litros recibidos.";
            return result;
        }

        public async Task<ResultadoOcrRutaDto> ProcesarPlanillaImagenAsync(string base64Imagen, IEnumerable<FincaDto> fincasSistema)
        {
            var fincasList = fincasSistema.Select(f => new { f.Id, f.Nombre }).ToList();
            var cleanBase64 = base64Imagen.Contains(",") ? base64Imagen.Split(',')[1] : base64Imagen;
            var apiKeyEfectiva = await ObtenerApiKeyEfectivaAsync();

            if (!string.IsNullOrWhiteSpace(apiKeyEfectiva))
            {
                var modelEndpoints = new[]
                {
                    $"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key={apiKeyEfectiva}",
                    $"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key={apiKeyEfectiva}",
                    $"https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key={apiKeyEfectiva}",
                    $"https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key={apiKeyEfectiva}"
                };

                var empresaNombre = _tenantService?.GetTenantName();
                if (string.IsNullOrWhiteSpace(empresaNombre)) empresaNombre = "EMPRESA DE TRANSPORTE";
                var promptText = $@"IMPORTANTE: Analiza minuciosamente la imagen de esta planilla de recolección de leche de '{empresaNombre}'.
TEN EN CUENTA QUE LA IMAGEN PUEDE ESTAR ROTADA 90° O ESTAR EN VERTICAL/HORIZONTAL. LÉELA EN LA ORIENTACIÓN CORRECTA.

REGLA CRÍTICA DE ALINEACIÓN FILA POR FILA (SECCIÓN MATERA):
- Recorre la columna 'MATERA' de arriba a abajo LÍNEA POR LÍNEA.
- CADA NOMBRE DE FINCA MANUSCRITO SE ALINEA RIGUROSAMENTE CON LOS LITROS DE SU MISMA LÍNEA HORIZONTAL.
- NO te saltes ninguna fila ni combines líneas. Si un nombre manuscrito es confuso (ej: 'Los ermano Aguirre', 'Kike', 'Canta claro', 'Jaguey Hondo', 'Puerto triunfo', 'Los Naranjos', 'Calle derecha', 'San gregorio', 'La Geita/Ceita', 'El paujil'), extrae el nombre manuscrito lealmente en esa posición exacta con sus litros.

1. Columna 'MATERA' (Fincas produciendo leche): Fincas donde se recolecta leche.
2. Columna 'RECEPTORIA' / 'RECEPTORA': Empresa/Planta receptora que recibe la leche (ej: 'PLANTA RECEPTORA A', 'QUESERA CENTRAL').

INSTRUCCIONES DE EXTRACCIÓN:
- En la lista ""items"", extrae ÚNICAMENTE las fincas de la columna 'MATERA' respetando el orden estricto de arriba hacia abajo.
- En la propiedad ""receptoraDetectada"", coloca la empresa leída en la columna 'RECEPTORIA' (ej: 'PLANTA RECEPTORA A - 4244 Lts'). NO la incluyas como finca de recolección.
- Observaciones: extrae cualquier nota como '3=17', '13-5', '14', '13', '17-23', '92-3', '12=6', '32=4', '3=28', etc. Si menciona 'acida' o 'ácida', coloca 'ÁCIDA'.

Lista de nombres de fincas en la base de datos para cotejar e identificar FincaId:
{JsonSerializer.Serialize(fincasList)}

Devuelve ÚNICAMENTE un JSON estricto con esta estructura (sin markdown ni explicaciones):
{{
  ""receptoraDetectada"": ""PLANTA RECEPTORA A (4244 Lts)"",
  ""items"": [
    {{
      ""fincaNombreDetectado"": ""Kike"",
      ""litros"": 174,
      ""observacion"": ""3=17"",
      ""tipoColumna"": ""MATERA""
    }},
    {{
      ""fincaNombreDetectado"": ""Los ermano Aguirre"",
      ""litros"": 923,
      ""observacion"": ""17-23"",
      ""tipoColumna"": ""MATERA""
    }}
  ]
}}";

                var requestPayload = new
                {
                    contents = new[]
                    {
                        new
                        {
                            parts = new object[]
                            {
                                new { text = promptText },
                                new
                                {
                                    inline_data = new
                                    {
                                        mime_type = "image/jpeg",
                                        data = cleanBase64
                                    }
                                }
                            }
                        }
                    }
                };

                foreach (var endpoint in modelEndpoints)
                {
                    try
                    {
                        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(35));
                        var jsonContent = new StringContent(JsonSerializer.Serialize(requestPayload), Encoding.UTF8, "application/json");
                        var response = await _httpClient.PostAsync(endpoint, jsonContent, cts.Token);

                        if (response.IsSuccessStatusCode)
                        {
                            var responseBody = await response.Content.ReadAsStringAsync();
                            using var doc = JsonDocument.Parse(responseBody);
                            var rawText = doc.RootElement
                                .GetProperty("candidates")[0]
                                .GetProperty("content")
                                .GetProperty("parts")[0]
                                .GetProperty("text")
                                .GetString();

                            Console.WriteLine($"[Gemini Vision Output - Endpoint {endpoint}]:\n{rawText}");

                            if (!string.IsNullOrWhiteSpace(rawText))
                            {
                                var jsonString = rawText.Trim();
                                if (jsonString.StartsWith("```json")) jsonString = jsonString.Substring(7);
                                if (jsonString.StartsWith("```")) jsonString = jsonString.Substring(3);
                                if (jsonString.EndsWith("```")) jsonString = jsonString.Substring(0, jsonString.Length - 3);
                                jsonString = jsonString.Trim();

                                using var parsedDoc = JsonDocument.Parse(jsonString);
                                var itemsList = new List<RutaItemOcrDto>();
                                string receptoraEncontrada = "";

                                if (parsedDoc.RootElement.ValueKind == JsonValueKind.Object)
                                {
                                    if (parsedDoc.RootElement.TryGetProperty("receptoraDetectada", out var recProp))
                                        receptoraEncontrada = recProp.GetString() ?? "";
                                    else if (parsedDoc.RootElement.TryGetProperty("receptora", out var recProp2))
                                        receptoraEncontrada = recProp2.GetString() ?? "";
                                }

                                JsonElement itemsElement = default;
                                if (parsedDoc.RootElement.ValueKind == JsonValueKind.Object && parsedDoc.RootElement.TryGetProperty("items", out itemsElement))
                                {
                                    // Ok
                                }
                                else if (parsedDoc.RootElement.ValueKind == JsonValueKind.Array)
                                {
                                    itemsElement = parsedDoc.RootElement;
                                }

                                if (itemsElement.ValueKind == JsonValueKind.Array)
                                {
                                    foreach (var elem in itemsElement.EnumerateArray())
                                    {
                                        string tipoCol = "MATERA";
                                        if (elem.TryGetProperty("tipoColumna", out var tcProp)) tipoCol = tcProp.GetString() ?? "MATERA";

                                        int? fId = null;
                                        if (elem.TryGetProperty("fincaId", out var fIdProp) && fIdProp.ValueKind == JsonValueKind.Number)
                                        {
                                            fId = fIdProp.GetInt32();
                                        }

                                        string fNombre = "";
                                        if (elem.TryGetProperty("fincaNombreDetectado", out var fnProp)) fNombre = fnProp.GetString() ?? "";
                                        else if (elem.TryGetProperty("matera", out var mProp)) fNombre = mProp.GetString() ?? "";
                                        else if (elem.TryGetProperty("finca", out var fProp)) fNombre = fProp.GetString() ?? "";
                                        else if (elem.TryGetProperty("nombre", out var nProp)) fNombre = nProp.GetString() ?? "";

                                        int lts = 0;
                                        if (elem.TryGetProperty("litros", out var lProp))
                                        {
                                            if (lProp.ValueKind == JsonValueKind.Number) lts = lProp.GetInt32();
                                            else if (lProp.ValueKind == JsonValueKind.String && int.TryParse(lProp.GetString(), out var parsedLts)) lts = parsedLts;
                                        }

                                        string obs = "";
                                        if (elem.TryGetProperty("observacion", out var obsProp)) obs = obsProp.GetString() ?? "";
                                        else if (elem.TryGetProperty("observaciones", out var obssProp)) obs = obssProp.GetString() ?? "";

                                        bool esAcida = false;
                                        if (elem.TryGetProperty("esAcida", out var acidaProp))
                                        {
                                            if (acidaProp.ValueKind == JsonValueKind.True) esAcida = true;
                                            else if (acidaProp.ValueKind == JsonValueKind.String && (acidaProp.GetString()?.ToLower().Contains("acid") ?? false)) esAcida = true;
                                        }
                                        if (!esAcida && (obs.ToLower().Contains("acid") || fNombre.ToLower().Contains("acid")))
                                        {
                                            esAcida = true;
                                        }

                                        // Si la fila está vacía sin nombre y sin litros, pasar a la siguiente inspección inmediatamente
                                        if (string.IsNullOrWhiteSpace(fNombre) && lts == 0) continue;

                                        // Si la fila fue detectada como RECEPTORIA, guardarla como receptoraDetectada y pasar a la siguiente
                                        if (tipoCol.ToUpper().Contains("RECEPTOR"))
                                        {
                                            if (string.IsNullOrWhiteSpace(receptoraEncontrada))
                                                receptoraEncontrada = $"{fNombre} ({lts} Lts)";
                                            continue;
                                        }

                                        // Búsqueda e inspección rápida por match directo, fuzzy o Levenshtein
                                        var fincaMatched = EncontrarFincaEnSistema(fId, fNombre, fincasSistema);
                                        int? matchedId = fincaMatched?.Id ?? fId;
                                        string displayNombre = fincaMatched != null ? fincaMatched.Nombre : fNombre;

                                        itemsList.Add(new RutaItemOcrDto
                                        {
                                            FincaId = matchedId,
                                            FincaNombreDetectado = displayNombre,
                                            Litros = lts,
                                            EsAcida = esAcida,
                                            Observacion = obs,
                                            TipoColumna = "MATERA",
                                            Confianza = 0.95m
                                        });
                                    }

                                    if (itemsList.Count > 0)
                                    {
                                        var msj = $"Inspección rápida completada: {itemsList.Count} fincas extraídas de la sección MATERA.";
                                        if (!string.IsNullOrWhiteSpace(receptoraEncontrada))
                                        {
                                            msj += $" Planta/Receptoría: {receptoraEncontrada}.";
                                        }
                                        msj += " Revisa la lista antes de guardar.";

                                        return new ResultadoOcrRutaDto
                                        {
                                            Items = itemsList,
                                            ReceptoraDetectada = receptoraEncontrada,
                                            Mensaje = msj
                                        };
                                    }
                                }
                            }
                        }
                        else
                        {
                            var errBody = await response.Content.ReadAsStringAsync();
                            Console.WriteLine($"[Gemini Vision API Error {response.StatusCode}]: {errBody}");
                        }
                    }
                    catch (Exception ex)
                    {
                        Console.WriteLine($"[GeminiOcrService Exception - Endpoint {endpoint}]: {ex.Message}");
                    }
                }
            }

            return new ResultadoOcrRutaDto
            {
                Items = new List<RutaItemOcrDto>(),
                Mensaje = "No se pudieron extraer registros automáticamente de la imagen. Por favor, verifica que la imagen sea legible o agrega las fincas manualmente."
            };
        }

        private FincaDto? EncontrarFincaEnSistema(int? fincaId, string nombreDetectado, IEnumerable<FincaDto> fincas)
        {
            if (fincaId.HasValue && fincaId.Value > 0)
            {
                var matchExacto = fincas.FirstOrDefault(f => f.Id == fincaId.Value);
                if (matchExacto != null) return matchExacto;
            }

            if (string.IsNullOrWhiteSpace(nombreDetectado)) return null;

            var norm = NormalizarTexto(nombreDetectado);
            if (string.IsNullOrWhiteSpace(norm)) return null;

            // 1. Coincidencia directa exacta o por subcadena de Finca
            var coincidencia = fincas.FirstOrDefault(f => 
                NormalizarTexto(f.Nombre) == norm ||
                NormalizarTexto(f.Nombre).Contains(norm) || 
                norm.Contains(NormalizarTexto(f.Nombre)));

            if (coincidencia != null) return coincidencia;

            // 2. Coincidencia por tokens de palabras clave en el nombre de la Finca
            var tokens = norm.Split(new[] { ' ', '.', ',', '-' }, StringSplitOptions.RemoveEmptyEntries);
            foreach (var token in tokens)
            {
                if (token.Length < 3) continue;
                var matchToken = fincas.FirstOrDefault(f => 
                    NormalizarTexto(f.Nombre).Contains(token));
                if (matchToken != null) return matchToken;
            }

            // 3. Coincidencia por distancia de Levenshtein (tolerancia a errores ortográficos)
            FincaDto? mejorMatch = null;
            int menorDistancia = int.MaxValue;

            foreach (var f in fincas)
            {
                var fNorm = NormalizarTexto(f.Nombre);
                int dist = CalcularDistanciaLevenshtein(norm, fNorm);
                if (dist <= 2 && dist < menorDistancia)
                {
                    menorDistancia = dist;
                    mejorMatch = f;
                }
            }

            if (mejorMatch != null) return mejorMatch;

            return null;
        }

        private int CalcularDistanciaLevenshtein(string s, string t)
        {
            if (string.IsNullOrEmpty(s)) return string.IsNullOrEmpty(t) ? 0 : t.Length;
            if (string.IsNullOrEmpty(t)) return s.Length;

            int n = s.Length;
            int m = t.Length;
            int[,] d = new int[n + 1, m + 1];

            for (int i = 0; i <= n; d[i, 0] = i++) { }
            for (int j = 0; j <= m; d[0, j] = j++) { }

            for (int i = 1; i <= n; i++)
            {
                for (int j = 1; j <= m; j++)
                {
                    int cost = (t[j - 1] == s[i - 1]) ? 0 : 1;
                    d[i, j] = Math.Min(
                        Math.Min(d[i - 1, j] + 1, d[i, j - 1] + 1),
                        d[i - 1, j - 1] + cost);
                }
            }
            return d[n, m];
        }

        private string NormalizarTexto(string txt)
        {
            if (string.IsNullOrWhiteSpace(txt)) return string.Empty;
            var t = txt.ToUpper().Trim();
            t = t.Replace("Á", "A").Replace("É", "E").Replace("Í", "I").Replace("Ó", "O").Replace("Ú", "U");
            t = t.Replace("HERMANOS", "HNOS").Replace("HERMANO", "HNOS").Replace("ERMANOS", "HNOS").Replace("ERMANO", "HNOS");
            t = t.Replace("LOS HNOS", "HNOS").Replace("LOS ERMANOS", "HNOS").Replace("LOS ERMANO", "HNOS");
            t = t.Replace("JEITA", "GEITA").Replace("JITA", "GEITA").Replace("CEITA", "GEITA");
            t = t.Replace("CHIQUINQUIRA", "CHIQUINQUIRA").Replace("BUFALO", "BUFALA");
            return t.Trim();
        }

        public async Task<OcrLactoscanResponseDto> ProcesarTicketLactoscanAsync(string base64Imagen)
        {
            var result = new OcrLactoscanResponseDto { Exito = false };
            var apiKeyEfectiva = await ObtenerApiKeyEfectivaAsync();
            if (string.IsNullOrWhiteSpace(apiKeyEfectiva))
            {
                result.Mensaje = "Gemini API Key no configurada. Puedes configurarla en Sistema > Configuración o ingresar los valores manualmente.";
                return result;
            }

            var cleanBase64 = base64Imagen.Contains(",") ? base64Imagen.Split(',')[1] : base64Imagen;
            var modelEndpoints = new[]
            {
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key={apiKeyEfectiva}",
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key={apiKeyEfectiva}",
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key={apiKeyEfectiva}",
                $"https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key={apiKeyEfectiva}"
            };

            const string prompt = @"Eres un lector OCR de tickets térmicos de analizadores de leche (ej. Lactoscan S50 / Milkotester).
Extrae los valores exactos de la imagen y devuelve ÚNICAMENTE un JSON estricto sin markdown ni explicaciones.
Si un campo no aparece o es ilegible, devuelve null. Usa punto decimal (ej. 4.04, -0.542).
Estructura exacta:
{
  ""horaPrueba"": ""01:48:57"",
  ""fechaDetectada"": ""2026-08-18"",
  ""equipo"": ""Lactoscan S50"",
  ""numeroSerial"": ""048680"",
  ""calibracion"": ""Calibr 1 Vaca"",
  ""tipoLecheDetectado"": ""VACA"",
  ""grasaPct"": 4.04,
  ""sngPct"": 8.05,
  ""densidad"": 26.86,
  ""lactosaPct"": 4.68,
  ""salesPct"": 0.69,
  ""proteinaPct"": 2.94,
  ""solidosTotalesPct"": 12.09,
  ""aguaAdicionadaPct"": 0.00,
  ""temperaturaC"": 12.6,
  ""puntoCongelacion"": -0.542,
  ""ph"": 11.22,
  ""conductividad"": 4.72
}";

            var requestPayload = new
            {
                contents = new[]
                {
                    new
                    {
                        parts = new object[]
                        {
                            new { text = prompt },
                            new { inline_data = new { mime_type = "image/jpeg", data = cleanBase64 } }
                        }
                    }
                }
            };

            foreach (var endpoint in modelEndpoints)
            {
                try
                {
                    using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(30));
                    var jsonContent = new StringContent(JsonSerializer.Serialize(requestPayload), Encoding.UTF8, "application/json");
                    var response = await _httpClient.PostAsync(endpoint, jsonContent, cts.Token);
                    if (!response.IsSuccessStatusCode) continue;

                    var body = await response.Content.ReadAsStringAsync();
                    using var doc = JsonDocument.Parse(body);
                    var text = doc.RootElement
                        .GetProperty("candidates")[0]
                        .GetProperty("content")
                        .GetProperty("parts")[0]
                        .GetProperty("text")
                        .GetString();

                    if (string.IsNullOrWhiteSpace(text)) continue;

                    var cleanJson = text.Trim();
                    if (cleanJson.StartsWith("```"))
                    {
                        var firstBrace = cleanJson.IndexOf('{');
                        var lastBrace = cleanJson.LastIndexOf('}');
                        if (firstBrace >= 0 && lastBrace > firstBrace)
                            cleanJson = cleanJson.Substring(firstBrace, lastBrace - firstBrace + 1);
                    }

                    var parsed = JsonSerializer.Deserialize<OcrLactoscanResponseDto>(cleanJson, new JsonSerializerOptions
                    {
                        PropertyNameCaseInsensitive = true
                    });

                    if (parsed != null)
                    {
                        parsed.Exito = true;
                        parsed.Mensaje = "Ticket Lactoscan leído con IA exitosamente.";
                        return parsed;
                    }
                }
                catch
                {
                    // Intentar siguiente modelo
                }
            }

            result.Mensaje = "No se pudo leer automáticamente el ticket. Verifica la nitidez de la foto o ingresa los valores manualmente.";
            return result;
        }
    }
}
