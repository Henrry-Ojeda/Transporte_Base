using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Threading.Tasks;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;

namespace TrazaLac.Infrastructure.Repositories
{
    public interface IMapaRutasRepository
    {
        Task<bool> RegistrarPuntoGpsAsync(int usuarioId, RegistrarPuntoGpsDto dto);
        Task<bool> ActualizarCoordenadasFincaAsync(int fincaId, decimal latitud, decimal longitud);
        Task<AnalisisRutasMapaDto> ObtenerAnalisisMapaRutasAsync(DateTime fechaDesde, DateTime fechaHasta, int? rutaId = null, int? camionId = null, int? choferId = null);
        Task<FlotaEnVivoResponseDto> ObtenerFlotaEnVivoAsync(int? rutaId = null, int? camionId = null, int? choferId = null);
    }

    public class MapaRutasRepository : IMapaRutasRepository
    {
        private readonly string _connectionString;
        private readonly TrazaLac.Core.Interfaces.ITenantService? _tenantService;

        public MapaRutasRepository(IConfiguration configuration, TrazaLac.Core.Interfaces.ITenantService? tenantService = null)
        {
            _tenantService = tenantService;
            _connectionString = tenantService?.GetConnectionString()
                ?? configuration.GetConnectionString("DefaultConnection")
                ?? configuration.GetConnectionString("BD_TRANSPORTE")
                ?? "Server=localhost;Database=BD_CV_PROD;Trusted_Connection=True;TrustServerCertificate=True;";
        }

        private IDbConnection CreateConnection()
        {
            var connStr = _tenantService?.GetConnectionString() ?? _connectionString;
            return new SqlConnection(connStr);
        }

        public async Task<bool> RegistrarPuntoGpsAsync(int usuarioId, RegistrarPuntoGpsDto dto)
        {
            if (dto.ControlRutaId <= 0) return false;
            if (Math.Abs((double)dto.Latitud) < 0.0001 && Math.Abs((double)dto.Longitud) < 0.0001) return false;
            using var connection = CreateConnection();

            // PRIVACIDAD ESTRICTA (BYOD / Teléfono Personal):
            // Solo se registran coordenadas mientras el ticket existe y está estrictamente ABIERTO (ProcesoActualId = 1).
            // Al enviarse a Receptoría/Compañía, cerrarse o eliminarse, el servidor descarta cualquier punto nuevo.
            var ticket = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                SELECT cr.Id, cr.UsuarioId,
                       (SELECT TOP 1 c.Id FROM TB_CAMIONES c WHERE c.UsuarioId = cr.UsuarioId AND c.IsDeleted = 0 ORDER BY c.Id DESC) AS CamionId,
                       cr.ProcesoActualId,
                       UPPER(ISNULL(cr.Estado, 'ABIERTO')) AS Estado
                FROM TB_CONTROL_RUTAS cr
                WHERE cr.Id = @ControlRutaId",
                new { dto.ControlRutaId });

            if (ticket == null || (int)ticket.ProcesoActualId != 1)
            {
                return false;
            }
            string estadoTicket = Convert.ToString(ticket.Estado) ?? "ABIERTO";
            if (estadoTicket == "FINALIZADO" || estadoTicket == "CERRADO" || estadoTicket == "ANULADO" || estadoTicket == "ELIMINADO")
            {
                return false;
            }

            var eventoSeguro = string.IsNullOrWhiteSpace(dto.Evento) ? "ENTRADA_APP" : dto.Evento.Trim().ToUpperInvariant();
            if (eventoSeguro.Length > 30) eventoSeguro = eventoSeguro[..30];

            // Normalizar hora del dispositivo a VET (UTC-4) respetando orden cronológico de puntos capturados offline
            var ahoraVet = DateTime.UtcNow.AddHours(-4);
            DateTime fechaDisp;
            if (dto.FechaHoraDispositivo.HasValue)
            {
                var raw = dto.FechaHoraDispositivo.Value;
                fechaDisp = raw.Kind == DateTimeKind.Utc ? raw.AddHours(-4) : raw;
                // Evitar fechas futuras o corruptas de reloj (> 15 min adelante)
                if (fechaDisp > ahoraVet.AddMinutes(15)) fechaDisp = ahoraVet;
            }
            else
            {
                fechaDisp = ahoraVet;
            }

            // Deduplicación inteligente: si es un punto de seguimiento continuo muy cercano (< 8m y < 40s) al último punto, no duplicar ruido
            if (eventoSeguro == "SEGUIMIENTO_GPS" || eventoSeguro == "SEGUIMIENTO_BG" || eventoSeguro == "ENTRADA_APP")
            {
                var ultimo = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                    SELECT TOP 1 Latitud, Longitud, FechaHoraDispositivo
                    FROM TB_GPS_PUNTOS_VIAJE
                    WHERE ControlRutaId = @ControlRutaId
                    ORDER BY FechaHoraDispositivo DESC, Id DESC",
                    new { dto.ControlRutaId });
                if (ultimo != null)
                {
                    double distM = CalcularDistanciaKm((double)ultimo.Latitud, (double)ultimo.Longitud, (double)dto.Latitud, (double)dto.Longitud) * 1000.0;
                    double diffSeg = Math.Abs((fechaDisp - (DateTime)ultimo.FechaHoraDispositivo).TotalSeconds);
                    if (distM < 8.0 && diffSeg < 40.0)
                    {
                        return true;
                    }
                }
            }

            await connection.ExecuteAsync(@"
                INSERT INTO TB_GPS_PUNTOS_VIAJE
                (ControlRutaId, UsuarioId, CamionId, FincaId, Latitud, Longitud, PrecisionMetros, Evento, FechaHoraDispositivo, CreatedAt)
                VALUES
                (@ControlRutaId, @UsuarioId, @CamionId, @FincaId, @Latitud, @Longitud, @PrecisionMetros, @Evento, @FechaDisp, GETDATE())",
                new
                {
                    dto.ControlRutaId,
                    UsuarioId = (int)ticket.UsuarioId,
                    CamionId = (int?)ticket.CamionId,
                    dto.FincaId,
                    dto.Latitud,
                    dto.Longitud,
                    dto.PrecisionMetros,
                    Evento = eventoSeguro,
                    FechaDisp = fechaDisp
                });

            return true;
        }

        public async Task<bool> ActualizarCoordenadasFincaAsync(int fincaId, decimal latitud, decimal longitud)
        {
            using var connection = CreateConnection();
            var rows = await connection.ExecuteAsync(
                "UPDATE TB_FINCAS SET Latitud = @latitud, Longitud = @longitud WHERE Id = @fincaId AND IsDeleted = 0",
                new { fincaId, latitud, longitud });
            return rows > 0;
        }

        public async Task<AnalisisRutasMapaDto> ObtenerAnalisisMapaRutasAsync(DateTime fechaDesde, DateTime fechaHasta, int? rutaId = null, int? camionId = null, int? choferId = null)
        {
            using var connection = CreateConnection();

            var sqlFincas = @"
                SELECT
                    f.Id, f.Codigo, f.Nombre, f.Propietario,
                    COALESCE(f.RutaId, (SELECT TOP 1 rlf.RutaLogisticaId FROM TB_RUTAS_LOGISTICA_FINCAS rlf WHERE rlf.FincaId = f.Id ORDER BY rlf.EsPrincipal DESC, rlf.RutaLogisticaId DESC)) AS RutaId,
                    COALESCE(rl.Nombre, (SELECT TOP 1 rl2.Nombre FROM TB_RUTAS_LOGISTICA_FINCAS rlf2 INNER JOIN TB_RUTAS_LOGISTICA rl2 ON rlf2.RutaLogisticaId = rl2.Id WHERE rlf2.FincaId = f.Id ORDER BY rlf2.EsPrincipal DESC, rlf2.RutaLogisticaId DESC)) AS RutaNombre,
                    COALESCE(rl.Color, (SELECT TOP 1 rl2.Color FROM TB_RUTAS_LOGISTICA_FINCAS rlf2 INNER JOIN TB_RUTAS_LOGISTICA rl2 ON rlf2.RutaLogisticaId = rl2.Id WHERE rlf2.FincaId = f.Id ORDER BY rlf2.EsPrincipal DESC, rlf2.RutaLogisticaId DESC), '#0d9488') AS RutaColor,
                    f.Latitud, f.Longitud,
                    ISNULL((SELECT CAST(ROUND(AVG(CAST(r.Litros AS FLOAT)), 0) AS INT) FROM TB_RUTAS_RECOLECCION r WHERE r.FincaId = f.Id AND r.Fecha >= DATEADD(day, -30, GETDATE())), 0) AS PromedioLitrosDiarios,
                    f.Activo
                FROM TB_FINCAS f
                LEFT JOIN TB_RUTAS_LOGISTICA rl ON f.RutaId = rl.Id
                WHERE f.IsDeleted = 0 AND f.Activo = 1
                ORDER BY f.Nombre ASC";

            var fincas = (await connection.QueryAsync<FincaMapaDto>(sqlFincas)).ToList();
            if (rutaId.HasValue && rutaId.Value > 0)
            {
                fincas = fincas.Where(f => f.RutaId == rutaId.Value).ToList();
            }

            var sqlViajes = @"
                SELECT
                    cr.Id AS ControlRutaId,
                    cr.Fecha,
                    cr.UsuarioId,
                    ISNULL(u.NombreCompleto, 'Conductor') AS ChoferNombre,
                    c.Id AS CamionId,
                    c.Placa AS CamionPlaca,
                    cr.RutaLogisticaId,
                    rl.Nombre AS RutaNombre,
                    ISNULL(rl.Color, '#2563eb') AS RutaColor,
                    cr.ProcesoActualId,
                    cr.Estado,
                    cr.TotalLitrosFinca
                FROM TB_CONTROL_RUTAS cr
                LEFT JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                OUTER APPLY (SELECT TOP 1 c.Id, c.Placa FROM TB_CAMIONES c WHERE c.UsuarioId = cr.UsuarioId AND c.IsDeleted = 0 ORDER BY c.Id DESC) c
                LEFT JOIN TB_RUTAS_LOGISTICA rl ON cr.RutaLogisticaId = rl.Id
                WHERE CAST(cr.Fecha AS DATE) >= CAST(@fechaDesde AS DATE)
                  AND CAST(cr.Fecha AS DATE) <= CAST(@fechaHasta AS DATE)
                  AND (@rutaId IS NULL OR @rutaId = 0 OR cr.RutaLogisticaId = @rutaId)
                  AND (@camionId IS NULL OR @camionId = 0 OR c.Id = @camionId)
                  AND (@choferId IS NULL OR @choferId = 0 OR cr.UsuarioId = @choferId)
                ORDER BY cr.Fecha DESC, cr.Id DESC";

            var viajes = (await connection.QueryAsync<ViajeGpsResumenDto>(sqlViajes, new { fechaDesde, fechaHasta, rutaId, camionId, choferId })).ToList();
            var viajeIds = viajes.Select(v => v.ControlRutaId).ToList();

            if (viajeIds.Count > 0)
            {
                var sqlPuntos = @"
                    SELECT
                        g.Id, g.ControlRutaId, g.UsuarioId,
                        ISNULL(u.NombreCompleto, 'Conductor') AS ChoferNombre,
                        g.CamionId, c.Placa AS CamionPlaca,
                        g.FincaId, f.Nombre AS FincaNombre,
                        g.Latitud, g.Longitud, g.PrecisionMetros,
                        g.Evento, g.FechaHoraDispositivo
                    FROM TB_GPS_PUNTOS_VIAJE g
                    LEFT JOIN TB_USUARIOS u ON g.UsuarioId = u.Id
                    LEFT JOIN TB_CAMIONES c ON g.CamionId = c.Id
                    LEFT JOIN TB_FINCAS f ON g.FincaId = f.Id
                    WHERE g.ControlRutaId IN @viajeIds
                    ORDER BY g.FechaHoraDispositivo ASC, g.Id ASC";

                var todosPuntos = (await connection.QueryAsync<PuntoGpsViajeDto>(sqlPuntos, new { viajeIds })).ToList();

                foreach (var v in viajes)
                {
                    v.Puntos = todosPuntos.Where(p => p.ControlRutaId == v.ControlRutaId).ToList();
                    v.CantidadPuntos = v.Puntos.Count;
                    if (v.Puntos.Count >= 2)
                    {
                        double distKm = 0;
                        for (int i = 1; i < v.Puntos.Count; i++)
                        {
                            distKm += CalcularDistanciaKm(
                                (double)v.Puntos[i - 1].Latitud, (double)v.Puntos[i - 1].Longitud,
                                (double)v.Puntos[i].Latitud, (double)v.Puntos[i].Longitud);
                        }
                        v.DistanciaEstimadaKm = Math.Round(distKm, 2);
                        v.DuracionMinutos = (int)Math.Max(0, Math.Round((v.Puntos.Last().FechaHoraDispositivo - v.Puntos.First().FechaHoraDispositivo).TotalMinutes));
                    }
                }
            }

            // Detectar cruces / intersecciones entre rutas logísticas (fincas georreferenciadas dentro de 600m)
            var cruces = DetectarCrucesEntreRutas(fincas);

            return new AnalisisRutasMapaDto
            {
                Fincas = fincas,
                Viajes = viajes.Where(v => v.CantidadPuntos > 0).ToList(),
                Cruces = cruces
            };
        }

        private static readonly string[] PaletaFlotaEnVivo = new[]
        {
            "#10b981", // Esmeralda
            "#3b82f6", // Azul eléctrico
            "#f59e0b", // Ámbar
            "#ec4899", // Fucsia
            "#8b5cf6", // Violeta
            "#06b6d4", // Cian
            "#ef4444", // Rojo
            "#84cc16", // Lima
            "#f97316", // Naranja
            "#14b8a6", // Turquesa
        };

        public async Task<FlotaEnVivoResponseDto> ObtenerFlotaEnVivoAsync(int? rutaId = null, int? camionId = null, int? choferId = null)
        {
            using var connection = CreateConnection();
            var ahoraVet = DateTime.UtcNow.AddHours(-4);

            var sqlAbiertos = @"
                SELECT
                    cr.Id AS ControlRutaId,
                    cr.Fecha,
                    cr.UsuarioId,
                    ISNULL(u.NombreCompleto, 'Conductor') AS ChoferNombre,
                    c.Id AS CamionId,
                    c.Placa AS CamionPlaca,
                    c.MarcaModelo AS CamionModelo,
                    ISNULL(c.CapacidadLitros, 0) AS CapacidadLitros,
                    cr.RutaLogisticaId,
                    ISNULL(rl.Nombre, 'Ruta Libre') AS RutaNombre,
                    rl.Color AS ColorHex,
                    ISNULL(cr.Estado, 'ABIERTO') AS Estado,
                    ISNULL(cr.TotalLitrosFinca, 0) AS TotalLitrosFinca
                FROM TB_CONTROL_RUTAS cr
                LEFT JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                OUTER APPLY (
                    SELECT TOP 1 c.Id, c.Placa, c.MarcaModelo, c.CapacidadLitros
                    FROM TB_CAMIONES c
                    WHERE c.UsuarioId = cr.UsuarioId AND c.IsDeleted = 0
                    ORDER BY c.Activo DESC, c.Id DESC
                ) c
                LEFT JOIN TB_RUTAS_LOGISTICA rl ON cr.RutaLogisticaId = rl.Id
                WHERE cr.ProcesoActualId = 1
                  AND CAST(cr.Fecha AS DATE) <= CAST(@ahoraVet AS DATE)
                  AND UPPER(ISNULL(cr.Estado, 'ABIERTO')) NOT IN ('FINALIZADO', 'CERRADO', 'RECEPCIONADO', 'ANULADO', 'ELIMINADO')
                  AND (@rutaId IS NULL OR @rutaId = 0 OR cr.RutaLogisticaId = @rutaId)
                  AND (@camionId IS NULL OR @camionId = 0 OR c.Id = @camionId)
                  AND (@choferId IS NULL OR @choferId = 0 OR cr.UsuarioId = @choferId)
                ORDER BY cr.Fecha DESC, cr.Id DESC";

            var camiones = (await connection.QueryAsync<CamionEnVivoDto>(sqlAbiertos, new { ahoraVet, rutaId, camionId, choferId })).ToList();
            var coloresUsados = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            for (int i = 0; i < camiones.Count; i++)
            {
                var c = camiones[i];
                // Garantizar un color vibrante y distinto para cada camión en vivo
                if (string.IsNullOrWhiteSpace(c.ColorHex) || !c.ColorHex.StartsWith("#") || coloresUsados.Contains(c.ColorHex))
                {
                    var libre = PaletaFlotaEnVivo.FirstOrDefault(p => !coloresUsados.Contains(p))
                                ?? PaletaFlotaEnVivo[i % PaletaFlotaEnVivo.Length];
                    c.ColorHex = libre;
                }
                coloresUsados.Add(c.ColorHex);
            }

            if (camiones.Count > 0)
            {
                var ids = camiones.Select(c => c.ControlRutaId).ToList();

                // Cargar observaciones y planificaciones para resolver multi-ruta ([RUTAS:1,2]) y fincas planificadas exactas
                var metasTickets = (await connection.QueryAsync<dynamic>(@"
                    SELECT cr.Id AS ControlRutaId, cr.Observacion, cr.RutaLogisticaId, p.FincasIds
                    FROM TB_CONTROL_RUTAS cr
                    OUTER APPLY (
                        SELECT TOP 1 p2.FincasIds
                        FROM TB_PLANIFICACION_RUTAS_CHOFERES p2
                        WHERE p2.ControlRutaId = cr.Id AND p2.Activo = 1
                        ORDER BY p2.Id DESC
                    ) p
                    WHERE cr.Id IN @ids", new { ids })).ToList();

                var rutasPorTicket = new Dictionary<long, List<int>>();
                var planFincasPorTicket = new Dictionary<long, List<int>>();
                var todosRutaIds = new HashSet<int>();
                var todosPlanFincaIds = new HashSet<int>();

                foreach (var m in metasTickets)
                {
                    long tId = (long)m.ControlRutaId;
                    var rList = new List<int>();
                    int? rMain = (int?)m.RutaLogisticaId;
                    if (rMain.HasValue && rMain.Value > 0) rList.Add(rMain.Value);

                    string obs = (string?)m.Observacion ?? string.Empty;
                    var matchRutas = System.Text.RegularExpressions.Regex.Match(obs, @"\[RUTAS:([0-9,\s]+)\]");
                    if (matchRutas.Success)
                    {
                        foreach (var tok in matchRutas.Groups[1].Value.Split(',', StringSplitOptions.RemoveEmptyEntries))
                        {
                            if (int.TryParse(tok.Trim(), out int rid) && rid > 0 && !rList.Contains(rid))
                                rList.Add(rid);
                        }
                    }
                    rutasPorTicket[tId] = rList;
                    foreach (var rid in rList) todosRutaIds.Add(rid);

                    var fPlanList = new List<int>();
                    string fIdsStr = (string?)m.FincasIds ?? string.Empty;
                    foreach (var tok in fIdsStr.Split(',', StringSplitOptions.RemoveEmptyEntries))
                    {
                        if (int.TryParse(tok.Trim(), out int fid) && fid > 0 && !fPlanList.Contains(fid))
                        {
                            fPlanList.Add(fid);
                            todosPlanFincaIds.Add(fid);
                        }
                    }
                    planFincasPorTicket[tId] = fPlanList;
                }

                // Nombres de todas las rutas involucradas (para mostrar "Ruta A + Ruta B" si hay multi-ruta)
                var nombresRutasMap = new Dictionary<int, string>();
                if (todosRutaIds.Count > 0)
                {
                    var rNoms = await connection.QueryAsync<dynamic>(
                        "SELECT Id, Nombre FROM TB_RUTAS_LOGISTICA WHERE Id IN @rutaIds",
                        new { rutaIds = todosRutaIds.ToList() });
                    foreach (var rn in rNoms)
                    {
                        nombresRutasMap[(int)rn.Id] = (string)rn.Nombre;
                    }
                }

                var sqlPuntos = @"
                    SELECT
                        g.Id, g.ControlRutaId, g.UsuarioId,
                        ISNULL(u.NombreCompleto, 'Conductor') AS ChoferNombre,
                        g.CamionId, c.Placa AS CamionPlaca,
                        g.FincaId, f.Nombre AS FincaNombre,
                        g.Latitud, g.Longitud, g.PrecisionMetros,
                        g.Evento,
                        CASE
                            WHEN g.FechaHoraDispositivo > DATEADD(MINUTE, 2, g.CreatedAt) THEN g.CreatedAt
                            ELSE g.FechaHoraDispositivo
                        END AS FechaHoraDispositivo
                    FROM TB_GPS_PUNTOS_VIAJE g
                    LEFT JOIN TB_USUARIOS u ON g.UsuarioId = u.Id
                    LEFT JOIN TB_CAMIONES c ON g.CamionId = c.Id
                    LEFT JOIN TB_FINCAS f ON g.FincaId = f.Id
                    WHERE g.ControlRutaId IN @ids
                    ORDER BY CASE WHEN g.FechaHoraDispositivo > DATEADD(MINUTE, 2, g.CreatedAt) THEN g.CreatedAt ELSE g.FechaHoraDispositivo END ASC, g.Id ASC";

                var puntos = (await connection.QueryAsync<PuntoGpsViajeDto>(sqlPuntos, new { ids })).ToList();

                var sqlParadas = @"
                    SELECT
                        r.ControlRutaId,
                        r.FincaId,
                        f.Nombre AS FincaNombre,
                        f.Latitud,
                        f.Longitud,
                        SUM(ISNULL(r.Litros, 0)) AS Litros,
                        MAX(r.CreatedAt) AS FechaHora
                    FROM TB_RUTAS_RECOLECCION r
                    INNER JOIN TB_FINCAS f ON r.FincaId = f.Id
                    WHERE r.ControlRutaId IN @ids
                      AND ISNULL(r.Litros, 0) > 0
                    GROUP BY r.ControlRutaId, r.FincaId, f.Nombre, f.Latitud, f.Longitud";

                var paradasHechas = (await connection.QueryAsync<dynamic>(sqlParadas, new { ids })).ToList();

                var rutaIds = todosRutaIds.ToList();
                var fincasDeRutas = new List<dynamic>();
                if (rutaIds.Count > 0)
                {
                    fincasDeRutas = (await connection.QueryAsync<dynamic>(@"
                        SELECT DISTINCT RutaIdRel AS RutaLogisticaId, FincaId, FincaNombre, Latitud, Longitud
                        FROM (
                            SELECT rlf.RutaLogisticaId AS RutaIdRel, f.Id AS FincaId, f.Nombre AS FincaNombre, f.Latitud, f.Longitud
                            FROM TB_RUTAS_LOGISTICA_FINCAS rlf
                            INNER JOIN TB_FINCAS f ON rlf.FincaId = f.Id
                            WHERE rlf.RutaLogisticaId IN @rutaIds AND f.Activo = 1 AND ISNULL(f.IsDeleted, 0) = 0
                            UNION
                            SELECT f.RutaId AS RutaIdRel, f.Id AS FincaId, f.Nombre AS FincaNombre, f.Latitud, f.Longitud
                            FROM TB_FINCAS f
                            WHERE f.RutaId IN @rutaIds AND f.Activo = 1 AND ISNULL(f.IsDeleted, 0) = 0
                        ) t
                        ORDER BY FincaNombre ASC",
                        new { rutaIds })).ToList();
                }

                var fincasPlanCatalogo = new Dictionary<int, (string Nombre, decimal? Lat, decimal? Lng)>();
                if (todosPlanFincaIds.Count > 0)
                {
                    var fPlanRows = await connection.QueryAsync<dynamic>(@"
                        SELECT Id, Nombre, Latitud, Longitud
                        FROM TB_FINCAS
                        WHERE Id IN @fids AND Activo = 1 AND ISNULL(IsDeleted, 0) = 0",
                        new { fids = todosPlanFincaIds.ToList() });
                    foreach (var fr in fPlanRows)
                    {
                        fincasPlanCatalogo[(int)fr.Id] = ((string)fr.Nombre, (decimal?)fr.Latitud, (decimal?)fr.Longitud);
                    }
                }

                foreach (var cam in camiones)
                {
                    // Nombre combinado de ruta(s) logística(s)
                    if (rutasPorTicket.TryGetValue(cam.ControlRutaId, out var rIdsTicket) && rIdsTicket.Count > 0)
                    {
                        var nombres = rIdsTicket
                            .Where(rid => nombresRutasMap.ContainsKey(rid))
                            .Select(rid => nombresRutasMap[rid])
                            .Distinct()
                            .ToList();
                        if (nombres.Count > 0)
                            cam.RutaNombre = string.Join(" + ", nombres);
                    }

                    var pts = puntos.Where(p => p.ControlRutaId == cam.ControlRutaId).ToList();
                    cam.Puntos = pts;

                    if (pts.Count > 0)
                    {
                        var ult = pts.Last();
                        cam.UltimaLatitud = ult.Latitud;
                        cam.UltimaLongitud = ult.Longitud;
                        cam.UltimaPrecisionMetros = ult.PrecisionMetros;
                        cam.UltimaFechaHora = ult.FechaHoraDispositivo;

                        var seg = (int)Math.Max(0, Math.Round((ahoraVet - ult.FechaHoraDispositivo).TotalSeconds));
                        cam.SegundosDesdeUltimaSenal = seg;
                        cam.EstadoSenal = seg <= 180 ? "EN_VIVO" : seg <= 900 ? "SENAL_DEBIL" : "SIN_SENAL";

                        if (pts.Count >= 2)
                        {
                            double distKm = 0;
                            for (int i = 1; i < pts.Count; i++)
                            {
                                distKm += CalcularDistanciaKm(
                                    (double)pts[i - 1].Latitud, (double)pts[i - 1].Longitud,
                                    (double)pts[i].Latitud, (double)pts[i].Longitud);
                            }
                            cam.DistanciaEstimadaKm = Math.Round(distKm, 2);
                            cam.DuracionMinutos = (int)Math.Max(0, Math.Round((pts.Last().FechaHoraDispositivo - pts.First().FechaHoraDispositivo).TotalMinutes));
                        }
                    }
                    else
                    {
                        cam.EstadoSenal = cam.TotalLitrosFinca <= 0 ? "POR_INICIAR" : "SIN_GPS";
                    }

                    var hechas = paradasHechas.Where(p => (long)p.ControlRutaId == cam.ControlRutaId).ToList();
                    var fincasHechasSet = new HashSet<int>();
                    foreach (var h in hechas)
                    {
                        int fId = (int)h.FincaId;
                        fincasHechasSet.Add(fId);
                        cam.Paradas.Add(new ParadaEnVivoDto
                        {
                            FincaId = fId,
                            FincaNombre = (string)h.FincaNombre,
                            Latitud = (decimal?)h.Latitud,
                            Longitud = (decimal?)h.Longitud,
                            Litros = Convert.ToInt32(h.Litros),
                            Recolectada = true,
                            FechaHora = (DateTime?)h.FechaHora
                        });
                    }

                    cam.ParadasRecolectadas = fincasHechasSet.Count;
                    if (pts.Count == 0)
                    {
                        cam.EstadoSenal = (cam.TotalLitrosFinca <= 0 && cam.ParadasRecolectadas == 0) ? "POR_INICIAR" : "SIN_GPS";
                    }

                    // Reunir fincas asignadas (de todas las rutas del ticket y/o planificación explícita)
                    var asignadasMap = new Dictionary<int, (string Nombre, decimal? Lat, decimal? Lng)>();
                    if (rutasPorTicket.TryGetValue(cam.ControlRutaId, out var rIdsCam) && rIdsCam.Count > 0)
                    {
                        foreach (var fr in fincasDeRutas.Where(fr => rIdsCam.Contains((int)fr.RutaLogisticaId)))
                        {
                            int fId = (int)fr.FincaId;
                            if (!asignadasMap.ContainsKey(fId))
                                asignadasMap[fId] = ((string)fr.FincaNombre, (decimal?)fr.Latitud, (decimal?)fr.Longitud);
                        }
                    }
                    if (planFincasPorTicket.TryGetValue(cam.ControlRutaId, out var fPlanCam) && fPlanCam.Count > 0)
                    {
                        foreach (var fId in fPlanCam)
                        {
                            if (!asignadasMap.ContainsKey(fId) && fincasPlanCatalogo.TryGetValue(fId, out var metaF))
                                asignadasMap[fId] = metaF;
                        }
                    }

                    if (asignadasMap.Count > 0)
                    {
                        foreach (var kv in asignadasMap.OrderBy(k => k.Value.Nombre))
                        {
                            if (!fincasHechasSet.Contains(kv.Key))
                            {
                                cam.Paradas.Add(new ParadaEnVivoDto
                                {
                                    FincaId = kv.Key,
                                    FincaNombre = kv.Value.Nombre,
                                    Latitud = kv.Value.Lat,
                                    Longitud = kv.Value.Lng,
                                    Litros = 0,
                                    Recolectada = false,
                                    FechaHora = null
                                });
                            }
                        }
                        cam.ParadasTotalesRuta = cam.Paradas.Count;
                    }
                    else
                    {
                        cam.ParadasTotalesRuta = cam.ParadasRecolectadas;
                    }
                }
            }

            return new FlotaEnVivoResponseDto
            {
                ServidorFechaHora = ahoraVet,
                TotalActivos = camiones.Count,
                TotalConGpsEnVivo = camiones.Count(c => c.EstadoSenal == "EN_VIVO"),
                Camiones = camiones
            };
        }

        private static List<CruceRutasDto> DetectarCrucesEntreRutas(List<FincaMapaDto> fincas)
        {
            var cruces = new List<CruceRutasDto>();
            var fincasConGps = fincas.Where(f => f.Latitud.HasValue && f.Longitud.HasValue && f.RutaId.HasValue).ToList();
            var paresVistos = new HashSet<string>();

            for (int i = 0; i < fincasConGps.Count; i++)
            {
                for (int j = i + 1; j < fincasConGps.Count; j++)
                {
                    var a = fincasConGps[i];
                    var b = fincasConGps[j];
                    if (a.RutaId == b.RutaId) continue;

                    int minR = Math.Min(a.RutaId!.Value, b.RutaId!.Value);
                    int maxR = Math.Max(a.RutaId!.Value, b.RutaId!.Value);
                    var key = $"{minR}-{maxR}";

                    double distMetros = CalcularDistanciaKm((double)a.Latitud!.Value, (double)a.Longitud!.Value, (double)b.Latitud!.Value, (double)b.Longitud!.Value) * 1000.0;
                    if (distMetros <= 800.0 && !paresVistos.Contains(key))
                    {
                        paresVistos.Add(key);
                        cruces.Add(new CruceRutasDto
                        {
                            RutaAId = a.RutaId.Value,
                            RutaANombre = a.RutaNombre ?? $"Ruta #{a.RutaId}",
                            RutaAColor = a.RutaColor,
                            RutaBId = b.RutaId.Value,
                            RutaBNombre = b.RutaNombre ?? $"Ruta #{b.RutaId}",
                            RutaBColor = b.RutaColor,
                            Latitud = Math.Round((a.Latitud.Value + b.Latitud.Value) / 2m, 6),
                            Longitud = Math.Round((a.Longitud.Value + b.Longitud.Value) / 2m, 6),
                            DistanciaEntrePuntosMetros = Math.Round(distMetros, 0),
                            Descripcion = $"Cruce cercano entre {a.RutaNombre} ({a.Nombre}) y {b.RutaNombre} ({b.Nombre}) a {Math.Round(distMetros)} m"
                        });
                    }
                }
            }

            return cruces;
        }

        private static double CalcularDistanciaKm(double lat1, double lon1, double lat2, double lon2)
        {
            const double R = 6371.0;
            double dLat = (lat2 - lat1) * Math.PI / 180.0;
            double dLon = (lon2 - lon1) * Math.PI / 180.0;
            double a = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) +
                       Math.Cos(lat1 * Math.PI / 180.0) * Math.Cos(lat2 * Math.PI / 180.0) *
                       Math.Sin(dLon / 2) * Math.Sin(dLon / 2);
            double c = 2 * Math.Atan2(Math.Sqrt(a), Math.Sqrt(1 - a));
            return R * c;
        }
    }
}
