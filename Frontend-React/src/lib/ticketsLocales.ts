/**
 * Tickets (turnos / viajes) creados SIN conexión desde la app móvil del chofer.
 *
 * Cuando no hay internet, el chofer puede igualmente "Iniciar Nuevo Turno": se crea un ticket local
 * con ID negativo (temporal) que se guarda en el teléfono. Al recuperar señal, el SyncEngine crea el
 * ticket real en la central y registra la equivalencia ID local -> ID servidor, para que las cargas de
 * fincas registradas contra el ticket local se envíen al ticket correcto.
 */

const KEY_PENDIENTES = 'movil_tickets_locales_pendientes';
const KEY_MAPA = 'movil_tickets_locales_map';
const KEY_ELIMINACIONES = 'movil_tickets_eliminacion_pendiente';

export interface FincaPaqueteLocal {
  fincaId: number;
  litros: number;
  esAcida?: boolean;
  tipoLeche?: string;
  esDiferido?: boolean;
  fecha?: string;
  hora?: string;
  temperatura?: number;
  observacion?: string;
  fotoComprobante?: string;
}

export interface TicketLocalPendiente {
  /** ID temporal negativo del ticket local */
  localId: number;
  creadoEn: string;
  localUuid?: string;
  modo?: 'RUTA' | 'LIBRE';
  fincas?: FincaPaqueteLocal[];
  /** Payload exacto que se enviará a /control-rutas/iniciar-viaje */
  payload: {
    fecha?: string;
    choferId?: number;
    conductorId?: number;
    camionId?: number;
    rutaLogisticaId?: number;
    observaciones?: string;
  };
  /** Representación (ControlRutaDto) para mostrar el ticket en la app mientras no se sincroniza */
  ticket: any;
  /** Último error al intentar subirlo (para mostrarlo al chofer) */
  ultimoError?: string;
  intentos?: number;
  ultimoIntento?: string;
}

const leer = <T>(key: string, def: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : def;
  } catch {
    return def;
  }
};

const escribir = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* cuota llena: tolerante */
  }
};

export const ticketsLocales = {
  esLocal: (id?: number | null): boolean => typeof id === 'number' && id < 0,

  listarPendientes: (): TicketLocalPendiente[] => leer<TicketLocalPendiente[]>(KEY_PENDIENTES, []),

  mapa: (): Record<string, number> => leer<Record<string, number>>(KEY_MAPA, {}),

  /** Devuelve el ID real del servidor si el ticket local ya fue sincronizado; si no, el mismo ID. */
  resolverId: (id?: number | null): number => {
    if (!id) return 0;
    if (id > 0) return id;
    const real = ticketsLocales.mapa()[String(id)];
    return real || id;
  },

  agregar: (t: TicketLocalPendiente) => {
    const lista = ticketsLocales.listarPendientes();
    lista.push({
      ...t,
      modo: t.modo || (t.payload?.rutaLogisticaId ? 'RUTA' : 'LIBRE'),
      fincas: Array.isArray(t.fincas) ? t.fincas : [],
    });
    escribir(KEY_PENDIENTES, lista);
  },

  upsertFincaEnPaquete: (localId: number, finca: FincaPaqueteLocal) => {
    if (localId >= 0) return;
    const lista = ticketsLocales.listarPendientes();
    const idx = lista.findIndex((t) => t.localId === localId);
    if (idx < 0) return;
    const actual = lista[idx];
    const fincas = Array.isArray(actual.fincas) ? [...actual.fincas] : [];
    const tipoNuevo = (finca.tipoLeche || 'VACA').toUpperCase();
    const fIdx = fincas.findIndex((f) => Number(f.fincaId) === Number(finca.fincaId) && (f.tipoLeche || 'VACA').toUpperCase() === tipoNuevo);
    if (fIdx >= 0) {
      fincas[fIdx] = { ...fincas[fIdx], ...finca };
    } else {
      fincas.push(finca);
    }
    lista[idx] = { ...actual, fincas };
    escribir(KEY_PENDIENTES, lista);
  },

  removerFincaDePaquete: (localId: number, fincaId: number, tipoLeche?: string) => {
    if (localId >= 0) return;
    const lista = ticketsLocales.listarPendientes();
    const idx = lista.findIndex((t) => t.localId === localId);
    if (idx < 0) return;
    const actual = lista[idx];
    const tipoTarget = tipoLeche ? tipoLeche.toUpperCase() : null;
    const fincas = (Array.isArray(actual.fincas) ? actual.fincas : []).filter((f) => {
      if (Number(f.fincaId) !== Number(fincaId)) return true;
      if (tipoTarget && (f.tipoLeche || 'VACA').toUpperCase() !== tipoTarget) return true;
      return false;
    });
    lista[idx] = { ...actual, fincas };
    escribir(KEY_PENDIENTES, lista);
  },

  actualizarPaquete: (localId: number, datos: { fecha?: string; rutaLogisticaId?: number | null; rutaNombre?: string; observacion?: string }) => {
    if (localId >= 0) return;
    const lista = ticketsLocales.listarPendientes();
    const idx = lista.findIndex((t) => t.localId === localId);
    if (idx < 0) return;
    const actual = lista[idx];
    const rutaIdEfectivo = datos.rutaLogisticaId && datos.rutaLogisticaId > 0 ? datos.rutaLogisticaId : undefined;
    lista[idx] = {
      ...actual,
      modo: rutaIdEfectivo ? 'RUTA' : 'LIBRE',
      payload: {
        ...actual.payload,
        fecha: datos.fecha || actual.payload.fecha,
        rutaLogisticaId: rutaIdEfectivo,
        observaciones: datos.observacion !== undefined ? datos.observacion : actual.payload.observaciones,
      },
      ticket: {
        ...actual.ticket,
        fecha: datos.fecha || actual.ticket?.fecha,
        rutaLogisticaId: rutaIdEfectivo,
        rutaLogisticaNombre: rutaIdEfectivo ? (datos.rutaNombre || actual.ticket?.rutaLogisticaNombre) : undefined,
        rutaNombre: rutaIdEfectivo ? (datos.rutaNombre || actual.ticket?.rutaNombre) : undefined,
        observacion: datos.observacion !== undefined ? datos.observacion : actual.ticket?.observacion,
      },
    };
    escribir(KEY_PENDIENTES, lista);
  },

  marcarSincronizado: (localId: number, serverId: number) => {
    const lista = ticketsLocales.listarPendientes().filter((t) => t.localId !== localId);
    escribir(KEY_PENDIENTES, lista);
    const mapa = ticketsLocales.mapa();
    mapa[String(localId)] = serverId;
    escribir(KEY_MAPA, mapa);
  },

  nuevoIdLocal: (): number => -Math.floor(Date.now() / 1000) - Math.floor(Math.random() * 1000),

  /** Identificador único del turno: la central lo usa para NO duplicar el ticket si el envío se repite. */
  nuevoUuid: (): string => {
    try {
      if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
    } catch {
      /* usa respaldo */
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`;
  },

  /** Candado entre pestañas/ventanas para que solo una envíe los tickets locales a la vez. */
  tomarCandadoEnvio: (): boolean => {
    try {
      const k = 'movil_tickets_locales_lock';
      const t = Number(localStorage.getItem(k) || 0);
      if (Date.now() - t < 45000) return false;
      localStorage.setItem(k, String(Date.now()));
      return true;
    } catch {
      return true;
    }
  },
  soltarCandadoEnvio: () => {
    try {
      localStorage.removeItem('movil_tickets_locales_lock');
    } catch {
      /* tolerante */
    }
  },

  /** Guarda el último motivo por el que el ticket local aún no pudo subirse a la central. */
  registrarError: (localId: number, mensaje: string) => {
    const lista = ticketsLocales.listarPendientes().map((t) =>
      t.localId === localId
        ? { ...t, ultimoError: mensaje, intentos: (t.intentos || 0) + 1, ultimoIntento: new Date().toISOString() }
        : t
    );
    escribir(KEY_PENDIENTES, lista);
  },

  eliminarPorId: (localId: number) => {
    const lista = ticketsLocales.listarPendientes().filter((t) => Number(t.localId) !== Number(localId));
    escribir(KEY_PENDIENTES, lista);
  },

  /** Cola de tickets del servidor eliminados en modo offline para borrarlos en la Web al volver la señal. */
  listarEliminacionesPendientes: (): number[] => {
    const list = leer<number[]>(KEY_ELIMINACIONES, []);
    return Array.isArray(list) ? list.map(Number).filter((n) => n > 0) : [];
  },

  encolarEliminacionServidor: (ticketId: number) => {
    const id = Number(ticketId);
    if (!id || id <= 0) return;
    const actual = ticketsLocales.listarEliminacionesPendientes();
    if (!actual.includes(id)) {
      escribir(KEY_ELIMINACIONES, [...actual, id]);
    }
  },

  quitarEliminacionPendiente: (ticketId: number) => {
    const id = Number(ticketId);
    const actual = ticketsLocales.listarEliminacionesPendientes().filter((x) => x !== id);
    escribir(KEY_ELIMINACIONES, actual);
  },

  /** Elimina automáticamente tickets locales pendientes con más de 24 horas de antigüedad. */
  purgarExpirados24h: (): number => {
    const TTL_MS = 24 * 60 * 60 * 1000;
    const ahora = Date.now();
    const lista = ticketsLocales.listarPendientes();
    const vigentes = lista.filter((t) => {
      const refStr = t.creadoEn || (t.payload?.fecha ? `${t.payload.fecha}T23:59:59` : '');
      const refMs = refStr ? Date.parse(refStr) : NaN;
      if (isNaN(refMs)) return true;
      return ahora - refMs <= TTL_MS;
    });
    const eliminados = lista.length - vigentes.length;
    if (eliminados > 0) {
      escribir(KEY_PENDIENTES, vigentes);
    }
    // Limitar mapa de equivalencias a los últimos 100 registros
    try {
      const mapa = ticketsLocales.mapa();
      const keys = Object.keys(mapa);
      if (keys.length > 100) {
        const recorte: Record<string, number> = {};
        for (const k of keys.slice(-100)) recorte[k] = mapa[k];
        escribir(KEY_MAPA, recorte);
      }
    } catch {}
    return eliminados;
  },
};
