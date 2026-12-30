using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Dapper;
using Microsoft.Data.SqlClient;
using TrazaLac.Core.DTOs;

namespace TrazaLac.Infrastructure.Services
{
    /// <summary>
    /// Guardián de seguridad para consultas SQL dinámicas de solo lectura (Text-to-SQL)
    /// del Asistente Virtual de TrazaLac. Garantiza:
    /// 1) Aislamiento estricto al tenant actual (cero cross-DB).
    /// 2) Cero escritura/DDL/EXEC (solo SELECT/WITH).
    /// 3) Cero exposición de contraseñas, secretos 2FA, API keys o tokens.
    /// 4) Cumplimiento estricto de RBAC (Admin accede a toda la BD de negocio; roles operativos solo a sus tablas/columnas autorizadas).
    /// </summary>
    public static class ChatSqlSeguroHelper
    {
        private static readonly ConcurrentDictionary<string, (DateTime ExpiresUtc, Dictionary<string, List<string>> Schema)> _schemaCache = new();

        private static readonly HashSet<string> TablasSiempreBloqueadas = new(StringComparer.OrdinalIgnoreCase)
        {
            "__SCHEMAVERSIONS",
            "__EFMIGRATIONSHISTORY",
            "SYS_DIAGRAMS",
            "SYSDIAGRAMS",
            "TB_PARAMETROS_SISTEMA",
            "TB_TOKENS_REVOCADOS",
            "TB_DISPOSITIVOS_FCM",
            "TB_VINCULACIONES_MOVIL"
        };

        private static readonly string[] FragmentosColumnaSecreta =
        {
            "password", "passwd", "twofactor", "totp", "secret", "salt",
            "token", "apikey", "api_key", "hash", "claveacceso", "pinvinculacion"
        };

        private static readonly string[] FragmentosColumnaFinanciera =
        {
            "precio", "monto", "sueldo", "salario", "costo", "saldo",
            "tasa", "tarifa", "totalneto", "totalusd", "totalbs", "abono",
            "deuda", "ganancia", "utilidad", "ingreso", "egreso", "facturad"
        };

        private static readonly string[] PalabrasSqlProhibidas =
        {
            "INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "CREATE", "TRUNCATE", "MERGE",
            "EXEC", "EXECUTE", "OPENROWSET", "OPENDATASOURCE", "OPENQUERY", "BULK",
            "INTO", "GRANT", "REVOKE", "DENY", "BACKUP", "RESTORE", "SHUTDOWN", "KILL",
            "DBCC", "WAITFOR", "USE", "RECONFIGURE", "XP_CMDSHELL", "SP_EXECUTESQL",
            "SP_OACREATE", "INFORMATION_SCHEMA", "MASTER", "MSDB", "TEMPDB", "MODEL", "SYS"
        };

        public static bool EsColumnaSecreta(string columna)
        {
            if (string.IsNullOrWhiteSpace(columna)) return true;
            var low = columna.Trim().ToLowerInvariant();
            return FragmentosColumnaSecreta.Any(f => low.Contains(f, StringComparison.Ordinal));
        }

        public static bool EsColumnaFinanciera(string columna)
        {
            if (string.IsNullOrWhiteSpace(columna)) return false;
            var low = columna.Trim().ToLowerInvariant();
            return FragmentosColumnaFinanciera.Any(f => low.Contains(f, StringComparison.Ordinal));
        }

        public static bool EsTablaPermitidaParaUsuario(
            string tabla,
            ChatUserContextDto userCtx,
            Func<string, string?, bool>? puedeTablaTenant = null)
        {
            if (string.IsNullOrWhiteSpace(tabla)) return false;
            var t = tabla.Trim().ToUpperInvariant();

            if (TablasSiempreBloqueadas.Contains(t)) return false;
            if (!t.StartsWith("TB_", StringComparison.Ordinal)) return false;
            if (puedeTablaTenant != null && !puedeTablaTenant(t, null)) return false;

            // Rol Admin / SuperAdmin tiene acceso de solo lectura a TODA la BD de negocio de la empresa
            if (userCtx.EsAdmin) return true;

            // Reglas RBAC estrictas para roles no administradores (default DENY)
            if (t.Contains("PAGO") || t.Contains("LIQUIDACION") || t.Contains("NOMINA") || t.Contains("TABULADOR"))
                return userCtx.PuedeFinanzas && (userCtx.PuedeLiquidaciones || userCtx.PuedeNomina);
            if (t.Contains("ADELANTO") || t.Contains("AMORTIZACION"))
                return userCtx.PuedeFinanzas && userCtx.PuedeAdelantos;
            if (t.Contains("ABONO") || t.Contains("DEUDA") || t.Contains("COBRANZA"))
                return userCtx.PuedeFinanzas && userCtx.PuedeCobranzas;
            if (t.Contains("GASTO") || t.Contains("WHATSAPP"))
                return userCtx.PuedeFinanzas && userCtx.PuedeGastos;
            if (t.Contains("BCV"))
                return userCtx.PuedeFinanzas && userCtx.PuedeBcv;
            if (t.Contains("HISTORIAL_PRECIO"))
                return userCtx.PuedeFinanzas;

            if (t.Contains("COMBUSTIBLE") || t.Contains("MANTENIMIENTO") || t.Contains("REPUESTO") || t.Contains("CAMION") || t.Contains("TALLER"))
                return userCtx.PuedeFlota;
            if (t.Contains("EXAMEN") || t.Contains("CALIDAD"))
                return userCtx.PuedeCalidad;
            if (t.Contains("CONTROL_COMPANIA") || t.Contains("ENTREGA") || t.Contains("TANQUE") || t.Contains("SILO") || t.Contains("BALANCE") || t.Contains("RECEPTORIA"))
                return userCtx.PuedeReceptoria;
            if (t.Contains("CONTROL_RUTA") || t.Contains("RUTA") || t.Contains("PLANIFICACION") || t.Contains("GPS") || t.Contains("SEGUIMIENTO") || t.Contains("INCIDENCIA") || t.Contains("TRASPASO"))
                return userCtx.PuedeRutas || userCtx.PuedeReceptoria;
            if (t.Contains("FINCA") || t.Contains("PROPIETARIO") || t.Contains("COMPANIA") || t.Contains("CONDUCTOR") || t.Contains("BANCO") || t.Contains("EMPRESA") || t.Contains("TIPO_SERVICIO"))
                return userCtx.PuedeCatalogos || userCtx.PuedeRutas || userCtx.PuedeReceptoria || userCtx.PuedeReportes;
            if (t.Contains("CICLO"))
                return true;
            if (t == "TB_USUARIOS")
                return userCtx.PuedeSistema || userCtx.PuedeRutas || userCtx.PuedeReceptoria || userCtx.PuedeFlota || userCtx.PuedeCatalogos;
            if (t.Contains("USUARIO") || t.Contains("ROL") || t.Contains("PERMISO") || t.Contains("ACCESO") || t.Contains("LOG_") || t.Contains("AUDITORIA"))
                return userCtx.PuedeSistema;

            return false;
        }

        public static async Task<Dictionary<string, List<string>>> CargarEsquemaPermitidoAsync(
            SqlConnection connection,
            string cacheKey,
            ChatUserContextDto userCtx,
            Func<string, string?, bool>? puedeTablaTenant = null)
        {
            Dictionary<string, List<string>> fullSchema;
            if (_schemaCache.TryGetValue(cacheKey, out var cached) && cached.ExpiresUtc > DateTime.UtcNow)
            {
                fullSchema = cached.Schema;
            }
            else
            {
                var rows = await connection.QueryAsync<dynamic>(@"
                    SELECT t.TABLE_NAME AS Tabla, c.COLUMN_NAME AS Columna
                    FROM INFORMATION_SCHEMA.TABLES t
                    INNER JOIN INFORMATION_SCHEMA.COLUMNS c
                        ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME
                    WHERE t.TABLE_TYPE = 'BASE TABLE' AND t.TABLE_SCHEMA = 'dbo'
                    ORDER BY t.TABLE_NAME, c.ORDINAL_POSITION");

                fullSchema = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
                foreach (var r in rows)
                {
                    string tbl = (string)r.Tabla;
                    string col = (string)r.Columna;
                    if (!fullSchema.TryGetValue(tbl, out var list))
                    {
                        list = new List<string>();
                        fullSchema[tbl] = list;
                    }
                    list.Add(col);
                }
                _schemaCache[cacheKey] = (DateTime.UtcNow.AddMinutes(10), fullSchema);
            }

            var permitido = new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
            foreach (var kv in fullSchema)
            {
                if (!EsTablaPermitidaParaUsuario(kv.Key, userCtx, puedeTablaTenant))
                    continue;

                var cols = kv.Value
                    .Where(c => !EsColumnaSecreta(c) && (userCtx.PuedeFinanzas || !EsColumnaFinanciera(c)))
                    .ToList();

                // Si no es Admin ni tiene permiso de Sistema, limitar TB_USUARIOS a columnas públicas de nombre/estado
                if (!userCtx.EsAdmin && !userCtx.PuedeSistema && string.Equals(kv.Key, "TB_USUARIOS", StringComparison.OrdinalIgnoreCase))
                {
                    cols = cols.Where(c =>
                        string.Equals(c, "Id", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(c, "NombreCompleto", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(c, "Activo", StringComparison.OrdinalIgnoreCase)).ToList();
                }

                if (cols.Count > 0)
                    permitido[kv.Key] = cols;
            }
            return permitido;
        }

        public static string FormatearEsquemaCompacto(Dictionary<string, List<string>> esquema)
        {
            var sb = new StringBuilder();
            foreach (var kv in esquema.OrderBy(k => k.Key, StringComparer.OrdinalIgnoreCase))
            {
                sb.AppendLine($"- {kv.Key}({string.Join(", ", kv.Value)})");
            }
            return sb.ToString();
        }

        public static (bool Valido, string SqlLimpio, string Motivo) ValidarSqlSoloLectura(
            string rawSql,
            HashSet<string> tablasPermitidas,
            ChatUserContextDto userCtx)
        {
            if (string.IsNullOrWhiteSpace(rawSql))
                return (false, string.Empty, "SQL vacío.");

            var sql = rawSql.Trim();
            // Quitar bloque markdown ```sql ... ``` si el modelo lo incluyó
            if (sql.StartsWith("```", StringComparison.Ordinal))
            {
                sql = Regex.Replace(sql, @"^```[a-zA-Z]*\s*", "");
                sql = Regex.Replace(sql, @"\s*```$", "").Trim();
            }
            // Permitir un único punto y coma final y removerlo
            if (sql.EndsWith(';'))
                sql = sql.TrimEnd(';').Trim();

            if (sql.Length > 4000)
                return (false, string.Empty, "Consulta demasiado extensa.");

            if (sql.Contains(';') || sql.Contains("--", StringComparison.Ordinal) || sql.Contains("/*", StringComparison.Ordinal) || sql.Contains("*/", StringComparison.Ordinal))
                return (false, string.Empty, "No se permiten comentarios ni múltiples sentencias SQL.");

            if (!Regex.IsMatch(sql, @"^(?:SELECT|WITH)\b", RegexOptions.IgnoreCase))
                return (false, string.Empty, "Solo se permiten consultas SELECT o WITH de solo lectura.");

            // Quitar literales de texto '...' para analizar identificadores y palabras clave sin falsos positivos
            var sinStrings = Regex.Replace(sql, @"'(?:''|[^'])*'", "''");

            foreach (var kw in PalabrasSqlProhibidas)
            {
                if (Regex.IsMatch(sinStrings, $@"\b{Regex.Escape(kw)}\b", RegexOptions.IgnoreCase))
                    return (false, string.Empty, $"Palabra reservada no permitida: {kw}.");
            }

            // Bloquear referencias cross-database de 3 partes (db.dbo.tabla)
            if (Regex.IsMatch(sinStrings, @"\b[a-zA-Z_][\w\[\]]*\s*\.\s*[a-zA-Z_][\w\[\]]*\s*\.\s*[a-zA-Z_][\w\[\]]*"))
                return (false, string.Empty, "No se permiten referencias a otras bases de datos.");

            // Bloquear acceso a columnas secretas (incluso para Admin)
            foreach (var sec in FragmentosColumnaSecreta)
            {
                if (Regex.IsMatch(sinStrings, $@"\b[\w]*{Regex.Escape(sec)}[\w]*\b", RegexOptions.IgnoreCase))
                    return (false, string.Empty, $"Acceso bloqueado a columna sensible ({sec}).");
            }

            // Bloquear columnas financieras si el usuario no tiene permiso financiero
            if (!userCtx.PuedeFinanzas)
            {
                foreach (var fin in FragmentosColumnaFinanciera)
                {
                    if (Regex.IsMatch(sinStrings, $@"\b[\w]*{Regex.Escape(fin)}[\w]*\b", RegexOptions.IgnoreCase))
                        return (false, string.Empty, $"Acceso bloqueado a columna financiera ({fin}) por permisos RBAC.");
                }
            }

            // Detectar nombres de CTEs definidos en la consulta para no confundirlos con tablas físicas
            var ctes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (Match mCte in Regex.Matches(sinStrings, @"(?:\bWITH|,)\s*\[?([A-Za-z_][A-Za-z0-9_]*)\]?\s*(?:\([^)]*\))?\s+AS\s*\(", RegexOptions.IgnoreCase))
            {
                ctes.Add(mCte.Groups[1].Value);
            }

            // Extraer todas las tablas usadas tras FROM / JOIN
            var tablasUsadas = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (Match mTbl in Regex.Matches(sinStrings, @"\b(?:FROM|JOIN)\s+(?!\()(?:\[?dbo\]?\s*\.\s*)?\[?([A-Za-z_][A-Za-z0-9_]*)\]?", RegexOptions.IgnoreCase))
            {
                var nombre = mTbl.Groups[1].Value.Trim();
                if (ctes.Contains(nombre)) continue;
                tablasUsadas.Add(nombre);
            }

            if (tablasUsadas.Count == 0)
                return (false, string.Empty, "La consulta debe referenciar al menos una tabla permitida.");

            foreach (var tbl in tablasUsadas)
            {
                if (!tablasPermitidas.Contains(tbl))
                    return (false, string.Empty, $"Tabla no autorizada para este usuario: {tbl}.");
            }

            return (true, sql, string.Empty);
        }
    }
}
