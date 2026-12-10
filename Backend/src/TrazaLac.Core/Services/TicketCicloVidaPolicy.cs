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

        private static readonly HashSet<string> EstadosCerrados = new(StringComparer.OrdinalIgnoreCase)
        {
            "FINALIZADO", "CUADRADO", "CERRADO", "ANULADO", "ELIMINADO"
        };

        public static bool EsEstadoCerrado(string? estado)
        {
            return !string.IsNullOrWhiteSpace(estado) && EstadosCerrados.Contains(estado.Trim());
        }

        public static bool EsTicketCerrado(int procesoActualId, string? estado)
        {
            return procesoActualId >= ProcesoFinalizado || EsEstadoCerrado(estado);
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
