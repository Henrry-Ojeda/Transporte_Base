using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Dapper;
using Microsoft.Data.SqlClient;
using TrazaLac.Core.Interfaces;
using TrazaLac.Core.Security;

namespace TrazaLac.Infrastructure.Security
{
    /// <summary>
    /// Módulo profundo de autorización RBAC + Módulos SaaS con caché en memoria por tenant/usuario (TTL 60s)
    /// e invalidación instantánea por versión al mutar roles o permisos.
    /// </summary>
    public class AutorizacionPermisosService : IAutorizacionPermisosService
    {
        private sealed record CacheEntry(List<(string PermisoCodigo, string ModuloCodigo)> Permisos, DateTime ExpiraUtc);

        private static readonly ConcurrentDictionary<string, long> TenantVersions = new(StringComparer.OrdinalIgnoreCase);
        private static readonly ConcurrentDictionary<string, CacheEntry> Cache = new(StringComparer.OrdinalIgnoreCase);
        private static readonly TimeSpan CacheTtl = TimeSpan.FromSeconds(60);

        private readonly ITenantService _tenantService;

        public AutorizacionPermisosService(ITenantService tenantService)
        {
            _tenantService = tenantService;
        }

        public async Task<bool> TieneAlgunPermisoAsync(int usuarioId, string rol, IEnumerable<string> permisosRequeridos)
        {
            var reqList = permisosRequeridos?.Where(p => !string.IsNullOrWhiteSpace(p)).ToArray() ?? Array.Empty<string>();
            if (reqList.Length == 0) return true;

            if (EsRolSuperPrivilegiado(rol))
                return true;

            if (usuarioId <= 0)
                return false;

            var connStr = _tenantService.GetConnectionString();
            if (string.IsNullOrWhiteSpace(connStr))
                return false;

            var tenantKey = ResolverTenantKey(connStr);
            var version = TenantVersions.GetOrAdd(tenantKey, 1L);
            var cacheKey = $"rbac_u_{tenantKey}_v{version}_{usuarioId}";
            var nowUtc = DateTime.UtcNow;

            List<(string PermisoCodigo, string ModuloCodigo)> permisosUsuario;
            if (Cache.TryGetValue(cacheKey, out var entry) && entry.ExpiraUtc > nowUtc)
            {
                permisosUsuario = entry.Permisos;
            }
            else
            {
                using var connection = new SqlConnection(connStr);
                const string sql = @"
                    SELECT p.Codigo AS PermisoCodigo, m.Codigo AS ModuloCodigo
                    FROM TB_USUARIOS u
                    INNER JOIN TB_ROL_PERMISOS rp
                        ON (u.RolId = rp.RolId OR (u.RolId IS NULL AND rp.RolId = (SELECT TOP 1 Id FROM TB_ROLES WHERE Codigo = u.Rol)))
                    INNER JOIN TB_PERMISOS p ON rp.PermisoId = p.Id
                    INNER JOIN TB_MODULOS m ON p.ModuloId = m.Id
                    WHERE u.Id = @usuarioId
                      AND u.Activo = 1
                      AND rp.Concedido = 1
                      AND p.Activo = 1
                      AND m.Activo = 1";

                permisosUsuario = (await connection.QueryAsync<(string PermisoCodigo, string ModuloCodigo)>(sql, new { usuarioId })).ToList();
                Cache[cacheKey] = new CacheEntry(permisosUsuario, nowUtc.Add(CacheTtl));

                // Limpieza perezosa si crece demasiado
                if (Cache.Count > 2000)
                {
                    foreach (var kv in Cache)
                    {
                        if (kv.Value.ExpiraUtc <= nowUtc)
                            Cache.TryRemove(kv.Key, out _);
                    }
                }
            }

            var modulosSaasActivos = _tenantService.GetModulosActivos();
            return EvaluarPermisosEfectivos(rol, permisosUsuario, reqList, modulosSaasActivos);
        }

        public void InvalidarCacheTenant()
        {
            var connStr = _tenantService.GetConnectionString();
            if (string.IsNullOrWhiteSpace(connStr)) return;
            var tenantKey = ResolverTenantKey(connStr);
            TenantVersions.AddOrUpdate(tenantKey, 2L, (_, current) => current + 1L);
        }

        /// <summary>
        /// Función pura (testeable in-process sin SQL) que evalúa la intersección RBAC ∩ Módulos SaaS.
        /// </summary>
        public static bool EvaluarPermisosEfectivos(
            string rol,
            IEnumerable<(string PermisoCodigo, string ModuloCodigo)> permisosUsuario,
            IEnumerable<string> permisosRequeridos,
            IEnumerable<string>? modulosSaasActivos)
        {
            var reqSet = new HashSet<string>(
                permisosRequeridos?.Where(p => !string.IsNullOrWhiteSpace(p)) ?? Enumerable.Empty<string>(),
                StringComparer.OrdinalIgnoreCase);

            if (reqSet.Count == 0) return true;
            if (EsRolSuperPrivilegiado(rol)) return true;

            foreach (var (permisoCodigo, moduloCodigo) in permisosUsuario ?? Enumerable.Empty<(string, string)>())
            {
                if (string.Equals(permisoCodigo, "ADMIN_TOTAL", StringComparison.OrdinalIgnoreCase))
                    return true;

                if (reqSet.Contains(permisoCodigo) &&
                    SaasModulePermissionMap.IsModuloRbacHabilitado(moduloCodigo, modulosSaasActivos))
                {
                    return true;
                }
            }

            return false;
        }

        private static bool EsRolSuperPrivilegiado(string? rol)
        {
            var r = (rol ?? string.Empty).Trim().ToUpperInvariant();
            return r == "ADMIN" || r == "SUPERADMIN" || r == "SUPER_ADMIN" || r == "ADMINISTRADOR";
        }

        private static string ResolverTenantKey(string connStr)
        {
            return $"t_{connStr.GetHashCode(StringComparison.OrdinalIgnoreCase)}";
        }
    }
}
