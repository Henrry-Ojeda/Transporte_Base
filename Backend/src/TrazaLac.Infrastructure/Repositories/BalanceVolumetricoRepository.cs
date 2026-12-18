using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Services;

namespace TrazaLac.Infrastructure.Repositories
{
    public interface IBalanceVolumetricoRepository
    {
        Task<BalanceVolumetricoDto> ObtenerBalanceVolumetricoAsync(int? cicloId = null, DateTime? fechaInicio = null, DateTime? fechaFin = null, IReadOnlyList<int>? cicloIds = null);
        Task<ControlTanquesDiarioDto?> ObtenerControlTanquesDiarioAsync(DateTime fecha, string rol);
        Task<int> GuardarControlTanquesDiarioAsync(ControlTanquesDiarioDto dto, int userId, string userName, string rol);
        Task<bool> ConfirmarAperturaTanquesAsync(DateTime fecha, int userId, string userName, string rol);
        Task<bool> ConfirmarCierreTanquesAsync(DateTime fecha, int userId, string userName, string rol);
        Task<IEnumerable<TanqueReceptoriaDto>> ListarTanquesReceptoriaAsync(bool soloActivos = false);
        Task<int> CrearTanqueReceptoriaAsync(GuardarTanqueReceptoriaDto dto);
        Task<bool> ActualizarTanqueReceptoriaAsync(int id, GuardarTanqueReceptoriaDto dto);
        Task<bool> EliminarTanqueReceptoriaAsync(int id);
    }

    /// <summary>
    /// Módulo profundo único para Balance Volumétrico, Silos y Control Diario de Tanques (TB_CONTROL_TANQUES_DIARIO).
    /// Delega las reglas puras de clasificación y saldo acumulado a <see cref="BalanceVolumetricoCalculator"/>.
    /// </summary>
    public class BalanceVolumetricoRepository : IBalanceVolumetricoRepository
    {
        private readonly string _connectionString;

        public BalanceVolumetricoRepository(IConfiguration configuration, TrazaLac.Core.Interfaces.ITenantService? tenantService = null)
        {
            _connectionString = tenantService?.GetConnectionString()
                ?? configuration.GetConnectionString("DefaultConnection")
                ?? configuration.GetConnectionString("BD_TRANSPORTE")
                ?? "Server=localhost;Database=BD_TRANSPORTE;Trusted_Connection=True;TrustServerCertificate=True;";
        }

        public async Task<BalanceVolumetricoDto> ObtenerBalanceVolumetricoAsync(int? cicloId = null, DateTime? fechaInicio = null, DateTime? fechaFin = null, IReadOnlyList<int>? cicloIds = null)
        {
            using var connection = new SqlConnection(_connectionString);

            // 1. Resolver el Ciclo (uno o varios) o Rango de Fechas
            int cId = 0;
            var cIds = (cicloIds ?? Array.Empty<int>()).Where(id => id > 0).Distinct().ToList();
            if (cIds.Count == 0 && cicloId.HasValue && cicloId.Value > 0)
            {
                cIds.Add(cicloId.Value);
            }

            string codigoCiclo = "General";
            DateTime fInicio = fechaInicio?.Date ?? DateTime.Today;
            DateTime fFin = fechaFin?.Date.AddDays(1).AddTicks(-1) ?? DateTime.Today.AddDays(1).AddTicks(-1);
            decimal stockInicial = 0m;

            if (cIds.Count > 1)
            {
                var ciclosFound = (await connection.QueryAsync<(int Id, string Codigo, DateTime FechaInicio, DateTime FechaFin, decimal StockInicialTanques)>(
                    "SELECT Id, Codigo, FechaInicio, FechaFin, ISNULL(StockInicialTanques, 0) AS StockInicialTanques FROM TB_CICLOS_OPERATIVOS WHERE Id IN @cIds ORDER BY FechaInicio ASC, Id ASC",
                    new { cIds })).ToList();

                if (ciclosFound.Count > 0)
                {
                    cIds = ciclosFound.Select(x => x.Id).ToList();
                    cId = ciclosFound[0].Id;
                    fInicio = ciclosFound.Min(x => x.FechaInicio);
                    fFin = ciclosFound.Max(x => x.FechaFin);
                    stockInicial = ciclosFound[0].StockInicialTanques;
                    codigoCiclo = ciclosFound.Count == 1
                        ? ciclosFound[0].Codigo
                        : $"{ciclosFound.Count} Semanas ({ciclosFound[0].Codigo} – {ciclosFound[ciclosFound.Count - 1].Codigo})";
                }
            }
            else if (cIds.Count == 1)
            {
                var ciclo = await connection.QueryFirstOrDefaultAsync<(int Id, string Codigo, DateTime FechaInicio, DateTime FechaFin, decimal StockInicialTanques)>(
                    "SELECT TOP 1 Id, Codigo, FechaInicio, FechaFin, ISNULL(StockInicialTanques, 0) AS StockInicialTanques FROM TB_CICLOS_OPERATIVOS WHERE Id = @cicloId",
                    new { cicloId = cIds[0] });

                if (ciclo.Id > 0)
                {
                    cId = ciclo.Id;
                    codigoCiclo = ciclo.Codigo;
                    fInicio = ciclo.FechaInicio;
                    fFin = ciclo.FechaFin;
                    stockInicial = ciclo.StockInicialTanques;
                }
            }
            else if (fechaInicio.HasValue && fechaFin.HasValue)
            {
                fInicio = fechaInicio.Value.Date;
                fFin = fechaFin.Value.Date.AddDays(1).AddTicks(-1);
                codigoCiclo = $"{fInicio:yyyy-MM-dd} al {fFin:yyyy-MM-dd}";

                var cicloMatch = await connection.QueryFirstOrDefaultAsync<(int Id, decimal StockInicialTanques)?>(
                    "SELECT TOP 1 Id, ISNULL(StockInicialTanques, 0) AS StockInicialTanques FROM TB_CICLOS_OPERATIVOS WHERE @fInicio >= FechaInicio AND @fInicio <= FechaFin",
                    new { fInicio });
                if (cicloMatch.HasValue)
                {
                    cId = cicloMatch.Value.Id;
                    stockInicial = cicloMatch.Value.StockInicialTanques;
                }
            }

            // Reflejar apertura verificada de TB_CONTROL_TANQUES_DIARIO si existe
            var tanqueDiarioInicial = await connection.ExecuteScalarAsync<int?>(
                "SELECT TOP 1 TotalInicialLitros FROM TB_CONTROL_TANQUES_DIARIO WHERE Fecha = CAST(@fInicio AS DATE) AND (AperturaConfirmada = 1 OR CierreConfirmado = 1)",
                new { fInicio });
            if (tanqueDiarioInicial.HasValue && tanqueDiarioInicial.Value > 0)
            {
                stockInicial = tanqueDiarioInicial.Value;
            }
            else if (cId == 0)
            {
                var ciclo = await connection.QueryFirstOrDefaultAsync<(int Id, string Codigo, DateTime FechaInicio, DateTime FechaFin, decimal StockInicialTanques)>(
                    @"SELECT TOP 1 c.Id, c.Codigo, c.FechaInicio, c.FechaFin, ISNULL(c.StockInicialTanques, 0) AS StockInicialTanques 
                      FROM TB_CICLOS_OPERATIVOS c 
                      WHERE c.Estado IN ('ABIERTO', 'ACTIVO', 'ACTIVA')
                      ORDER BY c.Id DESC");

                if (ciclo.Id == 0)
                {
                    ciclo = await connection.QueryFirstOrDefaultAsync<(int Id, string Codigo, DateTime FechaInicio, DateTime FechaFin, decimal StockInicialTanques)>(
                        @"SELECT TOP 1 c.Id, c.Codigo, c.FechaInicio, c.FechaFin, ISNULL(c.StockInicialTanques, 0) AS StockInicialTanques 
                          FROM TB_CICLOS_OPERATIVOS c 
                          WHERE EXISTS (SELECT 1 FROM TB_RUTAS_RECOLECCION r WHERE r.CicloId = c.Id)
                          ORDER BY c.Id DESC");
                }

                if (ciclo.Id > 0)
                {
                    cId = ciclo.Id;
                    codigoCiclo = ciclo.Codigo;
                    fInicio = ciclo.FechaInicio;
                    fFin = ciclo.FechaFin;
                    stockInicial = ciclo.StockInicialTanques;
                }
            }

            // Leer parámetro opcional BALANCE_INCLUIR_DIFERIDOS (por defecto true para mantener compatibilidad operativa)
            bool incluirDiferidos = true;
            try
            {
                var paramVal = await connection.ExecuteScalarAsync<string?>(
                    "SELECT TOP 1 Valor FROM TB_CONFIGURACION_SISTEMA WHERE Clave = 'BALANCE_INCLUIR_DIFERIDOS'");
                if (!string.IsNullOrWhiteSpace(paramVal) &&
                    (paramVal.Equals("false", StringComparison.OrdinalIgnoreCase) || paramVal == "0"))
                {
                    incluirDiferidos = false;
                }
            }
            catch { /* Tolerante si la clave no existe */ }

            var result = new BalanceVolumetricoDto
            {
                CicloId = cId > 0 ? cId : null,
                CodigoCiclo = codigoCiclo,
                FechaInicio = fInicio != DateTime.MinValue ? fInicio : null,
                FechaFin = fFin != DateTime.MaxValue ? fFin : null,
                StockInicialTanque = stockInicial
            };

            // 2. Recolección en Fincas
            bool filtrarPorMultiCiclo = cIds.Count > 1;
            bool filtrarPorCiclo = cIds.Count == 1 || (!fechaInicio.HasValue && !fechaFin.HasValue && cId > 0);
            string whereFincas = filtrarPorMultiCiclo
                ? "r.CicloId IN @cIds"
                : (filtrarPorCiclo
                    ? "r.CicloId = @cId"
                    : "CAST(r.Fecha AS DATE) >= CAST(@fInicio AS DATE) AND CAST(r.Fecha AS DATE) <= CAST(@fFin AS DATE)");
            result.TotalRecolectadoFincas = await connection.ExecuteScalarAsync<decimal>(
                $"SELECT ISNULL(SUM(r.Litros), 0) FROM TB_RUTAS_RECOLECCION r WHERE {whereFincas}",
                new { cId, cIds, fInicio, fFin });

            // 3. Merma en Rutas (estrictamente sobre viajes CONFIRMADOS / FINALIZADOS, soportando tickets mixtos RECEPTORIA_Y_COMPANIA
            // sin inflar mermas ni duplicar la variación de recepción en planta de TB_CONTROL_COMPANIAS)
            string whereRutas = filtrarPorMultiCiclo
                ? "cr.CicloId IN @cIds"
                : (filtrarPorCiclo
                    ? "cr.CicloId = @cId"
                    : "CAST(cr.Fecha AS DATE) >= CAST(@fInicio AS DATE) AND CAST(cr.Fecha AS DATE) <= CAST(@fFin AS DATE)");
            result.TotalMermaRuta = await connection.ExecuteScalarAsync<decimal>(
                $@"SELECT ISNULL(SUM(
                    CASE
                        WHEN cr.ProcesoActualId = 4 OR UPPER(ISNULL(cr.Estado, '')) IN ('FINALIZADO', 'CUADRADO', 'CERRADO')
                        THEN
                            CASE
                                WHEN (ISNULL(m.SilosRecibidos, 0) + ISNULL(m.DirectoDespachado, 0)) > 0
                                    THEN cr.TotalLitrosFinca - (
                                        ISNULL(m.SilosRecibidos, 0) +
                                        CASE
                                            WHEN ISNULL(m.SilosRecibidos, 0) > 0
                                                 AND cr.TotalLitrosFinca > 0
                                                 AND ISNULL(m.SilosRecibidos, 0) >= cr.TotalLitrosFinca * 0.95
                                                THEN 0
                                            ELSE ISNULL(m.DirectoDespachado, 0)
                                        END
                                    )
                                WHEN ISNULL(cr.LitrosRecibidosReceptoria, 0) > 0 OR ISNULL(cr.TotalLitrosReceptoria, 0) > 0 OR ISNULL(cr.LitrosEntregadosCompania, 0) > 0
                                    THEN cr.TotalLitrosFinca - (
                                        CASE
                                            WHEN cr.TipoDestino = 'COMPANIA_DIRECTA'
                                                THEN ISNULL(NULLIF(cr.LitrosEntregadosCompania, 0), cr.TotalLitrosFinca)
                                            ELSE ISNULL(NULLIF(cr.LitrosRecibidosReceptoria, 0), ISNULL(NULLIF(cr.TotalLitrosReceptoria, 0), cr.TotalLitrosFinca))
                                        END
                                    )
                                ELSE 0
                            END
                        ELSE 0
                    END
                ), 0)
                FROM TB_CONTROL_RUTAS cr
                OUTER APPLY (
                    SELECT
                        (SELECT ISNULL(SUM(e.Litros), 0)
                         FROM TB_ENTREGAS_COMPANIA e
                         INNER JOIN TB_COMPANIAS c ON e.CompaniaId = c.Id
                         WHERE e.ControlRutaId = cr.Id
                           AND (ISNULL(c.EsPrincipal, 0) = 1
                                OR UPPER(ISNULL(c.Nombre, '')) LIKE '%RECEPTOR%'
                                OR UPPER(ISNULL(c.Nombre, '')) LIKE '%PLANTA PRINCIPAL%')) AS SilosRecibidos,
                        (SELECT ISNULL(SUM(ISNULL(cc.LitrosDespachados, 0)), 0)
                         FROM TB_CONTROL_COMPANIAS cc
                         INNER JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                         WHERE cc.ControlRutaId = cr.Id
                           AND ISNULL(c.EsPrincipal, 0) = 0
                           AND UPPER(ISNULL(c.Nombre, '')) NOT LIKE '%RECEPTOR%'
                           AND UPPER(ISNULL(c.Nombre, '')) NOT LIKE '%PLANTA PRINCIPAL%'
                           AND UPPER(ISNULL(cc.Estado, '')) IN ('FINALIZADO', 'DESPACHO', 'ENTREGADO', 'CUADRADO', 'CERRADO')
                           AND (
                               cc.TipoMovimiento = 'ENTREGA_DIRECTA'
                               OR (cc.TipoMovimiento IS NULL
                                   AND UPPER(ISNULL(cc.Observacion, '')) NOT LIKE '%RECARGA Y DESPACHO%'
                                   AND UPPER(ISNULL(cc.Observacion, '')) NOT LIKE '%DESDE RECEPTOR%'
                                   AND UPPER(ISNULL(cc.Observacion, '')) NOT LIKE '%DESPACHO DESDE SILO%'
                                   AND UPPER(ISNULL(cc.Observacion, '')) NOT LIKE '%SALIDA DE TANQUE%')
                           )) AS DirectoDespachado
                ) m
                WHERE {whereRutas}",
                new { cId, cIds, fInicio, fFin });

            // 4. Consultar movimientos unificados (incluyendo columnas explícitas TipoMovimiento, TipoServicioId, LitrosCampoAsignados)
            string whereEntregas = filtrarPorMultiCiclo
                ? "e.CicloId IN @cIds"
                : (filtrarPorCiclo
                    ? "e.CicloId = @cId"
                    : "CAST(e.Fecha AS DATE) >= CAST(@fInicio AS DATE) AND CAST(e.Fecha AS DATE) <= CAST(@fFin AS DATE)");
            var rawEntregasSql = $@"
                SELECT 
                    e.Id,
                    e.Fecha,
                    e.CompaniaId,
                    c.Nombre AS CompaniaNombre,
                    ISNULL(c.EsPrincipal, 0) AS CompaniaEsPrincipal,
                    ISNULL(c.TipoServicioId, 1) AS CompaniaTipoServicioId,
                    e.UsuarioId,
                    u.NombreCompleto AS ConductorNombre,
                    ISNULL(cam.Placa, u.VehiculoPlaca) AS CamionPlaca,
                    e.Litros,
                    e.ControlRutaId,
                    e.ControlCompaniaId,
                    e.Observacion,
                    e.TipoMovimiento AS EntregaTipoMovimiento,
                    e.TipoServicioId AS EntregaTipoServicioId,
                    e.LitrosCampoAsignados AS EntregaLitrosCampo,
                    cr.TipoDestino AS RutaTipoDestino,
                    cr.TotalLitrosFinca AS RutaTotalLitrosFinca,
                    cr.LitrosRecibidosReceptoria AS RutaLitrosRecibidosReceptoria,
                    cr.LitrosEntregadosCompania AS RutaLitrosEntregadosCompania,
                    cr.Estado AS RutaEstado,
                    cc.Estado AS ControlCompaniaEstado,
                    cc.TipoMovimiento AS CcTipoMovimiento,
                    cc.TipoServicioId AS CcTipoServicioId,
                    cc.LitrosCampoAsignados AS CcLitrosCampo,
                    cc.LitrosDespachados AS ControlCompaniaLitrosDespachados,
                    cc.LitrosRecibidosCompania AS ControlCompaniaLitrosRecibidos,
                    cc.DiferenciaLitros AS ControlCompaniaDiferencia
                FROM TB_ENTREGAS_COMPANIA e
                INNER JOIN TB_COMPANIAS c ON e.CompaniaId = c.Id
                INNER JOIN TB_USUARIOS u ON e.UsuarioId = u.Id
                LEFT JOIN TB_CAMIONES cam ON cam.UsuarioId = u.Id AND cam.Activo = 1
                LEFT JOIN TB_CONTROL_RUTAS cr ON e.ControlRutaId = cr.Id
                LEFT JOIN TB_CONTROL_COMPANIAS cc ON e.ControlCompaniaId = cc.Id
                WHERE {whereEntregas}
                ORDER BY e.Fecha ASC, e.Id ASC";

            var entregasRaw = (await connection.QueryAsync<dynamic>(rawEntregasSql, new { cId, cIds, fInicio, fFin })).ToList();

            var movimientosDto = new List<MovimientoLecheDto>();
            var itemsCalculo = new List<MovimientoVolumetricoItem>();
            var dtoPorItemId = new Dictionary<int, MovimientoLecheDto>();

            if (stockInicial > 0)
            {
                var fechaApertura = fInicio != DateTime.MinValue
                    ? fInicio
                    : (entregasRaw.Count > 0 ? (DateTime)entregasRaw[0].Fecha : DateTime.Now.Date);

                var movApertura = new MovimientoLecheDto
                {
                    Id = 0,
                    Fecha = fechaApertura,
                    TipoProceso = 0,
                    TipoProcesoNombre = "Stock Inicial Tanques",
                    TicketReferencia = "Apertura Ciclo",
                    Conductor = "Inventario Físico",
                    CamionPlaca = "Tanques Receptoría",
                    Origen = "Cierre Ciclo Anterior / Medición",
                    Destino = "Tanques Receptoría",
                    LitrosEntradaTanque = stockInicial,
                    LitrosSalidaTanque = 0m,
                    LitrosEntregaDirecta = 0m,
                    SaldoTanque = stockInicial,
                    Estado = "APERTURA",
                    Observacion = "Stock físico de apertura presente en tanques al iniciar el ciclo operativo"
                };
                itemsCalculo.Add(new MovimientoVolumetricoItem(0, fechaApertura, TipoMovimientoSilo.StockInicial, "Apertura Ciclo", stockInicial, 0m, 1));
                dtoPorItemId[0] = movApertura;
            }

            int p1Count = 0; decimal p1Litros = 0m;
            int p2Count = 0; decimal p2Litros = 0m;
            int p3Count = 0; decimal p3Litros = 0m;
            int p4Count = 0; decimal p4Litros = 0m;

            // ControlCompaniaIds cuya merma ya fue absorbida en la descarga a silos (evita doble conteo en traspasos como #21511)
            var ccMermaYaAbsorbidaEnRuta = new HashSet<long>();

            int seqItem = 1;
            foreach (var item in entregasRaw)
            {
                long id = (long)item.Id;
                DateTime fecha = (DateTime)item.Fecha;
                int compId = (int)item.CompaniaId;
                string compNombre = (string)item.CompaniaNombre ?? "";
                string conductor = (string)item.ConductorNombre ?? "";
                string? placa = (string?)item.CamionPlaca;
                decimal litros = Convert.ToDecimal(item.Litros ?? 0);
                long? cRutaId = item.ControlRutaId != null ? (long?)Convert.ToInt64(item.ControlRutaId) : null;
                long? cCompId = item.ControlCompaniaId != null ? (long?)Convert.ToInt64(item.ControlCompaniaId) : null;
                string? obs = (string?)item.Observacion;
                string? tipoMovExplicit = ((string?)item.EntregaTipoMovimiento ?? (string?)item.CcTipoMovimiento)?.Trim().ToUpperInvariant();
                int tipoServicioId = item.EntregaTipoServicioId != null
                    ? Convert.ToInt32(item.EntregaTipoServicioId)
                    : (item.CcTipoServicioId != null
                        ? Convert.ToInt32(item.CcTipoServicioId)
                        : Convert.ToInt32(item.CompaniaTipoServicioId ?? 1));
                string estado = (string?)item.RutaEstado ?? (string?)item.ControlCompaniaEstado ?? "FINALIZADO";

                bool compEsPrincipal = item.CompaniaEsPrincipal != null && Convert.ToBoolean(item.CompaniaEsPrincipal);
                bool esReceptoria = tipoMovExplicit == "ENTRADA_SILO" || BalanceVolumetricoCalculator.EsCompaniaReceptoria(compEsPrincipal, compNombre);

                int tipoProceso = 1;
                string tipoProcesoNombre = "Finca ➔ Receptoría";
                string origen = "Fincas de Ruta";
                string destino = "Tanques Receptoría";
                string ticketRef = "";
                decimal? litrosVerificados = null;
                decimal? difVerificacion = null;
                string? infoVerif = null;

                TipoMovimientoSilo tipoMov;
                string tipoMovCodigo = "ENTRADA_SILO";
                decimal litrosBrutos = litros;

                if (esReceptoria)
                {
                    bool tieneEntregaCompMismaRuta = cRutaId.HasValue && entregasRaw.Any(x =>
                        (x.ControlRutaId != null ? (long?)Convert.ToInt64(x.ControlRutaId) : null) == cRutaId
                        && (int)x.CompaniaId != compId
                        && !BalanceVolumetricoCalculator.EsCompaniaReceptoria(
                            x.CompaniaEsPrincipal != null && Convert.ToBoolean(x.CompaniaEsPrincipal),
                            (string?)x.CompaniaNombre));

                    if (tieneEntregaCompMismaRuta)
                    {
                        tipoProceso = 2;
                        tipoProcesoNombre = "Finca ➔ Receptoría ➔ Compañía";
                        ticketRef = $"Ruta/Paso #{cRutaId}";
                        destino = "Receptoría (Tránsito a Cía)";
                        p2Count++;
                        p2Litros += litros;
                    }
                    else
                    {
                        tipoProceso = 1;
                        tipoProcesoNombre = "Finca ➔ Receptoría";
                        ticketRef = cRutaId.HasValue ? $"Ruta Recolección #{cRutaId}" : $"Descarga #{id}";
                        p1Count++;
                        p1Litros += litros;
                    }

                    tipoMov = TipoMovimientoSilo.EntradaSilo;
                    tipoMovCodigo = "ENTRADA_SILO";

                    if (cRutaId.HasValue && item.RutaTotalLitrosFinca != null)
                    {
                        litrosVerificados = item.EntregaLitrosCampo != null
                            ? Convert.ToDecimal(item.EntregaLitrosCampo)
                            : Convert.ToDecimal(item.RutaTotalLitrosFinca);
                        difVerificacion = litros - litrosVerificados.Value;
                        infoVerif = $"Recolectado Campo: {litrosVerificados.Value:N0} Lts";
                    }
                }
                else
                {
                    destino = compNombre;

                    bool esSalidaDeSilo;
                    if (tipoMovExplicit == "SALIDA_PLANTA")
                    {
                        esSalidaDeSilo = true;
                    }
                    else if (tipoMovExplicit == "ENTREGA_DIRECTA")
                    {
                        esSalidaDeSilo = false;
                    }
                    else
                    {
                        decimal ltsSilosMismaRuta = cRutaId.HasValue
                            ? entregasRaw
                                .Where(x =>
                                    (x.ControlRutaId != null ? (long?)Convert.ToInt64(x.ControlRutaId) : null) == cRutaId
                                    && BalanceVolumetricoCalculator.EsCompaniaReceptoria(
                                        x.CompaniaEsPrincipal != null && Convert.ToBoolean(x.CompaniaEsPrincipal),
                                        (string?)x.CompaniaNombre))
                                .Sum((Func<dynamic, decimal>)(x => x.Litros != null ? Convert.ToDecimal((object)x.Litros) : 0m))
                            : 0m;
                        decimal ltsFincaMismaRuta = item.RutaTotalLitrosFinca != null ? Convert.ToDecimal(item.RutaTotalLitrosFinca) : 0m;
                        esSalidaDeSilo = BalanceVolumetricoCalculator.EsSalidaDesdeSilo(cRutaId, obs, ltsSilosMismaRuta, ltsFincaMismaRuta);
                    }

                    if (esSalidaDeSilo)
                    {
                        decimal salidaTanque = (cCompId.HasValue && item.ControlCompaniaLitrosDespachados != null && Convert.ToDecimal(item.ControlCompaniaLitrosDespachados) > 0)
                            ? Convert.ToDecimal(item.ControlCompaniaLitrosDespachados)
                            : litros;

                        // Si esta salida de silo proviene de un ticket cuya entrada de transporte a silos ya absorbió la merma
                        // (ej. #21511: 829 campo -> 823 entraron al silo y 823 salieron a Colona), descontar del tanque exactamente
                        // los litros que entraron al silo y evitar doble conteo en mermaQueseras.
                        if (cRutaId.HasValue && cCompId.HasValue)
                        {
                            bool tieneEntradaTranspSilo = entregasRaw.Any(x =>
                                (x.ControlRutaId != null ? (long?)Convert.ToInt64(x.ControlRutaId) : null) == cRutaId
                                && (BalanceVolumetricoCalculator.EsCompaniaReceptoria(
                                        x.CompaniaEsPrincipal != null && Convert.ToBoolean(x.CompaniaEsPrincipal),
                                        (string?)x.CompaniaNombre)
                                    || string.Equals((string?)x.EntregaTipoMovimiento, "ENTRADA_SILO", StringComparison.OrdinalIgnoreCase))
                                && x.EntregaTipoServicioId != null && Convert.ToInt32(x.EntregaTipoServicioId) == 2);
                            if (tieneEntradaTranspSilo && litros < salidaTanque)
                            {
                                salidaTanque = litros;
                                ccMermaYaAbsorbidaEnRuta.Add(cCompId.Value);
                            }
                        }

                        litrosBrutos = salidaTanque;
                        tipoMov = TipoMovimientoSilo.SalidaPlanta;
                        tipoMovCodigo = "SALIDA_PLANTA";
                        result.TotalComercializadoCompanias += salidaTanque;

                        if (cRutaId.HasValue)
                        {
                            tipoProceso = 2;
                            tipoProcesoNombre = "Finca ➔ Receptoría ➔ Compañía";
                            ticketRef = $"Entrega en Ruta (Vía Receptoría) #{cRutaId}";
                            origen = "Tanques Receptoría (Paso/Recarga)";
                        }
                        else
                        {
                            tipoProceso = 4;
                            tipoProcesoNombre = "Receptoría ➔ Compañía";
                            ticketRef = cCompId.HasValue ? $"Despacho Tanque #{cCompId}" : $"Despacho #{id}";
                            origen = "Tanques Receptoría";
                            p4Count++;
                            p4Litros += salidaTanque;

                            if (cCompId.HasValue && item.ControlCompaniaLitrosRecibidos != null)
                            {
                                litrosVerificados = Convert.ToDecimal(item.ControlCompaniaLitrosRecibidos);
                                difVerificacion = Convert.ToDecimal(item.ControlCompaniaDiferencia ?? (salidaTanque - litrosVerificados.Value));
                                decimal varLts = litrosVerificados.Value - salidaTanque;
                                string sign = varLts >= 0 ? "+" : "";
                                infoVerif = $"Verif. en {destino}: {litrosVerificados.Value:N0} Lts ({sign}{varLts:N0} Lts)";
                            }
                        }
                    }
                    else
                    {
                        tipoProceso = 3;
                        tipoProcesoNombre = "Finca ➔ Compañía";
                        ticketRef = $"Entrega Directa #{cRutaId}";
                        origen = "Fincas de Ruta";
                        tipoMov = TipoMovimientoSilo.EntregaDirecta;
                        tipoMovCodigo = "ENTREGA_DIRECTA";
                        result.TotalComercializadoCompanias += litros;
                        p3Count++;
                        p3Litros += litros;
                    }
                }

                int itemKey = seqItem++;
                itemsCalculo.Add(new MovimientoVolumetricoItem(itemKey, fecha, tipoMov, ticketRef, litrosBrutos, 0m, tipoServicioId));
                dtoPorItemId[itemKey] = new MovimientoLecheDto
                {
                    Id = id,
                    Fecha = fecha,
                    TipoProceso = tipoProceso,
                    TipoProcesoNombre = tipoProcesoNombre,
                    TicketReferencia = ticketRef,
                    Conductor = conductor,
                    CamionPlaca = placa,
                    Origen = origen,
                    Destino = destino,
                    LitrosVerificados = litrosVerificados,
                    DiferenciaVerificacion = difVerificacion,
                    InfoVerificacion = infoVerif,
                    Estado = estado,
                    Observacion = obs,
                    TipoMovimiento = tipoMovCodigo,
                    TipoServicioId = tipoServicioId
                };
            }

            // 5. Delegar el cálculo de saldos y totales al motor puro BalanceVolumetricoCalculator
            var resumen = BalanceVolumetricoCalculator.Calcular(stockInicial, itemsCalculo, incluirDiferidos);

            foreach (var mCalc in resumen.Movimientos)
            {
                if (!dtoPorItemId.TryGetValue(mCalc.Id, out var dto)) continue;
                if (mCalc.Tipo != TipoMovimientoSilo.StockInicial)
                {
                    dto.LitrosEntradaTanque = mCalc.EntradaNeta;
                    dto.LitrosSalidaTanque = mCalc.Salida;
                    dto.LitrosEntregaDirecta = mCalc.Directa;
                }
                dto.SaldoTanque = mCalc.SaldoTanque;
                movimientosDto.Add(dto);
            }

            // 5.1 Leer Ajuste Final / Merma de Silo del ciclo (si existe en TB_CICLOS_OPERATIVOS)
            decimal ajusteFinalSilo = 0m;
            string? motivoAjusteFinal = null;
            DateTime? fechaAjusteFinal = null;
            if (filtrarPorMultiCiclo)
            {
                try
                {
                    var ajMulti = await connection.QueryFirstOrDefaultAsync<dynamic>(
                        @"SELECT ISNULL(SUM(ISNULL(AjusteFinalSiloLitros, 0)), 0) AS Ajuste,
                                 MAX(AjusteFinalSiloFecha) AS Fecha,
                                 SUM(CASE WHEN ISNULL(AjusteFinalSiloLitros, 0) <> 0 THEN 1 ELSE 0 END) AS Cantidad
                          FROM TB_CICLOS_OPERATIVOS WHERE Id IN @cIds",
                        new { cIds });
                    if (ajMulti != null)
                    {
                        ajusteFinalSilo = Convert.ToDecimal(ajMulti.Ajuste ?? 0m);
                        int cant = Convert.ToInt32(ajMulti.Cantidad ?? 0);
                        motivoAjusteFinal = cant > 0 ? $"Ajustes consolidados de {cant} semana(s) del período" : null;
                        fechaAjusteFinal = ajMulti.Fecha != null ? (DateTime?)Convert.ToDateTime(ajMulti.Fecha) : null;
                    }
                }
                catch { /* Tolerante si la BD aún no tiene la columna */ }
            }
            else if (filtrarPorCiclo && cId > 0)
            {
                try
                {
                    var aj = await connection.QueryFirstOrDefaultAsync<dynamic>(
                        @"SELECT ISNULL(AjusteFinalSiloLitros, 0) AS Ajuste, MotivoAjusteFinalSilo AS Motivo, AjusteFinalSiloFecha AS Fecha
                          FROM TB_CICLOS_OPERATIVOS WHERE Id = @cId",
                        new { cId });
                    if (aj != null)
                    {
                        ajusteFinalSilo = Convert.ToDecimal(aj.Ajuste ?? 0m);
                        motivoAjusteFinal = aj.Motivo != null ? (string)aj.Motivo : null;
                        fechaAjusteFinal = aj.Fecha != null ? (DateTime?)Convert.ToDateTime(aj.Fecha) : null;
                    }
                }
                catch { /* Tolerante si la BD aún no tiene la columna */ }
            }
            else if (fechaInicio.HasValue && fechaFin.HasValue)
            {
                try
                {
                    var ajRango = await connection.QueryFirstOrDefaultAsync<dynamic>(
                        @"SELECT ISNULL(SUM(ISNULL(AjusteFinalSiloLitros, 0)), 0) AS Ajuste,
                                 MAX(AjusteFinalSiloFecha) AS Fecha,
                                 SUM(CASE WHEN ISNULL(AjusteFinalSiloLitros, 0) <> 0 THEN 1 ELSE 0 END) AS Cantidad
                          FROM TB_CICLOS_OPERATIVOS
                          WHERE CAST(FechaFin AS DATE) BETWEEN CAST(@fInicio AS DATE) AND CAST(@fFin AS DATE)",
                        new { fInicio, fFin });
                    if (ajRango != null)
                    {
                        ajusteFinalSilo = Convert.ToDecimal(ajRango.Ajuste ?? 0m);
                        int cant = Convert.ToInt32(ajRango.Cantidad ?? 0);
                        motivoAjusteFinal = cant > 0 ? $"Ajustes consolidados de {cant} semana(s) del rango" : null;
                        fechaAjusteFinal = ajRango.Fecha != null ? (DateTime?)Convert.ToDateTime(ajRango.Fecha) : null;
                    }
                }
                catch { /* Tolerante si la BD aún no tiene la columna */ }
            }

            result.TotalEntradasTanque = resumen.TotalEntradasNetas;
            result.TotalSalidasTanque = resumen.TotalSalidas;
            result.TotalEntregasDirectas = resumen.TotalDirectas;
            result.AjusteFinalSiloLitros = ajusteFinalSilo;
            result.MotivoAjusteFinalSilo = motivoAjusteFinal;
            result.AjusteFinalSiloFecha = fechaAjusteFinal;
            result.StockActualTanque = resumen.StockFinal + ajusteFinalSilo;

            // Calcular merma oficial unificada de los 3 tramos (conservación exacta de masa):
            // Tramo 1: Ruta (Fincas -> Silos + Directo despachado)
            // Tramo 2: Queseras / Compañías (Despachado -> Recibido en planta, neto con signo)
            // Tramo 3: Ajuste físico en Silo (negativo = merma, positivo = sobrante)
            decimal mermaQueseras = 0m;
            var ccProcesados = new HashSet<long>();
            foreach (var item in entregasRaw)
            {
                if (item.ControlCompaniaId != null && item.ControlCompaniaLitrosDespachados != null && item.ControlCompaniaLitrosRecibidos != null)
                {
                    long ccId = Convert.ToInt64(item.ControlCompaniaId);
                    bool esPrincipal = item.CompaniaEsPrincipal != null && Convert.ToBoolean(item.CompaniaEsPrincipal);
                    if (!esPrincipal && !ccMermaYaAbsorbidaEnRuta.Contains(ccId) && ccProcesados.Add(ccId))
                    {
                        decimal desp = Convert.ToDecimal(item.ControlCompaniaLitrosDespachados);
                        decimal rec = Convert.ToDecimal(item.ControlCompaniaLitrosRecibidos);
                        mermaQueseras += (desp - rec);
                    }
                }
            }
            decimal mermaSilo = -ajusteFinalSilo;
            decimal mermaConsolidada = result.TotalMermaRuta + mermaQueseras + mermaSilo;
            decimal baseMermaPct = result.TotalRecolectadoFincas > 0m ? result.TotalRecolectadoFincas : result.TotalEntradasTanque;
            result.TotalMermaQueseras = mermaQueseras;
            result.TotalMermaSilo = mermaSilo;
            result.TotalMermaConsolidada = mermaConsolidada;
            result.PorcentajeMermaConsolidada = baseMermaPct > 0m ? Math.Round((Math.Abs(mermaConsolidada) / baseMermaPct) * 100m, 2) : 0m;

            // 5.2 Resumen unificado por servicio (Motor Único del Servidor basado en columnas explícitas)
            try
            {
                result.ResumenServicios = await ConstruirResumenServiciosAsync(
                    connection, whereFincas, whereEntregas, cId, cIds, fInicio, fFin, entregasRaw);
            }
            catch
            {
                result.ResumenServicios = null;
            }

            if (ajusteFinalSilo != 0m)
            {
                movimientosDto.Add(new MovimientoLecheDto
                {
                    Id = -1,
                    Fecha = fechaAjusteFinal ?? (fFin != DateTime.MaxValue ? fFin : DateTime.Today),
                    TipoProceso = 5,
                    TipoProcesoNombre = ajusteFinalSilo < 0 ? "Ajuste Final / Merma en Silo" : "Ajuste Final / Sobrante en Silo",
                    TicketReferencia = "Ajuste Final Silo",
                    Conductor = "Cierre Físico Silos",
                    CamionPlaca = "Tanques Receptoría",
                    Origen = "Tanques Receptoría",
                    Destino = ajusteFinalSilo < 0 ? "Merma / Pérdida en Silo" : "Ajuste Positivo Silo",
                    LitrosEntradaTanque = ajusteFinalSilo > 0 ? ajusteFinalSilo : 0m,
                    LitrosSalidaTanque = ajusteFinalSilo < 0 ? Math.Abs(ajusteFinalSilo) : 0m,
                    LitrosEntregaDirecta = 0m,
                    SaldoTanque = result.StockActualTanque,
                    Estado = "AJUSTE",
                    Observacion = motivoAjusteFinal ?? "Ajuste final físico de inventario en silos"
                });
            }

            result.Movimientos = movimientosDto;

            decimal totalIngresoCircuito = result.StockInicialTanque + result.TotalRecolectadoFincas;
            decimal totalExplicado = result.TotalComercializadoCompanias + result.StockActualTanque + result.TotalMermaRuta - ajusteFinalSilo;
            result.DiferenciaDescuadre = Math.Abs(totalIngresoCircuito - totalExplicado);

            decimal totalOperado = result.TotalRecolectadoFincas > 0 ? result.TotalRecolectadoFincas : (p1Litros + p2Litros + p3Litros + p4Litros);
            if (totalOperado <= 0) totalOperado = 1m;

            result.Proceso1_FincaReceptoria = new ResumenProcesoDto
            {
                TipoProceso = 1,
                Nombre = "Finca ➔ Receptoría",
                Descripcion = "Leche recolectada descargada y almacenada físicamente en tanques",
                TotalLitros = p1Litros,
                CantidadMovimientos = p1Count,
                PorcentajeDelTotal = Math.Round((p1Litros / totalOperado) * 100m, 2),
                ImpactoTanque = "SUMA (+)"
            };

            result.Proceso2_FincaReceptoriaCompania = new ResumenProcesoDto
            {
                TipoProceso = 2,
                Nombre = "Finca ➔ Receptoría ➔ Compañía",
                Descripcion = "Leche en tránsito que pasa por receptoría y se despacha a la compañía",
                TotalLitros = p2Litros,
                CantidadMovimientos = p2Count,
                PorcentajeDelTotal = Math.Round((p2Litros / totalOperado) * 100m, 2),
                ImpactoTanque = "TRÁNSITO (Entra/Sale)"
            };

            result.Proceso3_FincaCompania = new ResumenProcesoDto
            {
                TipoProceso = 3,
                Nombre = "Finca ➔ Compañía",
                Descripcion = "Entregas directas en ruta desde fincas a plantas/queseras",
                TotalLitros = p3Litros,
                CantidadMovimientos = p3Count,
                PorcentajeDelTotal = Math.Round((p3Litros / totalOperado) * 100m, 2),
                ImpactoTanque = "NEUTRO (0 Lts en Tanque)"
            };

            result.Proceso4_ReceptoriaCompania = new ResumenProcesoDto
            {
                TipoProceso = 4,
                Nombre = "Receptoría ➔ Compañía",
                Descripcion = "Despachos y venta de leche almacenada en tanques hacia plantas compradoras",
                TotalLitros = p4Litros,
                CantidadMovimientos = p4Count,
                PorcentajeDelTotal = Math.Round((p4Litros / totalOperado) * 100m, 2),
                ImpactoTanque = "RESTA (-)"
            };

            return result;
        }

        public async Task<ControlTanquesDiarioDto?> ObtenerControlTanquesDiarioAsync(DateTime fecha, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                SELECT 
                    Id, Fecha,
                    Tanque1Inicial, Tanque2Inicial, Tanque3Inicial, Tanque4Inicial, Tanque5Inicial, TotalInicialLitros,
                    AperturaConfirmada, AperturaConfirmadaPorId, AperturaConfirmadaPorNombre, AperturaConfirmadaAt,
                    TotalEntradasRutasLitros, TotalSalidasPlantasLitros,
                    Tanque1Final, Tanque2Final, Tanque3Final, Tanque4Final, Tanque5Final, TotalFinalFisicoLitros,
                    TotalFinalTeoricoLitros AS TotalTeoricoLitros,
                    DiferenciaLitros AS DiferenciaMermaLitros,
                    CierreConfirmado, CierreConfirmadoPorId, CierreConfirmadoPorNombre, CierreConfirmadoAt,
                    Estado, FilasRecepcionJson, LecturasTanquesJson, Observaciones
                FROM TB_CONTROL_TANQUES_DIARIO 
                WHERE Fecha = @fecha";

            var record = await connection.QueryFirstOrDefaultAsync<ControlTanquesDiarioDto>(sql, new { fecha = fecha.Date });
            bool esAdmin = rol.Equals("ADMIN", StringComparison.OrdinalIgnoreCase) || rol.Equals("ADMINISTRADOR", StringComparison.OrdinalIgnoreCase) || rol.Equals("SUPERADMIN", StringComparison.OrdinalIgnoreCase);

            var sqlPrev = @"SELECT TOP 1 Tanque1Final, Tanque2Final, Tanque3Final, Tanque4Final, Tanque5Final, TotalFinalFisicoLitros, LecturasTanquesJson 
                            FROM TB_CONTROL_TANQUES_DIARIO WHERE Fecha < @fecha ORDER BY Fecha DESC";
            var prevDia = await connection.QueryFirstOrDefaultAsync<dynamic>(sqlPrev, new { fecha = fecha.Date });

            int t1Ini = prevDia?.Tanque1Final ?? 0;
            int t2Ini = prevDia?.Tanque2Final ?? 0;
            int t3Ini = prevDia?.Tanque3Final ?? 0;
            int t4Ini = prevDia?.Tanque4Final ?? 0;
            int t5Ini = prevDia?.Tanque5Final ?? 0;
            int totalIni = prevDia?.TotalFinalFisicoLitros ?? (t1Ini + t2Ini + t3Ini + t4Ini + t5Ini);
            string? prevLecturasJson = prevDia?.LecturasTanquesJson as string;
            string? lecturasInicialesAuto = null;
            if (!string.IsNullOrWhiteSpace(prevLecturasJson))
            {
                try
                {
                    var prevDict = System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, Dictionary<string, int>>>(prevLecturasJson);
                    if (prevDict != null && prevDict.Count > 0)
                    {
                        var autoDict = new Dictionary<string, Dictionary<string, int>>();
                        foreach (var kv in prevDict)
                        {
                            int finVal = kv.Value != null && kv.Value.TryGetValue("final", out var f) ? f : 0;
                            autoDict[kv.Key] = new Dictionary<string, int> { ["inicial"] = finVal, ["final"] = 0 };
                        }
                        lecturasInicialesAuto = System.Text.Json.JsonSerializer.Serialize(autoDict);
                    }
                }
                catch { }
            }

            // Si no hay saldo arrastrado del día anterior (ej. inicio de semana), tomar el Ajuste Inicial (StockInicialTanques) del ciclo en TB_CICLOS_OPERATIVOS
            if (totalIni <= 0)
            {
                var stockInicialCiclo = await connection.ExecuteScalarAsync<decimal?>(@"
                    SELECT TOP 1 ISNULL(StockInicialTanques, 0)
                    FROM TB_CICLOS_OPERATIVOS
                    WHERE CAST(FechaInicio AS DATE) = @fecha
                      AND ISNULL(StockInicialTanques, 0) > 0
                    ORDER BY Id DESC;",
                    new { fecha = fecha.Date });

                if (stockInicialCiclo.HasValue && stockInicialCiclo.Value > 0)
                {
                    totalIni = Convert.ToInt32(Math.Round(stockInicialCiclo.Value));
                    t5Ini = totalIni;

                    try
                    {
                        var tanquesActivos = (await connection.QueryAsync<(int Id, string Nombre, int CapacidadLitros)>(@"
                            SELECT Id, ISNULL(Nombre, '') AS Nombre, ISNULL(CapacidadLitros, 0) AS CapacidadLitros
                            FROM TB_TANQUES_RECEPTORIA
                            WHERE Activo = 1
                            ORDER BY Orden ASC, Id ASC")).ToList();

                        if (tanquesActivos.Count > 0)
                        {
                            var siloDestino = tanquesActivos.FirstOrDefault(t => t.Nombre.Contains("SILO", StringComparison.OrdinalIgnoreCase));
                            if (siloDestino.Id == 0)
                            {
                                siloDestino = tanquesActivos.OrderByDescending(t => t.CapacidadLitros).First();
                            }

                            var autoDict = new Dictionary<string, Dictionary<string, int>>();
                            foreach (var tq in tanquesActivos)
                            {
                                autoDict[tq.Id.ToString()] = new Dictionary<string, int>
                                {
                                    ["inicial"] = tq.Id == siloDestino.Id ? totalIni : 0,
                                    ["final"] = 0
                                };
                            }
                            lecturasInicialesAuto = System.Text.Json.JsonSerializer.Serialize(autoDict);
                        }
                    }
                    catch { }
                }
            }

            var (jsonAuto, sumEntradas, sumSalidas, countAuto) = await ConstruirMovimientosDiariosAsync(connection, fecha);

            if (record != null)
            {
                bool esPasadoOConfirmado = record.CierreConfirmado;
                record.PuedeModificar = esAdmin || !esPasadoOConfirmado;

                if (!record.AperturaConfirmada && record.TotalInicialLitros == 0 && record.Tanque1Inicial == 0 && record.Tanque2Inicial == 0 && record.Tanque3Inicial == 0 && record.Tanque4Inicial == 0 && record.Tanque5Inicial == 0 && totalIni > 0)
                {
                    record.Tanque1Inicial = t1Ini;
                    record.Tanque2Inicial = t2Ini;
                    record.Tanque3Inicial = t3Ini;
                    record.Tanque4Inicial = t4Ini;
                    record.Tanque5Inicial = t5Ini;
                    record.TotalInicialLitros = totalIni;
                    if (!string.IsNullOrWhiteSpace(lecturasInicialesAuto))
                    {
                        record.LecturasTanquesJson = lecturasInicialesAuto;
                    }
                }

                // Sincronizar SIEMPRE en vivo con TB_ENTREGAS_COMPANIA (Entradas a Silos y Salidas a Plantas)
                // para que cualquier ticket verificado o despacho posterior aparezca de inmediato sin quedar congelado.
                if (countAuto > 0 || !record.CierreConfirmado)
                {
                    record.FilasRecepcionJson = jsonAuto;
                    record.TotalEntradasRutasLitros = sumEntradas;
                    record.TotalSalidasPlantasLitros = sumSalidas;
                    record.TotalTeoricoLitros = record.TotalInicialLitros + sumEntradas - sumSalidas;
                    record.DiferenciaMermaLitros = record.TotalFinalFisicoLitros - record.TotalTeoricoLitros;
                }

                return record;
            }

            return new ControlTanquesDiarioDto
            {
                Fecha = fecha.Date,
                Tanque1Inicial = t1Ini,
                Tanque2Inicial = t2Ini,
                Tanque3Inicial = t3Ini,
                Tanque4Inicial = t4Ini,
                Tanque5Inicial = t5Ini,
                TotalInicialLitros = totalIni,
                FilasRecepcionJson = jsonAuto,
                LecturasTanquesJson = lecturasInicialesAuto,
                TotalEntradasRutasLitros = sumEntradas,
                TotalSalidasPlantasLitros = sumSalidas,
                TotalTeoricoLitros = totalIni + sumEntradas - sumSalidas,
                PuedeModificar = true,
                Estado = "BORRADOR"
            };
        }

        private async Task<(string JsonAuto, int SumEntradas, int SumSalidas, int Count)> ConstruirMovimientosDiariosAsync(SqlConnection connection, DateTime fecha)
        {
            var sqlMovimientos = @"
                SELECT 
                    e.Id,
                    CONVERT(varchar(10), e.Fecha, 120) AS FechaStr,
                    COALESCE(u.NombreCompleto, u.Username, uc.NombreCompleto, uc.Username, 'Chofer') AS Chofer,
                    e.Litros AS Litros,
                    'ENTRADA' AS TipoMovimiento,
                    ISNULL(e.TipoLeche, 'VACA') AS TipoLeche,
                    ISNULL(cr.DiferenciaLitros, 0) AS Diferencias,
                    'GENERAL' AS PorTipoLeche,
                    ISNULL(cr.Observacion, 'Descarga Silos') AS Detalle
                FROM TB_ENTREGAS_COMPANIA e
                INNER JOIN TB_COMPANIAS c ON e.CompaniaId = c.Id
                LEFT JOIN TB_USUARIOS u ON e.UsuarioId = u.Id
                LEFT JOIN TB_CONTROL_RUTAS cr ON e.ControlRutaId = cr.Id
                LEFT JOIN TB_USUARIOS uc ON cr.UsuarioId = uc.Id
                WHERE CAST(e.Fecha AS DATE) = @fecha 
                  AND (ISNULL(c.EsPrincipal, 0) = 1 OR UPPER(c.Nombre) LIKE '%RECEPTORIA%')

                UNION ALL

                SELECT 
                    e.Id,
                    CONVERT(varchar(10), e.Fecha, 120) AS FechaStr,
                    'Despacho: ' + ISNULL(c.Nombre, 'Planta') AS Chofer,
                    e.Litros AS Litros,
                    'SALIDA' AS TipoMovimiento,
                    ISNULL(e.TipoLeche, 'VACA') AS TipoLeche,
                    ISNULL(cc.DiferenciaLitros, 0) AS Diferencias,
                    'GENERAL' AS PorTipoLeche,
                    'Salida Cisterna a ' + ISNULL(c.Nombre, 'Cliente') AS Detalle
                FROM TB_ENTREGAS_COMPANIA e
                INNER JOIN TB_COMPANIAS c ON e.CompaniaId = c.Id
                LEFT JOIN TB_CONTROL_COMPANIAS cc ON e.ControlCompaniaId = cc.Id
                WHERE CAST(e.Fecha AS DATE) = @fecha 
                  AND ISNULL(c.EsPrincipal, 0) = 0
                  AND UPPER(c.Nombre) NOT LIKE '%RECEPTORIA%'
                  AND e.ControlRutaId IS NULL

                ORDER BY TipoMovimiento DESC, Id ASC";

            var movimientos = (await connection.QueryAsync<dynamic>(sqlMovimientos, new { fecha = fecha.Date })).ToList();
            var filasAuto = new List<object>();
            int sumEntradas = 0;
            int sumSalidas = 0;

            int filaId = 1;
            foreach (var m in movimientos)
            {
                string mov = Convert.ToString(m.TipoMovimiento) ?? "ENTRADA";
                int lts = Convert.ToInt32(m.Litros ?? 0);
                if (mov == "ENTRADA") sumEntradas += lts;
                else sumSalidas += lts;

                filasAuto.Add(new
                {
                    id = filaId++,
                    fecha = Convert.ToString(m.FechaStr) ?? "",
                    chofer = Convert.ToString(m.Chofer) ?? "",
                    litros = lts,
                    tipoMovimiento = mov,
                    tipoLeche = Convert.ToString(m.TipoLeche) ?? "VACA",
                    diferencias = Convert.ToInt32(m.Diferencias ?? 0),
                    porTipoLeche = Convert.ToString(m.PorTipoLeche) ?? "GENERAL",
                    detalle = Convert.ToString(m.Detalle) ?? ""
                });
            }

            if (filasAuto.Count == 0)
            {
                var sqlRutasFallback = @"
                    SELECT 
                        cr.Id,
                        CONVERT(varchar(10), cr.Fecha, 120) AS FechaStr,
                        ISNULL(u.NombreCompleto, u.Username) AS Chofer,
                        ISNULL(cr.LitrosRecibidosReceptoria, ISNULL(cr.TotalLitrosReceptoria, cr.TotalLitrosFinca)) AS Litros,
                        'ENTRADA' AS TipoMovimiento,
                        'VACA' AS TipoLeche,
                        ISNULL(cr.DiferenciaLitros, 0) AS Diferencias,
                        'GENERAL' AS PorTipoLeche,
                        ISNULL(rl.Nombre, 'Ruta') AS Detalle
                    FROM TB_CONTROL_RUTAS cr
                    LEFT JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                    LEFT JOIN TB_RUTAS_LOGISTICA rl ON cr.RutaLogisticaId = rl.Id
                    WHERE CAST(cr.Fecha AS DATE) = @fecha
                    ORDER BY cr.Id ASC";

                var fallback = (await connection.QueryAsync<dynamic>(sqlRutasFallback, new { fecha = fecha.Date })).ToList();
                foreach (var fb in fallback)
                {
                    int lts = Convert.ToInt32(fb.Litros ?? 0);
                    sumEntradas += lts;
                    filasAuto.Add(new
                    {
                        id = filaId++,
                        fecha = Convert.ToString(fb.FechaStr) ?? "",
                        chofer = Convert.ToString(fb.Chofer) ?? "",
                        litros = lts,
                        tipoMovimiento = "ENTRADA",
                        tipoLeche = Convert.ToString(fb.TipoLeche) ?? "VACA",
                        diferencias = Convert.ToInt32(fb.Diferencias ?? 0),
                        porTipoLeche = Convert.ToString(fb.PorTipoLeche) ?? "GENERAL",
                        detalle = Convert.ToString(fb.Detalle) ?? ""
                    });
                }
            }

            string jsonAuto = System.Text.Json.JsonSerializer.Serialize(filasAuto);
            return (jsonAuto, sumEntradas, sumSalidas, filasAuto.Count);
        }

        public async Task<int> GuardarControlTanquesDiarioAsync(ControlTanquesDiarioDto dto, int userId, string userName, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            bool esAdmin = rol.Equals("ADMIN", StringComparison.OrdinalIgnoreCase) || rol.Equals("ADMINISTRADOR", StringComparison.OrdinalIgnoreCase) || rol.Equals("SUPERADMIN", StringComparison.OrdinalIgnoreCase);

            var existente = await connection.QueryFirstOrDefaultAsync<ControlTanquesDiarioDto>(
                "SELECT * FROM TB_CONTROL_TANQUES_DIARIO WHERE Fecha = @fecha", new { fecha = dto.Fecha.Date });

            if (existente != null && (existente.CierreConfirmado || existente.Fecha.Date < DateTime.UtcNow.Date))
            {
                if (!esAdmin)
                {
                    throw new UnauthorizedAccessException("Este control diario ya está confirmado y cerrado. De allí para atrás solo el Administrador puede modificar datos.");
                }
            }

            int sumIni = dto.Tanque1Inicial + dto.Tanque2Inicial + dto.Tanque3Inicial + dto.Tanque4Inicial + dto.Tanque5Inicial;
            int sumFin = dto.Tanque1Final + dto.Tanque2Final + dto.Tanque3Final + dto.Tanque4Final + dto.Tanque5Final;

            if (!string.IsNullOrWhiteSpace(dto.LecturasTanquesJson))
            {
                try
                {
                    var dict = System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, Dictionary<string, int>>>(dto.LecturasTanquesJson);
                    if (dict != null && dict.Count > 0)
                    {
                        sumIni = dict.Values.Sum(v => v != null && v.TryGetValue("inicial", out var iv) ? iv : 0);
                        sumFin = dict.Values.Sum(v => v != null && v.TryGetValue("final", out var fv) ? fv : 0);
                    }
                }
                catch { }
            }

            // Sincronizar movimientos y totales reales desde TB_ENTREGAS_COMPANIA al guardar
            var (jsonAutoSave, sumEntSave, sumSalSave, countSave) = await ConstruirMovimientosDiariosAsync(connection, dto.Fecha);
            if (countSave > 0 || !dto.CierreConfirmado)
            {
                dto.FilasRecepcionJson = jsonAutoSave;
                dto.TotalEntradasRutasLitros = sumEntSave;
                dto.TotalSalidasPlantasLitros = sumSalSave;
            }

            dto.TotalInicialLitros = sumIni;
            dto.TotalFinalFisicoLitros = sumFin;
            dto.TotalTeoricoLitros = dto.TotalInicialLitros + dto.TotalEntradasRutasLitros - dto.TotalSalidasPlantasLitros;
            dto.DiferenciaMermaLitros = dto.TotalFinalFisicoLitros - dto.TotalTeoricoLitros;

            if (existente == null)
            {
                var sqlInsert = @"
                    INSERT INTO TB_CONTROL_TANQUES_DIARIO (
                        Fecha, Tanque1Inicial, Tanque2Inicial, Tanque3Inicial, Tanque4Inicial, Tanque5Inicial, TotalInicialLitros,
                        AperturaConfirmada, AperturaConfirmadaPorId, AperturaConfirmadaPorNombre, AperturaConfirmadaAt,
                        TotalEntradasRutasLitros, TotalSalidasPlantasLitros,
                        Tanque1Final, Tanque2Final, Tanque3Final, Tanque4Final, Tanque5Final, TotalFinalFisicoLitros,
                        TotalFinalTeoricoLitros, DiferenciaLitros, CierreConfirmado, Estado, FilasRecepcionJson, LecturasTanquesJson, Observaciones,
                        CreatedBy, CreatedAt
                    )
                    VALUES (
                        @Fecha, @Tanque1Inicial, @Tanque2Inicial, @Tanque3Inicial, @Tanque4Inicial, @Tanque5Inicial, @TotalInicialLitros,
                        @AperturaConfirmada, @AperturaConfirmadaPorId, @AperturaConfirmadaPorNombre, @AperturaConfirmadaAt,
                        @TotalEntradasRutasLitros, @TotalSalidasPlantasLitros,
                        @Tanque1Final, @Tanque2Final, @Tanque3Final, @Tanque4Final, @Tanque5Final, @TotalFinalFisicoLitros,
                        @TotalTeoricoLitros, @DiferenciaMermaLitros, @CierreConfirmado, @Estado, @FilasRecepcionJson, @LecturasTanquesJson, @Observaciones,
                        @CreatedBy, GETDATE()
                    );
                    SELECT CAST(SCOPE_IDENTITY() AS INT);";

                return await connection.ExecuteScalarAsync<int>(sqlInsert, new
                {
                    dto.Fecha,
                    dto.Tanque1Inicial,
                    dto.Tanque2Inicial,
                    dto.Tanque3Inicial,
                    dto.Tanque4Inicial,
                    dto.Tanque5Inicial,
                    dto.TotalInicialLitros,
                    dto.AperturaConfirmada,
                    dto.AperturaConfirmadaPorId,
                    dto.AperturaConfirmadaPorNombre,
                    dto.AperturaConfirmadaAt,
                    dto.TotalEntradasRutasLitros,
                    dto.TotalSalidasPlantasLitros,
                    dto.Tanque1Final,
                    dto.Tanque2Final,
                    dto.Tanque3Final,
                    dto.Tanque4Final,
                    dto.Tanque5Final,
                    dto.TotalFinalFisicoLitros,
                    dto.TotalTeoricoLitros,
                    dto.DiferenciaMermaLitros,
                    dto.CierreConfirmado,
                    dto.Estado,
                    dto.FilasRecepcionJson,
                    dto.LecturasTanquesJson,
                    dto.Observaciones,
                    CreatedBy = userId
                });
            }
            else
            {
                var sqlUpdate = @"
                    UPDATE TB_CONTROL_TANQUES_DIARIO
                    SET Tanque1Inicial = @Tanque1Inicial,
                        Tanque2Inicial = @Tanque2Inicial,
                        Tanque3Inicial = @Tanque3Inicial,
                        Tanque4Inicial = @Tanque4Inicial,
                        Tanque5Inicial = @Tanque5Inicial,
                        TotalInicialLitros = @TotalInicialLitros,
                        TotalEntradasRutasLitros = @TotalEntradasRutasLitros,
                        TotalSalidasPlantasLitros = @TotalSalidasPlantasLitros,
                        Tanque1Final = @Tanque1Final,
                        Tanque2Final = @Tanque2Final,
                        Tanque3Final = @Tanque3Final,
                        Tanque4Final = @Tanque4Final,
                        Tanque5Final = @Tanque5Final,
                        TotalFinalFisicoLitros = @TotalFinalFisicoLitros,
                        TotalFinalTeoricoLitros = @TotalTeoricoLitros,
                        DiferenciaLitros = @DiferenciaMermaLitros,
                        FilasRecepcionJson = @FilasRecepcionJson,
                        LecturasTanquesJson = @LecturasTanquesJson,
                        Observaciones = @Observaciones,
                        ModifiedBy = @ModifiedBy,
                        ModifiedAt = GETDATE()
                    WHERE Fecha = @Fecha";

                await connection.ExecuteAsync(sqlUpdate, new
                {
                    dto.Fecha,
                    dto.Tanque1Inicial,
                    dto.Tanque2Inicial,
                    dto.Tanque3Inicial,
                    dto.Tanque4Inicial,
                    dto.Tanque5Inicial,
                    dto.TotalInicialLitros,
                    dto.TotalEntradasRutasLitros,
                    dto.TotalSalidasPlantasLitros,
                    dto.Tanque1Final,
                    dto.Tanque2Final,
                    dto.Tanque3Final,
                    dto.Tanque4Final,
                    dto.Tanque5Final,
                    dto.TotalFinalFisicoLitros,
                    dto.TotalTeoricoLitros,
                    dto.DiferenciaMermaLitros,
                    dto.FilasRecepcionJson,
                    dto.LecturasTanquesJson,
                    dto.Observaciones,
                    ModifiedBy = userId
                });

                return existente.Id;
            }
        }

        public async Task<bool> ConfirmarAperturaTanquesAsync(DateTime fecha, int userId, string userName, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            bool esAdminOSup = rol.Contains("ADMIN", StringComparison.OrdinalIgnoreCase) || rol.Contains("SUPERVISOR", StringComparison.OrdinalIgnoreCase);
            if (!esAdminOSup) throw new UnauthorizedAccessException("Solo un Supervisor o Administrador puede confirmar la apertura del día.");

            var sql = @"
                UPDATE TB_CONTROL_TANQUES_DIARIO
                SET AperturaConfirmada = 1,
                    AperturaConfirmadaPorId = @userId,
                    AperturaConfirmadaPorNombre = @userName,
                    AperturaConfirmadaAt = GETDATE(),
                    ModifiedBy = @userId,
                    ModifiedAt = GETDATE()
                WHERE Fecha = @fecha";

            var rows = await connection.ExecuteAsync(sql, new { fecha = fecha.Date, userId, userName });
            return rows > 0;
        }

        public async Task<bool> ConfirmarCierreTanquesAsync(DateTime fecha, int userId, string userName, string rol)
        {
            using var connection = new SqlConnection(_connectionString);
            bool esAdminOSup = rol.Contains("ADMIN", StringComparison.OrdinalIgnoreCase) || rol.Contains("SUPERVISOR", StringComparison.OrdinalIgnoreCase);
            if (!esAdminOSup) throw new UnauthorizedAccessException("Solo un Supervisor o Administrador puede confirmar el cierre del día.");

            var sql = @"
                UPDATE TB_CONTROL_TANQUES_DIARIO
                SET CierreConfirmado = 1,
                    Estado = 'CONFIRMADO',
                    CierreConfirmadoPorId = @userId,
                    CierreConfirmadoPorNombre = @userName,
                    CierreConfirmadoAt = GETDATE(),
                    ModifiedBy = @userId,
                    ModifiedAt = GETDATE()
                WHERE Fecha = @fecha";

            var rows = await connection.ExecuteAsync(sql, new { fecha = fecha.Date, userId, userName });
            return rows > 0;
        }

        public async Task<IEnumerable<TanqueReceptoriaDto>> ListarTanquesReceptoriaAsync(bool soloActivos = false)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = soloActivos
                ? @"SELECT Id, Nombre, CapacidadLitros, TipoLeche, Orden, Activo, Observaciones
                    FROM TB_TANQUES_RECEPTORIA
                    WHERE Activo = 1
                    ORDER BY Orden ASC, Id ASC"
                : @"SELECT Id, Nombre, CapacidadLitros, TipoLeche, Orden, Activo, Observaciones
                    FROM TB_TANQUES_RECEPTORIA
                    ORDER BY Orden ASC, Id ASC";
            return await connection.QueryAsync<TanqueReceptoriaDto>(sql);
        }

        public async Task<int> CrearTanqueReceptoriaAsync(GuardarTanqueReceptoriaDto dto)
        {
            if (string.IsNullOrWhiteSpace(dto.Nombre))
                throw new ArgumentException("El nombre del tanque es obligatorio.");
            if (dto.CapacidadLitros <= 0)
                throw new ArgumentException("La capacidad en litros debe ser mayor a 0.");

            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                INSERT INTO TB_TANQUES_RECEPTORIA (Nombre, CapacidadLitros, TipoLeche, Orden, Activo, Observaciones, CreatedAt)
                VALUES (@Nombre, @CapacidadLitros, @TipoLeche, @Orden, @Activo, @Observaciones, GETDATE());
                SELECT CAST(SCOPE_IDENTITY() AS INT);";

            return await connection.ExecuteScalarAsync<int>(sql, new
            {
                Nombre = dto.Nombre.Trim(),
                dto.CapacidadLitros,
                TipoLeche = string.IsNullOrWhiteSpace(dto.TipoLeche) ? "VACA" : dto.TipoLeche.Trim().ToUpper(),
                Orden = dto.Orden <= 0 ? 1 : dto.Orden,
                dto.Activo,
                Observaciones = string.IsNullOrWhiteSpace(dto.Observaciones) ? null : dto.Observaciones.Trim()
            });
        }

        public async Task<bool> ActualizarTanqueReceptoriaAsync(int id, GuardarTanqueReceptoriaDto dto)
        {
            if (string.IsNullOrWhiteSpace(dto.Nombre))
                throw new ArgumentException("El nombre del tanque es obligatorio.");
            if (dto.CapacidadLitros <= 0)
                throw new ArgumentException("La capacidad en litros debe ser mayor a 0.");

            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                UPDATE TB_TANQUES_RECEPTORIA
                SET Nombre = @Nombre,
                    CapacidadLitros = @CapacidadLitros,
                    TipoLeche = @TipoLeche,
                    Orden = @Orden,
                    Activo = @Activo,
                    Observaciones = @Observaciones,
                    UpdatedAt = GETDATE()
                WHERE Id = @Id";

            var rows = await connection.ExecuteAsync(sql, new
            {
                Id = id,
                Nombre = dto.Nombre.Trim(),
                dto.CapacidadLitros,
                TipoLeche = string.IsNullOrWhiteSpace(dto.TipoLeche) ? "VACA" : dto.TipoLeche.Trim().ToUpper(),
                Orden = dto.Orden <= 0 ? 1 : dto.Orden,
                dto.Activo,
                Observaciones = string.IsNullOrWhiteSpace(dto.Observaciones) ? null : dto.Observaciones.Trim()
            });
            return rows > 0;
        }

        public async Task<bool> EliminarTanqueReceptoriaAsync(int id)
        {
            using var connection = new SqlConnection(_connectionString);
            var rows = await connection.ExecuteAsync("DELETE FROM TB_TANQUES_RECEPTORIA WHERE Id = @Id", new { Id = id });
            return rows > 0;
        }

        private async Task<ResumenOperativoServiciosDto> ConstruirResumenServiciosAsync(
            SqlConnection connection,
            string whereFincas,
            string whereEntregas,
            int cId,
            List<int> cIds,
            DateTime fInicio,
            DateTime fFin,
            List<dynamic> entregasRaw)
        {
            var res = new ResumenOperativoServiciosDto
            {
                ServicioPropio = new ResumenServicioMetricasDto { TipoServicioId = 1 },
                TransporteTerceros = new ResumenServicioMetricasDto { TipoServicioId = 2 }
            };

            // 1. Recolección en campo por ticket y servicio
            var rutasRaw = (await connection.QueryAsync<dynamic>($@"
                SELECT
                    r.ControlRutaId,
                    r.FincaId,
                    ISNULL(f.TipoServicioId, 1) AS TipoServicioId,
                    ISNULL(r.Litros, 0) AS Litros,
                    CASE
                        WHEN r.ControlRutaId IS NULL
                             OR cr.ProcesoActualId = 4
                             OR UPPER(ISNULL(cr.Estado, '')) IN ('FINALIZADO', 'CUADRADO', 'CERRADO')
                        THEN 1 ELSE 0
                    END AS TicketFinalizado
                FROM TB_RUTAS_RECOLECCION r
                LEFT JOIN TB_FINCAS f ON f.Id = r.FincaId
                LEFT JOIN TB_CONTROL_RUTAS cr ON cr.Id = r.ControlRutaId
                WHERE {whereFincas}", new { cId, cIds, fInicio, fFin })).ToList();

            var fincasRutaSet = new HashSet<int>();
            var fincasTranspSet = new HashSet<int>();
            var ticketFincas = new Dictionary<long, (decimal Ruta, decimal Transp, bool Finalizado)>();
            decimal ltsRutaSinTicket = 0m;
            decimal ltsTranspSinTicket = 0m;

            foreach (var r in rutasRaw)
            {
                int ts = Convert.ToInt32(r.TipoServicioId ?? 1) == 2 ? 2 : 1;
                decimal lts = Convert.ToDecimal(r.Litros ?? 0m);
                int fId = r.FincaId != null ? Convert.ToInt32(r.FincaId) : 0;
                bool fin = Convert.ToInt32(r.TicketFinalizado ?? 0) == 1;

                if (ts == 2)
                {
                    res.TransporteTerceros.LitrosFincas += lts;
                    if (fId > 0) fincasTranspSet.Add(fId);
                }
                else
                {
                    res.ServicioPropio.LitrosFincas += lts;
                    if (fId > 0) fincasRutaSet.Add(fId);
                }

                if (r.ControlRutaId == null)
                {
                    if (ts == 2) ltsTranspSinTicket += lts;
                    else ltsRutaSinTicket += lts;
                    continue;
                }

                long tid = Convert.ToInt64(r.ControlRutaId);
                ticketFincas.TryGetValue(tid, out var cur);
                ticketFincas[tid] = (
                    cur.Ruta + (ts == 1 ? lts : 0m),
                    cur.Transp + (ts == 2 ? lts : 0m),
                    cur.Finalizado || fin
                );
            }
            res.ServicioPropio.FincasCount = fincasRutaSet.Count;
            res.TransporteTerceros.FincasCount = fincasTranspSet.Count;

            // 2. Despachos externos en TB_CONTROL_COMPANIAS (confirmados vs EN VIA) con columnas explícitas
            string whereCC = whereEntregas.Replace("e.", "cc.");
            var ccExternos = (await connection.QueryAsync<dynamic>($@"
                SELECT
                    cc.Id,
                    cc.CompaniaId,
                    cc.ControlRutaId,
                    UPPER(LTRIM(RTRIM(ISNULL(cc.Estado, '')))) AS Estado,
                    UPPER(LTRIM(RTRIM(ISNULL(cc.TipoMovimiento, '')))) AS TipoMovimiento,
                    ISNULL(cc.TipoServicioId, ISNULL(c.TipoServicioId, 1)) AS TipoServicioId,
                    ISNULL(cc.LitrosDespachados, 0) AS LitrosDespachados,
                    ISNULL(cc.LitrosRecibidosCompania, ISNULL(cc.LitrosDespachados, 0)) AS LitrosRecibidos,
                    cc.Observacion
                FROM TB_CONTROL_COMPANIAS cc
                INNER JOIN TB_COMPANIAS c ON c.Id = cc.CompaniaId
                WHERE {whereCC}
                  AND ISNULL(c.EsPrincipal, 0) = 0
                  AND UPPER(ISNULL(c.Nombre, '')) NOT LIKE '%RECEPTOR%'
                  AND UPPER(ISNULL(c.Nombre, '')) NOT LIKE '%PLANTA PRINCIPAL%'",
                new { cId, cIds, fInicio, fFin })).ToList();

            var estadosConfirmados = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "FINALIZADO", "DESPACHO", "ENTREGADO", "CUADRADO", "CERRADO"
            };

            // Silos recibidos por ticket desde entregasRaw (diferenciando explícitamente Servicio 1 vs Servicio 2)
            var silosPorTicket = new Dictionary<long, (decimal Serv1, decimal Serv2, bool TieneSplitExplicito, int Count1, int Count2)>();
            decimal silosManualRuta = 0m, silosManualTransp = 0m;
            int silosManualRutaCount = 0;

            foreach (var e in entregasRaw)
            {
                bool compEsPrincipal = e.CompaniaEsPrincipal != null && Convert.ToBoolean(e.CompaniaEsPrincipal);
                string compNom = (string?)e.CompaniaNombre ?? "";
                string tipoMovE = ((string?)e.EntregaTipoMovimiento ?? "").Trim().ToUpperInvariant();
                bool esSilo = tipoMovE == "ENTRADA_SILO" || BalanceVolumetricoCalculator.EsCompaniaReceptoria(compEsPrincipal, compNom);
                if (!esSilo) continue;

                decimal lts = Convert.ToDecimal(e.Litros ?? 0m);
                int tsE = e.EntregaTipoServicioId != null ? Convert.ToInt32(e.EntregaTipoServicioId) : 1;

                if (e.ControlRutaId == null)
                {
                    if (tsE == 2) silosManualTransp += lts;
                    else { silosManualRuta += lts; silosManualRutaCount++; }
                    continue;
                }

                long tid = Convert.ToInt64(e.ControlRutaId);
                silosPorTicket.TryGetValue(tid, out var cur);
                bool hasExplicitServ2 = cur.TieneSplitExplicito || tsE == 2;
                silosPorTicket[tid] = (
                    cur.Serv1 + (tsE == 1 ? lts : 0m),
                    cur.Serv2 + (tsE == 2 ? lts : 0m),
                    hasExplicitServ2,
                    cur.Count1 + (tsE == 1 ? 1 : 0),
                    cur.Count2 + (tsE == 2 ? 1 : 0)
                );
            }

            var ticketsConEnVia = new HashSet<long>();
            var directPorTicket = new Dictionary<long, (decimal Desp1, decimal Rec1, int Cnt1, decimal Desp2, decimal Rec2, int Cnt2)>();
            var queserasRutaSet = new HashSet<int>();
            decimal siloSalDespRuta = 0m, siloSalRecRuta = 0m, siloSalDespTransp = 0m, siloSalRecTransp = 0m;
            int siloSalCntRuta = 0, siloSalCntTransp = 0;

            foreach (var cc in ccExternos)
            {
                string est = (string)cc.Estado;
                decimal desp = Convert.ToDecimal(cc.LitrosDespachados ?? 0m);
                decimal rec = Convert.ToDecimal(cc.LitrosRecibidos ?? 0m);
                long? tid = cc.ControlRutaId != null ? (long?)Convert.ToInt64(cc.ControlRutaId) : null;
                int compId = Convert.ToInt32(cc.CompaniaId);

                if (!estadosConfirmados.Contains(est))
                {
                    res.DespachosEnViaCount++;
                    res.DespachosEnViaLitros += desp;
                    if (tid.HasValue && tid.Value > 0) ticketsConEnVia.Add(tid.Value);
                    continue;
                }

                res.DespachosConfirmadosCount++;
                res.TotalDespachadoPlantas += desp;
                res.TotalRecibidoPlantas += rec;

                string tipoMov = (string)cc.TipoMovimiento;
                int ts = Convert.ToInt32(cc.TipoServicioId ?? 1) == 2 ? 2 : 1;

                bool esSalidaDeSilo;
                if (tipoMov == "SALIDA_PLANTA") esSalidaDeSilo = true;
                else if (tipoMov == "ENTREGA_DIRECTA") esSalidaDeSilo = false;
                else
                {
                    decimal ltsSilosT = tid.HasValue && silosPorTicket.TryGetValue(tid.Value, out var st) ? (st.Serv1 + st.Serv2) : 0m;
                    decimal ltsFincaT = tid.HasValue && ticketFincas.TryGetValue(tid.Value, out var ft) ? (ft.Ruta + ft.Transp) : 0m;
                    esSalidaDeSilo = BalanceVolumetricoCalculator.EsSalidaDesdeSilo(tid, (string?)cc.Observacion, ltsSilosT, ltsFincaT);
                }

                if (esSalidaDeSilo || !tid.HasValue)
                {
                    res.SalidasSilosDespachado += desp;
                    res.SalidasSilosRecibido += rec;
                    if (ts == 2)
                    {
                        siloSalDespTransp += desp;
                        siloSalRecTransp += rec;
                        siloSalCntTransp++;
                    }
                    else
                    {
                        siloSalDespRuta += desp;
                        siloSalRecRuta += rec;
                        siloSalCntRuta++;
                        queserasRutaSet.Add(compId);
                    }
                }
                else
                {
                    long k = tid.Value;
                    directPorTicket.TryGetValue(k, out var cur);
                    if (ts == 2)
                    {
                        directPorTicket[k] = (cur.Desp1, cur.Rec1, cur.Cnt1, cur.Desp2 + desp, cur.Rec2 + rec, cur.Cnt2 + 1);
                    }
                    else
                    {
                        directPorTicket[k] = (cur.Desp1 + desp, cur.Rec1 + rec, cur.Cnt1 + 1, cur.Desp2, cur.Rec2, cur.Cnt2);
                        queserasRutaSet.Add(compId);
                    }
                }
            }
            res.VariacionPlantas = res.TotalRecibidoPlantas - res.TotalDespachadoPlantas;

            // 3. Consolidar por ticket usando columnas explícitas (sin heurísticas de ganador-se-lleva-todo)
            var todosTickets = new HashSet<long>(ticketFincas.Keys);
            foreach (var k in silosPorTicket.Keys) todosTickets.Add(k);
            foreach (var k in directPorTicket.Keys) todosTickets.Add(k);

            decimal ltsConfRuta = ltsRutaSinTicket;
            decimal ltsConfTransp = ltsTranspSinTicket;
            decimal ltsSilosRuta = silosManualRuta;
            decimal ltsSilosTransp = silosManualTransp;
            int cntSilosRuta = silosManualRutaCount;
            decimal ltsDirRuta = 0m, ltsDirTransp = 0m;
            int cntDirRuta = 0, cntDirTransp = 0;

            foreach (var tid in todosTickets)
            {
                ticketFincas.TryGetValue(tid, out var f);
                silosPorTicket.TryGetValue(tid, out var s);
                directPorTicket.TryGetValue(tid, out var d);

                decimal silosTotal = s.Serv1 + s.Serv2;
                decimal dirTotalDesp = d.Desp1 + d.Desp2;
                bool tieneEntregaConf = silosTotal > 0m || dirTotalDesp > 0m;
                bool bloqueadoEnVia = !tieneEntregaConf && ticketsConEnVia.Contains(tid);

                decimal tSiloRuta = 0m, tSiloTransp = 0m;
                if (s.TieneSplitExplicito)
                {
                    // División explícita guardada en BD (ej. #21511: 2.370 L Serv 1 + 823 L Serv 2)
                    tSiloRuta = s.Serv1;
                    tSiloTransp = s.Serv2;
                }
                else if (f.Ruta > 0m && f.Transp == 0m)
                {
                    tSiloRuta = silosTotal;
                }
                else if (f.Transp > 0m && f.Ruta == 0m)
                {
                    tSiloTransp = silosTotal;
                }
                else if (f.Ruta > 0m && f.Transp > 0m && silosTotal > 0m)
                {
                    // Legacy mixto con 1 sola fila en silos: asignar proporcionalmente al remanente no despachado directo
                    decimal remTransp = Math.Max(0m, f.Transp - d.Desp2);
                    decimal remRuta = Math.Max(0m, f.Ruta - d.Desp1);
                    decimal totalRem = remRuta + remTransp;
                    tSiloTransp = totalRem > 0m ? Math.Round(silosTotal * (remTransp / totalRem), 0) : 0m;
                    tSiloRuta = silosTotal - tSiloTransp;
                }
                else
                {
                    tSiloRuta = silosTotal;
                }

                ltsSilosRuta += tSiloRuta;
                ltsSilosTransp += tSiloTransp;
                if (tSiloRuta > 0m) cntSilosRuta += (s.Count1 > 0 ? s.Count1 : 1);

                ltsDirRuta += d.Rec1;
                ltsDirTransp += d.Rec2;
                cntDirRuta += d.Cnt1;
                cntDirTransp += d.Cnt2;

                if (f.Finalizado && !bloqueadoEnVia)
                {
                    ltsConfRuta += f.Ruta;
                    ltsConfTransp += f.Transp;
                }
                else if (tieneEntregaConf)
                {
                    // Confirmación parcial por pierna (ej. #21505: Colona confirmado, Receptoría aún pendiente)
                    decimal remTransp = Math.Max(0m, f.Transp - d.Desp2);
                    decimal remRuta = Math.Max(0m, f.Ruta - d.Desp1);
                    ltsConfTransp += Math.Min(f.Transp, d.Desp2 + (tSiloTransp > 0m ? remTransp : 0m));
                    ltsConfRuta += Math.Min(f.Ruta, d.Desp1 + (tSiloRuta > 0m ? remRuta : 0m));
                }
            }

            // Completar DTO Servicio Propio (1)
            res.ServicioPropio.LitrosConfirmados = ltsConfRuta;
            res.ServicioPropio.LitrosPendientes = Math.Max(0m, res.ServicioPropio.LitrosFincas - ltsConfRuta);
            res.ServicioPropio.EntradasSilos = ltsSilosRuta;
            res.ServicioPropio.DescargasSilosCount = cntSilosRuta;
            res.ServicioPropio.EntregasDirectas = ltsDirRuta;
            res.ServicioPropio.PlantasDirectasCount = cntDirRuta;
            res.ServicioPropio.DespachadoRecibidoTotal = siloSalRecRuta + ltsDirRuta;
            res.ServicioPropio.DespachosCount = siloSalCntRuta + cntDirRuta;
            res.ServicioPropio.QueserasCount = queserasRutaSet.Count;
            res.ServicioPropio.DiferenciaLitros = ltsConfRuta > 0m ? (ltsSilosRuta + ltsDirRuta - ltsConfRuta) : 0m;
            res.ServicioPropio.MermaPct = ltsConfRuta > 0m ? Math.Round((Math.Abs(res.ServicioPropio.DiferenciaLitros) / ltsConfRuta) * 100m, 2) : 0m;

            // Completar DTO Transporte de Terceros (2)
            res.TransporteTerceros.LitrosConfirmados = ltsConfTransp;
            res.TransporteTerceros.LitrosPendientes = Math.Max(0m, res.TransporteTerceros.LitrosFincas - ltsConfTransp);
            res.TransporteTerceros.EntradasSilos = ltsSilosTransp;
            res.TransporteTerceros.EntregasDirectas = ltsDirTransp;
            res.TransporteTerceros.PlantasDirectasCount = cntDirTransp;
            res.TransporteTerceros.DespachadoRecibidoTotal = siloSalRecTransp + ltsDirTransp;
            res.TransporteTerceros.DespachosCount = siloSalCntTransp + cntDirTransp;
            res.TransporteTerceros.DiferenciaLitros = ltsConfTransp > 0m ? (ltsDirTransp + ltsSilosTransp - ltsConfTransp) : 0m;
            res.TransporteTerceros.MermaPct = ltsConfTransp > 0m ? Math.Round((Math.Abs(res.TransporteTerceros.DiferenciaLitros) / ltsConfTransp) * 100m, 2) : 0m;

            return res;
        }
    }
}
