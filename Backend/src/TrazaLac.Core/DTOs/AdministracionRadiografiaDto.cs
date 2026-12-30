using System;
using System.Collections.Generic;

namespace TrazaLac.Core.DTOs
{
    public class AdministracionRadiografiaDto
    {
        public int? CicloId { get; set; }
        public List<int> CicloIds { get; set; } = new();
        public int CantidadSemanas { get; set; } = 1;
        public string CodigoCiclo { get; set; } = string.Empty;
        public DateTime FechaInicio { get; set; }
        public DateTime FechaFin { get; set; }
        public decimal TasaBcv { get; set; }
        public int TipoServicioFiltro { get; set; } // 0=Todos, 1=Ruta, 2=Transporte
        public decimal? PrecioTransporteAplicadoOverride { get; set; }

        public ResumenFinancieroAdminDto ResumenPL { get; set; } = new();
        public ResumenVolumenAdminDto Volumen { get; set; } = new();
        public ConfirmacionesVolumenAdminDto Confirmaciones { get; set; } = new();
        public List<MovimientoSinConfirmarAdminDto> MovimientosSinConfirmar { get; set; } = new();
        public List<EntradaSalidaDiariaAdminDto> Diario { get; set; } = new();
        public List<DetalleMermaAdminDto> MermasDetalle { get; set; } = new();

        public ResumenPagosFincasAdminDto PagosFincasResumen { get; set; } = new();
        public List<PagoFincaAdminItemDto> PagosFincas { get; set; } = new();

        public ResumenCobrosCompaniasAdminDto CobrosCompaniasResumen { get; set; } = new();
        public List<CobroCompaniaAdminItemDto> CobrosCompanias { get; set; } = new();
        public List<IngresoDespachoAdminItemDto> DespachosIngresosDetalle { get; set; } = new();
        public List<AbonoCompaniaAdminItemDto> AbonosCompaniasDetalle { get; set; } = new();

        public List<GastoOperativoAdminItemDto> GastosOperativos { get; set; } = new();
    }

    public class ResumenFinancieroAdminDto
    {
        // Ingresos (separados por servicio, sumados en total)
        public decimal IngresosVentasUSD { get; set; }
        public decimal IngresosVentasBs { get; set; }
        public decimal PrecioPromedioVentaUSD { get; set; }
        public decimal IngresosVentaRutaUSD { get; set; }
        public decimal LitrosVendidosRuta { get; set; }
        public decimal IngresosFleteTransporteUSD { get; set; }
        public decimal LitrosFleteTransporte { get; set; }
        public decimal PrecioPromedioFleteUSD { get; set; }

        // Costos Leche Fincas
        public decimal CostoLecheRutaUSD { get; set; }
        public decimal CostoLecheTransporteUSD { get; set; }
        public decimal CostoLecheTotalUSD { get; set; }
        public decimal CostoLecheTotalBs { get; set; }
        public decimal PrecioPromedioCompraUSD { get; set; }

        // Margen Bruto
        public decimal MargenBrutoUSD { get; set; }
        public decimal MargenBrutoBs { get; set; }
        public decimal MargenBrutoPct { get; set; }
        public decimal MargenBrutoPorLitroUSD { get; set; }

        // Gastos Operativos desglosados (para toggle opcional en UI)
        public decimal GastoNominaUSD { get; set; }
        public decimal GastoCombustibleUSD { get; set; }
        public decimal GastoMantenimientoUSD { get; set; }
        public decimal GastoRepuestosUSD { get; set; }
        public decimal GastoWhatsAppUSD { get; set; }
        public decimal CostoMermaValorizadaUSD { get; set; }
        public decimal TotalGastosOperativosUSD { get; set; }
        public decimal TotalGastosOperativosBs { get; set; }

        // Margen Neto / Rentabilidad Total (con todos los gastos operativos)
        public decimal MargenNetoUSD { get; set; }
        public decimal MargenNetoBs { get; set; }
        public decimal MargenNetoPct { get; set; }
        public decimal GananciaNetaPorLitroUSD { get; set; }

        // Flujo de Caja Real
        public decimal TotalCobradoCompaniasUSD { get; set; }
        public decimal TotalPagadoFincasUSD { get; set; }
        public decimal TotalPagadoPersonalUSD { get; set; }
        public decimal TotalAdelantosOtorgadosUSD { get; set; }
        public decimal FlujoCajaNetoUSD { get; set; }
        public decimal FlujoCajaNetoBs { get; set; }
    }

    public class ResumenVolumenAdminDto
    {
        public decimal LitrosEntradosRuta { get; set; }
        public decimal LitrosEntradosTransporte { get; set; }
        public decimal TotalLitrosEntrados { get; set; }

        public decimal LitrosVaca { get; set; }
        public decimal LitrosBufala { get; set; }
        public decimal LitrosAcida { get; set; }
        public decimal LitrosDiferidos { get; set; }

        public decimal StockInicialSilos { get; set; }
        public decimal EntradasSilos { get; set; }
        public decimal SalidasQueseras { get; set; }
        public decimal EntregasDirectas { get; set; }
        public decimal AjusteFinalSilo { get; set; }
        public string? MotivoAjusteFinalSilo { get; set; }
        public decimal StockFinalSilos { get; set; }

        public decimal TotalLitrosSalidos { get; set; }
        public decimal TotalLitrosRecibidosQueseras { get; set; }

        public decimal MermaRutaLitros { get; set; }
        public decimal MermaQueseraLitros { get; set; }
        public decimal MermaSiloLitros { get; set; }
        public decimal MermaTotalLitros { get; set; }
        public decimal PorcentajeMermaTotal { get; set; }
    }

    public class ConfirmacionesVolumenAdminDto
    {
        public int FincaReceptoriaTotal { get; set; }
        public int FincaReceptoriaConfirmados { get; set; }
        public int FincaReceptoriaPendientes { get; set; }
        public decimal FincaReceptoriaLitrosPendientes { get; set; }

        public int FincaCompaniaTotal { get; set; }
        public int FincaCompaniaConfirmados { get; set; }
        public int FincaCompaniaPendientes { get; set; }
        public decimal FincaCompaniaLitrosPendientes { get; set; }

        public int ReceptoriaCompaniaTotal { get; set; }
        public int ReceptoriaCompaniaConfirmados { get; set; }
        public int ReceptoriaCompaniaPendientes { get; set; }
        public decimal ReceptoriaCompaniaLitrosPendientes { get; set; }

        public int TotalPendientes { get; set; }
        public decimal TotalLitrosPendientes { get; set; }
    }

    public class MovimientoSinConfirmarAdminDto
    {
        public DateTime Fecha { get; set; }
        public string Tramo { get; set; } = string.Empty;
        public string Referencia { get; set; } = string.Empty;
        public string Entidad { get; set; } = string.Empty;
        public decimal LitrosEsperados { get; set; }
        public string EstadoActual { get; set; } = string.Empty;
        public string? Observacion { get; set; }
    }

    public class IngresoDespachoAdminItemDto
    {
        public int Id { get; set; }
        public DateTime Fecha { get; set; }
        public int CompaniaId { get; set; }
        public string CompaniaNombre { get; set; } = string.Empty;
        public int TipoServicioId { get; set; }
        public string TipoServicioNombre { get; set; } = "RUTA";
        public string TipoLeche { get; set; } = "VACA";
        public decimal LitrosDespachados { get; set; }
        public decimal LitrosRecibidos { get; set; }
        public decimal PrecioLitroUSD { get; set; }
        public bool PrecioEsEditado { get; set; }
        public decimal FacturadoUSD { get; set; }
        public decimal FacturadoBs { get; set; }
        public string? Observacion { get; set; }
    }

    public class ActualizarPrecioDespachoAdminDto
    {
        public decimal PrecioLitroUSD { get; set; }
        public bool AplicarATodosEnCiclo { get; set; }
        public List<int>? CicloIds { get; set; }
    }

    public class EntradaSalidaDiariaAdminDto
    {
        public DateTime Fecha { get; set; }
        public decimal LitrosRuta { get; set; }
        public decimal LitrosTransporte { get; set; }
        public decimal TotalEntradas { get; set; }
        public decimal SalidasQueseras { get; set; }
        public decimal NetoDia { get; set; }
    }

    public class DetalleMermaAdminDto
    {
        public DateTime Fecha { get; set; }
        public string Tramo { get; set; } = string.Empty; // FINCA -> SILO | SILO -> QUESERA | AJUSTE SILO
        public string Referencia { get; set; } = string.Empty;
        public string Entidad { get; set; } = string.Empty;
        public decimal LitrosEsperados { get; set; }
        public decimal LitrosReales { get; set; }
        public decimal DiferenciaLitros { get; set; } // negativo = merma, positivo = sobrante
        public decimal Porcentaje { get; set; }
        public decimal ValorEstimadoUSD { get; set; }
        public string? Observacion { get; set; }
    }

    public class ResumenPagosFincasAdminDto
    {
        public int CantidadFincas { get; set; }
        public int FincasPagadas { get; set; }
        public int FincasPendientes { get; set; }
        public decimal TotalBrutoUSD { get; set; }
        public decimal TotalBrutoBs { get; set; }
        public decimal TotalAdelantosUSD { get; set; }
        public decimal TotalNetoUSD { get; set; }
        public decimal TotalNetoBs { get; set; }
        public decimal TotalPagadoUSD { get; set; }
        public decimal TotalPagadoBs { get; set; }
        public decimal TotalPendienteUSD { get; set; }
        public decimal TotalPendienteBs { get; set; }
    }

    public class PagoFincaAdminItemDto
    {
        public int FincaId { get; set; }
        public string FincaNombre { get; set; } = string.Empty;
        public string Propietario { get; set; } = string.Empty;
        public int TipoServicioId { get; set; }
        public string TipoServicioNombre { get; set; } = "RUTA";
        public bool TrabajaAmbosServicios { get; set; }
        public decimal LitrosTotal { get; set; }
        public decimal LitrosVaca { get; set; }
        public decimal LitrosBufala { get; set; }
        public decimal LitrosAcida { get; set; }
        public decimal LitrosDiferidos { get; set; }
        public decimal PrecioLitroUSD { get; set; }
        public decimal BrutoUSD { get; set; }
        public decimal BrutoBs { get; set; }
        public decimal AdelantosUSD { get; set; }
        public decimal NetoUSD { get; set; }
        public decimal NetoBs { get; set; }
        public string EstadoPago { get; set; } = "PENDIENTE";
        public DateTime? FechaPago { get; set; }
    }

    public class ResumenCobrosCompaniasAdminDto
    {
        public int CantidadCompanias { get; set; }
        public int CantidadDespachos { get; set; }
        public int CantidadAbonos { get; set; }
        public decimal TotalLitrosDespachados { get; set; }
        public decimal TotalLitrosRecibidos { get; set; }
        public decimal TotalFacturadoUSD { get; set; }
        public decimal TotalFacturadoBs { get; set; }
        public decimal TotalCobradoUSD { get; set; }
        public decimal TotalCobradoBs { get; set; }
        public decimal TotalPendienteUSD { get; set; }
        public decimal TotalPendienteBs { get; set; }
        public decimal PorcentajeCobranza { get; set; }
    }

    public class CobroCompaniaAdminItemDto
    {
        public int CompaniaId { get; set; }
        public string CompaniaNombre { get; set; } = string.Empty;
        public int CantidadDespachos { get; set; }
        public int CantidadAbonos { get; set; }
        public decimal LitrosDespachados { get; set; }
        public decimal LitrosRecibidos { get; set; }
        public decimal VariacionLitros { get; set; }
        public decimal PrecioPromedioUSD { get; set; }
        public decimal FacturadoUSD { get; set; }
        public decimal FacturadoBs { get; set; }
        public decimal CobradoUSD { get; set; }
        public decimal CobradoBs { get; set; }
        public decimal PendienteUSD { get; set; }
        public decimal PendienteBs { get; set; }
        public decimal PorcentajeCobrado { get; set; }
    }

    public class AbonoCompaniaAdminItemDto
    {
        public int Id { get; set; }
        public DateTime Fecha { get; set; }
        public int CompaniaId { get; set; }
        public string CompaniaNombre { get; set; } = string.Empty;
        public decimal MontoUSD { get; set; }
        public decimal MontoBs { get; set; }
        public decimal TasaBcv { get; set; }
        public string? MetodoPago { get; set; }
        public string? Referencia { get; set; }
        public string? Observaciones { get; set; }
    }

    public class GastoOperativoAdminItemDto
    {
        public string Categoria { get; set; } = string.Empty; // NOMINA | COMBUSTIBLE | MANTENIMIENTO | REPUESTOS
        public DateTime Fecha { get; set; }
        public string Referencia { get; set; } = string.Empty;
        public string Concepto { get; set; } = string.Empty;
        public string Entidad { get; set; } = string.Empty;
        public decimal MontoUSD { get; set; }
        public decimal MontoBs { get; set; }
        public string Estado { get; set; } = "REGISTRADO";
    }
}
