using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Data;
using System.Threading.Tasks;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using TrazaLac.Core.DTOs;

namespace TrazaLac.Infrastructure.Repositories
{
    /// <summary>
    /// Adaptador inmutable de Auditoría Operativa (solo lectura y append; intencionalmente sin métodos de borrado).
    /// </summary>
    public interface IAuditoriaOperativaRepository
    {
        Task RegistrarAsync(
            long? controlRutaId,
            string tipoEntidad,
            long? entidadId,
            string tipoAccion,
            string? valoresAnteriores,
            string? valoresNuevos,
            string? motivo,
            int usuarioId,
            SqlConnection? existingConnection = null,
            IDbTransaction? transaction = null);

        Task<IEnumerable<LogModificacionControlDto>> ConsultarPorTicketAsync(long controlRutaId);

        Task<IEnumerable<LogModificacionControlDto>> ConsultarGlobalAsync(
            DateTime? fechaDesde,
            DateTime? fechaHasta,
            string? tipoEntidad,
            string? busqueda,
            int limite = 200);
    }

    public class AuditoriaOperativaRepository : IAuditoriaOperativaRepository
    {
        private readonly string _connectionString;
        private static readonly ConcurrentDictionary<string, bool> _ensuredAuditSchema = new();

        public AuditoriaOperativaRepository(IConfiguration configuration, TrazaLac.Core.Interfaces.ITenantService? tenantService = null)
        {
            _connectionString = tenantService?.GetConnectionString()
                ?? configuration.GetConnectionString("DefaultConnection")
                ?? configuration.GetConnectionString("BD_TRANSPORTE")
                ?? "Server=localhost;Database=BD_TRANSPORTE;Trusted_Connection=True;TrustServerCertificate=True;";
        }

        private static async Task EnsureSchemaAsync(SqlConnection connection, IDbTransaction? transaction = null)
        {
            var dbKey = connection.Database ?? "default";
            if (_ensuredAuditSchema.ContainsKey(dbKey)) return;

            try
            {
                await connection.ExecuteAsync(@"
                    IF OBJECT_ID('dbo.TB_LOG_MODIFICACIONES_CONTROL', 'U') IS NULL
                    BEGIN
                        CREATE TABLE dbo.TB_LOG_MODIFICACIONES_CONTROL (
                            Id BIGINT IDENTITY(1,1) PRIMARY KEY,
                            ControlRutaId BIGINT NULL,
                            TipoEntidad NVARCHAR(80) NOT NULL,
                            EntidadId BIGINT NULL,
                            TipoAccion NVARCHAR(80) NOT NULL,
                            ValoresAnteriores NVARCHAR(MAX) NULL,
                            ValoresNuevos NVARCHAR(MAX) NULL,
                            Motivo NVARCHAR(500) NULL,
                            UsuarioId INT NULL,
                            Fecha DATETIME NOT NULL DEFAULT GETDATE()
                        );
                    END
                    ELSE
                    BEGIN
                        DECLARE @fkLog NVARCHAR(200);
                        SELECT TOP 1 @fkLog = fk.name
                        FROM sys.foreign_keys fk
                        WHERE fk.parent_object_id = OBJECT_ID('dbo.TB_LOG_MODIFICACIONES_CONTROL')
                          AND fk.referenced_object_id = OBJECT_ID('dbo.TB_CONTROL_RUTAS');
                        IF @fkLog IS NOT NULL
                            EXEC('ALTER TABLE dbo.TB_LOG_MODIFICACIONES_CONTROL DROP CONSTRAINT [' + @fkLog + ']');

                        IF EXISTS (
                            SELECT 1 FROM sys.columns
                            WHERE object_id = OBJECT_ID('dbo.TB_LOG_MODIFICACIONES_CONTROL')
                              AND name = 'ControlRutaId' AND is_nullable = 0
                        )
                            ALTER TABLE dbo.TB_LOG_MODIFICACIONES_CONTROL ALTER COLUMN ControlRutaId BIGINT NULL;
                    END", transaction: transaction);

                _ensuredAuditSchema[dbKey] = true;
            }
            catch { /* Tolerante: jamás bloquea operación principal */ }
        }

        public async Task RegistrarAsync(
            long? controlRutaId,
            string tipoEntidad,
            long? entidadId,
            string tipoAccion,
            string? valoresAnteriores,
            string? valoresNuevos,
            string? motivo,
            int usuarioId,
            SqlConnection? existingConnection = null,
            IDbTransaction? transaction = null)
        {
            try
            {
                if (existingConnection != null)
                {
                    await EnsureSchemaAsync(existingConnection, transaction);
                    await existingConnection.ExecuteAsync(@"
                        INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                        (ControlRutaId, TipoEntidad, EntidadId, TipoAccion, ValoresAnteriores, ValoresNuevos, Motivo, UsuarioId, Fecha)
                        VALUES (@controlRutaId, @tipoEntidad, @entidadId, @tipoAccion, @valoresAnteriores, @valoresNuevos, @motivo, @usuarioId, GETDATE());",
                        new { controlRutaId, tipoEntidad, entidadId, tipoAccion, valoresAnteriores, valoresNuevos, motivo, usuarioId },
                        transaction);
                    return;
                }

                using var connection = new SqlConnection(_connectionString);
                await EnsureSchemaAsync(connection);
                await connection.ExecuteAsync(@"
                    INSERT INTO TB_LOG_MODIFICACIONES_CONTROL
                    (ControlRutaId, TipoEntidad, EntidadId, TipoAccion, ValoresAnteriores, ValoresNuevos, Motivo, UsuarioId, Fecha)
                    VALUES (@controlRutaId, @tipoEntidad, @entidadId, @tipoAccion, @valoresAnteriores, @valoresNuevos, @motivo, @usuarioId, GETDATE());",
                    new { controlRutaId, tipoEntidad, entidadId, tipoAccion, valoresAnteriores, valoresNuevos, motivo, usuarioId });
            }
            catch { /* Auditoría best-effort: no debe interrumpir flujo operativo */ }
        }

        public async Task<IEnumerable<LogModificacionControlDto>> ConsultarPorTicketAsync(long controlRutaId)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureSchemaAsync(connection);
            const string sql = @"
                SELECT 
                    l.Id,
                    ISNULL(l.ControlRutaId, 0) AS ControlRutaId,
                    l.TipoEntidad,
                    l.EntidadId,
                    l.TipoAccion,
                    l.ValoresAnteriores,
                    l.ValoresNuevos,
                    l.Motivo,
                    l.UsuarioId,
                    ISNULL(u.NombreCompleto, ISNULL(u.Email, 'Sistema')) AS NombreUsuario,
                    ISNULL(u.Rol, 'SISTEMA') AS RolUsuario,
                    l.Fecha
                FROM TB_LOG_MODIFICACIONES_CONTROL l
                LEFT JOIN TB_USUARIOS u ON l.UsuarioId = u.Id
                WHERE l.ControlRutaId = @controlRutaId
                ORDER BY l.Fecha DESC, l.Id DESC";
            return await connection.QueryAsync<LogModificacionControlDto>(sql, new { controlRutaId });
        }

        public async Task<IEnumerable<LogModificacionControlDto>> ConsultarGlobalAsync(
            DateTime? fechaDesde,
            DateTime? fechaHasta,
            string? tipoEntidad,
            string? busqueda,
            int limite = 200)
        {
            using var connection = new SqlConnection(_connectionString);
            await EnsureSchemaAsync(connection);

            var entidadNorm = (tipoEntidad ?? "").Trim().ToUpperInvariant();
            DateTime? fechaHastaExclusiva = fechaHasta.HasValue ? fechaHasta.Value.Date.AddDays(1) : null;
            DateTime? fechaDesdeInicio = fechaDesde.HasValue ? fechaDesde.Value.Date : null;

            const string sql = @"
                SELECT TOP (@limite)
                    l.Id,
                    ISNULL(l.ControlRutaId, 0) AS ControlRutaId,
                    l.TipoEntidad,
                    l.EntidadId,
                    l.TipoAccion,
                    l.ValoresAnteriores,
                    l.ValoresNuevos,
                    l.Motivo,
                    l.UsuarioId,
                    ISNULL(u.NombreCompleto, ISNULL(u.Email, 'Sistema')) AS NombreUsuario,
                    ISNULL(u.Rol, 'SISTEMA') AS RolUsuario,
                    l.Fecha
                FROM TB_LOG_MODIFICACIONES_CONTROL l
                LEFT JOIN TB_USUARIOS u ON l.UsuarioId = u.Id
                WHERE 1 = 1
                  AND (@fechaDesdeInicio IS NULL OR l.Fecha >= @fechaDesdeInicio)
                  AND (@fechaHastaExclusiva IS NULL OR l.Fecha < @fechaHastaExclusiva)
                  AND (
                        @entidadNorm = ''
                        OR (@entidadNorm = 'RECEPTORIA' AND UPPER(ISNULL(l.TipoEntidad,'')) IN ('RECEPTORIA', 'RECEPTORIA_ENTREGA', 'ENTREGA_PLANTA'))
                        OR (@entidadNorm IN ('FINCA', 'FINCA_RUTA') AND UPPER(ISNULL(l.TipoEntidad,'')) IN ('FINCA', 'FINCA_RUTA'))
                        OR (@entidadNorm IN ('TICKET', 'CONTROL_RUTA') AND UPPER(ISNULL(l.TipoEntidad,'')) IN ('TICKET', 'CONTROL_RUTA'))
                        OR (@entidadNorm IN ('CONTROL_COMPANIA', 'DESPACHO') AND UPPER(ISNULL(l.TipoEntidad,'')) IN ('CONTROL_COMPANIA', 'DESPACHO'))
                        OR (@entidadNorm = 'ENTREGA_PLANTA' AND UPPER(ISNULL(l.TipoEntidad,'')) IN ('ENTREGA_PLANTA', 'RECEPTORIA_ENTREGA'))
                        OR UPPER(ISNULL(l.TipoEntidad,'')) = @entidadNorm
                  )
                  AND (@busqueda IS NULL OR @busqueda = '' 
                       OR l.Motivo LIKE '%' + @busqueda + '%' 
                       OR l.TipoAccion LIKE '%' + @busqueda + '%' 
                       OR l.TipoEntidad LIKE '%' + @busqueda + '%'
                       OR l.ValoresAnteriores LIKE '%' + @busqueda + '%'
                       OR l.ValoresNuevos LIKE '%' + @busqueda + '%'
                       OR CAST(ISNULL(l.ControlRutaId, 0) AS VARCHAR) LIKE '%' + @busqueda + '%' 
                       OR CAST(ISNULL(l.EntidadId, 0) AS VARCHAR) LIKE '%' + @busqueda + '%'
                       OR u.NombreCompleto LIKE '%' + @busqueda + '%')
                ORDER BY l.Fecha DESC, l.Id DESC";

            return await connection.QueryAsync<LogModificacionControlDto>(sql, new
            {
                limite = Math.Max(1, Math.Min(limite, 500)),
                fechaDesdeInicio,
                fechaHastaExclusiva,
                entidadNorm,
                busqueda
            });
        }
    }
}
