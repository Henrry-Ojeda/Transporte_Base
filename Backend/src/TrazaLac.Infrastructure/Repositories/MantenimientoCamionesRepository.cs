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
    public interface IMantenimientoCamionesRepository
    {
        Task<IEnumerable<MantenimientoCamionDto>> ObtenerMantenimientosAsync(int? camionId = null, string? tipoEvento = null, string? estado = null);
        Task<MantenimientoCamionDto?> ObtenerPorIdAsync(int id);
        Task<int> CrearMantenimientoAsync(CrearMantenimientoCamionDto dto, int? userId);
        Task<bool> ActualizarMantenimientoAsync(int id, CrearMantenimientoCamionDto dto, int? userId);
        Task<bool> EliminarMantenimientoAsync(int id);
        Task<IEnumerable<AlertaPreventivaCamionDto>> ObtenerAlertasPreventivasAsync();
        Task<IEnumerable<EvaluacionCamionFlotaDto>> ObtenerEvaluacionFlotaAsync();
        Task<int> ReportarIncidenteChoferAsync(ReportarIncidenteChoferDto dto, int choferId);
        Task<bool> ActualizarEstadoIncidenteAsync(int id, ActualizarEstadoIncidenteDto dto, int userId);
        Task<ExpedienteCamionDto?> ObtenerExpedienteCamionAsync(int camionId);
    }

    public class MantenimientoCamionesRepository : IMantenimientoCamionesRepository
    {
        private readonly string _connectionString;

        public MantenimientoCamionesRepository(IConfiguration configuration, TrazaLac.Core.Interfaces.ITenantService? tenantService = null)
        {
            _connectionString = tenantService?.GetConnectionString() 
                ?? configuration.GetConnectionString("DefaultConnection") 
                ?? configuration.GetConnectionString("BD_TRANSPORTE") 
                ?? "Server=localhost;Database=BD_CV_PROD;Trusted_Connection=True;TrustServerCertificate=True;";
        }

        private IDbConnection CreateConnection() => new SqlConnection(_connectionString);

        public async Task<IEnumerable<MantenimientoCamionDto>> ObtenerMantenimientosAsync(int? camionId = null, string? tipoEvento = null, string? estado = null)
        {
            using var connection = CreateConnection();
            var sql = @"
                SELECT 
                    m.Id,
                    m.CamionId,
                    c.Placa AS CamionPlaca,
                    c.MarcaModelo,
                    m.TipoEvento,
                    m.Categoria,
                    m.Titulo,
                    m.Descripcion,
                    m.FechaEvento,
                    m.OdometroKm,
                    m.ProximoKmSugerido,
                    m.ProximaFechaSugerida,
                    m.TallerOMecanico,
                    m.Estado,
                    m.ReportadoPorChoferId,
                    u.NombreCompleto AS ChoferNombre,
                    m.Urgencia,
                    m.FotoUrl,
                    m.FotoSolucionUrl,
                    m.FechaResolucion,
                    m.ResueltoPor,
                    m.CostoTotalUSD,
                    m.CreatedAt
                FROM TB_MANTENIMIENTO_CAMIONES m
                INNER JOIN TB_CAMIONES c ON m.CamionId = c.Id
                LEFT JOIN TB_USUARIOS u ON m.ReportadoPorChoferId = u.Id
                WHERE (@CamionId IS NULL OR m.CamionId = @CamionId)
                  AND (@TipoEvento IS NULL OR m.TipoEvento = @TipoEvento)
                  AND (@Estado IS NULL OR m.Estado = @Estado)
                ORDER BY m.FechaEvento DESC, m.Id DESC";

            return await connection.QueryAsync<MantenimientoCamionDto>(sql, new 
            { 
                CamionId = camionId,
                TipoEvento = string.IsNullOrWhiteSpace(tipoEvento) ? null : tipoEvento,
                Estado = string.IsNullOrWhiteSpace(estado) ? null : estado
            });
        }

        public async Task<MantenimientoCamionDto?> ObtenerPorIdAsync(int id)
        {
            using var connection = CreateConnection();
            var sql = @"
                SELECT 
                    m.Id,
                    m.CamionId,
                    c.Placa AS CamionPlaca,
                    c.MarcaModelo,
                    m.TipoEvento,
                    m.Categoria,
                    m.Titulo,
                    m.Descripcion,
                    m.FechaEvento,
                    m.OdometroKm,
                    m.ProximoKmSugerido,
                    m.ProximaFechaSugerida,
                    m.TallerOMecanico,
                    m.Estado,
                    m.ReportadoPorChoferId,
                    u.NombreCompleto AS ChoferNombre,
                    m.Urgencia,
                    m.FotoUrl,
                    m.FotoSolucionUrl,
                    m.FechaResolucion,
                    m.ResueltoPor,
                    m.CostoTotalUSD,
                    m.CreatedAt
                FROM TB_MANTENIMIENTO_CAMIONES m
                INNER JOIN TB_CAMIONES c ON m.CamionId = c.Id
                LEFT JOIN TB_USUARIOS u ON m.ReportadoPorChoferId = u.Id
                WHERE m.Id = @Id";

            return await connection.QueryFirstOrDefaultAsync<MantenimientoCamionDto>(sql, new { Id = id });
        }

        public async Task<int> CrearMantenimientoAsync(CrearMantenimientoCamionDto dto, int? userId)
        {
            using var connection = CreateConnection();
            if (connection.State != ConnectionState.Open) connection.Open();
            using var tx = connection.BeginTransaction();

            try
            {
                var sql = @"
                    INSERT INTO TB_MANTENIMIENTO_CAMIONES (
                        CamionId, TipoEvento, Categoria, Titulo, Descripcion, FechaEvento,
                        OdometroKm, ProximoKmSugerido, ProximaFechaSugerida,
                        TallerOMecanico, Estado, Urgencia, FotoUrl, FotoSolucionUrl, CostoTotalUSD, CreatedAt, CreatedBy
                    )
                    VALUES (
                        @CamionId, @TipoEvento, @Categoria, @Titulo, @Descripcion, @FechaEvento,
                        @OdometroKm, @ProximoKmSugerido, @ProximaFechaSugerida,
                        @TallerOMecanico, @Estado, @Urgencia, @FotoUrl, @FotoSolucionUrl, @CostoTotalUSD, GETDATE(), @CreatedBy
                    );
                    SELECT CAST(SCOPE_IDENTITY() as int);";

                var newId = await connection.ExecuteScalarAsync<int>(sql, new
                {
                    dto.CamionId,
                    dto.TipoEvento,
                    dto.Categoria,
                    dto.Titulo,
                    Descripcion = dto.Descripcion ?? string.Empty,
                    dto.FechaEvento,
                    dto.OdometroKm,
                    dto.ProximoKmSugerido,
                    dto.ProximaFechaSugerida,
                    dto.TallerOMecanico,
                    dto.Estado,
                    Urgencia = string.IsNullOrWhiteSpace(dto.Urgencia) ? "MEDIA" : dto.Urgencia.ToUpper(),
                    FotoUrl = string.IsNullOrWhiteSpace(dto.FotoUrl) ? null : dto.FotoUrl.Trim(),
                    FotoSolucionUrl = string.IsNullOrWhiteSpace(dto.FotoSolucionUrl) ? null : dto.FotoSolucionUrl.Trim(),
                    dto.CostoTotalUSD,
                    CreatedBy = userId
                }, transaction: tx);

                // Si se registró odómetro y es mayor, actualizar camión
                if (dto.OdometroKm.HasValue && dto.OdometroKm.Value > 0)
                {
                    await connection.ExecuteAsync(
                        @"UPDATE TB_CAMIONES 
                          SET OdometroActualKm = CASE 
                                WHEN @Km > ISNULL(OdometroActualKm, 0) THEN @Km 
                                ELSE OdometroActualKm 
                              END 
                          WHERE Id = @CamionId",
                        new { Km = dto.OdometroKm.Value, CamionId = dto.CamionId },
                        transaction: tx);
                }

                // Sincronizar disponibilidad del camión si entra a taller
                var estadoNorm = (dto.Estado ?? "").Trim().ToUpper();
                if (estadoNorm == "EN_TALLER")
                {
                    await connection.ExecuteAsync(
                        "UPDATE TB_CAMIONES SET Estado = 'MANTENIMIENTO', Activo = 0 WHERE Id = @CamionId",
                        new { CamionId = dto.CamionId },
                        transaction: tx);
                }

                tx.Commit();
                return newId;
            }
            catch
            {
                tx.Rollback();
                throw;
            }
        }

        public async Task<bool> ActualizarMantenimientoAsync(int id, CrearMantenimientoCamionDto dto, int? userId)
        {
            using var connection = CreateConnection();
            var sql = @"
                UPDATE TB_MANTENIMIENTO_CAMIONES SET
                    CamionId = @CamionId,
                    TipoEvento = @TipoEvento,
                    Categoria = COALESCE(@Categoria, Categoria),
                    Titulo = @Titulo,
                    Descripcion = @Descripcion,
                    FechaEvento = @FechaEvento,
                    OdometroKm = @OdometroKm,
                    ProximoKmSugerido = @ProximoKmSugerido,
                    ProximaFechaSugerida = @ProximaFechaSugerida,
                    TallerOMecanico = @TallerOMecanico,
                    Estado = @Estado,
                    Urgencia = COALESCE(@Urgencia, Urgencia),
                    FotoUrl = COALESCE(@FotoUrl, FotoUrl),
                    FotoSolucionUrl = COALESCE(@FotoSolucionUrl, FotoSolucionUrl),
                    CostoTotalUSD = @CostoTotalUSD
                WHERE Id = @Id";

            var rows = await connection.ExecuteAsync(sql, new
            {
                Id = id,
                dto.CamionId,
                dto.TipoEvento,
                dto.Categoria,
                dto.Titulo,
                Descripcion = dto.Descripcion ?? string.Empty,
                dto.FechaEvento,
                dto.OdometroKm,
                dto.ProximoKmSugerido,
                dto.ProximaFechaSugerida,
                dto.TallerOMecanico,
                dto.Estado,
                Urgencia = string.IsNullOrWhiteSpace(dto.Urgencia) ? null : dto.Urgencia.ToUpper(),
                FotoUrl = string.IsNullOrWhiteSpace(dto.FotoUrl) ? null : dto.FotoUrl.Trim(),
                FotoSolucionUrl = string.IsNullOrWhiteSpace(dto.FotoSolucionUrl) ? null : dto.FotoSolucionUrl.Trim(),
                dto.CostoTotalUSD
            });

            if (rows > 0)
            {
                if (dto.OdometroKm.HasValue && dto.OdometroKm.Value > 0)
                {
                    await connection.ExecuteAsync(
                        @"UPDATE TB_CAMIONES 
                          SET OdometroActualKm = CASE 
                                WHEN @Km > ISNULL(OdometroActualKm, 0) THEN @Km 
                                ELSE OdometroActualKm 
                              END 
                          WHERE Id = @CamionId",
                        new { Km = dto.OdometroKm.Value, dto.CamionId });
                }

                var estadoNorm = (dto.Estado ?? "").Trim().ToUpper();
                if (estadoNorm == "EN_TALLER")
                {
                    await connection.ExecuteAsync(
                        "UPDATE TB_CAMIONES SET Estado = 'MANTENIMIENTO', Activo = 0 WHERE Id = @CamionId",
                        new { dto.CamionId });
                }
                else if (estadoNorm == "RESUELTO" || estadoNorm == "COMPLETADO" || estadoNorm == "CANCELADO")
                {
                    var otrosEnTaller = await connection.ExecuteScalarAsync<int>(
                        "SELECT COUNT(*) FROM TB_MANTENIMIENTO_CAMIONES WHERE CamionId = @CamionId AND Estado = 'EN_TALLER' AND Id <> @Id",
                        new { dto.CamionId, Id = id });
                    if (otrosEnTaller == 0)
                    {
                        await connection.ExecuteAsync(
                            "UPDATE TB_CAMIONES SET Estado = 'ACTIVO', Activo = 1 WHERE Id = @CamionId",
                            new { dto.CamionId });
                    }
                }
            }

            return rows > 0;
        }

        public async Task<bool> EliminarMantenimientoAsync(int id)
        {
            using var connection = CreateConnection();
            var mant = await ObtenerPorIdAsync(id);
            if (mant == null) return false;

            var rows = await connection.ExecuteAsync("DELETE FROM TB_MANTENIMIENTO_CAMIONES WHERE Id = @Id", new { Id = id });
            if (rows > 0 && string.Equals(mant.Estado, "EN_TALLER", StringComparison.OrdinalIgnoreCase))
            {
                var otrosEnTaller = await connection.ExecuteScalarAsync<int>(
                    "SELECT COUNT(*) FROM TB_MANTENIMIENTO_CAMIONES WHERE CamionId = @CamionId AND Estado = 'EN_TALLER'",
                    new { mant.CamionId });
                if (otrosEnTaller == 0)
                {
                    await connection.ExecuteAsync(
                        "UPDATE TB_CAMIONES SET Estado = 'ACTIVO', Activo = 1 WHERE Id = @CamionId",
                        new { mant.CamionId });
                }
            }
            return rows > 0;
        }

        public async Task<IEnumerable<AlertaPreventivaCamionDto>> ObtenerAlertasPreventivasAsync()
        {
            using var connection = CreateConnection();
            // Buscar los eventos más recientes por camión y comparar con su odómetro actual
            var sql = @"
                SELECT 
                    c.Id AS CamionId,
                    ISNULL(c.Placa, '') AS Placa,
                    ISNULL(c.MarcaModelo, '') AS MarcaModelo,
                    ISNULL(c.OdometroActualKm, 0) AS OdometroActualKm,
                    u.NombreCompleto AS ChoferNombre,
                    m.Id AS UltimoMantenimientoId,
                    m.TipoEvento,
                    m.Titulo,
                    m.OdometroKm AS UltimoKmRealizado,
                    m.ProximoKmSugerido,
                    m.ProximaFechaSugerida,
                    CASE 
                        WHEN m.ProximoKmSugerido IS NOT NULL AND m.ProximoKmSugerido > 0 
                        THEN (m.ProximoKmSugerido - ISNULL(c.OdometroActualKm, 0)) 
                        ELSE NULL 
                    END AS KmRestantes,
                    CASE 
                        WHEN m.ProximaFechaSugerida IS NOT NULL 
                        THEN DATEDIFF(day, CAST(GETDATE() AS DATE), m.ProximaFechaSugerida) 
                        ELSE NULL 
                    END AS DiasRestantes
                FROM TB_CAMIONES c
                LEFT JOIN TB_USUARIOS u ON c.UsuarioId = u.Id
                OUTER APPLY (
                    SELECT TOP 1 * 
                    FROM TB_MANTENIMIENTO_CAMIONES sub 
                    WHERE sub.CamionId = c.Id AND sub.TipoEvento IN ('CAMBIO_ACEITE', 'CAUCHOS', 'PREVENTIVO')
                    ORDER BY sub.FechaEvento DESC, sub.Id DESC
                ) m
                WHERE c.Activo = 1
                ORDER BY c.Placa ASC";

            return await connection.QueryAsync<AlertaPreventivaCamionDto>(sql);
        }

        public async Task<IEnumerable<EvaluacionCamionFlotaDto>> ObtenerEvaluacionFlotaAsync()
        {
            using var connection = CreateConnection();
            var sqlBase = @"
                SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
                SELECT
                    c.Id AS CamionId,
                    ISNULL(c.Placa, '') AS Placa,
                    ISNULL(c.MarcaModelo, '') AS MarcaModelo,
                    CAST(NULL AS INT) AS Anio,
                    ISNULL(c.CapacidadLitros, 0) AS CapacidadLitros,
                    ISNULL(c.Estado, CASE WHEN c.Activo = 1 THEN 'ACTIVO' ELSE 'INACTIVO' END) AS Estado,
                    CAST(ISNULL(c.Activo, 0) AS BIT) AS Activo,
                    u.NombreCompleto AS ChoferNombre,
                    ISNULL(c.OdometroActualKm, 0) AS OdometroActualKm,

                    ISNULL(v.TotalViajes, 0) AS TotalViajes,
                    ISNULL(v.ViajesUltimos90Dias, 0) AS ViajesUltimos90Dias,
                    ISNULL(v.TotalLitrosTransportados, 0) AS TotalLitrosTransportados,

                    ISNULL(comb.TotalLitrosCombustible, 0) AS TotalLitrosCombustible,
                    ISNULL(comb.LitrosCombustible90Dias, 0) AS LitrosCombustible90Dias,
                    ISNULL(comb.DespachosCombustible, 0) AS DespachosCombustible,
                    ISNULL(comb.CostoCombustibleUSD, 0) AS CostoCombustibleUSD,
                    ISNULL(comb.KmRecorridosComb, 0) AS KmRecorridosRegistrados,

                    ISNULL(ac.TotalAceiteUnidades, 0) AS TotalAceiteUnidades,
                    ISNULL(ac.AceiteUltimos90Dias, 0) AS AceiteUltimos90Dias,
                    ISNULL(ac.RetirosAceiteCount, 0) AS RetirosAceiteCount,
                    ISNULL(ac.CostoAceiteUSD, 0) AS CostoAceiteUSD
                FROM TB_CAMIONES c
                LEFT JOIN TB_USUARIOS u ON c.UsuarioId = u.Id
                OUTER APPLY (
                    SELECT
                        COUNT(DISTINCT cr.Id) AS TotalViajes,
                        COUNT(DISTINCT CASE WHEN cr.Fecha >= DATEADD(day, -90, GETDATE()) THEN cr.Id END) AS ViajesUltimos90Dias,
                        ISNULL(SUM(COALESCE(NULLIF(cr.TotalLitrosReceptoria, 0), cr.TotalLitrosFinca, 0)), 0) AS TotalLitrosTransportados
                    FROM TB_CONTROL_RUTAS cr
                    LEFT JOIN TB_PLANIFICACION_RUTAS_CHOFERES plc ON plc.ControlRutaId = cr.Id AND plc.Activo = 1
                    WHERE plc.CamionId = c.Id
                       OR (plc.CamionId IS NULL AND c.UsuarioId IS NOT NULL AND cr.UsuarioId = c.UsuarioId)
                ) v
                OUTER APPLY (
                    SELECT
                        ISNULL(SUM(h.Litros), 0) AS TotalLitrosCombustible,
                        ISNULL(SUM(CASE WHEN h.Fecha >= DATEADD(day, -90, GETDATE()) THEN h.Litros ELSE 0 END), 0) AS LitrosCombustible90Dias,
                        COUNT(*) AS DespachosCombustible,
                        ISNULL(SUM(h.Litros * ISNULL(NULLIF(h.CostoPorLitroUSD, 0), 0.5)), 0) AS CostoCombustibleUSD,
                        CASE
                            WHEN COUNT(CASE WHEN h.OdometroKm > 0 THEN 1 END) >= 2
                            THEN MAX(CASE WHEN h.OdometroKm > 0 THEN h.OdometroKm END) - MIN(CASE WHEN h.OdometroKm > 0 THEN h.OdometroKm END)
                            ELSE 0
                        END AS KmRecorridosComb
                    FROM TB_COMBUSTIBLE_HISTORIAL h
                    WHERE h.CamionId = c.Id
                      AND h.TipoMovimiento = 'DESPACHO_CAMION'
                ) comb
                OUTER APPLY (
                    SELECT
                        ISNULL(SUM(mr.Cantidad), 0) AS TotalAceiteUnidades,
                        ISNULL(SUM(CASE WHEN mr.Fecha >= DATEADD(day, -90, GETDATE()) THEN mr.Cantidad ELSE 0 END), 0) AS AceiteUltimos90Dias,
                        COUNT(*) AS RetirosAceiteCount,
                        ISNULL(SUM(mr.Cantidad * ISNULL(mr.CostoUnitarioUSD, 0)), 0) AS CostoAceiteUSD
                    FROM TB_MOVIMIENTOS_REPUESTOS mr
                    INNER JOIN TB_INVENTARIO_REPUESTOS rep ON mr.RepuestoId = rep.Id
                    WHERE mr.CamionId = c.Id
                      AND UPPER(ISNULL(mr.TipoMovimiento, '')) LIKE 'SALIDA%'
                      AND (UPPER(ISNULL(rep.Categoria, '')) = 'LUBRICANTES' OR UPPER(ISNULL(rep.Nombre, '')) LIKE '%ACEITE%')
                ) ac
                WHERE c.Activo = 1 OR UPPER(ISNULL(c.Estado, '')) = 'MANTENIMIENTO'
                ORDER BY c.Placa ASC;";

            var camiones = (await connection.QueryAsync<EvaluacionCamionFlotaDto>(sqlBase)).ToList();
            if (!camiones.Any()) return camiones;

            var camionIds = camiones.Select(x => x.CamionId).ToList();
            var sqlMants = @"
                SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
                SELECT Id, CamionId, TipoEvento, Titulo, Descripcion, FechaEvento, OdometroKm, Estado, CostoTotalUSD, CreatedAt
                FROM TB_MANTENIMIENTO_CAMIONES
                WHERE CamionId IN @camionIds
                ORDER BY FechaEvento DESC, Id DESC;";

            var mants = (await connection.QueryAsync<MantenimientoCamionDto>(sqlMants, new { camionIds })).ToList();
            var mantsPorCamion = mants.GroupBy(m => m.CamionId).ToDictionary(g => g.Key, g => g.ToList());

            // Promedio de litros por viaje y aceite de la flota para detectar consumo anómalo
            var litrosPorViajeFlota = camiones
                .Where(c => c.TotalViajes > 0 && c.TotalLitrosCombustible > 0)
                .Select(c => c.TotalLitrosCombustible / c.TotalViajes)
                .DefaultIfEmpty(0m)
                .Average();
            var aceitePromedioFlota = camiones
                .Where(c => c.AceiteUltimos90Dias > 0)
                .Select(c => c.AceiteUltimos90Dias)
                .DefaultIfEmpty(0m)
                .Average();

            foreach (var c in camiones)
            {
                c.LitrosPorViaje = c.TotalViajes > 0
                    ? Math.Round(c.TotalLitrosCombustible / c.TotalViajes, 1)
                    : 0;
                c.KmPorLitro = (c.KmRecorridosRegistrados > 0 && c.TotalLitrosCombustible > 0)
                    ? Math.Round(c.KmRecorridosRegistrados / c.TotalLitrosCombustible, 2)
                    : 0;

                var listaMants = mantsPorCamion.TryGetValue(c.CamionId, out var lm) ? lm : new List<MantenimientoCamionDto>();
                c.TotalEventosMantenimiento = listaMants.Count;
                c.CostoMantenimientoUSD = Math.Round(listaMants.Sum(m => m.CostoTotalUSD), 2);
                c.CostoMantenimientoPorViajeUSD = c.TotalViajes > 0
                    ? Math.Round(c.CostoMantenimientoUSD / c.TotalViajes, 2)
                    : c.CostoMantenimientoUSD;

                var correctivos = listaMants.Where(m =>
                {
                    var t = (m.TipoEvento ?? "").ToUpperInvariant();
                    return t == "CORRECTIVO" || t == "INCIDENTE" || t == "SINIESTRO_CHOFER";
                }).ToList();
                c.EventosCorrectivos = correctivos.Count;
                c.EventosPreventivos = listaMants.Count - correctivos.Count;
                c.CambiosAceiteCount = listaMants.Count(m => string.Equals(m.TipoEvento, "CAMBIO_ACEITE", StringComparison.OrdinalIgnoreCase));
                c.EventosEnTallerActivos = listaMants.Count(m => string.Equals(m.Estado, "EN_TALLER", StringComparison.OrdinalIgnoreCase));

                // Estimar días en taller acumulados
                int diasTaller = 0;
                foreach (var m in listaMants)
                {
                    var est = (m.Estado ?? "").ToUpperInvariant();
                    var tipo = (m.TipoEvento ?? "").ToUpperInvariant();
                    if (est == "EN_TALLER")
                    {
                        var d = (int)Math.Max(1, (DateTime.Today - m.FechaEvento.Date).TotalDays + 1);
                        diasTaller += Math.Min(d, 365);
                    }
                    else if (tipo == "CORRECTIVO" || tipo == "INCIDENTE" || tipo == "SINIESTRO_CHOFER")
                    {
                        var fin = m.CreatedAt.Date > m.FechaEvento.Date ? m.CreatedAt.Date : m.FechaEvento.Date;
                        var d = (int)Math.Max(1, (fin - m.FechaEvento.Date).TotalDays + 1);
                        diasTaller += Math.Min(d, 60);
                    }
                }
                c.DiasEnTaller = diasTaller;

                // Detectar fallas repetidas (mismo título normalizado o misma categoría correctiva >= 2 veces)
                var gruposRep = correctivos
                    .GroupBy(m =>
                    {
                        var tituloNorm = (m.Titulo ?? "").Trim().ToUpperInvariant();
                        return tituloNorm.Length >= 4 ? tituloNorm : (m.TipoEvento ?? "CORRECTIVO").ToUpperInvariant();
                    })
                    .Where(g => g.Count() >= 2)
                    .OrderByDescending(g => g.Count())
                    .ToList();

                c.FallasRepetidasCount = gruposRep.Sum(g => g.Count() - 1);
                if (gruposRep.Any())
                {
                    c.ProblemasRepetidos = string.Join(", ", gruposRep.Take(3).Select(g => $"{g.Key} ({g.Count()}x)"));
                }
                else if (correctivos.Count >= 3)
                {
                    c.FallasRepetidasCount = correctivos.Count - 2;
                    c.ProblemasRepetidos = $"{correctivos.Count} fallas correctivas registradas";
                }

                var ult = listaMants.FirstOrDefault();
                if (ult != null)
                {
                    c.UltimoMantenimientoFecha = ult.FechaEvento;
                    c.UltimoMantenimientoTitulo = ult.Titulo;
                }

                // ===============================================================
                // CÁLCULO DEL ÍNDICE DE SALUD Y DECISIÓN DE VENTA (0..100 pts)
                // 1) Días en taller (hasta -35 pts)
                // 2) Fallas repetidas / correctivos (hasta -30 pts)
                // 3) Costo de taller acumulado / por viaje (hasta -20 pts)
                // 4) Desgaste (kilometraje alto o sobreconsumo vs flota) (hasta -15 pts)
                // ===============================================================
                int score = 100;
                var factores = new List<string>();

                // Factor 1: Días en taller
                if (c.DiasEnTaller >= 20)
                {
                    score -= 35;
                    factores.Add($"Alto tiempo fuera de servicio ({c.DiasEnTaller} días en taller)");
                }
                else if (c.DiasEnTaller >= 10)
                {
                    score -= 22;
                    factores.Add($"{c.DiasEnTaller} días acumulados en taller");
                }
                else if (c.DiasEnTaller >= 5)
                {
                    score -= 10;
                    factores.Add($"{c.DiasEnTaller} días en taller");
                }

                // Factor 2: Fallas repetidas / correctivas
                if (c.FallasRepetidasCount >= 3 || c.EventosCorrectivos >= 5)
                {
                    score -= 30;
                    factores.Add(string.IsNullOrWhiteSpace(c.ProblemasRepetidos)
                        ? $"{c.EventosCorrectivos} fallas correctivas recurrentes"
                        : $"Fallas repetidas: {c.ProblemasRepetidos}");
                }
                else if (c.FallasRepetidasCount >= 1 || c.EventosCorrectivos >= 3)
                {
                    score -= 16;
                    factores.Add(string.IsNullOrWhiteSpace(c.ProblemasRepetidos)
                        ? $"{c.EventosCorrectivos} reparaciones correctivas"
                        : $"Repetición detectada: {c.ProblemasRepetidos}");
                }

                // Factor 3: Costo de mantenimiento
                if (c.CostoMantenimientoUSD >= 3000 || (c.TotalViajes >= 5 && c.CostoMantenimientoPorViajeUSD >= 40))
                {
                    score -= 20;
                    factores.Add($"Costo de taller elevado (${c.CostoMantenimientoUSD:N2} USD)");
                }
                else if (c.CostoMantenimientoUSD >= 1200 || (c.TotalViajes >= 5 && c.CostoMantenimientoPorViajeUSD >= 20))
                {
                    score -= 10;
                    factores.Add($"Gasto de mantenimiento moderado (${c.CostoMantenimientoUSD:N2} USD)");
                }

                // Factor 4: Kilometraje y consumo combustible vs flota
                if (c.OdometroActualKm >= 400000)
                {
                    score -= 10;
                    factores.Add($"Alto kilometraje acumulado ({c.OdometroActualKm:N0} Km)");
                }
                else if (c.OdometroActualKm >= 250000)
                {
                    score -= 5;
                }

                if (litrosPorViajeFlota > 0 && c.LitrosPorViaje > litrosPorViajeFlota * 1.35m)
                {
                    score -= 8;
                    factores.Add($"Consumo de combustible superior al promedio ({c.LitrosPorViaje:N1} L/viaje)");
                }

                // Factor de consumo excesivo de aceite (posible desgaste de motor o fuga)
                if ((aceitePromedioFlota > 0 && c.AceiteUltimos90Dias > aceitePromedioFlota * 1.5m) || c.RetirosAceiteCount >= 6)
                {
                    score -= 10;
                    factores.Add($"Consumo elevado de aceite ({c.TotalAceiteUnidades:N0} unid. en {c.RetirosAceiteCount} retiros — revisar desgaste de motor/fugas)");
                }

                c.PuntajeSalud = Math.Max(0, Math.Min(100, score));
                if (c.PuntajeSalud < 50)
                {
                    c.Recomendacion = "EVALUAR_VENTA";
                }
                else if (c.PuntajeSalud < 75)
                {
                    c.Recomendacion = "MONITOREAR";
                }
                else
                {
                    c.Recomendacion = "CONSERVAR";
                    if (!factores.Any())
                    {
                        factores.Add("Operación estable, sin fallas repetitivas ni sobrepeso de taller");
                    }
                }
                c.FactoresAlerta = factores;
            }

            return camiones.OrderBy(c => c.PuntajeSalud).ThenBy(c => c.Placa).ToList();
        }
        public async Task<int> ReportarIncidenteChoferAsync(ReportarIncidenteChoferDto dto, int choferId)
        {
            using var connection = CreateConnection();
            var sql = @"
                INSERT INTO TB_MANTENIMIENTO_CAMIONES (
                    CamionId, TipoEvento, Categoria, Titulo, Descripcion, FechaEvento,
                    OdometroKm, Estado, Urgencia, FotoUrl, ReportadoPorChoferId, CostoTotalUSD, CreatedAt, CreatedBy
                )
                VALUES (
                    @CamionId, 'INCIDENTE', @Categoria, @Titulo, @Descripcion, CAST(DATEADD(hour, -4, GETUTCDATE()) AS DATE),
                    @OdometroKm, 'PENDIENTE', @Urgencia, @FotoUrl, @choferId, 0, DATEADD(hour, -4, GETUTCDATE()), @choferId
                );
                SELECT CAST(SCOPE_IDENTITY() as int);";

            var id = await connection.ExecuteScalarAsync<int>(sql, new
            {
                dto.CamionId,
                Categoria = string.IsNullOrWhiteSpace(dto.Categoria) ? "OTRO" : dto.Categoria.Trim().ToUpper(),
                dto.Titulo,
                dto.Descripcion,
                dto.OdometroKm,
                Urgencia = string.IsNullOrWhiteSpace(dto.Urgencia) ? "MEDIA" : dto.Urgencia.ToUpper(),
                FotoUrl = string.IsNullOrWhiteSpace(dto.FotoUrl) ? null : dto.FotoUrl.Trim(),
                choferId
            });

            if (dto.OdometroKm.HasValue && dto.OdometroKm.Value > 0)
            {
                await connection.ExecuteAsync(
                    "UPDATE TB_CAMIONES SET OdometroActualKm = @km WHERE Id = @CamionId AND ISNULL(OdometroActualKm, 0) < @km",
                    new { km = dto.OdometroKm.Value, dto.CamionId });
            }

            return id;
        }

        public async Task<bool> ActualizarEstadoIncidenteAsync(int id, ActualizarEstadoIncidenteDto dto, int userId)
        {
            using var connection = CreateConnection();
            var mant = await ObtenerPorIdAsync(id);
            if (mant == null) return false;

            string nuevoEstado = dto.Estado.Trim().ToUpper();
            bool esCierre = nuevoEstado == "RESUELTO" || nuevoEstado == "COMPLETADO";
            var sql = @"
                UPDATE TB_MANTENIMIENTO_CAMIONES
                SET Estado = @nuevoEstado,
                    TallerOMecanico = COALESCE(NULLIF(@TallerOMecanico, ''), TallerOMecanico),
                    CostoTotalUSD = COALESCE(@CostoTotalUSD, CostoTotalUSD),
                    FotoSolucionUrl = COALESCE(NULLIF(@FotoSolucionUrl, ''), FotoSolucionUrl),
                    FechaResolucion = CASE WHEN @esCierre = 1 THEN DATEADD(hour, -4, GETUTCDATE()) ELSE FechaResolucion END,
                    ResueltoPor = CASE WHEN @esCierre = 1 THEN @userId ELSE ResueltoPor END,
                    Descripcion = CASE WHEN @SolucionAplicada IS NOT NULL AND @SolucionAplicada <> '' 
                                       THEN Descripcion + ' | Solución: ' + @SolucionAplicada 
                                       ELSE Descripcion END
                WHERE Id = @id";

            var rows = await connection.ExecuteAsync(sql, new
            {
                id,
                nuevoEstado,
                esCierre = esCierre ? 1 : 0,
                userId,
                dto.TallerOMecanico,
                dto.CostoTotalUSD,
                FotoSolucionUrl = string.IsNullOrWhiteSpace(dto.FotoSolucionUrl) ? null : dto.FotoSolucionUrl.Trim(),
                dto.SolucionAplicada
            });

            if (nuevoEstado == "EN_TALLER")
            {
                await connection.ExecuteAsync(
                    "UPDATE TB_CAMIONES SET Estado = 'MANTENIMIENTO', Activo = 0 WHERE Id = @camionId",
                    new { camionId = mant.CamionId });
            }
            else if (nuevoEstado == "RESUELTO" || nuevoEstado == "COMPLETADO" || nuevoEstado == "CANCELADO")
            {
                var otrosEnTaller = await connection.ExecuteScalarAsync<int>(
                    "SELECT COUNT(*) FROM TB_MANTENIMIENTO_CAMIONES WHERE CamionId = @camionId AND Estado = 'EN_TALLER' AND Id <> @id",
                    new { camionId = mant.CamionId, id });
                if (otrosEnTaller == 0)
                {
                    await connection.ExecuteAsync(
                        "UPDATE TB_CAMIONES SET Estado = 'ACTIVO', Activo = 1 WHERE Id = @camionId",
                        new { camionId = mant.CamionId });
                }
            }

            return rows > 0;
        }

        public async Task<ExpedienteCamionDto?> ObtenerExpedienteCamionAsync(int camionId)
        {
            using var connection = CreateConnection();
            var camion = await connection.QueryFirstOrDefaultAsync<ExpedienteCamionDto>(@"
                SELECT
                    c.Id AS CamionId,
                    ISNULL(c.Placa, '') AS Placa,
                    ISNULL(c.MarcaModelo, '') AS MarcaModelo,
                    CAST(NULL AS INT) AS Anio,
                    ISNULL(c.CapacidadLitros, 0) AS CapacidadLitros,
                    ISNULL(c.Estado, CASE WHEN c.Activo = 1 THEN 'ACTIVO' ELSE 'INACTIVO' END) AS Estado,
                    u.NombreCompleto AS ChoferNombre,
                    ISNULL(c.OdometroActualKm, 0) AS OdometroActualKm
                FROM TB_CAMIONES c
                LEFT JOIN TB_USUARIOS u ON c.UsuarioId = u.Id
                WHERE c.Id = @camionId", new { camionId });

            if (camion == null) return null;

            camion.Mantenimientos = (await ObtenerMantenimientosAsync(camionId)).ToList();

            try
            {
                camion.Combustible = (await connection.QueryAsync<CombustibleHistorialDto>(@"
                    SELECT TOP 150
                        h.Id,
                        h.TipoMovimiento,
                        h.TipoCombustible,
                        ISNULL(h.OrigenCombustible, 'TANQUE_INTERNO') AS OrigenCombustible,
                        h.Litros,
                        h.StockAnteriorLitros,
                        h.StockNuevoLitros,
                        h.CamionId,
                        c.Placa AS CamionPlaca,
                        c.MarcaModelo,
                        u.NombreCompleto AS ChoferNombre,
                        h.ControlRutaId,
                        rl.Nombre AS RutaNombre,
                        h.OdometroKm,
                        h.CostoPorLitroUSD,
                        h.CostoTotalUSD,
                        h.Proveedor,
                        h.Estacion,
                        h.FotoUrl,
                        h.Observaciones,
                        h.Fecha,
                        h.CreatedAt
                    FROM TB_COMBUSTIBLE_HISTORIAL h
                    LEFT JOIN TB_CAMIONES c ON h.CamionId = c.Id
                    LEFT JOIN TB_USUARIOS u ON c.UsuarioId = u.Id
                    LEFT JOIN TB_CONTROL_RUTAS cr ON h.ControlRutaId = cr.Id
                    LEFT JOIN TB_RUTAS_LOGISTICA rl ON cr.RutaLogisticaId = rl.Id
                    WHERE h.CamionId = @camionId
                    ORDER BY h.Fecha DESC, h.Id DESC", new { camionId })).ToList();
            }
            catch { camion.Combustible = new List<CombustibleHistorialDto>(); }

            try
            {
                camion.Repuestos = (await connection.QueryAsync<MovimientoRepuestoDto>(@"
                    SELECT TOP 150
                        mr.Id,
                        mr.RepuestoId,
                        r.Codigo AS RepuestoCodigo,
                        r.Nombre AS RepuestoNombre,
                        mr.TipoMovimiento,
                        mr.Cantidad,
                        mr.CostoUnitarioUSD,
                        mr.MantenimientoId,
                        mr.CamionId,
                        c.Placa AS CamionPlaca,
                        mr.Fecha,
                        mr.Observaciones,
                        mr.CreatedAt
                    FROM TB_MOVIMIENTOS_REPUESTOS mr
                    INNER JOIN TB_INVENTARIO_REPUESTOS r ON mr.RepuestoId = r.Id
                    LEFT JOIN TB_CAMIONES c ON mr.CamionId = c.Id
                    WHERE mr.CamionId = @camionId
                    ORDER BY mr.Fecha DESC, mr.Id DESC", new { camionId })).ToList();
            }
            catch { camion.Repuestos = new List<MovimientoRepuestoDto>(); }

            camion.TotalCargasCombustible = camion.Combustible.Count;
            camion.TotalCombustibleLitros = camion.Combustible.Sum(x => x.Litros);
            camion.TotalCombustibleUSD = camion.Combustible.Sum(x =>
                x.CostoTotalUSD.HasValue && x.CostoTotalUSD.Value > 0
                    ? x.CostoTotalUSD.Value
                    : (x.CostoPorLitroUSD > 0 ? Math.Round(x.Litros * x.CostoPorLitroUSD, 2) : 0m));

            camion.TotalMantenimientos = camion.Mantenimientos.Count;
            camion.AveriasAbiertas = camion.Mantenimientos.Count(m =>
                !string.Equals(m.Estado, "RESUELTO", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(m.Estado, "COMPLETADO", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(m.Estado, "CANCELADO", StringComparison.OrdinalIgnoreCase));
            camion.AveriasResueltas = camion.Mantenimientos.Count(m =>
                string.Equals(m.Estado, "RESUELTO", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(m.Estado, "COMPLETADO", StringComparison.OrdinalIgnoreCase));
            camion.TotalMantenimientoUSD = camion.Mantenimientos.Sum(m => m.CostoTotalUSD);

            camion.TotalMovimientosRepuestos = camion.Repuestos.Count;
            camion.TotalRepuestosUSD = camion.Repuestos.Sum(r => r.Cantidad * r.CostoUnitarioUSD);

            camion.TotalFotosEvidencia =
                camion.Mantenimientos.Count(m => !string.IsNullOrWhiteSpace(m.FotoUrl)) +
                camion.Mantenimientos.Count(m => !string.IsNullOrWhiteSpace(m.FotoSolucionUrl)) +
                camion.Combustible.Count(f => !string.IsNullOrWhiteSpace(f.FotoUrl));

            return camion;
        }
    }
}