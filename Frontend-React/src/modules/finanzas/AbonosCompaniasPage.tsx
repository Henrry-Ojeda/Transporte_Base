import { getHoyLocalYMD } from '@/utils/fechaLocal';
import React, { useState, useMemo, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import Swal from 'sweetalert2';
import * as XLSX from 'xlsx';
import { catalogosApi } from '@/api/catalogos.api';
import { bcvApi } from '@/api/bcv.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import { confirmDeleteOrDeactivate } from '@/lib/sweetalert';
import { descargarElementoComoPng, descargarElementoComoPdf } from '@/lib/reciboExport';
import { esReceptoriaPrincipal } from '@/utils/procesoViaje';
import { calcularImputacionAbonosSemana } from '@/utils/imputacionAbonos';
import { useAuthStore } from '@/stores/authStore';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import type { CompaniaDto } from '@/types';

interface FilaSemanaCobro {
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

interface FilaCompaniaResumen {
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

interface DespachoSemanaItem {
  id: number;
  fecha: string;
  tipoLeche: string;
  litrosDespachados: number;
  litrosRecibidos: number;
  precioLitroUSD: number;
  montoUSD: number;
  observacion?: string;
}

const fmtUSD = (val: number) =>
  `$${Number(val || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtBs = (val: number) =>
  `${Number(val || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs`;

const fmtLitros = (val: number) => `${Number(val || 0).toLocaleString('es-VE')} L`;

const badgeTipoLeche = (tipo: string) => {
  const t = (tipo || 'VACA').toUpperCase();
  if (t === 'BUFALA') {
    return { bg: '#ede9fe', color: '#6d28d9', border: '#ddd6fe', label: 'Búfala' };
  }
  if (t === 'ACIDA') {
    return { bg: '#fef3c7', color: '#b45309', border: '#fde68a', label: 'Ácida' };
  }
  return { bg: '#dbeafe', color: '#1d4ed8', border: '#bfdbfe', label: 'Vaca' };
};

interface PasoCascadaAbono {
  cicloId: number;
  semanaCodigo: string;
  montoAplicado: number;
  saldoAntes: number;
  saldoDespues: number;
  accion: 'CIERRA' | 'PARCIAL' | 'OMITIDA' | 'SALDO_FAVOR';
  nota: string;
}

function calcularCascadaAbono(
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

export const AbonosCompaniasPage: React.FC = () => {
  const queryClient = useQueryClient();
  const hasBufala = useAuthStore((s) => s.hasTenantModule('MOD_LECHE_BUFALA'));
  const empresaNombre = useAuthStore((s) => s.user?.empresaNombre) || 'TrazaLac';
  const { canCreate, canEdit, canDelete } = useModulePermissions('ABONOS');
  const hoyStr = getHoyLocalYMD();

  const [exportandoDeudores, setExportandoDeudores] = useState<'png' | 'pdf' | null>(null);
  const [menuExportarAbierto, setMenuExportarAbierto] = useState<boolean>(false);

  const [tabActiva, setTabActiva] = useState<'resumen' | 'companias' | 'historial'>('companias');
  const [filtroCompania, setFiltroCompania] = useState<string>('');
  const [filtroSemana, setFiltroSemana] = useState<string>('');
  const [mostrarCanceladas, setMostrarCanceladas] = useState<boolean>(false);

  // Modal Agregar / Editar Deuda Vieja (USD - Bs, Fecha, Litros opcional)
  const [modalDeudaViejaOpen, setModalDeudaViejaOpen] = useState<boolean>(false);
  const [deudaViejaEditId, setDeudaViejaEditId] = useState<number | null>(null);
  const [dvCompaniaId, setDvCompaniaId] = useState<number>(0);
  const [dvFecha, setDvFecha] = useState<string>(hoyStr);
  const [dvConcepto, setDvConcepto] = useState<string>('');
  const [dvMontoUSD, setDvMontoUSD] = useState<string>('');
  const [dvMontoBs, setDvMontoBs] = useState<string>('');
  const [dvTasaBcv, setDvTasaBcv] = useState<number>(0);
  const [dvTasaBcvStr, setDvTasaBcvStr] = useState<string>('');
  const [dvTasaNota, setDvTasaNota] = useState<string>('');
  const [dvLitros, setDvLitros] = useState<string>('');
  const [dvObs, setDvObs] = useState<string>('');

  // Modal Detalle + Abono de UNA SEMANA ESPECÍFICA
  const [semanaActiva, setSemanaActiva] = useState<FilaSemanaCobro | null>(null);
  const [modalAbonoSemanaOpen, setModalAbonoSemanaOpen] = useState<boolean>(false);
  const [preciosEditados, setPreciosEditados] = useState<Record<number, string>>({});
  const [tiposEditados, setTiposEditados] = useState<Record<number, string>>({});
  const [semMontoUSD, setSemMontoUSD] = useState<string>('');
  const [semFecha, setSemFecha] = useState<string>(hoyStr);
  const [semTasaBcv, setSemTasaBcv] = useState<number>(0);
  const [semTasaBcvStr, setSemTasaBcvStr] = useState<string>('');
  const [semTasaNota, setSemTasaNota] = useState<string>('');
  const [semUltimoCampo, setSemUltimoCampo] = useState<'usd' | 'bs'>('usd');
  const [semMontoBsManual, setSemMontoBsManual] = useState<string>('');
  const [semTipoPago, setSemTipoPago] = useState<string>('TRANSFERENCIA');
  const [semBancoId, setSemBancoId] = useState<number>(0);
  const [semReferencia, setSemReferencia] = useState<string>('');
  const [semObs, setSemObs] = useState<string>('');
  const [semViajeDestinoId, setSemViajeDestinoId] = useState<number>(0);
  const [viajesSeleccionadosSemana, setViajesSeleccionadosSemana] = useState<Set<number>>(new Set());
  const [tabModalSemana, setTabModalSemana] = useState<'envios' | 'abonos'>('envios');
  const [filtroPagoEnvios, setFiltroPagoEnvios] = useState<'TODOS' | 'PENDIENTES' | 'PAGADOS'>('TODOS');

  useEffect(() => {
    setViajesSeleccionadosSemana(new Set());
    setTabModalSemana('envios');
    setFiltroPagoEnvios('TODOS');
  }, [semanaActiva?.cicloId, semanaActiva?.companiaId, semanaActiva?.deudaViejaId]);

  // Modal General Registrar Abono (para botón superior multi-semana)
  const [modalAbonoOpen, setModalAbonoOpen] = useState<boolean>(false);
  const [abonoCompaniaId, setAbonoCompaniaId] = useState<number>(0);
  const [abonoFecha, setAbonoFecha] = useState<string>(hoyStr);
  const [abonoBancoId, setAbonoBancoId] = useState<number>(0);
  const [abonoTipoPago, setAbonoTipoPago] = useState<string>('TRANSFERENCIA');
  const [abonoReferencia, setAbonoReferencia] = useState<string>('');
  const [abonoObs, setAbonoObs] = useState<string>('');
  const [abonoTasaBcv, setAbonoTasaBcv] = useState<number>(0);
  const [abonoMontoBsManual, setAbonoMontoBsManual] = useState<string>('');
  const [montosPorSemana, setMontosPorSemana] = useState<Record<number, string>>({});

  // Modal Comprobante individual de Abono
  const [detalleAbonoItem, setDetalleAbonoItem] = useState<any | null>(null);
  const [abonoEditando, setAbonoEditando] = useState<any | null>(null);
  const [editAbonoForm, setEditAbonoForm] = useState({
    fecha: hoyStr,
    montoUSD: '',
    tasaBcv: 0,
    tasaBcvStr: '',
    tasaNota: '',
    ultimoCampo: 'usd' as 'usd' | 'bs',
    montoBsManual: '',
    tipoPago: 'TRANSFERENCIA',
    bancoId: 0,
    referencia: '',
    obs: '',
  });

  const abrirEditarAbono = (ab: any) => {
    const rawF = ab.fecha ?? ab.Fecha ?? '';
    const fStr = rawF ? String(rawF).split('T')[0] : hoyStr;
    const mUsd = Number(ab.montoUSD ?? ab.MontoUSD ?? 0);
    const tBcv = Number(ab.tasaBcv ?? ab.TasaBcv ?? 0) || tasaActual;
    const mBs = Number(ab.montoBs ?? ab.MontoBs ?? 0);
    setEditAbonoForm({
      fecha: fStr,
      montoUSD: mUsd > 0 ? mUsd.toFixed(2) : '',
      tasaBcv: tBcv,
      tasaBcvStr: tBcv > 0 ? String(tBcv) : '',
      tasaNota: '',
      ultimoCampo: 'usd',
      montoBsManual: mBs > 0 ? mBs.toFixed(2) : (mUsd > 0 && tBcv > 0 ? (mUsd * tBcv).toFixed(2) : ''),
      tipoPago: String(ab.tipoPago ?? ab.TipoPago ?? 'TRANSFERENCIA'),
      bancoId: Number(ab.bancoId ?? ab.BancoId ?? 0),
      referencia: String(ab.referenciaBancaria ?? ab.ReferenciaBancaria ?? ''),
      obs: String(ab.observaciones ?? ab.Observaciones ?? ''),
    });
    setAbonoEditando(ab);
  };

  // Queries (con staleTime y refetchOnWindowFocus desactivado para carga instantánea sin re-descargas masivas)
  const { data: resumenSemanasRaw = [], isLoading: cargandoResumen } = useQuery<any[]>({
    queryKey: ['companias-cobranzas-semanas'],
    queryFn: () => catalogosApi.getResumenCobranzasSemanas(),
    staleTime: 2 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const { data: abonosRaw = [], isLoading: cargandoAbonos } = useQuery<any[]>({
    queryKey: ['companias-abonos-historial'],
    queryFn: () => catalogosApi.getAbonosCompanias(),
    staleTime: 2 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const { data: companiasRaw = [] } = useQuery<CompaniaDto[]>({
    queryKey: ['companias-activas-cobranza'],
    queryFn: () => catalogosApi.getCompanias(true),
    staleTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const { data: bancos = [] } = useQuery<any[]>({
    queryKey: ['bancos-catalogo'],
    queryFn: () => catalogosApi.getBancos(),
    staleTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const { data: bcv } = useQuery({
    queryKey: ['bcv-rate'],
    queryFn: () => bcvApi.getTasaHoy(),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
  const tasaActual = Number(bcv?.tasa || 0) || 1;

  // Historial BCV (1000 días = ~97KB): carga perezosa SOLO cuando se abre un modal que requiere selector de tasa histórica
  const necesitaHistorialBcv = Boolean(
    modalAbonoSemanaOpen || modalAbonoOpen || modalDeudaViejaOpen || abonoEditando || semanaActiva
  );
  const { data: bcvHistorialRaw = [] } = useQuery({
    queryKey: ['bcv-historial-abonos'],
    queryFn: () => bcvApi.getHistorial(1000),
    enabled: necesitaHistorialBcv,
    staleTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const bcvHistorialOrdenado = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of bcvHistorialRaw || []) {
      const rawFecha = (item as any).fecha ?? (item as any).Fecha ?? '';
      const f = String(rawFecha).split('T')[0];
      const tasa = Number(
        (item as any).tasaDolarBs ??
        (item as any).TasaDolarBs ??
        (item as any).tasa ??
        (item as any).Tasa ??
        0
      );
      if (f && tasa > 0 && !map.has(f)) {
        map.set(f, tasa);
      }
    }
    return Array.from(map.entries())
      .map(([fecha, tasa]) => ({ fecha, tasa }))
      .sort((a, b) => a.fecha.localeCompare(b.fecha));
  }, [bcvHistorialRaw]);

  const buscarTasaBcvPorFechaHaciaArriba = (fechaStr: string): { tasa: number; nota: string } => {
    const target = String(fechaStr || '').split('T')[0];
    if (!target || bcvHistorialOrdenado.length === 0) {
      return { tasa: tasaActual, nota: 'Tasa actual (sin historial)' };
    }
    const exacta = bcvHistorialOrdenado.find((r) => r.fecha === target);
    if (exacta) {
      return { tasa: exacta.tasa, nota: `✓ BCV ${exacta.fecha}` };
    }
    const siguiente = bcvHistorialOrdenado.find((r) => r.fecha > target);
    if (siguiente) {
      return { tasa: siguiente.tasa, nota: `↗ BCV del ${siguiente.fecha}` };
    }
    const ultima = bcvHistorialOrdenado[bcvHistorialOrdenado.length - 1];
    return { tasa: ultima.tasa, nota: `Última disponible (${ultima.fecha})` };
  };

  // Query de despachos diarios de la semana abierta (con caché 2 min + prefetch al pasar mouse)
  const prefetchDespachosSemana = (fila: FilaSemanaCobro) => {
    if (fila.esDeudaVieja || !fila.companiaId || !fila.cicloId) return;
    queryClient.prefetchQuery({
      queryKey: ['compania-semana-despachos', fila.companiaId, fila.cicloId],
      queryFn: () => catalogosApi.getDespachosSemanaCompania(fila.companiaId, fila.cicloId),
      staleTime: 2 * 60 * 1000,
    });
  };

  const { data: despachosSemanaRaw = [], isLoading: cargandoDespachosSemana } = useQuery<any[]>({
    queryKey: ['compania-semana-despachos', semanaActiva?.companiaId, semanaActiva?.cicloId],
    queryFn: () =>
      semanaActiva && !semanaActiva.esDeudaVieja
        ? catalogosApi.getDespachosSemanaCompania(semanaActiva.companiaId, semanaActiva.cicloId)
        : Promise.resolve([]),
    enabled: !!semanaActiva && !semanaActiva.esDeudaVieja,
    staleTime: 2 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const despachosSemana: DespachoSemanaItem[] = useMemo(() => {
    return (despachosSemanaRaw || []).map((d: any) => ({
      id: Number(d.id ?? d.Id ?? 0),
      fecha: d.fecha ?? d.Fecha ?? '',
      tipoLeche: String(d.tipoLeche ?? d.TipoLeche ?? 'VACA').toUpperCase(),
      litrosDespachados: Number(d.litrosDespachados ?? d.LitrosDespachados ?? 0),
      litrosRecibidos: Number(d.litrosRecibidos ?? d.LitrosRecibidos ?? 0),
      precioLitroUSD: Number(d.precioLitroUSD ?? d.PrecioLitroUSD ?? 0),
      montoUSD: Number(d.montoUSD ?? d.MontoUSD ?? 0),
      observacion: d.observacion ?? d.Observacion ?? '',
    }));
  }, [despachosSemanaRaw]);

  useEffect(() => {
    if (!semanaActiva || despachosSemana.length === 0) {
      setPreciosEditados({});
      setTiposEditados({});
      return;
    }
    const pMap: Record<number, string> = {};
    const tMap: Record<number, string> = {};
    for (const d of despachosSemana) {
      pMap[d.id] = d.precioLitroUSD.toFixed(2);
      tMap[d.id] = d.tipoLeche;
    }
    setPreciosEditados(pMap);
    setTiposEditados(tMap);
  }, [semanaActiva?.id, despachosSemana]);

  const companiasExternas = useMemo(
    () => (companiasRaw || []).filter((c) => !esReceptoriaPrincipal(c)),
    [companiasRaw]
  );

  // Normalizar filas Compañía + Semana (y Deudas Viejas manuales)
  const filasSemanas: FilaSemanaCobro[] = useMemo(() => {
    return (resumenSemanasRaw || [])
      .map((r: any) => {
        const compId = Number(r.companiaId ?? r.CompaniaId ?? 0);
        const cicId = Number(r.cicloId ?? r.CicloId ?? 0);
        const esDeudaVieja = Boolean(r.esDeudaVieja ?? r.EsDeudaVieja ?? false);
        const deudaViejaId = Number(r.deudaViejaId ?? r.DeudaViejaId ?? 0) || undefined;
        const litrosRec = Number(r.litrosRecibidos ?? r.LitrosRecibidos ?? 0);
        const litrosDesp = Number(r.litrosDespachados ?? r.LitrosDespachados ?? 0);
        const cantDesp = Number(r.cantidadDespachos ?? r.CantidadDespachos ?? 0);
        const facturado = Number(r.totalFacturadoUSD ?? r.TotalFacturadoUSD ?? 0);
        const abonado = Number(r.totalAbonadoUSD ?? r.TotalAbonadoUSD ?? 0);
        const saldo = Number(r.saldoPendienteUSD ?? r.SaldoPendienteUSD ?? (facturado - abonado));
        const fechaDvRaw = r.fechaDeudaVieja ?? r.FechaDeudaVieja ?? '';
        const fechaDv = fechaDvRaw ? String(fechaDvRaw).split('T')[0] : undefined;
        return {
          id: esDeudaVieja && deudaViejaId ? `dv-${deudaViejaId}` : `${compId}-${cicId}`,
          companiaId: compId,
          companiaNombre: r.companiaNombre ?? r.CompaniaNombre ?? `Compañía #${compId}`,
          precioLitroUSD: Number(r.precioLitroUSD ?? r.PrecioLitroUSD ?? 0),
          precioBufalaLitroUSD: Number(r.precioBufalaLitroUSD ?? r.PrecioBufalaLitroUSD ?? 0),
          precioAcidaLitroUSD: Number(r.precioAcidaLitroUSD ?? r.PrecioAcidaLitroUSD ?? 0),
          cicloId: cicId,
          semanaCodigo: r.semanaCodigo ?? r.SemanaCodigo ?? (esDeudaVieja ? 'Deuda Anterior' : `Semana #${cicId}`),
          diaAperturaSemana: r.diaAperturaSemana ?? r.DiaAperturaSemana ?? 'Martes',
          diaCierreSemana: r.diaCierreSemana ?? r.DiaCierreSemana ?? 'Lunes',
          litrosDespachados: litrosDesp,
          litrosRecibidos: litrosRec,
          litrosVaca: Number(r.litrosVaca ?? r.LitrosVaca ?? 0),
          litrosBufala: Number(r.litrosBufala ?? r.LitrosBufala ?? 0),
          litrosAcida: Number(r.litrosAcida ?? r.LitrosAcida ?? 0),
          cantidadDespachos: cantDesp,
          totalFacturadoUSD: facturado,
          totalAbonadoUSD: abonado,
          saldoPendienteUSD: saldo,
          esDeudaVieja,
          deudaViejaId,
          fechaDeudaVieja: fechaDv,
          montoBsDeudaVieja: Number(r.montoBsDeudaVieja ?? r.MontoBsDeudaVieja ?? 0),
          tasaBcvDeudaVieja: Number(r.tasaBcvDeudaVieja ?? r.TasaBcvDeudaVieja ?? 0),
          observacionesDeudaVieja: r.observacionesDeudaVieja ?? r.ObservacionesDeudaVieja ?? '',
        };
      })
      .filter((f) => f.esDeudaVieja || f.cantidadDespachos > 0 || f.litrosRecibidos > 0 || f.litrosDespachados > 0);
  }, [resumenSemanasRaw]);

  // Mantener sincronizada la semanaActiva si se actualizan precios o abonos
  const semanaActivaActualizada = useMemo(() => {
    if (!semanaActiva) return null;
    return filasSemanas.find((f) => f.id === semanaActiva.id) || semanaActiva;
  }, [filasSemanas, semanaActiva]);

  // Solo semanas que tienen despachos (y saldo pendiente, salvo que se pida ver canceladas)
  const semanasConDespachos = useMemo(() => {
    const map = new Map<number, string>();
    for (const f of filasSemanas) {
      if (filtroCompania && String(f.companiaId) !== filtroCompania) continue;
      const sinPrecio = (f.litrosRecibidos > 0 || f.litrosDespachados > 0) && f.totalFacturadoUSD <= 0.01;
      if (!mostrarCanceladas && f.saldoPendienteUSD <= 0.01 && !sinPrecio) continue;
      if (f.cicloId > 0 && !map.has(f.cicloId)) {
        map.set(f.cicloId, f.semanaCodigo);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => b[0] - a[0])
      .map(([id, codigo]) => ({ id, codigo }));
  }, [filasSemanas, filtroCompania, mostrarCanceladas]);

  const filasFiltradas = useMemo(() => {
    return filasSemanas.filter((f) => {
      if (filtroCompania && String(f.companiaId) !== filtroCompania) return false;
      if (filtroSemana && String(f.cicloId) !== filtroSemana) return false;
      const sinPrecio = (f.litrosRecibidos > 0 || f.litrosDespachados > 0) && f.totalFacturadoUSD <= 0.01;
      if (!mostrarCanceladas && f.saldoPendienteUSD <= 0.01 && !sinPrecio) return false;
      return true;
    });
  }, [filasSemanas, filtroCompania, filtroSemana, mostrarCanceladas]);

  // Agrupado por Compañía (incluye todas las compañías externas activas para poder ver deuda o agregar deuda vieja)
  const filasPorCompania: FilaCompaniaResumen[] = useMemo(() => {
    const map = new Map<number, FilaCompaniaResumen>();
    for (const c of companiasExternas) {
      if (filtroCompania && String(c.id) !== filtroCompania) continue;
      map.set(Number(c.id), {
        companiaId: Number(c.id),
        companiaNombre: c.nombre,
        precioLitroUSD: Number((c as any).precioCompraLitroUSD ?? (c as any).precioLitroUSD ?? 0),
        cantidadSemanas: 0,
        cantidadDeudasViejas: 0,
        cantidadDespachos: 0,
        litrosRecibidos: 0,
        totalFacturadoUSD: 0,
        totalAbonadoUSD: 0,
        saldoPendienteUSD: 0,
      });
    }
    for (const f of filasFiltradas) {
      const existing = map.get(f.companiaId);
      if (existing) {
        if (f.esDeudaVieja) {
          existing.cantidadDeudasViejas += 1;
        } else {
          existing.cantidadSemanas += 1;
        }
        existing.cantidadDespachos += f.cantidadDespachos;
        existing.litrosRecibidos += f.litrosRecibidos;
        existing.totalFacturadoUSD += f.totalFacturadoUSD;
        existing.totalAbonadoUSD += f.totalAbonadoUSD;
        existing.saldoPendienteUSD += Math.max(0, f.saldoPendienteUSD);
      } else {
        map.set(f.companiaId, {
          companiaId: f.companiaId,
          companiaNombre: f.companiaNombre,
          precioLitroUSD: f.precioLitroUSD,
          cantidadSemanas: f.esDeudaVieja ? 0 : 1,
          cantidadDeudasViejas: f.esDeudaVieja ? 1 : 0,
          cantidadDespachos: f.cantidadDespachos,
          litrosRecibidos: f.litrosRecibidos,
          totalFacturadoUSD: f.totalFacturadoUSD,
          totalAbonadoUSD: f.totalAbonadoUSD,
          saldoPendienteUSD: Math.max(0, f.saldoPendienteUSD),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (Math.abs(b.saldoPendienteUSD - a.saldoPendienteUSD) > 0.01) {
        return b.saldoPendienteUSD - a.saldoPendienteUSD;
      }
      return a.companiaNombre.localeCompare(b.companiaNombre);
    });
  }, [filasFiltradas, companiasExternas, filtroCompania]);

  const abonosFiltrados = useMemo(() => {
    return (abonosRaw || []).filter((a: any) => {
      if (!mostrarCanceladas && String(a.tipoPago ?? a.TipoPago ?? '').toUpperCase() === 'CIERRE_HISTORICO') return false;
      if (filtroCompania && String(a.companiaId ?? a.CompaniaId) !== filtroCompania) return false;
      if (filtroSemana && String(a.cicloId ?? a.CicloId ?? 0) !== filtroSemana) return false;
      return true;
    });
  }, [abonosRaw, filtroCompania, filtroSemana, mostrarCanceladas]);

  // Abonos de la semana o deuda vieja abierta en el modal
  const abonosDeSemanaActiva = useMemo(() => {
    if (!semanaActivaActualizada) return [];
    return (abonosRaw || []).filter((a: any) => {
      const cId = Number(a.companiaId ?? a.CompaniaId ?? 0);
      const dvId = Number(a.deudaViejaId ?? a.DeudaViejaId ?? 0);
      if (semanaActivaActualizada.esDeudaVieja && semanaActivaActualizada.deudaViejaId) {
        return dvId === semanaActivaActualizada.deudaViejaId;
      }
      const cicId = Number(a.cicloId ?? a.CicloId ?? 0);
      return dvId === 0 && cId === semanaActivaActualizada.companiaId && cicId === semanaActivaActualizada.cicloId;
    });
  }, [abonosRaw, semanaActivaActualizada]);

  // Helper compartido: SOLO compañías de servicio RUTA que deben dinero + totales
  const obtenerDeudoresRuta = () => {
    const idsTransporte = new Set<number>(
      (companiasRaw || [])
        .filter(
          (c) =>
            Number(c.tipoServicioId ?? 1) === 2 ||
            String(c.tipoServicioNombre || '').toUpperCase() === 'TRANSPORTE'
        )
        .map((c) => Number(c.id))
    );

    const pendientes = filasSemanas
      .filter((f) => {
        if (idsTransporte.has(f.companiaId)) return false;
        if (filtroCompania && String(f.companiaId) !== filtroCompania) return false;
        if (filtroSemana && String(f.cicloId) !== filtroSemana) return false;
        return Number(f.saldoPendienteUSD || 0) > 0.01;
      })
      .sort((a, b) => {
        const cmp = a.companiaNombre.localeCompare(b.companiaNombre);
        if (cmp !== 0) return cmp;
        return (a.cicloId || 0) - (b.cicloId || 0);
      });

    const totalFact = Number(pendientes.reduce((s, f) => s + Number(f.totalFacturadoUSD || 0), 0).toFixed(2));
    const totalAbon = Number(pendientes.reduce((s, f) => s + Number(f.totalAbonadoUSD || 0), 0).toFixed(2));
    const totalDif = Number(pendientes.reduce((s, f) => s + Math.max(0, Number(f.saldoPendienteUSD || 0)), 0).toFixed(2));

    return { pendientes, totalFact, totalAbon, totalDif };
  };

  // 1) Exportar Excel (SOLO RUTA con saldo pendiente + TOTAL GENERAL)
  const exportarDeudoresExcel = () => {
    const { pendientes, totalFact, totalAbon, totalDif } = obtenerDeudoresRuta();

    if (pendientes.length === 0) {
      toast.info('No hay compañías de RUTA con saldo pendiente para exportar.');
      return;
    }

    const rows = pendientes.map((f) => ({
      'COMPAÑÍA': f.companiaNombre,
      'NÚMERO DE SEMANA': f.esDeudaVieja ? `Deuda Vieja: ${f.semanaCodigo}` : f.semanaCodigo,
      'TOTAL ($)': Number(Number(f.totalFacturadoUSD || 0).toFixed(2)),
      'ABONOS ($)': Number(Number(f.totalAbonadoUSD || 0).toFixed(2)),
      'DIFERENCIA ($)': Number(Math.max(0, Number(f.saldoPendienteUSD || 0)).toFixed(2)),
    }));

    rows.push({
      'COMPAÑÍA': 'TOTAL GENERAL',
      'NÚMERO DE SEMANA': `${pendientes.length} cuenta(s) pendiente(s) (RUTA)`,
      'TOTAL ($)': totalFact,
      'ABONOS ($)': totalAbon,
      'DIFERENCIA ($)': totalDif,
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 30 },
      { wch: 28 },
      { wch: 15 },
      { wch: 15 },
      { wch: 16 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Deudores_Ruta');
    XLSX.writeFile(wb, `Companias_Deudoras_RUTA_${hoyStr}.xlsx`);
    toast.success(`Exportadas ${pendientes.length} cuenta(s) pendiente(s) de RUTA a Excel.`);
  };

  // 2) Exportar Imagen (PNG) o PDF (SOLO RUTA con saldo pendiente + TOTAL GENERAL)
  const exportarDeudoresVisual = async (formato: 'png' | 'pdf') => {
    const { pendientes } = obtenerDeudoresRuta();
    if (pendientes.length === 0) {
      toast.info('No hay compañías de RUTA con saldo pendiente para exportar.');
      return;
    }

    setExportandoDeudores(formato);
    await new Promise((r) => setTimeout(r, 120));
    try {
      const filenameBase = `Companias_Deudoras_RUTA_${hoyStr}`;
      if (formato === 'png') {
        await descargarElementoComoPng('reporte-deudores-ruta-export', filenameBase);
        toast.success('Imagen PNG de deudores descargada.');
      } else {
        await descargarElementoComoPdf('reporte-deudores-ruta-export', filenameBase, false);
        toast.success('Reporte PDF de deudores descargado.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Error al generar el archivo.');
    } finally {
      setExportandoDeudores(null);
    }
  };

  // KPIs: EXCLUSIVAMENTE sobre cuentas/semanas abiertas (pendientes > $0.01)
  // Cuando todo queda cancelado, Total Deuda = $0,00 | Abonos = $0,00 | Diferencia = $0,00
  const kpis = useMemo(() => {
    const abiertas = filasFiltradas.filter((f) => f.saldoPendienteUSD > 0.01);
    const facturado = abiertas.reduce((acc, f) => acc + f.totalFacturadoUSD, 0);
    const abonado = abiertas.reduce((acc, f) => acc + f.totalAbonadoUSD, 0);
    const saldo = abiertas.reduce((acc, f) => acc + Math.max(0, f.saldoPendienteUSD), 0);
    const litros = abiertas.reduce((acc, f) => acc + f.litrosRecibidos, 0);
    const companiasDeudoras = new Set(abiertas.map((f) => f.companiaId)).size;
    const pctCobrado = facturado > 0 ? Math.min(100, (abonado / facturado) * 100) : 0;
    return { facturado, abonado, saldo, litros, companiasDeudoras, pctCobrado, cuentasAbiertas: abiertas.length };
  }, [filasFiltradas]);

  // Detectar cambios de precio en el modal de semana
  const hayCambiosPrecioSemana = useMemo(() => {
    return despachosSemana.some((d) => {
      const pEdit = Number(preciosEditados[d.id]);
      const tEdit = tiposEditados[d.id] || d.tipoLeche;
      return (
        (!isNaN(pEdit) && Math.abs(pEdit - d.precioLitroUSD) > 0.0001) ||
        tEdit !== d.tipoLeche
      );
    });
  }, [despachosSemana, preciosEditados, tiposEditados]);

  // Totales en vivo de la semana mientras se editan precios
  const totalesLiveSemana = useMemo(() => {
    if (!semanaActivaActualizada) return { facturado: 0, abonado: 0, saldo: 0, vacaL: 0, vacaUSD: 0, bufalaL: 0, bufalaUSD: 0, acidaL: 0, acidaUSD: 0 };
    if (despachosSemana.length === 0) {
      return {
        facturado: semanaActivaActualizada.totalFacturadoUSD,
        abonado: semanaActivaActualizada.totalAbonadoUSD,
        saldo: Math.max(0, semanaActivaActualizada.saldoPendienteUSD),
        vacaL: semanaActivaActualizada.litrosVaca,
        vacaUSD: 0,
        bufalaL: semanaActivaActualizada.litrosBufala,
        bufalaUSD: 0,
        acidaL: semanaActivaActualizada.litrosAcida,
        acidaUSD: 0,
      };
    }
    let facturado = 0;
    let vacaL = 0, vacaUSD = 0, bufalaL = 0, bufalaUSD = 0, acidaL = 0, acidaUSD = 0;
    for (const d of despachosSemana) {
      const p = Number(preciosEditados[d.id] ?? d.precioLitroUSD) || 0;
      const t = (tiposEditados[d.id] ?? d.tipoLeche).toUpperCase();
      const sub = d.litrosRecibidos * p;
      facturado += sub;
      if (t === 'BUFALA') {
        bufalaL += d.litrosRecibidos;
        bufalaUSD += sub;
      } else if (t === 'ACIDA') {
        acidaL += d.litrosRecibidos;
        acidaUSD += sub;
      } else {
        vacaL += d.litrosRecibidos;
        vacaUSD += sub;
      }
    }
    const abonado = semanaActivaActualizada.totalAbonadoUSD;
    const saldo = Math.max(0, facturado - abonado);
    return { facturado, abonado, saldo, vacaL, vacaUSD, bufalaL, bufalaUSD, acidaL, acidaUSD };
  }, [semanaActivaActualizada, despachosSemana, preciosEditados, tiposEditados]);

  // Motor dinámico de imputación contable (Directo + Match Exacto único -> FIFO con soporte Parcial)
  const imputacionSemana = useMemo(() => {
    return calcularImputacionAbonosSemana(
      despachosSemana.map((d) => {
        const p = Number(preciosEditados[d.id] ?? d.precioLitroUSD) || 0;
        return {
          id: d.id,
          fecha: d.fecha,
          montoUSD: d.litrosRecibidos * p,
        };
      }),
      abonosDeSemanaActiva as any[],
      totalesLiveSemana.saldo
    );
  }, [despachosSemana, preciosEditados, abonosDeSemanaActiva, totalesLiveSemana.saldo]);

  const aplicarFechaAbonoSemana = (nuevaFecha: string) => {
    setSemFecha(nuevaFecha);
    const { tasa, nota } = buscarTasaBcvPorFechaHaciaArriba(nuevaFecha);
    setSemTasaBcv(tasa);
    setSemTasaBcvStr(tasa > 0 ? String(tasa) : '');
    setSemTasaNota(nota);
    if (tasa > 0) {
      if (semUltimoCampo === 'bs' && Number(semMontoBsManual) > 0) {
        setSemMontoUSD((Number(semMontoBsManual) / tasa).toFixed(2));
      } else if (Number(semMontoUSD) > 0) {
        setSemMontoBsManual((Number(semMontoUSD) * tasa).toFixed(2));
      }
    }
  };

  const handleSemMontoUSDChange = (val: string) => {
    setSemUltimoCampo('usd');
    setSemMontoUSD(val);
    const n = Number(val);
    const tasaEf = semTasaBcv > 0 ? semTasaBcv : tasaActual;
    if (val.trim() === '' || isNaN(n) || n <= 0) {
      setSemMontoBsManual('');
    } else if (tasaEf > 0) {
      setSemMontoBsManual((n * tasaEf).toFixed(2));
    }
  };

  const handleSemMontoBsChange = (val: string) => {
    setSemUltimoCampo('bs');
    setSemMontoBsManual(val);
    const n = Number(val);
    const tasaEf = semTasaBcv > 0 ? semTasaBcv : tasaActual;
    if (val.trim() === '' || isNaN(n) || n <= 0) {
      setSemMontoUSD('');
    } else if (tasaEf > 0) {
      setSemMontoUSD((n / tasaEf).toFixed(2));
    }
  };

  const handleSemTasaBcvChange = (val: string) => {
    setSemTasaBcvStr(val);
    const tasa = Number(val) || 0;
    setSemTasaBcv(tasa);
    setSemTasaNota('✎ Editada manualmente');
    if (tasa > 0) {
      if (semUltimoCampo === 'bs' && Number(semMontoBsManual) > 0) {
        setSemMontoUSD((Number(semMontoBsManual) / tasa).toFixed(2));
      } else if (Number(semMontoUSD) > 0) {
        setSemMontoBsManual((Number(semMontoUSD) * tasa).toFixed(2));
      }
    }
  };

  const prepararFormularioAbonoSemana = (
    montoPrellenado?: number,
    obsPrellenada?: string,
    viajeDestinoId?: number
  ) => {
    const { tasa, nota } = buscarTasaBcvPorFechaHaciaArriba(hoyStr);
    const usdStr = montoPrellenado && montoPrellenado > 0 ? montoPrellenado.toFixed(2) : '';
    setSemMontoUSD(usdStr);
    setSemFecha(hoyStr);
    setSemTasaBcv(tasa);
    setSemTasaBcvStr(tasa > 0 ? String(tasa) : '');
    setSemTasaNota(nota);
    setSemUltimoCampo('usd');
    setSemMontoBsManual(usdStr && tasa > 0 ? (Number(usdStr) * tasa).toFixed(2) : '');
    setSemTipoPago('TRANSFERENCIA');
    setSemBancoId(0);
    setSemReferencia('');
    setSemObs(obsPrellenada || '');
    setSemViajeDestinoId(viajeDestinoId && viajeDestinoId > 0 ? viajeDestinoId : 0);
  };

  const abrirSemanaDetalle = (fila: FilaSemanaCobro, montoPrellenado?: number, abrirFormDirecto?: boolean) => {
    setSemanaActiva(fila);
    prepararFormularioAbonoSemana(montoPrellenado);
    setModalAbonoSemanaOpen(Boolean(abrirFormDirecto || (montoPrellenado && montoPrellenado > 0)));
  };

  // Semanas con despachos de la compañía seleccionada en el modal general
  const semanasDeCompaniaModal = useMemo(() => {
    if (!abonoCompaniaId) return [];
    return filasSemanas.filter((f) => f.companiaId === abonoCompaniaId);
  }, [filasSemanas, abonoCompaniaId]);

  const totalUsdModal = useMemo(() => {
    return Object.values(montosPorSemana).reduce((acc, v) => acc + (Number(v) || 0), 0);
  }, [montosPorSemana]);

  const tasaEfectivaModal = abonoTasaBcv > 0 ? abonoTasaBcv : tasaActual;
  const totalBsCalculadoModal =
    abonoMontoBsManual !== ''
      ? Number(abonoMontoBsManual) || 0
      : Number((totalUsdModal * tasaEfectivaModal).toFixed(2));

  const abrirModalGeneral = (compId?: number) => {
    const cid = compId || (filtroCompania ? Number(filtroCompania) : 0);
    setAbonoCompaniaId(cid);
    setAbonoFecha(hoyStr);
    setAbonoBancoId(0);
    setAbonoTipoPago('TRANSFERENCIA');
    setAbonoReferencia('');
    setAbonoObs('');
    setAbonoTasaBcv(tasaActual);
    setAbonoMontoBsManual('');
    setMontosPorSemana({});
    setModalAbonoOpen(true);
  };

  const guardarPreciosMutation = useMutation({
    mutationFn: () => {
      if (!semanaActivaActualizada) throw new Error('Sin semana seleccionada');
      const items = despachosSemana.map((d) => ({
        despachoId: d.id,
        precioLitroUSD: Number(preciosEditados[d.id] ?? d.precioLitroUSD) || 0,
        tipoLeche: tiposEditados[d.id] ?? d.tipoLeche,
      }));
      return catalogosApi.actualizarPreciosDespachosSemana({
        companiaId: semanaActivaActualizada.companiaId,
        cicloId: semanaActivaActualizada.cicloId,
        items,
      });
    },
    onSuccess: () => {
      toast.success('Precios de la semana actualizados correctamente');
      queryClient.invalidateQueries({ queryKey: ['companias-cobranzas-semanas'] });
      queryClient.invalidateQueries({ queryKey: ['compania-semana-despachos'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al actualizar precios'),
  });

  const cascadaPreviewSemana = useMemo(() => {
    if (!semanaActivaActualizada) return null;
    const monto = Number(semMontoUSD) || 0;
    if (monto <= 0) return null;
    const saldoLive = Math.max(0, Number(totalesLiveSemana.saldo.toFixed(2)));
    return calcularCascadaAbono(
      semanaActivaActualizada.companiaId,
      semanaActivaActualizada.cicloId,
      monto,
      saldoLive,
      filasSemanas
    );
  }, [semanaActivaActualizada, semMontoUSD, totalesLiveSemana.saldo, filasSemanas]);

  const crearAbonoSemanaMutation = useMutation({
    mutationFn: async () => {
      if (!semanaActivaActualizada) throw new Error('Sin semana seleccionada');
      const monto = Number(semMontoUSD) || 0;
      if (monto <= 0) throw new Error('Ingresa un monto USD mayor a 0');
      const tasaEf = semTasaBcv > 0 ? semTasaBcv : tasaActual;
      const montoBs =
        semMontoBsManual !== '' ? Number(semMontoBsManual) || 0 : Number((monto * tasaEf).toFixed(2));

      if (semanaActivaActualizada.esDeudaVieja && semanaActivaActualizada.deudaViejaId) {
        const res = await catalogosApi.crearAbonoCompania({
          companiaId: semanaActivaActualizada.companiaId,
          deudaViejaId: semanaActivaActualizada.deudaViejaId,
          fecha: semFecha || hoyStr,
          montoUSD: monto,
          montoBs,
          tasaBcv: tasaEf,
          bancoId: semBancoId > 0 ? semBancoId : undefined,
          tipoPago: semTipoPago,
          referenciaBancaria: semReferencia.trim() || undefined,
          observaciones: semObs.trim() || undefined,
        });
        return {
          res,
          cascada: { distribucion: [], pasos: [], saldoAFavor: 0, tieneLecheSiguiente: false },
        };
      }

      const cascada = calcularCascadaAbono(
        semanaActivaActualizada.companiaId,
        semanaActivaActualizada.cicloId,
        monto,
        Math.max(0, Number(totalesLiveSemana.saldo.toFixed(2))),
        filasSemanas
      );

      let obsFinal = semObs.trim();
      if (semViajeDestinoId > 0) {
        const tag = `[VIAJE:#${semViajeDestinoId}]`;
        if (!/\[VIAJES?:/i.test(obsFinal)) {
          const despObj = despachosSemana.find((d) => d.id === semViajeDestinoId);
          if (despObj && !obsFinal) {
            const fechaStr = despObj.fecha ? new Date(despObj.fecha).toLocaleDateString('es-VE') : '';
            const tEdit = tiposEditados[despObj.id] ?? despObj.tipoLeche;
            const tipoLbl = tEdit === 'BUFALA' ? 'Búfala' : tEdit === 'ACIDA' ? 'Ácida' : 'Vaca';
            const estImp = imputacionSemana.porViaje[despObj.id];
            const esParcial = estImp ? monto < estImp.saldoRestanteUSD - 0.01 : false;
            obsFinal = `${esParcial ? 'Abono parcial viaje' : 'Cancelación viaje'} ${fechaStr} ${tipoLbl} (${fmtLitros(despObj.litrosRecibidos)}) ${tag}`;
          } else {
            obsFinal = obsFinal ? `${obsFinal} ${tag}` : tag;
          }
        }
      }

      const res = await catalogosApi.crearAbonoCompania({
        companiaId: semanaActivaActualizada.companiaId,
        cicloId: cascada.distribucion.length === 1 ? cascada.distribucion[0].cicloId : undefined,
        fecha: semFecha || hoyStr,
        montoUSD: monto,
        montoBs,
        tasaBcv: tasaEf,
        bancoId: semBancoId > 0 ? semBancoId : undefined,
        controlCompaniaId: semViajeDestinoId > 0 ? semViajeDestinoId : undefined,
        tipoPago: semTipoPago,
        referenciaBancaria: semReferencia.trim() || undefined,
        observaciones: obsFinal || undefined,
        distribucionSemanas:
          cascada.distribucion.length > 0
            ? cascada.distribucion
            : [{ cicloId: semanaActivaActualizada.cicloId, montoUSD: monto }],
      });
      return { res, cascada };
    },
    onSuccess: ({ res, cascada }) => {
      setModalAbonoSemanaOpen(false);
      setSemMontoUSD('');
      setSemMontoBsManual('');
      setSemReferencia('');
      setSemObs('');
      setSemViajeDestinoId(0);
      queryClient.invalidateQueries({ queryKey: ['companias-cobranzas-semanas'] });
      queryClient.invalidateQueries({ queryKey: ['companias-abonos-historial'] });

      const aplicoMulti = cascada.distribucion.length > 1 || cascada.pasos.some((p) => p.accion === 'OMITIDA');
      if (aplicoMulti || cascada.saldoAFavor > 0.01) {
        const lineas = cascada.pasos
          .map((p) => {
            if (p.accion === 'OMITIDA') {
              return `<div style="padding:4px 0;color:#64748b;font-size:12px;">⏭️ <b>${p.semanaCodigo}</b>: ${p.nota}</div>`;
            }
            if (p.accion === 'SALDO_FAVOR') {
              return `<div style="padding:4px 0;color:#b45309;font-size:12.5px;font-weight:700;">💰 <b>${p.semanaCodigo}</b>: +${fmtUSD(p.montoAplicado)} — ${p.nota}</div>`;
            }
            return `<div style="padding:4px 0;color:#065f46;font-size:12.5px;">✅ <b>${p.semanaCodigo}</b>: ${fmtUSD(p.montoAplicado)} — ${p.nota}</div>`;
          })
          .join('');

        Swal.fire({
          icon: cascada.saldoAFavor > 0.01 && !cascada.tieneLecheSiguiente ? 'info' : 'success',
          title:
            cascada.saldoAFavor > 0.01 && !cascada.tieneLecheSiguiente
              ? `Abono Registrado • Saldo a Favor: ${fmtUSD(cascada.saldoAFavor)}`
              : 'Abono Distribuido Automáticamente',
          html: `<div style="text-align:left;line-height:1.45;">
            <p style="font-size:13px;margin:0 0 8px;">El sistema aplicó el excedente automáticamente en las siguientes semanas operativas con deuda:</p>
            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px 12px;">${lineas}</div>
          </div>`,
          confirmButtonColor: '#059669',
        });
      } else {
        toast.success(res?.message || 'Abono registrado exitosamente.');
      }
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || err?.message || 'Error al registrar abono'),
  });

  const crearAbonoGeneralMutation = useMutation({
    mutationFn: async () => {
      const entradas = Object.entries(montosPorSemana)
        .map(([cId, val]) => ({ cicloId: Number(cId), montoUSD: Number(val) || 0 }))
        .filter((x) => x.montoUSD > 0);

      if (entradas.length === 0) {
        throw new Error('Ingresa al menos un monto en USD para alguna semana.');
      }

      const distAgg = new Map<number, number>();
      const pasosTodos: PasoCascadaAbono[] = [];
      let saldoAFavorTotal = 0;
      let tieneLecheSig = false;

      for (const ent of entradas) {
        const casc = calcularCascadaAbono(abonoCompaniaId, ent.cicloId, ent.montoUSD, undefined, filasSemanas);
        for (const d of casc.distribucion) {
          distAgg.set(d.cicloId, Number(((distAgg.get(d.cicloId) || 0) + d.montoUSD).toFixed(2)));
        }
        pasosTodos.push(...casc.pasos);
        saldoAFavorTotal += casc.saldoAFavor;
        if (casc.tieneLecheSiguiente) tieneLecheSig = true;
      }

      const distribucion = Array.from(distAgg.entries()).map(([cicloId, montoUSD]) => ({ cicloId, montoUSD }));

      const res = await catalogosApi.crearAbonoCompania({
        companiaId: abonoCompaniaId,
        cicloId: distribucion.length === 1 ? distribucion[0].cicloId : undefined,
        fecha: abonoFecha,
        montoUSD: totalUsdModal,
        montoBs: totalBsCalculadoModal,
        tasaBcv: tasaEfectivaModal,
        bancoId: abonoBancoId > 0 ? abonoBancoId : undefined,
        tipoPago: abonoTipoPago,
        referenciaBancaria: abonoReferencia.trim() || undefined,
        observaciones: abonoObs.trim() || undefined,
        distribucionSemanas: distribucion,
      });
      return { res, distribucion, pasosTodos, saldoAFavorTotal, tieneLecheSig, entradasCount: entradas.length };
    },
    onSuccess: ({ res, distribucion, pasosTodos, saldoAFavorTotal, tieneLecheSig, entradasCount }) => {
      setModalAbonoOpen(false);
      queryClient.invalidateQueries({ queryKey: ['companias-cobranzas-semanas'] });
      queryClient.invalidateQueries({ queryKey: ['companias-abonos-historial'] });
      if (distribucion.length > entradasCount || saldoAFavorTotal > 0.01) {
        const lineas = pasosTodos
          .map((p) => {
            if (p.accion === 'OMITIDA') return `<div style="padding:3px 0;color:#64748b;font-size:12px;">⏭️ <b>${p.semanaCodigo}</b>: ${p.nota}</div>`;
            if (p.accion === 'SALDO_FAVOR') return `<div style="padding:3px 0;color:#b45309;font-size:12.5px;font-weight:700;">💰 <b>${p.semanaCodigo}</b>: +${fmtUSD(p.montoAplicado)} — ${p.nota}</div>`;
            return `<div style="padding:3px 0;color:#065f46;font-size:12.5px;">✅ <b>${p.semanaCodigo}</b>: ${fmtUSD(p.montoAplicado)} — ${p.nota}</div>`;
          })
          .join('');
        Swal.fire({
          icon: saldoAFavorTotal > 0.01 && !tieneLecheSig ? 'info' : 'success',
          title:
            saldoAFavorTotal > 0.01 && !tieneLecheSig
              ? `Abono Registrado • Saldo a Favor: ${fmtUSD(saldoAFavorTotal)}`
              : 'Abono Distribuido Automáticamente',
          html: `<div style="text-align:left;line-height:1.45;">
            <p style="font-size:13px;margin:0 0 8px;">Se cubrió la semana seleccionada y el excedente se aplicó automáticamente a las siguientes semanas con deuda:</p>
            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px 12px;">${lineas}</div>
          </div>`,
          confirmButtonColor: '#059669',
        });
      } else {
        toast.success(res?.message || 'Abono registrado exitosamente.');
      }
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || err?.message || 'Error al registrar abono'),
  });

  const eliminarAbonoMutation = useMutation({
    mutationFn: (id: number) => catalogosApi.eliminarAbonoCompania(id),
    onSuccess: () => {
      toast.success('Abono eliminado correctamente');
      queryClient.invalidateQueries({ queryKey: ['companias-cobranzas-semanas'] });
      queryClient.invalidateQueries({ queryKey: ['companias-abonos-historial'] });
      setDetalleAbonoItem(null);
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al eliminar abono'),
  });

  const actualizarAbonoMutation = useMutation({
    mutationFn: () => {
      if (!abonoEditando) throw new Error('Sin abono seleccionado');
      const id = Number(abonoEditando.id ?? abonoEditando.Id);
      const monto = Number(editAbonoForm.montoUSD) || 0;
      if (monto <= 0) throw new Error('Ingresa un monto USD mayor a 0');
      const tasaEf = editAbonoForm.tasaBcv > 0 ? editAbonoForm.tasaBcv : tasaActual;
      const montoBs =
        editAbonoForm.montoBsManual !== ''
          ? Number(editAbonoForm.montoBsManual) || 0
          : Number((monto * tasaEf).toFixed(2));

      return catalogosApi.actualizarAbonoCompania(id, {
        companiaId: Number(abonoEditando.companiaId ?? abonoEditando.CompaniaId ?? 0),
        fecha: editAbonoForm.fecha || hoyStr,
        montoUSD: monto,
        montoBs,
        tasaBcv: tasaEf,
        bancoId: editAbonoForm.bancoId > 0 ? editAbonoForm.bancoId : undefined,
        tipoPago: editAbonoForm.tipoPago,
        referenciaBancaria: editAbonoForm.referencia.trim() || undefined,
        observaciones: editAbonoForm.obs.trim() || undefined,
      });
    },
    onSuccess: () => {
      toast.success('Abono actualizado correctamente');
      setAbonoEditando(null);
      queryClient.invalidateQueries({ queryKey: ['companias-cobranzas-semanas'] });
      queryClient.invalidateQueries({ queryKey: ['companias-abonos-historial'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || err?.message || 'Error al actualizar abono'),
  });

  const abrirModalDeudaVieja = (companiaIdPre?: number, filaEdit?: FilaSemanaCobro) => {
    if (filaEdit && filaEdit.esDeudaVieja && filaEdit.deudaViejaId) {
      const fStr = filaEdit.fechaDeudaVieja || hoyStr;
      const tasaInit =
        filaEdit.tasaBcvDeudaVieja && filaEdit.tasaBcvDeudaVieja > 0
          ? filaEdit.tasaBcvDeudaVieja
          : buscarTasaBcvPorFechaHaciaArriba(fStr).tasa;
      setDeudaViejaEditId(filaEdit.deudaViejaId);
      setDvCompaniaId(filaEdit.companiaId);
      setDvFecha(fStr);
      setDvConcepto(filaEdit.semanaCodigo || 'Deuda Anterior');
      setDvMontoUSD(String(Number(filaEdit.totalFacturadoUSD || 0).toFixed(2)));
      setDvTasaBcv(tasaInit);
      setDvTasaBcvStr(tasaInit > 0 ? String(tasaInit) : '');
      setDvTasaNota(tasaInit > 0 ? `BCV ${tasaInit}` : '');
      const bsInit =
        filaEdit.montoBsDeudaVieja && filaEdit.montoBsDeudaVieja > 0
          ? filaEdit.montoBsDeudaVieja
          : Number((Number(filaEdit.totalFacturadoUSD || 0) * tasaInit).toFixed(2));
      setDvMontoBs(bsInit > 0 ? bsInit.toFixed(2) : '');
      setDvLitros(filaEdit.litrosRecibidos > 0 ? String(filaEdit.litrosRecibidos) : '');
      setDvObs(filaEdit.observacionesDeudaVieja || '');
    } else {
      const cid = companiaIdPre || (filtroCompania ? Number(filtroCompania) : 0);
      const { tasa, nota } = buscarTasaBcvPorFechaHaciaArriba(hoyStr);
      setDeudaViejaEditId(null);
      setDvCompaniaId(cid);
      setDvFecha(hoyStr);
      setDvConcepto('Saldo Anterior');
      setDvMontoUSD('');
      setDvMontoBs('');
      setDvTasaBcv(tasa);
      setDvTasaBcvStr(tasa > 0 ? String(tasa) : '');
      setDvTasaNota(nota);
      setDvLitros('');
      setDvObs('');
    }
    setModalDeudaViejaOpen(true);
  };

  const aplicarFechaDeudaVieja = (nuevaFecha: string) => {
    setDvFecha(nuevaFecha);
    const { tasa, nota } = buscarTasaBcvPorFechaHaciaArriba(nuevaFecha);
    setDvTasaBcv(tasa);
    setDvTasaBcvStr(tasa > 0 ? String(tasa) : '');
    setDvTasaNota(nota);
    if (tasa > 0 && Number(dvMontoUSD) > 0) {
      setDvMontoBs((Number(dvMontoUSD) * tasa).toFixed(2));
    }
  };

  const handleDvMontoUSDChange = (val: string) => {
    setDvMontoUSD(val);
    const n = Number(val);
    const tasaEf = dvTasaBcv > 0 ? dvTasaBcv : tasaActual;
    if (val.trim() === '' || isNaN(n) || n <= 0) {
      setDvMontoBs('');
    } else if (tasaEf > 0) {
      setDvMontoBs((n * tasaEf).toFixed(2));
    }
  };

  const handleDvMontoBsChange = (val: string) => {
    setDvMontoBs(val);
    const n = Number(val);
    const tasaEf = dvTasaBcv > 0 ? dvTasaBcv : tasaActual;
    if (val.trim() === '' || isNaN(n) || n <= 0) {
      setDvMontoUSD('');
    } else if (tasaEf > 0) {
      setDvMontoUSD((n / tasaEf).toFixed(2));
    }
  };

  const guardarDeudaViejaMutation = useMutation({
    mutationFn: async () => {
      if (!dvCompaniaId || dvCompaniaId <= 0) throw new Error('Selecciona una compañía');
      const usd = Number(dvMontoUSD) || 0;
      if (usd <= 0) throw new Error('Ingresa un monto en USD mayor a 0');
      const tasaEf = dvTasaBcv > 0 ? dvTasaBcv : tasaActual;
      const bs = dvMontoBs.trim() !== '' ? Number(dvMontoBs) || 0 : Number((usd * tasaEf).toFixed(2));
      const lts = dvLitros.trim() !== '' ? Number(dvLitros) || 0 : undefined;

      const payload = {
        companiaId: dvCompaniaId,
        fecha: dvFecha || hoyStr,
        concepto: dvConcepto.trim() || 'Deuda Anterior',
        montoUSD: usd,
        montoBs: bs,
        tasaBcv: tasaEf,
        litros: lts && lts > 0 ? lts : undefined,
        observaciones: dvObs.trim() || undefined,
      };

      if (deudaViejaEditId) {
        return catalogosApi.actualizarDeudaViejaCompania(deudaViejaEditId, payload);
      }
      return catalogosApi.crearDeudaViejaCompania(payload);
    },
    onSuccess: () => {
      toast.success(deudaViejaEditId ? 'Deuda vieja actualizada correctamente' : 'Deuda vieja agregada exitosamente');
      setModalDeudaViejaOpen(false);
      queryClient.invalidateQueries({ queryKey: ['companias-cobranzas-semanas'] });
      queryClient.invalidateQueries({ queryKey: ['companias-abonos-historial'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || err?.message || 'Error al guardar deuda vieja'),
  });

  const eliminarDeudaViejaMutation = useMutation({
    mutationFn: (id: number) => catalogosApi.eliminarDeudaViejaCompania(id),
    onSuccess: () => {
      toast.success('Deuda vieja eliminada correctamente');
      queryClient.invalidateQueries({ queryKey: ['companias-cobranzas-semanas'] });
      queryClient.invalidateQueries({ queryKey: ['companias-abonos-historial'] });
    },
    onError: (err: any) => toast.error(err?.response?.data?.message || 'Error al eliminar deuda vieja'),
  });

  const entrarACompania = (companiaId: number) => {
    setFiltroCompania(String(companiaId));
    setFiltroSemana('');
    setTabActiva('resumen');
  };

  const volverACompanias = () => {
    setFiltroCompania('');
    setFiltroSemana('');
    setTabActiva('companias');
  };

  const renderProgressAndEstado = (facturado: number, abonado: number, saldo: number, sinPrecio?: boolean) => {
    if (sinPrecio) {
      return (
        <div style={{ minWidth: '140px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px', gap: '8px' }}>
            <span style={{ fontWeight: 800, fontSize: '12.5px', color: '#b45309' }}>
              $0,00
            </span>
            <span
              style={{
                fontSize: '10.5px',
                fontWeight: 800,
                padding: '2px 7px',
                borderRadius: '999px',
                background: '#fef3c7',
                color: '#b45309',
                border: '1px solid #fcd34d',
              }}
            >
              Sin precio ($0)
            </span>
          </div>
          <div style={{ fontSize: '10.5px', color: '#92400e', fontWeight: 600 }}>
            Asigna precio en Detalle
          </div>
        </div>
      );
    }
    const pct = facturado > 0 ? Math.min(100, Math.round((abonado / facturado) * 100)) : 0;
    const pagado = saldo <= 0.01;
    const parcial = !pagado && abonado > 0.01;

    return (
      <div style={{ minWidth: '140px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px', gap: '8px' }}>
          <span style={{ fontWeight: 800, fontSize: '12.5px', color: pagado ? '#15803d' : '#b91c1c' }}>
            {fmtUSD(Math.max(0, saldo))}
          </span>
          <span
            style={{
              fontSize: '10.5px',
              fontWeight: 800,
              padding: '2px 7px',
              borderRadius: '999px',
              background: pagado ? '#dcfce7' : parcial ? '#fef3c7' : '#fee2e2',
              color: pagado ? '#15803d' : parcial ? '#b45309' : '#b91c1c',
            }}
          >
            {pagado ? 'Cancelada' : parcial ? `Parcial (${pct}%)` : 'Pendiente'}
          </span>
        </div>
        <div style={{ width: '100%', height: '5px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden' }}>
          <div
            style={{
              width: `${pct}%`,
              height: '100%',
              background: pagado ? '#10b981' : parcial ? '#f59e0b' : '#ef4444',
              borderRadius: '999px',
              transition: 'width 0.3s ease',
            }}
          />
        </div>
      </div>
    );
  };

  const colsResumen: ColumnDef<FilaSemanaCobro>[] = [
    {
      header: 'Compañía',
      accessorKey: 'companiaNombre',
      sortable: true,
      cell: (row) => (
        <div>
          <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '13.5px' }}>{row.companiaNombre}</div>
          <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
            Vaca: {fmtUSD(row.precioLitroUSD)}
            {row.precioBufalaLitroUSD > 0 ? ` • Búf: ${fmtUSD(row.precioBufalaLitroUSD)}` : ''}
            {row.precioAcidaLitroUSD > 0 ? ` • Ác: ${fmtUSD(row.precioAcidaLitroUSD)}` : ''}
          </div>
        </div>
      ),
    },
    {
      header: 'Semana Operativa / Concepto',
      accessorKey: 'semanaCodigo',
      sortable: true,
      cell: (row) => {
        if (row.esDeudaVieja) {
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
              <span
                className="badge"
                style={{
                  background: '#fef3c7',
                  color: '#92400e',
                  border: '1px solid #fcd34d',
                  fontWeight: 800,
                  fontSize: '11.5px',
                  padding: '4px 10px',
                  borderRadius: '8px',
                }}
              >
                <i className="fa-solid fa-clock-rotate-left mr-1"></i> Deuda Vieja: {row.semanaCodigo}
              </span>
              <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b', paddingLeft: '4px' }}>
                <i className="fa-regular fa-calendar" style={{ marginRight: '4px', fontSize: '9.5px' }}></i>
                {row.fechaDeudaVieja || '-'}
                {row.montoBsDeudaVieja && row.montoBsDeudaVieja > 0 ? ` • ${fmtBs(row.montoBsDeudaVieja)}` : ''}
              </span>
            </div>
          );
        }
        const esPersonalizada =
          row.diaAperturaSemana &&
          row.diaAperturaSemana.toLowerCase() !== 'martes';
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
            <span
              className="badge"
              style={{
                background: '#eff6ff',
                color: '#1d4ed8',
                border: '1px solid #bfdbfe',
                fontWeight: 800,
                fontSize: '11.5px',
                padding: '4px 10px',
                borderRadius: '8px',
              }}
            >
              <i className="fa-regular fa-calendar mr-1"></i> {row.semanaCodigo}
            </span>
            <span
              style={{
                fontSize: '10px',
                fontWeight: 700,
                color: esPersonalizada ? '#7c3aed' : '#64748b',
                paddingLeft: '4px',
              }}
            >
              <i className="fa-solid fa-calendar-week" style={{ marginRight: '4px', fontSize: '9px' }}></i>
              {row.diaAperturaSemana || 'Martes'} a {row.diaCierreSemana || 'Lunes'}
            </span>
          </div>
        );
      },
    },
    {
      header: 'Leche Despachada',
      accessorKey: 'litrosRecibidos',
      sortable: true,
      cell: (row) => (
        <div>
          <strong style={{ color: '#0f172a', fontSize: '13px' }}>{fmtLitros(row.litrosRecibidos)}</strong>
          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '3px' }}>
            {row.litrosVaca > 0 && (
              <span style={{ fontSize: '10px', fontWeight: 700, padding: '1px 5px', borderRadius: '4px', background: '#dbeafe', color: '#1d4ed8' }}>
                Vaca: {row.litrosVaca.toLocaleString('es-VE')}L
              </span>
            )}
            {row.litrosBufala > 0 && (
              <span style={{ fontSize: '10px', fontWeight: 700, padding: '1px 5px', borderRadius: '4px', background: '#ede9fe', color: '#6d28d9' }}>
                Búfala: {row.litrosBufala.toLocaleString('es-VE')}L
              </span>
            )}
            {row.litrosAcida > 0 && (
              <span style={{ fontSize: '10px', fontWeight: 700, padding: '1px 5px', borderRadius: '4px', background: '#fef3c7', color: '#b45309' }}>
                Ácida: {row.litrosAcida.toLocaleString('es-VE')}L
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      header: 'Facturado',
      accessorKey: 'totalFacturadoUSD',
      sortable: true,
      cell: (row) => <strong style={{ color: '#1e293b' }}>{fmtUSD(row.totalFacturadoUSD)}</strong>,
    },
    {
      header: 'Abonado',
      accessorKey: 'totalAbonadoUSD',
      sortable: true,
      cell: (row) => (
        <strong style={{ color: row.totalAbonadoUSD > 0 ? '#059669' : '#94a3b8' }}>
          {fmtUSD(row.totalAbonadoUSD)}
        </strong>
      ),
    },
    {
      header: 'Saldo Pendiente',
      accessorKey: 'saldoPendienteUSD',
      sortable: true,
      cell: (row) => {
        const sinPrecio = (row.litrosRecibidos > 0 || row.litrosDespachados > 0) && row.totalFacturadoUSD <= 0.01;
        return renderProgressAndEstado(row.totalFacturadoUSD, row.totalAbonadoUSD, row.saldoPendienteUSD, sinPrecio);
      },
    },
    {
      header: 'Acciones',
      accessorKey: 'id',
      cell: (row) => {
        const tieneSaldo = row.saldoPendienteUSD > 0.01;
        return (
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
            {!row.esDeudaVieja && (
              <button
                type="button"
                title="Ver días despachados, precios y abonos de esta semana"
                onMouseEnter={() => prefetchDespachosSemana(row)}
                onClick={() => abrirSemanaDetalle(row)}
                style={{
                  padding: '6px 10px',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: 700,
                  background: '#f1f5f9',
                  border: '1px solid #cbd5e1',
                  color: '#0f172a',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                <i className="fa-solid fa-folder-open"></i> Entrar
              </button>
            )}
            {tieneSaldo ? (
              <>
                <button
                  type="button"
                  onClick={() => abrirSemanaDetalle(row, undefined, true)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontWeight: 800,
                    background: 'linear-gradient(135deg, #059669, #047857)',
                    border: 'none',
                    color: '#ffffff',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                  }}
                >
                  <i className="fa-solid fa-hand-holding-dollar"></i> Abonar
                </button>
                <button
                  type="button"
                  title={row.esDeudaVieja ? 'Cancelar el 100% de esta deuda vieja' : 'Cancelar el 100% del saldo pendiente de esta semana'}
                  onClick={() => abrirSemanaDetalle(row, row.saldoPendienteUSD)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontWeight: 800,
                    background: 'linear-gradient(135deg, #0284c7, #0369a1)',
                    border: 'none',
                    color: '#ffffff',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                  }}
                >
                  <i className="fa-solid fa-check-double"></i> {row.esDeudaVieja ? 'Cancelar' : 'Cancelar Semana'}
                </button>
              </>
            ) : (
              <span
                style={{
                  padding: '5px 10px',
                  borderRadius: '8px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  background: '#dcfce7',
                  color: '#15803d',
                  border: '1px solid #86efac',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <i className="fa-solid fa-circle-check"></i> Cancelada
              </span>
            )}
            {row.esDeudaVieja && row.deudaViejaId && (canCreate || canEdit) && (
              <>
                <button
                  type="button"
                  title="Editar deuda vieja"
                  onClick={() => abrirModalDeudaVieja(row.companiaId, row)}
                  style={{
                    padding: '6px 8px',
                    borderRadius: '8px',
                    fontSize: '12px',
                    background: '#fffbeb',
                    border: '1px solid #fde68a',
                    color: '#b45309',
                    cursor: 'pointer',
                  }}
                >
                  <i className="fa-solid fa-pen"></i>
                </button>
                <button
                  type="button"
                  title="Eliminar deuda vieja"
                  onClick={async () => {
                    const ok = await confirmDeleteOrDeactivate(
                      '¿Eliminar esta deuda vieja?',
                      'Se eliminará esta deuda manual y los abonos vinculados a ella.'
                    );
                    if (ok && row.deudaViejaId) eliminarDeudaViejaMutation.mutate(row.deudaViejaId);
                  }}
                  style={{
                    padding: '6px 8px',
                    borderRadius: '8px',
                    fontSize: '12px',
                    background: '#fee2e2',
                    border: '1px solid #fecaca',
                    color: '#b91c1c',
                    cursor: 'pointer',
                  }}
                >
                  <i className="fa-solid fa-trash-can"></i>
                </button>
              </>
            )}
          </div>
        );
      },
    },
  ];

  const colsPorCompania: ColumnDef<FilaCompaniaResumen>[] = [
    {
      header: 'Compañía',
      accessorKey: 'companiaNombre',
      sortable: true,
      cell: (row) => (
        <div
          onClick={() => entrarACompania(row.companiaId)}
          style={{ cursor: 'pointer' }}
          title="Clic para entrar a las semanas y deudas de esta compañía"
        >
          <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '13.5px' }}>{row.companiaNombre}</div>
          <div style={{ fontSize: '11px', color: '#64748b' }}>
            Tarifa base {fmtUSD(row.precioLitroUSD)}/L
          </div>
        </div>
      ),
    },
    {
      header: 'Semanas / Deudas',
      accessorKey: 'cantidadSemanas',
      sortable: true,
      cell: (row) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
          <span
            className="badge"
            style={{
              background: row.cantidadSemanas > 0 ? '#eff6ff' : '#f1f5f9',
              color: row.cantidadSemanas > 0 ? '#1d4ed8' : '#64748b',
              border: `1px solid ${row.cantidadSemanas > 0 ? '#bfdbfe' : '#e2e8f0'}`,
              fontWeight: 800,
              fontSize: '11.5px',
            }}
          >
            {row.cantidadSemanas} semana{row.cantidadSemanas === 1 ? '' : 's'}
          </span>
          {row.cantidadDeudasViejas > 0 && (
            <span
              className="badge"
              style={{
                background: '#fef3c7',
                color: '#92400e',
                border: '1px solid #fcd34d',
                fontWeight: 800,
                fontSize: '10.5px',
              }}
            >
              +{row.cantidadDeudasViejas} deuda{row.cantidadDeudasViejas === 1 ? '' : 's'} vieja{row.cantidadDeudasViejas === 1 ? '' : 's'}
            </span>
          )}
        </div>
      ),
    },
    {
      header: 'Total Deuda',
      accessorKey: 'totalFacturadoUSD',
      sortable: true,
      cell: (row) => <strong style={{ color: '#1e293b' }}>{fmtUSD(row.totalFacturadoUSD)}</strong>,
    },
    {
      header: 'Abonos',
      accessorKey: 'totalAbonadoUSD',
      sortable: true,
      cell: (row) => (
        <strong style={{ color: row.totalAbonadoUSD > 0 ? '#059669' : '#94a3b8' }}>
          {fmtUSD(row.totalAbonadoUSD)}
        </strong>
      ),
    },
    {
      header: 'Diferencia (Por Cobrar)',
      accessorKey: 'saldoPendienteUSD',
      sortable: true,
      cell: (row) => {
        const sinPrecio = row.litrosRecibidos > 0 && row.totalFacturadoUSD <= 0.01;
        return renderProgressAndEstado(row.totalFacturadoUSD, row.totalAbonadoUSD, row.saldoPendienteUSD, sinPrecio);
      },
    },
    {
      header: 'Acciones',
      accessorKey: 'companiaId',
      cell: (row) => (
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => entrarACompania(row.companiaId)}
            style={{
              padding: '6px 11px',
              borderRadius: '8px',
              fontSize: '12px',
              fontWeight: 800,
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              color: '#1d4ed8',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <i className="fa-solid fa-folder-open"></i> Entrar
          </button>
          {(canCreate || canEdit) && (
            <button
              type="button"
              title="Agregar deuda vieja (USD / Bs)"
              onClick={() => abrirModalDeudaVieja(row.companiaId)}
              style={{
                padding: '6px 10px',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: 800,
                background: '#fffbeb',
                border: '1px solid #fcd34d',
                color: '#92400e',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <i className="fa-solid fa-clock-rotate-left"></i> + Deuda
            </button>
          )}
          {row.saldoPendienteUSD > 0.01 && (
            <button
              type="button"
              onClick={() => abrirModalGeneral(row.companiaId)}
              style={{
                padding: '6px 11px',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: 800,
                background: 'linear-gradient(135deg, #059669, #047857)',
                border: 'none',
                color: '#ffffff',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <i className="fa-solid fa-hand-holding-dollar"></i> Abonar
            </button>
          )}
        </div>
      ),
    },
  ];

  const colsHistorial: ColumnDef<any>[] = [
    {
      header: 'Fecha',
      accessorKey: 'fecha',
      sortable: true,
      cell: (row) => {
        const f = row.fecha ?? row.Fecha;
        return (
          <span style={{ fontWeight: 700, color: '#334155' }}>
            {f ? new Date(f).toLocaleDateString('es-VE') : '-'}
          </span>
        );
      },
    },
    {
      header: 'Compañía',
      accessorKey: 'companiaNombre',
      sortable: true,
      cell: (row) => <strong style={{ color: '#0f172a' }}>{row.companiaNombre ?? row.CompaniaNombre}</strong>,
    },
    {
      header: 'Semana Abonada',
      accessorKey: 'semanaCodigo',
      sortable: true,
      cell: (row) => (
        <span className="badge" style={{ background: '#eff6ff', color: '#1d4ed8', fontWeight: 700, border: '1px solid #bfdbfe' }}>
          {row.semanaCodigo ?? row.SemanaCodigo ?? 'General'}
        </span>
      ),
    },
    {
      header: 'Monto USD',
      accessorKey: 'montoUSD',
      sortable: true,
      cell: (row) => <strong style={{ color: '#059669', fontSize: '13.5px' }}>{fmtUSD(Number(row.montoUSD ?? row.MontoUSD ?? 0))}</strong>,
    },
    {
      header: 'Equivalente Bs',
      accessorKey: 'montoBs',
      sortable: true,
      cell: (row) => (
        <div>
          <div style={{ fontWeight: 700, color: '#334155' }}>{fmtBs(Number(row.montoBs ?? row.MontoBs ?? 0))}</div>
          {Number(row.tasaBcv ?? row.TasaBcv ?? 0) > 0 && (
            <div style={{ fontSize: '10.5px', color: '#64748b' }}>
              Tasa: {Number(row.tasaBcv ?? row.TasaBcv).toLocaleString('es-VE', { minimumFractionDigits: 2 })}
            </div>
          )}
        </div>
      ),
    },
    {
      header: 'Pago / Referencia',
      accessorKey: 'referenciaBancaria',
      cell: (row) => (
        <div style={{ fontSize: '12px' }}>
          <div style={{ fontWeight: 700, color: '#1e293b' }}>{row.tipoPago ?? row.TipoPago ?? 'TRANSFERENCIA'}</div>
          <div style={{ color: '#64748b' }}>
            {row.bancoNombre ?? row.BancoNombre ?? 'Sin banco'}
            {(row.referenciaBancaria ?? row.ReferenciaBancaria) ? ` • Ref: ${row.referenciaBancaria ?? row.ReferenciaBancaria}` : ''}
          </div>
        </div>
      ),
    },
    {
      header: 'Acciones',
      accessorKey: 'id',
      cell: (row) => (
        <div style={{ display: 'flex', gap: '6px' }}>
          <button
            type="button"
            title="Ver comprobante detallado"
            onClick={() => setDetalleAbonoItem(row)}
            style={{
              background: '#eff6ff',
              color: '#1d4ed8',
              border: '1px solid #bfdbfe',
              borderRadius: '7px',
              padding: '5px 9px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <i className="fa-solid fa-eye"></i> Detalle
          </button>
          {canEdit && (
            <button
              type="button"
              title="Editar abono"
              onClick={() => abrirEditarAbono(row)}
              style={{
                background: '#fffbeb',
                color: '#b45309',
                border: '1px solid #fde68a',
                borderRadius: '7px',
                padding: '5px 9px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <i className="fa-solid fa-pen"></i>
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              title="Eliminar abono"
              onClick={async () => {
                const ok = await confirmDeleteOrDeactivate(
                  '¿Eliminar este abono?',
                  'El saldo pendiente de la compañía se recalculará automáticamente.'
                );
                if (ok) eliminarAbonoMutation.mutate(row.id ?? row.Id);
              }}
              style={{
                background: '#fee2e2',
                color: '#b91c1c',
                border: '1px solid #fecaca',
                borderRadius: '7px',
                padding: '5px 8px',
                cursor: 'pointer',
              }}
            >
              <i className="fa-solid fa-trash-can"></i>
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="page-container fade-in">
      {/* Header Compacto Limpio */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          marginBottom: '16px',
        }}
      >
        <div>
          <h1
            style={{
              margin: 0,
              fontSize: '20px',
              fontWeight: 900,
              color: '#0f172a',
              display: 'flex',
              alignItems: 'center',
              gap: '9px',
            }}
          >
            <i className="fa-solid fa-building-columns" style={{ color: '#059669' }}></i>
            Cuentas por Cobrar y Abonos a Compañías
          </h1>
          <p style={{ margin: '3px 0 0 0', fontSize: '12.5px', color: '#64748b' }}>
            Control por semana operativa, tipo de leche ({hasBufala ? 'Vaca / Búfala / Ácida' : 'Vaca / Ácida'}), deudas viejas y cobranzas.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {/* Botón desplegable Exportar Deudores (Excel / Imagen / PDF) */}
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              disabled={exportandoDeudores !== null}
              onClick={() => setMenuExportarAbierto((v) => !v)}
              title="Exportar compañías deudoras (Servicio RUTA)"
              style={{
                background: '#ffffff',
                color: '#0f172a',
                border: '1.5px solid #cbd5e1',
                borderRadius: '10px',
                padding: '8px 13px',
                fontWeight: 800,
                fontSize: '12.5px',
                cursor: exportandoDeudores ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                boxShadow: '0 1px 2px rgba(15, 23, 42, 0.05)',
              }}
            >
              <i
                className={`fa-solid ${exportandoDeudores ? 'fa-spinner fa-spin' : 'fa-download'}`}
                style={{ color: '#059669' }}
              ></i>
              <span>{exportandoDeudores ? 'Exportando...' : 'Exportar Deudores'}</span>
              <i
                className={`fa-solid fa-chevron-${menuExportarAbierto ? 'up' : 'down'}`}
                style={{ fontSize: '10px', color: '#64748b' }}
              ></i>
            </button>

            {menuExportarAbierto && (
              <>
                <div
                  onClick={() => setMenuExportarAbierto(false)}
                  style={{ position: 'fixed', inset: 0, zIndex: 40 }}
                />
                <div
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: 'calc(100% + 6px)',
                    minWidth: '205px',
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: '12px',
                    boxShadow: '0 14px 32px rgba(15, 23, 42, 0.16)',
                    padding: '6px',
                    zIndex: 50,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setMenuExportarAbierto(false);
                      exportarDeudoresExcel();
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      background: '#ecfdf5',
                      color: '#047857',
                      border: '1px solid #a7f3d0',
                      borderRadius: '8px',
                      padding: '8px 11px',
                      fontWeight: 800,
                      fontSize: '12.5px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <i className="fa-solid fa-file-excel" style={{ width: '15px', textAlign: 'center' }}></i>
                    <span>Exportar Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuExportarAbierto(false);
                      exportarDeudoresVisual('png');
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      background: '#eff6ff',
                      color: '#1d4ed8',
                      border: '1px solid #bfdbfe',
                      borderRadius: '8px',
                      padding: '8px 11px',
                      fontWeight: 800,
                      fontSize: '12.5px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <i className="fa-solid fa-image" style={{ width: '15px', textAlign: 'center' }}></i>
                    <span>Imagen (PNG)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuExportarAbierto(false);
                      exportarDeudoresVisual('pdf');
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      background: '#fef2f2',
                      color: '#b91c1c',
                      border: '1px solid #fecaca',
                      borderRadius: '8px',
                      padding: '8px 11px',
                      fontWeight: 800,
                      fontSize: '12.5px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                    }}
                  >
                    <i className="fa-solid fa-file-pdf" style={{ width: '15px', textAlign: 'center' }}></i>
                    <span>PDF</span>
                  </button>
                </div>
              </>
            )}
          </div>

          {(canCreate || canEdit) && !filtroCompania && (
            <>
              <button
                type="button"
                onClick={() => abrirModalDeudaVieja(filtroCompania ? Number(filtroCompania) : undefined)}
                style={{
                  background: '#fffbeb',
                  color: '#92400e',
                  border: '1.5px solid #fcd34d',
                  borderRadius: '10px',
                  padding: '8px 14px',
                  fontWeight: 800,
                  fontSize: '12.5px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                }}
              >
                <i className="fa-solid fa-clock-rotate-left"></i> + Deuda Vieja
              </button>
              <button
                type="button"
                onClick={() => abrirModalGeneral(filtroCompania ? Number(filtroCompania) : undefined)}
                style={{
                  background: 'linear-gradient(135deg, #10b981, #059669)',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '9px 16px',
                  fontWeight: 800,
                  fontSize: '13px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                  boxShadow: '0 4px 12px rgba(16, 185, 129, 0.28)',
                }}
              >
                <i className="fa-solid fa-plus"></i> Registrar Abono
              </button>
            </>
          )}
        </div>
      </div>

      {/* Banner de Compañía Seleccionada (cuando se entra a una compañía) */}
      {filtroCompania && (() => {
        const compObj = companiasExternas.find((c) => String(c.id) === filtroCompania);
        if (!compObj) return null;
        return (
          <div
            className="content-card"
            style={{
              padding: '14px 20px',
              marginBottom: '16px',
              background: 'linear-gradient(135deg, #eff6ff 0%, #f8fafc 100%)',
              border: '1.5px solid #bfdbfe',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={volverACompanias}
                style={{
                  padding: '7px 12px',
                  borderRadius: '9px',
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#0f172a',
                  fontWeight: 800,
                  fontSize: '12.5px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i className="fa-solid fa-arrow-left"></i> Volver a Compañías
              </button>
              <div>
                <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a' }}>
                  {compObj.nombre}
                </div>
                <div style={{ fontSize: '12px', color: '#475569', fontWeight: 600 }}>
                  {kpis.cuentasAbiertas} cuenta(s) pendiente(s) • Debe:{' '}
                  <strong style={{ color: kpis.saldo > 0.01 ? '#dc2626' : '#059669' }}>{fmtUSD(kpis.saldo)}</strong>
                </div>
              </div>
            </div>
            {(canCreate || canEdit) && (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => abrirModalDeudaVieja(Number(compObj.id))}
                  style={{
                    padding: '7px 12px',
                    borderRadius: '9px',
                    border: '1px solid #fcd34d',
                    background: '#fffbeb',
                    color: '#92400e',
                    fontWeight: 800,
                    fontSize: '12px',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <i className="fa-solid fa-clock-rotate-left"></i> + Deuda Vieja
                </button>
                {kpis.saldo > 0.01 && (
                  <button
                    type="button"
                    onClick={() => abrirModalGeneral(Number(compObj.id))}
                    style={{
                      padding: '7px 14px',
                      borderRadius: '9px',
                      border: 'none',
                      background: 'linear-gradient(135deg, #059669, #047857)',
                      color: '#ffffff',
                      fontWeight: 800,
                      fontSize: '12px',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <i className="fa-solid fa-hand-holding-dollar"></i> Abonar a {compObj.nombre}
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* 3 Tarjetas KPI: SOLO Cuentas Pendientes (Total Deuda / Abonos / Diferencia -> 0/0/0 cuando todo está pagado) */}
      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', marginBottom: '18px' }}>
        <div className="kpi-card glass-blue">
          <div className="kpi-icon-wrap"><i className="fa-solid fa-file-invoice-dollar"></i></div>
          <div className="kpi-content">
            <span className="kpi-title">Total Deuda</span>
            <div className="kpi-value">{fmtUSD(kpis.facturado)}</div>
            <span className="kpi-foot">
              {kpis.cuentasAbiertas} cuenta(s) pendiente(s) • {kpis.litros.toLocaleString('es-VE')} Lts
            </span>
          </div>
        </div>
        <div className="kpi-card glass-emerald">
          <div className="kpi-icon-wrap"><i className="fa-solid fa-money-bill-trend-up"></i></div>
          <div className="kpi-content">
            <span className="kpi-title">Abonos</span>
            <div className="kpi-value">{fmtUSD(kpis.abonado)}</div>
            <span className="kpi-foot">
              {kpis.pctCobrado.toFixed(1)}% cubierto sobre cuentas abiertas
            </span>
          </div>
        </div>
        <div className="kpi-card glass-amber">
          <div className="kpi-icon-wrap"><i className="fa-solid fa-scale-unbalanced"></i></div>
          <div className="kpi-content">
            <span className="kpi-title">Diferencia (Por Cobrar)</span>
            <div className="kpi-value" style={{ color: kpis.saldo > 0.01 ? '#dc2626' : '#059669' }}>
              {fmtUSD(kpis.saldo)}
            </div>
            <span className="kpi-foot">
              {kpis.companiasDeudoras} compañía(s) con saldo pendiente
            </span>
          </div>
        </div>
      </div>

      {/* Filtros + Tabs */}
      <div className="content-card" style={{ padding: '16px 20px', marginBottom: '16px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', alignItems: 'end', marginBottom: '14px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>Compañía</label>
            <SearchableSelect
              options={[
                { value: '', label: 'Todas las Compañías' },
                ...companiasExternas.map((c) => ({ value: String(c.id), label: c.nombre })),
              ]}
              value={filtroCompania}
              onChange={(val) => {
                const v = String(val || '');
                setFiltroCompania(v);
                setFiltroSemana('');
                if (v) {
                  setTabActiva('resumen');
                } else {
                  setTabActiva('companias');
                }
              }}
              placeholder="Todas las Compañías"
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
              Semana Operativa (solo con despachos)
            </label>
            <SearchableSelect
              options={[
                { value: '', label: `Todas las Semanas (${semanasConDespachos.length})` },
                ...semanasConDespachos.map((s) => ({ value: String(s.id), label: s.codigo })),
              ]}
              value={filtroSemana}
              onChange={(val) => setFiltroSemana(String(val || ''))}
              placeholder="Todas las Semanas"
            />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', paddingBottom: '6px', flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '12.5px', fontWeight: 700, color: '#334155' }}>
              <input
                type="checkbox"
                checked={mostrarCanceladas}
                onChange={(e) => setMostrarCanceladas(e.target.checked)}
                style={{ width: '16px', height: '16px', accentColor: '#2563eb' }}
              />
              Ver canceladas
            </label>
            {(filtroCompania || filtroSemana || mostrarCanceladas) && (
              <button
                type="button"
                onClick={() => {
                  setFiltroCompania('');
                  setFiltroSemana('');
                  setMostrarCanceladas(false);
                  setTabActiva('companias');
                }}
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  background: '#f8fafc',
                  color: '#475569',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Limpiar
              </button>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '6px', borderBottom: '1.5px solid #e2e8f0', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setTabActiva('companias')}
            style={{
              padding: '10px 16px',
              border: 'none',
              background: 'none',
              cursor: 'pointer',
              fontWeight: 800,
              fontSize: '13px',
              color: tabActiva === 'companias' ? '#1d4ed8' : '#64748b',
              borderBottom: tabActiva === 'companias' ? '3px solid #2563eb' : '3px solid transparent',
            }}
          >
            <i className="fa-solid fa-building mr-2"></i> Compañías ({filasPorCompania.length})
          </button>
          <button
            type="button"
            onClick={() => setTabActiva('resumen')}
            style={{
              padding: '10px 16px',
              border: 'none',
              background: 'none',
              cursor: 'pointer',
              fontWeight: 800,
              fontSize: '13px',
              color: tabActiva === 'resumen' ? '#1d4ed8' : '#64748b',
              borderBottom: tabActiva === 'resumen' ? '3px solid #2563eb' : '3px solid transparent',
            }}
          >
            <i className="fa-solid fa-table-list mr-2"></i> Semanas y Deudas ({filasFiltradas.length})
          </button>
          <button
            type="button"
            onClick={() => setTabActiva('historial')}
            style={{
              padding: '10px 16px',
              border: 'none',
              background: 'none',
              cursor: 'pointer',
              fontWeight: 800,
              fontSize: '13px',
              color: tabActiva === 'historial' ? '#1d4ed8' : '#64748b',
              borderBottom: tabActiva === 'historial' ? '3px solid #2563eb' : '3px solid transparent',
            }}
          >
            <i className="fa-solid fa-receipt mr-2"></i> Historial de Abonos ({abonosFiltrados.length})
          </button>
        </div>
      </div>

      {tabActiva === 'resumen' && (
        <DataTable
          data={filasFiltradas}
          columns={colsResumen}
          isLoading={cargandoResumen}
          searchPlaceholder="Buscar compañía o semana..."
          exportFileName="Cuentas_Por_Cobrar_Companias_Semanas"
        />
      )}

      {tabActiva === 'companias' && (
        <DataTable
          data={filasPorCompania}
          columns={colsPorCompania}
          isLoading={cargandoResumen}
          searchPlaceholder="Buscar compañía..."
          exportFileName="Resumen_Deuda_Por_Compania"
        />
      )}

      {tabActiva === 'historial' && (
        <DataTable
          data={abonosFiltrados}
          columns={colsHistorial}
          isLoading={cargandoAbonos}
          searchPlaceholder="Buscar por compañía, semana o referencia..."
          exportFileName="Historial_Abonos_Companias"
        />
      )}

      {/* MODAL DETALLE Y ABONO DE UNA SEMANA ESPECÍFICA */}
      {semanaActivaActualizada && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.75)',
            backdropFilter: 'blur(4px)',
            zIndex: 9998,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          {(() => {
            const getEstadoViaje = (id: number) => imputacionSemana.porViaje[id];
            const esViajeCubierto = (id: number) => Boolean(getEstadoViaje(id)?.estaCubierto);

            const abrirAbonoParaViajes = (lista: typeof despachosSemana) => {
              const pendientes = (lista || []).filter((d) => !esViajeCubierto(d.id));
              if (pendientes.length === 0) {
                toast.info('Este viaje ya está cubierto por los abonos de la semana.');
                return;
              }
              let sumaRestanteUSD = 0;
              const resumenPartes: string[] = [];
              const ids: number[] = [];

              pendientes.forEach((d) => {
                const tEdit = tiposEditados[d.id] ?? d.tipoLeche;
                const pEdit = Number(preciosEditados[d.id] ?? d.precioLitroUSD) || 0;
                const imp = getEstadoViaje(d.id);
                const subRestante = imp ? imp.saldoRestanteUSD : d.litrosRecibidos * pEdit;
                sumaRestanteUSD += subRestante;
                ids.push(d.id);
                const fechaStr = d.fecha ? new Date(d.fecha).toLocaleDateString('es-VE') : '';
                const tipoLbl = tEdit === 'BUFALA' ? 'Búfala' : tEdit === 'ACIDA' ? 'Ácida' : 'Vaca';
                resumenPartes.push(`${fechaStr} ${tipoLbl} (${fmtLitros(d.litrosRecibidos)})`);
              });

              // Blindaje anti-doble cobro: nunca sugerir más que el saldo real pendiente de la semana
              const montoSugerido = Math.min(
                Number(sumaRestanteUSD.toFixed(2)),
                Math.max(0, Number(totalesLiveSemana.saldo.toFixed(2)))
              );

              const tagIds = ids.length === 1 ? `[VIAJE:#${ids[0]}]` : `[VIAJES:${ids.map((x) => `#${x}`).join(',')}]`;
              const esSaldarParcial = pendientes.length === 1 && getEstadoViaje(pendientes[0].id)?.estado === 'PARCIAL';
              const obsAuto =
                pendientes.length === 1
                  ? `${esSaldarParcial ? 'Saldo restante viaje' : 'Cancelación viaje'} ${resumenPartes[0]} ${tagIds}`
                  : `Cancelación ${pendientes.length} viajes: ${resumenPartes.join(' + ')} ${tagIds}`;

              prepararFormularioAbonoSemana(montoSugerido, obsAuto, ids.length === 1 ? ids[0] : 0);
              setViajesSeleccionadosSemana(new Set());
              setModalAbonoSemanaOpen(true);
            };

            const viajesPendientesLista = despachosSemana.filter((d) => !esViajeCubierto(d.id));
            const viajesPagadosCount = imputacionSemana.viajesCubiertosTotalCount;
            const viajesSelLista = despachosSemana.filter((d) => viajesSeleccionadosSemana.has(d.id) && !esViajeCubierto(d.id));
            const totalSelUSD = Math.min(
              viajesSelLista.reduce((acc, d) => {
                const imp = getEstadoViaje(d.id);
                const pEdit = Number(preciosEditados[d.id] ?? d.precioLitroUSD) || 0;
                return acc + (imp ? imp.saldoRestanteUSD : d.litrosRecibidos * pEdit);
              }, 0),
              Math.max(0, totalesLiveSemana.saldo)
            );

            const despachosFiltrados = despachosSemana.filter((d) => {
              if (filtroPagoEnvios === 'PENDIENTES') return !esViajeCubierto(d.id);
              if (filtroPagoEnvios === 'PAGADOS') return esViajeCubierto(d.id);
              return true;
            });

            const pctCobrado =
              totalesLiveSemana.facturado > 0
                ? Math.min(100, Math.round((totalesLiveSemana.abonado / totalesLiveSemana.facturado) * 100))
                : 0;

            return (
          <div
            style={{
              background: '#ffffff',
              borderRadius: '16px',
              width: '100%',
              maxWidth: '1040px',
              height: '86vh',
              maxHeight: '780px',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 25px 50px rgba(0,0,0,0.42)',
            }}
          >
            {/* 1. HEADER FIJO CON ACCIONES PRINCIPALES SIEMPRE VISIBLES */}
            <div
              style={{
                flexShrink: 0,
                background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
                padding: '12px 20px',
                color: '#ffffff',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ minWidth: 0 }}>
                <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 900, color: '#ffffff', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <i className="fa-solid fa-calendar-week" style={{ color: '#38bdf8' }}></i>
                  <span>{semanaActivaActualizada.semanaCodigo}</span>
                  <span style={{ color: '#64748b' }}>—</span>
                  <span style={{ color: '#e2e8f0' }}>{semanaActivaActualizada.companiaNombre}</span>
                </h3>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {totalesLiveSemana.saldo > 0.01 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        prepararFormularioAbonoSemana();
                        setModalAbonoSemanaOpen(true);
                      }}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '8px',
                        border: 'none',
                        background: 'linear-gradient(135deg, #10b981, #059669)',
                        color: '#ffffff',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                      }}
                    >
                      <i className="fa-solid fa-plus-circle"></i> Registrar Abono
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        prepararFormularioAbonoSemana(totalesLiveSemana.saldo);
                        setModalAbonoSemanaOpen(true);
                      }}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '8px',
                        border: 'none',
                        background: 'linear-gradient(135deg, #0284c7, #0369a1)',
                        color: '#ffffff',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                      }}
                    >
                      <i className="fa-solid fa-check-double"></i> Cancelar Semana ({fmtUSD(totalesLiveSemana.saldo)})
                    </button>
                  </>
                ) : (
                  <span
                    style={{
                      padding: '5px 12px',
                      borderRadius: '999px',
                      background: 'rgba(16,185,129,0.2)',
                      border: '1px solid #34d399',
                      color: '#a7f3d0',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    <i className="fa-solid fa-circle-check"></i> Semana Saldada 100%
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setSemanaActiva(null)}
                  style={{
                    background: 'rgba(255,255,255,0.08)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    borderRadius: '8px',
                    color: '#ffffff',
                    width: '30px',
                    height: '30px',
                    fontSize: '15px',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <i className="fa-solid fa-xmark"></i>
                </button>
              </div>
            </div>

            {/* 2. FRANJA KPI + PÍLDORAS DE LITROS (FIJA, COMPACTA, SIN SCROLL) */}
            <div
              style={{
                flexShrink: 0,
                padding: '10px 20px',
                background: '#f8fafc',
                borderBottom: '1px solid #e2e8f0',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '10px', alignItems: 'center' }}>
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '8px 12px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>Facturado</div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a', lineHeight: 1.2 }}>{fmtUSD(totalesLiveSemana.facturado)}</div>
                  <div style={{ fontSize: '10.5px', fontWeight: 600, color: '#64748b' }}>{fmtBs(totalesLiveSemana.facturado * tasaActual)}</div>
                </div>

                <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '10px', padding: '8px 12px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 800, color: '#15803d', textTransform: 'uppercase' }}>Abonado</div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: '#059669', lineHeight: 1.2 }}>{fmtUSD(totalesLiveSemana.abonado)}</div>
                  <div style={{ fontSize: '10.5px', fontWeight: 600, color: '#15803d' }}>{abonosDeSemanaActiva.length} abono(s)</div>
                </div>

                <div
                  style={{
                    background: totalesLiveSemana.saldo > 0.01 ? '#fef2f2' : '#f0fdf4',
                    border: `1px solid ${totalesLiveSemana.saldo > 0.01 ? '#fecaca' : '#bbf7d0'}`,
                    borderRadius: '10px',
                    padding: '8px 12px',
                  }}
                >
                  <div style={{ fontSize: '10px', fontWeight: 800, color: totalesLiveSemana.saldo > 0.01 ? '#b91c1c' : '#15803d', textTransform: 'uppercase' }}>
                    Saldo Pendiente
                  </div>
                  <div style={{ fontSize: '16px', fontWeight: 900, color: totalesLiveSemana.saldo > 0.01 ? '#dc2626' : '#059669', lineHeight: 1.2 }}>
                    {fmtUSD(totalesLiveSemana.saldo)}
                  </div>
                  <div style={{ fontSize: '10.5px', fontWeight: 600, color: totalesLiveSemana.saldo > 0.01 ? '#b91c1c' : '#15803d' }}>
                    {fmtBs(totalesLiveSemana.saldo * tasaActual)}
                  </div>
                </div>

                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '8px 12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <span style={{ fontSize: '10px', fontWeight: 800, color: '#475569', textTransform: 'uppercase' }}>Avance Cobro</span>
                    <span style={{ fontSize: '12px', fontWeight: 900, color: pctCobrado >= 100 ? '#059669' : '#0284c7' }}>{pctCobrado}%</span>
                  </div>
                  <div style={{ height: '7px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden', marginBottom: '4px' }}>
                    <div
                      style={{
                        width: `${pctCobrado}%`,
                        height: '100%',
                        background: pctCobrado >= 100 ? '#10b981' : 'linear-gradient(90deg, #0284c7, #10b981)',
                        borderRadius: '999px',
                        transition: 'width 0.25s ease',
                      }}
                    />
                  </div>
                  <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b' }}>
                    Cubiertos: <strong style={{ color: '#0f172a' }}>{viajesPagadosCount}/{despachosSemana.length}</strong>
                    {imputacionSemana.viajesParcialesCount > 0 && (
                      <span style={{ color: '#b45309', marginLeft: '5px' }}>
                        • {imputacionSemana.viajesParcialesCount} parcial
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {(totalesLiveSemana.vacaL > 0 || totalesLiveSemana.bufalaL > 0 || totalesLiveSemana.acidaL > 0) && (
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ fontSize: '11px', fontWeight: 800, padding: '2px 9px', borderRadius: '999px', background: '#0f172a', color: '#ffffff' }}>
                    Total: {fmtLitros(totalesLiveSemana.vacaL + totalesLiveSemana.bufalaL + totalesLiveSemana.acidaL)}
                  </span>
                  {totalesLiveSemana.vacaL > 0 && (
                    <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 9px', borderRadius: '999px', background: '#dbeafe', color: '#1d4ed8' }}>
                      🥛 Vaca: {fmtLitros(totalesLiveSemana.vacaL)} ({fmtUSD(totalesLiveSemana.vacaUSD)})
                    </span>
                  )}
                  {totalesLiveSemana.bufalaL > 0 && (
                    <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 9px', borderRadius: '999px', background: '#ede9fe', color: '#6d28d9' }}>
                      🐃 Búfala: {fmtLitros(totalesLiveSemana.bufalaL)} ({fmtUSD(totalesLiveSemana.bufalaUSD)})
                    </span>
                  )}
                  {totalesLiveSemana.acidaL > 0 && (
                    <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 9px', borderRadius: '999px', background: '#fef3c7', color: '#b45309' }}>
                      🍋 Ácida: {fmtLitros(totalesLiveSemana.acidaL)} ({fmtUSD(totalesLiveSemana.acidaUSD)})
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* 3. BARRA DE PESTAÑAS + FILTROS RÁPIDOS + ACCIONES CONTEXTUALES (FIJA) */}
            <div
              style={{
                flexShrink: 0,
                padding: '8px 20px',
                background: '#ffffff',
                borderBottom: '1px solid #e2e8f0',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '10px',
                flexWrap: 'wrap',
              }}
            >
              {/* Tabs */}
              <div style={{ display: 'inline-flex', background: '#f1f5f9', padding: '3px', borderRadius: '9px', gap: '3px' }}>
                <button
                  type="button"
                  onClick={() => setTabModalSemana('envios')}
                  style={{
                    padding: '6px 13px',
                    borderRadius: '7px',
                    border: 'none',
                    background: tabModalSemana === 'envios' ? '#ffffff' : 'transparent',
                    color: tabModalSemana === 'envios' ? '#0f172a' : '#64748b',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    boxShadow: tabModalSemana === 'envios' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <i className="fa-solid fa-truck-droplet" style={{ color: '#2563eb' }}></i>
                  Envíos ({despachosSemana.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTabModalSemana('abonos')}
                  style={{
                    padding: '6px 13px',
                    borderRadius: '7px',
                    border: 'none',
                    background: tabModalSemana === 'abonos' ? '#ffffff' : 'transparent',
                    color: tabModalSemana === 'abonos' ? '#0f172a' : '#64748b',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    boxShadow: tabModalSemana === 'abonos' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <i className="fa-solid fa-receipt" style={{ color: '#059669' }}></i>
                  Historial de Abonos ({abonosDeSemanaActiva.length})
                </button>
              </div>

              {/* Filtros y botones contextuales para Envíos */}
              {tabModalSemana === 'envios' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'inline-flex', gap: '4px', background: '#f8fafc', padding: '2px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                    {([
                      { id: 'TODOS', label: `Todos (${despachosSemana.length})` },
                      { id: 'PENDIENTES', label: `Pendientes (${viajesPendientesLista.length})` },
                      { id: 'PAGADOS', label: `Cubiertos (${viajesPagadosCount})` },
                    ] as const).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFiltroPagoEnvios(opt.id)}
                        style={{
                          padding: '4px 9px',
                          borderRadius: '6px',
                          border: 'none',
                          background: filtroPagoEnvios === opt.id ? '#0f172a' : 'transparent',
                          color: filtroPagoEnvios === opt.id ? '#ffffff' : '#475569',
                          fontSize: '11px',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {viajesSelLista.length > 0 && (
                    <button
                      type="button"
                      onClick={() => abrirAbonoParaViajes(viajesSelLista)}
                      style={{
                        padding: '5px 12px',
                        borderRadius: '8px',
                        border: 'none',
                        background: 'linear-gradient(135deg, #059669, #047857)',
                        color: '#ffffff',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                      }}
                    >
                      <i className="fa-solid fa-check-double"></i>
                      Cancelar ({viajesSelLista.length} • {fmtUSD(totalSelUSD)})
                    </button>
                  )}

                  {hayCambiosPrecioSemana && (
                    <button
                      type="button"
                      disabled={guardarPreciosMutation.isPending}
                      onClick={() => guardarPreciosMutation.mutate()}
                      style={{
                        padding: '5px 12px',
                        borderRadius: '8px',
                        border: 'none',
                        background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                        color: '#ffffff',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      <i className="fa-solid fa-floppy-disk mr-1"></i>
                      {guardarPreciosMutation.isPending ? 'Guardando...' : 'Guardar Precios'}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* 4. CUERPO SCROLLEABLE EXCLUSIVO DE LA PESTAÑA ACTIVA */}
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 20px', background: '#ffffff' }}>
              {tabModalSemana === 'envios' ? (
                cargandoDespachosSemana ? (
                  <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '13px' }}>Cargando envíos de la semana...</div>
                ) : despachosFiltrados.length === 0 ? (
                  <div style={{ padding: '24px', textAlign: 'center', background: '#f8fafc', borderRadius: '10px', border: '1px dashed #cbd5e1', color: '#64748b', fontSize: '12.5px' }}>
                    {despachosSemana.length === 0
                      ? 'No se encontraron despachos individuales en esta semana.'
                      : 'No hay envíos que coincidan con el filtro seleccionado.'}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {/* Barra transparente de Bolsa de Abonos Generales (cuando hay abonos sin viaje etiquetado) */}
                    {imputacionSemana.bolsaGeneralUSD > 0.01 && imputacionSemana.abonosGeneralesCount > 0 && (
                      <div
                        style={{
                          padding: '9px 13px',
                          borderRadius: '10px',
                          background: 'linear-gradient(135deg, #eff6ff 0%, #f0f9ff 100%)',
                          border: '1px solid #bfdbfe',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '10px',
                          flexWrap: 'wrap',
                          fontSize: '11.5px',
                          color: '#1e3a8a',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <i className="fa-solid fa-wand-magic-sparkles" style={{ color: '#2563eb' }}></i>
                          <span>
                            <strong>{fmtUSD(imputacionSemana.bolsaGeneralUSD)}</strong> en{' '}
                            {imputacionSemana.abonosGeneralesCount}{' '}
                            {imputacionSemana.abonosGeneralesCount === 1 ? 'abono general' : 'abonos generales'} sin viaje asignado
                          </span>
                          <span
                            style={{
                              fontSize: '10.5px',
                              fontWeight: 800,
                              padding: '2px 8px',
                              borderRadius: '999px',
                              background: imputacionSemana.metodoImputacion === 'EXACTO' ? '#dbeafe' : '#fef3c7',
                              color: imputacionSemana.metodoImputacion === 'EXACTO' ? '#1d4ed8' : '#b45309',
                              border: `1px solid ${imputacionSemana.metodoImputacion === 'EXACTO' ? '#93c5fd' : '#fcd34d'}`,
                            }}
                          >
                            {imputacionSemana.metodoImputacion === 'EXACTO'
                              ? 'Coincidencia exacta detectada'
                              : imputacionSemana.metodoImputacion === 'SALDADA'
                                ? 'Semana saldada 100%'
                                : 'Imputación automática (FIFO)'}
                          </span>
                        </div>
                        <span style={{ fontWeight: 900, color: totalesLiveSemana.saldo > 0.01 ? '#b91c1c' : '#15803d', whiteSpace: 'nowrap' }}>
                          Saldo real: {fmtUSD(totalesLiveSemana.saldo)}
                        </span>
                      </div>
                    )}

                    <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                      <thead>
                        <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                          <th style={{ padding: '8px 6px', width: '32px', textAlign: 'center' }}>
                            {viajesPendientesLista.length > 0 && (
                              <input
                                type="checkbox"
                                title="Marcar / Desmarcar viajes pendientes"
                                checked={viajesPendientesLista.every((d) => viajesSeleccionadosSemana.has(d.id))}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setViajesSeleccionadosSemana(new Set(viajesPendientesLista.map((d) => d.id)));
                                  } else {
                                    setViajesSeleccionadosSemana(new Set());
                                  }
                                }}
                                style={{ width: '14px', height: '14px', cursor: 'pointer', accentColor: '#059669' }}
                              />
                            )}
                          </th>
                          <th style={{ padding: '8px 8px', fontWeight: 800 }}>Fecha</th>
                          <th style={{ padding: '8px 8px', fontWeight: 800 }}>Tipo de Leche</th>
                          <th style={{ padding: '8px 8px', fontWeight: 800 }}>Litros</th>
                          <th style={{ padding: '8px 8px', fontWeight: 800 }}>Precio USD/L</th>
                          <th style={{ padding: '8px 8px', fontWeight: 800 }}>Monto USD</th>
                          <th style={{ padding: '8px 8px', fontWeight: 800 }}>Monto Bs (BCV)</th>
                          <th style={{ padding: '8px 8px', fontWeight: 800, textAlign: 'center' }}>Estado / Pago</th>
                        </tr>
                      </thead>
                      <tbody>
                        {despachosFiltrados.map((d) => {
                          const tEdit = tiposEditados[d.id] ?? d.tipoLeche;
                          const pEdit = Number(preciosEditados[d.id] ?? d.precioLitroUSD) || 0;
                          const subUSD = d.litrosRecibidos * pEdit;
                          const subBs = subUSD * tasaActual;
                          const imp = getEstadoViaje(d.id);
                          const estadoImp = imp?.estado || 'PENDIENTE';
                          const cubierto = Boolean(imp?.estaCubierto);
                          const esParcial = estadoImp === 'PARCIAL';
                          const esCubiertoGeneral = estadoImp === 'CUBIERTO_GENERAL';
                          const saldoFila = imp ? imp.saldoRestanteUSD : subUSD;
                          const abonadoFila = imp ? imp.totalCubiertoUSD : 0;
                          const pctFila = imp ? imp.pctPagado : 0;
                          const bloqueaEdicion = estadoImp === 'PAGADO' || totalesLiveSemana.saldo <= 0.01;
                          const seleccionado = !cubierto && viajesSeleccionadosSemana.has(d.id);
                          const badge = badgeTipoLeche(tEdit);
                          const rowBg =
                            estadoImp === 'PAGADO'
                              ? '#f0fdf4'
                              : esCubiertoGeneral
                                ? '#f0f9ff'
                                : esParcial
                                  ? '#fffbeb'
                                  : seleccionado
                                    ? '#eff6ff'
                                    : '#ffffff';
                          return (
                            <tr
                              key={d.id}
                              style={{
                                borderBottom: '1px solid #f1f5f9',
                                background: rowBg,
                              }}
                            >
                              <td style={{ padding: '6px', textAlign: 'center' }}>
                                {!cubierto ? (
                                  <input
                                    type="checkbox"
                                    checked={seleccionado}
                                    onChange={(e) => {
                                      setViajesSeleccionadosSemana((prev) => {
                                        const next = new Set(prev);
                                        if (e.target.checked) next.add(d.id);
                                        else next.delete(d.id);
                                        return next;
                                      });
                                    }}
                                    style={{ width: '14px', height: '14px', cursor: 'pointer', accentColor: '#059669' }}
                                  />
                                ) : esCubiertoGeneral ? (
                                  <i
                                    className="fa-solid fa-circle-check"
                                    style={{ color: '#0284c7', fontSize: '13.5px' }}
                                    title="Cubierto automáticamente por abonos generales de la semana"
                                  ></i>
                                ) : (
                                  <i
                                    className="fa-solid fa-circle-check"
                                    style={{ color: '#16a34a', fontSize: '13.5px' }}
                                    title="Pagado con abono directo"
                                  ></i>
                                )}
                              </td>
                              <td style={{ padding: '6px 8px', fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap' }}>
                                {d.fecha ? new Date(d.fecha).toLocaleDateString('es-VE') : '-'}
                              </td>
                              <td style={{ padding: '6px 8px', minWidth: '145px' }}>
                                {bloqueaEdicion ? (
                                  <span
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      padding: '3px 9px',
                                      borderRadius: '999px',
                                      background: badge.bg,
                                      color: badge.color,
                                      border: `1px solid ${badge.border}`,
                                      fontSize: '11px',
                                      fontWeight: 800,
                                    }}
                                  >
                                    Leche {badge.label}
                                  </span>
                                ) : (
                                  <SearchableSelect
                                    value={tEdit}
                                    onChange={(val) => {
                                      const nuevoTipo = String(val || 'VACA');
                                      setTiposEditados((prev) => ({ ...prev, [d.id]: nuevoTipo }));
                                      let precioSug = semanaActivaActualizada.precioLitroUSD;
                                      if (nuevoTipo === 'BUFALA' && semanaActivaActualizada.precioBufalaLitroUSD > 0) {
                                        precioSug = semanaActivaActualizada.precioBufalaLitroUSD;
                                      } else if (nuevoTipo === 'ACIDA' && semanaActivaActualizada.precioAcidaLitroUSD > 0) {
                                        precioSug = semanaActivaActualizada.precioAcidaLitroUSD;
                                      }
                                      setPreciosEditados((prev) => ({ ...prev, [d.id]: precioSug.toFixed(2) }));
                                    }}
                                    options={[
                                      { value: 'VACA', label: 'Leche Vaca' },
                                      ...(hasBufala ? [{ value: 'BUFALA', label: 'Leche Búfala' }] : []),
                                      { value: 'ACIDA', label: 'Leche Ácida' },
                                    ]}
                                    placeholder="Tipo..."
                                  />
                                )}
                              </td>
                              <td style={{ padding: '6px 8px', fontWeight: 800, color: '#334155', whiteSpace: 'nowrap' }}>
                                {fmtLitros(d.litrosRecibidos)}
                              </td>
                              <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                                {bloqueaEdicion ? (
                                  <span style={{ fontWeight: 800, color: '#475569' }}>{fmtUSD(pEdit)}</span>
                                ) : (
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    <span style={{ fontWeight: 800, color: '#64748b' }}>$</span>
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={preciosEditados[d.id] ?? ''}
                                      onChange={(e) =>
                                        setPreciosEditados((prev) => ({ ...prev, [d.id]: e.target.value }))
                                      }
                                      style={{
                                        width: '68px',
                                        padding: '3px 6px',
                                        borderRadius: '6px',
                                        border: '1.5px solid #cbd5e1',
                                        fontWeight: 800,
                                        textAlign: 'right',
                                        background: '#ffffff',
                                        color: '#0f172a',
                                      }}
                                    />
                                  </div>
                                )}
                              </td>
                              <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                                <div style={{ fontWeight: 800, color: '#0f172a' }}>{fmtUSD(subUSD)}</div>
                                {esParcial && (
                                  <div style={{ marginTop: '2px' }}>
                                    <div style={{ fontSize: '10px', fontWeight: 800, color: '#b45309' }}>
                                      Abonado {fmtUSD(abonadoFila)} · Resta {fmtUSD(saldoFila)}
                                    </div>
                                    <div style={{ height: '4px', width: '110px', background: '#fde68a', borderRadius: '999px', overflow: 'hidden', marginTop: '2px' }}>
                                      <div style={{ height: '100%', width: `${pctFila}%`, background: '#d97706', borderRadius: '999px' }} />
                                    </div>
                                  </div>
                                )}
                              </td>
                              <td style={{ padding: '6px 8px', fontWeight: 600, color: '#475569', whiteSpace: 'nowrap' }}>{fmtBs(subBs)}</td>
                              <td style={{ padding: '6px 8px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                                {estadoImp === 'PAGADO' ? (
                                  <span
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      padding: '4px 9px',
                                      borderRadius: '999px',
                                      background: '#dcfce7',
                                      color: '#15803d',
                                      border: '1px solid #86efac',
                                      fontSize: '11px',
                                      fontWeight: 800,
                                    }}
                                    title="Pagado directamente a este viaje"
                                  >
                                    <i className="fa-solid fa-circle-check"></i> Pagado
                                  </span>
                                ) : esCubiertoGeneral ? (
                                  <span
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      padding: '4px 9px',
                                      borderRadius: '999px',
                                      background: '#e0f2fe',
                                      color: '#0369a1',
                                      border: '1px solid #7dd3fc',
                                      fontSize: '11px',
                                      fontWeight: 800,
                                    }}
                                    title={`Cubierto por abonos generales de la semana (${fmtUSD(imp?.cubiertoGeneralUSD || subUSD)})`}
                                  >
                                    <i className="fa-solid fa-check-double"></i> Cubierto (Gral.)
                                  </span>
                                ) : esParcial ? (
                                  <button
                                    type="button"
                                    onClick={() => abrirAbonoParaViajes([d])}
                                    style={{
                                      padding: '4px 9px',
                                      borderRadius: '7px',
                                      border: '1px solid #fcd34d',
                                      background: '#fef3c7',
                                      color: '#92400e',
                                      fontSize: '11px',
                                      fontWeight: 800,
                                      cursor: 'pointer',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                    }}
                                    title={`Abonado ${fmtUSD(abonadoFila)} (${pctFila}%). Clic para saldar los ${fmtUSD(saldoFila)} restantes.`}
                                  >
                                    <i className="fa-solid fa-coins"></i> Saldar ({fmtUSD(saldoFila)})
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => abrirAbonoParaViajes([d])}
                                    style={{
                                      padding: '4px 9px',
                                      borderRadius: '7px',
                                      border: '1px solid #a7f3d0',
                                      background: '#ecfdf5',
                                      color: '#047857',
                                      fontSize: '11px',
                                      fontWeight: 800,
                                      cursor: 'pointer',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                    }}
                                    title={`Cancelar este viaje (${fmtUSD(Math.min(saldoFila, totalesLiveSemana.saldo))})`}
                                  >
                                    <i className="fa-solid fa-money-bill-wave"></i> Cancelar
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr style={{ background: '#f8fafc', borderTop: '2px solid #cbd5e1' }}>
                          <td colSpan={3} style={{ padding: '8px', fontWeight: 900, color: '#0f172a', textTransform: 'uppercase', fontSize: '11px' }}>
                            Totales ({despachosFiltrados.length} {despachosFiltrados.length === 1 ? 'envío' : 'envíos'})
                          </td>
                          <td style={{ padding: '8px', fontWeight: 900, color: '#0284c7', whiteSpace: 'nowrap' }}>
                            {fmtLitros(despachosFiltrados.reduce((acc, d) => acc + Number(d.litrosRecibidos || 0), 0))}
                          </td>
                          <td style={{ padding: '8px', color: '#64748b', fontWeight: 700 }}>—</td>
                          <td style={{ padding: '8px', fontWeight: 900, color: '#0f172a', whiteSpace: 'nowrap' }}>
                            <div>
                              {fmtUSD(
                                despachosFiltrados.reduce(
                                  (acc, d) => acc + d.litrosRecibidos * (Number(preciosEditados[d.id] ?? d.precioLitroUSD) || 0),
                                  0
                                )
                              )}
                            </div>
                            {totalesLiveSemana.saldo > 0.01 && (
                              <div style={{ fontSize: '10px', fontWeight: 800, color: '#dc2626' }}>
                                Resta:{' '}
                                {fmtUSD(
                                  despachosFiltrados.reduce(
                                    (acc, d) => acc + (getEstadoViaje(d.id)?.saldoRestanteUSD ?? 0),
                                    0
                                  )
                                )}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '8px', fontWeight: 800, color: '#475569', whiteSpace: 'nowrap' }}>
                            {fmtBs(
                              despachosFiltrados.reduce(
                                (acc, d) => acc + d.litrosRecibidos * (Number(preciosEditados[d.id] ?? d.precioLitroUSD) || 0),
                                0
                              ) * tasaActual
                            )}
                          </td>
                          <td style={{ padding: '8px', textAlign: 'center', fontSize: '11px', fontWeight: 800, color: '#64748b' }}>
                            {viajesPagadosCount}/{despachosSemana.length} cubiertos
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                    </div>
                  </div>
                )
              ) : abonosDeSemanaActiva.length === 0 ? (
                <div style={{ padding: '24px', textAlign: 'center', background: '#f8fafc', borderRadius: '10px', border: '1px dashed #cbd5e1', color: '#64748b', fontSize: '12.5px' }}>
                  Esta semana aún no tiene abonos registrados.
                </div>
              ) : (
                <div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: '10px' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                        <th style={{ padding: '8px 10px', fontWeight: 800 }}>Fecha</th>
                        <th style={{ padding: '8px 10px', fontWeight: 800 }}>Método / Banco</th>
                        <th style={{ padding: '8px 10px', fontWeight: 800 }}>Referencia / Detalle</th>
                        <th style={{ padding: '8px 10px', fontWeight: 800 }}>Monto USD</th>
                        <th style={{ padding: '8px 10px', fontWeight: 800 }}>Monto Bs</th>
                        <th style={{ padding: '8px 10px', fontWeight: 800, textAlign: 'right' }}>Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
                      {abonosDeSemanaActiva.map((ab: any) => {
                        const f = ab.fecha ?? ab.Fecha;
                        const mUsd = Number(ab.montoUSD ?? ab.MontoUSD ?? 0);
                        const mBs = Number(ab.montoBs ?? ab.MontoBs ?? 0);
                        const ref = ab.referenciaBancaria ?? ab.ReferenciaBancaria;
                        const banco = ab.bancoNombre ?? ab.BancoNombre;
                        const obsAb = ab.observaciones ?? ab.Observaciones ?? '';
                        return (
                          <tr key={ab.id ?? ab.Id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                            <td style={{ padding: '8px 10px', fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap' }}>
                              {f ? new Date(f).toLocaleDateString('es-VE') : '-'}
                            </td>
                            <td style={{ padding: '8px 10px' }}>
                              <div style={{ fontWeight: 700, color: '#1e293b' }}>{ab.tipoPago ?? ab.TipoPago ?? 'TRANSFERENCIA'}</div>
                              {banco && <div style={{ fontSize: '11px', color: '#64748b' }}>{banco}</div>}
                            </td>
                            <td style={{ padding: '8px 10px', color: '#475569', maxWidth: '280px' }}>
                              <div style={{ fontWeight: 600 }}>{ref || '-'}</div>
                              {obsAb && (
                                <div style={{ fontSize: '10.5px', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={obsAb}>
                                  {obsAb}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '8px 10px', fontWeight: 800, color: '#059669', whiteSpace: 'nowrap' }}>{fmtUSD(mUsd)}</td>
                            <td style={{ padding: '8px 10px', fontWeight: 600, color: '#475569', whiteSpace: 'nowrap' }}>{fmtBs(mBs)}</td>
                            <td style={{ padding: '8px 10px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                              <button
                                type="button"
                                title="Ver comprobante"
                                onClick={() => setDetalleAbonoItem(ab)}
                                style={{
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #bfdbfe',
                                  background: '#eff6ff',
                                  color: '#1d4ed8',
                                  fontSize: '11px',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                  marginRight: '6px',
                                }}
                              >
                                <i className="fa-solid fa-eye"></i>
                              </button>
                              {canEdit && (
                                <button
                                  type="button"
                                  title="Editar abono"
                                  onClick={() => abrirEditarAbono(ab)}
                                  style={{
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    border: '1px solid #fde68a',
                                    background: '#fffbeb',
                                    color: '#b45309',
                                    fontSize: '11px',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    marginRight: '6px',
                                  }}
                                >
                                  <i className="fa-solid fa-pen"></i>
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  title="Eliminar abono"
                                  onClick={async () => {
                                    const ok = await confirmDeleteOrDeactivate(
                                      '¿Eliminar este abono?',
                                      'El saldo de la semana se recalculará automáticamente.'
                                    );
                                    if (ok) eliminarAbonoMutation.mutate(ab.id ?? ab.Id);
                                  }}
                                  style={{
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    border: '1px solid #fecaca',
                                    background: '#fee2e2',
                                    color: '#b91c1c',
                                    fontSize: '11px',
                                    cursor: 'pointer',
                                  }}
                                >
                                  <i className="fa-solid fa-trash-can"></i>
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
            );
          })()}
        </div>
      )}

      {/* MODAL REGISTRAR ABONO A SEMANA ESPECÍFICA / DEUDA VIEJA */}
      {modalAbonoSemanaOpen && semanaActivaActualizada && (() => {
        const montoUsdNum = Number(semMontoUSD) || 0;
        const saldoRestanteLive = Math.max(0, Number((totalesLiveSemana.saldo - montoUsdNum).toFixed(2)));
        const cubreTodo = montoUsdNum > 0 && saldoRestanteLive <= 0.01;
        return (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(4px)',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            overflowY: 'auto',
          }}
        >
          <div
            style={{
              background: '#ffffff',
              borderRadius: '20px',
              width: '100%',
              maxWidth: '660px',
              boxShadow: '0 25px 60px rgba(15, 23, 42, 0.45)',
              border: '1px solid #e2e8f0',
              overflow: 'visible',
              margin: 'auto',
            }}
          >
            {/* Header fijo */}
            <div
              style={{
                background: 'linear-gradient(135deg, #065f46 0%, #059669 100%)',
                padding: '16px 22px',
                borderTopLeftRadius: '20px',
                borderTopRightRadius: '20px',
                color: '#ffffff',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                <div
                  style={{
                    width: '40px',
                    height: '40px',
                    borderRadius: '12px',
                    background: 'rgba(255,255,255,0.18)',
                    border: '1px solid rgba(255,255,255,0.28)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '18px',
                    flexShrink: 0,
                  }}
                >
                  <i className="fa-solid fa-hand-holding-dollar"></i>
                </div>
                <div style={{ minWidth: 0 }}>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: '#ffffff', lineHeight: 1.2 }}>
                    Registrar Abono — {semanaActivaActualizada.companiaNombre}
                  </h3>
                  <p style={{ margin: '3px 0 0 0', fontSize: '12px', color: '#d1fae5', fontWeight: 600 }}>
                    {semanaActivaActualizada.esDeudaVieja
                      ? `Deuda Vieja: ${semanaActivaActualizada.semanaCodigo}`
                      : semanaActivaActualizada.semanaCodigo}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalAbonoSemanaOpen(false)}
                title="Cerrar"
                style={{
                  background: 'rgba(255,255,255,0.16)',
                  border: '1px solid rgba(255,255,255,0.25)',
                  color: '#ffffff',
                  borderRadius: '10px',
                  width: '34px',
                  height: '34px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '16px',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              id="form-abono-semana"
              onSubmit={(e) => {
                e.preventDefault();
                crearAbonoSemanaMutation.mutate();
              }}
              style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: '16px' }}
            >
              {/* Resumen en tiempo real + Botón Pagar 100% */}
              <div
                style={{
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: '14px',
                  padding: '12px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', gap: '18px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
                      Saldo Actual
                    </div>
                    <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a' }}>
                      {fmtUSD(totalesLiveSemana.saldo)}
                    </div>
                  </div>
                  <div style={{ width: '1px', height: '28px', background: '#cbd5e1' }} />
                  <div>
                    <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
                      Este Abono
                    </div>
                    <div style={{ fontSize: '15px', fontWeight: 900, color: '#059669' }}>
                      {montoUsdNum > 0 ? `- ${fmtUSD(montoUsdNum)}` : '$0,00'}
                    </div>
                  </div>
                  <div style={{ width: '1px', height: '28px', background: '#cbd5e1' }} />
                  <div>
                    <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
                      Saldo Restante
                    </div>
                    <div style={{ fontSize: '15px', fontWeight: 900, color: cubreTodo ? '#059669' : '#dc2626' }}>
                      {cubreTodo ? '✓ Cancelada' : fmtUSD(saldoRestanteLive)}
                    </div>
                  </div>
                </div>

                {totalesLiveSemana.saldo > 0.01 && (
                  <button
                    type="button"
                    onClick={() => handleSemMontoUSDChange(totalesLiveSemana.saldo.toFixed(2))}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '9px',
                      border: 'none',
                      background: 'linear-gradient(135deg, #0284c7, #0369a1)',
                      color: '#ffffff',
                      fontSize: '11.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 4px 10px rgba(2, 132, 199, 0.25)',
                    }}
                  >
                    <i className="fa-solid fa-check-double"></i>
                    Pagar 100%
                  </button>
                )}
              </div>

              {/* Bloque 1: Fecha, Monto USD, Tasa BCV y Monto Bs */}
              <div
                style={{
                  background: '#f0fdf4',
                  border: '1px solid #bbf7d0',
                  borderRadius: '14px',
                  padding: '14px',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: '12px',
                }}
              >
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#065f46', marginBottom: '4px' }}>
                    Fecha del Abono *
                  </label>
                  <input
                    type="date"
                    required
                    value={semFecha}
                    onChange={(e) => aplicarFechaAbonoSemana(e.target.value)}
                    style={{
                      width: '100%',
                      height: '40px',
                      padding: '0 11px',
                      borderRadius: '10px',
                      border: '1.5px solid #86efac',
                      background: '#ffffff',
                      fontWeight: 700,
                      fontSize: '13.5px',
                      color: '#0f172a',
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#065f46', marginBottom: '4px' }}>
                    Monto a Abonar (USD) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    placeholder="0.00"
                    value={semMontoUSD}
                    onChange={(e) => handleSemMontoUSDChange(e.target.value)}
                    style={{
                      width: '100%',
                      height: '40px',
                      padding: '0 12px',
                      borderRadius: '10px',
                      border: '1.5px solid #10b981',
                      background: '#ffffff',
                      fontWeight: 900,
                      fontSize: '15px',
                      color: '#065f46',
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11.5px', fontWeight: 700, color: '#166534', marginBottom: '4px' }}>
                    <span>Tasa BCV</span>
                    {semTasaNota && (
                      <span style={{ fontSize: '10px', color: '#15803d', fontWeight: 700, background: '#dcfce7', padding: '1px 6px', borderRadius: '999px' }}>
                        {semTasaNota}
                      </span>
                    )}
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    value={semTasaBcvStr}
                    onChange={(e) => handleSemTasaBcvChange(e.target.value)}
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 11px',
                      borderRadius: '10px',
                      border: '1px solid #86efac',
                      fontWeight: 800,
                      fontSize: '13.5px',
                      background: '#ffffff',
                      color: '#0f172a',
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#166534', marginBottom: '4px' }}>
                    Equivalente en Bolívares (Bs)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    placeholder={((Number(semMontoUSD) || 0) * (semTasaBcv || tasaActual)).toFixed(2)}
                    value={semMontoBsManual}
                    onChange={(e) => handleSemMontoBsChange(e.target.value)}
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 11px',
                      borderRadius: '10px',
                      border: '1px solid #86efac',
                      fontWeight: 800,
                      fontSize: '13.5px',
                      background: '#ffffff',
                      color: '#0f172a',
                    }}
                  />
                </div>
              </div>

              {!semanaActivaActualizada.esDeudaVieja && cascadaPreviewSemana && (cascadaPreviewSemana.distribucion.length > 1 || cascadaPreviewSemana.pasos.some((p) => p.accion === 'OMITIDA') || cascadaPreviewSemana.saldoAFavor > 0.01) && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '12px',
                    background: cascadaPreviewSemana.saldoAFavor > 0.01 && !cascadaPreviewSemana.tieneLecheSiguiente ? '#fffbeb' : '#eff6ff',
                    border: `1.5px solid ${cascadaPreviewSemana.saldoAFavor > 0.01 && !cascadaPreviewSemana.tieneLecheSiguiente ? '#fcd34d' : '#93c5fd'}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                  }}
                >
                  <div style={{ fontSize: '11.5px', fontWeight: 900, color: '#1e3a8a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <i className="fa-solid fa-wand-magic-sparkles"></i>
                    Distribución Automática por Cascada:
                  </div>
                  {cascadaPreviewSemana.pasos.map((p, idx) => (
                    <div
                      key={`${p.cicloId}-${idx}`}
                      style={{
                        fontSize: '11.5px',
                        color: p.accion === 'OMITIDA' ? '#64748b' : p.accion === 'SALDO_FAVOR' ? '#b45309' : '#065f46',
                        fontWeight: p.accion === 'OMITIDA' ? 600 : 700,
                      }}
                    >
                      {p.accion === 'OMITIDA' ? '⏭️' : p.accion === 'SALDO_FAVOR' ? '💰' : '✅'}{' '}
                      <strong>{p.semanaCodigo}</strong>
                      {p.montoAplicado > 0 ? `: ${fmtUSD(p.montoAplicado)}` : ''} — {p.nota}
                    </div>
                  ))}
                  {cascadaPreviewSemana.saldoAFavor > 0.01 && !cascadaPreviewSemana.tieneLecheSiguiente && (
                    <div style={{ marginTop: '4px', padding: '6px 8px', borderRadius: '8px', background: '#fef3c7', color: '#92400e', fontSize: '11.5px', fontWeight: 800 }}>
                      ⚠️ Esta compañía queda con un SALDO A FAVOR de {fmtUSD(cascadaPreviewSemana.saldoAFavor)}.
                    </div>
                  )}
                </div>
              )}

              {/* Bloque 1.5: Envío destino opcional (soporta pago completo o parcial a un envío puntual) */}
              {!semanaActivaActualizada.esDeudaVieja && despachosSemana.length > 0 && (() => {
                const opcionesViaje = despachosSemana
                  .filter((d) => {
                    const imp = imputacionSemana.porViaje[d.id];
                    return !imp || !imp.estaCubierto || d.id === semViajeDestinoId;
                  })
                  .map((d) => {
                    const imp = imputacionSemana.porViaje[d.id];
                    const tEdit = tiposEditados[d.id] ?? d.tipoLeche;
                    const tipoLbl = tEdit === 'BUFALA' ? 'Búfala' : tEdit === 'ACIDA' ? 'Ácida' : 'Vaca';
                    const fechaStr = d.fecha ? new Date(d.fecha).toLocaleDateString('es-VE') : '';
                    const resta = imp ? imp.saldoRestanteUSD : d.litrosRecibidos * (Number(preciosEditados[d.id] ?? d.precioLitroUSD) || 0);
                    return {
                      value: d.id,
                      label: `${fechaStr} · ${tipoLbl} ${fmtLitros(d.litrosRecibidos)} — Resta ${fmtUSD(resta)}`,
                    };
                  });
                if (opcionesViaje.length === 0) return null;
                const impViajeSel = semViajeDestinoId > 0 ? imputacionSemana.porViaje[semViajeDestinoId] : null;
                const restaViajeTrasAbono =
                  impViajeSel && montoUsdNum > 0
                    ? Math.max(0, Number((impViajeSel.saldoRestanteUSD - montoUsdNum).toFixed(2)))
                    : null;
                return (
                  <div
                    style={{
                      background: '#f8fafc',
                      border: '1px solid #cbd5e1',
                      borderRadius: '12px',
                      padding: '10px 12px',
                    }}
                  >
                    <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                      Aplicar a un envío específico (opcional — admite abono parcial)
                    </label>
                    <SearchableSelect
                      options={[
                        { value: 0, label: 'General a la semana (distribución automática)' },
                        ...opcionesViaje,
                      ]}
                      value={semViajeDestinoId}
                      onChange={(val) => {
                        const vId = Number(val) || 0;
                        setSemViajeDestinoId(vId);
                        if (vId > 0 && (!semMontoUSD || Number(semMontoUSD) <= 0)) {
                          const imp = imputacionSemana.porViaje[vId];
                          if (imp && imp.saldoRestanteUSD > 0) {
                            const sug = Math.min(imp.saldoRestanteUSD, totalesLiveSemana.saldo);
                            handleSemMontoUSDChange(sug.toFixed(2));
                          }
                        }
                      }}
                      placeholder="Seleccionar envío..."
                    />
                    {impViajeSel && montoUsdNum > 0 && (
                      <div
                        style={{
                          marginTop: '6px',
                          fontSize: '11px',
                          fontWeight: 700,
                          color: restaViajeTrasAbono && restaViajeTrasAbono > 0.01 ? '#b45309' : '#059669',
                        }}
                      >
                        {restaViajeTrasAbono && restaViajeTrasAbono > 0.01
                          ? `Abono parcial a este envío: quedará un saldo de ${fmtUSD(restaViajeTrasAbono)} por cobrar.`
                          : '✓ Este abono saldará el 100% del envío seleccionado.'}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Bloque 2: Datos del Pago */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    Método de Pago
                  </label>
                  <SearchableSelect
                    options={[
                      { value: 'TRANSFERENCIA', label: 'Transferencia Bancaria' },
                      { value: 'PAGO_MOVIL', label: 'Pago Móvil' },
                      { value: 'EFECTIVO_USD', label: 'Efectivo USD' },
                      { value: 'EFECTIVO_BS', label: 'Efectivo Bs' },
                      { value: 'ZELLE', label: 'Zelle' },
                    ]}
                    value={semTipoPago}
                    onChange={(val) => setSemTipoPago(String(val || 'TRANSFERENCIA'))}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    Banco (opcional)
                  </label>
                  <SearchableSelect
                    options={[
                      { value: 0, label: '-- Sin banco --' },
                      ...bancos.map((b: any) => ({ value: b.id ?? b.Id, label: b.nombre ?? b.Nombre })),
                    ]}
                    value={semBancoId}
                    onChange={(val) => setSemBancoId(Number(val) || 0)}
                    placeholder="Buscar banco..."
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    Nro. Referencia / Comprobante
                  </label>
                  <input
                    type="text"
                    placeholder="Ej: 00458291"
                    value={semReferencia}
                    onChange={(e) => setSemReferencia(e.target.value)}
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 11px',
                      borderRadius: '10px',
                      border: '1.5px solid #cbd5e1',
                      fontSize: '13px',
                      color: '#0f172a',
                    }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    Observaciones (opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="Nota interna del cobro..."
                    value={semObs}
                    onChange={(e) => setSemObs(e.target.value)}
                    style={{
                      width: '100%',
                      height: '38px',
                      padding: '0 11px',
                      borderRadius: '10px',
                      border: '1.5px solid #cbd5e1',
                      fontSize: '13px',
                      color: '#0f172a',
                    }}
                  />
                </div>
              </div>
            </form>

            {/* Footer fijo */}
            <div
              style={{
                padding: '14px 22px',
                background: '#f8fafc',
                borderTop: '1px solid #e2e8f0',
                borderBottomLeftRadius: '20px',
                borderBottomRightRadius: '20px',
                display: 'flex',
                justifyContent: 'flex-end',
                alignItems: 'center',
                gap: '10px',
              }}
            >
              <button
                type="button"
                onClick={() => setModalAbonoSemanaOpen(false)}
                style={{
                  padding: '9px 18px',
                  borderRadius: '10px',
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#334155',
                  fontWeight: 700,
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                Cancelar
              </button>
              <button
                type="submit"
                form="form-abono-semana"
                disabled={crearAbonoSemanaMutation.isPending || montoUsdNum <= 0}
                style={{
                  padding: '9px 22px',
                  borderRadius: '10px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #059669, #047857)',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: '13px',
                  cursor: crearAbonoSemanaMutation.isPending || montoUsdNum <= 0 ? 'not-allowed' : 'pointer',
                  opacity: crearAbonoSemanaMutation.isPending || montoUsdNum <= 0 ? 0.6 : 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                  boxShadow: '0 6px 14px rgba(5, 150, 105, 0.25)',
                }}
              >
                <i className="fa-solid fa-check-circle"></i>
                {crearAbonoSemanaMutation.isPending
                  ? 'Guardando...'
                  : `Guardar Abono (${fmtUSD(montoUsdNum)})`}
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* MODAL EDITAR ABONO INDIVIDUAL */}
      {abonoEditando && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(4px)',
            zIndex: 10020,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            style={{
              background: '#ffffff',
              borderRadius: '18px',
              width: '100%',
              maxWidth: '540px',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 25px 50px rgba(0,0,0,0.4)',
            }}
          >
            <div
              style={{
                background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
                padding: '16px 20px',
                borderTopLeftRadius: '18px',
                borderTopRightRadius: '18px',
                color: '#ffffff',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexShrink: 0,
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: '#ffffff' }}>
                  <i className="fa-solid fa-pen-to-square" style={{ color: '#fbbf24', marginRight: '8px' }}></i>
                  Editar Abono #{abonoEditando.id ?? abonoEditando.Id}
                </h3>
                <p style={{ margin: '2px 0 0 0', fontSize: '11.5px', color: '#cbd5e1' }}>
                  {abonoEditando.companiaNombre ?? abonoEditando.CompaniaNombre} • {abonoEditando.semanaCodigo ?? abonoEditando.SemanaCodigo ?? 'General'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAbonoEditando(null)}
                style={{
                  background: 'rgba(255,255,255,0.14)',
                  border: '1px solid rgba(255,255,255,0.22)',
                  borderRadius: '8px',
                  color: '#ffffff',
                  width: '32px',
                  height: '32px',
                  fontSize: '15px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                actualizarAbonoMutation.mutate();
              }}
              style={{ padding: '18px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#334155', marginBottom: '3px' }}>Fecha Abono *</label>
                  <input
                    type="date"
                    required
                    value={editAbonoForm.fecha}
                    onChange={(e) => {
                      const nf = e.target.value;
                      const { tasa, nota } = buscarTasaBcvPorFechaHaciaArriba(nf);
                      setEditAbonoForm((p) => {
                        const next = { ...p, fecha: nf, tasaBcv: tasa, tasaBcvStr: tasa > 0 ? String(tasa) : '', tasaNota: nota };
                        if (tasa > 0) {
                          if (p.ultimoCampo === 'bs' && Number(p.montoBsManual) > 0) {
                            next.montoUSD = (Number(p.montoBsManual) / tasa).toFixed(2);
                          } else if (Number(p.montoUSD) > 0) {
                            next.montoBsManual = (Number(p.montoUSD) * tasa).toFixed(2);
                          }
                        }
                        return next;
                      });
                    }}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontWeight: 700, fontSize: '13px' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#334155', marginBottom: '3px' }}>Monto USD *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={editAbonoForm.montoUSD}
                    onChange={(e) => {
                      const val = e.target.value;
                      const n = Number(val);
                      setEditAbonoForm((p) => {
                        const tasaEf = p.tasaBcv > 0 ? p.tasaBcv : tasaActual;
                        return {
                          ...p,
                          ultimoCampo: 'usd',
                          montoUSD: val,
                          montoBsManual: val.trim() === '' || isNaN(n) || n <= 0 ? '' : (tasaEf > 0 ? (n * tasaEf).toFixed(2) : p.montoBsManual),
                        };
                      });
                    }}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1.5px solid #f59e0b', fontWeight: 900, fontSize: '14px' }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', padding: '10px', background: '#fffbeb', borderRadius: '10px', border: '1px solid #fde68a' }}>
                <div>
                  <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11.5px', fontWeight: 700, color: '#92400e', marginBottom: '3px' }}>
                    <span>Tasa BCV</span>
                    {editAbonoForm.tasaNota && <span style={{ fontSize: '10px', color: '#b45309', fontWeight: 600 }}>{editAbonoForm.tasaNota}</span>}
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    value={editAbonoForm.tasaBcvStr}
                    onChange={(e) => {
                      const val = e.target.value;
                      const tasa = Number(val) || 0;
                      setEditAbonoForm((p) => {
                        const next = { ...p, tasaBcv: tasa, tasaBcvStr: val, tasaNota: '✎ Editada manualmente' };
                        if (tasa > 0) {
                          if (p.ultimoCampo === 'bs' && Number(p.montoBsManual) > 0) {
                            next.montoUSD = (Number(p.montoBsManual) / tasa).toFixed(2);
                          } else if (Number(p.montoUSD) > 0) {
                            next.montoBsManual = (Number(p.montoUSD) * tasa).toFixed(2);
                          }
                        }
                        return next;
                      });
                    }}
                    style={{ width: '100%', padding: '7px 10px', borderRadius: '8px', border: '1px solid #fcd34d', fontWeight: 800, background: '#ffffff' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#92400e', marginBottom: '3px' }}>Monto Bs (auto/manual)</label>
                  <input
                    type="number"
                    step="0.01"
                    placeholder={((Number(editAbonoForm.montoUSD) || 0) * (editAbonoForm.tasaBcv || tasaActual)).toFixed(2)}
                    value={editAbonoForm.montoBsManual}
                    onChange={(e) => {
                      const val = e.target.value;
                      const n = Number(val);
                      setEditAbonoForm((p) => {
                        const tasaEf = p.tasaBcv > 0 ? p.tasaBcv : tasaActual;
                        return {
                          ...p,
                          ultimoCampo: 'bs',
                          montoBsManual: val,
                          montoUSD: val.trim() === '' || isNaN(n) || n <= 0 ? '' : (tasaEf > 0 ? (n / tasaEf).toFixed(2) : p.montoUSD),
                        };
                      });
                    }}
                    style={{ width: '100%', padding: '7px 10px', borderRadius: '8px', border: '1px solid #fcd34d', fontWeight: 800, background: '#ffffff' }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>Método de Pago</label>
                  <SearchableSelect
                    options={[
                      { value: 'TRANSFERENCIA', label: 'Transferencia Bancaria' },
                      { value: 'PAGO_MOVIL', label: 'Pago Móvil' },
                      { value: 'EFECTIVO_USD', label: 'Efectivo USD' },
                      { value: 'EFECTIVO_BS', label: 'Efectivo Bs' },
                      { value: 'ZELLE', label: 'Zelle' },
                    ]}
                    value={editAbonoForm.tipoPago}
                    onChange={(val) => setEditAbonoForm((p) => ({ ...p, tipoPago: String(val || 'TRANSFERENCIA') }))}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>Banco (opcional)</label>
                  <SearchableSelect
                    options={[
                      { value: 0, label: '-- Sin banco --' },
                      ...bancos.map((b: any) => ({ value: b.id, label: b.nombre })),
                    ]}
                    value={editAbonoForm.bancoId}
                    onChange={(val) => setEditAbonoForm((p) => ({ ...p, bancoId: Number(val || 0) }))}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>Referencia</label>
                  <input
                    type="text"
                    value={editAbonoForm.referencia}
                    onChange={(e) => setEditAbonoForm((p) => ({ ...p, referencia: e.target.value }))}
                    placeholder="Opcional..."
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#334155', marginBottom: '3px' }}>Observaciones</label>
                  <input
                    type="text"
                    value={editAbonoForm.obs}
                    onChange={(e) => setEditAbonoForm((p) => ({ ...p, obs: e.target.value }))}
                    placeholder="Opcional..."
                    style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '8px', borderTop: '1px solid #e2e8f0' }}>
                <button
                  type="button"
                  onClick={() => setAbonoEditando(null)}
                  style={{ padding: '8px 16px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#ffffff', fontWeight: 700, cursor: 'pointer' }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={actualizarAbonoMutation.isPending}
                  style={{
                    padding: '8px 18px',
                    borderRadius: '10px',
                    border: 'none',
                    background: 'linear-gradient(135deg, #d97706, #b45309)',
                    color: '#ffffff',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {actualizarAbonoMutation.isPending ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL COMPROBANTE INDIVIDUAL DE ABONO */}
      {detalleAbonoItem && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(4px)',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            style={{
              background: '#ffffff',
              borderRadius: '18px',
              width: '100%',
              maxWidth: '480px',
              overflow: 'hidden',
              boxShadow: '0 25px 50px rgba(0,0,0,0.35)',
            }}
          >
            <div
              style={{
                background: 'linear-gradient(135deg, #065f46 0%, #047857 100%)',
                padding: '16px 20px',
                color: '#ffffff',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900 }}>
                  <i className="fa-solid fa-receipt mr-2"></i> Detalle del Abono #{detalleAbonoItem.id ?? detalleAbonoItem.Id}
                </h3>
                <p style={{ margin: '2px 0 0 0', fontSize: '11.5px', color: '#a7f3d0' }}>
                  Comprobante de cobranza registrada
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetalleAbonoItem(null)}
                style={{
                  background: 'rgba(255,255,255,0.14)',
                  border: '1px solid rgba(255,255,255,0.22)',
                  borderRadius: '8px',
                  color: '#ffffff',
                  width: '32px',
                  height: '32px',
                  fontSize: '15px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ textAlign: 'center', padding: '14px', borderRadius: '12px', background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#15803d', textTransform: 'uppercase' }}>Monto Abonado</div>
                <div style={{ fontSize: '26px', fontWeight: 900, color: '#059669' }}>
                  {fmtUSD(Number(detalleAbonoItem.montoUSD ?? detalleAbonoItem.MontoUSD ?? 0))}
                </div>
                <div style={{ fontSize: '13px', fontWeight: 700, color: '#334155' }}>
                  {fmtBs(Number(detalleAbonoItem.montoBs ?? detalleAbonoItem.MontoBs ?? 0))}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', fontSize: '12.5px' }}>
                <div style={{ padding: '10px', background: '#f8fafc', borderRadius: '10px' }}>
                  <div style={{ color: '#64748b', fontSize: '11px', fontWeight: 700 }}>Compañía</div>
                  <div style={{ fontWeight: 800, color: '#0f172a' }}>{detalleAbonoItem.companiaNombre ?? detalleAbonoItem.CompaniaNombre}</div>
                </div>
                <div style={{ padding: '10px', background: '#f8fafc', borderRadius: '10px' }}>
                  <div style={{ color: '#64748b', fontSize: '11px', fontWeight: 700 }}>Semana Aplicada</div>
                  <div style={{ fontWeight: 800, color: '#1d4ed8' }}>{detalleAbonoItem.semanaCodigo ?? detalleAbonoItem.SemanaCodigo ?? 'General'}</div>
                </div>
                <div style={{ padding: '10px', background: '#f8fafc', borderRadius: '10px' }}>
                  <div style={{ color: '#64748b', fontSize: '11px', fontWeight: 700 }}>Fecha de Pago</div>
                  <div style={{ fontWeight: 700, color: '#0f172a' }}>
                    {(detalleAbonoItem.fecha ?? detalleAbonoItem.Fecha)
                      ? new Date(detalleAbonoItem.fecha ?? detalleAbonoItem.Fecha).toLocaleDateString('es-VE')
                      : '-'}
                  </div>
                </div>
                <div style={{ padding: '10px', background: '#f8fafc', borderRadius: '10px' }}>
                  <div style={{ color: '#64748b', fontSize: '11px', fontWeight: 700 }}>Tasa BCV</div>
                  <div style={{ fontWeight: 700, color: '#0f172a' }}>
                    {Number(detalleAbonoItem.tasaBcv ?? detalleAbonoItem.TasaBcv ?? 0).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs/USD
                  </div>
                </div>
                <div style={{ padding: '10px', background: '#f8fafc', borderRadius: '10px' }}>
                  <div style={{ color: '#64748b', fontSize: '11px', fontWeight: 700 }}>Método de Pago</div>
                  <div style={{ fontWeight: 700, color: '#0f172a' }}>{detalleAbonoItem.tipoPago ?? detalleAbonoItem.TipoPago ?? 'TRANSFERENCIA'}</div>
                </div>
                <div style={{ padding: '10px', background: '#f8fafc', borderRadius: '10px' }}>
                  <div style={{ color: '#64748b', fontSize: '11px', fontWeight: 700 }}>Banco / Referencia</div>
                  <div style={{ fontWeight: 700, color: '#0f172a' }}>
                    {detalleAbonoItem.bancoNombre ?? detalleAbonoItem.BancoNombre ?? 'Sin banco'}
                    {(detalleAbonoItem.referenciaBancaria ?? detalleAbonoItem.ReferenciaBancaria)
                      ? ` • ${detalleAbonoItem.referenciaBancaria ?? detalleAbonoItem.ReferenciaBancaria}`
                      : ''}
                  </div>
                </div>
              </div>

              {(detalleAbonoItem.observaciones ?? detalleAbonoItem.Observaciones) && (
                <div style={{ padding: '10px 12px', background: '#fffbeb', borderRadius: '10px', border: '1px solid #fde68a', fontSize: '12.5px', color: '#78350f' }}>
                  <strong>Observaciones:</strong> {detalleAbonoItem.observaciones ?? detalleAbonoItem.Observaciones}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={() => setDetalleAbonoItem(null)}
                  style={{ padding: '8px 16px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#ffffff', fontWeight: 700, cursor: 'pointer' }}
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL GENERAL REGISTRAR ABONO (VARIAS SEMANAS) */}
      {modalAbonoOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(4px)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            style={{
              background: '#ffffff',
              borderRadius: '18px',
              width: '100%',
              maxWidth: '680px',
              maxHeight: '90vh',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 25px 50px rgba(0,0,0,0.35)',
            }}
          >
            <div
              style={{
                background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
                padding: '16px 20px',
                borderTopLeftRadius: '18px',
                borderTopRightRadius: '18px',
                color: '#ffffff',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexShrink: 0,
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: '#ffffff' }}>
                  <i className="fa-solid fa-hand-holding-dollar" style={{ color: '#34d399', marginRight: '8px' }}></i>
                  Registrar Abono Distribuido (Varias Semanas)
                </h3>
                <p style={{ margin: '2px 0 0 0', fontSize: '11.5px', color: '#cbd5e1' }}>
                  Distribuye un pago entre varias semanas pendientes de una compañía
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalAbonoOpen(false)}
                style={{
                  background: 'rgba(255,255,255,0.14)',
                  border: '1px solid rgba(255,255,255,0.22)',
                  borderRadius: '8px',
                  color: '#ffffff',
                  width: '32px',
                  height: '32px',
                  fontSize: '15px',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!abonoCompaniaId) {
                  toast.error('Selecciona una compañía');
                  return;
                }
                if (totalUsdModal <= 0) {
                  toast.error('Ingresa el monto en USD en al menos una semana');
                  return;
                }
                crearAbonoGeneralMutation.mutate();
              }}
              style={{ padding: '18px 20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>Compañía *</label>
                  <SearchableSelect
                    options={companiasExternas.map((c) => ({ value: c.id, label: c.nombre }))}
                    value={abonoCompaniaId || ''}
                    onChange={(val) => {
                      setAbonoCompaniaId(Number(val) || 0);
                      setMontosPorSemana({});
                    }}
                    placeholder="-- Seleccionar compañía --"
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>Fecha de Abono *</label>
                  <input
                    type="date"
                    required
                    value={abonoFecha}
                    onChange={(e) => {
                      const nf = e.target.value;
                      setAbonoFecha(nf);
                      const { tasa } = buscarTasaBcvPorFechaHaciaArriba(nf);
                      if (tasa > 0) setAbonoTasaBcv(tasa);
                    }}
                    style={{ width: '100%', padding: '9px 12px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontSize: '13px' }}
                  />
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
                  <label style={{ fontSize: '12px', fontWeight: 800, color: '#065f46', margin: 0 }}>
                    Semanas pendientes de esta compañía:
                  </label>
                  {semanasDeCompaniaModal.some((s) => s.saldoPendienteUSD > 0.01) && (
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        onClick={() => {
                          const all: Record<number, string> = {};
                          for (const s of semanasDeCompaniaModal) {
                            if (s.saldoPendienteUSD > 0.01) {
                              all[s.cicloId] = s.saldoPendienteUSD.toFixed(2);
                            }
                          }
                          setMontosPorSemana(all);
                        }}
                        style={{
                          padding: '4px 10px',
                          borderRadius: '7px',
                          border: '1px solid #bae6fd',
                          background: '#e0f2fe',
                          color: '#0369a1',
                          fontSize: '11px',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        <i className="fa-solid fa-check-double mr-1"></i> Cancelar Todas
                      </button>
                      <button
                        type="button"
                        onClick={() => setMontosPorSemana({})}
                        style={{
                          padding: '4px 8px',
                          borderRadius: '7px',
                          border: '1px solid #cbd5e1',
                          background: '#f8fafc',
                          color: '#475569',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        Limpiar
                      </button>
                    </div>
                  )}
                </div>

                {abonoCompaniaId <= 0 ? (
                  <div style={{ padding: '14px', background: '#f8fafc', borderRadius: '10px', border: '1px dashed #cbd5e1', fontSize: '12.5px', color: '#64748b', textAlign: 'center' }}>
                    Selecciona una compañía para ver sus semanas pendientes.
                  </div>
                ) : semanasDeCompaniaModal.filter((s) => s.saldoPendienteUSD > 0.01).length === 0 ? (
                  <div style={{ padding: '14px', background: '#f0fdf4', borderRadius: '10px', border: '1px solid #bbf7d0', fontSize: '12.5px', color: '#15803d', textAlign: 'center', fontWeight: 700 }}>
                    Esta compañía no tiene semanas con saldo pendiente.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '220px', overflowY: 'auto', padding: '4px' }}>
                    {semanasDeCompaniaModal
                      .filter((s) => s.saldoPendienteUSD > 0.01)
                      .map((s) => {
                        const ingresado = Number(montosPorSemana[s.cicloId] || 0);
                        const saldoActual = Math.max(0, s.saldoPendienteUSD);
                        return (
                          <div
                            key={s.cicloId}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '1fr auto',
                              gap: '10px',
                              alignItems: 'center',
                              padding: '10px 12px',
                              borderRadius: '10px',
                              border: ingresado > 0 ? '1.5px solid #10b981' : '1px solid #e2e8f0',
                              background: ingresado > 0 ? '#f0fdf4' : '#f8fafc',
                            }}
                          >
                            <div>
                              <div style={{ fontWeight: 800, fontSize: '13px', color: '#0f172a' }}>{s.semanaCodigo}</div>
                              <div style={{ fontSize: '11.5px', color: '#475569' }}>
                                {fmtLitros(s.litrosRecibidos)} • Facturado: <strong>{fmtUSD(s.totalFacturadoUSD)}</strong> • Saldo:{' '}
                                <strong style={{ color: '#dc2626' }}>{fmtUSD(saldoActual)}</strong>
                              </div>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <button
                                type="button"
                                onClick={() =>
                                  setMontosPorSemana((prev) => ({
                                    ...prev,
                                    [s.cicloId]: saldoActual.toFixed(2),
                                  }))
                                }
                                style={{
                                  padding: '5px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #a7f3d0',
                                  background: '#ecfdf5',
                                  color: '#047857',
                                  fontSize: '11px',
                                  fontWeight: 800,
                                  cursor: 'pointer',
                                }}
                              >
                                Cancelar Semana
                              </button>
                              <span style={{ fontWeight: 800, color: '#059669' }}>$</span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                placeholder="0.00"
                                value={montosPorSemana[s.cicloId] ?? ''}
                                onChange={(e) =>
                                  setMontosPorSemana((prev) => ({
                                    ...prev,
                                    [s.cicloId]: e.target.value,
                                  }))
                                }
                                style={{ width: '105px', padding: '7px 10px', borderRadius: '8px', border: '1.5px solid #cbd5e1', fontWeight: 800, textAlign: 'right' }}
                              />
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px', padding: '12px', background: '#f0fdf4', borderRadius: '12px', border: '1px solid #bbf7d0' }}>
                <div>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: '#166534' }}>Total USD</span>
                  <div style={{ fontSize: '19px', fontWeight: 900, color: '#059669' }}>{fmtUSD(totalUsdModal)}</div>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#166534', marginBottom: '2px' }}>Tasa BCV</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={abonoTasaBcv || ''}
                    onChange={(e) => setAbonoTasaBcv(Number(e.target.value) || 0)}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '8px', border: '1px solid #86efac', fontWeight: 800 }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#166534', marginBottom: '2px' }}>Total Bs (opcional)</label>
                  <input
                    type="number"
                    step="0.01"
                    placeholder={(totalUsdModal * tasaEfectivaModal).toFixed(2)}
                    value={abonoMontoBsManual}
                    onChange={(e) => setAbonoMontoBsManual(e.target.value)}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '8px', border: '1px solid #86efac', fontWeight: 800 }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>Método de Pago</label>
                  <SearchableSelect
                    options={[
                      { value: 'TRANSFERENCIA', label: 'Transferencia Bancaria' },
                      { value: 'PAGO_MOVIL', label: 'Pago Móvil' },
                      { value: 'EFECTIVO_USD', label: 'Efectivo USD' },
                      { value: 'EFECTIVO_BS', label: 'Efectivo Bs' },
                      { value: 'ZELLE', label: 'Zelle' },
                    ]}
                    value={abonoTipoPago}
                    onChange={(val) => setAbonoTipoPago(String(val || 'TRANSFERENCIA'))}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>Banco (opcional)</label>
                  <SearchableSelect
                    options={[
                      { value: 0, label: '-- Sin banco --' },
                      ...bancos.map((b: any) => ({ value: b.id ?? b.Id, label: b.nombre ?? b.Nombre })),
                    ]}
                    value={abonoBancoId}
                    onChange={(val) => setAbonoBancoId(Number(val) || 0)}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <input
                  type="text"
                  placeholder="Referencia bancaria / comprobante"
                  value={abonoReferencia}
                  onChange={(e) => setAbonoReferencia(e.target.value)}
                  style={{ padding: '9px 12px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontSize: '13px' }}
                />
                <input
                  type="text"
                  placeholder="Observaciones (opcional)"
                  value={abonoObs}
                  onChange={(e) => setAbonoObs(e.target.value)}
                  style={{ padding: '9px 12px', borderRadius: '10px', border: '1.5px solid #cbd5e1', fontSize: '13px' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button
                  type="button"
                  onClick={() => setModalAbonoOpen(false)}
                  style={{ padding: '10px 18px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#ffffff', fontWeight: 700, cursor: 'pointer' }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={crearAbonoGeneralMutation.isPending || totalUsdModal <= 0}
                  style={{
                    padding: '10px 22px',
                    borderRadius: '10px',
                    border: 'none',
                    background: 'linear-gradient(135deg, #059669, #047857)',
                    color: '#ffffff',
                    fontWeight: 800,
                    cursor: crearAbonoGeneralMutation.isPending || totalUsdModal <= 0 ? 'not-allowed' : 'pointer',
                    opacity: crearAbonoGeneralMutation.isPending || totalUsdModal <= 0 ? 0.65 : 1,
                  }}
                >
                  {crearAbonoGeneralMutation.isPending ? 'Guardando...' : `Guardar Abono (${fmtUSD(totalUsdModal)})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL AGREGAR / EDITAR DEUDA VIEJA (USD - Bs, Fecha, Litros Opcional) */}
      {modalDeudaViejaOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(4px)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            style={{
              background: '#ffffff',
              borderRadius: '18px',
              width: '100%',
              maxWidth: '560px',
              maxHeight: '92vh',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 25px 50px rgba(0,0,0,0.35)',
            }}
          >
            <div
              style={{
                background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
                padding: '15px 22px',
                borderTopLeftRadius: '18px',
                borderTopRightRadius: '18px',
                color: '#ffffff',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexShrink: 0,
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: '#ffffff' }}>
                  <i className="fa-solid fa-clock-rotate-left" style={{ color: '#fbbf24', marginRight: '8px' }}></i>
                  {deudaViejaEditId ? 'Editar Deuda Vieja' : 'Agregar Deuda Vieja (USD / Bs)'}
                </h3>
                <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: '#cbd5e1' }}>
                  Registra saldos pendientes anteriores sin alterar los despachos de leche
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalDeudaViejaOpen(false)}
                style={{
                  background: 'rgba(255,255,255,0.14)',
                  border: '1px solid rgba(255,255,255,0.22)',
                  color: '#ffffff',
                  borderRadius: '8px',
                  width: '32px',
                  height: '32px',
                  cursor: 'pointer',
                  fontSize: '15px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                guardarDeudaViejaMutation.mutate();
              }}
              style={{ padding: '20px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px' }}
            >
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                  Compañía *
                </label>
                <SearchableSelect
                  options={companiasExternas.map((c) => ({ value: String(c.id), label: c.nombre }))}
                  value={dvCompaniaId > 0 ? String(dvCompaniaId) : ''}
                  onChange={(val) => setDvCompaniaId(Number(val) || 0)}
                  placeholder="Seleccionar compañía..."
                  disabled={!!deudaViejaEditId}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    Fecha *
                  </label>
                  <input
                    type="date"
                    className="form-input w-full"
                    value={dvFecha}
                    onChange={(e) => aplicarFechaDeudaVieja(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    Litros (Opcional)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    className="form-input w-full"
                    value={dvLitros}
                    onChange={(e) => setDvLitros(e.target.value)}
                    placeholder="Ej: 1500 (opcional)"
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                  Concepto / Referencia
                </label>
                <input
                  type="text"
                  className="form-input w-full"
                  value={dvConcepto}
                  onChange={(e) => setDvConcepto(e.target.value)}
                  placeholder="Ej: Saldo arrastrado Agosto 2026"
                />
              </div>

              <div
                style={{
                  background: '#fffbeb',
                  border: '1px solid #fde68a',
                  borderRadius: '12px',
                  padding: '12px',
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr 1fr',
                  gap: '10px',
                }}
              >
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#92400e', marginBottom: '4px' }}>
                    Monto USD *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    className="form-input w-full"
                    value={dvMontoUSD}
                    onChange={(e) => handleDvMontoUSDChange(e.target.value)}
                    placeholder="0.00"
                    required
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#92400e', marginBottom: '4px' }}>
                    Tasa BCV
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    min="0"
                    className="form-input w-full"
                    value={dvTasaBcvStr}
                    onChange={(e) => {
                      setDvTasaBcvStr(e.target.value);
                      const t = Number(e.target.value) || 0;
                      setDvTasaBcv(t);
                      if (t > 0 && Number(dvMontoUSD) > 0) {
                        setDvMontoBs((Number(dvMontoUSD) * t).toFixed(2));
                      }
                    }}
                    placeholder="Tasa"
                  />
                  {dvTasaNota && <div style={{ fontSize: '10px', color: '#b45309', marginTop: '2px' }}>{dvTasaNota}</div>}
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#92400e', marginBottom: '4px' }}>
                    Monto Bs
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    className="form-input w-full"
                    value={dvMontoBs}
                    onChange={(e) => handleDvMontoBsChange(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                  Observaciones (Opcional)
                </label>
                <textarea
                  rows={2}
                  className="form-input w-full"
                  value={dvObs}
                  onChange={(e) => setDvObs(e.target.value)}
                  placeholder="Detalles adicionales de esta deuda anterior..."
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={() => setModalDeudaViejaOpen(false)}
                  style={{
                    padding: '10px 18px',
                    borderRadius: '10px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={guardarDeudaViejaMutation.isPending}
                  style={{
                    padding: '10px 22px',
                    borderRadius: '10px',
                    border: 'none',
                    background: 'linear-gradient(135deg, #d97706, #b45309)',
                    color: '#ffffff',
                    fontWeight: 800,
                    cursor: guardarDeudaViejaMutation.isPending ? 'not-allowed' : 'pointer',
                  }}
                >
                  {guardarDeudaViejaMutation.isPending
                    ? 'Guardando...'
                    : deudaViejaEditId
                    ? 'Guardar Cambios'
                    : 'Registrar Deuda Vieja'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONTENEDOR VISUAL OCULTO (100% HEX PARA HTML2CANVAS) — REPORTE DEUDORES RUTA CONSOLIDADO (1 FILA POR COMPAÑÍA) */}
      {exportandoDeudores && (() => {
        const { pendientes, totalFact, totalAbon, totalDif } = obtenerDeudoresRuta();
        const porCompaniaMap = new Map<
          number,
          { companiaId: number; companiaNombre: string; totalUSD: number; abonosUSD: number; diferenciaUSD: number }
        >();
        for (const f of pendientes) {
          const prev = porCompaniaMap.get(f.companiaId);
          if (prev) {
            prev.totalUSD = Number((prev.totalUSD + Number(f.totalFacturadoUSD || 0)).toFixed(2));
            prev.abonosUSD = Number((prev.abonosUSD + Number(f.totalAbonadoUSD || 0)).toFixed(2));
            prev.diferenciaUSD = Number((prev.diferenciaUSD + Math.max(0, Number(f.saldoPendienteUSD || 0))).toFixed(2));
          } else {
            porCompaniaMap.set(f.companiaId, {
              companiaId: f.companiaId,
              companiaNombre: f.companiaNombre,
              totalUSD: Number(Number(f.totalFacturadoUSD || 0).toFixed(2)),
              abonosUSD: Number(Number(f.totalAbonadoUSD || 0).toFixed(2)),
              diferenciaUSD: Number(Math.max(0, Number(f.saldoPendienteUSD || 0)).toFixed(2)),
            });
          }
        }
        const consolidado = Array.from(porCompaniaMap.values())
          .filter((c) => c.diferenciaUSD > 0.01)
          .sort((a, b) => b.diferenciaUSD - a.diferenciaUSD || a.companiaNombre.localeCompare(b.companiaNombre));

        return (
          <div style={{ position: 'fixed', left: '-99999px', top: 0, zIndex: -1 }}>
            <div
              id="reporte-deudores-ruta-export"
              style={{
                width: '780px',
                backgroundColor: '#ffffff',
                color: '#0f172a',
                fontFamily: 'Arial, Helvetica, sans-serif',
                padding: '28px 32px',
                boxSizing: 'border-box',
              }}
            >
              {/* Membrete */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  borderBottom: '3px solid #0f172a',
                  paddingBottom: '12px',
                  marginBottom: '18px',
                }}
              >
                <div>
                  <div style={{ fontSize: '19px', fontWeight: 900, color: '#0f172a', letterSpacing: '0.3px' }}>
                    {empresaNombre}
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 800, color: '#047857', marginTop: '3px' }}>
                    RELACIÓN DE COMPAÑÍAS DEUDORAS — SERVICIO RUTA
                  </div>
                </div>
                <div style={{ textAlign: 'right', fontSize: '11.5px', color: '#475569' }}>
                  <div>
                    <strong style={{ color: '#0f172a' }}>Fecha:</strong> {hoyStr}
                  </div>
                  <div style={{ marginTop: '2px' }}>
                    <strong style={{ color: '#0f172a' }}>Compañías deudoras:</strong> {consolidado.length}
                  </div>
                </div>
              </div>

              {/* Tabla Consolidada (1 fila por compañía) */}
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ backgroundColor: '#0f172a', color: '#ffffff' }}>
                    <th style={{ padding: '11px 14px', textAlign: 'left', fontWeight: 800 }}>COMPAÑÍA</th>
                    <th style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 800 }}>TOTAL ($)</th>
                    <th style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 800 }}>ABONOS ($)</th>
                    <th style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 800 }}>DIFERENCIA ($)</th>
                  </tr>
                </thead>
                <tbody>
                  {consolidado.map((c, idx) => (
                    <tr
                      key={c.companiaId}
                      style={{
                        backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f8fafc',
                        borderBottom: '1px solid #e2e8f0',
                      }}
                    >
                      <td style={{ padding: '10px 14px', fontWeight: 800, color: '#0f172a' }}>
                        {c.companiaNombre}
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700, color: '#1e293b' }}>
                        {fmtUSD(c.totalUSD)}
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700, color: '#059669' }}>
                        {fmtUSD(c.abonosUSD)}
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 900, color: '#dc2626' }}>
                        {fmtUSD(c.diferenciaUSD)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ backgroundColor: '#ecfdf5', borderTop: '2.5px solid #059669' }}>
                    <td style={{ padding: '12px 14px', fontWeight: 900, fontSize: '13.5px', color: '#065f46' }}>
                      TOTAL GENERAL ({consolidado.length})
                    </td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 900, fontSize: '13.5px', color: '#0f172a' }}>
                      {fmtUSD(totalFact)}
                    </td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 900, fontSize: '13.5px', color: '#059669' }}>
                      {fmtUSD(totalAbon)}
                    </td>
                    <td style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 900, fontSize: '14.5px', color: '#dc2626' }}>
                      {fmtUSD(totalDif)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
