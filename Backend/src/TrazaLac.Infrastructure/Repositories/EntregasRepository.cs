using System.Data;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Dapper;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Entities;

namespace TrazaLac.Infrastructure.Repositories
{
    public interface IEntregasRepository
    {
        Task<IEnumerable<EntregaItemDto>> ObtenerEntregasHoyAsync(int usuarioId, string rol, DateTime? fecha = null, DateTime? fechaInicio = null, DateTime? fechaFin = null, int? cicloId = null);
        Task<int> RegistrarEntregaAsync(RegistrarEntregaDto dto, int conductorId, string rol = "CHOFER");
        Task<bool> EditarEntregaAsync(int entregaId, EditarEntregaDto dto, int usuarioId, string rol);
        Task<bool> EliminarEntregaAsync(int entregaId, int usuarioId, string rol);
        Task<BalanceVolumetricoDto> ObtenerBalanceVolumetricoAsync(int? cicloId = null, DateTime? fechaInicio = null, DateTime? fechaFin = null);
        Task<ControlTanquesDiarioDto?> ObtenerControlTanquesDiarioAsync(DateTime fecha, string rol);
        Task<int> GuardarControlTanquesDiarioAsync(ControlTanquesDiarioDto dto, int userId, string userName, string rol);
        Task<bool> ConfirmarAperturaTanquesAsync(DateTime fecha, int userId, string userName, string rol);
        Task<bool> ConfirmarCierreTanquesAsync(DateTime fecha, int userId, string userName, string rol);
        Task<IEnumerable<TanqueReceptoriaDto>> ListarTanquesReceptoriaAsync(bool soloActivos = false);
        Task<int> CrearTanqueReceptoriaAsync(GuardarTanqueReceptoriaDto dto);
        Task<bool> ActualizarTanqueReceptoriaAsync(int id, GuardarTanqueReceptoriaDto dto);
        Task<bool> EliminarTanqueReceptoriaAsync(int id);
        Task<long> CrearEntradaTerceroAsync(CrearEntradaTerceroDto dto, int receptorUserId);
        Task<bool> EditarEntradaTerceroAsync(long controlRutaId, CrearEntradaTerceroDto dto, int receptorUserId);
    }

    public class EntregasRepository : IEntregasRepository
    {
        private readonly string _connectionString;
        private readonly IBalanceVolumetricoRepository _balanceVolumetricoRepository;
        private readonly ILibroEntregasSyncRepository _libroEntregasSync;
        private readonly IAuditoriaOperativaRepository _auditoria;

        public EntregasRepository(
            IConfiguration configuration,
            TrazaLac.Core.Interfaces.ITenantService? tenantService = null,
            IBalanceVolumetricoRepository? balanceVolumetricoRepository = null,
            ILibroEntregasSyncRepository? libroEntregasSync = null,
            IAuditoriaOperativaRepository? auditoria = null)
        {
            _connectionString = tenantService?.GetConnectionString() 
                ?? configuration.GetConnectionString("DefaultConnection") 
                ?? configuration.GetConnectionString("BD_TRANSPORTE") 
                ?? "Server=localhost;Database=BD_TRANSPORTE;Trusted_Connection=True;TrustServerCertificate=True;";
            _balanceVolumetricoRepository = balanceVolumetricoRepository ?? new BalanceVolumetricoRepository(configuration, tenantService);
            _libroEntregasSync = libroEntregasSync ?? new LibroEntregasSyncRepository();
            _auditoria = auditoria ?? new AuditoriaOperativaRepository(configuration, tenantService);
        }

        public async Task<IEnumerable<EntregaItemDto>> ObtenerEntregasHoyAsync(int usuarioId, string rol, DateTime? fecha = null, DateTime? fechaInicio = null, DateTime? fechaFin = null, int? cicloId = null)
        {
            using var connection = new SqlConnection(_connectionString);
            string whereFilter;
            object param;

            if (cicloId.HasValue && cicloId.Value > 0)
            {
                whereFilter = "e.CicloId = @cicloId";
                param = new { cicloId = cicloId.Value, usuarioId, rol };
            }
            else if (fechaInicio.HasValue && fechaFin.HasValue)
            {
                whereFilter = "e.Fecha >= @fechaInicio AND e.Fecha <= @fechaFin";
                param = new { fechaInicio = fechaInicio.Value.Date, fechaFin = fechaFin.Value.Date, usuarioId, rol };
            }
            else
            {
                var fechaConsulta = (fecha ?? DateTime.Today).Date;
                whereFilter = "e.Fecha = @fechaConsulta";
                param = new { fechaConsulta, usuarioId, rol };
            }

            var sql = $@"
                SELECT 
                    e.Id AS Id,
                    e.Fecha AS Fecha,
                    e.CompaniaId AS CompaniaId,
                    c.Nombre AS CompaniaNombre,
                    c.Encargado AS Encargado,
                    ISNULL(c.TipoServicioId, 1) AS TipoServicioId,
                    e.UsuarioId AS ConductorId,
                    u.NombreCompleto AS ConductorNombre,
                    u.NombreCompleto AS ChoferNombre,
                    COALESCE(NULLIF(cc.LitrosRecibidosCompania, 0), e.Litros) AS Litros,
                    e.Observacion AS Observacion,
                    e.ControlRutaId AS ControlRutaId,
                    e.ControlCompaniaId AS ControlCompaniaId,
                    ISNULL(cc.LitrosDespachados, cr.TotalLitrosFinca) AS TotalLitrosOrigen,
                    cr.TotalLitrosFinca AS LitrosFinca,
                    cr.LitrosCargadosAdicional AS LitrosCargadosAdicional,
                    ISNULL(cc.DiferenciaLitros, cr.DiferenciaLitros) AS DiferenciaLitros,
                    ISNULL(cc.PorcentajeMerma, cr.PorcentajeMerma) AS PorcentajeMerma,
                    ISNULL(cr.TipoDestino, CASE WHEN c.Nombre LIKE '%RECEPTORIA%' THEN 'RECEPTORIA' ELSE 'PLANTA' END) AS TipoDestino,
                    ISNULL(cc.Estado, cr.Estado) AS EstadoViaje,
                    CASE 
                        WHEN @rol IN ('ADMIN', 'SUPERADMIN') THEN 1
                        WHEN e.ControlRutaId IS NOT NULL AND EXISTS (
                            SELECT 1 FROM TB_CONTROL_RUTAS cr2 WHERE cr2.Id = e.ControlRutaId AND (cr2.Estado IN ('FINALIZADO', 'CERRADO') OR cr2.ProcesoActualId = 4)
                        ) THEN 0
                        WHEN e.ControlCompaniaId IS NOT NULL OR e.Observacion LIKE '%Control CompaÃ±Ã­as #%' THEN 0
                        WHEN e.UsuarioId = @usuarioId AND CAST(e.Fecha AS DATE) = CAST(DATEADD(hour, -4, GETUTCDATE()) AS DATE)
                             AND NOT EXISTS (
                                 SELECT 1 FROM TB_CONTROL_RUTAS cr2 
                                 WHERE (cr2.Id = e.ControlRutaId OR (cr2.UsuarioId = e.UsuarioId AND CAST(cr2.Fecha AS DATE) = CAST(e.Fecha AS DATE)))
                                   AND (cr2.ProcesoActualId > 1 OR cr2.Estado IN ('RECIBIDO', 'ENTREGADO', 'FINALIZADO', 'CERRADO'))
                             ) THEN 1
                        ELSE 0
                    END AS PuedeModificar
                FROM TB_ENTREGAS_COMPANIA e
                INNER JOIN TB_COMPANIAS c ON e.CompaniaId = c.Id
                INNER JOIN TB_USUARIOS u ON e.UsuarioId = u.Id
                LEFT JOIN TB_CONTROL_RUTAS cr ON e.ControlRutaId = cr.Id
                OUTER APPLY (
                    SELECT TOP 1 cc2.LitrosDespachados, cc2.LitrosRecibidosCompania, cc2.DiferenciaLitros, cc2.PorcentajeMerma, cc2.Estado
                    FROM TB_CONTROL_COMPANIAS cc2
                    WHERE (e.ControlCompaniaId IS NOT NULL AND cc2.Id = e.ControlCompaniaId)
                       OR (e.ControlCompaniaId IS NULL AND (
                           e.Observacion LIKE '%Control CompaÃ±Ã­as #' + CAST(cc2.Id AS VARCHAR) + '.%'
                           OR e.Observacion LIKE '%Control Companias #' + CAST(cc2.Id AS VARCHAR) + '.%'
                           OR e.Observacion LIKE '%Control CompaÃ±Ã­as #' + CAST(cc2.Id AS VARCHAR) + '%'
                           OR e.Observacion LIKE '%Control Companias #' + CAST(cc2.Id AS VARCHAR) + '%'
                           OR e.Observacion LIKE 'Entrega #' + CAST(cc2.Id AS VARCHAR) + '%'
                           OR (e.ControlRutaId IS NOT NULL AND cc2.ControlRutaId = e.ControlRutaId AND cc2.CompaniaId = e.CompaniaId)
                           OR (e.ControlRutaId IS NULL AND cc2.ControlRutaId IS NULL AND cc2.UsuarioId = e.UsuarioId AND CAST(cc2.Fecha AS DATE) = CAST(e.Fecha AS DATE) AND cc2.CompaniaId = e.CompaniaId)
                       ))
                    ORDER BY cc2.Id DESC
                ) cc
                WHERE {whereFilter}
                " + (rol == "CHOFER" ? " AND e.UsuarioId = @usuarioId " : "") + @"
                ORDER BY e.Fecha ASC, ISNULL(e.ControlRutaId, 0) ASC, e.Id ASC";

            return await connection.QueryAsync<EntregaItemDto>(sql, param);
        }

        public async Task<int> RegistrarEntregaAsync(RegistrarEntregaDto dto, int conductorId, string rol = "CHOFER")
        {
            using var connection = new SqlConnection(_connectionString);
            var fechaEntrega = dto.Fecha.Date;
            int choferEfectivo;
            if (rol.Contains("ADMIN", StringComparison.OrdinalIgnoreCase) || rol.Equals("SUPERVISOR", StringComparison.OrdinalIgnoreCase))
            {
                if (!dto.ConductorId.HasValue || dto.ConductorId.Value <= 0)
                {
                    throw new InvalidOperationException("Debe seleccionar el conductor asignado para registrar la entrega.");
                }
                choferEfectivo = dto.ConductorId.Value;
            }
            else
            {
                choferEfectivo = conductorId;
            }

            var esAdmin = await connection.ExecuteScalarAsync<int>(
                "SELECT COUNT(1) FROM TB_USUARIOS WHERE Id = @choferEfectivo AND (RolId = 1 OR UPPER(Rol) = 'ADMIN')",
                new { choferEfectivo });
            if (esAdmin > 0)
            {
                throw new InvalidOperationException("El usuario seleccionado tiene rol Administrador y no puede ser asignado como conductor.");
            }

            if (rol == "CHOFER")
            {
                // Solo bloquear si NO existe ningún ticket abierto para el chofer en esa fecha y sí existe uno ya cerrado
                var tieneAbierto = await connection.ExecuteScalarAsync<int>(
                    @"SELECT COUNT(1) FROM TB_CONTROL_RUTAS
                      WHERE UsuarioId = @choferEfectivo AND CAST(Fecha AS DATE) = @fechaEntrega
                        AND ISNULL(ProcesoActualId, 1) = 1
                        AND UPPER(ISNULL(Estado, '')) NOT IN ('RECIBIDO', 'ENTREGADO', 'FINALIZADO', 'CERRADO')",
                    new { choferEfectivo, fechaEntrega });

                if (tieneAbierto == 0)
                {
                    var ticketCerrado = await connection.ExecuteScalarAsync<int>(
                        @"SELECT COUNT(1) FROM TB_CONTROL_RUTAS
                          WHERE UsuarioId = @choferEfectivo AND CAST(Fecha AS DATE) = @fechaEntrega
                            AND (ISNULL(ProcesoActualId, 1) > 1 OR UPPER(ISNULL(Estado, '')) IN ('RECIBIDO', 'ENTREGADO', 'FINALIZADO', 'CERRADO'))",
                        new { choferEfectivo, fechaEntrega });

                    if (ticketCerrado > 0)
                    {
                        throw new InvalidOperationException("El ticket del dÃ­a ya fue recibido o finalizado. Crea un nuevo ticket antes de registrar otra entrega.");
                    }
                }
            }

            var cicloSql = "SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS WHERE @fechaEntrega BETWEEN FechaInicio AND FechaFin AND Estado = 'ABIERTO'";
            var cicloId = await connection.ExecuteScalarAsync<int?>(cicloSql, new { fechaEntrega });
            if (cicloId == null)
            {
                var cicloRecienteSql = "SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS WHERE Estado = 'ABIERTO' ORDER BY FechaInicio DESC, Id DESC";
                cicloId = await connection.ExecuteScalarAsync<int?>(cicloRecienteSql);
                if (cicloId == null)
                    throw new Exception("No existe una semana operativa activa en el sistema.");
            }

            // ValidaciÃ³n anti-duplicados (mismo chofer, misma compaÃ±Ã­a, misma fecha y mismos litros)
            var existeDuplicado = await connection.ExecuteScalarAsync<int>(
                @"SELECT COUNT(1) 
                  FROM TB_ENTREGAS_COMPANIA 
                  WHERE UsuarioId = @choferEfectivo 
                    AND CompaniaId = @companiaId 
                    AND CAST(Fecha AS DATE) = @fechaEntrega 
                    AND Litros = @litros",
                new { choferEfectivo, companiaId = dto.CompaniaId, fechaEntrega, litros = dto.Litros });

            if (existeDuplicado > 0)
            {
                throw new InvalidOperationException($"Ya existe una entrega registrada el {fechaEntrega:dd/MM/yyyy} para la compaÃ±Ã­a seleccionada por un monto de {dto.Litros:N0} Lts.");
            }

            var sqlInsert = @"
                INSERT INTO TB_ENTREGAS_COMPANIA 
                (CicloId, CompaniaId, UsuarioId, Fecha, Litros, Observacion, TipoMovimiento, TipoServicioId, CreatedAt, CreatedBy)
                VALUES 
                (@cicloId, @companiaId, @conductorId, @fecha, @litros, @observacion,
                 CASE WHEN EXISTS (SELECT 1 FROM TB_COMPANIAS c WHERE c.Id = @companiaId AND (ISNULL(c.EsPrincipal, 0) = 1 OR UPPER(ISNULL(c.Nombre, '')) LIKE '%RECEPTOR%' OR UPPER(ISNULL(c.Nombre, '')) LIKE '%PLANTA PRINCIPAL%')) THEN 'ENTRADA_SILO' ELSE 'SALIDA_PLANTA' END,
                 ISNULL((SELECT TOP 1 TipoServicioId FROM TB_COMPANIAS WHERE Id = @companiaId), 1),
                 GETDATE(), @conductorId);
                SELECT CAST(SCOPE_IDENTITY() as int);";

            return await connection.ExecuteScalarAsync<int>(sqlInsert, new
            {
                cicloId,
                companiaId = dto.CompaniaId,
                conductorId = choferEfectivo,
                fecha = fechaEntrega,
                litros = dto.Litros,
                observacion = dto.Observacion
            });
        }

        public async Task<bool> EditarEntregaAsync(int entregaId, EditarEntregaDto dto, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            var entrega = await connection.QueryFirstOrDefaultAsync<dynamic>("SELECT * FROM TB_ENTREGAS_COMPANIA WHERE Id = @entregaId", new { entregaId });
            if (entrega == null) return false;

            int conductorActual = (int)entrega.UsuarioId;
            DateTime fechaActual = (DateTime)entrega.Fecha;

            if (rol == "CHOFER")
            {
                if (conductorActual != usuarioId)
                    throw new UnauthorizedAccessException("No tienes permiso para editar entregas de otros conductores.");

                var ticket = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    @"SELECT ProcesoActualId, Estado 
                      FROM TB_CONTROL_RUTAS 
                      WHERE UsuarioId = @conductorActual AND CAST(Fecha AS DATE) = @fechaActual 
                      ORDER BY Id DESC",
                    new { conductorActual, fechaActual = fechaActual.Date });

                if (ticket != null && (ticket.ProcesoActualId != 1 || (ticket.Estado != "ABIERTO" && ticket.Estado != "PENDIENTE")))
                    throw new InvalidOperationException("No puedes editar entregas de un ticket recibido, entregado o cerrado.");

                if (fechaActual.Date != DateTime.Today)
                    throw new UnauthorizedAccessException("Solo puedes editar entregas registradas el dÃ­a de hoy.");
            }

            DateTime fechaFinal = dto.Fecha?.Date ?? fechaActual;
            int litrosFinal = dto.Litros ?? (int)entrega.Litros;
            int companiaFinal = dto.CompaniaId ?? (int)entrega.CompaniaId;
            var rUp = (rol ?? string.Empty).Trim().ToUpperInvariant();
            bool esAdminEnt = rUp == "ADMIN" || rUp == "SUPERADMIN" || rUp == "SUPER_ADMIN" || rUp == "ADMINISTRADOR";
            int conductorFinal = (esAdminEnt && dto.ConductorId.HasValue && dto.ConductorId.Value > 0)
                ? dto.ConductorId.Value
                : conductorActual;
            string? observacionFinal = dto.Observacion ?? (string?)entrega.Observacion;

            var sql = @"
                UPDATE TB_ENTREGAS_COMPANIA 
                SET Litros = @litrosFinal,
                    CompaniaId = @companiaFinal,
                    UsuarioId = @conductorFinal,
                    Fecha = @fechaFinal,
                    Observacion = @observacionFinal,
                    ModifiedAt = GETDATE(),
                    ModifiedBy = @usuarioId
                WHERE Id = @entregaId";

            var rows = await connection.ExecuteAsync(sql, new
            {
                litrosFinal,
                companiaFinal,
                conductorFinal,
                fechaFinal,
                observacionFinal,
                usuarioId,
                entregaId
            });

            if (rows > 0 && entrega.ControlCompaniaId != null)
            {
                long ccId = (long)entrega.ControlCompaniaId;
                await connection.ExecuteAsync(@"
                    UPDATE TB_CONTROL_COMPANIAS
                    SET Fecha = @fechaFinal,
                        CompaniaId = @companiaFinal,
                        UsuarioId = @conductorFinal,
                        LitrosDespachados = @litrosFinal,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @usuarioId
                    WHERE Id = @ccId",
                    new { fechaFinal, companiaFinal, conductorFinal, litrosFinal, usuarioId, ccId });
            }

            if (rows > 0 && entrega.ControlRutaId != null)
            {
                await _libroEntregasSync.RecalcularMetricasReceptoriaTicketAsync(connection, (long)entrega.ControlRutaId, usuarioId);
            }
            if (rows > 0)
            {
                long? crIdLog = entrega.ControlRutaId != null ? (long?)Convert.ToInt64(entrega.ControlRutaId) : null;
                var valAntLog = $"CompaniaId: {entrega.CompaniaId}, Litros: {entrega.Litros} L, Tipo: {entrega.TipoLeche ?? "VACA"}";
                var valNueLog = $"CompaniaId: {dto.CompaniaId}, Litros: {dto.Litros} L";
                await _auditoria.RegistrarAsync(crIdLog, "RECEPTORIA", entregaId, "EDITAR_ENTREGA", valAntLog, valNueLog, string.IsNullOrWhiteSpace(dto.Observacion) ? "Entrega editada desde Receptoría" : dto.Observacion, usuarioId, connection);
            }
            return rows > 0;
        }

        public async Task<bool> EliminarEntregaAsync(int entregaId, int usuarioId, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            var entrega = await connection.QueryFirstOrDefaultAsync<dynamic>("SELECT * FROM TB_ENTREGAS_COMPANIA WHERE Id = @entregaId", new { entregaId });
            if (entrega == null) return false;

            if (rol == "CHOFER")
            {
                if ((int)entrega.UsuarioId != usuarioId)
                    throw new UnauthorizedAccessException("No puedes eliminar entregas de otros conductores.");

                DateTime fechaActual = ((DateTime)entrega.Fecha).Date;
                int conductorActual = (int)entrega.UsuarioId;

                var ticket = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    @"SELECT ProcesoActualId, Estado 
                      FROM TB_CONTROL_RUTAS 
                      WHERE UsuarioId = @conductorActual AND CAST(Fecha AS DATE) = @fechaActual 
                      ORDER BY Id DESC",
                    new { conductorActual, fechaActual });

                if (ticket != null && (ticket.ProcesoActualId != 1 || (ticket.Estado != "ABIERTO" && ticket.Estado != "PENDIENTE")))
                    throw new InvalidOperationException("No puedes eliminar entregas de un ticket recibido, entregado o cerrado.");

                if (fechaActual != DateTime.Today)
                    throw new UnauthorizedAccessException("Solo puedes eliminar entregas registradas el dÃ­a de hoy.");
            }

            var rows = await connection.ExecuteAsync("DELETE FROM TB_ENTREGAS_COMPANIA WHERE Id = @entregaId", new { entregaId });

            if (rows > 0)
            {
                // Sincronizar eliminación con TB_CONTROL_COMPANIAS para evitar registros huérfanos en Abonos Compañías / Salidas
                long? ccId = null;
                try
                {
                    if (entrega.ControlCompaniaId != null)
                        ccId = Convert.ToInt64(entrega.ControlCompaniaId);
                }
                catch { }

                if (ccId.HasValue && ccId.Value > 0)
                {
                    await connection.ExecuteAsync("DELETE FROM TB_CONTROL_COMPANIAS WHERE Id = @ccId", new { ccId = ccId.Value });
                }
                else
                {
                    // Fallback para entregas legacy sin ControlCompaniaId explícito (solo compañías externas, no receptoría principal)
                    int companiaId = (int)entrega.CompaniaId;
                    int choferId = (int)entrega.UsuarioId;
                    DateTime fechaEnt = ((DateTime)entrega.Fecha).Date;
                    decimal litrosEnt = Convert.ToDecimal(entrega.Litros ?? 0);
                    string tipoLecheEnt = (string?)entrega.TipoLeche ?? "VACA";

                    await connection.ExecuteAsync(@"
                        DELETE TOP (1) cc
                        FROM TB_CONTROL_COMPANIAS cc
                        INNER JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                        WHERE ISNULL(c.EsPrincipal, 0) = 0
                          AND cc.CompaniaId = @companiaId
                          AND cc.UsuarioId = @choferId
                          AND CAST(cc.Fecha AS DATE) = @fechaEnt
                          AND ABS(ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados) - @litrosEnt) <= 1
                          AND UPPER(ISNULL(cc.TipoLeche, 'VACA')) = UPPER(@tipoLecheEnt)",
                        new { companiaId, choferId, fechaEnt, litrosEnt, tipoLecheEnt });
                }
            }

            if (rows > 0 && entrega.ControlRutaId != null)
            {
                await _libroEntregasSync.RecalcularMetricasReceptoriaTicketAsync(connection, (long)entrega.ControlRutaId, usuarioId);
            }
            if (rows > 0)
            {
                long? crIdLog = entrega.ControlRutaId != null ? (long?)Convert.ToInt64(entrega.ControlRutaId) : null;
                var valAntLog = $"CompaniaId: {entrega.CompaniaId}, Litros: {entrega.Litros} L, Tipo: {entrega.TipoLeche ?? "VACA"}, Fecha: {((DateTime)entrega.Fecha):dd/MM/yyyy}";
                await _auditoria.RegistrarAsync(crIdLog, "RECEPTORIA", entregaId, "ELIMINAR_ENTREGA", valAntLog, "ELIMINADO", "Entrega eliminada desde Receptoría", usuarioId, connection);
            }
            return rows > 0;
        }

        public Task<BalanceVolumetricoDto> ObtenerBalanceVolumetricoAsync(int? cicloId = null, DateTime? fechaInicio = null, DateTime? fechaFin = null)
            => _balanceVolumetricoRepository.ObtenerBalanceVolumetricoAsync(cicloId, fechaInicio, fechaFin);

        public Task<ControlTanquesDiarioDto?> ObtenerControlTanquesDiarioAsync(DateTime fecha, string rol)
            => _balanceVolumetricoRepository.ObtenerControlTanquesDiarioAsync(fecha, rol);

        public Task<int> GuardarControlTanquesDiarioAsync(ControlTanquesDiarioDto dto, int userId, string userName, string rol)
            => _balanceVolumetricoRepository.GuardarControlTanquesDiarioAsync(dto, userId, userName, rol);

        public Task<bool> ConfirmarAperturaTanquesAsync(DateTime fecha, int userId, string userName, string rol)
            => _balanceVolumetricoRepository.ConfirmarAperturaTanquesAsync(fecha, userId, userName, rol);

        public Task<bool> ConfirmarCierreTanquesAsync(DateTime fecha, int userId, string userName, string rol)
            => _balanceVolumetricoRepository.ConfirmarCierreTanquesAsync(fecha, userId, userName, rol);

        public Task<IEnumerable<TanqueReceptoriaDto>> ListarTanquesReceptoriaAsync(bool soloActivos = false)
            => _balanceVolumetricoRepository.ListarTanquesReceptoriaAsync(soloActivos);

        public Task<int> CrearTanqueReceptoriaAsync(GuardarTanqueReceptoriaDto dto)
            => _balanceVolumetricoRepository.CrearTanqueReceptoriaAsync(dto);

        public Task<bool> ActualizarTanqueReceptoriaAsync(int id, GuardarTanqueReceptoriaDto dto)
            => _balanceVolumetricoRepository.ActualizarTanqueReceptoriaAsync(id, dto);

        public Task<bool> EliminarTanqueReceptoriaAsync(int id)
            => _balanceVolumetricoRepository.EliminarTanqueReceptoriaAsync(id);

        public async Task<long> CrearEntradaTerceroAsync(CrearEntradaTerceroDto dto, int receptorUserId)
        {
            if (dto.Litros <= 0)
                throw new ArgumentException("Los litros recibidos deben ser mayores a cero.");

            if ((!dto.FincaId.HasValue || dto.FincaId.Value <= 0) && string.IsNullOrWhiteSpace(dto.NuevaFincaNombre))
                throw new ArgumentException("Debe seleccionar una finca existente o ingresar el nombre de la nueva finca.");

            using var connection = new SqlConnection(_connectionString);
            await connection.OpenAsync();
            using var transaction = connection.BeginTransaction();

            try
            {
                DateTime fechaOp = dto.Fecha == default ? DateTime.Today : dto.Fecha.Date;
                string tipoLeche = string.IsNullOrWhiteSpace(dto.TipoLeche) ? "VACA" : dto.TipoLeche.Trim().ToUpper();

                // 1. Conductor fijo OTROS
                int? choferOtrosId = await connection.ExecuteScalarAsync<int?>(@"
                    SELECT TOP 1 Id FROM TB_USUARIOS
                    WHERE IsDeleted = 0 AND Activo = 1
                      AND (UPPER(Username) = 'OTROS.OTROS' OR UPPER(NombreCompleto) = 'OTROS')
                    ORDER BY Id ASC", transaction: transaction);
                int usuarioIdOtros = choferOtrosId ?? receptorUserId;

                // 2. ReceptorÃ­a Principal (EsPrincipal = 1)
                int? receptoriaId = await connection.ExecuteScalarAsync<int?>(@"
                    SELECT TOP 1 Id FROM TB_COMPANIAS
                    WHERE IsDeleted = 0 AND Activo = 1
                      AND (ISNULL(EsPrincipal, 0) = 1 OR UPPER(Nombre) LIKE '%RECEPTORIA%' OR UPPER(Nombre) LIKE '%RECEPTORÃA%' OR UPPER(Nombre) LIKE '%PLANTA PRINCIPAL%')
                    ORDER BY ISNULL(EsPrincipal, 0) DESC, Id ASC", transaction: transaction);
                if (!receptoriaId.HasValue)
                    throw new InvalidOperationException("No se encontrÃ³ una ReceptorÃ­a Principal configurada en TB_COMPANIAS.");

                // 3. Ciclo operativo para la fecha
                int? cicloId = await connection.ExecuteScalarAsync<int?>(@"
                    SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS
                    WHERE CAST(@fechaOp AS DATE) >= CAST(FechaInicio AS DATE)
                      AND CAST(@fechaOp AS DATE) <= CAST(FechaFin AS DATE)
                    ORDER BY Id DESC", new { fechaOp }, transaction: transaction);
                if (!cicloId.HasValue)
                {
                    cicloId = await connection.ExecuteScalarAsync<int?>(@"
                        SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS
                        WHERE Estado IN ('ABIERTO', 'ACTIVO', 'ACTIVA')
                        ORDER BY Id DESC", transaction: transaction);
                }
                int cicloFinal = cicloId ?? 1;

                // 4. Resolver o crear Finca
                int fincaId = dto.FincaId ?? 0;
                if (fincaId <= 0)
                {
                    string nombreNuevo = dto.NuevaFincaNombre!.Trim();
                    int? existenteId = await connection.ExecuteScalarAsync<int?>(@"
                        SELECT TOP 1 Id FROM TB_FINCAS
                        WHERE IsDeleted = 0 AND UPPER(LTRIM(RTRIM(Nombre))) = UPPER(@nombreNuevo)",
                        new { nombreNuevo }, transaction: transaction);

                    if (existenteId.HasValue && existenteId.Value > 0)
                    {
                        fincaId = existenteId.Value;
                    }
                    else
                    {
                        string prop = string.IsNullOrWhiteSpace(dto.NuevaFincaPropietario) ? nombreNuevo : dto.NuevaFincaPropietario.Trim();
                        decimal precioLitro = dto.NuevaFincaPrecioLitro.HasValue && dto.NuevaFincaPrecioLitro.Value >= 0
                            ? dto.NuevaFincaPrecioLitro.Value
                            : 0m;

                        fincaId = await connection.ExecuteScalarAsync<int>(@"
                            INSERT INTO TB_FINCAS
                            (Nombre, Propietario, PrecioLitroUSD, PrecioLitroAcidaUSD, TieneDosTiposLeche, TipoServicioId, Activo, IsDeleted, CreatedAt)
                            VALUES
                            (@nombreNuevo, @prop, @precioLitro, 0, 0, 1, 1, 0, GETDATE());
                            SELECT CAST(SCOPE_IDENTITY() AS INT);",
                            new { nombreNuevo, prop, precioLitro }, transaction: transaction);
                    }
                }

                string? obsUsuario = string.IsNullOrWhiteSpace(dto.Observacion)
                    ? null
                    : dto.Observacion.Replace("[ENTRADA TERCERO]", "").Trim();
                if (string.IsNullOrWhiteSpace(obsUsuario)) obsUsuario = null;

                string obsTexto = obsUsuario == null
                    ? "[ENTRADA TERCERO] Recepción directa en Receptoría"
                    : $"[ENTRADA TERCERO] {obsUsuario}";

                // 5. Crear Control de Viaje (queda EN_RECEPTORIA / Proceso 2 para poder editar o confirmar antes de pasar a FINALIZADO)
                long controlRutaId = await connection.ExecuteScalarAsync<long>(@"
                    INSERT INTO TB_CONTROL_RUTAS
                    (Fecha, UsuarioId, CicloId, TotalLitrosFinca, TotalLitrosReceptoria, LitrosRecibidosReceptoria,
                     DiferenciaLitros, DiferenciaReceptoria, MermaTotalLitros, PorcentajeMerma,
                     Estado, ProcesoActualId, TipoDestino, CompaniaDestinoId, FechaLlegadaReceptoria,
                     Observacion, CreatedAt)
                    VALUES
                    (@fechaOp, @usuarioIdOtros, @cicloFinal, @litros, 0, NULL,
                     0, 0, 0, 0,
                     'EN_RECEPTORIA', 2, 'RECEPTORIA', @receptoriaId, GETDATE(),
                     @obsTexto, GETDATE());
                    SELECT CAST(SCOPE_IDENTITY() AS BIGINT);",
                    new { fechaOp, usuarioIdOtros, cicloFinal, litros = dto.Litros, receptoriaId = receptoriaId.Value, obsTexto },
                    transaction: transaction);

                // 6. Registrar parada de finca para que entre en Liquidaciones y Reportes de Fincas
                //    (Observacion de la finca SOLO guarda texto ingresado por usuario/chofer, nunca tags de sistema)
                await connection.ExecuteAsync(@"
                    INSERT INTO TB_RUTAS_RECOLECCION
                    (ControlRutaId, UsuarioId, FincaId, CicloId, Fecha, Litros, TipoLeche, EsAcida, EsDiferido, Observacion, CreatedAt)
                    VALUES
                    (@controlRutaId, @usuarioIdOtros, @fincaId, @cicloFinal, @fechaOp, @litros, @tipoLeche, 0, 0, @obsFinca, GETDATE());",
                    new { controlRutaId, usuarioIdOtros, fincaId, cicloFinal, fechaOp, litros = dto.Litros, tipoLeche, obsFinca = obsUsuario },
                    transaction: transaction);

                // 7. Registrar ingreso pendiente en TB_CONTROL_COMPANIAS hacia ReceptorÃ­a Principal (EN VIA hasta confirmar en silos)
                await connection.ExecuteAsync(@"
                    INSERT INTO TB_CONTROL_COMPANIAS
                    (Fecha, UsuarioId, CompaniaId, CicloId, LitrosDespachados, LitrosRecibidosCompania,
                     DiferenciaLitros, PorcentajeMerma, Estado, TipoLeche, Observacion,
                     ControlRutaId, TipoMovimiento, TipoServicioId, LitrosCampoAsignados, FechaSalida, CreatedAt, CreatedBy)
                    VALUES
                    (@fechaOp, @usuarioIdOtros, @receptoriaId, @cicloFinal, @litros, NULL,
                     0, 0, 'EN VIA', @tipoLeche, @obsTexto,
                     @controlRutaId, 'ENTRADA_SILO', 1, @litros, GETDATE(), GETDATE(), @receptorUserId);",
                    new { fechaOp, usuarioIdOtros, receptoriaId = receptoriaId.Value, cicloFinal, litros = dto.Litros, tipoLeche, obsTexto, controlRutaId, receptorUserId },
                    transaction: transaction);

                transaction.Commit();
                return controlRutaId;
            }
            catch
            {
                transaction.Rollback();
                throw;
            }
        }

        public async Task<bool> EditarEntradaTerceroAsync(long controlRutaId, CrearEntradaTerceroDto dto, int receptorUserId)
        {
            if (dto.Litros <= 0)
                throw new ArgumentException("Los litros recibidos deben ser mayores a cero.");

            if ((!dto.FincaId.HasValue || dto.FincaId.Value <= 0) && string.IsNullOrWhiteSpace(dto.NuevaFincaNombre))
                throw new ArgumentException("Debe seleccionar una finca existente o ingresar el nombre de la nueva finca.");

            using var connection = new SqlConnection(_connectionString);
            await connection.OpenAsync();
            using var transaction = connection.BeginTransaction();

            try
            {
                var ticket = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT Id, Estado, ProcesoActualId FROM TB_CONTROL_RUTAS WHERE Id = @controlRutaId",
                    new { controlRutaId }, transaction: transaction);

                if (ticket == null)
                    throw new InvalidOperationException("El ticket de entrada no existe.");

                string estadoActual = ((string?)ticket.Estado ?? "").Trim().ToUpper();
                int procActual = (int)(ticket.ProcesoActualId ?? 1);
                if (estadoActual == "FINALIZADO" || estadoActual == "CERRADO" || procActual >= 4)
                    throw new InvalidOperationException("Este ticket ya fue confirmado/finalizado y no puede editarse.");

                DateTime fechaOp = dto.Fecha == default ? DateTime.Today : dto.Fecha.Date;
                string tipoLeche = string.IsNullOrWhiteSpace(dto.TipoLeche) ? "VACA" : dto.TipoLeche.Trim().ToUpper();

                int? cicloId = await connection.ExecuteScalarAsync<int?>(@"
                    SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS
                    WHERE CAST(@fechaOp AS DATE) >= CAST(FechaInicio AS DATE)
                      AND CAST(@fechaOp AS DATE) <= CAST(FechaFin AS DATE)
                    ORDER BY Id DESC", new { fechaOp }, transaction: transaction);
                if (!cicloId.HasValue)
                {
                    cicloId = await connection.ExecuteScalarAsync<int?>(@"
                        SELECT TOP 1 Id FROM TB_CICLOS_OPERATIVOS
                        WHERE Estado IN ('ABIERTO', 'ACTIVO', 'ACTIVA')
                        ORDER BY Id DESC", transaction: transaction);
                }
                int cicloFinal = cicloId ?? 1;

                int fincaId = dto.FincaId ?? 0;
                if (fincaId <= 0)
                {
                    string nombreNuevo = dto.NuevaFincaNombre!.Trim();
                    int? existenteId = await connection.ExecuteScalarAsync<int?>(@"
                        SELECT TOP 1 Id FROM TB_FINCAS
                        WHERE IsDeleted = 0 AND UPPER(LTRIM(RTRIM(Nombre))) = UPPER(@nombreNuevo)",
                        new { nombreNuevo }, transaction: transaction);

                    if (existenteId.HasValue && existenteId.Value > 0)
                    {
                        fincaId = existenteId.Value;
                    }
                    else
                    {
                        string prop = string.IsNullOrWhiteSpace(dto.NuevaFincaPropietario) ? nombreNuevo : dto.NuevaFincaPropietario.Trim();
                        decimal precioLitro = dto.NuevaFincaPrecioLitro.HasValue && dto.NuevaFincaPrecioLitro.Value >= 0
                            ? dto.NuevaFincaPrecioLitro.Value
                            : 0m;

                        fincaId = await connection.ExecuteScalarAsync<int>(@"
                            INSERT INTO TB_FINCAS
                            (Nombre, Propietario, PrecioLitroUSD, PrecioLitroAcidaUSD, TieneDosTiposLeche, TipoServicioId, Activo, IsDeleted, CreatedAt)
                            VALUES
                            (@nombreNuevo, @prop, @precioLitro, 0, 0, 1, 1, 0, GETDATE());
                            SELECT CAST(SCOPE_IDENTITY() AS INT);",
                            new { nombreNuevo, prop, precioLitro }, transaction: transaction);
                    }
                }

                string obsLimpia = (dto.Observacion ?? "").Replace("[ENTRADA TERCERO]", "").Trim();
                string? obsFinca = string.IsNullOrWhiteSpace(obsLimpia) ? null : obsLimpia;
                string obsTexto = obsFinca == null
                    ? "[ENTRADA TERCERO] Recepción directa en Receptoría"
                    : $"[ENTRADA TERCERO] {obsFinca}";

                await connection.ExecuteAsync(@"
                    UPDATE TB_CONTROL_RUTAS
                    SET Fecha = @fechaOp,
                        CicloId = @cicloFinal,
                        TotalLitrosFinca = @litros,
                        Observacion = @obsTexto,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @receptorUserId
                    WHERE Id = @controlRutaId;",
                    new { fechaOp, cicloFinal, litros = dto.Litros, obsTexto, receptorUserId, controlRutaId },
                    transaction: transaction);

                await connection.ExecuteAsync(@"
                    UPDATE TB_RUTAS_RECOLECCION
                    SET FincaId = @fincaId,
                        CicloId = @cicloFinal,
                        Fecha = @fechaOp,
                        Litros = @litros,
                        TipoLeche = @tipoLeche,
                        Observacion = @obsFinca,
                        ModifiedAt = GETDATE()
                    WHERE ControlRutaId = @controlRutaId;",
                    new { fincaId, cicloFinal, fechaOp, litros = dto.Litros, tipoLeche, obsFinca, controlRutaId },
                    transaction: transaction);

                await connection.ExecuteAsync(@"
                    UPDATE TB_CONTROL_COMPANIAS
                    SET Fecha = @fechaOp,
                        CicloId = @cicloFinal,
                        LitrosDespachados = @litros,
                        TipoLeche = @tipoLeche,
                        Observacion = @obsTexto,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = @receptorUserId
                    WHERE ControlRutaId = @controlRutaId;",
                    new { fechaOp, cicloFinal, litros = dto.Litros, tipoLeche, obsTexto, receptorUserId, controlRutaId },
                    transaction: transaction);

                transaction.Commit();
                return true;
            }
            catch
            {
                transaction.Rollback();
                throw;
            }
        }
    }

    // =========================================================================
    // REPOSITORIO DE REPORTES
    // =========================================================================

}
