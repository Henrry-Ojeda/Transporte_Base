using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using TrazaLac.Core.DTOs;

namespace TrazaLac.Core.Interfaces
{
    public interface ISeguimientoFincasRepository
    {
        Task<IEnumerable<CategoriaIncidenciaFincaDto>> ObtenerCategoriasAsync(bool soloActivas = false);
        Task<int> CrearCategoriaAsync(GuardarCategoriaIncidenciaDto dto);
        Task<bool> ActualizarCategoriaAsync(int id, GuardarCategoriaIncidenciaDto dto);
        Task<bool> EliminarCategoriaAsync(int id);

        Task<ResumenSeguimientoFincasDto> ObtenerResumenAsync(
            int? fincaId = null,
            int? categoriaId = null,
            string? estado = null,
            string? severidad = null,
            int? choferId = null,
            DateTime? fechaInicio = null,
            DateTime? fechaFin = null,
            bool soloConFotos = false);

        Task<IEnumerable<SeguimientoFincaItemDto>> ObtenerHistorialPorFincaAsync(
            int fincaId,
            DateTime? fechaInicio = null,
            DateTime? fechaFin = null);

        Task<int> CrearOActualizarDesdeRutaAsync(GuardarSeguimientoFincaDto dto, int usuarioId);
        Task<bool> ActualizarSeguimientoAsync(int id, GuardarSeguimientoFincaDto dto, int usuarioId);
        Task<bool> EliminarSeguimientoAsync(int id);
    }
}
