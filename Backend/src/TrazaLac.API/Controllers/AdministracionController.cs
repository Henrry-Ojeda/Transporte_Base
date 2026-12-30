using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using TrazaLac.API.Security;
using TrazaLac.Core.DTOs;
using TrazaLac.Infrastructure.Repositories;

namespace TrazaLac.API.Controllers
{
    [Authorize]
    [RequirePermission("ADMINISTRACION_VER", "DASHBOARD_VER", "REPORTES_VER")]
    [ApiController]
    [Route("api/[controller]")]
    public class AdministracionController : ControllerBase
    {
        private readonly IAdministracionRepository _repo;

        public AdministracionController(IAdministracionRepository repo)
        {
            _repo = repo;
        }

        [HttpGet("radiografia")]
        public async Task<IActionResult> ObtenerRadiografia(
            [FromQuery] int? cicloId = null,
            [FromQuery] string? cicloIds = null,
            [FromQuery] DateTime? fechaInicio = null,
            [FromQuery] DateTime? fechaFin = null,
            [FromQuery] int tipoServicio = 0,
            [FromQuery] decimal? precioTransporteOverride = null)
        {
            try
            {
                List<int>? parsedCicloIds = null;
                if (!string.IsNullOrWhiteSpace(cicloIds))
                {
                    parsedCicloIds = cicloIds
                        .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                        .Select(s => int.TryParse(s, out var id) ? id : 0)
                        .Where(id => id > 0)
                        .Distinct()
                        .ToList();
                    if (parsedCicloIds.Count == 0) parsedCicloIds = null;
                }

                var data = await _repo.ObtenerRadiografiaAsync(
                    cicloId, fechaInicio, fechaFin, tipoServicio, precioTransporteOverride, parsedCicloIds);
                return Ok(data);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[AdministracionController.ObtenerRadiografia] cicloId={cicloId} cicloIds={cicloIds} tipoServicio={tipoServicio} ERROR: {ex}");
                return StatusCode(500, new { message = "Error al generar la radiografía administrativa: " + ex.Message });
            }
        }

        [HttpPut("despachos/{id:int}/precio")]
        public async Task<IActionResult> ActualizarPrecioDespacho(
            int id,
            [FromBody] ActualizarPrecioDespachoAdminDto dto)
        {
            if (dto == null || dto.PrecioLitroUSD < 0m)
                return BadRequest(new { message = "El precio por litro USD debe ser mayor o igual a 0." });

            try
            {
                int? usuarioId = int.TryParse(User?.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var uid) ? uid : null;
                var afectados = await _repo.ActualizarPrecioDespachoAsync(
                    id, dto.PrecioLitroUSD, dto.AplicarATodosEnCiclo, usuarioId, dto.CicloIds);
                if (afectados == 0)
                    return NotFound(new { message = "Despacho no encontrado." });

                return Ok(new { ok = true, afectados });
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[AdministracionController.ActualizarPrecioDespacho] id={id} ERROR: {ex}");
                return StatusCode(500, new { message = "Error al actualizar el precio del despacho: " + ex.Message });
            }
        }
    }
}
