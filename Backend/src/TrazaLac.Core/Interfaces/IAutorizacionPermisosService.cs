using System.Collections.Generic;
using System.Threading.Tasks;

namespace TrazaLac.Core.Interfaces
{
    public interface IAutorizacionPermisosService
    {
        /// <summary>
        /// Evalúa si el usuario tiene al menos uno de los permisos requeridos habilitados
        /// combinando RBAC del tenant y módulos SaaS activos (con caché en memoria por tenant/usuario).
        /// </summary>
        Task<bool> TieneAlgunPermisoAsync(int usuarioId, string rol, IEnumerable<string> permisosRequeridos);

        /// <summary>
        /// Invalida de inmediato la caché de permisos para todos los usuarios del tenant actual
        /// (llamar al mutar roles, permisos o usuarios).
        /// </summary>
        void InvalidarCacheTenant();
    }
}
