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
    }
}
