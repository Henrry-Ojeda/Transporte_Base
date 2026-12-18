export interface FilaSemanaCobro {
  id: string;
  companiaId: number;
  companiaNombre: string;
  precioLitroUSD: number;
  precioBufalaLitroUSD: number;
  precioAcidaLitroUSD: number;
  cicloId: number;
  semanaCodigo: string;
  diaAperturaSemana?: string;
  diaCierreSemana?: string;
  litrosDespachados: number;
  litrosRecibidos: number;
  litrosVaca: number;
  litrosBufala: number;
  litrosAcida: number;
  cantidadDespachos: number;
  totalFacturadoUSD: number;
  totalAbonadoUSD: number;
  saldoPendienteUSD: number;
  esDeudaVieja?: boolean;
  deudaViejaId?: number;
  fechaDeudaVieja?: string;
  montoBsDeudaVieja?: number;
  tasaBcvDeudaVieja?: number;
  observacionesDeudaVieja?: string;
}

export interface FilaCompaniaResumen {
  companiaId: number;
  companiaNombre: string;
  precioLitroUSD: number;
  cantidadSemanas: number;
  cantidadDeudasViejas: number;
  cantidadDespachos: number;
  litrosRecibidos: number;
  totalFacturadoUSD: number;
  totalAbonadoUSD: number;
  saldoPendienteUSD: number;
}

export interface DespachoSemanaItem {
  id: number;
  fecha: string;
  tipoLeche: string;
  litrosDespachados: number;
  litrosRecibidos: number;
  precioLitroUSD: number;
  montoUSD: number;
  observacion?: string;
}

export interface PasoCascadaAbono {
  cicloId: number;
  semanaCodigo: string;
  montoAplicado: number;
  saldoAntes: number;
  saldoDespues: number;
  accion: 'CIERRA' | 'PARCIAL' | 'OMITIDA' | 'SALDO_FAVOR';
  nota: string;
}

export const fmtUSD = (val: number) =>
  `$${Number(val || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const fmtBs = (val: number) =>
  `${Number(val || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs`;

export const fmtLitros = (val: number) => `${Number(val || 0).toLocaleString('es-VE')} L`;

export const badgeTipoLeche = (tipo: string) => {
  const t = (tipo || 'VACA').toUpperCase();
  if (t === 'BUFALA') {
    return { bg: '#ede9fe', color: '#6d28d9', border: '#ddd6fe', label: 'Búfala' };
  }
  if (t === 'ACIDA') {
    return { bg: '#fef3c7', color: '#b45309', border: '#fde68a', label: 'Ácida' };
  }
  return { bg: '#dbeafe', color: '#1d4ed8', border: '#bfdbfe', label: 'Vaca' };
};

export function calcularCascadaAbono(
  companiaId: number,
  cicloInicialId: number,
  montoTotal: number,
  saldoInicialOverride: number | undefined,
  filasSemanas: FilaSemanaCobro[]
): {
  distribucion: { cicloId: number; montoUSD: number }[];
  pasos: PasoCascadaAbono[];
  saldoAFavor: number;
  tieneLecheSiguiente: boolean;
} {
  const semanasCompania = filasSemanas
    .filter((f) => !f.esDeudaVieja && f.companiaId === companiaId && f.cicloId >= cicloInicialId)
    .sort((a, b) => a.cicloId - b.cicloId);

  const distribucionMap = new Map<number, number>();
  const pasos: PasoCascadaAbono[] = [];
  let restante = Number((Number(montoTotal) || 0).toFixed(2));

  for (const sem of semanasCompania) {
    if (restante <= 0.009) break;
    const saldoSem =
      sem.cicloId === cicloInicialId && saldoInicialOverride !== undefined
        ? Math.max(0, Number(saldoInicialOverride.toFixed(2)))
        : Math.max(0, Number(sem.saldoPendienteUSD.toFixed(2)));

    if (saldoSem <= 0.009) {
      if (sem.cicloId !== cicloInicialId) {
        pasos.push({
          cicloId: sem.cicloId,
          semanaCodigo: sem.semanaCodigo,
          montoAplicado: 0,
          saldoAntes: 0,
          saldoDespues: 0,
          accion: 'OMITIDA',
          nota: 'Ya cancelada — se salta automáticamente a la siguiente semana con deuda.',
        });
      }
      continue;
    }

    const aplicar = Number(Math.min(restante, saldoSem).toFixed(2));
    restante = Number((restante - aplicar).toFixed(2));
    const saldoDespues = Number(Math.max(0, saldoSem - aplicar).toFixed(2));

    distribucionMap.set(sem.cicloId, Number(((distribucionMap.get(sem.cicloId) || 0) + aplicar).toFixed(2)));
    pasos.push({
      cicloId: sem.cicloId,
      semanaCodigo: sem.semanaCodigo,
      montoAplicado: aplicar,
      saldoAntes: saldoSem,
      saldoDespues,
      accion: saldoDespues <= 0.01 ? 'CIERRA' : 'PARCIAL',
      nota:
        saldoDespues <= 0.01
          ? 'Cubre el saldo completo y cierra la semana.'
          : `Abono parcial (restan $${saldoDespues.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}).`,
    });
  }

  let saldoAFavor = 0;
  let tieneLecheSiguiente = false;

  if (restante > 0.009) {
    const semanasPosterioresConLeche = semanasCompania.filter(
      (s) => s.cicloId > cicloInicialId && (s.litrosRecibidos > 0 || s.litrosDespachados > 0)
    );
    const destinoFavor =
      semanasPosterioresConLeche.length > 0
        ? semanasPosterioresConLeche[semanasPosterioresConLeche.length - 1]
        : semanasCompania[semanasCompania.length - 1];

    tieneLecheSiguiente = semanasPosterioresConLeche.length > 0;
    saldoAFavor = restante;

    if (destinoFavor) {
      distribucionMap.set(
        destinoFavor.cicloId,
        Number(((distribucionMap.get(destinoFavor.cicloId) || 0) + restante).toFixed(2))
      );
      pasos.push({
        cicloId: destinoFavor.cicloId,
        semanaCodigo: destinoFavor.semanaCodigo,
        montoAplicado: restante,
        saldoAntes: 0,
        saldoDespues: 0,
        accion: 'SALDO_FAVOR',
        nota: tieneLecheSiguiente
          ? 'Excedente aplicado como saldo a favor en la última semana con leche registrada.'
          : 'No hay semanas posteriores con leche/deuda: queda como saldo a favor.',
      });
    } else {
      distribucionMap.set(cicloInicialId, Number(((distribucionMap.get(cicloInicialId) || 0) + restante).toFixed(2)));
    }
  }

  const distribucion = Array.from(distribucionMap.entries()).map(([cicloId, montoUSD]) => ({
    cicloId,
    montoUSD,
  }));

  return { distribucion, pasos, saldoAFavor, tieneLecheSiguiente };
}
