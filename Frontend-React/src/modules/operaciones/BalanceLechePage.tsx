import { getHoyLocalYMD } from '@/utils/fechaLocal';
import React, { useState, useMemo, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { operacionesApi } from '@/api/operaciones.api';
import { finanzasApi } from '@/api/finanzas.api';
import { sistemaApi } from '@/api/sistema.api';
import { ControlTanquesPage } from './ControlTanquesPage';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect } from '@/components/common/SearchableSelect';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import type { CicloSemanalDto, MovimientoLecheDto, BalanceVolumetricoDto } from '@/types';

export const BalanceLechePage: React.FC = () => {
  const queryClient = useQueryClient();
  const { canEdit } = useModulePermissions('BALANCE');

  // Tab activo: por defecto el Análisis Volumétrico y Balance 1:1
  const [activeTab, setActiveTab] = useState<'auditoria' | 'silos'>('auditoria');

  // Filtros
  const [cicloIdSeleccionado, setCicloIdSeleccionado] = useState<number | undefined>(undefined);
  const [procesoFiltro, setProcesoFiltro] = useState<number>(0);
  const [incluirDiferidos, setIncluirDiferidos] = useState<boolean>(false);

  // Configuración persistida de litros diferidos en Balance
  const { data: configParametros = [] } = useQuery<any[]>({
    queryKey: ['configuracion-parametros'],
    queryFn: () => sistemaApi.getConfiguracion(),
  });

  useEffect(() => {
    const param = (configParametros || []).find((p: any) => (p.clave || p.Clave) === 'BALANCE_INCLUIR_DIFERIDOS');
    if (param) {
      setIncluirDiferidos(String(param.valor || param.Valor).toLowerCase() === 'true');
    }
  }, [configParametros]);

  const toggleIncluirDiferidos = async () => {
    if (!canEdit) return;
    const next = !incluirDiferidos;
    setIncluirDiferidos(next);
    try {
      await sistemaApi.guardarParametro('BALANCE_INCLUIR_DIFERIDOS', String(next));
      queryClient.invalidateQueries({ queryKey: ['configuracion-parametros'] });
      toast.success(next ? 'Configuración guardada: mostrando litros diferidos en Balance.' : 'Configuración guardada: excluyendo litros diferidos del Balance.');
    } catch {
      // Si falla guardar parámetro, igual mantiene el estado local visual
    }
  };

  // Modal Ajustar Stock Inicial
  const [modalStockInicial, setModalStockInicial] = useState(false);
  const [nuevoStockInicialInput, setNuevoStockInicialInput] = useState<string>('0');

  // Modal Ajuste Final / Merma en Silo
  const [modalAjusteFinal, setModalAjusteFinal] = useState(false);
  const [stockFisicoFinalInput, setStockFisicoFinalInput] = useState<string>('0');
  const [motivoAjusteFinalInput, setMotivoAjusteFinalInput] = useState<string>('');

  // 1. Cargar lista de ciclos operativos
  const { data: ciclos = [] } = useQuery<CicloSemanalDto[]>({
    queryKey: ['ciclos-semanales'],
    queryFn: () => finanzasApi.getCiclos(),
  });

  // Ciclos ordenados descendente (dinámico sin filtros de fechas/semanas fijas)
  const ciclosOrdenados = useMemo(() => {
    return [...ciclos].sort((a, b) => (b.id || 0) - (a.id || 0));
  }, [ciclos]);

  // Ciclo activo por defecto
  const cicloActivo = useMemo(() => {
    return (
      ciclos.find(
        (c) =>
          c.estado?.toUpperCase() === 'ABIERTO' ||
          c.estado?.toUpperCase() === 'ACTIVO' ||
          (c as any).Estado === 'ABIERTO' ||
          (c as any).Estado === 'ACTIVO'
      ) || ciclosOrdenados[0]
    );
  }, [ciclos, ciclosOrdenados]);

  // Si no hay ciclo seleccionado, seleccionar el activo
  useEffect(() => {
    if (!cicloIdSeleccionado && cicloActivo) {
      setCicloIdSeleccionado(cicloActivo.id);
    }
  }, [cicloActivo, cicloIdSeleccionado]);

  // 2. Consulta de Balance Volumétrico 1:1 del backend
  const {
    data: balance,
    isLoading,
    refetch,
  } = useQuery<BalanceVolumetricoDto>({
    queryKey: ['balance-volumetrico-api', cicloIdSeleccionado],
    queryFn: () => operacionesApi.getBalanceVolumetrico(cicloIdSeleccionado),
    enabled: !!cicloIdSeleccionado,
  });

  // 2b. Consulta de rutas del ciclo para detectar litros diferidos por ticket
  const { data: rutasCiclo = [] } = useQuery<any[]>({
    queryKey: ['balance-rutas-diferidos', cicloIdSeleccionado],
    queryFn: () => operacionesApi.getRutasHoy(undefined, undefined, undefined, cicloIdSeleccionado),
    enabled: !!cicloIdSeleccionado,
  });

  const diferidosPorTicket = useMemo(() => {
    const map = new Map<number, number>();
    (rutasCiclo || []).forEach((r: any) => {
      const ticketId = Number(r.controlRutaId || r.ControlRutaId || 0);
      const esDif = Boolean(r.esDiferido || r.EsDiferido);
      const ltsDif = Number(r.litrosDiferidos ?? r.LitrosDiferidos ?? (esDif ? r.litros ?? r.Litros ?? 0 : 0));
      if (ticketId > 0 && ltsDif > 0) {
        map.set(ticketId, (map.get(ticketId) || 0) + ltsDif);
      }
    });
    return map;
  }, [rutasCiclo]);

  // Mutación para ajustar stock inicial
  const mutationStockInicial = useMutation({
    mutationFn: async (nuevoStock: number) => {
      const targetCicloId = cicloIdSeleccionado || cicloActivo?.id;
      if (!targetCicloId) throw new Error('No hay un ciclo operativo seleccionado.');
      return operacionesApi.updateStockInicialTanques(targetCicloId, nuevoStock);
    },
    onSuccess: () => {
      toast.success('¡Stock inicial de tanques actualizado con éxito!');
      setModalStockInicial(false);
      queryClient.invalidateQueries({ queryKey: ['balance-volumetrico-api'] });
      refetch();
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || err?.message || 'Error al actualizar stock inicial');
    },
  });

  // Mutación para guardar ajuste final / merma en silo
  const mutationAjusteFinalSilo = useMutation({
    mutationFn: async ({ ajusteLitros, motivo }: { ajusteLitros: number; motivo: string }) => {
      const targetCicloId = cicloIdSeleccionado || cicloActivo?.id;
      if (!targetCicloId) throw new Error('No hay un ciclo operativo seleccionado.');
      return operacionesApi.updateAjusteFinalSilo(targetCicloId, ajusteLitros, motivo);
    },
    onSuccess: (_data, vars) => {
      toast.success(
        vars.ajusteLitros === 0
          ? 'Ajuste final de silo restablecido a 0 Lts.'
          : `Ajuste final de silo guardado (${vars.ajusteLitros > 0 ? '+' : ''}${vars.ajusteLitros} Lts).`
      );
      setModalAjusteFinal(false);
      queryClient.invalidateQueries({ queryKey: ['balance-volumetrico-api'] });
      refetch();
    },
    onError: (err: any) => {
      toast.error(err?.response?.data?.message || err?.message || 'Error al guardar ajuste final de silo');
    },
  });

  // Helper formato numérico
  const fmtNum = (n: number | undefined | null) => (Number(n || 0)).toLocaleString('es-VE', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

  // Valores maestros de balance
  const stockActual = balance?.stockActualTanque ?? 0;
  const stockInicial = balance?.stockInicialTanque ?? 0;
  const ajusteFinalSilo = balance?.ajusteFinalSiloLitros ?? 0;
  const stockTeoricoSinAjuste = stockActual - ajusteFinalSilo;
  const totalEntradas = balance?.totalEntradasTanque ?? 0;
  const totalSalidas = balance?.totalSalidasTanque ?? 0;
  const totalRecolectado = balance?.totalRecolectadoFincas ?? 0;
  const totalMermaRuta = balance?.totalMermaRuta ?? 0;
  const totalMermaQueseras = balance?.totalMermaQueseras ?? 0;
  const totalMermaSilo = balance?.totalMermaSilo ?? (ajusteFinalSilo < 0 ? Math.abs(ajusteFinalSilo) : 0);
  const totalMermaConsolidada = balance?.totalMermaConsolidada ?? (totalMermaRuta + totalMermaQueseras + totalMermaSilo);
  const pctMermaConsolidada =
    balance?.porcentajeMermaConsolidada ??
    (totalRecolectado > 0 ? Math.round((totalMermaConsolidada / totalRecolectado) * 10000) / 100 : 0);
  const totalComercializado = balance?.totalComercializadoCompanias ?? 0;
  const totalDirectas = balance?.totalEntregasDirectas ?? 0;
  const descuadre = balance?.diferenciaDescuadre ?? 0;
  const esCuadradoExacto = Math.abs(descuadre) < 0.01;

  // Barra de nivel estético de stock en tanques
  const porcentajeNivelTanque = useMemo(() => {
    if (totalEntradas <= 0) return 50;
    const pct = (stockActual / (totalEntradas || 1)) * 100;
    return Math.min(100, Math.max(5, Math.round(pct)));
  }, [stockActual, totalEntradas]);

  // Resumen de procesos
  const p1 = balance?.proceso1_FincaReceptoria || { totalLitros: 0, cantidadMovimientos: 0, porcentajeDelTotal: 0 };
  const p2 = balance?.proceso2_FincaReceptoriaCompania || { totalLitros: 0, cantidadMovimientos: 0, porcentajeDelTotal: 0 };
  const p3 = balance?.proceso3_FincaCompania || { totalLitros: 0, cantidadMovimientos: 0, porcentajeDelTotal: 0 };
  const p4 = balance?.proceso4_ReceptoriaCompania || { totalLitros: 0, cantidadMovimientos: 0, porcentajeDelTotal: 0 };

  // Movimientos ordenados por fecha -> primero Entradas (+), después Salidas (-) -> por ticket, con saldo recalculado
  const movimientos = balance?.movimientos || [];
  const { movimientosOrdenadosConSaldo, totalDiferidosExcluidos } = useMemo(() => {
    const extractTicketNum = (ref?: string | null, fallbackId?: number) => {
      if (ref) {
        const match = String(ref).match(/\d+/);
        if (match) return Number(match[0]);
      }
      return Number(fallbackId || 0);
    };

    const getPrioridadMovimiento = (m: MovimientoLecheDto) => {
      if (m.tipoProceso === 0) return 0; // Stock Inicial
      if (m.tipoProceso === 5) return 99; // Ajuste Final / Merma en Silo siempre al final
      if ((m.litrosEntradaTanque || 0) > 0) return 1; // Entradas (+) primero
      if ((m.litrosSalidaTanque || 0) > 0) return 3; // Salidas (-) después
      return 2; // Directas / informativos en el medio
    };

    const sorted = [...movimientos].sort((a, b) => {
      const prioA = getPrioridadMovimiento(a);
      const prioB = getPrioridadMovimiento(b);
      if (prioA === 0 && prioB !== 0) return -1;
      if (prioB === 0 && prioA !== 0) return 1;
      if (prioA === 99 && prioB !== 99) return 1;
      if (prioB === 99 && prioA !== 99) return -1;

      const fechaA = String(a.fecha || '').split('T')[0];
      const fechaB = String(b.fecha || '').split('T')[0];
      if (fechaA !== fechaB) {
        return fechaA.localeCompare(fechaB);
      }

      if (prioA !== prioB) {
        return prioA - prioB;
      }

      return extractTicketNum(a.ticketReferencia, a.id) - extractTicketNum(b.ticketReferencia, b.id);
    });

    let saldo = stockInicial;
    let totalDif = 0;
    const mapped = sorted.map((m) => {
      if (m.tipoProceso === 0) {
        return { ...m, saldoTanque: stockInicial, litrosDiferidosTicket: 0 };
      }
      const ticketNum = extractTicketNum(m.ticketReferencia, m.id);
      const difRaw = (m.litrosEntradaTanque || 0) > 0 ? (diferidosPorTicket.get(ticketNum) || 0) : 0;
      const difAplicado = Math.min(Number(m.litrosEntradaTanque || 0), difRaw);
      totalDif += difAplicado;

      const entradaNeta = !incluirDiferidos && difAplicado > 0
        ? Math.max(0, Number(m.litrosEntradaTanque || 0) - difAplicado)
        : Number(m.litrosEntradaTanque || 0);

      saldo = saldo + entradaNeta - Number(m.litrosSalidaTanque || 0);
      return {
        ...m,
        litrosEntradaTanque: entradaNeta,
        litrosDiferidosTicket: difAplicado,
        saldoTanque: saldo,
      };
    });

    return { movimientosOrdenadosConSaldo: mapped, totalDiferidosExcluidos: totalDif };
  }, [movimientos, stockInicial, diferidosPorTicket, incluirDiferidos]);

  const totalEntradasMostrado = !incluirDiferidos ? Math.max(0, totalEntradas - totalDiferidosExcluidos) : totalEntradas;
  const stockActualMostrado = !incluirDiferidos ? stockActual - totalDiferidosExcluidos : stockActual;

  const movimientosFiltrados = useMemo(() => {
    return movimientosOrdenadosConSaldo.filter((m) => {
      if (procesoFiltro !== 0 && m.tipoProceso !== procesoFiltro) {
        return false;
      }
      return true;
    });
  }, [movimientosOrdenadosConSaldo, procesoFiltro]);

  // Click en tarjeta de proceso para filtrar
  const handleToggleProceso = (tipo: number) => {
    setProcesoFiltro((prev) => (prev === tipo ? 0 : tipo));
  };

  // Exportar Excel / CSV 1:1
  const exportarAuditoriaExcel = () => {
    if (!movimientos || movimientos.length === 0) {
      toast.warning('No hay movimientos registrados para exportar.');
      return;
    }

    const rows = movimientosFiltrados.map((m) => ({
      Fecha: m.fecha ? m.fecha.split('T')[0] : '',
      Proceso: m.tipoProcesoNombre,
      Ticket: m.ticketReferencia || `#${m.id}`,
      Conductor: m.conductor,
      Placa: m.camionPlaca || '',
      Origen: m.origen,
      Destino: m.destino,
      'Entrada Tanque (+)': m.litrosEntradaTanque || 0,
      'Salida Tanque (-)': m.litrosSalidaTanque || 0,
      'Entrega Directa (Ruta)': m.litrosEntregaDirecta || 0,
      'Saldo Tanque': m.saldoTanque || 0,
      'Info Verificación': m.infoVerificacion || '',
      Estado: m.estado || '',
      Observación: m.observacion || '',
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BalanceVolumetrico');
    const codigoCiclo = balance?.codigoCiclo ? balance.codigoCiclo.replace(/\s+/g, '_') : 'Ciclo';
    XLSX.writeFile(wb, `Balance_Volumetrico_Receptoria_${codigoCiclo}_${getHoyLocalYMD()}.xlsx`);
    toast.success('¡Auditoría volumétrica exportada exitosamente!');
  };

  // Badges y estilos por proceso
  const getBadgeProceso = (tipo: number, nombre?: string) => {
    switch (tipo) {
      case 0:
        return { label: '📦 Stock Inicial', bg: '#f0fdf4', color: '#16a34a', border: '#bbf7d0' };
      case 1:
        return { label: '📥 1. Finca ➔ Receptoría', bg: '#e0f2fe', color: '#0284c7', border: '#bae6fd' };
      case 2:
        return { label: '🔄 2. Finca ➔ Recept ➔ Cía', bg: '#ede9fe', color: '#7c3aed', border: '#ddd6fe' };
      case 3:
        return { label: '🚛 3. Finca ➔ Cía (Directa)', bg: '#ffedd5', color: '#ea580c', border: '#fed7aa' };
      case 4:
        return { label: '📤 4. Receptoría ➔ Cía', bg: '#dcfce7', color: '#15803d', border: '#bbf7d0' };
      default:
        return { label: nombre || `Proceso ${tipo}`, bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' };
    }
  };

  // Columnas para DataTable (Master Rule #2)
  const columns: ColumnDef<MovimientoLecheDto>[] = [
    {
      header: 'Fecha',
      accessorKey: 'fecha',
      sortable: true,
      cell: (row) => (
        <span style={{ fontSize: '12px', fontWeight: 600, color: '#475569', whiteSpace: 'nowrap' }}>
          {row.fecha ? row.fecha.split('T')[0] : '-'}
        </span>
      ),
    },
    {
      header: 'Proceso',
      accessorKey: 'tipoProceso',
      sortable: true,
      cell: (row) => {
        const b = getBadgeProceso(row.tipoProceso, row.tipoProcesoNombre);
        return (
          <span
            className="badge"
            style={{
              background: b.bg,
              color: b.color,
              border: `1px solid ${b.border}`,
              fontWeight: 800,
              fontSize: '11px',
              padding: '3px 8px',
              borderRadius: '6px',
              whiteSpace: 'nowrap',
            }}
          >
            {b.label}
          </span>
        );
      },
    },
    {
      header: 'Referencia / Ticket',
      accessorKey: 'ticketReferencia',
      sortable: true,
      cell: (row) => (
        <strong style={{ color: '#0f172a', fontFamily: 'monospace', fontSize: '12.5px', whiteSpace: 'nowrap' }}>
          {row.ticketReferencia || `#${row.id}`}
        </strong>
      ),
    },
    {
      header: 'Conductor & Vehículo',
      accessorKey: 'conductor',
      sortable: true,
      cell: (row) => (
        <div>
          <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '12.5px' }}>{row.conductor || 'Sin Chofer'}</div>
          {row.camionPlaca && (
            <small style={{ color: '#64748b', fontSize: '11px', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <i className="fa-solid fa-truck" style={{ fontSize: '10px' }}></i> {row.camionPlaca}
            </small>
          )}
        </div>
      ),
    },
    {
      header: 'Destino',
      accessorKey: 'destino',
      sortable: true,
      cell: (row) => (
        <strong style={{ color: '#0f172a', fontSize: '12px' }}>{row.destino || '-'}</strong>
      ),
    },
    {
      header: 'Entrada (+)',
      accessorKey: 'litrosEntradaTanque',
      sortable: true,
      cell: (row) => {
        if (!row.litrosEntradaTanque || row.litrosEntradaTanque <= 0) {
          return <span style={{ color: '#cbd5e1' }}>-</span>;
        }
        return (
          <div style={{ textAlign: 'right' }}>
            <span style={{ color: '#16a34a', fontWeight: 800, fontFamily: 'monospace', fontSize: '13px' }}>
              +{fmtNum(row.litrosEntradaTanque)} Lts
            </span>
            {row.infoVerificacion && (
              <div
                style={{
                  fontSize: '10px',
                  color: '#0369a1',
                  background: '#f0f9ff',
                  border: '1px solid #bae6fd',
                  borderRadius: '4px',
                  padding: '2px 5px',
                  marginTop: '2px',
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                }}
              >
                <i className="fa-solid fa-scale-balanced" style={{ marginRight: '3px' }}></i>
                {row.infoVerificacion}
              </div>
            )}
            {Number((row as any).litrosDiferidosTicket || 0) > 0 && (
              <div
                style={{
                  fontSize: '10px',
                  color: '#b45309',
                  background: '#fef3c7',
                  border: '1px solid #fde68a',
                  borderRadius: '4px',
                  padding: '2px 5px',
                  marginTop: '2px',
                  fontWeight: 800,
                  whiteSpace: 'nowrap',
                }}
              >
                <i className="fa-solid fa-clock-rotate-left" style={{ marginRight: '3px' }}></i>
                {incluirDiferidos
                  ? `Incluye ${fmtNum((row as any).litrosDiferidosTicket)} L Diferidos`
                  : `-${fmtNum((row as any).litrosDiferidosTicket)} L Diferidos (excluidos)`}
              </div>
            )}
          </div>
        );
      },
    },
    {
      header: 'Salida (-)',
      accessorKey: 'litrosSalidaTanque',
      sortable: true,
      cell: (row) => {
        if (!row.litrosSalidaTanque || row.litrosSalidaTanque <= 0) {
          return <span style={{ color: '#cbd5e1' }}>-</span>;
        }
        return (
          <div style={{ textAlign: 'right' }}>
            <span style={{ color: '#dc2626', fontWeight: 800, fontFamily: 'monospace', fontSize: '13px' }}>
              -{fmtNum(row.litrosSalidaTanque)} Lts
            </span>
            {row.infoVerificacion && (
              <div
                style={{
                  fontSize: '10px',
                  color: '#4338ca',
                  background: '#eef2ff',
                  border: '1px solid #c7d2fe',
                  borderRadius: '4px',
                  padding: '2px 5px',
                  marginTop: '2px',
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                }}
              >
                <i className="fa-solid fa-clipboard-check" style={{ marginRight: '3px' }}></i>
                {row.infoVerificacion}
              </div>
            )}
          </div>
        );
      },
    },
    // Oculto temporalmente por solicitud del usuario
    // {
    //   header: 'Directa (Ruta)',
    //   accessorKey: 'litrosEntregaDirecta',
    //   sortable: true,
    //   cell: ...
    // },
    {
      header: 'Saldo Tanque',
      accessorKey: 'saldoTanque',
      sortable: true,
      cell: (row) => {
        const esNegativo = (row.saldoTanque || 0) < 0;
        return (
          <div style={{ textAlign: 'right' }}>
            <span
              className="badge"
              style={{
                background: esNegativo ? '#450a0a' : '#0f172a',
                color: esNegativo ? '#ef4444' : '#38bdf8',
                fontFamily: 'monospace',
                fontSize: '12px',
                fontWeight: 800,
                padding: '4px 8px',
                borderRadius: '6px',
                display: 'inline-block',
              }}
            >
              {fmtNum(row.saldoTanque)} Lts
            </span>
          </div>
        );
      },
    },
  ];

  return (
    <div>
      {/* PESTAÑAS DE VISTA: ANÁLISIS VOLUMÉTRICO VS FORMULARIO SILOS-01 */}
      <div style={{ display: 'flex', gap: '8px', borderBottom: '2px solid #e2e8f0', marginBottom: '20px' }}>
        <button
          type="button"
          onClick={() => setActiveTab('auditoria')}
          style={{
            padding: '10px 18px',
            fontSize: '13.5px',
            fontWeight: 800,
            borderBottom: activeTab === 'auditoria' ? '3px solid #0284c7' : 'none',
            color: activeTab === 'auditoria' ? '#0284c7' : '#64748b',
            background: 'transparent',
            borderTop: 'none',
            borderLeft: 'none',
            borderRight: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <i className="fa-solid fa-chart-line"></i> Análisis Volumétrico y Balance de Tanques
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('silos')}
          style={{
            padding: '10px 18px',
            fontSize: '13.5px',
            fontWeight: 800,
            borderBottom: activeTab === 'silos' ? '3px solid #0284c7' : 'none',
            color: activeTab === 'silos' ? '#0284c7' : '#64748b',
            background: 'transparent',
            borderTop: 'none',
            borderLeft: 'none',
            borderRight: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <i className="fa-solid fa-clipboard-list"></i> Control Físico de Tanques
        </button>
      </div>

      {activeTab === 'silos' ? (
        <ControlTanquesPage onVerBalance={() => setActiveTab('auditoria')} />
      ) : (
        <>
          {/* HEADER COMPACTO + SELECTOR DE SEMANA INTEGRADO */}
          <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
            <div>
              <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 m-0">
                <i className="fa-solid fa-chart-line text-sky-600"></i>
                Análisis Volumétrico y Balance de Tanques
              </h1>
              <p className="text-xs text-slate-500 mt-0.5 mb-0">
                Conciliación semanal litro a litro de entradas, salidas, mermas y cuadratura en planta.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-[270px]">
                <SearchableSelect
                  options={ciclosOrdenados.map((c) => {
                    const esActivo =
                      c.id === cicloActivo?.id ||
                      c.estado?.toUpperCase() === 'ABIERTO' ||
                      c.estado?.toUpperCase() === 'ACTIVO' ||
                      (c as any).Estado === 'ABIERTO' ||
                      (c as any).Estado === 'ACTIVO';
                    const fIni = c.fechaInicio ? new Date(c.fechaInicio).toLocaleDateString('es-VE') : '';
                    const fFin = c.fechaFin ? new Date(c.fechaFin).toLocaleDateString('es-VE') : '';
                    return {
                      value: String(c.id),
                      label: `Semana #${c.numeroSemana || c.id} (${fIni} al ${fFin}) ${esActivo ? '★ ACTIVO' : ''}`,
                    };
                  })}
                  value={cicloIdSeleccionado ? String(cicloIdSeleccionado) : ''}
                  onChange={(val) => setCicloIdSeleccionado(val ? Number(val) : undefined)}
                  placeholder="Seleccionar semana..."
                  searchPlaceholder="Buscar semana..."
                />
              </div>
              <button
                type="button"
                onClick={exportarAuditoriaExcel}
                className="h-9 px-3.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs flex items-center gap-1.5"
              >
                <i className="fa-solid fa-file-excel"></i> Exportar
              </button>
              <button
                type="button"
                onClick={() => refetch()}
                className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center justify-center"
                title="Actualizar Balance"
              >
                <i className={`fa-solid fa-rotate ${isLoading ? 'fa-spin' : ''}`}></i>
              </button>
            </div>
          </div>

          {/* TARJETAS KPI MAESTRAS Y ESTADO DE TANQUES */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: '16px',
              marginBottom: '24px',
            }}
          >
            {/* KPI 1: STOCK FÍSICO ACTUAL EN TANQUES */}
            <div
              className="content-card"
              style={{
                background: 'linear-gradient(145deg, #0f172a, #1e293b)',
                border: '1px solid rgba(59, 130, 246, 0.4)',
                borderRadius: '16px',
                padding: '20px',
                color: '#fff',
                boxShadow: '0 10px 25px rgba(15, 23, 42, 0.4)',
                position: 'relative',
                overflow: 'hidden',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '12px' }}>
                <div>
                  <span
                    style={{
                      fontSize: '11.5px',
                      fontWeight: 800,
                      color: '#38bdf8',
                      letterSpacing: '0.05em',
                      textTransform: 'uppercase',
                    }}
                  >
                    Custodia Física en Receptoría
                  </span>
                  <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#ffffff', margin: '4px 0 0 0' }}>
                    Stock Actual en Tanques
                  </h3>
                </div>
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    background: 'rgba(56, 189, 248, 0.15)',
                    border: '1px solid rgba(56, 189, 248, 0.3)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '20px',
                    color: '#38bdf8',
                  }}
                >
                  <i className="fa-solid fa-cubes-stacked"></i>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '10px' }}>
                <span
                  style={{
                    fontSize: '32px',
                    fontWeight: 900,
                    letterSpacing: '-0.02em',
                    color: '#38bdf8',
                    fontFamily: 'monospace',
                  }}
                >
                  {fmtNum(stockActualMostrado)}
                </span>
                <span style={{ fontSize: '14px', fontWeight: 700, color: '#94a3b8' }}>Lts en custodia</span>
              </div>

              {/* Barra de nivel estético */}
              <div style={{ background: 'rgba(255,255,255,0.1)', height: '8px', borderRadius: '4px', overflow: 'hidden', marginBottom: '8px' }}>
                <div
                  style={{
                    background: 'linear-gradient(90deg, #38bdf8, #3b82f6)',
                    height: '100%',
                    width: `${porcentajeNivelTanque}%`,
                    borderRadius: '4px',
                    transition: 'width 0.4s ease',
                  }}
                ></div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: '#cbd5e1', marginBottom: '6px' }}>
                <span>
                  Total Entrado: <strong style={{ color: '#4ade80' }}>{fmtNum(totalEntradasMostrado)} Lts</strong>
                </span>
                <span>
                  Total Salido: <strong style={{ color: '#f87171' }}>{fmtNum(totalSalidas)} Lts</strong>
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingTop: '6px',
                  borderTop: '1px dashed rgba(255,255,255,0.15)',
                  fontSize: '11px',
                  color: '#94a3b8',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span>
                    Stock Inicial: <strong style={{ color: '#38bdf8' }}>{fmtNum(stockInicial)} Lts</strong>
                  </span>
                  {ajusteFinalSilo !== 0 && (
                    <span title={balance?.motivoAjusteFinalSilo || 'Ajuste final físico en silo'}>
                      Ajuste Final: <strong style={{ color: ajusteFinalSilo < 0 ? '#fbbf24' : '#34d399' }}>{ajusteFinalSilo > 0 ? '+' : ''}{fmtNum(ajusteFinalSilo)} Lts</strong>
                    </span>
                  )}
                </div>
                {canEdit && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    <button
                      className="btn btn-xs"
                      type="button"
                      onClick={() => {
                        setNuevoStockInicialInput(String(stockInicial ?? 0));
                        setModalStockInicial(true);
                      }}
                      style={{
                        padding: '2px 8px',
                        fontSize: '10px',
                        fontWeight: 800,
                        borderRadius: '6px',
                        background: 'rgba(56, 189, 248, 0.2)',
                        color: '#38bdf8',
                        border: '1px solid rgba(56, 189, 248, 0.4)',
                        cursor: 'pointer',
                      }}
                    >
                      <i className="fa-solid fa-pen-to-square"></i> Ajustar Inicial
                    </button>
                    <button
                      className="btn btn-xs"
                      type="button"
                      onClick={() => {
                        setStockFisicoFinalInput(String(ajusteFinalSilo !== 0 ? Math.max(0, stockActual) : 0));
                        setMotivoAjusteFinalInput(balance?.motivoAjusteFinalSilo || 'Cierre físico de silo — merma operativa no contabilizada');
                        setModalAjusteFinal(true);
                      }}
                      style={{
                        padding: '2px 8px',
                        fontSize: '10px',
                        fontWeight: 800,
                        borderRadius: '6px',
                        background: 'rgba(245, 158, 11, 0.2)',
                        color: '#fbbf24',
                        border: '1px solid rgba(245, 158, 11, 0.45)',
                        cursor: 'pointer',
                      }}
                    >
                      <i className="fa-solid fa-scale-balanced"></i> Ajustar Final / Merma
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* KPI 2: TOTAL RECOLECTADO EN FINCAS */}
            <div
              className="content-card"
              style={{
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '16px',
                padding: '20px',
                boxShadow: '0 4px 14px rgba(0,0,0,0.03)',
                position: 'relative',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '12px' }}>
                <div>
                  <span
                    style={{
                      fontSize: '11.5px',
                      fontWeight: 800,
                      color: '#f59e0b',
                      letterSpacing: '0.05em',
                      textTransform: 'uppercase',
                    }}
                  >
                    Ingreso al Circuito
                  </span>
                  <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a', margin: '4px 0 0 0' }}>
                    Total Recolección Fincas
                  </h3>
                </div>
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    background: 'rgba(245, 158, 11, 0.12)',
                    border: '1px solid rgba(245, 158, 11, 0.25)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '20px',
                    color: '#f59e0b',
                  }}
                >
                  <i className="fa-solid fa-cow"></i>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '8px' }}>
                <span style={{ fontSize: '32px', fontWeight: 900, color: '#0f172a', fontFamily: 'monospace' }}>
                  {fmtNum(totalRecolectado)}
                </span>
                <span style={{ fontSize: '14px', fontWeight: 700, color: '#64748b' }}>Lts brutos</span>
              </div>
              <div style={{ fontSize: '12px', color: '#64748b' }}>
                Merma Consolidada:{' '}
                <strong style={{ color: totalMermaConsolidada > 0 ? '#ef4444' : '#10b981' }}>
                  {totalMermaConsolidada > 0 ? `-${fmtNum(totalMermaConsolidada)}` : '0'} Lts ({pctMermaConsolidada.toFixed(2)}%)
                </strong>
                {(totalMermaQueseras > 0 || totalMermaSilo > 0) && (
                  <span style={{ display: 'block', fontSize: '10.5px', color: '#94a3b8', marginTop: '2px' }}>
                    Ruta: {fmtNum(totalMermaRuta)} L · Compañías: {fmtNum(totalMermaQueseras)} L · Silo: {fmtNum(totalMermaSilo)} L
                  </span>
                )}
              </div>
            </div>

            {/* KPI 3: TOTAL COMERCIALIZADO A COMPAÑÍAS */}
            <div
              className="content-card"
              style={{
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '16px',
                padding: '20px',
                boxShadow: '0 4px 14px rgba(0,0,0,0.03)',
                position: 'relative',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '12px' }}>
                <div>
                  <span
                    style={{
                      fontSize: '11.5px',
                      fontWeight: 800,
                      color: '#10b981',
                      letterSpacing: '0.05em',
                      textTransform: 'uppercase',
                    }}
                  >
                    Ventas &amp; Entregas
                  </span>
                  <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a', margin: '4px 0 0 0' }}>
                    Total Facturado Plantas
                  </h3>
                </div>
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    background: 'rgba(16, 185, 129, 0.12)',
                    border: '1px solid rgba(16, 185, 129, 0.25)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '20px',
                    color: '#10b981',
                  }}
                >
                  <i className="fa-solid fa-building-circle-check"></i>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '8px' }}>
                <span style={{ fontSize: '32px', fontWeight: 900, color: '#10b981', fontFamily: 'monospace' }}>
                  {fmtNum(totalComercializado)}
                </span>
                <span style={{ fontSize: '14px', fontWeight: 700, color: '#64748b' }}>Lts vendidos</span>
              </div>
              <div style={{ fontSize: '12px', color: '#64748b' }}>
                Ruta Directa: <strong style={{ color: '#0284c7' }}>{fmtNum(totalDirectas)} Lts</strong> | Tanques:{' '}
                <strong style={{ color: '#8b5cf6' }}>{fmtNum(totalSalidas)} Lts</strong>
              </div>
            </div>

            {/* KPI 4: AUDITORÍA DE BALANCE (DESCUADRE) */}
            <div
              className="content-card"
              style={{
                background: '#ffffff',
                border: '1px solid #e2e8f0',
                borderRadius: '16px',
                padding: '20px',
                boxShadow: '0 4px 14px rgba(0,0,0,0.03)',
                position: 'relative',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '12px' }}>
                <div>
                  <span
                    style={{
                      fontSize: '11.5px',
                      fontWeight: 800,
                      color: '#6366f1',
                      letterSpacing: '0.05em',
                      textTransform: 'uppercase',
                    }}
                  >
                    Auditoría Integral
                  </span>
                  <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a', margin: '4px 0 0 0' }}>
                    Cuadratura de Litros
                  </h3>
                </div>
                <div
                  style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    background: 'rgba(99, 102, 241, 0.12)',
                    border: '1px solid rgba(99, 102, 241, 0.25)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '20px',
                    color: '#6366f1',
                  }}
                >
                  <i className="fa-solid fa-shield-halved"></i>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '8px' }}>
                <span
                  style={{
                    fontSize: '32px',
                    fontWeight: 900,
                    color: esCuadradoExacto ? '#10b981' : '#ef4444',
                    fontFamily: 'monospace',
                  }}
                >
                  {fmtNum(descuadre)}
                </span>
                <span style={{ fontSize: '14px', fontWeight: 700, color: '#64748b' }}>Lts diferencia</span>
              </div>
              <div style={{ fontSize: '12px', color: '#64748b' }}>
                Estado:{' '}
                <span
                  className={`badge ${esCuadradoExacto ? 'badge-success' : 'badge-danger'}`}
                  style={{
                    fontWeight: 800,
                    background: esCuadradoExacto ? '#dcfce7' : '#fee2e2',
                    color: esCuadradoExacto ? '#15803d' : '#b91c1c',
                    padding: '3px 8px',
                    borderRadius: '6px',
                  }}
                >
                  <i className={esCuadradoExacto ? 'fa-solid fa-check-double' : 'fa-solid fa-triangle-exclamation'} style={{ marginRight: '4px' }}></i>
                  {esCuadradoExacto ? '100% Cuadrado' : 'Descuadre Detectado'}
                </span>
              </div>
            </div>
          </div>

          {/* PANEL COMPACTO DE LOS 4 PROCESOS OPERATIVOS (CLICABLES PARA FILTRAR) */}
          <div className="mb-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-extrabold text-slate-600 uppercase tracking-wide flex items-center gap-1.5">
                <i className="fa-solid fa-network-wired text-sky-600"></i>
                Procesos Operativos (clic para filtrar)
              </span>
              {procesoFiltro !== 0 && (
                <button
                  type="button"
                  onClick={() => setProcesoFiltro(0)}
                  className="text-[11px] font-bold text-rose-600 hover:text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-0.5 rounded-full"
                >
                  <i className="fa-solid fa-xmark mr-1"></i>Mostrar todos
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {/* PROCESO 1 */}
              <button
                type="button"
                onClick={() => handleToggleProceso(1)}
                className={`text-left bg-white rounded-xl p-3 border-2 transition cursor-pointer ${
                  procesoFiltro === 1 ? 'border-sky-600 shadow-md' : 'border-sky-200 hover:border-sky-400'
                } ${procesoFiltro !== 0 && procesoFiltro !== 1 ? 'opacity-50' : ''}`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-sky-100 text-sky-800">P1 · Finca ➔ Recept.</span>
                  <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">+ SUMA</span>
                </div>
                <div className="flex items-baseline justify-between mt-1.5">
                  <span className="text-lg font-black font-mono text-sky-700">{fmtNum(p1.totalLitros)} L</span>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {p1.cantidadMovimientos || 0} viajes · {(p1.porcentajeDelTotal || 0).toFixed(1)}%
                  </span>
                </div>
              </button>

              {/* PROCESO 2 */}
              <button
                type="button"
                onClick={() => handleToggleProceso(2)}
                className={`text-left bg-white rounded-xl p-3 border-2 transition cursor-pointer ${
                  procesoFiltro === 2 ? 'border-violet-600 shadow-md' : 'border-violet-200 hover:border-violet-400'
                } ${procesoFiltro !== 0 && procesoFiltro !== 2 ? 'opacity-50' : ''}`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-violet-100 text-violet-800">P2 · Mixta / Paso</span>
                  <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">TRÁNSITO</span>
                </div>
                <div className="flex items-baseline justify-between mt-1.5">
                  <span className="text-lg font-black font-mono text-violet-700">{fmtNum(p2.totalLitros)} L</span>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {p2.cantidadMovimientos || 0} entregas · {(p2.porcentajeDelTotal || 0).toFixed(1)}%
                  </span>
                </div>
              </button>

              {/* PROCESO 3 */}
              <button
                type="button"
                onClick={() => handleToggleProceso(3)}
                className={`text-left bg-white rounded-xl p-3 border-2 transition cursor-pointer ${
                  procesoFiltro === 3 ? 'border-orange-600 shadow-md' : 'border-orange-200 hover:border-orange-400'
                } ${procesoFiltro !== 0 && procesoFiltro !== 3 ? 'opacity-50' : ''}`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-orange-100 text-orange-800">P3 · Finca ➔ Cía</span>
                  <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">DIRECTA</span>
                </div>
                <div className="flex items-baseline justify-between mt-1.5">
                  <span className="text-lg font-black font-mono text-orange-700">{fmtNum(p3.totalLitros)} L</span>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {p3.cantidadMovimientos || 0} viajes · {(p3.porcentajeDelTotal || 0).toFixed(1)}%
                  </span>
                </div>
              </button>

              {/* PROCESO 4 */}
              <button
                type="button"
                onClick={() => handleToggleProceso(4)}
                className={`text-left bg-white rounded-xl p-3 border-2 transition cursor-pointer ${
                  procesoFiltro === 4 ? 'border-emerald-600 shadow-md' : 'border-emerald-200 hover:border-emerald-400'
                } ${procesoFiltro !== 0 && procesoFiltro !== 4 ? 'opacity-50' : ''}`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">P4 · Recept. ➔ Cía</span>
                  <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-rose-100 text-rose-800">- RESTA</span>
                </div>
                <div className="flex items-baseline justify-between mt-1.5">
                  <span className="text-lg font-black font-mono text-emerald-700">{fmtNum(p4.totalLitros)} L</span>
                  <span className="text-[11px] font-semibold text-slate-500">
                    {p4.cantidadMovimientos || 0} despachos · {(p4.porcentajeDelTotal || 0).toFixed(1)}%
                  </span>
                </div>
              </button>
            </div>
          </div>

          {/* TABLA DE TRAZABILIDAD Y AUDITORÍA LITRO A LITRO */}
          <div
            className="content-card"
            style={{
              borderRadius: '14px',
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              boxShadow: '0 4px 14px rgba(0,0,0,0.03)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid #e2e8f0',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px',
                background: '#f8fafc',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '15px', fontWeight: 900, color: '#0f172a' }}>
                  <i className="fa-solid fa-list-check" style={{ color: '#0284c7', marginRight: '6px' }}></i>
                  Libro Mayor de Entradas, Salidas y Saldos en Tanque
                </span>
                <span className="badge badge-info" style={{ fontSize: '11px', padding: '2px 8px' }}>
                  {movimientosFiltrados.length} de {movimientos.length} Movimientos
                </span>
                <button
                  type="button"
                  onClick={toggleIncluirDiferidos}
                  disabled={!canEdit}
                  style={{
                    padding: '4px 10px',
                    fontSize: '11.5px',
                    fontWeight: 800,
                    borderRadius: '8px',
                    cursor: canEdit ? 'pointer' : 'not-allowed',
                    opacity: canEdit ? 1 : 0.7,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    background: incluirDiferidos ? '#dbeafe' : '#fef3c7',
                    color: incluirDiferidos ? '#1d4ed8' : '#b45309',
                    border: incluirDiferidos ? '1.5px solid #93c5fd' : '1.5px solid #fcd34d',
                  }}
                  title={canEdit ? 'Alternar entre excluir o visualizar los litros diferidos en el Balance' : 'Sin permiso para modificar esta configuración'}
                >
                  <i className={incluirDiferidos ? 'fa-solid fa-eye' : 'fa-solid fa-clock-rotate-left'}></i>
                  {incluirDiferidos
                    ? `Visualizando Con Diferidos (+${fmtNum(totalDiferidosExcluidos)} L)`
                    : `Diferidos Excluidos (-${fmtNum(totalDiferidosExcluidos)} L)`}
                </button>
              </div>
            </div>

            {/* TABLA USANDO DATATABLE CON BUSCADOR, PAGINADOR Y EXPORTACIÓN (MASTER RULE #2) */}
            <DataTable
              data={movimientosFiltrados}
              columns={columns}
              isLoading={isLoading}
              searchPlaceholder="Buscar por ticket, chofer, placa, origen, destino..."
              exportFileName={`balance_volumetrico_${balance?.codigoCiclo || 'auditoria'}`}
              searchFilter={(row, term) => {
                const t = term.toLowerCase();
                return (
                  (row.ticketReferencia || '').toLowerCase().includes(t) ||
                  (row.conductor || '').toLowerCase().includes(t) ||
                  (row.camionPlaca || '').toLowerCase().includes(t) ||
                  (row.origen || '').toLowerCase().includes(t) ||
                  (row.destino || '').toLowerCase().includes(t) ||
                  (row.tipoProcesoNombre || '').toLowerCase().includes(t) ||
                  (row.observacion || '').toLowerCase().includes(t) ||
                  row.id.toString().includes(t)
                );
              }}
            />
          </div>

          {/* MODAL AJUSTAR STOCK INICIAL */}
          {modalStockInicial && (
            <div
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 1000,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px',
                backgroundColor: 'rgba(15, 23, 42, 0.6)',
                backdropFilter: 'blur(4px)',
              }}
            >
              <div
                className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
              >
                <div className="px-5 py-4 bg-gradient-to-r from-slate-900 to-slate-800 text-white flex items-center justify-between">
                  <h3 className="m-0 text-sm font-extrabold text-white flex items-center gap-2">
                    <i className="fa-solid fa-pen-to-square text-sky-400"></i>
                    Ajustar Stock Inicial de Tanques
                  </h3>
                  <button
                    type="button"
                    onClick={() => setModalStockInicial(false)}
                    className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-base cursor-pointer"
                  >
                    &times;
                  </button>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const limpio = nuevoStockInicialInput.trim().replace(',', '.');
                    if (limpio === '' || limpio === '-' || !Number.isFinite(Number(limpio))) {
                      toast.error('Ingrese un número válido (puede ser positivo, 0 o negativo).');
                      return;
                    }
                    mutationStockInicial.mutate(Number(limpio));
                  }}
                  style={{ padding: '20px' }}
                >
                  <div style={{ textAlign: 'left', fontSize: '13px', color: '#475569', marginBottom: '14px' }}>
                    <p style={{ margin: '0 0 8px 0' }}>
                      Ingrese los litros físicos reales que estaban en los tanques al momento de{' '}
                      <strong>abrir este ciclo operativo ({balance?.codigoCiclo || 'Ciclo Actual'})</strong>:
                    </p>
                    <div
                      style={{
                        background: '#f0f9ff',
                        border: '1px solid #bae6fd',
                        borderRadius: '8px',
                        padding: '10px',
                        fontSize: '12px',
                        color: '#0369a1',
                      }}
                    >
                      <i className="fa-solid fa-circle-info" style={{ marginRight: '4px' }}></i>
                      Este valor establece el punto de partida (T=0) del balance para que los despachos de leche no generen saldo negativo ni desbalances ficticios.
                    </div>
                  </div>

                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
                    Litros en Tanques al Iniciar:
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Ej: 1500 o -1500"
                    value={nuevoStockInicialInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (/^-?\d*([.,]\d*)?$/.test(val)) {
                        setNuevoStockInicialInput(val);
                      }
                    }}
                    className="form-input"
                    style={{ width: '100%', height: '42px', fontSize: '16px', fontWeight: 800, borderRadius: '8px', marginBottom: '16px' }}
                    required
                  />

                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                    <button
                      type="button"
                      onClick={() => setModalStockInicial(false)}
                      className="btn btn-outline"
                      style={{ height: '38px', padding: '0 16px', borderRadius: '8px', fontWeight: 700 }}
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={mutationStockInicial.isPending}
                      className="btn btn-primary"
                      style={{
                        height: '38px',
                        padding: '0 18px',
                        borderRadius: '8px',
                        background: '#0284c7',
                        border: 'none',
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                    >
                      {mutationStockInicial.isPending ? (
                        <>
                          <i className="fa-solid fa-spinner fa-spin"></i> Guardando...
                        </>
                      ) : (
                        <>
                          <i className="fa-solid fa-floppy-disk"></i> Guardar Stock Inicial
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* MODAL AJUSTE FINAL / MERMA EN SILO */}
          {modalAjusteFinal && (() => {
            const parsedFisico = Number(stockFisicoFinalInput.replace(',', '.'));
            const fisicoValido = Number.isFinite(parsedFisico) && parsedFisico >= 0;
            const ajusteCalculado = fisicoValido ? Math.round((parsedFisico - stockTeoricoSinAjuste) * 100) / 100 : 0;

            return (
              <div
                style={{
                  position: 'fixed',
                  inset: 0,
                  background: 'rgba(15, 23, 42, 0.55)',
                  backdropFilter: 'blur(3px)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  zIndex: 9999,
                  padding: '16px',
                }}
              >
                <div
                  style={{
                    background: '#ffffff',
                    borderRadius: '16px',
                    width: '100%',
                    maxWidth: '470px',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      padding: '18px 22px',
                      borderBottom: '1px solid #e2e8f0',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      background: '#fffbeb',
                    }}
                  >
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#92400e', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <i className="fa-solid fa-scale-balanced" style={{ color: '#d97706' }}></i>
                      Ajuste Final / Merma en Silo
                    </h3>
                    <button
                      type="button"
                      onClick={() => setModalAjusteFinal(false)}
                      style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: '18px' }}
                    >
                      &times;
                    </button>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!fisicoValido) {
                        toast.error('Ingrese una cantidad física válida (0 o mayor).');
                        return;
                      }
                      if (!motivoAjusteFinalInput.trim()) {
                        toast.error('Ingrese el motivo del ajuste final de silo.');
                        return;
                      }
                      mutationAjusteFinalSilo.mutate({
                        ajusteLitros: ajusteCalculado,
                        motivo: motivoAjusteFinalInput.trim(),
                      });
                    }}
                    style={{ padding: '20px 22px' }}
                  >
                    <div style={{ fontSize: '12.5px', color: '#475569', marginBottom: '14px', lineHeight: 1.45 }}>
                      <p style={{ margin: '0 0 10px 0' }}>
                        Indique los litros físicos reales al cierre del ciclo <strong>{balance?.codigoCiclo || 'Actual'}</strong>. Esto cuadrará el stock del silo y registrará la merma/ajuste sin alterar fincas ni compañías.
                      </p>
                      <div
                        style={{
                          background: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          borderRadius: '10px',
                          padding: '10px 14px',
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr',
                          gap: '10px',
                        }}
                      >
                        <div>
                          <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                            Stock Teórico Silo
                          </div>
                          <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a' }}>
                            {fmtNum(stockTeoricoSinAjuste)} Lts
                          </div>
                        </div>
                        <div>
                          <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                            Ajuste / Merma Resultante
                          </div>
                          <div style={{ fontSize: '16px', fontWeight: 900, color: ajusteCalculado < 0 ? '#dc2626' : ajusteCalculado > 0 ? '#059669' : '#475569' }}>
                            {ajusteCalculado > 0 ? '+' : ''}{fmtNum(ajusteCalculado)} Lts
                          </div>
                        </div>
                      </div>
                    </div>

                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
                      Stock Físico Real Final en Silos (Lts):
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="Ej: 0"
                      value={stockFisicoFinalInput}
                      onChange={(e) => setStockFisicoFinalInput(e.target.value)}
                      style={{
                        width: '100%',
                        height: '40px',
                        padding: '0 12px',
                        borderRadius: '8px',
                        border: '1.5px solid #cbd5e1',
                        fontSize: '15px',
                        fontWeight: 800,
                        color: '#0f172a',
                        marginBottom: '12px',
                        boxSizing: 'border-box',
                      }}
                    />

                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
                      Motivo / Observación (Auditoría):
                    </label>
                    <textarea
                      rows={2}
                      value={motivoAjusteFinalInput}
                      onChange={(e) => setMotivoAjusteFinalInput(e.target.value)}
                      placeholder="Ej: Cierre de semana — merma operativa / limpieza de silo"
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        border: '1.5px solid #cbd5e1',
                        fontSize: '12.5px',
                        color: '#0f172a',
                        marginBottom: '16px',
                        boxSizing: 'border-box',
                        resize: 'vertical',
                      }}
                    />

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      {ajusteFinalSilo !== 0 ? (
                        <button
                          type="button"
                          disabled={mutationAjusteFinalSilo.isPending}
                          onClick={() => mutationAjusteFinalSilo.mutate({ ajusteLitros: 0, motivo: '' })}
                          style={{
                            height: '36px',
                            padding: '0 12px',
                            borderRadius: '8px',
                            fontWeight: 700,
                            fontSize: '11.5px',
                            background: '#fef2f2',
                            color: '#dc2626',
                            border: '1px solid #fecaca',
                            cursor: 'pointer',
                          }}
                        >
                          Quitar Ajuste (0)
                        </button>
                      ) : <span />}

                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          type="button"
                          onClick={() => setModalAjusteFinal(false)}
                          className="btn btn-outline"
                          style={{ height: '38px', padding: '0 14px', borderRadius: '8px', fontWeight: 700 }}
                        >
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          disabled={mutationAjusteFinalSilo.isPending}
                          style={{
                            height: '38px',
                            padding: '0 16px',
                            borderRadius: '8px',
                            fontWeight: 800,
                            background: 'linear-gradient(135deg, #d97706 0%, #b45309 100%)',
                            color: '#ffffff',
                            border: 'none',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          {mutationAjusteFinalSilo.isPending ? (
                            <>
                              <i className="fa-solid fa-spinner fa-spin"></i> Guardando...
                            </>
                          ) : (
                            <>
                              <i className="fa-solid fa-check"></i> Aplicar Ajuste
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </form>
                </div>
              </div>
            );
          })()}
        </>
      )}
    </div>
  );
};

export default BalanceLechePage;
