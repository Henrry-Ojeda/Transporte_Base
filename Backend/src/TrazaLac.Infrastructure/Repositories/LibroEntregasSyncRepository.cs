using System;
using System.Data;
using System.Threading.Tasks;
using Dapper;
using Microsoft.Data.SqlClient;

namespace TrazaLac.Infrastructure.Repositories
{
    public interface ILibroEntregasSyncRepository
    {
        Task<int> EliminarPorControlRutaAsync(SqlConnection connection, long controlRutaId, IDbTransaction? transaction = null);
        Task<int> EliminarPorControlCompaniaAsync(SqlConnection connection, long controlCompaniaId, int? companiaIdFallback = null, int? choferIdFallback = null, DateTime? fechaFallback = null, IDbTransaction? transaction = null);
        Task RecalcularMetricasReceptoriaTicketAsync(SqlConnection connection, long controlRutaId, int usuarioId, IDbTransaction? transaction = null);
    }

    /// <summary>
    /// Costura única para sincronizar eliminaciones y recálculos sobre TB_ENTREGAS_COMPANIA
    /// respetando el orden seguro de FKs (TB_ENTREGAS_COMPANIA antes que TB_CONTROL_COMPANIAS / TB_CONTROL_RUTAS)
    /// y evitando colisiones por búsquedas LIKE '%#id%'.
    /// </summary>
    public class LibroEntregasSyncRepository : ILibroEntregasSyncRepository
    {
        public async Task<int> EliminarPorControlRutaAsync(SqlConnection connection, long controlRutaId, IDbTransaction? transaction = null)
        {
            if (controlRutaId <= 0) return 0;

            // Primero eliminar por FK directa (ControlRutaId) o por ControlCompaniaId perteneciente a este ticket.
            // Solo como fallback para filas legacy sin FK, exigir delimitador exacto (evita colisión #12 vs #120).
            const string sql = @"
                DELETE FROM TB_ENTREGAS_COMPANIA
                WHERE ControlRutaId = @controlRutaId
                   OR ControlCompaniaId IN (SELECT Id FROM TB_CONTROL_COMPANIAS WHERE ControlRutaId = @controlRutaId)
                   OR (
                        ControlRutaId IS NULL
                        AND (
                            Observacion LIKE '%Viaje #' + CAST(@controlRutaId AS VARCHAR(20)) + ' %'
                            OR Observacion LIKE '%Viaje #' + CAST(@controlRutaId AS VARCHAR(20)) + ')%'
                            OR Observacion LIKE '%Viaje #' + CAST(@controlRutaId AS VARCHAR(20))
                        )
                      );";

            return await connection.ExecuteAsync(sql, new { controlRutaId }, transaction);
        }

        public async Task<int> EliminarPorControlCompaniaAsync(
            SqlConnection connection,
            long controlCompaniaId,
            int? companiaIdFallback = null,
            int? choferIdFallback = null,
            DateTime? fechaFallback = null,
            IDbTransaction? transaction = null)
        {
            if (controlCompaniaId <= 0) return 0;

            // Prioridad absoluta: FK directa ControlCompaniaId
            var deleted = await connection.ExecuteAsync(
                "DELETE FROM TB_ENTREGAS_COMPANIA WHERE ControlCompaniaId = @controlCompaniaId;",
                new { controlCompaniaId },
                transaction);

            // Fallback estrictamente acotado para registros legacy sin ControlCompaniaId
            if (deleted == 0 && companiaIdFallback.HasValue && choferIdFallback.HasValue && fechaFallback.HasValue)
            {
                const string sqlLegacy = @"
                    DELETE TOP (1) FROM TB_ENTREGAS_COMPANIA
                    WHERE ControlCompaniaId IS NULL
                      AND CompaniaId = @companiaId
                      AND UsuarioId = @choferId
                      AND CAST(Fecha AS DATE) = CAST(@fecha AS DATE);";

                deleted += await connection.ExecuteAsync(sqlLegacy, new
                {
                    companiaId = companiaIdFallback.Value,
                    choferId = choferIdFallback.Value,
                    fecha = fechaFallback.Value.Date
                }, transaction);
            }

            return deleted;
        }

        public async Task RecalcularMetricasReceptoriaTicketAsync(
            SqlConnection connection,
            long controlRutaId,
            int usuarioId,
            IDbTransaction? transaction = null)
        {
            if (controlRutaId <= 0) return;

            const string sql = @"
                DECLARE @ltsRec INT = (
                    SELECT ISNULL(SUM(e.Litros), 0)
                    FROM TB_ENTREGAS_COMPANIA e
                    INNER JOIN TB_COMPANIAS c ON e.CompaniaId = c.Id
                    WHERE e.ControlRutaId = @controlRutaId
                      AND (ISNULL(c.EsPrincipal, 0) = 1 OR UPPER(c.Nombre) LIKE '%RECEPTORIA%' OR UPPER(c.Nombre) LIKE '%RECEPTORÍA%' OR UPPER(c.Nombre) LIKE '%PLANTA PRINCIPAL%')
                );

                UPDATE cr
                SET cr.LitrosRecibidosReceptoria = @ltsRec,
                    cr.TotalLitrosReceptoria = @ltsRec,
                    cr.DiferenciaReceptoria = cr.TotalLitrosFinca - @ltsRec,
                    cr.DiferenciaLitros = cr.TotalLitrosFinca - @ltsRec,
                    cr.MermaTotalLitros = cr.TotalLitrosFinca - @ltsRec,
                    cr.ModifiedAt = GETDATE(),
                    cr.ModifiedBy = @usuarioId
                FROM TB_CONTROL_RUTAS cr
                WHERE cr.Id = @controlRutaId;";

            await connection.ExecuteAsync(sql, new { controlRutaId, usuarioId }, transaction);
        }
    }
}
