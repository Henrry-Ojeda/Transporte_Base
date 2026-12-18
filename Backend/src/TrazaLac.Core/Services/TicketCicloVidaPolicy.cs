using System;
using System.Collections.Generic;
using System.Linq;

namespace TrazaLac.Core.Services
{
    /// <summary>
    /// Módulo profundo puro (in-process) de ciclo de vida del ticket, transiciones válidas
    /// e idempotencia / anti-duplicados de sincronización offline.
    /// </summary>
    public static class TicketCicloVidaPolicy
    {
        public const int ProcesoEnRuta = 1;
        public const int ProcesoEnReceptoria = 2;
        public const int ProcesoEnCompania = 3;
        public const int ProcesoFinalizado = 4;

        /// <summary>
        /// Máximo de tickets normales (no devueltos por Receptoría) en estado ABIERTO
        /// que un mismo chofer puede mantener simultáneamente en la misma fecha operativa.
        /// Los tickets devueltos desde Receptoría para corrección no cuentan en este límite.
        /// </summary>
        public const int MaxTicketsNormalesAbiertosPorChoferPorDia = 2;

        private static readonly HashSet<string> EstadosCerrados = new(StringComparer.OrdinalIgnoreCase)
        {
            "FINALIZADO", "CUADRADO", "CERRADO", "ANULADO", "ELIMINADO"
        };

        private static readonly HashSet<string> EstadosNoAbiertosEnRuta = new(StringComparer.OrdinalIgnoreCase)
        {
            "FINALIZADO", "CUADRADO", "CERRADO", "ANULADO", "ELIMINADO",
            "EN_RECEPTORIA", "EN RECEPTORIA", "EN RECEPTORÍA", "RECEPCIONADO", "RECIBIDO",
            "ENTREGADO", "CAMINO A COMPAÑIA", "CAMINO A COMPANIA", "POR VERIFICACIÓN", "POR VERIFICACION"
        };

        public static bool EsEstadoCerrado(string? estado)
        {
            return !string.IsNullOrWhiteSpace(estado) && EstadosCerrados.Contains(estado.Trim());
        }

        public static bool EsTicketCerrado(int procesoActualId, string? estado)
        {
            return procesoActualId >= ProcesoFinalizado || EsEstadoCerrado(estado);
        }

        /// <summary>
        /// Devuelve true únicamente mientras el ticket sigue ABIERTO en ruta (sin enviar a Receptoría/Compañía ni cerrado).
        /// </summary>
        public static bool EsTicketAbiertoEnRuta(int? procesoActualId, string? estado)
        {
            var proc = procesoActualId ?? ProcesoEnRuta;
            if (proc >= ProcesoEnReceptoria) return false;
            var est = (estado ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(est)) return true;
            if (EstadosNoAbiertosEnRuta.Contains(est)) return false;
            if (est.Contains("RECEPT", StringComparison.OrdinalIgnoreCase)) return false;
            return true;
        }

        /// <summary>
        /// Valida si un chofer puede abrir un nuevo ticket normal hoy (máximo 2 normales abiertos simultáneos;
        /// los tickets devueltos por Receptoría para corrección NO cuentan en este límite).
        /// </summary>
        public static bool PuedeChoferCrearTicketNormal(int cantidadNormalesAbiertosHoy)
        {
            return cantidadNormalesAbiertosHoy < MaxTicketsNormalesAbiertosPorChoferPorDia;
        }

        /// <summary>
        /// Regla diaria anti-duplicados:
        /// Una finca puede ser recolectada varias veces el mismo día (ej. mañana y tarde, en el mismo u otro ticket/chofer),
        /// pero NUNCA con los mismos litros exactos, mismo tipo de leche y misma acidez el mismo día.
        /// </summary>
        public static bool ExisteDuplicadoDiarioFincaLitros(
            IEnumerable<(long Id, int FincaId, DateTime Fecha, decimal Litros, string? TipoLeche, bool EsAcida, string? EstadoTicket)> registrosExistentes,
            int fincaId,
            DateTime fecha,
            decimal litros,
            string? tipoLeche,
            bool esAcida,
            long? excluirRutaId = null)
        {
            if (fincaId <= 0 || litros <= 0 || registrosExistentes == null) return false;
            var claveNueva = NormalizarClaveDuplicado(fincaId, litros, tipoLeche, esAcida);
            var fechaTarget = fecha.Date;

            foreach (var r in registrosExistentes)
            {
                if (excluirRutaId.HasValue && excluirRutaId.Value > 0 && r.Id == excluirRutaId.Value) continue;
                if (r.Litros <= 0) continue;
                if (r.Fecha.Date != fechaTarget) continue;
                var est = (r.EstadoTicket ?? string.Empty).Trim();
                if (est.Equals("ANULADO", StringComparison.OrdinalIgnoreCase) || est.Equals("ELIMINADO", StringComparison.OrdinalIgnoreCase))
                    continue;

                if (string.Equals(NormalizarClaveDuplicado(r.FincaId, r.Litros, r.TipoLeche, r.EsAcida), claveNueva, StringComparison.Ordinal))
                    return true;
            }
            return false;
        }

        public static bool PuedeRecibirParadasOffline(int procesoActualId, string? estado)
        {
            return !EsTicketCerrado(procesoActualId, estado);
        }

        public static bool EsTransicionValida(int procesoOrigen, int procesoDestino)
        {
            if (procesoOrigen == procesoDestino) return true;
            return (procesoOrigen, procesoDestino) switch
            {
                (ProcesoEnRuta, ProcesoEnReceptoria) => true,
                (ProcesoEnRuta, ProcesoEnCompania) => true,
                (ProcesoEnRuta, ProcesoFinalizado) => true,
                (ProcesoEnReceptoria, ProcesoEnCompania) => true,
                (ProcesoEnReceptoria, ProcesoFinalizado) => true,
                (ProcesoEnCompania, ProcesoFinalizado) => true,
                _ => false
            };
        }

        public static string NormalizarClaveDuplicado(int fincaId, decimal litros, string? tipoLeche, bool esAcida)
        {
            var tipo = string.IsNullOrWhiteSpace(tipoLeche) ? "VACA" : tipoLeche.Trim().ToUpperInvariant();
            return $"{fincaId}|{Math.Round(litros, 2):0.00}|{tipo}|{(esAcida ? 1 : 0)}";
        }

        /// <summary>
        /// Devuelve los IDs sobrantes (duplicados exactos) conservando siempre el registro más antiguo (menor Id).
        /// </summary>
        public static List<long> DetectarIdsDuplicadosExactos(
            IEnumerable<(long Id, int FincaId, decimal Litros, string? TipoLeche, bool EsAcida)> paradas)
        {
            return (paradas ?? Enumerable.Empty<(long, int, decimal, string?, bool)>())
                .GroupBy(p => NormalizarClaveDuplicado(p.FincaId, p.Litros, p.TipoLeche, p.EsAcida))
                .SelectMany(g => g.OrderBy(x => x.Id).Skip(1).Select(x => x.Id))
                .ToList();
        }
    }
}
