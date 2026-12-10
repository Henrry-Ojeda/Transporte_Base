import { getHoyLocalYMD } from '@/utils/fechaLocal';
import React, { useState, useMemo, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { finanzasApi } from '@/api/finanzas.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import { TarifasViajesModal } from './TarifasViajesModal';
import type {
  TabuladorUsuarioNominaDto,
  GuardarTabuladorUsuarioDto,
  CicloSemanalDto,
  DetalleViajesSemanaChoferDto,
} from '@/types';

interface ViajeEditableRow {
  key: string;
  tipo: string;
  referenciaId: number;
  fecha: string;
  descripcion: string;
  litros: number;
  estado: string;
  origenTarifa: string;
  incluido: boolean;
  montoUSD: number;
}

const hoyIso = () => getHoyLocalYMD();

const divisorPorFrecuencia = (freq: string): number => {
  const f = (freq || '').toLowerCase();
  if (f.includes('quinc')) return 15;
  if (f.includes('mens')) return 30;
  return 7;
};

const estaConfigurado = (u: TabuladorUsuarioNominaDto) =>
  (u.sueldoBase || 0) > 0 ||
  (u.valorDiaUSD || 0) > 0 ||
  (u.tarifaViajeRutaUSD || 0) > 0 ||
  (u.tarifaViajeCompaniaUSD || 0) > 0;

export const TabuladorNominaPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { canEdit, canCreate } = useModulePermissions('PAGOS_PERSONAL');
  const puedeConfigurar = canEdit || canCreate;

  const [filtroEsquema, setFiltroEsquema] = useState<'TODOS' | 'SUELDO_FIJO' | 'POR_VIAJES' | 'MIXTO' | 'SIN_CONFIGURAR' | 'CON_ADELANTOS'>('TODOS');
  const [filtroFrecuencia, setFiltroFrecuencia] = useState<string>('');

  // Modal Asignar / Configurar Sueldo (soporta abrir desde botón superior o desde una fila)
  const [modalConfigAbierto, setModalConfigAbierto] = useState(false);
  const [usuarioSeleccionadoId, setUsuarioSeleccionadoId] = useState<number | ''>('');
  const [formTab, setFormTab] = useState<GuardarTabuladorUsuarioDto>({
    esquemaPago: 'SUELDO_FIJO',
    frecuenciaPago: 'Semanal',
    sueldoBase: 0,
    valorDiaUSD: 0,
    tarifaViajeRutaUSD: 0,
    tarifaViajeCompaniaUSD: 0,
    tarifaPorLitro: 0,
  });

  // Modal Tarifas por Defecto de Viajes
  const [modalTarifasAbierto, setModalTarifasAbierto] = useState(false);

  // Modal Pago Rápido desde Tabulador (con viajes de semana + descuento de adelantos)
  const [usuarioPagar, setUsuarioPagar] = useState<TabuladorUsuarioNominaDto | null>(null);
  const [cicloPagoId, setCicloPagoId] = useState<number | ''>('');
  const [viajesEditables, setViajesEditables] = useState<ViajeEditableRow[]>([]);
  const [cuotasSeleccionadas, setCuotasSeleccionadas] = useState<number[]>([]);
  const [formPago, setFormPago] = useState({
    fecha: hoyIso(),
    montoBrutoUSD: 0,
    descuentoAdelantoManualUSD: 0,
    referenciaBancaria: '',
    descripcion: '',
  });

  const { data: tabulador = [], isLoading, isError, refetch } = useQuery<TabuladorUsuarioNominaDto[]>({
    queryKey: ['nomina-tabulador'],
    queryFn: () => finanzasApi.getTabuladorNomina(),
  });

  const { data: ciclos = [] } = useQuery<CicloSemanalDto[]>({
    queryKey: ['ciclos-nomina'],
    queryFn: () => finanzasApi.getCiclos(),
    staleTime: 5 * 60 * 1000,
  });

  const esChoferConViajesPago = Boolean(
    usuarioPagar &&
      ((usuarioPagar.esquemaPago || '').toUpperCase() === 'POR_VIAJES' ||
        (usuarioPagar.esquemaPago || '').toUpperCase() === 'MIXTO')
  );

  const { data: detalleViajesSemana, isFetching: cargandoViajesSemana } = useQuery<DetalleViajesSemanaChoferDto>({
    queryKey: ['nomina-viajes-semana', usuarioPagar?.usuarioId, cicloPagoId],
    queryFn: () =>
      finanzasApi.getDetalleViajesSemanaChofer(
        usuarioPagar!.usuarioId,
        cicloPagoId ? Number(cicloPagoId) : undefined
      ),
    enabled: Boolean(usuarioPagar && esChoferConViajesPago),
  });

  useEffect(() => {
    if (!usuarioPagar || !esChoferConViajesPago || !detalleViajesSemana) return;

    if (!cicloPagoId && detalleViajesSemana.cicloId) {
      setCicloPagoId(detalleViajesSemana.cicloId);
    }

    const filas: ViajeEditableRow[] = (detalleViajesSemana.viajes || []).map((v) => ({
      key: `${v.tipo}-${v.referenciaId}`,
      tipo: v.tipo,
      referenciaId: v.referenciaId,
      fecha: v.fecha,
      descripcion: v.descripcion,
      litros: Number(v.litros || 0),
      estado: v.estado,
      origenTarifa: v.origenTarifa,
      incluido: true,
      montoUSD: Number(v.tarifaSugeridaUSD || 0),
    }));
    setViajesEditables(filas);

    const esMixto = (usuarioPagar.esquemaPago || '').toUpperCase() === 'MIXTO';
    const baseFijo = esMixto ? Number(usuarioPagar.sueldoBase || 0) : 0;
    const totalViajes = filas.reduce((s, r) => s + r.montoUSD, 0);
    const bruto = Number((baseFijo + totalViajes).toFixed(2));

    const rutasIncl = filas.filter((f) => f.tipo === 'RUTA');
    const compIncl = filas.filter((f) => f.tipo === 'COMPANIA');
    const partes: string[] = [];
    if (detalleViajesSemana.cicloCodigo) partes.push(`Semana ${detalleViajesSemana.cicloCodigo}`);
    if (esMixto && baseFijo > 0) partes.push(`Sueldo Base: $${baseFijo.toFixed(2)}`);
    if (rutasIncl.length > 0) {
      partes.push(`${rutasIncl.length} Ruta(s): $${rutasIncl.reduce((s, r) => s + r.montoUSD, 0).toFixed(2)}`);
    }
    if (compIncl.length > 0) {
      partes.push(`${compIncl.length} Compañía(s): $${compIncl.reduce((s, r) => s + r.montoUSD, 0).toFixed(2)}`);
    }

    setFormPago((prev) => ({
      ...prev,
      montoBrutoUSD: bruto,
      descripcion: partes.join(' · ') || prev.descripcion,
    }));
  }, [detalleViajesSemana, usuarioPagar, esChoferConViajesPago]);

  const recalcularDesdeViajes = (nuevasFilas: ViajeEditableRow[]) => {
    setViajesEditables(nuevasFilas);
    if (!usuarioPagar) return;
    const esMixto = (usuarioPagar.esquemaPago || '').toUpperCase() === 'MIXTO';
    const baseFijo = esMixto ? Number(usuarioPagar.sueldoBase || 0) : 0;
    const incluidos = nuevasFilas.filter((f) => f.incluido);
    const totalViajes = incluidos.reduce((s, r) => s + Number(r.montoUSD || 0), 0);
    const bruto = Number((baseFijo + totalViajes).toFixed(2));

    const rutasIncl = incluidos.filter((f) => f.tipo === 'RUTA');
    const compIncl = incluidos.filter((f) => f.tipo === 'COMPANIA');
    const partes: string[] = [];
    if (detalleViajesSemana?.cicloCodigo) partes.push(`Semana ${detalleViajesSemana.cicloCodigo}`);
    if (esMixto && baseFijo > 0) partes.push(`Sueldo Base: $${baseFijo.toFixed(2)}`);
    if (rutasIncl.length > 0) {
      partes.push(`${rutasIncl.length} Ruta(s): $${rutasIncl.reduce((s, r) => s + r.montoUSD, 0).toFixed(2)}`);
    }
    if (compIncl.length > 0) {
      partes.push(`${compIncl.length} Compañía(s): $${compIncl.reduce((s, r) => s + r.montoUSD, 0).toFixed(2)}`);
    }

    setFormPago((prev) => ({
      ...prev,
      montoBrutoUSD: bruto,
      descripcion: partes.join(' · ') || prev.descripcion,
    }));
  };

  const cargarDatosUsuarioEnForm = (u: TabuladorUsuarioNominaDto) => {
    const esq = (u.esquemaPago || 'SUELDO_FIJO').toUpperCase();
    setUsuarioSeleccionadoId(u.usuarioId);
    setFormTab({
      esquemaPago: esq === 'POR_VIAJES' || esq === 'MIXTO' ? esq : 'SUELDO_FIJO',
      frecuenciaPago:
        u.frecuenciaPago === 'Quincenal' || u.frecuenciaPago === 'Mensual' ? u.frecuenciaPago : 'Semanal',
      sueldoBase: u.sueldoBase || 0,
      valorDiaUSD: u.valorDiaUSD || 0,
      tarifaViajeRutaUSD: u.tarifaViajeRutaUSD || 0,
      tarifaViajeCompaniaUSD: u.tarifaViajeCompaniaUSD || 0,
      tarifaPorLitro: u.tarifaPorLitro || 0,
    });
  };

  const abrirConfigurar = (u?: TabuladorUsuarioNominaDto) => {
    if (u) {
      cargarDatosUsuarioEnForm(u);
    } else {
      setUsuarioSeleccionadoId('');
      setFormTab({
        esquemaPago: 'SUELDO_FIJO',
        frecuenciaPago: 'Semanal',
        sueldoBase: 0,
        valorDiaUSD: 0,
        tarifaViajeRutaUSD: 0,
        tarifaViajeCompaniaUSD: 0,
        tarifaPorLitro: 0,
      });
    }
    setModalConfigAbierto(true);
  };

  const usuarioEditObj = useMemo(
    () => tabulador.find((u) => u.usuarioId === Number(usuarioSeleccionadoId)) || null,
    [tabulador, usuarioSeleccionadoId]
  );

  const guardarTabMutation = useMutation({
    mutationFn: ({ usuarioId, dto }: { usuarioId: number; dto: GuardarTabuladorUsuarioDto }) =>
      finanzasApi.guardarTabuladorUsuario(usuarioId, dto),
    onSuccess: (data) => {
      toast.success(data?.message || 'Sueldo y tarifas guardados.');
      queryClient.invalidateQueries({ queryKey: ['nomina-tabulador'] });
      queryClient.invalidateQueries({ queryKey: ['choferes'] });
      setModalConfigAbierto(false);
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || 'No se pudo guardar el sueldo.');
    },
  });

  const pagarRapidoMutation = useMutation({
    mutationFn: (dto: {
      usuarioId: number;
      cicloId?: number;
      fecha: string;
      totalBrutoUSD: number;
      totalAdelantosUSD: number;
      totalNetoUSD: number;
      tipoBeneficiario?: string;
      descripcion?: string;
      referenciaBancaria?: string;
      cuotasAdelantoIds?: number[];
    }) => finanzasApi.crearPagoPersonal(dto),
    onSuccess: (data) => {
      toast.success(data?.message || 'Pago de nómina registrado.');
      queryClient.invalidateQueries({ queryKey: ['nomina-tabulador'] });
      queryClient.invalidateQueries({ queryKey: ['pagos-personal'] });
      queryClient.invalidateQueries({ queryKey: ['adelantos'] });
      setUsuarioPagar(null);
      setCuotasSeleccionadas([]);
      setViajesEditables([]);
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || 'Error al registrar el pago.');
    },
  });

  const abrirPagoRapido = (u: TabuladorUsuarioNominaDto) => {
    const partes: string[] = [];
    if (u.montoSueldoUSD > 0) partes.push(`Sueldo ${u.frecuenciaPago}: $${u.montoSueldoUSD.toFixed(2)}`);
    if (u.montoViajesRutaUSD > 0) partes.push(`${u.viajesRutaCount} viaje(s) Ruta: $${u.montoViajesRutaUSD.toFixed(2)}`);
    if (u.montoViajesCompaniaUSD > 0) {
      partes.push(
        `${u.viajesCompaniaCount} viaje(s) Compañía${u.detalleViajesCompania ? ` (${u.detalleViajesCompania})` : ''}: $${u.montoViajesCompaniaUSD.toFixed(2)}`
      );
    }

    // Pre-seleccionar la primera cuota pendiente de cada adelanto activo
    const cuotas = u.cuotasPendientes || [];
    const primeraPorAdelanto = new Map<number, number>();
    cuotas.forEach((c) => {
      if (!primeraPorAdelanto.has(c.adelantoId)) {
        primeraPorAdelanto.set(c.adelantoId, c.cuotaId);
      }
    });
    const idsIniciales = Array.from(primeraPorAdelanto.values());

    // Pre-seleccionar semana operativa activa si existe
    const cicloActivo =
      ciclos.find((c) => (c.estado || '').toUpperCase() === 'ABIERTO') || ciclos[0];

    setUsuarioPagar(u);
    setCicloPagoId(cicloActivo?.id ?? '');
    setViajesEditables([]);
    setCuotasSeleccionadas(idsIniciales);
    setFormPago({
      fecha: hoyIso(),
      montoBrutoUSD: Number(u.totalSugeridoUSD || u.sueldoBase || 0),
      descuentoAdelantoManualUSD: cuotas.length === 0 && (u.adelantoPendienteTotalUSD || 0) > 0 ? Number(u.cuotaAdelantoSugeridaUSD || 0) : 0,
      referenciaBancaria: '',
      descripcion: partes.length > 0 ? partes.join(' | ') : `Pago de nómina (${u.frecuenciaPago || 'Semanal'})`,
    });
  };

  const descuentoAdelantosModalUSD = useMemo(() => {
    if (!usuarioPagar) return 0;
    const cuotas = usuarioPagar.cuotasPendientes || [];
    if (cuotas.length > 0) {
      return Number(
        cuotas
          .filter((c) => cuotasSeleccionadas.includes(c.cuotaId))
          .reduce((s, c) => s + Number(c.montoCuotaUSD || 0), 0)
          .toFixed(2)
      );
    }
    return Number(formPago.descuentoAdelantoManualUSD || 0);
  }, [usuarioPagar, cuotasSeleccionadas, formPago.descuentoAdelantoManualUSD]);

  const netoPagarModalUSD = useMemo(
    () => Math.max(0, Number(((formPago.montoBrutoUSD || 0) - descuentoAdelantosModalUSD).toFixed(2))),
    [formPago.montoBrutoUSD, descuentoAdelantosModalUSD]
  );

  const filtrados = useMemo(
    () =>
      tabulador.filter((u) => {
        const esq = (u.esquemaPago || 'SUELDO_FIJO').toUpperCase();
        if (filtroEsquema === 'SIN_CONFIGURAR' && estaConfigurado(u)) return false;
        if (filtroEsquema === 'CON_ADELANTOS' && (u.adelantoPendienteTotalUSD || 0) <= 0) return false;
        if (
          filtroEsquema !== 'TODOS' &&
          filtroEsquema !== 'SIN_CONFIGURAR' &&
          filtroEsquema !== 'CON_ADELANTOS' &&
          esq !== filtroEsquema
        ) {
          return false;
        }
        if (filtroFrecuencia && (u.frecuenciaPago || '').toLowerCase() !== filtroFrecuencia.toLowerCase()) return false;
        return true;
      }),
    [tabulador, filtroEsquema, filtroFrecuencia]
  );

  const kpis = useMemo(() => {
    const countFijo = tabulador.filter((u) => (u.esquemaPago || 'SUELDO_FIJO').toUpperCase() === 'SUELDO_FIJO' && estaConfigurado(u)).length;
    const countViajes = tabulador.filter((u) => (u.esquemaPago || '').toUpperCase() !== 'SUELDO_FIJO' && estaConfigurado(u)).length;
    const sinConfigurar = tabulador.filter((u) => !estaConfigurado(u)).length;
    const totalFijo = tabulador.reduce((s, u) => s + (u.montoSueldoUSD || 0), 0);
    const totalViajes = tabulador.reduce((s, u) => s + (u.montoViajesRutaUSD || 0) + (u.montoViajesCompaniaUSD || 0), 0);
    const totalAdelantos = tabulador.reduce((s, u) => s + (u.adelantoPendienteTotalUSD || 0), 0);
    const countConAdelantos = tabulador.filter((u) => (u.adelantoPendienteTotalUSD || 0) > 0).length;
    return { countFijo, countViajes, sinConfigurar, totalFijo, totalViajes, totalAdelantos, countConAdelantos };
  }, [tabulador]);

  const columns: ColumnDef<TabuladorUsuarioNominaDto>[] = [
    {
      header: 'TRABAJADOR / ROL',
      accessorKey: 'nombreCompleto',
      sortable: true,
      cell: (row) => (
        <div>
          <div className="font-extrabold text-slate-900 text-xs">{row.nombreCompleto}</div>
          <div className="text-[11px] text-slate-500">
            <span className="font-bold text-sky-700">{row.rol}</span>
            {row.cedula ? ` · ${row.cedula}` : ''}
          </div>
        </div>
      ),
    },
    {
      header: 'TIPO DE SUELDO',
      accessorKey: 'esquemaPago',
      sortable: true,
      cell: (row) => {
        if (!estaConfigurado(row)) {
          return (
            <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300">
              <i className="fa-solid fa-triangle-exclamation text-[10px]"></i> Sin asignar
            </span>
          );
        }
        const esq = (row.esquemaPago || 'SUELDO_FIJO').toUpperCase();
        const badgeCls =
          esq === 'POR_VIAJES'
            ? 'bg-amber-50 text-amber-800 border-amber-200'
            : esq === 'MIXTO'
            ? 'bg-purple-50 text-purple-800 border-purple-200'
            : 'bg-emerald-50 text-emerald-800 border-emerald-200';
        const label =
          esq === 'POR_VIAJES' ? 'Por Viajes' : esq === 'MIXTO' ? 'Mixto (Fijo + Viajes)' : 'Sueldo Fijo';
        return (
          <div className="space-y-0.5">
            <span className={`inline-block text-[11px] font-extrabold px-2 py-0.5 rounded-full border ${badgeCls}`}>
              {label}
            </span>
            {esq !== 'POR_VIAJES' && (
              <div className="text-[11px] text-slate-500 font-semibold">{row.frecuenciaPago || 'Semanal'}</div>
            )}
          </div>
        );
      },
    },
    {
      header: 'SUELDO FIJO / VALOR DÍA',
      accessorKey: 'sueldoBase',
      sortable: true,
      cell: (row) => {
        const esq = (row.esquemaPago || 'SUELDO_FIJO').toUpperCase();
        if (esq === 'POR_VIAJES') {
          return <span className="text-xs text-slate-400 italic">Solo por viajes</span>;
        }
        if ((row.sueldoBase || 0) <= 0 && (row.valorDiaUSD || 0) <= 0) {
          return <span className="text-xs text-slate-400">—</span>;
        }
        return (
          <div>
            <div className="font-mono font-extrabold text-slate-900 text-xs">
              ${Number(row.sueldoBase || 0).toFixed(2)}{' '}
              <span className="text-[10px] font-semibold text-slate-500">/{(row.frecuenciaPago || 'Sem').slice(0, 3)}</span>
            </div>
            <div className="text-[11px] text-slate-500 font-mono">
              Día: ${Number(row.valorDiaUSD || 0).toFixed(2)}
            </div>
          </div>
        );
      },
    },
    {
      header: 'TARIFAS POR VIAJE (RUTA / COMPAÑÍA)',
      cell: (row) => {
        const tieneTarifas = row.tarifaViajeRutaUSD > 0 || row.tarifaViajeCompaniaUSD > 0;
        if (!tieneTarifas && row.viajesRutaCount === 0 && row.viajesCompaniaCount === 0) {
          return <span className="text-xs text-slate-400">—</span>;
        }
        return (
          <div className="text-[11px] space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-sky-700">
                Ruta: ${Number(row.tarifaViajeRutaUSD || 0).toFixed(2)}
                {row.viajesRutaCount > 0 ? ` (${row.viajesRutaCount} recientes)` : ''}
              </span>
              <span className="text-slate-300">|</span>
              <span className="font-bold text-amber-700">
                Compañía: ${Number(row.tarifaViajeCompaniaUSD || 0).toFixed(2)}
                {row.viajesCompaniaCount > 0 ? ` (${row.viajesCompaniaCount} recientes)` : ''}
              </span>
            </div>
            {row.detalleViajesCompania && (
              <div className="text-[10.5px] text-slate-500 truncate max-w-[260px]" title={row.detalleViajesCompania}>
                {row.detalleViajesCompania}
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: 'ADELANTOS PENDIENTES',
      accessorKey: 'adelantoPendienteTotalUSD',
      sortable: true,
      cell: (row) => {
        const deuda = Number(row.adelantoPendienteTotalUSD || 0);
        if (deuda <= 0) {
          return <span className="text-xs text-slate-400">—</span>;
        }
        const cuotasCount = row.cuotasPendientes?.length || 0;
        return (
          <div className="space-y-0.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-mono">
              -${deuda.toFixed(2)}
            </span>
            <div className="text-[10.5px] text-slate-500">
              Próx. cuota:{' '}
              <span className="font-mono font-bold text-rose-700">
                ${Number(row.cuotaAdelantoSugeridaUSD || 0).toFixed(2)}
              </span>
              {cuotasCount > 0 ? ` (${cuotasCount} pend.)` : ''}
            </div>
          </div>
        );
      },
    },
    {
      header: 'ACCIONES',
      width: '215px',
      cell: (row) => (
        <div className="flex items-center justify-end gap-1.5">
          {puedeConfigurar && (
            <button
              type="button"
              onClick={() => abrirConfigurar(row)}
              className="h-8 px-3 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-800 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              title="Asignar o editar sueldo y tarifas por viaje"
            >
              <i className="fa-solid fa-sliders"></i> Sueldo
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => abrirPagoRapido(row)}
              className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1 border-0 cursor-pointer"
              title="Registrar pago de nómina"
            >
              <i className="fa-solid fa-dollar-sign"></i> Pagar
            </button>
          )}
        </div>
      ),
    },
  ];

  const usaFijoModal = formTab.esquemaPago === 'SUELDO_FIJO' || formTab.esquemaPago === 'MIXTO';
  const usaViajesModal = formTab.esquemaPago === 'POR_VIAJES' || formTab.esquemaPago === 'MIXTO';

  return (
    <div className="space-y-4">
      {/* HEADER SIMPLE Y DIRECTO */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 m-0">
            <i className="fa-solid fa-user-gear text-sky-600"></i>
            Sueldos y Tarifas del Personal
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 mb-0">
            Asigna sueldo fijo (Semanal / Quincenal / Mensual + Valor Día) o tarifas por viajes (Ruta / Compañía) a cada usuario.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {puedeConfigurar && (
            <button
              type="button"
              onClick={() => setModalTarifasAbierto(true)}
              className="h-9 px-3.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              title="Configurar tarifas por defecto de viajes de Ruta y Compañías"
            >
              <i className="fa-solid fa-route text-amber-700"></i> Tarifas de Viajes
            </button>
          )}
          {puedeConfigurar && (
            <button
              type="button"
              onClick={() => abrirConfigurar()}
              className="h-9 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 border-0 shadow-xs cursor-pointer"
            >
              <i className="fa-solid fa-plus"></i> Asignar Sueldo a Usuario
            </button>
          )}
          <button
            type="button"
            onClick={() => refetch()}
            className="h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs cursor-pointer"
            title="Actualizar lista"
          >
            <i className={`fa-solid fa-arrows-rotate ${isLoading ? 'fa-spin' : ''}`}></i>
          </button>
        </div>
      </div>

      {isError && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-xs font-bold flex items-center justify-between">
          <span>No se pudo cargar el tabulador de usuarios. Verifica tu conexión o reintenta.</span>
          <button
            type="button"
            onClick={() => refetch()}
            className="px-3 py-1 rounded-lg bg-red-600 text-white border-0 text-xs font-bold cursor-pointer"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* 4 KPIS COMPACTOS CLICKEABLES */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div
          role="button"
          tabIndex={0}
          onClick={() => setFiltroEsquema('TODOS')}
          className={`bg-white border rounded-xl p-4 cursor-pointer transition-all ${
            filtroEsquema === 'TODOS' ? 'border-slate-900 ring-2 ring-slate-900/10' : 'border-slate-200'
          }`}
        >
          <span className="text-[11px] font-extrabold text-slate-500 uppercase">Personal Activo</span>
          <div className="text-2xl font-black text-slate-900 font-mono mt-0.5">{tabulador.length}</div>
          <span className="text-[11px] text-slate-500">
            {kpis.sinConfigurar > 0 ? (
              <span className="text-amber-700 font-bold">{kpis.sinConfigurar} sin sueldo asignado</span>
            ) : (
              'Todos configurados'
            )}
          </span>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => setFiltroEsquema((p) => (p === 'SUELDO_FIJO' ? 'TODOS' : 'SUELDO_FIJO'))}
          className={`bg-white border rounded-xl p-4 cursor-pointer transition-all ${
            filtroEsquema === 'SUELDO_FIJO' ? 'border-emerald-600 ring-2 ring-emerald-500/20' : 'border-slate-200'
          }`}
        >
          <span className="text-[11px] font-extrabold text-emerald-700 uppercase">Sueldo Fijo ({kpis.countFijo})</span>
          <div className="text-2xl font-black text-emerald-700 font-mono mt-0.5">
            ${kpis.totalFijo.toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </div>
          <span className="text-[11px] text-slate-500">Semanal / Quincenal / Mensual</span>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => setFiltroEsquema((p) => (p === 'POR_VIAJES' ? 'TODOS' : 'POR_VIAJES'))}
          className={`bg-white border rounded-xl p-4 cursor-pointer transition-all ${
            filtroEsquema === 'POR_VIAJES' ? 'border-amber-600 ring-2 ring-amber-500/20' : 'border-slate-200'
          }`}
        >
          <span className="text-[11px] font-extrabold text-amber-700 uppercase">Por Viajes / Mixto ({kpis.countViajes})</span>
          <div className="text-2xl font-black text-amber-700 font-mono mt-0.5">
            ${kpis.totalViajes.toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </div>
          <span className="text-[11px] text-slate-500">Tarifas de Ruta y Compañías</span>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => setFiltroEsquema((p) => (p === 'CON_ADELANTOS' ? 'TODOS' : 'CON_ADELANTOS'))}
          className={`bg-white border rounded-xl p-4 cursor-pointer transition-all ${
            filtroEsquema === 'CON_ADELANTOS' ? 'border-rose-600 ring-2 ring-rose-500/20' : 'border-slate-200'
          }`}
        >
          <span className="text-[11px] font-extrabold text-rose-700 uppercase">
            Adelantos ({kpis.countConAdelantos})
          </span>
          <div className="text-2xl font-black text-rose-700 font-mono mt-0.5">
            ${kpis.totalAdelantos.toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </div>
          <span className="text-[11px] text-slate-500">Pendientes por descontar</span>
        </div>
      </div>

      {/* TABLA TABULADOR */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
        <DataTable
          data={filtrados}
          columns={columns}
          isLoading={isLoading}
          searchPlaceholder="Buscar usuario por nombre, cédula o rol..."
          exportFileName="sueldos_personal"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-[170px]">
                <SearchableSelect
                  value={filtroEsquema}
                  onChange={(val) => setFiltroEsquema((String(val || 'TODOS')) as any)}
                  options={[
                    { value: 'TODOS', label: 'Todos los Tipos' },
                    { value: 'SUELDO_FIJO', label: 'Sueldo Fijo' },
                    { value: 'POR_VIAJES', label: 'Por Viajes' },
                    { value: 'MIXTO', label: 'Mixto (Fijo + Viajes)' },
                    { value: 'CON_ADELANTOS', label: 'Con Adelantos Pendientes' },
                    { value: 'SIN_CONFIGURAR', label: 'Sin Sueldo Asignado' },
                  ]}
                  placeholder="Todos los Tipos"
                />
              </div>
              <div className="min-w-[155px]">
                <SearchableSelect
                  value={filtroFrecuencia}
                  onChange={(val) => setFiltroFrecuencia(String(val || ''))}
                  options={[
                    { value: '', label: 'Todas Frecuencias' },
                    { value: 'Semanal', label: 'Semanal' },
                    { value: 'Quincenal', label: 'Quincenal' },
                    { value: 'Mensual', label: 'Mensual' },
                  ]}
                  placeholder="Todas Frecuencias"
                  allowClear
                />
              </div>
              {(filtroEsquema !== 'TODOS' || filtroFrecuencia) && (
                <button
                  type="button"
                  onClick={() => {
                    setFiltroEsquema('TODOS');
                    setFiltroFrecuencia('');
                  }}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-bold cursor-pointer"
                >
                  Limpiar
                </button>
              )}
            </div>
          }
        />
      </div>

      {/* MODAL ASIGNAR / CONFIGURAR SUELDO */}
      {modalConfigAbierto && (
        <div className="fixed inset-0 z-[1050] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-[540px] bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="bg-gradient-to-r from-slate-900 to-slate-800 px-5 py-4 text-white flex items-center justify-between rounded-t-2xl shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-400/40 text-sky-300 flex items-center justify-center text-base shrink-0">
                  <i className="fa-solid fa-sliders"></i>
                </div>
                <div>
                  <h3 className="m-0 text-base font-extrabold text-white">
                    {usuarioEditObj ? usuarioEditObj.nombreCompleto : 'Asignar Sueldo a Usuario'}
                  </h3>
                  <p className="m-0 text-xs text-slate-300">
                    {usuarioEditObj
                      ? `${usuarioEditObj.rol} · Define tipo de pago, sueldo y tarifas`
                      : 'Selecciona el trabajador y configura su forma de pago'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalConfigAbierto(false)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white border-0 flex items-center justify-center text-base cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!usuarioSeleccionadoId) {
                  toast.error('Selecciona primero un usuario.');
                  return;
                }
                guardarTabMutation.mutate({ usuarioId: Number(usuarioSeleccionadoId), dto: formTab });
              }}
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 overflow-y-auto space-y-4">
                {/* SELECTOR DE USUARIO */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Trabajador / Usuario *</label>
                  <SearchableSelect
                    value={usuarioSeleccionadoId}
                    onChange={(val) => {
                      const found = tabulador.find((u) => u.usuarioId === Number(val));
                      if (found) cargarDatosUsuarioEnForm(found);
                      else setUsuarioSeleccionadoId('');
                    }}
                    options={tabulador.map((u) => ({
                      value: u.usuarioId,
                      label: `${u.nombreCompleto} (${u.rol})`,
                    }))}
                    placeholder="-- Seleccionar Usuario --"
                    allowClear={false}
                  />
                </div>

                {/* TIPO DE SUELDO */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Tipo de Sueldo *</label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { val: 'SUELDO_FIJO' as const, label: 'Sueldo Fijo', desc: 'Semanal / Quinc. / Mens.' },
                      { val: 'POR_VIAJES' as const, label: 'Por Viajes', desc: 'Ruta y Compañías' },
                      { val: 'MIXTO' as const, label: 'Mixto', desc: 'Fijo + Viajes' },
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        type="button"
                        onClick={() => setFormTab({ ...formTab, esquemaPago: opt.val })}
                        className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                          formTab.esquemaPago === opt.val
                            ? 'border-sky-600 bg-sky-50 ring-2 ring-sky-600/15'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-extrabold text-slate-900">{opt.label}</div>
                        <div className="text-[10.5px] text-slate-500">{opt.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* BLOQUE SUELDO FIJO */}
                {usaFijoModal && (
                  <div className="bg-emerald-50/50 border border-emerald-200 rounded-xl p-3.5 space-y-3">
                    <div className="text-xs font-extrabold text-emerald-900">Sueldo Fijo</div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">Frecuencia *</label>
                        <SearchableSelect
                          value={formTab.frecuenciaPago}
                          onChange={(val) => {
                            const nuevaFreq = (String(val || 'Semanal')) as 'Semanal' | 'Quincenal' | 'Mensual';
                            const div = divisorPorFrecuencia(nuevaFreq);
                            setFormTab((p) => ({
                              ...p,
                              frecuenciaPago: nuevaFreq,
                              valorDiaUSD: p.sueldoBase > 0 ? Number((p.sueldoBase / div).toFixed(2)) : p.valorDiaUSD,
                            }));
                          }}
                          options={[
                            { value: 'Semanal', label: 'Semanal' },
                            { value: 'Quincenal', label: 'Quincenal' },
                            { value: 'Mensual', label: 'Mensual' },
                          ]}
                          allowClear={false}
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">Sueldo ($ USD)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={formTab.sueldoBase || ''}
                          onChange={(e) => {
                            const val = Number(e.target.value) || 0;
                            const div = divisorPorFrecuencia(formTab.frecuenciaPago);
                            setFormTab((p) => ({
                              ...p,
                              sueldoBase: val,
                              valorDiaUSD: Number((val / div).toFixed(2)),
                            }));
                          }}
                          placeholder="0.00"
                          className="form-input w-full h-10 font-mono font-extrabold text-emerald-700 rounded-lg"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">Valor Día ($)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={formTab.valorDiaUSD || ''}
                          onChange={(e) => setFormTab({ ...formTab, valorDiaUSD: Number(e.target.value) || 0 })}
                          placeholder="0.00"
                          className="form-input w-full h-10 font-mono font-bold text-slate-900 rounded-lg"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* BLOQUE POR VIAJES (RUTA Y COMPAÑÍA) */}
                {usaViajesModal && (
                  <div className="bg-amber-50/50 border border-amber-200 rounded-xl p-3.5 space-y-3">
                    <div className="text-xs font-extrabold text-amber-900">Tarifas por Viaje (Choferes)</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Viaje de Ruta ($ USD)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={formTab.tarifaViajeRutaUSD || ''}
                          onChange={(e) => setFormTab({ ...formTab, tarifaViajeRutaUSD: Number(e.target.value) || 0 })}
                          placeholder="Ej: 15.00"
                          className="form-input w-full h-10 font-mono font-extrabold text-sky-700 rounded-lg"
                        />
                        <span className="text-[10.5px] text-slate-500">Por cada ruta de recolección</span>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Viaje a Compañía ($ USD)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={formTab.tarifaViajeCompaniaUSD || ''}
                          onChange={(e) => setFormTab({ ...formTab, tarifaViajeCompaniaUSD: Number(e.target.value) || 0 })}
                          placeholder="Ej: 25.00"
                          className="form-input w-full h-10 font-mono font-extrabold text-amber-700 rounded-lg"
                        />
                        <span className="text-[10.5px] text-slate-500">Por cada viaje/entrega a planta</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 rounded-b-2xl flex justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setModalConfigAbierto(false)}
                  className="h-9 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={guardarTabMutation.isPending}
                  className="h-9 px-5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 border-0 cursor-pointer disabled:opacity-60"
                >
                  <i className="fa-solid fa-floppy-disk"></i>
                  {guardarTabMutation.isPending ? 'Guardando...' : 'Guardar Sueldo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL PAGO RÁPIDO DESDE TABULADOR (CON VIAJES DE SEMANA + DESCUENTO DE ADELANTOS) */}
      {usuarioPagar && (
        <div className="fixed inset-0 z-[1050] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div
            className={`w-full ${
              esChoferConViajesPago ? 'max-w-[660px]' : 'max-w-[520px]'
            } bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col`}
          >
            <div className="bg-gradient-to-r from-emerald-950 to-slate-900 px-5 py-4 text-white flex items-center justify-between rounded-t-2xl shrink-0">
              <div>
                <h3 className="m-0 text-base font-extrabold text-white">Pagar Nómina · {usuarioPagar.nombreCompleto}</h3>
                <p className="m-0 text-xs text-emerald-200/90">
                  {usuarioPagar.esquemaPago === 'POR_VIAJES'
                    ? 'Pago por viajes de semana operativa'
                    : usuarioPagar.esquemaPago === 'MIXTO'
                    ? `Mixto (${usuarioPagar.frecuenciaPago || 'Semanal'} + Viajes)`
                    : `Frecuencia ${usuarioPagar.frecuenciaPago || 'Semanal'}`}
                  {usuarioPagar.adelantoPendienteTotalUSD > 0
                    ? ` · Deuda adelantos: $${usuarioPagar.adelantoPendienteTotalUSD.toFixed(2)}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUsuarioPagar(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white border-0 flex items-center justify-center text-base cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (formPago.montoBrutoUSD <= 0) {
                  toast.error('El monto bruto debe ser mayor a 0');
                  return;
                }
                const descAdelanto = descuentoAdelantosModalUSD;
                const descFinal =
                  descAdelanto > 0
                    ? `${formPago.descripcion}${formPago.descripcion ? ' | ' : ''}Descuento adelantos: -$${descAdelanto.toFixed(2)}`
                    : formPago.descripcion;

                pagarRapidoMutation.mutate({
                  usuarioId: usuarioPagar.usuarioId,
                  cicloId: cicloPagoId ? Number(cicloPagoId) : undefined,
                  fecha: formPago.fecha,
                  totalBrutoUSD: formPago.montoBrutoUSD,
                  totalAdelantosUSD: descAdelanto,
                  totalNetoUSD: netoPagarModalUSD,
                  tipoBeneficiario: usuarioPagar.rol || 'CHOFER',
                  referenciaBancaria: formPago.referenciaBancaria,
                  descripcion: descFinal,
                  cuotasAdelantoIds: cuotasSeleccionadas,
                });
              }}
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 overflow-y-auto space-y-3.5">
                {/* DETALLE DE VIAJES DE LA SEMANA OPERATIVA (SOLO POR_VIAJES / MIXTO) */}
                {esChoferConViajesPago && (
                  <div className="bg-amber-50/50 border border-amber-200 rounded-xl p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                          <i className="fa-solid fa-truck-fast text-amber-700"></i>
                          Viajes de la Semana Operativa
                        </div>
                        <div className="text-[11px] text-amber-800/80">
                          Marca/desmarca viajes o personaliza el costo ($) de cada viaje antes de pagar
                        </div>
                      </div>
                      {puedeConfigurar && (
                        <button
                          type="button"
                          onClick={() => setModalTarifasAbierto(true)}
                          className="h-7 px-2.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-50 text-amber-900 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <i className="fa-solid fa-gear"></i> Tarifas por defecto
                        </button>
                      )}
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Semana Operativa *
                      </label>
                      <SearchableSelect
                        value={cicloPagoId}
                        onChange={(val) => setCicloPagoId(val ? Number(val) : '')}
                        options={ciclos.map((c) => ({
                          value: c.id,
                          label: `${c.codigo || `Semana #${c.numeroSemana}`} (${
                            c.fechaInicio ? new Date(c.fechaInicio).toLocaleDateString('es-VE') : ''
                          } - ${c.fechaFin ? new Date(c.fechaFin).toLocaleDateString('es-VE') : ''})${
                            (c.estado || '').toUpperCase() === 'ABIERTO' ? ' · ACTIVA' : ''
                          }`,
                        }))}
                        placeholder="Seleccionar semana operativa..."
                        allowClear={false}
                      />
                    </div>

                    {cargandoViajesSemana ? (
                      <div className="py-5 text-center text-xs text-slate-500 font-semibold">
                        <i className="fa-solid fa-spinner fa-spin mr-1.5"></i> Buscando viajes del chofer en esta semana...
                      </div>
                    ) : viajesEditables.length === 0 ? (
                      <div className="py-4 px-3 bg-white/80 border border-dashed border-amber-300 rounded-lg text-center text-xs text-slate-500">
                        Este chofer no tiene viajes de Ruta ni a Compañías registrados en esta semana operativa.
                      </div>
                    ) : (
                      <div className="border border-amber-200 bg-white rounded-lg divide-y divide-slate-100 max-h-[210px] overflow-y-auto">
                        {viajesEditables.map((v, idx) => (
                          <div
                            key={v.key}
                            className={`flex items-center justify-between gap-2.5 px-3 py-2 text-xs ${
                              v.incluido ? 'bg-white' : 'bg-slate-50 opacity-60'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={v.incluido}
                                onChange={(e) => {
                                  const next = viajesEditables.map((item, i) =>
                                    i === idx ? { ...item, incluido: e.target.checked } : item
                                  );
                                  recalcularDesdeViajes(next);
                                }}
                                className="w-4 h-4 accent-amber-600 cursor-pointer shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span
                                    className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded border ${
                                      v.tipo === 'RUTA'
                                        ? 'bg-sky-50 text-sky-800 border-sky-200'
                                        : 'bg-amber-50 text-amber-800 border-amber-200'
                                    }`}
                                  >
                                    {v.tipo === 'RUTA' ? 'RUTA' : 'COMPAÑÍA'}
                                  </span>
                                  <span className="font-extrabold text-slate-800 truncate">{v.descripcion}</span>
                                </div>
                                <div className="text-[10.5px] text-slate-500 mt-0.5">
                                  {v.fecha ? new Date(v.fecha).toLocaleDateString('es-VE') : ''} ·{' '}
                                  <span className="font-mono">{Number(v.litros || 0).toLocaleString('es-VE')} L</span> ·{' '}
                                  <span className="text-slate-400">{v.origenTarifa}</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <span className="text-[11px] font-bold text-slate-400">$</span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                disabled={!v.incluido}
                                value={v.montoUSD || ''}
                                onChange={(e) => {
                                  const val = Number(e.target.value) || 0;
                                  const next = viajesEditables.map((item, i) =>
                                    i === idx ? { ...item, montoUSD: val } : item
                                  );
                                  recalcularDesdeViajes(next);
                                }}
                                className="form-input w-20 h-8 text-xs font-mono font-extrabold text-right text-emerald-700 rounded-lg"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {viajesEditables.length > 0 && (
                      <div className="flex items-center justify-between text-xs pt-1">
                        <span className="text-slate-600 font-semibold">
                          Seleccionados:{' '}
                          <strong className="text-slate-900">
                            {viajesEditables.filter((v) => v.incluido).length} de {viajesEditables.length} viajes
                          </strong>
                        </span>
                        <span className="font-mono font-extrabold text-amber-900">
                          Subtotal Viajes: $
                          {viajesEditables
                            .filter((v) => v.incluido)
                            .reduce((s, v) => s + Number(v.montoUSD || 0), 0)
                            .toFixed(2)}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Fecha de Pago *</label>
                    <input
                      type="date"
                      value={formPago.fecha}
                      onChange={(e) => setFormPago({ ...formPago, fecha: e.target.value })}
                      className="form-input w-full h-10 rounded-lg"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Sueldo / Monto Bruto ($ USD) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={formPago.montoBrutoUSD || ''}
                      onChange={(e) => setFormPago({ ...formPago, montoBrutoUSD: Number(e.target.value) || 0 })}
                      className="form-input w-full h-10 font-mono font-extrabold text-slate-900 rounded-lg"
                      required
                    />
                  </div>
                </div>

                {/* BLOQUE DE ADELANTOS PENDIENTES */}
                {usuarioPagar.adelantoPendienteTotalUSD > 0 && (
                  <div className="bg-rose-50/70 border border-rose-200 rounded-xl p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-rose-900 flex items-center gap-1.5">
                        <i className="fa-solid fa-hand-holding-dollar text-rose-600"></i>
                        Adelantos Pendientes a Descontar
                      </span>
                      <span className="text-[11px] font-mono font-extrabold text-rose-700">
                        Deuda total: ${usuarioPagar.adelantoPendienteTotalUSD.toFixed(2)}
                      </span>
                    </div>

                    {usuarioPagar.cuotasPendientes && usuarioPagar.cuotasPendientes.length > 0 ? (
                      <div className="space-y-1.5 max-h-[150px] overflow-y-auto pr-1">
                        {usuarioPagar.cuotasPendientes.map((c) => {
                          const checked = cuotasSeleccionadas.includes(c.cuotaId);
                          return (
                            <label
                              key={c.cuotaId}
                              className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                                checked
                                  ? 'bg-white border-rose-400 shadow-2xs'
                                  : 'bg-white/60 border-rose-200/70 hover:bg-white'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setCuotasSeleccionadas((prev) => [...prev, c.cuotaId]);
                                    } else {
                                      setCuotasSeleccionadas((prev) => prev.filter((id) => id !== c.cuotaId));
                                    }
                                  }}
                                  className="w-4 h-4 accent-rose-600 cursor-pointer shrink-0"
                                />
                                <div className="truncate">
                                  <span className="font-extrabold text-slate-800">
                                    Adelanto #{c.adelantoId} · Cuota {c.numeroCuota}
                                  </span>
                                  {c.observacion && (
                                    <span className="text-[11px] text-slate-500 ml-1.5">({c.observacion})</span>
                                  )}
                                </div>
                              </div>
                              <span className="font-mono font-extrabold text-rose-700 shrink-0">
                                -${Number(c.montoCuotaUSD || 0).toFixed(2)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <div>
                        <label className="block text-[11px] font-bold text-rose-800 mb-1">
                          Monto a descontar de adelanto ($ USD)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max={usuarioPagar.adelantoPendienteTotalUSD}
                          value={formPago.descuentoAdelantoManualUSD || ''}
                          onChange={(e) =>
                            setFormPago({ ...formPago, descuentoAdelantoManualUSD: Number(e.target.value) || 0 })
                          }
                          className="form-input w-full h-9 font-mono font-bold text-rose-700 rounded-lg"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* RESUMEN BRUTO - ADELANTOS = NETO */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 grid grid-cols-3 gap-2 text-center">
                  <div>
                    <div className="text-[10px] font-bold text-slate-500 uppercase">Bruto</div>
                    <div className="font-mono font-extrabold text-slate-800 text-sm">
                      ${Number(formPago.montoBrutoUSD || 0).toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold text-rose-600 uppercase">(-) Adelantos</div>
                    <div className="font-mono font-extrabold text-rose-700 text-sm">
                      -${descuentoAdelantosModalUSD.toFixed(2)}
                    </div>
                  </div>
                  <div className="bg-emerald-50 border border-emerald-200 rounded-lg py-1">
                    <div className="text-[10px] font-extrabold text-emerald-700 uppercase">Neto a Pagar</div>
                    <div className="font-mono font-black text-emerald-700 text-sm">
                      ${netoPagarModalUSD.toFixed(2)}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Referencia Bancaria / Efectivo</label>
                  <input
                    type="text"
                    value={formPago.referenciaBancaria}
                    onChange={(e) => setFormPago({ ...formPago, referenciaBancaria: e.target.value })}
                    placeholder="Ej: 123456 o Efectivo"
                    className="form-input w-full h-10 font-mono rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Concepto / Desglose</label>
                  <textarea
                    rows={2}
                    value={formPago.descripcion}
                    onChange={(e) => setFormPago({ ...formPago, descripcion: e.target.value })}
                    className="form-input w-full px-3 py-2 text-xs rounded-lg"
                  />
                </div>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 rounded-b-2xl flex justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setUsuarioPagar(null)}
                  className="h-9 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={pagarRapidoMutation.isPending}
                  className="h-9 px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 border-0 cursor-pointer disabled:opacity-60"
                >
                  <i className="fa-solid fa-check"></i>
                  {pagarRapidoMutation.isPending
                    ? 'Registrando...'
                    : `Confirmar Pago ($${netoPagarModalUSD.toFixed(2)})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL TARIFAS POR DEFECTO DE VIAJES */}
      <TarifasViajesModal open={modalTarifasAbierto} onClose={() => setModalTarifasAbierto(false)} />
    </div>
  );
};

export default TabuladorNominaPage;
