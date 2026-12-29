using System.Data;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Dapper;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Entities;
using TrazaLac.Core.Services;

namespace TrazaLac.Infrastructure.Repositories
{
    public interface IControlRutasRepository
    {
        Task<IEnumerable<ControlRutaDto>> ObtenerControlesAsync(int usuarioId, string rol, DateTime? fecha = null, DateTime? fechaInicio = null, DateTime? fechaFin = null, int? cicloId = null, bool incluirAbiertosAnteriores = false);
        Task<ControlRutaDto?> ObtenerControlPorIdAsync(long id);
        Task<long> RegistrarControlAsync(RegistrarControlRutaDto dto, int usuarioId, string rol);
        Task<long> RecalcularControlAsync(DateTime fecha, int conductorId, int usuarioId, string rol);
        Task<bool> EditarControlAsync(long id, EditarControlRutaDto dto, int usuarioId, string rol);
        Task<bool> EliminarControlAsync(long id, int usuarioId, string rol);
        Task<IEnumerable<ProcesoTicketDto>> ObtenerProcesosDisponiblesAsync();
        Task<bool> CambiarProcesoAsync(long controlId, int procesoId, int usuarioId, string? observacion);
        Task<bool> AsignarRutasLogisticasAsync(long id, AsignarRutasTicketDto dto, int usuarioId, string rol);
        Task<IEnumerable<HistorialProcesoTicketDto>> ObtenerHistorialProcesosAsync(long controlId);

        // Nuevos mÃ©todos del ciclo de vida logÃ­stico de Viajes / Tickets (AGENTS_2)
        Task<ControlRutaDto?> ObtenerViajeActivoChoferAsync(int choferId);
        Task<IEnumerable<ControlRutaDto>> ObtenerViajesActivosChoferAsync(int choferId, DateTime? fecha = null);
        Task<long> CrearNuevoViajeAsync(CrearViajeDto dto, int usuarioId, string rol);
        Task<ResultadoSyncPaqueteDto> SincronizarPaqueteTicketAsync(SincronizarPaqueteTicketDto dto, int usuarioId, string rol);
        Task<long> AgregarFincaAViajeAsync(AgregarFincaViajeDto dto, int usuarioId, string rol);
        Task<bool> AdjuntarFotoFincaAsync(long controlRutaId, long rutaId, int? fincaId, string? fotoComprobante, int usuarioId, string rol, string? fotosEvidenciaJson = null, string? tituloEvidencia = null);
        Task<IEnumerable<RutaItemDto>> ObtenerFincasDeViajeAsync(long controlRutaId, bool soloConLitros = false);
        Task<bool> EnviarAReceptoriaAsync(long controlRutaId, int usuarioId, string? observacion);
        Task<bool> RecibirEnReceptoriaAsync(long controlRutaId, RecibirEnReceptoriaDto dto, int usuarioId);
        Task<bool> EntregarDirectoCompaniaAsync(long controlRutaId, EntregarDirectoCompaniaDto dto, int usuarioId);
        Task<bool> RegistrarEntregaPlantaAsync(long controlRutaId, RegistrarEntregaPlantaDto dto, int usuarioId);
        Task<bool> FinalizarViajeContableAsync(long controlRutaId, int usuarioId, string? observacion);
        Task<bool> RevertirProcesoViajeAsync(long controlRutaId, RevertirProcesoViajeDto dto, int usuarioId, string rol);
        Task<long> EnviarDesdeRutaACompaniaAsync(long controlRutaId, EnviarDesdeRutaACompaniaDto dto, int usuarioId);
        Task<ResultadoTraspasoDto> TraspasarLecheAViajeAsync(long ticketOrigenId, TraspasarLecheDto dto, int usuarioId, string rol);
        Task<IEnumerable<ControlCompaniaDto>> ObtenerDespachosDeTicketAsync(long controlRutaId);
        Task<bool> EliminarDespachoDirectoAsync(long controlCompaniaId, int usuarioId);

        // MÃ©todos de ModificaciÃ³n Auditada desde el Control de Viaje
        Task<bool> EditarFincaDeViajeAuditadoAsync(long controlRutaId, long rutaId, EditarFincaViajeAuditadoDto dto, int usuarioId, string rol);
        Task<bool> EditarFincaDesdeMovilAsync(long controlRutaId, long rutaId, EditarFincaMovilDto dto, int usuarioId, string rol);
        Task<bool> EliminarFincaDesdeMovilAsync(long controlRutaId, long rutaId, string? motivo, int usuarioId, string rol);
        Task<bool> EliminarFincaDeViajeAuditadoAsync(long controlRutaId, long rutaId, string motivo, int usuarioId, string rol);
        Task<bool> LimpiarFincaTicketAsync(long controlRutaId, long rutaId, int usuarioId, string rol);
        Task<IEnumerable<EntregaItemDto>> ObtenerEntregasDeViajeAsync(long controlRutaId);
        Task<bool> EditarEntregaDeViajeAuditadoAsync(long controlRutaId, long entregaId, EditarEntregaViajeAuditadoDto dto, int usuarioId, string rol);
        Task<IEnumerable<LogModificacionControlDto>> ObtenerLogsModificacionesControlAsync(long controlRutaId);
        Task<IEnumerable<LogModificacionControlDto>> ObtenerLogsAuditoriaGlobalAsync(DateTime? fechaDesde, DateTime? fechaHasta, string? tipoEntidad, string? busqueda, int limite = 200);
        Task<ValidarCargaMasivaExcelResponseDto> ValidarCargaMasivaExcelAsync(ValidarCargaMasivaExcelRequestDto dto, int usuarioId, string rol);
        Task<EjecutarCargaMasivaExcelResponseDto> EjecutarCargaMasivaExcelAsync(EjecutarCargaMasivaExcelRequestDto dto, int usuarioId, string rol);
    }

    // =====================================================================
    // IMPLEMENTATION: ControlRutasRepository
    // =====================================================================
    public partial class ControlRutasRepository : IControlRutasRepository
    {
        private readonly string _connectionString;
        private readonly ILibroEntregasSyncRepository _libroEntregasSync;
        private readonly IAuditoriaOperativaRepository _auditoria;
        private readonly IImportacionViajesExcelRepository _importacionExcel;
        private readonly TrazaLac.Infrastructure.Services.IFirebaseFcmService? _fcmService;
        private readonly TrazaLac.Infrastructure.Services.IGeminiOcrService? _geminiOcrService;

        private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, bool> _ensuredDatabases = new();
        private async Task EnsureTableNotificacionesExistsAsync(IDbConnection connection)
        {
            var dbKey = connection.Database ?? "default";
            if (_ensuredDatabases.ContainsKey(dbKey)) return;
            try
            {
                var sql = @"
                    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'TB_NOTIFICACIONES_MOVIL')
                    BEGIN
                        CREATE TABLE TB_NOTIFICACIONES_MOVIL (
                            Id BIGINT IDENTITY(1,1) PRIMARY KEY,
                            UsuarioId INT NOT NULL,
                            Tipo NVARCHAR(50) NOT NULL,
                            Titulo NVARCHAR(150) NOT NULL,
                            Mensaje NVARCHAR(500) NOT NULL,
                            FechaOperativa DATE NULL,
                            ReferenciaId BIGINT NULL,
                            Leido BIT NOT NULL DEFAULT 0,
                            CreatedAt DATETIME NOT NULL DEFAULT GETDATE()
                        );
                        CREATE INDEX IX_TB_NOTIFICACIONES_MOVIL_UsuarioId ON TB_NOTIFICACIONES_MOVIL(UsuarioId, Leido, CreatedAt DESC);
                    END
                    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('TB_RUTAS_RECOLECCION') AND name = 'FotoComprobante')
                    BEGIN
                        ALTER TABLE TB_RUTAS_RECOLECCION ADD FotoComprobante NVARCHAR(MAX) NULL;
                    END
                    IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('TB_RUTAS_RECOLECCION') AND name = 'FotosEvidenciaJson')
                    BEGIN
                        ALTER TABLE TB_RUTAS_RECOLECCION ADD FotosEvidenciaJson NVARCHAR(MAX) NULL;
                    END
                    IF COL_LENGTH('TB_RUTAS_RECOLECCION', 'OcrReciboEstado') IS NULL
                    BEGIN
                        ALTER TABLE TB_RUTAS_RECOLECCION ADD OcrReciboEstado NVARCHAR(30) NULL;
                    END
                    IF COL_LENGTH('TB_RUTAS_RECOLECCION', 'OcrReciboLitrosDetectados') IS NULL
                    BEGIN
                        ALTER TABLE TB_RUTAS_RECOLECCION ADD OcrReciboLitrosDetectados DECIMAL(10, 2) NULL;
                    END
                    IF COL_LENGTH('TB_RUTAS_RECOLECCION', 'OcrReciboMensaje') IS NULL
                    BEGIN
                        ALTER TABLE TB_RUTAS_RECOLECCION ADD OcrReciboMensaje NVARCHAR(300) NULL;
                    END
                    IF COL_LENGTH('TB_RUTAS_RECOLECCION', 'OcrReciboVerificadoAt') IS NULL
                    BEGIN
                        ALTER TABLE TB_RUTAS_RECOLECCION ADD OcrReciboVerificadoAt DATETIME NULL;
                    END
                    IF COL_LENGTH('TB_CONTROL_RUTAS', 'DevueltoReceptoria') IS NULL
                    BEGIN
                        ALTER TABLE TB_CONTROL_RUTAS ADD DevueltoReceptoria BIT NOT NULL DEFAULT 0;
                    END
                    IF COL_LENGTH('TB_CONTROL_RUTAS', 'MotivoDevolucion') IS NULL
                    BEGIN
                        ALTER TABLE TB_CONTROL_RUTAS ADD MotivoDevolucion NVARCHAR(300) NULL;
                    END";
                await connection.ExecuteAsync(sql);
                _ensuredDatabases[dbKey] = true;
            }
            catch { /* Tolerante */ }
        }

        public ControlRutasRepository(
            IConfiguration configuration,
            TrazaLac.Core.Interfaces.ITenantService? tenantService = null,
            ILibroEntregasSyncRepository? libroEntregasSync = null,
            IAuditoriaOperativaRepository? auditoria = null,
            IImportacionViajesExcelRepository? importacionExcel = null,
            TrazaLac.Infrastructure.Services.IFirebaseFcmService? fcmService = null,
            TrazaLac.Infrastructure.Services.IGeminiOcrService? geminiOcrService = null)
        {
            _fcmService = fcmService;
            _geminiOcrService = geminiOcrService;
            var raw = tenantService?.GetConnectionString() 
                ?? configuration.GetConnectionString("DefaultConnection")
                ?? configuration.GetConnectionString("BD_TRANSPORTE")
                ?? "Server=localhost;Database=BD_TRANSPORTE;Trusted_Connection=True;TrustServerCertificate=True;";

            if (File.Exists("/.dockerenv") || string.Equals(Environment.GetEnvironmentVariable("DOTNET_RUNNING_IN_CONTAINER"), "true", StringComparison.OrdinalIgnoreCase))
            {
                raw = raw.Replace("84.247.178.194", "sql_instancia").Replace("127.0.0.1", "sql_instancia");
            }
            raw = System.Text.RegularExpressions.Regex.Replace(raw, @"Connect(?:ion)? Timeout\s*=\s*\d+", "Connect Timeout=30", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (!raw.Contains("Connect Timeout", StringComparison.OrdinalIgnoreCase))
            {
                raw += ";Connect Timeout=30;";
            }
            if (!raw.Contains("Encrypt", StringComparison.OrdinalIgnoreCase))
            {
                raw += ";Encrypt=False;";
            }
            _connectionString = raw;
            _libroEntregasSync = libroEntregasSync ?? new LibroEntregasSyncRepository();
            _auditoria = auditoria ?? new AuditoriaOperativaRepository(configuration, tenantService);
            _importacionExcel = importacionExcel ?? new ImportacionViajesExcelRepository(configuration, tenantService);
        }

        public async Task<IEnumerable<ControlRutaDto>> ObtenerControlesAsync(int usuarioId, string rol, DateTime? fecha = null, DateTime? fechaInicio = null, DateTime? fechaFin = null, int? cicloId = null, bool incluirAbiertosAnteriores = false)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureTableNotificacionesExistsAsync(connection);

            // Auto-enlazar paradas huérfanas SOLO cuando el conductor tiene un único ticket en esa fecha
            // (nunca mezclar fincas cuando existen 2 o más tickets del mismo chofer el mismo día)
            try
            {
                await connection.ExecuteAsync(@"
                    ;WITH TicketUnicoDia AS (
                        SELECT UsuarioId, CAST(Fecha AS DATE) AS FechaDia, MIN(Id) AS TicketId
                        FROM TB_CONTROL_RUTAS
                        GROUP BY UsuarioId, CAST(Fecha AS DATE)
                        HAVING COUNT(1) = 1
                    )
                    UPDATE r SET r.ControlRutaId = t.TicketId
                    FROM TB_RUTAS_RECOLECCION r
                    INNER JOIN TicketUnicoDia t ON r.UsuarioId = t.UsuarioId AND CAST(r.Fecha AS DATE) = t.FechaDia
                    WHERE r.ControlRutaId IS NULL;");
            }
            catch { /* Tolerante */ }

            // Sincronizar automÃ¡ticamente tickets para planificaciones de esa fecha que aÃºn no existan en TB_CONTROL_RUTAS
            try
            {
                bool hf = fecha.HasValue || fechaInicio.HasValue || fechaFin.HasValue;
                DateTime fIniSync = (fechaInicio ?? fecha ?? DateTime.Today.AddDays(-30)).Date;
                DateTime fFinSync = (fechaFin ?? fecha ?? DateTime.Today.AddDays(30)).Date;

                var planesSinTicket = await connection.QueryAsync<dynamic>(@"
                    SELECT p.Id, p.Fecha, p.CamionId, p.ConductorId, p.RutaLogisticaId, p.FincasIds, p.Observacion, c.Id AS CicloActivoId
                    FROM TB_PLANIFICACION_RUTAS_CHOFERES p
                    INNER JOIN TB_CICLOS_OPERATIVOS c
                        ON CAST(p.Fecha AS DATE) >= CAST(c.FechaInicio AS DATE)
                       AND CAST(p.Fecha AS DATE) <= CAST(c.FechaFin AS DATE)
                       AND UPPER(ISNULL(c.Estado, '')) = 'ABIERTO'
                    LEFT JOIN TB_CONTROL_RUTAS cr
                        ON p.ControlRutaId = cr.Id
                        OR (p.ControlRutaId IS NULL AND CAST(p.Fecha AS DATE) = CAST(cr.Fecha AS DATE) AND p.ConductorId = cr.UsuarioId AND ISNULL(p.RutaLogisticaId, 0) = ISNULL(cr.RutaLogisticaId, 0) AND ISNULL(cr.ProcesoActualId, 1) = 1)
                    WHERE p.Activo = 1 
                      AND (CAST(p.Fecha AS DATE) >= @fIniSync AND CAST(p.Fecha AS DATE) <= @fFinSync)
                      AND cr.Id IS NULL", new { fIniSync, fFinSync });

                foreach (var p in planesSinTicket)
                {
                    long newTicketId = await connection.ExecuteScalarAsync<long>(@"
                        INSERT INTO TB_CONTROL_RUTAS 
                        (Fecha, UsuarioId, CicloId, TotalLitrosFinca, TotalLitrosReceptoria, DiferenciaLitros, PorcentajeMerma, Estado, ProcesoActualId, RutaLogisticaId, Observacion, CreatedAt)
                        VALUES 
                        (@Fecha, @ConductorId, @CicloActivoId, 0, 0, 0, 0, 'ABIERTO', 1, @RutaLogisticaId, @Observacion, GETDATE());
                        SELECT CAST(SCOPE_IDENTITY() AS BIGINT);",
                        new { p.Fecha, p.ConductorId, p.CicloActivoId, p.RutaLogisticaId, p.Observacion });

                    await connection.ExecuteAsync("UPDATE TB_PLANIFICACION_RUTAS_CHOFERES SET ControlRutaId = @newTicketId WHERE Id = @Id", new { newTicketId, p.Id });
                    // Las fincas planificadas se muestran desde TB_PLANIFICACION_RUTAS_CHOFERES.FincasIds
                    // y solo se insertan en TB_RUTAS_RECOLECCION cuando el chofer carga litros reales (> 0).
                }
            }
            catch { /* Tolerante */ }

            bool hayFiltroFecha = fecha.HasValue || fechaInicio.HasValue || fechaFin.HasValue;
            DateTime inicio = (fechaInicio ?? fecha ?? DateTime.Today.AddDays(-30)).Date;
            DateTime fin = (fechaFin ?? fecha ?? DateTime.Today.AddDays(30)).Date;

            // Si se pasa una fecha puntual (o rango) sin incluirAbiertosAnteriores, filtramos estrictamente por esa fecha/rango.
            // Si NO se pasa fecha o se pide incluirAbiertosAnteriores=true (Admin En Vivo), incluimos TODOS los tickets abiertos de días anteriores (procesos 1, 2 y 3).
            const string condicionAbiertos = "(ISNULL(cr.ProcesoActualId, 1) < 4 AND UPPER(ISNULL(cr.Estado, '')) NOT IN ('FINALIZADO', 'CERRADO', 'AUDITADO', 'CUADRADO'))";
            var whereFecha = (hayFiltroFecha && !incluirAbiertosAnteriores)
                ? "(CAST(cr.Fecha AS DATE) >= @inicio AND CAST(cr.Fecha AS DATE) <= @fin)"
                : $"((CAST(cr.Fecha AS DATE) >= @inicio AND CAST(cr.Fecha AS DATE) <= @fin) OR {condicionAbiertos})";

            var sql = $@"
                SELECT 
                    cr.Id, cr.Fecha, cr.UsuarioId, u.NombreCompleto AS NombreConductor,
                    cr.CicloId, 
                    COALESCE(
                        NULLIF(cr.TotalLitrosFinca, 0),
                        (SELECT SUM(r.Litros) FROM TB_RUTAS_RECOLECCION r WHERE r.ControlRutaId = cr.Id),
                        0
                    ) AS TotalLitrosFinca, 
                    cr.TotalLitrosReceptoria,
                    cr.DiferenciaLitros, cr.PorcentajeMerma, cr.Estado, cr.Observacion, cr.CreatedAt,
                    cr.CreatedBy,
                    CAST(CASE WHEN cr.CreatedBy IS NOT NULL AND cr.CreatedBy = cr.UsuarioId THEN 1 ELSE 0 END AS BIT) AS CreadoPorChofer,
                    cr.ProcesoActualId,
                    pt.Codigo AS CodigoProceso,
                    pt.Nombre AS NombreProceso,
                    pt.Color AS ColorProceso,
                    pt.Icono AS IconoProceso,
                    ISNULL(cr.DevueltoReceptoria, 0) AS DevueltoReceptoria,
                    cr.MotivoDevolucion,
                    cr.RutaLogisticaId,
                    rl.Nombre AS RutaLogisticaNombre,
                    COALESCE(cam.Id, cam_plan.Id) AS CamionId,
                    COALESCE(cam.Placa, cam_plan.Placa) AS CamionPlaca,
                    COALESCE(cam.CapacidadLitros, cam_plan.CapacidadLitros) AS CapacidadCamionLitros,
                    cr.TipoDestino,
                    cr.LitrosRecibidosReceptoria,
                    uc.NombreCompleto AS NombreCerradoPor,
                    (SELECT COUNT(*) FROM TB_RUTAS_RECOLECCION r WHERE r.ControlRutaId = cr.Id AND ISNULL(r.Litros, 0) > 0) AS TotalFincas
                FROM TB_CONTROL_RUTAS cr
                INNER JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                LEFT JOIN TB_PROCESOS_TICKET pt ON cr.ProcesoActualId = pt.Id
                LEFT JOIN TB_COMPANIAS cp ON cr.CompaniaDestinoId = cp.Id
                LEFT JOIN TB_USUARIOS uc ON cr.CerradoPor = uc.Id
                LEFT JOIN TB_RUTAS_LOGISTICA rl ON cr.RutaLogisticaId = rl.Id
                LEFT JOIN TB_CAMIONES cam ON cam.UsuarioId = cr.UsuarioId AND cam.Activo = 1
                LEFT JOIN TB_PLANIFICACION_RUTAS_CHOFERES plc ON plc.ControlRutaId = cr.Id AND plc.Activo = 1
                LEFT JOIN TB_CAMIONES cam_plan ON cam_plan.Id = plc.CamionId
                WHERE {whereFecha}
                  AND (@cicloId IS NULL OR cr.CicloId = @cicloId)
                  AND (UPPER(@rol) LIKE '%ADMIN%' OR UPPER(@rol) IN ('SUPERVISOR', 'GERENTE', 'RECEPTOR', 'RECEPTORIA', 'FINANZAS') OR (cr.UsuarioId = @usuarioId AND CAST(cr.Fecha AS DATE) <= CAST(DATEADD(hour, -4, GETUTCDATE()) AS DATE)))
                ORDER BY cr.Fecha DESC, cr.Id DESC";

            var lista = (await connection.QueryAsync<ControlRutaDto>(sql, new { inicio, fin, cicloId, rol, usuarioId })).ToList();
            await HidratarRutasYPlanificacionAsync(connection, lista);
            return lista;
        }

        public async Task<ControlRutaDto?> ObtenerControlPorIdAsync(long id)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                SELECT cr.Id, cr.Fecha, cr.UsuarioId, u.NombreCompleto AS NombreConductor,
                       cr.CicloId, cr.TotalLitrosFinca, cr.TotalLitrosReceptoria,
                       cr.DiferenciaLitros, cr.PorcentajeMerma, cr.Estado, cr.Observacion, cr.CreatedAt,
                       cr.CreatedBy,
                       CAST(CASE WHEN cr.CreatedBy IS NOT NULL AND cr.CreatedBy = cr.UsuarioId THEN 1 ELSE 0 END AS BIT) AS CreadoPorChofer,
                       cr.ProcesoActualId,
                       pt.Codigo AS CodigoProceso,
                       pt.Nombre AS NombreProceso,
                       pt.Color AS ColorProceso,
                       pt.Icono AS IconoProceso,
                       ISNULL(cr.DevueltoReceptoria, 0) AS DevueltoReceptoria,
                       cr.MotivoDevolucion,
                       cr.RutaLogisticaId,
                       rl.Nombre AS RutaLogisticaNombre,
                       COALESCE(cam.Id, cam_plan.Id) AS CamionId,
                       COALESCE(cam.Placa, cam_plan.Placa) AS CamionPlaca,
                       COALESCE(cam.CapacidadLitros, cam_plan.CapacidadLitros) AS CapacidadCamionLitros,
                       cr.TipoDestino,
                       cr.LitrosRecibidosReceptoria,
                       cr.DiferenciaReceptoria,
                       cr.LitrosCargadosAdicional,
                       cr.CompaniaDestinoId,
                       cp.Nombre AS NombreCompaniaDestino,
                       cr.LitrosEntregadosCompania,
                       cr.DiferenciaCompania,
                       cr.MermaTotalLitros,
                       cr.FechaLlegadaReceptoria,
                       cr.FechaEntregaCompania,
                       cr.CerradoPor,
                       uc.NombreCompleto AS NombreCerradoPor,
                       (SELECT COUNT(*) FROM TB_RUTAS_RECOLECCION r WHERE r.ControlRutaId = cr.Id) AS TotalFincas
                FROM TB_CONTROL_RUTAS cr
                INNER JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                LEFT JOIN TB_PROCESOS_TICKET pt ON cr.ProcesoActualId = pt.Id
                LEFT JOIN TB_COMPANIAS cp ON cr.CompaniaDestinoId = cp.Id
                LEFT JOIN TB_USUARIOS uc ON cr.CerradoPor = uc.Id
                LEFT JOIN TB_RUTAS_LOGISTICA rl ON cr.RutaLogisticaId = rl.Id
                LEFT JOIN TB_CAMIONES cam ON cam.UsuarioId = cr.UsuarioId AND cam.Activo = 1
                LEFT JOIN TB_PLANIFICACION_RUTAS_CHOFERES plc ON plc.ControlRutaId = cr.Id AND plc.Activo = 1
                LEFT JOIN TB_CAMIONES cam_plan ON cam_plan.Id = plc.CamionId
                WHERE cr.Id = @id";
            var control = await connection.QueryFirstOrDefaultAsync<ControlRutaDto>(sql, new { id });
            if (control != null)
            {
                await HidratarRutasYPlanificacionAsync(connection, new List<ControlRutaDto> { control });
            }
            return control;
        }

        public async Task<long> RegistrarControlAsync(RegistrarControlRutaDto dto, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            var fechaControl = dto.Fecha.Date;
            int conductorEfectivo;
            if (rol.Contains("ADMIN", StringComparison.OrdinalIgnoreCase) || rol.Equals("SUPERVISOR", StringComparison.OrdinalIgnoreCase))
            {
                if (!dto.UsuarioId.HasValue || dto.UsuarioId.Value <= 0)
                {
                    throw new InvalidOperationException("Debe seleccionar un chofer para crear el ticket de control de ruta.");
                }
                conductorEfectivo = dto.UsuarioId.Value;
            }
            else
            {
                conductorEfectivo = usuarioId;
            }

            var rolChofer = await connection.ExecuteScalarAsync<int?>(
                "SELECT RolId FROM TB_USUARIOS WHERE Id = @conductorEfectivo", new { conductorEfectivo });
            if (rolChofer == 1 || conductorEfectivo == 2018)
            {
                throw new InvalidOperationException("El usuario seleccionado tiene rol Administrador y no puede ser asignado como conductor.");
            }

            int? cicloId = dto.CicloId;
            if (!cicloId.HasValue || cicloId.Value <= 0)
            {
                cicloId = await connection.ExecuteScalarAsync<int?>(
                    "SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS WHERE @fechaControl BETWEEN FechaInicio AND FechaFin AND Estado = 'ABIERTO'",
                    new { fechaControl });
                if (!cicloId.HasValue)
                    cicloId = await connection.ExecuteScalarAsync<int?>(
                        "SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS WHERE Estado = 'ABIERTO' ORDER BY FechaInicio DESC, Id DESC");
            }

            int diferencia = dto.TotalLitrosFinca - dto.TotalLitrosReceptoria;
            decimal porcentaje = dto.TotalLitrosFinca > 0 ? Math.Round((Math.Abs(diferencia) * 100.0m) / dto.TotalLitrosFinca, 2) : 0;
            string estado = diferencia == 0 ? "CUADRADO" : (porcentaje > 5 ? "MERMA_EXCESIVA" : "PENDIENTE");

            int procesoId = dto.ProcesoActualId ?? await connection.ExecuteScalarAsync<int>(
                "SELECT TOP 1 Id FROM TB_PROCESOS_TICKET WHERE Codigo = 'ABIERTO'");
            if (procesoId == 0) procesoId = 1;

            var sqlInsert = @"
                INSERT INTO TB_CONTROL_RUTAS
                (Fecha, UsuarioId, CicloId, TotalLitrosFinca, TotalLitrosReceptoria, DiferenciaLitros, PorcentajeMerma, Estado, ProcesoActualId, TipoDestino, RutaLogisticaId, Observacion, CreatedAt, CreatedBy)
                VALUES (@fechaControl, @conductorEfectivo, @cicloId, @totalFinca, @totalReceptoria, @diferencia, @porcentaje, @estado, @procesoId, @tipoDestino, @rutaLogisticaId, @observacion, GETDATE(), @usuarioId);
                SELECT CAST(SCOPE_IDENTITY() AS BIGINT);";

            var nuevoId = await connection.ExecuteScalarAsync<long>(sqlInsert, new
            {
                fechaControl, conductorEfectivo, cicloId,
                totalFinca = dto.TotalLitrosFinca, totalReceptoria = dto.TotalLitrosReceptoria,
                diferencia, porcentaje, estado, procesoId, tipoDestino = dto.TipoDestino ?? "RECEPTORIA", 
                rutaLogisticaId = dto.RutaLogisticaId,
                observacion = dto.Observacion, usuarioId
            });

            // Registrar en historial inicial
            await connection.ExecuteAsync(@"
                INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                VALUES (@nuevoId, @procesoId, GETDATE(), @usuarioId, 'CreaciÃ³n de ticket');",
                new { nuevoId, procesoId, usuarioId });

            return nuevoId;
        }

        private static bool EsRolAdmin(string? rol)
        {
            var r = (rol ?? string.Empty).Trim().ToUpperInvariant();
            return r == "ADMIN" || r == "SUPERADMIN" || r == "SUPER_ADMIN" || r == "ADMINISTRADOR";
        }

        private static async Task<bool> TieneAccesoAdminOPermisoAsync(SqlConnection connection, int usuarioId, string? rol, params string[] permisos)
        {
            if (EsRolAdmin(rol)) return true;
            var sql = @"
                SELECT COUNT(1)
                FROM TB_USUARIOS u
                INNER JOIN TB_ROL_PERMISOS rp ON (u.RolId = rp.RolId OR (u.RolId IS NULL AND rp.RolId = (SELECT TOP 1 Id FROM TB_ROLES WHERE Codigo = u.Rol)))
                INNER JOIN TB_PERMISOS p ON rp.PermisoId = p.Id
                WHERE u.Id = @usuarioId AND rp.Concedido = 1 AND p.Activo = 1
                  AND (p.Codigo = 'ADMIN_TOTAL' OR p.Codigo IN @permisos)";
            var count = await connection.ExecuteScalarAsync<int>(sql, new { usuarioId, permisos });
            return count > 0;
        }

        public async Task<long> RecalcularControlAsync(DateTime fecha, int conductorId, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            var fechaControl = fecha.Date;
            bool esAdmin = await TieneAccesoAdminOPermisoAsync(connection, usuarioId, rol, "CONTROL_RUTAS_EDITAR", "RUTAS_EDITAR");
            int conductorEfectivo = (esAdmin && conductorId > 0) ? conductorId : usuarioId;

            // Recalcular cada ticket de forma independiente por ControlRutaId (NUNCA sumar litros de 2+ tickets del mismo día en uno solo)
            var ticketsDelDia = (await connection.QueryAsync<long>(
                "SELECT Id FROM TB_CONTROL_RUTAS WHERE UsuarioId = @conductorEfectivo AND CAST(Fecha AS DATE) = @fechaControl ORDER BY Id ASC",
                new { conductorEfectivo, fechaControl })).ToList();

            var cicloId = await connection.ExecuteScalarAsync<int?>(
                "SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS WHERE @fechaControl BETWEEN FechaInicio AND FechaFin AND Estado = 'ABIERTO'",
                new { fechaControl });

            if (ticketsDelDia.Count > 0)
            {
                if (ticketsDelDia.Count == 1)
                {
                    await connection.ExecuteAsync(@"
                        UPDATE TB_RUTAS_RECOLECCION
                        SET ControlRutaId = @ticketId
                        WHERE UsuarioId = @conductorEfectivo AND CAST(Fecha AS DATE) = @fechaControl AND ControlRutaId IS NULL",
                        new { ticketId = ticketsDelDia[0], conductorEfectivo, fechaControl });
                }

                foreach (var ticketIdRecalc in ticketsDelDia)
                {
                    var totalFincaTicket = await connection.ExecuteScalarAsync<int>(
                        @"SELECT ISNULL(SUM(r.Litros), 0) FROM TB_RUTAS_RECOLECCION r
                          INNER JOIN TB_FINCAS f ON r.FincaId = f.Id
                          WHERE r.ControlRutaId = @ticketIdRecalc
                            AND f.Nombre NOT LIKE '%CHOFER%' AND f.Nombre NOT LIKE '%DESCUENTO%'",
                        new { ticketIdRecalc });

                    var totalRecTicket = await connection.ExecuteScalarAsync<int>(
                        "SELECT ISNULL(SUM(Litros), 0) FROM TB_ENTREGAS_COMPANIA WHERE ControlRutaId = @ticketIdRecalc",
                        new { ticketIdRecalc });

                    int difT = totalFincaTicket - totalRecTicket;
                    decimal pctT = totalFincaTicket > 0 ? Math.Round((Math.Abs(difT) * 100.0m) / totalFincaTicket, 2) : 0;

                    await connection.ExecuteAsync(@"
                        UPDATE TB_CONTROL_RUTAS
                        SET TotalLitrosFinca = @totalFincaTicket,
                            TotalLitrosReceptoria = CASE WHEN @totalRecTicket > 0 THEN @totalRecTicket ELSE TotalLitrosReceptoria END,
                            DiferenciaLitros = @difT,
                            PorcentajeMerma = @pctT,
                            CicloId = COALESCE(CicloId, @cicloId),
                            ModifiedAt = GETDATE(),
                            ModifiedBy = @usuarioId
                        WHERE Id = @ticketIdRecalc",
                        new { totalFincaTicket, totalRecTicket, difT, pctT, cicloId, usuarioId, ticketIdRecalc });
                }

                return ticketsDelDia.Last();
            }

            var totalFinca = await connection.ExecuteScalarAsync<int>(
                @"SELECT ISNULL(SUM(r.Litros), 0) FROM TB_RUTAS_RECOLECCION r
                  INNER JOIN TB_FINCAS f ON r.FincaId = f.Id
                  WHERE r.UsuarioId = @conductorEfectivo AND CAST(r.Fecha AS DATE) = @fechaControl AND r.ControlRutaId IS NULL
                    AND f.Nombre NOT LIKE '%CHOFER%' AND f.Nombre NOT LIKE '%DESCUENTO%'",
                new { conductorEfectivo, fechaControl });

            var totalReceptoria = await connection.ExecuteScalarAsync<int>(
                "SELECT ISNULL(SUM(Litros), 0) FROM TB_ENTREGAS_COMPANIA WHERE UsuarioId = @conductorEfectivo AND CAST(Fecha AS DATE) = @fechaControl AND ControlRutaId IS NULL",
                new { conductorEfectivo, fechaControl });

            int diferencia = totalFinca - totalReceptoria;
            decimal porcentaje = totalFinca > 0 ? Math.Round((Math.Abs(diferencia) * 100.0m) / totalFinca, 2) : 0;
            string estado = diferencia == 0 ? "CUADRADO" : (porcentaje > 5 ? "MERMA_EXCESIVA" : "PENDIENTE");

            {
                int procesoId = await connection.ExecuteScalarAsync<int>(
                    "SELECT TOP 1 Id FROM TB_PROCESOS_TICKET WHERE Codigo = 'ABIERTO'");
                if (procesoId == 0) procesoId = 1;

                var nuevoId = await connection.ExecuteScalarAsync<long>(@"
                    INSERT INTO TB_CONTROL_RUTAS
                    (Fecha, UsuarioId, CicloId, TotalLitrosFinca, TotalLitrosReceptoria, DiferenciaLitros, PorcentajeMerma, Estado, ProcesoActualId, CreatedAt, CreatedBy)
                    VALUES (@fechaControl, @conductorEfectivo, @cicloId, @totalFinca, @totalReceptoria, @diferencia, @porcentaje, @estado, @procesoId, GETDATE(), @usuarioId);
                    SELECT CAST(SCOPE_IDENTITY() AS BIGINT);",
                    new { fechaControl, conductorEfectivo, cicloId, totalFinca, totalReceptoria, diferencia, porcentaje, estado, procesoId, usuarioId });

                await connection.ExecuteAsync(@"
                    UPDATE TB_RUTAS_RECOLECCION
                    SET ControlRutaId = @nuevoId
                    WHERE UsuarioId = @conductorEfectivo AND CAST(Fecha AS DATE) = @fechaControl AND ControlRutaId IS NULL",
                    new { nuevoId, conductorEfectivo, fechaControl });

                await connection.ExecuteAsync(@"
                    INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                    VALUES (@nuevoId, @procesoId, GETDATE(), @usuarioId, 'Generado en recÃ¡lculo');",
                    new { nuevoId, procesoId, usuarioId });

                return nuevoId;
            }
        }

        private async Task<bool> ValidarPermisoModificarTicketAbiertoAsync(
            SqlConnection connection,
            dynamic control,
            int usuarioId,
            string rol,
            string accionTexto)
        {
            // Validación RBAC 100% dinámica (Cero hardcodeo de roles):
            bool tienePermisoGlobalEditar = await TieneAccesoAdminOPermisoAsync(
                connection, usuarioId, rol, "CONTROL_RUTAS_EDITAR", "RUTAS_EDITAR");
            bool esSoloPropios = !EsRolAdmin(rol) && await TieneAccesoAdminOPermisoAsync(
                connection, usuarioId, rol, "DASHBOARD_SOLO_PROPIOS", "REPORTES_SOLO_PROPIOS");
            bool puedeEditarComoAdmin = tienePermisoGlobalEditar && !esSoloPropios;

            if (puedeEditarComoAdmin) return true;

            if ((int)control.UsuarioId != usuarioId)
                throw new UnauthorizedAccessException($"No tienes permiso para {accionTexto} controles de otros conductores.");

            int? creadoPor = control.CreatedBy != null ? (int?)Convert.ToInt32(control.CreatedBy) : null;
            if (!creadoPor.HasValue || creadoPor.Value != usuarioId)
                throw new UnauthorizedAccessException($"Solo puedes {accionTexto} tickets creados por ti. Los tickets asignados por Administración no pueden ser modificados por el chofer.");

            string estadoActual = ((string?)control.Estado ?? "").Trim().ToUpperInvariant();
            int procesoId = control.ProcesoActualId != null ? Convert.ToInt32(control.ProcesoActualId) : 1;
            bool devueltoReceptoria = control.DevueltoReceptoria != null && Convert.ToBoolean(control.DevueltoReceptoria);
            int litrosRecibidosReceptoria = control.LitrosRecibidosReceptoria != null ? Convert.ToInt32(control.LitrosRecibidosReceptoria) : 0;
            int totalLitrosReceptoria = control.TotalLitrosReceptoria != null ? Convert.ToInt32(control.TotalLitrosReceptoria) : 0;
            bool tieneFechaReceptoria = control.FechaLlegadaReceptoria != null || control.FechaEntregaCompania != null;

            bool estadoBloqueado =
                estadoActual.Contains("RECEPT") ||
                estadoActual.Contains("FINAL") ||
                estadoActual.Contains("CERRAD") ||
                estadoActual.Contains("ENTREG") ||
                estadoActual.Contains("COMPAN") ||
                estadoActual.Contains("VERIFIC") ||
                estadoActual.Contains("AUDIT") ||
                estadoActual.Contains("CUADRAD");

            bool esAbiertoPuro =
                procesoId <= 1 &&
                !estadoBloqueado &&
                !devueltoReceptoria &&
                litrosRecibidosReceptoria <= 0 &&
                totalLitrosReceptoria <= 0 &&
                !tieneFechaReceptoria;

            if (!esAbiertoPuro)
                throw new InvalidOperationException($"Solo puedes {accionTexto} tickets en estado ABIERTO. Los tickets devueltos, en Receptoría o Finalizados no pueden ser modificados.");

            return false;
        }

        public async Task<bool> EditarControlAsync(long id, EditarControlRutaDto dto, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            var control = await connection.QueryFirstOrDefaultAsync<dynamic>("SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @id", new { id });
            if (control == null) return false;

            bool esEdicionAdmin = await ValidarPermisoModificarTicketAbiertoAsync(connection, control, usuarioId, rol, "editar");

            DateTime fecha = dto.Fecha ?? (DateTime)control.Fecha;
            // Si no es admin, el chofer solo puede cambiar Fecha, RutaLogisticaId y Observación (nunca reasignar conductor ni alterar estado/litros)
            int usuarioIdControl = esEdicionAdmin ? (dto.UsuarioId ?? (int)control.UsuarioId) : (int)control.UsuarioId;
            int totalFinca = esEdicionAdmin ? (dto.TotalLitrosFinca ?? (int)control.TotalLitrosFinca) : (int)control.TotalLitrosFinca;
            int totalReceptoria = esEdicionAdmin ? (dto.TotalLitrosReceptoria ?? (int)control.TotalLitrosReceptoria) : (int)control.TotalLitrosReceptoria;
            int? litrosRecibidos = esEdicionAdmin ? (dto.LitrosRecibidosReceptoria ?? (int?)control.LitrosRecibidosReceptoria) : (int?)control.LitrosRecibidosReceptoria;

            int ltsParaDiferencia = litrosRecibidos ?? totalReceptoria;
            int diferencia = totalFinca - ltsParaDiferencia;
            decimal porcentaje = totalFinca > 0 ? Math.Round((Math.Abs(diferencia) * 100.0m) / totalFinca, 2) : 0;
            string estado = esEdicionAdmin
                ? (dto.Estado ?? (string)control.Estado ?? (diferencia == 0 ? "CUADRADO" : (porcentaje > 5 ? "MERMA_EXCESIVA" : "PENDIENTE")))
                : ((string)control.Estado ?? "ABIERTO");
            int? procesoActualId = esEdicionAdmin ? (dto.ProcesoActualId ?? (int?)control.ProcesoActualId) : (int?)control.ProcesoActualId;

            // Obtener el CicloId correspondiente a la fecha efectiva
            var nuevoCicloId = await connection.ExecuteScalarAsync<int?>(
                "SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS WHERE @fecha BETWEEN FechaInicio AND FechaFin ORDER BY Id DESC",
                new { fecha });

            var rows = await connection.ExecuteAsync(@"
                UPDATE TB_CONTROL_RUTAS
                SET Fecha = @fecha,
                    CicloId = ISNULL(@nuevoCicloId, CicloId),
                    UsuarioId = @usuarioIdControl,
                    TotalLitrosFinca = @totalFinca, 
                    TotalLitrosReceptoria = @totalReceptoria,
                    LitrosRecibidosReceptoria = @litrosRecibidos,
                    DiferenciaLitros = @diferencia, 
                    PorcentajeMerma = @porcentaje,
                    Estado = @estado, 
                    ProcesoActualId = @procesoActualId,
                    TipoDestino = ISNULL(@tipoDestino, TipoDestino),
                    LitrosCargadosAdicional = ISNULL(@litrosCargadosAdicional, LitrosCargadosAdicional),
                    CompaniaDestinoId = ISNULL(@companiaDestinoId, CompaniaDestinoId),
                    LitrosEntregadosCompania = ISNULL(@litrosEntregadosCompania, LitrosEntregadosCompania),
                    RutaLogisticaId = CASE WHEN @rutaLogisticaId = 0 THEN NULL ELSE ISNULL(@rutaLogisticaId, RutaLogisticaId) END,
                    Observacion = COALESCE(@observacion, Observacion), 
                    ModifiedAt = GETDATE(), 
                    ModifiedBy = @usuarioId
                WHERE Id = @id",
                new
                {
                    fecha, nuevoCicloId, usuarioIdControl, totalFinca, totalReceptoria, litrosRecibidos,
                    diferencia, porcentaje, estado, procesoActualId,
                    tipoDestino = dto.TipoDestino,
                    litrosCargadosAdicional = dto.LitrosCargadosAdicional,
                    companiaDestinoId = dto.CompaniaDestinoId,
                    litrosEntregadosCompania = dto.LitrosEntregadosCompania,
                    rutaLogisticaId = dto.RutaLogisticaId,
                    observacion = dto.Observacion, usuarioId, id
                });

            if (rows > 0)
            {
                // Cascada: Sincronizar fecha, ciclo y conductor en todas las fincas recolectadas vinculadas a este ticket
                await connection.ExecuteAsync(@"
                    UPDATE TB_RUTAS_RECOLECCION
                    SET Fecha = @fecha,
                        CicloId = ISNULL(@nuevoCicloId, CicloId),
                        UsuarioId = @usuarioIdControl,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @usuarioId
                    WHERE ControlRutaId = @id",
                    new { fecha, nuevoCicloId, usuarioIdControl, usuarioId, id });

                // Cascada: Sincronizar tambiÃ©n recepciones y entregas asociadas al ticket
                await connection.ExecuteAsync(@"
                    UPDATE TB_ENTREGAS_COMPANIA
                    SET Fecha = @fecha,
                        CicloId = ISNULL(@nuevoCicloId, CicloId),
                        UsuarioId = @usuarioIdControl,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @usuarioId
                    WHERE ControlRutaId = @id 
                       OR Observacion LIKE '%#' + CAST(@id AS VARCHAR) + '%'
                       OR Observacion LIKE '%Viaje #' + CAST(@id AS VARCHAR) + '%'",
                    new { fecha, nuevoCicloId, usuarioIdControl, usuarioId, id });

                await connection.ExecuteAsync(@"
                    UPDATE TB_CONTROL_COMPANIAS
                    SET Fecha = @fecha,
                        FechaSalida = CASE WHEN FechaSalida IS NOT NULL THEN @fecha ELSE FechaSalida END,
                        FechaEntrega = CASE WHEN FechaEntrega IS NOT NULL THEN @fecha ELSE FechaEntrega END,
                        CicloId = ISNULL(@nuevoCicloId, CicloId),
                        UsuarioId = @usuarioIdControl,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @usuarioId
                    WHERE ControlRutaId = @id
                       OR Observacion LIKE '%#' + CAST(@id AS VARCHAR) + '%'
                       OR Observacion LIKE '%Viaje #' + CAST(@id AS VARCHAR) + '%'",
                    new { fecha, nuevoCicloId, usuarioIdControl, usuarioId, id });

                // Registrar en log de modificaciones si hubo cambio de fecha
                if (dto.Fecha.HasValue && dto.Fecha.Value.Date != ((DateTime)control.Fecha).Date)
                {
                    var fechaAntStr = ((DateTime)control.Fecha).ToString("yyyy-MM-dd");
                    var fechaNueStr = fecha.ToString("yyyy-MM-dd");
                    try
                    {
                        await connection.ExecuteAsync(@"
                            INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                            (ControlRutaId, TipoEntidad, EntidadId, TipoAccion, ValoresAnteriores, ValoresNuevos, Motivo, UsuarioId, Fecha)
                            VALUES (@id, 'TICKET', @id, 'EDITAR_FECHA', @fechaAntStr, @fechaNueStr, 'Cambio de fecha de ticket y sincronizaciÃ³n en cascada a fincas', @usuarioId, GETDATE());",
                            new { id, fechaAntStr, fechaNueStr, usuarioId });
                    }
                    catch { }
                }
            }

            if (dto.ProcesoActualId.HasValue && dto.ProcesoActualId.Value != (int?)control.ProcesoActualId)
            {
                await connection.ExecuteAsync(@"
                    INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                    VALUES (@id, @procesoId, GETDATE(), @usuarioId, @obs);",
                    new { id, procesoId = dto.ProcesoActualId.Value, usuarioId, obs = dto.Observacion ?? "Cambio de proceso en ediciÃ³n" });
            }

            return rows > 0;
        }

        public async Task<bool> AsignarRutasLogisticasAsync(long id, AsignarRutasTicketDto dto, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            var control = await connection.QueryFirstOrDefaultAsync<dynamic>("SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @id", new { id });
            if (control == null) return false;

            await ValidarPermisoModificarTicketAbiertoAsync(connection, control, usuarioId, rol, "modificar las rutas de");

            int? primaryRutaId = dto.RutaLogisticaId;
            if (dto.RutasLogisticasIds != null && dto.RutasLogisticasIds.Any(x => x > 0))
            {
                if (!primaryRutaId.HasValue || primaryRutaId.Value <= 0)
                {
                    primaryRutaId = dto.RutasLogisticasIds.First(x => x > 0);
                }
            }
            if (primaryRutaId.HasValue && primaryRutaId.Value <= 0) primaryRutaId = null;

            string obsActual = (string?)control.Observacion ?? string.Empty;
            obsActual = Regex.Replace(obsActual, @"\s*\[RUTAS:[^\]]*\]", "").Trim();

            var validIds = new List<int>();
            if (dto.RutasLogisticasIds != null && dto.RutasLogisticasIds.Any(x => x > 0))
            {
                validIds = dto.RutasLogisticasIds.Where(x => x > 0).Distinct().ToList();
                obsActual = $"{obsActual} [RUTAS:{string.Join(",", validIds)}]".Trim();
            }
            else if (primaryRutaId.HasValue && primaryRutaId.Value > 0)
            {
                validIds.Add(primaryRutaId.Value);
                obsActual = $"{obsActual} [RUTAS:{primaryRutaId.Value}]".Trim();
            }

            if (!string.IsNullOrWhiteSpace(dto.Observacion))
            {
                obsActual = $"{obsActual} {dto.Observacion.Trim()}".Trim();
            }

            var rows = await connection.ExecuteAsync(@"
                UPDATE TB_CONTROL_RUTAS
                SET RutaLogisticaId = @primaryRutaId,
                    Observacion = @obsActual,
                    ModifiedAt = GETDATE(),
                    ModifiedBy = @usuarioId
                WHERE Id = @id",
                new { primaryRutaId, obsActual, usuarioId, id });

            // Sincronizar también TB_PLANIFICACION_RUTAS_CHOFERES para mantener RutasIds y FincasIds alineados con el ticket
            if (rows > 0)
            {
                try
                {
                    var rutasIdsStr = validIds.Count > 0 ? string.Join(",", validIds) : null;
                    string? fincasStr = null;
                    int totalFincas = 0;

                    if (validIds.Count > 0)
                    {
                        var fincasDeRutas = (await connection.QueryAsync<int>(@"
                            SELECT DISTINCT f.Id
                            FROM TB_FINCAS f
                            LEFT JOIN TB_RUTAS_LOGISTICA_FINCAS rlf ON rlf.FincaId = f.Id
                            WHERE (f.RutaId IN @validIds OR rlf.RutaLogisticaId IN @validIds)
                              AND f.Activo = 1
                              AND ISNULL(f.IsDeleted, 0) = 0",
                            new { validIds })).Distinct().ToList();

                        if (fincasDeRutas.Count > 0)
                        {
                            fincasStr = string.Join(",", fincasDeRutas);
                            totalFincas = fincasDeRutas.Count;
                        }
                    }

                    var existePlan = await connection.ExecuteScalarAsync<int>(
                        "SELECT COUNT(1) FROM TB_PLANIFICACION_RUTAS_CHOFERES WHERE ControlRutaId = @id AND Activo = 1",
                        new { id });

                    if (existePlan > 0)
                    {
                        await connection.ExecuteAsync(@"
                            UPDATE TB_PLANIFICACION_RUTAS_CHOFERES
                            SET RutaLogisticaId = @primaryRutaId,
                                RutasIds = @rutasIdsStr,
                                FincasIds = @fincasStr,
                                TotalFincas = @totalFincas,
                                ModifiedAt = DATEADD(hour, -4, GETUTCDATE())
                            WHERE ControlRutaId = @id AND Activo = 1",
                            new { primaryRutaId, rutasIdsStr, fincasStr, totalFincas, id });
                    }
                    else if (validIds.Count > 0)
                    {
                        int conductorId = (int)control.UsuarioId;
                        DateTime fechaTicket = ((DateTime)control.Fecha).Date;
                        int camionId = await connection.ExecuteScalarAsync<int?>(
                            "SELECT TOP 1 Id FROM TB_CAMIONES WHERE UsuarioId = @conductorId AND Activo = 1",
                            new { conductorId }) ?? 0;

                        await connection.ExecuteAsync(@"
                            INSERT INTO TB_PLANIFICACION_RUTAS_CHOFERES
                            (Fecha, CamionId, ConductorId, RutaLogisticaId, RutasIds, ControlRutaId, FincasIds, TotalFincas, Observacion, Activo, CreatedAt)
                            VALUES
                            (@fechaTicket, @camionId, @conductorId, @primaryRutaId, @rutasIdsStr, @id, @fincasStr, @totalFincas, @obsActual, 1, DATEADD(hour, -4, GETUTCDATE()))",
                            new { fechaTicket, camionId, conductorId, primaryRutaId, rutasIdsStr, id, fincasStr, totalFincas, obsActual });
                    }
                }
                catch { /* Tolerante */ }
            }

            return rows > 0;
        }

        public async Task<bool> EliminarControlAsync(long id, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            var control = await connection.QueryFirstOrDefaultAsync<dynamic>("SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @id", new { id });
            if (control == null) return false;

            // Validación RBAC 100% dinámica (Cero hardcodeo de roles):
            // Solo un administrador o rol con permiso global de eliminación (y sin restricción *_SOLO_PROPIOS) puede borrar cualquier ticket.
            bool tienePermisoGlobalEliminar = await TieneAccesoAdminOPermisoAsync(
                connection, usuarioId, rol, "CONTROL_RUTAS_ELIMINAR", "RUTAS_ELIMINAR");
            bool esSoloPropios = !EsRolAdmin(rol) && await TieneAccesoAdminOPermisoAsync(
                connection, usuarioId, rol, "DASHBOARD_SOLO_PROPIOS", "REPORTES_SOLO_PROPIOS");
            bool puedeEliminarComoAdmin = tienePermisoGlobalEliminar && !esSoloPropios;

            if (!puedeEliminarComoAdmin)
            {
                if ((int)control.UsuarioId != usuarioId)
                    throw new UnauthorizedAccessException("No tienes permiso para eliminar controles de otros conductores.");

                int? creadoPor = control.CreatedBy != null ? (int?)Convert.ToInt32(control.CreatedBy) : null;
                if (!creadoPor.HasValue || creadoPor.Value != usuarioId)
                    throw new UnauthorizedAccessException("Solo puedes eliminar tickets creados por ti. Los tickets asignados por Administración no pueden ser eliminados por el chofer.");

                string estadoActual = ((string?)control.Estado ?? "").Trim().ToUpperInvariant();
                int procesoId = control.ProcesoActualId != null ? Convert.ToInt32(control.ProcesoActualId) : 1;
                bool devueltoReceptoria = control.DevueltoReceptoria != null && Convert.ToBoolean(control.DevueltoReceptoria);
                int litrosRecibidosReceptoria = control.LitrosRecibidosReceptoria != null ? Convert.ToInt32(control.LitrosRecibidosReceptoria) : 0;
                int totalLitrosReceptoria = control.TotalLitrosReceptoria != null ? Convert.ToInt32(control.TotalLitrosReceptoria) : 0;
                bool tieneFechaReceptoria = control.FechaLlegadaReceptoria != null || control.FechaEntregaCompania != null;

                bool estadoBloqueado =
                    estadoActual.Contains("RECEPT") ||
                    estadoActual.Contains("FINAL") ||
                    estadoActual.Contains("CERRAD") ||
                    estadoActual.Contains("ENTREG") ||
                    estadoActual.Contains("COMPAN") ||
                    estadoActual.Contains("VERIFIC") ||
                    estadoActual.Contains("AUDIT") ||
                    estadoActual.Contains("CUADRAD");

                bool esAbiertoPuro =
                    procesoId <= 1 &&
                    !estadoBloqueado &&
                    !devueltoReceptoria &&
                    litrosRecibidosReceptoria <= 0 &&
                    totalLitrosReceptoria <= 0 &&
                    !tieneFechaReceptoria;

                if (!esAbiertoPuro)
                    throw new InvalidOperationException("Solo puedes eliminar tickets en estado ABIERTO. Los tickets en Receptoría o Finalizados no pueden ser eliminados.");

                int despachosVinculados = await connection.ExecuteScalarAsync<int>(
                    @"SELECT (SELECT COUNT(1) FROM TB_CONTROL_COMPANIAS WHERE ControlRutaId = @id)
                           + (SELECT COUNT(1) FROM TB_ENTREGAS_COMPANIA WHERE ControlRutaId = @id)",
                    new { id });
                if (despachosVinculados > 0)
                    throw new InvalidOperationException("No puedes eliminar un ticket que ya tiene despachos o entregas registradas en Receptoría/Compañía.");
            }

            // Eliminar registros de fincas vinculados a este ticket de ruta, entregas en receptorÃ­a/compaÃ±Ã­as y su historial
            var choferId = (int)control.UsuarioId;
            var fecha = (DateTime)control.Fecha;

            // Desvincular y desactivar la planificación asociada para que ObtenerControlesAsync NO vuelva a recrear el ticket eliminado
            // Si el que elimina es chofer, solo desactiva la planificación exactamente vinculada a este ticket (nunca planes asignados por Admin)
            try
            {
                if (puedeEliminarComoAdmin)
                {
                    await connection.ExecuteAsync("UPDATE TB_PLANIFICACION_RUTAS_CHOFERES SET ControlRutaId = NULL, Activo = 0 WHERE ControlRutaId = @id OR (CAST(Fecha AS DATE) = CAST(@fecha AS DATE) AND ConductorId = @choferId AND ControlRutaId IS NULL)", new { id, fecha, choferId });
                }
                else
                {
                    await connection.ExecuteAsync("UPDATE TB_PLANIFICACION_RUTAS_CHOFERES SET ControlRutaId = NULL, Activo = 0 WHERE ControlRutaId = @id", new { id });
                }
            }
            catch { }

            // Asegurar que TB_LOG_MODIFICACIONES_CONTROL sea inmutable (quitar FK hacia TB_CONTROL_RUTAS si existe y registrar eliminación)
            try
            {
                await connection.ExecuteAsync(@"
                    DECLARE @fkLog NVARCHAR(200);
                    SELECT TOP 1 @fkLog = fk.name
                    FROM sys.foreign_keys fk
                    WHERE fk.parent_object_id = OBJECT_ID('dbo.TB_LOG_MODIFICACIONES_CONTROL')
                      AND fk.referenced_object_id = OBJECT_ID('dbo.TB_CONTROL_RUTAS');
                    IF @fkLog IS NOT NULL
                        EXEC('ALTER TABLE dbo.TB_LOG_MODIFICACIONES_CONTROL DROP CONSTRAINT [' + @fkLog + ']');");
                var valAntElim = $"Fecha: {fecha:dd/MM/yyyy}, ChoferId: {choferId}, Finca: {control.TotalLitrosFinca ?? 0} L, Receptoría: {control.LitrosRecibidosReceptoria ?? 0} L, Estado: {control.Estado}";
                await connection.ExecuteAsync(@"
                    INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                    (ControlRutaId, TipoEntidad, EntidadId, TipoAccion, ValoresAnteriores, ValoresNuevos, Motivo, UsuarioId, Fecha)
                    VALUES (@id, 'TICKET', @id, 'ELIMINAR_TICKET', @valAntElim, 'ELIMINADO', 'Ticket eliminado definitivamente por usuario', @usuarioId, GETDATE());",
                    new { id, valAntElim, usuarioId });
            }
            catch { }
            try { await connection.ExecuteAsync("DELETE FROM TB_HISTORIAL_PROCESOS_TICKET WHERE ControlRutaId = @id", new { id }); } catch { }
            try { await connection.ExecuteAsync("DELETE FROM TB_NOTIFICACIONES_PUSH WHERE TicketId = @id", new { id }); } catch { }
            try { await connection.ExecuteAsync("DELETE FROM TB_NOTIFICACIONES_MOVIL WHERE TicketId = @id OR ControlRutaId = @id", new { id }); } catch { }
            try { await connection.ExecuteAsync("DELETE FROM TB_EXAMENES_LECHE WHERE ControlRutaId = @id", new { id }); } catch { }
            try { await connection.ExecuteAsync("DELETE FROM TB_GPS_RUTAS WHERE ControlRutaId = @id", new { id }); } catch { }

            await connection.ExecuteAsync("DELETE FROM TB_RUTAS_RECOLECCION WHERE ControlRutaId = @id", new { id });
            await _libroEntregasSync.EliminarPorControlRutaAsync(connection, id);
            await connection.ExecuteAsync(@"
                DELETE FROM TB_CONTROL_COMPANIAS 
                WHERE ControlRutaId = @id
                   OR (
                        ControlRutaId IS NULL
                        AND (
                            Observacion LIKE '%Viaje #' + CAST(@id AS VARCHAR(20)) + ' %'
                            OR Observacion LIKE '%Viaje #' + CAST(@id AS VARCHAR(20)) + ')%'
                            OR Observacion LIKE '%Viaje #' + CAST(@id AS VARCHAR(20))
                        )
                      )", new { id });

            // Limpieza 100% dinámica de cualquier otra tabla hija con FK hacia TB_CONTROL_RUTAS
            try
            {
                var childFks = await connection.QueryAsync<dynamic>(@"
                    SELECT
                        SCHEMA_NAME(t.schema_id) AS SchemaName,
                        t.name AS TableName,
                        c.name AS ColumnName,
                        c.is_nullable AS IsNullable
                    FROM sys.foreign_keys fk
                    INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
                    INNER JOIN sys.tables t ON fk.parent_object_id = t.object_id
                    INNER JOIN sys.columns c ON fkc.parent_object_id = c.object_id AND fkc.parent_column_id = c.column_id
                    WHERE fk.referenced_object_id = OBJECT_ID('TB_CONTROL_RUTAS');");

                foreach (var fk in childFks)
                {
                    string schema = Convert.ToString(fk.SchemaName) ?? "dbo";
                    string table = Convert.ToString(fk.TableName) ?? "";
                    string col = Convert.ToString(fk.ColumnName) ?? "";
                    bool isNullable = Convert.ToBoolean(fk.IsNullable);
                    if (string.IsNullOrWhiteSpace(table) || string.IsNullOrWhiteSpace(col)) continue;

                    var sqlClean = isNullable
                        ? $"UPDATE [{schema}].[{table}] SET [{col}] = NULL WHERE [{col}] = @id"
                        : $"DELETE FROM [{schema}].[{table}] WHERE [{col}] = @id";
                    try { await connection.ExecuteAsync(sqlClean, new { id }); } catch { }
                }
            }
            catch { }

            var rows = await connection.ExecuteAsync("DELETE FROM TB_CONTROL_RUTAS WHERE Id = @id", new { id });
            return rows > 0;
        }

        public async Task<IEnumerable<ProcesoTicketDto>> ObtenerProcesosDisponiblesAsync()
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                SELECT Id, Codigo, Nombre, Descripcion, Orden, Color, Icono, Activo
                FROM TB_PROCESOS_TICKET
                WHERE Activo = 1
                ORDER BY Orden ASC";
            return await connection.QueryAsync<ProcesoTicketDto>(sql);
        }

        public async Task<bool> CambiarProcesoAsync(long controlId, int procesoId, int usuarioId, string? observacion)
        {
            using var connection = new SqlConnection(_connectionString);
            var control = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT Id, ProcesoActualId FROM TB_CONTROL_RUTAS WHERE Id = @controlId", new { controlId });
            if (control == null) return false;

            var proceso = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT Id, Codigo, Nombre FROM TB_PROCESOS_TICKET WHERE Id = @procesoId AND Activo = 1", new { procesoId });
            if (proceso == null) throw new InvalidOperationException("El proceso seleccionado no existe o no estÃ¡ activo.");

            if (procesoId >= 2)
            {
                await ValidarTicketTieneFincasYLitrosAsync(connection, controlId);
            }

            var rows = await connection.ExecuteAsync(@"
                UPDATE TB_CONTROL_RUTAS
                SET ProcesoActualId = @procesoId,
                    ModifiedAt = GETDATE(),
                    ModifiedBy = @usuarioId
                WHERE Id = @controlId",
                new { procesoId, usuarioId, controlId });

            await connection.ExecuteAsync(@"
                INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                VALUES (@controlId, @procesoId, GETDATE(), @usuarioId, @observacion);",
                new { controlId, procesoId, usuarioId, observacion });

            if (rows > 0)
            {
                try
                {
                    int oldProc = Convert.ToInt32(control.ProcesoActualId ?? 1);
                    var infoViaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                        "SELECT UsuarioId, Fecha, TotalLitrosFinca FROM TB_CONTROL_RUTAS WHERE Id = @controlId",
                        new { controlId });
                    int? chofId = infoViaje?.UsuarioId != null ? Convert.ToInt32(infoViaje.UsuarioId) : (int?)null;
                    DateTime fechaV = infoViaje?.Fecha != null ? (DateTime)infoViaje.Fecha : DateTime.Today;
                    int totalLts = infoViaje?.TotalLitrosFinca != null ? Convert.ToInt32(infoViaje.TotalLitrosFinca) : 0;

                    if (procesoId == 1 && oldProc > 1)
                    {
                        await TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.DespacharEventoAsync(
                            _connectionString, _fcmService,
                            TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.EVT_TICKET_DEVUELTO,
                            "TICKET_DEVUELTO",
                            $"↩️ Ticket #{controlId} devuelto a ruta",
                            $"El Ticket #{controlId} fue devuelto a estado Abierto. {(string.IsNullOrWhiteSpace(observacion) ? "" : $"Motivo: {observacion}")}".Trim(),
                            fechaV, controlId, usuarioId, chofId,
                            new Dictionary<string, string> { ["tipo"] = "TICKET_DEVUELTO", ["ticketId"] = controlId.ToString() });
                    }
                    else if (procesoId == 2 && oldProc != 2)
                    {
                        await TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.DespacharEventoAsync(
                            _connectionString, _fcmService,
                            TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.EVT_ENVIADO_RECEPTORIA,
                            "ENVIADO_RECEPTORIA",
                            $"🏭 Ticket #{controlId} enviado a Receptoría",
                            $"El Ticket #{controlId} ({totalLts:N0} L) pasó a Receptoría para verificación.",
                            fechaV, controlId, usuarioId, chofId,
                            new Dictionary<string, string> { ["tipo"] = "ENVIADO_RECEPTORIA", ["ticketId"] = controlId.ToString() });
                    }
                    else if (procesoId == 4 && oldProc != 4)
                    {
                        await TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.DespacharEventoAsync(
                            _connectionString, _fcmService,
                            TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.EVT_TICKET_FINALIZADO,
                            "TICKET_FINALIZADO",
                            $"✅ Ticket #{controlId} finalizado",
                            $"El Ticket #{controlId} ({totalLts:N0} L) fue finalizado.",
                            fechaV, controlId, usuarioId, chofId,
                            new Dictionary<string, string> { ["tipo"] = "TICKET_FINALIZADO", ["ticketId"] = controlId.ToString() });
                    }
                }
                catch { /* tolerante */ }
            }

            return rows > 0;
        }

        public async Task<IEnumerable<HistorialProcesoTicketDto>> ObtenerHistorialProcesosAsync(long controlId)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                SELECT 
                    h.Id,
                    h.ControlRutaId,
                    h.ProcesoId,
                    pt.Codigo AS CodigoProceso,
                    pt.Nombre AS NombreProceso,
                    pt.Color AS ColorProceso,
                    pt.Icono AS IconoProceso,
                    h.FechaCambio,
                    h.CambiadoPor,
                    u.NombreCompleto AS NombreUsuario,
                    h.Observacion
       
                    h.CambiadoPor,
                    u.NombreCompleto AS NombreUsuario,
                    h.Observacion
                FROM TB_HISTORIAL_PROCESOS_TICKET h
                INNER JOIN TB_PROCESOS_TICKET pt ON h.ProcesoId = pt.Id
                INNER JOIN TB_USUARIOS u ON h.CambiadoPor = u.Id
                WHERE h.ControlRutaId = @controlId
                ORDER BY h.FechaCambio DESC, h.Id DESC";
            return await connection.QueryAsync<HistorialProcesoTicketDto>(sql, new { controlId });
        }

        // =====================================================================
        // MÃ‰TODOS DEL NUEVO FLUJO LOGÃSTICO (AGENTS_2)
        // =====================================================================

        public async Task<ControlRutaDto?> ObtenerViajeActivoChoferAsync(int choferId)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                SELECT TOP 1 
                    cr.Id, cr.Fecha, cr.UsuarioId, u.NombreCompleto AS NombreConductor,
                    cr.CicloId, cr.TotalLitrosFinca, cr.TotalLitrosReceptoria,
                    cr.DiferenciaLitros, cr.PorcentajeMerma, cr.Estado, cr.Observacion, cr.CreatedAt,
                    cr.CreatedBy,
                    CAST(CASE WHEN cr.CreatedBy IS NOT NULL AND cr.CreatedBy = cr.UsuarioId THEN 1 ELSE 0 END AS BIT) AS CreadoPorChofer,
                    cr.ProcesoActualId,
                    pt.Codigo AS CodigoProceso,
                    pt.Nombre AS NombreProceso,
                    pt.Color AS ColorProceso,
                    pt.Icono AS IconoProceso,
                    ISNULL(cr.DevueltoReceptoria, 0) AS DevueltoReceptoria,
                    cr.MotivoDevolucion,
                    cr.RutaLogisticaId,
                    rl.Nombre AS RutaLogisticaNombre,
                    COALESCE(cam.Id, cam_plan.Id) AS CamionId,
                    COALESCE(cam.Placa, cam_plan.Placa) AS CamionPlaca,
                    COALESCE(cam.CapacidadLitros, cam_plan.CapacidadLitros) AS CapacidadCamionLitros,
                    cr.TipoDestino,
                    cr.LitrosRecibidosReceptoria,
                    cr.DiferenciaReceptoria,
                    cr.LitrosCargadosAdicional,
                    cr.CompaniaDestinoId,
                    cp.Nombre AS NombreCompaniaDestino,
                    cr.LitrosEntregadosCompania,
                    cr.DiferenciaCompania,
                    cr.MermaTotalLitros,
                    cr.FechaLlegadaReceptoria,
                    cr.FechaEntregaCompania,
                    cr.CerradoPor,
                    uc.NombreCompleto AS NombreCerradoPor,
                    (SELECT COUNT(*) FROM TB_RUTAS_RECOLECCION r WHERE r.ControlRutaId = cr.Id) AS TotalFincas
                FROM TB_CONTROL_RUTAS cr
                INNER JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                LEFT JOIN TB_PROCESOS_TICKET pt ON cr.ProcesoActualId = pt.Id
                LEFT JOIN TB_COMPANIAS cp ON cr.CompaniaDestinoId = cp.Id
                LEFT JOIN TB_USUARIOS uc ON cr.CerradoPor = uc.Id
                LEFT JOIN TB_RUTAS_LOGISTICA rl ON cr.RutaLogisticaId = rl.Id
                LEFT JOIN TB_CAMIONES cam ON cam.UsuarioId = cr.UsuarioId AND cam.Activo = 1
                LEFT JOIN TB_PLANIFICACION_RUTAS_CHOFERES plc ON plc.ControlRutaId = cr.Id AND plc.Activo = 1
                LEFT JOIN TB_CAMIONES cam_plan ON cam_plan.Id = plc.CamionId
                WHERE cr.UsuarioId = @choferId 
                  AND UPPER(ISNULL(cr.Estado, '')) NOT IN ('FINALIZADO', 'CERRADO', 'ENTREGADO', 'CUADRADO')
                  AND ISNULL(cr.ProcesoActualId, 1) < 4
                ORDER BY cr.Fecha DESC, cr.Id DESC";

            var viaje = await connection.QueryFirstOrDefaultAsync<ControlRutaDto>(sql, new { choferId });
            if (viaje != null)
            {
                await HidratarRutasYPlanificacionAsync(connection, new List<ControlRutaDto> { viaje });
            }
            return viaje;
        }

        public async Task<IEnumerable<ControlRutaDto>> ObtenerViajesActivosChoferAsync(int choferId, DateTime? fecha = null)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                SELECT 
                    cr.Id, cr.Fecha, cr.UsuarioId, u.NombreCompleto AS NombreConductor,
                    cr.CicloId, 
                    COALESCE(
                        NULLIF(cr.TotalLitrosFinca, 0),
                        (SELECT SUM(r.Litros) FROM TB_RUTAS_RECOLECCION r WHERE r.ControlRutaId = cr.Id),
                        0
                    ) AS TotalLitrosFinca, 
                    cr.TotalLitrosReceptoria,
                    cr.DiferenciaLitros, cr.PorcentajeMerma, cr.Estado, cr.Observacion, cr.CreatedAt,
                    cr.CreatedBy,
                    CAST(CASE WHEN cr.CreatedBy IS NOT NULL AND cr.CreatedBy = cr.UsuarioId THEN 1 ELSE 0 END AS BIT) AS CreadoPorChofer,
                    cr.ProcesoActualId,
                    pt.Codigo AS CodigoProceso,
                    pt.Nombre AS NombreProceso,
                    pt.Color AS ColorProceso,
                    pt.Icono AS IconoProceso,
                    ISNULL(cr.DevueltoReceptoria, 0) AS DevueltoReceptoria,
                    cr.MotivoDevolucion,
                    cr.RutaLogisticaId,
                    rl.Nombre AS RutaLogisticaNombre,
                    COALESCE(cam.Id, cam_plan.Id) AS CamionId,
                    COALESCE(cam.Placa, cam_plan.Placa) AS CamionPlaca,
                    COALESCE(cam.CapacidadLitros, cam_plan.CapacidadLitros) AS CapacidadCamionLitros,
                    cr.TipoDestino,
                    cr.LitrosRecibidosReceptoria,
                    cr.DiferenciaReceptoria,
                    cr.LitrosCargadosAdicional,
                    cr.CompaniaDestinoId,
                    cp.Nombre AS NombreCompaniaDestino,
                    cr.LitrosEntregadosCompania,
                    cr.DiferenciaCompania,
                    cr.MermaTotalLitros,
                    cr.FechaLlegadaReceptoria,
                    cr.FechaEntregaCompania,
                    cr.CerradoPor,
                    uc.NombreCompleto AS NombreCerradoPor,
                    (SELECT COUNT(*) FROM TB_RUTAS_RECOLECCION r WHERE r.ControlRutaId = cr.Id) AS TotalFincas
                FROM TB_CONTROL_RUTAS cr
                INNER JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                LEFT JOIN TB_PROCESOS_TICKET pt ON cr.ProcesoActualId = pt.Id
                LEFT JOIN TB_COMPANIAS cp ON cr.CompaniaDestinoId = cp.Id
                LEFT JOIN TB_USUARIOS uc ON cr.CerradoPor = uc.Id
                LEFT JOIN TB_RUTAS_LOGISTICA rl ON cr.RutaLogisticaId = rl.Id
                LEFT JOIN TB_CAMIONES cam ON cam.UsuarioId = cr.UsuarioId AND cam.Activo = 1
                LEFT JOIN TB_PLANIFICACION_RUTAS_CHOFERES plc ON plc.ControlRutaId = cr.Id AND plc.Activo = 1
                LEFT JOIN TB_CAMIONES cam_plan ON cam_plan.Id = plc.CamionId
                WHERE cr.UsuarioId = @choferId 
                  AND (
                      (@fecha IS NOT NULL AND CAST(cr.Fecha AS DATE) = CAST(@fecha AS DATE))
                      OR (
                          @fecha IS NULL AND (
                              CAST(cr.Fecha AS DATE) = CAST(DATEADD(hour, -4, GETUTCDATE()) AS DATE)
                              OR (
                                  UPPER(ISNULL(cr.Estado, '')) NOT IN ('FINALIZADO', 'CERRADO', 'COMPLETADO', 'ENTREGADO', 'ANULADO', 'DESPACHO') 
                                  AND ISNULL(cr.ProcesoActualId, 1) < 4
                                  AND cr.CerradoPor IS NULL
                                  AND DATEDIFF(day, cr.Fecha, DATEADD(hour, -4, GETUTCDATE())) <= 30
                              )
                          )
                      )
                  )
                ORDER BY cr.Fecha DESC, cr.Id ASC";

            var viajes = (await connection.QueryAsync<ControlRutaDto>(sql, new { choferId, fecha })).ToList();
            await HidratarRutasYPlanificacionAsync(connection, viajes);
            return viajes;
        }

        private async Task HidratarRutasYPlanificacionAsync(IDbConnection connection, IList<ControlRutaDto> viajes)
        {
            if (viajes == null || viajes.Count == 0) return;

            var ticketIds = viajes.Select(v => v.Id).Distinct().ToList();
            var planesPorTicket = new Dictionary<long, (int? RutaLogisticaId, string? RutasIds, string? FincasIds)>();

            try
            {
                var planes = await connection.QueryAsync<dynamic>(@"
                    SELECT Id, ControlRutaId, RutaLogisticaId, RutasIds, FincasIds
                    FROM TB_PLANIFICACION_RUTAS_CHOFERES
                    WHERE Activo = 1 AND ControlRutaId IN @ticketIds
                    ORDER BY Id DESC",
                    new { ticketIds });

                foreach (var p in planes)
                {
                    long? crId = (long?)p.ControlRutaId;
                    if (crId.HasValue && !planesPorTicket.ContainsKey(crId.Value))
                    {
                        planesPorTicket[crId.Value] = (
                            (int?)p.RutaLogisticaId,
                            (string?)p.RutasIds,
                            (string?)p.FincasIds
                        );
                    }
                }

                // Fallback por (Fecha, ConductorId) solo para tickets sin planificación directa por ControlRutaId
                var sinPlan = viajes.Where(v => !planesPorTicket.ContainsKey(v.Id)).ToList();
                if (sinPlan.Count > 0 && sinPlan.Count <= 25)
                {
                    foreach (var v in sinPlan)
                    {
                        var fallback = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                            SELECT TOP 1 RutaLogisticaId, RutasIds, FincasIds
                            FROM TB_PLANIFICACION_RUTAS_CHOFERES
                            WHERE Activo = 1
                              AND (ControlRutaId IS NULL OR ControlRutaId = 0)
                              AND CAST(Fecha AS DATE) = @Fecha
                              AND ConductorId = @ChoferId
                            ORDER BY Id DESC",
                            new { Fecha = v.Fecha.Date, ChoferId = v.UsuarioId });

                        if (fallback != null)
                        {
                            planesPorTicket[v.Id] = (
                                (int?)fallback.RutaLogisticaId,
                                (string?)fallback.RutasIds,
                                (string?)fallback.FincasIds
                            );
                        }
                    }
                }
            }
            catch { /* Tolerante si la columna RutasIds o tabla aún no existe */ }

            var todosRutaIds = new HashSet<int>();
            var rutasPorTicket = new Dictionary<long, List<int>>();

            foreach (var v in viajes)
            {
                var idsOrdenados = new List<int>();
                void AgregarId(int idRuta)
                {
                    if (idRuta > 0 && !idsOrdenados.Contains(idRuta))
                        idsOrdenados.Add(idRuta);
                }

                // 1) Tag [RUTAS:5,10] en Observacion (fuente canónica multi-ruta)
                if (!string.IsNullOrWhiteSpace(v.Observacion))
                {
                    var match = Regex.Match(v.Observacion, @"\[RUTAS:([^\]]+)\]");
                    if (match.Success)
                    {
                        foreach (var part in match.Groups[1].Value.Split(',', StringSplitOptions.RemoveEmptyEntries))
                        {
                            if (int.TryParse(part.Trim(), out var rId)) AgregarId(rId);
                        }
                    }
                }

                // 2) Planificación vinculada (RutasIds + FincasIds + RutaLogisticaId)
                if (planesPorTicket.TryGetValue(v.Id, out var plan))
                {
                    if (!string.IsNullOrWhiteSpace(plan.RutasIds))
                    {
                        foreach (var part in plan.RutasIds.Split(',', StringSplitOptions.RemoveEmptyEntries))
                        {
                            if (int.TryParse(part.Trim(), out var rId)) AgregarId(rId);
                        }
                    }
                    if (plan.RutaLogisticaId.HasValue) AgregarId(plan.RutaLogisticaId.Value);

                    if (!string.IsNullOrWhiteSpace(plan.FincasIds))
                    {
                        var fList = plan.FincasIds
                            .Split(',', StringSplitOptions.RemoveEmptyEntries)
                            .Select(s => int.TryParse(s.Trim(), out var val) ? val : 0)
                            .Where(x => x > 0)
                            .Distinct()
                            .ToList();
                        if (fList.Count > 0) v.FincasPlanificadasIds = fList;
                    }
                }

                // 3) Ruta principal del ticket
                if (v.RutaLogisticaId.HasValue) AgregarId(v.RutaLogisticaId.Value);

                if (idsOrdenados.Count > 0)
                {
                    v.RutasLogisticasIds = idsOrdenados;
                    if (!v.RutaLogisticaId.HasValue || v.RutaLogisticaId.Value <= 0)
                        v.RutaLogisticaId = idsOrdenados[0];

                    rutasPorTicket[v.Id] = idsOrdenados;
                    foreach (var rId in idsOrdenados) todosRutaIds.Add(rId);
                }
            }

            if (todosRutaIds.Count > 0)
            {
                try
                {
                    var nombresMap = (await connection.QueryAsync<(int Id, string Nombre)>(
                        "SELECT Id, Nombre FROM TB_RUTAS_LOGISTICA WHERE Id IN @ids",
                        new { ids = todosRutaIds.ToList() }))
                        .ToDictionary(x => x.Id, x => x.Nombre);

                    foreach (var v in viajes)
                    {
                        if (rutasPorTicket.TryGetValue(v.Id, out var rIds))
                        {
                            var nombres = rIds
                                .Where(idR => nombresMap.ContainsKey(idR) && !string.IsNullOrWhiteSpace(nombresMap[idR]))
                                .Select(idR => nombresMap[idR].Trim())
                                .ToList();

                            if (nombres.Count > 0)
                            {
                                var combinado = string.Join(" + ", nombres);
                                v.RutasLogisticasNombres = combinado;
                                if (nombres.Count > 1 || string.IsNullOrWhiteSpace(v.RutaLogisticaNombre))
                                {
                                    v.RutaLogisticaNombre = combinado;
                                }
                            }
                        }
                    }
                }
                catch { /* Tolerante */ }
            }
        }

        public async Task<long> CrearNuevoViajeAsync(CrearViajeDto dto, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            var fecha = (dto.Fecha ?? DateTime.Today).Date;

            // Idempotencia: un turno iniciado desde el mÃ³vil (posiblemente sin internet) lleva una marca Ãºnica [LOCAL:uuid].
            // Si ese mismo turno llega mÃ¡s de una vez (reintento, seÃ±al dÃ©bil, doble envÃ­o) se devuelve el ticket ya creado.
            var marcaLocal = System.Text.RegularExpressions.Regex.Match(dto.Observacion ?? string.Empty, @"\[LOCAL:[A-Za-z0-9\-]{8,64}\]");
            if (marcaLocal.Success)
            {
                var ticketExistente = await connection.ExecuteScalarAsync<long?>(
                    "SELECT TOP 1 Id FROM TB_CONTROL_RUTAS WHERE CHARINDEX(@marca, Observacion) > 0 ORDER BY Id",
                    new { marca = marcaLocal.Value });
                if (ticketExistente.HasValue && ticketExistente.Value > 0)
                    return ticketExistente.Value;
            }

            int conductorEfectivo = 0;
            if (rol.Contains("ADMIN", StringComparison.OrdinalIgnoreCase) || rol.Equals("SUPERVISOR", StringComparison.OrdinalIgnoreCase))
            {
                if (dto.ConductorId.HasValue && dto.ConductorId.Value > 0)
                {
                    conductorEfectivo = dto.ConductorId.Value;
                }
                else if (dto.CamionId.HasValue && dto.CamionId.Value > 0)
                {
                    var choferDelCamion = await connection.ExecuteScalarAsync<int?>(
                        "SELECT TOP 1 UsuarioId FROM TB_CAMIONES WHERE Id = @camionId AND UsuarioId IS NOT NULL",
                        new { camionId = dto.CamionId.Value });
                    if (choferDelCamion.HasValue && choferDelCamion.Value > 0)
                    {
                        conductorEfectivo = choferDelCamion.Value;
                    }
                }

                if (conductorEfectivo <= 0)
                {
                    var choferDefault = await connection.ExecuteScalarAsync<int?>(
                        "SELECT TOP 1 Id FROM TB_USUARIOS WHERE UPPER(Rol) = 'CHOFER' AND Activo = 1 ORDER BY NombreCompleto");
                    conductorEfectivo = choferDefault ?? usuarioId;
                }
            }
            else
            {
                conductorEfectivo = usuarioId;
            }

            var esChoferValido = await connection.ExecuteScalarAsync<int>(
                "SELECT COUNT(1) FROM TB_USUARIOS WHERE Id = @conductorId AND Activo = 1",
                new { conductorId = conductorEfectivo });
            if (esChoferValido == 0)
            {
                conductorEfectivo = usuarioId;
            }

            // Bloqueo de concurrencia por (Chofer + Fecha) para evitar doble ticket simultáneo por doble toque o reintento 2G
            if (connection.State != ConnectionState.Open) await connection.OpenAsync();
            var lockResourceCrear = $"CREAR_TICKET_{conductorEfectivo}_{fecha:yyyyMMdd}";
            await connection.ExecuteAsync(
                "EXEC sp_getapplock @Resource = @lockResource, @LockMode = 'Exclusive', @LockOwner = 'Session', @LockTimeout = 10000;",
                new { lockResource = lockResourceCrear });

            try
            {
            // Regla para CHOFER: máximo 2 tickets normales ABIERTOS (ProcesoActualId = 1) por día (misma Fecha).
            // Excepción válida: tickets devueltos desde Receptoría para corrección (DevueltoReceptoria = 1) NO cuentan en este límite
            // (ej. si tiene 2 abiertos y Receptoría le devuelve 1, puede tener 3 abiertos sin bloqueo).
            // Al enviar un ticket a Receptoría/Planta, se libera el cupo para crear N tickets adicionales ese mismo día.
            // Admin/Supervisor sí puede crear múltiples tickets el mismo día sin restricción.
            bool esAdminOSuperCrear = rol.Contains("ADMIN", StringComparison.OrdinalIgnoreCase) || rol.Equals("SUPERVISOR", StringComparison.OrdinalIgnoreCase);
            if (!esAdminOSuperCrear)
            {
                var abiertosEnRuta = (await connection.QueryAsync<dynamic>(@"
                    SELECT cr.Id, cr.TotalLitrosFinca,
                           (SELECT COUNT(1) FROM TB_RUTAS_RECOLECCION r WHERE r.ControlRutaId = cr.Id) AS TotalParadas
                    FROM TB_CONTROL_RUTAS cr
                    WHERE cr.UsuarioId = @conductorEfectivo
                      AND CAST(cr.Fecha AS DATE) = @fecha
                      AND ISNULL(cr.ProcesoActualId, 1) = 1
                      AND UPPER(ISNULL(cr.Estado, '')) NOT IN ('FINALIZADO', 'CERRADO', 'EN_RECEPTORIA', 'RECEPCIONADO', 'ANULADO', 'ELIMINADO')
                      AND UPPER(ISNULL(cr.Estado, '')) NOT LIKE '%RECEPT%'
                      AND ISNULL(cr.DevueltoReceptoria, 0) = 0
                    ORDER BY cr.Id DESC",
                    new { conductorEfectivo, fecha })).ToList();

                if (!TicketCicloVidaPolicy.PuedeChoferCrearTicketNormal(abiertosEnRuta.Count))
                {
                    var idsTexto = string.Join(", ", abiertosEnRuta.Select(a => $"#{(long)a.Id}"));
                    throw new InvalidOperationException(
                        $"Ya tienes {abiertosEnRuta.Count} tickets normales abiertos para el {fecha:dd/MM/yyyy} ({idsTexto}). El máximo permitido simultáneamente es {TicketCicloVidaPolicy.MaxTicketsNormalesAbiertosPorChoferPorDia}; envía uno a Receptoría/Planta antes de iniciar otro. (Los tickets devueltos por Receptoría para corrección no cuentan en este límite).");
                }
            }

            // Validar que exista una Semana Operativa ACTIVA (ABIERTO) para la fecha del ticket
            var cicloFecha = await connection.QueryFirstOrDefaultAsync<dynamic>(
                @"SELECT TOP 1 Id, Codigo, Estado, FechaInicio, FechaFin 
                  FROM TB_CICLOS_OPERATIVOS 
                  WHERE @fecha >= CAST(FechaInicio AS DATE) AND @fecha <= CAST(FechaFin AS DATE)
                  ORDER BY CASE WHEN UPPER(ISNULL(Estado, '')) = 'ABIERTO' THEN 0 ELSE 1 END, Id DESC",
                new { fecha });

            if (cicloFecha == null)
            {
                throw new InvalidOperationException($"No existe una Semana Operativa activa para la fecha {fecha:dd/MM/yyyy}. Crea o activa la semana operativa antes de crear un ticket.");
            }

            if (!string.Equals((string?)cicloFecha.Estado, "ABIERTO", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException($"No se puede iniciar el viaje. La Semana Operativa ({cicloFecha.Codigo}) para la fecha {fecha:dd/MM/yyyy} no está activa (Estado: {cicloFecha.Estado}).");
            }

            int? cicloId = (int)cicloFecha.Id;

            var primaryRutaId = dto.RutaLogisticaId;
            var observacionFinal = dto.Observacion ?? "Viaje iniciado por el chofer";
            if (dto.RutasLogisticasIds != null && dto.RutasLogisticasIds.Any())
            {
                if (!primaryRutaId.HasValue || primaryRutaId.Value <= 0)
                {
                    primaryRutaId = dto.RutasLogisticasIds.First();
                }
                var rutasTag = $"[RUTAS:{string.Join(",", dto.RutasLogisticasIds)}]";
                if (!observacionFinal.Contains("[RUTAS:"))
                {
                    observacionFinal = $"{rutasTag} {observacionFinal}".Trim();
                }
            }

            var sqlInsert = @"
                INSERT INTO TB_CONTROL_RUTAS
                (Fecha, UsuarioId, CicloId, TotalLitrosFinca, TotalLitrosReceptoria, DiferenciaLitros, PorcentajeMerma, Estado, ProcesoActualId, RutaLogisticaId, Observacion, CreatedAt, CreatedBy)
                VALUES (@fecha, @conductorEfectivo, @cicloId, 0, 0, 0, 0, 'ABIERTO', 1, @rutaLogisticaId, @observacion, DATEADD(hour, -4, GETUTCDATE()), @usuarioId);
                SELECT CAST(SCOPE_IDENTITY() AS BIGINT);";

            var nuevoId = await connection.ExecuteScalarAsync<long>(sqlInsert, new
            {
                fecha, conductorEfectivo, cicloId, 
                rutaLogisticaId = primaryRutaId,
                observacion = observacionFinal, usuarioId
            });

            // Si se especificÃ³ un CamionId, asociarlo a la planificaciÃ³n del viaje para que la cisterna figure en la App
            if (nuevoId > 0 && dto.CamionId.HasValue && dto.CamionId.Value > 0)
            {
                try
                {
                    await connection.ExecuteAsync(@"
                        IF NOT EXISTS (SELECT 1 FROM TB_PLANIFICACION_RUTAS_CHOFERES WHERE ControlRutaId = @nuevoId)
                        BEGIN
                            INSERT INTO TB_PLANIFICACION_RUTAS_CHOFERES
                            (Fecha, CamionId, ConductorId, RutaLogisticaId, ControlRutaId, Observacion, Activo, CreatedAt)
                            VALUES
                            (@fecha, @camionId, @conductorEfectivo, @primaryRutaId, @nuevoId, @obs, 1, DATEADD(hour, -4, GETUTCDATE()));
                        END",
                        new { fecha, camionId = dto.CamionId.Value, conductorEfectivo, primaryRutaId, nuevoId, obs = observacionFinal });
                }
                catch { /* Tolerante */ }
            }

            // Guardar lista de fincas planificadas del viaje en TB_PLANIFICACION_RUTAS_CHOFERES (SIN pre-insertar filas Litros=0 en TB_RUTAS_RECOLECCION)
            if (nuevoId > 0)
            {
                var fincasInicialesIds = new List<int>();
                if (dto.FincaIds != null && dto.FincaIds.Any())
                {
                    fincasInicialesIds.AddRange(dto.FincaIds);
                }
                else
                {
                    var rutasAConsultar = new List<int>();
                    if (primaryRutaId.HasValue && primaryRutaId.Value > 0) rutasAConsultar.Add(primaryRutaId.Value);
                    if (dto.RutasLogisticasIds != null && dto.RutasLogisticasIds.Any()) rutasAConsultar.AddRange(dto.RutasLogisticasIds);
                    rutasAConsultar = rutasAConsultar.Distinct().ToList();

                    if (rutasAConsultar.Any())
                    {
                        var fIdsRuta = await connection.QueryAsync<int>(@"
                            SELECT DISTINCT f.Id
                            FROM TB_FINCAS f
                            LEFT JOIN TB_RUTAS_LOGISTICA_FINCAS rlf ON rlf.FincaId = f.Id
                            WHERE (f.RutaId IN @rutasAConsultar OR rlf.RutaLogisticaId IN @rutasAConsultar)
                              AND f.Activo = 1
                              AND (f.IsDeleted = 0 OR f.IsDeleted IS NULL)",
                            new { rutasAConsultar });
                        fincasInicialesIds.AddRange(fIdsRuta);
                    }
                }

                var fincasUnicas = fincasInicialesIds.Distinct().ToList();
                if (fincasUnicas.Any())
                {
                    var fincasStr = string.Join(",", fincasUnicas);
                    try
                    {
                        var camionEfectivoId = (dto.CamionId.HasValue && dto.CamionId.Value > 0)
                            ? dto.CamionId.Value
                            : (await connection.ExecuteScalarAsync<int?>("SELECT TOP 1 Id FROM TB_CAMIONES WHERE UsuarioId = @conductorEfectivo AND Activo = 1", new { conductorEfectivo }) ?? 0);

                        var rutasIdsPlanList = new List<int>();
                        if (dto.RutasLogisticasIds != null) rutasIdsPlanList.AddRange(dto.RutasLogisticasIds.Where(x => x > 0));
                        if (primaryRutaId.HasValue && primaryRutaId.Value > 0 && !rutasIdsPlanList.Contains(primaryRutaId.Value))
                            rutasIdsPlanList.Insert(0, primaryRutaId.Value);
                        var rutasIdsPlanStr = rutasIdsPlanList.Count > 0 ? string.Join(",", rutasIdsPlanList.Distinct()) : null;

                        await connection.ExecuteAsync(@"
                            IF EXISTS (SELECT 1 FROM TB_PLANIFICACION_RUTAS_CHOFERES WHERE ControlRutaId = @nuevoId)
                            BEGIN
                                UPDATE TB_PLANIFICACION_RUTAS_CHOFERES
                                SET FincasIds = @fincasStr,
                                    TotalFincas = @totalFincas,
                                    RutaLogisticaId = COALESCE(RutaLogisticaId, @primaryRutaId),
                                    RutasIds = COALESCE(@rutasIdsPlanStr, RutasIds),
                                    ModifiedAt = DATEADD(hour, -4, GETUTCDATE())
                                WHERE ControlRutaId = @nuevoId;
                            END
                            ELSE
                            BEGIN
                                INSERT INTO TB_PLANIFICACION_RUTAS_CHOFERES
                                (Fecha, CamionId, ConductorId, RutaLogisticaId, RutasIds, ControlRutaId, FincasIds, TotalFincas, Observacion, Activo, CreatedAt)
                                VALUES
                                (@fecha, @camionEfectivoId, @conductorEfectivo, @primaryRutaId, @rutasIdsPlanStr, @nuevoId, @fincasStr, @totalFincas, @obs, 1, DATEADD(hour, -4, GETUTCDATE()));
                            END",
                            new { nuevoId, fincasStr, totalFincas = fincasUnicas.Count, primaryRutaId, rutasIdsPlanStr, fecha, camionEfectivoId, conductorEfectivo, obs = observacionFinal });
                    }
                    catch { /* Tolerante */ }
                }
            }

            // NotificaciÃ³n automÃ¡tica al chofer de asignaciÃ³n de ruta
            if (nuevoId > 0 && conductorEfectivo > 0)
            {
                try
                {
                    var nombresRutas = new List<string>();
                    if (dto.RutasLogisticasIds != null && dto.RutasLogisticasIds.Any())
                    {
                        var rNombres = await connection.QueryAsync<string>(
                            "SELECT Nombre FROM TB_RUTAS_LOGISTICA WHERE Id IN @ids",
                            new { ids = dto.RutasLogisticasIds });
                        nombresRutas.AddRange(rNombres);
                    }
                    else if (primaryRutaId.HasValue && primaryRutaId.Value > 0)
                    {
                        var rNom = await connection.QueryFirstOrDefaultAsync<string>(
                            "SELECT Nombre FROM TB_RUTAS_LOGISTICA WHERE Id = @id",
                            new { id = primaryRutaId.Value });
                        if (!string.IsNullOrWhiteSpace(rNom)) nombresRutas.Add(rNom);
                    }

                    var rutasStr = nombresRutas.Any() ? string.Join(", ", nombresRutas) : "Ruta Libre";
                    var choferNombre = await connection.QueryFirstOrDefaultAsync<string>(
                        "SELECT ISNULL(NombreCompleto, Username) FROM TB_USUARIOS WHERE Id = @id",
                        new { id = conductorEfectivo }) ?? "Chofer";

                    var esAsignacionParaOtro = conductorEfectivo != usuarioId;
                    var tituloCrear = esAsignacionParaOtro
                        ? $"🗺️ Nueva Ruta Asignada (Ticket #{nuevoId})"
                        : $"🎫 Nuevo Ticket #{nuevoId}";
                    var msgCrear = esAsignacionParaOtro
                        ? $"Se asignó el Ticket #{nuevoId} ({rutasStr}) a {choferNombre} para el {fecha:dd/MM/yyyy}."
                        : $"El chofer {choferNombre} creó el Ticket #{nuevoId} ({rutasStr}) para el {fecha:dd/MM/yyyy}.";
                    var tipoDbCrear = esAsignacionParaOtro ? "RUTA_ASIGNADA" : "TICKET_CREADO";

                    await TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.DespacharEventoAsync(
                        _connectionString,
                        _fcmService,
                        TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.EVT_TICKET_CREADO,
                        tipoDbCrear,
                        tituloCrear,
                        msgCrear,
                        fecha,
                        nuevoId,
                        actorUsuarioId: usuarioId,
                        choferDuenoId: conductorEfectivo,
                        pushData: new Dictionary<string, string> { ["tipo"] = tipoDbCrear, ["ticketId"] = nuevoId.ToString() });
                }
                catch { /* Tolerante */ }
            }

            // Registrar en historial inicial
            await connection.ExecuteAsync(@"
                INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                VALUES (@nuevoId, 1, GETDATE(), @usuarioId, 'Inicio de viaje / Apertura de ticket');",
                new { nuevoId, usuarioId });

            return nuevoId;
            }
            finally
            {
                try
                {
                    await connection.ExecuteAsync(
                        "EXEC sp_releaseapplock @Resource = @lockResource, @LockOwner = 'Session';",
                        new { lockResource = lockResourceCrear });
                }
                catch { }
            }
        }

        public async Task<bool> AdjuntarFotoFincaAsync(
            long controlRutaId,
            long rutaId,
            int? fincaId,
            string? fotoComprobante,
            int usuarioId,
            string rol,
            string? fotosEvidenciaJson = null,
            string? tituloEvidencia = null)
        {
            if (string.IsNullOrWhiteSpace(fotoComprobante) && string.IsNullOrWhiteSpace(fotosEvidenciaJson))
                return false;

            using var connection = new SqlConnection(_connectionString);
            await EnsureTableNotificacionesExistsAsync(connection);

            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT Id, UsuarioId FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId",
                new { controlRutaId });
            if (viaje == null) return false;

            bool esAdmin = rol.Contains("ADMIN", StringComparison.OrdinalIgnoreCase)
                        || rol.Equals("SUPERVISOR", StringComparison.OrdinalIgnoreCase)
                        || rol.Equals("GERENTE", StringComparison.OrdinalIgnoreCase);
            if (!esAdmin && (int)viaje.UsuarioId != usuarioId)
                throw new UnauthorizedAccessException("No tienes permiso para adjuntar fotos a este ticket.");

            long targetRutaId = 0;
            string? evidenciasActuales = null;
            if (rutaId > 0)
            {
                var row = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT TOP 1 Id, FotosEvidenciaJson FROM TB_RUTAS_RECOLECCION WHERE Id = @rutaId AND ControlRutaId = @controlRutaId",
                    new { rutaId, controlRutaId });
                if (row != null)
                {
                    targetRutaId = (long)row.Id;
                    evidenciasActuales = (string?)row.FotosEvidenciaJson;
                }
            }
            if (targetRutaId == 0 && fincaId.HasValue && fincaId.Value > 0)
            {
                var row = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT TOP 1 Id, FotosEvidenciaJson FROM TB_RUTAS_RECOLECCION WHERE ControlRutaId = @controlRutaId AND FincaId = @fincaId ORDER BY Id DESC",
                    new { controlRutaId, fincaId = fincaId.Value });
                if (row != null)
                {
                    targetRutaId = (long)row.Id;
                    evidenciasActuales = (string?)row.FotosEvidenciaJson;
                }
            }
            if (targetRutaId == 0) return false;

            // Si viene una foto individual etiquetada como evidencia de observación (cola 2G Expo), agregarla al arreglo FotosEvidenciaJson sin pisar las anteriores
            string? finalFotoComprobante = null;
            string? finalEvidenciasJson = null;

            if (!string.IsNullOrWhiteSpace(fotosEvidenciaJson))
            {
                finalEvidenciasJson = fotosEvidenciaJson;
                if (!string.IsNullOrWhiteSpace(fotoComprobante) && string.IsNullOrWhiteSpace(tituloEvidencia))
                {
                    finalFotoComprobante = fotoComprobante;
                }
            }
            else if (!string.IsNullOrWhiteSpace(tituloEvidencia) && !string.IsNullOrWhiteSpace(fotoComprobante))
            {
                var lista = new List<Dictionary<string, string>>();
                if (!string.IsNullOrWhiteSpace(evidenciasActuales))
                {
                    try
                    {
                        var parsed = System.Text.Json.JsonSerializer.Deserialize<List<Dictionary<string, string>>>(evidenciasActuales);
                        if (parsed != null) lista = parsed;
                    }
                    catch { }
                }
                if (!lista.Any(x => x.TryGetValue("imagen", out var img) && string.Equals(img, fotoComprobante, StringComparison.Ordinal)))
                {
                    lista.Add(new Dictionary<string, string>
                    {
                        ["titulo"] = tituloEvidencia.Trim(),
                        ["imagen"] = fotoComprobante
                    });
                }
                finalEvidenciasJson = System.Text.Json.JsonSerializer.Serialize(lista);
            }
            else if (!string.IsNullOrWhiteSpace(fotoComprobante))
            {
                finalFotoComprobante = fotoComprobante;
            }

            var rows = await connection.ExecuteAsync(@"
                UPDATE TB_RUTAS_RECOLECCION
                SET FotoComprobante = COALESCE(@finalFotoComprobante, FotoComprobante),
                    FotosEvidenciaJson = COALESCE(@finalEvidenciasJson, FotosEvidenciaJson),
                    ModifiedAt = DATEADD(hour, -4, GETUTCDATE()),
                    ModifiedBy = @usuarioId
                WHERE Id = @targetRutaId AND ControlRutaId = @controlRutaId",
                new { finalFotoComprobante, finalEvidenciasJson, usuarioId, targetRutaId, controlRutaId });

            // Si llegó una foto de recibo (ej. cola offline 2G al recuperar señal), verificar litros con Gemini en segundo plano
            if (rows > 0 && !string.IsNullOrWhiteSpace(finalFotoComprobante))
            {
                try
                {
                    var infoRuta = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                        SELECT r.FincaId, r.Litros, cr.UsuarioId AS ChoferId, cr.CodigoTicket, cr.Fecha,
                               ISNULL(f.Nombre, 'Finca #' + CAST(r.FincaId AS varchar(10))) AS FincaNombre
                        FROM TB_RUTAS_RECOLECCION r
                        INNER JOIN TB_CONTROL_RUTAS cr ON cr.Id = r.ControlRutaId
                        LEFT JOIN TB_FINCAS f ON f.Id = r.FincaId
                        WHERE r.Id = @targetRutaId",
                        new { targetRutaId });
                    if (infoRuta != null && Convert.ToDecimal(infoRuta.Litros ?? 0) > 0)
                    {
                        DispararVerificacionOcrReciboBackground(
                            controlRutaId,
                            targetRutaId,
                            (int)infoRuta.FincaId,
                            Convert.ToDecimal(infoRuta.Litros),
                            finalFotoComprobante,
                            (int)(infoRuta.ChoferId ?? usuarioId),
                            (string?)infoRuta.FincaNombre,
                            infoRuta.CodigoTicket?.ToString() ?? controlRutaId.ToString(),
                            infoRuta.Fecha != null ? (DateTime)infoRuta.Fecha : DateTime.UtcNow.AddHours(-4));
                    }
                }
                catch { /* Tolerante */ }
            }

            return rows > 0;
        }

        public async Task<IEnumerable<RutaItemDto>> ObtenerFincasDeViajeAsync(long controlRutaId, bool soloConLitros = false)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureTableNotificacionesExistsAsync(connection);

            // Auto-enlazar recolecciones huérfanas SOLO si es el único ticket de ese conductor en esa fecha
            // (nunca mezclar fincas cuando el mismo chofer tiene 2+ tickets el mismo día)
            try
            {
                var viajeInfo = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT TOP 1 UsuarioId, Fecha FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
                if (viajeInfo != null && viajeInfo.UsuarioId != null && viajeInfo.Fecha != null)
                {
                    int uId = (int)viajeInfo.UsuarioId;
                    DateTime fViaje = (DateTime)viajeInfo.Fecha;
                    var otrosTicketsMismoDia = await connection.ExecuteScalarAsync<int>(@"
                        SELECT COUNT(1) FROM TB_CONTROL_RUTAS
                        WHERE UsuarioId = @uId AND CAST(Fecha AS DATE) = CAST(@fViaje AS DATE) AND Id <> @controlRutaId",
                        new { uId, fViaje, controlRutaId });
                    if (otrosTicketsMismoDia == 0)
                    {
                        await connection.ExecuteAsync(@"
                            UPDATE TB_RUTAS_RECOLECCION
                            SET ControlRutaId = @controlRutaId
                            WHERE UsuarioId = @uId 
                              AND CAST(Fecha AS DATE) = CAST(@fViaje AS DATE) 
                              AND ControlRutaId IS NULL",
                            new { controlRutaId, uId, fViaje });
                    }
                }
            }
            catch { /* Tolerante */ }

            var filtroLitros = soloConLitros ? " AND (r.Litros > 0)" : "";

            var sql = $@"
                SELECT 
                    r.Id AS Id,
                    r.Fecha AS Fecha,
                    r.FincaId AS FincaId,
                    ISNULL(f.Nombre, 'Finca #' + CAST(r.FincaId AS varchar(10))) AS FincaNombre,
                    ISNULL(f.Propietario, '-') AS Propietario,
                    ISNULL(f.TipoServicioId, 1) AS TipoServicioId,
                    f.CompaniaId AS CompaniaId,
                    comp.Nombre AS CompaniaNombre,
                    r.UsuarioId AS ConductorId,
                    ISNULL(u.NombreCompleto, 'Conductor') AS ConductorNombre,
                    r.Litros AS Litros,
                    r.EsAcida AS EsAcida,
                    ISNULL(r.TipoLeche, 'VACA') AS TipoLeche,
                    ISNULL(f.TieneDosTiposLeche, 0) AS TieneDosTiposLeche,
                    ISNULL(r.PrecioLitroUSDAplicado, CASE WHEN r.EsAcida = 1 THEN ISNULL(f.PrecioLitroAcidaUSD, 0) ELSE ISNULL(f.PrecioLitroUSD, 0) END) AS PrecioLitroUSD,
                    r.Observacion AS Observacion,
                    r.FotoComprobante AS FotoComprobante,
                    r.FotosEvidenciaJson AS FotosEvidenciaJson,
                    r.OcrReciboEstado AS OcrReciboEstado,
                    r.OcrReciboLitrosDetectados AS OcrReciboLitrosDetectados,
                    r.OcrReciboMensaje AS OcrReciboMensaje,
                    r.CicloId AS CicloId,
                    r.CicloLiquidacionId AS CicloLiquidacionId,
                    cl.Codigo AS CicloLiquidacionCodigo,
                    ISNULL(r.EsDiferido, 0) AS EsDiferido,
                    r.LitrosOriginales AS LitrosOriginales,
                    r.RecoleccionOrigenId AS RecoleccionOrigenId,
                    r.ControlRutaId AS ControlRutaId,
                    r.CreatedAt AS CreatedAt,
                    r.ModifiedAt AS ModifiedAt,
                    1 AS PuedeModificar
                FROM TB_RUTAS_RECOLECCION r
                LEFT JOIN TB_FINCAS f ON r.FincaId = f.Id
                LEFT JOIN TB_USUARIOS u ON r.UsuarioId = u.Id
                LEFT JOIN TB_COMPANIAS comp ON f.CompaniaId = comp.Id
                LEFT JOIN TB_CICLOS_OPERATIVOS cl ON r.CicloLiquidacionId = cl.Id
                WHERE r.ControlRutaId = @controlRutaId
                   {filtroLitros}
                ORDER BY COALESCE(r.CreatedAt, r.Fecha) ASC, r.Id ASC";

            return await connection.QueryAsync<RutaItemDto>(sql, new { controlRutaId });
        }

        private async Task ValidarTicketTieneFincasYLitrosAsync(SqlConnection connection, long controlRutaId)
        {
            var resumen = await connection.QueryFirstOrDefaultAsync<(int CantFincas, decimal TotalLitros)>(@"
                SELECT
                    COUNT(1) AS CantFincas,
                    ISNULL(SUM(Litros), 0) AS TotalLitros
                FROM TB_RUTAS_RECOLECCION
                WHERE ControlRutaId = @controlRutaId
                  AND ISNULL(Litros, 0) > 0",
                new { controlRutaId });

            if (resumen.CantFincas <= 0 || resumen.TotalLitros <= 0)
            {
                throw new InvalidOperationException(
                    "No se puede enviar a Receptoría un ticket sin fincas ni litros asociados. Registra al menos una finca con litros antes de despachar."
                );
            }
        }

        public async Task<bool> EnviarAReceptoriaAsync(long controlRutaId, int usuarioId, string? observacion)
        {
            using var connection = new SqlConnection(_connectionString);
            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) return false;

            await ValidarTicketTieneFincasYLitrosAsync(connection, controlRutaId);

            var rows = await connection.ExecuteAsync(@"
                UPDATE TB_CONTROL_RUTAS
                SET ProcesoActualId = 2,
                    TipoDestino = 'RECEPTORIA',
                    FechaLlegadaReceptoria = DATEADD(hour, -4, GETUTCDATE()),
                    ModifiedAt = DATEADD(hour, -4, GETUTCDATE()),
                    ModifiedBy = @usuarioId
                WHERE Id = @controlRutaId",
                new { controlRutaId, usuarioId });

            await connection.ExecuteAsync(@"
                INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                VALUES (@controlRutaId, 2, DATEADD(hour, -4, GETUTCDATE()), @usuarioId, @obs);",
                new { controlRutaId, usuarioId, obs = observacion ?? "Viaje despachado y enviado a ReceptorÃ­a" });

            if (rows > 0)
            {
                try
                {
                    int? chofId = viaje.UsuarioId != null ? Convert.ToInt32(viaje.UsuarioId) : (int?)null;
                    DateTime fechaV = viaje.Fecha != null ? (DateTime)viaje.Fecha : DateTime.Today;
                    int totalLts = viaje.TotalLitrosFinca != null ? Convert.ToInt32(viaje.TotalLitrosFinca) : 0;
                    var chofNom = chofId.HasValue
                        ? (await connection.QueryFirstOrDefaultAsync<string>("SELECT ISNULL(NombreCompleto, Username) FROM TB_USUARIOS WHERE Id = @id", new { id = chofId.Value }) ?? "Chofer")
                        : "Chofer";
                    await TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.DespacharEventoAsync(
                        _connectionString,
                        _fcmService,
                        TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.EVT_ENVIADO_RECEPTORIA,
                        "ENVIADO_RECEPTORIA",
                        $"🏭 Ticket #{controlRutaId} enviado a Receptoría",
                        $"{chofNom} despachó el Ticket #{controlRutaId} con {totalLts:N0} L a Receptoría para verificación.",
                        fechaV,
                        controlRutaId,
                        actorUsuarioId: usuarioId,
                        choferDuenoId: chofId,
                        pushData: new Dictionary<string, string> { ["tipo"] = "ENVIADO_RECEPTORIA", ["ticketId"] = controlRutaId.ToString() });
                }
                catch { /* tolerante */ }
            }

            // Los choferes ya no requieren permiso para crear tickets: no se revoca nada al despachar.

            return rows > 0;
        }

        public async Task<bool> RecibirEnReceptoriaAsync(long controlRutaId, RecibirEnReceptoriaDto dto, int usuarioId)
        {
            using var connection = new SqlConnection(_connectionString);
            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) return false;

            int totalFincaBruto = Convert.ToInt32(viaje.TotalLitrosFinca ?? 0);
            int totalDespachadoExterno = await connection.ExecuteScalarAsync<int>(@"
                SELECT ISNULL(SUM(cc.LitrosDespachados), 0)
                FROM TB_CONTROL_COMPANIAS cc
                INNER JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                WHERE cc.ControlRutaId = @controlRutaId
                  AND ISNULL(c.EsPrincipal, 0) = 0
                  AND UPPER(ISNULL(c.Nombre, '')) NOT LIKE '%RECEPTORIA%'
                  AND UPPER(ISNULL(c.Nombre, '')) NOT LIKE '%RECEPTORÃA%'
                  AND UPPER(ISNULL(c.Nombre, '')) NOT LIKE '%PLANTA PRINCIPAL%';",
                new { controlRutaId });
            int totalFinca = totalDespachadoExterno > 0 ? Math.Max(0, totalFincaBruto - totalDespachadoExterno) : totalFincaBruto;

            // Desglose separado por Tipo de Leche (VACA / BUFALA / ACIDA) + Compañías de Transporte enviadas a Receptoría (100% dinámico)
            var desgloseRegistros = new List<(string TipoLeche, int Litros, string ObservacionRegistro, string ResumenCorto, int TipoServicioId, int? LitrosCampoAsignados)>();
            if ((dto.LitrosRecibidosVaca ?? 0) > 0)
            {
                int lts = dto.LitrosRecibidosVaca!.Value;
                desgloseRegistros.Add(("VACA", lts, $"Descarga en Receptoría (VACA) desde Viaje #{controlRutaId}", $"VACA: {lts} L", 1, null));
            }
            if ((dto.LitrosRecibidosBufala ?? 0) > 0)
            {
                int lts = dto.LitrosRecibidosBufala!.Value;
                desgloseRegistros.Add(("BUFALA", lts, $"Descarga en Receptoría (BUFALA) desde Viaje #{controlRutaId}", $"BUFALA: {lts} L", 1, null));
            }
            if ((dto.LitrosRecibidosAcida ?? 0) > 0)
            {
                int lts = dto.LitrosRecibidosAcida!.Value;
                desgloseRegistros.Add(("ACIDA", lts, $"Descarga en Receptoría (ACIDA) desde Viaje #{controlRutaId}", $"ACIDA: {lts} L", 1, null));
            }

            var etiquetasTransporte = new List<string>();
            if (dto.DesgloseTransporte != null && dto.DesgloseTransporte.Any())
            {
                foreach (var itemTr in dto.DesgloseTransporte.Where(x => x.LitrosRecibidos > 0))
                {
                    var compNom = string.IsNullOrWhiteSpace(itemTr.CompaniaNombre)
                        ? "TRANSPORTE"
                        : itemTr.CompaniaNombre.Trim().ToUpperInvariant();
                    var tipoNorm = string.IsNullOrWhiteSpace(itemTr.TipoLeche)
                        ? "VACA"
                        : itemTr.TipoLeche.Trim().ToUpperInvariant();
                    int difTr = itemTr.LitrosRecibidos - itemTr.LitrosCampo;
                    string tagTr = $"[TRANSPORTE {compNom}: {itemTr.LitrosRecibidos} L recibidos en Receptoría (Campo: {itemTr.LitrosCampo} L, Dif: {difTr:+0;-0;0} L)]";
                    etiquetasTransporte.Add(tagTr);
                    desgloseRegistros.Add((
                        tipoNorm,
                        itemTr.LitrosRecibidos,
                        $"{tagTr} • Viaje #{controlRutaId}" + (!string.IsNullOrWhiteSpace(dto.Observacion) ? $" • {dto.Observacion.Trim()}" : ""),
                        $"TRANSPORTE {compNom}: {itemTr.LitrosRecibidos} L",
                        2,
                        itemTr.LitrosCampo > 0 ? itemTr.LitrosCampo : itemTr.LitrosRecibidos
                    ));
                }
            }

            int litrosRecibidosTotal = dto.LitrosRecibidos > 0
                ? dto.LitrosRecibidos
                : desgloseRegistros.Sum(x => x.Litros);

            if (desgloseRegistros.Count == 0 && litrosRecibidosTotal > 0)
            {
                var tipoFallback = string.IsNullOrWhiteSpace(dto.TipoLeche) ? "VACA" : dto.TipoLeche.Trim().ToUpperInvariant();
                desgloseRegistros.Add((tipoFallback, litrosRecibidosTotal, $"Descarga en Receptoría ({tipoFallback}) desde Viaje #{controlRutaId}", $"{tipoFallback}: {litrosRecibidosTotal} L", 1, totalFinca > 0 ? totalFinca : (int?)null));
            }

            string resumenDesgloseTxt = desgloseRegistros.Count > 0
                ? string.Join(" | ", desgloseRegistros.Select(x => x.ResumenCorto))
                : $"{litrosRecibidosTotal} L";

            string obsNotaTransporte = etiquetasTransporte.Count > 0
                ? string.Join(" ", etiquetasTransporte)
                : string.Empty;
            string obsCombinadaTicket = string.Join(" | ", new[]
            {
                Convert.ToString(viaje.Observacion ?? "")?.Trim(),
                obsNotaTransporte,
                dto.Observacion?.Trim()
            }.Where(s => !string.IsNullOrWhiteSpace(s)).Distinct());

            int diferenciaRec = totalFinca - litrosRecibidosTotal;
            decimal porcentajeRec = totalFinca > 0 ? Math.Round((Math.Abs(diferenciaRec) * 100.0m) / totalFinca, 2) : 0;

            if (dto.Accion == "DEJAR_EN_RECEPTORIA")
            {
                // La leche se queda en receptoría -> entrada concluida con éxito
                string estado = "FINALIZADO";
                var rows = await connection.ExecuteAsync(@"
                    UPDATE TB_CONTROL_RUTAS
                    SET LitrosRecibidosReceptoria = @litrosRecibidos,
                        DiferenciaReceptoria = @diferenciaRec,
                        TotalLitrosReceptoria = @litrosRecibidos,
                        DiferenciaLitros = @diferenciaRec,
                        PorcentajeMerma = @porcentajeRec,
                        MermaTotalLitros = @diferenciaRec,
                        Observacion = CASE WHEN LEN(@obsCombinadaTicket) > 0 THEN @obsCombinadaTicket ELSE Observacion END,
                        ProcesoActualId = 4,
                        Estado = @estado,
                        FechaLlegadaReceptoria = ISNULL(FechaLlegadaReceptoria, DATEADD(hour, -4, GETUTCDATE())),
                        CerradoPor = @usuarioId,
                        ModifiedAt = DATEADD(hour, -4, GETUTCDATE()),
                        ModifiedBy = @usuarioId
                    WHERE Id = @controlRutaId",
                    new { litrosRecibidos = litrosRecibidosTotal, diferenciaRec, porcentajeRec, obsCombinadaTicket, estado, usuarioId, controlRutaId });

                await connection.ExecuteAsync(@"
                    INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                    VALUES (@controlRutaId, 4, DATEADD(hour, -4, GETUTCDATE()), @usuarioId, @obs);",
                    new
                    {
                        controlRutaId,
                        usuarioId,
                        obs = $"Leche descargada en Receptoría ({resumenDesgloseTxt} • Dif: {diferenciaRec:+0;-0;0} L). Cierre del viaje. {obsNotaTransporte} {dto.Observacion}".Trim()
                    });

                // Registrar entrada a Receptoría en TB_ENTREGAS_COMPANIA (evitar duplicados si ya existe)
                var compReceptoriaId = await connection.ExecuteScalarAsync<int?>(
                    @"SELECT TOP 1 Id FROM TB_COMPANIAS 
                      WHERE Activo = 1 
                      ORDER BY CASE 
                        WHEN EsPrincipal = 1 THEN 0
                        WHEN UPPER(Nombre) LIKE '%RECEPTOR%' THEN 1 
                        WHEN UPPER(Nombre) LIKE '%PLANTA%' THEN 2 
                        ELSE 3 END, Id ASC")
                    ?? await connection.ExecuteScalarAsync<int?>("SELECT TOP 1 Id FROM TB_COMPANIAS WHERE Activo = 1 ORDER BY Id ASC")
                    ?? throw new InvalidOperationException("No existe ninguna compañía activa configurada como Receptoría Principal en TB_COMPANIAS.");

                // Reemplazar entradas previas de receptoría de este mismo viaje para guardar el desglose exacto por TipoLeche y Transporte
                await connection.ExecuteAsync(@"
                    DELETE FROM TB_ENTREGAS_COMPANIA
                    WHERE ControlRutaId = @controlRutaId
                      AND CompaniaId = @compReceptoriaId
                      AND ControlCompaniaId IS NULL;",
                    new { controlRutaId, compReceptoriaId });

                foreach (var itemReg in desgloseRegistros)
                {
                    await connection.ExecuteAsync(@"
                        INSERT INTO TB_ENTREGAS_COMPANIA (CicloId, CompaniaId, UsuarioId, Fecha, Litros, TipoLeche, Observacion, ControlRutaId, TipoMovimiento, TipoServicioId, LitrosCampoAsignados, CreatedAt, CreatedBy)
                        VALUES (@cicloId, @compReceptoriaId, @choferId, @fecha, @litros, @tipoLeche, @obs, @controlRutaId, 'ENTRADA_SILO', @tipoServicioId, @litrosCampoAsignados, DATEADD(hour, -4, GETUTCDATE()), @usuarioId);",
                        new
                        {
                            cicloId = (int?)viaje.CicloId,
                            compReceptoriaId,
                            choferId = (int)viaje.UsuarioId,
                            fecha = (DateTime)viaje.Fecha,
                            litros = itemReg.Litros,
                            tipoLeche = itemReg.TipoLeche,
                            obs = itemReg.ObservacionRegistro,
                            controlRutaId,
                            tipoServicioId = itemReg.TipoServicioId,
                            litrosCampoAsignados = itemReg.LitrosCampoAsignados,
                            usuarioId
                        });
                }

                try
                {
                    await connection.ExecuteAsync(@"
                        UPDATE TB_CONTROL_COMPANIAS
                        SET LitrosRecibidosCompania = @litrosRecibidos,
                            DiferenciaLitros = @diferenciaRec,
                            PorcentajeMerma = @porcentajeRec,
                            Estado = 'FINALIZADO',
                            FechaEntrega = ISNULL(FechaEntrega, GETDATE()),
                            ModifiedAt = GETDATE(),
                            ModifiedBy = @usuarioId
                        WHERE ControlRutaId = @controlRutaId
                          AND Estado != 'FINALIZADO'
                          AND CompaniaId IN (
                              SELECT Id FROM TB_COMPANIAS
                              WHERE Id = @compReceptoriaId
                                 OR UPPER(ISNULL(Nombre, '')) LIKE '%RECEPTORIA%'
                                 OR UPPER(ISNULL(Nombre, '')) LIKE '%RECEPTORÃA%'
                                 OR UPPER(ISNULL(Nombre, '')) LIKE '%PLANTA PRINCIPAL%'
                          );",
                        new { litrosRecibidos = dto.LitrosRecibidos, diferenciaRec, porcentajeRec, usuarioId, controlRutaId, compReceptoriaId });
                }
                catch { /* Tolerante */ }

                try
                {
                    var valAntRec = $"Finca: {totalFinca} L, Estado anterior: {viaje.Estado}";
                    var valNueRec = $"Recibido en Receptoría: {litrosRecibidosTotal} L ({resumenDesgloseTxt}), Dif: {diferenciaRec} L";
                    await connection.ExecuteAsync(@"
                        INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                        (ControlRutaId, TipoEntidad, EntidadId, TipoAccion, ValoresAnteriores, ValoresNuevos, Motivo, UsuarioId, Fecha)
                        VALUES (@controlRutaId, 'RECEPTORIA', @controlRutaId, 'RECIBIR_RECEPTORIA', @valAntRec, @valNueRec, @motivo, @usuarioId, GETDATE());",
                        new { controlRutaId, valAntRec, valNueRec, motivo = string.IsNullOrWhiteSpace(dto.Observacion) ? "Recepción confirmada en silos de Receptoría" : dto.Observacion, usuarioId });
                }
                catch { }

                if (rows > 0)
                {
                    try
                    {
                        int? chofId = viaje.UsuarioId != null ? Convert.ToInt32(viaje.UsuarioId) : (int?)null;
                        DateTime fechaV = viaje.Fecha != null ? (DateTime)viaje.Fecha : DateTime.Today;
                        await TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.DespacharEventoAsync(
                            _connectionString,
                            _fcmService,
                            TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.EVT_TICKET_FINALIZADO,
                            "TICKET_FINALIZADO",
                            $"✅ Ticket #{controlRutaId} recibido y finalizado",
                            $"Receptoría confirmó {dto.LitrosRecibidos:N0} L del Ticket #{controlRutaId} (Fincas: {totalFinca:N0} L).",
                            fechaV,
                            controlRutaId,
                            actorUsuarioId: usuarioId,
                            choferDuenoId: chofId,
                            pushData: new Dictionary<string, string> { ["tipo"] = "TICKET_FINALIZADO", ["ticketId"] = controlRutaId.ToString() });
                    }
                    catch { /* tolerante */ }
                }

                return rows > 0;
            }
            else
            {
                // RECARGAR_Y_DESPACHAR -> Sale a compaÃ±Ã­a
                int recarga = dto.LitrosCargadosAdicional ?? 0;
                int totalLitrosDespacho = dto.LitrosRecibidos + recarga;
                int choferDespacho = (viaje.UsuarioId != null && (int)viaje.UsuarioId > 0) ? (int)viaje.UsuarioId : usuarioId;
                var fecha = (DateTime)viaje.Fecha;
                var cicloId = (int?)viaje.CicloId;

                var insertCompSql = @"
                    INSERT INTO TB_CONTROL_COMPANIAS 
                    (Fecha, UsuarioId, CompaniaId, CicloId, LitrosDespachados, LitrosRecibidosCompania, DiferenciaLitros, PorcentajeMerma, Estado, TipoLeche, Observacion, ControlRutaId, TipoMovimiento, TipoServicioId, FechaSalida, CreatedAt, CreatedBy)
                    VALUES 
                    (@fecha, @choferDespacho, @companiaId, @cicloId, @litrosDespacho, NULL, 0, 0.00, 'EN VIA', @tipoLeche, @obs, @controlRutaId, 'SALIDA_PLANTA', ISNULL((SELECT TOP 1 TipoServicioId FROM TB_COMPANIAS WHERE Id = @companiaId), 1), GETDATE(), GETDATE(), @usuarioId);
                    SELECT CAST(SCOPE_IDENTITY() AS BIGINT);";

                int primerCompaniaId = 0;
                int totalDespachadoReal = 0;

                if (dto.Destinos != null && dto.Destinos.Count > 0)
                {
                    foreach (var d in dto.Destinos)
                    {
                        int ltsItem = d.LitrosDespachados > 0 ? d.LitrosDespachados : d.Litros;
                        if (d.CompaniaId <= 0 || ltsItem <= 0) continue;
                        if (primerCompaniaId == 0) primerCompaniaId = d.CompaniaId;

                        var tipoLeche = string.IsNullOrWhiteSpace(d.TipoLeche) ? "VACA" : d.TipoLeche.Trim().ToUpper();
                        var obsItem = $"Recarga y Despacho desde ReceptorÃ­a (Viaje #{controlRutaId}). {d.Observacion ?? dto.Observacion}".Trim();

                        await connection.ExecuteAsync(insertCompSql, new
                        {
                            fecha,
                            choferDespacho,
                            companiaId = d.CompaniaId,
                            cicloId,
                            litrosDespacho = ltsItem,
                            tipoLeche,
                            obs = obsItem,
                            controlRutaId,
                            usuarioId
                        });
                        totalDespachadoReal += ltsItem;
                    }
                }
                else if (dto.CompaniaDestinoId.HasValue && dto.CompaniaDestinoId.Value > 0)
                {
                    primerCompaniaId = dto.CompaniaDestinoId.Value;
                    var tipoLeche = "VACA";
                    var obsItem = $"Recarga y Despacho desde ReceptorÃ­a (Viaje #{controlRutaId}). {dto.Observacion}".Trim();
                    await connection.ExecuteAsync(insertCompSql, new
                    {
                        fecha,
                        choferDespacho,
                        companiaId = primerCompaniaId,
                        cicloId,
                        litrosDespacho = totalLitrosDespacho,
                        tipoLeche,
                        obs = obsItem,
                        controlRutaId,
                        usuarioId
                    });
                    totalDespachadoReal = totalLitrosDespacho;
                }

                if (primerCompaniaId == 0 && dto.CompaniaDestinoId.HasValue)
                {
                    primerCompaniaId = dto.CompaniaDestinoId.Value;
                }

                int finalDespachado = totalDespachadoReal > 0 ? totalDespachadoReal : totalLitrosDespacho;

                var rows = await connection.ExecuteAsync(@"
                    UPDATE TB_CONTROL_RUTAS
                    SET LitrosRecibidosReceptoria = @litrosRecibidos,
                        DiferenciaReceptoria = @diferenciaRec,
                        LitrosCargadosAdicional = @recarga,
                        TotalLitrosReceptoria = @litrosRecibidos,
                        CompaniaDestinoId = @primerCompaniaId,
                        TipoDestino = 'RECEPTORIA_Y_COMPANIA',
                        ProcesoActualId = 3,
                        Estado = 'RECEPCIONADO',
                        FechaLlegadaReceptoria = ISNULL(FechaLlegadaReceptoria, GETDATE()),
                        FechaSalida = GETDATE(),
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @usuarioId
                    WHERE Id = @controlRutaId",
                    new
                    {
                        litrosRecibidos = dto.LitrosRecibidos,
                        diferenciaRec,
                        recarga,
                        primerCompaniaId = primerCompaniaId > 0 ? primerCompaniaId : (int?)null,
                        usuarioId,
                        controlRutaId
                    });

                await connection.ExecuteAsync(@"
                    INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                    VALUES (@controlRutaId, 3, GETDATE(), @usuarioId, @obs);",
                    new
                    {
                        controlRutaId,
                        usuarioId,
                        obs = $"RecepciÃ³n verificada ({dto.LitrosRecibidos} L). Recarga adicional: {recarga} L. Despachado a CompaÃ±Ã­a ({finalDespachado} L). {dto.Observacion}".Trim()
                    });

                try
                {
                    await connection.ExecuteAsync(@"
                        INSERT INTO TB_LOG_MODIFICACIONES_CONTROL 
                        (ControlRutaId, TipoEntidad, EntidadId, TipoAccion, ValoresAnteriores, ValoresNuevos, Motivo, UsuarioId, Fecha)
                        VALUES 
                        (@controlRutaId, 'RECEPTORIA', @controlRutaId, 'RECARGAR_Y_DESPACHAR', @valAnt, @valNue, @motivo, @usuarioId, GETDATE());",
                        new
                        {
                            controlRutaId,
                            valAnt = $"LitrosFinca={totalFinca}",
                            valNue = $"LitrosRecibidos={dto.LitrosRecibidos}, RecargaSilos={recarga}, TotalDespachado={finalDespachado}, CompaniaId={primerCompaniaId}",
                            motivo = $"Recarga y despacho a compaÃ±Ã­a desde ReceptorÃ­a. {dto.Observacion}".Trim(),
                            usuarioId
                        });
                }
                catch { /* Tolerante */ }

                return rows > 0;
            }
        }

        public async Task<bool> EntregarDirectoCompaniaAsync(long controlRutaId, EntregarDirectoCompaniaDto dto, int usuarioId)
        {
            using var connection = new SqlConnection(_connectionString);
            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) return false;

            int totalFinca = (int)viaje.TotalLitrosFinca;
            int diferencia = totalFinca - dto.LitrosEntregados;
            decimal porcentaje = totalFinca > 0 ? Math.Round((Math.Abs(diferencia) * 100.0m) / totalFinca, 2) : 0;
            string estado = diferencia == 0 ? "CUADRADO" : (porcentaje > 5 ? "MERMA_EXCESIVA" : "PENDIENTE");

            var rows = await connection.ExecuteAsync(@"
                UPDATE TB_CONTROL_RUTAS
                SET TipoDestino = 'COMPANIA_DIRECTA',
                    CompaniaDestinoId = @companiaDestinoId,
                    LitrosEntregadosCompania = @litrosEntregados,
                    DiferenciaCompania = @diferencia,
                    MermaTotalLitros = @diferencia,
                    TotalLitrosReceptoria = @litrosEntregados,
                    DiferenciaLitros = @diferencia,
                    PorcentajeMerma = @porcentaje,
                    ProcesoActualId = 3,
                    Estado = @estado,
                    FechaEntregaCompania = GETDATE(),
                    ModifiedAt = GETDATE(),
                    ModifiedBy = @usuarioId
                WHERE Id = @controlRutaId",
                new { companiaDestinoId = dto.CompaniaDestinoId, litrosEntregados = dto.LitrosEntregados, diferencia, porcentaje, estado, usuarioId, controlRutaId });

            await connection.ExecuteAsync(@"
                INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                VALUES (@controlRutaId, 3, GETDATE(), @usuarioId, @obs);",
                new
                {
                    controlRutaId,
                    usuarioId,
                    obs = $"Entrega directa a CompaÃ±Ã­a ID: {dto.CompaniaDestinoId}. Litros entregados: {dto.LitrosEntregados} L (Dif: {diferencia:+0;-0;0} L). {dto.Observacion}".Trim()
                });

            // Registrar entrega en TB_ENTREGAS_COMPANIA (evitar duplicados si ya existe)
            var entregaDirExistenteId = await connection.ExecuteScalarAsync<int?>(
                "SELECT TOP 1 Id FROM TB_ENTREGAS_COMPANIA WHERE ControlRutaId = @controlRutaId AND CompaniaId = @companiaId",
                new { controlRutaId, companiaId = dto.CompaniaDestinoId });

            if (entregaDirExistenteId.HasValue)
            {
                await connection.ExecuteAsync(@"
                    UPDATE TB_ENTREGAS_COMPANIA
                    SET Litros = @litros,
                        Observacion = @obs,
                        Fecha = @fecha,
                        UsuarioId = @choferId,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @usuarioId
                    WHERE Id = @entregaDirExistenteId;",
                    new
                    {
                        entregaDirExistenteId = entregaDirExistenteId.Value,
                        litros = dto.LitrosEntregados,
                        obs = $"Entrega directa desde Viaje #{controlRutaId}. {dto.Observacion}".Trim(),
                        fecha = (DateTime)viaje.Fecha,
                        choferId = (int)viaje.UsuarioId,
                        usuarioId
                    });
            }
            else
            {
                await connection.ExecuteAsync(@"
                    INSERT INTO TB_ENTREGAS_COMPANIA (CicloId, CompaniaId, UsuarioId, Fecha, Litros, Observacion, ControlRutaId, TipoMovimiento, TipoServicioId, LitrosCampoAsignados, CreatedAt, CreatedBy)
                    VALUES (@cicloId, @companiaId, @choferId, @fecha, @litros, @obs, @controlRutaId, 'ENTREGA_DIRECTA', ISNULL((SELECT TOP 1 TipoServicioId FROM TB_COMPANIAS WHERE Id = @companiaId), 1), @litros, GETDATE(), @usuarioId);",
                    new
                    {
                        cicloId = (int?)viaje.CicloId,
                        companiaId = dto.CompaniaDestinoId,
                        choferId = (int)viaje.UsuarioId,
                        fecha = (DateTime)viaje.Fecha,
                        litros = dto.LitrosEntregados,
                        obs = $"Entrega directa desde Viaje #{controlRutaId}. {dto.Observacion}".Trim(),
                        controlRutaId,
                        usuarioId
                    });
            }

            return rows > 0;
        }

        public async Task<bool> RegistrarEntregaPlantaAsync(long controlRutaId, RegistrarEntregaPlantaDto dto, int usuarioId)
        {
            using var connection = new SqlConnection(_connectionString);
            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) return false;

            int litrosRecibidosRec = viaje.LitrosRecibidosReceptoria ?? (int)viaje.TotalLitrosFinca;
            int recarga = (int)(viaje.LitrosCargadosAdicional ?? 0);
            int totalSaliendo = litrosRecibidosRec + recarga;

            int difPlanta = totalSaliendo - dto.LitrosEntregados;
            int difRec = (int)(viaje.DiferenciaReceptoria ?? 0);
            int mermaTotal = difRec + difPlanta;

            var rows = await connection.ExecuteAsync(@"
                UPDATE TB_CONTROL_RUTAS
                SET LitrosEntregadosCompania = @litrosEntregados,
                    DiferenciaCompania = @difPlanta,
                    MermaTotalLitros = @mermaTotal,
                    TotalLitrosReceptoria = @litrosEntregados,
                    DiferenciaLitros = @mermaTotal,
                    ProcesoActualId = 3,
                    FechaEntregaCompania = GETDATE(),
                    ModifiedAt = GETDATE(),
                    ModifiedBy = @usuarioId
                WHERE Id = @controlRutaId",
                new { litrosEntregados = dto.LitrosEntregados, difPlanta, mermaTotal, usuarioId, controlRutaId });

            await connection.ExecuteAsync(@"
                INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                VALUES (@controlRutaId, 3, GETDATE(), @usuarioId, @obs);",
                new
                {
                    controlRutaId,
                    usuarioId,
                    obs = $"Entrega en planta completada. Litros entregados: {dto.LitrosEntregados} L (Dif tramo: {difPlanta:+0;-0;0} L, Merma total: {mermaTotal:+0;-0;0} L). {dto.Observacion}".Trim()
                });

            // Sincronizar entregas en TB_ENTREGAS_COMPANIA respetando el desglose por tipo de leche y destino
            var despachosRuta = (await connection.QueryAsync<dynamic>(
                "SELECT Id, CompaniaId, LitrosDespachados, LitrosRecibidosCompania, TipoLeche, Observacion FROM TB_CONTROL_COMPANIAS WHERE ControlRutaId = @controlRutaId",
                new { controlRutaId })).ToList();

            if (despachosRuta.Count > 0)
            {
                // Sincronizar cada despacho en TB_ENTREGAS_COMPANIA respetando su TipoLeche y Litros individuales
                foreach (var desp in despachosRuta)
                {
                    long despId = (long)desp.Id;
                    int targetCompId = (int)desp.CompaniaId;
                    int ltsDesp = (int)(desp.LitrosRecibidosCompania ?? desp.LitrosDespachados ?? 0);
                    string tipoLecheDesp = (string)(desp.TipoLeche ?? "VACA");
                    string obsDesp = (string)(desp.Observacion ?? $"Entrega en planta desde Viaje #{controlRutaId}");

                    var existId = await connection.ExecuteScalarAsync<int?>(
                        "SELECT TOP 1 Id FROM TB_ENTREGAS_COMPANIA WHERE ControlCompaniaId = @despId",
                        new { despId });

                    if (existId.HasValue)
                    {
                        await connection.ExecuteAsync(@"
                            UPDATE TB_ENTREGAS_COMPANIA
                            SET CompaniaId = @targetCompId,
                                Litros = @ltsDesp,
                                TipoLeche = @tipoLecheDesp,
                                Observacion = @obsDesp,
                                ModifiedAt = GETDATE(),
                                ModifiedBy = @usuarioId
                            WHERE Id = @existId",
                            new { targetCompId, ltsDesp, tipoLecheDesp, obsDesp, usuarioId, existId = existId.Value });
                    }
                    else
                    {
                        await connection.ExecuteAsync(@"
                            INSERT INTO TB_ENTREGAS_COMPANIA (CicloId, CompaniaId, UsuarioId, Fecha, Litros, TipoLeche, Observacion, ControlRutaId, ControlCompaniaId, TipoMovimiento, TipoServicioId, LitrosCampoAsignados, CreatedAt, CreatedBy)
                            VALUES (
                                @cicloId, @targetCompId, @choferId, @fecha, @ltsDesp, @tipoLecheDesp, @obsDesp, @controlRutaId, @despId,
                                ISNULL((SELECT TOP 1 TipoMovimiento FROM TB_CONTROL_COMPANIAS WHERE Id = @despId), 'ENTREGA_DIRECTA'),
                                ISNULL((SELECT TOP 1 TipoServicioId FROM TB_CONTROL_COMPANIAS WHERE Id = @despId), ISNULL((SELECT TOP 1 TipoServicioId FROM TB_COMPANIAS WHERE Id = @targetCompId), 1)),
                                ISNULL((SELECT TOP 1 LitrosCampoAsignados FROM TB_CONTROL_COMPANIAS WHERE Id = @despId), @ltsDesp),
                                GETDATE(), @usuarioId);",
                            new
                            {
                                cicloId = (int?)viaje.CicloId,
                                targetCompId,
                                choferId = (int)viaje.UsuarioId,
                                fecha = (DateTime)viaje.Fecha,
                                ltsDesp,
                                tipoLecheDesp,
                                obsDesp,
                                controlRutaId,
                                despId,
                                usuarioId
                            });
                    }
                }

                // Eliminar cualquier entrega monolÃ­tica residual que no tenga ControlCompaniaId
                await connection.ExecuteAsync(
                    "DELETE FROM TB_ENTREGAS_COMPANIA WHERE ControlRutaId = @controlRutaId AND ControlCompaniaId IS NULL",
                    new { controlRutaId });
            }
            else if (viaje.CompaniaDestinoId != null)
            {
                var totalEntregasPrevias = await connection.ExecuteScalarAsync<int>(
                    "SELECT COUNT(*) FROM TB_ENTREGAS_COMPANIA WHERE ControlRutaId = @controlRutaId",
                    new { controlRutaId });

                int compDestinoId = (int)viaje.CompaniaDestinoId;
                if (totalEntregasPrevias == 0)
                {
                    await connection.ExecuteAsync(@"
                        INSERT INTO TB_ENTREGAS_COMPANIA (CicloId, CompaniaId, UsuarioId, Fecha, Litros, TipoLeche, Observacion, ControlRutaId, TipoMovimiento, TipoServicioId, LitrosCampoAsignados, CreatedAt, CreatedBy)
                        VALUES (@cicloId, @companiaId, @choferId, @fecha, @litros, 'VACA', @obs, @controlRutaId, 'ENTREGA_DIRECTA', ISNULL((SELECT TOP 1 TipoServicioId FROM TB_COMPANIAS WHERE Id = @companiaId), 1), @litros, GETDATE(), @usuarioId);",
                        new
                        {
                            cicloId = (int?)viaje.CicloId,
                            companiaId = compDestinoId,
                            choferId = (int)viaje.UsuarioId,
                            fecha = (DateTime)viaje.Fecha,
                            litros = dto.LitrosEntregados,
                            obs = $"Entrega en planta desde Viaje #{controlRutaId}. {dto.Observacion}".Trim(),
                            controlRutaId,
                            usuarioId
                        });
                }
                else
                {
                    await connection.ExecuteAsync(@"
                        UPDATE TB_ENTREGAS_COMPANIA 
                        SET Litros = @litros, 
                            Observacion = @obs, 
                            ModifiedAt = GETDATE(), 
                            ModifiedBy = @usuarioId 
                        WHERE ControlRutaId = @controlRutaId;",
                        new
                        {
                            litros = dto.LitrosEntregados,
                            obs = $"Entrega en planta desde Viaje #{controlRutaId}. {dto.Observacion}".Trim(),
                            usuarioId,
                            controlRutaId
                        });
                }
            }

            return rows > 0;
        }

        public async Task<bool> FinalizarViajeContableAsync(long controlRutaId, int usuarioId, string? observacion)
        {
            using var connection = new SqlConnection(_connectionString);
            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) return false;

            int merma = (int)(viaje.MermaTotalLitros ?? viaje.DiferenciaLitros ?? 0);
            string estado = merma == 0 ? "CUADRADO" : (Math.Abs(merma) > 100 ? "MERMA_EXCESIVA" : "PENDIENTE");

            var rows = await connection.ExecuteAsync(@"
                UPDATE TB_CONTROL_RUTAS
                SET ProcesoActualId = 4,
                    Estado = @estado,
                    CerradoPor = @usuarioId,
                    ModifiedAt = GETDATE(),
                    ModifiedBy = @usuarioId
                WHERE Id = @controlRutaId",
                new { estado, usuarioId, controlRutaId });

            await connection.ExecuteAsync(@"
                INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                VALUES (@controlRutaId, 4, GETDATE(), @usuarioId, @obs);",
                new
                {
                    controlRutaId,
                    usuarioId,
                    obs = $"Viaje auditado y finalizado por Administrador. Estado: {estado}. Merma global: {merma:+0;-0;0} L. {observacion}".Trim()
                });

            // Los choferes ya no requieren permiso para crear tickets: no se revoca nada al finalizar.
            if (rows > 0)
            {
                try
                {
                    int? chofId = viaje.UsuarioId != null ? Convert.ToInt32(viaje.UsuarioId) : (int?)null;
                    DateTime fechaV = viaje.Fecha != null ? (DateTime)viaje.Fecha : DateTime.Today;
                    await TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.DespacharEventoAsync(
                        _connectionString,
                        _fcmService,
                        TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.EVT_TICKET_FINALIZADO,
                        "TICKET_FINALIZADO",
                        $"✅ Ticket #{controlRutaId} finalizado",
                        $"El Ticket #{controlRutaId} fue auditado y finalizado ({estado}). Merma global: {merma:+0;-0;0} L.",
                        fechaV,
                        controlRutaId,
                        actorUsuarioId: usuarioId,
                        choferDuenoId: chofId,
                        pushData: new Dictionary<string, string> { ["tipo"] = "TICKET_FINALIZADO", ["ticketId"] = controlRutaId.ToString() });
                }
                catch { /* tolerante */ }
            }

            return rows > 0;
        }

        public async Task<bool> RevertirProcesoViajeAsync(long controlRutaId, RevertirProcesoViajeDto dto, int usuarioId, string rol)
        {
            var motivo = string.IsNullOrWhiteSpace(dto?.Motivo) ? "ReversiÃ³n de proceso a ruta" : dto.Motivo;

            using var connection = new SqlConnection(_connectionString);
            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) return false;

            int targetProcesoId = dto.NuevoProcesoId > 0 ? dto.NuevoProcesoId : 1;
            string targetEstado = targetProcesoId switch
            {
                1 => "ABIERTO",
                2 => "RECEPCIONADO",
                3 => "CAMINO A COMPAÃ‘IA",
                _ => "ABIERTO"
            };

            int oldProcesoId = (int)(viaje.ProcesoActualId ?? 1);
            string oldEstado = (string)(viaje.Estado ?? "ABIERTO");

            var procesoInfo = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT Codigo, Nombre FROM TB_PROCESOS_TICKET WHERE Id = @targetProcesoId", new { targetProcesoId });
            string nombreProceso = procesoInfo != null ? (string)procesoInfo.Nombre : $"Proceso #{targetProcesoId}";

            int rows = 0;
            if (targetProcesoId == 1)
            {
                // Reversión a Proceso 1 (En Ruta / Abierto): Dejar el proceso en CERO (solo fincas y litros recogidos)
                // Si viene devuelto desde Receptoría / Compañía / Finalizado (oldProcesoId >= 2), marcar DevueltoReceptoria = 1
                var esDevolucionReceptoria = oldProcesoId >= 2 ? 1 : 0;
                var motivoDev = esDevolucionReceptoria == 1 ? motivo : null;
                rows = await connection.ExecuteAsync(@"
                    UPDATE TB_CONTROL_RUTAS
                    SET ProcesoActualId = 1,
                        Estado = 'ABIERTO',
                        DevueltoReceptoria = CASE WHEN @esDevolucionReceptoria = 1 THEN 1 ELSE ISNULL(DevueltoReceptoria, 0) END,
                        MotivoDevolucion = CASE WHEN @esDevolucionReceptoria = 1 THEN LEFT(@motivoDev, 300) ELSE MotivoDevolucion END,
                        TotalLitrosReceptoria = 0,
                        LitrosRecibidosReceptoria = NULL,
                        DiferenciaLitros = 0,
                        DiferenciaReceptoria = 0,
                        PorcentajeMerma = 0,
                        LitrosEntregadosCompania = NULL,
                        DiferenciaCompania = 0,
                        MermaTotalLitros = 0,
                        CompaniaDestinoId = NULL,
                        TipoDestino = NULL,
                        FechaLlegadaReceptoria = NULL,
                        FechaEntregaCompania = NULL,
                        CerradoPor = NULL,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @usuarioId
                    WHERE Id = @controlRutaId;

                    DELETE FROM TB_ENTREGAS_COMPANIA 
                    WHERE ControlRutaId = @controlRutaId 
                       OR ControlCompaniaId IN (SELECT Id FROM TB_CONTROL_COMPANIAS WHERE ControlRutaId = @controlRutaId);

                    DELETE FROM TB_CONTROL_COMPANIAS WHERE ControlRutaId = @controlRutaId;
                ", new { controlRutaId, usuarioId, esDevolucionReceptoria, motivoDev });
            }
            else if (targetProcesoId == 2)
            {
                // ReversiÃ³n a Proceso 2 (ReceptorÃ­a): Limpiar despacho a compaÃ±Ã­as para permitir re-asignar destino
                rows = await connection.ExecuteAsync(@"
                    UPDATE TB_CONTROL_RUTAS
                    SET ProcesoActualId = 2,
                        Estado = 'RECEPCIONADO',
                        LitrosEntregadosCompania = NULL,
                        DiferenciaCompania = 0,
                        MermaTotalLitros = 0,
                        CompaniaDestinoId = NULL,
                        TipoDestino = NULL,
                        FechaEntregaCompania = NULL,
                        CerradoPor = NULL,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @usuarioId
                    WHERE Id = @controlRutaId;

                    DELETE FROM TB_ENTREGAS_COMPANIA 
                    WHERE ControlRutaId = @controlRutaId 
                       OR ControlCompaniaId IN (SELECT Id FROM TB_CONTROL_COMPANIAS WHERE ControlRutaId = @controlRutaId);

                    DELETE FROM TB_CONTROL_COMPANIAS WHERE ControlRutaId = @controlRutaId;
                ", new { controlRutaId, usuarioId });
            }
            else
            {
                rows = await connection.ExecuteAsync(@"
                    UPDATE TB_CONTROL_RUTAS
                    SET ProcesoActualId = @targetProcesoId,
                        Estado = @targetEstado,
                        CerradoPor = NULL,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @usuarioId
                    WHERE Id = @controlRutaId",
                    new { targetProcesoId, targetEstado, usuarioId, controlRutaId });
            }

            // Registrar en historial de procesos
            await connection.ExecuteAsync(@"
                INSERT INTO TB_HISTORIAL_PROCESOS_TICKET (ControlRutaId, ProcesoId, FechaCambio, CambiadoPor, Observacion)
                VALUES (@controlRutaId, @targetProcesoId, GETDATE(), @usuarioId, @obs);",
                new
                {
                    controlRutaId,
                    targetProcesoId,
                    usuarioId,
                    obs = $"Proceso revertido a {nombreProceso}. Motivo: {dto.Motivo.Trim()}"
                });

            // Registrar en log de modificaciones auditadas
            await connection.ExecuteAsync(@"
                INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                (ControlRutaId, UsuarioId, TipoEntidad, TipoAccion, EntidadId, ValoresAnteriores, ValoresNuevos, Motivo, Fecha)
                VALUES
                (@controlRutaId, @usuarioId, 'TICKET', 'REVERTIR_PROCESO', @controlRutaId, @valAnt, @valNue, @motivo, GETDATE());",
                new
                {
                    controlRutaId,
                    usuarioId,
                    valAnt = $"Proceso {oldProcesoId} ({oldEstado})",
                    valNue = $"Proceso {targetProcesoId} ({targetEstado})",
                    motivo = dto.Motivo.Trim()
                });

            if (rows > 0 && targetProcesoId == 1)
            {
                try
                {
                    int? chofId = viaje.UsuarioId != null ? Convert.ToInt32(viaje.UsuarioId) : (int?)null;
                    DateTime fechaV = viaje.Fecha != null ? (DateTime)viaje.Fecha : DateTime.Today;
                    await TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.DespacharEventoAsync(
                        _connectionString,
                        _fcmService,
                        TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.EVT_TICKET_DEVUELTO,
                        "TICKET_DEVUELTO",
                        $"↩️ Ticket #{controlRutaId} devuelto al Chofer",
                        $"El Ticket #{controlRutaId} fue devuelto a estado Abierto para corrección. Motivo: {dto.Motivo.Trim()}",
                        fechaV,
                        controlRutaId,
                        actorUsuarioId: usuarioId,
                        choferDuenoId: chofId,
                        pushData: new Dictionary<string, string> { ["tipo"] = "TICKET_DEVUELTO", ["ticketId"] = controlRutaId.ToString() });
                }
                catch { /* tolerante */ }
            }

            return rows > 0;
        }

        public async Task<bool> EditarFincaDeViajeAuditadoAsync(long controlRutaId, long rutaId, EditarFincaViajeAuditadoDto dto, int usuarioId, string rol)
        {
            if (string.IsNullOrWhiteSpace(dto.Motivo)) throw new ArgumentException("El motivo o justificación de la modificación es obligatorio.");

            using var connection = new SqlConnection(_connectionString);
            if (!await TieneAccesoAdminOPermisoAsync(connection, usuarioId, rol, "CONTROL_RUTAS_EDITAR", "RUTAS_EDITAR"))
                throw new UnauthorizedAccessException("No tienes permisos de Administrador o edición de rutas para modificar fincas desde el Control de Viaje.");

            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) throw new InvalidOperationException("El Viaje / Ticket no existe.");

            var rutaActual = await connection.QueryFirstOrDefaultAsync<dynamic>(
                @"SELECT r.*, f.Nombre AS FincaNombre, f.PrecioLitroUSD, f.PrecioLitroAcidaUSD 
                  FROM TB_RUTAS_RECOLECCION r 
                  INNER JOIN TB_FINCAS f ON r.FincaId = f.Id 
                  WHERE r.Id = @rutaId AND r.ControlRutaId = @controlRutaId", new { rutaId, controlRutaId });
            if (rutaActual == null) throw new InvalidOperationException("La recolecciÃ³n de finca no pertenece a este ticket o no existe.");

            var fincaNueva = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT Id, Nombre, PrecioLitroUSD, PrecioLitroAcidaUSD, ISNULL(TieneDosTiposLeche, 0) AS TieneDosTiposLeche, ISNULL(PrecioBufalaLitroUSD, 0) AS PrecioBufalaLitroUSD, UPPER(ISNULL(NULLIF(LTRIM(RTRIM(TipoLeche)), ''), 'VACA')) AS TipoLecheFinca FROM TB_FINCAS WHERE Id = @FincaId", new { dto.FincaId });
            if (fincaNueva == null) throw new InvalidOperationException("La finca seleccionada no existe.");

            string tipoSolicitado = string.IsNullOrWhiteSpace(dto.TipoLeche) ? ((string?)rutaActual.TipoLeche ?? "VACA") : dto.TipoLeche.Trim().ToUpper();
            bool fincaNuevaDual = fincaNueva.TieneDosTiposLeche != null && Convert.ToBoolean(fincaNueva.TieneDosTiposLeche);
            string tipoLeche = ValidacionRecoleccionHelper.ResolverTipoLecheSegunFinca(
                Convert.ToString(fincaNueva.TipoLecheFinca ?? "VACA"), fincaNuevaDual, tipoSolicitado);

            decimal precioBufalaNueva = (decimal)(fincaNueva.PrecioBufalaLitroUSD ?? 0m);
            decimal precioAplicado;
            if (dto.EsAcida)
            {
                precioAplicado = (decimal)(fincaNueva.PrecioLitroAcidaUSD ?? 0.2000m);
            }
            else if (tipoLeche == "BUFALA" && precioBufalaNueva > 0m)
            {
                precioAplicado = precioBufalaNueva;
            }
            else
            {
                precioAplicado = (decimal)(fincaNueva.PrecioLitroUSD ?? 0.3500m);
            }

            string valAnt = $"Finca: {rutaActual.FincaNombre} (ID: {rutaActual.FincaId}), Tipo: {rutaActual.TipoLeche ?? "VACA"}, Litros: {rutaActual.Litros}, EsAcida: {((bool)rutaActual.EsAcida ? "SI" : "NO")}, Diferido: {((bool)(rutaActual.EsDiferido ?? false) ? "SI" : "NO")}, Obs: {rutaActual.Observacion ?? "-"}";
            string valNue = $"Finca: {fincaNueva.Nombre} (ID: {dto.FincaId}), Tipo: {tipoLeche}, Litros: {dto.Litros}, EsAcida: {(dto.EsAcida ? "SI" : "NO")}, Diferido: {(dto.EsDiferido ? "SI" : "NO")}, Obs: {dto.Observacion ?? "-"}";

            // 1. Actualizar la recolecciÃ³n
            await connection.ExecuteAsync(@"
                UPDATE TB_RUTAS_RECOLECCION
                SET FincaId = @FincaId,
                    Litros = @Litros,
                    EsAcida = @EsAcida,
                    EsDiferido = @EsDiferido,
                    TipoLeche = @tipoLeche,
                    PrecioLitroUSDAplicado = @precioAplicado,
                    Observacion = @Observacion,
                    FotoComprobante = ISNULL(@FotoComprobante, FotoComprobante),
                    FotosEvidenciaJson = ISNULL(@FotosEvidenciaJson, FotosEvidenciaJson),
                    ModifiedAt = GETDATE(),
                    ModifiedBy = @usuarioId
                WHERE Id = @rutaId",
                new { dto.FincaId, dto.Litros, dto.EsAcida, dto.EsDiferido, tipoLeche, precioAplicado, dto.Observacion, dto.FotoComprobante, dto.FotosEvidenciaJson, usuarioId, rutaId });

            // 2. Registrar en BitÃ¡cora de AuditorÃ­a
            await connection.ExecuteAsync(@"
                INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                (ControlRutaId, TipoEntidad, EntidadId, TipoAccion, ValoresAnteriores, ValoresNuevos, Motivo, UsuarioId, Fecha)
                VALUES (@controlRutaId, 'FINCA_RUTA', @rutaId, 'EDITAR_FINCA', @valAnt, @valNue, @Motivo, @usuarioId, GETDATE());",
                new { controlRutaId, rutaId, valAnt, valNue, dto.Motivo, usuarioId });

            // 3. Recalcular métricas del ticket
            await _RecalcularMetricasTicketAsync(connection, controlRutaId, usuarioId);

            return true;
        }

        public async Task<bool> EditarFincaDesdeMovilAsync(long controlRutaId, long rutaId, EditarFincaMovilDto dto, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);

            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) throw new InvalidOperationException("El Viaje / Ticket no existe.");

            bool esAdminOEditor = await TieneAccesoAdminOPermisoAsync(connection, usuarioId, rol, "CONTROL_RUTAS_EDITAR", "RUTAS_EDITAR");
            int conductorViajeId = viaje.ConductorId != null ? (int)viaje.ConductorId : 0;
            int usuarioViajeId = viaje.UsuarioId != null ? (int)viaje.UsuarioId : 0;
            bool esDueno = (conductorViajeId > 0 && conductorViajeId == usuarioId) || (usuarioViajeId > 0 && usuarioViajeId == usuarioId);

            if (!esAdminOEditor && !esDueno)
                throw new UnauthorizedAccessException("No tienes permiso para editar las paradas de este ticket.");

            int procesoActual = viaje.ProcesoActualId != null ? (int)viaje.ProcesoActualId : 1;
            string estUpper = Convert.ToString(viaje.Estado ?? "").Trim().ToUpperInvariant();
            bool ticketCerradoOEnviado = procesoActual >= 2 ||
                estUpper.Contains("RECEPT") ||
                estUpper == "FINALIZADO" ||
                estUpper == "CERRADO" ||
                estUpper == "ENTREGADO" ||
                estUpper == "CAMINO A COMPAÑIA" ||
                estUpper == "POR VERIFICACIÓN";

            if (!esAdminOEditor && ticketCerradoOEnviado)
                throw new InvalidOperationException("Este ticket ya fue enviado a Receptoría o cerrado; solo un Administrador puede modificarlo.");

            var rutaActual = await connection.QueryFirstOrDefaultAsync<dynamic>(
                @"SELECT r.*, f.Nombre AS FincaNombre, f.PrecioLitroUSD, f.PrecioLitroAcidaUSD, ISNULL(f.TieneDosTiposLeche, 0) AS TieneDosTiposLeche, ISNULL(f.PrecioBufalaLitroUSD, 0) AS PrecioBufalaLitroUSD, UPPER(ISNULL(NULLIF(LTRIM(RTRIM(f.TipoLeche)), ''), 'VACA')) AS TipoLecheFinca
                  FROM TB_RUTAS_RECOLECCION r
                  INNER JOIN TB_FINCAS f ON r.FincaId = f.Id
                  WHERE r.Id = @rutaId AND r.ControlRutaId = @controlRutaId", new { rutaId, controlRutaId });
            if (rutaActual == null) throw new InvalidOperationException("La recolección de finca no pertenece a este ticket o no existe.");

            int litrosActual = rutaActual.Litros != null ? (int)rutaActual.Litros : 0;
            int litrosFinal = (dto.Litros.HasValue && dto.Litros.Value > 0) ? dto.Litros.Value : litrosActual;
            if (litrosFinal <= 0) throw new ArgumentException("La cantidad de litros debe ser mayor a 0.");

            bool esAcidaFinal = dto.EsAcida ?? (rutaActual.EsAcida != null && (bool)rutaActual.EsAcida);
            string tipoSolMovil = !string.IsNullOrWhiteSpace(dto.TipoLeche)
                ? dto.TipoLeche.Trim().ToUpperInvariant()
                : (Convert.ToString(rutaActual.TipoLeche ?? "VACA").Trim().ToUpperInvariant());
            bool fincaMovilDual = rutaActual.TieneDosTiposLeche != null && Convert.ToBoolean(rutaActual.TieneDosTiposLeche);
            string tipoLecheFinal = ValidacionRecoleccionHelper.ResolverTipoLecheSegunFinca(
                Convert.ToString(rutaActual.TipoLecheFinca ?? "VACA"), fincaMovilDual, tipoSolMovil);

            string obsBase = dto.Observacion != null
                ? dto.Observacion.Trim()
                : Convert.ToString(rutaActual.Observacion ?? "").Trim();

            if (!string.IsNullOrWhiteSpace(dto.NuevoComentario))
            {
                var horaVet = DateTime.UtcNow.AddHours(-4).ToString("HH:mm");
                var lineaNueva = $"• [{horaVet}] {dto.NuevoComentario.Trim()}";
                obsBase = string.IsNullOrWhiteSpace(obsBase) ? lineaNueva : $"{obsBase}\n{lineaNueva}";
            }

            decimal precioBufalaAct = (decimal)(rutaActual.PrecioBufalaLitroUSD ?? 0m);
            decimal precioAplicado;
            if (esAcidaFinal)
            {
                precioAplicado = (decimal)(rutaActual.PrecioLitroAcidaUSD ?? 0.2000m);
            }
            else if (tipoLecheFinal == "BUFALA" && precioBufalaAct > 0m)
            {
                precioAplicado = precioBufalaAct;
            }
            else
            {
                precioAplicado = (decimal)(rutaActual.PrecioLitroUSD ?? 0.3500m);
            }

            int fincaIdActual = (int)rutaActual.FincaId;
            DateTime fechaRutaActual = rutaActual.Fecha != null ? ((DateTime)rutaActual.Fecha).Date : ((DateTime)viaje.Fecha).Date;
            await ValidacionRecoleccionHelper.ValidarDuplicadoDiarioFincaLitrosAsync(
                connection,
                null,
                fincaIdActual,
                fechaRutaActual,
                litrosFinal,
                tipoLecheFinal,
                esAcidaFinal,
                excluirRutaId: rutaId);

            string valAnt = $"Finca: {rutaActual.FincaNombre}, Tipo: {rutaActual.TipoLeche ?? "VACA"}, Litros: {litrosActual}, EsAcida: {((rutaActual.EsAcida != null && (bool)rutaActual.EsAcida) ? "SI" : "NO")}, Obs: {rutaActual.Observacion ?? "-"}";
            string valNue = $"Finca: {rutaActual.FincaNombre}, Tipo: {tipoLecheFinal}, Litros: {litrosFinal}, EsAcida: {(esAcidaFinal ? "SI" : "NO")}, Obs: {(string.IsNullOrWhiteSpace(obsBase) ? "-" : obsBase)}";

            await connection.ExecuteAsync(@"
                UPDATE TB_RUTAS_RECOLECCION
                SET Litros = @litrosFinal,
                    EsAcida = @esAcidaFinal,
                    TipoLeche = @tipoLecheFinal,
                    PrecioLitroUSDAplicado = @precioAplicado,
                    Observacion = @obsBase,
                    FotoComprobante = CASE
                        WHEN @eliminarFotoComprobante = 1 THEN NULL
                        WHEN @fotoComprobante IS NOT NULL AND LTRIM(RTRIM(@fotoComprobante)) <> '' THEN @fotoComprobante
                        ELSE FotoComprobante
                    END,
                    FotosEvidenciaJson = CASE
                        WHEN @fotosEvidenciaJson IS NOT NULL THEN NULLIF(LTRIM(RTRIM(@fotosEvidenciaJson)), '[]')
                        ELSE FotosEvidenciaJson
                    END,
                    OcrReciboEstado = CASE
                        WHEN @eliminarFotoComprobante = 1 THEN NULL
                        WHEN @ocrEstado IS NOT NULL THEN @ocrEstado
                        ELSE OcrReciboEstado
                    END,
                    OcrReciboLitrosDetectados = CASE
                        WHEN @eliminarFotoComprobante = 1 THEN NULL
                        WHEN @ocrEstado IS NOT NULL THEN @ocrLitros
                        ELSE OcrReciboLitrosDetectados
                    END,
                    OcrReciboMensaje = CASE
                        WHEN @eliminarFotoComprobante = 1 THEN NULL
                        WHEN @ocrEstado IS NOT NULL THEN @ocrMensaje
                        ELSE OcrReciboMensaje
                    END,
                    OcrReciboVerificadoAt = CASE
                        WHEN @eliminarFotoComprobante = 1 THEN NULL
                        WHEN @ocrEstado IS NOT NULL THEN DATEADD(hour, -4, GETUTCDATE())
                        ELSE OcrReciboVerificadoAt
                    END,
                    ModifiedAt = GETDATE(),
                    ModifiedBy = @usuarioId
                WHERE Id = @rutaId",
                new
                {
                    litrosFinal,
                    esAcidaFinal,
                    tipoLecheFinal,
                    precioAplicado,
                    obsBase = string.IsNullOrWhiteSpace(obsBase) ? null : obsBase,
                    fotoComprobante = dto.FotoComprobante,
                    eliminarFotoComprobante = dto.EliminarFotoComprobante ? 1 : 0,
                    fotosEvidenciaJson = dto.FotosEvidenciaJson,
                    ocrEstado = string.IsNullOrWhiteSpace(dto.OcrReciboEstado) ? null : dto.OcrReciboEstado.Trim().ToUpperInvariant(),
                    ocrLitros = dto.OcrReciboLitrosDetectados,
                    ocrMensaje = string.IsNullOrWhiteSpace(dto.OcrReciboMensaje) ? null : (dto.OcrReciboMensaje.Length > 300 ? dto.OcrReciboMensaje.Substring(0, 300) : dto.OcrReciboMensaje),
                    usuarioId,
                    rutaId
                });

            await connection.ExecuteAsync(@"
                INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                (ControlRutaId, TipoEntidad, EntidadId, TipoAccion, ValoresAnteriores, ValoresNuevos, Motivo, UsuarioId, Fecha)
                VALUES (@controlRutaId, 'FINCA_RUTA', @rutaId, 'EDITAR_FINCA', @valAnt, @valNue, 'Edición de parada desde App Móvil', @usuarioId, GETDATE());",
                new { controlRutaId, rutaId, valAnt, valNue, usuarioId });

            await _RecalcularMetricasTicketAsync(connection, controlRutaId, usuarioId);

            // Re-evaluar OCR en segundo plano si se adjuntó foto sin OCR previo o si se cambiaron litros teniendo foto
            if (!dto.EliminarFotoComprobante && string.IsNullOrWhiteSpace(dto.OcrReciboEstado))
            {
                string? fotoFinalParaOcr = !string.IsNullOrWhiteSpace(dto.FotoComprobante)
                    ? dto.FotoComprobante
                    : (litrosFinal != litrosActual ? (string?)rutaActual.FotoComprobante : null);
                if (!string.IsNullOrWhiteSpace(fotoFinalParaOcr) && litrosFinal > 0)
                {
                    DispararVerificacionOcrReciboBackground(
                        controlRutaId,
                        rutaId,
                        (int)rutaActual.FincaId,
                        litrosFinal,
                        fotoFinalParaOcr,
                        viaje.UsuarioId != null ? (int)viaje.UsuarioId : usuarioId,
                        (string?)rutaActual.FincaNombre,
                        viaje.CodigoTicket?.ToString() ?? controlRutaId.ToString(),
                        viaje.Fecha != null ? (DateTime)viaje.Fecha : DateTime.UtcNow.AddHours(-4));
                }
            }
            return true;
        }

        public async Task<bool> EliminarFincaDesdeMovilAsync(long controlRutaId, long rutaId, string? motivo, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);

            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) throw new InvalidOperationException("El Viaje / Ticket no existe.");

            // Validación RBAC 100% dinámica (Cero hardcodeo de roles)
            bool tienePermisoGlobalEliminar = await TieneAccesoAdminOPermisoAsync(
                connection, usuarioId, rol, "CONTROL_RUTAS_ELIMINAR", "RUTAS_ELIMINAR");
            bool esSoloPropios = !EsRolAdmin(rol) && await TieneAccesoAdminOPermisoAsync(
                connection, usuarioId, rol, "DASHBOARD_SOLO_PROPIOS", "REPORTES_SOLO_PROPIOS");
            bool puedeEliminarComoAdmin = tienePermisoGlobalEliminar && !esSoloPropios;

            if (!puedeEliminarComoAdmin)
            {
                int usuarioViajeId = viaje.UsuarioId != null ? Convert.ToInt32(viaje.UsuarioId) : 0;
                if (usuarioViajeId != usuarioId)
                    throw new UnauthorizedAccessException("No tienes permiso para eliminar fincas de tickets de otros conductores.");

                int? creadoPor = viaje.CreatedBy != null ? (int?)Convert.ToInt32(viaje.CreatedBy) : null;
                if (!creadoPor.HasValue || creadoPor.Value != usuarioId)
                    throw new UnauthorizedAccessException("Solo puedes eliminar fincas en tickets creados por ti. Los tickets asignados por Administración no permiten esta acción.");

                int procesoId = viaje.ProcesoActualId != null ? Convert.ToInt32(viaje.ProcesoActualId) : 1;
                string estadoActual = ((string?)viaje.Estado ?? "").Trim().ToUpperInvariant();
                int litrosRecibidosReceptoria = viaje.LitrosRecibidosReceptoria != null ? Convert.ToInt32(viaje.LitrosRecibidosReceptoria) : 0;
                int totalLitrosReceptoria = viaje.TotalLitrosReceptoria != null ? Convert.ToInt32(viaje.TotalLitrosReceptoria) : 0;
                bool estadoBloqueado =
                    estadoActual.Contains("RECEPT") ||
                    estadoActual.Contains("FINAL") ||
                    estadoActual.Contains("CERRAD") ||
                    estadoActual.Contains("ENTREG") ||
                    estadoActual.Contains("COMPAN") ||
                    estadoActual.Contains("VERIFIC") ||
                    estadoActual.Contains("AUDIT") ||
                    estadoActual.Contains("CUADRAD");

                if (procesoId > 1 || estadoBloqueado || litrosRecibidosReceptoria > 0 || totalLitrosReceptoria > 0)
                    throw new InvalidOperationException("Solo puedes eliminar fincas cuando el ticket está ABIERTO. Los tickets en Receptoría o Finalizados no se pueden modificar.");
            }

            var rutaActual = await connection.QueryFirstOrDefaultAsync<dynamic>(
                @"SELECT r.*, f.Nombre AS FincaNombre
                  FROM TB_RUTAS_RECOLECCION r
                  INNER JOIN TB_FINCAS f ON r.FincaId = f.Id
                  WHERE r.Id = @rutaId AND r.ControlRutaId = @controlRutaId",
                new { rutaId, controlRutaId });
            if (rutaActual == null) throw new InvalidOperationException("La recolección de finca no pertenece a este ticket o no existe.");

            if (!puedeEliminarComoAdmin)
            {
                int rutaCreatedBy = rutaActual.CreatedBy != null ? Convert.ToInt32(rutaActual.CreatedBy) : 0;
                int rutaUsuarioId = rutaActual.UsuarioId != null ? Convert.ToInt32(rutaActual.UsuarioId) : 0;
                if (rutaCreatedBy > 0 && rutaCreatedBy != usuarioId && rutaUsuarioId != usuarioId)
                    throw new UnauthorizedAccessException("Solo puedes eliminar fincas registradas por ti en este ticket.");
            }

            string motivoLimpio = string.IsNullOrWhiteSpace(motivo)
                ? "Eliminada por el chofer desde App Móvil (ticket propio abierto)"
                : motivo.Trim();
            string valAnt = $"Finca: {rutaActual.FincaNombre} (ID: {rutaActual.FincaId}), Tipo: {rutaActual.TipoLeche ?? "VACA"}, Litros: {rutaActual.Litros}, EsAcida: {((rutaActual.EsAcida != null && (bool)rutaActual.EsAcida) ? "SI" : "NO")}, Obs: {rutaActual.Observacion ?? "-"}";

            await connection.ExecuteAsync(
                "DELETE FROM TB_RUTAS_RECOLECCION WHERE Id = @rutaId AND ControlRutaId = @controlRutaId",
                new { rutaId, controlRutaId });

            await connection.ExecuteAsync(@"
                INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                (ControlRutaId, TipoEntidad, EntidadId, TipoAccion, ValoresAnteriores, ValoresNuevos, Motivo, UsuarioId, Fecha)
                VALUES (@controlRutaId, 'FINCA_RUTA', @rutaId, 'ELIMINAR_FINCA_MOVIL', @valAnt, NULL, @motivoLimpio, @usuarioId, GETDATE());",
                new { controlRutaId, rutaId, valAnt, motivoLimpio, usuarioId });

            await _RecalcularMetricasTicketAsync(connection, controlRutaId, usuarioId);

            return true;
        }

        public async Task<bool> EliminarFincaDeViajeAuditadoAsync(long controlRutaId, long rutaId, string motivo, int usuarioId, string rol)
        {
            if (string.IsNullOrWhiteSpace(motivo)) throw new ArgumentException("El motivo o justificación de la eliminación es obligatorio.");

            using var connection = new SqlConnection(_connectionString);
            if (!await TieneAccesoAdminOPermisoAsync(connection, usuarioId, rol, "CONTROL_RUTAS_ELIMINAR", "RUTAS_ELIMINAR"))
                throw new UnauthorizedAccessException("No tienes permisos de Administrador o eliminación de rutas para eliminar fincas desde el Control de Viaje.");

            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) throw new InvalidOperationException("El Viaje / Ticket no existe.");

            var rutaActual = await connection.QueryFirstOrDefaultAsync<dynamic>(
                @"SELECT r.*, f.Nombre AS FincaNombre 
                  FROM TB_RUTAS_RECOLECCION r 
                  INNER JOIN TB_FINCAS f ON r.FincaId = f.Id 
                  WHERE r.Id = @rutaId AND r.ControlRutaId = @controlRutaId", new { rutaId, controlRutaId });
            if (rutaActual == null) throw new InvalidOperationException("La recolecciÃ³n de finca no pertenece a este ticket o no existe.");

            string valAnt = $"Finca: {rutaActual.FincaNombre} (ID: {rutaActual.FincaId}), Litros: {rutaActual.Litros}, EsAcida: {((bool)rutaActual.EsAcida ? "SI" : "NO")}, Obs: {rutaActual.Observacion ?? "-"}";

            // 1. Eliminar la recolecciÃ³n
            await connection.ExecuteAsync("DELETE FROM TB_RUTAS_RECOLECCION WHERE Id = @rutaId", new { rutaId });

            // 2. Registrar en BitÃ¡cora de AuditorÃ­a
            await connection.ExecuteAsync(@"
                INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                (ControlRutaId, TipoEntidad, EntidadId, TipoAccion, ValoresAnteriores, ValoresNuevos, Motivo, UsuarioId, Fecha)
                VALUES (@controlRutaId, 'FINCA_RUTA', @rutaId, 'ELIMINAR_FINCA', @valAnt, NULL, @motivo, @usuarioId, GETDATE());",
                new { controlRutaId, rutaId, valAnt, motivo, usuarioId });

            // 3. Recalcular métricas del ticket
            await _RecalcularMetricasTicketAsync(connection, controlRutaId, usuarioId);

            return true;
        }

        public async Task<bool> LimpiarFincaTicketAsync(long controlRutaId, long rutaId, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);

            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) throw new InvalidOperationException("El Viaje / Ticket no existe.");

            var rutaActual = await connection.QueryFirstOrDefaultAsync<dynamic>(
                @"SELECT r.*, f.Nombre AS FincaNombre 
                  FROM TB_RUTAS_RECOLECCION r 
                  INNER JOIN TB_FINCAS f ON r.FincaId = f.Id 
                  WHERE r.Id = @rutaId AND r.ControlRutaId = @controlRutaId", new { rutaId, controlRutaId });
            if (rutaActual == null) throw new InvalidOperationException("La recolecciÃ³n de finca no pertenece a este ticket o no existe.");

            string valAnt = $"Finca: {rutaActual.FincaNombre}, Litros: {rutaActual.Litros}, EsAcida: {((bool)rutaActual.EsAcida ? "SI" : "NO")}, Obs: {rutaActual.Observacion ?? "-"}, Foto: {(string.IsNullOrEmpty((string)rutaActual.FotoComprobante) ? "NO" : "SI")}";

            // Eliminar recolección de TB_RUTAS_RECOLECCION (la finca sigue visible en gris desde la ruta planificada)
            await connection.ExecuteAsync(@"
                DELETE FROM TB_RUTAS_RECOLECCION
                WHERE Id = @rutaId", new { rutaId });

            // Registrar en auditorÃ­a
            try
            {
                await connection.ExecuteAsync(@"
                    INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                    (ControlRutaId, TipoEntidad, EntidadId, TipoAccion, ValoresAnteriores, ValoresNuevos, Motivo, UsuarioId, Fecha)
                    VALUES (@controlRutaId, 'FINCA_RUTA', @rutaId, 'LIMPIAR_RECOLECCION', @valAnt, 'Litros: 0 (No Recogida)', 'InformaciÃ³n de recolecciÃ³n eliminada (marcada como no recogida)', @usuarioId, GETDATE());",
                    new { controlRutaId, rutaId, valAnt, usuarioId });
            }
            catch { /* Tolerante */ }

            // Recalcular mÃ©tricas del ticket
            await _RecalcularMetricasTicketAsync(connection, controlRutaId, usuarioId);

            // Notificar según reglas de notificaciones (evento RECOLECCION_RESETEADA)
            try
            {
                int? chofId = viaje.UsuarioId != null ? (int)viaje.UsuarioId : (int?)null;
                string fNom = (string)rutaActual.FincaNombre;
                DateTime fechaV = viaje.Fecha != null ? (DateTime)viaje.Fecha : DateTime.Today;
                await TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.DespacharEventoAsync(
                    _connectionString,
                    _fcmService,
                    TrazaLac.Infrastructure.Services.NotificacionesPoliticaHelper.EVT_RECOLECCION_RESETEADA,
                    "RECOLECCION_RESETEADA",
                    "🔄 Parada Marcada como Pendiente",
                    $"La información de \"{fNom}\" fue limpiada y colocada como NO RECOGIDA en el Ticket #{controlRutaId}.",
                    fechaV,
                    controlRutaId,
                    actorUsuarioId: usuarioId,
                    choferDuenoId: chofId,
                    pushData: new Dictionary<string, string> { ["tipo"] = "RECOLECCION_RESETEADA", ["ticketId"] = controlRutaId.ToString() });
            }
            catch { /* Tolerante */ }

            return true;
        }

        public Task<ValidarCargaMasivaExcelResponseDto> ValidarCargaMasivaExcelAsync(ValidarCargaMasivaExcelRequestDto dto, int usuarioId, string rol)
            => _importacionExcel.ValidarCargaMasivaExcelAsync(dto, usuarioId, rol);

        public Task<EjecutarCargaMasivaExcelResponseDto> EjecutarCargaMasivaExcelAsync(EjecutarCargaMasivaExcelRequestDto dto, int usuarioId, string rol)
            => _importacionExcel.EjecutarCargaMasivaExcelAsync(dto, usuarioId, rol);

        public async Task<IEnumerable<EntregaItemDto>> ObtenerEntregasDeViajeAsync(long controlRutaId)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                WITH EntregasRanked AS (
                    SELECT 
                        e.Id AS Id,
                        e.Fecha AS Fecha,
                        e.CompaniaId AS CompaniaId,
                        c.Nombre AS CompaniaNombre,
                        c.Encargado AS Encargado,
                        ISNULL(c.TipoServicioId, 1) AS TipoServicioId,
                        e.UsuarioId AS ConductorId,
                        u.NombreCompleto AS ConductorNombre,
                        e.Litros AS Litros,
                        e.Observacion AS Observacion,
                        ISNULL(e.TipoLeche, 'VACA') AS TipoLeche,
                        1 AS PuedeModificar,
                        ROW_NUMBER() OVER(PARTITION BY CASE WHEN e.ControlCompaniaId IS NOT NULL THEN CAST(e.ControlCompaniaId AS VARCHAR) ELSE CAST(e.Id AS VARCHAR) END ORDER BY ISNULL(e.ModifiedAt, e.CreatedAt) DESC, e.Id DESC) as rn
                    FROM TB_ENTREGAS_COMPANIA e
                    INNER JOIN TB_COMPANIAS c ON e.CompaniaId = c.Id
                    INNER JOIN TB_USUARIOS u ON e.UsuarioId = u.Id
                    WHERE e.ControlRutaId = @controlRutaId 
                       OR e.Observacion LIKE '%#' + CAST(@controlRutaId AS VARCHAR) + '%'
                       OR e.Observacion LIKE '%Viaje #' + CAST(@controlRutaId AS VARCHAR) + '%'
                ),
                EntregasFiltradas AS (
                    SELECT Id, Fecha, CompaniaId, CompaniaNombre, Encargado, TipoServicioId, ConductorId, ConductorNombre, Litros, Observacion, TipoLeche, PuedeModificar
                    FROM EntregasRanked WHERE rn = 1
                ),
                EntregasUnificadas AS (
                    SELECT * FROM EntregasFiltradas

                    UNION ALL

                    SELECT 
                        (cc.Id + 1000000) AS Id,
                        cc.Fecha AS Fecha,
                        cc.CompaniaId AS CompaniaId,
                        c.Nombre AS CompaniaNombre,
                        c.Encargado AS Encargado,
                        ISNULL(c.TipoServicioId, 1) AS TipoServicioId,
                        cc.UsuarioId AS ConductorId,
                        u.NombreCompleto AS ConductorNombre,
                        ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados) AS Litros,
                        CONCAT('Entrega validada desde Control CompaÃ±Ã­as #', cc.Id, '. Falla: ', cc.DiferenciaLitros, ' L. [', cc.TipoLeche, '] ', cc.Observacion) AS Observacion,
                        ISNULL(cc.TipoLeche, 'VACA') AS TipoLeche,
                        1 AS PuedeModificar
                    FROM TB_CONTROL_COMPANIAS cc
                    INNER JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                    INNER JOIN TB_USUARIOS u ON cc.UsuarioId = u.Id
                    WHERE (cc.ControlRutaId = @controlRutaId 
                        OR cc.Observacion LIKE '%#' + CAST(@controlRutaId AS VARCHAR) + '%'
                        OR cc.Observacion LIKE '%Viaje #' + CAST(@controlRutaId AS VARCHAR) + '%')
                      AND NOT EXISTS (
                          SELECT 1 FROM TB_ENTREGAS_COMPANIA e0
                          WHERE e0.ControlCompaniaId = cc.Id
                             OR (e0.ControlRutaId = @controlRutaId AND e0.ControlCompaniaId IS NULL AND e0.CompaniaId = cc.CompaniaId)
                      )
                )
                SELECT * FROM EntregasUnificadas ORDER BY Id ASC";
            return await connection.QueryAsync<EntregaItemDto>(sql, new { controlRutaId });
        }

        public async Task<bool> EditarEntregaDeViajeAuditadoAsync(long controlRutaId, long entregaId, EditarEntregaViajeAuditadoDto dto, int usuarioId, string rol)
        {
            if (string.IsNullOrWhiteSpace(dto.Motivo)) throw new ArgumentException("El motivo o justificación de la modificación es obligatorio.");

            using var connection = new SqlConnection(_connectionString);
            if (!await TieneAccesoAdminOPermisoAsync(connection, usuarioId, rol, "CONTROL_RUTAS_EDITAR", "ENTREGAS_EDITAR"))
                throw new UnauthorizedAccessException("No tienes permisos de Administrador o edición para modificar entregas desde el Control de Viaje.");

            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) throw new InvalidOperationException("El Viaje / Ticket no existe.");

            var entregaActual = await connection.QueryFirstOrDefaultAsync<dynamic>(
                @"SELECT e.*, c.Nombre AS CompaniaNombre 
                  FROM TB_ENTREGAS_COMPANIA e 
                  INNER JOIN TB_COMPANIAS c ON e.CompaniaId = c.Id 
                  WHERE e.Id = @entregaId", new { entregaId });
            if (entregaActual == null) throw new InvalidOperationException("La entrega no existe.");

            var compNueva = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT Id, Nombre FROM TB_COMPANIAS WHERE Id = @CompaniaId", new { dto.CompaniaId });
            if (compNueva == null) throw new InvalidOperationException("La compaÃ±Ã­a seleccionada no existe.");

            string valAnt = $"CompaÃ±Ã­a: {entregaActual.CompaniaNombre} (ID: {entregaActual.CompaniaId}), Litros: {entregaActual.Litros}, Obs: {entregaActual.Observacion ?? "-"}";
            string valNue = $"CompaÃ±Ã­a: {compNueva.Nombre} (ID: {dto.CompaniaId}), Litros: {dto.Litros}, Obs: {dto.Observacion ?? "-"}";

            // 1. Actualizar entrega
            await connection.ExecuteAsync(@"
                UPDATE TB_ENTREGAS_COMPANIA
                SET CompaniaId = @CompaniaId,
                    Litros = @Litros,
                    Observacion = @Observacion,
                    ModifiedAt = GETDATE(),
                    ModifiedBy = @usuarioId
                WHERE Id = @entregaId",
                new { dto.CompaniaId, dto.Litros, dto.Observacion, usuarioId, entregaId });

            // 2. Registrar en BitÃ¡cora de AuditorÃ­a
            await connection.ExecuteAsync(@"
                INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                (ControlRutaId, TipoEntidad, EntidadId, TipoAccion, ValoresAnteriores, ValoresNuevos, Motivo, UsuarioId, Fecha)
                VALUES (@controlRutaId, 'RECEPTORIA_ENTREGA', @entregaId, 'EDITAR_ENTREGA', @valAnt, @valNue, @Motivo, @usuarioId, GETDATE());",
                new { controlRutaId, entregaId, valAnt, valNue, dto.Motivo, usuarioId });

            // 3. Recalcular métricas del ticket
            await _RecalcularMetricasTicketAsync(connection, controlRutaId, usuarioId);

            return true;
        }

        public Task<IEnumerable<LogModificacionControlDto>> ObtenerLogsModificacionesControlAsync(long controlRutaId)
            => _auditoria.ConsultarPorTicketAsync(controlRutaId);

        public Task<IEnumerable<LogModificacionControlDto>> ObtenerLogsAuditoriaGlobalAsync(DateTime? fechaDesde, DateTime? fechaHasta, string? tipoEntidad, string? busqueda, int limite = 200)
            => _auditoria.ConsultarGlobalAsync(fechaDesde, fechaHasta, tipoEntidad, busqueda, limite);

        private async Task _RecalcularMetricasTicketAsync(SqlConnection connection, long controlRutaId, int usuarioId)
        {
            var totalFincas = await connection.ExecuteScalarAsync<int>(
                @"SELECT ISNULL(SUM(r.Litros), 0) 
                  FROM TB_RUTAS_RECOLECCION r
                  INNER JOIN TB_FINCAS f ON r.FincaId = f.Id
                  WHERE r.ControlRutaId = @controlRutaId
                    AND f.Nombre NOT LIKE '%CHOFER%' AND f.Nombre NOT LIKE '%DESCUENTO%'",
                new { controlRutaId });

            var viaje = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT * FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId", new { controlRutaId });
            if (viaje == null) return;

            int totalReceptoria = viaje.LitrosRecibidosReceptoria ?? (int)viaje.TotalLitrosReceptoria;
            int totalPlanta = viaje.LitrosEntregadosCompania ?? 0;
            int recarga = viaje.LitrosCargadosAdicional ?? 0;

            int difRec = totalFincas - totalReceptoria;
            int difPlanta = (totalReceptoria + recarga) - totalPlanta;
            int mermaTotal = totalPlanta > 0 ? (difRec + difPlanta) : difRec;
            decimal porcentaje = totalFincas > 0 ? Math.Round((Math.Abs(mermaTotal) * 100.0m) / totalFincas, 2) : 0;

            await connection.ExecuteAsync(@"
                UPDATE TB_CONTROL_RUTAS
                SET TotalLitrosFinca = @totalFincas,
                    DiferenciaLitros = @mermaTotal,
                    DiferenciaReceptoria = @difRec,
                    MermaTotalLitros = @mermaTotal,
                    PorcentajeMerma = @porcentaje,
                    ModifiedAt = GETDATE(),
                    ModifiedBy = @usuarioId
                WHERE Id = @controlRutaId",
                new { totalFincas, mermaTotal, difRec, porcentaje, usuarioId, controlRutaId });
        }
    }

    // =====================================================================
    // REPOSITORY: ControlCompaniasRepository (Salidas a Queseras / CompaÃ±Ã­as)
    // =====================================================================

}
