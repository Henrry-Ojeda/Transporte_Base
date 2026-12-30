using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using TrazaLac.API.Security;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Interfaces;
using TrazaLac.Core.Services;
using TrazaLac.Infrastructure.Repositories;
using TrazaLac.Infrastructure.Services;

namespace TrazaLac.API.Controllers
{
    [Authorize]
    [ApiController]
    [Route("api/gastos-operativos")]
    public class GastosOperativosController : ControllerBase
    {
        private readonly IGastosOperativosRepository _repo;
        private readonly IEvolutionWhatsAppService _evolution;
        private readonly IGeminiGastosOcrService _geminiGastos;
        private readonly INotificacionesRepository _notificaciones;
        private readonly ITenantService _tenantService;
        private readonly ILogger<GastosOperativosController> _logger;

        public GastosOperativosController(
            IGastosOperativosRepository repo,
            IEvolutionWhatsAppService evolution,
            IGeminiGastosOcrService geminiGastos,
            INotificacionesRepository notificaciones,
            ITenantService tenantService,
            ILogger<GastosOperativosController> logger)
        {
            _repo = repo;
            _evolution = evolution;
            _geminiGastos = geminiGastos;
            _notificaciones = notificaciones;
            _tenantService = tenantService;
            _logger = logger;
        }

        private int ObtenerUsuarioId()
        {
            var raw = User.FindFirstValue(ClaimTypes.NameIdentifier) ?? User.FindFirst("id")?.Value;
            return int.TryParse(raw, out var id) ? id : 0;
        }

        private string ObtenerNombreUsuario()
        {
            return User.FindFirstValue(ClaimTypes.Name)
                ?? User.FindFirst("nombre")?.Value
                ?? "Administrador";
        }

        private static DateTime AhoraVenezuela() => DateTime.UtcNow.AddHours(-4);

        private static string GenerarSecretoSeguro()
        {
            return Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
        }

        private string ObtenerInstanceNameTenant()
        {
            var code = _tenantService.GetTenantCode();
            return GastosOperativosCalculador.SanitizarInstanceName(code);
        }

        // =====================================================================
        // 1. CONEXIÓN WHATSAPP (QR / CAMBIO DE NÚMERO / GRUPOS REALES)
        // =====================================================================

        [HttpGet("whatsapp/estado")]
        [RequirePermission("GASTOS_VER")]
        public async Task<IActionResult> ObtenerEstadoWhatsApp()
        {
            var instancia = await _repo.ObtenerInstanciaAsync();
            var instanceName = instancia?.InstanceName ?? ObtenerInstanceNameTenant();

            string estadoVivo = instancia?.EstadoConexion ?? "DESCONECTADO";
            if (_evolution.EstaConfigurado && instancia != null)
            {
                estadoVivo = await _evolution.ObtenerEstadoInstanciaAsync(instanceName);
                if (!string.Equals(estadoVivo, instancia.EstadoConexion, StringComparison.OrdinalIgnoreCase))
                {
                    await _repo.ActualizarEstadoConexionAsync(estadoVivo);
                }
            }

            return Ok(new WhatsAppInstanciaDto
            {
                Id = instancia?.Id ?? 0,
                InstanceName = instanceName,
                NumeroTelefono = instancia?.NumeroTelefono,
                EstadoConexion = _evolution.EstaConfigurado ? estadoVivo : "NO_CONFIGURADO",
                Activo = instancia?.Activo ?? true,
                UltimaConexion = instancia?.UltimaConexion,
                EvolutionConfigurado = _evolution.EstaConfigurado,
                MensajeEstado = !_evolution.EstaConfigurado
                    ? "Falta configurar EVOLUTION_API_URL y EVOLUTION_API_KEY en el servidor."
                    : estadoVivo == "CONECTADO"
                        ? "WhatsApp conectado y escuchando los grupos vinculados."
                        : "Desconectado. Ingresa el número de teléfono y escanea el QR para vincular."
            });
        }

        [HttpPost("whatsapp/conectar")]
        [RequirePermission("GASTOS_CONFIGURAR")]
        public async Task<IActionResult> ConectarWhatsApp([FromBody] ConectarWhatsAppRequestDto dto)
        {
            if (!_evolution.EstaConfigurado)
                return StatusCode(503, new { message = "Evolution API no está configurado en el servidor." });

            var telefono = (dto?.NumeroTelefono ?? string.Empty).Trim();
            var empresaCodigo = _tenantService.GetTenantCode();
            var existente = await _repo.ObtenerInstanciaAsync();
            var instanceName = existente?.InstanceName ?? ObtenerInstanceNameTenant();
            var secret = !string.IsNullOrWhiteSpace(existente?.WebhookSecret) ? existente.WebhookSecret : GenerarSecretoSeguro();

            await _repo.UpsertInstanciaAsync(instanceName, string.IsNullOrWhiteSpace(telefono) ? existente?.NumeroTelefono : telefono, "CONECTANDO", secret);

            var qrResp = await _evolution.CrearOConectarInstanciaAsync(instanceName, empresaCodigo, secret, telefono);
            if (qrResp.EstadoConexion == "CONECTADO")
            {
                await _repo.ActualizarEstadoConexionAsync("CONECTADO", telefono);
            }

            return Ok(qrResp);
        }

        [HttpGet("whatsapp/qr")]
        [RequirePermission("GASTOS_CONFIGURAR")]
        public async Task<IActionResult> ObtenerQr()
        {
            var instancia = await _repo.ObtenerInstanciaAsync();
            if (instancia == null)
                return NotFound(new { message = "Primero ingresa el número de teléfono y pulsa Conectar WhatsApp." });

            var qrResp = await _evolution.ObtenerQrAsync(instancia.InstanceName, instancia.NumeroTelefono);
            if (qrResp.EstadoConexion == "CONECTADO")
            {
                await _repo.ActualizarEstadoConexionAsync("CONECTADO");
            }
            return Ok(qrResp);
        }

        [HttpPost("whatsapp/cambiar-numero")]
        [RequirePermission("GASTOS_CONFIGURAR")]
        public async Task<IActionResult> CambiarNumeroWhatsApp([FromBody] ConectarWhatsAppRequestDto dto)
        {
            if (!_evolution.EstaConfigurado)
                return StatusCode(503, new { message = "Evolution API no está configurado en el servidor." });

            var nuevoTelefono = (dto?.NumeroTelefono ?? string.Empty).Trim();
            if (string.IsNullOrWhiteSpace(nuevoTelefono))
                return BadRequest(new { message = "Debes indicar el nuevo número de teléfono." });

            var empresaCodigo = _tenantService.GetTenantCode();
            var existente = await _repo.ObtenerInstanciaAsync();
            var instanceName = existente?.InstanceName ?? ObtenerInstanceNameTenant();
            var secret = !string.IsNullOrWhiteSpace(existente?.WebhookSecret) ? existente.WebhookSecret : GenerarSecretoSeguro();

            // 1. Cerrar sesión del número anterior SIN borrar historial ni grupos configurados
            await _evolution.DesconectarInstanciaAsync(instanceName);
            await Task.Delay(800);

            // 2. Guardar nuevo número y generar QR limpio
            await _repo.UpsertInstanciaAsync(instanceName, nuevoTelefono, "CONECTANDO", secret);
            var qrResp = await _evolution.CrearOConectarInstanciaAsync(instanceName, empresaCodigo, secret, nuevoTelefono);

            return Ok(qrResp);
        }

        [HttpPost("whatsapp/desconectar")]
        [RequirePermission("GASTOS_CONFIGURAR")]
        public async Task<IActionResult> DesconectarWhatsApp()
        {
            var instancia = await _repo.ObtenerInstanciaAsync();
            if (instancia == null)
                return Ok(new { message = "No hay instancia activa." });

            await _evolution.DesconectarInstanciaAsync(instancia.InstanceName);
            await _repo.ActualizarEstadoConexionAsync("DESCONECTADO");
            return Ok(new { message = "WhatsApp desconectado. Tus grupos y gastos históricos se mantienen intactos." });
        }

        [HttpGet("whatsapp/grupos-disponibles")]
        [RequirePermission("GASTOS_CONFIGURAR")]
        public async Task<IActionResult> ObtenerGruposDisponiblesWhatsApp()
        {
            var instancia = await _repo.ObtenerInstanciaAsync();
            if (instancia == null)
                return BadRequest(new { message = "Primero conecta un número de WhatsApp." });

            var estado = await _evolution.ObtenerEstadoInstanciaAsync(instancia.InstanceName);
            if (estado != "CONECTADO")
                return BadRequest(new { message = "El número de WhatsApp no está conectado. Escanea el QR primero." });

            var gruposWa = await _evolution.ObtenerGruposAsync(instancia.InstanceName);
            var gruposConfig = await _repo.ObtenerGruposAsync(AhoraVenezuela().Date);
            var mapPorJid = gruposConfig
                .Where(g => !string.IsNullOrWhiteSpace(g.WhatsAppGroupJid))
                .GroupBy(g => g.WhatsAppGroupJid!.Trim().ToLowerInvariant())
                .ToDictionary(g => g.Key, g => g.First().Id);

            foreach (var g in gruposWa)
            {
                if (mapPorJid.TryGetValue(g.Jid.ToLowerInvariant(), out var linkedId))
                {
                    g.YaVinculado = true;
                    g.GrupoGastoVinculadoId = linkedId;
                    if (!string.IsNullOrWhiteSpace(g.Nombre))
                    {
                        await _repo.SincronizarNombreWhatsAppPorJidAsync(g.Jid, g.Nombre);
                    }
                }
            }

            return Ok(gruposWa);
        }

        // =====================================================================
        // 2. GRUPOS DE GASTOS Y LÍMITES DIARIOS
        // =====================================================================

        [HttpGet("grupos")]
        [RequirePermission("GASTOS_VER")]
        public async Task<IActionResult> ObtenerGrupos([FromQuery] DateTime? fecha = null, [FromQuery] bool verificarMiembroWa = false)
        {
            var fechaRef = (fecha ?? AhoraVenezuela()).Date;
            var grupos = await _repo.ObtenerGruposAsync(fechaRef);

            if (verificarMiembroWa && _evolution.EstaConfigurado)
            {
                var inst = await _repo.ObtenerInstanciaAsync();
                if (inst != null && await _evolution.ObtenerEstadoInstanciaAsync(inst.InstanceName) == "CONECTADO")
                {
                    var waGroups = await _evolution.ObtenerGruposAsync(inst.InstanceName);
                    var waMap = waGroups
                        .GroupBy(w => w.Jid.Trim().ToLowerInvariant())
                        .ToDictionary(x => x.Key, x => x.First().Nombre);

                    foreach (var g in grupos)
                    {
                        if (!string.IsNullOrWhiteSpace(g.WhatsAppGroupJid))
                        {
                            var jidKey = g.WhatsAppGroupJid.Trim().ToLowerInvariant();
                            if (waMap.TryGetValue(jidKey, out var nombreActualWa))
                            {
                                g.MiembroEnWhatsApp = true;
                                if (!string.IsNullOrWhiteSpace(nombreActualWa) &&
                                    !string.Equals((g.WhatsAppGroupNombre ?? string.Empty).Trim(), nombreActualWa.Trim(), StringComparison.Ordinal))
                                {
                                    var coincideConCentroCosto =
                                        string.Equals((g.Nombre ?? string.Empty).Trim(), (g.WhatsAppGroupNombre ?? string.Empty).Trim(), StringComparison.OrdinalIgnoreCase)
                                        || string.IsNullOrWhiteSpace(g.WhatsAppGroupNombre);

                                    await _repo.SincronizarNombreWhatsAppPorJidAsync(g.WhatsAppGroupJid, nombreActualWa);
                                    g.WhatsAppGroupNombre = nombreActualWa.Trim();
                                    if (coincideConCentroCosto)
                                    {
                                        g.Nombre = nombreActualWa.Trim();
                                    }
                                }
                            }
                            else
                            {
                                g.MiembroEnWhatsApp = false;
                            }
                        }
                    }
                }
            }

            return Ok(grupos);
        }

        [HttpPost("grupos")]
        [RequirePermission("GASTOS_CONFIGURAR")]
        public async Task<IActionResult> CrearGrupo([FromBody] GuardarGrupoGastoDto dto)
        {
            if (string.IsNullOrWhiteSpace(dto?.Nombre))
                return BadRequest(new { message = "El nombre del grupo de gasto es obligatorio." });

            if (dto.LimiteDiarioUSD < 0)
                return BadRequest(new { message = "El límite diario no puede ser negativo." });

            var id = await _repo.CrearGrupoAsync(dto);
            return Ok(new { id, message = "Grupo de gasto creado correctamente." });
        }

        [HttpPut("grupos/{id:int}")]
        [RequirePermission("GASTOS_CONFIGURAR")]
        public async Task<IActionResult> ActualizarGrupo([FromRoute] int id, [FromBody] GuardarGrupoGastoDto dto)
        {
            if (string.IsNullOrWhiteSpace(dto?.Nombre))
                return BadRequest(new { message = "El nombre del grupo de gasto es obligatorio." });

            var ok = await _repo.ActualizarGrupoAsync(id, dto);
            if (!ok) return NotFound(new { message = "Grupo de gasto no encontrado." });
            return Ok(new { message = "Grupo de gasto actualizado correctamente." });
        }

        [HttpDelete("grupos/{id:int}")]
        [RequirePermission("GASTOS_CONFIGURAR")]
        public async Task<IActionResult> EliminarGrupo([FromRoute] int id)
        {
            var ok = await _repo.EliminarGrupoAsync(id);
            if (!ok) return NotFound(new { message = "Grupo de gasto no encontrado." });
            return Ok(new { message = "Grupo eliminado/desactivado correctamente." });
        }

        // =====================================================================
        // 3. CATEGORÍAS DE GASTOS
        // =====================================================================

        [HttpGet("categorias")]
        [RequirePermission("GASTOS_VER")]
        public async Task<IActionResult> ObtenerCategorias()
        {
            return Ok(await _repo.ObtenerCategoriasAsync());
        }

        [HttpPost("categorias")]
        [RequirePermission("GASTOS_CONFIGURAR")]
        public async Task<IActionResult> CrearCategoria([FromBody] GuardarCategoriaGastoDto dto)
        {
            if (string.IsNullOrWhiteSpace(dto?.Nombre))
                return BadRequest(new { message = "El nombre de la categoría es obligatorio." });
            var id = await _repo.CrearCategoriaAsync(dto);
            return Ok(new { id, message = "Categoría creada." });
        }

        [HttpPut("categorias/{id:int}")]
        [RequirePermission("GASTOS_CONFIGURAR")]
        public async Task<IActionResult> ActualizarCategoria([FromRoute] int id, [FromBody] GuardarCategoriaGastoDto dto)
        {
            var ok = await _repo.ActualizarCategoriaAsync(id, dto);
            if (!ok) return NotFound(new { message = "Categoría no encontrada." });
            return Ok(new { message = "Categoría actualizada." });
        }

        [HttpDelete("categorias/{id:int}")]
        [RequirePermission("GASTOS_CONFIGURAR")]
        public async Task<IActionResult> EliminarCategoria([FromRoute] int id)
        {
            var ok = await _repo.EliminarCategoriaAsync(id);
            if (!ok) return NotFound(new { message = "Categoría no encontrada." });
            return Ok(new { message = "Categoría desactivada." });
        }

        // =====================================================================
        // 4. LIBRO DE GASTOS OPERATIVOS & ANÁLISIS
        // =====================================================================

        [HttpGet]
        [RequirePermission("GASTOS_VER")]
        public async Task<IActionResult> ObtenerGastos(
            [FromQuery] DateTime? fechaDesde = null,
            [FromQuery] DateTime? fechaHasta = null,
            [FromQuery] int? grupoGastoId = null,
            [FromQuery] int? categoriaId = null,
            [FromQuery] string? estado = null,
            [FromQuery] int? cicloId = null,
            [FromQuery] string? busqueda = null)
        {
            var lista = await _repo.ObtenerGastosAsync(fechaDesde, fechaHasta, grupoGastoId, categoriaId, estado, cicloId, busqueda);
            return Ok(lista);
        }

        [HttpGet("resumen")]
        [RequirePermission("GASTOS_VER")]
        public async Task<IActionResult> ObtenerResumen(
            [FromQuery] DateTime? fechaDesde = null,
            [FromQuery] DateTime? fechaHasta = null,
            [FromQuery] int? cicloId = null,
            [FromQuery] int? grupoGastoId = null)
        {
            var resumen = await _repo.ObtenerResumenAnaliticoAsync(fechaDesde, fechaHasta, cicloId, grupoGastoId);
            return Ok(resumen);
        }

        [HttpPost]
        [RequirePermission("GASTOS_CREAR")]
        public async Task<IActionResult> CrearGastoManual([FromBody] CrearGastoManualDto dto)
        {
            if (dto == null || dto.GrupoGastoId <= 0)
                return BadRequest(new { message = "Debes seleccionar un grupo de gasto." });
            if (string.IsNullOrWhiteSpace(dto.Descripcion))
                return BadRequest(new { message = "La descripción es obligatoria." });
            if (dto.MontoOriginal <= 0 && (!dto.MontoUsdUsuario.HasValue || dto.MontoUsdUsuario.Value <= 0))
                return BadRequest(new { message = "El monto debe ser mayor a 0." });

            var grupo = await _repo.ObtenerGrupoPorIdAsync(dto.GrupoGastoId);
            if (grupo == null)
                return NotFound(new { message = "Grupo de gasto no encontrado." });

            var fecha = (dto.Fecha ?? AhoraVenezuela()).Date;
            var tasaBcv = await _repo.ObtenerTasaBcvActualAsync();
            var cicloId = await _repo.ObtenerCicloActivoIdAsync();
            var calc = GastosOperativosCalculador.CalcularMontos(dto.MontoOriginal, dto.MonedaOriginal, dto.MontoUsdUsuario, tasaBcv);

            var acumuladoHoy = await _repo.ObtenerAcumuladoGrupoFechaAsync(grupo.Id, fecha);
            var eval = GastosOperativosCalculador.EvaluarLimiteDiario(
                acumuladoHoy, calc.MontoUSD, grupo.LimiteDiarioUSD, grupo.AlertaPorcentaje, grupo.AccionExceso);

            string? fotoHash = null;
            if (!string.IsNullOrWhiteSpace(dto.FotoComprobante))
            {
                try
                {
                    var rawB64 = dto.FotoComprobante.Contains(',') ? dto.FotoComprobante.Split(',')[1] : dto.FotoComprobante;
                    fotoHash = GastosOperativosCalculador.CalcularSha256Hex(Convert.FromBase64String(rawB64));
                }
                catch { }
            }

            var userId = ObtenerUsuarioId();
            var id = await _repo.CrearGastoAsync(
                grupoGastoId: grupo.Id,
                categoriaId: dto.CategoriaId,
                cicloId: cicloId,
                fecha: fecha,
                descripcion: dto.Descripcion.Trim(),
                proveedor: dto.Proveedor,
                numeroFactura: dto.NumeroFactura,
                montoOriginal: calc.MontoOriginal,
                monedaOriginal: calc.MonedaOriginal,
                tasaBcvAplicada: calc.TasaBcvAplicada,
                montoUsd: calc.MontoUSD,
                montoBs: calc.MontoBs,
                fotoComprobante: dto.FotoComprobante,
                fotoHashSha256: fotoHash,
                textoHash: GastosOperativosCalculador.CalcularTextoHash(dto.Descripcion),
                reportadoPorNombre: ObtenerNombreUsuario(),
                reportadoPorTelefono: null,
                usuarioId: userId > 0 ? userId : null,
                origen: "WEB",
                estado: eval.EstadoSugerido,
                whatsAppMessageId: null,
                confianzaIa: null,
                aprobadoPor: eval.EstadoSugerido == "APROBADO" && userId > 0 ? userId : null,
                observacionAdmin: dto.ObservacionAdmin,
                rawJsonIa: null);

            return Ok(new
            {
                id,
                montoUSD = calc.MontoUSD,
                montoBs = calc.MontoBs,
                estado = eval.EstadoSugerido,
                excedeLimite = eval.ExcedeLimite,
                message = eval.ExcedeLimite
                    ? $"Gasto #{id} registrado, pero excede el límite diario del grupo ({eval.AcumuladoDespuesUSD:N2} / {grupo.LimiteDiarioUSD:N2} USD)."
                    : $"Gasto #{id} registrado correctamente."
            });
        }

        [HttpPut("{id:long}")]
        [RequirePermission("GASTOS_EDITAR")]
        public async Task<IActionResult> EditarGasto([FromRoute] long id, [FromBody] EditarGastoDto dto)
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.Descripcion))
                return BadRequest(new { message = "La descripción es obligatoria." });

            var tasaBcv = await _repo.ObtenerTasaBcvActualAsync();
            var calc = GastosOperativosCalculador.CalcularMontos(dto.MontoOriginal, dto.MonedaOriginal, dto.MontoUsdUsuario, tasaBcv);
            var userId = ObtenerUsuarioId();

            var ok = await _repo.EditarGastoAsync(id, dto, calc.TasaBcvAplicada, calc.MontoUSD, calc.MontoBs, userId > 0 ? userId : null);
            if (!ok) return NotFound(new { message = "Gasto no encontrado." });
            return Ok(new { message = "Gasto actualizado correctamente.", montoUSD = calc.MontoUSD, montoBs = calc.MontoBs });
        }

        [HttpPut("{id:long}/estado")]
        [RequirePermission("GASTOS_EDITAR")]
        public async Task<IActionResult> CambiarEstado([FromRoute] long id, [FromBody] CambiarEstadoGastoDto dto)
        {
            var estadosValidos = new[] { "APROBADO", "RECHAZADO", "PENDIENTE_REVISION", "EXCEDE_LIMITE" };
            var est = (dto?.Estado ?? string.Empty).Trim().ToUpperInvariant();
            if (!estadosValidos.Contains(est))
                return BadRequest(new { message = "Estado inválido." });

            var ok = await _repo.CambiarEstadoGastoAsync(id, est, dto?.ObservacionAdmin, ObtenerUsuarioId());
            if (!ok) return NotFound(new { message = "Gasto no encontrado." });
            return Ok(new { message = $"Gasto #{id} actualizado a estado {est}." });
        }

        [HttpDelete("{id:long}")]
        [RequirePermission("GASTOS_ELIMINAR")]
        public async Task<IActionResult> EliminarGasto([FromRoute] long id)
        {
            var ok = await _repo.EliminarGastoAsync(id);
            if (!ok) return NotFound(new { message = "Gasto no encontrado." });
            return Ok(new { message = "Gasto eliminado." });
        }

        // =====================================================================
        // 5. WEBHOOK SEGURO DE EVOLUTION API (ESCUCHA AUTOMÁTICA DE GRUPOS)
        // =====================================================================

        [AllowAnonymous]
        [HttpPost("/api/webhooks/whatsapp-gastos/{empresaCodigo}")]
        public async Task<IActionResult> RecibirWebhookWhatsApp([FromRoute] string empresaCodigo, [FromBody] JsonElement payload)
        {
            try
            {
                // 1. Verificar que el tenant tenga habilitado el módulo SaaS MOD_CONTROL_GASTOS
                if (!_tenantService.TieneModulo("MOD_CONTROL_GASTOS"))
                {
                    return Ok(new { ignored = true, reason = "modulo_inactivo" });
                }

                // 2. Validar WebhookSecret (en header X-Webhook-Secret o query ?secret=)
                var instancia = await _repo.ObtenerInstanciaAsync();
                if (instancia == null || !instancia.Activo)
                {
                    return Ok(new { ignored = true, reason = "instancia_no_configurada" });
                }

                var headerSecret = Request.Headers["X-Webhook-Secret"].FirstOrDefault()
                    ?? Request.Query["secret"].FirstOrDefault()
                    ?? string.Empty;

                if (!SecretosCoinciden(instancia.WebhookSecret, headerSecret))
                {
                    _logger.LogWarning("Webhook WhatsApp rechazado por secreto inválido para empresa {Empresa}", empresaCodigo);
                    return Unauthorized(new { message = "Webhook secret inválido." });
                }

                var eventName = payload.TryGetProperty("event", out var evProp)
                    ? (evProp.GetString() ?? string.Empty).Trim().ToLowerInvariant()
                    : string.Empty;

                // Evento CONNECTION_UPDATE -> sincronizar estado en tiempo real
                if (eventName is "connection.update" or "connection_update")
                {
                    if (payload.TryGetProperty("data", out var dataConn) && dataConn.ValueKind == JsonValueKind.Object)
                    {
                        var st = dataConn.TryGetProperty("state", out var stProp) ? stProp.GetString() : null;
                        var wuid = dataConn.TryGetProperty("wuid", out var wProp) ? wProp.GetString() : null;
                        string? tel = null;
                        if (!string.IsNullOrWhiteSpace(wuid))
                        {
                            tel = GastosOperativosCalculador.LimpiarTelefonoDigitos(wuid.Split('@')[0]);
                            if (!string.IsNullOrWhiteSpace(tel)) tel = "+" + tel;
                        }
                        var estadoNorm = EvolutionWhatsAppService.NormalizarEstadoEvolution(st);
                        await _repo.ActualizarEstadoConexionAsync(estadoNorm, tel);
                    }
                    return Ok(new { ok = true, eventHandled = eventName });
                }

                // Evento GROUPS_UPDATE -> sincronizar cambio de nombre del grupo de WhatsApp en tiempo real
                if (eventName is "groups.update" or "groups_update" or "group.update" or "group_update")
                {
                    int actualizados = 0;
                    if (payload.TryGetProperty("data", out var dataGrp))
                    {
                        var elementos = dataGrp.ValueKind == JsonValueKind.Array
                            ? dataGrp.EnumerateArray().ToList()
                            : dataGrp.ValueKind == JsonValueKind.Object
                                ? new List<JsonElement> { dataGrp }
                                : new List<JsonElement>();

                        foreach (var item in elementos)
                        {
                            var jid = item.TryGetProperty("id", out var idP) ? idP.GetString() : null;
                            var subject = item.TryGetProperty("subject", out var subP) ? subP.GetString() : null;
                            if (!string.IsNullOrWhiteSpace(jid) &&
                                jid.EndsWith("@g.us", StringComparison.OrdinalIgnoreCase) &&
                                !string.IsNullOrWhiteSpace(subject))
                            {
                                if (await _repo.SincronizarNombreWhatsAppPorJidAsync(jid, subject))
                                    actualizados++;
                            }
                        }
                    }
                    return Ok(new { ok = true, eventHandled = eventName, gruposActualizados = actualizados });
                }

                // Solo procesar mensajes entrantes
                if (eventName is not ("messages.upsert" or "messages_upsert"))
                {
                    return Ok(new { ignored = true, reason = "evento_no_relevante", eventName });
                }

                if (!payload.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object)
                    return Ok(new { ignored = true, reason = "sin_data" });

                if (!data.TryGetProperty("key", out var key) || key.ValueKind != JsonValueKind.Object)
                    return Ok(new { ignored = true, reason = "sin_key" });

                var fromMe = key.TryGetProperty("fromMe", out var fmProp) && fmProp.ValueKind == JsonValueKind.True;
                if (fromMe)
                    return Ok(new { ignored = true, reason = "mensaje_propio" });

                var remoteJid = key.TryGetProperty("remoteJid", out var rjProp) ? (rjProp.GetString() ?? string.Empty).Trim() : string.Empty;
                if (!remoteJid.EndsWith("@g.us", StringComparison.OrdinalIgnoreCase))
                    return Ok(new { ignored = true, reason = "no_es_grupo" });

                // Privacidad total: ignorar cualquier grupo que NO esté explícitamente vinculado en TrazaLac
                var grupo = await _repo.ObtenerGrupoPorJidAsync(remoteJid);
                if (grupo == null)
                    return Ok(new { ignored = true, reason = "grupo_no_vinculado" });

                var messageId = key.TryGetProperty("id", out var idProp) ? (idProp.GetString() ?? string.Empty).Trim() : string.Empty;
                var participant = key.TryGetProperty("participant", out var partProp) ? (partProp.GetString() ?? string.Empty).Trim() : string.Empty;
                var pushName = data.TryGetProperty("pushName", out var pnProp) ? (pnProp.GetString() ?? string.Empty).Trim() : string.Empty;
                var telefonoReporta = GastosOperativosCalculador.LimpiarTelefonoDigitos(participant.Split('@')[0]);
                if (!string.IsNullOrWhiteSpace(telefonoReporta)) telefonoReporta = "+" + telefonoReporta;
                var nombreReporta = !string.IsNullOrWhiteSpace(pushName) ? pushName : (!string.IsNullOrWhiteSpace(telefonoReporta) ? telefonoReporta : "Miembro del grupo");

                // Extraer texto / caption y detectar si trae imagen
                string? texto = null;
                bool tieneImagen = false;
                string? mimeImagen = null;

                if (data.TryGetProperty("message", out var msg) && msg.ValueKind == JsonValueKind.Object)
                {
                    if (msg.TryGetProperty("conversation", out var conv) && conv.ValueKind == JsonValueKind.String)
                        texto = conv.GetString();
                    else if (msg.TryGetProperty("extendedTextMessage", out var ext) && ext.ValueKind == JsonValueKind.Object &&
                             ext.TryGetProperty("text", out var extText) && extText.ValueKind == JsonValueKind.String)
                        texto = extText.GetString();

                    if (msg.TryGetProperty("imageMessage", out var img) && img.ValueKind == JsonValueKind.Object)
                    {
                        tieneImagen = true;
                        if (img.TryGetProperty("caption", out var cap) && cap.ValueKind == JsonValueKind.String)
                            texto = cap.GetString();
                        if (img.TryGetProperty("mimetype", out var mt) && mt.ValueKind == JsonValueKind.String)
                            mimeImagen = mt.GetString();
                    }
                }

                if (!tieneImagen && string.IsNullOrWhiteSpace(texto))
                    return Ok(new { ignored = true, reason = "sin_texto_ni_imagen" });

                // Capa 1 previa (WhatsAppMessageId) antes de descargar imagen o llamar IA
                var preCheckMsg = await _repo.VerificarDuplicadoPrevioIaAsync(grupo.Id, messageId, null);
                if (preCheckMsg.Tipo == "DUPLICADO_TECNICO")
                    return Ok(new { ignored = true, reason = "duplicado_tecnico" });

                // Descargar imagen si viene adjunta y calcular SHA-256 (Capa 2 anti-duplicados)
                string? imagenBase64DataUrl = null;
                string? imagenRawBase64 = null;
                string? fotoHash = null;

                if (tieneImagen)
                {
                    var media = await _evolution.DescargarMediaAsync(instancia.InstanceName, messageId, remoteJid, false);
                    if (media != null && media.Bytes.Length > 0)
                    {
                        fotoHash = GastosOperativosCalculador.CalcularSha256Hex(media.Bytes);
                        mimeImagen = media.MimeType;
                        imagenRawBase64 = media.Base64;
                        // Guardar data URL en BD (límite razonable ~3 MB en bytes)
                        if (media.Bytes.Length <= 3 * 1024 * 1024)
                            imagenBase64DataUrl = $"data:{media.MimeType};base64,{media.Base64}";

                        // Capa 2: Misma foto subida 2+ veces en el mismo grupo
                        var dupFoto = await _repo.VerificarDuplicadoPrevioIaAsync(grupo.Id, null, fotoHash);
                        if (dupFoto.Tipo == "FOTO_DUPLICADA")
                        {
                            if (grupo.ResponderEnGrupo)
                            {
                                var msgDup = $"⚠️ *Foto duplicada*: este comprobante ya fue registrado en el *Gasto #{dupFoto.GastoExistenteId}* (${dupFoto.MontoExistenteUSD:N2}). No se volvió a sumar.";
                                await _evolution.EnviarMensajeGrupoAsync(instancia.InstanceName, remoteJid, msgDup, messageId);
                            }
                            return Ok(new { ok = true, duplicado = "FOTO_DUPLICADA", gastoExistenteId = dupFoto.GastoExistenteId });
                        }
                    }
                }

                // Analizar con Gemini IA (texto libre, solo foto, o foto + pie de foto)
                var categorias = await _repo.ObtenerCategoriasAsync();
                var ia = await _geminiGastos.AnalizarMensajeGastoAsync(
                    texto,
                    imagenRawBase64,
                    mimeImagen,
                    grupo.Nombre,
                    categorias.Select(c => c.Nombre));

                if (!ia.EsGasto)
                {
                    return Ok(new { ignored = true, reason = "no_es_gasto", detalle = ia.RazonNoGasto });
                }

                // Si el grupo exige foto obligatoria y el usuario envió solo texto de un gasto
                if (grupo.ExigirFoto && !tieneImagen)
                {
                    if (grupo.ResponderEnGrupo)
                    {
                        var avisoFoto = $"📸 *{grupo.Nombre}*: este grupo exige adjuntar foto del recibo/factura para registrar el gasto. Por favor vuelve a enviarlo con la foto.";
                        await _evolution.EnviarMensajeGrupoAsync(instancia.InstanceName, remoteJid, avisoFoto, messageId);
                    }
                    return Ok(new { ignored = true, reason = "exige_foto" });
                }

                // Calcular montos respetando prioridad USD del usuario o conversión BCV del día
                var hoy = AhoraVenezuela().Date;
                var tasaBcv = await _repo.ObtenerTasaBcvActualAsync();
                var cicloId = await _repo.ObtenerCicloActivoIdAsync();
                var calc = GastosOperativosCalculador.CalcularMontos(ia.MontoOriginal, ia.MonedaOriginal, ia.MontoUsdUsuario, tasaBcv);
                var categoriaId = await _repo.ResolverCategoriaIdPorNombreAsync(ia.CategoriaSugerida);
                var textoHash = GastosOperativosCalculador.CalcularTextoHash(texto);
                var itemsJson = ia.Items != null && ia.Items.Count > 0
                    ? JsonSerializer.Serialize(ia.Items)
                    : null;

                // Capas 3 y 4 Anti-Duplicados (mismo texto/monto en < 10 min o misma factura hoy)
                var dupPost = await _repo.VerificarDuplicadoPostIaAsync(
                    grupo.Id, hoy, textoHash, telefonoReporta, calc.MontoUSD, ia.NumeroFactura);

                if (dupPost.Tipo != "NINGUNO")
                {
                    var idRetenido = await _repo.CrearGastoAsync(
                        grupoGastoId: grupo.Id,
                        categoriaId: categoriaId,
                        cicloId: cicloId,
                        fecha: hoy,
                        descripcion: ia.Descripcion,
                        proveedor: ia.Proveedor,
                        numeroFactura: ia.NumeroFactura,
                        montoOriginal: calc.MontoOriginal,
                        monedaOriginal: calc.MonedaOriginal,
                        tasaBcvAplicada: calc.TasaBcvAplicada,
                        montoUsd: calc.MontoUSD,
                        montoBs: calc.MontoBs,
                        fotoComprobante: imagenBase64DataUrl,
                        fotoHashSha256: fotoHash,
                        textoHash: textoHash,
                        reportadoPorNombre: nombreReporta,
                        reportadoPorTelefono: telefonoReporta,
                        usuarioId: null,
                        origen: tieneImagen ? "WHATSAPP_FOTO" : "WHATSAPP_TEXTO",
                        estado: "POSIBLE_DUPLICADO",
                        whatsAppMessageId: messageId,
                        confianzaIa: ia.Confianza,
                        aprobadoPor: null,
                        observacionAdmin: $"Retenido automáticamente ({dupPost.Tipo}) por coincidir con Gasto #{dupPost.GastoExistenteId}.",
                        rawJsonIa: ia.RawJson,
                        itemsJson: itemsJson);

                    if (grupo.ResponderEnGrupo)
                    {
                        var avisoDup = $"⚠️ *Posible duplicado (#{idRetenido})*: ya existe el *Gasto #{dupPost.GastoExistenteId}* por ${dupPost.MontoExistenteUSD:N2}. Quedó retenido sin sumarse al día; si es una compra distinta, el Administrador puede aprobarlo en TrazaLac.";
                        await _evolution.EnviarMensajeGrupoAsync(instancia.InstanceName, remoteJid, avisoDup, messageId);
                    }

                    return Ok(new { ok = true, id = idRetenido, estado = "POSIBLE_DUPLICADO" });
                }

                // Evaluar límite diario del grupo
                var acumuladoHoy = await _repo.ObtenerAcumuladoGrupoFechaAsync(grupo.Id, hoy);
                var eval = GastosOperativosCalculador.EvaluarLimiteDiario(
                    acumuladoHoy,
                    calc.MontoUSD,
                    grupo.LimiteDiarioUSD,
                    grupo.AlertaPorcentaje,
                    grupo.AccionExceso,
                    ia.Confianza);

                var gastoId = await _repo.CrearGastoAsync(
                    grupoGastoId: grupo.Id,
                    categoriaId: categoriaId,
                    cicloId: cicloId,
                    fecha: hoy,
                    descripcion: ia.Descripcion,
                    proveedor: ia.Proveedor,
                    numeroFactura: ia.NumeroFactura,
                    montoOriginal: calc.MontoOriginal,
                    monedaOriginal: calc.MonedaOriginal,
                    tasaBcvAplicada: calc.TasaBcvAplicada,
                    montoUsd: calc.MontoUSD,
                    montoBs: calc.MontoBs,
                    fotoComprobante: imagenBase64DataUrl,
                    fotoHashSha256: fotoHash,
                    textoHash: textoHash,
                    reportadoPorNombre: nombreReporta,
                    reportadoPorTelefono: telefonoReporta,
                    usuarioId: null,
                    origen: tieneImagen ? "WHATSAPP_FOTO" : "WHATSAPP_TEXTO",
                    estado: eval.EstadoSugerido,
                    whatsAppMessageId: messageId,
                    confianzaIa: ia.Confianza,
                    aprobadoPor: null,
                    observacionAdmin: null,
                    rawJsonIa: ia.RawJson,
                    itemsJson: itemsJson);

                // Responder en el grupo de WhatsApp citando el mensaje original
                if (grupo.ResponderEnGrupo)
                {
                    var replyText = ConstruirRespuestaWhatsApp(gastoId, grupo, ia, calc, eval, nombreReporta);
                    await _evolution.EnviarMensajeGrupoAsync(instancia.InstanceName, remoteJid, replyText, messageId);
                }

                // Notificación + Push FCM a los Admins si excede límite o alcanza alerta preventiva
                if (eval.ExcedeLimite || eval.AlertaPreventiva)
                {
                    await NotificarAdminsLimiteAsync(gastoId, grupo, calc, eval, nombreReporta, ia.Descripcion, hoy);
                }

                return Ok(new
                {
                    ok = true,
                    id = gastoId,
                    montoUSD = calc.MontoUSD,
                    montoBs = calc.MontoBs,
                    estado = eval.EstadoSugerido,
                    excedeLimite = eval.ExcedeLimite
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error procesando webhook WhatsApp Gastos para empresa {Empresa}", empresaCodigo);
                return Ok(new { ok = false, error = "error_procesando_webhook" });
            }
        }

        private static string ConstruirRespuestaWhatsApp(
            long gastoId,
            GrupoGastoDto grupo,
            ResultadoAnalisisGastoIaDto ia,
            CalculoMontoGastoResult calc,
            EvaluacionLimiteDiarioResult eval,
            string reportadoPor)
        {
            var cult = CultureInfo.GetCultureInfo("es-VE");
            var usdStr = calc.MontoUSD.ToString("N2", cult);
            var bsExtra = calc.MonedaOriginal == "BS"
                ? $" _(Bs. {calc.MontoBs.ToString("N2", cult)} @ BCV {calc.TasaBcvAplicada.ToString("N2", cult)})_"
                : string.Empty;

            if (eval.EstadoSugerido == "PENDIENTE_REVISION" && ia.Confianza < 0.75m)
            {
                return $"🔍 *Gasto #{gastoId} ({grupo.Nombre}) — Pendiente de Revisión*\n" +
                       $"No pude leer el monto con total seguridad en la imagen.\n" +
                       $"📝 {ia.Descripcion} (Reportó: {reportadoPor})\n" +
                       $"Un Administrador lo verificará en TrazaLac.";
            }

            var barraLimite = grupo.LimiteDiarioUSD > 0
                ? $"\n📊 Acumulado hoy: *${eval.AcumuladoDespuesUSD.ToString("N2", cult)} / ${grupo.LimiteDiarioUSD.ToString("N2", cult)}* ({eval.PorcentajeConsumo:0.#}%)"
                : $"\n📊 Acumulado hoy: *${eval.AcumuladoDespuesUSD.ToString("N2", cult)}* _(Libre — sin límite)_";

            var itemsResumen = string.Empty;
            if (ia.Items != null && ia.Items.Count > 1)
            {
                var topItems = ia.Items.Take(5).Select(it =>
                {
                    var cantTxt = it.Cantidad == Math.Truncate(it.Cantidad)
                        ? ((int)it.Cantidad).ToString()
                        : it.Cantidad.ToString("0.##", cult);
                    var monSym = string.Equals(it.Moneda, "BS", StringComparison.OrdinalIgnoreCase) ? "Bs. " : "$";
                    return $"  • {cantTxt}x {it.Descripcion} ({monSym}{it.Subtotal.ToString("N2", cult)})";
                });
                var extra = ia.Items.Count > 5 ? $"\n  _...y {ia.Items.Count - 5} ítem(s) más en TrazaLac_" : string.Empty;
                itemsResumen = $"\n🧾 *Desglose ({ia.Items.Count} ítems):*\n{string.Join("\n", topItems)}{extra}";
            }

            if (eval.ExcedeLimite)
            {
                var estadoTxt = eval.EstadoSugerido == "PENDIENTE_REVISION"
                    ? "Quedó *pendiente de aprobación* por Administración."
                    : "Se registró con *alerta enviada a Administración*.";
                return $"🚨 *LÍMITE DIARIO EXCEDIDO — Gasto #{gastoId} ({grupo.Nombre})*\n" +
                       $"💵 *${usdStr}*{bsExtra} — {ia.Descripcion}{itemsResumen}\n" +
                       $"👤 Reportó: {reportadoPor}{barraLimite}\n" +
                       $"⚠️ {estadoTxt}";
            }

            if (eval.AlertaPreventiva)
            {
                return $"⚠️ *Gasto #{gastoId} ({grupo.Nombre}) — Cerca del límite*\n" +
                       $"💵 *${usdStr}*{bsExtra} — {ia.Descripcion}{itemsResumen}\n" +
                       $"👤 Reportó: {reportadoPor}{barraLimite}";
            }

            return $"✅ *Gasto #{gastoId} ({grupo.Nombre})*\n" +
                   $"💵 *${usdStr}*{bsExtra} — {ia.Descripcion}{itemsResumen}\n" +
                   $"👤 Reportó: {reportadoPor}{barraLimite}";
        }

        private async Task NotificarAdminsLimiteAsync(
            long gastoId,
            GrupoGastoDto grupo,
            CalculoMontoGastoResult calc,
            EvaluacionLimiteDiarioResult eval,
            string reportadoPor,
            string descripcion,
            DateTime fecha)
        {
            try
            {
                var adminIds = await _repo.ObtenerUsuariosNotificablesAsync();
                if (adminIds.Count == 0) return;

                var titulo = eval.ExcedeLimite
                    ? $"🚨 Límite diario excedido: {grupo.Nombre}"
                    : $"⚠️ {eval.PorcentajeConsumo:0.#}% del límite diario: {grupo.Nombre}";

                var mensaje = $"{reportadoPor} registró ${calc.MontoUSD:N2} ({descripcion}). Acumulado hoy: ${eval.AcumuladoDespuesUSD:N2} / ${grupo.LimiteDiarioUSD:N2} USD.";

                foreach (var uid in adminIds)
                {
                    await _notificaciones.CrearNotificacionAsync(new CrearNotificacionMovilDto
                    {
                        UsuarioId = uid,
                        Tipo = eval.ExcedeLimite ? "GASTO_LIMITE_EXCEDIDO" : "GASTO_ALERTA_LIMITE",
                        Titulo = titulo,
                        Mensaje = mensaje.Length > 490 ? mensaje[..490] : mensaje,
                        FechaOperativa = fecha,
                        ReferenciaId = gastoId
                    });
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Error enviando notificación de límite de gasto #{GastoId}", gastoId);
            }
        }

        private static bool SecretosCoinciden(string esperado, string recibido)
        {
            if (string.IsNullOrEmpty(esperado) || string.IsNullOrEmpty(recibido)) return false;
            var a = Encoding.UTF8.GetBytes(esperado);
            var b = Encoding.UTF8.GetBytes(recibido);
            return a.Length == b.Length && CryptographicOperations.FixedTimeEquals(a, b);
        }
    }
}
