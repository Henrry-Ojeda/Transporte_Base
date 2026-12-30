using System;
using System.Text;
using TrazaLac.Core.Services;
using Xunit;

namespace TrazaLac.Tests
{
    public class GastosOperativosCalculadorTests
    {
        [Fact]
        public void CalcularMontos_FacturaEnBsConUsdEscritoPorUsuario_PriorizaUsdDelUsuario()
        {
            // Factura dice 14.000 Bs, pero el usuario escribió "$15" en el pie de foto
            var res = GastosOperativosCalculador.CalcularMontos(
                montoOriginal: 14000m,
                monedaOriginal: "BS",
                montoUsdUsuario: 15m,
                tasaBcv: 936.35m);

            Assert.Equal(15.00m, res.MontoUSD);
            Assert.Equal(14000.00m, res.MontoBs);
            Assert.Equal("BS", res.MonedaOriginal);
            Assert.Equal(936.35m, res.TasaBcvAplicada);
        }

        [Fact]
        public void CalcularMontos_SoloBsSinUsdUsuario_ConvierteConTasaBcvDelDia()
        {
            var res = GastosOperativosCalculador.CalcularMontos(
                montoOriginal: 9363.50m,
                monedaOriginal: "VES",
                montoUsdUsuario: null,
                tasaBcv: 936.35m);

            Assert.Equal(10.00m, res.MontoUSD);
            Assert.Equal(9363.50m, res.MontoBs);
            Assert.Equal("BS", res.MonedaOriginal);
        }

        [Fact]
        public void CalcularMontos_SoloUsd_CalculaEquivalenteEnBs()
        {
            var res = GastosOperativosCalculador.CalcularMontos(
                montoOriginal: 20m,
                monedaOriginal: "USD",
                montoUsdUsuario: null,
                tasaBcv: 900m);

            Assert.Equal(20.00m, res.MontoUSD);
            Assert.Equal(18000.00m, res.MontoBs);
            Assert.Equal("USD", res.MonedaOriginal);
        }

        [Fact]
        public void EvaluarLimiteDiario_DentroDelLimiteSinAlerta_Aprueba()
        {
            var eval = GastosOperativosCalculador.EvaluarLimiteDiario(
                acumuladoHoyUsd: 10m,
                nuevoGastoUsd: 15m,
                limiteDiarioUsd: 50m,
                alertaPorcentaje: 80,
                accionExceso: "ALERTA_ADMIN",
                confianzaIa: 0.95m);

            Assert.Equal("APROBADO", eval.EstadoSugerido);
            Assert.False(eval.ExcedeLimite);
            Assert.False(eval.AlertaPreventiva);
            Assert.Equal(25m, eval.AcumuladoDespuesUSD);
            Assert.Equal(50m, eval.PorcentajeConsumo);
        }

        [Fact]
        public void EvaluarLimiteDiario_Alcanza80Porciento_DisparaAlertaPreventiva()
        {
            var eval = GastosOperativosCalculador.EvaluarLimiteDiario(
                acumuladoHoyUsd: 30m,
                nuevoGastoUsd: 12m,
                limiteDiarioUsd: 50m,
                alertaPorcentaje: 80,
                accionExceso: "ALERTA_ADMIN",
                confianzaIa: 0.92m);

            Assert.Equal("APROBADO", eval.EstadoSugerido);
            Assert.False(eval.ExcedeLimite);
            Assert.True(eval.AlertaPreventiva);
            Assert.Equal(84m, eval.PorcentajeConsumo);
        }

        [Fact]
        public void EvaluarLimiteDiario_ExcedeTopeConAlertaAdmin_MarcaExcedeLimite()
        {
            var eval = GastosOperativosCalculador.EvaluarLimiteDiario(
                acumuladoHoyUsd: 40m,
                nuevoGastoUsd: 15m,
                limiteDiarioUsd: 50m,
                alertaPorcentaje: 80,
                accionExceso: "ALERTA_ADMIN",
                confianzaIa: 0.95m);

            Assert.Equal("EXCEDE_LIMITE", eval.EstadoSugerido);
            Assert.True(eval.ExcedeLimite);
            Assert.Equal(55m, eval.AcumuladoDespuesUSD);
        }

        [Fact]
        public void EvaluarLimiteDiario_ExcedeTopeConPendienteAprobacion_MarcaPendienteRevision()
        {
            var eval = GastosOperativosCalculador.EvaluarLimiteDiario(
                acumuladoHoyUsd: 45m,
                nuevoGastoUsd: 10m,
                limiteDiarioUsd: 50m,
                alertaPorcentaje: 80,
                accionExceso: "PENDIENTE_APROBACION",
                confianzaIa: 0.95m);

            Assert.Equal("PENDIENTE_REVISION", eval.EstadoSugerido);
            Assert.True(eval.ExcedeLimite);
        }

        [Fact]
        public void EvaluarLimiteDiario_ConfianzaIaBaja_SiemprePendienteRevision()
        {
            var eval = GastosOperativosCalculador.EvaluarLimiteDiario(
                acumuladoHoyUsd: 0m,
                nuevoGastoUsd: 5m,
                limiteDiarioUsd: 50m,
                alertaPorcentaje: 80,
                accionExceso: "ALERTA_ADMIN",
                confianzaIa: 0.50m);

            Assert.Equal("PENDIENTE_REVISION", eval.EstadoSugerido);
        }

        [Fact]
        public void AntiDuplicadoHashes_TextosConEspaciosOMayusculasProducenMismoHash()
        {
            var h1 = GastosOperativosCalculador.CalcularTextoHash("Compré  2 resmas de papel   $14");
            var h2 = GastosOperativosCalculador.CalcularTextoHash("compré 2 resmas de papel $14");
            Assert.Equal(h1, h2);
            Assert.Equal(64, h1.Length);

            var f1 = GastosOperativosCalculador.CalcularSha256Hex(Encoding.UTF8.GetBytes("foto-binaria-1"));
            var f2 = GastosOperativosCalculador.CalcularSha256Hex(Encoding.UTF8.GetBytes("foto-binaria-1"));
            Assert.Equal(f1, f2);
        }

        [Fact]
        public void SanitizarInstanceName_NormalizaCodigoEmpresa()
        {
            Assert.Equal("trazalac_vergel_carrillo", GastosOperativosCalculador.SanitizarInstanceName("VERGEL_CARRILLO"));
            Assert.Equal("trazalac_campo_verde", GastosOperativosCalculador.SanitizarInstanceName("campo-verde"));
        }
    }
}
