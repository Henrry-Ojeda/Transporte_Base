import type { ControlRutaDto } from '@/types';
import { operacionOfflineFacade } from '@/lib/operacionOfflineFacade';
import { viajeEstaEnviadoAReceptoria } from '@/utils/procesoViaje';

const ticketsLocales = operacionOfflineFacade.tickets;

export type TabMovil =
  | 'principal'
  | 'recoleccion'
  | 'entregas'
  | 'incidentes'
  | 'combustible'
  | 'reportes'
  | 'perfil'
  | 'admin_envivo'
  | 'admin_logistica'
  | 'admin_gestion'
  | 'taller_flota'
  | 'taller_mantenimiento'
  | 'receptoria_entrada'
  | 'receptoria_salidas'
  | 'receptoria_reporte';

export type ModoMovil = 'CHOFER' | 'ADMIN' | 'TALLER' | 'RECEPTORIA';

export const REPORTES_CHOFER = [
  { value: 'DIARIOS', label: '1. DIARIOS (Recolección Diaria)', icon: 'fa-calendar-days' },
  { value: 'RECEPTORIAS', label: '2. RECEPTORÍAS (Entregas y Mermas)', icon: 'fa-warehouse' },
  { value: 'FINCAS', label: '3. FINCAS (Detalle por Productor)', icon: 'fa-cow' },
  { value: 'CHOFERES', label: '4. CHOFERES (Resumen Operativo)', icon: 'fa-user-tie' },
  { value: 'RELACION_CHOFER', label: '7. RELACIÓN CHOFER (Liquidación de Viajes)', icon: 'fa-truck-arrow-right' },
  { value: 'MANTENIMIENTO', label: '8. MANTENIMIENTO & TALLER (Flota e Incidentes)', icon: 'fa-wrench' },
];

export function conTimeout<T>(promise: Promise<T>, ms = 3500): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('TIMEOUT_RED_MOVIL')), ms)),
  ]);
}

export const leerCargasLocalRaw = (): any[] => {
  try {
    const raw = localStorage.getItem('movil_cargas_local');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const unificarParadasConCargasLocales = (ticketId: number, paradasBase: any[] | null, cargasMemoria?: any[]): any[] => {
  const tReal = ticketsLocales.resolverId(Number(ticketId || 0)) || Number(ticketId || 0);
  const lista = Array.isArray(paradasBase) ? paradasBase.map((p) => ({ ...p })) : [];

  try {
    const rawPrev = localStorage.getItem(`movil_paradas_ticket_${ticketId}`) || localStorage.getItem(`movil_paradas_ticket_${tReal}`);
    if (rawPrev) {
      const prevParadas = JSON.parse(rawPrev);
      if (Array.isArray(prevParadas)) {
        for (const pPrev of prevParadas) {
          const fIdPrev = Number(pPrev.fincaId || pPrev.FincaId || 0);
          const ltsPrev = Number(pPrev.litros ?? pPrev.Litros ?? 0);
          if (fIdPrev > 0 && ltsPrev > 0 && pPrev.origen === 'Teléfono') {
            const tipoPrev = String(pPrev.tipoLeche || pPrev.TipoLeche || 'VACA').toUpperCase();
            const idx = lista.findIndex((p) => {
              if (Number(p.fincaId || p.FincaId || 0) !== fIdPrev) return false;
              const pLts = Number(p.litros ?? p.Litros ?? 0);
              const pTipo = String(p.tipoLeche || p.TipoLeche || 'VACA').toUpperCase();
              return pLts === 0 || pTipo === tipoPrev;
            });
            if (idx >= 0 && Number(lista[idx].litros ?? lista[idx].Litros ?? 0) === 0) {
              lista[idx] = { ...lista[idx], ...pPrev, litros: ltsPrev, Litros: ltsPrev };
            } else if (idx < 0) {
              lista.push({ ...pPrev });
            }
          }
        }
      }
    }
  } catch {}

  const todasCargas = Array.isArray(cargasMemoria) && cargasMemoria.length > 0 ? cargasMemoria : leerCargasLocalRaw();
  const cargasTicket = todasCargas.filter((c) => {
    if (!c || Number(c.litros) <= 0) return false;
    const cTicket = Number(c.serverTicketId || 0);
    const cTicketReal = cTicket < 0 ? ticketsLocales.resolverId(cTicket) : cTicket;
    return cTicket === Number(ticketId) || cTicketReal === tReal;
  });

  for (const c of cargasTicket) {
    const fId = Number(c.fincaId || 0);
    if (fId <= 0) continue;
    const cTipo = String(c.tipoLeche || 'VACA').toUpperCase();
    const idx = lista.findIndex((p) => {
      if (Number(p.fincaId || p.FincaId || 0) !== fId) return false;
      const pLts = Number(p.litros ?? p.Litros ?? 0);
      const pTipo = String(p.tipoLeche || p.TipoLeche || 'VACA').toUpperCase();
      return pLts === 0 || pTipo === cTipo;
    });
    if (idx >= 0) {
      const ltsActual = Number(lista[idx].litros ?? lista[idx].Litros ?? 0);
      if (!c.synced || ltsActual === 0) {
        lista[idx] = {
          ...lista[idx],
          litros: Number(c.litros),
          Litros: Number(c.litros),
          tipoLeche: c.tipoLeche || lista[idx].tipoLeche || 'VACA',
          esAcida: typeof c.esAcida === 'boolean' ? c.esAcida : lista[idx].esAcida,
          esDiferido: typeof c.esDiferido === 'boolean' ? c.esDiferido : lista[idx].esDiferido,
          litrosDiferir: c.litrosDiferir ?? lista[idx].litrosDiferir,
        };
      }
    } else {
      lista.push({
        id: c.dbLocalId || Date.now() + fId,
        fincaId: fId,
        fincaNombre: c.fincaNombre || `Finca #${fId}`,
        litros: Number(c.litros),
        Litros: Number(c.litros),
        tipoLeche: c.tipoLeche || 'VACA',
        esAcida: Boolean(c.esAcida),
        esDiferido: Boolean(c.esDiferido),
        litrosDiferir: c.litrosDiferir,
        hora: c.hora,
        createdAt: c.fecha || new Date().toISOString(),
        origen: 'Teléfono',
      });
    }
  }

  return lista;
};

export const guardarParadasTicketLocal = (ticketId: number, paradas: any[], cargasMemoria?: any[]): any[] => {
  if (!ticketId || !Array.isArray(paradas)) return Array.isArray(paradas) ? paradas : [];
  const unificadas = unificarParadasConCargasLocales(ticketId, paradas, cargasMemoria);
  try {
    localStorage.setItem(`movil_paradas_ticket_${ticketId}`, JSON.stringify(unificadas));
    localStorage.setItem(`movil_paradas_ticket_ts_${ticketId}`, String(Date.now()));
  } catch {
    /* cuota llena: tolerante */
  }
  return unificadas;
};

export const paradasTicketFrescas = (ticketId: number, maxMs = 60000): boolean => {
  try {
    const ts = Number(localStorage.getItem(`movil_paradas_ticket_ts_${ticketId}`) || 0);
    return ts > 0 && Date.now() - ts < maxMs && !!localStorage.getItem(`movil_paradas_ticket_${ticketId}`);
  } catch {
    return false;
  }
};

export const leerParadasTicketLocal = (ticketId: number, cargasMemoria?: any[]): any[] | null => {
  if (!ticketId) return null;
  try {
    const raw = localStorage.getItem(`movil_paradas_ticket_${ticketId}`);
    const base = raw ? JSON.parse(raw) : [];
    const unificadas = unificarParadasConCargasLocales(ticketId, Array.isArray(base) ? base : [], cargasMemoria);
    return unificadas.length > 0 || raw ? unificadas : null;
  } catch {
    return null;
  }
};

export const esTicketAbiertoEnRuta = (x: ControlRutaDto | null | undefined): boolean => {
  if (!x || !x.id) return false;
  const est = String(x.estado || '').toUpperCase().trim();
  if (
    est.includes('FINAL') ||
    est.includes('CERRAD') ||
    est.includes('ENTREG') ||
    est.includes('RECEPT') ||
    est.includes('VERIF') ||
    est.includes('COMPAN') ||
    est.includes('COMPAÑ') ||
    est.includes('DESPACH') ||
    est.includes('PLANTA') ||
    est.includes('SILO') ||
    est.includes('AUDIT') ||
    est.includes('CUADRAD') ||
    est.includes('ESPERA') ||
    est.includes('ANULAD') ||
    est.includes('ELIMINAD')
  ) {
    return false;
  }
  if (x.procesoActualId != null && Number(x.procesoActualId) >= 2) {
    return false;
  }
  if (
    Number(x.totalLitrosReceptoria || 0) > 0 ||
    Number(x.litrosEntregadosCompania || 0) > 0 ||
    Number((x as any).litrosRecibidosReceptoria || 0) > 0
  ) {
    return false;
  }
  if (viajeEstaEnviadoAReceptoria(x)) {
    return false;
  }
  return true;
};
