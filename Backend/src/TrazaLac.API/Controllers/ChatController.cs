using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Interfaces;
using TrazaLac.Infrastructure.Repositories;
using TrazaLac.API.Multitenancy;

namespace TrazaLac.API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    [RequireTenantModule("MOD_ASISTENTE_IA")]
    public class ChatController : ControllerBase
    {
        private readonly IChatRepository _chatRepository;
        private readonly IAutorizacionPermisosService _authPermisos;
        private readonly Microsoft.Extensions.Logging.ILogger<ChatController>? _logger;

        public ChatController(
            IChatRepository chatRepository,
            IAutorizacionPermisosService authPermisos,
            Microsoft.Extensions.Logging.ILogger<ChatController>? logger = null)
        {
            _chatRepository = chatRepository;
            _authPermisos = authPermisos;
            _logger = logger;
        }

        private async Task<ChatUserContextDto> ConstruirContextoUsuarioAsync()
        {
            int.TryParse(User?.FindFirstValue(ClaimTypes.NameIdentifier), out var userId);
            var rol = (User?.FindFirstValue(ClaimTypes.Role) ?? string.Empty).Trim().ToUpperInvariant();
            var nombre = User?.FindFirstValue(ClaimTypes.Name) ?? User?.Identity?.Name ?? "Usuario";
            var esAdmin = rol == "ADMIN" || rol == "SUPERADMIN" || rol == "SUPER_ADMIN";

            if (esAdmin)
            {
                return new ChatUserContextDto
                {
                    UsuarioId = userId,
                    Rol = rol,
                    NombreCompleto = nombre,
                    EsAdmin = true,
                    PuedeFinanzas = true,
                    PuedeCobranzas = true,
                    PuedeLiquidaciones = true,
                    PuedeNomina = true,
                    PuedeAdelantos = true,
                    PuedeGastos = true,
                    PuedeBcv = true,
                    PuedeFlota = true,
                    PuedeCalidad = true,
                    PuedeReceptoria = true,
                    PuedeRutas = true,
                    PuedeReportes = true,
                    PuedeCatalogos = true,
                    PuedeSistema = true,
                };
            }

            // Evaluar permisos RBAC reales desde caché (0 hardcodeo de roles operativos)
            var tCobranzas = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "ABONOS_COMPANIAS_VER", "ABONOS_VER", "ADMINISTRACION_VER" });
            var tLiquidaciones = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "LIQUIDACIONES_VER", "ADMINISTRACION_VER" });
            var tNomina = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "PAGOS_PERSONAL_VER", "HISTORIAL_PAGOS_VER", "ADMINISTRACION_VER" });
            var tAdelantos = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "ADELANTOS_FINCAS_VER", "ADELANTOS_PERSONAL_VER", "ADELANTOS_RECEPTORIA_VER", "ADMINISTRACION_VER" });
            var tGastos = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "GASTOS_VER", "GASTOS_CONFIGURAR", "ADMINISTRACION_VER" });
            var tBcv = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "HISTORIAL_BCV_VER", "ADMINISTRACION_VER", "LIQUIDACIONES_VER" });
            var tFlota = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "CAMIONES_VER", "COMBUSTIBLE_VER", "HISTORIAL_CAMIONES_VER", "REPUESTOS_VER" });
            var tCalidad = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "CALIDAD_LECHE_VER", "CALIDAD_VER" });
            var tReceptoria = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "ENTREGAS_VER", "BALANCE_LECHE_VER" });
            var tRutas = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "RUTAS_VER", "CONTROL_RUTAS_VER", "RUTAS_PLANIFICACION_VER" });
            var tReportes = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "REPORTES_VER" });
            var tCatalogos = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "FINCAS_VER", "PROPIETARIOS_VER", "COMPANIAS_VER", "CONDUCTORES_VER" });
            var tSistema = _authPermisos.TieneAlgunPermisoAsync(userId, rol, new[] { "USUARIOS_VER", "PERMISOS_VER", "CONFIGURACION_VER" });

            await Task.WhenAll(
                tCobranzas, tLiquidaciones, tNomina, tAdelantos, tGastos, tBcv,
                tFlota, tCalidad, tReceptoria, tRutas, tReportes, tCatalogos, tSistema);

            var puedeFinanzas = tCobranzas.Result || tLiquidaciones.Result || tNomina.Result || tAdelantos.Result || tGastos.Result;

            return new ChatUserContextDto
            {
                UsuarioId = userId,
                Rol = rol,
                NombreCompleto = nombre,
                EsAdmin = false,
                PuedeFinanzas = puedeFinanzas,
                PuedeCobranzas = tCobranzas.Result,
                PuedeLiquidaciones = tLiquidaciones.Result,
                PuedeNomina = tNomina.Result,
                PuedeAdelantos = tAdelantos.Result,
                PuedeGastos = tGastos.Result,
                PuedeBcv = tBcv.Result && puedeFinanzas,
                PuedeFlota = tFlota.Result,
                PuedeCalidad = tCalidad.Result,
                PuedeReceptoria = tReceptoria.Result,
                PuedeRutas = tRutas.Result,
                PuedeReportes = tReportes.Result,
                PuedeCatalogos = tCatalogos.Result,
                PuedeSistema = tSistema.Result,
            };
        }

        [HttpPost("analizar")]
        public async Task<IActionResult> Analizar([FromBody] ChatRequestDto dto)
        {
            try
            {
                var userCtx = await ConstruirContextoUsuarioAsync();
                var result = await _chatRepository.AnalizarDatosSistemaAsync(dto ?? new ChatRequestDto(), userCtx);
                return Ok(result);
            }
            catch (Exception ex)
            {
                _logger?.LogError(ex, "Error procesando el análisis de datos del asistente virtual.");
                return StatusCode(500, new { error = "Error procesando el análisis de datos. Intenta nuevamente.", message = "Error procesando el análisis de datos. Intenta nuevamente." });
            }
        }

        [HttpGet("sugerencias")]
        public async Task<IActionResult> ObtenerSugerencias([FromQuery] string? rutaActual = null)
        {
            try
            {
                var userCtx = await ConstruirContextoUsuarioAsync();
                var sugerencias = await _chatRepository.ObtenerSugerenciasPromptAsync(userCtx, rutaActual);
                return Ok(sugerencias);
            }
            catch (Exception ex)
            {
                _logger?.LogError(ex, "Error al obtener sugerencias del asistente virtual.");
                return StatusCode(500, new { error = "Error al obtener sugerencias del chat. Intenta nuevamente.", message = "Error al obtener sugerencias del chat. Intenta nuevamente." });
            }
        }
    }
}
