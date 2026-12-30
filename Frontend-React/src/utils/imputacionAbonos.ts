export interface DespachoImputacionInput {
  id: number;
  fecha?: string | null;
  montoUSD: number;
}

export interface AbonoImputacionInput {
  id?: number;
  Id?: number;
  montoUSD?: number | null;
  MontoUSD?: number | null;
  montoUsd?: number | null;
  controlCompaniaId?: number | null;
  ControlCompaniaId?: number | null;
  observaciones?: string | null;
  Observaciones?: string | null;
  observacion?: string | null;
  Observacion?: string | null;
}

export type EstadoImputacionViaje =
  | 'PAGADO'
  | 'CUBIERTO_GENERAL'
  | 'PARCIAL'
  | 'PENDIENTE';

export interface EstadoViajeImputado {
  id: number;
  montoUSD: number;
  pagadoDirectoUSD: number;
  cubiertoGeneralUSD: number;
  totalCubiertoUSD: number;
  saldoRestanteUSD: number;
  pctPagado: number;
  estado: EstadoImputacionViaje;
  estaCubierto: boolean;
  tieneAbonoDirecto: boolean;
  tieneAbonoGeneral: boolean;
}

export interface ResultadoImputacionSemana {
  porViaje: Record<number, EstadoViajeImputado>;
  bolsaGeneralUSD: number;
  bolsaGeneralAplicadaUSD: number;
  abonosGeneralesCount: number;
  abonosDirectosCount: number;
  metodoImputacion: 'NINGUNO' | 'EXACTO' | 'FIFO' | 'SALDADA';
  viajesCubiertosPorGeneralCount: number;
  viajesPagadosDirectoCount: number;
  viajesCubiertosTotalCount: number;
  viajesParcialesCount: number;
  viajesPendientesCount: number;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Extrae los IDs de viajes explícitamente referenciados por un abono,
 * leyendo tanto `controlCompaniaId` como etiquetas `[VIAJE:#123]` o `[VIAJES:#123,#124]`.
 */
export function extraerViajesVinculadosAbono(
  ab: AbonoImputacionInput,
  validIds: Set<number>
): number[] {
  const encontrados: number[] = [];
  const seen = new Set<number>();

  const ccId = Number(ab.controlCompaniaId || ab.ControlCompaniaId || 0);
  if (ccId > 0 && validIds.has(ccId) && !seen.has(ccId)) {
    seen.add(ccId);
    encontrados.push(ccId);
  }

  const obsTxt = String(
    ab.observaciones || ab.Observaciones || ab.observacion || ab.Observacion || ''
  );
  const matches = obsTxt.matchAll(/\[VIAJES?:([#\d,\s]+)\]/gi);
  for (const m of matches) {
    const nums = m[1].match(/\d+/g) || [];
    for (const n of nums) {
      const parsed = Number(n);
      if (parsed > 0 && validIds.has(parsed) && !seen.has(parsed)) {
        seen.add(parsed);
        encontrados.push(parsed);
      }
    }
  }

  return encontrados;
}

/**
 * Busca si existe una ÚNICA combinación de viajes abiertos cuya suma en centavos
 * coincide exactamente (±1 centavo por redondeo) con `targetCents`.
 * Se detiene apenas encuentra 2 combinaciones distintas para garantizar unicidad.
 */
function buscarCombinacionExactaUnica(
  items: Array<{ id: number; cents: number }>,
  targetCents: number
): number[] | null {
  if (items.length === 0 || items.length > 18 || targetCents <= 0) return null;

  let found: number[] | null = null;
  let count = 0;

  // Sufijos acumulados para podar ramas imposibles rápidamente
  const suffixSum = new Array<number>(items.length + 1).fill(0);
  for (let i = items.length - 1; i >= 0; i--) {
    suffixSum[i] = suffixSum[i + 1] + items[i].cents;
  }

  const current: number[] = [];
  let visitedNodes = 0;
  const MAX_NODES = 25000;

  const dfs = (idx: number, acc: number) => {
    if (count > 1 || visitedNodes > MAX_NODES) return;
    visitedNodes += 1;
    if (Math.abs(acc - targetCents) <= 1 && current.length > 0) {
      count += 1;
      if (count === 1) {
        found = [...current];
      }
      return;
    }
    if (idx >= items.length) return;
    if (acc > targetCents + 1) return;
    if (acc + suffixSum[idx] < targetCents - 1) return;

    // Rama 1: incluir item[idx]
    current.push(items[idx].id);
    dfs(idx + 1, acc + items[idx].cents);
    current.pop();

    // Rama 2: omitir item[idx]
    dfs(idx + 1, acc);
  };

  dfs(0, 0);
  if (visitedNodes > MAX_NODES) return null;
  return count === 1 ? found : null;
}

/**
 * Motor puro de imputación contable de abonos por semana:
 * 1. Aplica primero los abonos con viaje explícito (soportando pagos totales y parciales).
 * 2. Acumula abonos libres (sin viaje asignado) + excedentes en `bolsaGeneralUSD`.
 * 3. Distribuye `bolsaGeneralUSD` sobre los viajes abiertos usando:
 *    - Semana 100% saldada -> todos cubiertos
 *    - Match Exacto Único al centavo (ej. 963 L + 1.032 L = $2.206,86) -> cubre exactamente esos viajes
 *    - Respaldo FIFO cronológico -> cubre del más antiguo al más nuevo, marcando el intermedio como PARCIAL
 *
 * Garantiza que la suma de `saldoRestanteUSD` por fila cuadre con el saldo real pendiente de la semana.
 */
export function calcularImputacionAbonosSemana(
  despachos: DespachoImputacionInput[],
  abonos: AbonoImputacionInput[],
  saldoSemanaReal: number
): ResultadoImputacionSemana {
  // Orden cronológico estable para FIFO
  const ordenados = [...despachos].sort((a, b) => {
    const fa = String(a.fecha || '');
    const fb = String(b.fecha || '');
    if (fa !== fb) return fa.localeCompare(fb);
    return Number(a.id) - Number(b.id);
  });

  const validIds = new Set<number>(ordenados.map((d) => d.id));
  const montoPorViaje = new Map<number, number>();
  const pagadoDirecto = new Map<number, number>();
  const cubiertoGeneral = new Map<number, number>();

  for (const d of ordenados) {
    montoPorViaje.set(d.id, Math.max(0, round2(Number(d.montoUSD || 0))));
    pagadoDirecto.set(d.id, 0);
    cubiertoGeneral.set(d.id, 0);
  }

  let bolsaGeneralUSD = 0;
  let abonosGeneralesCount = 0;
  let abonosDirectosCount = 0;

  // Paso 1: Abonos directos (1 o varios viajes etiquetados) vs Abonos generales
  for (const ab of abonos) {
    const rawMonto = ab.montoUSD ?? ab.MontoUSD ?? ab.montoUsd ?? 0;
    const monto = Math.max(0, round2(Number(rawMonto) || 0));
    if (monto <= 0) continue;

    const linked = extraerViajesVinculadosAbono(ab, validIds);
    if (linked.length === 0) {
      bolsaGeneralUSD = round2(bolsaGeneralUSD + monto);
      abonosGeneralesCount += 1;
      continue;
    }

    abonosDirectosCount += 1;
    let restanteAbono = monto;

    for (const vId of linked) {
      if (restanteAbono <= 0.005) break;
      const totalV = montoPorViaje.get(vId) || 0;
      const yaPagado = pagadoDirecto.get(vId) || 0;
      const faltaV = Math.max(0, round2(totalV - yaPagado));
      if (faltaV <= 0.005) continue;

      const aplicar = Math.min(faltaV, restanteAbono);
      pagadoDirecto.set(vId, round2(yaPagado + aplicar));
      restanteAbono = round2(restanteAbono - aplicar);
    }

    // Si un abono etiquetado excedió el monto de su(s) viaje(s), el excedente pasa a la bolsa general
    if (restanteAbono > 0.01) {
      bolsaGeneralUSD = round2(bolsaGeneralUSD + restanteAbono);
    }
  }

  // Paso 2: Distribuir bolsaGeneralUSD sobre viajes con saldo restante > 0.01
  const abiertos = ordenados
    .map((d) => {
      const totalV = montoPorViaje.get(d.id) || 0;
      const dirV = pagadoDirecto.get(d.id) || 0;
      const restaV = Math.max(0, round2(totalV - dirV));
      return { id: d.id, restaV };
    })
    .filter((x) => x.restaV > 0.01);

  let metodoImputacion: ResultadoImputacionSemana['metodoImputacion'] = 'NINGUNO';
  let bolsaGeneralAplicadaUSD = 0;

  if (abiertos.length > 0 && saldoSemanaReal <= 0.01) {
    metodoImputacion = 'SALDADA';
    for (const x of abiertos) {
      cubiertoGeneral.set(x.id, x.restaV);
      bolsaGeneralAplicadaUSD = round2(bolsaGeneralAplicadaUSD + x.restaV);
    }
  } else if (abiertos.length > 0 && bolsaGeneralUSD > 0.01) {
    const exactMatch = buscarCombinacionExactaUnica(
      abiertos.map((x) => ({ id: x.id, cents: Math.round(x.restaV * 100) })),
      Math.round(bolsaGeneralUSD * 100)
    );

    if (exactMatch && exactMatch.length > 0) {
      metodoImputacion = 'EXACTO';
      const exactSet = new Set(exactMatch);
      for (const x of abiertos) {
        if (exactSet.has(x.id)) {
          cubiertoGeneral.set(x.id, x.restaV);
          bolsaGeneralAplicadaUSD = round2(bolsaGeneralAplicadaUSD + x.restaV);
        }
      }
    } else {
      metodoImputacion = 'FIFO';
      let bolsaRestante = bolsaGeneralUSD;
      for (const x of abiertos) {
        if (bolsaRestante <= 0.005) break;
        const aplicar = Math.min(x.restaV, bolsaRestante);
        cubiertoGeneral.set(x.id, round2(aplicar));
        bolsaRestante = round2(bolsaRestante - aplicar);
        bolsaGeneralAplicadaUSD = round2(bolsaGeneralAplicadaUSD + aplicar);
      }
    }
  }

  // Paso 3: Consolidar estado final por viaje
  const porViaje: Record<number, EstadoViajeImputado> = {};
  let viajesCubiertosPorGeneralCount = 0;
  let viajesPagadosDirectoCount = 0;
  let viajesCubiertosTotalCount = 0;
  let viajesParcialesCount = 0;
  let viajesPendientesCount = 0;

  for (const d of ordenados) {
    const montoV = montoPorViaje.get(d.id) || 0;
    const dirV = pagadoDirecto.get(d.id) || 0;
    const genV = cubiertoGeneral.get(d.id) || 0;
    const totalCubierto = Math.min(montoV, round2(dirV + genV));
    const saldoRestante = Math.max(0, round2(montoV - totalCubierto));
    const pctPagado = montoV > 0 ? Math.min(100, Math.round((totalCubierto / montoV) * 100)) : 100;

    let estado: EstadoImputacionViaje;
    if (saldoRestante <= 0.01) {
      if (dirV >= montoV - 0.01) {
        estado = 'PAGADO';
        viajesPagadosDirectoCount += 1;
      } else {
        estado = 'CUBIERTO_GENERAL';
        viajesCubiertosPorGeneralCount += 1;
      }
      viajesCubiertosTotalCount += 1;
    } else if (totalCubierto > 0.01) {
      estado = 'PARCIAL';
      viajesParcialesCount += 1;
    } else {
      estado = 'PENDIENTE';
      viajesPendientesCount += 1;
    }

    porViaje[d.id] = {
      id: d.id,
      montoUSD: montoV,
      pagadoDirectoUSD: dirV,
      cubiertoGeneralUSD: genV,
      totalCubiertoUSD: totalCubierto,
      saldoRestanteUSD: saldoRestante,
      pctPagado,
      estado,
      estaCubierto: saldoRestante <= 0.01,
      tieneAbonoDirecto: dirV > 0.01,
      tieneAbonoGeneral: genV > 0.01,
    };
  }

  return {
    porViaje,
    bolsaGeneralUSD,
    bolsaGeneralAplicadaUSD,
    abonosGeneralesCount,
    abonosDirectosCount,
    metodoImputacion,
    viajesCubiertosPorGeneralCount,
    viajesPagadosDirectoCount,
    viajesCubiertosTotalCount,
    viajesParcialesCount,
    viajesPendientesCount,
  };
}
