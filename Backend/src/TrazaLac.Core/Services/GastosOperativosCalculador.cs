using System;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace TrazaLac.Core.Services
{
    public record CalculoMontoGastoResult(
        decimal MontoOriginal,
        string MonedaOriginal,
        decimal TasaBcvAplicada,
        decimal MontoUSD,
        decimal MontoBs
    );

    public record EvaluacionLimiteDiarioResult(
        string EstadoSugerido,
        bool ExcedeLimite,
        bool AlertaPreventiva,
        decimal AcumuladoDespuesUSD,
        decimal PorcentajeConsumo
    );

    public static class GastosOperativosCalculador
    {
        /// <summary>
        /// Calcula MontoUSD y MontoBs respetando la regla acordada:
        /// 1) Prioridad al monto en USD escrito explícitamente por el usuario (aun cuando la factura esté en Bs).
        /// 2) Si solo viene en Bs, convierte automáticamente a USD con la Tasa BCV del día.
        /// 3) Si viene en USD, calcula su equivalente en Bs con la Tasa BCV del día.
        /// </summary>
        public static CalculoMontoGastoResult CalcularMontos(
            decimal montoOriginal,
            string? monedaOriginal,
            decimal? montoUsdUsuario,
            decimal tasaBcv)
        {
            var tasaEfectiva = tasaBcv > 0 ? Math.Round(tasaBcv, 4) : 1m;
            var monedaNorm = NormalizarMoneda(monedaOriginal);
            var origSafe = Math.Max(0m, Math.Round(montoOriginal, 2));

            // Regla prioritaria: el usuario escribió explícitamente el valor en USD
            if (montoUsdUsuario.HasValue && montoUsdUsuario.Value > 0)
            {
                var usd = Math.Round(montoUsdUsuario.Value, 2);
                var bs = monedaNorm == "BS" && origSafe > 0
                    ? origSafe
                    : Math.Round(usd * tasaEfectiva, 2);

                return new CalculoMontoGastoResult(
                    MontoOriginal: origSafe > 0 ? origSafe : usd,
                    MonedaOriginal: monedaNorm == "BS" && origSafe > 0 ? "BS" : "USD",
                    TasaBcvAplicada: tasaEfectiva,
                    MontoUSD: usd,
                    MontoBs: bs
                );
            }

            if (monedaNorm == "BS")
            {
                var bs = origSafe;
                var usd = tasaEfectiva > 0 ? Math.Round(bs / tasaEfectiva, 2) : 0m;
                return new CalculoMontoGastoResult(
                    MontoOriginal: bs,
                    MonedaOriginal: "BS",
                    TasaBcvAplicada: tasaEfectiva,
                    MontoUSD: usd,
                    MontoBs: bs
                );
            }
            else
            {
                var usd = origSafe;
                var bs = Math.Round(usd * tasaEfectiva, 2);
                return new CalculoMontoGastoResult(
                    MontoOriginal: usd,
                    MonedaOriginal: "USD",
                    TasaBcvAplicada: tasaEfectiva,
                    MontoUSD: usd,
                    MontoBs: bs
                );
            }
        }

        public static string NormalizarMoneda(string? moneda)
        {
            if (string.IsNullOrWhiteSpace(moneda)) return "USD";
            var m = moneda.Trim().ToUpperInvariant();
            if (m is "BS" or "VES" or "BSF" or "BSS" or "BOLIVARES" or "BOLÍVARES" or "BS.")
                return "BS";
            return "USD";
        }

        /// <summary>
        /// Evalúa el impacto del nuevo gasto contra el límite diario del grupo y determina estado y alertas.
        /// </summary>
        public static EvaluacionLimiteDiarioResult EvaluarLimiteDiario(
            decimal acumuladoHoyUsd,
            decimal nuevoGastoUsd,
            decimal limiteDiarioUsd,
            int alertaPorcentaje,
            string? accionExceso,
            decimal? confianzaIa = null)
        {
            var acumuladoDespues = Math.Round(Math.Max(0m, acumuladoHoyUsd) + Math.Max(0m, nuevoGastoUsd), 2);
            var porcentaje = limiteDiarioUsd > 0
                ? Math.Round((acumuladoDespues / limiteDiarioUsd) * 100m, 1)
                : 0m;

            // Baja confianza de IA siempre requiere revisión (cero invención de datos)
            if (confianzaIa.HasValue && confianzaIa.Value > 0 && confianzaIa.Value < 0.75m)
            {
                return new EvaluacionLimiteDiarioResult(
                    EstadoSugerido: "PENDIENTE_REVISION",
                    ExcedeLimite: limiteDiarioUsd > 0 && acumuladoDespues > limiteDiarioUsd,
                    AlertaPreventiva: false,
                    AcumuladoDespuesUSD: acumuladoDespues,
                    PorcentajeConsumo: porcentaje
                );
            }

            if (limiteDiarioUsd <= 0)
            {
                return new EvaluacionLimiteDiarioResult(
                    EstadoSugerido: "APROBADO",
                    ExcedeLimite: false,
                    AlertaPreventiva: false,
                    AcumuladoDespuesUSD: acumuladoDespues,
                    PorcentajeConsumo: 0m
                );
            }

            if (acumuladoDespues > limiteDiarioUsd)
            {
                var accion = (accionExceso ?? "ALERTA_ADMIN").Trim().ToUpperInvariant();
                var estado = accion == "PENDIENTE_APROBACION" ? "PENDIENTE_REVISION" : "EXCEDE_LIMITE";
                return new EvaluacionLimiteDiarioResult(
                    EstadoSugerido: estado,
                    ExcedeLimite: true,
                    AlertaPreventiva: false,
                    AcumuladoDespuesUSD: acumuladoDespues,
                    PorcentajeConsumo: porcentaje
                );
            }

            var pctAlerta = alertaPorcentaje > 0 ? alertaPorcentaje : 80;
            var disparaPreventiva = porcentaje >= pctAlerta;

            return new EvaluacionLimiteDiarioResult(
                EstadoSugerido: "APROBADO",
                ExcedeLimite: false,
                AlertaPreventiva: disparaPreventiva,
                AcumuladoDespuesUSD: acumuladoDespues,
                PorcentajeConsumo: porcentaje
            );
        }

        public static string CalcularSha256Hex(byte[] bytes)
        {
            if (bytes == null || bytes.Length == 0) return string.Empty;
            var hash = SHA256.HashData(bytes);
            return Convert.ToHexString(hash).ToLowerInvariant();
        }

        public static string CalcularTextoHash(string? texto)
        {
            if (string.IsNullOrWhiteSpace(texto)) return string.Empty;
            var normalizado = Regex.Replace(texto.Trim().ToLowerInvariant(), @"\s+", " ");
            return CalcularSha256Hex(Encoding.UTF8.GetBytes(normalizado));
        }

        public static string SanitizarInstanceName(string empresaCodigo)
        {
            var limpio = Regex.Replace((empresaCodigo ?? "empresa").Trim().ToLowerInvariant(), @"[^a-z0-9_]", "_");
            if (string.IsNullOrWhiteSpace(limpio)) limpio = "empresa";
            return $"trazalac_{limpio}";
        }

        public static string LimpiarTelefonoDigitos(string? telefono)
        {
            if (string.IsNullOrWhiteSpace(telefono)) return string.Empty;
            return Regex.Replace(telefono, @"[^\d]", string.Empty);
        }
    }
}
