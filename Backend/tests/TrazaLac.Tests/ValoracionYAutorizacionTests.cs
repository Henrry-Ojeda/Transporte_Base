using System.Collections.Generic;
using TrazaLac.Core.Services;
using TrazaLac.Infrastructure.Security;
using Xunit;

namespace TrazaLac.Tests
{
    public class ValoracionYAutorizacionTests
    {
        [Fact]
        public void ResolverPrecioRutaUSD_RespetaPrioridadAcidaBufalaYVaca()
        {
            Assert.Equal(0.40m, ValoracionLecheCalculator.ResolverPrecioRutaUSD("VACA", true, 0.80m, 0.80m, 1.02m, 0.40m));
            Assert.Equal(1.02m, ValoracionLecheCalculator.ResolverPrecioRutaUSD("BUFALA", false, 0m, 0.80m, 1.02m, 0.40m));
            Assert.Equal(1.05m, ValoracionLecheCalculator.ResolverPrecioRutaUSD("BUFALA", false, 1.05m, 0.80m, 1.02m, 0.40m));
            Assert.Equal(0.84m, ValoracionLecheCalculator.ResolverPrecioRutaUSD("VACA", false, 0m, 0.84m, 1.02m, 0.40m));
        }

        [Fact]
        public void CalcularServicioTransporteSeparado_SoloCalculaCuandoEsDual()
        {
            var (usdDual, bsDual) = ValoracionLecheCalculator.CalcularServicioTransporteSeparado(true, 1000m, 0.10m, 900m);
            Assert.Equal(100.00m, usdDual);
            Assert.Equal(90000.00m, bsDual);

            var (usdNoDual, bsNoDual) = ValoracionLecheCalculator.CalcularServicioTransporteSeparado(false, 1000m, 0.10m, 900m);
            Assert.Equal(0m, usdNoDual);
            Assert.Equal(0m, bsNoDual);
        }

        [Fact]
        public void AplicaAdelantosYDeducciones_SiempreAplicaAVacaNuncaABufala()
        {
            Assert.True(ValoracionLecheCalculator.AplicaAdelantosYDeducciones("VACA"));
            Assert.True(ValoracionLecheCalculator.AplicaAdelantosYDeducciones("TODOS"));
            Assert.True(ValoracionLecheCalculator.AplicaAdelantosYDeducciones(""));
            Assert.False(ValoracionLecheCalculator.AplicaAdelantosYDeducciones("BUFALA"));
        }

        [Fact]
        public void CoincideTipoLeche_SeparaCorrectamenteVacaAcidaYBufala()
        {
            Assert.True(ValoracionLecheCalculator.CoincideTipoLeche(false, "VACA", "VACA"));
            Assert.True(ValoracionLecheCalculator.CoincideTipoLeche(true, "VACA", "VACA"));
            Assert.False(ValoracionLecheCalculator.CoincideTipoLeche(false, "BUFALA", "VACA"));
            Assert.True(ValoracionLecheCalculator.CoincideTipoLeche(false, "BUFALA", "BUFALA"));
            Assert.False(ValoracionLecheCalculator.CoincideTipoLeche(true, "BUFALA", "BUFALA"));
        }

        [Fact]
        public void EvaluarPermisosEfectivos_InterceptaRbacConModulosSaasInProcess()
        {
            var permisosUsuario = new List<(string, string)>
            {
                ("BUFALA_VER", "TRAZABILIDAD_BUFALA"),
                ("LIQUIDACIONES_VER", "LIQUIDACIONES")
            };

            // Admin siempre pasa
            Assert.True(AutorizacionPermisosService.EvaluarPermisosEfectivos("ADMIN", new List<(string, string)>(), new[] { "CUALQUIERA" }, new[] { "MOD_RUTAS" }));

            // Usuario con permiso pero módulo SaaS deshabilitado -> denegado
            Assert.False(AutorizacionPermisosService.EvaluarPermisosEfectivos("OPERADOR", permisosUsuario, new[] { "BUFALA_VER" }, new[] { "MOD_LIQUIDACIONES" }));

            // Usuario con permiso y módulo SaaS habilitado -> autorizado
            Assert.True(AutorizacionPermisosService.EvaluarPermisosEfectivos("OPERADOR", permisosUsuario, new[] { "BUFALA_VER" }, new[] { "MOD_BUFALA" }));

            // Permiso ADMIN_TOTAL siempre autoriza
            Assert.True(AutorizacionPermisosService.EvaluarPermisosEfectivos("OPERADOR", new[] { ("ADMIN_TOTAL", "SISTEMA") }, new[] { "OTRO_PERMISO" }, new[] { "MOD_RUTAS" }));
        }
    }
}
