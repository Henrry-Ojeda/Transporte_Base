using System;

namespace TrazaLac.Core.Services
{
    /// <summary>
    /// Motor puro único para calendario operativo personalizado por compañía (DiaAperturaSemana)
    /// y cálculo de precio efectivo por tipo de leche (VACA / BUFALA / ACIDA + override por despacho).
    /// </summary>
    public static class CalendarioYPreciosCompaniaCalculator
    {
        public static int CalcularOffsetDiasSemana(string? diaAperturaSemana)
        {
            var dia = (diaAperturaSemana ?? "Martes").Trim().ToUpperInvariant()
                .Replace("Á", "A")
                .Replace("É", "E")
                .Replace("Í", "I")
                .Replace("Ó", "O")
                .Replace("Ú", "U");

            return dia switch
            {
                "LUNES" => -1,
                "DOMINGO" => -2,
                "SABADO" => -3,
                "MIERCOLES" => 1,
                "JUEVES" => 2,
                "VIERNES" => 3,
                _ => 0 // Martes por defecto
            };
        }

        public static string FormatearSemanaCodigoCompania(
            string? codigoBase,
            DateTime? fechaInicio,
            DateTime? fechaFin,
            int offsetDias)
        {
            if (offsetDias == 0 || !fechaInicio.HasValue || !fechaFin.HasValue)
                return string.IsNullOrWhiteSpace(codigoBase) ? "Sin Semana" : codigoBase;

            var baseName = string.IsNullOrWhiteSpace(codigoBase) ? "Semana" : codigoBase;
            var idxParen = baseName.IndexOf('(');
            var prefijo = (idxParen > 0 ? baseName.Substring(0, idxParen) : baseName).Trim();
            return $"{prefijo} ({fechaInicio.Value:yyyy-MM-dd} al {fechaFin.Value:yyyy-MM-dd})";
        }

        public static decimal CalcularPrecioEfectivoUSD(
            string? tipoLeche,
            decimal? precioOverride,
            decimal precioVaca,
            decimal precioBufala,
            decimal precioAcida)
        {
            if (precioOverride.HasValue && precioOverride.Value > 0m)
                return precioOverride.Value;

            var tipo = (tipoLeche ?? "VACA").Trim().ToUpperInvariant();
            if (tipo == "BUFALA" && precioBufala > 0m)
                return precioBufala;
            if (tipo == "ACIDA" && precioAcida > 0m)
                return precioAcida;

            return Math.Max(0m, precioVaca);
        }

        public static decimal CalcularMontoDespachoUSD(
            decimal litros,
            string? tipoLeche,
            decimal? precioOverride,
            decimal precioVaca,
            decimal precioBufala,
            decimal precioAcida)
        {
            if (litros <= 0m) return 0m;
            var precio = CalcularPrecioEfectivoUSD(tipoLeche, precioOverride, precioVaca, precioBufala, precioAcida);
            return Math.Round(litros * precio, 2, MidpointRounding.AwayFromZero);
        }

        public static decimal CalcularSaldoPendienteUSD(decimal totalFacturadoUSD, decimal totalAbonadoUSD)
        {
            return Math.Round(totalFacturadoUSD - totalAbonadoUSD, 2, MidpointRounding.AwayFromZero);
        }

        /// <summary>
        /// Fragmento SQL único para CROSS APPLY compOffset (elimina duplicación en múltiples consultas).
        /// </summary>
        public static string SqlCrossApplyOffsetSemana(string companiaAlias = "c") => $@"
            CROSS APPLY (
                SELECT CASE 
                    WHEN UPPER(LTRIM(RTRIM(ISNULL({companiaAlias}.DiaAperturaSemana, 'Martes')))) = 'LUNES' THEN -1
                    WHEN UPPER(LTRIM(RTRIM(ISNULL({companiaAlias}.DiaAperturaSemana, 'Martes')))) = 'DOMINGO' THEN -2
                    WHEN UPPER(LTRIM(RTRIM(ISNULL({companiaAlias}.DiaAperturaSemana, 'Martes')))) IN ('SABADO', 'SÁBADO') THEN -3
                    WHEN UPPER(LTRIM(RTRIM(ISNULL({companiaAlias}.DiaAperturaSemana, 'Martes')))) IN ('MIERCOLES', 'MIÉRCOLES') THEN 1
                    WHEN UPPER(LTRIM(RTRIM(ISNULL({companiaAlias}.DiaAperturaSemana, 'Martes')))) = 'JUEVES' THEN 2
                    WHEN UPPER(LTRIM(RTRIM(ISNULL({companiaAlias}.DiaAperturaSemana, 'Martes')))) = 'VIERNES' THEN 3
                    ELSE 0
                END AS DiasOffset
            ) compOffset";

        /// <summary>
        /// Expresión SQL única para resolver el precio efectivo USD/L de un despacho.
        /// </summary>
        public static string SqlExprPrecioEfectivoUSD(string despachoAlias = "cc", string companiaAlias = "c") => $@"
            COALESCE(
                NULLIF({despachoAlias}.PrecioLitroUSD, 0),
                CASE 
                    WHEN UPPER(ISNULL({despachoAlias}.TipoLeche, 'VACA')) = 'BUFALA' AND ISNULL({companiaAlias}.PrecioBufalaLitroUSD, 0) > 0 
                        THEN {companiaAlias}.PrecioBufalaLitroUSD
                    WHEN UPPER(ISNULL({despachoAlias}.TipoLeche, 'VACA')) = 'ACIDA' AND ISNULL({companiaAlias}.PrecioAcidaLitroUSD, 0) > 0 
                        THEN {companiaAlias}.PrecioAcidaLitroUSD
                    ELSE ISNULL({companiaAlias}.PrecioCompraLitroUSD, 0)
                END
            )";
    }
}
