using System;
using System.Data;
using System.Threading.Tasks;
using Dapper;
using Microsoft.Data.SqlClient;

namespace TrazaLac.Infrastructure.Repositories
{
    /// <summary>
    /// Validaciones autoritativas de dominio para recolecciones en fincas:
    /// 1) Anti-duplicado diario: una misma finca puede ser recolectada varias veces en el día (mañana/tarde),
    ///    pero NUNCA con los mismos litros exactos + mismo tipo de leche + misma acidez en la misma fecha
    ///    (en cualquier ticket o por cualquier chofer).
    /// 2) Bloqueo temporal por otro chofer con ticket ABIERTO: si otro chofer ya recolectó la finca hoy
    ///    y su ticket aún sigue ABIERTO (sin enviar a Receptoría/Compañía ni cerrado), otro chofer no puede
    ///    recolectarla hasta que el primero cierre/envíe su ticket o exista solicitud extraordinaria aprobada.
    /// </summary>
    internal static class ValidacionRecoleccionHelper
    {
        /// <summary>
        /// Regla autoritativa de dominio para Tipo de Leche por finca:
        /// - Finca fija Solo Vaca -> SIEMPRE 'VACA' (ignora cualquier valor distinto enviado por clientes desactualizados).
        /// - Finca fija Solo Búfala -> SIEMPRE 'BUFALA'.
        /// - Finca Dual (AMBOS / TieneDosTiposLeche=1) -> respeta la elección solicitada ('VACA' o 'BUFALA').
        /// </summary>
        public static string ResolverTipoLecheSegunFinca(string? tipoLecheFinca, bool tieneDosTiposLeche, string? tipoLecheSolicitado)
        {
            var fincaNorm = (tipoLecheFinca ?? string.Empty).Trim().ToUpperInvariant();
            bool esDual = tieneDosTiposLeche
                || fincaNorm.Contains("AMBO")
                || fincaNorm.Contains("AMBA")
                || fincaNorm.Contains("DUAL")
                || (fincaNorm.Contains("VACA") && fincaNorm.Contains("BUFAL"));

            if (!esDual)
            {
                return fincaNorm.Contains("BUFAL") ? "BUFALA" : "VACA";
            }

            var solNorm = (tipoLecheSolicitado ?? string.Empty).Trim().ToUpperInvariant();
            return solNorm.Contains("BUFAL") ? "BUFALA" : "VACA";
        }

        public static async Task ValidarDuplicadoDiarioFincaLitrosAsync(
            SqlConnection connection,
            SqlTransaction? tx,
            int fincaId,
            DateTime fecha,
            decimal litros,
            string? tipoLeche,
            bool esAcida,
            long? excluirRutaId = null)
        {
            if (fincaId <= 0 || litros <= 0) return;

            var fechaTarget = fecha.Date;
            var tipoNorm = string.IsNullOrWhiteSpace(tipoLeche) ? "VACA" : tipoLeche.Trim().ToUpperInvariant();
            if (tipoNorm.Contains("BUFAL")) tipoNorm = "BUFALA";

            var duplicado = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                SELECT TOP 1
                    r.Id AS RutaId,
                    r.ControlRutaId AS ControlRutaId,
                    f.Nombre AS FincaNombre,
                    ISNULL(u.NombreCompleto, u.Username) AS ChoferNombre
                FROM TB_RUTAS_RECOLECCION r WITH (UPDLOCK, HOLDLOCK)
                INNER JOIN TB_FINCAS f ON f.Id = r.FincaId
                LEFT JOIN TB_CONTROL_RUTAS cr ON cr.Id = r.ControlRutaId
                LEFT JOIN TB_USUARIOS u ON u.Id = r.UsuarioId
                WHERE r.FincaId = @fincaId
                  AND CAST(r.Fecha AS DATE) = @fechaTarget
                  AND r.Litros = @litros
                  AND ISNULL(r.Litros, 0) > 0
                  AND UPPER(ISNULL(r.TipoLeche, 'VACA')) = @tipoNorm
                  AND ISNULL(r.EsAcida, 0) = @esAcida
                  AND UPPER(ISNULL(cr.Estado, '')) NOT IN ('ANULADO', 'ELIMINADO')
                  AND (@excluirRutaId IS NULL OR r.Id <> @excluirRutaId)
                ORDER BY r.Id ASC",
                new
                {
                    fincaId,
                    fechaTarget,
                    litros,
                    tipoNorm,
                    esAcida,
                    excluirRutaId = (excluirRutaId.HasValue && excluirRutaId.Value > 0) ? excluirRutaId : (long?)null
                },
                transaction: tx);

            if (duplicado != null)
            {
                string fincaNom = Convert.ToString(duplicado.FincaNombre) ?? $"Finca #{fincaId}";
                string choferNom = Convert.ToString(duplicado.ChoferNombre) ?? "otro conductor";
                long? ticketRef = duplicado.ControlRutaId != null ? (long)duplicado.ControlRutaId : (long?)null;
                string ticketTexto = ticketRef.HasValue && ticketRef.Value > 0 ? $"Ticket #{ticketRef.Value}" : $"Registro #{duplicado.RutaId}";
                string tipoDesc = $"{(tipoNorm == "BUFALA" ? "Búfala" : "Vaca")}{(esAcida ? " Ácida" : "")}";

                throw new InvalidOperationException(
                    $"Duplicado bloqueado: La finca {fincaNom} ya tiene un registro el {fechaTarget:dd/MM/yyyy} con exactamente {litros:N0} L ({tipoDesc}) en el {ticketTexto} ({choferNom}). Puede recolectar la misma finca en otro turno (mañana/tarde), pero nunca con los mismos litros exactos el mismo día.");
            }
        }

        public static async Task ValidarFincaBloqueadaPorOtroChoferAbiertoAsync(
            SqlConnection connection,
            SqlTransaction? tx,
            int fincaId,
            DateTime fecha,
            int choferEfectivoId,
            long? controlRutaIdActual,
            bool esAdminOSuper)
        {
            if (fincaId <= 0 || esAdminOSuper) return;

            var fechaTarget = fecha.Date;
            var yaRecogidaOtroAbierto = await connection.QueryFirstOrDefaultAsync<dynamic>(@"
                SELECT TOP 1
                    r.ControlRutaId AS ControlRutaId,
                    f.Nombre AS FincaNombre,
                    ISNULL(u.NombreCompleto, u.Username) AS ChoferNombre
                FROM TB_RUTAS_RECOLECCION r
                INNER JOIN TB_FINCAS f ON r.FincaId = f.Id
                LEFT JOIN TB_USUARIOS u ON r.UsuarioId = u.Id
                LEFT JOIN TB_CONTROL_RUTAS cr ON r.ControlRutaId = cr.Id
                WHERE r.FincaId = @fincaId
                  AND CAST(r.Fecha AS DATE) = @fechaTarget
                  AND ISNULL(r.Litros, 0) > 0
                  AND (r.ControlRutaId IS NULL OR r.ControlRutaId <> @controlRutaIdActual)
                  AND r.UsuarioId <> @choferEfectivoId
                  AND (
                        cr.Id IS NULL
                        OR (
                            ISNULL(cr.ProcesoActualId, 1) <= 1
                            AND UPPER(ISNULL(cr.Estado, '')) NOT IN (
                                'EN_RECEPTORIA', 'EN RECEPTORIA', 'EN RECEPTORÍA', 'RECEPCIONADO', 'RECIBIDO',
                                'FINALIZADO', 'CERRADO', 'ENTREGADO', 'CAMINO A COMPAÑIA', 'CAMINO A COMPANIA',
                                'POR VERIFICACIÓN', 'POR VERIFICACION', 'ANULADO', 'ELIMINADO'
                            )
                            AND UPPER(ISNULL(cr.Estado, '')) NOT LIKE '%RECEPT%'
                        )
                  )
                ORDER BY r.Id DESC",
                new
                {
                    fincaId,
                    fechaTarget,
                    controlRutaIdActual = controlRutaIdActual ?? 0L,
                    choferEfectivoId
                },
                transaction: tx);

            if (yaRecogidaOtroAbierto == null) return;

            var tieneExtraAprobada = await connection.ExecuteScalarAsync<int>(@"
                IF OBJECT_ID('TB_SOLICITUDES_RECOLECCION_EXTRAORDINARIA', 'U') IS NOT NULL
                    SELECT COUNT(1)
                    FROM TB_SOLICITUDES_RECOLECCION_EXTRAORDINARIA
                    WHERE FincaId = @fincaId
                      AND CAST(Fecha AS DATE) = @fechaTarget
                      AND ChoferSolicitanteId = @choferEfectivoId
                      AND UPPER(Estado) = 'APROBADA'
                ELSE
                    SELECT 0;",
                new { fincaId, fechaTarget, choferEfectivoId },
                transaction: tx);

            if (tieneExtraAprobada == 0)
            {
                string fNom = Convert.ToString(yaRecogidaOtroAbierto.FincaNombre) ?? $"Finca #{fincaId}";
                string cNom = Convert.ToString(yaRecogidaOtroAbierto.ChoferNombre) ?? "otro chofer";
                long? tOtro = yaRecogidaOtroAbierto.ControlRutaId != null ? (long)yaRecogidaOtroAbierto.ControlRutaId : (long?)null;
                string ticketDesc = tOtro.HasValue && tOtro.Value > 0 ? $" (Ticket #{tOtro.Value} abierto)" : "";

                throw new InvalidOperationException(
                    $"La finca {fNom} ya fue recolectada hoy por {cNom}{ticketDesc}. Ese bloqueo se mantiene hasta que el primer chofer envíe/cierre su ticket o tengas una autorización extraordinaria aprobada.");
            }
        }
    }
}
