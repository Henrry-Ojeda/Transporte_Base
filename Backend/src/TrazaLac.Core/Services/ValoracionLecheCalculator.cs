using System;

namespace TrazaLac.Core.Services
{
    /// <summary>
    /// Motor puro único (in-process) de valoración de leche y reglas financieras por finca:
    /// - Precios por tipo de leche (Vaca / Búfala / Ácida)
    /// - Servicio dual Ruta + Transporte separado (sin duplicar litros físicos)
    /// - Regla de abonos/deducciones (siempre aplican a Vaca / Todos, nunca a Búfala)
    /// </summary>
    public static class ValoracionLecheCalculator
    {
        public static bool EsLecheBufala(bool esAcida, string? tipoLeche)
        {
            return !esAcida && !string.IsNullOrWhiteSpace(tipoLeche) &&
                   tipoLeche.Trim().ToUpperInvariant().Contains("BUFAL");
        }

        public static string NormalizarTipoLechePago(string? tipoLeche)
        {
            var t = (tipoLeche ?? string.Empty).Trim().ToUpperInvariant();
            return t is "VACA" or "BUFALA" or "AMBOS" ? t : "TODOS";
        }

        public static bool CoincideTipoLeche(bool esAcida, string? tipoLeche, string tipoFiltro)
        {
            var filtro = NormalizarTipoLechePago(tipoFiltro);
            if (filtro == "TODOS" || filtro == "AMBOS") return true;
            bool esBufala = EsLecheBufala(esAcida, tipoLeche);
            return filtro == "BUFALA" ? esBufala : !esBufala;
        }

        /// <summary>
        /// Regla de negocio: los adelantos/abonos y otras deducciones aplican siempre a VACA (o pago clásico TODOS),
        /// nunca a pagos exclusivos de BÚFALA.
        /// </summary>
        public static bool AplicaAdelantosYDeducciones(string tipoLechePago)
        {
            var norm = NormalizarTipoLechePago(tipoLechePago);
            return norm == "TODOS" || norm == "VACA";
        }

        public static decimal ResolverPrecioRutaUSD(
            string? tipoLeche,
            bool esAcida,
            decimal precioAplicado,
            decimal precioCatalogoRuta,
            decimal precioCatalogoBufala,
            decimal precioCatalogoAcida)
        {
            if (esAcida)
            {
                if (precioCatalogoAcida > 0m) return precioCatalogoAcida;
                if (precioAplicado > 0m) return precioAplicado;
                return 0m;
            }

            if (EsLecheBufala(false, tipoLeche))
            {
                if (precioAplicado > 0m) return precioAplicado;
                return precioCatalogoBufala > 0m ? precioCatalogoBufala : 0m;
            }

            if (precioAplicado > 0m) return precioAplicado;
            return precioCatalogoRuta > 0m ? precioCatalogoRuta : 0m;
        }

        public static decimal ResolverPrecioTransporteUSD(
            bool esDual,
            decimal precioCatalogoTransp,
            decimal precioCatalogoRuta,
            decimal precioAplicado,
            decimal? precioTransporteOverride = null)
        {
            if (precioTransporteOverride.HasValue && precioTransporteOverride.Value >= 0m)
                return precioTransporteOverride.Value;

            if (precioCatalogoTransp > 0m)
                return precioCatalogoTransp;

            if (!esDual && precioCatalogoRuta > 0m)
                return precioCatalogoRuta;

            return precioAplicado > 0m ? precioAplicado : 0m;
        }

        public static decimal CalcularMontoUSD(decimal litros, decimal precioUSD)
        {
            if (litros <= 0m || precioUSD <= 0m) return 0m;
            return Math.Round(litros * precioUSD, 2);
        }

        public static decimal CalcularMontoBs(decimal montoUSD, decimal tasaBcv)
        {
            if (montoUSD <= 0m || tasaBcv <= 0m) return 0m;
            return Math.Round(montoUSD * tasaBcv, 2);
        }

        public static (decimal TotalTransporteUSD, decimal TotalTransporteBs) CalcularServicioTransporteSeparado(
            bool trabajaAmbosServicios,
            decimal totalLitros,
            decimal precioTransporteLitroUSD,
            decimal tasaBcv)
        {
            if (!trabajaAmbosServicios || totalLitros <= 0m || precioTransporteLitroUSD <= 0m)
                return (0m, 0m);

            var usd = CalcularMontoUSD(totalLitros, precioTransporteLitroUSD);
            var bs = CalcularMontoBs(usd, tasaBcv);
            return (usd, bs);
        }
    }
}
