using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using TrazaLac.Core.Interfaces;

namespace TrazaLac.API.Security
{
    /// <summary>
    /// Adaptador HTTP delgado de autorización RBAC + Módulos SaaS.
    /// Delega la evaluación y caché por tenant/usuario a IAutorizacionPermisosService.
    /// </summary>
    [AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, AllowMultiple = true)]
    public class RequirePermissionAttribute : Attribute, IAsyncAuthorizationFilter
    {
        private readonly string[] _permisos;

        public RequirePermissionAttribute(params string[] permisos)
        {
            _permisos = permisos ?? Array.Empty<string>();
        }

        public async Task OnAuthorizationAsync(AuthorizationFilterContext context)
        {
            var user = context.HttpContext.User;
            if (user?.Identity == null || !user.Identity.IsAuthenticated)
            {
                context.Result = new UnauthorizedResult();
                return;
            }

            if (_permisos.Length == 0) return;

            var rol = (user.FindFirstValue(ClaimTypes.Role) ?? string.Empty).Trim().ToUpperInvariant();
            var userIdStr = user.FindFirstValue(ClaimTypes.NameIdentifier);
            int.TryParse(userIdStr, out var usuarioId);

            var authService = context.HttpContext.RequestServices.GetService<IAutorizacionPermisosService>();
            if (authService == null)
            {
                context.Result = new ObjectResult(new
                {
                    error = "PERMISO_DENEGADO",
                    message = "Servicio de autorización no disponible."
                }) { StatusCode = 403 };
                return;
            }

            try
            {
                var autorizado = await authService.TieneAlgunPermisoAsync(usuarioId, rol, _permisos);
                if (!autorizado)
                {
                    context.Result = new ObjectResult(new
                    {
                        error = "PERMISO_DENEGADO",
                        message = $"No tiene permisos suficientes o el módulo no está habilitado para esta empresa ({string.Join(", ", _permisos)})."
                    }) { StatusCode = 403 };
                }
            }
            catch
            {
                // Fail-closed ante error al consultar permisos
                context.Result = new ObjectResult(new
                {
                    error = "PERMISO_DENEGADO",
                    message = "No se pudieron verificar los permisos del usuario."
                }) { StatusCode = 403 };
            }
        }
    }
}
