using System.Collections.Generic;
using TrazaLac.Core.Services;
using Xunit;

namespace TrazaLac.Tests
{
    public class TicketCicloVidaTests
    {
        [Fact]
        public void EsTicketCerrado_DetectaProceso4YEstadosFinales()
        {
            Assert.True(TicketCicloVidaPolicy.EsTicketCerrado(4, "EN_RUTA"));
            Assert.True(TicketCicloVidaPolicy.EsTicketCerrado(1, "FINALIZADO"));
            Assert.True(TicketCicloVidaPolicy.EsTicketCerrado(2, "CUADRADO"));
            Assert.False(TicketCicloVidaPolicy.EsTicketCerrado(1, "ABIERTO"));
            Assert.False(TicketCicloVidaPolicy.EsTicketCerrado(2, "EN_RECEPTORIA"));
        }

        [Fact]
        public void EsTransicionValida_SoloPermiteAvanceDelCicloDeVida()
        {
            Assert.True(TicketCicloVidaPolicy.EsTransicionValida(1, 2));
            Assert.True(TicketCicloVidaPolicy.EsTransicionValida(1, 3));
            Assert.True(TicketCicloVidaPolicy.EsTransicionValida(2, 4));
            Assert.True(TicketCicloVidaPolicy.EsTransicionValida(3, 4));
            Assert.False(TicketCicloVidaPolicy.EsTransicionValida(4, 1));
            Assert.False(TicketCicloVidaPolicy.EsTransicionValida(3, 2));
        }

        [Fact]
        public void DetectarIdsDuplicadosExactos_ConservaRegistroMasAntiguoYMarcaSobrantes()
        {
            var paradas = new List<(long Id, int FincaId, decimal Litros, string? TipoLeche, bool EsAcida)>
            {
                (101, 5, 450m, "VACA", false),
                (105, 5, 450m, "vaca", false), // duplicado exacto
                (109, 5, 450m, null, false),   // duplicado exacto (null -> VACA)
                (110, 5, 450m, "BUFALA", false), // distinto tipo de leche -> conservar
                (112, 5, 450m, "VACA", true)     // ácida -> conservar
            };

            var duplicados = TicketCicloVidaPolicy.DetectarIdsDuplicadosExactos(paradas);

            Assert.Equal(2, duplicados.Count);
            Assert.Contains(105L, duplicados);
            Assert.Contains(109L, duplicados);
            Assert.DoesNotContain(101L, duplicados);
        }

        [Fact]
        public void PuedeChoferCrearTicketNormal_PermiteHastaDosAbiertosSimultaneos()
        {
            Assert.Equal(2, TicketCicloVidaPolicy.MaxTicketsNormalesAbiertosPorChoferPorDia);
            Assert.True(TicketCicloVidaPolicy.PuedeChoferCrearTicketNormal(0));
            Assert.True(TicketCicloVidaPolicy.PuedeChoferCrearTicketNormal(1));
            Assert.False(TicketCicloVidaPolicy.PuedeChoferCrearTicketNormal(2));
            Assert.False(TicketCicloVidaPolicy.PuedeChoferCrearTicketNormal(3));
        }

        [Fact]
        public void EsTicketAbiertoEnRuta_DistingueAbiertoVsEnviadoOCerrado()
        {
            Assert.True(TicketCicloVidaPolicy.EsTicketAbiertoEnRuta(1, "ABIERTO"));
            Assert.True(TicketCicloVidaPolicy.EsTicketAbiertoEnRuta(1, "EN RUTA"));
            Assert.True(TicketCicloVidaPolicy.EsTicketAbiertoEnRuta(1, "PENDIENTE"));
            Assert.False(TicketCicloVidaPolicy.EsTicketAbiertoEnRuta(2, "EN_RECEPTORIA"));
            Assert.False(TicketCicloVidaPolicy.EsTicketAbiertoEnRuta(1, "EN_RECEPTORIA"));
            Assert.False(TicketCicloVidaPolicy.EsTicketAbiertoEnRuta(1, "POR VERIFICACIÓN"));
            Assert.False(TicketCicloVidaPolicy.EsTicketAbiertoEnRuta(3, "CAMINO A COMPAÑIA"));
            Assert.False(TicketCicloVidaPolicy.EsTicketAbiertoEnRuta(4, "FINALIZADO"));
            Assert.False(TicketCicloVidaPolicy.EsTicketAbiertoEnRuta(1, "CERRADO"));
            Assert.False(TicketCicloVidaPolicy.EsTicketAbiertoEnRuta(1, "ANULADO"));
        }

        [Fact]
        public void ExisteDuplicadoDiarioFincaLitros_PermiteMismaFincaDistintosLitrosYBloqueaMismosLitrosMismoDia()
        {
            var hoy = new System.DateTime(2026, 12, 18);
            var ayer = hoy.AddDays(-1);
            var existentes = new List<(long Id, int FincaId, System.DateTime Fecha, decimal Litros, string? TipoLeche, bool EsAcida, string? EstadoTicket)>
            {
                (1001, 10, hoy, 350m, "VACA", false, "EN_RECEPTORIA"),
                (1002, 10, ayer, 280m, "VACA", false, "FINALIZADO"),
                (1003, 10, hoy, 400m, "VACA", false, "ANULADO")
            };

            // Mañana 350 L -> Tarde 280 L misma finca mismo día: PERMITIDO
            Assert.False(TicketCicloVidaPolicy.ExisteDuplicadoDiarioFincaLitros(existentes, 10, hoy, 280m, "VACA", false));

            // Mañana 350 L -> Tarde 350 L misma finca, mismo tipo y misma acidez el mismo día: BLOQUEADO
            Assert.True(TicketCicloVidaPolicy.ExisteDuplicadoDiarioFincaLitros(existentes, 10, hoy, 350m, "VACA", false));
            Assert.True(TicketCicloVidaPolicy.ExisteDuplicadoDiarioFincaLitros(existentes, 10, hoy, 350m, "vaca", false));

            // Mismos litros pero distinto tipo de leche (Búfala) o distinta acidez (Ácida): PERMITIDO
            Assert.False(TicketCicloVidaPolicy.ExisteDuplicadoDiarioFincaLitros(existentes, 10, hoy, 350m, "BUFALA", false));
            Assert.False(TicketCicloVidaPolicy.ExisteDuplicadoDiarioFincaLitros(existentes, 10, hoy, 350m, "VACA", true));

            // Ticket ANULADO no bloquea
            Assert.False(TicketCicloVidaPolicy.ExisteDuplicadoDiarioFincaLitros(existentes, 10, hoy, 400m, "VACA", false));

            // Editar el mismo registro (excluirRutaId = 1001) no choca consigo mismo
            Assert.False(TicketCicloVidaPolicy.ExisteDuplicadoDiarioFincaLitros(existentes, 10, hoy, 350m, "VACA", false, excluirRutaId: 1001));
        }
    }
}
