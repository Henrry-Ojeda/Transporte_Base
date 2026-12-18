using System;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using TrazaLac.API.Security;
using TrazaLac.Core.DTOs;
using TrazaLac.Infrastructure.Repositories;
using TrazaLac.Infrastructure.Services;

namespace TrazaLac.API.Controllers
{
    [ApiController]
    [Route("api/notificaciones")]
    [Authorize]
    public class NotificacionesController : ControllerBase
    {
        private readonly INotificacionesRepository _notificacionesRepository;
        private readonly IFirebaseFcmService _fcmService;
        private readonly TrazaLac.API.Services.ActualizacionAppPushWorker _updatePushWorker;

        public NotificacionesController(
            INotificacionesRepository notificacionesRepository,
            IFirebaseFcmService fcmService,
            TrazaLac.API.Services.ActualizacionAppPushWorker updatePushWorker)
        {
            _notificacionesRepository = notificacionesRepository;
            _fcmService = fcmService;
            _updatePushWorker = updatePushWorker;
        }

        private int GetCurrentUserId()
        {
            var idClaim = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("id")?.Value ?? User.FindFirst("sub")?.Value;
            return int.TryParse(idClaim, out var id) ? id : 0;
        }

        [HttpGet("mis-notificaciones")]
        public async Task<IActionResult> ObtenerMisNotificaciones([FromQuery] int limite = 30)
        {
            try
            {
                var userId = GetCurrentUserId();
                if (userId <= 0) return Unauthorized(new { message = "Usuario no identificado." });

                var lista = await _notificacionesRepository.ObtenerMisNotificacionesAsync(userId, limite);
                return Ok(lista ?? Enumerable.Empty<NotificacionMovilDto>());
            }
            catch (Exception)
            {
                return Ok(Enumerable.Empty<NotificacionMovilDto>());
            }
        }

        [HttpPut("{id}/leer")]
        public async Task<IActionResult> MarcarLeida([FromRoute] long id)
        {
            var userId = GetCurrentUserId();
            if (userId <= 0) return Unauthorized(new { message = "Usuario no identificado." });

            var ok = await _notificacionesRepository.MarcarComoLeidaAsync(id, userId);
            return Ok(new { success = ok });
        }

        [HttpPut("marcar-todas-leidas")]
        public async Task<IActionResult> MarcarTodasLeidas()
        {
            var userId = GetCurrentUserId();
            if (userId <= 0) return Unauthorized(new { message = "Usuario no identificado." });

            var ok = await _notificacionesRepository.MarcarTodasComoLeidasAsync(userId);
            return Ok(new { success = ok });
        }

        [HttpPost("enviar")]
        [RequirePermission("CONTROL_RUTAS_EDITAR", "RUTAS_EDITAR", "USUARIOS_VER")]
        public async Task<IActionResult> EnviarNotificacion([FromBody] CrearNotificacionMovilDto dto)
        {
            if (dto.UsuarioId <= 0 || string.IsNullOrWhiteSpace(dto.Titulo))
            {
                return BadRequest(new { message = "UsuarioId y Titulo son obligatorios." });
            }

            var id = await _notificacionesRepository.CrearNotificacionAsync(dto);
            return Ok(new { success = true, id });
        }

        [HttpPost("suscribir-push")]
        public async Task<IActionResult> SuscribirPush([FromBody] SuscripcionPushDto dto)
        {
            var userId = GetCurrentUserId();
            if (userId <= 0 && dto.UsuarioId.HasValue && dto.UsuarioId.Value > 0)
            {
                userId = dto.UsuarioId.Value;
            }
            if (userId <= 0) return Unauthorized(new { message = "Usuario no identificado." });
            if (string.IsNullOrWhiteSpace(dto.Endpoint) || string.IsNullOrWhiteSpace(dto.P256dh) || string.IsNullOrWhiteSpace(dto.Auth))
            {
                return BadRequest(new { message = "Datos de suscripción incompletos." });
            }

            var ok = await _notificacionesRepository.GuardarSuscripcionPushAsync(userId, dto);
            return Ok(new { success = ok, message = "Dispositivo suscrito a notificaciones Push a nivel de SO." });
        }

        [HttpPost("push/registrar-token")]
        public async Task<IActionResult> RegistrarTokenFcm([FromBody] RegistrarTokenFcmRequest dto)
        {
            var userId = GetCurrentUserId();
            if (userId <= 0) return Unauthorized(new { message = "Usuario no identificado." });
            if (string.IsNullOrWhiteSpace(dto?.Token))
                return BadRequest(new { message = "Token FCM requerido." });

            var ok = await _notificacionesRepository.GuardarTokenFcmAsync(
                userId,
                dto.Token,
                string.IsNullOrWhiteSpace(dto.Plataforma) ? "android" : dto.Plataforma,
                dto.AppVersion);
            return Ok(new { success = ok });
        }

        [HttpPost("push/desactivar-token")]
        public async Task<IActionResult> DesactivarTokenFcm([FromBody] RegistrarTokenFcmRequest dto)
        {
            var userId = GetCurrentUserId();
            if (userId <= 0) return Unauthorized(new { message = "Usuario no identificado." });
            if (string.IsNullOrWhiteSpace(dto?.Token))
                return BadRequest(new { message = "Token FCM requerido." });

            await _notificacionesRepository.DesactivarTokenFcmAsync(dto.Token.Trim());
            return Ok(new { success = true });
        }

        /// <summary>
        /// Dispara inmediatamente el chequeo y notificación Push + Campana de app-version.json
        /// en todas las empresas activas de TrazaLac (sin esperar el ciclo de polling del worker).
        /// </summary>
        [HttpPost("push/disparar-actualizacion")]
        [Authorize(Roles = "ADMIN,SUPERADMIN")]
        public async Task<IActionResult> DispararActualizacionInmediata([FromQuery] bool forzar = false, CancellationToken ct = default)
        {
            if (!_fcmService.EstaConfigurado)
                return StatusCode(503, new { message = "Firebase FCM no está configurado en el servidor." });

            var resultados = await _updatePushWorker.RevisarYNotificarAhoraAsync(forzar, ct);
            return Ok(new
            {
                success = true,
                totalEmpresas = resultados.Count,
                resultados
            });
        }

        [HttpPost("push/enviar-actualizacion")]
        [Authorize(Roles = "ADMIN,SUPERADMIN")]
        public async Task<IActionResult> EnviarPushActualizacion([FromBody] EnviarPushActualizacionRequest dto)
        {
            if (!_fcmService.EstaConfigurado)
                return StatusCode(503, new { message = "Firebase FCM no está configurado en el servidor." });

            var version = string.IsNullOrWhiteSpace(dto?.Version) ? "nueva" : dto.Version.Trim();
            var apkUrl = string.IsNullOrWhiteSpace(dto?.ApkUrl)
                ? "https://transporte-base.vercel.app/downloads/trazalac-app-movil.apk"
                : dto.ApkUrl.Trim();
            var titulo = string.IsNullOrWhiteSpace(dto?.Titulo)
                ? $"🚀 Nueva actualización TrazaLac v{version}"
                : dto.Titulo.Trim();
            var cuerpo = string.IsNullOrWhiteSpace(dto?.Notas)
                ? "Hay una nueva versión disponible. Toca aquí para descargar e instalar sin perder tus datos."
                : dto.Notas.Trim();

            var tokens = (await _notificacionesRepository.ObtenerTokensFcmActivosAsync(dto?.UsuarioId)).ToList();
            int enviados = 0;
            int fallidos = 0;
            int desactivados = 0;

            var data = new Dictionary<string, string>
            {
                ["tipo"] = "ACTUALIZACION_APP",
                ["version"] = version,
                ["apkUrl"] = apkUrl
            };

            foreach (var item in tokens)
            {
                var (ok, invalido, _) = await _fcmService.EnviarPushAsync(item.Token, titulo, cuerpo, data);
                if (ok)
                {
                    enviados++;
                }
                else
                {
                    fallidos++;
                    if (invalido)
                    {
                        await _notificacionesRepository.DesactivarTokenFcmAsync(item.Token);
                        desactivados++;
                    }
                }
            }

            return Ok(new
            {
                success = true,
                totalDispositivos = tokens.Count,
                enviados,
                fallidos,
                desactivados
            });
        }

        [HttpGet("vapid-public-key")]
        [AllowAnonymous]
        public IActionResult ObtenerVapidPublicKey()
        {
            return Ok(new { publicKey = "BLaD6DOWHSNTZ2TVY91CnRLuOCb8p9NpUv4AGslQ_Cp1vg3oiHA7MIR-qF74ZxzkHKp1ucbg2kVMU61S4IpxRHo" });
        }

        [HttpPost("probar-push-diferido")]
        [RequirePermission("CONTROL_RUTAS_EDITAR", "RUTAS_EDITAR", "USUARIOS_VER")]
        public async Task<IActionResult> ProbarPushDiferido([FromQuery] int segundos = 5, [FromQuery] int? usuarioId = null)
        {
            var userId = GetCurrentUserId();
            if (userId <= 0 && usuarioId.HasValue && usuarioId.Value > 0)
            {
                userId = usuarioId.Value;
            }
            if (userId <= 0) return Unauthorized(new { message = "Usuario no identificado." });

            _ = Task.Run(async () =>
            {
                await Task.Delay(Math.Max(1, segundos) * 1000);
                await _notificacionesRepository.EnviarWebPushAsync(
                    userId, 
                    "🚨 AVISO DE RUTA (Pantalla Bloqueada)", 
                    "Prueba de notificación recibida con la pantalla apagada / teléfono bloqueado."
                );
            });

            return Ok(new { success = true, message = $"Notificación programada en {segundos} segundos. ¡Bloquea tu pantalla ahora para probarla!" });
        }
    }

    public class RegistrarTokenFcmRequest
    {
        public string Token { get; set; } = string.Empty;
        public string? Plataforma { get; set; }
        public string? AppVersion { get; set; }
    }

    public class EnviarPushActualizacionRequest
    {
        public string Version { get; set; } = string.Empty;
        public string? ApkUrl { get; set; }
        public string? Titulo { get; set; }
        public string? Notas { get; set; }
        public int? UsuarioId { get; set; }
    }
}

