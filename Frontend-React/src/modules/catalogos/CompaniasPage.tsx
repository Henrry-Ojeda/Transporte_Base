import React, { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { catalogosApi } from '@/api/catalogos.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { SearchableSelect, type SelectOption } from '@/components/common/SearchableSelect';
import { confirmDeleteOrDeactivate } from '@/lib/sweetalert';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import { LeafletMapPicker } from '@/components/maps/LeafletMapPicker';
import type { CompaniaDto, GuardarCompaniaDto } from '@/types';

const DIAS_APERTURA_OPTIONS: SelectOption[] = [
  { value: 'Martes', label: 'Martes (Por defecto)' },
  { value: 'Miércoles', label: 'Miércoles' },
  { value: 'Jueves', label: 'Jueves' },
  { value: 'Viernes', label: 'Viernes' },
  { value: 'Sábado', label: 'Sábado' },
  { value: 'Domingo', label: 'Domingo' },
  { value: 'Lunes', label: 'Lunes' },
];

const DIAS_CIERRE_OPTIONS: SelectOption[] = [
  { value: 'Lunes', label: 'Lunes (Por defecto)' },
  { value: 'Martes', label: 'Martes' },
  { value: 'Miércoles', label: 'Miércoles' },
  { value: 'Jueves', label: 'Jueves' },
  { value: 'Viernes', label: 'Viernes' },
  { value: 'Sábado', label: 'Sábado' },
  { value: 'Domingo', label: 'Domingo' },
];

const SERVICIO_OPTIONS: SelectOption[] = [
  { value: '1', label: 'RUTA (Por defecto)' },
  { value: '2', label: 'TRANSPORTE' },
];

export const CompaniasPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { canCreate, canEdit, canDelete } = useModulePermissions('COMPANIAS');

  const [modalAbierto, setModalAbierto] = useState(false);
  const [modalPrecio, setModalPrecio] = useState(false);
  const [filtroEstado, setFiltroEstado] = useState<'OPERATIVAS' | 'INACTIVAS' | 'TODAS'>('OPERATIVAS');
  const [filtroServicio, setFiltroServicio] = useState<'TODOS' | '1' | '2'>('TODOS');
  const [soloSinGps, setSoloSinGps] = useState(false);
  const [companiaSeleccionada, setCompaniaSeleccionada] = useState<CompaniaDto | null>(null);
  const [nuevoPrecio, setNuevoPrecio] = useState<number>(0);
  const [modoEdicionId, setModoEdicionId] = useState<number | null>(null);

  const initialForm: GuardarCompaniaDto = {
    nombre: '',
    rif: '',
    direccion: '',
    latitud: null,
    longitud: null,
    telefono: '',
    contacto: '',
    tipoServicioId: 1,
    precioLitroUSD: 0,
    diaAperturaSemana: 'Martes',
    diaCierreSemana: 'Lunes',
    activo: true,
    esPrincipal: false,
  };
  const [form, setForm] = useState<GuardarCompaniaDto>(initialForm);

  // Queries
  const { data: companias = [], isLoading } = useQuery<CompaniaDto[]>({
    queryKey: ['companias'],
    queryFn: () => catalogosApi.getCompanias(false),
  });

  const { operativasCount, inactivasCount, sinGpsCount, rutaCount, transporteCount, companiasFiltradas } = useMemo(() => {
    const ops = companias.filter((c) => c.activo);
    const inacts = companias.filter((c) => !c.activo);
    const sinGps = ops.filter((c) => c.latitud == null || c.longitud == null).length;
    const baseEstado = companias.filter((c) => {
      if (filtroEstado === 'OPERATIVAS') return c.activo;
      if (filtroEstado === 'INACTIVAS') return !c.activo;
      return true;
    });
    const rCount = baseEstado.filter((c) => Number(c.tipoServicioId ?? 1) !== 2).length;
    const tCount = baseEstado.filter((c) => Number(c.tipoServicioId ?? 1) === 2).length;
    const list = baseEstado.filter((c) => {
      if (filtroServicio === '1' && Number(c.tipoServicioId ?? 1) === 2) return false;
      if (filtroServicio === '2' && Number(c.tipoServicioId ?? 1) !== 2) return false;
      if (soloSinGps && c.latitud != null && c.longitud != null) return false;
      return true;
    });
    return {
      operativasCount: ops.length,
      inactivasCount: inacts.length,
      sinGpsCount: sinGps,
      rutaCount: rCount,
      transporteCount: tCount,
      companiasFiltradas: list,
    };
  }, [companias, filtroEstado, filtroServicio, soloSinGps]);

  // Mutaciones
  const guardarMutation = useMutation({
    mutationFn: (dto: GuardarCompaniaDto) => {
      const tieneCoords = dto.latitud != null && dto.longitud != null && !Number.isNaN(Number(dto.latitud)) && !Number.isNaN(Number(dto.longitud));
      const payload: GuardarCompaniaDto = {
        ...dto,
        encargado: dto.contacto || dto.encargado,
        tipoServicioId: dto.tipoServicioId && dto.tipoServicioId > 0 ? dto.tipoServicioId : 1,
        precioCompraLitroUSD: dto.precioLitroUSD,
        diaAperturaSemana: dto.diaAperturaSemana || 'Martes',
        diaCierreSemana: dto.diaCierreSemana || 'Lunes',
        latitud: tieneCoords ? Number(dto.latitud) : null,
        longitud: tieneCoords ? Number(dto.longitud) : null,
        limpiarCoordenadas: !tieneCoords,
      };
      return modoEdicionId ? catalogosApi.actualizarCompania(modoEdicionId, payload) : catalogosApi.crearCompania(payload);
    },
    onSuccess: (data: any) => {
      toast.success(data.message || 'Compañía guardada');
      queryClient.invalidateQueries({ queryKey: ['companias'] });
      queryClient.invalidateQueries({ queryKey: ['companias-mapa-live'] });
      queryClient.invalidateQueries({ queryKey: ['companias-mapa-hist'] });
      queryClient.invalidateQueries({ queryKey: ['companias-activas-cobranza'] });
      queryClient.invalidateQueries({ queryKey: ['companias-cobranzas-semanas'] });
      queryClient.invalidateQueries({ queryKey: ['companias-abonos-historial'] });
      cerrarModal();
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al guardar compañía');
    },
  });

  const precioMutation = useMutation({
    mutationFn: ({ id, precio }: { id: number; precio: number }) =>
      catalogosApi.actualizarPrecioCompania(id, precio),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Precio de compra actualizado');
      queryClient.invalidateQueries({ queryKey: ['companias'] });
      setModalPrecio(false);
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al actualizar precio');
    },
  });

  const eliminarMutation = useMutation({
    mutationFn: (id: number) => catalogosApi.eliminarCompania(id),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Compañía desactivada');
      queryClient.invalidateQueries({ queryKey: ['companias'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al desactivar');
    },
  });

  const abrirModalCrear = () => {
    setModoEdicionId(null);
    setForm(initialForm);
    setModalAbierto(true);
  };

  const abrirModalEditar = (item: CompaniaDto) => {
    setModoEdicionId(item.id);
    setForm({
      nombre: item.nombre,
      rif: item.rif || '',
      direccion: item.direccion || '',
      latitud: item.latitud ?? null,
      longitud: item.longitud ?? null,
      telefono: item.telefono || '',
      contacto: item.contacto || item.encargado || '',
      tipoServicioId: Number(item.tipoServicioId || 1),
      precioLitroUSD: item.precioCompraLitroUSD ?? item.precioLitroUSD ?? 0,
      diaAperturaSemana: item.diaAperturaSemana || 'Martes',
      diaCierreSemana: item.diaCierreSemana || 'Lunes',
      activo: item.activo,
      esPrincipal: (item as any).esPrincipal ?? false,
    });
    setModalAbierto(true);
  };

  const abrirModalCambiarPrecio = (item: CompaniaDto) => {
    setCompaniaSeleccionada(item);
    setNuevoPrecio(item.precioCompraLitroUSD ?? item.precioLitroUSD ?? 0);
    setModalPrecio(true);
  };

  const cerrarModal = () => {
    setModalAbierto(false);
    setModoEdicionId(null);
  };

  const columns: ColumnDef<CompaniaDto>[] = [
    {
      header: 'ID',
      accessorKey: 'id',
      sortable: true,
      cell: (row) => <span style={{ fontWeight: 800, color: '#64748b', fontFamily: 'monospace' }}>#{row.id}</span>,
    },
    {
      header: 'Compañía / Planta Receptora',
      accessorKey: 'nombre',
      sortable: true,
      cell: (row) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '8px',
              background: '#ecfdf5',
              color: '#059669',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '15px',
              flexShrink: 0,
            }}
          >
            <i className="fa-solid fa-building-wheat"></i>
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 800, color: '#0f172a' }}>{row.nombre}</span>
              {row.esPrincipal && (
                <span
                  className="badge"
                  style={{
                    background: '#dcfce7',
                    color: '#166534',
                    border: '1px solid #86efac',
                    fontWeight: 800,
                    fontSize: '10px',
                    padding: '2px 8px',
                    borderRadius: '6px',
                  }}
                >
                  🏢 PLANTA PRINCIPAL
                </span>
              )}
            </div>
            <div style={{ fontSize: '11px', color: '#64748b' }}>
              {row.rif ? `RIF: ${row.rif}` : (row.direccion || 'Planta de acopio')}
            </div>
            <div style={{ marginTop: '3px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span
                style={{
                  background: '#f8fafc',
                  color: '#475569',
                  border: '1px solid #cbd5e1',
                  fontSize: '10px',
                  fontWeight: 700,
                  padding: '1.5px 6px',
                  borderRadius: '4px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
                title="Ciclo operativo de la compañía"
              >
                <i className="fa-solid fa-calendar-week" style={{ color: '#0284c7', fontSize: '9px' }}></i>
                {row.diaAperturaSemana || 'Martes'} a {row.diaCierreSemana || 'Lunes'} (Cierre:{' '}
                <strong style={{ color: '#e11d48' }}>{row.diaCierreSemana || 'Lunes'}</strong>)
              </span>
              {row.latitud != null && row.longitud != null ? (
                <a
                  href={`https://www.google.com/maps?q=${row.latitud},${row.longitud}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1 text-[10.5px] font-mono font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-1.5 py-0.5 rounded"
                  title="Abrir ubicación GPS en Google Maps"
                >
                  <i className="fa-solid fa-location-dot text-[9px]"></i>
                  {Number(row.latitud).toFixed(4)}, {Number(row.longitud).toFixed(4)}
                </a>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-600 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                  <i className="fa-solid fa-location-dot text-[9px] opacity-75"></i> Sin GPS
                </span>
              )}
            </div>
          </div>
        </div>
      ),
    },
    {
      header: 'Contacto & Teléfono',
      cell: (row) => (
        <div>
          {row.contacto && (
            <div style={{ fontWeight: 600, color: '#334155', fontSize: '12.5px' }}>
              <i className="fa-solid fa-user-tie" style={{ color: '#64748b', marginRight: '5px' }}></i>
              {row.contacto}
            </div>
          )}
          {row.telefono ? (
            <div style={{ fontSize: '11.5px', color: '#0284c7' }}>
              <i className="fa-solid fa-phone" style={{ marginRight: '5px' }}></i>
              {row.telefono}
            </div>
          ) : (
            <span style={{ fontSize: '11px', color: '#94a3b8', fontStyle: 'italic' }}>Sin teléfono</span>
          )}
        </div>
      ),
    },
    {
      header: 'Servicio',
      accessorKey: 'tipoServicioNombre',
      sortable: true,
      cell: (row) => {
        const esTransporte = Number(row.tipoServicioId ?? 1) === 2 || (row.tipoServicioNombre || '').toUpperCase() === 'TRANSPORTE';
        return esTransporte ? (
          <span
            className="badge"
            style={{
              background: '#fffbeb',
              color: '#b45309',
              border: '1px solid #fde68a',
              fontWeight: 800,
              fontSize: '11px',
            }}
          >
            <i className="fa-solid fa-truck-moving" style={{ marginRight: '5px' }}></i>
            TRANSPORTE
          </span>
        ) : (
          <span
            className="badge"
            style={{
              background: '#eff6ff',
              color: '#1d4ed8',
              border: '1px solid #bfdbfe',
              fontWeight: 800,
              fontSize: '11px',
            }}
          >
            <i className="fa-solid fa-route" style={{ marginRight: '5px' }}></i>
            RUTA
          </span>
        );
      },
    },
    {
      header: 'Precio Base ($/Lt)',
      accessorKey: 'precioLitroUSD',
      sortable: true,
      cell: (row) => (
        <span style={{ fontWeight: 800, color: '#059669', fontSize: '14px', fontFamily: 'monospace' }}>
          ${Number(row.precioCompraLitroUSD ?? row.precioLitroUSD ?? 0).toFixed(4)}
        </span>
      ),
    },
    {
      header: 'Estado',
      accessorKey: 'activo',
      cell: (row) =>
        row.activo ? (
          <span
            className="badge"
            style={{
              background: '#ecfdf5',
              color: '#059669',
              border: '1px solid #a7f3d0',
              fontWeight: 700,
            }}
          >
            <i className="fa-solid fa-check-circle" style={{ marginRight: '4px' }}></i>
            Operativa
          </span>
        ) : (
          <span
            className="badge"
            style={{
              background: '#fef2f2',
              color: '#dc2626',
              border: '1px solid #fecaca',
              fontWeight: 700,
            }}
          >
            <i className="fa-solid fa-ban" style={{ marginRight: '4px' }}></i>
            Inactiva
          </span>
        ),
    },
    {
      header: 'Acciones',
      className: 'text-right',
      cell: (row) => (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
          {canEdit && (
            <button
              type="button"
              onClick={() => abrirModalCambiarPrecio(row)}
              className="btn btn-sm btn-outline"
              style={{ height: '30px', padding: '0 8px', fontSize: '12px', color: '#059669', borderColor: '#a7f3d0' }}
              title="Cambiar Precio $/Lt"
            >
              <i className="fa-solid fa-hand-holding-dollar"></i>
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => abrirModalEditar(row)}
              className="btn btn-sm btn-outline"
              style={{ height: '30px', padding: '0 8px', fontSize: '12px' }}
              title="Editar Compañía"
            >
              <i className="fa-solid fa-pen-to-square"></i>
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={async () => {
                if (await confirmDeleteOrDeactivate('Desactivar la compañía', row.nombre)) {
                  eliminarMutation.mutate(row.id);
                }
              }}
              className="btn btn-sm btn-outline"
              style={{ height: '30px', padding: '0 8px', fontSize: '12px', color: '#dc2626', borderColor: '#fecaca' }}
              title="Desactivar"
            >
              <i className="fa-solid fa-trash-can"></i>
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      {/* HEADER COMPACTO */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2 m-0">
            <i className="fa-solid fa-building-wheat text-emerald-600"></i>
            Compañías &amp; Plantas Receptoras
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 mb-0">
            Centros de acopio, industrias lácteas, tarifas base $/Lt y ciclo semanal de corte.
          </p>
        </div>

        <div>
          {canCreate && (
            <button
              type="button"
              onClick={abrirModalCrear}
              className="h-9 px-4 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-plus"></i> Nueva Compañía
            </button>
          )}
        </div>
      </div>

      {/* FILTROS RÁPIDOS DE ESTADO Y SERVICIO */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { id: 'OPERATIVAS', label: `Operativas (${operativasCount})` },
            { id: 'INACTIVAS', label: `Inactivas (${inactivasCount})` },
            { id: 'TODAS', label: `Todas (${companias.length})` },
          ] as const).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFiltroEstado(item.id)}
              className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                filtroEstado === item.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setSoloSinGps((s) => !s)}
            className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer inline-flex items-center gap-1 ${
              soloSinGps
                ? 'bg-amber-600 text-white'
                : 'bg-white border border-amber-200 text-amber-700 hover:bg-amber-50'
            }`}
            title="Mostrar solo compañías o receptoría sin coordenadas GPS"
          >
            <i className="fa-solid fa-location-dot text-[10px]"></i>
            Sin GPS ({sinGpsCount})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-slate-500 mr-0.5">Servicio:</span>
          {([
            { id: 'TODOS', label: 'Todos' },
            { id: '1', label: `Ruta (${rutaCount})` },
            { id: '2', label: `Transporte (${transporteCount})` },
          ] as const).map((srv) => (
            <button
              key={srv.id}
              type="button"
              onClick={() => setFiltroServicio(srv.id)}
              className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer ${
                filtroServicio === srv.id
                  ? srv.id === '2'
                    ? 'bg-amber-600 text-white'
                    : 'bg-sky-700 text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {srv.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tabla Principal */}
      <DataTable
        data={companiasFiltradas}
        columns={columns}
        isLoading={isLoading}
        searchPlaceholder="Buscar por nombre, servicio, RIF, contacto o dirección..."
        exportFileName="companias_receptoras"
        searchFilter={(row, term) =>
          Boolean(
            (row.nombre || '').toLowerCase().includes(term) ||
            (row.tipoServicioNombre || 'ruta').toLowerCase().includes(term) ||
            (row.rif && row.rif.toLowerCase().includes(term)) ||
            (row.contacto && row.contacto.toLowerCase().includes(term)) ||
            (row.direccion && row.direccion.toLowerCase().includes(term))
          )
        }
      />

      {/* Modal Compañía (Diseño Unificado Premium + Scroll Seguro) */}
      {modalAbierto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-xs">
          <div className="bg-white w-full max-w-2xl rounded-2xl shadow-2xl border border-slate-200 flex flex-col max-h-[92vh]">
            <div className="px-6 py-4 bg-gradient-to-r from-slate-900 to-slate-800 text-white rounded-t-2xl flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 flex items-center justify-center text-base shrink-0">
                  <i className="fa-solid fa-building"></i>
                </div>
                <div>
                  <h3 className="m-0 text-base font-extrabold text-white leading-tight">
                    {modoEdicionId ? 'Editar Compañía Receptora' : 'Registrar Nueva Compañía'}
                  </h3>
                  <p className="m-0 text-xs text-slate-300 mt-0.5">
                    Datos fiscales, tarifa base $/Lt y días de apertura/cierre semanal
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={cerrarModal}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-lg cursor-pointer transition"
                title="Cerrar"
              >
                &times;
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!form.nombre.trim()) {
                  toast.error('El nombre de la compañía es obligatorio');
                  return;
                }
                guardarMutation.mutate(form);
              }}
              className="flex flex-col flex-1 overflow-hidden"
            >
              <div className="p-6 space-y-4 overflow-y-auto bg-white">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Nombre de la Compañía / Planta <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      value={form.nombre}
                      onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                      placeholder="Ej: Lácteos Los Andes C.A."
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white font-semibold text-sm text-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 outline-none"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Tipo de Servicio <span className="text-rose-600">*</span>
                    </label>
                    <SearchableSelect
                      options={SERVICIO_OPTIONS}
                      value={String(form.tipoServicioId || 1)}
                      onChange={(val) => setForm({ ...form, tipoServicioId: Number(val) || 1 })}
                      allowClear={false}
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">RIF</label>
                    <input
                      type="text"
                      value={form.rif}
                      onChange={(e) => setForm({ ...form, rif: e.target.value.toUpperCase() })}
                      placeholder="J-12345678-0"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white font-mono text-sm text-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Precio Base Litro ($) <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      value={form.precioLitroUSD}
                      onChange={(e) => setForm({ ...form, precioLitroUSD: Number(e.target.value) })}
                      placeholder="0.45"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white font-mono font-extrabold text-sm text-emerald-700 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 outline-none"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">Persona de Contacto</label>
                    <input
                      type="text"
                      value={form.contacto}
                      onChange={(e) => setForm({ ...form, contacto: e.target.value })}
                      placeholder="Ej: Lic. María Gómez"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">Teléfono</label>
                    <input
                      type="text"
                      value={form.telefono}
                      onChange={(e) => setForm({ ...form, telefono: e.target.value })}
                      placeholder="0276-7654321"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white font-mono text-sm text-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Dirección / Ubicación Planta</label>
                  <input
                    type="text"
                    value={form.direccion}
                    onChange={(e) => setForm({ ...form, direccion: e.target.value })}
                    placeholder="Zona Industrial, Galpón 4..."
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 outline-none"
                  />
                </div>

                {/* Coordenadas GPS (Compañía / Receptoría Principal) */}
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                      <i className="fa-solid fa-location-crosshairs text-emerald-600"></i>
                      Coordenadas GPS ({form.esPrincipal ? 'Receptoría Principal' : 'Compañía / Planta'})
                    </span>
                    <div className="flex items-center gap-2">
                      {form.latitud != null && form.longitud != null && (
                        <>
                          <a
                            href={`https://www.google.com/maps?q=${form.latitud},${form.longitud}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] font-bold text-sky-700 hover:underline inline-flex items-center gap-1"
                          >
                            <i className="fa-solid fa-arrow-up-right-from-square text-[9px]"></i>
                            Google Maps
                          </a>
                          <button
                            type="button"
                            onClick={() => setForm((prev) => ({ ...prev, latitud: null, longitud: null }))}
                            className="text-[11px] font-bold text-rose-600 hover:text-rose-700 cursor-pointer"
                          >
                            Limpiar
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Latitud (GPS)</label>
                      <input
                        type="number"
                        step="0.000001"
                        value={form.latitud ?? ''}
                        onChange={(e) => setForm({ ...form, latitud: e.target.value !== '' ? Number(e.target.value) : null })}
                        placeholder="Ej: 10.058400"
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white font-mono text-xs text-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Longitud (GPS)</label>
                      <input
                        type="number"
                        step="0.000001"
                        value={form.longitud ?? ''}
                        onChange={(e) => setForm({ ...form, longitud: e.target.value !== '' ? Number(e.target.value) : null })}
                        placeholder="Ej: -72.553200"
                        className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white font-mono text-xs text-slate-900 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 outline-none"
                      />
                    </div>
                  </div>
                  <LeafletMapPicker
                    latitud={form.latitud}
                    longitud={form.longitud}
                    onChange={(lat, lng) => setForm((prev) => ({ ...prev, latitud: lat, longitud: lng }))}
                    height="220px"
                  />
                  <p className="m-0 text-[11px] text-slate-500">
                    Haz clic en el mapa o escribe las coordenadas exactas. Se mostrarán en el Mapa de Rutas &amp; GPS y guiarán a los choferes en la App Móvil.
                  </p>
                </div>

                {/* Ciclo Operativo */}
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                      <i className="fa-solid fa-calendar-week text-sky-600"></i>
                      Ciclo Operativo Semanal
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500">Corte y Liquidación</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-1">
                        <i className="fa-solid fa-play text-emerald-600 text-[10px]"></i>
                        Día Apertura <span className="text-rose-600">*</span>
                      </label>
                      <SearchableSelect
                        options={DIAS_APERTURA_OPTIONS}
                        value={form.diaAperturaSemana || 'Martes'}
                        onChange={(val) => setForm({ ...form, diaAperturaSemana: val || 'Martes' })}
                        allowClear={false}
                        required
                      />
                    </div>
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-1">
                        <i className="fa-solid fa-flag-checkered text-rose-600 text-[10px]"></i>
                        Día Cierre <span className="text-rose-600">*</span>
                      </label>
                      <SearchableSelect
                        options={DIAS_CIERRE_OPTIONS}
                        value={form.diaCierreSemana || 'Lunes'}
                        onChange={(val) => setForm({ ...form, diaCierreSemana: val || 'Lunes' })}
                        allowClear={false}
                        required
                      />
                    </div>
                  </div>
                </div>

                {/* Checkbox Planta Matriz */}
                <label className="flex items-start gap-3 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.esPrincipal || false}
                    onChange={(e) => setForm({ ...form, esPrincipal: e.target.checked })}
                    className="w-4 h-4 mt-0.5 accent-emerald-600 cursor-pointer shrink-0"
                  />
                  <div>
                    <span className="text-xs font-extrabold text-emerald-900 block">
                      Es Planta Matriz / Receptoría Principal de Silos
                    </span>
                    <span className="text-[11px] text-emerald-700 block mt-0.5">
                      Identifica esta compañía como el destino receptor principal para descargas y balances de silos.
                    </span>
                  </div>
                </label>
              </div>

              <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 rounded-b-2xl flex items-center justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={cerrarModal}
                  className="h-9 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={guardarMutation.isPending}
                  className="h-9 px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs cursor-pointer disabled:opacity-60"
                >
                  {guardarMutation.isPending ? 'Guardando...' : (modoEdicionId ? 'Guardar Cambios' : 'Registrar Compañía')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Cambiar Precio Rápido (Diseño Unificado Premium) */}
      {modalPrecio && companiaSeleccionada && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-xs">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 bg-gradient-to-r from-slate-900 to-slate-800 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 flex items-center justify-center text-sm">
                  <i className="fa-solid fa-hand-holding-dollar"></i>
                </div>
                <h3 className="m-0 text-sm font-extrabold text-white">Actualizar Precio Litro ($)</h3>
              </div>
              <button
                type="button"
                onClick={() => setModalPrecio(false)}
                className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-base cursor-pointer"
              >
                &times;
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                precioMutation.mutate({ id: companiaSeleccionada.id, precio: nuevoPrecio });
              }}
            >
              <div className="p-5 space-y-3 bg-white">
                <p className="m-0 text-xs text-slate-600">
                  Tarifa por litro despachado para <strong className="text-slate-900">{companiaSeleccionada.nombre}</strong>:
                </p>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">Nuevo Precio ($ / Litro)</label>
                  <input
                    type="number"
                    step="0.0001"
                    value={nuevoPrecio}
                    onChange={(e) => setNuevoPrecio(Number(e.target.value))}
                    className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white font-mono text-lg font-black text-emerald-700 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 outline-none"
                    required
                  />
                </div>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalPrecio(false)}
                  className="h-9 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={precioMutation.isPending}
                  className="h-9 px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold shadow-xs cursor-pointer disabled:opacity-60"
                >
                  {precioMutation.isPending ? 'Actualizando...' : 'Guardar Precio'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default CompaniasPage;
