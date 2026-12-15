using System;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using TrazaLac.API.Security;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Interfaces;

namespace TrazaLac.API.Controllers
{
    [ApiController]
    [Route("api/seguimiento-fincas")]
    [Authorize]
    public class SeguimientoFincasController : ControllerBase
    {
        private readonly ISeguimientoFincasRepository _repo;

        public SeguimientoFincasController(ISeguimientoFincasRepository repo)
        {
            _repo = repo;
        }

        private int ObtenerUsuarioId()
        {
            var raw = User.FindFirstValue(ClaimTypes.NameIdentifier)
                      ?? User.FindFirst("id")?.Value
                      ?? User.FindFirst("sub")?.Value;
            return int.TryParse(raw, out var uid) ? uid : 1;
        }

        // =====================================================================
        // CATEGORÍAS / ETIQUETAS RÁPIDAS (LECTURA DISPONIBLE PARA APP MÓVIL Y WEB)
        // =====================================================================

        [HttpGet("categorias")]
        public async Task<IActionResult> ObtenerCategorias([FromQuery] bool soloActivas = false)
        {
            var data = await _repo.ObtenerCategoriasAsync(soloActivas);
            return Ok(data);
        }

        [HttpPost("categorias")]
        [RequirePermission("SEGUIMIENTO_FINCAS_CREAR")]
        public async Task<IActionResult> CrearCategoria([FromBody] GuardarCategoriaIncidenciaDto dto)
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.Nombre))
                return BadRequest(new { message = "El nombre de la categoría es obligatorio." });

            var id = await _repo.CrearCategoriaAsync(dto);
            return Ok(new { id, message = "Categoría creada exitosamente." });
        }

        [HttpPut("categorias/{id:int}")]
        [RequirePermission("SEGUIMIENTO_FINCAS_EDITAR")]
        public async Task<IActionResult> ActualizarCategoria([FromRoute] int id, [FromBody] GuardarCategoriaIncidenciaDto dto)
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.Nombre))
                return BadRequest(new { message = "El nombre de la categoría es obligatorio." });

            var ok = await _repo.ActualizarCategoriaAsync(id, dto);
            if (!ok) return NotFound(new { message = "Categoría no encontrada." });
            return Ok(new { message = "Categoría actualizada exitosamente." });
        }

        [HttpDelete("categorias/{id:int}")]
        [RequirePermission("SEGUIMIENTO_FINCAS_ELIMINAR")]
        public async Task<IActionResult> EliminarCategoria([FromRoute] int id)
        {
            var ok = await _repo.EliminarCategoriaAsync(id);
            if (!ok) return NotFound(new { message = "Categoría no encontrada." });
            return Ok(new { message = "Categoría eliminada o desactivada." });
        }

        // =====================================================================
        // HISTORIAL, RANKING Y SEGUIMIENTO DE CASOS DE FINCAS
        // =====================================================================

        [HttpGet("resumen")]
        [RequirePermission("SEGUIMIENTO_FINCAS_VER")]
        public async Task<IActionResult> ObtenerResumen(
            [FromQuery] int? fincaId = null,
            [FromQuery] int? categoriaId = null,
            [FromQuery] string? estado = null,
            [FromQuery] string? severidad = null,
            [FromQuery] int? choferId = null,
            [FromQuery] DateTime? fechaInicio = null,
            [FromQuery] DateTime? fechaFin = null,
            [FromQuery] bool soloConFotos = false)
        {
            var resumen = await _repo.ObtenerResumenAsync(
                fincaId, categoriaId, estado, severidad, choferId, fechaInicio, fechaFin, soloConFotos);
            return Ok(resumen);
        }

        [HttpGet("finca/{fincaId:int}")]
        [RequirePermission("FINCAS_VER")]
        public async Task<IActionResult> ObtenerHistorialPorFinca(
            [FromRoute] int fincaId,
            [FromQuery] DateTime? fechaInicio = null,
            [FromQuery] DateTime? fechaFin = null)
        {
            var lista = await _repo.ObtenerHistorialPorFincaAsync(fincaId, fechaInicio, fechaFin);
            return Ok(lista);
        }

        [HttpPost]
        [RequirePermission("SEGUIMIENTO_FINCAS_CREAR")]
        public async Task<IActionResult> GuardarSeguimiento([FromBody] GuardarSeguimientoFincaDto dto)
        {
            if (dto == null)
                return BadRequest(new { message = "Datos inválidos." });

            if (dto.FincaId <= 0 && (!dto.RutaRecoleccionId.HasValue || dto.RutaRecoleccionId.Value <= 0))
                return BadRequest(new { message = "Debe seleccionar una finca o una parada de ruta válida." });

            var id = await _repo.CrearOActualizarDesdeRutaAsync(dto, ObtenerUsuarioId());
            return Ok(new { id, message = "Seguimiento guardado correctamente." });
        }

        [HttpPut("{id:int}")]
        [RequirePermission("SEGUIMIENTO_FINCAS_EDITAR")]
        public async Task<IActionResult> ActualizarSeguimiento([FromRoute] int id, [FromBody] GuardarSeguimientoFincaDto dto)
        {
            if (dto == null)
                return BadRequest(new { message = "Datos inválidos." });

            var ok = await _repo.ActualizarSeguimientoAsync(id, dto, ObtenerUsuarioId());
            if (!ok) return NotFound(new { message = "Registro de seguimiento no encontrado." });
            return Ok(new { message = "Seguimiento actualizado correctamente." });
        }

        [HttpDelete("{id:int}")]
        [RequirePermission("SEGUIMIENTO_FINCAS_ELIMINAR")]
        public async Task<IActionResult> EliminarSeguimiento([FromRoute] int id)
        {
            var ok = await _repo.EliminarSeguimientoAsync(id);
            if (!ok) return NotFound(new { message = "Registro de seguimiento no encontrado." });
            return Ok(new { message = "Registro de seguimiento eliminado." });
        }
    }
}
