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
    public interface IAdministracionRepository
    {
        Task<AdministracionRadiografiaDto> ObtenerRadiografiaAsync(
            int? cicloId = null,
            DateTime? fechaInicio = null,
            DateTime? fechaFin = null,
            int tipoServicio = 0,
            decimal? precioTransporteOverride = null,
            IReadOnlyList<int>? cicloIds = null);

        Task<int> ActualizarPrecioDespachoAsync(
            int despachoId,
            decimal precioLitroUSD,
            bool aplicarATodosEnCiclo,
            int? usuarioId,
            IReadOnlyList<int>? cicloIds = null);
    }

    public class AdministracionRepository : IAdministracionRepository
    {
        private readonly string _connectionString;
        private readonly IBalanceVolumetricoRepository _balanceRepo;
        private readonly TrazaLac.Core.Interfaces.ITenantService? _tenantService;

        public AdministracionRepository(
            IConfiguration configuration,
            IBalanceVolumetricoRepository balanceRepo,
            TrazaLac.Core.Interfaces.ITenantService? tenantService = null)
        {
            _tenantService = tenantService;
            _connectionString = tenantService?.GetConnectionString()
                ?? configuration.GetConnectionString("DefaultConnection")
                ?? configuration.GetConnectionString("BD_TRANSPORTE")
                ?? throw new InvalidOperationException("No se encontró la cadena de conexión.");
            _balanceRepo = balanceRepo;
        }

        private static string ExtraerEtiquetaCortaCiclo(string? codigo, int id)
        {
            if (string.IsNullOrWhiteSpace(codigo)) return $"Semana #{id}";
            int idxParen = codigo.IndexOf('(');
            return idxParen > 0 ? codigo.Substring(0, idxParen).Trim() : codigo.Trim();
        }

        public async Task<AdministracionRadiografiaDto> ObtenerRadiografiaAsync(
            int? cicloId = null,
            DateTime? fechaInicio = null,
            DateTime? fechaFin = null,
            int tipoServicio = 0,
            decimal? precioTransporteOverride = null,
            IReadOnlyList<int>? cicloIds = null)
        {
            using var conn = new SqlConnection(_connectionString);

            // 1. Resolver ciclo(s) / rango de fechas (soporta 1 semana, varias semanas o rango manual)
            int? resolvedCicloId = null;
            var resolvedCicloIds = new List<int>();
            string codigoCiclo = "Rango Personalizado";
            DateTime fInicio = fechaInicio?.Date ?? DateTime.Today.AddDays(-6);
            DateTime fFin = fechaFin?.Date ?? DateTime.Today;

            var inputCicloIds = (cicloIds ?? Array.Empty<int>())
                .Where(id => id > 0)
                .Distinct()
                .ToList();
            if (inputCicloIds.Count == 0 && cicloId.HasValue && cicloId.Value > 0)
            {
                inputCicloIds.Add(cicloId.Value);
            }

            if (inputCicloIds.Count > 1)
            {
                var ciclosFound = (await conn.QueryAsync<dynamic>(
                    "SELECT Id, Codigo, FechaInicio, FechaFin FROM TB_CICLOS_OPERATIVOS WHERE Id IN @ids ORDER BY FechaInicio ASC, Id ASC",
                    new { ids = inputCicloIds })).ToList();

                if (ciclosFound.Count == 1)
                {
                    var c = ciclosFound[0];
                    int idVal = (int)c.Id;
                    resolvedCicloId = idVal;
                    resolvedCicloIds.Add(idVal);
                    codigoCiclo = (string)(c.Codigo ?? $"Semana #{idVal}");
                    fInicio = ((DateTime)c.FechaInicio).Date;
                    fFin = ((DateTime)c.FechaFin).Date;
                }
                else if (ciclosFound.Count > 1)
                {
                    resolvedCicloIds.AddRange(ciclosFound.Select(c => (int)c.Id));
                    fInicio = ciclosFound.Min(c => ((DateTime)c.FechaInicio).Date);
                    fFin = ciclosFound.Max(c => ((DateTime)c.FechaFin).Date);
                    string firstLbl = ExtraerEtiquetaCortaCiclo((string?)ciclosFound[0].Codigo, (int)ciclosFound[0].Id);
                    string lastLbl = ExtraerEtiquetaCortaCiclo((string?)ciclosFound[ciclosFound.Count - 1].Codigo, (int)ciclosFound[ciclosFound.Count - 1].Id);
                    codigoCiclo = $"{ciclosFound.Count} Semanas ({firstLbl} – {lastLbl})";
                }
            }
            else if (inputCicloIds.Count == 1)
            {
                var c = await conn.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT TOP 1 Id, Codigo, FechaInicio, FechaFin FROM TB_CICLOS_OPERATIVOS WHERE Id = @id",
                    new { id = inputCicloIds[0] });
                if (c != null)
                {
                    int idVal = (int)c.Id;
                    resolvedCicloId = idVal;
                    resolvedCicloIds.Add(idVal);
                    codigoCiclo = (string)(c.Codigo ?? $"Semana #{idVal}");
                    fInicio = ((DateTime)c.FechaInicio).Date;
                    fFin = ((DateTime)c.FechaFin).Date;
                }
            }
            else if (!fechaInicio.HasValue && !fechaFin.HasValue)
            {
                var c = await conn.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT TOP 1 Id, Codigo, FechaInicio, FechaFin FROM TB_CICLOS_OPERATIVOS WHERE Estado IN ('ABIERTO','ACTIVO','ACTIVA') ORDER BY Id DESC");
                if (c != null)
                {
                    int idVal = (int)c.Id;
                    resolvedCicloId = idVal;
                    resolvedCicloIds.Add(idVal);
                    codigoCiclo = (string)(c.Codigo ?? $"Semana #{idVal}");
                    fInicio = ((DateTime)c.FechaInicio).Date;
                    fFin = ((DateTime)c.FechaFin).Date;
                }
            }
            else
            {
                var cMatch = await conn.QueryFirstOrDefaultAsync<dynamic>(
                    "SELECT TOP 1 Id, Codigo FROM TB_CICLOS_OPERATIVOS WHERE CAST(FechaInicio AS DATE) = @fInicio AND CAST(FechaFin AS DATE) = @fFin",
                    new { fInicio, fFin });
                if (cMatch != null)
                {
                    int idVal = (int)cMatch.Id;
                    resolvedCicloId = idVal;
                    resolvedCicloIds.Add(idVal);
                    codigoCiclo = (string)(cMatch.Codigo ?? $"Semana #{idVal}");
                }
                else
                {
                    codigoCiclo = $"{fInicio:dd/MM/yyyy} al {fFin:dd/MM/yyyy}";
                }
            }

            bool usarMultiCiclo = resolvedCicloIds.Count > 1;
            bool usarUnCiclo = resolvedCicloIds.Count == 1;
            bool esPeriodoMultiSemana = usarMultiCiclo || (!usarUnCiclo && (fFin - fInicio).TotalDays > 7);

            string BuildDatePredicate(string dateExpr) =>
                usarMultiCiclo
                    ? $"EXISTS (SELECT 1 FROM TB_CICLOS_OPERATIVOS cy WHERE cy.Id IN @cIds AND CAST({dateExpr} AS DATE) BETWEEN CAST(cy.FechaInicio AS DATE) AND CAST(cy.FechaFin AS DATE))"
                    : $"CAST({dateExpr} AS DATE) BETWEEN @fInicio AND @fFin";

            string BuildCicloOrDatePredicate(string alias, string dateExpr) =>
                usarMultiCiclo
                    ? $"({alias}.CicloId IN @cIds OR ({alias}.CicloId IS NULL AND {BuildDatePredicate(dateExpr)}))"
                    : (usarUnCiclo
                        ? $"({alias}.CicloId = @cId OR ({alias}.CicloId IS NULL AND CAST({dateExpr} AS DATE) BETWEEN @fInicio AND @fFin))"
                        : $"CAST({dateExpr} AS DATE) BETWEEN @fInicio AND @fFin");

            var queryParams = new { cId = resolvedCicloId, cIds = resolvedCicloIds, fInicio, fFin };

            // 2. Tasa BCV efectiva del período (última tasa disponible <= fFin, o la más reciente)
            decimal tasaBcv = await conn.ExecuteScalarAsync<decimal?>(
                "SELECT TOP 1 TasaDolarBs FROM TB_HISTORIAL_BCV WHERE CAST(Fecha AS DATE) <= @fFin ORDER BY Fecha DESC, Id DESC",
                new { fFin }) ?? 0m;
            if (tasaBcv <= 0m)
            {
                tasaBcv = await conn.ExecuteScalarAsync<decimal?>(
                    "SELECT TOP 1 TasaDolarBs FROM TB_HISTORIAL_BCV ORDER BY Fecha DESC, Id DESC") ?? 0m;
            }

            // 3. Balance Volumétrico oficial (única fuente de verdad de silos y ajuste final)
            var bal = await _balanceRepo.ObtenerBalanceVolumetricoAsync(
                usarUnCiclo ? resolvedCicloId : null,
                resolvedCicloIds.Count > 0 ? null : fInicio,
                resolvedCicloIds.Count > 0 ? null : fFin,
                usarMultiCiclo ? resolvedCicloIds : null);

            // 4. Recolecciones / Entradas en Fincas (con soporte dual Ruta + Transporte)
            string filtroFechaRecol = BuildCicloOrDatePredicate("r", "r.Fecha");

            var recolRows = (await conn.QueryAsync<dynamic>($@"
                SELECT
                    r.Id,
                    CAST(r.Fecha AS DATE) AS Fecha,
                    r.FincaId,
                    ISNULL(f.Nombre, 'Finca #' + CAST(r.FincaId AS VARCHAR(10))) AS FincaNombre,
                    ISNULL(p.Nombre, ISNULL(f.Propietario, '-')) AS Propietario,
                    ISNULL(f.TipoServicioId, 1) AS FincaTipoServicioId,
                    ISNULL(f.TrabajaAmbosServicios, 0) AS TrabajaAmbosServicios,
                    ISNULL(r.Litros, 0) AS Litros,
                    ISNULL(r.TipoLeche, 'VACA') AS TipoLeche,
                    ISNULL(r.EsAcida, 0) AS EsAcida,
                    ISNULL(r.EsDiferido, 0) AS EsDiferido,
                    ISNULL(r.PrecioLitroUSDAplicado, 0) AS PrecioAplicado,
                    ISNULL(f.PrecioLitroUSD, 0) AS PrecioCatalogoRuta,
                    ISNULL(f.PrecioTransporteLitroUSD, 0) AS PrecioCatalogoTransp,
                    ISNULL(f.PrecioLitroAcidaUSD, 0) AS PrecioCatalogoAcida,
                    ISNULL(f.PrecioBufalaLitroUSD, 0) AS PrecioCatalogoBufala
                FROM TB_RUTAS_RECOLECCION r
                LEFT JOIN TB_FINCAS f ON r.FincaId = f.Id
                LEFT JOIN TB_PROPIETARIOS p ON f.PropietarioId = p.Id
                WHERE {filtroFechaRecol} AND ISNULL(r.Litros, 0) > 0",
                queryParams)).ToList();

            // Consultar pagos de liquidación registrados en el ciclo / ciclos / rango
            string filtroPagosLiq = usarMultiCiclo
                ? "CicloId IN @cIds"
                : (usarUnCiclo
                    ? "CicloId = @cId"
                    : "CAST(FechaInicioCiclo AS DATE) >= @fInicio AND CAST(FechaFinCiclo AS DATE) <= @fFin");

            var pagosLiqList = (await conn.QueryAsync<dynamic>($@"
                SELECT FincaId,
                       SUM(ISNULL(TotalUSD, 0)) AS TotalUSD,
                       SUM(ISNULL(TotalAdelantosUSD, 0)) AS AdelantosUSD,
                       SUM(ISNULL(TotalNetoBs, 0)) AS TotalNetoBs,
                       SUM(CASE WHEN UPPER(ISNULL(EstadoPago, '')) = 'PAGADO'
                                THEN CASE WHEN ISNULL(TotalUSD, 0) - ISNULL(TotalAdelantosUSD, 0) > 0
                                          THEN ISNULL(TotalUSD, 0) - ISNULL(TotalAdelantosUSD, 0)
                                          ELSE 0 END
                                ELSE 0 END) AS PagadoNetoUSD,
                       SUM(CASE WHEN UPPER(ISNULL(EstadoPago, '')) = 'PAGADO' THEN 1 ELSE 0 END) AS CantidadPagos,
                       MAX(EstadoPago) AS EstadoPago,
                       MAX(FechaPago) AS FechaPago
                FROM TB_PAGOS_LIQUIDACION
                WHERE {filtroPagosLiq}
                  AND FincaId IS NOT NULL
                  AND UPPER(ISNULL(EstadoPago, '')) <> 'ANULADO'
                GROUP BY FincaId",
                queryParams)).ToList();
            var pagosLiqRows = new Dictionary<int, dynamic>();
            foreach (var plRow in pagosLiqList)
            {
                if (plRow.FincaId != null)
                    pagosLiqRows[Convert.ToInt32(plRow.FincaId)] = plRow;
            }

            decimal totalEntradosFisicos = 0m;
            decimal litrosRuta = 0m, litrosTransp = 0m, litrosVaca = 0m, litrosBufala = 0m, litrosAcida = 0m, litrosDif = 0m;
            decimal costoRutaUSD = 0m, costoTranspUSD = 0m;

            var fincasAgrupadas = new Dictionary<(int FincaId, int Svc), PagoFincaAdminItemDto>();
            var diarioMap = new Dictionary<DateTime, EntradaSalidaDiariaAdminDto>();

            foreach (var r in recolRows)
            {
                if (r.FincaId == null || r.Fecha == null) continue;
                int fId = Convert.ToInt32(r.FincaId);
                int fincaSvc = Convert.ToInt32(r.FincaTipoServicioId);
                bool esDual = Convert.ToBoolean(r.TrabajaAmbosServicios);
                decimal lts = Convert.ToDecimal(r.Litros);
                bool esAcida = Convert.ToBoolean(r.EsAcida);
                bool esDif = Convert.ToBoolean(r.EsDiferido);
                string tLeche = Convert.ToString(r.TipoLeche)?.ToUpperInvariant() ?? "VACA";
                DateTime fechaDia = Convert.ToDateTime(r.Fecha).Date;

                // Servicios aplicables según configuración de la finca (dual calcula Ruta y Transporte por separado)
                bool incluirRuta = (esDual || fincaSvc == 1) && (tipoServicio == 0 || tipoServicio == 1);
                bool incluirTransp = (esDual || fincaSvc == 2) && (tipoServicio == 0 || tipoServicio == 2);
                if (!incluirRuta && !incluirTransp) continue;

                // Volumen físico real (contado una sola vez)
                totalEntradosFisicos += lts;
                if (esAcida) litrosAcida += lts;
                else if (tLeche == "BUFALA") litrosBufala += lts;
                else litrosVaca += lts;
                if (esDif) litrosDif += lts;

                if (!diarioMap.TryGetValue(fechaDia, out var dRow))
                {
                    dRow = new EntradaSalidaDiariaAdminDto { Fecha = fechaDia };
                    diarioMap[fechaDia] = dRow;
                }
                dRow.TotalEntradas += lts;

                decimal precioAplicado = Convert.ToDecimal(r.PrecioAplicado);

                if (incluirRuta)
                {
                    decimal precioRuta = TrazaLac.Core.Services.ValoracionLecheCalculator.ResolverPrecioRutaUSD(
                        tLeche,
                        esAcida,
                        precioAplicado,
                        Convert.ToDecimal(r.PrecioCatalogoRuta),
                        Convert.ToDecimal(r.PrecioCatalogoBufala),
                        Convert.ToDecimal(r.PrecioCatalogoAcida));

                    decimal montoRutaUSD = TrazaLac.Core.Services.ValoracionLecheCalculator.CalcularMontoUSD(lts, precioRuta);
                    litrosRuta += lts;
                    costoRutaUSD += montoRutaUSD;
                    dRow.LitrosRuta += lts;

                    var keyRuta = (fId, 1);
                    if (!fincasAgrupadas.TryGetValue(keyRuta, out var itemRuta))
                    {
                        itemRuta = new PagoFincaAdminItemDto
                        {
                            FincaId = fId,
                            FincaNombre = (string)r.FincaNombre,
                            Propietario = (string)r.Propietario,
                            TipoServicioId = 1,
                            TipoServicioNombre = "RUTA",
                            TrabajaAmbosServicios = esDual,
                            PrecioLitroUSD = precioRuta
                        };
                        fincasAgrupadas[keyRuta] = itemRuta;
                    }
                    itemRuta.LitrosTotal += lts;
                    if (esAcida) itemRuta.LitrosAcida += lts;
                    else if (tLeche == "BUFALA") itemRuta.LitrosBufala += lts;
                    else itemRuta.LitrosVaca += lts;
                    if (esDif) itemRuta.LitrosDiferidos += lts;
                    itemRuta.BrutoUSD += montoRutaUSD;
                }

                if (incluirTransp)
                {
                    // En servicio TRANSPORTE la empresa cobra flete a la compañía destino,
                    // pero NO compra la leche a la finca (costo de compra = $0).
                    litrosTransp += lts;
                    dRow.LitrosTransporte += lts;
                }
            }

            var pagosFincasLista = new List<PagoFincaAdminItemDto>();
            var pagosFincasResumen = new ResumenPagosFincasAdminDto();
            foreach (var item in fincasAgrupadas.Values.OrderByDescending(x => x.BrutoUSD))
            {
                if (item.LitrosTotal > 0m)
                    item.PrecioLitroUSD = Math.Round(item.BrutoUSD / item.LitrosTotal, 4);
                item.BrutoBs = Math.Round(item.BrutoUSD * tasaBcv, 2);

                decimal pagadoFincaUSD = 0m;
                bool tienePagoLiq = pagosLiqRows.TryGetValue(item.FincaId, out var pago) && pago != null && item.TipoServicioId == 1;
                if (tienePagoLiq && pago != null)
                {
                    item.AdelantosUSD = Convert.ToDecimal(pago.AdelantosUSD ?? 0m);
                    item.FechaPago = pago.FechaPago != null ? (DateTime?)Convert.ToDateTime(pago.FechaPago) : null;
                }

                item.NetoUSD = Math.Max(0m, item.BrutoUSD - item.AdelantosUSD);
                item.NetoBs = Math.Round(item.NetoUSD * tasaBcv, 2);

                if (tienePagoLiq && pago != null)
                {
                    if (esPeriodoMultiSemana)
                    {
                        decimal pagadoReal = Convert.ToDecimal(pago.PagadoNetoUSD ?? 0m);
                        pagadoFincaUSD = Math.Min(item.NetoUSD, Math.Max(0m, pagadoReal));
                        if (pagadoFincaUSD >= item.NetoUSD - 0.05m && item.NetoUSD > 0m)
                        {
                            item.EstadoPago = "PAGADO";
                            pagadoFincaUSD = item.NetoUSD;
                        }
                        else if (pagadoFincaUSD > 0.01m)
                        {
                            item.EstadoPago = "PARCIAL";
                        }
                        else
                        {
                            item.EstadoPago = "PENDIENTE";
                        }
                    }
                    else
                    {
                        bool esPagado = string.Equals((string?)pago.EstadoPago, "PAGADO", StringComparison.OrdinalIgnoreCase);
                        item.EstadoPago = esPagado ? "PAGADO" : "PENDIENTE";
                        pagadoFincaUSD = esPagado ? item.NetoUSD : 0m;
                    }
                }

                pagosFincasLista.Add(item);

                pagosFincasResumen.CantidadFincas++;
                pagosFincasResumen.TotalBrutoUSD += item.BrutoUSD;
                pagosFincasResumen.TotalAdelantosUSD += item.AdelantosUSD;
                pagosFincasResumen.TotalNetoUSD += item.NetoUSD;
                if (item.EstadoPago == "PAGADO")
                {
                    pagosFincasResumen.FincasPagadas++;
                    pagosFincasResumen.TotalPagadoUSD += item.NetoUSD;
                }
                else if (item.EstadoPago == "PARCIAL")
                {
                    pagosFincasResumen.FincasPendientes++;
                    pagosFincasResumen.TotalPagadoUSD += pagadoFincaUSD;
                    pagosFincasResumen.TotalPendienteUSD += Math.Max(0m, item.NetoUSD - pagadoFincaUSD);
                }
                else
                {
                    pagosFincasResumen.FincasPendientes++;
                    pagosFincasResumen.TotalPendienteUSD += item.NetoUSD;
                }
            }
            pagosFincasResumen.TotalBrutoBs = Math.Round(pagosFincasResumen.TotalBrutoUSD * tasaBcv, 2);
            pagosFincasResumen.TotalNetoBs = Math.Round(pagosFincasResumen.TotalNetoUSD * tasaBcv, 2);
            pagosFincasResumen.TotalPagadoBs = Math.Round(pagosFincasResumen.TotalPagadoUSD * tasaBcv, 2);
            pagosFincasResumen.TotalPendienteBs = Math.Round(pagosFincasResumen.TotalPendienteUSD * tasaBcv, 2);

            // 5. Ventas / Salidas y Cobros a Compañías Externas (Queseras / Plantas)
            string filtroFechaCC = BuildCicloOrDatePredicate("cc", "cc.Fecha");

            var ccRows = (await conn.QueryAsync<dynamic>($@"
                SELECT
                    cc.Id,
                    CAST(cc.Fecha AS DATE) AS Fecha,
                    cc.CompaniaId,
                    ISNULL(c.Nombre, 'Compañía') AS CompaniaNombre,
                    ISNULL(c.EsPrincipal, 0) AS EsPrincipal,
                    ISNULL(c.TipoServicioId, 1) AS CompTipoServicioId,
                    ISNULL(ts.Nombre, 'RUTA') AS CompTipoServicioNombre,
                    ISNULL(cc.LitrosDespachados, 0) AS Despachado,
                    ISNULL(cc.LitrosRecibidosCompania, ISNULL(cc.LitrosDespachados, 0)) AS Recibido,
                    ISNULL(cc.TipoLeche, 'VACA') AS TipoLeche,
                    ISNULL(cc.PrecioLitroUSD, 0) AS PrecioDespacho,
                    ISNULL(c.PrecioCompraLitroUSD, 0) AS PrecioVaca,
                    ISNULL(c.PrecioBufalaLitroUSD, 0) AS PrecioBufala,
                    ISNULL(c.PrecioAcidaLitroUSD, 0) AS PrecioAcida,
                    cc.Observacion
                FROM TB_CONTROL_COMPANIAS cc
                INNER JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                LEFT JOIN TB_TIPO_SERVICIO ts ON c.TipoServicioId = ts.Id
                WHERE {filtroFechaCC}
                  AND ISNULL(c.EsPrincipal, 0) = 0
                  AND UPPER(ISNULL(cc.Estado, '')) IN ('FINALIZADO', 'CUADRADO', 'ENTREGADO', 'CERRADO')",
                queryParams)).ToList();

            // Abonos reales de compañías (columnas reales: Fecha, TipoPago, ReferenciaBancaria)
            var abonosLista = new List<AbonoCompaniaAdminItemDto>();
            try
            {
                var abonosRaw = await conn.QueryAsync<dynamic>($@"
                    SELECT a.Id,
                           a.Fecha,
                           a.CompaniaId,
                           ISNULL(c.Nombre, 'Compañía') AS CompaniaNombre,
                           ISNULL(c.TipoServicioId, 1) AS CompTipoServicioId,
                           ISNULL(a.MontoUSD, 0) AS MontoUSD,
                           ISNULL(a.MontoBs, 0) AS MontoBs,
                           ISNULL(a.TasaBcv, 0) AS TasaBcv,
                           a.TipoPago AS MetodoPago,
                           a.ReferenciaBancaria AS Referencia,
                           a.Observaciones
                    FROM TB_ABONOS_COMPANIAS a
                    INNER JOIN TB_COMPANIAS c ON a.CompaniaId = c.Id
                    WHERE a.DeudaViejaId IS NULL
                      AND {BuildCicloOrDatePredicate("a", "a.Fecha")}
                    ORDER BY a.Fecha DESC, a.Id DESC",
                    queryParams);
                foreach (var ab in abonosRaw)
                {
                    int compSvcId = Convert.ToInt32(ab.CompTipoServicioId);
                    if (tipoServicio != 0 && compSvcId != tipoServicio) continue;

                    abonosLista.Add(new AbonoCompaniaAdminItemDto
                    {
                        Id = Convert.ToInt32(ab.Id),
                        Fecha = Convert.ToDateTime(ab.Fecha),
                        CompaniaId = Convert.ToInt32(ab.CompaniaId),
                        CompaniaNombre = Convert.ToString(ab.CompaniaNombre) ?? "Compañía",
                        MontoUSD = Convert.ToDecimal(ab.MontoUSD),
                        MontoBs = Convert.ToDecimal(ab.MontoBs),
                        TasaBcv = Convert.ToDecimal(ab.TasaBcv),
                        MetodoPago = ab.MetodoPago != null ? Convert.ToString(ab.MetodoPago) : null,
                        Referencia = ab.Referencia != null ? Convert.ToString(ab.Referencia) : null,
                        Observaciones = ab.Observaciones != null ? Convert.ToString(ab.Observaciones) : null
                    });
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"[AdministracionRepository.Abonos] ERROR: {ex.Message}");
            }

            var companiasMap = new Dictionary<int, CobroCompaniaAdminItemDto>();
            var despachosIngresosDetalle = new List<IngresoDespachoAdminItemDto>();
            var mermasDetalle = new List<DetalleMermaAdminDto>();
            decimal totalMermaQuesera = 0m;
            decimal ingresosVentaRutaUSD = 0m, litrosVendidosRuta = 0m;
            decimal ingresosFleteTranspUSD = 0m, litrosFleteTransp = 0m;

            foreach (var cc in ccRows)
            {
                if (cc.CompaniaId == null || cc.Fecha == null) continue;
                int compSvcId = Convert.ToInt32(cc.CompTipoServicioId);
                if (tipoServicio != 0 && compSvcId != tipoServicio) continue;

                int compId = Convert.ToInt32(cc.CompaniaId);
                int ccId = Convert.ToInt32(cc.Id);
                decimal desp = Convert.ToDecimal(cc.Despachado);
                decimal rec = Convert.ToDecimal(cc.Recibido);
                string tLeche = Convert.ToString(cc.TipoLeche)?.ToUpperInvariant() ?? "VACA";
                DateTime fechaDia = Convert.ToDateTime(cc.Fecha).Date;

                decimal precioCatalogo = tLeche == "BUFALA"
                    ? Convert.ToDecimal(cc.PrecioBufala)
                    : (tLeche == "ACIDA" ? Convert.ToDecimal(cc.PrecioAcida) : Convert.ToDecimal(cc.PrecioVaca));
                decimal precioDespacho = Convert.ToDecimal(cc.PrecioDespacho);
                bool precioEsEditado = precioDespacho > 0m;
                decimal precioComp = precioEsEditado ? precioDespacho : precioCatalogo;
                decimal factUSD = Math.Round(rec * precioComp, 2);
                if (compSvcId == 2)
                {
                    ingresosFleteTranspUSD += factUSD;
                    litrosFleteTransp += rec;
                }
                else
                {
                    ingresosVentaRutaUSD += factUSD;
                    litrosVendidosRuta += rec;
                }

                despachosIngresosDetalle.Add(new IngresoDespachoAdminItemDto
                {
                    Id = ccId,
                    Fecha = fechaDia,
                    CompaniaId = compId,
                    CompaniaNombre = (string)cc.CompaniaNombre,
                    TipoServicioId = compSvcId,
                    TipoServicioNombre = Convert.ToString(cc.CompTipoServicioNombre) ?? "RUTA",
                    TipoLeche = tLeche,
                    LitrosDespachados = desp,
                    LitrosRecibidos = rec,
                    PrecioLitroUSD = precioComp,
                    PrecioEsEditado = precioEsEditado,
                    FacturadoUSD = factUSD,
                    FacturadoBs = Math.Round(factUSD * tasaBcv, 2),
                    Observacion = cc.Observacion != null ? (string)cc.Observacion : null
                });

                if (!companiasMap.TryGetValue(compId, out var cItem))
                {
                    cItem = new CobroCompaniaAdminItemDto
                    {
                        CompaniaId = compId,
                        CompaniaNombre = (string)cc.CompaniaNombre
                    };
                    companiasMap[compId] = cItem;
                }
                cItem.CantidadDespachos++;
                cItem.LitrosDespachados += desp;
                cItem.LitrosRecibidos += rec;
                cItem.VariacionLitros += (rec - desp);
                cItem.FacturadoUSD += factUSD;

                if (!diarioMap.TryGetValue(fechaDia, out var dRow))
                {
                    dRow = new EntradaSalidaDiariaAdminDto { Fecha = fechaDia };
                    diarioMap[fechaDia] = dRow;
                }
                dRow.SalidasQueseras += desp;

                if (rec != desp)
                {
                    decimal dif = rec - desp;
                    if (dif < 0m) totalMermaQuesera += Math.Abs(dif);
                    mermasDetalle.Add(new DetalleMermaAdminDto
                    {
                        Fecha = fechaDia,
                        Tramo = "SILO ➔ QUESERA",
                        Referencia = $"Despacho #{cc.Id}",
                        Entidad = (string)cc.CompaniaNombre,
                        LitrosEsperados = desp,
                        LitrosReales = rec,
                        DiferenciaLitros = dif,
                        Porcentaje = desp > 0m ? Math.Round((Math.Abs(dif) / desp) * 100m, 2) : 0m,
                        Observacion = cc.Observacion != null ? (string)cc.Observacion : null
                    });
                }
            }

            var cobrosResumen = new ResumenCobrosCompaniasAdminDto();
            var cobrosLista = new List<CobroCompaniaAdminItemDto>();
            foreach (var cItem in companiasMap.Values.OrderByDescending(x => x.FacturadoUSD))
            {
                var abComp = abonosLista.Where(a => a.CompaniaId == cItem.CompaniaId).ToList();
                cItem.CantidadAbonos = abComp.Count;
                cItem.CobradoUSD = abComp.Sum(a => a.MontoUSD);
                cItem.CobradoBs = abComp.Sum(a => a.MontoBs > 0m ? a.MontoBs : Math.Round(a.MontoUSD * tasaBcv, 2));
                cItem.FacturadoBs = Math.Round(cItem.FacturadoUSD * tasaBcv, 2);
                cItem.PendienteUSD = Math.Max(0m, cItem.FacturadoUSD - cItem.CobradoUSD);
                cItem.PendienteBs = Math.Round(cItem.PendienteUSD * tasaBcv, 2);
                cItem.PrecioPromedioUSD = cItem.LitrosRecibidos > 0m ? Math.Round(cItem.FacturadoUSD / cItem.LitrosRecibidos, 4) : 0m;
                cItem.PorcentajeCobrado = cItem.FacturadoUSD > 0m ? Math.Round(Math.Min(100m, (cItem.CobradoUSD / cItem.FacturadoUSD) * 100m), 1) : 0m;
                cobrosLista.Add(cItem);

                cobrosResumen.CantidadCompanias++;
                cobrosResumen.CantidadDespachos += cItem.CantidadDespachos;
                cobrosResumen.CantidadAbonos += cItem.CantidadAbonos;
                cobrosResumen.TotalLitrosDespachados += cItem.LitrosDespachados;
                cobrosResumen.TotalLitrosRecibidos += cItem.LitrosRecibidos;
                cobrosResumen.TotalFacturadoUSD += cItem.FacturadoUSD;
                cobrosResumen.TotalCobradoUSD += cItem.CobradoUSD;
                cobrosResumen.TotalPendienteUSD += cItem.PendienteUSD;
            }
            cobrosResumen.TotalFacturadoBs = Math.Round(cobrosResumen.TotalFacturadoUSD * tasaBcv, 2);
            cobrosResumen.TotalCobradoBs = Math.Round(cobrosResumen.TotalCobradoUSD * tasaBcv, 2);
            cobrosResumen.TotalPendienteBs = Math.Round(cobrosResumen.TotalPendienteUSD * tasaBcv, 2);
            cobrosResumen.PorcentajeCobranza = cobrosResumen.TotalFacturadoUSD > 0m
                ? Math.Round(Math.Min(100m, (cobrosResumen.TotalCobradoUSD / cobrosResumen.TotalFacturadoUSD) * 100m), 1)
                : 0m;

            // 6. Mermas en Ruta (Finca -> Receptoría / Compañía) + Control de Confirmaciones de Entrada y Salida
            var confirmaciones = new ConfirmacionesVolumenAdminDto();
            var movimientosSinConfirmar = new List<MovimientoSinConfirmarAdminDto>();
            var estadosConfirmados = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                "FINALIZADO", "CUADRADO", "ENTREGADO", "CERRADO"
            };

            // 6.1 Consultar todos los despachos a compañías externas (confirmados y pendientes) del período
            var ccTodosRows = (await conn.QueryAsync<dynamic>($@"
                SELECT
                    cc.Id,
                    cc.ControlRutaId,
                    CAST(cc.Fecha AS DATE) AS Fecha,
                    ISNULL(c.Nombre, 'Compañía') AS CompaniaNombre,
                    UPPER(ISNULL(cc.Estado, 'PENDIENTE')) AS Estado,
                    ISNULL(cc.LitrosDespachados, 0) AS Despachado,
                    ISNULL(cc.LitrosRecibidosCompania, 0) AS Recibido,
                    cc.Observacion
                FROM TB_CONTROL_COMPANIAS cc
                INNER JOIN TB_COMPANIAS c ON cc.CompaniaId = c.Id
                WHERE {filtroFechaCC}
                  AND ISNULL(c.EsPrincipal, 0) = 0
                  AND UPPER(ISNULL(cc.Estado, '')) <> 'ANULADO'",
                queryParams)).ToList();

            var litrosExternosPorRuta = new Dictionary<int, decimal>();
            var externosPendientesPorRuta = new HashSet<int>();

            foreach (var ccRow in ccTodosRows)
            {
                int? ctrlRutaId = ccRow.ControlRutaId != null ? Convert.ToInt32(ccRow.ControlRutaId) : (int?)null;
                string est = Convert.ToString(ccRow.Estado) ?? "PENDIENTE";
                decimal desp = Convert.ToDecimal(ccRow.Despachado);
                decimal rec = Convert.ToDecimal(ccRow.Recibido);
                bool estaConfirmado = estadosConfirmados.Contains(est) && (rec > 0m || desp == 0m);

                if (ctrlRutaId.HasValue)
                {
                    confirmaciones.FincaCompaniaTotal++;
                    if (estaConfirmado)
                    {
                        confirmaciones.FincaCompaniaConfirmados++;
                        litrosExternosPorRuta[ctrlRutaId.Value] =
                            (litrosExternosPorRuta.TryGetValue(ctrlRutaId.Value, out var prev) ? prev : 0m) + rec;
                    }
                    else
                    {
                        confirmaciones.FincaCompaniaPendientes++;
                        confirmaciones.FincaCompaniaLitrosPendientes += desp;
                        externosPendientesPorRuta.Add(ctrlRutaId.Value);
                        movimientosSinConfirmar.Add(new MovimientoSinConfirmarAdminDto
                        {
                            Fecha = Convert.ToDateTime(ccRow.Fecha),
                            Tramo = "FINCA ➔ COMPAÑÍA",
                            Referencia = $"Despacho #{ccRow.Id} (Ticket #{ctrlRutaId.Value})",
                            Entidad = (string)ccRow.CompaniaNombre,
                            LitrosEsperados = desp,
                            EstadoActual = est,
                            Observacion = ccRow.Observacion != null ? (string)ccRow.Observacion : "Falta confirmación de litros recibidos en compañía"
                        });
                    }
                }
                else
                {
                    confirmaciones.ReceptoriaCompaniaTotal++;
                    if (estaConfirmado)
                    {
                        confirmaciones.ReceptoriaCompaniaConfirmados++;
                    }
                    else
                    {
                        confirmaciones.ReceptoriaCompaniaPendientes++;
                        confirmaciones.ReceptoriaCompaniaLitrosPendientes += desp;
                        movimientosSinConfirmar.Add(new MovimientoSinConfirmarAdminDto
                        {
                            Fecha = Convert.ToDateTime(ccRow.Fecha),
                            Tramo = "RECEPTORÍA ➔ COMPAÑÍA",
                            Referencia = $"Despacho #{ccRow.Id}",
                            Entidad = (string)ccRow.CompaniaNombre,
                            LitrosEsperados = desp,
                            EstadoActual = est,
                            Observacion = ccRow.Observacion != null ? (string)ccRow.Observacion : "Salida de receptoría pendiente de confirmar en compañía"
                        });
                    }
                }
            }

            // 6.2 Consultar todos los viajes de recolección (confirmados y pendientes)
            var rutasControlRows = (await conn.QueryAsync<dynamic>($@"
                SELECT cr.Id,
                       CAST(cr.Fecha AS DATE) AS Fecha,
                       ISNULL(u.NombreCompleto, 'Chofer') AS Chofer,
                       UPPER(ISNULL(cr.TipoDestino, 'RECEPTORIA')) AS TipoDestino,
                       UPPER(ISNULL(cr.Estado, 'EN_RUTA')) AS Estado,
                       ISNULL(cr.TotalLitrosFinca, 0) AS LtsFinca,
                       ISNULL(cr.LitrosRecibidosReceptoria, 0) AS LtsRecibRecep,
                       ISNULL(cr.TotalLitrosReceptoria, 0) AS TotLtsRecep,
                       ISNULL(cr.LitrosEntregadosCompania, 0) AS LtsEntComp,
                       cr.Observacion
                FROM TB_CONTROL_RUTAS cr
                LEFT JOIN TB_USUARIOS u ON cr.UsuarioId = u.Id
                WHERE {BuildCicloOrDatePredicate("cr", "cr.Fecha")}
                  AND UPPER(ISNULL(cr.Estado, '')) <> 'ANULADO'",
                queryParams)).ToList();

            decimal totalMermaRuta = 0m;
            foreach (var mr in rutasControlRows)
            {
                int crId = Convert.ToInt32(mr.Id);
                string tipoDest = Convert.ToString(mr.TipoDestino) ?? "RECEPTORIA";
                string est = Convert.ToString(mr.Estado) ?? "EN_RUTA";
                decimal finca = Convert.ToDecimal(mr.LtsFinca);
                decimal ltsRecibRecep = Convert.ToDecimal(mr.LtsRecibRecep);
                decimal totLtsRecep = Convert.ToDecimal(mr.TotLtsRecep);
                bool esMixto = tipoDest == "RECEPTORIA_Y_COMPANIA";
                bool esSoloCompania = tipoDest == "COMPANIA";
                bool pasaPorReceptoria = !esSoloCompania;
                bool viajeConfirmado = estadosConfirmados.Contains(est);

                decimal ltsExternos = litrosExternosPorRuta.TryGetValue(crId, out var extVal) ? extVal : 0m;
                bool tieneExternoPendiente = externosPendientesPorRuta.Contains(crId);

                if (pasaPorReceptoria)
                {
                    confirmaciones.FincaReceptoriaTotal++;
                    bool recepConfirmada = viajeConfirmado && (ltsRecibRecep > 0m || totLtsRecep > 0m || finca == 0m);
                    if (recepConfirmada)
                    {
                        confirmaciones.FincaReceptoriaConfirmados++;
                    }
                    else
                    {
                        confirmaciones.FincaReceptoriaPendientes++;
                        confirmaciones.FincaReceptoriaLitrosPendientes += finca;
                        movimientosSinConfirmar.Add(new MovimientoSinConfirmarAdminDto
                        {
                            Fecha = Convert.ToDateTime(mr.Fecha),
                            Tramo = "FINCA ➔ RECEPTORÍA",
                            Referencia = $"Ticket #{crId}",
                            Entidad = (string)mr.Chofer,
                            LitrosEsperados = finca,
                            EstadoActual = est,
                            Observacion = mr.Observacion != null ? (string)mr.Observacion : "Entrada pendiente de confirmar en receptoría"
                        });
                    }
                }

                // No calcular merma sobre viajes que aún no están confirmados o tienen entregas externas pendientes
                if (!viajeConfirmado || tieneExternoPendiente || finca <= 0m) continue;

                // Litros reales confirmados en destino:
                // - Si hubo entrega externa (RECEPTORIA_Y_COMPANIA o COMPANIA): sumar Receptoría + Compañías externas confirmadas
                // - Si fue solo Receptoría: usar LitrosRecibidosReceptoria (o TotalLitrosReceptoria como respaldo)
                decimal realesConfirmados;
                string tramoMerma;
                if (esMixto || esSoloCompania || ltsExternos > 0m)
                {
                    decimal parteRecep = esSoloCompania ? 0m : ltsRecibRecep;
                    decimal parteComp = ltsExternos > 0m ? ltsExternos : Convert.ToDecimal(mr.LtsEntComp);
                    realesConfirmados = parteRecep + parteComp;
                    tramoMerma = esSoloCompania ? "FINCA ➔ COMPAÑÍA" : "FINCA ➔ RECEPTORÍA + COMPAÑÍA";
                }
                else
                {
                    realesConfirmados = ltsRecibRecep > 0m ? ltsRecibRecep : totLtsRecep;
                    tramoMerma = "FINCA ➔ RECEPTORÍA";
                }

                if (realesConfirmados == finca) continue;

                decimal dif = realesConfirmados - finca;
                if (dif < 0m) totalMermaRuta += Math.Abs(dif);
                mermasDetalle.Add(new DetalleMermaAdminDto
                {
                    Fecha = Convert.ToDateTime(mr.Fecha),
                    Tramo = tramoMerma,
                    Referencia = $"Ticket #{crId}",
                    Entidad = (string)mr.Chofer,
                    LitrosEsperados = finca,
                    LitrosReales = realesConfirmados,
                    DiferenciaLitros = dif,
                    Porcentaje = finca > 0m ? Math.Round((Math.Abs(dif) / finca) * 100m, 2) : 0m,
                    Observacion = mr.Observacion != null ? (string)mr.Observacion : null
                });
            }

            confirmaciones.TotalPendientes =
                confirmaciones.FincaReceptoriaPendientes +
                confirmaciones.FincaCompaniaPendientes +
                confirmaciones.ReceptoriaCompaniaPendientes;
            confirmaciones.TotalLitrosPendientes =
                confirmaciones.FincaReceptoriaLitrosPendientes +
                confirmaciones.FincaCompaniaLitrosPendientes +
                confirmaciones.ReceptoriaCompaniaLitrosPendientes;

            decimal ajusteFinalSilo = bal.AjusteFinalSiloLitros;
            decimal mermaSiloLitros = ajusteFinalSilo < 0m ? Math.Abs(ajusteFinalSilo) : 0m;
            if (ajusteFinalSilo != 0m)
            {
                mermasDetalle.Add(new DetalleMermaAdminDto
                {
                    Fecha = bal.AjusteFinalSiloFecha ?? fFin,
                    Tramo = "AJUSTE / CIERRE SILO",
                    Referencia = codigoCiclo,
                    Entidad = "Tanques Receptoría",
                    LitrosEsperados = bal.StockActualTanque - ajusteFinalSilo,
                    LitrosReales = bal.StockActualTanque,
                    DiferenciaLitros = ajusteFinalSilo,
                    Porcentaje = (litrosRuta + litrosTransp) > 0m ? Math.Round((Math.Abs(ajusteFinalSilo) / (litrosRuta + litrosTransp)) * 100m, 2) : 0m,
                    Observacion = bal.MotivoAjusteFinalSilo ?? "Ajuste final físico en silo"
                });
            }

            // 7. Gastos Operativos (Nómina, Combustible, Mantenimiento, Repuestos) — todos tolerantes a tablas opcionales
            var gastosLista = new List<GastoOperativoAdminItemDto>();
            decimal gastoNomina = 0m, gastoComb = 0m, gastoMant = 0m, gastoRep = 0m, pagadoPersonal = 0m, adelantosOtorgados = 0m;

            // 7.1 Nómina / Pagos a Personal y Choferes
            try
            {
                var nomRows = await conn.QueryAsync<dynamic>($@"
                    SELECT p.Id, ISNULL(p.FechaPago, p.CreatedAt) AS Fecha, ISNULL(u.NombreCompleto, 'Personal') AS Persona,
                           ISNULL(p.TipoBeneficiario, 'PERSONAL') AS Tipo, ISNULL(p.TotalBrutoUSD, 0) AS BrutoUSD,
                           ISNULL(p.TotalNetoUSD, 0) AS NetoUSD, ISNULL(p.EstadoPago, 'PENDIENTE') AS Estado, p.Observaciones
                    FROM TB_PAGOS_USUARIOS p
                    LEFT JOIN TB_USUARIOS u ON p.UsuarioId = u.Id
                    WHERE {BuildCicloOrDatePredicate("p", "ISNULL(p.FechaPago, p.CreatedAt)")}
                      AND UPPER(ISNULL(p.EstadoPago, '')) <> 'ANULADO'",
                    queryParams);
                foreach (var n in nomRows)
                {
                    decimal mUsd = Convert.ToDecimal(n.BrutoUSD) > 0m ? Convert.ToDecimal(n.BrutoUSD) : Convert.ToDecimal(n.NetoUSD);
                    string est = Convert.ToString(n.Estado) ?? "PENDIENTE";
                    gastoNomina += mUsd;
                    if (est.Equals("PAGADO", StringComparison.OrdinalIgnoreCase)) pagadoPersonal += Convert.ToDecimal(n.NetoUSD);
                    gastosLista.Add(new GastoOperativoAdminItemDto
                    {
                        Categoria = "NOMINA",
                        Fecha = Convert.ToDateTime(n.Fecha),
                        Referencia = $"Nómina #{n.Id}",
                        Concepto = $"Pago {n.Tipo}" + (n.Observaciones != null ? $" — {n.Observaciones}" : ""),
                        Entidad = (string)n.Persona,
                        MontoUSD = mUsd,
                        MontoBs = Math.Round(mUsd * tasaBcv, 2),
                        Estado = est
                    });
                }
            }
            catch { }

            // 7.2 Combustible
            try
            {
                var combRows = await conn.QueryAsync<dynamic>($@"
                    SELECT h.Id, h.Fecha, h.TipoMovimiento, h.TipoCombustible, ISNULL(h.Litros, 0) AS Litros,
                           ISNULL(h.CostoPorLitroUSD, 0) AS CostoLitro, ISNULL(c.Placa, ISNULL(h.Proveedor, 'Flota')) AS Entidad, h.Observaciones
                    FROM TB_COMBUSTIBLE_HISTORIAL h
                    LEFT JOIN TB_CAMIONES c ON h.CamionId = c.Id
                    WHERE {BuildDatePredicate("h.Fecha")}
                      AND ISNULL(h.CostoPorLitroUSD, 0) > 0 AND ISNULL(h.Litros, 0) > 0",
                    queryParams);
                foreach (var cb in combRows)
                {
                    decimal mUsd = Math.Round(Convert.ToDecimal(cb.Litros) * Convert.ToDecimal(cb.CostoLitro), 2);
                    gastoComb += mUsd;
                    gastosLista.Add(new GastoOperativoAdminItemDto
                    {
                        Categoria = "COMBUSTIBLE",
                        Fecha = Convert.ToDateTime(cb.Fecha),
                        Referencia = $"Comb. #{cb.Id}",
                        Concepto = $"{cb.TipoCombustible} ({Convert.ToDecimal(cb.Litros):N1} L × ${Convert.ToDecimal(cb.CostoLitro):N2})",
                        Entidad = (string)cb.Entidad,
                        MontoUSD = mUsd,
                        MontoBs = Math.Round(mUsd * tasaBcv, 2),
                        Estado = Convert.ToString(cb.TipoMovimiento) ?? "REGISTRADO"
                    });
                }
            }
            catch { }

            // 7.3 Mantenimiento de Camiones
            try
            {
                var mantRows = await conn.QueryAsync<dynamic>($@"
                    SELECT m.Id, m.FechaEvento AS Fecha, ISNULL(m.Titulo, m.TipoEvento) AS Concepto,
                           ISNULL(c.Placa, 'Camión') AS Placa, ISNULL(m.CostoTotalUSD, 0) AS CostoUSD, ISNULL(m.Estado, 'REGISTRADO') AS Estado
                    FROM TB_MANTENIMIENTO_CAMIONES m
                    LEFT JOIN TB_CAMIONES c ON m.CamionId = c.Id
                    WHERE {BuildDatePredicate("m.FechaEvento")}
                      AND ISNULL(m.CostoTotalUSD, 0) > 0",
                    queryParams);
                foreach (var mt in mantRows)
                {
                    decimal mUsd = Convert.ToDecimal(mt.CostoUSD);
                    gastoMant += mUsd;
                    gastosLista.Add(new GastoOperativoAdminItemDto
                    {
                        Categoria = "MANTENIMIENTO",
                        Fecha = Convert.ToDateTime(mt.Fecha),
                        Referencia = $"Mant. #{mt.Id}",
                        Concepto = Convert.ToString(mt.Concepto) ?? "Mantenimiento",
                        Entidad = (string)mt.Placa,
                        MontoUSD = mUsd,
                        MontoBs = Math.Round(mUsd * tasaBcv, 2),
                        Estado = Convert.ToString(mt.Estado) ?? "REGISTRADO"
                    });
                }
            }
            catch { }

            // 7.4 Repuestos
            try
            {
                var repRows = await conn.QueryAsync<dynamic>($@"
                    SELECT mr.Id, mr.Fecha, ISNULL(r.Nombre, 'Repuesto') AS Repuesto, ISNULL(mr.Cantidad, 0) AS Cant,
                           ISNULL(mr.CostoUnitarioUSD, 0) AS CostoU, ISNULL(c.Placa, 'Taller') AS Entidad, mr.TipoMovimiento
                    FROM TB_MOVIMIENTOS_REPUESTOS mr
                    LEFT JOIN TB_INVENTARIO_REPUESTOS r ON mr.RepuestoId = r.Id
                    LEFT JOIN TB_CAMIONES c ON mr.CamionId = c.Id
                    WHERE {BuildDatePredicate("mr.Fecha")}
                      AND UPPER(ISNULL(mr.TipoMovimiento, '')) LIKE 'SALIDA%'
                      AND ISNULL(mr.CostoUnitarioUSD, 0) > 0",
                    queryParams);
                foreach (var rp in repRows)
                {
                    decimal mUsd = Math.Round(Convert.ToDecimal(rp.Cant) * Convert.ToDecimal(rp.CostoU), 2);
                    gastoRep += mUsd;
                    gastosLista.Add(new GastoOperativoAdminItemDto
                    {
                        Categoria = "REPUESTOS",
                        Fecha = Convert.ToDateTime(rp.Fecha),
                        Referencia = $"Rep. #{rp.Id}",
                        Concepto = $"{rp.Repuesto} (×{Convert.ToDecimal(rp.Cant):N0})",
                        Entidad = (string)rp.Entidad,
                        MontoUSD = mUsd,
                        MontoBs = Math.Round(mUsd * tasaBcv, 2),
                        Estado = "CONSUMIDO"
                    });
                }
            }
            catch { }

            // 7.4.5 Gastos Operativos WhatsApp (solo grupos marcados IncluirEnPyL = 1 y módulo SaaS activo; opcional en UI)
            decimal gastoWhatsApp = 0m;
            if (_tenantService == null || _tenantService.TieneModulo("MOD_CONTROL_GASTOS"))
            {
                try
                {
                    var waRows = await conn.QueryAsync<dynamic>($@"
                        SELECT o.Id, o.Fecha, g.Nombre AS GrupoNombre, ISNULL(c.Nombre, 'General') AS CatNombre,
                               o.Descripcion, ISNULL(o.ReportadoPorNombre, 'WhatsApp') AS Reportante,
                               ISNULL(o.MontoUSD, 0) AS MontoUSD, ISNULL(o.MontoBs, 0) AS MontoBs, o.Estado
                        FROM TB_GASTOS_OPERATIVOS o
                        INNER JOIN TB_GRUPOS_GASTOS g ON g.Id = o.GrupoGastoId
                        LEFT JOIN TB_CATEGORIAS_GASTOS c ON c.Id = o.CategoriaId
                        WHERE g.IncluirEnPyL = 1
                          AND o.Estado IN ('APROBADO', 'EXCEDE_LIMITE')
                          AND {BuildDatePredicate("o.Fecha")}",
                        queryParams);
                    foreach (var w in waRows)
                    {
                        decimal mUsd = Convert.ToDecimal(w.MontoUSD);
                        decimal mBs = Convert.ToDecimal(w.MontoBs);
                        if (mUsd <= 0m) continue;
                        gastoWhatsApp += mUsd;
                        gastosLista.Add(new GastoOperativoAdminItemDto
                        {
                            Categoria = "WHATSAPP",
                            Fecha = Convert.ToDateTime(w.Fecha),
                            Referencia = $"WA #{w.Id}",
                            Concepto = $"[{w.GrupoNombre} · {w.CatNombre}] {w.Descripcion}",
                            Entidad = Convert.ToString(w.Reportante) ?? "WhatsApp",
                            MontoUSD = mUsd,
                            MontoBs = mBs > 0m ? mBs : Math.Round(mUsd * tasaBcv, 2),
                            Estado = Convert.ToString(w.Estado) ?? "APROBADO"
                        });
                    }
                }
                catch { }
            }

            // 7.5 Adelantos otorgados en el período (solo para Flujo de Caja)
            try
            {
                adelantosOtorgados = await conn.ExecuteScalarAsync<decimal?>(
                    $"SELECT SUM(ISNULL(MontoTotalUSD, 0)) FROM TB_ADELANTOS WHERE {BuildDatePredicate("FechaSolicitud")} AND UPPER(ISNULL(Estado, '')) <> 'ANULADO'",
                    queryParams) ?? 0m;
            }
            catch { }

            // 8. Consolidar totales P&L, Rentabilidad y Volumen
            decimal totalEntrados = totalEntradosFisicos;
            decimal costoLecheTotal = costoRutaUSD;
            decimal precioPromCompra = litrosRuta > 0m ? Math.Round(costoLecheTotal / litrosRuta, 4) : 0m;
            decimal ingresosVentas = cobrosResumen.TotalFacturadoUSD;
            // Promedio de venta SOLO sobre RUTA (sin mezclar con flete de TRANSPORTE)
            decimal precioPromVenta = litrosVendidosRuta > 0m
                ? Math.Round(ingresosVentaRutaUSD / litrosVendidosRuta, 4)
                : (litrosFleteTransp > 0m ? Math.Round(ingresosFleteTranspUSD / litrosFleteTransp, 4) : 0m);
            decimal precioPromFlete = litrosFleteTransp > 0m
                ? Math.Round(ingresosFleteTranspUSD / litrosFleteTransp, 4)
                : 0m;

            decimal mermaTotalLts = totalMermaRuta + totalMermaQuesera + mermaSiloLitros;
            decimal costoMermaUSD = Math.Round(mermaTotalLts * precioPromCompra, 2);
            foreach (var m in mermasDetalle)
            {
                m.ValorEstimadoUSD = Math.Round(Math.Abs(m.DiferenciaLitros) * precioPromCompra, 2);
            }

            decimal margenBrutoUSD = ingresosVentas - costoLecheTotal;
            decimal totalGastosOp = gastoNomina + gastoComb + gastoMant + gastoRep;
            decimal margenNetoUSD = margenBrutoUSD - totalGastosOp;
            decimal flujoCajaNeto = cobrosResumen.TotalCobradoUSD - pagosFincasResumen.TotalPagadoUSD - pagadoPersonal - gastoComb - gastoMant - gastoRep;

            foreach (var d in diarioMap.Values)
            {
                d.NetoDia = d.TotalEntradas - d.SalidasQueseras;
            }

            return new AdministracionRadiografiaDto
            {
                CicloId = resolvedCicloId,
                CicloIds = resolvedCicloIds,
                CantidadSemanas = resolvedCicloIds.Count > 0 ? resolvedCicloIds.Count : Math.Max(1, (int)Math.Ceiling(((fFin - fInicio).TotalDays + 1) / 7.0)),
                CodigoCiclo = codigoCiclo,
                FechaInicio = fInicio,
                FechaFin = fFin,
                TasaBcv = tasaBcv,
                TipoServicioFiltro = tipoServicio,
                PrecioTransporteAplicadoOverride = precioTransporteOverride,
                ResumenPL = new ResumenFinancieroAdminDto
                {
                    IngresosVentasUSD = Math.Round(ingresosVentas, 2),
                    IngresosVentasBs = Math.Round(ingresosVentas * tasaBcv, 2),
                    PrecioPromedioVentaUSD = precioPromVenta,
                    IngresosVentaRutaUSD = Math.Round(ingresosVentaRutaUSD, 2),
                    LitrosVendidosRuta = litrosVendidosRuta,
                    IngresosFleteTransporteUSD = Math.Round(ingresosFleteTranspUSD, 2),
                    LitrosFleteTransporte = litrosFleteTransp,
                    PrecioPromedioFleteUSD = precioPromFlete,
                    CostoLecheRutaUSD = Math.Round(costoRutaUSD, 2),
                    CostoLecheTransporteUSD = Math.Round(costoTranspUSD, 2),
                    CostoLecheTotalUSD = Math.Round(costoLecheTotal, 2),
                    CostoLecheTotalBs = Math.Round(costoLecheTotal * tasaBcv, 2),
                    PrecioPromedioCompraUSD = precioPromCompra,
                    MargenBrutoUSD = Math.Round(margenBrutoUSD, 2),
                    MargenBrutoBs = Math.Round(margenBrutoUSD * tasaBcv, 2),
                    MargenBrutoPct = ingresosVentas > 0m ? Math.Round((margenBrutoUSD / ingresosVentas) * 100m, 2) : 0m,
                    MargenBrutoPorLitroUSD = totalEntrados > 0m ? Math.Round(margenBrutoUSD / totalEntrados, 4) : 0m,
                    GastoNominaUSD = Math.Round(gastoNomina, 2),
                    GastoCombustibleUSD = Math.Round(gastoComb, 2),
                    GastoMantenimientoUSD = Math.Round(gastoMant, 2),
                    GastoRepuestosUSD = Math.Round(gastoRep, 2),
                    GastoWhatsAppUSD = Math.Round(gastoWhatsApp, 2),
                    CostoMermaValorizadaUSD = costoMermaUSD,
                    TotalGastosOperativosUSD = Math.Round(totalGastosOp, 2),
                    TotalGastosOperativosBs = Math.Round(totalGastosOp * tasaBcv, 2),
                    MargenNetoUSD = Math.Round(margenNetoUSD, 2),
                    MargenNetoBs = Math.Round(margenNetoUSD * tasaBcv, 2),
                    MargenNetoPct = ingresosVentas > 0m ? Math.Round((margenNetoUSD / ingresosVentas) * 100m, 2) : 0m,
                    GananciaNetaPorLitroUSD = totalEntrados > 0m ? Math.Round(margenNetoUSD / totalEntrados, 4) : 0m,
                    TotalCobradoCompaniasUSD = Math.Round(cobrosResumen.TotalCobradoUSD, 2),
                    TotalPagadoFincasUSD = Math.Round(pagosFincasResumen.TotalPagadoUSD, 2),
                    TotalPagadoPersonalUSD = Math.Round(pagadoPersonal, 2),
                    TotalAdelantosOtorgadosUSD = Math.Round(adelantosOtorgados, 2),
                    FlujoCajaNetoUSD = Math.Round(flujoCajaNeto, 2),
                    FlujoCajaNetoBs = Math.Round(flujoCajaNeto * tasaBcv, 2)
                },
                Volumen = new ResumenVolumenAdminDto
                {
                    LitrosEntradosRuta = litrosRuta,
                    LitrosEntradosTransporte = litrosTransp,
                    TotalLitrosEntrados = totalEntrados,
                    LitrosVaca = litrosVaca,
                    LitrosBufala = litrosBufala,
                    LitrosAcida = litrosAcida,
                    LitrosDiferidos = litrosDif,
                    StockInicialSilos = bal.StockInicialTanque,
                    EntradasSilos = bal.TotalEntradasTanque,
                    SalidasQueseras = bal.TotalSalidasTanque,
                    EntregasDirectas = bal.TotalEntregasDirectas,
                    AjusteFinalSilo = ajusteFinalSilo,
                    MotivoAjusteFinalSilo = bal.MotivoAjusteFinalSilo,
                    StockFinalSilos = bal.StockActualTanque,
                    TotalLitrosSalidos = cobrosResumen.TotalLitrosDespachados,
                    TotalLitrosRecibidosQueseras = cobrosResumen.TotalLitrosRecibidos,
                    MermaRutaLitros = totalMermaRuta,
                    MermaQueseraLitros = totalMermaQuesera,
                    MermaSiloLitros = mermaSiloLitros,
                    MermaTotalLitros = mermaTotalLts,
                    PorcentajeMermaTotal = totalEntrados > 0m ? Math.Round((mermaTotalLts / totalEntrados) * 100m, 2) : 0m
                },
                Confirmaciones = confirmaciones,
                MovimientosSinConfirmar = movimientosSinConfirmar.OrderByDescending(x => x.Fecha).ToList(),
                Diario = diarioMap.Values.OrderBy(d => d.Fecha).ToList(),
                MermasDetalle = mermasDetalle.OrderByDescending(m => m.Fecha).ToList(),
                PagosFincasResumen = pagosFincasResumen,
                PagosFincas = pagosFincasLista,
                CobrosCompaniasResumen = cobrosResumen,
                CobrosCompanias = cobrosLista,
                DespachosIngresosDetalle = despachosIngresosDetalle.OrderByDescending(x => x.Fecha).ThenBy(x => x.CompaniaNombre).ToList(),
                AbonosCompaniasDetalle = abonosLista,
                GastosOperativos = gastosLista.OrderByDescending(g => g.Fecha).ToList()
            };
        }

        public async Task<int> ActualizarPrecioDespachoAsync(
            int despachoId,
            decimal precioLitroUSD,
            bool aplicarATodosEnCiclo,
            int? usuarioId,
            IReadOnlyList<int>? cicloIds = null)
        {
            using var conn = new SqlConnection(_connectionString);
            if (!aplicarATodosEnCiclo)
            {
                return await conn.ExecuteAsync(@"
                    UPDATE TB_CONTROL_COMPANIAS
                    SET PrecioLitroUSD = @precio,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = ISNULL(@usuarioId, ModifiedBy)
                    WHERE Id = @id",
                    new { id = despachoId, precio = precioLitroUSD, usuarioId });
            }

            var refRow = await conn.QueryFirstOrDefaultAsync<dynamic>(@"
                SELECT CompaniaId, CicloId, ISNULL(TipoLeche, 'VACA') AS TipoLeche
                FROM TB_CONTROL_COMPANIAS
                WHERE Id = @id",
                new { id = despachoId });

            if (refRow == null) return 0;

            var targetCicloIds = (cicloIds ?? Array.Empty<int>()).Where(c => c > 0).Distinct().ToList();
            if (targetCicloIds.Count > 1)
            {
                return await conn.ExecuteAsync(@"
                    UPDATE TB_CONTROL_COMPANIAS
                    SET PrecioLitroUSD = @precio,
                        ModifiedAt = GETDATE(),
                        ModifiedBy = ISNULL(@usuarioId, ModifiedBy)
                    WHERE CompaniaId = @companiaId
                      AND ISNULL(TipoLeche, 'VACA') = @tipoLeche
                      AND CicloId IN @targetCicloIds",
                    new
                    {
                        precio = precioLitroUSD,
                        usuarioId,
                        companiaId = (int)refRow.CompaniaId,
                        targetCicloIds,
                        tipoLeche = (string)refRow.TipoLeche
                    });
            }

            return await conn.ExecuteAsync(@"
                UPDATE TB_CONTROL_COMPANIAS
                SET PrecioLitroUSD = @precio,
                    ModifiedAt = GETDATE(),
                    ModifiedBy = ISNULL(@usuarioId, ModifiedBy)
                WHERE CompaniaId = @companiaId
                  AND ISNULL(TipoLeche, 'VACA') = @tipoLeche
                  AND ((@cicloId IS NOT NULL AND CicloId = @cicloId) OR (@cicloId IS NULL AND Id = @id))",
                new
                {
                    id = despachoId,
                    precio = precioLitroUSD,
                    usuarioId,
                    companiaId = (int)refRow.CompaniaId,
                    cicloId = refRow.CicloId != null ? (int?)Convert.ToInt32(refRow.CicloId) : null,
                    tipoLeche = (string)refRow.TipoLeche
                });
        }
    }
}
