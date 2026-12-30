import { authApi } from '@/api/auth.api';
import { VERSION_DATA } from '@/config/version';

export type PlataformaAcceso = 'WEB' | 'PWA_MOVIL';
export type TipoEventoAcceso = 'APERTURA_APP' | 'REANUDACION' | 'LOGIN';

interface EventoAccesoPendiente {
  plataforma: PlataformaAcceso;
  appVersion: string;
  tipoEvento: TipoEventoAcceso;
  dispositivo: string;
  fechaHoraDispositivo: string;
}

const QUEUE_KEY = 'trazalac_accesos_pendientes_v1';
const LAST_SENT_PREFIX = 'trazalac_ultimo_acceso_ts_';
const THROTTLE_MS = 15 * 60 * 1000; // 15 minutos anti-ruido
const MAX_QUEUE = 50;

let flushing = false;

const detectarDispositivoCorto = (): string => {
  if (typeof navigator === 'undefined') return 'Navegador';
  const ua = navigator.userAgent || '';
  const esAndroid = /Android/i.test(ua);
  const esIOS = /iPhone|iPad|iPod/i.test(ua);
  const esEdge = /Edg\//i.test(ua);
  const esChrome = /Chrome\//i.test(ua) && !esEdge;
  const esFirefox = /Firefox\//i.test(ua);
  const esSafari = /Safari\//i.test(ua) && !esChrome && !esEdge;
  const esStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)')?.matches || (navigator as any).standalone === true);

  const os = esAndroid ? 'Android' : esIOS ? 'iOS' : /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'macOS' : 'Linux';
  const nav = esEdge ? 'Edge' : esChrome ? 'Chrome' : esFirefox ? 'Firefox' : esSafari ? 'Safari' : 'Web';
  return `${os} • ${nav}${esStandalone ? ' (Instalada)' : ''}`;
};

const leerCola = (): EventoAccesoPendiente[] => {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const guardarCola = (items: EventoAccesoPendiente[]) => {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items.slice(-MAX_QUEUE)));
  } catch {}
};

const obtenerUltimoTs = (plataforma: PlataformaAcceso): number => {
  try {
    const raw = localStorage.getItem(`${LAST_SENT_PREFIX}${plataforma}`);
    const n = Number(raw || 0);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
};

const guardarUltimoTs = (plataforma: PlataformaAcceso, ts: number) => {
  try {
    localStorage.setItem(`${LAST_SENT_PREFIX}${plataforma}`, String(ts));
  } catch {}
};

/**
 * Envía en lote los accesos que quedaron encolados mientras el usuario abrió la PWA sin internet.
 */
export const sincronizarAccesosPendientes = async (): Promise<void> => {
  if (flushing) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const cola = leerCola();
  if (cola.length === 0) return;

  flushing = true;
  try {
    await authApi.registrarAperturaApp({ lote: cola });
    guardarCola([]);
  } catch {
    // Mantener en cola para el próximo reintento sin interrumpir la experiencia
  } finally {
    flushing = false;
  }
};

/**
 * Registra una apertura/reanudación/login en Web o PWA sin afectar rendimiento.
 * - Deduplicación local de 15 minutos para APERTURA_APP y REANUDACION.
 * - Si no hay red, encola con la fecha/hora exacta del dispositivo para enviar al reconectar.
 */
export const registrarAccesoApp = async (
  plataforma: PlataformaAcceso,
  tipoEvento: TipoEventoAcceso = 'APERTURA_APP'
): Promise<void> => {
  const ahora = Date.now();
  if (tipoEvento !== 'LOGIN') {
    const ultimo = obtenerUltimoTs(plataforma);
    if (ultimo > 0 && ahora - ultimo < THROTTLE_MS) {
      // Aunque este evento esté dentro de la ventana de 15 min, intentar vaciar cola pendiente si hay red
      sincronizarAccesosPendientes().catch(() => {});
      return;
    }
  }

  guardarUltimoTs(plataforma, ahora);

  const evento: EventoAccesoPendiente = {
    plataforma,
    appVersion: VERSION_DATA.tag,
    tipoEvento,
    dispositivo: detectarDispositivoCorto(),
    fechaHoraDispositivo: new Date(ahora).toISOString(),
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const cola = leerCola();
    cola.push(evento);
    guardarCola(cola);
    return;
  }

  const colaPrevia = leerCola();
  try {
    if (colaPrevia.length > 0) {
      await authApi.registrarAperturaApp({ lote: [...colaPrevia, evento] });
      guardarCola([]);
    } else {
      await authApi.registrarAperturaApp(evento);
    }
  } catch {
    // Si falló por micro-corte de red, preservarlo en la cola local
    const colaActual = leerCola();
    colaActual.push(evento);
    guardarCola(colaActual);
  }
};
