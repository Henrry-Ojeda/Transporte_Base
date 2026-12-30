import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Swal from 'sweetalert2';
import { sistemaApi } from '@/api/sistema.api';
import { finanzasApi } from '@/api/finanzas.api';
import { useAuthStore } from '@/stores/authStore';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { NotificacionesConfigPanel } from './NotificacionesConfigPanel';
import type { CicloSemanalDto, PreliquidacionFincaDto } from '@/types';

export const ConfiguracionPage: React.FC = () => {
  const queryClient = useQueryClient();
  const isSuperAdmin = useAuthStore((state) => state.isSuperAdmin());
  const tieneTolerancia = useAuthStore((state) => state.hasTenantModule('MOD_TOLERANCIA_MERMA'));

  const [toleranciaMerma, setToleranciaMerma] = useState<string>('1.50');
  const [diaCorteSemana, setDiaCorteSemana] = useState<string>('DOMINGO');
  const [maxSemanasAbiertas, setMaxSemanasAbiertas] = useState<string>('3');
  const [alertaCombustibleMin, setAlertaCombustibleMin] = useState<string>('500');
  const [alertaKmSugerido, setAlertaKmSugerido] = useState<string>('500');
  const [balanceIncluirDiferidos, setBalanceIncluirDiferidos] = useState<string>('false');
  const [geminiApiKey, setGeminiApiKey] = useState<string>('');
  const [mostrarGeminiKey, setMostrarGeminiKey] = useState<boolean>(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [subTab, setSubTab] = useState<'parametros' | 'gps' | 'notificaciones' | 'tiposLeche' | 'navegacion' | 'licencia' | 'revertirPagos'>(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'gps' || tabParam === 'notificaciones' || tabParam === 'tiposLeche' || tabParam === 'navegacion' || tabParam === 'licencia' || tabParam === 'revertirPagos') {
      return tabParam;
    }
    return 'parametros';
  });

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'gps' || tabParam === 'notificaciones' || tabParam === 'tiposLeche' || tabParam === 'navegacion' || tabParam === 'licencia' || tabParam === 'revertirPagos' || tabParam === 'parametros') {
      setSubTab(tabParam);
    } else if (!tabParam) {
      setSubTab('parametros');
    }
  }, [searchParams]);

  const cambiarSubTab = (next: 'parametros' | 'gps' | 'notificaciones' | 'tiposLeche' | 'navegacion' | 'licencia' | 'revertirPagos') => {
    setSubTab(next);
    if (next === 'parametros') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ tab: next }, { replace: true });
    }
  };

  // Estado y consultas para Control GPS en Apps Móviles (PWA & Expo)
  const {
    data: politicaGpsData,
    isLoading: loadingPoliticaGps,
    refetch: refetchPoliticaGps,
  } = useQuery({
    queryKey: ['configuracion-gps-politica'],
    queryFn: () => sistemaApi.getPoliticaGpsApps(),
  });

  const gpsObligatorioApps = politicaGpsData?.gpsObligatorioApps ?? true;

  // Política de Verificación IA (Gemini) de Recibos de Finca en Apps Móviles
  const {
    data: politicaOcrReciboData,
    refetch: refetchPoliticaOcrRecibo,
  } = useQuery({
    queryKey: ['configuracion-ocr-recibo-politica'],
    queryFn: () => sistemaApi.getPoliticaOcrRecibo(),
  });

  const ocrReciboIaActivo = politicaOcrReciboData?.ocrReciboIaActivo ?? true;

  const guardarPoliticaOcrReciboMutation = useMutation({
    mutationFn: (nuevoEstado: boolean) => sistemaApi.guardarPoliticaOcrRecibo(nuevoEstado),
    onSuccess: (resp) => {
      queryClient.invalidateQueries({ queryKey: ['configuracion-ocr-recibo-politica'] });
      queryClient.invalidateQueries({ queryKey: ['configuracion-parametros'] });
      Swal.fire({
        icon: 'success',
        title: resp.ocrReciboIaActivo ? 'Verificación IA de Recibos Habilitada' : 'Verificación IA de Recibos Deshabilitada',
        text:
          resp.message ||
          (resp.ocrReciboIaActivo
            ? 'Gemini leerá automáticamente la foto del recibo y alertará discrepancias en Apps y Receptoría.'
            : 'La verificación IA de recibos quedó pausada para esta empresa.'),
        confirmButtonColor: resp.ocrReciboIaActivo ? '#2563eb' : '#475569',
        timer: 2600,
        showConfirmButton: false,
      });
    },
    onError: (err: any) => {
      Swal.fire({
        icon: 'error',
        title: 'Error al actualizar Verificación IA',
        text: err.response?.data?.message || 'No se pudo actualizar la configuración.',
        confirmButtonColor: '#ef4444',
      });
    },
  });

  const guardarPoliticaGpsMutation = useMutation({
    mutationFn: (nuevoEstado: boolean) => sistemaApi.guardarPoliticaGpsApps(nuevoEstado),
    onSuccess: (resp) => {
      queryClient.invalidateQueries({ queryKey: ['configuracion-gps-politica'] });
      queryClient.invalidateQueries({ queryKey: ['configuracion-parametros'] });
      Swal.fire({
        icon: 'success',
        title: resp.gpsObligatorioApps ? 'GPS Obligatorio Habilitado' : 'GPS Obligatorio Deshabilitado',
        text:
          resp.message ||
          (resp.gpsObligatorioApps
            ? 'El GPS es obligatorio en las Apps (PWA y Expo) únicamente para los roles Chofer y Admin.'
            : 'El GPS ya NO es obligatorio y no se solicitará ubicación en las Apps (PWA y Expo).'),
        confirmButtonColor: resp.gpsObligatorioApps ? '#059669' : '#475569',
        timer: 2600,
        showConfirmButton: false,
      });
    },
    onError: (err: any) => {
      Swal.fire({
        icon: 'error',
        title: 'Error al actualizar GPS',
        text: err.response?.data?.message || 'No se pudo actualizar la configuración de GPS.',
        confirmButtonColor: '#ef4444',
      });
    },
  });

  // Estado para Sub-Tab "Revertir Pagos por Semana"
  const [cicloRevertirId, setCicloRevertirId] = useState<number>(0);
  const [fincasRevertirIds, setFincasRevertirIds] = useState<Set<number>>(new Set());
  const [revirtiendoMasivo, setRevirtiendoMasivo] = useState<boolean>(false);
  const [progresoReversion, setProgresoReversion] = useState<{ actual: number; total: number } | null>(null);

  const { data: ciclosLista = [] } = useQuery<CicloSemanalDto[]>({
    queryKey: ['ciclos-semanas-config'],
    queryFn: () => finanzasApi.getCiclos(),
    enabled: subTab === 'revertirPagos',
  });

  const ciclosOptionsRevertir = useMemo(() => {
    return [...ciclosLista]
      .sort((a, b) => (b.id || 0) - (a.id || 0))
      .map((c) => {
        const fIni = c.fechaInicio ? String(c.fechaInicio).split('T')[0] : '';
        const fFin = c.fechaFin ? String(c.fechaFin).split('T')[0] : '';
        const est = String(c.estado || (c as any).Estado || '').toUpperCase();
        return {
          value: c.id,
          label: `Semana #${c.numeroSemana || c.id} (${fIni} al ${fFin})`,
          subLabel: `Estado: ${est || 'N/A'}`,
          badge: est || undefined,
        };
      });
  }, [ciclosLista]);

  useEffect(() => {
    if (subTab !== 'revertirPagos' || cicloRevertirId > 0 || ciclosLista.length === 0) return;
    const activo = ciclosLista.find((c) => {
      const est = String(c.estado || (c as any).Estado || '').toUpperCase();
      return est === 'ABIERTO' || est === 'ACTIVO';
    });
    const fallback = [...ciclosLista].sort((a, b) => (b.id || 0) - (a.id || 0))[0];
    if (activo?.id || fallback?.id) {
      setCicloRevertirId(activo?.id || fallback.id);
    }
  }, [subTab, ciclosLista, cicloRevertirId]);

  const {
    data: preliqRevertir = [],
    isLoading: loadingPreliqRevertir,
    refetch: refetchPreliqRevertir,
  } = useQuery<PreliquidacionFincaDto[]>({
    queryKey: ['preliquidacion-revertir-sistema', cicloRevertirId],
    queryFn: () => finanzasApi.getPreliquidacion(cicloRevertirId),
    enabled: subTab === 'revertirPagos' && cicloRevertirId > 0,
  });

  const fincasPagadasSemana = useMemo(
    () => preliqRevertir.filter((p) => Boolean(p.pagado)),
    [preliqRevertir]
  );

  const columnsRevertir = useMemo<ColumnDef<PreliquidacionFincaDto>[]>(() => {
    const todasMarcadas =
      fincasPagadasSemana.length > 0 &&
      fincasPagadasSemana.every((f) => fincasRevertirIds.has(Number(f.fincaId)));

    return [
      {
        header: (
          <input
            type="checkbox"
            checked={todasMarcadas}
            onChange={(e) => {
              if (e.target.checked) {
                setFincasRevertirIds(new Set(fincasPagadasSemana.map((f) => Number(f.fincaId))));
              } else {
                setFincasRevertirIds(new Set());
              }
            }}
            style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#dc2626' }}
            title="Marcar o desmarcar todas"
          />
        ),
        width: '44px',
        cell: (f) => {
          const fId = Number(f.fincaId);
          const checked = fincasRevertirIds.has(fId);
          return (
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => {
                setFincasRevertirIds((prev) => {
                  const next = new Set(prev);
                  if (e.target.checked) next.add(fId);
                  else next.delete(fId);
                  return next;
                });
              }}
              style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#dc2626' }}
            />
          );
        },
      },
      {
        header: 'Finca / Productor',
        accessorKey: 'fincaNombre',
        sortable: true,
        cell: (f) => (
          <div>
            <div style={{ fontWeight: 800, color: '#0f172a' }}>{f.fincaNombre}</div>
            <div style={{ fontSize: '11px', color: '#64748b' }}>
              {f.propietarioNombre || 'Sin productor'} {f.bancoNombre ? `• ${f.bancoNombre}` : ''}
            </div>
          </div>
        ),
      },
      {
        header: 'Litros',
        accessorKey: 'totalLitros',
        sortable: true,
        className: 'text-right',
        cell: (f) => (
          <span style={{ fontWeight: 700, color: '#0369a1' }}>
            {Number(f.totalLitros || 0).toLocaleString('es-VE')} L
          </span>
        ),
      },
      {
        header: 'Total Neto USD',
        accessorKey: 'totalNetoUSD',
        sortable: true,
        className: 'text-right',
        cell: (f) => (
          <span style={{ fontWeight: 800, color: '#059669' }}>
            ${Number(f.totalNetoUSD || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        ),
      },
      {
        header: 'Monto Bs / Tasa',
        accessorKey: 'totalNetoBs',
        sortable: true,
        className: 'text-right',
        cell: (f) => (
          <div>
            <div style={{ fontWeight: 700, color: '#334155' }}>
              Bs. {Number(f.totalNetoBs || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <div style={{ fontSize: '10.5px', color: '#64748b' }}>
              Tasa: {Number(f.tasaBCV || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
            </div>
          </div>
        ),
      },
      {
        header: 'Fecha Pago',
        accessorKey: 'fechaPago',
        sortable: true,
        cell: (f) => (
          <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#475569' }}>
            {f.fechaPago ? new Date(f.fechaPago).toLocaleDateString('es-VE') : 'N/A'}
          </span>
        ),
      },
      {
        header: 'Acción',
        className: 'text-right',
        cell: (f) => (
          <button
            type="button"
            disabled={revirtiendoMasivo}
            onClick={() => handleRevertirSeleccionadas([Number(f.fincaId)])}
            style={{
              padding: '5px 10px',
              borderRadius: '7px',
              border: '1px solid #fecaca',
              background: '#fef2f2',
              color: '#dc2626',
              fontWeight: 800,
              fontSize: '11px',
              cursor: revirtiendoMasivo ? 'not-allowed' : 'pointer',
            }}
          >
            <i className="fa-solid fa-rotate-left" style={{ marginRight: '4px' }}></i>
            Revertir
          </button>
        ),
      },
    ];
  }, [fincasPagadasSemana, fincasRevertirIds, revirtiendoMasivo]);

  // Limpiar selección al cambiar de semana
  useEffect(() => {
    setFincasRevertirIds(new Set());
  }, [cicloRevertirId]);

  const handleRevertirSeleccionadas = async (idsARevertir?: number[]) => {
    const targetIds = idsARevertir && idsARevertir.length > 0 ? idsARevertir : Array.from(fincasRevertirIds);
    if (!cicloRevertirId || targetIds.length === 0) {
      Swal.fire('Atención', 'Selecciona al menos una finca pagada para revertir.', 'warning');
      return;
    }

    const fincasTarget = preliqRevertir.filter((p) => targetIds.includes(Number(p.fincaId)));
    const sumaUSD = fincasTarget.reduce((acc, f) => acc + Number(f.totalNetoUSD || 0), 0);
    const sumaBs = fincasTarget.reduce((acc, f) => acc + Number(f.totalNetoBs || 0), 0);

    const { isConfirmed } = await Swal.fire({
      title: `¿Revertir ${targetIds.length} pago(s)?`,
      html: `
        <div style="text-align:left; font-size:13px; color:#334155;">
          <p style="margin-bottom:8px;">Se anulará el estado <strong>PAGADO</strong> de <strong>${targetIds.length} finca(s)</strong> en esta semana y volverán a <strong>PENDIENTE POR PAGAR</strong>.</p>
          <div style="background:#fef2f2; border:1px solid #fecaca; border-radius:8px; padding:10px 12px; color:#991b1b; font-weight:700;">
            <div>Total USD a revertir: $${sumaUSD.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            <div>Total Bs a revertir: Bs. ${sumaBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
          </div>
          <p style="margin-top:8px; font-size:12px; color:#64748b;">Las cuotas de adelantos cobradas en esta semana también se restaurarán a PENDIENTE.</p>
        </div>
      `,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: `Sí, Revertir (${targetIds.length})`,
      cancelButtonText: 'Cancelar',
      confirmButtonColor: '#dc2626',
      cancelButtonColor: '#64748b',
    });

    if (!isConfirmed) return;

    setRevirtiendoMasivo(true);
    setProgresoReversion({ actual: 0, total: targetIds.length });
    let exitosos = 0;
    let fallidos = 0;

    try {
      const BATCH_SIZE = 5;
      for (let i = 0; i < targetIds.length; i += BATCH_SIZE) {
        const lote = targetIds.slice(i, i + BATCH_SIZE);
        const results = await Promise.allSettled(
          lote.map((fincaId) =>
            finanzasApi.revertirPagoPreliquidacion({
              fincaId,
              cicloId: cicloRevertirId,
              observacion: 'Reversión masiva desde Sistema > Configuración',
            })
          )
        );
        results.forEach((r) => {
          if (r.status === 'fulfilled') exitosos++;
          else fallidos++;
        });
        setProgresoReversion({ actual: Math.min(i + lote.length, targetIds.length), total: targetIds.length });
      }

      setFincasRevertirIds(new Set());
      await queryClient.invalidateQueries({ queryKey: ['preliquidacion'] });
      await queryClient.invalidateQueries({ queryKey: ['preliquidacion-revertir-sistema'] });
      await queryClient.invalidateQueries({ queryKey: ['historial-pagos'] });
      await queryClient.invalidateQueries({ queryKey: ['reporte-dinamico'] });
      await refetchPreliqRevertir();

      Swal.fire({
        icon: fallidos === 0 ? 'success' : 'warning',
        title: fallidos === 0 ? 'Pagos Revertidos' : 'Reversión Completada con Avisos',
        text:
          fallidos === 0
            ? `Se revirtieron ${exitosos} finca(s) exitosamente. Ya aparecen como PENDIENTE en Pre-Liquidación.`
            : `Revertidas: ${exitosos} • Con error: ${fallidos}.`,
        confirmButtonColor: '#059669',
      });
    } finally {
      setRevirtiendoMasivo(false);
      setProgresoReversion(null);
    }
  };

  // Consulta de parámetros
  const { data: parametros = [], isLoading, refetch } = useQuery<any[]>({
    queryKey: ['configuracion-parametros'],
    queryFn: () => sistemaApi.getConfiguracion(),
  });

  // Consulta de tipos de leche
  const { data: tiposLeche = [], isLoading: loadingTiposLeche, refetch: refetchTipos } = useQuery<any[]>({
    queryKey: ['configuracion-tipos-leche'],
    queryFn: () => sistemaApi.getTiposLeche(),
    enabled: subTab === 'tiposLeche',
  });

  // Consulta de módulos de navegación
  const { data: modulosAdmin = [], isLoading: loadingModulos, refetch: refetchModulos } = useQuery<any[]>({
    queryKey: ['configuracion-modulos-admin'],
    queryFn: () => sistemaApi.getModulosAdmin(),
    enabled: subTab === 'navegacion',
  });

  // Consulta de información de empresa y licencia
  const { data: empresaConfig, refetch: refetchEmpresa } = useQuery<any>({
    queryKey: ['empresa-config'],
    queryFn: () => sistemaApi.getEmpresaConfig(),
  });

  // Consulta de consumo del plan SaaS contratado (Usuarios, Camiones, Plan)
  const { data: planConsumo, refetch: refetchPlanConsumo } = useQuery({
    queryKey: ['plan-consumo-saas'],
    queryFn: () => sistemaApi.getPlanConsumo(),
  });

  const estadoLicencia = useMemo(() => {
    const raw = empresaConfig?.fechaVencimientoLicencia;
    if (!raw) {
      return { label: 'SIN FECHA CONFIGURADA', fechaFormateada: 'Sin fecha configurada', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1', dot: '#94a3b8' };
    }
    const isoMatch = String(raw).match(/^(\d{4})-(\d{2})-(\d{2})/);
    const venc = isoMatch
      ? new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
      : new Date(raw);
    if (isNaN(venc.getTime())) {
      return { label: 'FECHA INVÁLIDA', fechaFormateada: 'Fecha inválida', bg: '#fef2f2', color: '#b91c1c', border: '#fecaca', dot: '#ef4444' };
    }
    const fechaFormateada = venc.toLocaleDateString('es-VE', { year: 'numeric', month: 'long', day: 'numeric' });
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    venc.setHours(0, 0, 0, 0);
    const dias = Math.ceil((venc.getTime() - hoy.getTime()) / (1000 * 60 * 60 * 24));
    if (dias < 0) {
      return { label: `LICENCIA VENCIDA (${Math.abs(dias)} d)`, fechaFormateada, bg: '#fef2f2', color: '#b91c1c', border: '#fecaca', dot: '#ef4444' };
    }
    if (dias <= 15) {
      return { label: `POR VENCER · ${dias} DÍA(S)`, fechaFormateada, bg: '#fffbeb', color: '#b45309', border: '#fde68a', dot: '#f59e0b' };
    }
    return { label: `VIGENTE · ${dias} DÍAS`, fechaFormateada, bg: '#ecfdf5', color: '#059669', border: '#a7f3d0', dot: '#10b981' };
  }, [empresaConfig?.fechaVencimientoLicencia]);

  // Cargar valores iniciales desde la base de datos
  useEffect(() => {
    if (parametros.length > 0) {
      const getVal = (clave: string, defaultVal: string) => {
        const item = parametros.find((p: any) => (p.clave || p.Clave) === clave);
        return item ? String(item.valor || item.Valor) : defaultVal;
      };

      setToleranciaMerma(getVal('TOLERANCIA_MERMA_PCT', '1.50'));
      setDiaCorteSemana(getVal('DIA_CORTE_SEMANA', 'DOMINGO'));
      setMaxSemanasAbiertas(getVal('MAX_SEMANAS_ABIERTAS', '3'));
      setAlertaCombustibleMin(getVal('ALERTA_COMBUSTIBLE_MIN_LITROS', '500'));
      setAlertaKmSugerido(getVal('ALERTA_MANTENIMIENTO_KM', '500'));
      setBalanceIncluirDiferidos(getVal('BALANCE_INCLUIR_DIFERIDOS', 'false'));
      setGeminiApiKey(getVal('GEMINI_API_KEY', ''));
    }
  }, [parametros]);

  // Mutación para guardar parámetros
  const guardarMutation = useMutation({
    mutationFn: async () => {
      if (tieneTolerancia) {
        await sistemaApi.guardarParametro('TOLERANCIA_MERMA_PCT', toleranciaMerma);
      }
      await sistemaApi.guardarParametro('DIA_CORTE_SEMANA', diaCorteSemana);
      await sistemaApi.guardarParametro('MAX_SEMANAS_ABIERTAS', maxSemanasAbiertas);
      await sistemaApi.guardarParametro('ALERTA_COMBUSTIBLE_MIN_LITROS', alertaCombustibleMin);
      await sistemaApi.guardarParametro('ALERTA_MANTENIMIENTO_KM', alertaKmSugerido);
      await sistemaApi.guardarParametro('BALANCE_INCLUIR_DIFERIDOS', balanceIncluirDiferidos);
      await sistemaApi.guardarParametro('GEMINI_API_KEY', geminiApiKey.trim());
    },
    onSuccess: () => {
      Swal.fire({
        icon: 'success',
        title: 'Parámetros Actualizados',
        text: 'Se han guardado las reglas de negocio y semáforo operativo.',
        confirmButtonColor: '#7c3aed',
        timer: 2000,
        showConfirmButton: false,
      });
      queryClient.invalidateQueries({ queryKey: ['configuracion-parametros'] });
    },
    onError: (err: any) => {
      Swal.fire({
        icon: 'error',
        title: 'Error al Guardar',
        text: err.response?.data?.message || 'No se pudieron actualizar los parámetros.',
        confirmButtonColor: '#ef4444',
      });
    },
  });

  // Mutación para activar/desactivar tipo de leche
  const toggleTipoMutation = useMutation({
    mutationFn: ({ id, activo }: { id: number; activo: boolean }) =>
      sistemaApi.toggleTipoLeche(id, activo),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['configuracion-tipos-leche'] });
    },
  });

  // Mutación para activar/desactivar módulo de menú
  const toggleModuloMutation = useMutation({
    mutationFn: ({ id, activo }: { id: number; activo: boolean }) =>
      sistemaApi.toggleModulo(id, activo),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['configuracion-modulos-admin'] });
    },
  });

  return (
    <div>
      {/* VISTA HEADER */}
      <div className="view-header" style={{ marginBottom: '20px' }}>
        <div>
          <h1 className="view-title" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <i className="fa-solid fa-sliders" style={{ color: '#a855f7' }}></i>
            Parametrización & Configuración Global
          </h1>
          <p className="view-subtitle">
            Gestión en caliente de parámetros de negocio, catálogo de tipos de leche y activación dinámica de módulos
          </p>
        </div>

        <div className="view-actions" style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              refetch();
              if (subTab === 'gps') {
                refetchPoliticaGps();
                refetchPoliticaOcrRecibo();
              }
              if (subTab === 'tiposLeche') refetchTipos();
              if (subTab === 'navegacion') refetchModulos();
              if (subTab === 'licencia') {
                refetchEmpresa();
                refetchPlanConsumo();
              }
              if (subTab === 'revertirPagos') refetchPreliqRevertir();
            }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 600 }}
          >
            <i className="fa-solid fa-arrows-rotate"></i> Recargar
          </button>
          {subTab === 'parametros' && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => guardarMutation.mutate()}
              disabled={guardarMutation.isPending}
              style={{
                background: 'linear-gradient(135deg, #7c3aed, #9333ea)',
                border: 'none',
                color: '#ffffff',
                fontWeight: 700,
                boxShadow: '0 4px 12px rgba(147, 51, 234, 0.3)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <i className="fa-solid fa-floppy-disk"></i>
              {guardarMutation.isPending ? 'Guardando...' : 'Guardar Parámetros'}
            </button>
          )}
        </div>
      </div>

      {/* BARRA DE PESTAÑAS / SUBMÓDULOS */}
      <div
        className="filter-pills-bar"
        style={{
          marginBottom: '20px',
          background: '#f8fafc',
          border: '1.5px solid #e2e8f0',
          padding: '6px',
          borderRadius: '12px',
          display: 'inline-flex',
          gap: '6px',
          flexWrap: 'wrap',
        }}
      >
        <button
          type="button"
          onClick={() => cambiarSubTab('parametros')}
          className={`filter-pill ${subTab === 'parametros' ? 'active' : ''}`}
          style={{
            borderRadius: '8px',
            fontWeight: 700,
            padding: '8px 16px',
            fontSize: '13px',
            border: 'none',
            background: subTab === 'parametros' ? '#7c3aed' : 'transparent',
            color: subTab === 'parametros' ? '#ffffff' : '#475569',
            cursor: 'pointer',
          }}
        >
          <i className="fa-solid fa-gears" style={{ marginRight: '6px' }}></i> Parámetros de Negocio
        </button>
        <button
          type="button"
          onClick={() => cambiarSubTab('gps')}
          className={`filter-pill ${subTab === 'gps' ? 'active' : ''}`}
          style={{
            borderRadius: '8px',
            fontWeight: 700,
            padding: '8px 16px',
            fontSize: '13px',
            border: 'none',
            background: subTab === 'gps' ? '#059669' : 'transparent',
            color: subTab === 'gps' ? '#ffffff' : '#047857',
            cursor: 'pointer',
          }}
        >
          <i className="fa-solid fa-satellite-dish" style={{ marginRight: '6px' }}></i> Control GPS (Apps)
        </button>
        <button
          type="button"
          onClick={() => cambiarSubTab('notificaciones')}
          className={`filter-pill ${subTab === 'notificaciones' ? 'active' : ''}`}
          style={{
            borderRadius: '8px',
            fontWeight: 700,
            padding: '8px 16px',
            fontSize: '13px',
            border: 'none',
            background: subTab === 'notificaciones' ? '#d97706' : 'transparent',
            color: subTab === 'notificaciones' ? '#ffffff' : '#b45309',
            cursor: 'pointer',
          }}
        >
          <i className="fa-solid fa-bell" style={{ marginRight: '6px' }}></i> Notificaciones
        </button>
        <button
          type="button"
          onClick={() => cambiarSubTab('tiposLeche')}
          className={`filter-pill ${subTab === 'tiposLeche' ? 'active' : ''}`}
          style={{
            borderRadius: '8px',
            fontWeight: 700,
            padding: '8px 16px',
            fontSize: '13px',
            border: 'none',
            background: subTab === 'tiposLeche' ? '#0284c7' : 'transparent',
            color: subTab === 'tiposLeche' ? '#ffffff' : '#475569',
            cursor: 'pointer',
          }}
        >
          <i className="fa-solid fa-bottle-droplet" style={{ marginRight: '6px' }}></i> Tipos de Leche (Vaca & Búfala)
        </button>
        <button
          type="button"
          onClick={() => cambiarSubTab('navegacion')}
          className={`filter-pill ${subTab === 'navegacion' ? 'active' : ''}`}
          style={{
            borderRadius: '8px',
            fontWeight: 700,
            padding: '8px 16px',
            fontSize: '13px',
            border: 'none',
            background: subTab === 'navegacion' ? '#059669' : 'transparent',
            color: subTab === 'navegacion' ? '#ffffff' : '#475569',
            cursor: 'pointer',
          }}
        >
          <i className="fa-solid fa-folder-tree" style={{ marginRight: '6px' }}></i> Módulos de Navegación
        </button>
        <button
          type="button"
          onClick={() => cambiarSubTab('licencia')}
          className={`filter-pill ${subTab === 'licencia' ? 'active' : ''}`}
          style={{
            borderRadius: '8px',
            fontWeight: 700,
            padding: '8px 16px',
            fontSize: '13px',
            border: 'none',
            background: subTab === 'licencia' ? '#4f46e5' : 'transparent',
            color: subTab === 'licencia' ? '#ffffff' : '#475569',
            cursor: 'pointer',
          }}
        >
          <i className="fa-solid fa-certificate" style={{ marginRight: '6px' }}></i> Licencia & Suscripción
        </button>
        <button
          type="button"
          onClick={() => cambiarSubTab('revertirPagos')}
          className={`filter-pill ${subTab === 'revertirPagos' ? 'active' : ''}`}
          style={{
            borderRadius: '8px',
            fontWeight: 700,
            padding: '8px 16px',
            fontSize: '13px',
            border: 'none',
            background: subTab === 'revertirPagos' ? '#dc2626' : 'transparent',
            color: subTab === 'revertirPagos' ? '#ffffff' : '#b91c1c',
            cursor: 'pointer',
          }}
        >
          <i className="fa-solid fa-rotate-left" style={{ marginRight: '6px' }}></i> Revertir Pagos por Semana
        </button>
      </div>

      {/* SUB-TAB 1: PARÁMETROS DE NEGOCIO */}
      {subTab === 'parametros' && (
        <>
          {/* TARJETA ESPECIAL: SEMÁFORO DE TOLERANCIA DE MERMA (solo si MOD_TOLERANCIA_MERMA está activo) */}
          {tieneTolerancia && (
          <div
            style={{
              background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
              borderRadius: '14px',
              padding: '20px 24px',
              marginBottom: '22px',
              color: '#ffffff',
              border: '1.5px solid #334155',
              boxShadow: '0 10px 25px rgba(15,23,42,0.25)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px', maxWidth: '620px' }}>
                <div
                  style={{
                    width: '46px',
                    height: '46px',
                    borderRadius: '12px',
                    background: 'rgba(245, 158, 11, 0.2)',
                    border: '1.5px solid rgba(245, 158, 11, 0.4)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '22px',
                    color: '#f59e0b',
                    flexShrink: 0,
                  }}
                >
                  <i className="fa-solid fa-traffic-light"></i>
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: '#ffffff', letterSpacing: '-0.2px' }}>
                    Semáforo Operativo de Tolerancia de Merma
                  </h3>
                  <p style={{ margin: '4px 0 0 0', fontSize: '12.5px', color: '#cbd5e1', lineHeight: 1.4 }}>
                    Define el porcentaje máximo de pérdida permitido en las rutas. Los tickets se colorean automáticamente en el sistema:
                  </p>
                  <div style={{ display: 'flex', gap: '14px', marginTop: '8px', flexWrap: 'wrap', fontSize: '11.5px', fontWeight: 700 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: '#34d399' }}>
                      <i className="fa-solid fa-circle" style={{ fontSize: '8px' }}></i> Verde: Sin merma o ganancia (0.00%)
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: '#fbbf24' }}>
                      <i className="fa-solid fa-circle" style={{ fontSize: '8px' }}></i> Amarillo: Faltante &le; Tolerancia
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: '#f87171' }}>
                      <i className="fa-solid fa-circle" style={{ fontSize: '8px' }}></i> Rojo: Alerta / Faltante &gt; Tolerancia
                    </span>
                  </div>
                </div>
              </div>

              <div
                style={{
                  background: 'rgba(255,255,255,0.06)',
                  padding: '14px 18px',
                  borderRadius: '12px',
                  border: '1px solid rgba(255,255,255,0.12)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                }}
              >
                <div>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '4px' }}>
                    Tolerancia Permitida (%)
                  </label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      max="25"
                      value={toleranciaMerma}
                      onChange={(e) => setToleranciaMerma(e.target.value)}
                      style={{
                        width: '95px',
                        height: '38px',
                        textAlign: 'center',
                        fontSize: '17px',
                        fontWeight: 900,
                        background: '#0f172a',
                        color: '#38bdf8',
                        border: '1.5px solid #0284c7',
                        borderRadius: '8px',
                        outline: 'none',
                      }}
                    />
                    <span style={{ fontSize: '18px', fontWeight: 800, color: '#38bdf8' }}>%</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          )}

          {/* FORMULARIO DE PARÁMETROS GLOBALES */}
          <div className="content-card" style={{ padding: '24px', background: '#ffffff', borderRadius: '16px', border: '1px solid #e2e8f0' }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: '16px', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <i className="fa-solid fa-gears" style={{ color: '#7c3aed' }}></i> Reglas de Negocio & Parámetros Operativos
            </h3>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  Día de Cierre de Ciclo Semanal
                </label>
                <SearchableSelect
                  value={diaCorteSemana}
                  onChange={(val) => setDiaCorteSemana(String(val || 'DOMINGO'))}
                  options={[
                    { value: 'DOMINGO', label: 'Domingo (Corte Oficial Tradicional)' },
                    { value: 'LUNES', label: 'Lunes' },
                    { value: 'SABADO', label: 'Sábado' },
                  ]}
                  placeholder="Seleccionar día..."
                />
                <small style={{ color: '#64748b', fontSize: '11px', marginTop: '4px', display: 'block' }}>
                  Día utilizado como límite de agrupación en nóminas y conciliaciones.
                </small>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  Límite de Semanas Operativas Abiertas Simultáneamente
                </label>
                <SearchableSelect
                  value={maxSemanasAbiertas}
                  onChange={(val) => setMaxSemanasAbiertas(String(val ?? '3'))}
                  options={[
                    { value: '1', label: '1 semana abierta (estricto)' },
                    { value: '2', label: '2 semanas abiertas' },
                    { value: '3', label: '3 semanas abiertas (Recomendado)' },
                    { value: '4', label: '4 semanas abiertas' },
                    { value: '5', label: '5 semanas abiertas' },
                    { value: '6', label: '6 semanas abiertas' },
                    { value: '10', label: '10 semanas abiertas' },
                    { value: '0', label: '∞ Sin límite (Ilimitado)' },
                  ]}
                  placeholder="Seleccionar límite..."
                />
                <small style={{ color: '#64748b', fontSize: '11px', marginTop: '4px', display: 'block' }}>
                  Cantidad máxima de semanas que pueden permanecer abiertas al mismo tiempo (0 = sin límite).
                </small>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  Litros Diferidos en Balance de Silos
                </label>
                <SearchableSelect
                  value={balanceIncluirDiferidos}
                  onChange={(val) => setBalanceIncluirDiferidos(String(val || 'false'))}
                  options={[
                    { value: 'false', label: 'No sumar diferidos (solo volumen neto del ciclo)' },
                    { value: 'true', label: 'Sí sumar diferidos (volumen físico total)' },
                  ]}
                  placeholder="Seleccionar..."
                />
                <small style={{ color: '#64748b', fontSize: '11px', marginTop: '4px', display: 'block' }}>
                  Define si los litros diferidos al siguiente ciclo se suman o se excluyen del Balance General de Silos.
                </small>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  Alerta Combustible Crítico (Litros en Tanque)
                </label>
                <input
                  type="number"
                  value={alertaCombustibleMin}
                  onChange={(e) => setAlertaCombustibleMin(e.target.value)}
                  className="form-input"
                  style={{ width: '100%', height: '40px', fontWeight: 700, borderRadius: '8px' }}
                />
                <small style={{ color: '#64748b', fontSize: '11px', marginTop: '4px', display: 'block' }}>
                  Se muestra una advertencia en el módulo de combustible si el stock baja de esta cifra.
                </small>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                  Alerta Preventiva Odómetro Mantenimiento (Km)
                </label>
                <input
                  type="number"
                  value={alertaKmSugerido}
                  onChange={(e) => setAlertaKmSugerido(e.target.value)}
                  className="form-input"
                  style={{ width: '100%', height: '40px', fontWeight: 700, borderRadius: '8px' }}
                />
                <small style={{ color: '#64748b', fontSize: '11px', marginTop: '4px', display: 'block' }}>
                  Kilometraje de anticipación para notificar cambios de aceite y filtros.
                </small>
              </div>
            </div>
          </div>

          {/* TARJETA INTELIGENCIA ARTIFICIAL: GEMINI_API_KEY PERSONALIZADA POR SISTEMA */}
          <div className="content-card" style={{ padding: '24px', background: '#ffffff', borderRadius: '16px', border: '1px solid #e2e8f0', marginTop: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '38px',
                    height: '38px',
                    borderRadius: '10px',
                    background: 'linear-gradient(135deg, #eff6ff 0%, #dbeafe 100%)',
                    border: '1px solid #bfdbfe',
                    color: '#2563eb',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '16px',
                  }}
                >
                  <i className="fa-solid fa-brain"></i>
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: 800, color: '#0f172a' }}>
                    Inteligencia Artificial — Clave API de Gemini (Por Empresa)
                  </h3>
                  <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: '#64748b' }}>
                    Cada sistema utiliza su propia clave de Google AI Studio para el Asistente Virtual y OCR de planillas / Lactoscan.
                  </p>
                </div>
              </div>

              <span
                style={{
                  padding: '4px 11px',
                  borderRadius: '999px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  background: geminiApiKey.trim() ? '#ecfdf5' : '#fffbeb',
                  color: geminiApiKey.trim() ? '#059669' : '#b45309',
                  border: `1px solid ${geminiApiKey.trim() ? '#a7f3d0' : '#fde68a'}`,
                }}
              >
                <i className={`fa-solid ${geminiApiKey.trim() ? 'fa-circle-check' : 'fa-triangle-exclamation'}`} style={{ marginRight: '5px' }}></i>
                {geminiApiKey.trim() ? 'Clave configurada' : 'Sin configurar (modo local)'}
              </span>
            </div>

            <div style={{ maxWidth: '620px' }}>
              <label style={{ display: 'block', fontSize: '12.5px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                GEMINI_API_KEY
              </label>
              <div style={{ position: 'relative', display: 'flex', gap: '8px' }}>
                <div style={{ position: 'relative', flex: 1 }}>
                  <input
                    type={mostrarGeminiKey ? 'text' : 'password'}
                    value={geminiApiKey}
                    onChange={(e) => setGeminiApiKey(e.target.value)}
                    className="form-input"
                    placeholder="Pega aquí tu API Key de Gemini (ej: AIzaSy...)"
                    autoComplete="new-password"
                    style={{ width: '100%', height: '42px', paddingRight: '42px', fontFamily: 'monospace', fontWeight: 700, borderRadius: '8px' }}
                  />
                  <button
                    type="button"
                    onClick={() => setMostrarGeminiKey((v) => !v)}
                    title={mostrarGeminiKey ? 'Ocultar clave' : 'Mostrar clave'}
                    style={{
                      position: 'absolute',
                      right: '10px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      color: '#64748b',
                      cursor: 'pointer',
                      padding: '4px',
                    }}
                  >
                    <i className={`fa-solid ${mostrarGeminiKey ? 'fa-eye-slash' : 'fa-eye'}`}></i>
                  </button>
                </div>
              </div>
              <small style={{ color: '#64748b', fontSize: '11.5px', marginTop: '6px', display: 'block' }}>
                Se guarda exclusivamente en la base de datos de esta empresa. Haz clic en <strong>Guardar Parámetros</strong> arriba para aplicar los cambios al instante.
              </small>
            </div>
          </div>
        </>
      )}

      {/* SUB-TAB 2: TIPOS DE LECHE & PRECIOS */}
      {subTab === 'tiposLeche' && (
        <div className="content-card" style={{ padding: '24px', background: '#ffffff', borderRadius: '16px', border: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <i className="fa-solid fa-bottle-droplet" style={{ color: '#0284c7' }}></i> Catálogo de Tipos de Leche
              </h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '12.5px', color: '#64748b' }}>
                Habilita o desactiva tipos de leche en el sistema (Vaca y Búfala)
              </p>
            </div>
          </div>

          {loadingTiposLeche ? (
            <div style={{ padding: '28px', textAlign: 'center', color: '#64748b', fontSize: '13px' }}>
              <i className="fa-solid fa-spinner fa-spin" style={{ marginRight: '8px' }}></i>
              Cargando tipos de leche desde base de datos...
            </div>
          ) : tiposLeche.length === 0 ? (
            <div style={{ padding: '28px', textAlign: 'center', color: '#64748b', background: '#f8fafc', borderRadius: '10px', border: '1px dashed #cbd5e1', fontSize: '13px' }}>
              No hay tipos de leche configurados en la base de datos.
            </div>
          ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0', textAlign: 'left' }}>
                  <th style={{ padding: '12px 16px', fontSize: '12px', fontWeight: 800, color: '#475569' }}>CÓDIGO</th>
                  <th style={{ padding: '12px 16px', fontSize: '12px', fontWeight: 800, color: '#475569' }}>TIPO DE LECHE</th>
                  <th style={{ padding: '12px 16px', fontSize: '12px', fontWeight: 800, color: '#475569' }}>DESCRIPCIÓN</th>
                  <th style={{ padding: '12px 16px', fontSize: '12px', fontWeight: 800, color: '#475569' }}>FACTOR PRECIO</th>
                  <th style={{ padding: '12px 16px', fontSize: '12px', fontWeight: 800, color: '#475569', textAlign: 'center' }}>ESTADO</th>
                </tr>
              </thead>
              <tbody>
                {tiposLeche.map((t: any) => (
                  <tr key={t.id || t.codigo} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '12px 16px', fontWeight: 800, fontFamily: 'monospace', color: '#0284c7' }}>
                      {t.codigo || t.Codigo}
                    </td>
                    <td style={{ padding: '12px 16px', fontWeight: 700, color: '#0f172a' }}>
                      <span style={{ marginRight: '8px' }}>{(t.codigo || t.Codigo) === 'BUFALA' ? '🐃' : '🥛'}</span>
                      {t.nombre || t.Nombre}
                    </td>
                    <td style={{ padding: '12px 16px', color: '#64748b', fontSize: '13px' }}>
                      {t.descripcion || t.Descripcion || '-'}
                    </td>
                    <td style={{ padding: '12px 16px', fontWeight: 800, color: '#059669', fontFamily: 'monospace' }}>
                      {Number(t.factorPrecio || t.FactorPrecio || 1).toFixed(2)}x
                    </td>
                    <td style={{ padding: '12px 16px', textAlign: 'center' }}>
                      {(t.codigo || t.Codigo) === 'BUFALA' && !isSuperAdmin ? (
                        <button
                          type="button"
                          disabled
                          className="badge"
                          style={{
                            cursor: 'not-allowed',
                            border: '1.5px solid #cbd5e1',
                            padding: '6px 12px',
                            borderRadius: '6px',
                            fontWeight: 700,
                            background: '#f1f5f9',
                            color: '#64748b',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                          }}
                          title="El módulo de Búfala está bajo suscripción autorizada por el SuperAdmin."
                        >
                          <i className="fa-solid fa-lock" style={{ fontSize: '10px' }}></i>
                          {t.activo ? '✓ Licenciado' : '✕ Bloqueado'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => toggleTipoMutation.mutate({ id: t.id, activo: !t.activo })}
                          className={`badge ${t.activo ? 'badge-success' : 'badge-danger'}`}
                          style={{
                            cursor: 'pointer',
                            border: 'none',
                            padding: '6px 12px',
                            borderRadius: '6px',
                            fontWeight: 700,
                            background: t.activo ? '#ecfdf5' : '#fef2f2',
                            color: t.activo ? '#059669' : '#dc2626',
                          }}
                        >
                          {t.activo ? '✓ Activo' : '✕ Inactivo'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: MÓDULOS DE NAVEGACIÓN */}
      {subTab === 'navegacion' && (
        <div className="content-card" style={{ padding: '24px', background: '#ffffff', borderRadius: '16px', border: '1px solid #e2e8f0' }}>
          <div style={{ marginBottom: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <i className="fa-solid fa-folder-tree" style={{ color: '#059669' }}></i> Módulos y Navegación del Sistema
              </h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '12.5px', color: '#64748b' }}>
                {isSuperAdmin
                  ? 'Active o desactive los módulos conmutables de la plataforma para este cliente'
                  : 'Visibilidad de los módulos en la barra de menú lateral (Los módulos contratados son gestionados por el SuperAdmin)'}
              </p>
            </div>
            {!isSuperAdmin && (
              <span
                style={{
                  background: '#f8fafc',
                  border: '1px solid #cbd5e1',
                  color: '#475569',
                  padding: '4px 10px',
                  borderRadius: '6px',
                  fontSize: '11px',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                <i className="fa-solid fa-lock text-amber-500"></i> Control Maestro por SuperAdmin
              </span>
            )}
          </div>

          {loadingModulos ? (
            <div style={{ padding: '28px', textAlign: 'center', color: '#64748b', fontSize: '13px' }}>
              <i className="fa-solid fa-spinner fa-spin" style={{ marginRight: '8px' }}></i>
              Cargando módulos de navegación desde base de datos...
            </div>
          ) : modulosAdmin.length === 0 ? (
            <div style={{ padding: '28px', textAlign: 'center', color: '#64748b', background: '#f8fafc', borderRadius: '10px', border: '1px dashed #cbd5e1', fontSize: '13px' }}>
              No hay módulos de navegación registrados en base de datos.
            </div>
          ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '14px' }}>
            {modulosAdmin.map((mod: any) => (
              <div
                key={mod.id || mod.codigo}
                style={{
                  padding: '14px 18px',
                  borderRadius: '12px',
                  border: '1.5px solid #e2e8f0',
                  background: '#f8fafc',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '36px',
                      height: '36px',
                      borderRadius: '8px',
                      background: '#e0f2fe',
                      color: '#0284c7',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '16px',
                    }}
                  >
                    <i className={`fa-solid ${mod.icono || 'fa-folder'}`}></i>
                  </div>
                  <div>
                    <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '13.5px' }}>{mod.nombre || mod.Nombre}</div>
                    <div style={{ fontSize: '11px', color: '#64748b' }}>{mod.ruta || mod.Ruta}</div>
                  </div>
                </div>

                {!isSuperAdmin ? (
                  <button
                    type="button"
                    disabled
                    style={{
                      padding: '6px 12px',
                      borderRadius: '6px',
                      fontWeight: 700,
                      fontSize: '12px',
                      cursor: 'not-allowed',
                      border: '1.5px solid #cbd5e1',
                      background: '#f1f5f9',
                      color: '#64748b',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                    title="Solo el SuperAdmin puede activar o desactivar módulos del sistema."
                  >
                    <i className="fa-solid fa-lock" style={{ fontSize: '10px' }}></i>
                    {mod.activo ? 'Habilitado' : 'Deshabilitado'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => toggleModuloMutation.mutate({ id: mod.id, activo: !mod.activo })}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '6px',
                      fontWeight: 700,
                      fontSize: '12px',
                      cursor: 'pointer',
                      border: 'none',
                      background: mod.activo ? '#ecfdf5' : '#fef2f2',
                      color: mod.activo ? '#059669' : '#dc2626',
                    }}
                  >
                    {mod.activo ? 'Visible' : 'Oculto'}
                  </button>
                )}
              </div>
            ))}
          </div>
          )}
        </div>
      )}

      {/* SUB-TAB 4: LICENCIA & SUSCRIPCIÓN DEL SISTEMA */}
      {subTab === 'licencia' && (
        <div className="content-card" style={{ padding: '28px', background: '#ffffff', borderRadius: '16px', border: '1px solid #e2e8f0', boxShadow: '0 4px 20px rgba(0,0,0,0.04)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '24px' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '20px' }}>📜</span>
                <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#0f172a' }}>
                  Licencia & Estado de Suscripción del Sistema
                </h3>
              </div>
              <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#64748b' }}>
                Control de vigencia operativa, validez de licencia y parámetros de acceso de este cliente
              </p>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span
                style={{
                  background: estadoLicencia.bg,
                  color: estadoLicencia.color,
                  border: `1.5px solid ${estadoLicencia.border}`,
                  padding: '6px 14px',
                  borderRadius: '20px',
                  fontSize: '12px',
                  fontWeight: 800,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: estadoLicencia.dot, display: 'inline-block' }}></span>
                {estadoLicencia.label}
              </span>
            </div>
          </div>

          {/* Grid de Estado */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '18px', marginBottom: '24px' }}>
            {/* Empresa */}
            <div style={{ padding: '18px', borderRadius: '12px', background: '#f8fafc', border: '1.5px solid #e2e8f0' }}>
              <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '6px' }}>
                Empresa Titular
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>
                {empresaConfig?.nombre || empresaConfig?.nombreEmpresa || 'Empresa no configurada'}
              </div>
              <div style={{ fontSize: '12px', color: '#64748b', fontFamily: 'monospace', marginTop: '4px' }}>
                RIF: {empresaConfig?.rif || 'Sin RIF registrado'}
              </div>
            </div>

            {/* Fecha de Vencimiento */}
            <div style={{ padding: '18px', borderRadius: '12px', background: '#f5f3ff', border: '1.5px solid #ddd6fe' }}>
              <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#7c3aed', textTransform: 'uppercase', marginBottom: '6px' }}>
                Fecha de Vencimiento
              </div>
              <div style={{ fontSize: '17px', fontWeight: 800, color: '#5b21b6', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <i className="fa-solid fa-calendar-check" style={{ color: '#7c3aed' }}></i>
                {estadoLicencia.fechaFormateada}
              </div>
              <div style={{ fontSize: '11.5px', color: '#6d28d9', marginTop: '4px' }}>
                Administrada desde SaaS Manager (solo lectura)
              </div>
            </div>

            {/* Nivel de Operador Actual */}
            <div style={{ padding: '18px', borderRadius: '12px', background: isSuperAdmin ? '#fdf4ff' : '#eff6ff', border: `1.5px solid ${isSuperAdmin ? '#f5d0fe' : '#bfdbfe'}` }}>
              <div style={{ fontSize: '11.5px', fontWeight: 700, color: isSuperAdmin ? '#c026d3' : '#1d4ed8', textTransform: 'uppercase', marginBottom: '6px' }}>
                Tu Rol Actual en Sistema
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: isSuperAdmin ? '#86198f' : '#1e40af', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <i className={`fa-solid ${isSuperAdmin ? 'fa-crown text-amber-500' : 'fa-user-shield text-blue-600'}`}></i>
                {isSuperAdmin ? 'Super Administrador (Dueño)' : 'Administrador del Cliente'}
              </div>
              <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '4px' }}>
                Consulta de vigencia sincronizada con SaaS Manager
              </div>
            </div>
          </div>

          {/* Consumo del Plan SaaS Contratado (Usuarios y Camiones) */}
          {planConsumo && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px', marginBottom: '18px' }}>
              <div style={{ padding: '16px', borderRadius: '12px', background: '#f0fdf4', border: '1.5px solid #bbf7d0' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#15803d', textTransform: 'uppercase', marginBottom: '4px' }}>
                  Plan Contratado
                </div>
                <div style={{ fontSize: '15px', fontWeight: 900, color: '#14532d' }}>
                  <i className="fa-solid fa-layer-group" style={{ marginRight: '6px', color: '#16a34a' }}></i>
                  {planConsumo.planNombre || 'ESTÁNDAR'}
                </div>
                <div style={{ fontSize: '11px', color: '#166534', marginTop: '4px' }}>
                  Sincronizado con SaaS Manager
                </div>
              </div>

              {(() => {
                const maxU = planConsumo.maxUsuarios;
                const pctU = maxU && maxU > 0 ? Math.min(100, Math.round((planConsumo.usuariosActivos * 100) / maxU)) : 0;
                const alertaU = maxU && maxU > 0 && pctU >= 90;
                return (
                  <div style={{ padding: '16px', borderRadius: '12px', background: alertaU ? '#fef2f2' : '#eff6ff', border: `1.5px solid ${alertaU ? '#fecaca' : '#bfdbfe'}` }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: alertaU ? '#b91c1c' : '#1d4ed8', textTransform: 'uppercase', marginBottom: '4px' }}>
                      Usuarios Activos
                    </div>
                    <div style={{ fontSize: '18px', fontWeight: 900, color: alertaU ? '#991b1b' : '#1e3a8a' }}>
                      {planConsumo.usuariosActivos} / {maxU && maxU > 0 ? maxU : '∞'}
                    </div>
                    {maxU && maxU > 0 && (
                      <div style={{ marginTop: '8px', height: '6px', borderRadius: '999px', background: '#dbeafe', overflow: 'hidden' }}>
                        <div style={{ width: `${pctU}%`, height: '100%', background: alertaU ? '#dc2626' : '#2563eb' }} />
                      </div>
                    )}
                  </div>
                );
              })()}

              {(() => {
                const maxC = planConsumo.maxCamiones;
                const pctC = maxC && maxC > 0 ? Math.min(100, Math.round((planConsumo.camionesActivos * 100) / maxC)) : 0;
                const alertaC = maxC && maxC > 0 && pctC >= 90;
                return (
                  <div style={{ padding: '16px', borderRadius: '12px', background: alertaC ? '#fef2f2' : '#fffbeb', border: `1.5px solid ${alertaC ? '#fecaca' : '#fde68a'}` }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: alertaC ? '#b91c1c' : '#b45309', textTransform: 'uppercase', marginBottom: '4px' }}>
                      Camiones Activos (Flota)
                    </div>
                    <div style={{ fontSize: '18px', fontWeight: 900, color: alertaC ? '#991b1b' : '#78350f' }}>
                      {planConsumo.camionesActivos} / {maxC && maxC > 0 ? maxC : '∞'}
                    </div>
                    {maxC && maxC > 0 && (
                      <div style={{ marginTop: '8px', height: '6px', borderRadius: '999px', background: '#fef3c7', overflow: 'hidden' }}>
                        <div style={{ width: `${pctC}%`, height: '100%', background: alertaC ? '#dc2626' : '#d97706' }} />
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Aviso Informativo: Gestión exclusiva en SaaS Manager */}
          <div style={{ padding: '16px 20px', borderRadius: '12px', background: '#f8fafc', border: '1.5px solid #cbd5e1', display: 'flex', alignItems: 'center', gap: '12px' }}>
            <i className="fa-solid fa-cloud-arrow-up" style={{ color: '#4f46e5', fontSize: '20px', flexShrink: 0 }}></i>
            <div style={{ fontSize: '12.5px', color: '#334155', lineHeight: 1.5 }}>
              <strong>Gestión Centralizada en SaaS Manager:</strong> La fecha de vencimiento de la licencia y los módulos contratados no se editan desde este sistema; se actualizan exclusivamente desde <strong>SaaS Manager</strong> y se sincronizan automáticamente.
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 5: REVERTIR PAGOS DE FINCAS POR SEMANA */}
      {subTab === 'revertirPagos' && (
        <div
          style={{
            background: '#ffffff',
            borderRadius: '14px',
            border: '1.5px solid #fecaca',
            padding: '20px 24px',
            boxShadow: '0 4px 16px rgba(15, 23, 42, 0.05)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 900, color: '#991b1b', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <i className="fa-solid fa-rotate-left"></i>
                Revertir Pagos de Liquidación por Semana
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: '#64748b' }}>
                Selecciona una semana operativa, marca las fincas (todas o individuales) y revierte su estado de <strong>PAGADO</strong> a <strong>PENDIENTE</strong>.
              </p>
            </div>
            <button
              type="button"
              disabled={revirtiendoMasivo || fincasRevertirIds.size === 0}
              onClick={() => handleRevertirSeleccionadas()}
              style={{
                padding: '10px 18px',
                borderRadius: '10px',
                border: 'none',
                background: fincasRevertirIds.size > 0 ? 'linear-gradient(135deg, #dc2626, #b91c1c)' : '#cbd5e1',
                color: '#ffffff',
                fontWeight: 800,
                fontSize: '13px',
                cursor: fincasRevertirIds.size > 0 && !revirtiendoMasivo ? 'pointer' : 'not-allowed',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                boxShadow: fincasRevertirIds.size > 0 ? '0 4px 12px rgba(220, 38, 38, 0.3)' : 'none',
              }}
            >
              <i className={`fa-solid ${revirtiendoMasivo ? 'fa-spinner fa-spin' : 'fa-rotate-left'}`}></i>
              {revirtiendoMasivo && progresoReversion
                ? `Revirtiendo ${progresoReversion.actual}/${progresoReversion.total}...`
                : `Revertir Seleccionadas (${fincasRevertirIds.size})`}
            </button>
          </div>

          {/* Selector de Semana + Marcar Todas */}
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
            <div style={{ minWidth: '300px', flex: '1 1 320px', maxWidth: '460px' }}>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 800, color: '#334155', marginBottom: '5px', textTransform: 'uppercase' }}>
                Semana Operativa
              </label>
              <SearchableSelect
                options={ciclosOptionsRevertir}
                value={cicloRevertirId || ''}
                onChange={(val) => setCicloRevertirId(Number(val) || 0)}
                placeholder="Buscar semana operativa..."
              />
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                disabled={fincasPagadasSemana.length === 0 || revirtiendoMasivo}
                onClick={() => {
                  const todosMarcados =
                    fincasPagadasSemana.length > 0 &&
                    fincasPagadasSemana.every((f) => fincasRevertirIds.has(Number(f.fincaId)));
                  if (todosMarcados) {
                    setFincasRevertirIds(new Set());
                  } else {
                    setFincasRevertirIds(new Set(fincasPagadasSemana.map((f) => Number(f.fincaId))));
                  }
                }}
                style={{
                  height: '38px',
                  padding: '0 14px',
                  borderRadius: '9px',
                  border: '1.5px solid #cbd5e1',
                  background: '#f8fafc',
                  color: '#0f172a',
                  fontWeight: 800,
                  fontSize: '12px',
                  cursor: fincasPagadasSemana.length > 0 ? 'pointer' : 'not-allowed',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <i
                  className={
                    fincasPagadasSemana.length > 0 && fincasPagadasSemana.every((f) => fincasRevertirIds.has(Number(f.fincaId)))
                      ? 'fa-solid fa-square-check text-rose-600'
                      : 'fa-regular fa-square text-slate-500'
                  }
                ></i>
                {fincasPagadasSemana.length > 0 && fincasPagadasSemana.every((f) => fincasRevertirIds.has(Number(f.fincaId)))
                  ? 'Desmarcar Todas'
                  : `Marcar Todas (${fincasPagadasSemana.length})`}
              </button>
            </div>
          </div>

          {/* Resumen rápido */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', marginBottom: '14px' }}>
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '10px 14px' }}>
              <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>Fincas Pagadas en Semana</div>
              <div style={{ fontSize: '20px', fontWeight: 900, color: '#0f172a' }}>{fincasPagadasSemana.length}</div>
            </div>
            <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '10px 14px' }}>
              <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#b91c1c', textTransform: 'uppercase' }}>Seleccionadas para Revertir</div>
              <div style={{ fontSize: '20px', fontWeight: 900, color: '#dc2626' }}>{fincasRevertirIds.size}</div>
            </div>
            <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '10px 14px' }}>
              <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#b45309', textTransform: 'uppercase' }}>Total USD Seleccionado</div>
              <div style={{ fontSize: '18px', fontWeight: 900, color: '#92400e' }}>
                $
                {preliqRevertir
                  .filter((f) => fincasRevertirIds.has(Number(f.fincaId)))
                  .reduce((acc, f) => acc + Number(f.totalNetoUSD || 0), 0)
                  .toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>
          </div>

          {/* Tabla de Fincas Pagadas (DataTable estándar) */}
          <DataTable
            data={fincasPagadasSemana}
            columns={columnsRevertir}
            isLoading={loadingPreliqRevertir}
            searchPlaceholder="Buscar por finca, productor o banco..."
            emptyMessage="No hay fincas marcadas como PAGADAS en esta semana."
            pageSizeDefault={15}
            searchFilter={(f, term) =>
              String(f.fincaNombre || '').toLowerCase().includes(term) ||
              String(f.propietarioNombre || '').toLowerCase().includes(term) ||
              String(f.bancoNombre || '').toLowerCase().includes(term)
            }
          />
        </div>
      )}

      {/* SUB-TAB CONTROL GPS EN APPS MÓVILES (PWA & EXPO) */}
      {subTab === 'gps' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', maxWidth: '980px' }}>
          {/* Tarjeta Master Switch */}
          <div
            className="card"
            style={{
              padding: '24px',
              borderRadius: '16px',
              border: `2px solid ${gpsObligatorioApps ? '#10b981' : '#cbd5e1'}`,
              background: gpsObligatorioApps
                ? 'linear-gradient(135deg, #ecfdf5 0%, #ffffff 100%)'
                : 'linear-gradient(135deg, #f8fafc 0%, #ffffff 100%)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: '280px' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      padding: '4px 12px',
                      borderRadius: '999px',
                      fontSize: '11.5px',
                      fontWeight: 900,
                      letterSpacing: '0.4px',
                      background: gpsObligatorioApps ? '#059669' : '#64748b',
                      color: '#ffffff',
                    }}
                  >
                    <i className={`fa-solid ${gpsObligatorioApps ? 'fa-satellite-dish' : 'fa-location-dot'}`}></i>
                    {gpsObligatorioApps ? 'GPS OBLIGATORIO HABILITADO' : 'GPS OBLIGATORIO DESHABILITADO'}
                  </span>
                  {politicaGpsData?.actualizadoPor && (
                    <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 600 }}>
                      Último cambio: <strong>{politicaGpsData.actualizadoPor}</strong>
                    </span>
                  )}
                </div>

                <h2 style={{ margin: '0 0 6px 0', fontSize: '20px', fontWeight: 900, color: '#0f172a' }}>
                  Control de GPS Obligatorio en Apps Móviles (PWA & Expo)
                </h2>
                <p style={{ margin: 0, fontSize: '13.5px', color: '#475569', lineHeight: 1.5 }}>
                  {gpsObligatorioApps ? (
                    <>
                      Actualmente el GPS está <strong>habilitado como obligatorio</strong> únicamente para los roles{' '}
                      <strong>Chofer</strong> (solo durante rutas/tickets abiertos) y <strong>Administrador</strong>.
                      Receptoría, Taller y otros roles <strong>nunca</strong> requieren GPS.
                    </>
                  ) : (
                    <>
                      Actualmente el GPS está <strong>deshabilitado</strong> en toda la empresa: las apps (PWA y Expo){' '}
                      <strong>NO exigirán ni solicitarán permiso de ubicación</strong> a ningún usuario (incluidos Chofer y Admin).
                    </>
                  )}
                </p>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  disabled={loadingPoliticaGps || guardarPoliticaGpsMutation.isPending}
                  onClick={() => guardarPoliticaGpsMutation.mutate(!gpsObligatorioApps)}
                  style={{
                    padding: '13px 22px',
                    borderRadius: '12px',
                    border: 'none',
                    cursor: guardarPoliticaGpsMutation.isPending ? 'wait' : 'pointer',
                    fontWeight: 800,
                    fontSize: '14px',
                    color: '#ffffff',
                    background: gpsObligatorioApps
                      ? 'linear-gradient(135deg, #dc2626, #b91c1c)'
                      : 'linear-gradient(135deg, #059669, #047857)',
                    boxShadow: gpsObligatorioApps
                      ? '0 4px 14px rgba(220, 38, 38, 0.3)'
                      : '0 4px 14px rgba(5, 150, 105, 0.3)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    minWidth: '230px',
                    justifyContent: 'center',
                  }}
                >
                  <i className={`fa-solid ${gpsObligatorioApps ? 'fa-toggle-off' : 'fa-toggle-on'}`} style={{ fontSize: '17px' }}></i>
                  {guardarPoliticaGpsMutation.isPending
                    ? 'Guardando...'
                    : gpsObligatorioApps
                      ? 'Deshabilitar GPS Obligatorio'
                      : 'Habilitar GPS Obligatorio'}
                </button>
                <span style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>
                  Aplica a todos los teléfonos de esta empresa al abrir o sincronizar la app
                </span>
              </div>
            </div>
          </div>

          {/* Tarjeta de Control IA Gemini: Validación Automática de Litros en Recibos */}
          <div
            className="card"
            style={{
              padding: '22px',
              borderRadius: '16px',
              border: `2px solid ${ocrReciboIaActivo ? '#3b82f6' : '#cbd5e1'}`,
              background: ocrReciboIaActivo
                ? 'linear-gradient(135deg, #eff6ff 0%, #ffffff 70%)'
                : 'linear-gradient(135deg, #f8fafc 0%, #ffffff 70%)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 320px' }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 12px',
                    borderRadius: '999px',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    background: ocrReciboIaActivo ? '#2563eb' : '#64748b',
                    color: '#ffffff',
                  }}
                >
                  <i className="fa-solid fa-wand-magic-sparkles"></i>
                  {ocrReciboIaActivo ? 'VERIFICACIÓN IA DE RECIBOS HABILITADA' : 'VERIFICACIÓN IA DE RECIBOS DESHABILITADA'}
                </span>
                <h2 style={{ margin: '10px 0 4px 0', fontSize: '18px', fontWeight: 900, color: '#0f172a' }}>
                  Lectura Automática de Recibos con Gemini IA (Apps Móviles & Receptoría)
                </h2>
                <p style={{ margin: 0, fontSize: '13px', color: '#475569', lineHeight: 1.5 }}>
                  {ocrReciboIaActivo
                    ? 'Cuando el chofer adjunta foto del recibo, Gemini aprende de recibos previos de la empresa/finca y verifica si los litros coinciden. Si se subió sin internet, valida al sincronizar, notifica al chofer y resalta la finca en Receptoría si hay diferencia.'
                    : 'Pausado: las apps móviles no enviarán fotos de recibos a Gemini IA ni mostrarán alertas automáticas de discrepancia.'}
                </p>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
                <button
                  type="button"
                  disabled={guardarPoliticaOcrReciboMutation.isPending}
                  onClick={() => guardarPoliticaOcrReciboMutation.mutate(!ocrReciboIaActivo)}
                  style={{
                    padding: '12px 20px',
                    borderRadius: '12px',
                    border: 'none',
                    cursor: guardarPoliticaOcrReciboMutation.isPending ? 'wait' : 'pointer',
                    fontWeight: 800,
                    fontSize: '13.5px',
                    color: '#ffffff',
                    background: ocrReciboIaActivo
                      ? 'linear-gradient(135deg, #64748b, #475569)'
                      : 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    minWidth: '230px',
                    justifyContent: 'center',
                  }}
                >
                  <i className={`fa-solid ${ocrReciboIaActivo ? 'fa-toggle-off' : 'fa-toggle-on'}`} style={{ fontSize: '16px' }}></i>
                  {guardarPoliticaOcrReciboMutation.isPending
                    ? 'Guardando...'
                    : ocrReciboIaActivo
                      ? 'Desactivar Verificación IA'
                      : 'Activar Verificación IA'}
                </button>
              </div>
            </div>
          </div>

          {/* Matriz de Comportamiento por Rol */}
          <div className="card" style={{ padding: '20px', borderRadius: '16px', border: '1px solid #e2e8f0' }}>
            <h3 style={{ margin: '0 0 12px 0', fontSize: '15px', fontWeight: 800, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <i className="fa-solid fa-users-gear" style={{ color: '#0284c7' }}></i>
              Alcance actual por Rol en PWA y App Expo
            </h3>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
              {[
                {
                  rol: 'Chofer',
                  icon: 'fa-truck',
                  aplicaCuandoOn: true,
                  descOn: 'GPS obligatorio solo mientras tiene un ticket/ruta abierta. Se apaga automáticamente al finalizar.',
                  descOff: 'No obligatorio. No pide permiso de ubicación al iniciar ni al registrar fincas.',
                },
                {
                  rol: 'Administrador / SuperAdmin',
                  icon: 'fa-user-shield',
                  aplicaCuandoOn: true,
                  descOn: 'Permiso de ubicación habilitado para gestión de fincas en sitio y mapa en vivo.',
                  descOff: 'No obligatorio. No solicita ubicación automática al abrir la app.',
                },
                {
                  rol: 'Receptoría',
                  icon: 'fa-industry',
                  aplicaCuandoOn: false,
                  descOn: 'Siempre NO obligatorio. Nunca solicita ubicación GPS.',
                  descOff: 'Siempre NO obligatorio. Nunca solicita ubicación GPS.',
                },
                {
                  rol: 'Taller / Mecánico / Otros',
                  icon: 'fa-wrench',
                  aplicaCuandoOn: false,
                  descOn: 'Siempre NO obligatorio. Nunca solicita ubicación GPS.',
                  descOff: 'Siempre NO obligatorio. Nunca solicita ubicación GPS.',
                },
              ].map((item) => {
                const activoParaRol = gpsObligatorioApps && item.aplicaCuandoOn;
                return (
                  <div
                    key={item.rol}
                    style={{
                      padding: '14px 16px',
                      borderRadius: '12px',
                      border: `1.5px solid ${activoParaRol ? '#a7f3d0' : '#e2e8f0'}`,
                      background: activoParaRol ? '#f0fdf4' : '#f8fafc',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                      <strong style={{ fontSize: '13.5px', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <i className={`fa-solid ${item.icon}`} style={{ color: activoParaRol ? '#059669' : '#64748b' }}></i>
                        {item.rol}
                      </strong>
                      <span
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 900,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          background: activoParaRol ? '#d1fae5' : '#e2e8f0',
                          color: activoParaRol ? '#065f46' : '#475569',
                        }}
                      >
                        {activoParaRol ? 'GPS ACTIVO' : 'NO OBLIGADO'}
                      </span>
                    </div>
                    <p style={{ margin: 0, fontSize: '12px', color: '#475569', lineHeight: 1.4 }}>
                      {gpsObligatorioApps ? item.descOn : item.descOff}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Nota de Privacidad BYOD */}
          <div
            style={{
              padding: '14px 18px',
              borderRadius: '12px',
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              color: '#1e3a8a',
              fontSize: '12.5px',
              lineHeight: 1.5,
              display: 'flex',
              alignItems: 'flex-start',
              gap: '10px',
            }}
          >
            <i className="fa-solid fa-shield-halved" style={{ fontSize: '18px', marginTop: '2px', color: '#2563eb' }}></i>
            <div>
              <strong>Privacidad garantizada en teléfonos personales (BYOD):</strong> Incluso cuando el GPS obligatorio está habilitado,
              el rastreo del Chofer solo opera durante un ticket/ruta <strong>ABIERTO</strong> y se detiene automáticamente al enviar
              a Receptoría o finalizar la jornada. Además, el servidor rechaza cualquier coordenada de tickets cerrados.
            </div>
          </div>
        </div>
      )}
      {/* =====================================================================
          PESTAÑA: PERSONALIZACIÓN DE NOTIFICACIONES (WEB, PWA Y APP EXPO)
          ===================================================================== */}
      {subTab === 'notificaciones' && <NotificacionesConfigPanel />}
    </div>
  );
};

export default ConfiguracionPage;
