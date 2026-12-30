import React, { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { catalogosApi } from '@/api/catalogos.api';
import { DataTable, type ColumnDef } from '@/components/common/DataTable';
import { ChoferSelect } from '@/components/selectors';
import { confirmDeleteOrDeactivate } from '@/lib/sweetalert';
import { ExpedienteCamionModal } from '@/components/common/ExpedienteCamionModal';
import { useModulePermissions } from '@/hooks/useModulePermissions';
import type { CamionDto, GuardarCamionDto, ChoferDto } from '@/types';

export const CamionesPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { canCreate, canEdit, canDelete } = useModulePermissions('CAMIONES');

  const [modalAbierto, setModalAbierto] = useState(false);
  const [modoEdicionId, setModoEdicionId] = useState<number | null>(null);
  const [filtroEstado, setFiltroEstado] = useState<'OPERATIVOS' | 'ACTIVO' | 'MANTENIMIENTO' | 'TODOS'>('OPERATIVOS');
  const [expedienteCamionId, setExpedienteCamionId] = useState<number | null>(null);

  const initialForm: GuardarCamionDto = {
    placa: '',
    marca: '',
    modelo: '',
    año: new Date().getFullYear(),
    capacidadLitros: 10000,
    odometroActualKm: 0,
    usuarioId: undefined,
    activo: true,
    estado: 'ACTIVO',
  };
  const [form, setForm] = useState<GuardarCamionDto>(initialForm);

  // Queries
  const { data: camiones = [], isLoading } = useQuery<CamionDto[]>({
    queryKey: ['camiones'],
    queryFn: () => catalogosApi.getCamiones(false),
  });

  const { data: choferes = [] } = useQuery<ChoferDto[]>({
    queryKey: ['choferes'],
    queryFn: () => catalogosApi.getChoferes(),
  });

  const { activosCount, tallerCount, capacidadActivaTotal, camionesFiltrados } = useMemo(() => {
    const getEst = (c: CamionDto) => (c.estado || (c.activo ? 'ACTIVO' : 'INACTIVO')).toUpperCase();
    const activos = camiones.filter((c) => getEst(c) === 'ACTIVO');
    const taller = camiones.filter((c) => getEst(c) === 'MANTENIMIENTO');
    const capActiva = activos.reduce((acc, c) => acc + Number(c.capacidadLitros || 0), 0);
    const filtrados = camiones.filter((c) => {
      const est = getEst(c);
      if (filtroEstado === 'OPERATIVOS') return est === 'ACTIVO' || est === 'MANTENIMIENTO';
      if (filtroEstado === 'ACTIVO') return est === 'ACTIVO';
      if (filtroEstado === 'MANTENIMIENTO') return est === 'MANTENIMIENTO';
      return true;
    });
    return {
      activosCount: activos.length,
      tallerCount: taller.length,
      capacidadActivaTotal: capActiva,
      camionesFiltrados: filtrados,
    };
  }, [camiones, filtroEstado]);

  const formatMarcaModelo = (row: CamionDto) => {
    const raw = (row as any).marcaModelo || [row.marca, row.modelo].filter(Boolean).join(' ').trim();
    return raw ? raw.replace(/^(\S+)\s+\1\b/i, '$1').trim() : '';
  };

  // Mutaciones
  const guardarMutation = useMutation({
    mutationFn: (dto: GuardarCamionDto) =>
      modoEdicionId ? catalogosApi.actualizarCamion(modoEdicionId, dto) : catalogosApi.crearCamion(dto),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Camión guardado exitosamente');
      queryClient.invalidateQueries({ queryKey: ['camiones'] });
      cerrarModal();
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al guardar camión');
    },
  });

  const eliminarMutation = useMutation({
    mutationFn: (id: number) => catalogosApi.eliminarCamion(id),
    onSuccess: (data: any) => {
      toast.success(data.message || 'Camión desactivado');
      queryClient.invalidateQueries({ queryKey: ['camiones'] });
    },
    onError: (err: any) => {
      toast.error(err.response?.data?.message || 'Error al eliminar');
    },
  });

  const abrirModalCrear = () => {
    setModoEdicionId(null);
    setForm(initialForm);
    setModalAbierto(true);
  };

  const abrirModalEditar = (item: CamionDto) => {
    setModoEdicionId(item.id);
    const mm = formatMarcaModelo(item);
    let marcaVal = item.marca || '';
    let modeloVal = item.modelo || '';
    if (!marcaVal && mm) {
      const parts = mm.split(' ');
      marcaVal = parts[0] || '';
      modeloVal = parts.slice(1).join(' ');
    } else if (marcaVal && modeloVal.toLowerCase().startsWith(`${marcaVal.toLowerCase()} `)) {
      modeloVal = modeloVal.slice(marcaVal.length).trim();
    }
    setForm({
      placa: item.placa,
      marca: marcaVal,
      modelo: modeloVal,
      año: item.año || new Date().getFullYear(),
      capacidadLitros: item.capacidadLitros,
      odometroActualKm: item.odometroActualKm,
      usuarioId: item.usuarioId,
      activo: item.activo,
      estado: (item.estado as any) || (item.activo ? 'ACTIVO' : 'INACTIVO'),
    });
    setModalAbierto(true);
  };

  const cerrarModal = () => {
    setModalAbierto(false);
    setModoEdicionId(null);
  };

  const columns: ColumnDef<CamionDto>[] = [
    {
      header: 'Placa & Vehículo',
      accessorKey: 'placa',
      sortable: true,
      cell: (row) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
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
              fontSize: '15px',
              flexShrink: 0,
            }}
          >
            <i className="fa-solid fa-truck-front"></i>
          </div>
          <div>
            <div style={{ fontWeight: 800, color: '#0f172a', fontFamily: 'monospace', letterSpacing: '0.05em' }}>
              {row.placa}
            </div>
            <div style={{ fontSize: '11px', color: '#64748b' }}>
              {formatMarcaModelo(row) || 'Cisterna'} {row.año ? `(${row.año})` : ''}
            </div>
          </div>
        </div>
      ),
    },
    {
      header: 'Capacidad Cisterna',
      accessorKey: 'capacidadLitros',
      sortable: true,
      cell: (row) => (
        <span style={{ fontWeight: 800, color: '#0284c7', fontSize: '13.5px' }}>
          {row.capacidadLitros?.toLocaleString()} <small style={{ color: '#64748b', fontWeight: 600 }}>Litros</small>
        </span>
      ),
    },
    {
      header: 'Odómetro Actual',
      accessorKey: 'odometroActualKm',
      sortable: true,
      cell: (row) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', color: '#334155' }}>
          <i className="fa-solid fa-gauge" style={{ color: '#64748b', fontSize: '11px' }}></i>
          <span>{row.odometroActualKm ? `${row.odometroActualKm.toLocaleString()} Km` : '0 Km'}</span>
        </div>
      ),
    },
    {
      header: 'Chofer Asignado',
      cell: (row) => {
        const chofer = choferes.find((c) => c.id === row.usuarioId);
        const nombre = chofer ? chofer.nombreCompleto : row.choferNombre;
        return nombre ? (
          <span
            className="badge"
            style={{
              background: '#f8fafc',
              color: '#334155',
              border: '1px solid #e2e8f0',
              fontWeight: 700,
              padding: '4px 8px',
            }}
          >
            <i className="fa-solid fa-user" style={{ color: '#64748b', marginRight: '4px' }}></i>
            {nombre}
          </span>
        ) : (
          <span style={{ fontSize: '12px', color: '#94a3b8', fontStyle: 'italic' }}>Sin chofer asignado</span>
        );
      },
    },
    {
      header: 'Estado Operativo',
      accessorKey: 'estado',
      sortable: true,
      cell: (row) => {
        const est = (row.estado || (row.activo ? 'ACTIVO' : 'INACTIVO')).toUpperCase();
        if (est === 'MANTENIMIENTO') {
          return (
            <span
              className="badge"
              style={{
                background: '#fffbeb',
                color: '#b45309',
                border: '1px solid #fde68a',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <i className="fa-solid fa-wrench" style={{ color: '#d97706' }}></i> En Taller
            </span>
          );
        }
        if (est === 'INACTIVO' || !row.activo) {
          return (
            <span
              className="badge"
              style={{
                background: '#fef2f2',
                color: '#dc2626',
                border: '1px solid #fecaca',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <i className="fa-solid fa-circle-xmark"></i> Inactivo
            </span>
          );
        }
        return (
          <span
            className="badge"
            style={{
              background: '#ecfdf5',
              color: '#059669',
              border: '1px solid #a7f3d0',
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <i className="fa-solid fa-check-circle"></i> Activo (Operativo)
          </span>
        );
      },
    },
    {
      header: 'Acciones',
      className: 'text-right',
      cell: (row) => (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
          <button
            type="button"
            onClick={() => setExpedienteCamionId(row.id)}
            className="btn btn-sm btn-outline"
            style={{ height: '30px', padding: '0 8px', fontSize: '11.5px', color: '#1d4ed8', borderColor: '#bfdbfe', background: '#eff6ff', fontWeight: 700 }}
            title="Ver Historial Completo (Taller, Combustible, Repuestos y Fotos)"
          >
            <i className="fa-solid fa-folder-open mr-1"></i> Historial
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => abrirModalEditar(row)}
              className="btn btn-sm btn-outline"
              style={{ height: '30px', padding: '0 8px', fontSize: '12px' }}
              title="Editar Camión"
            >
              <i className="fa-solid fa-pen-to-square"></i>
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={async () => {
                if (await confirmDeleteOrDeactivate('Desactivar el vehículo', row.placa)) {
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
            <i className="fa-solid fa-truck-front text-blue-600"></i>
            Gestión de Camiones (Flota)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 mb-0">
            Parque de vehículos cisterna, capacidad en litros, odómetro y chofer habitual.
          </p>
        </div>

        <div>
          {canCreate && (
            <button
              type="button"
              onClick={abrirModalCrear}
              className="h-9 px-4 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-plus"></i> Nuevo Camión
            </button>
          )}
        </div>
      </div>

      {/* 3 KPIs COMPACTOS Y CLICABLES + FILTRO DE ESTADO */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setFiltroEstado((prev) => (prev === 'ACTIVO' ? 'OPERATIVOS' : 'ACTIVO'))}
          className={`text-left px-4 py-3 rounded-xl border bg-white shadow-xs flex items-center justify-between cursor-pointer transition ${
            filtroEstado === 'ACTIVO' ? 'border-emerald-400 ring-2 ring-emerald-100' : 'border-slate-200 hover:border-emerald-300'
          }`}
        >
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase">Unidades Operativas</div>
            <div className="text-xl font-black text-emerald-700 mt-0.5">{activosCount}</div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <i className="fa-solid fa-circle-check"></i>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFiltroEstado((prev) => (prev === 'MANTENIMIENTO' ? 'OPERATIVOS' : 'MANTENIMIENTO'))}
          className={`text-left px-4 py-3 rounded-xl border bg-white shadow-xs flex items-center justify-between cursor-pointer transition ${
            filtroEstado === 'MANTENIMIENTO' ? 'border-amber-400 ring-2 ring-amber-100' : 'border-slate-200 hover:border-amber-300'
          }`}
        >
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase">En Mantenimiento</div>
            <div className={`text-xl font-black mt-0.5 ${tallerCount > 0 ? 'text-amber-600' : 'text-slate-500'}`}>
              {tallerCount}
            </div>
          </div>
          <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${tallerCount > 0 ? 'bg-amber-50 text-amber-600' : 'bg-slate-100 text-slate-400'}`}>
            <i className="fa-solid fa-wrench"></i>
          </div>
        </button>

        <div className="px-4 py-3 rounded-xl border border-slate-200 bg-white shadow-xs flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase">Capacidad Flota Activa</div>
            <div className="text-xl font-black text-sky-700 font-mono mt-0.5">
              {capacidadActivaTotal.toLocaleString('es-VE')} <span className="text-xs font-bold text-slate-500">L</span>
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center">
            <i className="fa-solid fa-truck-droplet"></i>
          </div>
        </div>
      </div>

      {/* PILLS DE FILTRO RÁPIDO */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {([
          { id: 'OPERATIVOS', label: `Activos + Taller (${activosCount + tallerCount})` },
          { id: 'ACTIVO', label: `Solo Activos (${activosCount})` },
          { id: 'MANTENIMIENTO', label: `En Taller (${tallerCount})` },
          { id: 'TODOS', label: `Todos (${camiones.length})` },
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
      </div>

      {/* Tabla Principal */}
      <DataTable
        data={camionesFiltrados}
        columns={columns}
        isLoading={isLoading}
        searchPlaceholder="Buscar por placa, vehículo o chofer..."
        exportFileName="camiones_flota"
        searchFilter={(row, term) =>
          Boolean(
            (row.placa || '').toLowerCase().includes(term) ||
            formatMarcaModelo(row).toLowerCase().includes(term) ||
            (row.choferNombre && row.choferNombre.toLowerCase().includes(term))
          )
        }
      />

      {/* Modal Camión (Diseño Unificado Premium) */}
      {modalAbierto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-xs">
          <div className="bg-white w-full max-w-xl rounded-2xl shadow-2xl border border-slate-200 flex flex-col max-h-[92vh]">
            {/* Cabecera oscura de alto contraste */}
            <div className="px-6 py-4 bg-gradient-to-r from-slate-900 to-slate-800 text-white rounded-t-2xl flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-400/30 text-sky-300 flex items-center justify-center text-base shrink-0">
                  <i className="fa-solid fa-truck-droplet"></i>
                </div>
                <div>
                  <h3 className="m-0 text-base font-extrabold text-white leading-tight">
                    {modoEdicionId ? 'Editar Camión Cisterna' : 'Registrar Nuevo Camión Cisterna'}
                  </h3>
                  <p className="m-0 text-xs text-slate-300 mt-0.5">
                    Identificación del vehículo, capacidad en litros, chofer habitual y estado operativo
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
                if (!form.placa.trim()) {
                  toast.error('La placa es obligatoria');
                  return;
                }
                guardarMutation.mutate(form);
              }}
              className="flex flex-col flex-1 overflow-hidden"
            >
              <div className="p-6 space-y-4 overflow-y-auto bg-white">
                {/* Bloque 1: Identificación y Capacidad */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Placa del Vehículo <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      value={form.placa}
                      onChange={(e) => setForm({ ...form, placa: e.target.value.toUpperCase() })}
                      placeholder="Ej: A84DE3A"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white font-mono font-extrabold text-sm text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Capacidad Cisterna (Litros) <span className="text-rose-600">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        min={1}
                        value={form.capacidadLitros}
                        onChange={(e) => setForm({ ...form, capacidadLitros: Number(e.target.value) })}
                        placeholder="10000"
                        className="w-full h-10 pl-3 pr-10 rounded-lg border border-slate-300 bg-white font-mono font-extrabold text-sm text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                        required
                      />
                      <span className="absolute right-3 top-2.5 text-xs font-bold text-slate-400">Lts</span>
                    </div>
                  </div>
                </div>

                {/* Bloque 2: Marca, Modelo, Año */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">Marca</label>
                    <input
                      type="text"
                      value={form.marca}
                      onChange={(e) => setForm({ ...form, marca: e.target.value })}
                      placeholder="Mack, Ford..."
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">Modelo</label>
                    <input
                      type="text"
                      value={form.modelo}
                      onChange={(e) => setForm({ ...form, modelo: e.target.value })}
                      placeholder="R-600, Cargo..."
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">Año</label>
                    <input
                      type="number"
                      value={form.año || ''}
                      onChange={(e) => setForm({ ...form, año: Number(e.target.value) })}
                      placeholder={String(new Date().getFullYear())}
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white font-mono text-sm font-semibold text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                    />
                  </div>
                </div>

                {/* Bloque 3: Odómetro y Chofer Habitual */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">Odómetro Actual (Km)</label>
                    <div className="relative">
                      <input
                        type="number"
                        min={0}
                        value={form.odometroActualKm || 0}
                        onChange={(e) => setForm({ ...form, odometroActualKm: Number(e.target.value) })}
                        placeholder="0"
                        className="w-full h-10 pl-3 pr-10 rounded-lg border border-slate-300 bg-white font-mono text-sm font-semibold text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 outline-none"
                      />
                      <span className="absolute right-3 top-2.5 text-xs font-bold text-slate-400">Km</span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Chofer Habitual
                    </label>
                    <ChoferSelect
                      value={form.usuarioId}
                      onChange={(val) => setForm({ ...form, usuarioId: val })}
                      placeholder="-- Seleccionar o buscar chofer --"
                      allowClear
                    />
                  </div>
                </div>

                {/* Bloque 4: Estado Operativo */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-2">
                    Estado Operativo del Camión <span className="text-rose-600">*</span>
                  </label>
                  <div className="grid grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, estado: 'ACTIVO', activo: true })}
                      className={`h-10 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 border-2 cursor-pointer transition ${
                        form.estado === 'ACTIVO'
                          ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <i className={`fa-solid fa-check-circle ${form.estado === 'ACTIVO' ? 'text-emerald-600' : 'text-slate-400'}`}></i>
                      ACTIVO
                    </button>

                    <button
                      type="button"
                      onClick={() => setForm({ ...form, estado: 'MANTENIMIENTO', activo: false })}
                      className={`h-10 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 border-2 cursor-pointer transition ${
                        form.estado === 'MANTENIMIENTO'
                          ? 'bg-amber-50 border-amber-500 text-amber-900'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <i className={`fa-solid fa-wrench ${form.estado === 'MANTENIMIENTO' ? 'text-amber-600' : 'text-slate-400'}`}></i>
                      EN TALLER
                    </button>

                    <button
                      type="button"
                      onClick={() => setForm({ ...form, estado: 'INACTIVO', activo: false })}
                      className={`h-10 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 border-2 cursor-pointer transition ${
                        form.estado === 'INACTIVO'
                          ? 'bg-rose-50 border-rose-500 text-rose-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <i className={`fa-solid fa-circle-xmark ${form.estado === 'INACTIVO' ? 'text-rose-600' : 'text-slate-400'}`}></i>
                      INACTIVO
                    </button>
                  </div>
                </div>
              </div>

              {/* Footer separado y limpio */}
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
                  className="h-9 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-xs cursor-pointer disabled:opacity-60"
                >
                  {guardarMutation.isPending ? 'Guardando...' : (modoEdicionId ? 'Guardar Cambios' : 'Registrar Camión')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ExpedienteCamionModal
        camionId={expedienteCamionId}
        onClose={() => setExpedienteCamionId(null)}
      />
    </div>
  );
};

export default CamionesPage;
