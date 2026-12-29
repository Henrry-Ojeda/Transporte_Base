using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using TrazaLac.API.Security;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Interfaces;
using TrazaLac.Infrastructure.Repositories;
using TrazaLac.Infrastructure.Services;

namespace TrazaLac.API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class ConfiguracionController : ControllerBase
    {
        private readonly IConfiguracionRepository _configRepo;
        private readonly IUsuariosRepository _usuariosRepo;
        private readonly ITenantService _tenantService;

        public ConfiguracionController(
            IConfiguracionRepository configRepo,
            IUsuariosRepository usuariosRepo,
            ITenantService tenantService)
        {
            _configRepo = configRepo;
            _usuariosRepo = usuariosRepo;
            _tenantService = tenantService;
        }

        /// <summary>
        /// Devuelve el consumo actual del plan SaaS contratado (Usuarios, Camiones y Vigencia).
        /// </summary>
        [HttpGet("plan-consumo")]
        public async Task<IActionResult> ObtenerConsumoPlan()
        {
            var lim = _tenantService.GetPlanLimits();
            var usuariosActivos = (await _usuariosRepo.ObtenerUsuariosAsync(null, soloActivos: true)).Count();
            var camionesActivos = (await _usuariosRepo.ObtenerCamionesAsync(soloActivos: true)).Count();
            return Ok(new
            {
                planNombre = lim.PlanNombre,
                maxUsuarios = lim.MaxUsuarios,
                usuariosActivos,
                maxCamiones = lim.MaxCamiones,
                camionesActivos,
                fechaVencimiento = lim.FechaVencimiento,
                diasRestantes = lim.DiasRestantes
            });
        }

        // ====================================================================
        // PARÁMETROS DEL SISTEMA
        // ====================================================================
        [HttpGet("parametros")]
        public async Task<IActionResult> ObtenerParametros([FromQuery] string? categoria = null)
        {
            var parametros = await _configRepo.ObtenerParametrosAsync(categoria);
            return Ok(parametros);
        }

        [HttpGet("parametros/{clave}")]
        public async Task<IActionResult> ObtenerParametroPorClave([FromRoute] string clave)
        {
            var param = await _configRepo.ObtenerParametroPorClaveAsync(clave);
            if (param == null) return NotFound(new { message = $"Parámetro '{clave}' no encontrado." });
            return Ok(param);
        }

        [HttpPost("parametros")]
        [RequirePermission("CONFIGURACION_VER", "USUARIOS_VER")]
        public async Task<IActionResult> GuardarParametro([FromBody] GuardarParametroDto dto)
        {
            if (string.IsNullOrWhiteSpace(dto.Clave))
                return BadRequest(new { message = "La clave del parámetro es obligatoria." });

            var username = User.Identity?.Name ?? "SISTEMA";
            var ok = await _configRepo.GuardarParametroAsync(dto, username);
            if (!ok) return BadRequest(new { message = "No se pudo guardar el parámetro." });

            return Ok(new { message = "Parámetro guardado exitosamente." });
        }

        [HttpDelete("parametros/{clave}")]
        [RequirePermission("CONFIGURACION_VER", "USUARIOS_VER")]
        public async Task<IActionResult> EliminarParametro([FromRoute] string clave)
        {
            var ok = await _configRepo.EliminarParametroAsync(clave);
            if (!ok) return NotFound(new { message = $"Parámetro '{clave}' no encontrado o no pudo ser eliminado." });
            return Ok(new { message = $"Parámetro '{clave}' eliminado exitosamente." });
        }

        // ====================================================================
        // POLÍTICA DE GPS OBLIGATORIO EN APPS MÓVILES (PWA & EXPO)
        // ====================================================================
        private const string CLAVE_GPS_OBLIGATORIO_APPS = "GPS_OBLIGATORIO_APPS";

        [HttpGet("gps-politica")]
        public async Task<IActionResult> ObtenerPoliticaGpsApps()
        {
            var param = await _configRepo.ObtenerParametroPorClaveAsync(CLAVE_GPS_OBLIGATORIO_APPS);
            bool obligatorio = true; // Por defecto activo (solo para Chofer y Admin)
            if (param != null && !string.IsNullOrWhiteSpace(param.Valor))
            {
                var v = param.Valor.Trim().ToLowerInvariant();
                obligatorio = v != "false" && v != "0" && v != "no" && v != "off";
            }

            return Ok(new
            {
                gpsObligatorioApps = obligatorio,
                rolesAplicables = new[] { "CHOFER", "ADMIN" },
                actualizadoPor = param?.ModificadoPor,
                fechaActualizacion = param?.FechaModificacion
            });
        }

        public sealed class GuardarPoliticaGpsRequest
        {
            public bool GpsObligatorioApps { get; set; }
        }

        [HttpPost("gps-politica")]
        [RequirePermission("CONFIGURACION_VER", "USUARIOS_VER")]
        public async Task<IActionResult> GuardarPoliticaGpsApps([FromBody] GuardarPoliticaGpsRequest req)
        {
            var username = User.Identity?.Name ?? "SISTEMA";
            var dto = new GuardarParametroDto
            {
                Clave = CLAVE_GPS_OBLIGATORIO_APPS,
                Valor = req.GpsObligatorioApps ? "true" : "false",
                Categoria = "GPS",
                Descripcion = "Habilita o deshabilita el GPS obligatorio en Apps Móviles (PWA y Expo). Si está activo aplica únicamente a Chofer y Admin; si está desactivado no se exige ni solicita ubicación."
            };
            var ok = await _configRepo.GuardarParametroAsync(dto, username);
            if (!ok) return BadRequest(new { message = "No se pudo actualizar la política de GPS." });

            return Ok(new
            {
                gpsObligatorioApps = req.GpsObligatorioApps,
                actualizadoPor = username,
                fechaActualizacion = DateTime.UtcNow,
                message = req.GpsObligatorioApps
                    ? "GPS obligatorio HABILITADO en Apps (aplica solo a Chofer y Admin)."
                    : "GPS obligatorio DESHABILITADO en Apps (no se exigirá ni solicitará ubicación)."
            });
        }

        // ====================================================================
        // POLÍTICA DE VERIFICACIÓN IA (GEMINI) DE RECIBOS EN APPS MÓVILES
        // ====================================================================
        private const string CLAVE_OCR_RECIBO_IA_ACTIVO = "OCR_RECIBO_IA_ACTIVO";

        [HttpGet("ocr-recibo-politica")]
        public async Task<IActionResult> ObtenerPoliticaOcrRecibo()
        {
            var param = await _configRepo.ObtenerParametroPorClaveAsync(CLAVE_OCR_RECIBO_IA_ACTIVO);
            bool activo = true; // Activo por defecto
            if (param != null && !string.IsNullOrWhiteSpace(param.Valor))
            {
                var v = param.Valor.Trim().ToLowerInvariant();
                activo = v != "false" && v != "0" && v != "no" && v != "off";
            }

            return Ok(new
            {
                ocrReciboIaActivo = activo,
                actualizadoPor = param?.ModificadoPor,
                fechaActualizacion = param?.FechaModificacion
            });
        }

        public sealed class GuardarPoliticaOcrReciboRequest
        {
            public bool OcrReciboIaActivo { get; set; }
        }

        [HttpPost("ocr-recibo-politica")]
        [RequirePermission("CONFIGURACION_VER", "USUARIOS_VER")]
        public async Task<IActionResult> GuardarPoliticaOcrRecibo([FromBody] GuardarPoliticaOcrReciboRequest req)
        {
            var username = User.Identity?.Name ?? "SISTEMA";
            var dto = new GuardarParametroDto
            {
                Clave = CLAVE_OCR_RECIBO_IA_ACTIVO,
                Valor = req.OcrReciboIaActivo ? "true" : "false",
                Categoria = "IA",
                Descripcion = "Habilita o deshabilita la lectura automática con Gemini IA de los litros en la foto del recibo de finca (online y en segundo plano al sincronizar offline)."
            };
            var ok = await _configRepo.GuardarParametroAsync(dto, username);
            if (!ok) return BadRequest(new { message = "No se pudo actualizar la configuración de verificación IA de recibos." });

            return Ok(new
            {
                ocrReciboIaActivo = req.OcrReciboIaActivo,
                actualizadoPor = username,
                fechaActualizacion = DateTime.UtcNow,
                message = req.OcrReciboIaActivo
                    ? "Verificación IA de recibos HABILITADA para esta empresa."
                    : "Verificación IA de recibos DESHABILITADA para esta empresa."
            });
        }

        // ====================================================================
        // REGLAS DE NOTIFICACIONES POR EVENTO, CANAL (CAMPANA / PUSH) Y ROL
        // ====================================================================
        [HttpGet("notificaciones-reglas")]
        [RequirePermission("CONFIGURACION_VER", "ADMINISTRACION_VER")]
        public async Task<IActionResult> ObtenerReglasNotificaciones()
        {
            var connStr = _tenantService.GetConnectionString();
            var cfg = await NotificacionesPoliticaHelper.ObtenerConfiguracionAsync(connStr, ignorarCache: true);
            return Ok(cfg);
        }

        [HttpPost("notificaciones-reglas")]
        [RequirePermission("CONFIGURACION_VER", "USUARIOS_VER", "ADMINISTRACION_VER")]
        public async Task<IActionResult> GuardarReglasNotificaciones([FromBody] GuardarReglasNotificacionesRequestDto req)
        {
            if (req?.Eventos == null || req.Eventos.Count == 0)
                return BadRequest(new { message = "Debe enviar al menos una regla de notificación." });

            var username = User.Identity?.Name ?? "SISTEMA";
            var json = NotificacionesPoliticaHelper.SerializarReglas(req.Eventos);
            var dto = new GuardarParametroDto
            {
                Clave = NotificacionesPoliticaHelper.CLAVE_PARAMETRO,
                Valor = json,
                Categoria = "NOTIFICACIONES",
                Descripcion = "Reglas personalizadas de notificaciones por evento, canal (Campana Web/PWA/Expo vs Push móvil FCM) y roles de TB_ROLES."
            };
            var ok = await _configRepo.GuardarParametroAsync(dto, username);
            if (!ok) return BadRequest(new { message = "No se pudo guardar la configuración de notificaciones." });

            var connStr = _tenantService.GetConnectionString();
            NotificacionesPoliticaHelper.InvalidarCache(connStr);
            var updated = await NotificacionesPoliticaHelper.ObtenerConfiguracionAsync(connStr, ignorarCache: true);

            return Ok(new
            {
                success = true,
                message = "Configuración de notificaciones guardada. Aplica de inmediato en Web, PWA y App Expo.",
                config = updated
            });
        }

        // ====================================================================
        // TIPOS DE LECHE Y FACTORES DE PRECIO (CRUD)
        // ====================================================================
        [HttpGet("tipos-leche")]
        public async Task<IActionResult> ObtenerTiposLeche([FromQuery] bool soloActivos = false)
        {
            var tipos = await _configRepo.ObtenerTiposLecheAsync(soloActivos);
            return Ok(tipos);
        }

        [HttpGet("tipos-leche/{id}")]
        public async Task<IActionResult> ObtenerTipoLechePorId([FromRoute] int id)
        {
            var tipo = await _configRepo.ObtenerTipoLechePorIdAsync(id);
            if (tipo == null) return NotFound(new { message = "Tipo de leche no encontrado." });
            return Ok(tipo);
        }

        [HttpPost("tipos-leche")]
        [RequirePermission("CONFIGURACION_VER", "USUARIOS_VER")]
        public async Task<IActionResult> GuardarTipoLeche([FromBody] GuardarTipoLecheDto dto)
        {
            if (string.IsNullOrWhiteSpace(dto.Codigo) || string.IsNullOrWhiteSpace(dto.Nombre))
                return BadRequest(new { message = "El código y el nombre del tipo de leche son obligatorios." });

            var ok = await _configRepo.GuardarTipoLecheAsync(dto);
            if (!ok) return BadRequest(new { message = "No se pudo guardar el tipo de leche." });

            return Ok(new { message = "Tipo de leche guardado exitosamente." });
        }

        [HttpPut("tipos-leche/{id}/toggle")]
        [RequirePermission("CONFIGURACION_VER", "USUARIOS_VER")]
        public async Task<IActionResult> ToggleTipoLeche([FromRoute] int id, [FromBody] bool activo)
        {
            var tipo = await _configRepo.ObtenerTipoLechePorIdAsync(id);
            if (tipo == null) return NotFound(new { message = "Tipo de leche no encontrado." });

            var currentUserRole = User.Claims.FirstOrDefault(c => c.Type == ClaimTypes.Role)?.Value ?? "";
            var isSuperAdmin = currentUserRole.Equals("SUPERADMIN", StringComparison.OrdinalIgnoreCase);

            if (tipo.Codigo.Equals("BUFALA", StringComparison.OrdinalIgnoreCase) && !isSuperAdmin)
            {
                return StatusCode(403, new { message = "Acceso denegado: La activación o desactivación de Búfala está licenciada y requiere permisos de SuperAdmin." });
            }

            var ok = await _configRepo.ToggleTipoLecheAsync(id, activo);
            if (!ok) return NotFound(new { message = "Tipo de leche no encontrado." });
            return Ok(new { message = $"Tipo de leche {(activo ? "activado" : "desactivado")} exitosamente." });
        }

        [HttpDelete("tipos-leche/{id}")]
        [RequirePermission("CONFIGURACION_VER", "USUARIOS_VER")]
        public async Task<IActionResult> EliminarTipoLeche([FromRoute] int id)
        {
            var ok = await _configRepo.EliminarTipoLecheAsync(id);
            if (!ok) return NotFound(new { message = "Tipo de leche no encontrado o no pudo ser eliminado." });
            return Ok(new { message = "Tipo de leche eliminado exitosamente." });
        }

        // ====================================================================
        // MENÚ DE NAVEGACIÓN DINÁMICO (Filtrado por Permisos del Usuario)
        // ====================================================================
        [HttpGet("modulos-menu")]
        public async Task<IActionResult> ObtenerModulosMenu()
        {
            var todosModulos = await _configRepo.ObtenerModulosMenuAsync(soloActivos: true);
            var rol = User.Claims.FirstOrDefault(c => c.Type == ClaimTypes.Role)?.Value ?? "";
            var permisosUsuario = User.Claims
                .Where(c => c.Type == "permiso")
                .Select(c => c.Value)
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            var esAdmin = rol.Contains("ADMIN", StringComparison.OrdinalIgnoreCase);

            var modulosPermitidos = todosModulos.Where(m =>
            {
                if (esAdmin) return true;
                if (string.IsNullOrWhiteSpace(m.PermisoRequerido)) return true;
                return permisosUsuario.Contains(m.PermisoRequerido);
            }).ToList();

            return Ok(modulosPermitidos);
        }

        [HttpGet("modulos-admin")]
        [RequirePermission("CONFIGURACION_VER", "USUARIOS_VER")]
        public async Task<IActionResult> ObtenerModulosAdmin()
        {
            var todosModulos = await _configRepo.ObtenerModulosMenuAsync(soloActivos: false);
            return Ok(todosModulos);
        }

        [HttpPut("modulos/{id}/toggle")]
        [RequirePermission("CONFIGURACION_VER", "USUARIOS_VER")]
        public async Task<IActionResult> ToggleModulo([FromRoute] int id, [FromBody] bool activo)
        {
            var currentUserRole = User.Claims.FirstOrDefault(c => c.Type == ClaimTypes.Role)?.Value ?? "";
            var isSuperAdmin = currentUserRole.Equals("SUPERADMIN", StringComparison.OrdinalIgnoreCase);

            if (!isSuperAdmin)
            {
                return StatusCode(403, new { message = "Acceso denegado: Solo el SuperAdmin tiene permisos para activar o desactivar módulos del sistema." });
            }

            var ok = await _configRepo.ToggleModuloMenuAsync(id, activo);
            if (!ok) return NotFound(new { message = "Módulo no encontrado." });
            return Ok(new { message = $"Módulo {(activo ? "activado" : "desactivado")} exitosamente." });
        }

        // ====================================================================
        // REPORTES DINÁMICOS (Filtrado por Permisos)
        // ====================================================================
        [HttpGet("reportes-config")]
        public async Task<IActionResult> ObtenerReportesConfig([FromQuery] bool soloActivos = true)
        {
            var todosReportes = await _configRepo.ObtenerReportesConfigAsync(soloActivos: soloActivos);
            var rol = User.Claims.FirstOrDefault(c => c.Type == ClaimTypes.Role)?.Value ?? "";
            var permisosUsuario = User.Claims
                .Where(c => c.Type == "permiso")
                .Select(c => c.Value)
                .ToHashSet(StringComparer.OrdinalIgnoreCase);

            var esAdmin = rol.Contains("ADMIN", StringComparison.OrdinalIgnoreCase);

            var reportesPermitidos = todosReportes.Where(r =>
            {
                if (esAdmin) return true;
                if (string.IsNullOrWhiteSpace(r.PermisoRequerido)) return true;
                return permisosUsuario.Contains(r.PermisoRequerido);
            }).ToList();

            return Ok(reportesPermitidos);
        }

        [HttpPut("reportes/{id}/toggle")]
        [RequirePermission("CONFIGURACION_VER", "USUARIOS_VER")]
        public async Task<IActionResult> ToggleReporte([FromRoute] int id, [FromBody] bool activo)
        {
            var ok = await _configRepo.ToggleReporteConfigAsync(id, activo);
            if (!ok) return NotFound(new { message = "Reporte no encontrado." });
            return Ok(new { message = $"Reporte {(activo ? "activado" : "desactivado")} exitosamente." });
        }

        // ====================================================================
        // WIDGETS DEL DASHBOARD (Filtrado por Permisos)
        // ====================================================================
        [HttpGet("widgets-dashboard")]
        public async Task<IActionResult> ObtenerWidgetsDashboard([FromQuery] bool soloActivos = true)
        {
            var todosWidgets = await _configRepo.ObtenerWidgetsDashboardAsync(soloActivos: soloActivos);
            return Ok(todosWidgets);
        }

        [HttpPut("widgets/{id}/toggle")]
        [RequirePermission("CONFIGURACION_VER", "USUARIOS_VER")]
        public async Task<IActionResult> ToggleWidget([FromRoute] int id, [FromBody] bool activo)
        {
            var ok = await _configRepo.ToggleWidgetDashboardAsync(id, activo);
            if (!ok) return NotFound(new { message = "Widget no encontrado." });
            return Ok(new { message = $"Widget {(activo ? "activado" : "desactivado")} exitosamente." });
        }
    }
}
