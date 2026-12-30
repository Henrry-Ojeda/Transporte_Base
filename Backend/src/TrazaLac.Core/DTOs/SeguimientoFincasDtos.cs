using System;
using System.Collections.Generic;

namespace TrazaLac.Core.DTOs
{
    public class CategoriaIncidenciaFincaDto
    {
        public int Id { get; set; }
        public string Nombre { get; set; } = string.Empty;
        public string SeveridadDefault { get; set; } = "MEDIA";
        public string ColorHex { get; set; } = "#f59e0b";
        public int Orden { get; set; }
        public bool Activo { get; set; } = true;
    }

    public class GuardarCategoriaIncidenciaDto
    {
        public string Nombre { get; set; } = string.Empty;
        public string SeveridadDefault { get; set; } = "MEDIA";
        public string ColorHex { get; set; } = "#f59e0b";
        public int Orden { get; set; }
        public bool Activo { get; set; } = true;
    }

    public class SeguimientoFincaItemDto
    {
        /// <summary>Id en TB_SEGUIMIENTO_FINCAS (0 si aún es una observación de ruta sin clasificar manualmente).</summary>
        public int Id { get; set; }
        public int FincaId { get; set; }
        public string FincaNombre { get; set; } = string.Empty;
        public string? PropietarioNombre { get; set; }
        public string? PropietarioTelefono { get; set; }
        public string? RutaNombre { get; set; }

        public long? ControlRutaId { get; set; }
        public long? RutaRecoleccionId { get; set; }

        public int? CategoriaId { get; set; }
        public string? CategoriaNombre { get; set; }
        public string? CategoriaColor { get; set; }

        public string Severidad { get; set; } = "MEDIA";
        public string Estado { get; set; } = "ABIERTO";
        public string Origen { get; set; } = "RUTA";

        public string? Descripcion { get; set; }
        public string? FotosEvidenciaJson { get; set; }
        public string? FotoComprobante { get; set; }

        public decimal? Litros { get; set; }
        public bool EsAcida { get; set; }
        public string? TipoLeche { get; set; }

        public int? ChoferId { get; set; }
        public string? ChoferNombre { get; set; }
        public int? CamionId { get; set; }
        public string? CamionPlaca { get; set; }

        public DateTime FechaReporte { get; set; }
        public string? NotaSeguimiento { get; set; }
        public string? NotaResolucion { get; set; }
        public string? FotoResolucion { get; set; }
        public string? ResueltoPorNombre { get; set; }
        public DateTime? FechaResolucion { get; set; }
        public DateTime? UpdatedAt { get; set; }
    }

    public class RankingFincaProblematicaDto
    {
        public int FincaId { get; set; }
        public string FincaNombre { get; set; } = string.Empty;
        public string? PropietarioNombre { get; set; }
        public string? PropietarioTelefono { get; set; }
        public string? RutaNombre { get; set; }
        public int TotalReportes { get; set; }
        public int Abiertos { get; set; }
        public int EnSeguimiento { get; set; }
        public int Resueltos { get; set; }
        public int Criticos { get; set; }
        public int ConFotos { get; set; }
        public int LecheAcidaCount { get; set; }
        public DateTime UltimaFecha { get; set; }
        public string? CategoriaFrecuente { get; set; }
    }

    public class SeguimientoFincasKpisDto
    {
        public int TotalObservaciones { get; set; }
        public int Abiertos { get; set; }
        public int EnSeguimiento { get; set; }
        public int Resueltos { get; set; }
        public int CriticosAbiertos { get; set; }
        public int FincasAfectadas { get; set; }
        public int FincasReincidentes { get; set; }
        public int ConFotos { get; set; }
    }

    public class ResumenSeguimientoFincasDto
    {
        public SeguimientoFincasKpisDto Kpis { get; set; } = new();
        public List<RankingFincaProblematicaDto> RankingFincas { get; set; } = new();
        public List<SeguimientoFincaItemDto> Items { get; set; } = new();
    }

    public class GuardarSeguimientoFincaDto
    {
        public int FincaId { get; set; }
        public long? ControlRutaId { get; set; }
        public long? RutaRecoleccionId { get; set; }
        public int? CategoriaId { get; set; }
        public string Severidad { get; set; } = "MEDIA";
        public string Estado { get; set; } = "ABIERTO";
        public string? Descripcion { get; set; }
        public string? FotosEvidenciaJson { get; set; }
        public string? NotaSeguimiento { get; set; }
        public string? NotaResolucion { get; set; }
        public string? FotoResolucion { get; set; }
        public bool EliminarFotoResolucion { get; set; } = false;
        public DateTime? FechaReporte { get; set; }
    }
}
