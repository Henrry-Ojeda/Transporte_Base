using System.Data;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Dapper;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Entities;

namespace TrazaLac.Infrastructure.Repositories
{
    public interface IPagosUsuariosRepository
    {
        Task<IEnumerable<PagoUsuarioDto>> ObtenerPagosAsync(int? cicloId = null, int? usuarioId = null, string? tipoBeneficiario = null, string? estado = null);
        Task<PagoUsuarioDto?> ObtenerPagoPorIdAsync(int id);
        Task<IEnumerable<ItemCalculoPagoUsuarioDto>> CalcularLiquidacionUsuariosSemanaAsync(int cicloId);
        Task<int> CrearPagoUsuarioAsync(CrearPagoUsuarioDto dto, int? operadorId = null);
        Task<bool> ActualizarPagoUsuarioAsync(int id, EditarPagoUsuarioDto dto, int? operadorId = null);
        Task<bool> AnularPagoUsuarioAsync(int id, string motivo, int? operadorId = null);
        Task<IEnumerable<dynamic>> ObtenerAdelantosUsuariosAsync(int? usuarioId = null, string? estado = null);
        Task<int> CrearAdelantoUsuarioAsync(int usuarioId, decimal montoTotalUSD, int numeroCuotas, string? observacion, int? operadorId = null);
        Task<IEnumerable<LogPagoUsuarioDto>> ObtenerLogsPagosAsync(int? pagoId = null, int? usuarioId = null);
        Task<IEnumerable<TabuladorUsuarioNominaDto>> ObtenerTabuladorYCalculoAsync(DateTime? desde = null, DateTime? hasta = null);
        Task<bool> GuardarTabuladorUsuarioAsync(int usuarioId, GuardarTabuladorUsuarioDto dto);
        Task<TarifasViajesNominaConfigDto> ObtenerTarifasViajesDefectoAsync();
        Task<bool> GuardarTarifasViajesDefectoAsync(GuardarTarifasViajesNominaDto dto, string? modificadoPor = null);
        Task<DetalleViajesSemanaChoferDto> ObtenerDetalleViajesSemanaAsync(int usuarioId, int? cicloId = null);
    }

    public class PagosUsuariosRepository : IPagosUsuariosRepository
    {
        private readonly string _connectionString;

        public PagosUsuariosRepository(IConfiguration configuration, TrazaLac.Core.Interfaces.ITenantService? tenantService = null)
        {
            _connectionString = tenantService?.GetConnectionString() 
                ?? configuration.GetConnectionString("DefaultConnection") 
                ?? configuration.GetConnectionString("BD_TRANSPORTE") 
                ?? "Server=localhost;Database=BD_TRANSPORTE_V2;Trusted_Connection=True;TrustServerCertificate=True;";
        }

        public async Task<IEnumerable<PagoUsuarioDto>> ObtenerPagosAsync(int? cicloId = null, int? usuarioId = null, string? tipoBeneficiario = null, string? estado = null)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                SELECT p.Id, p.UsuarioId, u.NombreCompleto, u.Cedula, u.Telefono, u.Rol,
                       p.CicloId, c.Codigo AS CicloCodigo, p.TipoBeneficiario, p.FechaPago,
                       p.TotalLitros, p.TarifaPorLitroUSD, p.MontoFijoUSD, p.TotalBrutoUSD,
                       p.TasaBcv, p.TotalBrutoBs, p.TotalAdelantosUSD, p.TotalAdelantosBs,
                       p.DescuentoLecheUSD, p.DescuentoLecheBs, p.ConceptoDescuentoLeche,
                       p.OtrasDeduccionesUSD, p.OtrasDeduccionesBs, p.ConceptoDeducciones,
                       p.TotalNetoUSD, p.TotalNetoBs, p.EstadoPago, p.MetodoPago,
                       p.BancoDestino, p.NumeroReferencia, p.Observaciones,
                       p.CreatedBy, op.NombreCompleto AS CreadoPorNombre, p.CreatedAt,
                       p.UpdatedBy, p.UpdatedAt
                FROM TB_PAGOS_USUARIOS p
                INNER JOIN TB_USUARIOS u ON p.UsuarioId = u.Id
                LEFT JOIN TB_CICLOS_OPERATIVOS c ON p.CicloId = c.Id
                LEFT JOIN TB_USUARIOS op ON p.CreatedBy = op.Id
                WHERE 1=1 " +
                (cicloId.HasValue ? " AND p.CicloId = @cicloId " : "") +
                (usuarioId.HasValue ? " AND p.UsuarioId = @usuarioId " : "") +
                (!string.IsNullOrWhiteSpace(tipoBeneficiario) ? " AND p.TipoBeneficiario = @tipoBeneficiario " : "") +
                (!string.IsNullOrWhiteSpace(estado) ? " AND p.EstadoPago = @estado " : "") + @"
                ORDER BY p.FechaPago DESC, p.Id DESC";

            return await connection.QueryAsync<PagoUsuarioDto>(sql, new { cicloId, usuarioId, tipoBeneficiario, estado });
        }

        public async Task<PagoUsuarioDto?> ObtenerPagoPorIdAsync(int id)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                SELECT p.Id, p.UsuarioId, u.NombreCompleto, u.Cedula, u.Telefono, u.Rol,
                       p.CicloId, c.Codigo AS CicloCodigo, p.TipoBeneficiario, p.FechaPago,
                       p.TotalLitros, p.TarifaPorLitroUSD, p.MontoFijoUSD, p.TotalBrutoUSD,
                       p.TasaBcv, p.TotalBrutoBs, p.TotalAdelantosUSD, p.TotalAdelantosBs,
                       p.DescuentoLecheUSD, p.DescuentoLecheBs, p.ConceptoDescuentoLeche,
                       p.OtrasDeduccionesUSD, p.OtrasDeduccionesBs, p.ConceptoDeducciones,
                       p.TotalNetoUSD, p.TotalNetoBs, p.EstadoPago, p.MetodoPago,
                       p.BancoDestino, p.NumeroReferencia, p.Observaciones,
                       p.CreatedBy, op.NombreCompleto AS CreadoPorNombre, p.CreatedAt,
                       p.UpdatedBy, p.UpdatedAt
                FROM TB_PAGOS_USUARIOS p
                INNER JOIN TB_USUARIOS u ON p.UsuarioId = u.Id
                LEFT JOIN TB_CICLOS_OPERATIVOS c ON p.CicloId = c.Id
                LEFT JOIN TB_USUARIOS op ON p.CreatedBy = op.Id
                WHERE p.Id = @id";

            return await connection.QueryFirstOrDefaultAsync<PagoUsuarioDto>(sql, new { id });
        }

        public async Task<IEnumerable<ItemCalculoPagoUsuarioDto>> CalcularLiquidacionUsuariosSemanaAsync(int cicloId)
        {
            using var connection = new SqlConnection(_connectionString);
            
            // 1. Obtener ciclo operativo
            var ciclo = await connection.QueryFirstOrDefaultAsync<dynamic>(
                "SELECT Id, Codigo, FechaInicio, FechaFin FROM TB_CICLOS_OPERATIVOS WHERE Id = @cicloId",
                new { cicloId });

            if (ciclo == null) return Enumerable.Empty<ItemCalculoPagoUsuarioDto>();

            DateTime fechaInicio = ciclo.FechaInicio;
            DateTime fechaFin = ciclo.FechaFin;

            // 2. Obtener usuarios tipo CHOFER o MATERA activos
            var usuarios = await connection.QueryAsync<dynamic>(@"
                SELECT u.Id, u.NombreCompleto, u.Cedula, u.Telefono, u.Rol, 
                       ISNULL(u.TarifaPorLitro, 0) AS TarifaPorLitro,
                       ISNULL(u.SueldoBase, 0) AS SueldoBase,
                       ISNULL(u.FrecuenciaPago, 'Semanal') AS FrecuenciaPago,
                       ISNULL(u.TipoPago, 'Variado') AS TipoPago
                FROM TB_USUARIOS u
                WHERE u.Activo = 1
                ORDER BY u.Rol, u.NombreCompleto");

            var items = new List<ItemCalculoPagoUsuarioDto>();

            foreach (var u in usuarios)
            {
                int uId = u.Id;
                string rol = u.Rol?.ToString() ?? "CHOFER";
                decimal tarifa = Convert.ToDecimal(u.TarifaPorLitro);
                decimal sueldoBase = Convert.ToDecimal(u.SueldoBase);
                string tipoPago = u.TipoPago?.ToString() ?? "Variado";

                // 3. Litros y viajes en la semana operativa (desde TB_RUTAS_RECOLECCION y TB_CONTROL_RUTAS)
                var statsRuta = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                    SELECT 
                        COUNT(DISTINCT r.Id) AS TotalViajes,
                        ISNULL(SUM(r.Litros), 0) AS TotalRecolectados,
                        ISNULL(SUM(CASE WHEN r.EsAcida = 1 THEN r.Litros ELSE 0 END), 0) AS TotalAcida,
                        (
                            SELECT ISNULL(SUM(ISNULL(cr.DiferenciaReceptoria, ISNULL(cr.DiferenciaLitros, 0))), 0)
                            FROM TB_CONTROL_RUTAS cr
                            WHERE cr.UsuarioId = @uId AND (cr.CicloId = @cicloId OR (cr.Fecha >= @fechaInicio AND cr.Fecha <= @fechaFin))
                        ) AS TotalMerma,
                        (
                            SELECT ISNULL(SUM(ISNULL(cr.TotalLitrosReceptoria, ISNULL(cr.LitrosRecibidosReceptoria, 0))), 0)
                            FROM TB_CONTROL_RUTAS cr
                            WHERE cr.UsuarioId = @uId AND (cr.CicloId = @cicloId OR (cr.Fecha >= @fechaInicio AND cr.Fecha <= @fechaFin))
                        ) AS TotalEntregados
                    FROM TB_RUTAS_RECOLECCION r
                    WHERE r.UsuarioId = @uId AND (r.CicloId = @cicloId OR (r.Fecha >= @fechaInicio AND r.Fecha <= @fechaFin))",
                    new { uId, cicloId, fechaInicio, fechaFin });

                decimal litrosRecolectados = statsRuta != null ? Convert.ToDecimal(statsRuta.TotalRecolectados) : 0;
                decimal litrosEntregados = statsRuta != null ? Convert.ToDecimal(statsRuta.TotalEntregados) : 0;
                decimal litrosAcida = statsRuta != null ? Convert.ToDecimal(statsRuta.TotalAcida) : 0;
                decimal litrosMerma = statsRuta != null ? Convert.ToDecimal(statsRuta.TotalMerma) : 0;
                int totalViajes = statsRuta != null ? Convert.ToInt32(statsRuta.TotalViajes) : 0;

                // Para chofer, el volumen base suele ser litros recolectados o entregados
                decimal litrosBase = litrosRecolectados > 0 ? litrosRecolectados : litrosEntregados;
                decimal montoBruto = 0;

                if (tipoPago == "Fijo" || rol == "MATERA")
                {
                    montoBruto = sueldoBase > 0 ? sueldoBase : Math.Round(litrosBase * tarifa, 2);
                }
                else
                {
                    montoBruto = Math.Round((litrosBase * tarifa) + sueldoBase, 2);
                }

                // 4. Buscar pagos existentes en este ciclo
                var pagoExistente = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                    SELECT TOP 1 Id, EstadoPago, TotalNetoUSD
                    FROM TB_PAGOS_USUARIOS
                    WHERE UsuarioId = @uId AND CicloId = @cicloId AND EstadoPago <> 'ANULADO'
                    ORDER BY Id DESC",
                    new { uId, cicloId });

                // 5. Buscar adelantos pendientes y cuotas
                var cuotasPendientesRaw = await connection.QueryAsync<dynamic>(@"
                    SELECT c.Id AS CuotaId, c.AdelantoId, c.NumeroCuota, c.MontoCuotaUSD, a.Observacion
                    FROM TB_ADELANTOS_CUOTAS c
                    INNER JOIN TB_ADELANTOS a ON c.AdelantoId = a.Id
                    WHERE a.TipoEntidad IN ('USUARIO', 'CHOFER', 'MATERA') 
                      AND a.EntidadId = @uId 
                      AND c.Estado = 'PENDIENTE'
                      AND a.Estado = 'APROBADO'
                    ORDER BY c.NumeroCuota ASC",
                    new { uId });

                var cuotasList = new List<CuotaAdelantoPendienteDto>();
                decimal adelantoPendienteTotal = 0;
                decimal cuotaSugerida = 0;

                foreach (var c in cuotasPendientesRaw)
                {
                    decimal m = Convert.ToDecimal(c.MontoCuotaUSD);
                    cuotasList.Add(new CuotaAdelantoPendienteDto
                    {
                        CuotaId = c.CuotaId,
                        AdelantoId = c.AdelantoId,
                        NumeroCuota = c.NumeroCuota,
                        MontoCuotaUSD = m,
                        Observacion = c.Observacion
                    });
                    adelantoPendienteTotal += m;
                }

                if (cuotasList.Any())
                {
                    cuotaSugerida = cuotasList.First().MontoCuotaUSD;
                }

                items.Add(new ItemCalculoPagoUsuarioDto
                {
                    UsuarioId = uId,
                    NombreCompleto = u.NombreCompleto?.ToString() ?? "",
                    Cedula = u.Cedula?.ToString(),
                    Telefono = u.Telefono?.ToString(),
                    Rol = rol,
                    TarifaPorLitroUSD = tarifa,
                    TotalLitrosRecolectados = litrosRecolectados,
                    TotalLitrosEntregados = litrosEntregados,
                    TotalLitrosAcida = litrosAcida,
                    TotalLitrosMerma = litrosMerma,
                    TotalViajes = totalViajes,
                    MontoBrutoCalculadoUSD = montoBruto,
                    AdelantoPendienteTotalUSD = adelantoPendienteTotal,
                    CuotaAdelantoSugeridaUSD = cuotaSugerida,
                    CuotasPendientes = cuotasList,
                    YaLiquidadoEnCiclo = pagoExistente != null,
                    PagoIdExistente = pagoExistente != null ? Convert.ToInt32(pagoExistente.Id) : null,
                    EstadoPagoExistente = pagoExistente?.EstadoPago?.ToString(),
                    TotalNetoPagadoUSD = pagoExistente != null ? Convert.ToDecimal(pagoExistente.TotalNetoUSD) : null
                });
            }

            return items;
        }

        public async Task<int> CrearPagoUsuarioAsync(CrearPagoUsuarioDto dto, int? operadorId = null)
        {
            using var connection = new SqlConnection(_connectionString);
            await connection.OpenAsync();
            using var transaction = connection.BeginTransaction();

            try
            {
                DateTime fechaPago = dto.FechaPago ?? DateTime.Now;

                // 1. Obtener Tasa BCV si no viene
                decimal tasaBcv = dto.TasaBcv ?? 0;
                if (tasaBcv <= 0)
                {
                    var tasaDb = await connection.QueryFirstOrDefaultAsync<decimal?>(@"
                        SELECT TOP 1 TasaOficial 
                        FROM TB_HISTORIAL_BCV 
                        WHERE CAST(Fecha AS date) <= CAST(@fechaPago AS date)
                        ORDER BY Fecha DESC",
                        new { fechaPago }, transaction);

                    tasaBcv = tasaDb ?? 36.50m;
                }

                // 2. Cálculos Financieros
                decimal totalBrutoUSD = dto.TotalBrutoUSD ?? ((dto.TotalLitros * dto.TarifaPorLitroUSD) + dto.MontoFijoUSD);
                decimal totalBrutoBs = Math.Round(totalBrutoUSD * tasaBcv, 2);

                decimal totalAdelantosUSD = dto.TotalAdelantosUSD;
                decimal totalAdelantosBs = Math.Round(totalAdelantosUSD * tasaBcv, 2);

                decimal descuentoLecheUSD = dto.DescuentoLecheUSD;
                decimal descuentoLecheBs = Math.Round(descuentoLecheUSD * tasaBcv, 2);

                decimal otrasDeduccionesUSD = dto.OtrasDeduccionesUSD;
                decimal otrasDeduccionesBs = Math.Round(otrasDeduccionesUSD * tasaBcv, 2);

                decimal totalNetoUSD = dto.TotalNetoUSD ?? (totalBrutoUSD - totalAdelantosUSD - descuentoLecheUSD - otrasDeduccionesUSD);
                decimal totalNetoBs = Math.Round(totalNetoUSD * tasaBcv, 2);

                // 3. Insertar Pago
                var sqlInsert = @"
                    INSERT INTO TB_PAGOS_USUARIOS (
                        UsuarioId, CicloId, TipoBeneficiario, FechaPago, TotalLitros, TarifaPorLitroUSD, MontoFijoUSD,
                        TotalBrutoUSD, TasaBcv, TotalBrutoBs, TotalAdelantosUSD, TotalAdelantosBs,
                        DescuentoLecheUSD, DescuentoLecheBs, ConceptoDescuentoLeche,
                        OtrasDeduccionesUSD, OtrasDeduccionesBs, ConceptoDeducciones,
                        TotalNetoUSD, TotalNetoBs, EstadoPago, MetodoPago, BancoDestino, NumeroReferencia, Observaciones,
                        CreatedBy, CreatedAt
                    ) VALUES (
                        @UsuarioId, @CicloId, @TipoBeneficiario, @FechaPago, @TotalLitros, @TarifaPorLitroUSD, @MontoFijoUSD,
                        @TotalBrutoUSD, @TasaBcv, @TotalBrutoBs, @TotalAdelantosUSD, @TotalAdelantosBs,
                        @DescuentoLecheUSD, @DescuentoLecheBs, @ConceptoDescuentoLeche,
                        @OtrasDeduccionesUSD, @OtrasDeduccionesBs, @ConceptoDeducciones,
                        @TotalNetoUSD, @TotalNetoBs, @EstadoPago, @MetodoPago, @BancoDestino, @NumeroReferencia, @Observaciones,
                        @CreatedBy, GETDATE()
                    );
                    SELECT CAST(SCOPE_IDENTITY() AS int);";

                int pagoId = await connection.ExecuteScalarAsync<int>(sqlInsert, new
                {
                    dto.UsuarioId,
                    dto.CicloId,
                    dto.TipoBeneficiario,
                    FechaPago = fechaPago,
                    dto.TotalLitros,
                    dto.TarifaPorLitroUSD,
                    dto.MontoFijoUSD,
                    TotalBrutoUSD = totalBrutoUSD,
                    TasaBcv = tasaBcv,
                    TotalBrutoBs = totalBrutoBs,
                    TotalAdelantosUSD = totalAdelantosUSD,
                    TotalAdelantosBs = totalAdelantosBs,
                    DescuentoLecheUSD = descuentoLecheUSD,
                    DescuentoLecheBs = descuentoLecheBs,
                    dto.ConceptoDescuentoLeche,
                    OtrasDeduccionesUSD = otrasDeduccionesUSD,
                    OtrasDeduccionesBs = otrasDeduccionesBs,
                    dto.ConceptoDeducciones,
                    TotalNetoUSD = totalNetoUSD,
                    TotalNetoBs = totalNetoBs,
                    dto.EstadoPago,
                    dto.MetodoPago,
                    dto.BancoDestino,
                    dto.NumeroReferencia,
                    dto.Observaciones,
                    CreatedBy = operadorId
                }, transaction);

                // 4. Amortizar cuotas de adelantos si se especificaron
                if (dto.CuotasAdelantoIds != null && dto.CuotasAdelantoIds.Any())
                {
                    foreach (var cuotaId in dto.CuotasAdelantoIds)
                    {
                        var cuota = await connection.QueryFirstOrDefaultAsync<dynamic>(
                            "SELECT AdelantoId, MontoCuotaUSD FROM TB_ADELANTOS_CUOTAS WHERE Id = @cuotaId",
                            new { cuotaId }, transaction);

                        if (cuota != null)
                        {
                            decimal montoCuota = Convert.ToDecimal(cuota.MontoCuotaUSD);
                            int adelantoId = Convert.ToInt32(cuota.AdelantoId);

                            await connection.ExecuteAsync(@"
                                UPDATE TB_ADELANTOS_CUOTAS 
                                SET Estado = 'COBRADA', 
                                    MontoCobradoUSD = @montoCuota, 
                                    TasaBcvAplicada = @tasaBcv,
                                    MontoCobradoBs = @montoBs,
                                    ModifiedAt = GETDATE(),
                                    ModifiedBy = @operadorId
                                WHERE Id = @cuotaId",
                                new { cuotaId, montoCuota, tasaBcv, montoBs = Math.Round(montoCuota * tasaBcv, 2), operadorId },
                                transaction);

                            await connection.ExecuteAsync(@"
                                UPDATE TB_ADELANTOS 
                                SET MontoPagadoUSD = MontoPagadoUSD + @montoCuota,
                                    MontoPendienteUSD = CASE WHEN MontoPendienteUSD - @montoCuota <= 0 THEN 0 ELSE MontoPendienteUSD - @montoCuota END,
                                    Estado = CASE WHEN MontoPendienteUSD - @montoCuota <= 0 THEN 'PAGADO' ELSE Estado END,
                                    ModifiedAt = GETDATE(),
                                    ModifiedBy = @operadorId
                                WHERE Id = @adelantoId",
                                new { adelantoId, montoCuota, operadorId },
                                transaction);
                        }
                    }
                }

                // 5. Registrar Log de Auditoría
                await connection.ExecuteAsync(@"
                    INSERT INTO TB_LOGS_PAGOS_USUARIOS (PagoUsuarioId, UsuarioId, Accion, Detalle, UsuarioOperadorId, Fecha)
                    VALUES (@pagoId, @UsuarioId, 'CREAR_PAGO', @Detalle, @operadorId, GETDATE())",
                    new
                    {
                        pagoId,
                        dto.UsuarioId,
                        Detalle = $"Pago creado #{pagoId} por Total Neto: ${totalNetoUSD:N2} (Bs. {totalNetoBs:N2}) | Litros: {dto.TotalLitros:N2} | Tarifa: ${dto.TarifaPorLitroUSD:N4} | Adelantos: ${totalAdelantosUSD:N2} | Descuento Leche: ${descuentoLecheUSD:N2}",
                        operadorId
                    }, transaction);

                transaction.Commit();
                return pagoId;
            }
            catch
            {
                transaction.Rollback();
                throw;
            }
        }

        public async Task<bool> ActualizarPagoUsuarioAsync(int id, EditarPagoUsuarioDto dto, int? operadorId = null)
        {
            using var connection = new SqlConnection(_connectionString);
            await connection.OpenAsync();
            using var transaction = connection.BeginTransaction();

            try
            {
                var pagoPrevio = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT * FROM TB_PAGOS_USUARIOS WHERE Id = @id",
                    new { id }, transaction);

                if (pagoPrevio == null) return false;

                decimal tasaBcv = dto.TasaBcv ?? Convert.ToDecimal(pagoPrevio.TasaBcv);
                decimal totalBrutoUSD = dto.TotalBrutoUSD ?? ((dto.TotalLitros * dto.TarifaPorLitroUSD) + dto.MontoFijoUSD);
                decimal totalBrutoBs = Math.Round(totalBrutoUSD * tasaBcv, 2);

                decimal totalAdelantosUSD = dto.TotalAdelantosUSD;
                decimal totalAdelantosBs = Math.Round(totalAdelantosUSD * tasaBcv, 2);

                decimal descuentoLecheUSD = dto.DescuentoLecheUSD;
                decimal descuentoLecheBs = Math.Round(descuentoLecheUSD * tasaBcv, 2);

                decimal otrasDeduccionesUSD = dto.OtrasDeduccionesUSD;
                decimal otrasDeduccionesBs = Math.Round(otrasDeduccionesUSD * tasaBcv, 2);

                decimal totalNetoUSD = dto.TotalNetoUSD ?? (totalBrutoUSD - totalAdelantosUSD - descuentoLecheUSD - otrasDeduccionesUSD);
                decimal totalNetoBs = Math.Round(totalNetoUSD * tasaBcv, 2);

                var sqlUpdate = @"
                    UPDATE TB_PAGOS_USUARIOS
                    SET TotalLitros = @TotalLitros,
                        TarifaPorLitroUSD = @TarifaPorLitroUSD,
                        MontoFijoUSD = @MontoFijoUSD,
                        TotalBrutoUSD = @TotalBrutoUSD,
                        TasaBcv = @TasaBcv,
                        TotalBrutoBs = @TotalBrutoBs,
                        TotalAdelantosUSD = @TotalAdelantosUSD,
                        TotalAdelantosBs = @TotalAdelantosBs,
                        DescuentoLecheUSD = @DescuentoLecheUSD,
                        DescuentoLecheBs = @DescuentoLecheBs,
                        ConceptoDescuentoLeche = @ConceptoDescuentoLeche,
                        OtrasDeduccionesUSD = @OtrasDeduccionesUSD,
                        OtrasDeduccionesBs = @OtrasDeduccionesBs,
                        ConceptoDeducciones = @ConceptoDeducciones,
                        TotalNetoUSD = @TotalNetoUSD,
                        TotalNetoBs = @TotalNetoBs,
                        EstadoPago = @EstadoPago,
                        MetodoPago = @MetodoPago,
                        BancoDestino = @BancoDestino,
                        NumeroReferencia = @NumeroReferencia,
                        Observaciones = @Observaciones,
                        UpdatedBy = @UpdatedBy,
                        UpdatedAt = GETDATE()
                    WHERE Id = @id";

                var rows = await connection.ExecuteAsync(sqlUpdate, new
                {
                    id,
                    dto.TotalLitros,
                    dto.TarifaPorLitroUSD,
                    dto.MontoFijoUSD,
                    TotalBrutoUSD = totalBrutoUSD,
                    TasaBcv = tasaBcv,
                    TotalBrutoBs = totalBrutoBs,
                    TotalAdelantosUSD = totalAdelantosUSD,
                    TotalAdelantosBs = totalAdelantosBs,
                    DescuentoLecheUSD = descuentoLecheUSD,
                    DescuentoLecheBs = descuentoLecheBs,
                    dto.ConceptoDescuentoLeche,
                    OtrasDeduccionesUSD = otrasDeduccionesUSD,
                    OtrasDeduccionesBs = otrasDeduccionesBs,
                    dto.ConceptoDeducciones,
                    TotalNetoUSD = totalNetoUSD,
                    TotalNetoBs = totalNetoBs,
                    dto.EstadoPago,
                    dto.MetodoPago,
                    dto.BancoDestino,
                    dto.NumeroReferencia,
                    dto.Observaciones,
                    UpdatedBy = operadorId
                }, transaction);

                // Registrar Log
                int usuarioId = Convert.ToInt32(pagoPrevio.UsuarioId);
                await connection.ExecuteAsync(@"
                    INSERT INTO TB_LOGS_PAGOS_USUARIOS (PagoUsuarioId, UsuarioId, Accion, Detalle, UsuarioOperadorId, Fecha)
                    VALUES (@id, @usuarioId, 'EDITAR_PAGO', @Detalle, @operadorId, GETDATE())",
                    new
                    {
                        id,
                        usuarioId,
                        Detalle = $"Pago modificado #{id}. Motivo: {dto.MotivoModificacion} | Neto anterior: ${Convert.ToDecimal(pagoPrevio.TotalNetoUSD):N2} -> Nuevo: ${totalNetoUSD:N2}",
                        operadorId
                    }, transaction);

                transaction.Commit();
                return rows > 0;
            }
            catch
            {
                transaction.Rollback();
                throw;
            }
        }

        public async Task<bool> AnularPagoUsuarioAsync(int id, string motivo, int? operadorId = null)
        {
            using var connection = new SqlConnection(_connectionString);
            await connection.OpenAsync();
            using var transaction = connection.BeginTransaction();

            try
            {
                var pagoPrevio = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT * FROM TB_PAGOS_USUARIOS WHERE Id = @id",
                    new { id }, transaction);

                if (pagoPrevio == null) return false;

                var rows = await connection.ExecuteAsync(@"
                    UPDATE TB_PAGOS_USUARIOS 
                    SET EstadoPago = 'ANULADO', Observaciones = ISNULL(Observaciones, '') + ' [ANULADO: ' + @motivo + ']',
                        UpdatedBy = @operadorId, UpdatedAt = GETDATE()
                    WHERE Id = @id",
                    new { id, motivo, operadorId }, transaction);

                int usuarioId = Convert.ToInt32(pagoPrevio.UsuarioId);
                await connection.ExecuteAsync(@"
                    INSERT INTO TB_LOGS_PAGOS_USUARIOS (PagoUsuarioId, UsuarioId, Accion, Detalle, UsuarioOperadorId, Fecha)
                    VALUES (@id, @usuarioId, 'ANULAR_PAGO', @Detalle, @operadorId, GETDATE())",
                    new
                    {
                        id,
                        usuarioId,
                        Detalle = $"Pago #{id} ANULADO. Motivo: {motivo}",
                        operadorId
                    }, transaction);

                transaction.Commit();
                return rows > 0;
            }
            catch
            {
                transaction.Rollback();
                throw;
            }
        }

        public async Task<IEnumerable<dynamic>> ObtenerAdelantosUsuariosAsync(int? usuarioId = null, string? estado = null)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                SELECT a.Id, a.TipoEntidad, a.EntidadId, u.NombreCompleto AS UsuarioNombre, u.Cedula, u.Rol,
                       a.FechaSolicitud, a.MontoTotalUSD, a.NumeroCuotas, a.MontoCuotaUSD,
                       a.MontoPagadoUSD, a.MontoPendienteUSD, a.Estado, a.Observacion, a.CreatedAt
                FROM TB_ADELANTOS a
                INNER JOIN TB_USUARIOS u ON a.EntidadId = u.Id
                WHERE a.TipoEntidad IN ('USUARIO', 'CHOFER', 'MATERA') " +
                (usuarioId.HasValue ? " AND a.EntidadId = @usuarioId " : "") +
                (!string.IsNullOrWhiteSpace(estado) ? " AND a.Estado = @estado " : "") + @"
                ORDER BY a.FechaSolicitud DESC, a.Id DESC";

            return await connection.QueryAsync<dynamic>(sql, new { usuarioId, estado });
        }

        public async Task<int> CrearAdelantoUsuarioAsync(int usuarioId, decimal montoTotalUSD, int numeroCuotas, string? observacion, int? operadorId = null)
        {
            using var connection = new SqlConnection(_connectionString);
            await connection.OpenAsync();
            using var transaction = connection.BeginTransaction();

            try
            {
                if (numeroCuotas <= 0) numeroCuotas = 1;
                decimal montoCuota = Math.Round(montoTotalUSD / numeroCuotas, 2);

                var sqlInsert = @"
                    INSERT INTO TB_ADELANTOS (
                        TipoEntidad, EntidadId, FechaSolicitud, MontoTotalUSD, NumeroCuotas, MontoCuotaUSD,
                        MontoPagadoUSD, MontoPendienteUSD, Estado, Observacion, CreatedAt, CreatedBy
                    ) VALUES (
                        'USUARIO', @usuarioId, GETDATE(), @montoTotalUSD, @numeroCuotas, @montoCuota,
                        0, @montoTotalUSD, 'APROBADO', @observacion, GETDATE(), @operadorId
                    );
                    SELECT CAST(SCOPE_IDENTITY() AS int);";

                int adelantoId = await connection.ExecuteScalarAsync<int>(sqlInsert, new
                {
                    usuarioId,
                    montoTotalUSD,
                    numeroCuotas,
                    montoCuota,
                    observacion,
                    operadorId
                }, transaction);

                // Crear cuotas
                for (int i = 1; i <= numeroCuotas; i++)
                {
                    await connection.ExecuteAsync(@"
                        INSERT INTO TB_ADELANTOS_CUOTAS (
                            AdelantoId, NumeroCuota, MontoCuotaUSD, MontoCobradoUSD, TasaBcvAplicada, MontoCobradoBs, Estado, CreatedAt, CreatedBy
                        ) VALUES (
                            @adelantoId, @numeroCuota, @montoCuota, 0, 0, 0, 'PENDIENTE', GETDATE(), @operadorId
                        )",
                        new { adelantoId, numeroCuota = i, montoCuota, operadorId },
                        transaction);
                }

                // Log
                await connection.ExecuteAsync(@"
                    INSERT INTO TB_LOGS_PAGOS_USUARIOS (AdelantoId, UsuarioId, Accion, Detalle, UsuarioOperadorId, Fecha)
                    VALUES (@adelantoId, @usuarioId, 'CREAR_ADELANTO', @Detalle, @operadorId, GETDATE())",
                    new
                    {
                        adelantoId,
                        usuarioId,
                        Detalle = $"Adelanto/Préstamo creado #{adelantoId} por ${montoTotalUSD:N2} en {numeroCuotas} cuotas de ${montoCuota:N2}. Motivo: {observacion}",
                        operadorId
                    }, transaction);

                transaction.Commit();
                return adelantoId;
            }
            catch
            {
                transaction.Rollback();
                throw;
            }
        }

        public async Task<IEnumerable<LogPagoUsuarioDto>> ObtenerLogsPagosAsync(int? pagoId = null, int? usuarioId = null)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                SELECT l.Id, l.PagoUsuarioId, l.AdelantoId, l.UsuarioId,
                       u.NombreCompleto AS BeneficiarioNombre,
                       l.Accion, l.Detalle, l.UsuarioOperadorId,
                       op.NombreCompleto AS OperadorNombre, l.Fecha
                FROM TB_LOGS_PAGOS_USUARIOS l
                LEFT JOIN TB_USUARIOS u ON l.UsuarioId = u.Id
                LEFT JOIN TB_USUARIOS op ON l.UsuarioOperadorId = op.Id
                WHERE 1=1 " +
                (pagoId.HasValue ? " AND l.PagoUsuarioId = @pagoId " : "") +
                (usuarioId.HasValue ? " AND l.UsuarioId = @usuarioId " : "") + @"
                ORDER BY l.Fecha DESC, l.Id DESC";

            return await connection.QueryAsync<LogPagoUsuarioDto>(sql, new { pagoId, usuarioId });
        }

        public async Task<IEnumerable<TabuladorUsuarioNominaDto>> ObtenerTabuladorYCalculoAsync(DateTime? desde = null, DateTime? hasta = null)
        {
            using var connection = new SqlConnection(_connectionString);
            DateTime fFin = (hasta ?? DateTime.Today).Date;
            DateTime fIni = (desde ?? fFin.AddDays(-6)).Date;

            var sqlUsuarios = @"
                SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
                SELECT
                    u.Id AS UsuarioId,
                    ISNULL(u.NombreCompleto, u.Username) AS NombreCompleto,
                    u.Cedula,
                    u.Telefono,
                    ISNULL(u.Rol, 'OPERADOR') AS Rol,
                    ISNULL(NULLIF(u.EsquemaPago, ''), 'SUELDO_FIJO') AS EsquemaPago,
                    ISNULL(NULLIF(u.FrecuenciaPago, ''), 'Semanal') AS FrecuenciaPago,
                    ISNULL(u.SueldoBase, 0) AS SueldoBase,
                    ISNULL(u.ValorDiaUSD, 0) AS ValorDiaUSD,
                    ISNULL(u.TarifaViajeRutaUSD, 0) AS TarifaViajeRutaUSD,
                    ISNULL(u.TarifaViajeCompaniaUSD, 0) AS TarifaViajeCompaniaUSD,
                    ISNULL(u.TarifaPorLitro, 0) AS TarifaPorLitro,
                    ISNULL(rut.ViajesRutaCount, 0) AS ViajesRutaCount,
                    ISNULL(rut.LitrosRecolectados, 0) AS LitrosRecolectados,
                    ISNULL(pag.TotalPagadoPeriodoUSD, 0) AS TotalPagadoPeriodoUSD
                FROM TB_USUARIOS u
                OUTER APPLY (
                    SELECT
                        COUNT(DISTINCT cr.Id) AS ViajesRutaCount,
                        ISNULL(SUM(COALESCE(NULLIF(cr.TotalLitrosReceptoria, 0), cr.TotalLitrosFinca, 0)), 0) AS LitrosRecolectados
                    FROM TB_CONTROL_RUTAS cr
                    WHERE cr.UsuarioId = u.Id
                      AND CAST(cr.Fecha AS DATE) >= @fIni
                      AND CAST(cr.Fecha AS DATE) <= @fFin
                ) rut
                OUTER APPLY (
                    SELECT ISNULL(SUM(ISNULL(p.TotalNetoUSD, 0)), 0) AS TotalPagadoPeriodoUSD
                    FROM TB_PAGOS_USUARIOS p
                    WHERE p.UsuarioId = u.Id
                      AND UPPER(ISNULL(p.EstadoPago, '')) <> 'ANULADO'
                      AND CAST(p.FechaPago AS DATE) >= @fIni
                      AND CAST(p.FechaPago AS DATE) <= @fFin
                ) pag
                WHERE u.Activo = 1
                ORDER BY u.NombreCompleto ASC;";

            var usuarios = (await connection.QueryAsync<TabuladorUsuarioNominaDto>(sqlUsuarios, new { fIni, fFin })).ToList();
            if (!usuarios.Any()) return usuarios;

            // Contar viajes a compañías agrupados por chofer y nombre de compañía
            var sqlComp = @"
                SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
                SELECT
                    cc.UsuarioId,
                    ISNULL(c.Nombre, 'Compañía') AS CompaniaNombre,
                    COUNT(*) AS Cantidad
                FROM TB_CONTROL_COMPANIAS cc
                LEFT JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                WHERE cc.UsuarioId IS NOT NULL
                  AND CAST(cc.Fecha AS DATE) >= @fIni
                  AND CAST(cc.Fecha AS DATE) <= @fFin
                GROUP BY cc.UsuarioId, ISNULL(c.Nombre, 'Compañía');";

            var compRows = (await connection.QueryAsync<dynamic>(sqlComp, new { fIni, fFin })).ToList();
            var compPorUsuario = compRows
                .GroupBy(r => (int)r.UsuarioId)
                .ToDictionary(g => g.Key, g => g.ToList());

            // Adelantos activos y cuotas pendientes de cada usuario
            var sqlAdelantosResumen = @"
                SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
                SELECT
                    a.EntidadId AS UsuarioId,
                    ISNULL(SUM(ISNULL(a.MontoPendienteUSD, 0)), 0) AS AdelantoPendienteTotalUSD
                FROM TB_ADELANTOS a
                WHERE UPPER(ISNULL(a.TipoEntidad, '')) IN ('USUARIO', 'CHOFER', 'MATERA', 'PERSONAL', 'EMPLEADO')
                  AND UPPER(ISNULL(a.Estado, '')) NOT IN ('PAGADO', 'ANULADO', 'CANCELADO', 'RECHAZADO')
                  AND ISNULL(a.MontoPendienteUSD, 0) > 0
                GROUP BY a.EntidadId;";

            var adelantosResumen = (await connection.QueryAsync<dynamic>(sqlAdelantosResumen))
                .ToDictionary(r => (int)r.UsuarioId, r => Convert.ToDecimal(r.AdelantoPendienteTotalUSD));

            var sqlCuotas = @"
                SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
                SELECT
                    a.EntidadId AS UsuarioId,
                    c.Id AS CuotaId,
                    c.AdelantoId,
                    c.NumeroCuota,
                    CAST(ISNULL(c.MontoCuotaUSD, 0) - ISNULL(c.MontoCobradoUSD, 0) AS DECIMAL(18,2)) AS MontoCuotaUSD,
                    a.Observacion
                FROM TB_ADELANTOS_CUOTAS c
                INNER JOIN TB_ADELANTOS a ON c.AdelantoId = a.Id
                WHERE UPPER(ISNULL(a.TipoEntidad, '')) IN ('USUARIO', 'CHOFER', 'MATERA', 'PERSONAL', 'EMPLEADO')
                  AND UPPER(ISNULL(a.Estado, '')) NOT IN ('PAGADO', 'ANULADO', 'CANCELADO', 'RECHAZADO')
                  AND UPPER(ISNULL(c.Estado, '')) IN ('PENDIENTE', 'PARCIAL')
                  AND (ISNULL(c.MontoCuotaUSD, 0) - ISNULL(c.MontoCobradoUSD, 0)) > 0
                ORDER BY a.Id ASC, c.NumeroCuota ASC;";

            var cuotasRows = (await connection.QueryAsync<dynamic>(sqlCuotas)).ToList();
            var cuotasPorUsuario = cuotasRows
                .GroupBy(r => (int)r.UsuarioId)
                .ToDictionary(
                    g => g.Key,
                    g => g.Select(x => new CuotaAdelantoPendienteDto
                    {
                        CuotaId = (int)x.CuotaId,
                        AdelantoId = (int)x.AdelantoId,
                        NumeroCuota = (int)x.NumeroCuota,
                        MontoCuotaUSD = Convert.ToDecimal(x.MontoCuotaUSD),
                        Observacion = x.Observacion?.ToString()
                    }).ToList()
                );

            foreach (var u in usuarios)
            {
                if (compPorUsuario.TryGetValue(u.UsuarioId, out var listaComp))
                {
                    u.ViajesCompaniaCount = listaComp.Sum(x => (int)x.Cantidad);
                    u.DetalleViajesCompania = string.Join(", ", listaComp.Select(x => $"{x.CompaniaNombre} ({x.Cantidad})"));
                }

                var esq = (u.EsquemaPago ?? "SUELDO_FIJO").ToUpperInvariant();
                bool usaFijo = esq == "SUELDO_FIJO" || esq == "MIXTO";
                bool usaViajes = esq == "POR_VIAJES" || esq == "MIXTO";

                u.MontoSueldoUSD = usaFijo ? Math.Round(u.SueldoBase, 2) : 0;
                u.MontoViajesRutaUSD = usaViajes ? Math.Round(u.ViajesRutaCount * u.TarifaViajeRutaUSD, 2) : 0;
                u.MontoViajesCompaniaUSD = usaViajes ? Math.Round(u.ViajesCompaniaCount * u.TarifaViajeCompaniaUSD, 2) : 0;
                u.MontoPorLitrosUSD = u.TarifaPorLitro > 0 ? Math.Round(u.LitrosRecolectados * u.TarifaPorLitro, 2) : 0;
                u.TotalSugeridoUSD = Math.Round(
                    u.MontoSueldoUSD + u.MontoViajesRutaUSD + u.MontoViajesCompaniaUSD + u.MontoPorLitrosUSD,
                    2);

                if (cuotasPorUsuario.TryGetValue(u.UsuarioId, out var cuotasU) && cuotasU.Any())
                {
                    u.CuotasPendientes = cuotasU;
                    // Sugerir descontar la primera cuota pendiente de cada adelanto activo
                    u.CuotaAdelantoSugeridaUSD = Math.Round(
                        cuotasU.GroupBy(c => c.AdelantoId).Sum(g => g.First().MontoCuotaUSD),
                        2);
                }

                if (adelantosResumen.TryGetValue(u.UsuarioId, out var totalAdelantoPend))
                {
                    u.AdelantoPendienteTotalUSD = Math.Round(totalAdelantoPend, 2);
                    if (u.CuotaAdelantoSugeridaUSD <= 0 && u.AdelantoPendienteTotalUSD > 0)
                    {
                        u.CuotaAdelantoSugeridaUSD = u.AdelantoPendienteTotalUSD;
                    }
                }
                else if (u.CuotasPendientes.Any())
                {
                    u.AdelantoPendienteTotalUSD = Math.Round(u.CuotasPendientes.Sum(c => c.MontoCuotaUSD), 2);
                }

                u.TotalNetoSugeridoUSD = Math.Round(Math.Max(0, u.TotalSugeridoUSD - u.CuotaAdelantoSugeridaUSD), 2);
            }

            return usuarios;
        }

        public async Task<bool> GuardarTabuladorUsuarioAsync(int usuarioId, GuardarTabuladorUsuarioDto dto)
        {
            using var connection = new SqlConnection(_connectionString);
            var esquema = string.IsNullOrWhiteSpace(dto.EsquemaPago) ? "SUELDO_FIJO" : dto.EsquemaPago.Trim().ToUpperInvariant();
            if (esquema != "SUELDO_FIJO" && esquema != "POR_VIAJES" && esquema != "MIXTO")
                esquema = "SUELDO_FIJO";

            var frecuencia = string.IsNullOrWhiteSpace(dto.FrecuenciaPago) ? "Semanal" : dto.FrecuenciaPago.Trim();
            var sql = @"
                UPDATE TB_USUARIOS
                SET EsquemaPago = @esquema,
                    FrecuenciaPago = @frecuencia,
                    SueldoBase = @SueldoBase,
                    ValorDiaUSD = @ValorDiaUSD,
                    TarifaViajeRutaUSD = @TarifaViajeRutaUSD,
                    TarifaViajeCompaniaUSD = @TarifaViajeCompaniaUSD,
                    TarifaPorLitro = @TarifaPorLitro
                WHERE Id = @usuarioId;";

            var rows = await connection.ExecuteAsync(sql, new
            {
                usuarioId,
                esquema,
                frecuencia,
                dto.SueldoBase,
                dto.ValorDiaUSD,
                dto.TarifaViajeRutaUSD,
                dto.TarifaViajeCompaniaUSD,
                dto.TarifaPorLitro
            });
            return rows > 0;
        }

        private const string CLAVE_TARIFAS_VIAJES = "NOMINA_TARIFAS_VIAJES_JSON";

        private async Task<GuardarTarifasViajesNominaDto> LeerJsonTarifasViajesAsync(SqlConnection connection)
        {
            var json = await connection.QueryFirstOrDefaultAsync<string>(
                "SELECT TOP 1 Valor FROM TB_PARAMETROS_SISTEMA WHERE Clave = @clave",
                new { clave = CLAVE_TARIFAS_VIAJES });

            if (string.IsNullOrWhiteSpace(json))
                return new GuardarTarifasViajesNominaDto();

            try
            {
                return JsonSerializer.Deserialize<GuardarTarifasViajesNominaDto>(
                    json,
                    new JsonSerializerOptions { PropertyNameCaseInsensitive = true }
                ) ?? new GuardarTarifasViajesNominaDto();
            }
            catch
            {
                return new GuardarTarifasViajesNominaDto();
            }
        }

        public async Task<TarifasViajesNominaConfigDto> ObtenerTarifasViajesDefectoAsync()
        {
            using var connection = new SqlConnection(_connectionString);
            var saved = await LeerJsonTarifasViajesAsync(connection);

            var rutas = (await connection.QueryAsync<dynamic>(@"
                SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
                SELECT Id, Nombre FROM TB_RUTAS_LOGISTICA WHERE Activo = 1 ORDER BY Nombre ASC;")).ToList();

            var companias = (await connection.QueryAsync<dynamic>(@"
                SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
                SELECT Id, Nombre FROM TB_COMPANIAS WHERE Activo = 1 ORDER BY Nombre ASC;")).ToList();

            return new TarifasViajesNominaConfigDto
            {
                TarifaRutaDefectoUSD = saved.TarifaRutaDefectoUSD,
                TarifaCompaniaDefectoUSD = saved.TarifaCompaniaDefectoUSD,
                TarifasPorRuta = rutas.Select(r =>
                {
                    int id = (int)r.Id;
                    saved.TarifasPorRuta.TryGetValue(id, out var tarifa);
                    return new TarifaRutaItemDto
                    {
                        RutaLogisticaId = id,
                        Nombre = r.Nombre?.ToString() ?? $"Ruta #{id}",
                        TarifaUSD = tarifa
                    };
                }).ToList(),
                TarifasPorCompania = companias.Select(c =>
                {
                    int id = (int)c.Id;
                    saved.TarifasPorCompania.TryGetValue(id, out var tarifa);
                    return new TarifaCompaniaItemDto
                    {
                        CompaniaId = id,
                        Nombre = c.Nombre?.ToString() ?? $"Compañía #{id}",
                        TarifaUSD = tarifa
                    };
                }).ToList()
            };
        }

        public async Task<bool> GuardarTarifasViajesDefectoAsync(GuardarTarifasViajesNominaDto dto, string? modificadoPor = null)
        {
            using var connection = new SqlConnection(_connectionString);
            var clean = new GuardarTarifasViajesNominaDto
            {
                TarifaRutaDefectoUSD = Math.Max(0, Math.Round(dto.TarifaRutaDefectoUSD, 2)),
                TarifaCompaniaDefectoUSD = Math.Max(0, Math.Round(dto.TarifaCompaniaDefectoUSD, 2)),
                TarifasPorRuta = (dto.TarifasPorRuta ?? new Dictionary<int, decimal>())
                    .Where(kv => kv.Key > 0 && kv.Value > 0)
                    .ToDictionary(kv => kv.Key, kv => Math.Round(kv.Value, 2)),
                TarifasPorCompania = (dto.TarifasPorCompania ?? new Dictionary<int, decimal>())
                    .Where(kv => kv.Key > 0 && kv.Value > 0)
                    .ToDictionary(kv => kv.Key, kv => Math.Round(kv.Value, 2)),
            };

            var json = JsonSerializer.Serialize(clean);
            var sql = @"
                IF EXISTS (SELECT 1 FROM TB_PARAMETROS_SISTEMA WHERE Clave = @Clave)
                BEGIN
                    UPDATE TB_PARAMETROS_SISTEMA
                    SET Valor = @Valor,
                        TipoDato = 'JSON',
                        Categoria = 'NOMINA',
                        FechaModificacion = GETDATE(),
                        ModificadoPor = @ModificadoPor
                    WHERE Clave = @Clave;
                END
                ELSE
                BEGIN
                    INSERT INTO TB_PARAMETROS_SISTEMA (Clave, Valor, TipoDato, Descripcion, Categoria, FechaModificacion, ModificadoPor)
                    VALUES (@Clave, @Valor, 'JSON', 'Tarifas por defecto de viajes de ruta y compañías para nómina', 'NOMINA', GETDATE(), @ModificadoPor);
                END";

            await connection.ExecuteAsync(sql, new
            {
                Clave = CLAVE_TARIFAS_VIAJES,
                Valor = json,
                ModificadoPor = modificadoPor ?? "SISTEMA"
            });

            return true;
        }

        public async Task<DetalleViajesSemanaChoferDto> ObtenerDetalleViajesSemanaAsync(int usuarioId, int? cicloId = null)
        {
            using var connection = new SqlConnection(_connectionString);

            // 1. Resolver semana operativa (ciclo)
            dynamic? ciclo = null;
            if (cicloId.HasValue && cicloId.Value > 0)
            {
                ciclo = await connection.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT TOP 1 Id, Codigo, FechaInicio, FechaFin FROM TB_CICLOS_OPERATIVOS WHERE Id = @cicloId",
                    new { cicloId });
            }
            if (ciclo == null)
            {
                ciclo = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                    SELECT TOP 1 Id, Codigo, FechaInicio, FechaFin
                    FROM TB_CICLOS_OPERATIVOS
                    ORDER BY CASE WHEN UPPER(ISNULL(Estado, '')) = 'ABIERTO' THEN 0 ELSE 1 END, FechaInicio DESC, Id DESC;");
            }

            int? resolvedCicloId = ciclo != null ? (int)ciclo.Id : null;
            DateTime fIni = ciclo != null ? Convert.ToDateTime(ciclo.FechaInicio).Date : DateTime.Today.AddDays(-6);
            DateTime fFin = ciclo != null ? Convert.ToDateTime(ciclo.FechaFin).Date : DateTime.Today;

            // 2. Tarifas del chofer y tarifas por defecto del sistema
            var userTarifas = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                SELECT ISNULL(TarifaViajeRutaUSD, 0) AS TarifaViajeRutaUSD,
                       ISNULL(TarifaViajeCompaniaUSD, 0) AS TarifaViajeCompaniaUSD
                FROM TB_USUARIOS WHERE Id = @usuarioId;", new { usuarioId });

            decimal tarifaChoferRuta = userTarifas != null ? Convert.ToDecimal(userTarifas.TarifaViajeRutaUSD) : 0m;
            decimal tarifaChoferComp = userTarifas != null ? Convert.ToDecimal(userTarifas.TarifaViajeCompaniaUSD) : 0m;
            var defaults = await LeerJsonTarifasViajesAsync(connection);

            // 3. Viajes de Ruta de Recolección en la semana
            var sqlRutas = @"
                SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
                SELECT
                    cr.Id AS ReferenciaId,
                    cr.Fecha,
                    cr.RutaLogisticaId,
                    ISNULL(rl.Nombre, 'Ruta de Recolección #' + CAST(cr.Id AS VARCHAR(20))) AS Descripcion,
                    COALESCE(NULLIF(cr.TotalLitrosReceptoria, 0), cr.TotalLitrosFinca, 0) AS Litros,
                    ISNULL(cr.Estado, 'CERRADO') AS Estado
                FROM TB_CONTROL_RUTAS cr
                LEFT JOIN TB_RUTAS_LOGISTICA rl ON cr.RutaLogisticaId = rl.Id
                WHERE cr.UsuarioId = @usuarioId
                  AND (
                        (@resolvedCicloId IS NOT NULL AND cr.CicloId = @resolvedCicloId)
                        OR (cr.CicloId IS NULL AND CAST(cr.Fecha AS DATE) >= @fIni AND CAST(cr.Fecha AS DATE) <= @fFin)
                        OR (@resolvedCicloId IS NULL AND CAST(cr.Fecha AS DATE) >= @fIni AND CAST(cr.Fecha AS DATE) <= @fFin)
                      )
                ORDER BY cr.Fecha ASC, cr.Id ASC;";

            var rutasRows = (await connection.QueryAsync<dynamic>(sqlRutas, new { usuarioId, resolvedCicloId, fIni, fFin })).ToList();

            // 4. Viajes a Compañías en la semana
            var sqlComp = @"
                SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
                SELECT
                    cc.Id AS ReferenciaId,
                    cc.Fecha,
                    cc.CompaniaId,
                    ISNULL(c.Nombre, 'Compañía Destino') AS Descripcion,
                    COALESCE(NULLIF(cc.LitrosRecibidosCompania, 0), cc.LitrosDespachados, 0) AS Litros,
                    ISNULL(cc.Estado, 'ENTREGADO') AS Estado
                FROM TB_CONTROL_COMPANIAS cc
                LEFT JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                WHERE cc.UsuarioId = @usuarioId
                  AND (
                        (@resolvedCicloId IS NOT NULL AND cc.CicloId = @resolvedCicloId)
                        OR (cc.CicloId IS NULL AND CAST(cc.Fecha AS DATE) >= @fIni AND CAST(cc.Fecha AS DATE) <= @fFin)
                        OR (@resolvedCicloId IS NULL AND CAST(cc.Fecha AS DATE) >= @fIni AND CAST(cc.Fecha AS DATE) <= @fFin)
                      )
                ORDER BY cc.Fecha ASC, cc.Id ASC;";

            var compRows = (await connection.QueryAsync<dynamic>(sqlComp, new { usuarioId, resolvedCicloId, fIni, fFin })).ToList();

            var viajes = new List<ViajePagoChoferItemDto>();

            foreach (var r in rutasRows)
            {
                int? rutaId = r.RutaLogisticaId != null ? (int?)Convert.ToInt32(r.RutaLogisticaId) : null;
                decimal tarifa = 0m;
                string origen = "Sin tarifa";

                if (rutaId.HasValue && defaults.TarifasPorRuta.TryGetValue(rutaId.Value, out var tRuta) && tRuta > 0)
                {
                    tarifa = tRuta;
                    origen = "Tarifa Ruta";
                }
                else if (tarifaChoferRuta > 0)
                {
                    tarifa = tarifaChoferRuta;
                    origen = "Tarifa Chofer";
                }
                else if (defaults.TarifaRutaDefectoUSD > 0)
                {
                    tarifa = defaults.TarifaRutaDefectoUSD;
                    origen = "Defecto Ruta";
                }

                viajes.Add(new ViajePagoChoferItemDto
                {
                    Tipo = "RUTA",
                    ReferenciaId = (int)r.ReferenciaId,
                    Fecha = Convert.ToDateTime(r.Fecha),
                    Descripcion = r.Descripcion?.ToString() ?? "Ruta de Recolección",
                    RutaLogisticaId = rutaId,
                    Litros = Convert.ToDecimal(r.Litros),
                    Estado = r.Estado?.ToString() ?? "",
                    TarifaSugeridaUSD = Math.Round(tarifa, 2),
                    OrigenTarifa = origen
                });
            }

            foreach (var c in compRows)
            {
                int? compId = c.CompaniaId != null ? (int?)Convert.ToInt32(c.CompaniaId) : null;
                decimal tarifa = 0m;
                string origen = "Sin tarifa";

                if (compId.HasValue && defaults.TarifasPorCompania.TryGetValue(compId.Value, out var tComp) && tComp > 0)
                {
                    tarifa = tComp;
                    origen = "Tarifa Compañía";
                }
                else if (tarifaChoferComp > 0)
                {
                    tarifa = tarifaChoferComp;
                    origen = "Tarifa Chofer";
                }
                else if (defaults.TarifaCompaniaDefectoUSD > 0)
                {
                    tarifa = defaults.TarifaCompaniaDefectoUSD;
                    origen = "Defecto Compañía";
                }

                viajes.Add(new ViajePagoChoferItemDto
                {
                    Tipo = "COMPANIA",
                    ReferenciaId = (int)c.ReferenciaId,
                    Fecha = Convert.ToDateTime(c.Fecha),
                    Descripcion = c.Descripcion?.ToString() ?? "Compañía Destino",
                    CompaniaId = compId,
                    Litros = Convert.ToDecimal(c.Litros),
                    Estado = c.Estado?.ToString() ?? "",
                    TarifaSugeridaUSD = Math.Round(tarifa, 2),
                    OrigenTarifa = origen
                });
            }

            viajes = viajes.OrderBy(v => v.Fecha).ThenBy(v => v.Tipo).ToList();

            return new DetalleViajesSemanaChoferDto
            {
                UsuarioId = usuarioId,
                CicloId = resolvedCicloId,
                CicloCodigo = ciclo?.Codigo?.ToString() ?? "",
                FechaInicio = fIni,
                FechaFin = fFin,
                TotalViajesRuta = rutasRows.Count,
                TotalViajesCompania = compRows.Count,
                TotalCalculadoUSD = Math.Round(viajes.Sum(v => v.TarifaSugeridaUSD), 2),
                Viajes = viajes
            };
        }
    }
}
