using System;
using System.Collections.Generic;

namespace TrazaLac.Core.DTOs
{
    public class BalanceVolumetricoDto
    {
        public int? CicloId { get; set; }
        public string? CodigoCiclo { get; set; }
        public DateTime? FechaInicio { get; set; }
        public DateTime? FechaFin { get; set; }

        // Métricas Globales
        public decimal StockInicialTanque { get; set; } = 0m;
        public decimal AjusteFinalSiloLitros { get; set; } = 0m;
        public string? MotivoAjusteFinalSilo { get; set; }
        public DateTime? AjusteFinalSiloFecha { get; set; }
        public decimal TotalRecolectadoFincas { get; set; }
        public decimal TotalEntradasTanque { get; set; }
        public decimal TotalSalidasTanque { get; set; }
        public decimal StockActualTanque { get; set; }
        public decimal TotalEntregasDirectas { get; set; }
        public decimal TotalComercializadoCompanias { get; set; }
        public decimal TotalMermaRuta { get; set; }
        public decimal TotalMermaQueseras { get; set; }
        public decimal TotalMermaSilo { get; set; }
        public decimal TotalMermaConsolidada { get; set; }
        public decimal PorcentajeMermaConsolidada { get; set; }
        public decimal DiferenciaDescuadre { get; set; } // 0.00 si está 100% cuadrado

        // Resumen de los 4 Procesos Operativos
        public ResumenProcesoDto Proceso1_FincaReceptoria { get; set; } = new();
        public ResumenProcesoDto Proceso2_FincaReceptoriaCompania { get; set; } = new();
        public ResumenProcesoDto Proceso3_FincaCompania { get; set; } = new();
        public ResumenProcesoDto Proceso4_ReceptoriaCompania { get; set; } = new();

        // Resumen unificado por servicio (Fuente única del servidor basada en TipoMovimiento / TipoServicioId / LitrosCampoAsignados)
        public ResumenOperativoServiciosDto? ResumenServicios { get; set; }

        // Lista cronológica detallada de todos los movimientos (entradas, salidas, entregas)
        public List<MovimientoLecheDto> Movimientos { get; set; } = new();
    }

    public class ResumenOperativoServiciosDto
    {
        public ResumenServicioMetricasDto ServicioPropio { get; set; } = new();
        public ResumenServicioMetricasDto TransporteTerceros { get; set; } = new();
        public decimal TotalDespachadoPlantas { get; set; }
        public decimal TotalRecibidoPlantas { get; set; }
        public decimal SalidasSilosDespachado { get; set; }
        public decimal SalidasSilosRecibido { get; set; }
        public decimal VariacionPlantas { get; set; }
        public int DespachosConfirmadosCount { get; set; }
        public int DespachosEnViaCount { get; set; }
        public decimal DespachosEnViaLitros { get; set; }
    }

    public class ResumenServicioMetricasDto
    {
        public int TipoServicioId { get; set; }
        public decimal LitrosFincas { get; set; }
        public decimal LitrosConfirmados { get; set; }
        public decimal LitrosPendientes { get; set; }
        public int FincasCount { get; set; }
        public decimal EntradasSilos { get; set; }
        public int DescargasSilosCount { get; set; }
        public decimal EntregasDirectas { get; set; }
        public int PlantasDirectasCount { get; set; }
        public decimal DespachadoRecibidoTotal { get; set; }
        public int DespachosCount { get; set; }
        public int QueserasCount { get; set; }
        public decimal DiferenciaLitros { get; set; }
        public decimal MermaPct { get; set; }
    }

    public class ResumenProcesoDto
    {
        public int TipoProceso { get; set; }
        public string Nombre { get; set; } = string.Empty;
        public string Descripcion { get; set; } = string.Empty;
        public decimal TotalLitros { get; set; }
        public int CantidadMovimientos { get; set; }
        public decimal PorcentajeDelTotal { get; set; }
        public string ImpactoTanque { get; set; } = "NEUTRO"; // "SUMA", "TRANSITO", "NEUTRO", "RESTA"
    }

    public class MovimientoLecheDto
    {
        public long Id { get; set; }
        public DateTime Fecha { get; set; }
        public int TipoProceso { get; set; } // 1, 2, 3 o 4
        public string TipoProcesoNombre { get; set; } = string.Empty;
        public string TicketReferencia { get; set; } = string.Empty;
        public string Conductor { get; set; } = string.Empty;
        public string? CamionPlaca { get; set; }
        public string Origen { get; set; } = string.Empty;
        public string Destino { get; set; } = string.Empty;
        public decimal LitrosEntradaTanque { get; set; }
        public decimal LitrosSalidaTanque { get; set; }
        public decimal LitrosEntregaDirecta { get; set; }
        public decimal SaldoTanque { get; set; }
        public decimal? LitrosVerificados { get; set; }
        public decimal? DiferenciaVerificacion { get; set; }
        public string? InfoVerificacion { get; set; }
        public string Estado { get; set; } = string.Empty;
        public string? Observacion { get; set; }
        public string? TipoMovimiento { get; set; }
        public int TipoServicioId { get; set; } = 1;
    }
}
