using System;
using TrazaLac.Core.Services;
using Xunit;

namespace TrazaLac.Tests;

public class CalculosFinancierosTests
{
    [Fact]
    public void Liquidacion_MixtaVacaBufalaYAcida_CalculaTotalesExactos()
    {
        int ltsVaca = 4106;
        decimal precioVaca = 0.93m;
        int ltsBufala = 535;
        decimal precioBufala = 1.25m;
        int ltsAcida = 120;
        decimal precioAcida = 0.65m;
        decimal tasaBcv = 911.6243m;

        decimal totalUsd = Math.Round((ltsVaca * precioVaca) + (ltsBufala * precioBufala) + (ltsAcida * precioAcida), 2);
        decimal totalBs = Math.Round(totalUsd * tasaBcv, 2);

        Assert.Equal(4565.33m, totalUsd);
        Assert.Equal(4161865.77m, totalBs);
    }

    [Fact]
    public void Liquidacion_ConAdelantoMayorAlMontoBruto_NoGeneraNetoNegativo()
    {
        decimal montoBrutoUsd = 500.00m;
        decimal deudaAdelantosUsd = 750.00m;

        decimal descuentoAplicado = Math.Min(montoBrutoUsd, deudaAdelantosUsd);
        decimal netoAPagar = montoBrutoUsd - descuentoAplicado;
        decimal saldoPendienteAdelanto = deudaAdelantosUsd - descuentoAplicado;

        Assert.Equal(500.00m, descuentoAplicado);
        Assert.Equal(0.00m, netoAPagar);
        Assert.Equal(250.00m, saldoPendienteAdelanto);
    }

    [Fact]
    public void MermaDeViaje_FincaVsReceptoria_CalculaDiferenciaYPorcentaje()
    {
        int litrosFinca = 4128;
        int litrosRecibidos = 4106;

        int merma = litrosFinca - litrosRecibidos;
        decimal pctMerma = Math.Round((Math.Abs(merma) * 100.0m) / litrosFinca, 2);

        Assert.Equal(22, merma);
        Assert.Equal(0.53m, pctMerma);
    }

    [Fact]
    public void DiferirLitros_DivideVolumenSinPerderLitrosNiNegativos()
    {
        int litrosOriginales = 1200;
        int litrosADiferir = 450;

        int litrosRestantesSemanaActual = litrosOriginales - litrosADiferir;

        Assert.Equal(750, litrosRestantesSemanaActual);
        Assert.Equal(litrosOriginales, litrosRestantesSemanaActual + litrosADiferir);
        Assert.True(litrosRestantesSemanaActual > 0);
    }

    [Theory]
    [InlineData("Lunes", -1)]
    [InlineData("Domingo", -2)]
    [InlineData("Sábado", -3)]
    [InlineData("Sabado", -3)]
    [InlineData("Martes", 0)]
    [InlineData(null, 0)]
    [InlineData("Miércoles", 1)]
    [InlineData("Jueves", 2)]
    [InlineData("Viernes", 3)]
    public void CalendarioCompania_ResuelveOffsetSemanaExacto(string? diaApertura, int esperado)
    {
        Assert.Equal(esperado, CalendarioYPreciosCompaniaCalculator.CalcularOffsetDiasSemana(diaApertura));
    }

    [Fact]
    public void PreciosCompania_PriorizaOverridePorDespacho_YLuegoTipoDeLeche()
    {
        // Override explícito siempre gana (ej. viaje editado a $1.00)
        Assert.Equal(1.00m, CalendarioYPreciosCompaniaCalculator.CalcularPrecioEfectivoUSD("VACA", 1.00m, 0.94m, 1.17m, 0.76m));
        // Sin override -> usa tarifa de Búfala / Ácida / Vaca
        Assert.Equal(1.17m, CalendarioYPreciosCompaniaCalculator.CalcularPrecioEfectivoUSD("BUFALA", null, 0.94m, 1.17m, 0.76m));
        Assert.Equal(0.76m, CalendarioYPreciosCompaniaCalculator.CalcularPrecioEfectivoUSD("ACIDA", 0m, 0.94m, 1.17m, 0.76m));
        Assert.Equal(0.94m, CalendarioYPreciosCompaniaCalculator.CalcularPrecioEfectivoUSD("VACA", null, 0.94m, 1.17m, 0.76m));
        // Fallback a Vaca si Búfala o Ácida es 0
        Assert.Equal(0.94m, CalendarioYPreciosCompaniaCalculator.CalcularPrecioEfectivoUSD("ACIDA", null, 0.94m, 1.17m, 0m));
    }

    [Fact]
    public void CobranzasCompania_CalculaMontoDespachoYSaldoPendienteExactos()
    {
        var montoVaca = CalendarioYPreciosCompaniaCalculator.CalcularMontoDespachoUSD(1447m, "VACA", null, 0.94m, 1.17m, 0.76m);
        var montoBufala = CalendarioYPreciosCompaniaCalculator.CalcularMontoDespachoUSD(661m, "BUFALA", null, 0.94m, 1.17m, 0.76m);

        Assert.Equal(1360.18m, montoVaca);
        Assert.Equal(773.37m, montoBufala);
        Assert.Equal(1360.18m, CalendarioYPreciosCompaniaCalculator.CalcularSaldoPendienteUSD(montoVaca + montoBufala, montoBufala));
    }

    [Fact]
    public void CalendarioCompania_FormateaCodigoSemanaConRangoDesplazado()
    {
        var codigo = CalendarioYPreciosCompaniaCalculator.FormatearSemanaCodigoCompania(
            "Semana 46 (2026-11-10 al 2026-11-16)",
            new DateTime(2026, 11, 9),
            new DateTime(2026, 11, 15),
            offsetDias: -1);

        Assert.Equal("Semana 46 (2026-11-09 al 2026-11-15)", codigo);
    }
}
