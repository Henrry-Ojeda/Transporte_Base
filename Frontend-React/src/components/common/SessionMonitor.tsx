import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import Swal from 'sweetalert2';
import { useAuthStore } from '@/stores/authStore';
import {
  SESSION_TIMEOUT_KEY,
  SESSION_WARNING_KEY,
  SESSION_LAST_ACTIVITY_KEY,
  checkWebSessionExpired,
  getWebSessionTimeoutMinutes,
  isMobileOrPwaContext,
} from '@/api/client';
import {
  getAuthToken,
  getLastActivityValue,
  setLastActivityValue,
  subscribeWebSessionEvents,
} from '@/utils/webSessionGuard';

/**
 * Monitor de inactividad de sesión Web.
 * - En Móvil (PWA instalada en teléfono o rutas /movil, /app) la sesión NO expira.
 * - En Web usa sessionStorage efímero + guardia de reinicio: si se cierra el navegador o se reinicia
 *   la laptop, la sesión muere de inmediato.
 * - Lee la configuración guardada en "Tiempo de Sesión" (minutos y aviso previo, sin modo permanente).
 * - Revalida al volver a la pestaña (visibilitychange / focus) y sincroniza entre pestañas por BroadcastChannel.
 * - Aviso previo 30 segundos antes del cierre.
 */
export { SESSION_TIMEOUT_KEY, SESSION_WARNING_KEY, SESSION_LAST_ACTIVITY_KEY };

const WARNING_MS = 30_000;

export const getSessionTimeoutMinutes = (): number => getWebSessionTimeoutMinutes();

const isWarningEnabled = (): boolean => {
  const raw = localStorage.getItem(SESSION_WARNING_KEY) ?? localStorage.getItem('app_session_warning');
  return raw === null ? true : raw === 'true';
};

const getLastActivity = (): number => {
  return getLastActivityValue() ?? Date.now();
};

export const touchSessionActivity = () => {
  setLastActivityValue(Date.now(), true);
};

export const SessionMonitor: React.FC = () => {
  const location = useLocation();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const token = useAuthStore((s) => s.token);
  const logout = useAuthStore((s) => s.logout);
  const warningOpenRef = useRef(false);
  const lastWriteRef = useRef(0);

  // Solo en móvil (PWA standalone o rutas /movil, /app) la sesión no expira.
  // En Web (/fincas, /dashboard, etc.) SIEMPRE se aplica el tiempo de sesión configurado,
  // incluso si en el navegador quedó algún dato previo de móvil en localStorage.
  const esContextoMovil = isMobileOrPwaContext();

  useEffect(() => {
    if (!isAuthenticated || esContextoMovil) return;

    const cerrarSesion = (msg: string) => {
      warningOpenRef.current = false;
      if (Swal.isVisible()) Swal.close();
      logout(msg);
    };

    const validarAhora = (): boolean => {
      const currentToken = useAuthStore.getState().token || getAuthToken();
      const check = checkWebSessionExpired(currentToken);
      if (check.expired) {
        cerrarSesion(check.reason || 'Tu sesión ha expirado. Inicia sesión nuevamente.');
        return false;
      }
      return true;
    };

    // Verificación inmediata al montar o cambiar de ruta (p. ej. al reabrir el navegador días después)
    if (!validarAhora()) return;
    touchSessionActivity();

    const registrarActividad = () => {
      if (warningOpenRef.current) return; // durante el aviso solo cuenta el botón "Continuar"
      const now = Date.now();
      if (now - lastWriteRef.current > 1000) {
        // Antes de refrescar actividad, verificar que no haya expirado mientras el equipo estuvo suspendido
        if (!validarAhora()) return;
        lastWriteRef.current = now;
        touchSessionActivity();
      }
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        validarAhora();
      }
    };

    const unsubscribeChannel = subscribeWebSessionEvents({
      onLogout: (reason) => {
        if (useAuthStore.getState().isAuthenticated) {
          warningOpenRef.current = false;
          if (Swal.isVisible()) Swal.close();
          useAuthStore.getState().logout(reason || 'Tu sesión se cerró en otra pestaña.');
        }
      },
      onActivity: () => {
        if (warningOpenRef.current) {
          const minutos = getSessionTimeoutMinutes();
          const restante = minutos * 60_000 - (Date.now() - getLastActivity());
          if (restante > WARNING_MS) {
            warningOpenRef.current = false;
            Swal.close();
          }
        }
      },
    });

    const eventos: (keyof WindowEventMap)[] = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'];
    eventos.forEach((evt) => window.addEventListener(evt, registrarActividad, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    const mostrarAviso = (segundos: number) => {
      warningOpenRef.current = true;
      let tick: ReturnType<typeof setInterval> | undefined;
      Swal.fire({
        title: '¿Sigues ahí?',
        html: `Tu sesión se cerrará en <strong id="swalSegundosInactividad" style="color:#f87171;font-size:18px;">${segundos}</strong> segundos por inactividad.`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Continuar Sesión',
        cancelButtonText: 'Cerrar Sesión Ahora',
        confirmButtonColor: '#4f46e5',
        cancelButtonColor: '#64748b',
        background: '#1e293b',
        color: '#fff',
        allowOutsideClick: false,
        timer: segundos * 1000,
        timerProgressBar: true,
        didOpen: () => {
          const b = document.getElementById('swalSegundosInactividad');
          tick = setInterval(() => {
            const ms = Swal.getTimerLeft();
            if (b && ms) b.textContent = String(Math.ceil(ms / 1000));
          }, 500);
        },
        willClose: () => {
          if (tick) clearInterval(tick);
        },
      }).then((result) => {
        warningOpenRef.current = false;
        if (result.isConfirmed) {
          touchSessionActivity();
        } else if (result.dismiss === Swal.DismissReason.cancel) {
          cerrarSesion('Sesión cerrada manualmente.');
        }
      });
    };

    const interval = setInterval(() => {
      const state = useAuthStore.getState();
      if (!state.isAuthenticated) return;

      if (!validarAhora()) return;

      const minutos = getSessionTimeoutMinutes();
      const restante = minutos * 60_000 - (Date.now() - getLastActivity());

      if (restante <= 0) {
        cerrarSesion(`Tu sesión se ha cerrado automáticamente por inactividad (${minutos} minutos sin uso).`);
        return;
      }

      if (warningOpenRef.current && restante > WARNING_MS) {
        // Otra pestaña registró actividad: cerrar el aviso
        warningOpenRef.current = false;
        Swal.close();
        return;
      }

      if (isWarningEnabled() && restante <= WARNING_MS && !warningOpenRef.current) {
        mostrarAviso(Math.ceil(restante / 1000));
      }
    }, 1000);

    return () => {
      clearInterval(interval);
      unsubscribeChannel();
      eventos.forEach((evt) => window.removeEventListener(evt, registrarActividad));
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [isAuthenticated, token, logout, esContextoMovil, location.pathname]);

  return null;
};

export default SessionMonitor;

