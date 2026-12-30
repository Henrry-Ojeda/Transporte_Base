using System;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using TrazaLac.API.Security;
using TrazaLac.Core.DTOs;
using TrazaLac.Infrastructure.Repositories;
using TrazaLac.API.Multitenancy;

namespace TrazaLac.API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    [RequireTenantModule("MOD_HISTORIAL_BCV")]
    public class BcvController : ControllerBase
    {
        private readonly IBcvRepository _bcvRepository;
        private readonly Microsoft.Extensions.Logging.ILogger<BcvController>? _logger;

        public BcvController(
            IBcvRepository bcvRepository,
            Microsoft.Extensions.Logging.ILogger<BcvController>? logger = null)
        {
            _bcvRepository = bcvRepository;
            _logger = logger;
        }

        [HttpGet("hoy")]
        public async Task<IActionResult> ObtenerTasaHoy()
        {
            var ultima = await _bcvRepository.ObtenerUltimaTasaAsync();
            if (ultima != null)
            {
                bool esHoy = ultima.Fecha.Date >= DateTime.Today;
                return Ok(new 
                { 
                    tieneTasaHoy = esHoy, 
                    id = ultima.Id, 
                    fecha = ultima.Fecha, 
                    tasaDolarBs = ultima.TasaDolarBs, 
                    fuente = ultima.Fuente, 
                    observacion = ultima.Observacion,
                    data = ultima 
                });
            }

            return Ok(new { tieneTasaHoy = false, tasaDolarBs = 0m, data = (object?)null });
        }

        [HttpGet("historial")]
        public async Task<IActionResult> ObtenerHistorial([FromQuery] int dias = 1000)
        {
            var historial = await _bcvRepository.ObtenerHistorialAsync(dias);
            return Ok(historial);
        }

        [HttpPost]
        [HttpPost("registrar")]
        [HttpPost("guardar")]
        [RequirePermission("HISTORIAL_BCV_CREAR", "CONFIGURACION_EDITAR")]
        public async Task<IActionResult> GuardarTasa([FromBody] RegistrarBcvDto dto)
        {
            if (dto.TasaDolarBs <= 0)
                return BadRequest(new { message = "El valor de la tasa debe ser mayor a 0." });

            int? usuarioId = null;
            var claimId = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
            if (int.TryParse(claimId, out int uid)) usuarioId = uid;

            try
            {
                await _bcvRepository.GuardarTasaAsync(dto, usuarioId);
                return Ok(new { message = "Tasa BCV guardada exitosamente." });
            }
            catch (Exception ex)
            {
                _logger?.LogError(ex, "Error en operación BCV.");
                return StatusCode(500, new { message = "Ocurrió un error al procesar la tasa BCV. Intenta nuevamente." });
            }
        }

        [HttpPut("{id}")]
        [RequirePermission("HISTORIAL_BCV_EDITAR", "CONFIGURACION_EDITAR")]
        public async Task<IActionResult> EditarTasa([FromRoute] int id, [FromBody] EditarBcvDto dto)
        {
            if (dto.TasaDolarBs.HasValue && dto.TasaDolarBs.Value <= 0)
                return BadRequest(new { message = "El valor de la tasa debe ser mayor a 0." });

            int? usuarioId = null;
            var claimId = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
            if (int.TryParse(claimId, out int uid)) usuarioId = uid;

            try
            {
                var ok = await _bcvRepository.EditarTasaAsync(id, dto, usuarioId);
                if (!ok) return NotFound(new { message = "No se encontró el registro de tasa BCV." });
                return Ok(new { message = "Tasa BCV actualizada exitosamente." });
            }
            catch (Exception ex)
            {
                _logger?.LogError(ex, "Error en operación BCV.");
                return StatusCode(500, new { message = "Ocurrió un error al procesar la tasa BCV. Intenta nuevamente." });
            }
        }

        [HttpDelete("{id}")]
        [RequirePermission("HISTORIAL_BCV_ELIMINAR", "CONFIGURACION_ELIMINAR")]
        public async Task<IActionResult> EliminarTasa([FromRoute] int id)
        {
            try
            {
                var ok = await _bcvRepository.EliminarTasaAsync(id);
                if (!ok) return NotFound(new { message = "No se encontró el registro de tasa BCV." });
                return Ok(new { message = "Tasa BCV eliminada exitosamente." });
            }
            catch (Exception ex)
            {
                _logger?.LogError(ex, "Error en operación BCV.");
                return StatusCode(500, new { message = "Ocurrió un error al procesar la tasa BCV. Intenta nuevamente." });
            }
        }

        [HttpPost("sincronizar-faltantes")]
        [RequirePermission("HISTORIAL_BCV_CREAR", "CONFIGURACION_EDITAR")]
        public async Task<IActionResult> SincronizarFaltantes([FromQuery] int dias = 30)
        {
            int? usuarioId = null;
            var claimId = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
            if (int.TryParse(claimId, out int uid)) usuarioId = uid;

            try
            {
                var (insertados, ultimaTasa, ultimaFecha) = await _bcvRepository.SincronizarFaltantesAsync(usuarioId, dias);
                var msg = insertados > 0
                    ? $"Se agregaron {insertados} tasa(s) BCV faltante(s) (última: Bs. {ultimaTasa:N4})."
                    : "Tu historial BCV ya está al día (0 tasas faltantes).";
                return Ok(new
                {
                    insertados,
                    ultimaTasa,
                    ultimaFecha,
                    message = msg
                });
            }
            catch (Exception ex)
            {
                return StatusCode(502, new { message = "No se pudo consultar el histórico BCV: " + ex.Message });
            }
        }
    }
}