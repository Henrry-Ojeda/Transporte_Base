export const AUTH_TOKEN_KEY = 'transporte_jwt_token';
export const AUTH_STORE_KEY = 'transporte_auth_store';
export const SESSION_LAST_ACTIVITY_KEY = 'transporte_last_activity';

const SESSION_UNLOAD_MARKER_KEY = '__tzl_web_unload_ts';
const SESSION_INTERNAL_NAV_KEY = '__tzl_web_internal_nav_ts';
const BROADCAST_CHANNEL_NAME = 'trazalac_web_session_v1';
const RELOAD_GRACE_MS = 20_000;
const INTERNAL_NAV_GRACE_MS = 15_000;
const SIBLING_PING_TIMEOUT_MS = 90;

let isBootVerified = false;
let sharedChannel: BroadcastChannel | null = null;
let unloadHooksRegistered = false;

type SessionEventHandlers = {
  onLogout?: (reason?: string) => void;
  onActivity?: (ts: number) => void;
};

const eventListeners = new Set<SessionEventHandlers>();

/**
 * Detecta si el dispositivo actual es móvil/tablet táctil (teléfono o tablet).
 */
export const isMobileDevice = (): boolean => {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return true;
  }
  try {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches && window.innerWidth <= 1024) {
      return true;
    }
  } catch {}
  return false;
};

/**
 * Detecta si el usuario está en la terminal móvil (/movil, /app) o ejecutando la PWA instalada
 * en un dispositivo móvil (teléfono/tablet).
 * En navegador de escritorio (incluso instalada como PWA de escritorio en /dashboard, /fincas, etc.)
 * devuelve false para exigir sesión efímera (sessionStorage) y cierre por inactividad/reinicio.
 */
export const isMobileOrPwaContext = (): boolean => {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname || '';
  if (path.startsWith('/movil') || path.startsWith('/app')) return true;
  try {
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as any)?.standalone === true;
    if (isStandalone && isMobileDevice()) return true;
  } catch {}
  return false;
};

export const getAuthToken = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    if (isMobileOrPwaContext()) {
      return (
        localStorage.getItem(AUTH_TOKEN_KEY) ||
        localStorage.getItem('token') ||
        sessionStorage.getItem(AUTH_TOKEN_KEY)
      );
    }
    return sessionStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
};

export const purgeLegacyLocalWebAuth = (): void => {
  if (typeof window === 'undefined' || isMobileOrPwaContext()) return;
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem('token');
    localStorage.removeItem(AUTH_STORE_KEY);
    localStorage.removeItem(SESSION_LAST_ACTIVITY_KEY);
  } catch {}
};

export const setAuthToken = (token: string): void => {
  if (typeof window === 'undefined') return;
  try {
    if (isMobileOrPwaContext()) {
      localStorage.setItem(AUTH_TOKEN_KEY, token);
      localStorage.setItem('token', token);
    } else {
      sessionStorage.setItem(AUTH_TOKEN_KEY, token);
      purgeLegacyLocalWebAuth();
    }
  } catch {}
};

export const clearWebAuthStorage = (clearMobileDevice = false): void => {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(AUTH_TOKEN_KEY);
    sessionStorage.removeItem('token');
    sessionStorage.removeItem(AUTH_STORE_KEY);
    sessionStorage.removeItem(SESSION_LAST_ACTIVITY_KEY);
    sessionStorage.removeItem(SESSION_UNLOAD_MARKER_KEY);
    sessionStorage.removeItem(SESSION_INTERNAL_NAV_KEY);
  } catch {}
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem('token');
    localStorage.removeItem(AUTH_STORE_KEY);
    localStorage.removeItem(SESSION_LAST_ACTIVITY_KEY);
    if (clearMobileDevice) {
      localStorage.removeItem('movil_device_info');
    }
  } catch {}
};

export const getLastActivityValue = (): number | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = isMobileOrPwaContext()
      ? localStorage.getItem(SESSION_LAST_ACTIVITY_KEY) ?? sessionStorage.getItem(SESSION_LAST_ACTIVITY_KEY)
      : sessionStorage.getItem(SESSION_LAST_ACTIVITY_KEY);
    const n = raw !== null ? Number(raw) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
};

const getChannel = (): BroadcastChannel | null => {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!sharedChannel) {
    try {
      sharedChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      sharedChannel.onmessage = (ev: MessageEvent) => {
        const data = ev?.data;
        if (!data || typeof data !== 'object') return;

        if (data.type === 'SESSION_REQUEST') {
          if (!isBootVerified || isMobileOrPwaContext()) return;
          const token = sessionStorage.getItem(AUTH_TOKEN_KEY);
          const authStore = sessionStorage.getItem(AUTH_STORE_KEY);
          const lastActivity = sessionStorage.getItem(SESSION_LAST_ACTIVITY_KEY);
          if (token && authStore) {
            sharedChannel?.postMessage({
              type: 'SESSION_RESPONSE',
              reqId: data.reqId,
              token,
              authStore,
              lastActivity,
            });
          } else {
            sharedChannel?.postMessage({
              type: 'SESSION_NONE',
              reqId: data.reqId,
            });
          }
          return;
        }

        if (data.type === 'SESSION_LOGOUT') {
          if (isMobileOrPwaContext()) return;
          clearWebAuthStorage(false);
          eventListeners.forEach((h) => h.onLogout?.(data.reason));
          return;
        }

        if (data.type === 'SESSION_ACTIVITY' && typeof data.ts === 'number') {
          if (isMobileOrPwaContext()) return;
          try {
            const prev = Number(sessionStorage.getItem(SESSION_LAST_ACTIVITY_KEY) || 0);
            if (data.ts > prev) {
              sessionStorage.setItem(SESSION_LAST_ACTIVITY_KEY, String(data.ts));
            }
          } catch {}
          eventListeners.forEach((h) => h.onActivity?.(data.ts));
        }
      };
    } catch {
      sharedChannel = null;
    }
  }
  return sharedChannel;
};

export const setLastActivityValue = (ts = Date.now(), broadcast = true): void => {
  if (typeof window === 'undefined') return;
  try {
    if (isMobileOrPwaContext()) {
      localStorage.setItem(SESSION_LAST_ACTIVITY_KEY, String(ts));
    } else {
      sessionStorage.setItem(SESSION_LAST_ACTIVITY_KEY, String(ts));
      if (broadcast) {
        getChannel()?.postMessage({ type: 'SESSION_ACTIVITY', ts });
      }
    }
  } catch {}
};

export const markInternalWebNavigation = (): void => {
  if (typeof window === 'undefined' || isMobileOrPwaContext()) return;
  try {
    sessionStorage.setItem(SESSION_INTERNAL_NAV_KEY, String(Date.now()));
  } catch {}
};

export const broadcastWebLogout = (reason?: string): void => {
  if (typeof window === 'undefined' || isMobileOrPwaContext()) return;
  try {
    getChannel()?.postMessage({ type: 'SESSION_LOGOUT', reason });
  } catch {}
};

export const subscribeWebSessionEvents = (handlers: SessionEventHandlers): (() => void) => {
  getChannel();
  eventListeners.add(handlers);
  return () => {
    eventListeners.delete(handlers);
  };
};

const registerUnloadHooks = (): void => {
  if (typeof window === 'undefined' || unloadHooksRegistered) return;
  unloadHooksRegistered = true;

  const markUnload = () => {
    if (isMobileOrPwaContext()) return;
    try {
      if (sessionStorage.getItem(AUTH_TOKEN_KEY)) {
        sessionStorage.setItem(SESSION_UNLOAD_MARKER_KEY, String(Date.now()));
      }
    } catch {}
  };

  window.addEventListener('beforeunload', markUnload);
  window.addEventListener('pagehide', markUnload);
};

const getNavigationType = (): string => {
  try {
    const entries = performance.getEntriesByType?.('navigation') as PerformanceNavigationTiming[] | undefined;
    if (entries && entries.length > 0 && entries[0].type) {
      return entries[0].type;
    }
    const legacy = (performance as any)?.navigation?.type;
    if (legacy === 1) return 'reload';
    if (legacy === 2) return 'back_forward';
  } catch {}
  return 'navigate';
};

const requestSessionFromLiveTab = (): Promise<{ token: string; authStore: string; lastActivity?: string | null } | null> => {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
      resolve(null);
      return;
    }
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    } catch {
      resolve(null);
      return;
    }

    const reqId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;
    const finish = (val: { token: string; authStore: string; lastActivity?: string | null } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ch?.close(); } catch {}
      resolve(val);
    };

    const timer = setTimeout(() => finish(null), SIBLING_PING_TIMEOUT_MS);

    ch.onmessage = (ev: MessageEvent) => {
      const data = ev?.data;
      if (!data || data.reqId !== reqId) return;
      if (data.type === 'SESSION_RESPONSE' && data.token && data.authStore) {
        finish({ token: data.token, authStore: data.authStore, lastActivity: data.lastActivity });
      }
    };

    try {
      ch.postMessage({ type: 'SESSION_REQUEST', reqId });
    } catch {
      finish(null);
    }
  });
};

/**
 * Guardia de arranque de sesión Web (Opción A: nivel ERP bancario).
 * - En Móvil/PWA (/movil, /app o PWA en teléfono) no interfiere (offline-first).
 * - En Web de escritorio:
 *   1. Purga credenciales legacy que hayan quedado en localStorage.
 *   2. Permite recargas legítimas (F5 / Ctrl+R / navegación interna) en 0 ms.
 *   3. Sincroniza nuevas pestañas abiertas mientras otra pestaña sigue activa (~3 ms vía BroadcastChannel).
 *   4. Si el navegador se cerró o la laptop se reinició (incluso con "Restaurar páginas" de Chrome),
 *      destruye cualquier token restaurado en sessionStorage antes de montar React y exige nuevo login.
 */
export const initWebSessionGuard = async (): Promise<{ restartedNotice?: string }> => {
  if (typeof window === 'undefined') return {};
  if (isMobileOrPwaContext()) {
    isBootVerified = true;
    return {};
  }

  purgeLegacyLocalWebAuth();
  registerUnloadHooks();

  const now = Date.now();
  const navType = getNavigationType();

  let unloadTs = 0;
  let internalNavTs = 0;
  try {
    unloadTs = Number(sessionStorage.getItem(SESSION_UNLOAD_MARKER_KEY) || 0);
    internalNavTs = Number(sessionStorage.getItem(SESSION_INTERNAL_NAV_KEY) || 0);
    sessionStorage.removeItem(SESSION_UNLOAD_MARKER_KEY);
    sessionStorage.removeItem(SESSION_INTERNAL_NAV_KEY);
  } catch {}

  const hadStoredToken = Boolean(sessionStorage.getItem(AUTH_TOKEN_KEY));
  const isLegitimateReload =
    hadStoredToken && navType === 'reload' && unloadTs > 0 && now - unloadTs >= 0 && now - unloadTs <= RELOAD_GRACE_MS;
  const isLegitimateInternalNav =
    hadStoredToken && internalNavTs > 0 && now - internalNavTs >= 0 && now - internalNavTs <= INTERNAL_NAV_GRACE_MS;

  if (isLegitimateReload || isLegitimateInternalNav) {
    isBootVerified = true;
    getChannel();
    return {};
  }

  // No es una recarga directa: consultar si existe otra pestaña viva ya autenticada (ej. Ctrl+clic / pestaña duplicada)
  const siblingSession = await requestSessionFromLiveTab();
  if (siblingSession) {
    try {
      sessionStorage.setItem(AUTH_TOKEN_KEY, siblingSession.token);
      sessionStorage.setItem(AUTH_STORE_KEY, siblingSession.authStore);
      if (siblingSession.lastActivity) {
        sessionStorage.setItem(SESSION_LAST_ACTIVITY_KEY, siblingSession.lastActivity);
      }
    } catch {}
    isBootVerified = true;
    getChannel();
    return {};
  }

  // Ninguna otra pestaña está viva y no fue una recarga reciente:
  // si había un token restaurado por el navegador tras cierre/reinicio del equipo, eliminarlo de inmediato.
  let restartedNotice: string | undefined;
  if (hadStoredToken) {
    clearWebAuthStorage(false);
    restartedNotice = 'Por seguridad, tu sesión se cerró al reiniciar el navegador o equipo. Inicia sesión nuevamente.';
  }

  isBootVerified = true;
  getChannel();
  return { restartedNotice };
};
