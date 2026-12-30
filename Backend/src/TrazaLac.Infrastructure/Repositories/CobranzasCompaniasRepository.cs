using System;
using System.Collections.Concurrent;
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
    public interface ICobranzasCompaniasRepository
    {
        Task<IEnumerable<dynamic>> ObtenerAbonosCompaniasAsync(int? companiaId = null);
        Task<int> CrearAbonoCompaniaAsync(GuardarAbonoCompaniaDto dto, int? usuarioId = null);
        Task<bool> ActualizarAbonoCompaniaAsync(int id, GuardarAbonoCompaniaDto dto);
        Task<bool> EliminarAbonoCompaniaAsync(int id);
        Task<IEnumerable<dynamic>> ObtenerResumenCobranzasCompaniasAsync();
        Task<IEnumerable<dynamic>> ObtenerResumenCobranzasPorSemanaAsync(int? companiaId = null, int? cicloId = null);
        Task<int> CrearDeudaViejaCompaniaAsync(GuardarDeudaViejaCompaniaDto dto, int? usuarioId = null);
        Task<bool> ActualizarDeudaViejaCompaniaAsync(int id, GuardarDeudaViejaCompaniaDto dto);
        Task<bool> EliminarDeudaViejaCompaniaAsync(int id);
        Task<IEnumerable<dynamic>> ObtenerDespachosSemanaCompaniaAsync(int companiaId, int cicloId);
        Task<bool> ActualizarPreciosDespachosSemanaAsync(ActualizarPreciosDespachosSemanaDto dto);
    }

    /// <summary>
    /// Módulo profundo dedicado a Cobranzas, Abonos, Precios por Envío y Deudas Viejas de Compañías.
    /// Consume <see cref="CalendarioYPreciosCompaniaCalculator"/> como única fuente de verdad para
    /// DiaAperturaSemana y Precio Efectivo por Tipo de Leche.
    /// </summary>
    public class CobranzasCompaniasRepository : ICobranzasCompaniasRepository
    {
        private readonly string _connectionString;
        private static readonly ConcurrentDictionary<string, bool> _ensuredAbonosSchema = new();

        public CobranzasCompaniasRepository(IConfiguration configuration, TrazaLac.Core.Interfaces.ITenantService? tenantService = null)
        {
            _connectionString = tenantService?.GetConnectionString()
                ?? configuration.GetConnectionString("DefaultConnection")
                ?? configuration.GetConnectionString("BD_TRANSPORTE")
                ?? "Server=localhost;Database=BD_TRANSPORTE;Trusted_Connection=True;TrustServerCertificate=True;";
        }

        private static async Task EnsureAbonosCompaniasSchemaAsync(SqlConnection connection)
        {
            var dbKey = connection.Database ?? "default";
            if (_ensuredAbonosSchema.ContainsKey(dbKey)) return;
            const string ddl = @"
                IF OBJECT_ID('dbo.TB_ABONOS_COMPANIAS', 'U') IS NULL
                BEGIN
                    CREATE TABLE dbo.TB_ABONOS_COMPANIAS (
                        Id INT IDENTITY(1,1) PRIMARY KEY,
                        CompaniaId INT NOT NULL,
                        CicloId INT NULL,
                        Fecha DATETIME NOT NULL DEFAULT GETDATE(),
                        MontoUSD DECIMAL(18,2) NOT NULL,
                        MontoBs DECIMAL(18,2) NULL DEFAULT 0,
                        TasaBcv DECIMAL(18,4) NULL DEFAULT 1,
                        ReferenciaBancaria NVARCHAR(120) NULL,
                        BancoId INT NULL,
                        ControlCompaniaId BIGINT NULL,
                        FechaLecheAbonada DATE NULL,
                        LitrosAbonados INT NULL DEFAULT 0,
                        Observaciones NVARCHAR(500) NULL,
                        TipoPago NVARCHAR(50) NULL DEFAULT 'TRANSFERENCIA',
                        CreatedBy INT NULL,
                        CreatedAt DATETIME NOT NULL DEFAULT GETDATE()
                    );
                END
                ELSE IF COL_LENGTH('dbo.TB_ABONOS_COMPANIAS', 'CicloId') IS NULL
                BEGIN
                    ALTER TABLE dbo.TB_ABONOS_COMPANIAS ADD CicloId INT NULL;
                END
                IF COL_LENGTH('dbo.TB_CONTROL_COMPANIAS', 'PrecioLitroUSD') IS NULL
                BEGIN
                    ALTER TABLE dbo.TB_CONTROL_COMPANIAS ADD PrecioLitroUSD DECIMAL(18,4) NULL;
                END
                IF COL_LENGTH('dbo.TB_ABONOS_COMPANIAS', 'DeudaViejaId') IS NULL
                BEGIN
                    ALTER TABLE dbo.TB_ABONOS_COMPANIAS ADD DeudaViejaId INT NULL;
                END
                IF OBJECT_ID('dbo.TB_DEUDAS_VIEJAS_COMPANIAS', 'U') IS NULL
                BEGIN
                    CREATE TABLE dbo.TB_DEUDAS_VIEJAS_COMPANIAS (
                        Id INT IDENTITY(1,1) PRIMARY KEY,
                        CompaniaId INT NOT NULL,
                        Fecha DATE NOT NULL DEFAULT CAST(GETDATE() AS DATE),
                        Concepto NVARCHAR(200) NOT NULL DEFAULT 'Deuda Anterior',
                        MontoUSD DECIMAL(18,2) NOT NULL,
                        MontoBs DECIMAL(18,2) NOT NULL DEFAULT 0,
                        TasaBcv DECIMAL(18,4) NOT NULL DEFAULT 0,
                        Litros DECIMAL(18,2) NULL,
                        Observaciones NVARCHAR(500) NULL,
                        CreatedBy INT NULL,
                        CreatedAt DATETIME NOT NULL DEFAULT GETDATE(),
                        IsDeleted BIT NOT NULL DEFAULT 0
                    );
                END";
            await connection.ExecuteAsync(ddl);
            _ensuredAbonosSchema[dbKey] = true;
        }

        private static List<dynamic> AplicarSemanaPersonalizada(IEnumerable<dynamic> rows)
        {
            var list = rows.ToList();
            foreach (var row in list)
            {
                if (row is IDictionary<string, object> dict)
                {
                    var diaAp = dict.TryGetValue("DiaAperturaSemana", out var dObj) ? dObj?.ToString() : null;
                    var offset = CalendarioYPreciosCompaniaCalculator.CalcularOffsetDiasSemana(diaAp);
                    if (offset != 0)
                    {
                        DateTime? fIni = dict.TryGetValue("FechaInicio", out var iniObj) && iniObj is DateTime dtIni ? dtIni : null;
                        DateTime? fFin = dict.TryGetValue("FechaFin", out var finObj) && finObj is DateTime dtFin ? dtFin : null;
                        var codBase = dict.TryGetValue("SemanaCodigo", out var codObj) ? codObj?.ToString() : null;
                        dict["SemanaCodigo"] = CalendarioYPreciosCompaniaCalculator.FormatearSemanaCodigoCompania(codBase, fIni, fFin, offset);
                    }
                }
            }
            return list;
        }

        public async Task<IEnumerable<dynamic>> ObtenerAbonosCompaniasAsync(int? companiaId = null)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureAbonosCompaniasSchemaAsync(connection);
            var sql = $@"
                SELECT 
                    a.Id,
                    a.CompaniaId,
                    c.Nombre AS CompaniaNombre,
                    ISNULL(c.DiaAperturaSemana, 'Martes') AS DiaAperturaSemana,
                    ISNULL(c.DiaCierreSemana, 'Lunes') AS DiaCierreSemana,
                    a.CicloId,
                    a.DeudaViejaId,
                    CASE WHEN dv.Id IS NOT NULL THEN CONCAT('Deuda Vieja: ', dv.Concepto) ELSE cic.Codigo END AS SemanaCodigo,
                    DATEADD(DAY, compOffset.DiasOffset, cic.FechaInicio) AS FechaInicio,
                    DATEADD(DAY, compOffset.DiasOffset, cic.FechaFin) AS FechaFin,
                    a.Fecha,
                    a.MontoUSD,
                    a.MontoBs,
                    a.TasaBcv,
                    a.ReferenciaBancaria,
                    a.BancoId,
                    b.Nombre AS BancoNombre,
                    a.ControlCompaniaId,
                    a.FechaLecheAbonada,
                    a.LitrosAbonados,
                    a.Observaciones,
                    a.TipoPago,
                    a.CreatedAt
                FROM TB_ABONOS_COMPANIAS a
                INNER JOIN TB_COMPANIAS c ON a.CompaniaId = c.Id
                {CalendarioYPreciosCompaniaCalculator.SqlCrossApplyOffsetSemana("c")}
                LEFT JOIN TB_CICLOS_OPERATIVOS cic ON a.CicloId = cic.Id
                LEFT JOIN TB_DEUDAS_VIEJAS_COMPANIAS dv ON a.DeudaViejaId = dv.Id
                LEFT JOIN TB_BANCOS b ON a.BancoId = b.Id
                WHERE (@companiaId IS NULL OR a.CompaniaId = @companiaId)
                ORDER BY a.Fecha DESC, a.Id DESC";
            var rows = await connection.QueryAsync(sql, new { companiaId });
            return AplicarSemanaPersonalizada(rows);
        }

        public async Task<int> CrearAbonoCompaniaAsync(GuardarAbonoCompaniaDto dto, int? usuarioId = null)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureAbonosCompaniasSchemaAsync(connection);

            var items = (dto.DistribucionSemanas != null && dto.DistribucionSemanas.Any(x => x.MontoUSD > 0))
                ? dto.DistribucionSemanas.Where(x => x.MontoUSD > 0).ToList()
                : new List<AbonoSemanaItemDto> { new AbonoSemanaItemDto { CicloId = dto.CicloId ?? 0, MontoUSD = dto.MontoUSD } };

            decimal totalUsdItems = items.Sum(x => x.MontoUSD);
            decimal tasa = dto.TasaBcv.HasValue && dto.TasaBcv.Value > 0 ? dto.TasaBcv.Value : 1m;
            decimal totalBs = dto.MontoBs.HasValue && dto.MontoBs.Value > 0 ? dto.MontoBs.Value : Math.Round(totalUsdItems * tasa, 2);

            const string sql = @"
                INSERT INTO TB_ABONOS_COMPANIAS (
                    CompaniaId, CicloId, DeudaViejaId, Fecha, MontoUSD, MontoBs, TasaBcv, 
                    ReferenciaBancaria, BancoId, ControlCompaniaId, 
                    FechaLecheAbonada, LitrosAbonados, Observaciones, 
                    TipoPago, CreatedBy, CreatedAt
                )
                VALUES (
                    @CompaniaId, @CicloId, @DeudaViejaId, @Fecha, @MontoUSD, @MontoBs, @TasaBcv,
                    @ReferenciaBancaria, @BancoId, @ControlCompaniaId,
                    @FechaLecheAbonada, @LitrosAbonados, @Observaciones,
                    @TipoPago, @CreatedBy, GETDATE()
                );
                SELECT CAST(SCOPE_IDENTITY() AS INT);";

            int primerId = 0;
            foreach (var it in items)
            {
                decimal proporcion = totalUsdItems > 0 ? (it.MontoUSD / totalUsdItems) : 1m;
                decimal montoBsItem = Math.Round(totalBs * proporcion, 2);
                int? dvId = dto.DeudaViejaId.HasValue && dto.DeudaViejaId.Value > 0 ? dto.DeudaViejaId.Value : (int?)null;
                int? cId = dvId.HasValue
                    ? (int?)null
                    : (it.CicloId > 0 ? it.CicloId : (dto.CicloId.HasValue && dto.CicloId.Value > 0 ? dto.CicloId.Value : (int?)null));

                int newId = await connection.ExecuteScalarAsync<int>(sql, new
                {
                    CompaniaId = dto.CompaniaId,
                    CicloId = cId,
                    DeudaViejaId = dvId,
                    Fecha = dto.Fecha ?? DateTime.UtcNow,
                    MontoUSD = it.MontoUSD,
                    MontoBs = montoBsItem,
                    TasaBcv = tasa,
                    ReferenciaBancaria = dto.ReferenciaBancaria,
                    BancoId = dto.BancoId,
                    ControlCompaniaId = dto.ControlCompaniaId,
                    FechaLecheAbonada = dto.FechaLecheAbonada,
                    LitrosAbonados = dto.LitrosAbonados ?? 0,
                    Observaciones = dto.Observaciones,
                    TipoPago = dto.TipoPago ?? "TRANSFERENCIA",
                    CreatedBy = usuarioId
                });
                if (primerId == 0) primerId = newId;
            }
            return primerId;
        }

        public async Task<bool> ActualizarAbonoCompaniaAsync(int id, GuardarAbonoCompaniaDto dto)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureAbonosCompaniasSchemaAsync(connection);

            decimal tasa = dto.TasaBcv.HasValue && dto.TasaBcv.Value > 0 ? dto.TasaBcv.Value : 1m;
            decimal montoBs = dto.MontoBs.HasValue && dto.MontoBs.Value > 0
                ? dto.MontoBs.Value
                : Math.Round(dto.MontoUSD * tasa, 2);

            const string sql = @"
                UPDATE TB_ABONOS_COMPANIAS
                SET Fecha = ISNULL(@Fecha, Fecha),
                    MontoUSD = @MontoUSD,
                    MontoBs = @MontoBs,
                    TasaBcv = @TasaBcv,
                    TipoPago = ISNULL(@TipoPago, TipoPago),
                    BancoId = @BancoId,
                    ReferenciaBancaria = @ReferenciaBancaria,
                    Observaciones = @Observaciones
                WHERE Id = @Id;";

            var rows = await connection.ExecuteAsync(sql, new
            {
                Id = id,
                Fecha = dto.Fecha,
                MontoUSD = dto.MontoUSD,
                MontoBs = montoBs,
                TasaBcv = tasa,
                TipoPago = string.IsNullOrWhiteSpace(dto.TipoPago) ? null : dto.TipoPago.Trim(),
                BancoId = dto.BancoId.HasValue && dto.BancoId.Value > 0 ? dto.BancoId : (int?)null,
                ReferenciaBancaria = string.IsNullOrWhiteSpace(dto.ReferenciaBancaria) ? null : dto.ReferenciaBancaria.Trim(),
                Observaciones = string.IsNullOrWhiteSpace(dto.Observaciones) ? null : dto.Observaciones.Trim(),
            });
            return rows > 0;
        }

        public async Task<bool> EliminarAbonoCompaniaAsync(int id)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureAbonosCompaniasSchemaAsync(connection);
            var rows = await connection.ExecuteAsync("DELETE FROM TB_ABONOS_COMPANIAS WHERE Id = @id", new { id });
            return rows > 0;
        }

        public async Task<IEnumerable<dynamic>> ObtenerResumenCobranzasCompaniasAsync()
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureAbonosCompaniasSchemaAsync(connection);
            var exprPrecio = CalendarioYPreciosCompaniaCalculator.SqlExprPrecioEfectivoUSD("cc", "c2");
            var sql = $@"
                SELECT 
                    c.Id AS CompaniaId,
                    c.Nombre AS CompaniaNombre,
                    ISNULL(c.PrecioCompraLitroUSD, 0) AS PrecioLitroUSD,
                    ISNULL(desp.TotalLitrosDespachados, 0) AS TotalLitrosDespachados,
                    ISNULL(desp.TotalFacturadoUSD, 0) AS TotalFacturadoUSD,
                    ISNULL(abo.TotalAbonadoUSD, 0) AS TotalAbonadoUSD,
                    (ISNULL(desp.TotalFacturadoUSD, 0) - ISNULL(abo.TotalAbonadoUSD, 0)) AS SaldoPendienteUSD,
                    abo.UltimoAbonoFecha,
                    desp.UltimoDespachoFecha
                FROM TB_COMPANIAS c
                LEFT JOIN (
                    SELECT 
                        cc.CompaniaId,
                        SUM(ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados)) AS TotalLitrosDespachados,
                        SUM(ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados) * ({exprPrecio})) AS TotalFacturadoUSD,
                        MAX(cc.Fecha) AS UltimoDespachoFecha
                    FROM TB_CONTROL_COMPANIAS cc
                    INNER JOIN TB_COMPANIAS c2 ON cc.CompaniaId = c2.Id
                    GROUP BY cc.CompaniaId
                ) desp ON c.Id = desp.CompaniaId
                LEFT JOIN (
                    SELECT 
                        CompaniaId,
                        SUM(MontoUSD) AS TotalAbonadoUSD,
                        MAX(Fecha) AS UltimoAbonoFecha
                    FROM TB_ABONOS_COMPANIAS
                    GROUP BY CompaniaId
                ) abo ON c.Id = abo.CompaniaId
                WHERE c.IsDeleted = 0
                  AND ISNULL(c.EsPrincipal, 0) = 0
                ORDER BY c.Nombre ASC";
            return await connection.QueryAsync(sql);
        }

        public async Task<IEnumerable<dynamic>> ObtenerResumenCobranzasPorSemanaAsync(int? companiaId = null, int? cicloId = null)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureAbonosCompaniasSchemaAsync(connection);
            var exprPrecio = CalendarioYPreciosCompaniaCalculator.SqlExprPrecioEfectivoUSD("cc", "c");
            var sqlOffset = CalendarioYPreciosCompaniaCalculator.SqlCrossApplyOffsetSemana("c");
            var sql = $@"
                WITH DespachosSem AS (
                    SELECT 
                        cc.CompaniaId,
                        COALESCE(cicFecha.Id, NULLIF(cc.CicloId, 0), 0) AS CicloId,
                        SUM(cc.LitrosDespachados) AS LitrosDespachados,
                        SUM(ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados)) AS LitrosRecibidos,
                        SUM(CASE WHEN UPPER(ISNULL(cc.TipoLeche, 'VACA')) NOT IN ('BUFALA', 'ACIDA') THEN ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados) ELSE 0 END) AS LitrosVaca,
                        SUM(CASE WHEN UPPER(ISNULL(cc.TipoLeche, 'VACA')) = 'BUFALA' THEN ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados) ELSE 0 END) AS LitrosBufala,
                        SUM(CASE WHEN UPPER(ISNULL(cc.TipoLeche, 'VACA')) = 'ACIDA' THEN ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados) ELSE 0 END) AS LitrosAcida,
                        SUM(ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados) * ({exprPrecio})) AS TotalFacturadoUSD,
                        COUNT(*) AS CantidadDespachos
                    FROM TB_CONTROL_COMPANIAS cc
                    INNER JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                    {sqlOffset}
                    OUTER APPLY (
                        SELECT TOP 1 cicF.Id
                        FROM TB_CICLOS_OPERATIVOS cicF
                        WHERE CAST(cc.Fecha AS DATE) BETWEEN DATEADD(DAY, compOffset.DiasOffset, cicF.FechaInicio) AND DATEADD(DAY, compOffset.DiasOffset, cicF.FechaFin)
                        ORDER BY cicF.Id DESC
                    ) cicFecha
                    WHERE c.IsDeleted = 0
                      AND ISNULL(c.EsPrincipal, 0) = 0
                      AND (@companiaId IS NULL OR cc.CompaniaId = @companiaId)
                      AND (@cicloId IS NULL OR COALESCE(cicFecha.Id, NULLIF(cc.CicloId, 0), 0) = @cicloId)
                    GROUP BY cc.CompaniaId, COALESCE(cicFecha.Id, NULLIF(cc.CicloId, 0), 0)
                ),
                AbonosSem AS (
                    SELECT 
                        a.CompaniaId,
                        ISNULL(a.CicloId, 0) AS CicloId,
                        SUM(a.MontoUSD) AS TotalAbonadoUSD,
                        MAX(a.Fecha) AS UltimoAbonoFecha
                    FROM TB_ABONOS_COMPANIAS a
                    WHERE a.DeudaViejaId IS NULL
                      AND (@companiaId IS NULL OR a.CompaniaId = @companiaId)
                      AND (@cicloId IS NULL OR a.CicloId = @cicloId)
                    GROUP BY a.CompaniaId, ISNULL(a.CicloId, 0)
                ),
                Pares AS (
                    SELECT CompaniaId, CicloId FROM DespachosSem
                    UNION
                    SELECT CompaniaId, CicloId FROM AbonosSem
                )
                SELECT 
                    p.CompaniaId,
                    c.Nombre AS CompaniaNombre,
                    ISNULL(c.DiaAperturaSemana, 'Martes') AS DiaAperturaSemana,
                    ISNULL(c.DiaCierreSemana, 'Lunes') AS DiaCierreSemana,
                    ISNULL(c.PrecioCompraLitroUSD, 0) AS PrecioLitroUSD,
                    ISNULL(c.PrecioBufalaLitroUSD, 0) AS PrecioBufalaLitroUSD,
                    ISNULL(c.PrecioAcidaLitroUSD, 0) AS PrecioAcidaLitroUSD,
                    p.CicloId,
                    ISNULL(cic.Codigo, 'Sin Semana') AS SemanaCodigo,
                    DATEADD(DAY, compOffset.DiasOffset, cic.FechaInicio) AS FechaInicio,
                    DATEADD(DAY, compOffset.DiasOffset, cic.FechaFin) AS FechaFin,
                    ISNULL(d.LitrosDespachados, 0) AS LitrosDespachados,
                    ISNULL(d.LitrosRecibidos, 0) AS LitrosRecibidos,
                    ISNULL(d.LitrosVaca, 0) AS LitrosVaca,
                    ISNULL(d.LitrosBufala, 0) AS LitrosBufala,
                    ISNULL(d.LitrosAcida, 0) AS LitrosAcida,
                    ISNULL(d.CantidadDespachos, 0) AS CantidadDespachos,
                    ISNULL(d.TotalFacturadoUSD, 0) AS TotalFacturadoUSD,
                    ISNULL(a.TotalAbonadoUSD, 0) AS TotalAbonadoUSD,
                    (ISNULL(d.TotalFacturadoUSD, 0) - ISNULL(a.TotalAbonadoUSD, 0)) AS SaldoPendienteUSD,
                    a.UltimoAbonoFecha
                FROM Pares p
                INNER JOIN TB_COMPANIAS c ON p.CompaniaId = c.Id
                {sqlOffset}
                LEFT JOIN TB_CICLOS_OPERATIVOS cic ON p.CicloId = cic.Id
                LEFT JOIN DespachosSem d ON p.CompaniaId = d.CompaniaId AND p.CicloId = d.CicloId
                LEFT JOIN AbonosSem a ON p.CompaniaId = a.CompaniaId AND p.CicloId = a.CicloId
                WHERE ISNULL(c.EsPrincipal, 0) = 0
                ORDER BY p.CicloId DESC, c.Nombre ASC";
            var rows = await connection.QueryAsync(sql, new { companiaId, cicloId });
            var resultado = AplicarSemanaPersonalizada(rows).ToList();

            if (!cicloId.HasValue || cicloId.Value <= 0)
            {
                const string sqlDeudasViejas = @"
                    SELECT
                        dv.CompaniaId,
                        c.Nombre AS CompaniaNombre,
                        ISNULL(c.DiaAperturaSemana, 'Martes') AS DiaAperturaSemana,
                        ISNULL(c.DiaCierreSemana, 'Lunes') AS DiaCierreSemana,
                        ISNULL(c.PrecioCompraLitroUSD, 0) AS PrecioLitroUSD,
                        ISNULL(c.PrecioBufalaLitroUSD, 0) AS PrecioBufalaLitroUSD,
                        ISNULL(c.PrecioAcidaLitroUSD, 0) AS PrecioAcidaLitroUSD,
                        CAST(0 AS INT) AS CicloId,
                        CAST(1 AS BIT) AS EsDeudaVieja,
                        dv.Id AS DeudaViejaId,
                        dv.Fecha AS FechaDeudaVieja,
                        dv.Concepto AS SemanaCodigo,
                        dv.Concepto AS ConceptoDeudaVieja,
                        dv.MontoBs AS MontoBsDeudaVieja,
                        dv.TasaBcv AS TasaBcvDeudaVieja,
                        dv.Observaciones AS ObservacionesDeudaVieja,
                        dv.Fecha AS FechaInicio,
                        dv.Fecha AS FechaFin,
                        ISNULL(dv.Litros, 0) AS LitrosDespachados,
                        ISNULL(dv.Litros, 0) AS LitrosRecibidos,
                        ISNULL(dv.Litros, 0) AS LitrosVaca,
                        CAST(0 AS DECIMAL(18,2)) AS LitrosBufala,
                        CAST(0 AS DECIMAL(18,2)) AS LitrosAcida,
                        CAST(0 AS INT) AS CantidadDespachos,
                        dv.MontoUSD AS TotalFacturadoUSD,
                        ISNULL(ab.TotalAbonadoUSD, 0) AS TotalAbonadoUSD,
                        (dv.MontoUSD - ISNULL(ab.TotalAbonadoUSD, 0)) AS SaldoPendienteUSD,
                        ab.UltimoAbonoFecha
                    FROM TB_DEUDAS_VIEJAS_COMPANIAS dv
                    INNER JOIN TB_COMPANIAS c ON dv.CompaniaId = c.Id
                    LEFT JOIN (
                        SELECT DeudaViejaId, SUM(MontoUSD) AS TotalAbonadoUSD, MAX(Fecha) AS UltimoAbonoFecha
                        FROM TB_ABONOS_COMPANIAS
                        WHERE DeudaViejaId IS NOT NULL
                        GROUP BY DeudaViejaId
                    ) ab ON ab.DeudaViejaId = dv.Id
                    WHERE dv.IsDeleted = 0
                      AND c.IsDeleted = 0
                      AND ISNULL(c.EsPrincipal, 0) = 0
                      AND (@companiaId IS NULL OR dv.CompaniaId = @companiaId)
                    ORDER BY dv.Fecha DESC, dv.Id DESC";

                var viejas = await connection.QueryAsync(sqlDeudasViejas, new { companiaId });
                resultado.AddRange(viejas);
            }

            return resultado;
        }

        public async Task<int> CrearDeudaViejaCompaniaAsync(GuardarDeudaViejaCompaniaDto dto, int? usuarioId = null)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureAbonosCompaniasSchemaAsync(connection);

            decimal tasa = dto.TasaBcv.HasValue && dto.TasaBcv.Value > 0 ? dto.TasaBcv.Value : 0m;
            decimal montoBs = dto.MontoBs.HasValue && dto.MontoBs.Value > 0
                ? dto.MontoBs.Value
                : (tasa > 0 ? Math.Round(dto.MontoUSD * tasa, 2) : 0m);

            const string sql = @"
                INSERT INTO TB_DEUDAS_VIEJAS_COMPANIAS (
                    CompaniaId, Fecha, Concepto, MontoUSD, MontoBs, TasaBcv, Litros, Observaciones, CreatedBy, CreatedAt, IsDeleted
                )
                VALUES (
                    @CompaniaId, @Fecha, @Concepto, @MontoUSD, @MontoBs, @TasaBcv, @Litros, @Observaciones, @CreatedBy, GETDATE(), 0
                );
                SELECT CAST(SCOPE_IDENTITY() AS INT);";

            return await connection.ExecuteScalarAsync<int>(sql, new
            {
                dto.CompaniaId,
                Fecha = (dto.Fecha ?? DateTime.UtcNow).Date,
                Concepto = string.IsNullOrWhiteSpace(dto.Concepto) ? "Deuda Anterior" : dto.Concepto.Trim(),
                dto.MontoUSD,
                MontoBs = montoBs,
                TasaBcv = tasa,
                Litros = dto.Litros.HasValue && dto.Litros.Value > 0 ? dto.Litros.Value : (decimal?)null,
                Observaciones = string.IsNullOrWhiteSpace(dto.Observaciones) ? null : dto.Observaciones.Trim(),
                CreatedBy = usuarioId
            });
        }

        public async Task<bool> ActualizarDeudaViejaCompaniaAsync(int id, GuardarDeudaViejaCompaniaDto dto)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureAbonosCompaniasSchemaAsync(connection);

            decimal tasa = dto.TasaBcv.HasValue && dto.TasaBcv.Value > 0 ? dto.TasaBcv.Value : 0m;
            decimal montoBs = dto.MontoBs.HasValue && dto.MontoBs.Value > 0
                ? dto.MontoBs.Value
                : (tasa > 0 ? Math.Round(dto.MontoUSD * tasa, 2) : 0m);

            const string sql = @"
                UPDATE TB_DEUDAS_VIEJAS_COMPANIAS
                SET Fecha = ISNULL(@Fecha, Fecha),
                    Concepto = ISNULL(NULLIF(@Concepto, ''), Concepto),
                    MontoUSD = @MontoUSD,
                    MontoBs = @MontoBs,
                    TasaBcv = @TasaBcv,
                    Litros = @Litros,
                    Observaciones = @Observaciones
                WHERE Id = @Id AND IsDeleted = 0;";

            var rows = await connection.ExecuteAsync(sql, new
            {
                Id = id,
                Fecha = dto.Fecha?.Date,
                Concepto = dto.Concepto?.Trim(),
                dto.MontoUSD,
                MontoBs = montoBs,
                TasaBcv = tasa,
                Litros = dto.Litros.HasValue && dto.Litros.Value > 0 ? dto.Litros.Value : (decimal?)null,
                Observaciones = string.IsNullOrWhiteSpace(dto.Observaciones) ? null : dto.Observaciones.Trim()
            });
            return rows > 0;
        }

        public async Task<bool> EliminarDeudaViejaCompaniaAsync(int id)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureAbonosCompaniasSchemaAsync(connection);

            await connection.ExecuteAsync("DELETE FROM TB_ABONOS_COMPANIAS WHERE DeudaViejaId = @id", new { id });
            var rows = await connection.ExecuteAsync("UPDATE TB_DEUDAS_VIEJAS_COMPANIAS SET IsDeleted = 1 WHERE Id = @id", new { id });
            return rows > 0;
        }

        public async Task<IEnumerable<dynamic>> ObtenerDespachosSemanaCompaniaAsync(int companiaId, int cicloId)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureAbonosCompaniasSchemaAsync(connection);
            var exprPrecio = CalendarioYPreciosCompaniaCalculator.SqlExprPrecioEfectivoUSD("cc", "c");
            var sqlOffset = CalendarioYPreciosCompaniaCalculator.SqlCrossApplyOffsetSemana("c");
            var sql = $@"
                SELECT 
                    cc.Id,
                    cc.Fecha,
                    UPPER(ISNULL(cc.TipoLeche, 'VACA')) AS TipoLeche,
                    cc.LitrosDespachados,
                    ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados) AS LitrosRecibidos,
                    ({exprPrecio}) AS PrecioLitroUSD,
                    (ISNULL(cc.LitrosRecibidosCompania, cc.LitrosDespachados) * ({exprPrecio})) AS MontoUSD,
                    cc.Observacion
                FROM TB_CONTROL_COMPANIAS cc
                INNER JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                {sqlOffset}
                OUTER APPLY (
                    SELECT TOP 1 cicF.Id
                    FROM TB_CICLOS_OPERATIVOS cicF
                    WHERE CAST(cc.Fecha AS DATE) BETWEEN DATEADD(DAY, compOffset.DiasOffset, cicF.FechaInicio) AND DATEADD(DAY, compOffset.DiasOffset, cicF.FechaFin)
                    ORDER BY cicF.Id DESC
                ) cicFecha
                WHERE cc.CompaniaId = @companiaId
                  AND COALESCE(cicFecha.Id, NULLIF(cc.CicloId, 0), 0) = @cicloId
                ORDER BY cc.Fecha ASC, cc.Id ASC";
            return await connection.QueryAsync(sql, new { companiaId, cicloId });
        }

        public async Task<bool> ActualizarPreciosDespachosSemanaAsync(ActualizarPreciosDespachosSemanaDto dto)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureAbonosCompaniasSchemaAsync(connection);
            await connection.OpenAsync();
            using var tx = connection.BeginTransaction();
            try
            {
                foreach (var item in dto.Items)
                {
                    if (item.DespachoId <= 0 || item.PrecioLitroUSD < 0) continue;
                    await connection.ExecuteAsync(@"
                        UPDATE TB_CONTROL_COMPANIAS
                        SET PrecioLitroUSD = @PrecioLitroUSD,
                            TipoLeche = COALESCE(NULLIF(@TipoLeche, ''), TipoLeche),
                            ModifiedAt = GETDATE()
                        WHERE Id = @DespachoId
                          AND CompaniaId = @CompaniaId",
                        new
                        {
                            item.PrecioLitroUSD,
                            TipoLeche = item.TipoLeche?.Trim().ToUpperInvariant(),
                            item.DespachoId,
                            dto.CompaniaId,
                            dto.CicloId
                        }, tx);
                }
                tx.Commit();
                return true;
            }
            catch
            {
                tx.Rollback();
                throw;
            }
        }
    }
}
