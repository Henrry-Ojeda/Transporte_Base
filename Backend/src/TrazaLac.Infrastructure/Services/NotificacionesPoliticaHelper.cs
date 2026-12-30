using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using Dapper;
using Microsoft.Data.SqlClient;

namespace TrazaLac.Infrastructure.Services
{
    public sealed class RolNotificacionDto
    {
        public int Id { get; set; }
        public string Codigo { get; set; } = string.Empty;
        public string Nombre { get; set; } = string.Empty;
        public bool EsSoloPropios { get; set; }
    }

    public sealed class ReglaEventoNotificacionDto
    {
        public string Evento { get; set; } = string.Empty;
        public string Nombre { get; set; } = string.Empty;
        public string Descripcion { get; set; } = string.Empty;
        public string Categoria { get; set; } = "OPERACION";
        public bool Habilitado { get; set; }
        public bool Campana { get; set; }
        public bool Push { get; set; }
        public List<int> RolesIds { get; set; } = new();
    }

    public sealed class ConfiguracionNotificacionesResponseDto
    {
        public List<RolNotificacionDto> Roles { get; set; } = new();
        public List<ReglaEventoNotificacionDto> Eventos { get; set; } = new();
        public bool EsConfiguracionBase { get; set; }
        public string? ActualizadoPor { get; set; }
        public DateTime? FechaActualizacion { get; set; }
    }

    public sealed class GuardarReglasNotificacionesRequestDto
    {
        public List<ReglaEventoNotificacionDto> Eventos { get; set; } = new();
    }

    public sealed class ReglasNotificacionesPersistido
    {
        public List<ReglaEventoPersistida> Eventos { get; set; } = new();
    }

    public sealed class ReglaEventoPersistida
    {
        public string Evento { get; set; } = string.Empty;
        public bool Habilitado { get; set; }
        public bool Campana { get; set; }
        public bool Push { get; set; }
        public List<int> RolesIds { get; set; } = new();
    }

    /// <summary>
    /// Motor centralizado y 100% dinámico (Cero Hardcodeo de roles) para configurar y despachar
    /// notificaciones por Evento, Canal (Campana 🔔 vs Push móvil 📲) y Roles de TB_ROLES.
    /// </summary>
    public static class NotificacionesPoliticaHelper
    {
        public const string CLAVE_PARAMETRO = "NOTIFICACIONES_REGLAS_JSON";

        public const string EVT_TICKET_CREADO = "TICKET_CREADO";
        public const string EVT_FINCA_AGREGADA = "FINCA_AGREGADA";
        public const string EVT_ENVIADO_RECEPTORIA = "ENVIADO_RECEPTORIA";
        public const string EVT_TICKET_DEVUELTO = "TICKET_DEVUELTO";
        public const string EVT_SALIDA_COMPANIA = "SALIDA_COMPANIA";
        public const string EVT_TICKET_FINALIZADO = "TICKET_FINALIZADO";
        public const string EVT_OCR_DISCREPANCIA = "OCR_DISCREPANCIA";
        public const string EVT_RECOLECCION_RESETEADA = "RECOLECCION_RESETEADA";
        public const string EVT_ACTUALIZACION_APP = "ACTUALIZACION_APP";

        public sealed record DefinicionEvento(
            string Codigo,
            string Nombre,
            string Descripcion,
            string Categoria,
            bool DefaultHabilitado,
            bool DefaultCampana,
            bool DefaultPush
        );

        public static readonly IReadOnlyList<DefinicionEvento> CatalogoEventos = new List<DefinicionEvento>
        {
            new(
                EVT_TICKET_CREADO,
                "Crear Ticket / Ruta Asignada",
                "Al iniciar un nuevo ticket en ruta o cuando se asigna una ruta a un chofer.",
                "TICKETS",
                true, true, true
            ),
            new(
                EVT_FINCA_AGREGADA,
                "Agregar Finca al Ticket",
                "Cada vez que se registra una finca y sus litros en un ticket (apágalo para evitar múltiples avisos por viaje).",
                "TICKETS",
                false, false, false
            ),
            new(
                EVT_ENVIADO_RECEPTORIA,
                "Enviar Ticket a Receptoría / Compañía",
                "Cuando un ticket en ruta se despacha hacia Receptoría o entrega directa a Compañía.",
                "OPERACION",
                true, true, true
            ),
            new(
                EVT_TICKET_DEVUELTO,
                "Devolver Ticket al Chofer",
                "Cuando Receptoría o Administración devuelve un ticket a estado Abierto para corrección.",
                "OPERACION",
                false, false, false
            ),
            new(
                EVT_SALIDA_COMPANIA,
                "Crear Salida a Compañía",
                "Cuando se emite una orden de salida/traslado desde Receptoría hacia una planta o compañía.",
                "OPERACION",
                false, false, false
            ),
            new(
                EVT_TICKET_FINALIZADO,
                "Finalizar Ticket / Entrega Validada",
                "Cuando Receptoría confirma la recepción en silos, valida la entrega o se finaliza el ticket.",
                "OPERACION",
                true, true, true
            ),
            new(
                EVT_OCR_DISCREPANCIA,
                "Discrepancia IA en Recibo",
                "Cuando Gemini IA detecta diferencia entre los litros registrados y la foto del recibo.",
                "ALERTAS",
                false, false, false
            ),
            new(
                EVT_RECOLECCION_RESETEADA,
                "Parada Reseteada / Eliminada",
                "Cuando una finca del recorrido se limpia o marca nuevamente como pendiente.",
                "TICKETS",
                false, false, false
            ),
            new(
                EVT_ACTUALIZACION_APP,
                "Nueva Versión App Móvil",
                "Aviso automático cuando se publica una nueva versión del APK de TrazaLac.",
                "SISTEMA",
                true, true, true
            )
        };

        private sealed class CacheEntry
        {
            public DateTime ExpiraUtc { get; init; }
            public ConfiguracionNotificacionesResponseDto Data { get; init; } = new();
        }

        private static readonly ConcurrentDictionary<string, CacheEntry> _cache = new();
        private static readonly JsonSerializerOptions _jsonOpts = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            PropertyNameCaseInsensitive = true
        };

        public static void InvalidarCache(string connectionString)
        {
            if (string.IsNullOrWhiteSpace(connectionString)) return;
            _cache.TryRemove(connectionString, out _);
        }

        public static async Task<ConfiguracionNotificacionesResponseDto> ObtenerConfiguracionAsync(
            string connectionString,
            bool ignorarCache = false)
        {
            if (!ignorarCache && _cache.TryGetValue(connectionString, out var cached) && cached.ExpiraUtc > DateTime.UtcNow)
            {
                return cached.Data;
            }

            using var conn = new SqlConnection(connectionString);
            await conn.OpenAsync();
            var result = await ConstruirConfiguracionDesdeConexionAsync(conn);

            _cache[connectionString] = new CacheEntry
            {
                ExpiraUtc = DateTime.UtcNow.AddSeconds(30),
                Data = result
            };
            return result;
        }

        public static async Task<ConfiguracionNotificacionesResponseDto> ConstruirConfiguracionDesdeConexionAsync(IDbConnection conn)
        {
            // 1. Leer TODOS los roles activos reales de TB_ROLES (100% dinámico, cero hardcodeo)
            var rolesRaw = (await conn.QueryAsync<dynamic>(@"
                SELECT
                    r.Id,
                    ISNULL(r.Codigo, CAST(r.Id AS NVARCHAR(20))) AS Codigo,
                    ISNULL(r.Nombre, ISNULL(r.Codigo, 'Rol')) AS Nombre,
                    CAST(CASE WHEN EXISTS (
                        SELECT 1
                        FROM TB_ROL_PERMISOS rp
                        INNER JOIN TB_PERMISOS p ON p.Id = rp.PermisoId
                        WHERE rp.RolId = r.Id
                          AND rp.Concedido = 1
                          AND p.Codigo IN ('DASHBOARD_SOLO_PROPIOS', 'REPORTES_SOLO_PROPIOS')
                    ) AND NOT EXISTS (
                        SELECT 1
                        FROM TB_ROL_PERMISOS rp2
                        INNER JOIN TB_PERMISOS p2 ON p2.Id = rp2.PermisoId
                        WHERE rp2.RolId = r.Id
                          AND rp2.Concedido = 1
                          AND p2.Codigo IN ('ADMIN_TOTAL', 'ADMINISTRACION_VER')
                    ) THEN 1 ELSE 0 END AS BIT) AS EsSoloPropios
                FROM TB_ROLES r
                WHERE ISNULL(r.Activo, 1) = 1
                ORDER BY r.Id ASC")).ToList();

            var roles = rolesRaw.Select(r => new RolNotificacionDto
            {
                Id = Convert.ToInt32(r.Id),
                Codigo = Convert.ToString(r.Codigo) ?? "",
                Nombre = Convert.ToString(r.Nombre) ?? "",
                EsSoloPropios = Convert.ToBoolean(r.EsSoloPropios)
            }).ToList();

            // Leer permisos por rol para calcular roles sugeridos de forma 100% dinámica
            var permsPorRol = new Dictionary<int, HashSet<string>>();
            try
            {
                var rpRows = await conn.QueryAsync<(int RolId, string Codigo)>(@"
                    SELECT rp.RolId, UPPER(p.Codigo) AS Codigo
                    FROM TB_ROL_PERMISOS rp
                    INNER JOIN TB_PERMISOS p ON p.Id = rp.PermisoId
                    WHERE rp.Concedido = 1");
                foreach (var row in rpRows)
                {
                    if (!permsPorRol.TryGetValue(row.RolId, out var set))
                    {
                        set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                        permsPorRol[row.RolId] = set;
                    }
                    set.Add(row.Codigo);
                }
            }
            catch { /* tolerante */ }

            bool RolTieneAlgunPermiso(RolNotificacionDto r, params string[] cods)
            {
                var uCod = (r.Codigo ?? "").Trim().ToUpperInvariant();
                if (uCod == "ADMIN" || uCod == "SUPERADMIN" || uCod == "ADMINISTRADOR")
                {
                    if (cods.Contains("ADMIN_TOTAL") || cods.Contains("ADMINISTRACION_VER")) return true;
                }
                if (!permsPorRol.TryGetValue(r.Id, out var set)) return false;
                if (set.Contains("ADMIN_TOTAL")) return true;
                return cods.Any(c => set.Contains(c));
            }

            List<int> RolesSugeridosParaEvento(string eventoCodigo)
            {
                var ids = new List<int>();
                foreach (var r in roles)
                {
                    bool incluir = eventoCodigo switch
                    {
                        EVT_TICKET_CREADO =>
                            RolTieneAlgunPermiso(r, "ADMINISTRACION_VER", "RUTAS_PLANIFICACION_VER", "RUTAS_VER", "CONTROL_RUTAS_VER"),
                        EVT_FINCA_AGREGADA =>
                            RolTieneAlgunPermiso(r, "ADMINISTRACION_VER", "RUTAS_PLANIFICACION_VER"),
                        EVT_ENVIADO_RECEPTORIA =>
                            RolTieneAlgunPermiso(r, "RECEPTORIA_VER", "ENTREGAS_VER", "BALANCE_LECHE_VER", "ADMINISTRACION_VER", "RUTAS_PLANIFICACION_VER"),
                        EVT_TICKET_DEVUELTO =>
                            r.EsSoloPropios && RolTieneAlgunPermiso(r, "RUTAS_VER", "CONTROL_RUTAS_VER")
                            || RolTieneAlgunPermiso(r, "ADMINISTRACION_VER", "RUTAS_PLANIFICACION_VER"),
                        EVT_SALIDA_COMPANIA =>
                            r.EsSoloPropios && RolTieneAlgunPermiso(r, "RUTAS_VER", "CONTROL_RUTAS_VER")
                            || RolTieneAlgunPermiso(r, "RECEPTORIA_VER", "ENTREGAS_VER", "ADMINISTRACION_VER"),
                        EVT_TICKET_FINALIZADO =>
                            (r.EsSoloPropios && RolTieneAlgunPermiso(r, "RUTAS_VER", "CONTROL_RUTAS_VER"))
                            || RolTieneAlgunPermiso(r, "ADMINISTRACION_VER", "RUTAS_PLANIFICACION_VER", "RECEPTORIA_VER"),
                        EVT_OCR_DISCREPANCIA =>
                            (r.EsSoloPropios && RolTieneAlgunPermiso(r, "RUTAS_VER", "CONTROL_RUTAS_VER"))
                            || RolTieneAlgunPermiso(r, "ADMINISTRACION_VER", "RECEPTORIA_VER", "ENTREGAS_EDITAR"),
                        EVT_RECOLECCION_RESETEADA =>
                            r.EsSoloPropios && RolTieneAlgunPermiso(r, "RUTAS_VER", "CONTROL_RUTAS_VER"),
                        EVT_ACTUALIZACION_APP => true,
                        _ => RolTieneAlgunPermiso(r, "ADMINISTRACION_VER")
                    };
                    if (incluir) ids.Add(r.Id);
                }
                return ids;
            }

            // 2. Leer JSON persistido en TB_PARAMETROS_SISTEMA (si existe)
            dynamic? paramRow = null;
            try
            {
                paramRow = await conn.QueryFirstOrDefaultAsync<dynamic>(@"
                    IF OBJECT_ID('TB_PARAMETROS_SISTEMA', 'U') IS NOT NULL
                        SELECT TOP 1 Valor, ModificadoPor, FechaModificacion
                        FROM TB_PARAMETROS_SISTEMA
                        WHERE Clave = @clave",
                    new { clave = CLAVE_PARAMETRO });
            }
            catch { /* tolerante */ }

            Dictionary<string, ReglaEventoPersistida>? guardadas = null;
            bool esBase = true;
            if (paramRow != null && !string.IsNullOrWhiteSpace((string?)paramRow.Valor))
            {
                try
                {
                    var parsed = JsonSerializer.Deserialize<ReglasNotificacionesPersistido>((string)paramRow.Valor, _jsonOpts);
                    if (parsed?.Eventos != null && parsed.Eventos.Count > 0)
                    {
                        guardadas = parsed.Eventos
                            .Where(e => !string.IsNullOrWhiteSpace(e.Evento))
                            .GroupBy(e => e.Evento.Trim().ToUpperInvariant())
                            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);
                        esBase = false;
                    }
                }
                catch { /* si el JSON estuviese corrupto, cae al modo base */ }
            }

            var rolesActivosSet = new HashSet<int>(roles.Select(r => r.Id));
            var eventosFinales = new List<ReglaEventoNotificacionDto>();

            foreach (var def in CatalogoEventos)
            {
                if (guardadas != null && guardadas.TryGetValue(def.Codigo, out var g))
                {
                    eventosFinales.Add(new ReglaEventoNotificacionDto
                    {
                        Evento = def.Codigo,
                        Nombre = def.Nombre,
                        Descripcion = def.Descripcion,
                        Categoria = def.Categoria,
                        Habilitado = g.Habilitado,
                        Campana = g.Campana,
                        Push = g.Push,
                        RolesIds = (g.RolesIds ?? new List<int>()).Where(id => rolesActivosSet.Contains(id)).Distinct().ToList()
                    });
                }
                else
                {
                    eventosFinales.Add(new ReglaEventoNotificacionDto
                    {
                        Evento = def.Codigo,
                        Nombre = def.Nombre,
                        Descripcion = def.Descripcion,
                        Categoria = def.Categoria,
                        Habilitado = def.DefaultHabilitado,
                        Campana = def.DefaultCampana,
                        Push = def.DefaultPush,
                        RolesIds = RolesSugeridosParaEvento(def.Codigo)
                    });
                }
            }

            return new ConfiguracionNotificacionesResponseDto
            {
                Roles = roles,
                Eventos = eventosFinales,
                EsConfiguracionBase = esBase,
                ActualizadoPor = paramRow != null ? (string?)paramRow.ModificadoPor : null,
                FechaActualizacion = paramRow != null ? (DateTime?)paramRow.FechaModificacion : null
            };
        }

        public static string SerializarReglas(IEnumerable<ReglaEventoNotificacionDto> eventos)
        {
            var payload = new ReglasNotificacionesPersistido
            {
                Eventos = eventos.Select(e => new ReglaEventoPersistida
                {
                    Evento = (e.Evento ?? "").Trim().ToUpperInvariant(),
                    Habilitado = e.Habilitado,
                    Campana = e.Campana,
                    Push = e.Push,
                    RolesIds = (e.RolesIds ?? new List<int>()).Where(x => x > 0).Distinct().ToList()
                }).ToList()
            };
            return JsonSerializer.Serialize(payload, _jsonOpts);
        }

        /// <summary>
        /// Evalúa la regla configurada para un evento y despacha de forma independiente a:
        /// - Campana 🔔 (TB_NOTIFICACIONES_MOVIL — Web, PWA, App Expo) si regla.Campana == true
        /// - Push móvil 📲 (Firebase FCM) si regla.Push == true
        /// Respetando dinámicamente los roles marcados en TB_ROLES y aislando roles SOLO_PROPIOS al chofer dueño.
        /// </summary>
        public static async Task<int> DespacharEventoAsync(
            string connectionString,
            IFirebaseFcmService? fcmService,
            string eventoCodigo,
            string tipoDb,
            string titulo,
            string mensaje,
            DateTime fechaOperativa,
            long referenciaId,
            int? actorUsuarioId = null,
            int? choferDuenoId = null,
            Dictionary<string, string>? pushData = null,
            bool permitirAutoNotificar = false)
        {
            try
            {
                var config = await ObtenerConfiguracionAsync(connectionString);
                var regla = config.Eventos.FirstOrDefault(e =>
                    string.Equals(e.Evento, eventoCodigo, StringComparison.OrdinalIgnoreCase));

                if (regla == null || !regla.Habilitado || (!regla.Campana && !regla.Push))
                    return 0;

                if (regla.RolesIds == null || regla.RolesIds.Count == 0)
                    return 0;

                var rolesMap = config.Roles.ToDictionary(r => r.Id);
                var rolesGlobalesIds = new List<int>();
                var rolesGlobalesCodigos = new List<string>();
                var rolesPropiosIds = new List<int>();
                var rolesPropiosCodigos = new List<string>();

                foreach (var rId in regla.RolesIds)
                {
                    if (!rolesMap.TryGetValue(rId, out var rObj)) continue;
                    if (rObj.EsSoloPropios)
                    {
                        rolesPropiosIds.Add(rObj.Id);
                        if (!string.IsNullOrWhiteSpace(rObj.Codigo)) rolesPropiosCodigos.Add(rObj.Codigo.ToUpperInvariant());
                    }
                    else
                    {
                        rolesGlobalesIds.Add(rObj.Id);
                        if (!string.IsNullOrWhiteSpace(rObj.Codigo)) rolesGlobalesCodigos.Add(rObj.Codigo.ToUpperInvariant());
                    }
                }

                var destinatarios = new HashSet<int>();
                using var conn = new SqlConnection(connectionString);
                await conn.OpenAsync();

                // 1. Usuarios de roles globales seleccionados (Admin, Supervisor, Receptoría, Taller, etc.)
                if (rolesGlobalesIds.Count > 0 || rolesGlobalesCodigos.Count > 0)
                {
                    var idsGlobales = await conn.QueryAsync<int>(@"
                        SELECT DISTINCT u.Id
                        FROM TB_USUARIOS u
                        LEFT JOIN TB_ROLES r ON (u.RolId = r.Id OR (u.RolId IS NULL AND UPPER(ISNULL(r.Codigo, '')) = UPPER(ISNULL(u.Rol, ''))))
                        WHERE u.Activo = 1
                          AND (
                                r.Id IN @rolesIds
                                OR UPPER(ISNULL(u.Rol, '')) IN @rolesCodigos
                          )",
                        new
                        {
                            rolesIds = rolesGlobalesIds.Count > 0 ? rolesGlobalesIds : new List<int> { -1 },
                            rolesCodigos = rolesGlobalesCodigos.Count > 0 ? rolesGlobalesCodigos : new List<string> { "__NONE__" }
                        });
                    foreach (var uid in idsGlobales) destinatarios.Add(uid);
                }

                // 2. Roles SOLO_PROPIOS (ej. Chofer): SOLO al chofer dueño del ticket si pertenece a uno de los roles propios seleccionados
                if ((rolesPropiosIds.Count > 0 || rolesPropiosCodigos.Count > 0) && choferDuenoId.HasValue && choferDuenoId.Value > 0)
                {
                    var pertenece = await conn.ExecuteScalarAsync<int>(@"
                        SELECT COUNT(1)
                        FROM TB_USUARIOS u
                        LEFT JOIN TB_ROLES r ON (u.RolId = r.Id OR (u.RolId IS NULL AND UPPER(ISNULL(r.Codigo, '')) = UPPER(ISNULL(u.Rol, ''))))
                        WHERE u.Id = @choferId
                          AND u.Activo = 1
                          AND (
                                r.Id IN @rolesIds
                                OR UPPER(ISNULL(u.Rol, '')) IN @rolesCodigos
                          )",
                        new
                        {
                            choferId = choferDuenoId.Value,
                            rolesIds = rolesPropiosIds.Count > 0 ? rolesPropiosIds : new List<int> { -1 },
                            rolesCodigos = rolesPropiosCodigos.Count > 0 ? rolesPropiosCodigos : new List<string> { "__NONE__" }
                        });
                    if (pertenece > 0)
                    {
                        destinatarios.Add(choferDuenoId.Value);
                    }
                }

                // Evitar auto-notificar a quien ejecutó la acción (salvo excepciones explícitas como OCR o Actualización App)
                if (!permitirAutoNotificar && actorUsuarioId.HasValue && actorUsuarioId.Value > 0)
                {
                    destinatarios.Remove(actorUsuarioId.Value);
                }

                if (destinatarios.Count == 0) return 0;

                var usuariosParaPush = new List<int>();
                int totalInsertados = 0;

                // 3. Canal CAMPANA 🔔 (TB_NOTIFICACIONES_MOVIL)
                if (regla.Campana)
                {
                    foreach (var destId in destinatarios)
                    {
                        var ins = await conn.ExecuteAsync(@"
                            IF OBJECT_ID('TB_NOTIFICACIONES_MOVIL', 'U') IS NOT NULL
                            BEGIN
                                IF NOT EXISTS (
                                    SELECT 1 FROM TB_NOTIFICACIONES_MOVIL WITH (UPDLOCK, HOLDLOCK)
                                    WHERE UsuarioId = @UsuarioId
                                      AND Tipo = @Tipo
                                      AND ReferenciaId = @ReferenciaId
                                      AND Titulo = @Titulo
                                      AND Mensaje = @Mensaje
                                      AND CreatedAt >= DATEADD(hour, -24, GETDATE())
                                )
                                INSERT INTO TB_NOTIFICACIONES_MOVIL (UsuarioId, Tipo, Titulo, Mensaje, FechaOperativa, ReferenciaId, Leido, CreatedAt)
                                VALUES (@UsuarioId, @Tipo, @Titulo, @Mensaje, @FechaOperativa, @ReferenciaId, 0, GETDATE())
                            END",
                            new
                            {
                                UsuarioId = destId,
                                Tipo = tipoDb,
                                Titulo = titulo,
                                Mensaje = mensaje,
                                FechaOperativa = fechaOperativa,
                                ReferenciaId = referenciaId
                            });
                        if (ins > 0)
                        {
                            totalInsertados++;
                            usuariosParaPush.Add(destId);
                        }
                    }
                }
                else if (regla.Push)
                {
                    // Si Campana está apagada pero Push está encendido, enviar Push directo a todos los destinatarios
                    usuariosParaPush.AddRange(destinatarios);
                }

                // 4. Canal PUSH MÓVIL 📲 (Firebase FCM)
                if (regla.Push && usuariosParaPush.Count > 0 && fcmService != null && fcmService.EstaConfigurado)
                {
                    var idsCopy = usuariosParaPush.Distinct().ToList();
                    var dataCopy = pushData != null
                        ? new Dictionary<string, string>(pushData)
                        : new Dictionary<string, string> { ["tipo"] = tipoDb, ["referenciaId"] = referenciaId.ToString() };

                    _ = Task.Run(async () =>
                    {
                        try
                        {
                            using var connPush = new SqlConnection(connectionString);
                            var tokens = (await connPush.QueryAsync<string>(@"
                                IF OBJECT_ID('TB_PUSH_TOKENS', 'U') IS NOT NULL
                                    SELECT DISTINCT Token FROM TB_PUSH_TOKENS WHERE Activo = 1 AND UsuarioId IN @ids",
                                new { ids = idsCopy })).ToList();

                            foreach (var tk in tokens)
                            {
                                var (_, invalido, _) = await fcmService.EnviarPushAsync(tk, titulo, mensaje, dataCopy);
                                if (invalido)
                                {
                                    await connPush.ExecuteAsync(
                                        "UPDATE TB_PUSH_TOKENS SET Activo = 0, UpdatedAt = GETDATE() WHERE Token = @tk",
                                        new { tk });
                                }
                            }
                        }
                        catch { /* tolerante */ }
                    });
                }

                return regla.Campana ? totalInsertados : usuariosParaPush.Count;
            }
            catch
            {
                return 0;
            }
        }
    }
}
