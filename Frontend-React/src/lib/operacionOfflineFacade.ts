import { dbLocal } from '@/lib/dbLocal';
import { syncEngine } from '@/lib/syncEngine';
import { ticketsLocales } from '@/lib/ticketsLocales';

/**
 * Fachada profunda de Sesión Operativa y Offline.
 * Encapsula IndexedDB (dbLocal), cola de sincronización (syncEngine) y tickets locales
 * detrás de una única costura consumible por AppMovilPage, RecoleccionRutasPage y ReceptoriaPage.
 */
export const operacionOfflineFacade = {
  /** Inicialización segura al arrancar sesión móvil: limpieza de versión + purga 24h */
  inicializarSesionOffline: async (): Promise<void> => {
    await Promise.allSettled([
      syncEngine.ejecutarLimpiezaActualizacionSiAplica(),
      dbLocal.purgarExpirados24h(),
    ]);
  },

  /** Lectura paralela de catálogos en caché local para trabajo sin señal */
  cargarCatalogosCache: async (empresaCodigo: string) => {
    const [fincas, rutas, planificaciones] = await Promise.all([
      dbLocal.getFincasCache(empresaCodigo).catch(() => []),
      dbLocal.getRutasCache(empresaCodigo).catch(() => []),
      dbLocal.getPlanificacionesCache(empresaCodigo).catch(() => []),
    ]);
    return { fincas: fincas || [], rutas: rutas || [], planificaciones: planificaciones || [] };
  },

  /** Persistencia en caché local de catálogos descargados */
  guardarCatalogosCache: async (
    empresaCodigo: string,
    payload: { fincas?: any[]; rutas?: any[]; planificaciones?: any[] }
  ): Promise<void> => {
    const tareas: Promise<unknown>[] = [];
    if (payload.fincas) tareas.push(dbLocal.guardarFincasCache(empresaCodigo, payload.fincas).catch(() => {}));
    if (payload.rutas) tareas.push(dbLocal.guardarRutasCache(empresaCodigo, payload.rutas).catch(() => {}));
    if (payload.planificaciones) tareas.push(dbLocal.guardarPlanificacionesCache(empresaCodigo, payload.planificaciones).catch(() => {}));
    await Promise.allSettled(tareas);
  },

  /** Conteo consolidado de elementos pendientes por sincronizar */
  obtenerConteoPendientes: async () => {
    return dbLocal.getConteoTotalPendientes().catch(() => ({ total: 0 }));
  },

  /** Sincronización completa de cola offline contra el servidor */
  sincronizarTodo: async (onProgress?: any, force = false) => {
    return syncEngine.sincronizarTodo(onProgress, force);
  },

  /** Limpieza segura de recolecciones pendientes (opcionalmente filtradas por ticket) */
  limpiarRecoleccionesPendientes: async (ticketId?: number): Promise<number> => {
    return dbLocal.limpiarRecoleccionesPendientes(ticketId).catch(() => 0);
  },

  eliminarRecoleccion: async (dbLocalId: number): Promise<void> => {
    await dbLocal.eliminarRecoleccion(dbLocalId).catch(() => {});
  },

  /** Acceso directo controlado a los adaptadores subyacentes durante la migración progresiva */
  db: dbLocal,
  sync: syncEngine,
  tickets: ticketsLocales,
};
