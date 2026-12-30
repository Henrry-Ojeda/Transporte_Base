import type { RecoleccionFincaResumenDto } from '@/types';

/**
 * Reglas compartidas de dominio para Web y PWA:
 * 1) Máximo 2 tickets normales ABIERTOS simultáneos por chofer en la misma fecha
 *    (los tickets devueltos desde Receptoría para corrección NO cuentan en este límite).
 * 2) Una misma finca puede recolectarse en múltiples turnos/tickets el mismo día (mañana/tarde),
 *    pero NUNCA con los mismos litros exactos + mismo tipo de leche + misma acidez en la misma fecha.
 * 3) El bloqueo por otro chofer ("Finca ya recolectada por otro camión") solo aplica mientras
 *    el ticket del primer chofer siga ABIERTO; en cuanto lo cierra/envía, la finca queda libre para otro turno.
 */
export const MAX_TICKETS_NORMALES_ABIERTOS_DIA = 2;

export const normalizarTipoLeche = (tipo?: string | null): 'VACA' | 'BUFALA' => {
  const up = String(tipo || 'VACA').trim().toUpperCase();
  return up.includes('BUFAL') ? 'BUFALA' : 'VACA';
};

export const esTicketAbiertoEnRutaRegla = (t?: {
  procesoActualId?: number | null;
  procesoTicketId?: number | null;
  estado?: string | null;
  estadoTicket?: string | null;
  ticketAbierto?: boolean | null;
} | null): boolean => {
  if (!t) return false;
  if (typeof t.ticketAbierto === 'boolean') return t.ticketAbierto;
  const proc = Number(t.procesoActualId ?? t.procesoTicketId ?? 1);
  if (proc >= 2) return false;
  const est = String(t.estado ?? t.estadoTicket ?? '').trim().toUpperCase();
  if (!est) return true;
  if (
    est.includes('RECEPT') ||
    est === 'FINALIZADO' ||
    est === 'CERRADO' ||
    est === 'CUADRADO' ||
    est === 'ANULADO' ||
    est === 'ELIMINADO' ||
    est === 'ENTREGADO' ||
    est === 'RECIBIDO' ||
    est === 'CAMINO A COMPAÑIA' ||
    est === 'CAMINO A COMPANIA' ||
    est === 'POR VERIFICACIÓN' ||
    est === 'POR VERIFICACION'
  ) {
    return false;
  }
  return true;
};

export interface RegistroDiarioComparable {
  id?: number | null;
  recoleccionId?: number | null;
  localId?: string | null;
  fincaId: number;
  fecha?: string | null;
  litros: number;
  tipoLeche?: string | null;
  esAcida?: boolean | null;
  controlRutaId?: number | null;
  serverTicketId?: number | null;
  ticketCodigo?: string | null;
  conductorNombre?: string | null;
  estadoTicket?: string | null;
}

export interface DuplicadoDiarioMatch {
  ticketRef: string;
  choferNombre: string;
  litros: number;
  tipoDesc: string;
}

export const buscarDuplicadoDiarioFincaLitros = (
  registros: RegistroDiarioComparable[],
  candidato: {
    fincaId: number;
    fecha: string;
    litros: number;
    tipoLeche?: string | null;
    esAcida?: boolean | null;
    excluirRutaId?: number | null;
    excluirLocalId?: string | null;
    excluirControlRutaIdMismaFinca?: number | null;
  }
): DuplicadoDiarioMatch | null => {
  const fincaTarget = Number(candidato.fincaId || 0);
  const litrosTarget = Number(candidato.litros || 0);
  if (fincaTarget <= 0 || litrosTarget <= 0) return null;

  const fechaTarget = String(candidato.fecha || '').split('T')[0];
  const tipoTarget = normalizarTipoLeche(candidato.tipoLeche);
  const acidaTarget = Boolean(candidato.esAcida);

  for (const r of registros || []) {
    const rId = Number(r.recoleccionId ?? r.id ?? 0);
    if (candidato.excluirRutaId && rId > 0 && rId === Number(candidato.excluirRutaId)) continue;
    if (candidato.excluirLocalId && r.localId && r.localId === candidato.excluirLocalId) continue;

    const rFinca = Number(r.fincaId || 0);
    const rLitros = Number(r.litros || 0);
    if (rFinca !== fincaTarget || rLitros <= 0) continue;

    const rFecha = r.fecha ? String(r.fecha).split('T')[0] : fechaTarget;
    if (fechaTarget && rFecha && rFecha !== fechaTarget) continue;

    const est = String(r.estadoTicket || '').trim().toUpperCase();
    if (est === 'ANULADO' || est === 'ELIMINADO') continue;

    const rTipo = normalizarTipoLeche(r.tipoLeche);
    const rAcida = Boolean(r.esAcida);

    if (Math.round(rLitros * 100) === Math.round(litrosTarget * 100) && rTipo === tipoTarget && rAcida === acidaTarget) {
      const rTicketId = Number(r.controlRutaId ?? r.serverTicketId ?? 0);
      if (
        candidato.excluirControlRutaIdMismaFinca &&
        rTicketId === Number(candidato.excluirControlRutaIdMismaFinca) &&
        !candidato.excluirRutaId
      ) {
        // Mismo ticket abierto siendo actualizado: lo maneja la regla del ticket activo
        continue;
      }
      const ticketRef = r.ticketCodigo
        ? `Ticket #${r.ticketCodigo}`
        : rTicketId > 0
        ? `Ticket #${rTicketId}`
        : rTicketId < 0
        ? `Ticket Local`
        : rId > 0
        ? `Registro #${rId}`
        : 'otro ticket del día';
      const tipoDesc = `${tipoTarget === 'BUFALA' ? 'Búfala' : 'Vaca'}${acidaTarget ? ' Ácida' : ''}`;
      return {
        ticketRef,
        choferNombre: r.conductorNombre || 'otro registro',
        litros: litrosTarget,
        tipoDesc,
      };
    }
  }
  return null;
};

/**
 * Regla 3: Bloquea la finca solo si OTRO chofer ya la recolectó hoy y su ticket AÚN ESTÁ ABIERTO.
 * En cuanto el primer chofer envía/cierra su ticket (ProcesoActualId >= 2), el bloqueo se levanta.
 */
export const buscarBloqueoOtroChoferAbierto = (
  recoleccionesHoy: RecoleccionFincaResumenDto[],
  params: {
    fincaId: number;
    choferEfectivoId: number;
    ticketActualId?: number | null;
    solicitudAprobada?: boolean;
  }
): RecoleccionFincaResumenDto | null => {
  if (params.solicitudAprobada) return null;
  const fId = Number(params.fincaId || 0);
  const cId = Number(params.choferEfectivoId || 0);
  const tActual = Number(params.ticketActualId || 0);
  if (fId <= 0) return null;

  return (
    (recoleccionesHoy || []).find((r) => {
      if (Number(r.fincaId) !== fId) return false;
      if (Number(r.litros || 0) <= 0) return false;
      if (tActual !== 0 && Number(r.controlRutaId || 0) === tActual) return false;
      // Solo aplica si es OTRO chofer (el mismo chofer puede llevar su 2do turno / 2do ticket)
      if (cId > 0 && Number(r.conductorId || 0) === cId) return false;
      // Solo bloquea mientras el ticket del primer chofer siga ABIERTO
      return esTicketAbiertoEnRutaRegla(r);
    }) || null
  );
};

/**
 * Devuelve una recolección previa de hoy en otro ticket YA CERRADO/ENVIADO (o del mismo chofer),
 * para mostrarla como referencia informativa (mañana/tarde) sin bloquear la nueva recolección.
 */
export const buscarTurnoPrevioNoBloqueante = (
  recoleccionesHoy: RecoleccionFincaResumenDto[],
  params: {
    fincaId: number;
    ticketActualId?: number | null;
  }
): RecoleccionFincaResumenDto | null => {
  const fId = Number(params.fincaId || 0);
  const tActual = Number(params.ticketActualId || 0);
  if (fId <= 0) return null;

  return (
    (recoleccionesHoy || []).find((r) => {
      if (Number(r.fincaId) !== fId) return false;
      if (Number(r.litros || 0) <= 0) return false;
      if (tActual !== 0 && Number(r.controlRutaId || 0) === tActual) return false;
      return true;
    }) || null
  );
};
