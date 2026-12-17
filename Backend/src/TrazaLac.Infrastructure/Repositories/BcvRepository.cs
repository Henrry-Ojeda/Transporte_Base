using System.Data;
using System.Globalization;
using System.Net.Http;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Dapper;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;
using TrazaLac.Core.Entities;

namespace TrazaLac.Infrastructure.Repositories
{
    public interface IBcvRepository
    {
        Task<HistorialBcv?> ObtenerTasaHoyAsync(DateTime fecha);
        Task<HistorialBcv?> ObtenerTasaFechaAsync(DateTime fecha);
        Task<HistorialBcv?> ObtenerUltimaTasaAsync();
        Task<IEnumerable<HistorialBcv>> ObtenerHistorialAsync(int top = 1000);
        Task<int> RegistrarTasaAsync(RegistrarBcvDto dto, int? usuarioId = null);
        Task<int> GuardarTasaAsync(RegistrarBcvDto dto, int? usuarioId = null);
        Task<bool> EditarTasaAsync(int id, EditarBcvDto dto, int? usuarioId = null);
        Task<bool> EliminarTasaAsync(int id);
        Task<(int Insertados, decimal UltimaTasa, DateTime? UltimaFecha)> SincronizarFaltantesAsync(int? usuarioId = null, int diasVentanaMinima = 30);
    }

    public class BcvRepository : IBcvRepository
    {
        private readonly string _connectionString;
        public BcvRepository(IConfiguration configuration, TrazaLac.Core.Interfaces.ITenantService? tenantService = null)
        {
            _connectionString = tenantService?.GetConnectionString() 
                ?? configuration.GetConnectionString("DefaultConnection") 
                ?? configuration.GetConnectionString("BD_TRANSPORTE") 
                ?? "Server=localhost;Database=BD_TRANSPORTE;Trusted_Connection=True;TrustServerCertificate=True;";
        }

        public async Task<HistorialBcv?> ObtenerTasaHoyAsync(DateTime fecha)
        {
            return await ObtenerTasaFechaAsync(fecha);
        }

        public async Task<HistorialBcv?> ObtenerTasaFechaAsync(DateTime fecha)
        {
            using var connection = new SqlConnection(_connectionString);
            return await connection.QueryFirstOrDefaultAsync<HistorialBcv>(
                "SELECT TOP 1 * FROM TB_HISTORIAL_BCV WHERE CAST(Fecha AS DATE) = @fecha ORDER BY Id DESC, CreatedAt DESC", 
                new { fecha = fecha.Date });
        }

        public async Task<HistorialBcv?> ObtenerUltimaTasaAsync()
        {
            using var connection = new SqlConnection(_connectionString);
            return await connection.QueryFirstOrDefaultAsync<HistorialBcv>(
                "SELECT TOP 1 * FROM TB_HISTORIAL_BCV ORDER BY Fecha DESC, Id DESC, CreatedAt DESC");
        }

        public async Task<IEnumerable<HistorialBcv>> ObtenerHistorialAsync(int top = 1000)
        {
            using var connection = new SqlConnection(_connectionString);
            return await connection.QueryAsync<HistorialBcv>(
                "SELECT TOP (@top) * FROM TB_HISTORIAL_BCV ORDER BY Fecha DESC, Id DESC, CreatedAt DESC", 
                new { top });
        }

        public async Task<int> RegistrarTasaAsync(RegistrarBcvDto dto, int? usuarioId = null)
        {
            return await GuardarTasaAsync(dto, usuarioId);
        }

        public async Task<int> GuardarTasaAsync(RegistrarBcvDto dto, int? usuarioId = null)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                MERGE TB_HISTORIAL_BCV AS target
                USING (SELECT @fecha AS Fecha) AS source
                ON (CAST(target.Fecha AS DATE) = CAST(source.Fecha AS DATE))
                WHEN MATCHED THEN
                    UPDATE SET TasaDolarBs = @tasaDolarBs, Fuente = @fuente, Observacion = @observacion, CreatedBy = @usuarioId, CreatedAt = GETDATE()
                WHEN NOT MATCHED THEN
                    INSERT (Fecha, TasaDolarBs, Fuente, Observacion, CreatedBy, CreatedAt)
                    VALUES (@fecha, @tasaDolarBs, @fuente, @observacion, @usuarioId, GETDATE());
                SELECT TOP 1 Id FROM TB_HISTORIAL_BCV WHERE CAST(Fecha AS DATE) = @fecha;";

            var resId = await connection.ExecuteScalarAsync<int>(sql, new
            {
                fecha = dto.Fecha.Date,
                tasaDolarBs = dto.TasaDolarBs,
                fuente = dto.Fuente ?? "OFICIAL_BCV",
                observacion = dto.Observacion,
                usuarioId
            });

            // Actualizar automÃ¡ticamente todas las cuotas pendientes de adelantos activos al nuevo valor del dÃ³lar
            try
            {
                var sqlAdelantos = @"
                    UPDATE c
                    SET c.TasaBcvAplicada = @tasaDolarBs,
                        c.ModifiedAt = GETDATE(),
                        c.ModifiedBy = @usuarioId
                    FROM TB_ADELANTOS_CUOTAS c
                    INNER JOIN TB_ADELANTOS a ON c.AdelantoId = a.Id
                    WHERE a.Estado != 'PAGADO'
                      AND a.MontoPendienteUSD > 0.001
                      AND c.Estado != 'COBRADO'
                      AND c.Estado != 'ANULADA';";
                await connection.ExecuteAsync(sqlAdelantos, new { tasaDolarBs = dto.TasaDolarBs, usuarioId });
            }
            catch { }

            return resId;
        }

        public async Task<bool> EditarTasaAsync(int id, EditarBcvDto dto, int? usuarioId = null)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = @"
                UPDATE TB_HISTORIAL_BCV
                SET 
                    Fecha = COALESCE(@fecha, Fecha),
                    TasaDolarBs = COALESCE(@tasaDolarBs, TasaDolarBs),
                    Fuente = COALESCE(@fuente, Fuente),
                    Observacion = COALESCE(@observacion, Observacion),
                    CreatedBy = COALESCE(@usuarioId, CreatedBy)
                WHERE Id = @id";

            var rows = await connection.ExecuteAsync(sql, new
            {
                id,
                fecha = dto.Fecha?.Date,
                tasaDolarBs = dto.TasaDolarBs,
                fuente = dto.Fuente,
                observacion = dto.Observacion,
                usuarioId
            });

            if (dto.TasaDolarBs.HasValue && dto.TasaDolarBs.Value > 0)
            {
                try
                {
                    var sqlAdelantos = @"
                        UPDATE c
                        SET c.TasaBcvAplicada = @tasaDolarBs,
                            c.ModifiedAt = GETDATE(),
                            c.ModifiedBy = @usuarioId
                        FROM TB_ADELANTOS_CUOTAS c
                        INNER JOIN TB_ADELANTOS a ON c.AdelantoId = a.Id
                        WHERE a.Estado != 'PAGADO'
                          AND a.MontoPendienteUSD > 0.001
                          AND c.Estado != 'COBRADO'
                          AND c.Estado != 'ANULADA';";
                    await connection.ExecuteAsync(sqlAdelantos, new { tasaDolarBs = dto.TasaDolarBs.Value, usuarioId });
                }
                catch { }
            }

            return rows > 0;
        }

        public async Task<bool> EliminarTasaAsync(int id)
        {
            using var connection = new SqlConnection(_connectionString);
            var sql = "DELETE FROM TB_HISTORIAL_BCV WHERE Id = @id";
            var rows = await connection.ExecuteAsync(sql, new { id });
            return rows > 0;
        }

        public async Task<(int Insertados, decimal UltimaTasa, DateTime? UltimaFecha)> SincronizarFaltantesAsync(int? usuarioId = null, int diasVentanaMinima = 30)
        {
            using var connection = new SqlConnection(_connectionString);
            var existentesRaw = await connection.QueryAsync<DateTime>(
                "SELECT DISTINCT CAST(Fecha AS DATE) FROM TB_HISTORIAL_BCV");
            var existentes = new HashSet<DateTime>(existentesRaw.Select(d => d.Date));

            DateTime hoy = DateTime.Today;
            DateTime fechaDesde;
            if (existentes.Count > 0)
            {
                var maxExistente = existentes.Max();
                var ventana = hoy.AddDays(-Math.Max(7, diasVentanaMinima));
                fechaDesde = maxExistente < ventana ? maxExistente : ventana;
            }
            else
            {
                fechaDesde = hoy.AddDays(-Math.Max(30, diasVentanaMinima));
            }

            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
            http.DefaultRequestHeaders.UserAgent.ParseAdd("TrazaLac-BCV-Sync/1.0");
            var json = await http.GetStringAsync("https://ve.dolarapi.com/v1/historicos/dolares/oficial");

            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Array)
                return (0, 0m, null);

            var candidatos = new List<(DateTime Fecha, decimal Tasa)>();
            foreach (var el in doc.RootElement.EnumerateArray())
            {
                if (!el.TryGetProperty("fecha", out var fProp)) continue;
                var fStr = fProp.GetString();
                if (string.IsNullOrWhiteSpace(fStr)) continue;
                if (!DateTime.TryParseExact(fStr.Split('T')[0], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var fecha))
                    continue;

                decimal tasa = 0m;
                if (el.TryGetProperty("promedio", out var pProp) && pProp.ValueKind == JsonValueKind.Number)
                    tasa = pProp.GetDecimal();
                else if (el.TryGetProperty("venta", out var vProp) && vProp.ValueKind == JsonValueKind.Number)
                    tasa = vProp.GetDecimal();

                if (tasa <= 0m) continue;
                if (fecha.Date < fechaDesde.Date || fecha.Date > hoy.AddDays(1)) continue;
                if (existentes.Contains(fecha.Date)) continue;

                candidatos.Add((fecha.Date, Math.Round(tasa, 4)));
            }

            try
            {
                var liveJson = await http.GetStringAsync("https://ve.dolarapi.com/v1/dolares/oficial");
                using var liveDoc = JsonDocument.Parse(liveJson);
                if (liveDoc.RootElement.TryGetProperty("promedio", out var lp) && lp.ValueKind == JsonValueKind.Number)
                {
                    var liveTasa = Math.Round(lp.GetDecimal(), 4);
                    DateTime liveFecha = hoy;
                    if (liveDoc.RootElement.TryGetProperty("fechaActualizacion", out var lf) &&
                        !string.IsNullOrWhiteSpace(lf.GetString()) &&
                        DateTime.TryParse(lf.GetString()!.Split('T')[0], out var parsedLive))
                    {
                        liveFecha = parsedLive.Date;
                    }
                    if (liveTasa > 0m && !existentes.Contains(liveFecha) && !candidatos.Any(c => c.Fecha == liveFecha))
                    {
                        candidatos.Add((liveFecha, liveTasa));
                    }
                }
            }
            catch { }

            int insertados = 0;
            decimal ultimaTasa = 0m;
            DateTime? ultimaFecha = null;

            foreach (var item in candidatos.OrderBy(c => c.Fecha))
            {
                await connection.ExecuteAsync(@"
                    IF NOT EXISTS (SELECT 1 FROM TB_HISTORIAL_BCV WHERE CAST(Fecha AS DATE) = @fecha)
                    BEGIN
                        INSERT INTO TB_HISTORIAL_BCV (Fecha, TasaDolarBs, Fuente, Observacion, CreatedBy, CreatedAt)
                        VALUES (@fecha, @tasa, @fuente, @obs, @usuarioId, GETDATE());
                    END",
                    new
                    {
                        fecha = item.Fecha,
                        tasa = item.Tasa,
                        fuente = "BANCO CENTRAL DE VENEZUELA (BCV)",
                        obs = "Sincronización automática histórica (DolarAPI)",
                        usuarioId
                    });
                insertados++;
                ultimaTasa = item.Tasa;
                ultimaFecha = item.Fecha;
            }

            if (insertados > 0 && ultimaTasa > 0m)
            {
                try
                {
                    await connection.ExecuteAsync(@"
                        UPDATE c
                        SET c.TasaBcvAplicada = @tasaDolarBs,
                            c.ModifiedAt = GETDATE(),
                            c.ModifiedBy = @usuarioId
                        FROM TB_ADELANTOS_CUOTAS c
                        INNER JOIN TB_ADELANTOS a ON c.AdelantoId = a.Id
                        WHERE a.Estado != 'PAGADO'
                          AND a.MontoPendienteUSD > 0.001
                          AND c.Estado != 'COBRADO'
                          AND c.Estado != 'ANULADA';",
                        new { tasaDolarBs = ultimaTasa, usuarioId });
                }
                catch { }
            }
            else
            {
                var ult = await ObtenerUltimaTasaAsync();
                if (ult != null)
                {
                    ultimaTasa = ult.TasaDolarBs;
                    ultimaFecha = ult.Fecha;
                }
            }

            return (insertados, ultimaTasa, ultimaFecha);
        }
    }

}
