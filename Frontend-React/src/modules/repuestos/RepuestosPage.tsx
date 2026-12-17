import { getHoyLocalYMD } from '@/utils/fechaLocal';
import React, { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { repuestosApi } from '@/api/repuestos.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect, type SelectOption } from '@/components/common/SearchableSelect';
import { confirmDeleteOrDeactivate } from '@/lib/sweetalert';
import { CamionSelect } from '@/components/selectors';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import type {
  RepuestoDto,
  GuardarRepuestoDto,
  MovimientoRepuestoDto,
  RegistrarMovimientoRepuestoDto,
} from '@/types';

export const RepuestosPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { canCreate, canEdit, canDelete } = useModulePermissions('REPUESTOS');

  const [activeTab, setActiveTab] = useState<'catalogo' | 'movimientos'>('catalogo');
  const [filtroCategoria, setFiltroCategoria] = useState<string>('');
  const [soloStockBajo, setSoloStockBajo] = useState<boolean>(false);
  const [filtroTipoMov, setFiltroTipoMov] = useState<string>('');
  const [filtroCamionMov, setFiltroCamionMov] = useState<number | undefined>(undefined);
  const [modalRepuesto, setModalRepuesto] = useState(false);
  const [modoEdicionId, setModoEdicionId] = useState<number | null>(null);
  const [modalMovimiento, setModalMovimiento] = useState(false);

  // Form Repuesto
  const initialFormRepuesto: GuardarRepuestoDto = {
    codigo: '',
    nombre: '',
    categoria: 'LUBRICANTES',
    stockActual: 0,
    stockMinimo: 2,
    costoUnitarioUSD: 0,
    ubicacionAlmacen: '',
    activo: true,
  };
  const [formRepuesto, setFormRepuesto] = useState<GuardarRepuestoDto>(initialFormRepuesto);

  // Form Movimiento
  const initialFormMovimiento: RegistrarMovimientoRepuestoDto = {
    repuestoId: 0,
    tipoMovimiento: 'SALIDA_MANTENIMIENTO',
    cantidad: 1,
    costoUnitarioUSD: 0,
    camionId: undefined,
    fecha: getHoyLocalYMD(),
    observaciones: '',
  };
  const [formMovimiento, setFormMovimiento] = useState<RegistrarMovimientoRepuestoDto>(initialFormMovimiento);

  // Queries
  const { data: repuestos = [], isLoading: loadingRepuestos, refetch: refetchRepuestos } = useQuery<RepuestoDto[]>({
    queryKey: ['repuestos', filtroCategoria],
    queryFn: () => repuestosApi.getRepuestos(filtroCategoria || undefined),
  });

  const { data: movimientos = [], isLoading: loadingMovimientos } = useQuery<MovimientoRepuestoDto[]>({
    queryKey: ['repuestos-movimientos'],
    queryFn: () => repuestosApi.getMovimientos(),
  });

  const categoriaOptions: SelectOption[] = [
    { value: 'LUBRICANTES', label: 'Lubricantes / Aceites' },
    { value: 'FILTROS', label: 'Filtros (Aceite, Diésel, Aire)' },
    { value: 'CAUCHOS', label: 'Cauchos / Neumáticos' },
    { value: 'MOTOR', label: 'Motor / Inyección' },
    { value: 'FRENOS', label: 'Frenos y Suspensión' },
    { value: 'ELECTRICIDAD', label: 'Electricidad / Baterías' },
    { value: 'OTROS', label: 'Otros Repuestos' },
  ];

  const repuestoOptions: SelectOption[] = useMemo(
    () =>
      repuestos.map((r) => ({
        value: r.id,
        label: r.nombre,
        subLabel: `Categoría: ${r.categoria}`,
        badge: `Stock: ${r.stockActual}`,
      })),
    [repuestos]
  );

  // Mutaciones
  const mutationGuardarRepuesto = useMutation({
    mutationFn: (dto: GuardarRepuestoDto) =>
      modoEdicionId ? repuestosApi.actualizar(modoEdicionId, dto) : repuestosApi.crear(dto),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Repuesto guardado exitosamente');
      queryClient.invalidateQueries({ queryKey: ['repuestos'] });
      cerrarModalRepuesto();
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al guardar repuesto');
    },
  });

  const mutationEliminarRepuesto = useMutation({
    mutationFn: (id: number) => repuestosApi.eliminar(id),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Repuesto eliminado');
      queryClient.invalidateQueries({ queryKey: ['repuestos'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al eliminar repuesto');
    },
  });

  const mutationMovimiento = useMutation({
    mutationFn: (dto: RegistrarMovimientoRepuestoDto) => repuestosApi.registrarMovimiento(dto),
    onSuccess: (data) => {
      toast.success(data.message || 'Movimiento de repuesto registrado');
      queryClient.invalidateQueries({ queryKey: ['repuestos'] });
      queryClient.invalidateQueries({ queryKey: ['repuestos-movimientos'] });
      setModalMovimiento(false);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al registrar movimiento');
    },
  });

  const abrirModalCrearRepuesto = () => {
    setModoEdicionId(null);
    setFormRepuesto(initialFormRepuesto);
    setModalRepuesto(true);
  };

  const abrirModalEditarRepuesto = (item: RepuestoDto) => {
    setModoEdicionId(item.id);
    setFormRepuesto({
      codigo: item.codigo,
      nombre: item.nombre,
      categoria: item.categoria,
      stockActual: item.stockActual,
      stockMinimo: item.stockMinimo,
      costoUnitarioUSD: item.costoUnitarioUSD,
      ubicacionAlmacen: item.ubicacionAlmacen || '',
      activo: item.activo,
    });
    setModalRepuesto(true);
  };

  const cerrarModalRepuesto = () => {
    setModalRepuesto(false);
    setModoEdicionId(null);
  };

  const abrirModalMovimientoConTipo = (tipo: 'ENTRADA_COMPRA' | 'SALIDA_MANTENIMIENTO' | 'AJUSTE') => {
    setFormMovimiento({
      ...initialFormMovimiento,
      tipoMovimiento: tipo,
      repuestoId: repuestos[0]?.id || 0,
      costoUnitarioUSD: repuestos[0]?.costoUnitarioUSD || 0,
    });
    setModalMovimiento(true);
  };

  // KPIs
  const totalRepuestos = repuestos.length;
  const stockCriticoCount = repuestos.filter((r) => r.stockActual <= r.stockMinimo).length;
  const valorizadoAlmacenUSD = repuestos.reduce((acc, r) => acc + (r.stockActual * (r.costoUnitarioUSD || 0)), 0);

  const repuestosFiltrados = useMemo(
    () => (soloStockBajo ? repuestos.filter((r) => r.stockActual <= r.stockMinimo) : repuestos),
    [repuestos, soloStockBajo]
  );

  const movimientosFiltrados = useMemo(
    () =>
      movimientos.filter((m) => {
        if (filtroTipoMov && String(m.tipoMovimiento || '').toUpperCase() !== filtroTipoMov) return false;
        if (filtroCamionMov && Number(m.camionId || 0) !== filtroCamionMov) return false;
        return true;
      }),
    [movimientos, filtroTipoMov, filtroCamionMov]
  );

  const columnsCatalogo: ColumnDef<RepuestoDto>[] = [
    {
      header: 'REPUESTO',
      accessorKey: 'nombre',
      sortable: true,
      cell: (row) => (
        <div style={{ fontWeight: 800, color: '#0f172a' }}>{row.nombre}</div>
      ),
    },
    {
      header: 'CATEGORÍA',
      accessorKey: 'categoria',
      sortable: true,
      width: '150px',
      cell: (row) => (
        <span className="badge" style={{ background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', fontWeight: 800 }}>
          {row.categoria}
        </span>
      ),
    },
    {
      header: 'STOCK',
      accessorKey: 'stockActual',
      sortable: true,
      width: '110px',
      cell: (row) => {
        const esBajo = row.stockActual <= row.stockMinimo;
        return (
          <span
            style={{
              fontWeight: 900,
              fontFamily: 'monospace',
              fontSize: '14px',
              color: esBajo ? '#dc2626' : '#059669',
            }}
          >
            {row.stockActual}
            {esBajo && <i className="fa-solid fa-triangle-exclamation" style={{ marginLeft: '6px', color: '#f59e0b', fontSize: '12px' }}></i>}
          </span>
        );
      },
    },
    {
      header: 'MÍNIMO',
      accessorKey: 'stockMinimo',
      width: '100px',
      cell: (row) => <span style={{ color: '#64748b', fontWeight: 600 }}>{row.stockMinimo}</span>,
    },
    {
      header: 'COSTO (USD)',
      accessorKey: 'costoUnitarioUSD',
      sortable: true,
      width: '120px',
      cell: (row) => (
        <span style={{ fontWeight: 800, color: '#059669', fontFamily: 'monospace' }}>
          ${Number(row.costoUnitarioUSD || 0).toFixed(2)}
        </span>
      ),
    },
    {
      header: 'ACCIONES',
      width: '90px',
      cell: (row) => (
        <div style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
          {canEdit && (
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => abrirModalEditarRepuesto(row)}
              title="Editar repuesto"
              style={{ height: '30px', width: '30px', padding: 0, borderRadius: '6px' }}
            >
              <i className="fa-solid fa-pen-to-square" style={{ fontSize: '11px' }}></i>
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={async () => {
                if (await confirmDeleteOrDeactivate('Eliminar el repuesto', row.nombre)) {
                  mutationEliminarRepuesto.mutate(row.id);
                }
              }}
              title="Eliminar"
              style={{ height: '30px', width: '30px', padding: 0, borderRadius: '6px', color: '#ef4444', borderColor: '#fca5a5' }}
            >
              <i className="fa-solid fa-trash-can" style={{ fontSize: '11px' }}></i>
            </button>
          )}
        </div>
      ),
    },
  ];

  const columnsMovimientos: ColumnDef<MovimientoRepuestoDto>[] = [
    {
      header: 'FECHA',
      accessorKey: 'fecha',
      sortable: true,
      width: '105px',
      cell: (row) => (
        <strong style={{ color: '#0f172a', fontSize: '13px', fontWeight: 700 }}>
          {row.fecha ? row.fecha.split('T')[0] : '-'}
        </strong>
      ),
    },
    {
      header: 'TIPO',
      accessorKey: 'tipoMovimiento',
      sortable: true,
      width: '140px',
      cell: (row) => {
        const tipo = String(row.tipoMovimiento || '').toUpperCase();
        const esEntrada = tipo === 'ENTRADA_COMPRA';
        const esAjuste = tipo.includes('AJUSTE');
        const bg = esEntrada ? '#ecfdf5' : esAjuste ? '#eff6ff' : '#fef2f2';
        const color = esEntrada ? '#059669' : esAjuste ? '#1d4ed8' : '#dc2626';
        const border = esEntrada ? '#a7f3d0' : esAjuste ? '#bfdbfe' : '#fecaca';
        const icon = esEntrada ? 'fa-arrow-down' : esAjuste ? 'fa-sliders' : 'fa-arrow-up';
        const label = esEntrada ? 'Compra / Ingreso' : esAjuste ? 'Ajuste de Inventario' : 'Salida a Camión';
        return (
          <span
            className="badge"
            style={{
              background: bg,
              color,
              border: `1px solid ${border}`,
              fontWeight: 800,
            }}
          >
            <i className={`fa-solid ${icon}`} style={{ marginRight: '4px' }}></i>
            {label}
          </span>
        );
      },
    },
    {
      header: 'REPUESTO',
      accessorKey: 'repuestoNombre',
      cell: (row) => (
          <div style={{ fontWeight: 800, color: '#0f172a' }}>{row.repuestoNombre}</div>
      ),
    },
    {
      header: 'CANTIDAD',
      accessorKey: 'cantidad',
      sortable: true,
      width: '110px',
      cell: (row) => (
        <span style={{ fontWeight: 800, color: '#0f172a', fontFamily: 'monospace', fontSize: '14px' }}>
          {row.cantidad} unid.
        </span>
      ),
    },
    {
      header: 'DESTINO / CAMIÓN',
      accessorKey: 'camionPlaca',
      cell: (row) => (
        <span style={{ fontWeight: 700, color: '#334155' }}>
          {row.camionPlaca ? (
            <span>
              <i className="fa-solid fa-truck" style={{ color: '#2563eb', marginRight: '6px' }}></i>
              {row.camionPlaca}
            </span>
          ) : (
            'Almacén General'
          )}
        </span>
      ),
    },
    {
      header: 'COSTO TOTAL',
      cell: (row) => {
        const total = (row.cantidad || 0) * (row.costoUnitarioUSD || 0);
        return (
          <span style={{ fontWeight: 800, color: '#059669', fontFamily: 'monospace' }}>
            ${total.toFixed(2)}
          </span>
        );
      },
    },
    {
      header: 'OBSERVACIÓN',
      accessorKey: 'observaciones',
      cell: (row) => <span style={{ color: '#475569', fontSize: '12px' }}>{row.observaciones || '-'}</span>,
    },
  ];

  return (
    <section id="tab-repuestos" className="tab-content" style={{ display: 'block' }}>
      {/* CABECERA COMPACTA */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 m-0">
            <i className="fa-solid fa-boxes-stacked text-emerald-600"></i>
            Inventario de Repuestos y Almacén
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 mb-0">
            Control de existencias, alertas de stock mínimo y kárdex de salidas a la flota.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {canCreate && (
            <button
              type="button"
              onClick={() => abrirModalMovimientoConTipo('SALIDA_MANTENIMIENTO')}
              className="h-9 px-3.5 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-arrow-up-from-bracket"></i> Salida a Camión
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => abrirModalMovimientoConTipo('ENTRADA_COMPRA')}
              className="h-9 px-3.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-cart-plus"></i> Entrada / Compra
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={abrirModalCrearRepuesto}
              className="h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs inline-flex items-center gap-1.5 cursor-pointer border-0"
            >
              <i className="fa-solid fa-plus"></i> Nuevo Repuesto
            </button>
          )}
        </div>
      </div>

      {/* KPIS DE STOCK (CLICABLES) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 mb-5">
        <div
          onClick={() => {
            setActiveTab('catalogo');
            setSoloStockBajo(false);
          }}
          role="button"
          tabIndex={0}
          className={`kpi-card glass-emerald cursor-pointer transition-all ${activeTab === 'catalogo' && !soloStockBajo ? 'ring-2 ring-emerald-500' : ''}`}
        >
          <div className="kpi-icon-wrap">
            <i className="fa-solid fa-boxes-packing"></i>
          </div>
          <div className="kpi-content">
            <span className="kpi-title">Total Repuestos</span>
            <div className="kpi-value">{totalRepuestos}</div>
            <span className="kpi-foot">Ítems catalogados</span>
          </div>
        </div>

        <div
          onClick={() => {
            setActiveTab('catalogo');
            setSoloStockBajo((prev) => !prev);
          }}
          role="button"
          tabIndex={0}
          className={`kpi-card glass-amber cursor-pointer transition-all ${soloStockBajo ? 'ring-2 ring-amber-500' : ''}`}
        >
          <div className="kpi-icon-wrap">
            <i className="fa-solid fa-triangle-exclamation"></i>
          </div>
          <div className="kpi-content">
            <span className="kpi-title">Stock Mínimo / Alerta</span>
            <div className="kpi-value" style={{ color: stockCriticoCount > 0 ? '#d97706' : '#059669' }}>
              {stockCriticoCount}
            </div>
            <span className="kpi-foot" style={{ color: stockCriticoCount > 0 ? '#b45309' : '#059669', fontWeight: 700 }}>
              {stockCriticoCount > 0 ? 'Clic para filtrar reposición' : 'Existencias saludables'}
            </span>
          </div>
        </div>

        <div className="kpi-card glass-blue">
          <div className="kpi-icon-wrap">
            <i className="fa-solid fa-dollar-sign"></i>
          </div>
          <div className="kpi-content">
            <span className="kpi-title">Valorizado Almacén</span>
            <div className="kpi-value">${valorizadoAlmacenUSD.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            <span className="kpi-foot">Capital en existencias</span>
          </div>
        </div>
      </div>

      {/* SUB-PESTAÑAS */}
      <div className="flex flex-wrap gap-1.5 mb-4 border-b-2 border-slate-200 pb-0.5">
        <button
          type="button"
          onClick={() => setActiveTab('catalogo')}
          style={{
            border: 'none',
            borderBottom: activeTab === 'catalogo' ? '3px solid #10b981' : '3px solid transparent',
            background: 'transparent',
            fontWeight: 800,
            fontSize: '13px',
            color: activeTab === 'catalogo' ? '#059669' : '#64748b',
            padding: '8px 14px',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '7px',
          }}
        >
          <i className="fa-solid fa-list-check"></i> Catálogo y Stock ({repuestosFiltrados.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('movimientos')}
          style={{
            border: 'none',
            borderBottom: activeTab === 'movimientos' ? '3px solid #10b981' : '3px solid transparent',
            background: 'transparent',
            fontWeight: 800,
            fontSize: '13px',
            color: activeTab === 'movimientos' ? '#059669' : '#64748b',
            padding: '8px 14px',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '7px',
          }}
        >
          <i className="fa-solid fa-clock-rotate-left"></i> Historial / Kárdex ({movimientosFiltrados.length})
        </button>
      </div>

      {activeTab === 'catalogo' ? (
        <DataTable
          data={repuestosFiltrados}
          columns={columnsCatalogo}
          isLoading={loadingRepuestos}
          searchPlaceholder="Buscar repuesto por código, nombre o ubicación..."
          exportFileName="catalogo_repuestos"
          searchFilter={(row, term) =>
            Boolean(
              row.codigo.toLowerCase().includes(term) ||
              row.nombre.toLowerCase().includes(term) ||
              row.categoria.toLowerCase().includes(term) ||
              (row.ubicacionAlmacen && row.ubicacionAlmacen.toLowerCase().includes(term))
            )
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSoloStockBajo((p) => !p)}
                className={`h-9 px-3 rounded-lg border text-xs font-extrabold cursor-pointer transition-all ${
                  soloStockBajo
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white text-amber-700 border-amber-300 hover:bg-amber-50'
                }`}
              >
                <i className="fa-solid fa-triangle-exclamation mr-1"></i>
                Stock Bajo ({stockCriticoCount})
              </button>
              <div className="min-w-[200px]">
                <SearchableSelect
                  options={[{ value: '', label: 'Todas las Categorías' }, ...categoriaOptions]}
                  value={filtroCategoria}
                  onChange={(val) => setFiltroCategoria(String(val || ''))}
                  placeholder="Todas las Categorías"
                  allowClear={true}
                />
              </div>
              {(filtroCategoria || soloStockBajo) && (
                <button
                  type="button"
                  onClick={() => {
                    setFiltroCategoria('');
                    setSoloStockBajo(false);
                  }}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <i className="fa-solid fa-filter-circle-xmark"></i> Limpiar
                </button>
              )}
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => refetchRepuestos()}
                style={{ height: '36px', padding: '0 12px' }}
                title="Refrescar"
              >
                <i className="fa-solid fa-arrows-rotate"></i>
              </button>
            </div>
          }
        />
      ) : (
        <DataTable
          data={movimientosFiltrados}
          columns={columnsMovimientos}
          isLoading={loadingMovimientos}
          searchPlaceholder="Buscar por repuesto, código, camión u observaciones..."
          exportFileName="kardex_repuestos"
          searchFilter={(row, term) =>
            Boolean(
              (row.repuestoNombre && row.repuestoNombre.toLowerCase().includes(term)) ||
              (row.repuestoCodigo && row.repuestoCodigo.toLowerCase().includes(term)) ||
              (row.camionPlaca && row.camionPlaca.toLowerCase().includes(term)) ||
              (row.observaciones && row.observaciones.toLowerCase().includes(term))
            )
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-[180px]">
                <SearchableSelect
                  options={[
                    { value: '', label: 'Todos los Movimientos' },
                    { value: 'ENTRADA_COMPRA', label: 'Entrada / Compra' },
                    { value: 'SALIDA_MANTENIMIENTO', label: 'Salida a Camión' },
                    { value: 'AJUSTE', label: 'Ajuste de Inventario' },
                  ]}
                  value={filtroTipoMov}
                  onChange={(val) => setFiltroTipoMov(String(val || ''))}
                  placeholder="Todos los Movimientos"
                  allowClear={true}
                />
              </div>
              <div className="min-w-[200px]">
                <CamionSelect
                  value={filtroCamionMov}
                  onChange={(id) => setFiltroCamionMov(id || undefined)}
                  placeholder="Filtrar por camión..."
                />
              </div>
              {(filtroTipoMov || filtroCamionMov) && (
                <button
                  type="button"
                  onClick={() => {
                    setFiltroTipoMov('');
                    setFiltroCamionMov(undefined);
                  }}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <i className="fa-solid fa-filter-circle-xmark"></i> Limpiar
                </button>
              )}
            </div>
          }
        />
      )}

      {/* MODAL CREAR / EDITAR REPUESTO */}
      {modalRepuesto && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <div className="w-full max-w-[540px] bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div className="bg-gradient-to-r from-slate-900 to-slate-800 px-5 py-4 text-white flex items-center justify-between rounded-t-2xl shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 flex items-center justify-center text-base shrink-0">
                  <i className="fa-solid fa-boxes-stacked"></i>
                </div>
                <div>
                  <h3 className="m-0 text-base font-extrabold text-white">
                    {modoEdicionId ? 'Editar Repuesto' : 'Nuevo Repuesto'}
                  </h3>
                  <p className="m-0 text-xs text-slate-300">
                    Catálogo de piezas, lubricantes y umbrales de stock mínimo
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={cerrarModalRepuesto}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white border-0 flex items-center justify-center text-base cursor-pointer"
                aria-label="Cerrar"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!formRepuesto.nombre.trim()) {
                  toast.error('Ingresa el nombre del repuesto o lubricante');
                  return;
                }
                const prefijo = (formRepuesto.categoria || 'REP').slice(0, 3).toUpperCase();
                const codigoAuto =
                  formRepuesto.codigo?.trim() ||
                  `${prefijo}-${String(Date.now()).slice(-5)}`;
                mutationGuardarRepuesto.mutate({
                  ...formRepuesto,
                  codigo: codigoAuto,
                  nombre: formRepuesto.nombre.trim(),
                  ubicacionAlmacen: formRepuesto.ubicacionAlmacen || '',
                });
              }}
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 overflow-y-auto space-y-4">
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Nombre del Repuesto / Lubricante *
                  </label>
                  <input
                    type="text"
                    className="form-input"
                    required
                    placeholder="Ej: Aceite 15W40, Filtro de Diésel, Caucho 295/80..."
                    value={formRepuesto.nombre}
                    onChange={(e) => setFormRepuesto({ ...formRepuesto, nombre: e.target.value })}
                    style={{ height: '40px', fontWeight: 600 }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Categoría *
                  </label>
                  <SearchableSelect
                    options={categoriaOptions}
                    value={formRepuesto.categoria}
                    onChange={(val) => setFormRepuesto({ ...formRepuesto, categoria: String(val || 'OTROS') })}
                    allowClear={false}
                    required
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                      {modoEdicionId ? 'Stock Actual' : 'Stock Inicial'}
                    </label>
                    <input
                      type="number"
                      className="form-input"
                      value={formRepuesto.stockActual}
                      onChange={(e) => setFormRepuesto({ ...formRepuesto, stockActual: Number(e.target.value) || 0 })}
                      style={{ height: '40px', fontWeight: 800 }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                      Stock Mínimo
                    </label>
                    <input
                      type="number"
                      className="form-input"
                      value={formRepuesto.stockMinimo}
                      onChange={(e) => setFormRepuesto({ ...formRepuesto, stockMinimo: Number(e.target.value) || 0 })}
                      style={{ height: '40px' }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                      Costo USD ($)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      className="form-input"
                      value={formRepuesto.costoUnitarioUSD}
                      onChange={(e) => setFormRepuesto({ ...formRepuesto, costoUnitarioUSD: Number(e.target.value) || 0 })}
                      style={{ height: '40px', fontWeight: 800, color: '#059669' }}
                    />
                  </div>
                </div>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 rounded-b-2xl flex justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={cerrarModalRepuesto}
                  className="h-9 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={mutationGuardarRepuesto.isPending}
                  className="h-9 px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 border-0 cursor-pointer disabled:opacity-60"
                >
                  <i className="fa-solid fa-floppy-disk"></i>
                  {mutationGuardarRepuesto.isPending ? 'Guardando...' : modoEdicionId ? 'Actualizar' : 'Guardar Repuesto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL MOVIMIENTO REPUESTO (ENTRADA / SALIDA) */}
      {modalMovimiento && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1000,
            background: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
        >
          <div className="w-full max-w-[520px] bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col">
            <div
              className={`px-5 py-4 text-white flex items-center justify-between rounded-t-2xl shrink-0 bg-gradient-to-r ${
                formMovimiento.tipoMovimiento === 'ENTRADA_COMPRA'
                  ? 'from-emerald-950 to-slate-900'
                  : 'from-rose-950 to-slate-900'
              }`}
            >
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl border flex items-center justify-center text-base shrink-0 ${
                    formMovimiento.tipoMovimiento === 'ENTRADA_COMPRA'
                      ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                      : 'bg-rose-500/20 border-rose-400/40 text-rose-300'
                  }`}
                >
                  <i className={`fa-solid ${formMovimiento.tipoMovimiento === 'ENTRADA_COMPRA' ? 'fa-cart-plus' : 'fa-arrow-up-from-bracket'}`}></i>
                </div>
                <div>
                  <h3 className="m-0 text-base font-extrabold text-white">
                    {formMovimiento.tipoMovimiento === 'ENTRADA_COMPRA'
                      ? 'Registrar Entrada / Compra'
                      : 'Registrar Salida a Camión'}
                  </h3>
                  <p className="m-0 text-xs text-slate-300">
                    {formMovimiento.tipoMovimiento === 'ENTRADA_COMPRA'
                      ? 'Reposición de stock y actualización de costo unitario'
                      : 'Despacho de repuesto o aceite asignado a una unidad'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalMovimiento(false)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white border-0 flex items-center justify-center text-base cursor-pointer"
                aria-label="Cerrar"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (formMovimiento.repuestoId === 0 || formMovimiento.cantidad <= 0) {
                  toast.error('Seleccione un repuesto y una cantidad válida');
                  return;
                }
                if (formMovimiento.tipoMovimiento === 'SALIDA_MANTENIMIENTO' && !formMovimiento.camionId) {
                  toast.error('Seleccione el camión cisterna receptor');
                  return;
                }
                mutationMovimiento.mutate(formMovimiento);
              }}
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 overflow-y-auto">
              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  Repuesto a mover *
                </label>
                <SearchableSelect
                  options={repuestoOptions}
                  value={formMovimiento.repuestoId || ''}
                  onChange={(val) => {
                    const rId = Number(val) || 0;
                    const rep = repuestos.find((r) => r.id === rId);
                    setFormMovimiento({
                      ...formMovimiento,
                      repuestoId: rId,
                      costoUnitarioUSD: rep?.costoUnitarioUSD || 0,
                    });
                  }}
                  placeholder="-- Seleccionar Repuesto --"
                  allowClear={false}
                  required
                />
              </div>

              {formMovimiento.tipoMovimiento === 'SALIDA_MANTENIMIENTO' && (
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Camión Cisterna Receptor *
                  </label>
                  <CamionSelect
                    value={formMovimiento.camionId}
                    onChange={(id) => setFormMovimiento({ ...formMovimiento, camionId: id })}
                    placeholder="-- Seleccionar Camión Cisterna --"
                    required
                  />
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Cantidad *
                  </label>
                  <input
                    type="number"
                    min="1"
                    className="form-input"
                    required
                    value={formMovimiento.cantidad}
                    onChange={(e) => setFormMovimiento({ ...formMovimiento, cantidad: Number(e.target.value) || 1 })}
                    style={{ height: '38px', fontWeight: 800, fontSize: '15px' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                    Costo Unitario ($)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    className="form-input"
                    value={formMovimiento.costoUnitarioUSD}
                    onChange={(e) => setFormMovimiento({ ...formMovimiento, costoUnitarioUSD: Number(e.target.value) || 0 })}
                    style={{ height: '38px', fontWeight: 800, color: '#059669' }}
                  />
                </div>
              </div>

              <div style={{ marginBottom: '4px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '6px' }}>
                  Observaciones / Justificación
                </label>
                <input
                  type="text"
                  className="form-input"
                  placeholder={
                    formMovimiento.tipoMovimiento === 'ENTRADA_COMPRA'
                      ? 'Ej: Factura #123, proveedor o nota de compra...'
                      : 'Ej: Cambio preventivo de aceite / filtro...'
                  }
                  value={formMovimiento.observaciones}
                  onChange={(e) => setFormMovimiento({ ...formMovimiento, observaciones: e.target.value })}
                  style={{ height: '38px' }}
                />
              </div>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 rounded-b-2xl flex justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setModalMovimiento(false)}
                  className="h-9 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={mutationMovimiento.isPending}
                  className={`h-9 px-5 rounded-lg text-white text-xs font-extrabold inline-flex items-center gap-1.5 border-0 cursor-pointer disabled:opacity-60 ${
                    formMovimiento.tipoMovimiento === 'ENTRADA_COMPRA'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  <i className="fa-solid fa-check"></i>
                  {mutationMovimiento.isPending ? 'Registrando...' : 'Confirmar Movimiento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
