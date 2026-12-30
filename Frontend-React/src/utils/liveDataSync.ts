import type { QueryClient } from '@tanstack/react-query';

const SYNC_CHANNEL_NAME = 'trazalac_live_data_sync';
const SYNC_STORAGE_KEY = 'trazalac_live_sync_ping';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Endpoints pasivos/telemetría que NO alteran datos operativos ni financieros
const IGNORED_URL_FRAGMENTS = [
  '/auth/login',
  '/auth/me',
  '/auth/registrar-apertura',
  '/auth/vincular',
  '/ocr-recibo',
  '/ocr-imagen',
  '/ocr-lactoscan',
  '/notificaciones/marcar-leida',
  '/mapa-rutas/registrar-punto',
];

let registeredClient: QueryClient | null = null;
let broadcastChannel: BroadcastChannel | null = null;
let invalidateTimer: ReturnType<typeof setTimeout> | null = null;
let lastVisibilityRefresh = 0;
let listenersBound = false;

const tabId = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const scheduleInvalidateAll = () => {
  if (!registeredClient) return;
  if (invalidateTimer) clearTimeout(invalidateTimer);
  invalidateTimer = setTimeout(() => {
    invalidateTimer = null;
    try {
      // Invalida TODAS las queries (activas se recargan al instante; inactivas quedan stale para recargar al entrar)
      void registeredClient?.invalidateQueries({ refetchType: 'active' });
      void registeredClient?.invalidateQueries({ refetchType: 'none' });
    } catch {
      // Tolerante
    }
  }, 120);
};

/**
 * Registra el QueryClient global para sincronización automática en tiempo real:
 * - Cualquier mutación HTTP (useMutation o async/await directo) refresca toda la app sin F5.
 * - BroadcastChannel + storage event sincroniza automáticamente entre pestañas abiertas del navegador.
 * - visibilitychange refresca al volver a la pestaña.
 */
export const registerLiveSyncQueryClient = (qc: QueryClient): void => {
  registeredClient = qc;
  if (typeof window === 'undefined' || listenersBound) return;
  listenersBound = true;

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      broadcastChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      broadcastChannel.onmessage = (ev) => {
        const msg = ev?.data;
        if (!msg || msg.sourceTab === tabId) return;
        if (msg.type === 'DATA_MUTATED') {
          scheduleInvalidateAll();
          window.dispatchEvent(new CustomEvent('trazalac:data-mutated', { detail: msg }));
        }
      };
    } catch {
      broadcastChannel = null;
    }
  }

  // Respaldo cross-tab cuando BroadcastChannel no esté disponible
  window.addEventListener('storage', (ev) => {
    if (ev.key !== SYNC_STORAGE_KEY || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue);
      if (parsed?.sourceTab === tabId) return;
      scheduleInvalidateAll();
      window.dispatchEvent(new CustomEvent('trazalac:data-mutated', { detail: parsed }));
    } catch {
      scheduleInvalidateAll();
    }
  });

  // Al regresar a la pestaña (o desbloquear pantalla), actualizar vistas activas inmediatamente
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      const now = Date.now();
      if (now - lastVisibilityRefresh >= 1500) {
        lastVisibilityRefresh = now;
        scheduleInvalidateAll();
      }
    }
  });
};

/**
 * Invocado automáticamente desde el interceptor de respuestas de apiClient
 * ante cualquier POST/PUT/PATCH/DELETE exitoso en el sistema.
 */
export const notifyGlobalDataMutated = (url?: string, method?: string): void => {
  const m = String(method || '').toUpperCase();
  if (!MUTATING_METHODS.has(m)) return;

  const u = String(url || '').toLowerCase();
  if (IGNORED_URL_FRAGMENTS.some((frag) => u.includes(frag))) return;

  scheduleInvalidateAll();

  if (typeof window === 'undefined') return;
  const payload = { type: 'DATA_MUTATED', url: u, method: m, sourceTab: tabId, ts: Date.now() };

  try {
    broadcastChannel?.postMessage(payload);
  } catch {}

  try {
    localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(payload));
  } catch {}

  try {
    window.dispatchEvent(new CustomEvent('trazalac:data-mutated', { detail: payload }));
  } catch {}
};
